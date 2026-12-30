// deno test --no-lock predict_test.ts
import {
  clobWinner, type GammaEvent, isGrim, nearestRounds, oddsOf, resultOf, roundSlugs, saleOf, seriesOf, timeOf, toEvent, toMatch, toRound,
  weatherSlugs, winOf,
} from "./predictrules.ts";
import { labelUk, matchTitle, titleUk } from "./predicttitles.ts";

function eq(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
const NOW = Date.parse("2027-01-01T00:00:00Z");
const market = (over = {}) => ({
  id: "1", question: "Q?", outcomes: '["Yes", "No"]', outcomePrices: '["0.4", "0.6"]', active: true, closed: false,
  acceptingOrders: true, bestBid: 0.39, bestAsk: 0.41, endDate: "2027-01-20T00:00:00Z", ...over,
});
const event = (over: Partial<GammaEvent> = {}): GammaEvent => ({
  id: "10", slug: "s", title: "Bitcoin above 100k?", endDate: "2027-01-20T00:00:00Z", volume24hr: 5, closed: false, markets: [market()], ...over,
});

Deno.test("odds follow the chance and keep 3%", () => {
  eq([oddsOf(0.5), oddsOf(0.25), oddsOf(0.95), oddsOf(0.05)], [194, 388, 102, 1940]);
  eq(winOf(1000, 194), 1940);
});

Deno.test("buying and selling at once never makes money", () => {
  for (let c = 5; c <= 95; c++) for (const stake of [100, 777, 50_000]) {
    const back = saleOf(stake, oddsOf(c / 100), c / 100);
    if (back > stake * 0.97) throw new Error(`${stake} at ${c}% sells for ${back}`);
  }
});

Deno.test("only live events with an open result get into the list", () => {
  eq(toEvent(event(), "crypto", NOW)?.markets, [{ id: "1", label: null, outcomes: ["Так", "Ні"], prices: [0.4, 0.6], ends: timeOf("2027-01-20T00:00:00Z") }]);
  eq(toEvent(event({ closed: true }), "crypto", NOW), null);
  eq(toEvent(event({ markets: [market({ endDate: "2027-01-01T00:00:30Z" })] }), "crypto", NOW), null);
  eq(toEvent(event({ markets: [market({ endDate: "2027-03-07T00:00:00Z" })] }), "crypto", NOW), null); // too long to wait
  eq(toEvent(event({ title: "How high will inflation get in January?" }), "world", NOW), null);
  for (const bad of [{ closed: true }, { acceptingOrders: false }, { outcomePrices: '["0.99", "0.01"]' }, { outcomePrices: null }, { outcomePrices: '["x","y"]' }]) {
    eq(toEvent(event({ markets: [market(bad)] }), "crypto", NOW), null);
  }
});

Deno.test("events with several answers are sorted by chance", () => {
  const e = toEvent(event({ markets: [
    market({ id: "1", groupItemTitle: "A", outcomePrices: '["0.2","0.8"]' }), market({ id: "2", groupItemTitle: "B", outcomePrices: '["0.7","0.3"]' }),
  ] }), "politics", NOW);
  eq(e?.markets.map((m) => m.label), ["B", "A"]);
});

Deno.test("war and death stay out, ordinary news stays in", () => {
  for (const t of ["Will Russia capture X?", "Israel strikes Iran by Friday?", "Putin out in 2027?", "Will X die in 2027?", "Ceasefire by March?"]) eq(isGrim(t), true);
  for (const t of ["Bitcoin above 100k?", "Fed decision in January?", "Will Trump say 'crypto' this week?", "Oscars: best picture", "Will Warner be sold?"]) eq(isGrim(t), false);
});

Deno.test("a result needs a closed market with final prices", () => {
  eq(resultOf(market({ outcomePrices: '["1","0"]' })), null); // still open
  eq(resultOf(market({ closed: true })), null); // closed, result not in yet
  eq(resultOf(market({ closed: true, outcomePrices: '["0.98","0.02"]' })), null);
  eq(resultOf(market({ closed: true, outcomePrices: '["1","0"]' })), { kind: "winner", outcome: 0 });
  eq(resultOf(market({ closed: true, outcomePrices: '["0","1"]' })), { kind: "winner", outcome: 1 });
  eq(resultOf(market({ closed: true, outcomePrices: '["0.5","0.5"]' })), null);
  eq(resultOf(market({ closed: true, outcomePrices: '["0.5","0.5"]', umaResolutionStatus: "resolved" })), { kind: "refund" });
  const cancelled = market({ closed: true, outcomePrices: '["0.38","0.62"]', resolutionStatus: "resolved", closedTime: "2027-01-01 00:00:00+00" });
  eq(resultOf(cancelled, NOW + 600_000), null); // the final prices may still be on their way
  eq(resultOf(cancelled, NOW + 2 * 3600_000), { kind: "refund" });
  eq(resultOf({ ...cancelled, resolutionStatus: null }, NOW + 2 * 3600_000), null);
  eq(clobWinner({ closed: true, tokens: [{ token_id: "a", winner: false }, { token_id: "b", winner: true }] }), "b");
  eq(clobWinner({ closed: true, tokens: [{ token_id: "a", winner: false }, { token_id: "b", winner: false }] }), null);
  eq(clobWinner({ closed: false, tokens: [{ token_id: "a", winner: true }, { token_id: "b", winner: false }] }), null);
});

Deno.test("titles that repeat are translated, others are left alone", () => {
  eq(titleUk("What price will Bitcoin hit in December?"), "До якої ціни дійде біткоїн у грудні?");
  eq(titleUk("What price will Ethereum hit December 28-January 3?"), "До якої ціни дійде ефір 28 грудня – 3 січня?");
  eq(titleUk("What price will XRP hit in 2026?"), "До якої ціни дійде XRP у 2026 році?");
  eq(titleUk("Bitcoin above ___ on January 2?"), "Вище якої ціни буде біткоїн 2 січня?");
  eq(titleUk("Elon Musk # tweets December 25 - January 1, 2027?"), "Скільки твітів напише Ілон Маск: 25 грудня – 1 січня?");
  eq(titleUk("Переможець виборів"), "Переможець виборів");
  eq(titleUk("Will Trump veto the bill?"), null);
  eq(["December 31, 2026", "by June 30", "Above $4.00", "240-259", "OpenAI"].map(labelUk), ["31 грудня 2026", "до 30 червня", "понад $4.00", "240-259", "OpenAI"]);
});

Deno.test("a localized title can't hide a grim event, and a series shares one key", () => {
  eq(toEvent(event({ title: "Чи вторгнеться Китай?", slug: "will-china-invade-taiwan" }), "world", NOW), null);
  eq(seriesOf("bitcoin-above-on-january-2-2027"), seriesOf("bitcoin-above-on-december-31-2026"));
  if (seriesOf("what-price-will-bitcoin-hit-in-may") === seriesOf("what-price-will-ethereum-hit-in-may")) throw new Error("same series");
});

Deno.test("a market with a wide gap in its book is skipped", () => {
  eq(toEvent(event({ markets: [market({ bestBid: 0.1, bestAsk: 0.7 })] }), "crypto", NOW), null);
});

const book = { conditionId: "0x1", clobTokenIds: '["y","n"]' };
const round = (slug: string, over = {}): GammaEvent => event({ id: slug, slug, title: "Bitcoin Up or Down", markets: [market({ outcomes: '["Up","Down"]', ...book, ...over })] });

Deno.test("rounds: addresses follow the clock, titles are in Kyiv time", () => {
  const s = NOW / 1000, slugs = roundSlugs(NOW + 7 * 60_000);
  eq([slugs.length, slugs[0], slugs.includes(`eth-updown-1h-${s}`)], [29, `btc-updown-5m-${s + 300}`, true]);
  const r = toRound(round(`btc-updown-5m-${s}`), NOW)!;
  eq([r.titleUk, r.endsAt, r.markets[0].outcomes], ["Біткоїн за 5 хв: вгору чи вниз? (02:00–02:05)", NOW + 300_000, ["Вгору", "Вниз"]]);
  eq(toRound(round(`btc-updown-5m-${s}`), NOW + 250_000), null); // the last minute
  eq(toRound(round("bitcoin-above-100k"), NOW), null);
});

Deno.test("only the nearest open round of each kind is shown", () => {
  const s = NOW / 1000;
  const rows = [
    toRound(round(`btc-updown-5m-${s}`, { outcomePrices: '["0.98","0.02"]' }), NOW)!, // all but decided
    toRound(round(`btc-updown-5m-${s + 300}`), NOW)!, toRound(round(`btc-updown-5m-${s + 600}`), NOW)!, toRound(round(`btc-updown-15m-${s}`), NOW)!,
  ];
  eq(nearestRounds(rows).map((e) => e.slug), [`btc-updown-5m-${s + 300}`, `btc-updown-15m-${s}`]);
});

Deno.test("matches: bets until the start, a draw needs all three answers", () => {
  const events = [{ id: "7", slug: "epl-ful-ars-2027-01-01", title: "Fulham FC vs. Arsenal FC", volume24hr: 9 }];
  const m = (id: string, groupItemTitle: string, over = {}) =>
    market({ id, groupItemTitle, events, gameStartTime: "2027-01-01 15:00:00+00", endDate: "2027-01-08T15:00:00Z", ...book, ...over });
  const all = [m("1", "Fulham FC"), m("2", "Arsenal FC"), m("3", "Draw (Fulham FC vs. Arsenal FC)")];
  const e = toMatch(all, NOW)!;
  eq([e.titleUk, e.endsAt, e.markets.map((x) => x.label)], ["⚽ Fulham – Arsenal", timeOf("2027-01-01T15:00:00Z"), ["Fulham", "Arsenal", "Нічия"]]);
  eq(toMatch(all.slice(0, 2), NOW), null);
  eq(toMatch(all, NOW + 15 * 3600_000), null); // it has started
  eq(toMatch([m("1", "", { bestBid: 0.01, bestAsk: 0.97, outcomes: '["A","B"]' })], NOW), null); // nobody trades it
  eq(toMatch([m("1", "", { outcomes: '["A","B"]' })], NOW)?.markets.length, 1);
  eq(matchTitle("Counter-Strike: South Park vs WIMOK (BO3) - Cup", "cs2-x"), "🎮 CS2: South Park – WIMOK");
  eq(matchTitle("76ers vs. Suns", "nba-phi-phx"), "🏀 76ers – Suns");
});

Deno.test("weather and other quick events speak Ukrainian", () => {
  eq(weatherSlugs(Date.parse("2026-12-31T10:00:00Z"))[6], "highest-temperature-in-warsaw-on-january-1-2027");
  eq(titleUk("Highest temperature in NYC on December 31?"), "Яка буде найвища температура у Нью-Йорку 31 грудня?");
  eq(titleUk("# of views of next MrBeast video on day 1?"), "Скільки переглядів збере нове відео MrBeast за перший день?");
  eq(titleUk("Donald Trump # Truth Social posts January 1 - January 8, 2027?"), "Скільки постів у Truth Social напише Трамп: 1 січня – 8 січня?");
  eq(titleUk("What will Jensen Huang say during his CES 2027 keynote?"), "Що скаже Jensen Huang? (CES 2027 keynote)");
  eq(titleUk("Next Grok Model (4.8+) released on...?"), "Коли вийде наступна модель Grok (4.8+)?");
  eq(["5°C or below", "10°C or higher", "36°F to 37°F"].map(labelUk), ["5°C або менше", "10°C або більше", "36°F – 37°F"]);
});
