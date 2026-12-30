// The race again, from nothing but the seed, the car and the recorded inputs. The server pays from what comes out here.
import { buildWorld } from "./world.js";
import { mapById } from "./maps.js";
import { print, Race } from "./sim.js";
import { CARS, specOf } from "./garage.js";
import { lineup, payFor } from "./rules.js";
import { stageById } from "./career.js";

export const LONGEST = 60 * 60 * 8;
/** The length of a tape in ticks, or 0 if it is not a tape. */
export function tapeTicks(tape) {
  if (!Array.isArray(tape) || tape.length > LONGEST) return 0; let t = 0;
  for (const r of tape) { if (!Array.isArray(r) || r.length !== 3 || !Number.isInteger(r[0]) || Math.abs(r[0]) > 127 || !Number.isInteger(r[1]) || r[1] < 0 || r[1] > 31 || !Number.isInteger(r[2]) || r[2] < 1) return 0; t += r[2]; if (t > LONGEST) return 0; } return t;
}
let last = null; const worldOf = (def) => { if (last?.def !== def) last = buildWorld(def); return last; }; // a worker often gets the next piece of the same race
/** run: { map, seed, car, parts, tape: [[steer, keys, ticks], …], part, stage }. from: what the piece before gave as `state`; most: ticks in this piece.
 *  Gives null for nonsense, { state } when there is more to do, else the result. */
export function replay(run, from = null, most = Infinity) {
  const def = mapById(run.map), car = CARS.find((c) => c.id === run.car); if (!def || !car || !tapeTicks(run.tape)) return null;
  const spec = specOf(car, run.parts), race = new Race(worldOf(def), [{ spec, ai: null }, ...lineup(run.seed, spec, car, run.stage)], { seed: run.seed, laps: stageById(run.stage)?.laps ?? def.laps }), me = race.cars[0]; if (from) race.load(from);
  const start = race.tick, end = (place) => ({ place, ticks: race.tick, time: me.done, smash: me.smash, health: me.health, broke: me.broke, fly: me.fly, boss: me.done > 0 && !race.result.slice(0, race.result.indexOf(0)).includes(1), print: print(race), ...payFor(place, me.smash, spec, run.part) }); let t = 0;
  for (const r of run.tape) {
    if (t + r[2] <= start) { t += r[2]; continue; }
    for (let i = Math.max(0, start - t); i < r[2]; i++) { if (race.tick - start >= most) return { state: race.save(), ticks: race.tick }; race.step(r[0], r[1]); race.events.length = 0; if (me.done) return end(race.result.indexOf(0) + 1); }
    t += r[2];
  }
  return end(0);
}
