function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing env/secret ${name}`);
  return value;
}

export const config = {
  botToken: required("CASINO_BOT_TOKEN"),
  // Supabase injects this into every Edge Function automatically.
  databaseUrl: required("SUPABASE_DB_URL"),
  depositAmount: 100_000, // one-time deposit per player, virtual UAH
  dailyBonus: 1000,
  dailyFreeSpins: 10,
  bonusCooldownHours: 24,
  freeSpinBet: 100, // a free spin plays like a 100 ₴ bet
  miniApp: {
    // The bot's Main Mini App (BotFather → Bot Settings → Configure Mini App).
    link: "https://t.me/casino_pivnoy_dep_bot",
    // Shows the "Відкрити стіл" button under group tables. Needs the Main Mini App URL set in BotFather (done 2026-12-17).
    enabled: true,
  },
};

/** Telegram webhook secret, derived from the bot token so no extra secret is needed. */
export async function webhookSecret(): Promise<string> {
  const data = new TextEncoder().encode(`webhook:${config.botToken}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}
