import type { TransactionSql } from "postgres";
import { InlineKeyboard } from "grammy";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import { handValue, isBlackjack, newShoe } from "./cards.ts";

export const BET_OPTIONS = [500, 1000, 5000, 10000];
export const MAX_SEATS = 6;
export const TURN_TIMEOUT_SEC = 60;
export const STALE_TABLE_MIN = 10;

type SeatStatus = "waiting" | "playing" | "stand" | "bust" | "blackjack";

export interface Seat {
  id: number;
  name: string;
  bet: number;
  hand: string[];
  status: SeatStatus;
  doubled?: boolean;
  payout?: number;
  outcome?: string;
}

export interface TableState {
  shoe: string[];
  dealer: string[];
  seats: Seat[];
  turn: number;
}

export interface Table {
  id: number;
  chat_id: number;
  message_id: number | null;
  status: "lobby" | "playing" | "finished";
  created_by: number;
  state: TableState;
  turn_started_at: Date | null;
  updated_at: Date;
}

export interface Actor { id: number; name: string }

/** Result of an action: a short popup text for the presser, and whether the table message must be redrawn. */
export interface ActionResult { alert?: string; table?: Table }

type Tx = TransactionSql;

function parseRow(row: Record<string, unknown>): Table {
  return {
    id: Number(row.id),
    chat_id: Number(row.chat_id),
    message_id: row.message_id == null ? null : Number(row.message_id),
    status: row.status as Table["status"],
    created_by: Number(row.created_by),
    state: row.state as TableState,
    turn_started_at: row.turn_started_at as Date | null,
    updated_at: row.updated_at as Date,
  };
}

async function save(tx: Tx, t: Table): Promise<Table> {
  const [row] = await tx`
    update casino.bj_tables
       set status = ${t.status}, state = ${tx.json(t.state as never)},
           turn_started_at = ${t.turn_started_at}, updated_at = now()
     where id = ${t.id}
     returning *`;
  return parseRow(row);
}

/** Runs `fn` with the table row locked, so simultaneous button presses can't corrupt it. */
function withTable(tableId: number, fn: (tx: Tx, t: Table) => Promise<ActionResult>): Promise<ActionResult> {
  return sql.begin(async (tx) => {
    const [row] = await tx`select * from casino.bj_tables where id = ${tableId} for update`;
    if (!row) return { alert: "Стіл не знайдено" };
    const t = parseRow(row);
    if (t.status === "finished") return { alert: "Гра вже завершена" };
    return fn(tx, t);
  }) as Promise<ActionResult>;
}

// ---------- opening a table ----------

export type OpenResult =
  | { kind: "created"; table: Table; alert?: string }
  | { kind: "exists"; table: Table };

export function openTable(chatId: number, creator: Actor, bet?: number): Promise<OpenResult> {
  return sql.begin(async (tx) => {
    const [existing] = await tx`
      select * from casino.bj_tables where chat_id = ${chatId} and status <> 'finished' for update`;
    if (existing) {
      const t = parseRow(existing);
      const staleMs = Date.now() - new Date(t.updated_at).getTime();
      if (staleMs < STALE_TABLE_MIN * 60_000) return { kind: "exists", table: t } as OpenResult;
      await closeStale(tx, t);
    }
    const state: TableState = { shoe: [], dealer: [], seats: [], turn: 0 };
    const [row] = await tx`
      insert into casino.bj_tables (chat_id, state, created_by)
      values (${chatId}, ${tx.json(state as never)}, ${creator.id})
      returning *`;
    let table = parseRow(row);
    let alert: string | undefined;
    if (bet) {
      const r = await seat(tx, table, creator, bet);
      table = r.table ?? table;
      alert = r.alert;
    }
    return { kind: "created", table, alert } as OpenResult;
  }) as Promise<OpenResult>;
}

/** Abandoned table: refund the lobby, or finish the hand with everyone standing. */
async function closeStale(tx: Tx, t: Table) {
  if (t.status === "lobby") {
    for (const s of t.state.seats) await credit(tx, s.id, s.bet);
    t.status = "finished";
    await save(tx, t);
  } else {
    for (const s of t.state.seats) if (s.status === "playing") s.status = "stand";
    await finish(tx, t);
  }
}

/** The chat's latest table (running or the last finished one), for the Mini App. */
export async function latestTable(chatId: number): Promise<Table | null> {
  const [row] = await sql`select * from casino.bj_tables where chat_id = ${chatId} order by id desc limit 1`;
  return row ? parseRow(row) : null;
}

export async function setMessageId(tableId: number, messageId: number) {
  await sql`update casino.bj_tables set message_id = ${messageId} where id = ${tableId}`;
}

// ---------- lobby ----------

async function seat(tx: Tx, t: Table, user: Actor, bet: number): Promise<ActionResult> {
  if (t.status !== "lobby") return { alert: "Роздача вже почалась, дочекайся наступної" };
  if (t.state.seats.some((s) => s.id === user.id)) return { alert: "Ти вже за столом" };
  if (t.state.seats.length >= MAX_SEATS) return { alert: "Стіл заповнений" };
  if (!Number.isInteger(bet) || bet <= 0) return { alert: "Некоректна ставка" };
  const balance = await debit(tx, user.id, bet);
  if (balance === null) return { alert: "Недостатньо коштів 😢 Перевір /balance або візьми /deposit" };
  t.state.seats.push({ id: user.id, name: user.name, bet, hand: [], status: "waiting" });
  return { table: await save(tx, t), alert: `Ставка ${bet} ₴ прийнята. Баланс: ${balance} ₴` };
}

export const join = (tableId: number, user: Actor, bet: number) =>
  withTable(tableId, (tx, t) => seat(tx, t, user, bet));

export const leave = (tableId: number, user: Actor) =>
  withTable(tableId, async (tx, t) => {
    if (t.status !== "lobby") return { alert: "Під час роздачі встати не можна" };
    const s = t.state.seats.find((x) => x.id === user.id);
    if (!s) return { alert: "Ти не за столом" };
    await credit(tx, s.id, s.bet);
    t.state.seats = t.state.seats.filter((x) => x.id !== user.id);
    return { table: await save(tx, t), alert: `Ставку ${s.bet} ₴ повернуто` };
  });

/** Who may press "Deal": the table opener if seated, otherwise the first seated player. */
export function hostOf(t: Table): Seat | undefined {
  return t.state.seats.find((s) => s.id === t.created_by) ?? t.state.seats[0];
}

// ---------- playing ----------

export const deal = (tableId: number, user: Actor) =>
  withTable(tableId, async (tx, t) => {
    if (t.status !== "lobby") return { alert: "Карти вже роздані" };
    if (!t.state.seats.some((s) => s.id === user.id)) return { alert: "Спочатку сядь за стіл" };
    const host = hostOf(t);
    if (host && host.id !== user.id) return { alert: `Роздає ${host.name}, хто відкрив стіл` };
    const st = t.state;
    st.shoe = newShoe();
    st.dealer = [st.shoe.pop()!, st.shoe.pop()!];
    for (const s of st.seats) {
      s.hand = [st.shoe.pop()!, st.shoe.pop()!];
      s.status = isBlackjack(s.hand) ? "blackjack" : "playing";
    }
    t.status = "playing";
    st.turn = -1;
    return advance(tx, t);
  });

export const act = (tableId: number, user: Actor, move: "hit" | "stand" | "double") =>
  withTable(tableId, async (tx, t) => {
    if (t.status !== "playing") return { alert: "Роздача ще не почалась" };
    const st = t.state;
    const s = st.seats[st.turn];
    if (!st.seats.some((x) => x.id === user.id)) return { alert: "Ти не за цим столом 🙂 Дочекайся наступної роздачі" };
    if (!s || s.id !== user.id) return { alert: s ? `Не твій хід! Зараз ходить ${s.name}` : "Зачекай" };

    if (move === "double") {
      if (s.hand.length !== 2) return { alert: "Подвоїти можна лише на двох картах" };
      if ((await debit(tx, s.id, s.bet)) === null) return { alert: "Недостатньо коштів для подвоєння" };
      s.bet *= 2;
      s.doubled = true;
      s.hand.push(st.shoe.pop()!);
      s.status = handValue(s.hand).total > 21 ? "bust" : "stand";
    } else if (move === "hit") {
      s.hand.push(st.shoe.pop()!);
      const v = handValue(s.hand).total;
      if (v > 21) s.status = "bust";
      else if (v === 21) s.status = "stand";
    } else {
      s.status = "stand";
    }
    if (s.status === "playing") return { table: await save(tx, touchTurn(t)) };
    return advance(tx, t);
  });

/**
 * Auto-"stand" for a player who did not move in time. Called by the bot itself, never by another
 * player, so nobody can act for someone else. Only fires if the turn has not moved since `turnStartedAt`.
 */
export const autoStand = (tableId: number, turnStartedAt: number) =>
  withTable(tableId, async (tx, t) => {
    if (t.status !== "playing" || !t.turn_started_at) return {};
    if (new Date(t.turn_started_at).getTime() !== turnStartedAt) return {};
    const s = t.state.seats[t.state.turn];
    if (!s || s.status !== "playing") return {};
    s.status = "stand";
    return advance(tx, t);
  });

function touchTurn(t: Table): Table {
  t.turn_started_at = new Date();
  return t;
}

/** Moves to the next player who still has to act, or plays the dealer and settles. */
async function advance(tx: Tx, t: Table): Promise<ActionResult> {
  const st = t.state;
  const next = st.seats.findIndex((s, i) => i > st.turn && s.status === "playing");
  if (next !== -1) {
    st.turn = next;
    return { table: await save(tx, touchTurn(t)) };
  }
  return { table: await finish(tx, t) };
}

async function finish(tx: Tx, t: Table): Promise<Table> {
  const st = t.state;
  st.turn = -1;
  const anyAlive = st.seats.some((s) => s.status === "stand");
  if (anyAlive) {
    // Dealer stands on all 17s.
    while (handValue(st.dealer).total < 17) st.dealer.push(st.shoe.pop()!);
  }
  const dealerBj = isBlackjack(st.dealer);
  const dealerTotal = handValue(st.dealer).total;

  for (const s of st.seats) {
    const total = handValue(s.hand).total;
    let payout = 0;
    if (s.status === "bust") s.outcome = "перебір";
    else if (s.status === "blackjack") {
      if (dealerBj) { payout = s.bet; s.outcome = "нічия"; }
      else { payout = Math.floor(s.bet * 2.5); s.outcome = "блекджек!"; }
    } else if (dealerBj) s.outcome = "у дилера блекджек";
    else if (dealerTotal > 21 || total > dealerTotal) { payout = s.bet * 2; s.outcome = "виграш"; }
    else if (total === dealerTotal) { payout = s.bet; s.outcome = "нічия"; }
    else s.outcome = "програш";
    s.payout = payout;
    if (payout > 0) await credit(tx, s.id, payout);
    await recordRound(tx, {
      telegramId: s.id, chatId: t.chat_id, game: "blackjack", bet: s.bet, payout,
      result: { hand: s.hand, dealer: st.dealer, outcome: s.outcome },
    });
  }
  st.shoe = []; // no need to keep the remaining shoe
  t.status = "finished";
  t.turn_started_at = null;
  return save(tx, t);
}

// ---------- rendering ----------

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
// Emoji presentation (U+FE0F) makes suits coloured: red ♥️♦️, black ♠️♣️, instead of a white glyph.
const cardText = (c: string) => (c === "?" ? "❓" : `${c.slice(0, -1)}${c.slice(-1)}\uFE0F`);
const cardsText = (h: string[]) => h.map(cardText).join("  ");

/** `appLink`: Mini App link for this chat; adds an "open table" button under the table. */
export function render(t: Table, appLink?: string): { text: string; keyboard: InlineKeyboard } {
  const st = t.state;
  const kb = new InlineKeyboard();
  const appButton = () => { if (appLink) kb.row().url("🎴 Відкрити стіл", appLink); };
  const lines: string[] = ["🃏 <b>Блекджек</b>"];

  if (t.status === "lobby") {
    lines.push("", "Сідайте за стіл: оберіть ставку. Коли всі готові, той, хто відкрив стіл, тисне «Роздати».");
    lines.push("", st.seats.length ? "<b>За столом:</b>" : "<i>Поки нікого немає</i>");
    for (const s of st.seats) lines.push(`👤 ${esc(s.name)} — ${s.bet} ₴`);
    for (const b of BET_OPTIONS) kb.text(`${b} ₴`, `bj:join:${t.id}:${b}`);
    kb.row().text("🚪 Встати", `bj:leave:${t.id}`).text("▶️ Роздати", `bj:deal:${t.id}`);
    appButton();
    return { text: lines.join("\n"), keyboard: kb };
  }

  const done = t.status === "finished";
  const dealerShown = done ? st.dealer : [st.dealer[0], "?"];
  const dealerVal = done ? ` = <b>${handValue(st.dealer).total}</b>` : ` = <b>${handValue([st.dealer[0]]).total}</b> + ?`;
  lines.push("", `🎩 Дилер: ${cardsText(dealerShown)}${dealerVal}`, "");

  st.seats.forEach((s, i) => {
    const v = handValue(s.hand).total;
    const turn = !done && i === st.turn ? " 👈 <b>хід</b>" : "";
    const dbl = s.doubled ? " ×2" : "";
    let tail = "";
    if (done) {
      const net = (s.payout ?? 0) - s.bet;
      tail = ` — ${s.outcome} (${net > 0 ? "+" : ""}${net})`;
    } else if (s.status === "bust") tail = " 💥";
    else if (s.status === "blackjack") tail = " ⭐";
    else if (s.status === "stand") tail = " ✋";
    lines.push(`👤 <b>${esc(s.name)}</b> · ${s.bet} ₴${dbl}${turn}\n      ${cardsText(s.hand)} = <b>${v}</b>${tail}`);
  });

  if (!done) {
    const cur = st.seats[st.turn];
    kb.text("➕ Ще", `bj:hit:${t.id}`).text("✋ Досить", `bj:stand:${t.id}`);
    if (cur && cur.hand.length === 2) kb.text("✖️2 Подвоїти", `bj:double:${t.id}`);
    const cur2 = st.seats[st.turn];
    if (cur2) lines.push("", `⏱ Ходить <b>${esc(cur2.name)}</b>. Кнопки тисне лише цей гравець; без ходу ${TURN_TIMEOUT_SEC} с — автоматично «Досить».`);
  } else {
    kb.text("🔁 Новий стіл", `bj:new`);
  }
  appButton();
  return { text: lines.join("\n"), keyboard: kb };
}
