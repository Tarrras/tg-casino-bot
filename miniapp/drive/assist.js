// Help for thumbs: brakes before bends and turns the wheel in the rest of the way. It only changes the inputs before
// they are recorded, so the physics, the rivals and the server's replay know nothing about it.
import { BRAKE, GAS, HAND, NITRO, RESET, speeds } from "./sim.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** How much help: 0 none, 1 only braking before bends, 2 braking and a light hand on the wheel, 3 a firm hand.
 *  pace: how brave it is, lead: how much of the steering is its own. */
export const LEVELS = [null, { pace: 1.02, lead: 0 }, { pace: 1, lead: 0.45 }, { pace: 0.92, lead: 0.72 }];
export function assist(race, steer, keys, level) {
  const L = LEVELS[level], c = race.cars[0], { road, hw } = race.w, n = road.n; if (!L || c.done || c.out || c.off > hw + 16 || keys & (RESET | HAND)) return [steer, keys];
  const v = c.vx * c.fx + c.vz * c.fz, at = c.at, ahead = c.fx * road.tx[at] + c.fz * road.tz[at]; if (v < 4 || ahead < 0.2) return [steer, keys]; if (c.hintFor !== level) { c.hint = speeds(race.w, c.spec, L.pace); c.hintFor = level; }
  const max = Math.max(11, c.hint[(at + Math.round((v * 0.16) / road.ds)) % n]); if (!(keys & BRAKE) && v > max) { keys &= ~(GAS | NITRO); if (v > max * 1.06) keys |= BRAKE; }
  if (L.lead) { // The thumb says where on the road to be; the car keeps to the road by itself and does not start to weave.
    const u = steer / 127, j = (at + Math.round((5 + v * 0.42) / road.ds)) % n, side = (c.x - road.xs[at]) * road.tz[at] - (c.z - road.zs[at]) * road.tx[at], off = clamp(side * (u ? 1 : 0.92) + u * (2.4 + v * 0.13), -hw - 2, hw + 2);
    const dx = road.xs[j] + road.tz[j] * off - c.x, dz = road.zs[j] - road.tx[j] * off - c.z, f = dx * c.fx + dz * c.fz, l = dx * c.lx + dz * c.lz;
    if (f > 1) { const lock = Math.max(0.12, Math.min(0.56, (c.spec.base * c.spec.grip * race.w.bio.grip * 9.81) / Math.max(v * v, 1) + 0.15)), swing = c.wy - v * road.k[at], own = clamp((Math.atan2(l, f) * 1.5 - swing * 0.16) / lock, -1, 1) * 127; steer += (own - steer) * L.lead; }
  }
  return [Math.round(clamp(steer, -127, 127)) | 0, keys];
}
