// deno test --no-lock predict_test.ts
import { type GammaEvent, isGrim, oddsOf, resultOf, saleOf, seriesOf, toEvent, winOf } from "./predictrules.ts";
import { labelUk, titleUk } from "./predicttitles.ts";

function eq(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
const NOW = Date.parse("2027-01-01T00:00:00Z");
const market = (over = {}) => ({
  id: "1", question: "Q?", outcomes: '["Yes", "No"]', outcomePrices: '["0.4", "0.6"]', active: true, closed: false,
  acceptingOrders: true, bestBid: 0.39, bestAsk: 0.41, endDate: "2027-02-01T00:00:00Z", ...over,
});
const event = (over: Partial<GammaEvent> = {}): GammaEvent => ({
  id: "10", slug: "s", title: "Bitcoin above 100k?", endDate: "2027-02-01T00:00:00Z", volume24hr: 5, closed: false, markets: [market()], ...over,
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
  eq(toEvent(event(), "crypto", NOW)?.markets, [{ id: "1", label: null, outcomes: ["Так", "Ні"], prices: [0.4, 0.6] }]);
  eq(toEvent(event({ closed: true }), "crypto", NOW), null);
  eq(toEvent(event({ endDate: "2027-01-01T00:30:00Z" }), "crypto", NOW), null);
  eq(toEvent(event({ endDate: "2029-11-07T00:00:00Z" }), "crypto", NOW), null);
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
