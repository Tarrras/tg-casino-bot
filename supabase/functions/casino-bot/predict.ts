import type { TransactionSql } from "postgres";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import * as r from "./predictrules.ts";

// 🔮 Прогнози: the event list, bets and results. Polymarket is only read (public Gamma and CLOB APIs, no key
// or account); every stake and win is the game's virtual ₴ and stays in casino.players.

const GAMMA = "https://gamma-api.polymarket.com"; // events and results; its answers may be 5 minutes old
const CLOB = "https://clob.polymarket.com"; // the order book: what a chance costs this second
const PER_CATEGORY = 12;
const PER_SERIES = 2;
const PER_LEAGUE = 5;
const MATCHES = 14;
const TABLE_TENNIS = 6;
const FRESH_MS = 2 * 60_000;

const get = <T>(url: string, query: [string, string][]) => ask<T>(`${url}?${new URLSearchParams(query)}`);

async function ask<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    headers: { accept: "application/json", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`${url.split("?")[0]}: HTTP ${res.status}`);
  }
  return await res.json();
}

/** Markets by id, resolved ones included. */
async function marketsById(ids: string[]): Promise<Map<string, r.GammaMarket>> {
  const out = new Map<string, r.GammaMarket>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const rows = await get<r.GammaMarket[]>(`${GAMMA}/markets`, [
      ...part.map((id): [string, string] => ["id", id]), ["closed", "any"], ["limit", String(part.length)],
    ]);
    for (const m of rows) out.set(String(m.id), m);
  }
  return out;
}

// ---------- the list of events ----------

export interface StoredEvent {
  id: string; category: string; title: string; title_uk: string | null; image: string | null; slug: string;
  ends_at: Date | null; volume_24h: string; markets: r.Market[];
}

/** What can be bet on now: every ordinary event, and of the short rounds the nearest one of each kind. */
export async function listEvents(): Promise<StoredEvent[]> {
  const read = () => sql<StoredEvent[]>`
    select id, category, title, title_uk, image, slug, ends_at, volume_24h, markets
      from casino.predict_events
     where listed and (ends_at is null or ends_at > now() + make_interval(secs => ${r.CLOSE_BEFORE_MS / 1000 + 5}))
     order by volume_24h desc`;
  const byEnd = (list: StoredEvent[]) =>
    list.filter((e) => e.category === "fast").sort((a, b) => a.ends_at!.getTime() - b.ends_at!.getTime());
  let all = await read();
  // Rounds live for minutes. If nobody has looked for a while, the new ones are fetched before answering.
  if (!byEnd(all).length) {
    await pullRounds().catch(report);
    all = await read();
  }
  const rounds = byEnd(all);
  await freshen(rounds).catch(report);
  return [...r.nearestRounds(rounds), ...all.filter((e) => e.category !== "fast")];
}

const report = (e: unknown) => console.error("predict: Polymarket read failed:", e instanceof Error ? e.message : String(e));

/** Live chances by outcome token. A token without a book is missing from the answer. */
const midpoints = (tokens: string[]) => ask<Record<string, string>>(`${CLOB}/midpoints`, tokens.map((token_id) => ({ token_id })));
const both = (first: number): [number, number] => [first, Number((1 - first).toFixed(6))];

let mids: { at: number; prices: Record<string, string> } = { at: 0, prices: {} };
/** A round's chance swings within seconds, so the page gets prices no older than 3 seconds. */
async function freshen(rounds: StoredEvent[]) {
  const markets = rounds.flatMap((e) => e.markets).filter((m) => m.tokens);
  if (!markets.length) return;
  if (Date.now() - mids.at > 3000) {
    const at = Date.now();
    mids = { at, prices: await midpoints(markets.map((m) => m.tokens![0])) };
  }
  for (const m of markets) {
    const first = Number(mids.prices[m.tokens![0]]);
    if (first > 0 && first < 1) m.prices = both(first);
  }
}

async function eventsBySlug(slugs: string[]): Promise<r.GammaEvent[]> {
  const { events } = await get<{ events: r.GammaEvent[] }>(`${GAMMA}/events/keyset`, [
    ["closed", "false"], ["locale", "uk"], ["limit", "50"], ...slugs.map((s): [string, string] => ["slug", s]),
  ]);
  return events;
}

async function store(tx: TransactionSql, rows: r.EventRow[]) {
  if (!rows.length) return;
  const json = rows.map((e) => ({
    id: e.id, slug: e.slug, category: e.category, title: e.title, title_uk: e.titleUk, image: e.image,
    ends_at: e.endsAt === null ? null : new Date(e.endsAt).toISOString(), volume_24h: e.volume24h, markets: e.markets,
  }));
  await tx`
    insert into casino.predict_events (id, slug, category, title, title_uk, image, ends_at, volume_24h, markets)
    select * from jsonb_to_recordset(${sql.json(json as never)}::jsonb)
      as t(id text, slug text, category text, title text, title_uk text, image text, ends_at timestamptz, volume_24h numeric, markets jsonb)
    on conflict (id) do update set slug = excluded.slug, category = excluded.category, title = excluded.title, title_uk = excluded.title_uk,
      image = excluded.image, ends_at = excluded.ends_at, volume_24h = excluded.volume_24h,
      markets = excluded.markets, listed = true, synced_at = now()`;
}

/** ⚡ The next rounds of every kind, at most once in 100 seconds. */
async function pullRounds() {
  const [claim] = await sql`
    update casino.predict_sync set fast_at = now() where fast_at < now() - interval '100 seconds' returning only_row`;
  if (!claim) return;
  try {
    const rows = (await eventsBySlug(r.roundSlugs())).map((e) => r.toRound(e)).filter((e) => e !== null);
    await sql.begin(async (tx) => {
      await store(tx, rows);
      // Bets keep their own copy, so yesterday's rounds can go.
      await tx`delete from casino.predict_events where category = 'fast' and ends_at < now() - interval '1 day'`;
    });
  } catch (e) {
    await sql`update casino.predict_sync set fast_at = now() - interval '90 seconds'`; // try again in 10 seconds
    throw e;
  }
}

/** 🏆 The most popular matches, and the nearest table tennis games, where one starts every few minutes. */
async function pullMatches(): Promise<r.EventRow[]> {
  const page = (cursor?: string) => get<{ markets: r.GammaMarket[]; next_cursor?: string }>(`${GAMMA}/markets/keyset`, [
    ["closed", "false"], ["locale", "uk"], ["sports_market_types", "moneyline"], ["order", "volume24hr"], ["ascending", "false"], ["limit", "100"],
    ...(cursor ? [["after_cursor", cursor] as [string, string]] : []),
  ]);
  const tennis = get<{ events: r.GammaEvent[] }>(`${GAMMA}/events/keyset`, [
    ["closed", "false"], ["tag_slug", "table-tennis"], ["start_time_min", new Date(Date.now() + 2 * r.CLOSE_BEFORE_MS).toISOString()],
    ["order", "startTime"], ["ascending", "true"], ["limit", "50"],
  ]).catch((e) => { report(e); return { events: [] }; });
  const first = await page();
  const second = first.next_cursor ? await page(first.next_cursor) : { markets: [] };
  const byEvent = new Map<string, r.GammaMarket[]>();
  for (const m of [...first.markets, ...second.markets]) {
    const id = m.events?.[0]?.id;
    if (id) byEvent.set(id, [...(byEvent.get(id) ?? []), m]);
  }
  const leagues = new Map<string, number>(), rows: r.EventRow[] = [];
  for (const ms of byEvent.values()) {
    const row = r.toMatch(ms), league = r.leagueOf(row?.slug ?? ""), n = leagues.get(league) ?? 0;
    if (!row || n >= PER_LEAGUE || rows.length >= MATCHES) continue;
    leagues.set(league, n + 1);
    rows.push(row);
  }
  let games = 0;
  for (const e of (await tennis).events) {
    const row = games < TABLE_TENNIS && e.markets?.length === 1 ? r.toMatch([{ ...e.markets[0], events: [e] }]) : null;
    if (row && !byEvent.has(row.id)) { rows.push(row); games++; }
  }
  return rows;
}

const pullTag = (tag: string, limit: number) => get<{ events: r.GammaEvent[] }>(`${GAMMA}/events/keyset`, [
  ["closed", "false"], ["locale", "uk"], ["tag_slug", tag], ["order", "volume24hr"], ["ascending", "false"], ["limit", String(limit)],
  ["end_date_min", new Date().toISOString()], ["end_date_max", new Date(Date.now() + r.MAX_AHEAD_MS).toISOString()],
]).then((x) => x.events);

async function pullEvents() {
  const seen = new Set<string>(), series = new Map<string, number>(), failed = new Set<string>(["fast"]), rows: r.EventRow[] = [];
  const load = <T>(category: string, task: Promise<T[]>) => task.catch((e) => { report(e); failed.add(category); return [] as T[]; });
  const [matches, weather, ...tagged] = await Promise.all([
    load("sport", pullMatches()),
    load("weather", eventsBySlug(r.weatherSlugs())),
    ...r.CATEGORIES.filter((c) => c.tags.length).map(async (c) =>
      [c.id, (await Promise.all(c.tags.map((t) => load(c.id, pullTag(t, c.tags.length > 1 ? 15 : 50))))).flat()] as const),
  ]);
  if (failed.size === r.CATEGORIES.length) throw new Error("no category answered");
  for (const m of matches) { seen.add(m.id); rows.push(m); }
  for (const [category, events] of [["weather", weather] as const, ...tagged]) {
    let n = 0;
    for (const e of events) {
      if (n >= PER_CATEGORY) break;
      if (seen.has(String(e.id))) continue;
      const row = r.toEvent(e, category);
      const key = r.seriesOf(e.slug ?? ""), same = series.get(key) ?? 0;
      if (!row || (same >= PER_SERIES && category !== "weather")) continue;
      series.set(key, same + 1);
      seen.add(row.id);
      rows.push(row);
      n++;
    }
  }
  await sql.begin(async (tx) => {
    // A category that didn't answer keeps its old list; the rounds have their own.
    await tx`update casino.predict_events set listed = false where listed and not (category = any(${[...failed]}))`;
    await store(tx, rows);
  });
}

// ---------- bets ----------

export interface Bet {
  id: string; telegram_id: string; chat_id: string; event_id: string; market_id: string; outcome: number;
  title: string; pick: string; stake: string; odds_cents: number; price_now: string; ends_at: Date | null;
  category: string | null; condition_id: string | null; token_id: string | null;
  status: "open" | "won" | "lost" | "refunded" | "sold"; payout: string; created_at: Date; settled_at: Date | null;
}

export const myBets = (telegramId: number) => sql<Bet[]>`
  (select * from casino.predict_bets where telegram_id = ${telegramId} and status = 'open' order by id desc limit 100)
  union all
  (select * from casino.predict_bets where telegram_id = ${telegramId} and status <> 'open' order by settled_at desc limit 15)`;

export const groupBets = (chatId: number, limit = 30) => sql<(Bet & { name: string })[]>`
  select b.*, coalesce(p.first_name, p.username, 'Гравець') as name
    from casino.predict_bets b join casino.players p using (telegram_id)
   where b.chat_id = ${chatId} and b.status = 'open'
   order by b.id desc limit ${limit}`;

const closeBet = (tx: TransactionSql, id: string, status: Bet["status"], payout: number, price: number) => tx<Bet[]>`
  update casino.predict_bets set status = ${status}, payout = ${payout}, price_now = ${price}, settled_at = now()
   where id = ${id} and status = 'open' returning *`;

/** Ends one bet and moves its money. Returns null if it had already ended, so nothing pays twice. */
async function finishBet(b: Bet, status: "won" | "lost" | "refunded" | "sold", payout: number, price: number): Promise<Bet | null> {
  return await sql.begin(async (tx) => {
    const [done] = await closeBet(tx, b.id, status, payout, price);
    if (!done) return null;
    const uid = Number(b.telegram_id);
    if (payout > 0) await credit(tx, uid, payout);
    await recordRound(tx, {
      telegramId: uid, chatId: Number(b.chat_id), game: "predict", bet: Number(b.stake), payout,
      // A returned stake is no real bet, so it must not feed the group's jackpot.
      result: { bet: Number(b.id), title: b.title, pick: b.pick, odds: b.odds_cents, status, app: true, ...(status === "refunded" && { free: true }) },
    });
    return done;
  }) as Bet | null;
}

export type Placed =
  | { kind: "ok"; bet: Bet }
  | { kind: "moved"; odds: number }
  | { kind: "no"; alert: string };

const DOWN = "Polymarket зараз не відповідає, спробуй за хвилину";
const CLOSED = "На це вже не можна поставити";

interface Live { trading: boolean; tight: boolean; prices: [number, number] | null; startsAt: number | null }

/**
 * The market as it is this second, from the order book. The prices in our list are up to a few
 * minutes old, and betting on those would let anyone who watches the news beat the casino.
 */
async function liveMarket(cond: string, tokens: [string, string]): Promise<Live> {
  const [m, mid, spread] = await Promise.all([
    ask<r.ClobMarket>(`${CLOB}/markets/${encodeURIComponent(cond)}`),
    midpoints([tokens[0]]),
    ask<Record<string, string>>(`${CLOB}/spreads`, [{ token_id: tokens[0] }]),
  ]);
  const first = Number(mid[tokens[0]]);
  return {
    trading: m.closed !== true && m.accepting_orders === true,
    // An empty book has a "middle" of 50% that nobody trades at.
    tight: Number(spread[tokens[0]] ?? 1) <= r.MAX_SPREAD + 1e-9,
    prices: first > 0 && first < 1 ? both(first) : null,
    startsAt: r.timeOf(m.game_start_time),
  };
}

/** The live odds of one market, for an open bet slip. */
export async function quote(eventId: string, marketId: string): Promise<[number, number] | null> {
  const [e] = await sql<StoredEvent[]>`select * from casino.predict_events where id = ${eventId}`;
  const tokens = e?.markets.find((x) => x.id === marketId)?.tokens;
  if (!tokens) return null;
  const first = Number((await midpoints([tokens[0]]))[tokens[0]]);
  return first > 0 && first < 1 ? both(first) : null;
}

async function rememberPrices(eventId: string, marketId: string, prices: [number, number]) {
  const [e] = await sql<{ markets: r.Market[] }[]>`select markets from casino.predict_events where id = ${eventId}`;
  if (!e) return;
  const markets = e.markets.map((m) => (m.id === marketId ? { ...m, prices } : m));
  await sql`update casino.predict_events set markets = ${sql.json(markets as never)} where id = ${eventId}`;
}

/** Bets at the live odds. If they got worse than the player saw, nothing is taken and they are asked again. */
export async function placeBet(
  p: { userId: number; chatId: number; eventId: string; marketId: string; outcome: 0 | 1; stake: number; seenOdds: number },
): Promise<Placed> {
  const [e] = await sql<StoredEvent[]>`select * from casino.predict_events where id = ${p.eventId} and listed`;
  const m = e?.markets.find((x) => x.id === p.marketId);
  if (!e || !m?.cond || !m.tokens) return { kind: "no", alert: CLOSED };
  const sport = e.category === "sport";
  let live: Live;
  try { live = await liveMarket(m.cond, m.tokens); } catch (err) {
    console.error("predict: live price failed:", err instanceof Error ? err.message : String(err));
    return { kind: "no", alert: DOWN };
  }
  const prices = live.prices, closes = (sport ? live.startsAt : m.ends) ?? e.ends_at?.getTime() ?? null;
  if (!prices || !live.trading || !live.tight || r.isTooLate(closes)) {
    return { kind: "no", alert: sport && r.isTooLate(closes) ? "Матч уже починається, ставки закрито" : CLOSED };
  }
  if (!prices.every(r.isBettable)) return { kind: "no", alert: "Тут уже майже все ясно, обери щось інше" };
  const price = prices[p.outcome], odds = r.oddsOf(price);
  await rememberPrices(e.id, m.id, prices);
  if (odds < p.seenOdds) return { kind: "moved", odds };
  const pick = `${m.label ? `${m.label}: ` : ""}${m.outcomes[p.outcome]}`;
  return await sql.begin(async (tx): Promise<Placed> => {
    if ((await debit(tx, p.userId, p.stake)) === null) return { kind: "no", alert: "Недостатньо коштів для цієї ставки" };
    const [bet] = await tx<Bet[]>`
      insert into casino.predict_bets (telegram_id, chat_id, event_id, market_id, outcome, title, pick, stake, odds_cents, price_now, ends_at, category, condition_id, token_id)
      values (${p.userId}, ${p.chatId}, ${e.id}, ${m.id}, ${p.outcome}, ${e.title_uk ?? e.title}, ${pick}, ${p.stake}, ${odds}, ${price},
              ${closes === null ? null : new Date(closes)}, ${e.category}, ${m.cond!}, ${m.tokens![p.outcome]})
      returning *`;
    return { kind: "ok", bet };
  }) as Placed;
}

export type Sold = { kind: "ok"; bet: Bet } | { kind: "moved"; value: number } | { kind: "no"; alert: string };

/** A round can be sold until its last seconds, anything else while Polymarket trades it, even during the match. */
export const canSell = (b: Bet, now = Date.now()) =>
  b.status === "open" && (b.category !== "fast" || (b.ends_at !== null && now < b.ends_at.getTime() - 15_000));

/** Sells an open bet back at the live chance, minus the casino's 3%. */
export async function sellBet(userId: number, betId: number, seenValue: number): Promise<Sold> {
  const [b] = await sql<Bet[]>`select * from casino.predict_bets where id = ${betId} and telegram_id = ${userId}`;
  if (!b) return { kind: "no", alert: "Такої ставки немає" };
  if (b.status !== "open") return { kind: "no", alert: "Ця ставка вже завершена" };
  let live: Live | null;
  try {
    const old = b.condition_id ? null : (await marketsById([b.market_id])).get(b.market_id); // bets made before the order book was stored
    const cond = b.condition_id ?? old?.conditionId, token = b.token_id ?? r.pair(old?.clobTokenIds)?.[b.outcome];
    live = cond && token ? await liveMarket(cond, [token, ""]) : null;
  } catch (err) {
    console.error("predict: live price failed:", err instanceof Error ? err.message : String(err));
    return { kind: "no", alert: DOWN };
  }
  if (!live?.prices || !live.trading || !canSell(b)) {
    return { kind: "no", alert: "Продати вже не можна: чекаємо на результат події" };
  }
  if (!live.tight) return { kind: "no", alert: "Зараз ніхто цим не торгує, спробуй за хвилину" };
  const price = live.prices[0], value = r.saleOf(Number(b.stake), b.odds_cents, price);
  if (value < 1) return { kind: "no", alert: "Ця ставка зараз нічого не коштує" };
  if (value < seenValue) {
    await sql`update casino.predict_bets set price_now = ${price} where id = ${b.id} and status = 'open'`;
    return { kind: "moved", value };
  }
  const done = await finishBet(b, "sold", value, price);
  return done ? { kind: "ok", bet: done } : { kind: "no", alert: "Ця ставка вже завершена" };
}

/** Who won, by market: the order book knows it minutes before Gamma does. Markets that didn't answer are missing. */
async function winnersOf(bets: Bet[]) {
  const conds = [...new Set(bets.map((b) => b.condition_id!))], out = new Map<string, { winner: string | null; unsure?: boolean }>();
  for (let i = 0; i < conds.length; i += 10) {
    await Promise.all(conds.slice(i, i + 10).map(async (c) => {
      try { out.set(c, { winner: r.clobWinner(await ask<r.ClobMarket>(`${CLOB}/markets/${encodeURIComponent(c)}`)) }); } catch (e) { report(e); }
    }));
  }
  return out;
}

/**
 * Pays every open bet whose event has a result and refreshes the prices of the others. At most once
 * in 10 seconds for all callers; returns the bets that ended now.
 */
export async function settle(): Promise<Bet[]> {
  const [claim] = await sql`
    update casino.predict_sync set settled_at = now() where settled_at < now() - interval '10 seconds' returning only_row`;
  if (!claim) return [];
  const open = await sql<Bet[]>`select * from casino.predict_bets where status = 'open' order by id`;
  if (!open.length) return [];
  const now = Date.now();
  const book = await winnersOf(open.filter((b) => b.condition_id && (b.ends_at?.getTime() ?? 0) <= now));
  const rest = open.filter((b) => !(b.condition_id && book.get(b.condition_id)?.winner));
  const tokens = [...new Set(rest.flatMap((b) => b.token_id ?? []))];
  const [gamma, prices] = await Promise.all([
    marketsById([...new Set(rest.map((b) => b.market_id))]).catch((e) => { report(e); return new Map<string, r.GammaMarket>(); }),
    tokens.length ? midpoints(tokens).catch((e) => { report(e); return {} as Record<string, string>; }) : {} as Record<string, string>,
  ]);
  const done: Bet[] = [];
  for (const b of open) {
    try {
      const cond = b.condition_id, m = gamma.get(b.market_id), res = m ? r.resultOf(m, now) : null;
      // Before giving a stake back, the order book must confirm that there is no winner.
      if (res?.kind === "refund" && cond && !book.has(cond)) book.set(cond, (await winnersOf([b])).get(cond) ?? { winner: null, unsure: true });
      const seen = cond ? book.get(cond) : undefined;
      const won = seen?.winner ? seen.winner === b.token_id : res?.kind === "winner" ? res.outcome === b.outcome : null;
      const refund = won === null && res?.kind === "refund" && !seen?.unsure;
      const stake = Number(b.stake);
      if (won === null && !refund) {
        const live = Number(b.token_id ? prices[b.token_id] : NaN), price = live > 0 && live < 1 ? live : m && r.pricesOf(m)?.[b.outcome];
        if (price !== undefined) await sql`update casino.predict_bets set price_now = ${price} where id = ${b.id} and status = 'open'`;
        continue;
      }
      const end = refund ? await finishBet(b, "refunded", stake, 0.5)
        : won ? await finishBet(b, "won", r.winOf(stake, b.odds_cents), 1)
        : await finishBet(b, "lost", 0, 0);
      if (end) done.push(end);
    } catch (e) {
      console.error(`predict: settling bet ${b.id} failed:`, e instanceof Error ? e.message : String(e));
    }
  }
  return done;
}

export async function syncedAt(): Promise<number> {
  const [s] = await sql<{ finished_at: Date }[]>`select finished_at from casino.predict_sync`;
  return s ? s.finished_at.getTime() : 0;
}

/** Reads the event list again if our copy is older than two minutes. One run at a time for all callers. */
export async function pull() {
  const rounds = pullRounds().catch(report);
  const [claim] = await sql`
    update casino.predict_sync set started_at = now()
     where finished_at < now() - make_interval(secs => ${FRESH_MS / 1000}) and started_at < now() - interval '40 seconds'
     returning only_row`;
  if (claim) await pullEvents().then(() => sql`update casino.predict_sync set finished_at = now()`).catch(report);
  await rounds;
}
