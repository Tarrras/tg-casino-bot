// deno test --no-lock race_test.ts
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import {
  cleanName, finishOrder, HOUSE, isWon, LANES, mayPick, newSeed, oddsOf, oddsTable, parseRaceBet, PURSE, RTP, type Runner, topChance, weightOf, winChance,
} from "./racerules.ts";

const field = (levels: number[], forms: number[]): Runner[] => levels.map((level, lane) => ({
  lane, boarId: null, ownerId: null, owner: null, name: `№${lane}`, coat: 0, hat: 0, level, form: forms[lane],
}));

Deno.test("chances add up: one winner, three places", () => {
  for (const f of [field([0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1]), field([10, 0, 3, 7, 1, 5], [0, 2, 1, 2, 0, 1])]) {
    const w = f.map(weightOf), sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    assertAlmostEquals(sum(w.map((_, i) => winChance(w, i))), 1, 1e-12);
    assertAlmostEquals(sum(w.map((_, i) => topChance(w, i))), 3, 1e-12);
  }
});

Deno.test("odds never return more than the RTP, whatever the field", () => {
  for (let k = 0; k < 500; k++) {
    const f = field(Array.from({ length: LANES }, () => Math.floor(Math.random() * 11)), Array.from({ length: LANES }, () => Math.floor(Math.random() * 3)));
    const w = f.map(weightOf), o = oddsTable(f);
    f.forEach((_, i) => {
      const win = (o[i].win / 100) * winChance(w, i), top = (o[i].top / 100) * topChance(w, i);
      assert(win <= RTP + 1e-9 && win > RTP - 0.01, `win ${win}`);
      assert(top <= RTP + 1e-9 && top > RTP - 0.01, `top ${top}`);
    });
  }
  assertEquals(oddsOf(1 / 6), 582);
});

Deno.test("the seed decides the race, and results follow the promised chances", async () => {
  const f = field([10, 0, 3, 7, 1, 5], [0, 2, 1, 2, 0, 1]), w = f.map(weightOf), N = 30_000;
  const seed = newSeed();
  assertEquals(await finishOrder(seed, f), await finishOrder(seed, f));
  const win = Array(LANES).fill(0), top = Array(LANES).fill(0);
  for (let k = 0; k < N; k++) {
    const o = await finishOrder(`s${k}`, f);
    if (k === 0) assertEquals([...o].sort(), [0, 1, 2, 3, 4, 5]);
    win[o[0]]++; for (const l of o.slice(0, 3)) top[l]++;
  }
  for (let i = 0; i < LANES; i++) {
    assert(Math.abs(win[i] / N - winChance(w, i)) < 0.012, `win ${i}: ${win[i] / N} vs ${winChance(w, i)}`);
    assert(Math.abs(top[i] / N - topChance(w, i)) < 0.012, `top ${i}: ${top[i] / N} vs ${topChance(w, i)}`);
  }
});

Deno.test("bets, names and chat commands", () => {
  assert(isWon({ lane: 2, kind: "win" }, [2, 0, 1, 3, 4, 5]));
  assert(!isWon({ lane: 0, kind: "win" }, [2, 0, 1, 3, 4, 5]));
  assert(isWon({ lane: 1, kind: "top" }, [2, 0, 1, 3, 4, 5]));
  assert(!isWon({ lane: 3, kind: "top" }, [2, 0, 1, 3, 4, 5]));
  assertEquals(cleanName("  Сало   Кабанович "), "Сало Кабанович");
  assertEquals(cleanName("Об'їдайло"), "Об'їдайло");
  for (const bad of ["", "Я", "<b>х</b>", "дуже-дуже довге ім'я", "a\u202Eb", null]) assertEquals(cleanName(bad), null);
  assertEquals(parseRaceBet("1000 3"), { amount: 1000, lane: 2, kind: "win" });
  assertEquals(parseRaceBet("500 №6 топ"), { amount: 500, lane: 5, kind: "top" });
  assertEquals(parseRaceBet("500 1 топ-3"), { amount: 500, lane: 0, kind: "top" });
  assertEquals(parseRaceBet("500 7"), null);
  assertEquals(parseRaceBet("3"), null);
  assert(HOUSE.length >= LANES && HOUSE.every((h) => cleanName(h.name)) && PURSE.length === 3);
});

Deno.test("a player picks up to three boars, and may add to those already picked", () => {
  const bets = [{ id: 1, lane: 0 }, { id: 1, lane: 0 }, { id: 1, lane: 4 }, { id: 2, lane: 1 }];
  assert(mayPick(bets, 1, 2));
  bets.push({ id: 1, lane: 2 });
  assert(!mayPick(bets, 1, 3));
  assert(mayPick(bets, 1, 4));
  assert(mayPick(bets, 2, 3));
});
