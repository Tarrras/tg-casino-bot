import { type Bot, GrammyError, InlineKeyboard } from "grammy";
import { config } from "./config.ts";
import * as cr from "./crash.ts";
import { appLink } from "./tablelink.ts";
import { upsertPlayer } from "./players.ts";
import type { Reply, Who } from "./appgames.ts";

// Runs ✈️ Літачок (crash) rounds the same way for the chat and the Mini App: the group message,
// take-off and crash timers, and the API the Mini App calls (game "cr").

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("crash background task failed:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fmt = (n: number) => n.toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

async function ignoreNotModified(p: Promise<unknown>) {
  try { await p; } catch (e) {
    if (!(e instanceof GrammyError && e.description.includes("message is not modified"))) throw e;
  }
}

// ---------- the group message ----------

function betLines(r: cr.Round, phase: cr.Round["status"]): string[] {
  if (!r.bets.length) return ["<i>Ставок поки немає</i>"];
  return r.bets.map((b) => {
    const name = `${esc(b.name)}${b.slot ? " (2-га ставка)" : ""}: ${fmt(b.amount)} ₴`;
    if (phase === "betting") return `👤 ${name}${b.auto ? ` (авто ${cr.fmtX(b.auto)})` : ""}`;
    if (b.out != null) return `✅ ${name} → забрав на ${cr.fmtX(b.out)}, +${fmt(b.payout - b.amount)} ₴`;
    if (phase === "crashed") return `✈️💨 ${name} → не встиг`;
    return `✈️ ${name}${b.auto ? ` (авто ${cr.fmtX(b.auto)})` : ""}`;
  });
}

export function renderRound(r: cr.Round, link?: string): { text: string; keyboard: InlineKeyboard } {
  const phase = cr.phaseOf(r);
  const kb = new InlineKeyboard();
  let text: string;
  if (phase === "betting") {
    const left = Math.max(0, Math.ceil((r.starts_at.getTime() - Date.now()) / 1000));
    text = [
      `✈️ <b>Літачок</b> — ставки ще ~${left} с`,
      "",
      "Літачок злітає, і множник росте від ×1.00, поки він не зникне за хмарами. Встиг натиснути «Забрати» — ставка множиться, не встиг — вона полетіла разом із літачком.",
      "Ставка: кнопки нижче або <code>/litak 1000 2</code> (1000 ₴ з авто-виведенням на ×2).",
      "",
      ...betLines(r, phase),
    ].join("\n");
    if (link) kb.url("✈️ Відкрити Літачок", link).row();
    for (const c of cr.CHIPS) kb.text(`🪙 ${fmt(c)}`, `cr:bet:${r.id}:${c}`);
  } else if (phase === "flying") {
    text = ["✈️ <b>Злітаємо!</b> Множник росте… Тисни «Забрати», поки літачок у небі", "", ...betLines(r, phase)].join("\n");
    kb.text("💰 Забрати", `cr:out:${r.id}`);
    if (link) kb.url("📈 Дивитись політ", link);
  } else if (phase === "cancelled") {
    text = "✈️ Рейс скасовано: ніхто не поставив.";
    kb.text("🔁 Новий раунд", "cr:new");
    if (link) kb.url("✈️ Mini App", link);
  } else {
    const won = r.bets.filter((b) => b.out != null);
    text = [
      `✈️💨 <b>Літачок полетів на ${cr.fmtX(r.crash_cents)}</b>`,
      "",
      ...betLines(r, phase),
      "",
      won.length ? `🏆 Забрали ${won.length} з ${r.bets.length}` : "Цього разу літачок забрав усі ставки з собою 😏",
      `🔐 Чесність: sha256(<code>${r.seed}</code>) = <code>${r.hash.slice(0, 16)}…</code>`,
    ].join("\n");
    kb.text("🔁 Новий раунд", "cr:new");
    if (link) kb.url("✈️ Mini App", link);
  }
  return { text, keyboard: kb };
}

export type CrashSync = ReturnType<typeof crashSync>;

export function crashSync(bot: Bot) {
  const link = (chatId: number) => (config.miniApp.enabled ? appLink(chatId, "cr") : Promise.resolve(undefined));

  async function redraw(r: cr.Round) {
    const view = renderRound(r, await link(r.chat_id));
    if (r.message_id) {
      await ignoreNotModified(bot.api.editMessageText(r.chat_id, r.message_id, view.text, {
        parse_mode: "HTML", reply_markup: view.keyboard,
      }));
    }
  }

  /** Settles the round once the rocket has exploded. Only the caller that settles it redraws. */
  async function finish(id: number) {
    const r = await cr.settle(id);
    if (!r) return;
    const view = renderRound(r, await link(r.chat_id));
    if (r.message_id) {
      await ignoreNotModified(bot.api.editMessageText(r.chat_id, r.message_id, view.text, {
        parse_mode: "HTML", reply_markup: view.keyboard,
      })).catch(() => bot.api.sendMessage(r.chat_id, view.text, { parse_mode: "HTML", reply_markup: view.keyboard }));
    } else {
      await bot.api.sendMessage(r.chat_id, view.text, { parse_mode: "HTML", reply_markup: view.keyboard });
    }
  }

  /** Take-off, then the crash. */
  async function fly(id: number) {
    const r = await cr.takeOff(id);
    if (!r) return;
    if (r.status === "flying") {
      background((async () => {
        await sleep(Math.max(0, cr.crashAt(r) - Date.now()) + 150);
        await finish(r.id);
      })());
    }
    await redraw(r).catch((e) => console.error("crash: redraw failed:", e instanceof Error ? e.message : String(e)));
  }

  function schedule(r: cr.Round) {
    background((async () => {
      await sleep(Math.max(0, r.starts_at.getTime() - Date.now()) + 100);
      await fly(r.id);
    })());
  }

  /** A round whose timers got lost (the function was restarted) moves on when anyone looks at it. */
  function catchUp(r: cr.Round | null) {
    if (!r || r.status === "crashed" || r.status === "cancelled") return;
    const now = Date.now();
    if (r.status === "betting" && now > r.starts_at.getTime() + 1500) background(fly(r.id));
    else if (now > cr.crashAt(r) + 1500) background(finish(r.id));
  }

  async function open(chatId: number, userId: number, replyTo?: number): Promise<cr.OpenResult> {
    let res = await cr.openRound(chatId, userId);
    if (res.kind === "exists") {
      catchUp(res.round);
      return res;
    }
    schedule(res.round); // first, so a failed post can't leave the round without a take-off
    try {
      const view = renderRound(res.round, await link(chatId));
      const msg = await bot.api.sendMessage(chatId, view.text, {
        parse_mode: "HTML", reply_markup: view.keyboard,
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
      });
      await cr.setMessage(res.round.id, msg.message_id);
      res = { ...res, round: { ...res.round, message_id: msg.message_id } };
    } catch (e) {
      console.error("crash: posting the round failed:", e instanceof Error ? e.message : String(e));
    }
    return res;
  }

  /** Redraws the group message after a bet or a cash-out; a failed edit never fails the move. */
  function refresh(r: cr.Round) {
    return redraw(r).catch((e) => console.error("crash: redraw failed:", e instanceof Error ? e.message : String(e)));
  }

  return { open, fly, finish, catchUp, refresh, link };
}

// ---------- Mini App API (game "cr") ----------

/** What every player may see: no seed and no crash point until the rocket has exploded. */
function safeRound(r: cr.Round | null, meId: number) {
  if (!r) return null;
  const now = Date.now();
  const phase = cr.phaseOf(r, now);
  const done = phase === "crashed";
  const cur = phase === "flying" ? cr.centsAt(now - r.starts_at.getTime()) : null;
  return {
    id: r.id,
    status: phase,
    createdBy: r.created_by,
    startsAt: r.starts_at.getTime(),
    hash: r.hash,
    crash: done ? r.crash_cents : null,
    crashedAt: done ? cr.crashAt(r) : null,
    seed: done ? r.seed : null,
    bets: r.bets.map((b) => {
      // Exploded but not settled yet: auto targets below the crash point have already won.
      const out = done
        ? b.out ?? (r.status !== "crashed" && b.auto != null && b.auto < r.crash_cents ? b.auto : null)
        : cur != null ? cr.effectiveOut(b, cur) : null;
      return {
        id: b.id, name: b.name, amount: b.amount, slot: b.slot ?? 0,
        auto: b.id === meId ? b.auto : null, // others' targets stay private
        out, payout: out != null ? Math.floor((b.amount * out) / 100) : done ? 0 : null,
      };
    }),
  };
}

const NOT_MEMBER: Reply = { status: 403, alert: "Грати можуть лише учасники цієї групи" };
const NO_GROUP: Reply = { status: 400, error: "no_table", alert: "Літачок літає в групі: напиши /litak у групі з ботом" };

export function crashApi(bot: Bot, sync: CrashSync) {
  const info = { chips: cr.CHIPS, min: cr.BET_MIN, max: cr.BET_MAX, growth: cr.GROWTH, bettingSec: cr.BETTING_SEC };

  return async (who: Who, action: string, body: { amount?: unknown; auto?: unknown; slot?: unknown }): Promise<Reply> => {
    if (who.chatId === null) return NO_GROUP;
    const chatId = who.chatId;
    const me = { id: who.user.id, name: who.user.first_name };
    let alert: string | undefined;

    if (action !== "state") {
      if (!(await who.member())) return NOT_MEMBER;
      await upsertPlayer(who.user, chatId);
    }
    // auto: hundredths (e.g. 200 = ×2.00); 0 or null turns it off; left out keeps the current one
    const autoIn = body.auto === undefined ? undefined : body.auto === null || Number(body.auto) === 0 ? null : Number(body.auto);
    if (autoIn != null && (!Number.isInteger(autoIn) || autoIn < cr.AUTO_MIN || autoIn > cr.MAX_CENTS)) {
      return { status: 400, alert: "Авто-виведення від ×1.01 до ×100" };
    }
    // Each player may hold two independent bets (slots 0 and 1), each with its own auto cash-out.
    const slot = body.slot === undefined ? 0 : Number(body.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= cr.SLOTS) return { status: 400, alert: "Невідома ставка" };

    if (action === "open") {
      const res = await sync.open(chatId, me.id);
      alert = res.kind === "exists" ? "Раунд уже йде" : `Раунд відкрито: ${cr.BETTING_SEC} секунд на ставки`;
    } else if (action === "bet") {
      const amount = Number(body.amount);
      if (!Number.isInteger(amount) || amount < cr.BET_MIN || amount > cr.BET_MAX) {
        return { status: 400, alert: `Ставка від ${cr.BET_MIN} до ${fmt(cr.BET_MAX)} ₴` };
      }
      let round = await cr.latestRound(chatId);
      if (!round || cr.phaseOf(round) !== "betting") {
        // No round taking bets: a bet opens the next one, like in the chat.
        if (round && (round.status === "betting" || round.status === "flying")) {
          sync.catchUp(round);
          return { status: 409, alert: "Літачок уже в небі, став на наступний рейс" };
        }
        round = (await sync.open(chatId, me.id)).round;
      }
      const r = await cr.placeBet(round.id, me, amount, autoIn, slot);
      alert = r.alert;
      if (r.round) background(sync.refresh(r.round));
    } else if (action === "auto") {
      const round = await cr.latestRound(chatId);
      if (!round) return { status: 404, alert: "Раунду ще немає" };
      const r = await cr.setAuto(round.id, me.id, autoIn ?? null, slot);
      alert = r.alert;
      if (r.round) background(sync.refresh(r.round));
    } else if (action === "cashout") {
      const round = await cr.latestRound(chatId);
      if (!round) return { status: 404, alert: "Раунду ще немає" };
      const r = await cr.cashOut(round.id, me.id, slot);
      alert = r.alert;
      if (r.due) background(sync.finish(round.id));
      if (r.round) background(sync.refresh(r.round));
    } else if (action !== "state") {
      return { status: 400, error: "bad action" };
    }

    const round = await cr.latestRound(chatId);
    sync.catchUp(round);
    return { alert, crash: safeRound(round, me.id), history: await cr.history(chatId), ...info };
  };
}
