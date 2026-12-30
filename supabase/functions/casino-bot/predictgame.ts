import type { Bot } from "grammy";
import { config } from "./config.ts";
import { sql } from "./db.ts";
import * as p from "./predict.ts";
import * as r from "./predictrules.ts";
import { upsertPlayer } from "./players.ts";
import { retryNetwork } from "./retry.ts";
import { appLink } from "./tablelink.ts";
import type { Reply, Who } from "./appgames.ts";

// 🔮 Прогнози in the chat and the Mini App (game "pm"): the API, /prognoz and the result messages.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
function background(task: Promise<unknown>) {
  const safe = task.catch((e) => console.error("predict background task failed:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}
const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const fx = (cents: number) => `×${(cents / 100).toFixed(2)}`;

/** Checks results and refreshes the odds if they are due, then tells the groups who won. */
export async function predictSync(bot: Bot): Promise<number> {
  const done = await p.sync();
  if (done.length) await announce(bot, done);
  return done.length;
}

/** One message per group and event, however many people had bet on it. */
async function announce(bot: Bot, bets: p.Bet[]) {
  const ids = [...new Set(bets.map((b) => b.telegram_id))];
  const people = await sql<{ telegram_id: string; name: string }[]>`
    select telegram_id, coalesce(first_name, username, 'Гравець') as name from casino.players where telegram_id = any(${ids})`;
  const nameOf = new Map(people.map((x) => [x.telegram_id, x.name]));
  const groups = new Map<string, p.Bet[]>();
  for (const b of bets) {
    const key = `${b.chat_id}:${b.event_id}`;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  for (const list of groups.values()) {
    const chatId = Number(list[0].chat_id);
    const lines = list.slice(0, 25).map((b) => {
      const who = `<b>${esc(nameOf.get(b.telegram_id) ?? "Гравець")}</b> (${esc(b.pick)}, ${fx(b.odds_cents)})`;
      const stake = Number(b.stake), payout = Number(b.payout);
      return b.status === "won" ? `✅ ${who}: +${fmt(payout - stake)} ₴`
        : b.status === "refunded" ? `↩️ ${who}: нічия, ставку ${fmt(stake)} ₴ повернуто`
        : `❌ ${who}: −${fmt(stake)} ₴`;
    });
    if (list.length > 25) lines.push(`…і ще ${list.length - 25}`);
    const markup = config.miniApp.enabled
      ? { reply_markup: { inline_keyboard: [[{ text: "🔮 Нові прогнози", url: await appLink(chatId, "pm") }]] } } : {};
    await retryNetwork(() => bot.api.sendMessage(chatId,
      `🔮 <b>Є результат!</b>\n${esc(list[0].title)}\n\n${lines.join("\n")}`,
      { parse_mode: "HTML", ...markup },
    )).catch((e) => console.error("predict: announce failed:", e instanceof Error ? e.message : String(e)));
  }
}

const safeEvent = (e: p.StoredEvent) => ({
  id: e.id, cat: e.category, title: e.title_uk ?? e.title, image: e.image,
  url: e.slug ? `https://polymarket.com/event/${e.slug}` : null,
  endsAt: e.ends_at?.getTime() ?? null,
  markets: e.markets.map((m) => ({
    id: m.id, label: m.label,
    sides: m.outcomes.map((name, i) => ({ name, chance: Math.round(m.prices[i] * 100), odds: r.oddsOf(m.prices[i]) })),
  })),
});

const safeBet = (b: p.Bet) => ({
  id: Number(b.id), eventId: b.event_id, title: b.title, pick: b.pick, stake: Number(b.stake), odds: b.odds_cents,
  win: r.winOf(Number(b.stake), b.odds_cents), chance: Math.round(Number(b.price_now) * 100),
  sale: b.status === "open" && !r.isTooLate(b.ends_at?.getTime() ?? null)
    ? r.saleOf(Number(b.stake), b.odds_cents, Number(b.price_now)) : null,
  endsAt: b.ends_at?.getTime() ?? null, status: b.status, payout: Number(b.payout),
});

export function predictApi(bot: Bot) {
  return async (who: Who, action: string, body: Record<string, unknown>): Promise<Reply> => {
    // Works without a group too: then the bet belongs to the player's own chat with the bot.
    const inGroup = who.chatId !== null && who.chatId < 0;
    const chatId = inGroup ? who.chatId! : who.user.id;
    let extra: Reply = {};

    if (action === "bet" || action === "sell") {
      if (inGroup && !(await who.member())) return { status: 403, alert: "Грати можуть лише учасники цієї групи" };
      await upsertPlayer(who.user, chatId);
    }
    if (action === "bet") {
      const stake = Number(body.amount), outcome = Number(body.outcome), seenOdds = Number(body.odds);
      if (!Number.isInteger(stake) || stake < r.BET_MIN || stake > r.BET_MAX) {
        return { status: 400, alert: `Ставка від ${r.BET_MIN} до ${fmt(r.BET_MAX)} ₴` };
      }
      if ((outcome !== 0 && outcome !== 1) || !Number.isInteger(seenOdds)) return { status: 400, alert: "Невідома ставка" };
      const res = await p.placeBet({
        userId: who.user.id, chatId, eventId: String(body.event), marketId: String(body.market), outcome, stake, seenOdds,
      });
      if (res.kind === "ok") {
        extra = { placed: safeBet(res.bet), alert: `🔮 Прийнято: ${fmt(stake)} ₴ на ${fx(res.bet.odds_cents)}` };
      } else if (res.kind === "moved") {
        extra = { moved: res.odds, alert: `Коефіцієнт змінився: тепер ${fx(res.odds)}. Ще раз натисни, якщо згоден` };
      } else extra = { refused: true, alert: res.alert };
    } else if (action === "sell") {
      const bet = Number(body.bet), value = Number(body.value);
      if (!Number.isSafeInteger(bet) || !Number.isSafeInteger(value)) return { status: 400, alert: "Невідома ставка" };
      const res = await p.sellBet(who.user.id, bet, value);
      extra = res.kind === "ok" ? { sold: safeBet(res.bet), alert: `💰 Продано за ${fmt(Number(res.bet.payout))} ₴` }
        : res.kind === "moved" ? { alert: `Ціна змінилась: тепер ${fmt(res.value)} ₴. Ще раз натисни, якщо згоден` }
        : { refused: true, alert: res.alert };
    } else if (action !== "state") {
      return { status: 400, error: "bad action" };
    }

    // The list refreshes itself while people look at it; only the very first visitor waits.
    const at = await p.syncedAt();
    if (at === 0) await predictSync(bot);
    else background(predictSync(bot));

    const [events, mine, group] = await Promise.all([
      p.listEvents(), p.myBets(who.user.id), inGroup ? p.groupBets(chatId) : Promise.resolve([]),
    ]);
    return {
      ...extra,
      predict: {
        events: events.map(safeEvent),
        mine: mine.map(safeBet),
        group: group.map((b) => ({ id: Number(b.id), userId: Number(b.telegram_id), name: b.name, eventId: b.event_id, title: b.title, pick: b.pick, stake: Number(b.stake), odds: b.odds_cents })),
        cats: r.CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
        chips: r.CHIPS, min: r.BET_MIN, max: r.BET_MAX,
      },
    };
  };
}

/** /prognoz: the hottest events with their odds, and the way in. */
export async function postPredict(bot: Bot, chatId: number, replyTo?: number) {
  if ((await p.syncedAt()) === 0) await predictSync(bot);
  else background(predictSync(bot));
  const events = (await p.listEvents()).slice(0, 5);
  const lines = events.map((e) => {
    const m = e.markets[0];
    const odds = m.label
      ? `${esc(m.label)}: ${fx(r.oddsOf(m.prices[0]))}`
      : m.outcomes.map((o, i) => `${esc(o)} ${fx(r.oddsOf(m.prices[i]))}`).join(" · ");
    return `• <b>${esc(e.title_uk ?? e.title)}</b>\n   ${odds}`;
  });
  const open = chatId < 0 ? await p.groupBets(chatId, 8) : [];
  const text = [
    "🔮 <b>Прогнози</b>",
    "Став віртуальні ₴ на справжні події. Коефіцієнти міняються самі, слідом за Polymarket.",
    "",
    ...(lines.length ? lines : ["Подій зараз немає, зазирни трохи згодом."]),
    ...(open.length ? ["", "👥 <b>Ставки групи</b>", ...open.map((b) => `${esc(b.name)}: ${fmt(Number(b.stake))} ₴ на «${esc(b.pick)}» ${fx(b.odds_cents)} (${esc(b.title)})`)] : []),
  ].join("\n");
  await bot.api.sendMessage(chatId, text, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(config.miniApp.enabled ? { reply_markup: { inline_keyboard: [[{ text: "🔮 Відкрити прогнози", url: await appLink(chatId, "pm") }]] } } : {}),
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}
