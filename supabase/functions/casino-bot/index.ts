import { webhookCallback } from "grammy";
import { createBot } from "./bot.ts";
import { webhookSecret } from "./config.ts";
import { miniApp } from "./miniapp.ts";
import { pokerApp } from "./pokerapp.ts";
import { drawDue } from "./jackpot.ts";
import { predictSettle } from "./predictgame.ts";
import { raceSync } from "./racegame.ts";
import { avatarResponse, isAvatarPath } from "./hall.ts";

const bot = createBot();
const handleUpdate = webhookCallback(bot, "std/http", { secretToken: await webhookSecret() });

const app = miniApp(bot);
const poker = pokerApp(bot);
const races = raceSync(bot);

Deno.serve(async (req) => {
  // Mini App APIs: .../functions/v1/casino-bot/app (blackjack) and .../casino-bot/poker
  const path = new URL(req.url).pathname;
  if (path.endsWith("/app") || path.endsWith("/poker")) {
    try {
      return await (path.endsWith("/poker") ? poker(req) : app(req));
    } catch (err) {
      console.error("mini app failed:", err instanceof Error ? err.message : String(err));
      return new Response(JSON.stringify({ ok: false, alert: "Помилка сервера, спробуй ще раз" }), {
        status: 500,
        headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" },
      });
    }
  }
  if (req.method === "GET" && isAvatarPath(path)) return await avatarResponse(bot, path);
  // pg_cron (casino.jackpot_tick) calls this when a group's daily jackpot draw is due.
  // It takes no input and only runs draws whose time has come, so anyone may call it.
  if (path.endsWith("/jackpot-tick")) {
    try {
      return new Response(`drawn ${await drawDue(bot)}`);
    } catch (err) {
      console.error("jackpot tick failed:", err instanceof Error ? err.message : String(err));
      return new Response("error", { status: 500 });
    }
  }
  // pg_cron (casino.predict_tick) calls this while there are open bets on real events. No input either;
  // it reads Polymarket at most once in 10 seconds, however often it is called.
  if (path.endsWith("/predict-tick")) {
    try {
      return new Response(`settled ${await predictSettle(bot)}`);
    } catch (err) {
      console.error("predict tick failed:", err instanceof Error ? err.message : String(err));
      return new Response("error", { status: 500 });
    }
  }
  // pg_cron (casino.race_tick) calls this while a boar race is due: the evening one at 20:00, starts, finishes.
  if (path.endsWith("/race-tick")) {
    try {
      return new Response(`races ${await races.tick()}`);
    } catch (err) {
      console.error("race tick failed:", err instanceof Error ? err.message : String(err));
      return new Response("error", { status: 500 });
    }
  }
  if (req.method !== "POST") return new Response("ok");
  try {
    return await handleUpdate(req);
  } catch (err) {
    // Log only the underlying error: the full BotError object would print the bot token.
    const e = (err as { error?: unknown }).error ?? err;
    console.error("update failed:", e instanceof Error ? e.message : String(e));
    // Answer 200 so Telegram does not retry the same update forever.
    return new Response("error", { status: 200 });
  }
});
