import { type GammaEvent, isGrim, oddsOf, resultOf, saleOf, toEvent, winOf } from "./predictrules.ts";

function eq(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
const NOW = Date.parse("2027-01-01T00:00:00Z");
const market = (over = {}) => ({
  id: "1", question: "Q?", outcomes: '["Yes", "No"]', outcomePrices: '["0.4", "0.6"]', active: true, closed: false,
  acceptingOrders: true, endDate: "2027-02-01T00:00:00Z", ...over,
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
  eq(toEvent(event({ endDate: "2028-11-07T00:00:00Z" }), "crypto", NOW), null);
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
