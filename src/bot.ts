import { Bot, Context } from "grammy";
import { config } from "./config.js";
import { upsertPlayer, claimBonus, groupLeaderboard } from "./players.js";

const fmt = (n: string | number) => Number(n).toLocaleString("uk-UA");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

function nameOf(ctx: Context) {
  return esc(ctx.from?.first_name ?? "Гравець");
}

export function createBot() {
  const bot = new Bot(config.botToken);

  // Every message from a real user registers them (and their group membership).
  bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) await upsertPlayer(ctx.from, ctx.chat?.id);
    await next();
  });

  bot.command("start", (ctx) =>
    ctx.reply(
      `🎰 Вітаю, ${nameOf(ctx)}! Ти отримав <b>${fmt(config.startBalance)}</b> монет на старт.\n\n` +
        `/balance — твій баланс\n/bonus — щоденний бонус\n/top — лідери цієї групи\n\n` +
        `Блекджек і слоти зʼявляться в наступному оновленні.`,
      { parse_mode: "HTML" },
    ),
  );

  bot.command("balance", async (ctx) => {
    const p = await upsertPlayer(ctx.from!, ctx.chat.id);
    await ctx.reply(`💰 ${nameOf(ctx)}, твій баланс: <b>${fmt(p.balance)}</b> монет`, { parse_mode: "HTML" });
  });

  bot.command("bonus", async (ctx) => {
    const r = await claimBonus(ctx.from!.id);
    if (r.ok) {
      await ctx.reply(`🎁 +${fmt(config.dailyBonus)} монет! Баланс: <b>${fmt(r.balance)}</b>`, { parse_mode: "HTML" });
    } else {
      const mins = Math.ceil((r.nextAt.getTime() - Date.now()) / 60000);
      const h = Math.floor(mins / 60), m = mins % 60;
      await ctx.reply(`⏳ Наступний бонус через ${h} год ${m} хв`);
    }
  });

  bot.command("top", async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply("Таблиця лідерів працює в групах 🙂");
    const rows = await groupLeaderboard(ctx.chat.id);
    if (!rows.length) return ctx.reply("Поки що ніхто не грав.");
    const medals = ["🥇", "🥈", "🥉"];
    const lines = rows.map(
      (r, i) => `${medals[i] ?? `${i + 1}.`} ${esc(r.first_name ?? r.username ?? "Гравець")} — ${fmt(r.balance)}`,
    );
    await ctx.reply(`🏆 <b>Лідери групи</b>\n\n${lines.join("\n")}`, { parse_mode: "HTML" });
  });

  bot.catch((err) => console.error("Bot error:", err.error));
  return bot;
}
