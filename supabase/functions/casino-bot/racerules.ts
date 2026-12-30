// 🐗 Rules of the boar races: strength, odds, who finishes where. No database or Telegram here,
// so the tests and anybody who wants to check a race can run it on its own.

export const LANES = 6;
export const RTP = 0.97;            // what a bet returns on average
export const OWNER_CUT = 0.02;      // of all bets of a race, to the owner of the winner
export const BET_SEC = 45;          // betting time of a quick race
export const RACE_MS = 34_000;      // from the start until the money is paid (the page shows the race meanwhile)
export const CLOSE_MS = 700;        // bets close a moment before the start, when the result goes out
export const BET_MIN = 100;
export const BET_MAX = 50_000;      // per player and race, all bets together
export const BOARS_MAX = 3;        // a player picks at most so many boars in one race, win and top three together
export const CHIPS = [100, 500, 1000, 5000, 10_000];

export const EVENING = "20:30";     // Kyiv time; bets open at 20:00 (db/009_races.sql)
export const PURSE = [10_000, 5000, 2500]; // evening race: to the owners of the first three boars

export const BOAR_PRICE = 15_000;
export const LEVEL_MAX = 10;
export const trainCost = (level: number) => 3000 * (level + 1);

export const COATS = 8, HATS = 7;   // looks, drawn by miniapp/race/boar.js

/** How a boar feels today: rolled when the race opens, so it is already in the odds. */
export const FORMS = [
  { name: "у формі", ico: "💪", k: 5 },
  { name: "під пивом", ico: "🍺", k: 4 },
  { name: "в дрова", ico: "🥴", k: 3 },
] as const;

export interface Runner {
  lane: number;               // 0..5, shown as №1..№6
  boarId: number | null;      // null: a boar of the house
  ownerId: number | null;
  owner: string | null;
  name: string; coat: number; hat: number; level: number;
  form: number;               // index in FORMS
}

/** Boars that fill the empty lanes. */
export const HOUSE: { name: string; coat: number; hat: number; level: number }[] = [
  { name: "Хрюндель", coat: 0, hat: 0, level: 2 }, { name: "Шкварка", coat: 1, hat: 3, level: 1 },
  { name: "Турбосало", coat: 2, hat: 6, level: 5 }, { name: "Похміл", coat: 3, hat: 0, level: 0 },
  { name: "Кухоль", coat: 4, hat: 1, level: 3 }, { name: "Борщ", coat: 5, hat: 0, level: 2 },
  { name: "Бочка", coat: 6, hat: 4, level: 1 }, { name: "Галушка", coat: 7, hat: 2, level: 4 },
  { name: "Відбивна", coat: 0, hat: 6, level: 3 }, { name: "Жолудь", coat: 3, hat: 3, level: 2 },
  { name: "Копито", coat: 4, hat: 0, level: 4 }, { name: "Хміль", coat: 2, hat: 1, level: 0 },
];

/** Strength, a whole number: an untrained sober boar is 50, the best possible one is 100. */
export const weightOf = (r: { level: number; form: number }) => (10 + r.level) * FORMS[r.form].k;

/** Chance of lane i to win: its share of the total strength. */
export const winChance = (w: number[], i: number) => w[i] / w.reduce((a, b) => a + b, 0);

/** Chance of lane i to be among the first three (each next place is drawn from those who are left). */
export function topChance(w: number[], i: number): number {
  const all = w.reduce((a, b) => a + b, 0);
  let p = w[i] / all;
  for (let a = 0; a < w.length; a++) {
    if (a === i) continue;
    const pa = w[a] / all, left = all - w[a];
    p += pa * (w[i] / left);
    for (let b = 0; b < w.length; b++) if (b !== i && b !== a) p += pa * (w[b] / left) * (w[i] / (left - w[b]));
  }
  return p;
}

/** Odds in hundredths for a chance. */
export const oddsOf = (p: number) => Math.max(101, Math.floor((RTP * 100) / p + 1e-9));

export type BetKind = "win" | "top";
export const oddsTable = (runners: Runner[]) => {
  const w = runners.map(weightOf);
  return runners.map((_, i) => ({ win: oddsOf(winChance(w, i)), top: oddsOf(topChance(w, i)) }));
};

export async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newSeed(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The result, fixed by the seed: every lane draws r = (first 52 bits of sha256("seed:lane")) / 2^52
 * and gets the time −ln(1 − r) / strength. The shortest time wins; that gives exactly the chances above.
 */
export async function finishOrder(seed: string, runners: Runner[]): Promise<number[]> {
  const time = await Promise.all(runners.map(async (r, i) => {
    const u = parseInt((await sha256Hex(`${seed}:${i + 1}`)).slice(0, 13), 16) / 2 ** 52;
    return -Math.log(1 - u) / weightOf(r);
  }));
  return runners.map((_, i) => i).sort((a, b) => time[a] - time[b] || a - b);
}

/** Does a bet pay, given the finishing order? */
export const isWon = (b: { lane: number; kind: BetKind }, finish: number[]) =>
  b.kind === "win" ? finish[0] === b.lane : finish.slice(0, 3).includes(b.lane);

/** May the player bet on this lane too? A boar they already picked is always fine. */
export const mayPick = (bets: { id: number; lane: number }[], id: number, lane: number) => {
  const picked = new Set(bets.filter((b) => b.id === id).map((b) => b.lane));
  return picked.has(lane) || picked.size < BOARS_MAX;
};

/** A name for a boar: 2–16 letters, digits, spaces and simple marks. Null if it doesn't fit. */
export function cleanName(raw: unknown): string | null {
  const s = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} '’.!-]{1,15}$/u.test(s) ? s : null;
}

/** "/race 1000 3" or "/race 1000 3 топ": a bet from the chat. */
export function parseRaceBet(text: string): { amount: number; lane: number; kind: BetKind } | null {
  const m = /^(\d{1,7})\s+(?:№|#)?([1-6])(?:\s+(топ|top)\s*-?\s*3?)?$/i.exec(text.trim());
  return m ? { amount: Number(m[1]), lane: Number(m[2]) - 1, kind: m[3] ? "top" : "win" } : null;
}

export function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function randInt(n: number): number {
  const buf = new Uint32Array(1), limit = Math.floor(0x100000000 / n) * n;
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}
