// The physics of a race: suspension, tyres, engine and gearbox, crashes, things that break. 120 steps a second, only
// dmath functions: the same inputs give the same race on a phone and on the server, which replays it before paying.
// Axes: y up, a car looks along its +z, its left side is +x. Metres, kilograms, seconds.
import { clamp, datan, dcos, dsin, hyp, lerp, rng } from "./dmath.js";
import { cellOf, ground, HASH, ROW } from "./world.js";

export const TICK = 1 / 60, SUB = 2, DT = TICK / SUB, COUNTDOWN = 210; // ticks before the start
export const GAS = 1, BRAKE = 2, HAND = 4, NITRO = 8, RESET = 16;
const G = 9.81, SLIP_X = 0.11, SLIP_Y = 0.15;
const TORQUE = [[0, 0.5], [0.12, 0.62], [0.35, 0.88], [0.55, 1], [0.78, 0.97], [0.95, 0.82], [1.02, 0.6], [1.06, 0]];
const torqueAt = (x) => { for (let i = 1; i < TORQUE.length; i++) if (x < TORQUE[i][0]) { const a = TORQUE[i - 1], b = TORQUE[i]; return lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0])); } return 0; };

/** A car in motion. spec comes from garage.js: see specOf there. */
export class Car {
  constructor(spec, id) {
    this.spec = spec; this.id = id; const s = spec, m = s.mass, L = s.len, B = s.wide, H = s.tall;
    this.x = this.y = this.z = 0; this.qx = this.qy = this.qz = 0; this.qw = 1;
    this.vx = this.vy = this.vz = 0; this.wx = this.wy = this.wz = 0; // velocity, spin (world axes)
    // inverse moments of inertia: about the car's x (nodding), y (turning), z (rolling)
    this.ix = 12 / (m * (H * H + L * L) * 1.05); this.iy = 12 / (m * (B * B + L * L) * 1.1); this.iz = 12 / (m * (H * H + B * B) * 1.7);
    this.k = (m * G) / 4 / s.sag; this.c = 2 * s.damp * Math.sqrt((this.k * m) / 4); this.rest = s.sag + 0.1;
    const f = s.base * s.cgBack, r = -s.base * (1 - s.cgBack); // front and rear axle from the centre of mass
    this.wheels = [[1, f], [-1, f], [1, r], [-1, r]].map(([side, z], i) => ({ x: side * s.track / 2, z, front: i < 2, spin: 0, turn: 0, c: 0, load: 0, slip: 0, slide: 0, on: false, d: 0, long: 0 }));
    this.gear = 1; this.shift = 0; this.rpm = 0.15; this.steer = 0; this.nitro = 0.35; this.burn = false;
    this.health = 100; this.zone = [0, 0, 0, 0]; // front, rear, left, right
    this.out = 0; this.air = 0; this.stuck = 0; this.wrecked = false; this.safe = 0;
    this.at = 0; this.lap = 0; this.prog = 0; this.done = 0; this.smash = 0; this.hits = 0; this.broke = 0; this.fly = 0;
    this.lastBy = -1; this.boost = 1; this.speed = 0; this.axes();
  }
  axes() {
    const { qx: x, qy: y, qz: z, qw: w } = this;
    this.lx = 1 - 2 * (y * y + z * z); this.ly = 2 * (x * y + z * w); this.lz = 2 * (x * z - y * w); // left
    this.ux = 2 * (x * y - z * w); this.uy = 1 - 2 * (x * x + z * z); this.uz = 2 * (y * z + x * w); // up
    this.fx = 2 * (x * z + y * w); this.fy = 2 * (y * z - x * w); this.fz = 1 - 2 * (x * x + y * y); // forward
  }
  /** Adds an impulse (N s) at a point given from the centre of mass. */
  push(jx, jy, jz, rx, ry, rz) {
    const im = 1 / this.spec.mass; this.vx += jx * im; this.vy += jy * im; this.vz += jz * im;
    this.spin(ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx);
  }
  spin(tx, ty, tz) {
    const a = (tx * this.lx + ty * this.ly + tz * this.lz) * this.ix, b = (tx * this.ux + ty * this.uy + tz * this.uz) * this.iy, c = (tx * this.fx + ty * this.fy + tz * this.fz) * this.iz;
    this.wx += this.lx * a + this.ux * b + this.fx * c; this.wy += this.ly * a + this.uy * b + this.fy * c; this.wz += this.lz * a + this.uz * b + this.fz * c;
  }
  /** How easily a push along n at point r moves this car. */
  give(nx, ny, nz, rx, ry, rz) {
    const tx = ry * nz - rz * ny, ty = rz * nx - rx * nz, tz = rx * ny - ry * nx;
    const a = tx * this.lx + ty * this.ly + tz * this.lz, b = tx * this.ux + ty * this.uy + tz * this.uz, c = tx * this.fx + ty * this.fy + tz * this.fz;
    return 1 / this.spec.mass + a * a * this.ix + b * b * this.iy + c * c * this.iz;
  }
  place(x, y, z, sin, cos) { // heading as the sine and cosine of the angle from +z
    this.x = x; this.y = y; this.z = z; const half = Math.sqrt((1 + cos) / 2); this.qx = this.qz = 0;
    if (half > 1e-6) { this.qw = half; this.qy = sin / (2 * half); } else { this.qw = 0; this.qy = 1; }
    this.vx = this.vy = this.vz = this.wx = this.wy = this.wz = 0; for (const w of this.wheels) w.spin = 0; this.axes();
  }
}

// JSON keeps every bit of a number except for these four.
const ODD = { "-0": -0, NaN: NaN, Infinity: Infinity, "-Infinity": -Infinity }, pack = (o) => JSON.stringify(o, (k, v) => (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)) ? `#${Object.is(v, -0) ? "-0" : v}` : v)), unpack = (t) => JSON.parse(t, (k, v) => (typeof v === "string" && v[0] === "#" ? ODD[v.slice(1)] : v));
const g0 = {}, P = [0, 0];
export class Race {
  /** entries: [{ spec, ai: null | { skill, wild } }], the player is the first one. */
  constructor(world, entries, { laps = world.def.laps, seed = 1 } = {}) {
    this.w = world; this.laps = laps; this.tick = 0; this.events = []; this.broken = new Uint8Array(world.props.length); this.R = rng(seed); this.over = false; this.result = [];
    const { road, hw } = world, n = road.n; if (!road.line) racingLine(world);
    this.cars = entries.map((e, i) => {
      // The player starts last, like in every good chase.
      const c = new Car(e.spec, i), slot = i ? i - 1 : entries.length - 1, j = (road.start - Math.round((8 + slot * 6) / road.ds) + n) % n, d = (slot % 2 ? 1 : -1) * Math.min(2.6, hw * 0.45);
      const x = road.xs[j] + road.tz[j] * d, z = road.zs[j] - road.tx[j] * d; ground(world, x, z, g0);
      c.place(x, g0.h + c.spec.ride + 0.05, z, road.tx[j], road.tz[j]); c.at = j; c.prog = -((road.start - j + n) % n);
      c.ai = e.ai ?? null; if (c.ai) { c.ai = { ...e.ai, off: 0, want: this.R.range(-1, 1), next: 0, jitter: this.R.range(0, 6) }; c.plan = speeds(world, c.spec, c.ai.skill); }
      return c;
    });
  }
  /** The race as plain data, and back: the server replays it in pieces, a request at a time. World and specs are built anew. */
  save() { const skip = new Set(["spec", "plan", "hint", "hintFor", "place_"]); return pack({ tick: this.tick, R: this.R.save(), result: this.result, broken: [...this.broken.keys()].filter((i) => this.broken[i]), cars: this.cars.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !skip.has(k)))) }); }
  load(text) { const s = unpack(text); this.tick = s.tick; this.R.load(s.R); this.result = s.result; for (const i of s.broken) this.broken[i] = 1; this.cars.forEach((c, i) => Object.assign(c, s.cars[i])); return this; }
  emit(e) { if (this.events.length < 400) this.events.push(e); }

  /** One tick (1/60 s). steer: -127 (right) .. 127 (left), keys: GAS | BRAKE | HAND | NITRO | RESET */
  step(steer, keys) {
    const go = this.tick >= COUNTDOWN;
    for (const c of this.cars) {
      if (c.ai || c.done) think(this, c); else { c.inSteer = steer / 127; c.keys = keys; }
      if (!go) { c.keys = (c.keys & GAS) | HAND; }
      if (c.done && !c.ai) c.keys &= ~NITRO;
      if (c.out > 0 && --c.out === 0) this.respawn(c);
      if (c.safe > 0) c.safe--;
      if (c.keys & RESET && go && c.safe <= 0 && !c.out && !c.wrecked && c.speed < 14) this.respawn(c);
    }
    for (let k = 0; k < SUB; k++) {
      for (const c of this.cars) drive(this, c, go);
      this.contacts();
    }
    for (const c of this.cars) this.follow(c, go);
    this.tick++;
    if (go) this.rank();
  }

  contacts() {
    const cs = this.cars;
    for (const c of cs) scenery(this, c);
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j], dx = a.x - b.x, dz = a.z - b.z; if (dx * dx + dz * dz < 36 && Math.abs(a.y - b.y) < 1.6 && !a.safe && !b.safe) bump(this, a, b);
    }
  }
  /** Where on the lap the car is; lifts it back when it lies on its roof or hangs somewhere. */
  follow(c, go) {
    const { road } = this.w, n = road.n; let best = 1e18, at = c.at;
    for (let k = -6; k <= 10; k++) { const j = (c.at + k + n) % n, dx = c.x - road.xs[j], dz = c.z - road.zs[j], q = dx * dx + dz * dz; if (q < best) { best = q; at = j; } }
    // Over the grass to another part of the lap: a short cut counts, a long one does not.
    if (best > (this.w.hw + 5) ** 2 && this.tick % 6 === c.id % 6) for (let k = 11; k <= 75; k++) { const j = (c.at + k) % n, dx = c.x - road.xs[j], dz = c.z - road.zs[j], q = dx * dx + dz * dz; if (q < best && q < this.w.hw ** 2) { best = q; at = j; } }
    let move = at - c.at; if (move > n / 2) move -= n; else if (move < -n / 2) move += n;
    c.at = at; c.prog += move; c.off = Math.sqrt(best);
    const lap = Math.floor(c.prog / n); if (lap > c.lap && go) { c.lap = lap; this.emit({ t: "lap", car: c.id, lap }); if (lap >= this.laps && !c.done) { c.done = this.tick - COUNTDOWN + 1; this.result.push(c.id); this.emit({ t: "finish", car: c.id, place: this.result.length }); } }
    c.speed = Math.sqrt(c.vx * c.vx + c.vy * c.vy + c.vz * c.vz);
    if (!go || c.out) return;
    const sea = this.w.bio.sea, wet = sea !== undefined && c.y < sea; if (wet) { c.vx *= 0.96; c.vz *= 0.96; if (!c.wet) this.emit({ t: "splash", car: c.id, x: c.x, y: sea, z: c.z }); } c.wet = wet;
    const lost = wet || c.off > 70 || (c.uy < 0.35 && c.speed < 4) || (c.speed < 1.6 && (c.ai || c.keys & (GAS | BRAKE)));
    c.stuck = lost ? c.stuck + 1 : Math.max(0, c.stuck - 3); if (c.stuck > (c.off > 70 || wet ? 45 : c.ai ? 110 : 170) && !c.wrecked) this.respawn(c);
  }
  respawn(c) {
    const { road } = this.w, n = road.n, j = (c.at + 2) % n; ground(this.w, road.xs[j], road.zs[j], g0); const sp = c.done ? 5 : 11;
    c.place(road.xs[j], g0.h + c.spec.ride + 0.1, road.zs[j], road.tx[j], road.tz[j]); c.vx = road.tx[j] * sp; c.vz = road.tz[j] * sp; for (const w of c.wheels) w.spin = sp / c.spec.radius;
    c.stuck = 0; c.safe = 90; c.gear = 1; if (c.health < 45) c.health = 45; this.emit({ t: "respawn", car: c.id });
  }
  rank() { this.order = this.cars.map((c) => c).sort((a, b) => (a.done && b.done ? a.done - b.done : a.done ? -1 : b.done ? 1 : b.prog - a.prog || a.id - b.id)); this.order.forEach((c, i) => { c.place_ = i + 1; }); }
}
function dmg(race, c, dv, x, y, z, nx, ny, nz, by) {
  // dv: how much speed the hit took (m/s); the point is given from the centre of mass in world axes.
  if (dv < 1.2) return;
  const px = x * c.lx + y * c.ly + z * c.lz, py = x * c.ux + y * c.uy + z * c.uz, pz = x * c.fx + y * c.fy + z * c.fz, s = c.spec;
  const zone = Math.abs(pz) / s.len > Math.abs(px) / s.wide * 0.9 ? (pz > 0 ? 0 : 1) : px > 0 ? 2 : 3, hurt = Math.max(0, dv - 2.2) * 1.55 / s.tough;
  c.zone[zone] += hurt; c.health = Math.max(0, c.health - hurt); c.hits++;
  race.emit({ t: "hit", car: c.id, dv, by, zone, px, py, pz, nx: nx * c.lx + ny * c.ly + nz * c.lz, ny: nx * c.ux + ny * c.uy + nz * c.uz, nz: nx * c.fx + ny * c.fy + nz * c.fz, x: c.x + x, y: c.y + y, z: c.z + z });
  if (c.out || c.done) return;
  if (dv > 12.5 && zone === 0 && c.speed0 > 15) { c.out = 170; race.emit({ t: "eject", car: c.id, vx: c.pvx, vy: c.pvy, vz: c.pvz, by }); if (by >= 0) race.cars[by].nitro = Math.min(1, race.cars[by].nitro + 0.4); }
  else if (c.health <= 0) { if (c.ai) c.wrecked = true; else c.out = 150; race.emit({ t: "wreck", car: c.id, by }); if (by >= 0) race.cars[by].nitro = 1; }
}
/** An elastic-ish push of car c away along n at point r. Returns the size of the speed change. */
function bounce(c, nx, nz, rx, ry, rz, bounceK, rub) {
  const vx = c.vx + c.wy * rz - c.wz * ry, vy = c.vy + c.wz * rx - c.wx * rz, vz = c.vz + c.wx * ry - c.wy * rx, vn = vx * nx + vz * nz; if (vn >= 0) return 0;
  const j = (-(1 + bounceK) * vn) / c.give(nx, 0, nz, rx, ry, rz); let tx = vx - vn * nx, ty = vy, tz = vz - vn * nz; const tl = Math.sqrt(tx * tx + ty * ty + tz * tz); c.push(nx * j, 0, nz * j, rx, ry, rz);
  if (tl > 0.05) { tx /= tl; ty /= tl; tz /= tl; const jt = Math.min(rub * j, tl / c.give(tx, ty, tz, rx, ry, rz)); c.push(-tx * jt, -ty * jt * 0.3, -tz * jt, rx, ry, rz); }
  return j / c.spec.mass;
}

/** Trees, houses, fences, barrels. */
function scenery(race, c) {
  const { grid } = race.w, s = c.spec, hl = s.len / 2, hw = s.wide / 2, fl = hyp(c.fx, c.fz); if (fl < 0.2) return; const fx = c.fx / fl, fz = c.fz / fl, X = c.x + c.fx * s.mid, Z = c.z + c.fz * s.mid;
  const c0 = cellOf(X - hl, Z - hl), c1 = cellOf(X + hl, Z + hl), nx = (c1 % ROW) - (c0 % ROW), nz = Math.floor(c1 / ROW) - Math.floor(c0 / ROW);
  for (let q = 0; q <= nz; q++) for (let p = 0; p <= nx; p++) {
    const list = grid.get(c0 + p + q * ROW); if (!list) continue;
    for (const o of list) {
      if (race.broken[o.id]) continue; const dx = o.x - X, dz = o.z - Z, big = o.p.box ? o.p.box[0] + o.p.box[1] : o.p.r * o.s;
      if (dx * dx + dz * dz > (hl + big + 0.6) ** 2 || o.y + o.p.h * o.s < c.y - s.tall * 0.35 || o.y > c.y + s.tall * 0.6) continue;
      if (o.p.box ? !boxes(X, Z, fx, fz, hw, hl, o.x, o.z, o.sin, o.cos, o.p.box[0], o.p.box[1]) : !disc(X, Z, dx, dz, fx, fz, hw, hl, o.p.r * o.s)) continue;
      const vx = c.vx, vz = c.vz, sp = hyp(vx, vz), rx = hitX - c.x, rz = hitZ - c.z;
      if (!o.p.hard && sp > 1.6) {
        race.broken[o.id] = 1; c.broke++; c.smash += o.p.pay; c.nitro = Math.min(1, c.nitro + o.p.pay * 0.011 * s.nitroGain);
        const take = Math.min((o.p.hold * 1200) / s.mass, sp * 0.35), jx = (-vx / sp) * take * s.mass, jz = (-vz / sp) * take * s.mass; c.push(jx, 0, jz, rx * 0.35, 0, rz * 0.35);
        race.emit({ t: "smash", car: c.id, id: o.id, vx, vz, x: hitX, z: hitZ, sp }); if (take > 1.2) dmg(race, c, take, rx, 0, rz, hitNx, 0, hitNz, -1);
        if (o.p.boom) blast(race, o, c.id); continue;
      }
      c.x += hitNx * hitDeep; c.z += hitNz * hitDeep; const ry = -s.ride * 0.25, dv = bounce(c, hitNx, hitNz, rx, ry, rz, 0.18, 0.3); if (dv > 0) dmg(race, c, dv, rx, ry, rz, hitNx, 0, hitNz, -1);
    }
  }
}
/** A gas bottle goes off: throws the cars around it and sets off the bottles next to it. */
function blast(race, o, by) {
  race.emit({ t: "boom", car: by, x: o.x, y: o.y, z: o.z });
  for (const c of race.cars) { const dx = c.x - o.x, dz = c.z - o.z, d = hyp(dx, dz); if (d > 9 || Math.abs(c.y - o.y) > 6) continue; const k = 1 - d / 9, nx = d > 0.1 ? dx / d : 0, nz = d > 0.1 ? dz / d : 0; c.vx += nx * k * 5; c.vz += nz * k * 5; c.vy += k * 5.5; c.wx += nz * k * 1.6; c.wz -= nx * k * 1.6; if (k > 0.25) dmg(race, c, k * (c.id === by ? 5 : 8), -nx, 0, -nz, nx, 0, nz, c.id === by ? -1 : by); }
  const c0 = cellOf(o.x, o.z); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of race.w.grid.get(c0 + a + b * ROW) ?? []) if (q.p.boom && !race.broken[q.id] && (q.x - o.x) ** 2 + (q.z - o.z) ** 2 < 30) { race.broken[q.id] = 1; race.cars[by].broke++; race.emit({ t: "smash", car: by, id: q.id, vx: 0, vz: 0, x: q.x, z: q.z, sp: 0 }); blast(race, q, by); }
}
// Results of the two overlap tests: the way out for the first body, how deep, and the point of contact.
let hitNx = 0, hitNz = 0, hitDeep = 0, hitX = 0, hitZ = 0;
function disc(x, z, dx, dz, fx, fz, hw, hl, r) {
  const u = dx * fz - dz * fx, v = dx * fx + dz * fz, cu = clamp(u, -hw, hw), cv = clamp(v, -hl, hl), ou = cu - u, ov = cv - v, q = ou * ou + ov * ov; if (q > r * r) return false;
  let nu, nv, deep;
  if (q > 1e-8) { const l = Math.sqrt(q); nu = ou / l; nv = ov / l; deep = r - l; }
  else { const a = hw - Math.abs(u), b = hl - Math.abs(v); if (a < b) { nu = u > 0 ? -1 : 1; nv = 0; deep = a + r; } else { nu = 0; nv = v > 0 ? -1 : 1; deep = b + r; } }
  hitNx = nu * fz + nv * fx; hitNz = -nu * fx + nv * fz; hitDeep = deep; hitX = x + cu * fz + cv * fx; hitZ = z - cu * fx + cv * fz; return true;
}
function boxes(ax, az, afx, afz, aw, al, bx, bz, bfx, bfz, bw, bl) {
  const dx = ax - bx, dz = az - bz; let best = 1e9, nx = 0, nz = 0;
  for (let i = 0; i < 4; i++) {
    const ex = i === 0 ? afx : i === 1 ? afz : i === 2 ? bfx : bfz, ez = i === 0 ? afz : i === 1 ? -afx : i === 2 ? bfz : -bfx;
    const ra = Math.abs(ex * afx + ez * afz) * al + Math.abs(ex * afz - ez * afx) * aw, rb = Math.abs(ex * bfx + ez * bfz) * bl + Math.abs(ex * bfz - ez * bfx) * bw, d = dx * ex + dz * ez, o = ra + rb - Math.abs(d);
    if (o <= 0) return false; if (o < best) { best = o; const s = d < 0 ? -1 : 1; nx = ex * s; nz = ez * s; }
  }
  // Contact: the middle of the corners that are inside the other box, else the corner that sticks out the most.
  let sx = 0, sz = 0, k = 0, far = 1e9, px = 0, pz = 0;
  for (let i = 0; i < 4; i++) {
    const u = i & 1 ? 1 : -1, v = i & 2 ? 1 : -1; let x = ax + afz * aw * u + afx * al * v, z = az - afx * aw * u + afz * al * v; let ox = x - bx, oz = z - bz;
    if (Math.abs(ox * bfz - oz * bfx) <= bw + 0.02 && Math.abs(ox * bfx + oz * bfz) <= bl + 0.02) { sx += x; sz += z; k++; }
    const reach = ox * nx + oz * nz; if (reach < far) { far = reach; px = x; pz = z; }
    x = bx + bfz * bw * u + bfx * bl * v; z = bz - bfx * bw * u + bfz * bl * v; ox = x - ax; oz = z - az;
    if (Math.abs(ox * afz - oz * afx) <= aw + 0.02 && Math.abs(ox * afx + oz * afz) <= al + 0.02) { sx += x; sz += z; k++; }
  }
  hitNx = nx; hitNz = nz; hitDeep = best; hitX = k ? sx / k : px; hitZ = k ? sz / k : pz; return true;
}
function bump(race, a, b) {
  const fa = hyp(a.fx, a.fz), fb = hyp(b.fx, b.fz); if (fa < 0.2 || fb < 0.2) return; const sa = a.spec, sb = b.spec;
  if (!boxes(a.x + a.fx * sa.mid, a.z + a.fz * sa.mid, a.fx / fa, a.fz / fa, sa.wide / 2, sa.len / 2, b.x + b.fx * sb.mid, b.z + b.fz * sb.mid, b.fx / fb, b.fz / fb, sb.wide / 2, sb.len / 2)) return;
  const im = 1 / sa.mass + 1 / sb.mass, pa = 1 / sa.mass / im; a.x += hitNx * hitDeep * pa; a.z += hitNz * hitDeep * pa; b.x -= hitNx * hitDeep * (1 - pa); b.z -= hitNz * hitDeep * (1 - pa);
  const hy = (a.y + b.y) / 2 - 0.12, nx = hitNx, nz = hitNz, ax = hitX - a.x, ay = hy - a.y, az = hitZ - a.z, bx = hitX - b.x, by = hy - b.y, bz = hitZ - b.z;
  const rx = a.vx + a.wy * az - a.wz * ay - (b.vx + b.wy * bz - b.wz * by), ry = a.vy + a.wz * ax - a.wx * az - (b.vy + b.wz * bx - b.wx * bz), rz = a.vz + a.wx * ay - a.wy * ax - (b.vz + b.wx * by - b.wy * bx), vn = rx * nx + rz * nz; if (vn >= 0) return;
  const j = (-1.32 * vn) / (a.give(nx, 0, nz, ax, ay, az) + b.give(nx, 0, nz, bx, by, bz)), aHits = -(a.vx * nx + a.vz * nz), bHits = b.vx * nx + b.vz * nz;
  // Whoever does the ramming loses less speed and hits harder: it is a game about ramming.
  const ka = aHits > bHits ? 0.78 : 1.16, kb = aHits > bHits ? 1.16 : 0.78; a.push(nx * j * ka, 0, nz * j * ka, ax, ay, az); b.push(-nx * j * kb, 0, -nz * j * kb, bx, by, bz);
  let tx = rx - vn * nx, ty = ry, tz = rz - vn * nz; const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (tl > 0.05) { tx /= tl; ty /= tl; tz /= tl; const jt = Math.min(0.22 * j, tl / (a.give(tx, ty, tz, ax, ay, az) + b.give(tx, ty, tz, bx, by, bz))); a.push(-tx * jt, 0, -tz * jt, ax, ay, az); b.push(tx * jt, 0, tz * jt, bx, by, bz); }
  const da = (j * ka) / sa.mass, db = (j * kb) / sb.mass; a.lastBy = b.id; b.lastBy = a.id;
  if (da > 0.6 || db > 0.6) { const w = aHits > bHits ? a : b, l = w === a ? db : da; w.nitro = Math.min(1, w.nitro + Math.min(0.3, l * 0.03) * w.spec.nitroGain); w.smash += Math.min(20, l * 2); }
  dmg(race, a, aHits > bHits ? da * 0.75 : da, ax, ay, az, nx, 0, nz, b.id); dmg(race, b, aHits > bHits ? db : db * 0.75, bx, by, bz, -nx, 0, -nz, a.id);
}

/** One small step of one car. */
function drive(race, c, go) {
  const s = c.spec, w = race.w, m = s.mass, keys = c.out || c.wrecked ? HAND : c.keys; c.axes();
  c.pvx = c.vx; c.pvy = c.vy; c.pvz = c.vz; c.speed0 = Math.sqrt(c.vx * c.vx + c.vy * c.vy + c.vz * c.vz);
  const vf = c.vx * c.fx + c.vy * c.fy + c.vz * c.fz, vl = c.vx * c.lx + c.vy * c.ly + c.vz * c.lz, sp = Math.abs(vf);
  const gas = keys & GAS && !(keys & BRAKE) ? 1 : 0, back = keys & BRAKE && vf < 1.2, brake = keys & BRAKE && !back ? 1 : 0, hand = keys & HAND ? 1 : 0;

  // Steering: as much lock as the front tyres can use at this speed, and the wheels lean into a slide by themselves.
  const mu = s.grip * w.bio.grip, lock = Math.min(0.56, (s.base * mu * G) / Math.max(sp * sp, 1) + SLIP_Y * 1.02);
  const drift = sp > 4 && vf > 0 ? datan((vl + c.wy * c.wheels[0].z * 0.8) / vf) : 0, want = clamp((c.inSteer ?? 0) * lock + drift * s.help, -0.62, 0.62), rate = (s.quick + 1.6 / (1 + sp * 0.05)) * DT;
  c.steer += clamp(want - c.steer, -rate, rate); const cs = dcos(c.steer), sn = dsin(c.steer);

  // Engine and gearbox.
  const drv = s.awd, avg = (c.wheels[0].spin + c.wheels[1].spin) * 0.5 * drv + (c.wheels[2].spin + c.wheels[3].spin) * 0.5 * (1 - drv), g = back ? -1 : c.gear < 0 ? 1 : c.gear;
  if (back) c.gear = -1; else if (c.gear < 0) c.gear = 1;
  const ratio = (g < 0 ? -s.gears[0] : s.gears[g - 1]) * s.final, toRpm = 9.5493 / s.redline;
  let rpm = Math.abs(avg * ratio) * toRpm; if (g <= 1) rpm = Math.max(rpm, (gas || back ? 0.42 : 0.13)); c.rpm += (Math.max(rpm, 0.12) - c.rpm) * 0.2;
  if (c.shift > 0) c.shift -= DT;
  else if (g > 0 && go) { const real = Math.abs(vf / s.radius) * s.final * toRpm; if (real * s.gears[g - 1] > 0.95 && g < s.gears.length) { c.gear = g + 1; c.shift = s.shift; race.emit({ t: "gear", car: c.id, up: true }); } else if (g > 1 && real * s.gears[g - 2] < 0.7) { c.gear = g - 1; c.shift = s.shift * 0.5; race.emit({ t: "gear", car: c.id }); } }
  c.burn = !!(keys & NITRO) && c.nitro > 0 && go && !back; if (c.burn) c.nitro = Math.max(0, c.nitro - DT / s.nitroTime);
  const hurt = 0.72 + 0.28 * Math.min(1, c.health / 60), pull = (gas || back) && c.shift <= 0 && go ? s.torque * torqueAt(rpm) * ratio * 0.9 * hurt * c.boost * (back ? 0.55 : 1) : 0, coast = !gas && !back && g > 0 ? -s.torque * 0.09 * ratio * Math.min(1, avg / 8) : 0;

  let fx = 0, fy = -m * G, fz = 0, tx = 0, ty = 0, tz = 0, touching = 0, road = 0; // force and turning moment
  const W = c.wheels;
  for (const q of W) { // suspension first: how hard every wheel stands
    const ox = c.lx * q.x + c.fx * q.z, oy = c.ly * q.x + c.fy * q.z, oz = c.lz * q.x + c.fz * q.z, up = Math.max(c.uy, 0.25), px = c.x + ox - c.ux * s.ride, pz = c.z + oz - c.uz * s.ride; ground(w, px, pz, g0);
    const bottom = c.y + oy - c.uy * s.ride, cc = clamp((g0.h - bottom) / up + s.sag, -0.2, s.sag + s.travel + 0.16), before = q.c; q.gh = g0.h;
    q.on = cc > 0 && c.uy > 0.2; q.c = cc; q.d = g0.d; q.nx = g0.nx; q.ny = g0.ny; q.nz = g0.nz; q.ox = ox - c.ux * s.ride; q.oy = oy - c.uy * s.ride; q.oz = oz - c.uz * s.ride; q.load = 0;
    if (q.on) { let f = c.k * cc + c.c * ((cc - Math.max(before, 0)) / DT); const deep = cc - s.sag - s.travel; if (deep > 0) f += c.k * 9 * deep; q.load = clamp(f, 0, m * G * 3.2); }
  }
  for (let i = 0; i < 4; i += 2) { const a = W[i], b = W[i + 1], f = clamp((a.c - b.c) * c.k * s.roll, -b.load, a.load + b.load); if (a.on && b.on) { a.load = Math.max(0, a.load + f); b.load = Math.max(0, b.load - f); } }
  for (let i = 0; i < 4; i++) {
    const q = W[i], share = q.front ? drv : 1 - drv, twin = W[i ^ 1]; q.turn = q.front ? c.steer : 0;
    let drvT = (pull + coast) * share * 0.5; if (share > 0) drvT -= (q.spin - twin.spin) * s.lock * share;
    const inertia = 1.3 + (share > 0 && c.shift <= 0 ? 0.11 * ratio * ratio * share * 0.5 : 0);
    let stop = brake * s.brake * (q.front ? 0.6 : 0.4) * s.radius * 0.5; if (hand && !q.front) stop = m * G * 0.6 * s.radius;
    if (!q.on) { q.spin += (drvT / inertia) * DT; const e = (stop / inertia) * DT; q.spin = Math.abs(q.spin) <= e ? 0 : q.spin - Math.sign(q.spin) * e; q.spin = clamp(q.spin, -60, 330); q.slide = 0; q.slip = 0; continue; }
    touching++; const N = q.load, on = Math.abs(q.d) < w.hw + 0.4; if (on) road++;
    // the wheel's own directions on the slope
    let ax = c.fx, ay = c.fy, az = c.fz; if (q.front) { ax = c.fx * cs + c.lx * sn; ay = c.fy * cs + c.ly * sn; az = c.fz * cs + c.lz * sn; }
    const an = ax * q.nx + ay * q.ny + az * q.nz; ax -= q.nx * an; ay -= q.ny * an; az -= q.nz * an; const al = 1 / Math.sqrt(ax * ax + ay * ay + az * az); ax *= al; ay *= al; az *= al;
    const bx = q.ny * az - q.nz * ay, by = q.nz * ax - q.nx * az, bz = q.nx * ay - q.ny * ax; // to the left
    const vx = c.vx + c.wy * q.oz - c.wz * q.oy, vy = c.vy + c.wz * q.ox - c.wx * q.oz, vz = c.vz + c.wx * q.oy - c.wy * q.ox, along = vx * ax + vy * ay + vz * az, side = vx * bx + vy * by + vz * bz;
    const surf = on ? 1 : w.bio.off + s.dirt, grip = mu * surf * (q.front ? 1 : s.rear) * (1 - 0.06 * (N / (m * G * 0.25) - 1)) * N, den = Math.max(Math.abs(along), 4), pSide = SLIP_Y * (on ? 1 : 1.5), pLong = SLIP_X * (on ? 1 : 1.6), sy = side / den / pSide;
    let sx = (q.spin * s.radius - along) / den / pLong;
    if (s.tc && drvT * sx > 0 && !hand) drvT *= clamp(1.35 - Math.abs(sx) * 0.55 * s.tc, 0.12, 1);
    if (brake && sx < -1.1) stop *= 0.35; // anti-lock
    let S = Math.sqrt(sx * sx + sy * sy), k = curve(S) * grip; const slope = (k / pLong / den) * s.radius, heavy = inertia + DT * s.radius * slope;
    q.spin += (DT * (drvT - k * sx * s.radius)) / heavy; const e = (stop * DT) / heavy; q.spin = Math.abs(q.spin) <= e ? 0 : q.spin - Math.sign(q.spin) * e;
    sx = (q.spin * s.radius - along) / den / pLong; S = Math.sqrt(sx * sx + sy * sy); k = curve(S) * grip;
    const F = k * sx - N * (on ? 0.012 : 0.03 + 0.02 * Math.min(1, sp / 25)) * clamp(along, -1, 1), Fs = -k * sy; q.slip = S; q.slide = Math.max(0, S - 1.15) * Math.min(1, (Math.abs(along - q.spin * s.radius) + Math.abs(side)) / 5); q.long = along;
    const X = q.nx * N + ax * F + bx * Fs, Y = q.ny * N + ay * F + by * Fs, Z = q.nz * N + az * F + bz * Fs; fx += X; fy += Y; fz += Z;
    // Sideways forces act a little above the road, so that cars lean but do not trip over their own tyres.
    const lift = s.ride * s.trip, ex = q.ox + c.ux * lift, ey = q.oy + c.uy * lift, ez = q.oz + c.uz * lift; tx += ey * Z - ez * Y; ty += ez * X - ex * Z; tz += ex * Y - ey * X;
  }
  c.road = road; c.touch = touching; if (!touching && w.def.gravity) fy += m * G * (1 - w.def.gravity);
  // Air: drag, pressing down, nitro.
  const v = c.speed0, drag = -s.drag * v; fx += drag * c.vx; fy += drag * c.vy * 0.5; fz += drag * c.vz; if (touching) { const d = s.down * v * v; fx -= c.ux * d; fy -= c.uy * d; fz -= c.uz * d; }
  if (c.burn) { const f = s.nitroF * (touching ? 1 : 0.45); fx += c.fx * f; fy += c.fy * f; fz += c.fz * f; }
  // Help for thumbs: the car turns about as fast as the front wheels ask, unless the handbrake is on.
  if (touching > 2 && sp > 5) {
    const lim = (mu * G) / sp, ask = clamp((vf * (cs > 0.1 ? sn / cs : 0)) / s.base, -lim, lim), slip = vf > 0 ? datan(vl / vf) : 0, over = slip > 0.14 ? slip - 0.14 : slip < -0.14 ? slip + 0.14 : 0; // sliding: turn the nose to where the car is going
    ty += (ask + clamp(over * 3.4, -1.1, 1.1) - c.wy) * s.esp * (hand ? 0.12 : 1) * m * 1.8;
  }
  if (touching < 2) { // in the air the player can turn a little, and the car tries to land on its wheels
    c.air += DT; const lv = c.uy > 0 ? 1 : 0.4; tx += c.uz * -m * 1.6 * lv; tz += c.ux * m * 1.6 * lv; ty += (c.inSteer ?? 0) * m * 0.7;
  } else { if (c.air > 0.7) { c.fly += c.air; race.emit({ t: "land", car: c.id, air: c.air }); c.nitro = Math.min(1, c.nitro + c.air * 0.07 * s.nitroGain); } c.air = 0; }
  c.vx += (fx / m) * DT; c.vy += (fy / m) * DT; c.vz += (fz / m) * DT; c.spin(tx * DT, ty * DT, tz * DT);
  const calm = touching ? 0.9965 : 0.9985; c.wx *= calm; c.wz *= calm; c.wy *= touching ? 0.997 : 0.999;
  const wl = Math.sqrt(c.wx * c.wx + c.wy * c.wy + c.wz * c.wz); if (wl > 11) { const k = 11 / wl; c.wx *= k; c.wy *= k; c.wz *= k; }
  body(race, c);
  c.x += c.vx * DT; c.y += c.vy * DT; c.z += c.vz * DT;
  const h = DT * 0.5, { qx, qy, qz, qw, wx, wy, wz } = c; c.qx += h * (wx * qw + wy * qz - wz * qy); c.qy += h * (wy * qw + wz * qx - wx * qz); c.qz += h * (wz * qw + wx * qy - wy * qx); c.qw += h * (-wx * qx - wy * qy - wz * qz);
  const l = 1 / Math.sqrt(c.qx * c.qx + c.qy * c.qy + c.qz * c.qz + c.qw * c.qw); c.qx *= l; c.qy *= l; c.qz *= l; c.qw *= l;
}
/** Tyre force per unit of slip: rises to the peak at 1, then falls off gently, so slides can be held. */
const curve = (S) => (S < 1 ? 2 / (1 + S * S) : Math.max(2 / (1 + S * S), 0.8 / S)) * 1;

/** The bodywork against the ground: corners of the box, for rolls and hard landings. */
function body(race, c) {
  const s = c.spec, w = race.w, hx = s.wide * 0.46, hz = s.len * 0.47, lo = -s.ride + s.radius * 0.75, hi = s.tall - s.ride;
  if (c.uy > 0.9 && c.touch > 2) return;
  for (let i = 0; i < 8; i++) {
    const a = i & 1 ? hx : -hx, top = i & 4, b = top ? hi : lo, d = (i & 2 ? hz : -hz) * (top ? 0.45 : 1) + s.mid, k = top ? 0.78 : 1, rx = c.lx * a * k + c.ux * b + c.fx * d, ry = c.ly * a * k + c.uy * b + c.fy * d, rz = c.lz * a * k + c.uz * b + c.fz * d; ground(w, c.x + rx, c.z + rz, g0);
    const deep = g0.h - (c.y + ry); if (deep <= 0) continue;
    const vx = c.vx + c.wy * rz - c.wz * ry, vy = c.vy + c.wz * rx - c.wx * rz, vz = c.vz + c.wx * ry - c.wy * rx, vn = vx * g0.nx + vy * g0.ny + vz * g0.nz, inv = c.give(g0.nx, g0.ny, g0.nz, rx, ry, rz);
    const j = Math.max(0, (-vn * (vn < -2 ? 1.18 : 1) + Math.min(deep * 9, 1.6)) / inv) * 0.6; if (j <= 0) continue; c.push(g0.nx * j, g0.ny * j, g0.nz * j, rx, ry, rz);
    let tx = vx - vn * g0.nx, ty = vy - vn * g0.ny, tz = vz - vn * g0.nz; const tl = Math.sqrt(tx * tx + ty * ty + tz * tz); if (tl > 0.05) { tx /= tl; ty /= tl; tz /= tl; const jt = Math.min(0.42 * j, (tl / c.give(tx, ty, tz, rx, ry, rz)) * 0.5); c.push(-tx * jt, -ty * jt, -tz * jt, rx, ry, rz); }
    const dv = j / s.mass; if (dv > 1.4) dmg(race, c, dv, rx, ry, rz, g0.nx, g0.ny, g0.nz, -1); else if (tl > 3) race.emit({ t: "scrape", car: c.id, x: c.x + rx, y: g0.h, z: c.z + rz });
  }
}

// ---------- rivals ----------
/** The quickest way round: the line that bends the least between the edges of the road. */
function racingLine(w) {
  const { road, hw } = w, n = road.n, o = new Float64Array(n), lim = hw - 1.7, X = new Float64Array(n), Z = new Float64Array(n);
  const put = (i) => { X[i] = road.xs[i] + road.tz[i] * o[i]; Z[i] = road.zs[i] - road.tx[i] * o[i]; }; for (let i = 0; i < n; i++) put(i);
  for (const g of [24, 16, 10, 6, 4, 2]) for (let k = 0; k < 14; k++) for (let i = 0; i < n; i++) { const a = (i + n - g) % n, b = (i + g) % n, mx = (X[a] + X[b]) / 2 - road.xs[i], mz = (Z[a] + Z[b]) / 2 - road.zs[i]; o[i] = clamp(lerp(o[i], mx * road.tz[i] - mz * road.tx[i], 0.6), -lim, lim); put(i); }
  const k = new Float64Array(n); for (let i = 0; i < n; i++) { const g = 5, a = (i + n - g) % n, b = (i + g) % n, ax = X[i] - X[a], az = Z[i] - Z[a], bx = X[b] - X[i], bz = Z[b] - Z[i], la = hyp(ax, az), lb = hyp(bx, bz); k[i] = Math.abs((az * bx - ax * bz) / (la * lb * 0.5 * (la + lb))); }
  road.line = o; road.lineK = k;
}
/** How fast each point of the road can be taken. */
export function speeds(w, spec, skill) {
  const { road } = w, n = road.n, v = new Float64Array(n), a = spec.grip * w.bio.grip * G * 0.86 * skill, br = a * 0.8;
  for (let i = 0; i < n; i++) v[i] = Math.min(95, Math.sqrt(a / Math.max(road.lineK[i], 1e-4)));
  for (let q = 0; q < 2; q++) for (let i = n - 1; i >= 0; i--) { const j = (i + 1) % n; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * br * road.ds)); }
  return v;
}
function think(race, c) {
  const { road, hw } = race.w, n = road.n, ai = c.ai ?? (c.ai2 ??= { skill: 0.6, wild: 0, off: 0, want: 0, next: 0, jitter: 0 }), v = c.vx * c.fx + c.vz * c.fz; if (!c.plan) c.plan = speeds(race.w, c.spec, 0.6);
  if (race.tick > ai.next) { ai.next = race.tick + 60 + race.R.int(160); ai.want = race.R.range(-1, 1) * 2.4 * (1 - ai.skill * 0.6); }
  // Around the others, or into them.
  let dodge = 0, ram = 0, slow = 1; const me = race.cars[0];
  for (const o of race.cars) {
    if (o === c || o.wrecked && o.speed < 0.1 && false) continue; const dx = o.x - c.x, dz = o.z - c.z, f = dx * c.fx + dz * c.fz, l = dx * c.lx + dz * c.lz; if (Math.abs(f) > 26 || Math.abs(l) > 7) continue;
    const vs = v - (o.vx * c.fx + o.vz * c.fz);
    if (f > 3 && f < 6 + Math.max(0, vs) * 1.6 && Math.abs(l) < 2.6) { dodge += (l > 0 ? -1 : 1) * (2.9 - Math.abs(l)); if (f < 7 && vs > 3) slow = 0; }
    else if (Math.abs(f) < 4.4 && Math.abs(l) < 3.8) { if (ai.wild > 0.25 && (race.tick + c.id * 97) % 420 < 200 * ai.wild) ram += Math.sign(l) * 2.2; else dodge -= Math.sign(l) * (3.9 - Math.abs(l)) * 0.5; }
  }
  ai.off += clamp(dodge + ram - ai.off, -0.09, 0.09);
  const ahead = Math.round((5 + Math.max(v, 0) * 0.42) / road.ds), j = (c.at + ahead) % n, lim = hw - 1.3, off = clamp(road.line[j] + ai.want + ai.off, -lim, lim), dx = road.xs[j] + road.tz[j] * off - c.x, dz = road.zs[j] - road.tx[j] * off - c.z, f = dx * c.fx + dz * c.fz, l = dx * c.lx + dz * c.lz;
  const ang = f > 0.5 ? datan(l / f) : l > 0 ? 1.4 : -1.4, sp2 = Math.max(v * v, 1), lock = Math.min(0.56, (c.spec.base * c.spec.grip * race.w.bio.grip * G) / sp2 + SLIP_Y * 1.02); c.inSteer = clamp((ang * 1.5) / Math.max(lock, 0.12), -1, 1);
  const vmax = c.plan[(c.at + Math.round(Math.max(v, 0) * 0.12)) % n] * (c.done ? 0.55 : 1) * (c.ease ?? 1); let keys = 0;
  if (v < vmax && slow) keys |= GAS; else if (v > vmax * 1.04 || !slow) keys |= BRAKE;
  if (v > 14 && c.nitro > 0.3 && road.lineK[j] < 1 / 260 && ai.skill > 0.5 && v < vmax * 0.9 && (race.tick >> 7) % 3 === c.id % 3) keys |= NITRO;
  if (Math.abs(ang) > 1 && v < 6) { keys = c.stuck > 40 ? BRAKE : GAS; if (c.stuck > 40) c.inSteer *= -1; }
  c.keys = keys;
  // The race stays close: those far ahead of the player ease off, those far behind push harder. Everyone has a place of his own to
  // hang around, so an ordinary drive ends in the middle and nitro and ramming decide the rest.
  if (!me.ai && !c.done) { const gap = (c.prog - me.prog) * road.ds + ((c.id * 5) % 7) * 26 - 40; c.boost = 1 - clamp(gap / 700, -0.14, 0.2); c.ease = 1 - clamp(gap / 420, 0, 0.26) * (1.25 - 0.5 * ai.skill); }
}

// ---------- recording ----------
/** Inputs as runs of equal ones: [steer, keys, ticks]. */
export class Tape {
  constructor(runs = []) { this.runs = runs; this.i = 0; this.k = 0; }
  add(steer, keys) { const l = this.runs.at(-1); if (l && l[0] === steer && l[1] === keys) l[2]++; else this.runs.push([steer, keys, 1]); }
  next() { const r = this.runs[this.i]; if (!r) return null; if (++this.k >= r[2]) { this.i++; this.k = 0; } return r; }
}
/** A few numbers that differ as soon as anything in the race did. */
export const print = (race) => race.cars.map((c) => [c.x, c.y, c.z, c.health, c.done].join(",")).join("|");
