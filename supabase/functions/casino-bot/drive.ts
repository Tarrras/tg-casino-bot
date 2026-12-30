import { sql } from "./db.ts";
import { credit, debit } from "./wallet.ts";
// The physics, the cars and the maps are the very files the Mini App page runs, so both see the same race.
// @deno-types="./drivelib.d.ts"
import { replay, tapeTicks } from "../../../miniapp/drive/replay.js";
// @deno-types="./drivelib.d.ts"
import { CARS, FINISHES, PAINT_PRICE, PAINTS, PARTS } from "../../../miniapp/drive/garage.js";
// @deno-types="./drivelib.d.ts"
import { FULL_RACES, GIFT, LATER } from "../../../miniapp/drive/rules.js";
// @deno-types="./drivelib.d.ts"
import { mapById } from "../../../miniapp/drive/maps.js";

// 🏎 «Жерсть»: cars bought with the casino's money, races against seven rivals. The page drives the race and sends only the
// player's inputs; the server drives it again from the seed it gave out and pays what comes out of that.

const PIECE = 3000; // ticks per request: a whole race may be too much work for one call of an Edge Function
const EARLY_MS = 3000; // how much sooner than its own length a race may come back
const MAX_AGE_MS = 2 * 3600_000;
const NO_MONEY = "Недостатньо коштів. Ще не брав депозит? /deposit";

export interface OwnCar { color: number; finish: number; parts: Record<string, string>; stock: string[] }
export interface Garage { car: string; cars: Record<string, OwnCar>; racesToday: number }
export type Done = { ok?: boolean; alert?: string };

const factory = (id: string): OwnCar => {
  const c = CARS.find((x) => x.id === id)!, kit = c.kit ?? {};
  return { color: PAINTS[c.paint ?? 0], finish: c.finish ?? 0, parts: { ...kit }, stock: Object.entries(kit).map(([k, v]) => `${k}:${v}`) };
};
const TODAY = sql`(date_trunc('day', now() at time zone 'Europe/Kyiv') at time zone 'Europe/Kyiv')`;

/** The player's cars. Whoever comes for the first time gets one for free, so that also a broke player can earn. */
export async function garage(userId: number): Promise<Garage> {
  let [p] = await sql<{ car: string }[]>`select car from casino.drive_players where telegram_id = ${userId}`;
  if (!p) {
    const g = factory(GIFT);
    await sql.begin(async (tx) => {
      await tx`insert into casino.drive_cars (telegram_id, car, color, finish, parts, stock)
        values (${userId}, ${GIFT}, ${g.color}, ${g.finish}, ${sql.json(g.parts)}, ${sql.json(g.stock)}) on conflict do nothing`;
      await tx`insert into casino.drive_players (telegram_id, car) values (${userId}, ${GIFT}) on conflict do nothing`;
    });
    p = { car: GIFT };
  }
  const rows = await sql<(OwnCar & { car: string })[]>`select car, color, finish, parts, stock from casino.drive_cars where telegram_id = ${userId}`;
  return { car: p.car, cars: Object.fromEntries(rows.map(({ car, ...o }) => [car, o])), racesToday: await racesToday(userId) };
}

async function racesToday(userId: number): Promise<number> {
  const [n] = await sql<{ n: number }[]>`
    select count(*)::int as n from casino.drive_runs where telegram_id = ${userId} and status = 'done' and finished_at >= ${TODAY}`;
  return n.n;
}

class Refused extends Error {}
/** Runs `fn` in a transaction; a Refused inside rolls everything back and becomes the answer. */
async function deal(fn: (tx: Parameters<Parameters<typeof sql.begin>[1]>[0]) => Promise<Done>): Promise<Done> {
  try { return await sql.begin(fn) as Done; } catch (e) { if (e instanceof Refused) return { alert: e.message }; throw e; }
}
type Tx = Parameters<Parameters<typeof deal>[0]>[0];
async function lockCar(tx: Tx, userId: number, car: string): Promise<OwnCar> {
  const [row] = await tx<OwnCar[]>`select color, finish, parts, stock from casino.drive_cars where telegram_id = ${userId} and car = ${car} for update`;
  if (!row) throw new Refused("Цього авто немає в гаражі");
  return row;
}

export function buyCar(userId: number, id: string): Promise<Done> {
  const car = CARS.find((c) => c.id === id);
  if (!car) return Promise.resolve({ alert: "Такого авто немає" });
  return deal(async (tx) => {
    const f = factory(id);
    const [row] = await tx`insert into casino.drive_cars (telegram_id, car, color, finish, parts, stock)
      values (${userId}, ${id}, ${f.color}, ${f.finish}, ${sql.json(f.parts)}, ${sql.json(f.stock)}) on conflict do nothing returning car`;
    if (!row) throw new Refused("Це авто вже твоє");
    if ((await debit(tx, userId, car.price)) === null) throw new Refused(NO_MONEY);
    await tx`update casino.drive_players set car = ${id} where telegram_id = ${userId}`;
    return { ok: true, alert: `${car.name} тепер твоя` };
  });
}

/** Puts a part on the car; buys it first if it is not in the garage yet. */
export function fitPart(userId: number, car: string, key: string): Promise<Done> {
  const part = PARTS.get(key);
  if (!part) return Promise.resolve({ alert: "Такої деталі немає" });
  return deal(async (tx) => {
    const own = await lockCar(tx, userId, car), has = own.stock.includes(key);
    if (!has && (await debit(tx, userId, part.price)) === null) throw new Refused(NO_MONEY);
    await tx`update casino.drive_cars set parts = ${sql.json({ ...own.parts, [part.slot]: part.id })}, stock = ${sql.json(has ? own.stock : [...own.stock, key])}
      where telegram_id = ${userId} and car = ${car}`;
    return { ok: true };
  });
}

export function takeOff(userId: number, car: string, slot: string): Promise<Done> {
  return deal(async (tx) => {
    const parts = { ...(await lockCar(tx, userId, car)).parts };
    delete parts[slot];
    await tx`update casino.drive_cars set parts = ${sql.json(parts)} where telegram_id = ${userId} and car = ${car}`;
    return { ok: true };
  });
}

export function paint(userId: number, car: string, color: number, finish: number): Promise<Done> {
  if (!PAINTS.includes(color) || !FINISHES[finish]) return Promise.resolve({ alert: "Такої фарби немає" });
  return deal(async (tx) => {
    const own = await lockCar(tx, userId, car);
    const price = (own.color !== color ? PAINT_PRICE : 0) + (own.finish !== finish ? FINISHES[finish][1] : 0);
    if (price && (await debit(tx, userId, price)) === null) throw new Refused(NO_MONEY);
    await tx`update casino.drive_cars set color = ${color}, finish = ${finish} where telegram_id = ${userId} and car = ${car}`;
    return { ok: true };
  });
}

// ---------- races ----------

export interface Started { id: number; seed: number; part: number; map: string; car: string }

/** A new race with a seed of its own. The one that was left on the road before is over. */
export function start(userId: number, chatId: number | null, car: string, map: string): Promise<Done & { run?: Started }> {
  if (!mapById(map)) return Promise.resolve({ alert: "Такої траси немає" });
  return deal(async (tx) => {
    const own = await lockCar(tx, userId, car), seed = crypto.getRandomValues(new Int32Array(1))[0] & 0x7fffffff;
    await tx`update casino.drive_runs set status = 'void', tape = null, state = null where telegram_id = ${userId} and status in ('open', 'checking')`;
    const [n] = await tx<{ n: number }[]>`
      select count(*)::int as n from casino.drive_runs where telegram_id = ${userId} and status = 'done' and finished_at >= ${TODAY}`;
    const part = n.n < FULL_RACES ? 1 : LATER;
    await tx`update casino.drive_players set car = ${car} where telegram_id = ${userId}`;
    const [row] = await tx<{ id: string }[]>`
      insert into casino.drive_runs (telegram_id, chat_id, map, car, parts, seed, part)
      values (${userId}, ${chatId}, ${map}, ${car}, ${sql.json(own.parts)}, ${seed}, ${part}) returning id`;
    return { ok: true, run: { id: Number(row.id), seed, part, map, car } };
  });
}

export interface Result { place: number; time: number; smash: number; prize: number; bonus: number; total: number; record: boolean; beaten: string | null; map: string; car: string }
export type Checked = Done & { more?: boolean; result?: Result };

/** Takes the tape of a race and drives it again, a piece per call: call it (without the tape) until `more` is gone. */
export async function check(userId: number, id: number, tape?: unknown): Promise<Checked> {
  const [run] = await sql`select * from casino.drive_runs where id = ${id} and telegram_id = ${userId}`;
  if (!run || run.status === "void") return { alert: "Цей заїзд уже не дійсний" };
  if (run.status === "done") return { ok: true, result: await outcome(run, false, null) };
  if (run.status === "open") {
    const ticks = tapeTicks(tape), age = Date.now() - new Date(run.started_at).getTime();
    if (!ticks || age > MAX_AGE_MS || age < (ticks * 1000) / 60 - EARLY_MS) {
      await sql`update casino.drive_runs set status = 'void' where id = ${id} and status = 'open'`;
      return { alert: "Заїзд не зараховано" };
    }
    const [ok] = await sql`update casino.drive_runs set status = 'checking', tape = ${sql.json(tape as never)} where id = ${id} and status = 'open' returning id`;
    if (!ok) return { more: true };
    run.tape = tape;
  }
  const out = replay({ map: run.map, car: run.car, parts: run.parts, seed: run.seed, tape: run.tape, part: Number(run.part) }, run.state, PIECE);
  if (out && "state" in out) {
    // Whoever else works on the same piece writes the same thing.
    await sql`update casino.drive_runs set state = ${out.state}, ticks = ${out.ticks} where id = ${id} and status = 'checking' and ticks = ${run.ticks}`;
    return { more: true };
  }
  if (!out || !out.place) {
    await sql`update casino.drive_runs set status = 'void', tape = null, state = null where id = ${id} and status = 'checking'`;
    return { alert: "Заїзд не зараховано" };
  }
  return await sql.begin(async (tx) => {
    // The best time of the group before this race, to see whether the record falls.
    const [best] = run.chat_id === null ? [] : await tx<{ time_ticks: number; telegram_id: string; first_name: string | null }[]>`
      select r.time_ticks, r.telegram_id, p.first_name from casino.drive_runs r join casino.players p using (telegram_id)
       where r.chat_id = ${run.chat_id} and r.map = ${run.map} and r.status = 'done' order by r.time_ticks, r.id limit 1`;
    const [paid] = await tx`
      update casino.drive_runs set status = 'done', tape = null, state = null, ticks = ${out.ticks}, place = ${out.place}, time_ticks = ${out.time},
             smash = ${Math.round(out.smash)}, prize = ${out.prize}, bonus = ${out.bonus}, finished_at = now()
       where id = ${id} and status = 'checking' returning *`;
    if (!paid) return { more: true }; // another call was quicker and has paid; the next one gets the result
    if (out.total > 0) await credit(tx, userId, out.total);
    const record = run.chat_id !== null && (!best || out.time < best.time_ticks);
    return { ok: true, result: await outcome(paid, record, record && best && Number(best.telegram_id) !== userId ? best.first_name ?? "хтось" : null) };
  }) as Checked;
}
// deno-lint-ignore no-explicit-any
const outcome = (r: any, record: boolean, beaten: string | null): Promise<Result> => Promise.resolve({
  place: r.place, time: r.time_ticks / 60, smash: r.smash, prize: Number(r.prize), bonus: Number(r.bonus), total: Number(r.prize) + Number(r.bonus), record, beaten, map: r.map, car: r.car,
});

export interface TrackRecord { map: string; name: string; car: string; time: number; mine: boolean }
/** The best time on every track, in this group. */
export async function records(chatId: number, userId: number): Promise<TrackRecord[]> {
  const rows = await sql<{ map: string; first_name: string | null; car: string; time_ticks: number; telegram_id: string }[]>`
    select distinct on (r.map) r.map, p.first_name, r.car, r.time_ticks, r.telegram_id
      from casino.drive_runs r join casino.players p using (telegram_id)
     where r.chat_id = ${chatId} and r.status = 'done' order by r.map, r.time_ticks, r.id`;
  return rows.map((r) => ({ map: r.map, name: r.first_name ?? "хтось", car: r.car, time: r.time_ticks / 60, mine: Number(r.telegram_id) === userId }));
}
/** The best drivers of the group for the chat message: money won and first places. */
export function drivers(chatId: number, limit = 5) {
  return sql<{ first_name: string | null; won: string; wins: number; races: number }[]>`
    select p.first_name, sum(r.prize + r.bonus) as won, count(*) filter (where r.place = 1)::int as wins, count(*)::int as races
      from casino.drive_runs r join casino.players p using (telegram_id)
     where r.chat_id = ${chatId} and r.status = 'done' group by p.telegram_id, p.first_name order by won desc limit ${limit}`;
}
