// Telegram's 🎰 dice returns a value 1..64 that encodes three reels.
// Reel symbol index = ((value - 1) >> (2 * reel)) & 3.
export const SLOT_MIN = 10, SLOT_MAX = 100_000, SLOT_DEFAULT = 100;

/** One free spin plays like this bet (₴). */
export const FREE_SPIN_BET = 100;
/** The most free spins that fit into one spin, so its stake stays within SLOT_MAX. */
export const FREE_SPINS_MAX = SLOT_MAX / FREE_SPIN_BET;

/** Stake of one spin that burns `count` free spins at once: 10 free spins play like a 1000 ₴ bet. */
export function freeSpinStake(count: number): number {
  return count * FREE_SPIN_BET;
}

export function isFreeSpinCount(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= FREE_SPINS_MAX;
}

/** Reads "/fs", "/fs 10" or "/fs все" (`have` = free spins the player owns). Null if it makes no sense. */
export function parseFreeSpins(text: string | undefined, have: number): number | null {
  const word = (text ?? "").trim().split(/\s+/)[0].toLowerCase();
  if (!word) return 1;
  if (["все", "всі", "усе", "усі", "all", "max"].includes(word)) return Math.min(Math.max(have, 1), FREE_SPINS_MAX);
  const n = Number(word);
  return isFreeSpinCount(n) ? n : null;
}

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
