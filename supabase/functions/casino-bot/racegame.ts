import { type Bot, GrammyError, InlineKeyboard } from "grammy";
import { config } from "./config.ts";
import * as rc from "./race.ts";
import * as r from "./racerules.ts";
import { hallTopic, avatarKey } from "./hall.ts";
import { upsertPlayer } from "./players.ts";
import { retryNetwork } from "./retry.ts";
import { appLink } from "./tablelink.ts";
import type { Reply, Who } from "./appgames.ts";

// 🐗 Boar races in the chat and in the Mini App (miniapp/race.html, game "rc"): the group message,
// the timers of a race, the evening race that pg_cron starts, and the API.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const why = (e: unknown) => e instanceof Error ? e.message : String(e);
function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("race background task failed:", why(e)));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const fx = (cents: number) => `×${(cents / 100).toFixed(2)}`;
const COVER = "https://tarrras.github.io/tg-casino-bot/race/cover.jpg";
const CHAT_BET = 1000; // one tap on a boar in the chat

// ---------- the group message ----------

export function renderRace(x: rc.Race, link?: string): { text: string; keyboard: InlineKeyboard } {
  const kb = new InlineKeyboard(), odds = r.oddsTable(x.runners), title = x.kind === "evening" ? "Вечірній заїзд кабанів" : "Заїзд кабанів";
  const boar = (lane: number) => {
    const b = x.runners[lane];
    return `<b>${esc(b.name)}</b>${b.owner ? ` (${esc(b.owner)})` : ""}`;
  };
  const line = (b: rc.Bet) => `${esc(b.name)}: ${fmt(b.amount)} ₴ на «${esc(x.runners[b.lane].name)}»${b.kind === "top" ? " у трійку" : ""} ${fx(b.odds)}`;
  const phase = rc.phaseOf(x);
  let text: string;
  if (phase === "betting") {
    const left = Math.max(0, Math.ceil((x.starts_at.getTime() - Date.now()) / 1000));
    text = [
      `🐗 <b>${title}</b>, ${x.kind === "evening" ? `старт о ${r.EVENING}` : `старт за ~${left} с`}`,
      ...(x.kind === "evening" ? [`Власники трьох перших кабанів отримають ${r.PURSE.map(fmt).join(", ")} ₴.`] : []),
      "",
      ...x.runners.map((b, i) => `${b.lane + 1}. ${boar(i)} ${r.FORMS[b.form].ico} ${r.FORMS[b.form].name}, рівень ${b.level}: перемога ${fx(odds[i].win)}, трійка ${fx(odds[i].top)}`),
      "",
      `Кнопка з номером ставить ${fmt(CHAT_BET)} ₴ на перемогу. Або <code>/race 5000 3</code>, а <code>/race 5000 3 топ</code> ставить на місце в трійці.`,
      ...(x.bets.length ? ["", ...x.bets.slice(0, 30).map((b) => `👤 ${line(b)}`)] : []),
    ].join("\n");
    if (link) kb.url("🏟 На кабанодром", link).row();
    x.runners.forEach((b, i) => { kb.text(`${b.lane + 1}. ${b.name} ${fx(odds[i].win)}`, `rc:bet:${x.id}:${i}`); if (i % 2) kb.row(); });
  } else if (phase === "running" || (phase === "done" && x.status !== "done")) {
    text = [`🐗 <b>Побігли!</b> Дивись наживо на кабанодромі`, "", ...x.bets.slice(0, 30).map((b) => `👤 ${line(b)}`)].join("\n");
    if (link) kb.url("🏟 Дивитись заїзд", link);
  } else if (phase === "cancelled") {
    text = "🐗 Заїзд скасовано: ніхто не поставив.";
    kb.text("🔁 Новий заїзд", "rc:new");
    if (link) kb.url("🏟 Кабанодром", link);
  } else {
    const medals = ["🥇", "🥈", "🥉"], won = x.bets.filter((b) => b.payout), lost = x.bets.filter((b) => !b.payout);
    text = [
      `🏁 <b>${title}: перемагає «${esc(x.runners[x.finish[0]].name)}»!</b>`,
      "",
      ...x.finish.map((lane, i) => `${medals[i] ?? `${i + 1}.`} ${boar(lane)}`),
      ...(x.bets.length ? [""] : []),
      ...won.slice(0, 20).map((b) => `✅ ${line(b)}: +${fmt(b.payout - b.amount)} ₴`),
      ...lost.slice(0, 20).map((b) => `❌ ${line(b)}`),
      ...(x.prizes.length ? ["", ...x.prizes.map((p) => `🏆 ${esc(p.owner)}: ${[p.purse ? `приз ${fmt(p.purse)} ₴` : "", p.cut ? `${r.OWNER_CUT * 100}% ставок ${fmt(p.cut)} ₴` : ""].filter(Boolean).join(" і ")}`)] : []),
      "",
      `🔐 sha256(<code>${x.seed}</code>) = <code>${x.hash.slice(0, 16)}…</code>`,
    ].join("\n");
    kb.text("🔁 Ще заїзд", "rc:new");
    if (link) kb.url("🏟 Кабанодром", link);
  }
  return { text, keyboard: kb };
}

export type RaceSync = ReturnType<typeof raceSync>;

export function raceSync(bot: Bot) {
  const link = (chatId: number) => (config.miniApp.enabled ? appLink(chatId, "rc") : Promise.resolve(undefined));

  async function redraw(x: rc.Race) {
    if (!x.message_id) return;
    const v = renderRace(x, await link(x.chat_id));
    try {
      await bot.api.editMessageText(x.chat_id, x.message_id, v.text, { parse_mode: "HTML", reply_markup: v.keyboard });
    } catch (e) {
      if (!(e instanceof GrammyError && e.description.includes("message is not modified"))) throw e;
    }
  }
  /** Redraws the group message; a failed edit never fails the move. */
  const refresh = (x: rc.Race) => redraw(x).catch((e) => console.error("race: redraw failed:", why(e)));

  /** Pays the race and posts the result. Only the caller that settles it does. */
  async function finish(id: number) {
    const x = await rc.settle(id);
    if (!x) return;
    const v = renderRace(x, await link(x.chat_id)), post = () => bot.api.sendMessage(x.chat_id, v.text, { parse_mode: "HTML", reply_markup: v.keyboard });
    if (x.kind === "evening") {
      // The message from 20:00 is far up in the chat by now, so the result comes as a new one.
      if (x.reminder_id) await bot.api.deleteMessage(x.chat_id, x.reminder_id).catch(() => {});
      await retryNetwork(post);
      if (x.message_id) await bot.api.editMessageReplyMarkup(x.chat_id, x.message_id).catch(() => {});
    } else if (x.message_id) await redraw(x).catch(post);
    else await post();
  }

  /** The start, then the finish. */
  async function run(id: number) {
    const x = await rc.start(id);
    if (!x) return;
    if (x.status === "running") background(sleep(x.starts_at.getTime() + r.RACE_MS - Date.now() + 100).then(() => finish(id)));
    await refresh(x);
  }
  const schedule = (x: rc.Race) => background(sleep(Math.max(0, x.starts_at.getTime() - Date.now()) + 50).then(() => run(x.id)));

  /** A race whose timers got lost (the function was restarted) moves on when anyone looks at it. */
  function catchUp(x: rc.Race | null) {
    if (!x) return;
    const late = Date.now() - x.starts_at.getTime();
    if (x.status === "betting" && late > 1500) background(run(x.id));
    else if (x.status === "running" && late > r.RACE_MS + 1500) background(finish(x.id));
  }

  async function post(x: rc.Race, replyTo?: number) {
    const v = renderRace(x, await link(x.chat_id));
    const msg = await bot.api.sendMessage(x.chat_id, v.text, {
      parse_mode: "HTML", reply_markup: v.keyboard,
      ...(config.miniApp.enabled ? { link_preview_options: { url: COVER, prefer_large_media: true, show_above_text: true } } : {}),
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
    await rc.setMessage(x.id, msg.message_id);
    x.message_id = msg.message_id;
  }

  async function open(chatId: number, userId: number, replyTo?: number): Promise<rc.OpenResult> {
    const res = await rc.openQuick(chatId, userId);
    if (res.kind === "exists") { catchUp(res.race); return res; }
    schedule(res.race); // first, so a failed post can't leave the race without a start
    await post(res.race, replyTo).catch((e) => console.error("race: posting failed:", why(e)));
    return res;
  }

  /** pg_cron calls this every minute while something is due. Takes no input, safe to call any number of times. */
  async function tick(): Promise<number> {
    let done = 0;
    for (const x of await rc.dueRaces(6000)) {
      done++;
      if (x.status === "betting") schedule(x);
      else background(sleep(Math.max(0, x.starts_at.getTime() + r.RACE_MS - Date.now()) + 300).then(() => finish(x.id)));
    }
    for (const x of await rc.takeReminders()) {
      done++;
      const url = await link(x.chat_id);
      await bot.api.sendMessage(x.chat_id, `🐗 Старт за 2 хвилини! ${x.bets.length ? "Займайте місця на трибуні." : "Ще ніхто не поставив, коефіцієнти чекають."}`, {
        ...(url ? { reply_markup: { inline_keyboard: [[{ text: "🏟 На кабанодром", url }]] } } : {}),
        ...(x.message_id ? { reply_parameters: { message_id: x.message_id, allow_sending_without_reply: true } } : {}),
      }).then((m) => rc.setReminder(x.id, m.message_id)).catch((e) => console.error("race: reminder failed:", why(e)));
    }
    for (const chatId of await rc.groupsForEvening()) {
      try {
        const x = await rc.openEvening(chatId);
        if (!x) continue;
        done++;
        await post(x).catch(async (e) => {
          console.error("race: evening post failed:", why(e));
          if (e instanceof GrammyError) await rc.cancelEmpty(x.id); // the bot is not in that group any more
        });
      } catch (e) {
        console.error("race: evening race failed:", why(e));
      }
    }
    return done;
  }

  return { open, refresh, catchUp, tick, link };
}

// ---------- Mini App API (game "rc") ----------

/** What every player may see: the seed and the finishing order only after the bets are closed. */
function safeRace(x: rc.Race | null) {
  if (!x) return null;
  const phase = rc.phaseOf(x), open = phase === "running" || phase === "done", odds = r.oddsTable(x.runners);
  return {
    id: x.id, kind: x.kind, status: phase, settled: x.status === "done", startsAt: x.starts_at.getTime(), hash: x.hash,
    runners: x.runners.map((b, i) => ({ ...b, odds: odds[i] })),
    bets: x.bets.map((b) => ({ ...b, won: x.status === "done" ? b.payout > 0 : null })),
    ...(open ? { seed: x.seed, finish: x.finish } : {}),
    prizes: x.prizes,
  };
}

const INFO = {
  chips: r.CHIPS, min: r.BET_MIN, max: r.BET_MAX, boarsMax: r.BOARS_MAX, raceMs: r.RACE_MS, forms: r.FORMS.map((f) => ({ name: f.name, ico: f.ico })),
  price: r.BOAR_PRICE, levelMax: r.LEVEL_MAX, purse: r.PURSE, cut: r.OWNER_CUT, evening: r.EVENING,
};

export function raceApi(sync: RaceSync) {
  return async (who: Who, action: string, body: Record<string, unknown>): Promise<Reply> => {
    if (who.chatId === null || who.chatId >= 0) {
      return { status: 400, error: "no_table", alert: "Кабани бігають у групі: напиши /race у групі з ботом" };
    }
    const chatId = who.chatId, me = { id: who.user.id, name: who.user.first_name };
    if (!(await who.member())) return { status: 403, alert: "Кабанодром відкритий лише для учасників цієї групи" };
    let res: rc.ActResult | undefined;
    if (action !== "state") await upsertPlayer(who.user, chatId);

    if (action === "enter") {
      // Everyone on the stands shares a room of their own, next to the group's 3D hall.
      return { room: { topic: `${await hallTopic(chatId)}-race`, avatar: await avatarKey(me.id) }, ...(await view(chatId, me.id)) };
    } else if (action === "open") {
      const o = await sync.open(chatId, me.id);
      res = { alert: o.kind === "exists" ? "Заїзд уже оголошено" : `Старт за ${r.BET_SEC} секунд, став!` };
    } else if (action === "bet") {
      const lane = Number(body.lane), amount = Number(body.amount), kind = body.kind === "top" ? "top" : "win";
      if (!Number.isInteger(lane) || lane < 0 || lane >= r.LANES) return { status: 400, alert: "Такого кабана немає" };
      if (!Number.isInteger(amount) || amount < r.BET_MIN || amount > r.BET_MAX) return { status: 400, alert: `Ставка від ${r.BET_MIN} до ${fmt(r.BET_MAX)} ₴` };
      res = await rc.placeBet(Number(body.race) || 0, me, lane, kind, amount, chatId);
      if (res.race) background(sync.refresh(res.race));
    } else if (action === "buy" || action === "look") {
      const name = r.cleanName(body.name), coat = Number(body.coat), hat = Number(body.hat ?? 0);
      if (!name) return { status: 400, alert: "Ім'я кабана: від 2 до 16 літер" };
      if (!Number.isInteger(coat) || coat < 0 || coat >= r.COATS || !Number.isInteger(hat) || hat < 0 || hat >= r.HATS) return { status: 400, error: "bad look" };
      res = action === "buy" ? await rc.buyBoar(me.id, name, coat) : await rc.setLook(me.id, { name, coat, hat });
    } else if (action === "train") {
      res = await rc.trainBoar(me.id);
    } else if (action !== "state") {
      return { status: 400, error: "bad action" };
    }
    return { alert: res?.alert, done: res?.ok, ...(await view(chatId, me.id)) };
  };

  async function view(chatId: number, userId: number) {
    const [race, boar, stable, eveningAt] = await Promise.all([rc.latestRace(chatId), rc.myBoar(userId), rc.stable(chatId), rc.nextEvening()]);
    sync.catchUp(race);
    return { race: safeRace(race), boar: boar && { ...boar, trainCost: r.trainCost(boar.level) }, stable, eveningAt, ...INFO };
  }
}

/** The tap on a boar under the group message. */
export const chatBet = (id: number, chatId: number, user: { id: number; name: string }, lane: number) =>
  rc.placeBet(id, user, lane, "win", CHAT_BET, chatId);
