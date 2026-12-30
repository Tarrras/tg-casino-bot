// 🔮 Прогнози: the rules, without a database or network, so they are easy to test.
// Events, chances and results come from Polymarket's public Gamma API; the money is the game's ₴.

import { labelUk, matchTitle, roundTitle, teamName, titleUk } from "./predicttitles.ts";

export const BET_MIN = 100;
export const BET_MAX = 50_000;
export const CHIPS = [500, 1000, 5000, 10_000, 50_000];
/** The casino keeps 3%: a 50% chance pays ×1.94, not ×2. Selling a bet back costs the same 3%. */
export const KEEP = 0.97;
/** Bets are taken only on chances from 5% to 95%: outside that the result is all but known. */
export const PRICE_MIN = 0.05;
export const PRICE_MAX = 0.95;
/** Bets stop a minute before the end (for a match, before the start). Until then every bet takes its price live. */
export const CLOSE_BEFORE_MS = 60_000;
/** Nobody wants to wait for months: only events that end within a month get in. */
export const MAX_AHEAD_MS = 31 * 24 * 3600_000;
const MATCH_AHEAD_MS = 36 * 3600_000;
const MAX_MARKETS = 8;
/** The widest gap between buyers and sellers at which the price in the middle still means something. */
export const MAX_SPREAD = 0.1;

/** Polymarket tags of each category; "fast", "sport" and "weather" are built separately. */
export const CATEGORIES: { id: string; name: string; tags: string[] }[] = [
  { id: "fast", name: "⚡ Швидкі", tags: [] },
  { id: "sport", name: "🏆 Матчі", tags: [] },
  { id: "fun", name: "😂 Приколи", tags: ["tweets-markets", "mention-markets", "mrbeast", "box-office", "music"] },
  { id: "weather", name: "🌡 Погода", tags: [] },
  { id: "crypto", name: "🪙 Крипта", tags: ["crypto"] },
  { id: "politics", name: "🏛 Політика", tags: ["politics"] },
  { id: "world", name: "🌍 Світ", tags: ["world"] },
  { id: "culture", name: "🎬 Культура", tags: ["pop-culture"] },
  { id: "tech", name: "🤖 Технології", tags: ["tech"] },
];

/** The game is for fun: nothing about war, deaths, disasters or people's private troubles gets in. */
const GRIM = /\b(war|wars|warfare|invad\w*|invasion\w*|airstrikes?|strikes? (on|against|in)|military|nuclear|nuke\w*|missiles?|drones?|attack\w*|bomb\w*|kill\w*|assassin\w*|dead|die|dies|died|deaths?|casualt\w*|cease-?fire|truce|hostages?|captur\w*|troops?|shooting\w*|shooter|massacre\w*|genocid\w*|terror\w*|earthquakes?|hurricanes?|pandemic|suicide|rape\w*|murder\w*|executed|ukrain\w*|russia\w*|putin|zelensk\w*|kyiv|crimea|donbas\w*|gaza|hamas|hezbollah|israel\w*|iran\w*|blockade|regime|evacuat\w*|affairs?|divorce\w*|pregnan\w*|arrest\w*|custody|cancer|health|measles|outbreaks?|virus|epidemic|breakup|engaged)\b/i;
export const isGrim = (text: string) => GRIM.test(text);
/** True, but nobody bets on it with friends. */
const DULL = /\b(rental prices?|(second|third)-best|openrouter|livebench|bank of|inflation|cpi|gdp|unemployment|market cap|fdv|mortgage|treasury|jobs report|payrolls?)\b/i;

/** A market as Gamma returns it (only the fields used; outcomes and prices are JSON inside strings). */
export interface GammaMarket {
  id: string; question?: string | null; groupItemTitle?: string | null;
  outcomes?: string | null; outcomePrices?: string | null;
  active?: boolean | null; closed?: boolean | null; acceptingOrders?: boolean | null;
  endDate?: string | null; umaResolutionStatus?: string | null; slug?: string | null;
  clobTokenIds?: string | null; bestBid?: number | null; bestAsk?: number | null;
  conditionId?: string | null; gameStartTime?: string | null; closedTime?: string | null; resolutionStatus?: string | null;
  events?: { id: string; slug?: string | null; title?: string | null; image?: string | null; volume24hr?: number | null }[] | null;
}
export interface GammaEvent {
  id: string; slug?: string | null; title?: string | null; image?: string | null; icon?: string | null;
  endDate?: string | null; volume24hr?: number | null; closed?: boolean | null;
  tags?: { slug?: string | null }[] | null; markets?: GammaMarket[] | null;
}

/** cond and tokens name the market and its two outcomes in Polymarket's order book. */
export interface Market {
  id: string; label: string | null; outcomes: [string, string]; prices: [number, number]; cond?: string; tokens?: [string, string];
  ends?: number; // when it differs from the event: "by January 31" inside "by...?"
}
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
export const isTight = (m: GammaMarket) => (m.bestAsk ?? 1) - (m.bestBid ?? 0) <= MAX_SPREAD + 1e-9;
export const isTrading = (m: GammaMarket) => m.active !== false && m.closed !== true && m.acceptingOrders === true;
/** Reads both "2027-01-01T12:00:00Z" and "2027-01-01 12:00:00+00". */
export const timeOf = (iso: string | null | undefined) => {
  const t = Date.parse((iso ?? "").replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
  return Number.isFinite(t) ? t : null;
};
export const isTooLate = (endsAt: number | null, now = Date.now()) => endsAt !== null && now > endsAt - CLOSE_BEFORE_MS;

/** Odds in hundredths (194 = ×1.94) for a chance; they move by themselves with the Polymarket price. */
export const oddsOf = (price: number) => Math.max(101, Math.floor((KEEP / price) * 100 + 1e-9));
/** What a bet pays if it wins. */
export const winOf = (stake: number, oddsCents: number) => Math.floor((stake * oddsCents) / 100);
/** What an open bet can be sold for right now. */
export const saleOf = (stake: number, oddsCents: number, priceNow: number) =>
  Math.floor(winOf(stake, oddsCents) * priceNow * KEEP);

const YES_NO: Record<string, string> = { yes: "Так", no: "Ні", up: "Вгору", down: "Вниз", over: "Більше", under: "Менше" };
export const outcomeName = (s: string) => YES_NO[s.toLowerCase()] ?? s;

const toMarket = (m: GammaMarket, label: string | null, outcomes: [string, string], prices: [number, number]): Market => ({
  id: String(m.id), label, outcomes: [outcomeName(outcomes[0]), outcomeName(outcomes[1])], prices,
  cond: m.conditionId ?? undefined, tokens: pair(m.clobTokenIds) ?? undefined,
});

/** Turns a Gamma event into what the page shows, or null if it doesn't fit the game. */
export function toEvent(e: GammaEvent, category: string, now = Date.now()): EventRow | null {
  if (!e.id || !e.title || e.closed) return null;
  const eventEnd = timeOf(e.endDate);
  const all = e.markets ?? [];
  const text = [e.title, words(e.slug), ...all.flatMap((m) => [m.question ?? "", words(m.slug)])].join(" \n ");
  if (isGrim(text) || DULL.test(text)) return null;
  const markets: Market[] = [];
  for (const m of all) {
    const prices = pricesOf(m), outcomes = pair(m.outcomes);
    const ends = timeOf(m.endDate) ?? eventEnd;
    if (!prices || !outcomes || !isTrading(m) || !isTight(m) || !prices.every(isBettable)) continue;
    if (ends === null || isTooLate(ends, now) || ends > now + MAX_AHEAD_MS) continue;
    const label = all.length > 1 ? labelUk(m.groupItemTitle || m.question || "") || null : null;
    markets.push({ ...toMarket(m, label, outcomes, prices), ends });
  }
  if (!markets.length) return null;
  const endsAt = Math.max(...markets.map((m) => m.ends!));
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

// ---------- ⚡ rounds: will a coin go up or down in 5, 15 or 60 minutes ----------

const ROUNDS: { len: string; secs: number; ahead: number; coins: string[] }[] = [
  { len: "5m", secs: 300, ahead: 4, coins: ["btc", "eth", "sol", "doge"] },
  { len: "15m", secs: 900, ahead: 3, coins: ["btc", "eth", "sol"] },
  { len: "1h", secs: 3600, ahead: 2, coins: ["btc", "eth"] },
];

/** The rounds that run now and the next few: their addresses follow from the clock. */
export function roundSlugs(now = Date.now()): string[] {
  return ROUNDS.flatMap((x) => {
    const first = Math.floor(now / 1000 / x.secs) * x.secs;
    return Array.from({ length: x.ahead }, (_, i) => x.coins.map((c) => `${c}-updown-${x.len}-${first + i * x.secs}`)).flat();
  });
}

/** Unlike other events, a round whose chance has left 5–95% stays: a minute later it may be back. */
export function toRound(e: GammaEvent, now = Date.now()): EventRow | null {
  const k = /^([a-z]+)-updown-(5m|15m|1h)-(\d+)$/.exec(e.slug ?? ""), m = e.markets?.[0];
  const x = ROUNDS.find((r) => r.len === k?.[2]);
  if (!k || !x || !m || e.closed || !isTrading(m)) return null;
  const from = Number(k[3]) * 1000, endsAt = from + x.secs * 1000;
  const prices = pricesOf(m), outcomes = pair(m.outcomes), title = roundTitle(k[1], x.secs, from, endsAt);
  if (!prices || !outcomes || !title || isTooLate(endsAt, now) || !m.conditionId || !pair(m.clobTokenIds)) return null;
  return {
    id: String(e.id), slug: e.slug!, category: "fast", title: e.title ?? title, titleUk: title, image: e.image || e.icon || null,
    endsAt, volume24h: Number(e.volume24hr ?? 0), markets: [toMarket(m, null, outcomes, prices)],
  };
}

/** One round of each kind on the page: the nearest that still takes bets. Rows come sorted by their end. */
export function nearestRounds<T extends { slug: string; markets: Market[] }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((e) => {
    const key = e.slug.replace(/-\d+$/, "");
    if (seen.has(key) || !e.markets.every((m) => m.prices.every(isBettable))) return false;
    seen.add(key);
    return true;
  });
}

// ---------- 🏆 matches: who wins, bets until the start ----------

/** College and lower-league games flood the list and say nothing to anyone here. */
const SMALL_LEAGUE = /^(cfb|cbb|cwbb|itf|utr)\w*-/;

/** A match from its winner markets: one with two teams, or three yes/no ones (home, draw, away). */
export function toMatch(ms: GammaMarket[], now = Date.now()): EventRow | null {
  const e = ms[0]?.events?.[0], slug = e?.slug ?? "", start = timeOf(ms[0]?.gameStartTime);
  if (!e?.title || start === null || isTooLate(start, now) || start > now + MATCH_AHEAD_MS || SMALL_LEAGUE.test(slug)) return null;
  if (isGrim(`${e.title} ${words(slug)}`)) return null;
  const markets: Market[] = [];
  for (const m of ms) {
    const prices = pricesOf(m), outcomes = pair(m.outcomes);
    if (!prices || !outcomes || !isTrading(m) || !isTight(m) || !m.conditionId || !pair(m.clobTokenIds)) return null;
    markets.push(toMarket(m, ms.length > 1 ? teamName(m.groupItemTitle ?? "") : null, outcomes.map(teamName) as [string, string], prices));
  }
  // Of three answers all must be here, or the match would look like it can't be drawn.
  const yesNo = pair(ms[0].outcomes)?.[0] === "Yes";
  if (markets.length !== (yesNo ? 3 : 1) || (!yesNo && !markets[0].prices.every(isBettable))) return null;
  const place = (m: Market) => (m.label === "Нічия" ? Infinity : e.title!.indexOf(m.label ?? ""));
  if (yesNo) markets.sort((a, b) => (place(a) < place(b) ? -1 : 1));
  return {
    id: String(e.id), slug, category: "sport", title: e.title, titleUk: matchTitle(e.title, slug, yesNo), image: e.image ?? null,
    endsAt: start, volume24h: Number(e.volume24hr ?? 0), markets: markets.filter((m) => m.prices.every(isBettable)),
  };
}
export const leagueOf = (slug: string) => slug.split("-")[0];

// ---------- 🌡 weather ----------

const CITIES = ["warsaw", "london", "paris", "madrid", "istanbul", "nyc"];
export function weatherSlugs(now = Date.now()): string[] {
  return [0, 1, 2].flatMap((d) => {
    const t = new Date(now + d * 24 * 3600_000);
    const day = `${t.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }).toLowerCase()}-${t.getUTCDate()}-${t.getUTCFullYear()}`;
    return CITIES.map((c) => `highest-temperature-in-${c}-on-${day}`);
  });
}

// ---------- results ----------

export type Result = { kind: "winner"; outcome: 0 | 1 } | { kind: "refund" };

/**
 * The final result, or null while there is none. Closing alone is not a result: the market must be
 * closed AND its prices must have gone to exactly 1 and 0. A resolved 50/50 returns the stakes.
 */
export function resultOf(m: GammaMarket, now = Date.now()): Result | null {
  if (m.closed !== true) return null;
  const p = pricesOf(m);
  if (!p) return null;
  if (p[0] >= 0.9999 && p[1] <= 0.0001) return { kind: "winner", outcome: 0 };
  if (p[1] >= 0.9999 && p[0] <= 0.0001) return { kind: "winner", outcome: 1 };
  if (m.umaResolutionStatus !== "resolved" && m.resolutionStatus !== "resolved") return null;
  // Resolved without a winner: a draw, or a cancelled match paid out at its last price. An uneven price
  // counts only an hour later, in case Gamma knows of the result but hasn't written the final prices yet.
  if (p[0] === 0.5 && p[1] === 0.5) return { kind: "refund" };
  const closed = timeOf(m.closedTime);
  return closed !== null && now > closed + 3600_000 ? { kind: "refund" } : null;
}

/** A market as the order book describes it: never cached, so results show up here first. */
export interface ClobMarket {
  closed?: boolean | null; accepting_orders?: boolean | null; game_start_time?: string | null;
  tokens?: { token_id: string; winner?: boolean | null }[] | null;
}
/** The winner by the order book, or null: anything unusual is left to resultOf. */
export function clobWinner(m: ClobMarket): string | null {
  const won = (m.tokens ?? []).filter((t) => t.winner === true);
  return m.closed === true && won.length === 1 ? won[0].token_id : null;
}
