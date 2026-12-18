import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";

// ✈️ Літачок (a crash game): one round at a time per group. Everybody bets during BETTING_SEC, then the multiplier
// grows from ×1.00 until the round's crash point. Whoever cashes out before it multiplies the bet.
//
// Fair play: the crash point comes from a random seed made with crypto randomness when the round
// opens. The page shows sha256(seed) before anyone bets and the seed itself after the crash, so
// anyone can check that the crash point was fixed in advance (crashCentsFromSeed below).
//
// Money is kept in whole hryvnias, multipliers in hundredths ("cents": 237 = ×2.37).

export const BETTING_SEC = 15;
export const BET_MIN = 10;
export const BET_MAX = 100_000;
export const CHIPS = [100, 500, 1000, 5000];
/** Growth per millisecond: ×2 after ~9.9 s, ×10 after ~33 s, ×100 after ~66 s. */
export const GROWTH = 0.00007;
/** Return to player: P(crash ≥ x) = 0.97 / x, so any cash-out target returns 97% on average. */
export const RTP = 0.97;
export const MAX_CENTS = 10_000; // ×100 cap
export const AUTO_MIN = 101;     // ×1.01

// ---------- pure math (tested in crash_test.ts) ----------

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newSeed(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Crash point in hundredths: r = first 52 bits of sha256(seed) / 2^52, point = ⌊97 / (1 − r)⌋, from 100 to 10 000. */
export async function crashCentsFromSeed(seed: string): Promise<number> {
  const h = await sha256Hex(seed);
  const r = parseInt(h.slice(0, 13), 16) / 2 ** 52;
  const cents = Math.floor((100 * RTP) / (1 - r));
  return Math.min(MAX_CENTS, Math.max(100, cents));
}

/** Multiplier (hundredths) shown `ms` after take-off. */
export function centsAt(ms: number): number {
  if (ms <= 0) return 100;
  return Math.floor(100 * Math.exp(GROWTH * ms));
}

/** Milliseconds from take-off until the rocket explodes at `cents`. */
export function flightMs(cents: number): number {
  return Math.ceil(Math.log(cents / 100) / GROWTH);
}

export const fmtX = (cents: number) => `×${(cents / 100).toFixed(2)}`;

// ---------- rounds in the database ----------

export interface CrashBet {
  id: number; name: string; amount: number;
  auto: number | null;   // auto cash-out target, hundredths
  out: number | null;    // multiplier the player cashed out at, hundredths
  payout: number;        // money paid back (stake included)
  slot?: number;         // 0 or 1: a player may hold two independent bets in a round (missing = 0)
}

export const SLOTS = 2;
const slotOf = (b: CrashBet) => b.slot ?? 0;

export interface Round {
  id: number; chat_id: number; message_id: number | null; created_by: number;
  status: "betting" | "flying" | "crashed" | "cancelled";
  bets: CrashBet[]; seed: string; hash: string; crash_cents: number;
  starts_at: Date; created_at: Date;
}

function parse(row: Record<string, unknown>): Round {
  return {
    id: Number(row.id), chat_id: Number(row.chat_id),
    message_id: row.message_id == null ? null : Number(row.message_id),
    created_by: Number(row.created_by), status: row.status as Round["status"],
    bets: row.bets as CrashBet[], seed: String(row.seed), hash: String(row.hash),
    crash_cents: Number(row.crash_cents), starts_at: new Date(row.starts_at as string),
    created_at: new Date(row.created_at as string),
  };
}

/** When the rocket explodes (ms since epoch). */
export const crashAt = (r: Round) => r.starts_at.getTime() + flightMs(r.crash_cents);

/** Where the round really is now, whatever its stored status says. */
export function phaseOf(r: Round, now = Date.now()): Round["status"] {
  if (r.status === "crashed" || r.status === "cancelled") return r.status;
  if (now < r.starts_at.getTime()) return "betting";
  return now >= crashAt(r) ? "crashed" : "flying";
}

/** A bet whose auto target is already behind the current multiplier counts as cashed out. */
export function effectiveOut(b: CrashBet, cur: number): number | null {
  if (b.out != null) return b.out;
  if (b.auto != null && b.auto <= cur) return b.auto;
  return null;
}

export type OpenResult = { kind: "created" | "exists"; round: Round };

export function openRound(chatId: number, userId: number): Promise<OpenResult> {
  return sql.begin(async (tx) => {
    const [ex] = await tx`
      select * from casino.crash_rounds where chat_id = ${chatId} and status in ('betting', 'flying') for update`;
    if (ex) return { kind: "exists", round: parse(ex) } as OpenResult;
    const seed = newSeed();
    const [row] = await tx`
      insert into casino.crash_rounds (chat_id, created_by, seed, hash, crash_cents, starts_at)
      values (${chatId}, ${userId}, ${seed}, ${await sha256Hex(seed)}, ${await crashCentsFromSeed(seed)},
              ${new Date(Date.now() + BETTING_SEC * 1000)})
      returning *`;
    return { kind: "created", round: parse(row) } as OpenResult;
  }) as Promise<OpenResult>;
}

export async function getRound(id: number): Promise<Round | null> {
  const [row] = await sql`select * from casino.crash_rounds where id = ${id}`;
  return row ? parse(row) : null;
}

/** The group's running round, else its last one. */
export async function latestRound(chatId: number): Promise<Round | null> {
  const [row] = await sql`select * from casino.crash_rounds where chat_id = ${chatId} order by id desc limit 1`;
  return row ? parse(row) : null;
}

/** Crash points of the group's last rounds, newest first. */
export async function history(chatId: number, limit = 12): Promise<number[]> {
  const rows = await sql<{ crash_cents: number }[]>`
    select crash_cents from casino.crash_rounds where chat_id = ${chatId} and status = 'crashed'
     order by id desc limit ${limit}`;
  return rows.map((r) => Number(r.crash_cents));
}

export async function setMessage(id: number, messageId: number) {
  await sql`update casino.crash_rounds set message_id = ${messageId} where id = ${id}`;
}

export type ActResult = { alert: string; round?: Round; due?: boolean; ok?: boolean };

/** Adds `amount` to the player's bet in `slot` (up to two bets per player per round). `auto` sets or clears its auto cash-out. */
export function placeBet(
  id: number, user: { id: number; name: string }, amount: number, auto?: number | null, slot = 0,
): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.crash_rounds where id = ${id} for update`;
    if (!row) return { alert: "Раунд не знайдено" };
    const r = parse(row);
    if (phaseOf(r) !== "betting") return { alert: "Ставки закрито, літачок уже в небі", due: r.status === "betting" };
    const mine = r.bets.find((b) => b.id === user.id && slotOf(b) === slot);
    if ((mine?.amount ?? 0) + amount > BET_MAX) return { alert: `Ставка в раунді до ${BET_MAX.toLocaleString("uk-UA")} ₴` };
    if ((await debit(tx, user.id, amount)) === null) return { alert: "Недостатньо коштів. Ще не брав депозит? /deposit" };
    if (mine) {
      mine.amount += amount;
      if (auto !== undefined) mine.auto = auto;
    } else {
      r.bets.push({ id: user.id, name: user.name, amount, auto: auto ?? null, out: null, payout: 0, slot });
    }
    const [upd] = await tx`
      update casino.crash_rounds set bets = ${tx.json(r.bets as never)}, updated_at = now() where id = ${id} returning *`;
    const total = mine?.amount ?? amount;
    const a = auto ?? mine?.auto;
    return { ok: true, alert: `Ставка ${total.toLocaleString("uk-UA")} ₴ прийнята${a ? `, авто ${fmtX(a)}` : ""}`, round: parse(upd) };
  }) as Promise<ActResult>;
}

/** Changes only the auto cash-out of an existing bet, while betting is open. */
export function setAuto(id: number, userId: number, auto: number | null, slot = 0): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.crash_rounds where id = ${id} for update`;
    if (!row) return { alert: "Раунд не знайдено" };
    const r = parse(row);
    if (phaseOf(r) !== "betting") return { alert: "Літачок уже в небі" };
    const mine = r.bets.find((b) => b.id === userId && slotOf(b) === slot);
    if (!mine) return { alert: "Спершу зроби ставку" };
    mine.auto = auto;
    const [upd] = await tx`
      update casino.crash_rounds set bets = ${tx.json(r.bets as never)}, updated_at = now() where id = ${id} returning *`;
    return { ok: true, alert: auto ? `Авто-виведення на ${fmtX(auto)}` : "Авто-виведення вимкнено", round: parse(upd) };
  }) as Promise<ActResult>;
}

/** Cashes the player's bet in `slot` (or all their bets, from the chat button) out at the multiplier of this very moment (server time). */
export function cashOut(id: number, userId: number, slot?: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.crash_rounds where id = ${id} for update`;
    if (!row) return { alert: "Раунд не знайдено" };
    const r = parse(row);
    const now = Date.now();
    const phase = phaseOf(r, now);
    if (phase === "betting") return { alert: "Літачок ще не злетів" };
    if (phase !== "flying") return { alert: `✈️💨 Запізно, літачок полетів на ${fmtX(r.crash_cents)}`, due: r.status !== "crashed" && r.status !== "cancelled" };
    const mine = r.bets.filter((b) => b.id === userId && (slot === undefined || slotOf(b) === slot));
    if (!mine.length) return { alert: "Ти не ставив у цьому раунді" };
    const cur = centsAt(now - r.starts_at.getTime());
    if (cur >= r.crash_cents) return { alert: `✈️💨 Запізно, літачок полетів на ${fmtX(r.crash_cents)}`, due: true };
    const open = mine.filter((b) => b.out == null);
    if (!open.length) return { alert: `Ти вже забрав на ${fmtX(mine[0].out!)}` };
    let paid = 0, staked = 0;
    for (const b of open) {
      b.out = effectiveOut(b, cur) ?? cur; // an auto target that was passed pays at the target
      b.payout = Math.floor((b.amount * b.out) / 100);
      paid += b.payout;
      staked += b.amount;
    }
    await credit(tx, userId, paid);
    const [upd] = await tx`
      update casino.crash_rounds set bets = ${tx.json(r.bets as never)}, updated_at = now() where id = ${id} returning *`;
    const xs = open.map((b) => fmtX(b.out!)).join(" і ");
    return { ok: true, alert: `✅ Забрав на ${xs}: +${(paid - staked).toLocaleString("uk-UA")} ₴`, round: parse(upd) };
  }) as Promise<ActResult>;
}

/** Take-off: returns the round to the one caller that switched it (or cancelled it when nobody bet). */
export function takeOff(id: number): Promise<Round | null> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.crash_rounds where id = ${id} for update`;
    if (!row) return null;
    const r = parse(row);
    if (r.status !== "betting" || Date.now() < r.starts_at.getTime()) return null;
    const status = r.bets.length ? "flying" : "cancelled";
    const [upd] = await tx`update casino.crash_rounds set status = ${status}, updated_at = now() where id = ${id} returning *`;
    return parse(upd);
  }) as Promise<Round | null>;
}

/** After the crash: pays auto cash-outs, records every bet, reveals the seed. Only one caller gets the round. */
export function settle(id: number): Promise<Round | null> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.crash_rounds where id = ${id} for update`;
    if (!row) return null;
    const r = parse(row);
    if (r.status === "crashed" || r.status === "cancelled") return null;
    if (Date.now() < crashAt(r)) return null;
    if (!r.bets.length) {
      const [upd] = await tx`update casino.crash_rounds set status = 'cancelled', updated_at = now() where id = ${id} returning *`;
      return parse(upd);
    }
    for (const b of r.bets) {
      if (b.out == null && b.auto != null && b.auto < r.crash_cents) {
        b.out = b.auto;
        b.payout = Math.floor((b.amount * b.auto) / 100);
        await credit(tx, b.id, b.payout);
      }
      await recordRound(tx, {
        telegramId: b.id, chatId: r.chat_id, game: "crash", bet: b.amount, payout: b.payout,
        result: { round: r.id, crash: r.crash_cents, out: b.out, auto: b.auto },
      });
    }
    const [upd] = await tx`
      update casino.crash_rounds set status = 'crashed', bets = ${tx.json(r.bets as never)},
             crashed_at = ${new Date(crashAt(r))}, updated_at = now()
       where id = ${id} returning *`;
    return parse(upd);
  }) as Promise<Round | null>;
}

/** Parses "2", "2.5", "x2,5", "×3" into hundredths (null if not a valid target). */
export function parseAuto(text: string | undefined): number | null {
  const t = (text ?? "").trim().toLowerCase().replace(/^[x×х]/, "").replace(",", ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents >= AUTO_MIN && cents <= MAX_CENTS ? cents : null;
}
