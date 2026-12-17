const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♠", "♥", "♦", "♣"];

/** A shuffled shoe of `decks` decks (Fisher–Yates with crypto randomness). */
export function newShoe(decks = 4): string[] {
  const shoe: string[] = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) shoe.push(r + s);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shoe[i], shoe[j]] = [shoe[j], shoe[i]];
  }
  return shoe;
}

function randomInt(max: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

const rankOf = (card: string) => card.slice(0, -1);

export function handValue(hand: string[]): { total: number; soft: boolean } {
  let total = 0, aces = 0;
  for (const c of hand) {
    const r = rankOf(c);
    if (r === "A") { total += 11; aces++; }
    else if (r === "J" || r === "Q" || r === "K") total += 10;
    else total += Number(r);
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}

export const isBlackjack = (hand: string[]) => hand.length === 2 && handValue(hand).total === 21;
