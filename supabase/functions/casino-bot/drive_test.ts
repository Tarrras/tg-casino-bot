// deno test --no-lock drive_test.ts
// deno-lint-ignore-file no-explicit-any
// @ts-nocheck: the shared files are plain JS
import { assert, assertEquals } from "jsr:@std/assert@1";
import { buildWorld } from "../../../miniapp/drive/world.js";
import { MAPS } from "../../../miniapp/drive/maps.js";
import { TRACKS } from "../../../miniapp/drive/tracks.js";
import { GAS, Race, Tape } from "../../../miniapp/drive/sim.js";
import { CARS, PARTS, specOf } from "../../../miniapp/drive/garage.js";
import { CHAPTERS, isBoss, stageOpen, starsFor } from "../../../miniapp/drive/career.js";
import { FIELD, fits, LATER, lineup, payFor } from "../../../miniapp/drive/rules.js";
import { replay, tapeTicks } from "../../../miniapp/drive/replay.js";

/** Somebody who drives towards a point a little ahead, never too fast. */
function drive(map: any, car: any, seed: number) {
  const w = buildWorld(map), spec = specOf(car), r = new Race(w, [{ spec, ai: null }, ...lineup(seed, spec, car)], { seed }), t = new Tape(), c = r.cars[0], { road } = w;
  while (!c.done && r.tick < 60 * 400) {
    const i = (c.at + 5 + Math.round(c.speed * 0.3)) % road.n, dx = road.xs[i] - c.x, dz = road.zs[i] - c.z, l = Math.hypot(dx, dz) || 1, side = (dx * c.fz - dz * c.fx) / l;
    const s = Math.max(-127, Math.min(127, Math.round(side * 260))), k = c.speed < 17 ? GAS : 0;
    t.add(s, k); r.step(s, k); r.events.length = 0;
  }
  return { tape: t.runs, done: c.done, place: r.result.indexOf(0) + 1 };
}

Deno.test("a race driven again gives the same result, whole or in pieces", () => {
  const map = MAPS[5], car = CARS[1], own = drive(map, car, 42), run = { map: map.id, car: car.id, parts: {}, seed: 42, tape: own.tape, part: 1 };
  assert(own.done > 0, "the driver finished");
  const whole = replay(run); assertEquals([whole.time, whole.place], [own.done, own.place]);
  let state = null, out; do { out = replay(run, state, 3000); state = out.state ?? null; } while (state);
  assertEquals(out, whole);
});

Deno.test("a tape that is not one is refused", () => {
  for (const t of [null, "x", [], [[999, 1, 100]], [[0, 1, 1e9]], [[0, 1, -5]], [[0.5, 1, 10]], [["a", 1, 10]], { length: 1 }]) assert(!tapeTicks(t), JSON.stringify(t));
});

Deno.test("parts count the same in any order", () => {
  const [a, b, c] = [...new Map([...PARTS.values()].map((p: any) => [p.slot, p])).values()] as any[], car = CARS[7];
  assertEquals(specOf(car, { [a.slot]: a.id, [b.slot]: b.id, [c.slot]: c.id }), specOf(car, { [c.slot]: c.id, [b.slot]: b.id, [a.slot]: a.id }));
});

Deno.test("prizes fall with the place and after the full races of a day", () => {
  const spec = specOf(CARS[0]); let last = Infinity;
  for (let p = 1; p <= FIELD; p++) { const { prize } = payFor(p, 0, spec); assert(prize > 0 && prize < last); last = prize; }
  assertEquals(payFor(0, 500, spec).total, 0);
  assert(Math.abs(payFor(1, 100, spec, LATER).total - payFor(1, 100, spec).total * LATER) <= 10);
});

Deno.test("every map has a track that can be driven, with room beside it", () => {
  assert(MAPS.length >= 20 && CARS.length >= 30 && PARTS.size >= 100);
  for (const m of MAPS) {
    assert(TRACKS[m.id], m.id); const { road, rampList } = buildWorld(m); let tight = 0;
    for (let i = 0; i < road.n; i++) { tight = Math.max(tight, Math.abs(road.k[i])); assert(Number.isFinite(road.h[i])); }
    assert(1 / tight > 13, `${m.id}: ${1 / tight} m`); assert(rampList.length >= 3, `${m.id}: ramps`);
    assert(road.n * road.ds > 2300 && road.n * road.ds < 3100, `${m.id}: length`);
  }
});

Deno.test("the career: every stage is possible, opens in order and gives stars as promised", () => {
  const stages = CHAPTERS.flatMap((c: any) => c.stages), full: Record<string, number> = {};
  assertEquals(new Set(stages.map((s: any) => s.id)).size, stages.length);
  for (const c of CHAPTERS) {
    assert(CARS.some((q: any) => q.id === c.boss.car), c.boss.car);
    for (const [slot, id] of [...Object.entries(c.ref[1]), ...Object.entries(c.boss.parts)]) assert(PARTS.get(`${slot}:${id}`), `${slot}:${id}`);
    const boss = c.stages.at(-1), ref = specOf(CARS.find((q: any) => q.id === c.ref[0]), c.ref[1]);
    assert(isBoss(boss) && fits(boss, ref), `${c.id}: the league's own car may drive in it`);
    assert(!stageOpen(boss, full), "a boss waits for stars");
    for (const s of c.stages) {
      assert(MAPS.some((m: any) => m.id === s.map), s.map); assert(isBoss(s) || stageOpen(s, full), s.id);
      const best = { place: 1, time: 60, broke: 999, fly: 999, health: 100, boss: true };
      assertEquals([starsFor(s, best), starsFor(s, { ...best, place: 0 })], [3, 0]); full[s.id] = 3; if (s === c.stages.at(-2)) assert(stageOpen(boss, full));
    }
    assertEquals(starsFor(boss, { place: 1, time: 60, broke: 0, fly: 0, health: 1, boss: false }), 0);
  }
  const car = CARS[0], field = lineup(5, specOf(car), car, "h5"); assertEquals([field.length, field[0].name, field.filter((e: any) => e.boss).length], [FIELD - 1, CHAPTERS[0].boss.name, 1]);
  assertEquals(lineup(5, specOf(car), car).filter((e: any) => e.boss).length, 0);
});
