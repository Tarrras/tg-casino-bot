import { Bot, Context, GrammyError } from "grammy";
import { config } from "./config.ts";
import { upsertPlayer, deposit, claimBonus, returnFreeSpins, useFreeSpins, groupLeaderboard } from "./players.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import { decodeSlot, FREE_SPIN_BET, FREE_SPINS_MAX, freeSpinStake, parseFreeSpins, slotMultiplier, SLOT_DEFAULT, SLOT_MAX, SLOT_MIN } from "./slots.ts";
import * as bj from "./blackjack.ts";
import * as duel from "./duel.ts";
import * as rl from "./roulette.ts";
import { InlineKeyboard } from "grammy";
import { sql as sql_ } from "./db.ts";
import { appLink } from "./tablelink.ts";
import { postPokerTable } from "./pokerapp.ts";
import * as cr from "./crash.ts";
import { crashSync } from "./crashgame.ts";
import { sendWinVideo } from "./winvideo.ts";
import { postHall } from "./hall.ts";
import { postPredict } from "./predictgame.ts";
import { chatBet, raceSync } from "./racegame.ts";
import { BET_MAX as RACE_MAX, BET_MIN as RACE_MIN, EVENING, parseRaceBet } from "./racerules.ts";
import { renderDrive } from "./drivegame.ts";
import { latestRace, placeBet as placeRaceBet } from "./race.ts";
import { jackpotStatus, renderJackpot, JACKPOT_RATE, DRAW_TIME } from "./jackpot.ts";

const fmt = (n: string | number) => Number(n).toLocaleString("uk-UA");
const uah = (n: string | number) => `${fmt(n)} ₴`;
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Supabase keeps the function alive for promises passed here after the response is sent.
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
export function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("background task failed:", e));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(safe);
}


function nameOf(ctx: Context) {
  return esc(ctx.from?.first_name ?? "Гравець");
}
function actor(ctx: Context): bj.Actor {
  return { id: ctx.from!.id, name: ctx.from!.first_name };
}
function parseBet(text: string | undefined, fallback?: number): number | undefined {
  const n = Number((text ?? "").trim().split(/\s+/)[0]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
/** Telegram throws when the new text equals the old one; that is harmless. */
async function ignoreNotModified(p: Promise<unknown>) {
  try { await p; } catch (e) {
    if (!(e instanceof GrammyError && e.description.includes("message is not modified"))) throw e;
  }
}

export type TableSync = ReturnType<typeof tableSync>;

/**
 * Keeps a blackjack table's group message and turn timer in step after every change,
 * whether it came from a button in the chat or from the Mini App.
 */
export function tableSync(bot: Bot) {
  async function view(t: bj.Table) {
    return bj.render(t, config.miniApp.enabled ? await appLink(t.chat_id) : undefined);
  }

  async function redraw(t: bj.Table) {
    if (!t.message_id) return;
    const v = await view(t);
    await ignoreNotModified(bot.api.editMessageText(t.chat_id, t.message_id, v.text, { parse_mode: "HTML", reply_markup: v.keyboard }));
  }

  /** After every move, give the current player TURN_TIMEOUT_SEC to act, then the bot stands for them. */
  function scheduleAutoStand(t: bj.Table) {
    if (t.status !== "playing" || !t.turn_started_at) return;
    const started = new Date(t.turn_started_at).getTime();
    background((async () => {
      await sleep(bj.TURN_TIMEOUT_SEC * 1000 + 500);
      const r = await bj.autoStand(t.id, started);
      if (r.table) await changed(r.table);
    })());
  }

  async function changed(t: bj.Table) {
    scheduleAutoStand(t); // schedule first, so a failed edit can't stall the table
    await redraw(t);
  }

  return { view, redraw, changed };
}

export type RouletteSync = ReturnType<typeof rouletteSync>;

/**
 * Runs group roulette rounds the same way whether a bet came from the chat or the Mini App:
 * the group message, its 30 s timer and the one spin that pays out.
 */
export function rouletteSync(bot: Bot) {
  const link = (chatId: number) => (config.miniApp.enabled ? appLink(chatId, "rl") : Promise.resolve(undefined));

  /** Spins once: only the caller that locks the round does the animation and payout. */
  async function spin(id: number, force = false) {
    const r = await rl.startSpin(id, force);
    if (!r) return;
    const n = rl.spinNumber();
    if (r.message_id) {
      for (const frame of rl.spinFrames(n)) {
        await ignoreNotModified(bot.api.editMessageText(r.chat_id, r.message_id, frame, { parse_mode: "HTML" })).catch(() => {});
        await sleep(900);
      }
    }
    const done = await rl.settle(r, n);
    const view = rl.renderDone(done, await link(r.chat_id));
    if (r.message_id) {
      await bot.api.editMessageText(r.chat_id, r.message_id, view.text, { parse_mode: "HTML", reply_markup: view.keyboard });
    } else {
      await bot.api.sendMessage(r.chat_id, view.text, { parse_mode: "HTML", reply_markup: view.keyboard });
    }
  }

  /** Spins the round when its betting time is over. */
  function schedule(round: rl.Round) {
    const wait = Math.max(0, round.closes_at.getTime() - Date.now()) + 300;
    background((async () => {
      await sleep(wait);
      await spin(round.id);
    })());
  }

  /** Opens a round in the group (or returns the one already running) and posts it to the chat. */
  async function open(chatId: number, userId: number, replyTo?: number): Promise<rl.OpenResult> {
    let res = await rl.openRound(chatId, userId);
    if (res.kind === "exists" && Date.now() > res.round.closes_at.getTime() + 20_000) {
      await spin(res.round.id, true); // finish a round whose timer got lost
      res = await rl.openRound(chatId, userId);
    }
    if (res.kind === "exists") return res;
    schedule(res.round); // first, so a failed post can't leave the round without a spin
    try {
      const view = rl.renderOpen(res.round, await link(chatId));
      const msg = await bot.api.sendMessage(chatId, view.text, {
        parse_mode: "HTML", reply_markup: view.keyboard,
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
      });
      await rl.setMessage(res.round.id, msg.message_id);
      res.round.message_id = msg.message_id;
    } catch (e) {
      console.error("roulette: posting the round failed:", e instanceof Error ? e.message : String(e));
    }
    return res;
  }

  /** Redraws the open round's group message after a bet. */
  async function refresh(round: rl.Round) {
    if (!round.message_id || round.status !== "open") return;
    const view = rl.renderOpen(round, await link(round.chat_id));
    await ignoreNotModified(bot.api.editMessageText(round.chat_id, round.message_id, view.text, {
      parse_mode: "HTML", reply_markup: view.keyboard,
    }));
  }

  return { spin, schedule, open, refresh };
}

const HELP =
  `🎰 <b>Казино</b> (віртуальні гривні, не справжні гроші)\n\n` +
  `/deposit — отримати ${fmt(config.depositAmount)} ₴ (один раз)\n` +
  `/hall — 🏛 3D-зал групи: ходіть, грайте й говоріть разом наживо\n` +
  `/slots 1000 — крутнути слоти зі ставкою 1000\n` +
  `/bj — відкрити стіл блекджеку для всієї групи\n` +
  `/poker — покерний стіл (техаський холдем, у Mini App)\n` +
  `/roulette — рулетка на всю групу (раунд ${rl.ROUND_SEC} с)\n` +
  `/litak — ✈️ Літачок на всю групу: множник росте, забери, поки літачок у небі (/litak 1000 2 — ставка з авто-виведенням на ×2)\n` +
  `/race — 🐗 перегони кабанів: ставки, 3D-трансляція, свій кабан. Великий заїзд щодня о ${EVENING}\n` +
  `/drive — 🏎 «Жерсть»: гонки без правил, 40 авто, тюнінг, перше авто в подарунок\n` +
  `/prognoz — 🔮 прогнози: став на справжні події (політика, крипта) за коефіцієнтами з Polymarket\n` +
  `/jackpot — 💎 джекпот групи: ${JACKPOT_RATE * 100}% кожної ставки в банк, щодня о ${DRAW_TIME} його отримує випадковий гравець\n` +
  `/duel 5000 — дуель на кубиках (відповіддю на повідомлення суперника або відкритий виклик)\n` +
  `бонус — щоденно ${fmt(config.dailyBonus)} ₴ + ${config.dailyFreeSpins} фріспінів\n` +
  `/fs — фріспін у слотах (як ставка ${FREE_SPIN_BET} ₴)\n` +
  `/fs 10 — об'єднати 10 фріспінів в один спін зі ставкою ${fmt(freeSpinStake(10))} ₴ (/fs все — усі одразу)\n` +
  `/balance — твій баланс\n/top — лідери групи\n\n` +
  `Слоти: 7️⃣7️⃣7️⃣ ×20, три однакові ×7, дві 7️⃣ ×2.\n` +
  `Блекджек: блекджек платить 3:2, дилер стоїть на 17.`;

export function createBot() {
  const bot = new Bot(config.botToken);
  const sync = tableSync(bot);
  const roulette = rouletteSync(bot);
  const crash = crashSync(bot);
  const races = raceSync(bot);

  // A late or duplicate button answer must never abort the game logic that follows it.
  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    if (!res.ok && method === "answerCallbackQuery") return { ok: true, result: true } as unknown as typeof res;
    return res;
  });

  // Every message from a real user registers them (and their group membership).
  bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) await upsertPlayer(ctx.from, ctx.chat?.id);
    await next();
  });

  // In a group, the bot answers a command as a reply to the message that called it,
  // so everyone sees whose deposit, bonus or spin it is.
  bot.use(async (ctx, next) => {
    if (ctx.message) {
      const rp = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };
      const reply = ctx.reply.bind(ctx), dice = ctx.replyWithDice.bind(ctx);
      ctx.reply = ((text, other, signal) => reply(text, { ...rp, ...other }, signal)) as typeof ctx.reply;
      ctx.replyWithDice = ((emoji, other, signal) => dice(emoji, { ...rp, ...other }, signal)) as typeof ctx.replyWithDice;
    }
    await next();
  });

  bot.command("start", (ctx) =>
    ctx.reply(`Вітаю, ${nameOf(ctx)}! Почни з /deposit, щоб отримати ${uah(config.depositAmount)}.\n\n${HELP}`, {
      parse_mode: "HTML",
    }));
  bot.command("help", (ctx) => ctx.reply(HELP, { parse_mode: "HTML" }));

  bot.command("balance", async (ctx) => {
    const p = await upsertPlayer(ctx.from!, ctx.chat.id);
    const fs = p.free_spins > 0 ? `\n🎟 Фріспінів: ${p.free_spins} (/fs)` : "";
    await ctx.reply(`💰 ${nameOf(ctx)}, твій баланс: <b>${uah(p.balance)}</b>${fs}`, { parse_mode: "HTML" });
  });

  bot.command(["deposit", "dep"], async (ctx) => {
    const balance = await deposit(ctx.from!.id);
    if (balance === null) {
      await ctx.reply(`${nameOf(ctx)}, депозит уже був використаний. Більше поки отримати не можна 🙂`, { parse_mode: "HTML" });
    } else {
      const msg = await ctx.reply(`💸 ${nameOf(ctx)}, депозит ${uah(config.depositAmount)} зараховано! Баланс: <b>${uah(balance)}</b>`, {
        parse_mode: "HTML",
      });
      background(sendWinVideo(bot.api, ctx.chat.id, msg.message_id));
    }
  });

  async function bonus(ctx: Context) {
    const r = await claimBonus(ctx.from!.id);
    if (r.ok) {
      const msg = await ctx.reply(
        `🎁 ${nameOf(ctx)}, бонус: +${uah(config.dailyBonus)} і +${config.dailyFreeSpins} фріспінів!\n` +
          `Баланс: <b>${uah(r.balance)}</b>, фріспінів: ${r.freeSpins}. Крути: /fs або всі одразу: /fs все`,
        { parse_mode: "HTML" },
      );
      background(sendWinVideo(bot.api, ctx.chat!.id, msg.message_id));
    } else {
      const mins = Math.ceil((r.nextAt.getTime() - Date.now()) / 60000);
      await ctx.reply(`⏳ ${nameOf(ctx)}, наступний бонус через ${Math.floor(mins / 60)} год ${mins % 60} хв`, {
        parse_mode: "HTML",
      });
    }
  }
  bot.command("bonus", bonus);
  bot.hears(/^\s*бонус\s*!*\s*$/i, bonus);

  bot.command("top", async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Таблиця лідерів працює в групах 🙂");
    const rows = await groupLeaderboard(ctx.chat.id);
    if (!rows.length) return ctx.reply("Поки що ніхто не грав.");
    const medals = ["🥇", "🥈", "🥉"];
    const lines = rows.map(
      (r, i) => `${medals[i] ?? `${i + 1}.`} ${esc(r.first_name ?? r.username ?? "Гравець")} — ${uah(r.balance)}`,
    );
    await ctx.reply(`🏆 <b>Лідери групи</b>\n\n${lines.join("\n")}`, { parse_mode: "HTML" });
  });

  // ---------- slots ----------
  async function spin(ctx: Context, bet: number, free: { count: number; left: number } | null) {
    const uid = ctx.from!.id;
    let dice;
    try {
      dice = await ctx.replyWithDice("🎰");
    } catch (e) {
      // refund if Telegram refused to roll
      if (free) await returnFreeSpins(uid, free.count);
      else await credit(sql_, uid, bet);
      throw e;
    }
    const value = dice.dice.value;
    const mult = slotMultiplier(value);
    const payout = bet * mult;
    const balance = payout > 0 ? await credit(sql_, uid, payout) : null;
    await recordRound(sql_, {
      telegramId: uid, chatId: ctx.chat!.id, game: "slots", bet, payout,
      result: { value, reels: decodeSlot(value), mult, free: !!free, ...(free && free.count > 1 && { freeCount: free.count }) },
    });
    await sleep(2200); // let the reels stop spinning before revealing the result
    const reels = decodeSlot(value).join(" | ");
    const tag = free ? ` 🎟 (${free.count > 1 ? `фріспіни ×${free.count}, ставка ${uah(bet)}` : "фріспін"}, лишилось ${free.left})` : "";
    const text = mult > 0
      ? `${mult >= 20 ? "🎉🎉🎉 ДЖЕКПОТ! " : "🎉 "}${nameOf(ctx)} виграє <b>${uah(payout)}</b> (×${mult})${tag}\n${reels}\nБаланс: ${uah(balance!)}`
      : `${nameOf(ctx)}: ${reels} — мимо${free ? "" : `, −${uah(bet)}`}${tag}`;
    const msg = await ctx.reply(text, { parse_mode: "HTML", reply_parameters: { message_id: dice.message_id } });
    if (mult >= 20) background(sendWinVideo(bot.api, ctx.chat!.id, msg.message_id));
  }

  bot.command(["slots", "slot"], async (ctx) => {
    const bet = parseBet(ctx.match, SLOT_DEFAULT)!;
    if (bet < SLOT_MIN || bet > SLOT_MAX) {
      return ctx.reply(`Ставка від ${SLOT_MIN} до ${uah(SLOT_MAX)}. Наприклад: /slots 1000`);
    }
    if ((await debit(sql_, ctx.from!.id, bet)) === null) {
      return ctx.reply(`😢 ${nameOf(ctx)}, недостатньо коштів для ставки ${uah(bet)}. Баланс: /balance. Ще не брав депозит? /deposit`, {
        parse_mode: "HTML",
      });
    }
    await spin(ctx, bet, null);
  });

  bot.command(["fs", "freespin"], async (ctx) => {
    const have = (await upsertPlayer(ctx.from!, ctx.chat.id)).free_spins;
    const count = parseFreeSpins(String(ctx.match ?? ""), have);
    if (count === null) {
      return ctx.reply(`Можна об'єднати від 1 до ${fmt(FREE_SPINS_MAX)} фріспінів. Наприклад: /fs 10 або /fs все`);
    }
    const left = await useFreeSpins(ctx.from!.id, count);
    if (left === null) {
      return ctx.reply(
        have > 0
          ? `${nameOf(ctx)}, у тебе лише ${have} 🎟. Щоб поставити всі одразу: /fs все`
          : `${nameOf(ctx)}, фріспінів немає. Напиши «бонус», щоб отримати щоденні 🎁`,
        { parse_mode: "HTML" },
      );
    }
    await spin(ctx, freeSpinStake(count), { count, left });
  });

  // ---------- blackjack ----------
  async function openTable(ctx: Context, bet?: number) {
    const r = await bj.openTable(ctx.chat!.id, actor(ctx), bet);
    if (r.kind === "exists") {
      const replyTo = r.table.message_id ? { reply_parameters: { message_id: r.table.message_id, allow_sending_without_reply: true } } : {};
      return ctx.reply("За цим столом уже йде гра 👆 Приєднуйся або дочекайся кінця.", replyTo);
    }
    const view = await sync.view(r.table);
    const msg = await ctx.reply(view.text, { parse_mode: "HTML", reply_markup: view.keyboard });
    await bj.setMessageId(r.table.id, msg.message_id);
  }

  bot.command(["bj", "blackjack"], (ctx) => openTable(ctx, parseBet(ctx.match)));

  bot.callbackQuery("bj:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup(); // remove the button from the old table
    await openTable(ctx);
  });

  bot.callbackQuery(/^bj:(join|leave|deal|hit|stand|double):(\d+)(?::(\d+))?$/, async (ctx) => {
    const [, action, idStr, betStr] = ctx.match;
    const id = Number(idStr), me = actor(ctx);
    let r: bj.ActionResult;
    switch (action) {
      case "join": r = await bj.join(id, me, Number(betStr)); break;
      case "leave": r = await bj.leave(id, me); break;
      case "deal": r = await bj.deal(id, me); break;
      default: r = await bj.act(id, me, action as "hit" | "stand" | "double");
    }
    await ctx.answerCallbackQuery(r.alert ? { text: r.alert } : undefined);
    if (r.table) await sync.changed(r.table);
  });

  // ---------- poker (played in the Mini App, the chat only shows the table) ----------
  bot.command("poker", async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Покер грається в групі: додай мене в групу й напиши там /poker 🙂");
    await postPokerTable(bot, ctx.chat.id, ctx.message?.message_id);
  });

  // ---------- 3D hall ----------
  bot.command(["hall", "zal"], async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Зал є в кожної групи: додай мене в групу й напиши там /hall 🙂");
    await postHall(bot, ctx.chat.id, ctx.message?.message_id);
  });

  // ---------- 🔮 bets on real events ----------
  bot.command(["prognoz", "predict", "pm"], (ctx) => postPredict(bot, ctx.chat.id, ctx.message?.message_id));

  // ---------- roulette ----------
  async function openRoulette(ctx: Context) {
    const res = await roulette.open(ctx.chat!.id, ctx.from!.id, ctx.message?.message_id);
    if (res.kind === "exists") {
      const rp = res.round.message_id ? { reply_parameters: { message_id: res.round.message_id, allow_sending_without_reply: true } } : {};
      return ctx.reply("Раунд рулетки вже йде 👆 Став!", rp);
    }
  }
  bot.command(["roulette", "rl"], openRoulette);

  bot.command("bet", async (ctx) => {
    const [amountStr, ...rest] = (ctx.match ?? "").trim().split(/\s+/);
    const amount = parseBet(amountStr);
    const kind = rl.parseKind(rest.join(" "));
    if (!amount || !kind) return ctx.reply("Формат: /bet 1000 17 (або red, black, парне, 1-12 …)");
    const [open] = await sql_<{ id: string }[]>`
      select id from casino.roulette_rounds where chat_id = ${ctx.chat.id} and status = 'open'`;
    if (!open) return ctx.reply("Зараз немає раунду. Почни: /roulette");
    const r = await rl.placeBet(Number(open.id), actor(ctx), kind, amount);
    if (r.due) background(roulette.spin(Number(open.id)));
    if (!r.round) return ctx.reply(r.alert);
    await roulette.refresh(r.round);
  });

  bot.callbackQuery(/^rl:chip:(\d+):(\d+)$/, async (ctx) => {
    const r = await rl.setChip(Number(ctx.match[1]), ctx.from.id, Number(ctx.match[2]));
    await ctx.answerCallbackQuery({ text: r.alert });
  });

  bot.callbackQuery(/^rl:bet:(\d+):(\w+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const r = await rl.placeBet(id, actor(ctx), ctx.match[2]);
    await ctx.answerCallbackQuery({ text: r.alert });
    if (r.due) background(roulette.spin(id));
    if (r.round) await roulette.refresh(r.round);
  });

  bot.callbackQuery(/^rl:spin:(\d+)$/, async (ctx) => {
    const round = await rl.getRound(Number(ctx.match[1]));
    if (!round || round.status !== "open") return ctx.answerCallbackQuery({ text: "Раунд уже крутиться" });
    if (round.created_by !== ctx.from.id) {
      return ctx.answerCallbackQuery({ text: "Крутити раніше може лише той, хто почав раунд" });
    }
    if (!round.bets.length) return ctx.answerCallbackQuery({ text: "Спершу хтось має поставити" });
    await ctx.answerCallbackQuery({ text: "Крутимо! 🎡" });
    await roulette.spin(round.id, true);
  });

  bot.callbackQuery("rl:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    await openRoulette(ctx);
  });

  // ---------- ✈️ Літачок (crash) ----------
  bot.command(["litak", "plane", "crash", "cr"], async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Літачок літає в групі: додай мене в групу й напиши там /litak 🙂");
    const [a, b] = (ctx.match ?? "").trim().split(/\s+/);
    const amount = a ? parseBet(a) : undefined;
    if (a && (!amount || amount < cr.BET_MIN || amount > cr.BET_MAX)) {
      return ctx.reply(`Ставка від ${cr.BET_MIN} до ${uah(cr.BET_MAX)}. Наприклад: /litak 1000 або /litak 1000 2.5`);
    }
    const auto = b ? cr.parseAuto(b) : null;
    if (b && auto === null) return ctx.reply("Авто-виведення від 1.01 до 100. Наприклад: /litak 1000 2.5");

    let round = await cr.latestRound(ctx.chat.id);
    let opened = false;
    if (!round || cr.phaseOf(round) !== "betting") {
      if (round && (round.status === "betting" || round.status === "flying")) {
        crash.catchUp(round);
        const rp = round.message_id ? { reply_parameters: { message_id: round.message_id, allow_sending_without_reply: true } } : {};
        return ctx.reply("Літачок уже в небі 👆 Став на наступний рейс.", rp);
      }
      round = (await crash.open(ctx.chat.id, ctx.from!.id, ctx.message?.message_id)).round;
      opened = true;
    }
    if (!amount) {
      if (opened) return;
      const rp = round.message_id ? { reply_parameters: { message_id: round.message_id, allow_sending_without_reply: true } } : {};
      return ctx.reply("Рейс уже набирає пасажирів 👆 Став!", rp);
    }
    const r = await cr.placeBet(round.id, actor(ctx), amount, auto ?? undefined);
    if (!r.ok) return ctx.reply(`${nameOf(ctx)}, ${r.alert.charAt(0).toLowerCase()}${r.alert.slice(1)}`, { parse_mode: "HTML" });
    if (r.round) await crash.refresh(r.round);
  });

  bot.callbackQuery(/^cr:bet:(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]), amount = Number(ctx.match[2]);
    if (!cr.CHIPS.includes(amount)) return ctx.answerCallbackQuery({ text: "Невідома ставка" });
    const r = await cr.placeBet(id, actor(ctx), amount);
    await ctx.answerCallbackQuery({ text: r.alert });
    if (r.due) crash.catchUp(await cr.getRound(id));
    if (r.round) await crash.refresh(r.round);
  });

  bot.callbackQuery(/^cr:out:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const r = await cr.cashOut(id, ctx.from.id);
    await ctx.answerCallbackQuery({ text: r.alert, show_alert: !r.ok && !!r.due });
    if (r.due) background(crash.finish(id));
    if (r.round) await crash.refresh(r.round);
  });

  bot.callbackQuery("cr:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    const res = await crash.open(ctx.chat!.id, ctx.from.id);
    if (res.kind === "exists") {
      const rp = res.round.message_id ? { reply_parameters: { message_id: res.round.message_id, allow_sending_without_reply: true } } : {};
      await ctx.reply("Рейс уже набирає пасажирів 👆", rp);
    }
  });

  // ---------- 🐗 boar races ----------
  async function openRace(ctx: Context) {
    const res = await races.open(ctx.chat!.id, ctx.from!.id, ctx.message?.message_id);
    if (res.kind === "exists") {
      const rp = res.race.message_id ? { reply_parameters: { message_id: res.race.message_id, allow_sending_without_reply: true } } : {};
      await ctx.reply(res.race.status === "running" ? "Кабани вже біжать 👆" : "Заїзд уже оголошено 👆 Став!", rp);
    }
    return res.race;
  }
  bot.command(["race", "kabany", "perehony"], async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Кабани бігають у групі: додай мене в групу й напиши там /race 🙂");
    const text = String(ctx.match ?? "").trim();
    if (!text) return void await openRace(ctx);
    const bet = parseRaceBet(text);
    if (!bet || bet.amount < RACE_MIN || bet.amount > RACE_MAX) {
      return ctx.reply(`Ставка від ${RACE_MIN} до ${uah(RACE_MAX)} і номер кабана. Наприклад: /race 1000 3 або /race 1000 3 топ`);
    }
    const race = await latestRace(ctx.chat.id);
    if (!race || race.status !== "betting") {
      return ctx.reply("Зараз немає заїзду зі ставками. Оголоси новий: /race");
    }
    const r = await placeRaceBet(race.id, actor(ctx), bet.lane, bet.kind, bet.amount, ctx.chat.id);
    await ctx.reply(`🐗 ${nameOf(ctx)}: ${esc(r.alert)}`, { parse_mode: "HTML" });
    if (r.race) await races.refresh(r.race);
  });

  bot.callbackQuery(/^rc:bet:(\d+):([0-5])$/, async (ctx) => {
    const r = await chatBet(Number(ctx.match[1]), ctx.chat!.id, actor(ctx), Number(ctx.match[2]));
    await ctx.answerCallbackQuery({ text: r.alert });
    if (r.race) await races.refresh(r.race);
  });

  bot.callbackQuery("rc:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await openRace(ctx);
  });

  // ---------- 🏎 car races ----------
  bot.command(["drive", "gonky", "zherst"], async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Гараж відчиняється з групи: напиши там /drive 🙂");
    const v = await renderDrive(ctx.chat.id);
    await ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.keyboard });
  });

  // ---------- daily group jackpot ----------
  bot.command(["jackpot", "jp"], async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Джекпот є в кожної групи: напиши /jackpot у групі з ботом 🙂");
    const s = await jackpotStatus(ctx.chat.id);
    await ctx.reply(renderJackpot(s!), { parse_mode: "HTML" });
  });

  // ---------- duels ----------
  bot.command("duel", async (ctx) => {
    const bet = parseBet(ctx.match);
    if (!bet || bet < duel.DUEL_MIN) {
      return ctx.reply(`Вкажи ставку від ${uah(duel.DUEL_MIN)}: /duel 5000\nВідповіддю на повідомлення друга — виклик саме йому, без відповіді — будь-кому.`);
    }
    const r = ctx.message?.reply_to_message;
    const target = r?.from && !r.from.is_bot && r.from.id !== ctx.from!.id ? { id: r.from.id, name: r.from.first_name } : null;
    if (target) await upsertPlayer(r!.from!, ctx.chat.id);
    const res = await duel.createDuel(ctx.chat.id, actor(ctx), bet, target);
    if (!res.ok) {
      return ctx.reply(`😢 ${nameOf(ctx)}, недостатньо коштів для ставки ${uah(bet)}. Ще не брав депозит? /deposit`, { parse_mode: "HTML" });
    }
    const d = res.duel;
    const who = target ? `<b>${esc(target.name)}</b>` : "будь-кого з групи";
    const kb = new InlineKeyboard().text("⚔️ Прийняти", `duel:acc:${d.id}`).text(target ? "❌ Відхилити" : "❌ Скасувати", `duel:no:${d.id}`);
    const msg = await ctx.reply(
      `⚔️ <b>Дуель на ${uah(bet)}</b>\n${nameOf(ctx)} викликає ${who}!\n\nОбидва кидають 🎲, у кого більше — забирає <b>${uah(bet * 2)}</b>.\nВиклик діє ${duel.DUEL_EXPIRE_MIN} хв.`,
      { parse_mode: "HTML", reply_markup: kb },
    );
    await duel.setDuelMessage(d.id, msg.message_id);
  });

  bot.callbackQuery(/^duel:no:(\d+)$/, async (ctx) => {
    const r = await duel.cancelDuel(Number(ctx.match[1]), actor(ctx));
    await ctx.answerCallbackQuery({ text: r.alert });
    if (r.duel) {
      await ignoreNotModified(ctx.editMessageText(
        `⚔️ Дуель на ${uah(r.duel.bet)} від ${esc(r.duel.challenger_name)} — ${r.alert.toLowerCase()}.`,
        { parse_mode: "HTML" },
      ));
    }
  });

  bot.callbackQuery(/^duel:acc:(\d+)$/, async (ctx) => {
    const r = await duel.acceptDuel(Number(ctx.match[1]), actor(ctx));
    if (!r.ok) {
      await ctx.answerCallbackQuery({ text: r.alert, show_alert: true });
      if (r.duel) await ignoreNotModified(ctx.editMessageText(`⚔️ Дуель від ${esc(r.duel.challenger_name)} прострочена.`));
      return;
    }
    await ctx.answerCallbackQuery({ text: "Поїхали! 🎲" });
    const d = r.duel;
    const a = esc(d.challenger_name), b = esc(d.opponent_name!);
    await ignoreNotModified(ctx.editMessageText(
      `⚔️ <b>${a}</b> vs <b>${b}</b> на ${uah(d.bet)}\nПерший кубик — ${a}, другий — ${b} 👇`,
      { parse_mode: "HTML" },
    ));
    const rolls: [number, number][] = [];
    let winner: number | null = null;
    try {
      for (let round = 0; round < 3 && winner === null; round++) {
        if (round > 0) await ctx.reply("🤝 Нічия! Перекидаємо…");
        const x = (await ctx.replyWithDice("🎲")).dice.value;
        const y = (await ctx.replyWithDice("🎲")).dice.value;
        rolls.push([x, y]);
        await sleep(3500); // let both dice finish rolling
        if (x !== y) winner = x > y ? d.challenger_id : d.opponent_id!;
      }
    } catch (e) {
      await duel.settleDuel(d, null, { rolls, error: true }); // refund both if Telegram failed mid-duel
      throw e;
    }
    await duel.settleDuel(d, winner, rolls);
    const [x, y] = rolls[rolls.length - 1];
    if (winner === null) {
      await ctx.reply(`🤝 Три нічиї поспіль! Ставки повернуто обом.`);
    } else {
      const w = winner === d.challenger_id ? a : b;
      const l = winner === d.challenger_id ? b : a;
      await ctx.reply(
        `🏆 <b>${w}</b> перемагає ${l} (${x} : ${y}) і забирає <b>${uah(d.bet * 2)}</b>!\nРеванш? /duel ${d.bet}`,
        { parse_mode: "HTML" },
      );
    }
  });

  bot.catch((err) => console.error("Bot error:", err.error));
  return bot;
}

