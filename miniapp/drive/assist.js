// Help for thumbs. It never drives for the player: whoever lets go of the wheel goes straight on, off the road. It only changes
// the inputs before they are recorded, so the physics, the rivals and the server's replay know nothing about it.
import { BRAKE, GAS, HAND, NITRO, RESET, speeds } from "./sim.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** How much help: 0 none, 1 only braking before bends, 2 a light hand, 3 a firm hand.
 *  lift, stop: how many times too fast for the bend ahead it takes the foot off the gas and brakes; lead: how far it corrects how
 *  much the player steers, only while they steer the right way. */
export const LEVELS = [null, { lift: 1.02, stop: 1.08, lead: 0 }, { lift: 1.12, stop: 1.3, lead: 0.4 }, { lift: 1, stop: 1.1, lead: 0.7 }];
export function assist(race, steer, keys, level) {
  const L = LEVELS[level], c = race.cars[0], { road, hw } = race.w, n = road.n; if (!L || c.done || c.out || c.off > hw + 16 || keys & (RESET | HAND)) return [steer, keys];
  const v = c.vx * c.fx + c.vz * c.fz, at = c.at, ahead = c.fx * road.tx[at] + c.fz * road.tz[at]; if (v < 4 || ahead < 0.2) return [steer, keys]; c.hint ??= speeds(race.w, c.spec, 1);
  const max = Math.max(11, c.hint[(at + Math.round((v * 0.16) / road.ds)) % n]); if (!(keys & BRAKE) && v > max * L.lift) { keys &= ~(GAS | NITRO); if (v > max * L.stop) keys |= BRAKE; }
  const u = steer / 127, hand = clamp((Math.abs(u) - 0.05) * 5, 0, 1); if (!L.lead || !hand) return [steer, keys];
  const j = (at + Math.round((5 + v * 0.42) / road.ds)) % n, side = (c.x - road.xs[at]) * road.tz[at] - (c.z - road.zs[at]) * road.tx[at], off = clamp(side + u * (2.4 + v * 0.13), -hw - 2, hw + 2);
  const dx = road.xs[j] + road.tz[j] * off - c.x, dz = road.zs[j] - road.tx[j] * off - c.z, f = dx * c.fx + dz * c.fz, l = dx * c.lx + dz * c.lz; if (f <= 1) return [steer, keys];
  const lock = Math.max(0.12, Math.min(0.56, (c.spec.base * c.spec.grip * race.w.bio.grip * 9.81) / Math.max(v * v, 1) + 0.15)), swing = c.wy - v * road.k[at], own = clamp((Math.atan2(l, f) * 1.5 - swing * 0.16) / lock, -1, 1) * 127;
  if (own * steer > 0) steer += (own - steer) * L.lead * hand;
  return [Math.round(clamp(steer, -127, 127)) | 0, keys];
}
