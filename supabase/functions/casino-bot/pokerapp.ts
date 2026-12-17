import { type Bot, GrammyError, InlineKeyboard } from "grammy";
import type { TransactionSql } from "postgres";
import { sql } from "./db.ts";
import * as pk from "./poker.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import { upsertPlayer } from "./players.ts";
import { isGroupMember, verifyInitData } from "./miniapp.ts";
import { parsePokerParam, parseTableParam, pokerLink } from "./tablelink.ts";

// Poker table API for the Mini App: POST .../casino-bot/poker {initData, action, amount?, to?}.
// One table per group, kept in casino.poker_tables.state. The player comes only from Telegram's
// signed initData, the group from the signed startapp link. Hole cards and the deck never leave
// the server, except a player's own cards and the cards shown at showdown.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const STALE_MS = 3 * 3600_000; // a table nobody touched for this long pays everyone out

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("poker background task failed:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

type Tx = TransactionSql;
type Fn = (tx: Tx, st: pk.PState, now: number, fx: pk.Effects) => Promise<string | null | undefined>;

interface Loaded { st: pk.PState; alert?: string | null; fx: pk.Effects; messageId: number | null; changed: boolean }

/**
 * Locks the group's table, applies due timers (turn timeouts, next hand), runs `fn`,
 * then moves money for chips paid out and stores the new state.
 */
function withPoker(chatId: number, fn?: Fn): Promise<Loaded> {
  return sql.begin(async (tx) => {
    await tx`insert into casino.poker_tables (chat_id, state) values (${chatId}, ${tx.json(pk.newState() as never)})
             on conflict (chat_id) do nothing`;
    const [row] = await tx`select * from casino.poker_tables where chat_id = ${chatId} for update`;
    const st = row.state as pk.PState;
    const before = JSON.stringify(st);
    const now = Date.now();
    const fx = pk.newEffects();
    if (st.phase !== "playing" && st.seats.some(Boolean) && now - new Date(row.updated_at).getTime() > STALE_MS) {
      pk.closeAll(st, fx);
    }
    for (let k = 0; k < 10 && pk.tick(st, now, fx); k++);
    const alert = fn ? await fn(tx, st, now, fx) : undefined;
    for (let k = 0; k < 10 && pk.tick(st, now, fx); k++);

    for (const c of fx.cashouts) await credit(tx, c.id, c.amount);
    for (const r of fx.rounds) {
      await recordRound(tx, { telegramId: r.id, chatId, game: "poker", bet: r.bet, payout: r.payout, result: r.result });
    }
    const changed = JSON.stringify(st) !== before;
    if (changed) {
      await tx`update casino.poker_tables set state = ${tx.json(st as never)}, updated_at = now() where chat_id = ${chatId}`;
    }
    return { st, alert, fx, messageId: row.message_id == null ? null : Number(row.message_id), changed };
  }) as Promise<Loaded>;
}

// ---------- what a player may see ----------

export function view(st: pk.PState, meId: number) {
  const mySeat = pk.seatOf(st, meId);
  const me = st.seats[mySeat];
  const playing = st.phase === "playing";
  const pot = st.seats.reduce((a, s) => a + (s?.committed ?? 0), 0);
  return {
    phase: st.phase,
    handNo: st.handNo,
    street: st.street,
    board: st.board,
    pot: playing ? pot : st.pots.reduce((a, p) => a + p.amount, 0),
    currentBet: st.currentBet,
    turnSeat: playing ? st.turn : -1,
    turnDeadline: playing ? st.turnDeadline : null,
    nextHandAt: st.nextHandAt,
    button: st.button,
    sb: st.sb,
    bb: st.bb,
    log: st.log,
    pots: st.phase === "done"
      ? st.pots.map((p) => ({
        amount: p.amount,
        handName: p.handName,
        winners: p.winners.map((id) => st.seats[pk.seatOf(st, id)]?.name ?? "—"),
        winnerIds: p.winners,
      }))
      : [],
    seats: st.seats.map((s, i) => {
      if (!s) return null;
      const visible = s.id === meId || s.shown;
      const dealt = s.status !== "out" && s.hole.length > 0 && (playing || st.phase === "done");
      return {
        seat: i,
        id: s.id,
        name: s.name,
        stack: s.stack,
        bet: playing ? s.bet : 0,
        status: s.status,
        lastAction: s.lastAction,
        sittingOut: s.sittingOut,
        leaving: s.leaving,
        won: st.phase === "done" ? s.won : 0,
        cards: dealt ? (visible ? s.hole : s.status === "folded" ? [] : ["?", "?"]) : [],
        handName: visible && st.phase === "done" ? s.handName : null,
      };
    }),
    mySeat,
    myHand: me && me.hole.length && me.status !== "out" ? pk.currentHandName(me.hole, st.board) : null,
    options: playing && me && st.turn === mySeat ? pk.options(st, mySeat) : null,
  };
}

// ---------- the group message ----------

function chatText(st: pk.PState): string {
  const seated = st.seats.filter((s): s is pk.PSeat => !!s);
  const lines = [
    "♠️ <b>Покер · Техаський холдем</b>",
    `Блайнди ${pk.POKER.smallBlind}/${pk.POKER.bigBlind} ₴ · бай-ін ${fmt(pk.POKER.buyIns[0])}–${fmt(pk.POKER.maxBuyIn)} ₴ · до ${pk.POKER.maxSeats} гравців`,
    "Свої карти бачиш лише ти, тому стіл відкривається в Mini App 👇",
    "",
    seated.length ? "<b>За столом:</b>" : "<i>Поки нікого немає</i>",
    ...seated.map((s) => `👤 ${esc(s.name)} — ${fmt(s.stack)} ₴${s.sittingOut ? " (відійшов)" : ""}`),
  ];
  if (st.phase === "done" && st.pots.length) {
    lines.push("", `🏆 Роздача #${st.handNo}:`);
    for (const p of st.pots) {
      const names = p.winners.map((id) => esc(st.seats[pk.seatOf(st, id)]?.name ?? "—")).join(", ");
      lines.push(`${names} ${p.winners.length > 1 ? "ділять" : "забирає"} ${fmt(p.amount)} ₴${p.handName ? ` · ${p.handName}` : ""}`);
    }
  }
  return lines.join("\n");
}

async function chatKeyboard(chatId: number) {
  return new InlineKeyboard().url("♠️ Сісти за стіл", await pokerLink(chatId));
}

/** /poker in a group: posts the table with a button that opens it in the Mini App. */
export async function postPokerTable(bot: Bot, chatId: number, replyTo?: number) {
  const { st } = await withPoker(chatId);
  const msg = await bot.api.sendMessage(chatId, chatText(st), {
    parse_mode: "HTML",
    reply_markup: await chatKeyboard(chatId),
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
  await sql`update casino.poker_tables set message_id = ${msg.message_id} where chat_id = ${chatId}`;
}

async function updateChatMessage(bot: Bot, chatId: number, loaded: Loaded) {
  if (!loaded.messageId || !loaded.fx.handEnded) return;
  try {
    await bot.api.editMessageText(chatId, loaded.messageId, chatText(loaded.st), {
      parse_mode: "HTML",
      reply_markup: await chatKeyboard(chatId),
    });
  } catch (e) {
    if (!(e instanceof GrammyError && e.description.includes("not modified"))) {
      console.error("poker: chat message update failed:", e instanceof Error ? e.message : String(e));
    }
  }
}

// ---------- API ----------

type Action = "state" | "sit" | "topup" | "leave" | "sitout" | "back" | pk.Move;
const ACTIONS: Action[] = ["state", "sit", "topup", "leave", "sitout", "back", "fold", "check", "call", "raise", "allin"];

export function pokerApp(bot: Bot) {
  /** Wakes up when the next timer is due, so the table moves on even if nobody presses anything. */
  function scheduleTimer(chatId: number, st: pk.PState, depth = 0) {
    if (depth > 3) return; // later timers are picked up by the next request (open screens poll)
    const due = st.phase === "playing" ? st.turnDeadline : st.nextHandAt;
    if (!due) return;
    const wait = due - Date.now() + 400;
    if (wait > 45_000) return;
    background((async () => {
      await sleep(Math.max(0, wait));
      const r = await withPoker(chatId);
      await updateChatMessage(bot, chatId, r);
      if (r.changed) scheduleTimer(chatId, r.st, depth + 1);
    })());
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

    let body: { initData?: string; action?: string; amount?: number; to?: number };
    try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }

    const auth = await verifyInitData(body.initData ?? "");
    if (!auth) return json({ ok: false, error: "auth", alert: "Відкрий стіл кнопкою з групи ще раз" }, 401);
    // A poker link, or the group's blackjack link when the player comes from the Mini App menu.
    const chatId = (await parsePokerParam(auth.startParam)) ?? (await parseTableParam(auth.startParam));
    if (chatId === null) return json({ ok: false, error: "no_table", alert: "Відкрий стіл кнопкою під /poker у групі" }, 400);

    const action = (body.action ?? "state") as Action;
    if (!ACTIONS.includes(action)) return json({ ok: false, error: "bad action" }, 400);
    const me = { id: auth.user.id, name: auth.user.first_name };
    const amount = Number(body.amount);

    if (action === "sit" || action === "topup") {
      if (!(await isGroupMember(bot, chatId, me.id))) {
        return json({ ok: false, alert: "Грати можуть лише учасники цієї групи" }, 403);
      }
      await upsertPlayer(auth.user, chatId);
    }

    const loaded = await withPoker(chatId, async (tx, st, now, fx) => {
      switch (action) {
        case "state": return null;
        case "sit": {
          const err = pk.sitError(st, me.id, amount);
          if (err) return err;
          if ((await debit(tx, me.id, amount)) === null) return "Недостатньо коштів 😢 Напиши /deposit або «бонус» у групі";
          pk.sit(st, me, amount, now);
          return `Ти за столом із ${fmt(amount)} ₴`;
        }
        case "topup": {
          const err = pk.topUpError(st, me.id, amount);
          if (err) return err;
          if ((await debit(tx, me.id, amount)) === null) return "Недостатньо коштів на балансі";
          pk.topUp(st, me.id, amount, now);
          return `+${fmt(amount)} ₴ фішок`;
        }
        case "leave": return pk.leave(st, me.id, now, fx);
        case "sitout": return pk.setSittingOut(st, me.id, true, now);
        case "back": return pk.setSittingOut(st, me.id, false, now);
        default: return pk.act(st, me.id, action, Number(body.to), now, fx);
      }
    });

    if (loaded.changed) scheduleTimer(chatId, loaded.st);
    if (loaded.fx.handEnded) background(updateChatMessage(bot, chatId, loaded));

    const [bal] = await sql<{ balance: string }[]>`select balance from casino.players where telegram_id = ${me.id}`;
    return json({
      ok: true,
      alert: loaded.alert ?? undefined,
      me: { id: me.id, name: me.name, balance: bal ? Number(bal.balance) : null },
      topic: `casino-pk-${chatId}`,
      table: view(loaded.st, me.id),
      rules: {
        smallBlind: pk.POKER.smallBlind, bigBlind: pk.POKER.bigBlind, buyIns: pk.POKER.buyIns,
        maxBuyIn: pk.POKER.maxBuyIn, maxSeats: pk.POKER.maxSeats, turnSec: pk.POKER.turnSec,
      },
      now: Date.now(),
    });
  };
}
