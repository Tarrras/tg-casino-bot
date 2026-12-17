import { InlineKeyboard } from "grammy";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";

export const ROUND_SEC = 30;
export const CHIPS = [100, 500, 1000, 5000];
export const DEFAULT_CHIP = 500;

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const colorOf = (n: number) => (n === 0 ? "🟢" : RED.has(n) ? "🔴" : "⚫");

/** Outside bets and their labels. A straight number bet uses kind "n<number>". */
export const KINDS: Record<string, string> = {
  red: "🔴 Червоне", black: "⚫ Чорне", even: "Парне", odd: "Непарне",
  low: "1–18", high: "19–36", d1: "1–12", d2: "13–24", d3: "25–36", zero: "🟢 Зеро",
};

export function kindLabel(kind: string): string {
  return KINDS[kind] ?? (kind.startsWith("n") ? `Число ${kind.slice(1)}` : kind);
}

/** Total returned for a winning bet (stake included); 0 if it loses. European wheel, single zero. */
export function payoutFor(kind: string, n: number, amount: number): number {
  const win = (() => {
    switch (kind) {
      case "red": return n !== 0 && RED.has(n);
      case "black": return n !== 0 && !RED.has(n);
      case "even": return n !== 0 && n % 2 === 0;
      case "odd": return n % 2 === 1;
      case "low": return n >= 1 && n <= 18;
      case "high": return n >= 19;
      case "d1": return n >= 1 && n <= 12;
      case "d2": return n >= 13 && n <= 24;
      case "d3": return n >= 25;
      case "zero": return n === 0;
      default: return kind.startsWith("n") && Number(kind.slice(1)) === n;
    }
  })();
  if (!win) return 0;
  if (kind === "d1" || kind === "d2" || kind === "d3") return amount * 3;
  if (kind === "zero" || kind.startsWith("n")) return amount * 36;
  return amount * 2;
}

/** Parses what a player typed after /bet: "red", "червоне", "17", "1-12" … */
export function parseKind(text: string): string | null {
  const t = text.toLowerCase().replace("–", "-").trim();
  const map: Record<string, string> = {
    red: "red", "червоне": "red", "черв": "red", "🔴": "red",
    black: "black", "чорне": "black", "чорн": "black", "⚫": "black",
    even: "even", "парне": "even", odd: "odd", "непарне": "odd",
    "1-18": "low", "19-36": "high", "1-12": "d1", "13-24": "d2", "25-36": "d3",
    zero: "zero", "зеро": "zero",
  };
  if (map[t]) return map[t];
  const n = Number(t);
  if (Number.isInteger(n) && n >= 0 && n <= 36) return n === 0 ? "zero" : `n${n}`;
  return null;
}

/** Bet kinds the Mini App may send: the outside bets and straight numbers 1..36 ("n17"). */
export function isKind(kind: string): boolean {
  if (kind in KINDS) return true;
  const m = /^n(\d{1,2})$/.exec(kind);
  return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 36;
}

export function spinNumber(): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 37) * 37;
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % 37;
}

export interface Bet { id: number; name: string; kind: string; amount: number; payout?: number }
export interface Round {
  id: number; chat_id: number; message_id: number | null; created_by: number;
  status: "open" | "spinning" | "done"; bets: Bet[]; chips: Record<string, number>;
  result: number | null; closes_at: Date;
}

function parse(row: Record<string, unknown>): Round {
  return {
    id: Number(row.id), chat_id: Number(row.chat_id),
    message_id: row.message_id == null ? null : Number(row.message_id),
    created_by: Number(row.created_by), status: row.status as Round["status"],
    bets: row.bets as Bet[], chips: row.chips as Record<string, number>,
    result: row.result == null ? null : Number(row.result), closes_at: new Date(row.closes_at as string),
  };
}

export type OpenResult = { kind: "created" | "exists"; round: Round };

export function openRound(chatId: number, userId: number): Promise<OpenResult> {
  return sql.begin(async (tx) => {
    const [ex] = await tx`select * from casino.roulette_rounds where chat_id = ${chatId} and status <> 'done' for update`;
    if (ex) return { kind: "exists", round: parse(ex) } as OpenResult;
    const [row] = await tx`
      insert into casino.roulette_rounds (chat_id, created_by, closes_at)
      values (${chatId}, ${userId}, now() + make_interval(secs => ${ROUND_SEC}))
      returning *`;
    return { kind: "created", round: parse(row) } as OpenResult;
  }) as Promise<OpenResult>;
}

export async function getRound(id: number): Promise<Round | null> {
  const [row] = await sql`select * from casino.roulette_rounds where id = ${id}`;
  return row ? parse(row) : null;
}

/** The group's newest round (open, spinning or the last finished one). */
export async function latestRound(chatId: number): Promise<Round | null> {
  const [row] = await sql`select * from casino.roulette_rounds where chat_id = ${chatId} order by id desc limit 1`;
  return row ? parse(row) : null;
}

export async function setMessage(id: number, messageId: number) {
  await sql`update casino.roulette_rounds set message_id = ${messageId} where id = ${id}`;
}

export type ActResult = { alert: string; round?: Round; due?: boolean };

export function setChip(id: number, userId: number, chip: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.roulette_rounds where id = ${id} for update`;
    if (!row) return { alert: "Раунд не знайдено" };
    const r = parse(row);
    if (r.status !== "open") return { alert: "Ставки закрито" };
    r.chips[String(userId)] = chip;
    await tx`update casino.roulette_rounds set chips = ${tx.json(r.chips)} where id = ${id}`;
    return { alert: `Твоя фішка: ${chip} ₴. Тепер тисни, на що ставиш` };
  }) as Promise<ActResult>;
}

export function placeBet(id: number, user: { id: number; name: string }, kind: string, amount?: number): Promise<ActResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.roulette_rounds where id = ${id} for update`;
    if (!row) return { alert: "Раунд не знайдено" };
    const r = parse(row);
    if (r.status !== "open") return { alert: "Ставки закрито" };
    if (Date.now() >= r.closes_at.getTime()) return { alert: "Час на ставки вийшов", due: true };
    const amt = amount ?? r.chips[String(user.id)] ?? DEFAULT_CHIP;
    if ((await debit(tx, user.id, amt)) === null) return { alert: "Недостатньо коштів. Ще не брав депозит? /deposit" };
    const same = r.bets.find((b) => b.id === user.id && b.kind === kind);
    if (same) same.amount += amt;
    else r.bets.push({ id: user.id, name: user.name, kind, amount: amt });
    const [upd] = await tx`update casino.roulette_rounds set bets = ${tx.json(r.bets as never)}, updated_at = now() where id = ${id} returning *`;
    return { alert: `Ставка ${amt} ₴ на ${kindLabel(kind)} прийнята`, round: parse(upd) };
  }) as Promise<ActResult>;
}

/** Locks the round for spinning. Returns it only to the one caller that wins the race. */
export function startSpin(id: number, force = false): Promise<Round | null> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.roulette_rounds where id = ${id} for update`;
    if (!row) return null;
    const r = parse(row);
    if (r.status !== "open") return null;
    if (!force && Date.now() < r.closes_at.getTime()) return null;
    await tx`update casino.roulette_rounds set status = 'spinning', updated_at = now() where id = ${id}`;
    r.status = "spinning";
    return r;
  }) as Promise<Round | null>;
}

export function settle(r: Round, n: number): Promise<Round> {
  return sql.begin(async (tx) => {
    for (const b of r.bets) {
      b.payout = payoutFor(b.kind, n, b.amount);
      if (b.payout > 0) await credit(tx, b.id, b.payout);
      await recordRound(tx, {
        telegramId: b.id, chatId: r.chat_id, game: "roulette", bet: b.amount, payout: b.payout,
        result: { number: n, kind: b.kind, round: r.id },
      });
    }
    const [row] = await tx`
      update casino.roulette_rounds set status = 'done', result = ${n}, bets = ${tx.json(r.bets as never)}, updated_at = now()
       where id = ${r.id} returning *`;
    return parse(row);
  }) as Promise<Round>;
}

// ---------- rendering ----------

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const fmt = (n: number) => n.toLocaleString("uk-UA");

function betLines(r: Round, withResult: boolean): string[] {
  if (!r.bets.length) return ["<i>Ставок поки немає</i>"];
  return r.bets.map((b) => {
    let tail = "";
    if (withResult) tail = b.payout ? ` → ✅ +${fmt(b.payout - b.amount)}` : " → ❌";
    return `👤 ${esc(b.name)}: ${fmt(b.amount)} ₴ на ${kindLabel(b.kind)}${tail}`;
  });
}

export function renderOpen(r: Round, appLink?: string): { text: string; keyboard: InlineKeyboard } {
  const left = Math.max(0, Math.ceil((r.closes_at.getTime() - Date.now()) / 1000));
  const text = [
    "🎡 <b>Рулетка</b> — ставки приймаються!",
    `⏱ Обертання приблизно через ${left} с`,
    "",
    "1) Обери фішку (за замовчуванням 500 ₴)  2) Тисни, на що ставиш. Можна кілька ставок.",
    ...(appLink ? ["🎴 На числа зручніше ставити в Mini App: кнопка нижче"] : []),
    "Число: <code>/bet 1000 17</code>",
    "",
    ...betLines(r, false),
  ].join("\n");
  const kb = new InlineKeyboard();
  if (appLink) kb.url("🎴 Відкрити рулетку", appLink).row();
  for (const c of CHIPS) kb.text(`🪙 ${c}`, `rl:chip:${r.id}:${c}`);
  kb.row().text(KINDS.red, `rl:bet:${r.id}:red`).text(KINDS.black, `rl:bet:${r.id}:black`).text(KINDS.zero, `rl:bet:${r.id}:zero`);
  kb.row().text(KINDS.even, `rl:bet:${r.id}:even`).text(KINDS.odd, `rl:bet:${r.id}:odd`)
    .text(KINDS.low, `rl:bet:${r.id}:low`).text(KINDS.high, `rl:bet:${r.id}:high`);
  kb.row().text(KINDS.d1, `rl:bet:${r.id}:d1`).text(KINDS.d2, `rl:bet:${r.id}:d2`).text(KINDS.d3, `rl:bet:${r.id}:d3`);
  kb.row().text("🎡 Крутити зараз", `rl:spin:${r.id}`);
  return { text, keyboard: kb };
}

/** Frames of the "ball running" animation ending on the real result. */
export function spinFrames(n: number): string[] {
  const frames: string[] = [];
  for (let i = 0; i < 4; i++) {
    const fake = spinNumber();
    frames.push(`🎡 <b>Рулетка крутиться…</b>\n\n${"⚪️".padStart(i + 1, "·")} ${colorOf(fake)} ${fake}`);
  }
  return frames;
}

export function renderDone(r: Round, appLink?: string): { text: string; keyboard: InlineKeyboard } {
  const n = r.result!;
  const won = r.bets.filter((b) => (b.payout ?? 0) > 0);
  const best = won.sort((a, b) => (b.payout! - b.amount) - (a.payout! - a.amount))[0];
  const text = [
    `🎡 <b>Випало: ${colorOf(n)} ${n}</b>`,
    "",
    ...betLines(r, true),
    "",
    best ? `🏆 Найбільший виграш: ${esc(best.name)} +${fmt(best.payout! - best.amount)} ₴` : (r.bets.length ? "Казино сьогодні в плюсі 😏" : ""),
  ].join("\n");
  const kb = new InlineKeyboard().text("🔁 Новий раунд", "rl:new");
  if (appLink) kb.url("🎴 Mini App", appLink);
  return { text, keyboard: kb };
}
