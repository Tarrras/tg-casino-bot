// The race again, from nothing but the seed, the car and the recorded inputs. The server pays from what comes out here.
import { buildWorld } from "./world.js";
import { mapById } from "./maps.js";
import { print, Race } from "./sim.js";
import { CARS, specOf } from "./garage.js";
import { lineup, payFor } from "./rules.js";

export const LONGEST = 60 * 60 * 8;
/** run: { map, seed, car, parts, tape: [[steer, keys, ticks], …] } */
export function replay(run) {
  const def = mapById(run.map), car = CARS.find((c) => c.id === run.car); if (!def || !car || !Array.isArray(run.tape)) return null;
  const spec = specOf(car, run.parts), race = new Race(buildWorld(def), [{ spec, ai: null }, ...lineup(run.seed, spec)], { seed: run.seed }), me = race.cars[0]; let t = 0;
  for (const r of run.tape) {
    if (!Array.isArray(r) || !Number.isInteger(r[0]) || Math.abs(r[0]) > 127 || !Number.isInteger(r[1]) || r[1] < 0 || r[1] > 31 || !Number.isInteger(r[2]) || r[2] < 1) return null;
    for (let i = 0; i < r[2]; i++) { if (++t > LONGEST) return null; race.step(r[0], r[1]); race.events.length = 0; if (me.done) { const place = race.result.indexOf(0) + 1; return { place, ticks: t, time: me.done, smash: me.smash, health: me.health, print: print(race), ...payFor(place, me.smash) }; } }
  }
  return { place: 0, ticks: t, time: 0, smash: me.smash, health: me.health, print: print(race), prize: 0, bonus: 0, total: 0 };
}
