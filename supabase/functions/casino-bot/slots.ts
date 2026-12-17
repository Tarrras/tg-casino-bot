// Telegram's 🎰 dice returns a value 1..64 that encodes three reels.
// Reel symbol index = ((value - 1) >> (2 * reel)) & 3.
export const SLOT_MIN = 10, SLOT_MAX = 100_000, SLOT_DEFAULT = 100;

export const SYMBOLS = ["BAR", "🍇", "🍋", "7️⃣"] as const;

export function decodeSlot(value: number): string[] {
  const v = value - 1;
  return [0, 1, 2].map((i) => SYMBOLS[(v >> (2 * i)) & 3]);
}

/** Payout multiplier. Return to player is about 92%. */
export function slotMultiplier(value: number): number {
  const reels = decodeSlot(value);
  const sevens = reels.filter((s) => s === "7️⃣").length;
  if (sevens === 3) return 20; // 777 jackpot
  if (reels[0] === reels[1] && reels[1] === reels[2]) return 7; // three of a kind
  if (sevens === 2) return 2;
  return 0;
}

/** A fair roll for the Mini App, with the same 1..64 values as Telegram's 🎰 dice. */
export function rollSlot(): number {
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] & 63) + 1; // 256 is a multiple of 64, so every value is equally likely
}
