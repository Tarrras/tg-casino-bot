import { FREE_SPINS_MAX, freeSpinStake, isFreeSpinCount, parseFreeSpins, SLOT_MAX } from "./slots.ts";

function eq(a: unknown, b: unknown) {
  if (a !== b) throw new Error(`expected ${b}, got ${a}`);
}

Deno.test("combined free spins add up to one stake", () => {
  eq(freeSpinStake(1), 100);
  eq(freeSpinStake(10), 1000);
  eq(freeSpinStake(FREE_SPINS_MAX), SLOT_MAX);
});

Deno.test("/fs argument", () => {
  eq(parseFreeSpins(undefined, 5), 1);
  eq(parseFreeSpins("", 5), 1);
  eq(parseFreeSpins("10", 5), 10); // too many for this player: the database refuses, not the parser
  eq(parseFreeSpins("все", 37), 37);
  eq(parseFreeSpins("Всі", 0), 1);
  eq(parseFreeSpins("all", FREE_SPINS_MAX + 5), FREE_SPINS_MAX);
  for (const bad of ["0", "-3", "1.5", "abc", String(FREE_SPINS_MAX + 1)]) eq(parseFreeSpins(bad, 5), null);
});

Deno.test("count sent by the page is checked", () => {
  for (const bad of [0, -1, 2.5, NaN, Infinity, FREE_SPINS_MAX + 1]) eq(isFreeSpinCount(bad), false);
  eq(isFreeSpinCount(10), true);
});
