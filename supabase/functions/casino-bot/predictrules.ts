// deno test --no-lock predict_test.ts
// 🔮 Прогнози: the rules, without a database or network, so they are easy to test.
// Events, chances and results come from Polymarket's public Gamma API; the money is the game's ₴.

import { labelUk, titleUk } from "./predicttitles.ts";

export const BET_MIN = 100;
export const BET_MAX = 50_000;
export const CHIPS = [500, 1000, 5000, 10_000, 50_000];
/** The casino keeps 3%: a 50% chance pays ×1.94, not ×2. Selling a bet back costs the same 3%. */
export const KEEP = 0.97;
/** Bets are taken only on chances from 5% to 95%: outside that the result is all but known. */
export const PRICE_MIN = 0.05;
export const PRICE_MAX = 0.95;
/** Bets and sales stop an hour before the event ends, when prices jump faster than we see them. */
export const CLOSE_BEFORE_MS = 3600_000;
const MAX_AHEAD_MS = 730 * 24 * 3600_000;
const MAX_MARKETS = 8;

export const CATEGORIES = [
  { id: "crypto", tag: "crypto", name: "🪙 Крипта" },
  { id: "politics", tag: "politics", name: "🏛 Політика" },
  { id: "world", tag: "world", name: "🌍 Світ" },
  { id: "culture", tag: "pop-culture", name: "🎬 Культура" },
  { id: "tech", tag: "tech", name: "🤖 Технології" },
] as const;

/** The game is for fun: nothing about war, deaths, disasters or people's private troubles gets in. */
const GRIM = /\b(war|wars|warfare|invad\w*|invasion\w*|airstrikes?|strikes? (on|against|in)|military|nuclear|nuke\w*|missiles?|drones?|attack\w*|bomb\w*|kill\w*|assassin\w*|dead|die|dies|died|deaths?|casualt\w*|cease-?fire|truce|hostages?|captur\w*|troops?|shooting\w*|shooter|massacre\w*|genocid\w*|terror\w*|earthquakes?|hurricanes?|pandemic|suicide|rape\w*|murder\w*|executed|ukrain\w*|russia\w*|putin|zelensk\w*|kyiv|crimea|donbas\w*|gaza|hamas|hezbollah|israel\w*|iran\w*|blockade|regime|evacuat\w*|affairs?|divorce\w*|pregnan\w*|arrest\w*|custody|cancer|health)\b/i;
export const isGrim = (text: string) => GRIM.test(text);

/** A market as Gamma returns it (only the fields used; outcomes and prices are JSON inside strings). */
export interface GammaMarket {
  id: string; question?: string | null; groupItemTitle?: string | null;
  outcomes?: string | null; outcomePrices?: string | null;
  active?: boolean | null; closed?: boolean | null; acceptingOrders?: boolean | null;
  endDate?: string | null; umaResolutionStatus?: string | null; slug?: string | null;
  clobTokenIds?: string | null; bestBid?: number | null; bestAsk?: number | null;
}
export interface GammaEvent {
  id: string; slug?: string | null; title?: string | null; image?: string | null; icon?: string | null;
  endDate?: string | null; volume24hr?: number | null; closed?: boolean | null;
  tags?: { slug?: string | null }[] | null; markets?: GammaMarket[] | null;
}

export interface Market { id: string; label: string | null; outcomes: [string, string]; prices: [number, number] }
export interface EventRow {
  id: string; slug: string; category: string; title: string; titleUk: string | null; image: string | null;
  endsAt: number | null; volume24h: number; markets: Market[];
}

/** Gamma answers in Ukrainian where it can, but slugs are always English, so the filter reads both. */
const words = (slug: string | null | undefined) => (slug ?? "").replaceAll("-", " ");

/** Two JSON-in-a-string values, e.g. outcomes, prices or token ids. */
export function pair(json: string | null | undefined): [string, string] | null {
  try {
    const a = JSON.parse(json ?? "");
    return Array.isArray(a) && a.length === 2 ? [String(a[0]), String(a[1])] : null;
  } catch {
    return null;
  }
}

/** Both chances (0..1), or null if Gamma sent something unexpected. */
export function pricesOf(m: GammaMarket): [number, number] | null {
  const p = pair(m.outcomePrices)?.map(Number) as [number, number] | undefined;
  return p && p.every((x) => Number.isFinite(x) && x >= 0 && x <= 1) ? p : null;
}

export const isBettable = (price: number) => price >= PRICE_MIN && price <= PRICE_MAX;
/** With a wide gap between buyers and sellers the price in the middle means nothing. */
export const isTight = (m: GammaMarket) => (m.bestAsk ?? 1) - (m.bestBid ?? 0) <= 0.1 + 1e-9;
export const isTrading = (m: GammaMarket) => m.active !== false && m.closed !== true && m.acceptingOrders === true;
const timeOf = (iso: string | null | undefined) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? t : null;
};
export const isTooLate = (endsAt: number | null, now = Date.now()) => endsAt !== null && now > endsAt - CLOSE_BEFORE_MS;
export const endOf = (m: GammaMarket) => timeOf(m.endDate);

/** Odds in hundredths (194 = ×1.94) for a chance; they move by themselves with the Polymarket price. */
export const oddsOf = (price: number) => Math.max(101, Math.floor((KEEP / price) * 100 + 1e-9));
/** What a bet pays if it wins. */
export const winOf = (stake: number, oddsCents: number) => Math.floor((stake * oddsCents) / 100);
/** What an open bet can be sold for right now. */
export const saleOf = (stake: number, oddsCents: number, priceNow: number) =>
  Math.floor(winOf(stake, oddsCents) * priceNow * KEEP);

const YES_NO: Record<string, string> = { yes: "Так", no: "Ні", up: "Вгору", down: "Вниз", over: "Більше", under: "Менше" };
export const outcomeName = (s: string) => YES_NO[s.toLowerCase()] ?? s;

/** Turns a Gamma event into what the page shows, or null if it doesn't fit the game. */
export function toEvent(e: GammaEvent, category: string, now = Date.now()): EventRow | null {
  if (!e.id || !e.title || e.closed) return null;
  const endsAt = timeOf(e.endDate);
  if (endsAt === null || isTooLate(endsAt, now) || endsAt > now + MAX_AHEAD_MS) return null;
  const all = e.markets ?? [];
  if (isGrim([e.title, words(e.slug), ...all.flatMap((m) => [m.question ?? "", words(m.slug)])].join(" \n "))) return null;
  const markets: Market[] = [];
  for (const m of all) {
    const prices = pricesOf(m), outcomes = pair(m.outcomes);
    if (!prices || !outcomes || !isTrading(m) || !isTight(m) || isTooLate(endOf(m), now) || !prices.every(isBettable)) continue;
    markets.push({
      id: String(m.id),
      label: all.length > 1 ? labelUk(m.groupItemTitle || m.question || "") || null : null,
      outcomes: [outcomeName(outcomes[0]), outcomeName(outcomes[1])],
      prices,
    });
  }
  if (!markets.length) return null;
  markets.sort((a, b) => b.prices[0] - a.prices[0]);
  return {
    id: String(e.id), slug: e.slug ?? "", category, title: e.title, titleUk: titleUk(e.title), image: e.image || e.icon || null,
    endsAt, volume24h: Number(e.volume24hr ?? 0), markets: markets.slice(0, MAX_MARKETS),
  };
}

/**
 * Events that repeat with another date or place ("Bitcoin above ___ on January 1 / 2 / 3") share
 * this key, so one series can't fill the whole list.
 */
export function seriesOf(slug: string): string {
  const skip = /^(.*\d.*|january|february|march|april|may|june|july|august|september|october|november|december|in|on|of|by|the|will)$/;
  return slug.split("-").filter((w) => w && !skip.test(w)).slice(0, 4).join("-");
}

export type Result = { kind: "winner"; outcome: 0 | 1 } | { kind: "refund" };

/**
 * The final result, or null while there is none. Closing alone is not a result: the market must be
 * closed AND its prices must have gone to exactly 1 and 0. A resolved 50/50 returns the stakes.
 */
export function resultOf(m: GammaMarket): Result | null {
  if (m.closed !== true) return null;
  const p = pricesOf(m);
  if (!p) return null;
  if (p[0] >= 0.9999 && p[1] <= 0.0001) return { kind: "winner", outcome: 0 };
  if (p[1] >= 0.9999 && p[0] <= 0.0001) return { kind: "winner", outcome: 1 };
  if (p[0] === 0.5 && p[1] === 0.5 && m.umaResolutionStatus === "resolved") return { kind: "refund" };
  return null;
}
