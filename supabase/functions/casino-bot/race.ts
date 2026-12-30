import type { TransactionSql } from "postgres";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import * as r from "./racerules.ts";

// 🐗 Boar races: races, bets, boars and their money. racegame.ts talks to people about them.

export interface Bet { id: number; name: string; lane: number; kind: r.BetKind; amount: number; odds: number; payout: number }
/** Money that went to owners: a share of the bets and, in the evening, the purse. */
export interface Prize { ownerId: number; owner: string; boar: string; place: number; cut: number; purse: number }

export interface Race {
  id: number; chat_id: number; message_id: number | null; reminder_id: number | null;
  kind: "quick" | "evening"; status: "betting" | "running" | "done" | "cancelled";
  runners: r.Runner[]; bets: Bet[]; seed: string; hash: string; finish: number[]; prizes: Prize[];
  starts_at: Date;
}

export interface Boar {
  id: number; owner_id: number; name: string; coat: number; hat: number; level: number;
  races: number; wins: number; podiums: number; earned: number; trainedToday: boolean;
}

const num = (v: unknown) => (v == null ? null : Number(v));
function parse(row: Record<string, unknown>): Race {
  return {
    id: Number(row.id), chat_id: Number(row.chat_id), message_id: num(row.message_id), reminder_id: num(row.reminder_id),
    kind: row.kind as Race["kind"], status: row.status as Race["status"],
    runners: row.runners as r.Runner[], bets: row.bets as Bet[], seed: String(row.seed), hash: String(row.hash),
    finish: row.finish as number[], prizes: row.prizes as Prize[], starts_at: new Date(row.starts_at as string),
  };
}
const fmt = (n: number) => n.toLocaleString("uk-UA");

/** Where the race really is now, whatever its stored status says. */
export function phaseOf(x: Race, now = Date.now()): Race["status"] {
  if (x.status === "done" || x.status === "cancelled") return x.status;
  const t = now - x.starts_at.getTime();
  if (t >= 0 && !x.bets.length) return "cancelled"; // nobody bet: it never runs, even before the start is written down
  return t < 0 ? "betting" : t < r.RACE_MS ? "running" : "done";
}

// ---------- races ----------

/** Who runs: boars of the group's players who did something this week (whoever waited longest), then the house. */
async function lineUp(tx: TransactionSql, chatId: number, kind: Race["kind"], openedBy: number | null): Promise<r.Runner[]> {
  const own = await tx`
    select b.id, b.owner_id, b.name, b.coat, b.hat, b.level, coalesce(p.first_name, p.username, 'Гравець') as owner
      from casino.boars b
      join casino.players p on p.telegram_id = b.owner_id
      join casino.group_members m on m.telegram_id = b.owner_id and m.chat_id = ${chatId}
     where b.created_at > now() - interval '7 days' or b.trained_on > now() - interval '7 days'
        or exists (select 1 from casino.game_rounds g where g.telegram_id = b.owner_id and g.created_at > now() - interval '7 days')
     order by (b.owner_id = ${openedBy ?? 0}) desc,
              ${kind === "evening" ? tx`b.purse_day` : tx`b.last_race_at`} asc nulls first, random()
     limit ${r.LANES}`;
  const field: Omit<r.Runner, "lane">[] = own.map((b) => ({
    boarId: Number(b.id), ownerId: Number(b.owner_id), owner: String(b.owner), name: b.name, coat: b.coat, hat: b.hat, level: b.level,
    form: r.randInt(r.FORMS.length),
  }));
  for (const h of r.shuffle([...r.HOUSE]).slice(0, r.LANES - field.length)) {
    field.push({ boarId: null, ownerId: null, owner: null, ...h, form: r.randInt(r.FORMS.length) });
  }
  return r.shuffle(field).map((x, lane) => ({ lane, ...x }));
}

export type OpenResult = { kind: "created" | "exists"; race: Race };

/** Opens a quick race. If one is already on in the group, returns that one. */
export function openQuick(chatId: number, userId: number): Promise<OpenResult> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK}, hashtext(${String(chatId)}))`;
    const [ex] = await tx`select * from casino.races where chat_id = ${chatId} and status in ('betting', 'running')`;
    if (ex) return { kind: "exists", race: parse(ex) } as OpenResult;
    const race = await insertRace(tx, chatId, "quick", new Date(Date.now() + r.BET_SEC * 1000), null, userId);
    return { kind: "created", race } as OpenResult;
  }) as Promise<OpenResult>;
}
const LOCK = 4207; // advisory lock class of this game: one opening at a time per group

async function insertRace(tx: TransactionSql, chatId: number, kind: Race["kind"], startsAt: Date, day: string | null, userId: number | null) {
  const runners = await lineUp(tx, chatId, kind, userId), seed = r.newSeed();
  const [row] = await tx`
    insert into casino.races (chat_id, kind, race_day, created_by, runners, seed, hash, finish, starts_at)
    values (${chatId}, ${kind}, ${day}, ${userId}, ${tx.json(runners as never)}, ${seed}, ${await r.sha256Hex(seed)},
            ${tx.json(await r.finishOrder(seed, runners))}, ${startsAt})
    returning *`;
  return parse(row);
}

/** Groups that still need tonight's race: only between 20:00 and 20:27 Kyiv, only groups that play. */
export async function groupsForEvening(): Promise<number[]> {
  const rows = await sql<{ chat_id: string }[]>`
    select distinct g.chat_id from casino.game_rounds g, (select now() at time zone 'Europe/Kyiv' as t) k
     where k.t::time >= time '20:00' and k.t::time < time '20:27'
       and g.chat_id < 0 and g.created_at > now() - interval '3 days'
       and not exists (select 1 from casino.races x where x.chat_id = g.chat_id and x.race_day = k.t::date)`;
  return rows.map((x) => Number(x.chat_id));
}

/** Tonight's race of the group, or null if it is there already or a quick race is still on (then the next minute tries again). */
export function openEvening(chatId: number): Promise<Race | null> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK}, hashtext(${String(chatId)}))`;
    const [k] = await tx`
      select to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD') as day,
             ((now() at time zone 'Europe/Kyiv')::date + ${r.EVENING}::time) at time zone 'Europe/Kyiv' as at`;
    const [ex] = await tx`
      select 1 from casino.races where chat_id = ${chatId} and (status in ('betting', 'running') or race_day = ${k.day}::date)`;
    if (ex) return null;
    return await insertRace(tx, chatId, "evening", new Date(k.at), k.day, null);
  }) as Promise<Race | null>;
}

export async function nextEvening(): Promise<number> {
  const [k] = await sql`
    with t as (select (now() at time zone 'Europe/Kyiv')::date + ${r.EVENING}::time as d)
    select case when d at time zone 'Europe/Kyiv' > now() then d at time zone 'Europe/Kyiv'
                else (d + interval '1 day') at time zone 'Europe/Kyiv' end as at from t`;
  return new Date(k.at).getTime();
}

export async function getRace(id: number): Promise<Race | null> {
  const [row] = await sql`select * from casino.races where id = ${id}`;
  return row ? parse(row) : null;
}
/** The race that is on in the group, else the last one. */
export async function latestRace(chatId: number): Promise<Race | null> {
  const [row] = await sql`select * from casino.races where chat_id = ${chatId} order by id desc limit 1`;
  return row ? parse(row) : null;
}
export async function setMessage(id: number, messageId: number) {
  await sql`update casino.races set message_id = ${messageId} where id = ${id}`;
}
export async function setReminder(id: number, messageId: number) {
  await sql`update casino.races set reminder_id = ${messageId} where id = ${id}`;
}
/** Evening races that start within 2.5 minutes, each returned once. */
export async function takeReminders(): Promise<Race[]> {
  const rows = await sql`
    update casino.races set reminded = true
     where kind = 'evening' and status = 'betting' and not reminded
       and starts_at between now() + interval '20 seconds' and now() + interval '150 seconds'
    returning *`;
  return rows.map(parse);
}
/** Races whose start or finish is due now or within `aheadMs` (timers may get lost when the function restarts). */
export async function dueRaces(aheadMs: number): Promise<Race[]> {
  const rows = await sql`
    select * from casino.races
     where status = 'running' or (status = 'betting' and starts_at <= ${new Date(Date.now() + aheadMs)})`;
  return rows.map(parse);
}

export type ActResult = { ok?: boolean; alert: string; race?: Race };

/** Adds `amount` to the player's bet on a boar: to win, or to come in the first three. */
export function placeBet(id: number, user: { id: number; name: string }, lane: number, kind: r.BetKind, amount: number, chatId: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.races where id = ${id} and chat_id = ${chatId} for update`;
    if (!row) return { alert: "Заїзд не знайдено" };
    const x = parse(row);
    if (x.status !== "betting" || Date.now() > x.starts_at.getTime() - r.CLOSE_MS) return { alert: "Ставки вже закрито" };
    const runner = x.runners[lane];
    if (!runner) return { alert: "Такого кабана немає" };
    const before = x.bets.filter((b) => b.id === user.id).reduce((s, b) => s + b.amount, 0);
    if (before + amount > r.BET_MAX) return { alert: `На один заїзд до ${fmt(r.BET_MAX)} ₴` };
    if (!r.mayPick(x.bets, user.id, lane)) return { alert: `В одному заїзді можна ставити на ${r.BOARS_MAX} кабанів, не більше` };
    if ((await debit(tx, user.id, amount)) === null) return { alert: "Недостатньо коштів. Ще не брав депозит? /deposit" };
    const mine = x.bets.find((b) => b.id === user.id && b.lane === lane && b.kind === kind);
    if (mine) mine.amount += amount;
    else x.bets.push({ id: user.id, name: user.name, lane, kind, amount, odds: r.oddsTable(x.runners)[lane][kind], payout: 0 });
    const [upd] = await tx`
      update casino.races set bets = ${tx.json(x.bets as never)}, updated_at = now() where id = ${id} returning *`;
    return {
      ok: true, race: parse(upd),
      alert: `${fmt(mine?.amount ?? amount)} ₴ на «${runner.name}»${kind === "top" ? " у трійку" : ""}`,
    };
  }) as Promise<ActResult>;
}

/** The start. Returns the race to the one caller that switched it; a race nobody cares about is cancelled. */
export function start(id: number): Promise<Race | null> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.races where id = ${id} for update`;
    if (!row) return null;
    const x = parse(row);
    if (x.status !== "betting" || Date.now() < x.starts_at.getTime()) return null;
    const runs = x.bets.length > 0 || (x.kind === "evening" && x.runners.some((b) => b.ownerId !== null));
    const [upd] = await tx`
      update casino.races set status = ${runs ? "running" : "cancelled"}, updated_at = now() where id = ${id} returning *`;
    return parse(upd);
  }) as Promise<Race | null>;
}

export async function cancelEmpty(id: number) {
  await sql`update casino.races set status = 'cancelled', updated_at = now() where id = ${id} and status = 'betting' and bets = '[]'::jsonb`;
}

/** After the finish: pays bets and owners, writes the boars' records. Only one caller gets the race back. */
export function settle(id: number): Promise<Race | null> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.races where id = ${id} for update`;
    if (!row) return null;
    const x = parse(row);
    if (x.status !== "running" || Date.now() < x.starts_at.getTime() + r.RACE_MS) return null;

    const pay = new Map<number, number>(), add = (who: number, n: number) => pay.set(who, (pay.get(who) ?? 0) + n);
    for (const b of x.bets) {
      b.payout = r.isWon(b, x.finish) ? Math.floor((b.amount * b.odds) / 100) : 0;
      if (b.payout) add(b.id, b.payout);
    }
    const staked = x.bets.reduce((s, b) => s + b.amount, 0);

    // Players first (by id), boars second (by id), like everywhere else: two groups finishing at the
    // same second, or an owner training right now, can't lock each other out.
    const people = [...new Set([...x.bets.map((b) => b.id), ...x.runners.flatMap((b) => b.ownerId ?? [])])];
    await tx`select 1 from casino.players where telegram_id = any(${people}::bigint[]) order by telegram_id for update`;
    const prizes: Prize[] = [];
    const owned = x.runners.filter((b) => b.boarId !== null).sort((a, b) => a.boarId! - b.boarId!);
    for (const b of owned) {
      const place = x.finish.indexOf(b.lane), cut = place === 0 ? Math.floor(staked * r.OWNER_CUT) : 0;
      let purse = 0;
      if (x.kind === "evening") {
        const [first] = await tx`
          update casino.boars set purse_day = (now() at time zone 'Europe/Kyiv')::date
           where id = ${b.boarId} and purse_day is distinct from (now() at time zone 'Europe/Kyiv')::date returning id`;
        if (first) purse = r.PURSE[place] ?? 0;
      }
      const done = await tx`
        update casino.boars set races = races + 1, wins = wins + ${place === 0 ? 1 : 0}, podiums = podiums + ${place < 3 ? 1 : 0},
               earned = earned + ${cut + purse}, last_race_at = now() where id = ${b.boarId} returning id`;
      if (done.length && cut + purse > 0) {
        add(b.ownerId!, cut + purse);
        prizes.push({ ownerId: b.ownerId!, owner: b.owner!, boar: b.name, place, cut, purse });
      }
    }
    prizes.sort((a, b) => a.place - b.place);
    for (const [who, n] of pay) await credit(tx, who, n);
    for (const b of x.bets) {
      await recordRound(tx, {
        telegramId: b.id, chatId: x.chat_id, game: "race", bet: b.amount, payout: b.payout,
        result: { race: x.id, lane: b.lane, kind: b.kind, odds: b.odds, place: x.finish.indexOf(b.lane) + 1 },
      });
    }
    const [upd] = await tx`
      update casino.races set status = 'done', bets = ${tx.json(x.bets as never)}, prizes = ${tx.json(prizes as never)}, updated_at = now()
       where id = ${id} returning *`;
    return parse(upd);
  }) as Promise<Race | null>;
}

// ---------- boars ----------

const BOAR = sql`id, owner_id, name, coat, hat, level, races, wins, podiums, earned,
  coalesce(trained_on = (now() at time zone 'Europe/Kyiv')::date, false) as trained_today`;
const toBoar = (b: Record<string, unknown>): Boar => ({
  id: Number(b.id), owner_id: Number(b.owner_id), name: String(b.name), coat: Number(b.coat), hat: Number(b.hat), level: Number(b.level),
  races: Number(b.races), wins: Number(b.wins), podiums: Number(b.podiums), earned: Number(b.earned), trainedToday: !!b.trained_today,
});

export async function myBoar(userId: number): Promise<Boar | null> {
  const [b] = await sql`select ${BOAR} from casino.boars where owner_id = ${userId}`;
  return b ? toBoar(b) : null;
}

/** The best boars of the group. */
export async function stable(chatId: number, limit = 10) {
  const rows = await sql`
    select b.name, b.coat, b.level, b.races, b.wins, coalesce(p.first_name, p.username, 'Гравець') as owner, b.owner_id
      from casino.boars b join casino.players p on p.telegram_id = b.owner_id
      join casino.group_members m on m.telegram_id = b.owner_id and m.chat_id = ${chatId}
     order by b.wins desc, b.level desc, b.id limit ${limit}`;
  return rows.map((b) => ({ name: b.name, coat: b.coat, level: b.level, races: b.races, wins: b.wins, owner: b.owner, ownerId: Number(b.owner_id) }));
}

export function buyBoar(userId: number, name: string, coat: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    // The debit locks the player's row, so two taps can't buy two boars.
    if ((await debit(tx, userId, r.BOAR_PRICE)) === null) return { alert: `Кабан коштує ${fmt(r.BOAR_PRICE)} ₴, а на рахунку менше` };
    const made = await tx`
      insert into casino.boars (owner_id, name, coat) values (${userId}, ${name}, ${coat}) on conflict (owner_id) do nothing returning id`;
    if (!made.length) { await credit(tx, userId, r.BOAR_PRICE); return { alert: "У тебе вже є кабан" }; }
    return { ok: true, alert: `«${name}» тепер твій!` };
  }) as Promise<ActResult>;
}

/** One level up, once per Kyiv day. */
export function trainBoar(userId: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    await tx`select 1 from casino.players where telegram_id = ${userId} for update`;
    const [b] = await tx`select ${BOAR} from casino.boars where owner_id = ${userId}`;
    if (!b) return { alert: "Спершу купи кабана" };
    if (b.level >= r.LEVEL_MAX) return { alert: "Це вже найсильніший кабан, далі нікуди" };
    if (b.trained_today) return { alert: "На сьогодні досить. Завтра знову" };
    const cost = r.trainCost(b.level);
    if ((await debit(tx, userId, cost)) === null) return { alert: `Тренування коштує ${fmt(cost)} ₴, а на рахунку менше` };
    await tx`
      update casino.boars set level = level + 1, trained_on = (now() at time zone 'Europe/Kyiv')::date where owner_id = ${userId}`;
    return { ok: true, alert: `«${b.name}» тепер ${b.level + 1} рівня` };
  }) as Promise<ActResult>;
}

export async function setLook(userId: number, look: { name: string; coat: number; hat: number }): Promise<ActResult> {
  const done = await sql`
    update casino.boars set name = ${look.name}, coat = ${look.coat}, hat = ${look.hat} where owner_id = ${userId} returning id`;
  return done.length ? { ok: true, alert: "Збережено" } : { alert: "Спершу купи кабана" };
}
