import { webhookCallback } from "grammy";
import { createBot } from "./bot.ts";
import { webhookSecret } from "./config.ts";
import { miniApp } from "./miniapp.ts";
import { pokerApp } from "./pokerapp.ts";

const bot = createBot();
const handleUpdate = webhookCallback(bot, "std/http", { secretToken: await webhookSecret() });

const app = miniApp(bot);
const poker = pokerApp(bot);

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
