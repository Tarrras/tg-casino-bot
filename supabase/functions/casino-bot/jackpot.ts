import type { Bot } from "grammy";
import { sql } from "./db.ts";
import { credit } from "./wallet.ts";
import { retryNetwork } from "./retry.ts";
import { sendWinVideo } from "./winvideo.ts";

// 💎 Daily group jackpot. 1% of every real bet made in a group (any game, free spins excluded)
// goes into the group's pool, paid by the casino on top, so it changes no game's odds.
// Every day at 21:00 Kyiv time the whole pool goes to one random player who bet since the
// last draw (every player has the same chance). Then the pool starts again from 5 000 ₴.
// pg_cron (casino.jackpot_tick, db/005) calls POST .../casino-bot/jackpot-tick when a draw is due.

export const JACKPOT_RATE = 0.01;
export const JACKPOT_SEED = 5000;
export const DRAW_TIME = "21:00";

const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface JackpotStatus {
  pool: number;          // whole hryvnias the winner would get now
  nextDrawAt: number;    // ms since epoch
  players: number;       // players in tonight's draw
  last: { name: string; amount: number; at: number; players: number } | null;
}

/** Real bets of the group since `since`: free spins don't count. */
const realBets = (chatId: number, since: Date, until?: Date) => sql<{ total: string | null; players: string }[]>`
  select sum(bet) as total, count(distinct telegram_id) as players
    from casino.game_rounds
   where chat_id = ${chatId} and created_at > ${since}
     ${until ? sql`and created_at <= ${until}` : sql``}
     and coalesce(result->>'free', 'false') <> 'true'`;

async function ensure(chatId: number) {
  await sql`
    insert into casino.group_jackpots (chat_id, since, next_draw_at)
    values (${chatId}, now() - interval '24 hours', casino.next_jackpot_draw(now()))
    on conflict (chat_id) do nothing`;
}

export async function jackpotStatus(chatId: number): Promise<JackpotStatus | null> {
  if (chatId >= 0) return null;
  await ensure(chatId);
  const [j] = await sql`select * from casino.group_jackpots where chat_id = ${chatId}`;
  const [s] = await realBets(chatId, new Date(j.since));
  return {
    pool: Math.floor(Number(j.carry) + JACKPOT_RATE * Number(s.total ?? 0)),
    nextDrawAt: new Date(j.next_draw_at).getTime(),
    players: Number(s.players),
    last: j.last_winner_id == null ? null : {
      name: j.last_winner_name ?? "Гравець", amount: Number(j.last_amount),
      at: new Date(j.last_draw_at).getTime(), players: Number(j.last_players ?? 0),
    },
  };
}

// Same check as miniapp.ts, kept here so this module doesn't import the Mini App (and bot.ts) back.
async function isGroupMember(bot: Bot, chatId: number, userId: number): Promise<boolean> {
  try {
    const m = await bot.api.getChatMember(chatId, userId);
    return ["creator", "administrator", "member"].includes(m.status) || (m.status === "restricted" && m.is_member);
  } catch {
    return false;
  }
}

function shuffle<T>(a: T[]): T[] {
  const buf = new Uint32Array(1);
  for (let i = a.length - 1; i > 0; i--) {
    const limit = Math.floor(0x100000000 / (i + 1)) * (i + 1);
    do crypto.getRandomValues(buf); while (buf[0] >= limit);
    const j = buf[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

interface Drawn { chatId: number; winner: { id: number; name: string } | null; amount: number; players: number; nextPool: number }

/** Runs one group's draw if it is due. Returns null if it was not due (or another call ran it). */
async function drawGroup(bot: Bot, chatId: number): Promise<Drawn | null> {
  const [j] = await sql`select * from casino.group_jackpots where chat_id = ${chatId}`;
  if (!j || new Date(j.next_draw_at).getTime() > Date.now()) return null;
  const cutoff = new Date();
  const since = new Date(j.since);

  // Everyone who made a real bet in the group since the last draw has one equal chance.
  const players = await sql<{ telegram_id: string; first_name: string | null; username: string | null }[]>`
    select distinct g.telegram_id, p.first_name, p.username
      from casino.game_rounds g join casino.players p using (telegram_id)
     where g.chat_id = ${chatId} and g.created_at > ${since} and g.created_at <= ${cutoff}
       and coalesce(g.result->>'free', 'false') <> 'true'`;
  let winner: { id: number; name: string } | null = null;
  for (const p of shuffle([...players]).slice(0, 10)) {
    // Someone who left the group can't win its jackpot.
    if (await isGroupMember(bot, chatId, Number(p.telegram_id))) {
      winner = { id: Number(p.telegram_id), name: p.first_name ?? p.username ?? "Гравець" };
      break;
    }
  }

  return await sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.group_jackpots where chat_id = ${chatId} for update`;
    if (new Date(row.next_draw_at).getTime() > Date.now()) return null; // already drawn
    if (!winner) {
      // Nobody to pay: the pool keeps growing until tomorrow.
      await tx`update casino.group_jackpots set next_draw_at = casino.next_jackpot_draw(now()), updated_at = now()
                where chat_id = ${chatId}`;
      return { chatId, winner: null, amount: 0, players: 0, nextPool: 0 };
    }
    const [s] = await tx<{ total: string | null }[]>`
      select sum(bet) as total from casino.game_rounds
       where chat_id = ${chatId} and created_at > ${new Date(row.since)} and created_at <= ${cutoff}
         and coalesce(result->>'free', 'false') <> 'true'`;
    const pool = Number(row.carry) + JACKPOT_RATE * Number(s.total ?? 0);
    const amount = Math.floor(pool);
    const carry = JACKPOT_SEED + (pool - amount);
    if (amount > 0) await credit(tx, winner.id, amount);
    await tx`
      update casino.group_jackpots
         set carry = ${carry.toFixed(2)}, since = ${cutoff}, next_draw_at = casino.next_jackpot_draw(now()),
             last_winner_id = ${winner.id}, last_winner_name = ${winner.name}, last_amount = ${amount},
             last_draw_at = now(), last_players = ${players.length}, updated_at = now()
       where chat_id = ${chatId}`;
    return { chatId, winner, amount, players: players.length, nextPool: Math.floor(carry) };
  }) as Drawn | null;
}

/** Runs every due draw and announces the winners. Safe to call any number of times. */
export async function drawDue(bot: Bot): Promise<number> {
  const due = await sql<{ chat_id: string }[]>`select chat_id from casino.group_jackpots where next_draw_at <= now()`;
  let done = 0;
  const videos: Promise<void>[] = []; // sent side by side, so one group's video never delays another group's draw
  for (const { chat_id } of due) {
    const chatId = Number(chat_id);
    try {
      const d = await drawGroup(bot, chatId);
      if (!d?.winner) continue;
      done++;
      const who = `<a href="tg://user?id=${d.winner.id}">${esc(d.winner.name)}</a>`;
      const msg = await retryNetwork(() => bot.api.sendMessage(chatId,
        `💎 <b>Джекпот дня!</b>\n\n${who} забирає <b>${fmt(d.amount)} ₴</b> 🎉\n` +
          `Розігрували серед ${d.players} ${plural(d.players, "гравця", "гравців", "гравців")}, що грали з минулого розіграшу.\n\n` +
          `Новий банк уже ${fmt(d.nextPool)} ₴, наступний розіграш завтра о ${DRAW_TIME}. ` +
          `Кожна ставка в групі докидає ${JACKPOT_RATE * 100}% у банк: /jackpot`,
        { parse_mode: "HTML" },
      )).catch((e) => console.error("jackpot: announce failed:", e instanceof Error ? e.message : String(e)));
      if (msg) videos.push(sendWinVideo(bot.api, chatId, msg.message_id));
    } catch (e) {
      console.error("jackpot: draw failed:", e instanceof Error ? e.message : String(e));
    }
  }
  await Promise.all(videos);
  return done;
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** The /jackpot message. */
export function renderJackpot(s: JackpotStatus): string {
  const mins = Math.max(0, Math.round((s.nextDrawAt - Date.now()) / 60000));
  const left = mins >= 60 ? `${Math.floor(mins / 60)} год ${mins % 60} хв` : `${mins} хв`;
  const lines = [
    `💎 <b>Джекпот групи: ${fmt(s.pool)} ₴</b>`,
    "",
    `⏰ Розіграш щодня о ${DRAW_TIME} (за Києвом), до нього ${left}.`,
    `👥 У розіграші: ${s.players} ${plural(s.players, "гравець", "гравці", "гравців")}.`,
    "",
    `Кожна ставка в будь-якій грі цієї групи докидає ${JACKPOT_RATE * 100}% у банк (за рахунок казино, твій виграш не зменшується). ` +
      `Увечері весь банк отримує один випадковий гравець з тих, хто зробив хоч одну ставку з минулого розіграшу. Шанси в усіх рівні.`,
  ];
  if (s.last) lines.push("", `Минулого разу: ${esc(s.last.name)} забрав ${fmt(s.last.amount)} ₴ 🏆`);
  return lines.join("\n");
}
