import type { TransactionSql } from "postgres";
import { sql } from "./db.ts";
import { credit, debit, recordRound } from "./wallet.ts";
import * as r from "./predictrules.ts";

// 🔮 Прогнози: the event list, bets and results. Polymarket is only read (public Gamma API, no key
// or account); every stake and win is the game's virtual ₴ and stays in casino.players.

const GAMMA = "https://gamma-api.polymarket.com"; // events and results; its answers may be 5 minutes old
const CLOB = "https://clob.polymarket.com"; // the order book: what a chance costs this second
const PER_CATEGORY = 12;
const PER_SERIES = 2;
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

export function listEvents(): Promise<StoredEvent[]> {
  return sql<StoredEvent[]>`
    select id, category, title, title_uk, image, slug, ends_at, volume_24h, markets
      from casino.predict_events
     where listed and (ends_at is null or ends_at > now() + interval '1 hour')
     order by volume_24h desc`;
}

async function pullEvents() {
  const answers = await Promise.allSettled(r.CATEGORIES.map((c) =>
    get<{ events: r.GammaEvent[] }>(`${GAMMA}/events/keyset`, [
      ["closed", "false"], ["locale", "uk"], ["tag_slug", c.tag], ["order", "volume24hr"], ["ascending", "false"], ["limit", "50"],
    ])
  ));
  const seen = new Set<string>(), series = new Map<string, number>(), failed: string[] = [];
  answers.forEach((a, i) => { if (a.status === "rejected") failed.push(r.CATEGORIES[i].id); });
  if (failed.length === r.CATEGORIES.length) throw (answers[0] as PromiseRejectedResult).reason;

  const rows: r.EventRow[] = [];
  answers.forEach((a, i) => {
    if (a.status === "rejected") return;
    let n = 0;
    for (const e of a.value.events) {
      if (n >= PER_CATEGORY) break;
      if (seen.has(String(e.id))) continue;
      const row = r.toEvent(e, r.CATEGORIES[i].id);
      const key = r.seriesOf(e.slug ?? ""), same = series.get(key) ?? 0;
      if (!row || same >= PER_SERIES) continue;
      series.set(key, same + 1);
      seen.add(row.id);
      rows.push(row);
      n++;
    }
  });
  await sql.begin(async (tx) => {
    // A category that didn't answer keeps its old list.
    await tx`update casino.predict_events set listed = false where listed and not (category = any(${failed}))`;
    for (const e of rows) {
      await tx`
        insert into casino.predict_events (id, slug, category, title, title_uk, image, ends_at, volume_24h, markets)
        values (${e.id}, ${e.slug}, ${e.category}, ${e.title}, ${e.titleUk}, ${e.image}, ${e.endsAt === null ? null : new Date(e.endsAt)},
                ${e.volume24h}, ${sql.json(e.markets as never)})
        on conflict (id) do update set slug = excluded.slug, category = excluded.category, title = excluded.title, title_uk = excluded.title_uk,
          image = excluded.image, ends_at = excluded.ends_at, volume_24h = excluded.volume_24h,
          markets = excluded.markets, listed = true, synced_at = now()`;
    }
  });
}

// ---------- bets ----------

export interface Bet {
  id: string; telegram_id: string; chat_id: string; event_id: string; market_id: string; outcome: number;
  title: string; pick: string; stake: string; odds_cents: number; price_now: string; ends_at: Date | null;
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

/**
 * The market with its prices of this second, from the order book. The prices in our list are up to
 * a few minutes old, and betting on those would let anyone who watches the news beat the casino.
 */
async function liveMarket(id: string): Promise<r.GammaMarket | null> {
  const m = (await marketsById([id])).get(id);
  const tokens = r.pair(m?.clobTokenIds);
  if (!m || !tokens || !r.isTrading(m)) return m ?? null;
  const mid = await ask<Record<string, string>>(`${CLOB}/midpoints`, tokens.map((token_id) => ({ token_id })));
  const first = Number(mid[tokens[0]]);
  // No price in the book: trading there has stopped, so it stops here too.
  if (!(first > 0 && first < 1)) return { ...m, acceptingOrders: false };
  return { ...m, outcomePrices: JSON.stringify([String(first), String(Number((1 - first).toFixed(6)))]) };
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
  if (!e || !m) return { kind: "no", alert: CLOSED };
  let live: r.GammaMarket | null;
  try { live = await liveMarket(p.marketId); } catch (err) {
    console.error("predict: live price failed:", err instanceof Error ? err.message : String(err));
    return { kind: "no", alert: DOWN };
  }
  const prices = live && r.pricesOf(live);
  if (!live || !prices || !r.isTrading(live) || !r.isTight(live) || r.isTooLate(r.endOf(live) ?? e.ends_at?.getTime() ?? null) || !prices.every(r.isBettable)) {
    return { kind: "no", alert: CLOSED };
  }
  const price = prices[p.outcome], odds = r.oddsOf(price);
  await rememberPrices(e.id, m.id, prices);
  if (odds < p.seenOdds) return { kind: "moved", odds };
  const pick = `${m.label ? `${m.label}: ` : ""}${m.outcomes[p.outcome]}`;
  return await sql.begin(async (tx): Promise<Placed> => {
    if ((await debit(tx, p.userId, p.stake)) === null) return { kind: "no", alert: "Недостатньо коштів для цієї ставки" };
    const [bet] = await tx<Bet[]>`
      insert into casino.predict_bets (telegram_id, chat_id, event_id, market_id, outcome, title, pick, stake, odds_cents, price_now, ends_at)
      values (${p.userId}, ${p.chatId}, ${e.id}, ${m.id}, ${p.outcome}, ${e.title_uk ?? e.title}, ${pick}, ${p.stake}, ${odds}, ${price}, ${e.ends_at})
      returning *`;
    return { kind: "ok", bet };
  }) as Placed;
}

export type Sold = { kind: "ok"; bet: Bet } | { kind: "moved"; value: number } | { kind: "no"; alert: string };

/** Sells an open bet back at the live chance, minus the casino's 3%. */
export async function sellBet(userId: number, betId: number, seenValue: number): Promise<Sold> {
  const [b] = await sql<Bet[]>`select * from casino.predict_bets where id = ${betId} and telegram_id = ${userId}`;
  if (!b) return { kind: "no", alert: "Такої ставки немає" };
  if (b.status !== "open") return { kind: "no", alert: "Ця ставка вже завершена" };
  let live: r.GammaMarket | null;
  try { live = await liveMarket(b.market_id); } catch (err) {
    console.error("predict: live price failed:", err instanceof Error ? err.message : String(err));
    return { kind: "no", alert: DOWN };
  }
  const prices = live && r.pricesOf(live);
  if (!live || !prices || !r.isTrading(live) || r.isTooLate(r.endOf(live) ?? b.ends_at?.getTime() ?? null)) {
    return { kind: "no", alert: "Продати вже не можна: чекаємо на результат події" };
  }
  const price = prices[b.outcome], value = r.saleOf(Number(b.stake), b.odds_cents, price);
  if (value < 1) return { kind: "no", alert: "Ця ставка зараз нічого не коштує" };
  if (value < seenValue) {
    await sql`update casino.predict_bets set price_now = ${price} where id = ${b.id} and status = 'open'`;
    return { kind: "moved", value };
  }
  const done = await finishBet(b, "sold", value, price);
  return done ? { kind: "ok", bet: done } : { kind: "no", alert: "Ця ставка вже завершена" };
}

/** Pays every open bet whose event has a result and refreshes the prices of the others. */
async function settleOpen(): Promise<Bet[]> {
  const open = await sql<Bet[]>`select * from casino.predict_bets where status = 'open' order by id`;
  if (!open.length) return [];
  const live = await marketsById([...new Set(open.map((b) => b.market_id))]);
  const done: Bet[] = [];
  for (const b of open) {
    const m = live.get(b.market_id);
    if (!m) continue;
    try {
      const res = r.resultOf(m);
      const price = r.pricesOf(m)?.[b.outcome];
      if (res === null) {
        if (price !== undefined) await sql`update casino.predict_bets set price_now = ${price} where id = ${b.id} and status = 'open'`;
        continue;
      }
      const stake = Number(b.stake);
      const end = res.kind === "refund" ? await finishBet(b, "refunded", stake, 0.5)
        : res.outcome === b.outcome ? await finishBet(b, "won", r.winOf(stake, b.odds_cents), 1)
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

/**
 * Reads Polymarket again if our copy is older than two minutes, and pays finished bets.
 * One run at a time for all callers; returns the bets that ended in this run.
 */
export async function sync(): Promise<Bet[]> {
  const [claim] = await sql`
    update casino.predict_sync set started_at = now()
     where finished_at < now() - make_interval(secs => ${FRESH_MS / 1000}) and started_at < now() - interval '40 seconds'
     returning only_row`;
  if (!claim) return [];
  const errors: unknown[] = [];
  await pullEvents().catch((e) => errors.push(e));
  const done = await settleOpen().catch((e) => { errors.push(e); return [] as Bet[]; });
  for (const e of errors) console.error("predict: sync failed:", e instanceof Error ? e.message : String(e));
  if (!errors.length) await sql`update casino.predict_sync set finished_at = now()`;
  return done;
}
