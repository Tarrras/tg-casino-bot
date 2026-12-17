import { createBot } from "./bot.js";

const bot = createBot();

await bot.api.setMyCommands([
  { command: "balance", description: "Мій баланс" },
  { command: "bonus", description: "Щоденний бонус" },
  { command: "top", description: "Лідери групи" },
]);

process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());

console.log("Bot is running…");
await bot.start();
