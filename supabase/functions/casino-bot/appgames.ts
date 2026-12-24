import type { Bot } from "grammy";
import { config } from "./config.ts";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import { claimBonus, deposit, upsertPlayer, useFreeSpins, type TgUser } from "./players.ts";
import { decodeSlot, FREE_SPIN_BET, FREE_SPINS_MAX, freeSpinStake, isFreeSpinCount, rollSlot, slotMultiplier, SLOT_DEFAULT, SLOT_MAX, SLOT_MIN } from "./slots.ts";
import * as rl from "./roulette.ts";
import { background, rouletteSync } from "./bot.ts";
import { sendWinVideo } from "./winvideo.ts";

// Slots, roulette and the wallet buttons of the Mini App. Same rules, balances and history
// as the chat commands; miniapp.ts checks who the player is and which group the link is for.

export interface Who { user: TgUser; chatId: number | null; member: () => Promise<boolean> }
export type Reply = { status?: number; alert?: string; [k: string]: unknown };

const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const NOT_MEMBER: Reply = { status: 403, alert: "Грати можуть лише учасники цієї групи" };
const NO_GROUP: Reply = { status: 400, error: "no_table", alert: "Рулетка грається в групі: відкрий Mini App кнопкою з групи" };

// ---------- wallet ----------
export async function walletAction(bot: Bot, who: Who, action: string): Promise<Reply> {
  await upsertPlayer(who.user);
  /** Tells the group about the money, with a video, like the chat commands do. */
  const tellGroup = (html: string) => background((async () => {
    if (who.chatId === null || who.chatId >= 0 || !(await who.member())) return;
    const msg = await bot.api.sendMessage(who.chatId, html, { parse_mode: "HTML" });
    await sendWinVideo(bot.api, who.chatId, msg.message_id);
  })());
  const name = `<b>${esc(who.user.first_name)}</b>`;
  if (action === "deposit") {
    const b = await deposit(who.user.id);
    if (b !== null) tellGroup(`💸 ${name} бере депозит у Mini App: +${fmt(config.depositAmount)} ₴!`);
    return { alert: b === null ? "Депозит уже був використаний" : `💸 Депозит ${fmt(config.depositAmount)} ₴ зараховано!` };
  }
  if (action === "bonus") {
    const r = await claimBonus(who.user.id);
    if (r.ok) {
      tellGroup(`🎁 ${name} забирає бонус у Mini App: +${fmt(config.dailyBonus)} ₴ і +${config.dailyFreeSpins} фріспінів!`);
      return { alert: `🎁 Бонус: +${fmt(config.dailyBonus)} ₴ і +${config.dailyFreeSpins} фріспінів!` };
    }
    const mins = Math.ceil((r.nextAt.getTime() - Date.now()) / 60000);
    return { alert: `⏳ Наступний бонус через ${Math.floor(mins / 60)} год ${mins % 60} хв` };
  }
  return {};
}

// ---------- slots ----------
export function slotsApi(bot: Bot) {
  return async (who: Who, action: string, betIn: unknown, countIn?: unknown): Promise<Reply> => {
    const info = { min: SLOT_MIN, max: SLOT_MAX, def: SLOT_DEFAULT, freeSpinBet: FREE_SPIN_BET, freeSpinsMax: FREE_SPINS_MAX };
    if (action === "state") return { slots: info };
    if (action !== "spin" && action !== "free") return { status: 400, error: "bad action" };

    const uid = who.user.id;
    await upsertPlayer(who.user);
    let bet: number, left: number | null = null;
    const count = action === "free" ? Number(countIn ?? 1) : 0; // free spins burned by this spin
    if (action === "free") {
      if (!isFreeSpinCount(count)) return { slots: info, alert: `Можна об'єднати від 1 до ${fmt(FREE_SPINS_MAX)} фріспінів` };
      left = await useFreeSpins(uid, count);
      if (left === null) return { slots: info, alert: count > 1 ? "Стільки фріспінів у тебе немає" : "Фріспінів немає. Забери щоденний бонус 🎁" };
      bet = freeSpinStake(count);
    } else {
      bet = Number(betIn);
      if (!Number.isInteger(bet) || bet < SLOT_MIN || bet > SLOT_MAX) {
        return { slots: info, alert: `Ставка від ${SLOT_MIN} до ${fmt(SLOT_MAX)} ₴` };
      }
      if ((await debit(sql, uid, bet)) === null) return { slots: info, alert: "Недостатньо коштів для цієї ставки" };
    }

    const value = rollSlot();
    const mult = slotMultiplier(value);
    const payout = bet * mult;
    const reels = decodeSlot(value);
    if (payout > 0) await credit(sql, uid, payout);
    await recordRound(sql, {
      telegramId: uid, chatId: who.chatId ?? uid, game: "slots", bet, payout,
      result: { value, reels, mult, free: left !== null, ...(count > 1 && { freeCount: count }), app: true },
    });
    if (mult >= 20 && who.chatId !== null && who.chatId < 0) {
      // A jackpot is news for the whole group, like a 🎰 in the chat.
      const chatId = who.chatId;
      background(bot.api.sendMessage(chatId, `🎉🎉🎉 <b>${esc(who.user.first_name)}</b> зриває ДЖЕКПОТ 7️⃣7️⃣7️⃣ у Mini App: +${fmt(payout)} ₴!`, {
        parse_mode: "HTML",
      }).then((msg) => sendWinVideo(bot.api, chatId, msg.message_id)));
    }
    return { slots: info, spin: { value, reels, mult, bet, payout, free: left !== null, freeCount: count, freeLeft: left } };
  };
}

// ---------- roulette ----------
function safeRound(r: rl.Round | null) {
  if (!r) return null;
  return {
    id: r.id, status: r.status, createdBy: r.created_by, closesAt: r.closes_at.getTime(), result: r.result,
    bets: r.bets.map((b) => ({ id: b.id, name: b.name, kind: b.kind, amount: b.amount, payout: b.payout ?? null })),
  };
}

export function rouletteApi(bot: Bot) {
  const roulette = rouletteSync(bot);
  const info = { chips: rl.CHIPS, roundSec: rl.ROUND_SEC };

  return async (who: Who, action: string, body: { kind?: unknown; amount?: unknown }): Promise<Reply> => {
    if (who.chatId === null) return NO_GROUP;
    const chatId = who.chatId;
    let alert: string | undefined;

    if (action === "open" || action === "bet" || action === "spin") {
      if (!(await who.member())) return NOT_MEMBER;
      await upsertPlayer(who.user, chatId);
    }

    if (action === "open") {
      const res = await roulette.open(chatId, who.user.id);
      alert = res.kind === "exists" ? "Раунд уже йде, став!" : "Раунд відкрито, у вас 30 секунд на ставки";
    } else if (action === "bet") {
      const kind = String(body.kind ?? ""), amount = Number(body.amount);
      if (!rl.isKind(kind) || !rl.CHIPS.includes(amount)) return { status: 400, alert: "Невідома ставка" };
      const [open] = await sql<{ id: string }[]>`
        select id from casino.roulette_rounds where chat_id = ${chatId} and status = 'open'`;
      if (!open) {
        alert = "Зараз немає раунду. Відкрий новий 🎡";
      } else {
        const r = await rl.placeBet(Number(open.id), { id: who.user.id, name: who.user.first_name }, kind, amount);
        alert = r.alert;
        if (r.due) background(roulette.spin(Number(open.id)));
        if (r.round) await roulette.refresh(r.round).catch((e) => console.error("roulette redraw failed:", e));
      }
    } else if (action === "spin") {
      const [row] = await sql<{ id: string }[]>`
        select id from casino.roulette_rounds where chat_id = ${chatId} and status = 'open'`;
      const round = row ? await rl.getRound(Number(row.id)) : null;
      if (!round) alert = "Раунд уже крутиться";
      else if (round.created_by !== who.user.id) alert = "Крутити раніше може лише той, хто почав раунд";
      else if (!round.bets.length) alert = "Спершу хтось має поставити";
      else {
        alert = "Крутимо! 🎡";
        background(roulette.spin(round.id, true));
      }
    } else if (action !== "state") {
      return { status: 400, error: "bad action" };
    }

    const round = await rl.latestRound(chatId);
    // A round whose timer got lost (the function was restarted) is spun by whoever looks at it.
    if (round?.status === "open" && Date.now() > round.closes_at.getTime() + 5000) background(roulette.spin(round.id));
    return { alert, roulette: safeRound(round), ...info };
  };
}
