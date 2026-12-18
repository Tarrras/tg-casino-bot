// deno test --no-lock crash_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  centsAt, crashCentsFromSeed, effectiveOut, flightMs, MAX_CENTS, newSeed, parseAuto, phaseOf, type Round, sha256Hex,
} from "./crash.ts";

Deno.test("crash point is fixed by the seed and stays in range", async () => {
  const seed = newSeed();
  assertEquals(seed.length, 64);
  const a = await crashCentsFromSeed(seed), b = await crashCentsFromSeed(seed);
  assertEquals(a, b);
  assert(a >= 100 && a <= MAX_CENTS);
  // Known value: anyone can recompute it from the revealed seed.
  assertEquals(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assertEquals(await crashCentsFromSeed("abc"), Math.min(MAX_CENTS, Math.max(100, Math.floor(97 / (1 - parseInt("ba7816bf8f01c", 16) / 2 ** 52)))));
});

Deno.test("about 97% comes back for any cash-out target", async () => {
  const N = 40_000;
  const points: number[] = [];
  for (let i = 0; i < N; i++) points.push(await crashCentsFromSeed(newSeed()));
  for (const target of [110, 150, 200, 500]) {
    const rtp = points.filter((c) => c > target).length * (target / 100) / N;
    assert(Math.abs(rtp - 0.97) < 0.03, `target ${target}: rtp ${rtp.toFixed(3)}`);
  }
  const instant = points.filter((c) => c === 100).length / N; // P(<×1.01) ≈ 4%
  assert(instant > 0.025 && instant < 0.055, `instant ${instant}`);
});

Deno.test("multiplier grows and never reaches the crash point before the crash time", () => {
  assertEquals(centsAt(0), 100);
  assertEquals(centsAt(-5), 100);
  let prev = 100;
  for (let ms = 0; ms < 70_000; ms += 37) {
    const c = centsAt(ms);
    assert(c >= prev);
    prev = c;
  }
  for (const cents of [101, 137, 200, 999, 2500, 10_000]) {
    const t = flightMs(cents);
    assert(centsAt(t - 1) < cents, `${cents} before`);
    assert(centsAt(t) >= cents - 1, `${cents} at`);
  }
  assertEquals(flightMs(100), 0);
  assert(Math.abs(flightMs(200) - 9902) < 5); // ×2 after ~9.9 s
});

Deno.test("phases follow the clock", () => {
  const starts = new Date(1_000_000);
  const r = { status: "betting", starts_at: starts, crash_cents: 200, bets: [] } as unknown as Round;
  assertEquals(phaseOf(r, 999_999), "betting");
  assertEquals(phaseOf(r, 1_000_000), "flying");
  assertEquals(phaseOf(r, 1_000_000 + flightMs(200)), "crashed");
  const instant = { ...r, crash_cents: 100 } as Round;
  assertEquals(phaseOf(instant, 1_000_000), "crashed");
  assertEquals(phaseOf({ ...r, status: "cancelled" } as Round, 0), "cancelled");
});

Deno.test("auto cash-out and parsing", () => {
  const b = { id: 1, name: "a", amount: 100, auto: 200, out: null, payout: 0 };
  assertEquals(effectiveOut(b, 150), null);
  assertEquals(effectiveOut(b, 200), 200);
  assertEquals(effectiveOut({ ...b, out: 130 }, 500), 130);
  assertEquals(parseAuto("2"), 200);
  assertEquals(parseAuto("2,5"), 250);
  assertEquals(parseAuto("x1.01"), 101);
  assertEquals(parseAuto("×3"), 300);
  assertEquals(parseAuto("1"), null);
  assertEquals(parseAuto("101"), null);
  assertEquals(parseAuto("abc"), null);
});
