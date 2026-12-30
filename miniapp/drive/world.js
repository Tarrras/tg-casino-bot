// The land of a map as numbers: heights, the road, everything one can hit. No graphics here, because the server builds
// the same land to replay a race. Only dmath functions, so that every device gets the same one.
import { clamp, dcos, dsin, fbm, hyp, lerp, noise2, rng, smooth, TAU } from "./dmath.js";
import { BIOMES } from "./maps.js";
import { PLACES, PROPS } from "./places.js";
import { TRACKS } from "./tracks.js";
export { PROPS };

export const CELL = 4, N = 513, HALF = ((N - 1) * CELL) / 2; // 2 x 2 km
export const STEP = 2; // metres between two points of the road

// ---------- the road ----------
/** The road along the corners of the map (tracks.js): straights between them, an arc at each, everything to the wanted length. */
function layRoad(def) {
  const p = TRACKS[def.id].split(" ").map((t) => t.split(",").map(Number)), k = p.length, len = (def.length[0] + def.length[1]) / 2; let scale = 10, raw = [], total = 0;
  for (let pass = 0; pass < 4; pass++) {
    raw = [];
    const cut = p.map(([x, z, r], i) => { // how far from the corner its arc begins
      const a = p[(i + k - 1) % k], b = p[(i + 1) % k], la = hyp(a[0] - x, a[1] - z), lb = hyp(b[0] - x, b[1] - z), ux = (a[0] - x) / la, uz = (a[1] - z) / la, vx = (b[0] - x) / lb, vz = (b[1] - z) / lb, c = clamp(ux * vx + uz * vz, -0.9999, 0.9999), half = Math.sqrt((1 - c) / (1 + c)); // the tangent of half the angle between the straights
      return { x: x * scale, z: z * scale, ux, uz, vx, vz, half, la: la * scale, lb: lb * scale, t: (r ?? 18 + 10 * half) / half };
    });
    cut.forEach((q, i) => { const o = cut[(i + k - 1) % k], u = cut[(i + 1) % k]; q.k = Math.min(1, (q.la * 0.98) / (q.t + o.t), (q.lb * 0.98) / (q.t + u.t)); });
    for (const q of cut) {
      const t = q.t * q.k, ax = q.x + q.ux * t, az = q.z + q.uz * t, bx = q.x + q.vx * t, bz = q.z + q.vz * t; if (raw.length) line(raw, ax, az); else raw.push([ax, az]);
      const w = 1 / Math.sqrt(1 + 1 / (q.half * q.half)); // an arc of a circle as a rational curve
      for (let j = 1; j <= 16; j++) { const f = j / 16, g = 1 - f, m = 2 * f * g * w, d = g * g + m + f * f; raw.push([(g * g * ax + m * q.x + f * f * bx) / d, (g * g * az + m * q.z + f * f * bz) / d]); }
    }
    line(raw, raw[0][0], raw[0][1]); raw.pop(); total = 0; for (let i = 0; i < raw.length; i++) { const q = raw[(i + 1) % raw.length]; total += hyp(q[0] - raw[i][0], q[1] - raw[i][1]); } if (pass < 3) scale *= len / total;
  }
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const [x, z] of raw) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, z); d = Math.max(d, z); }
  const n = Math.round(total / STEP), ds = total / n, xs = new Float64Array(n), zs = new Float64Array(n), mx = (a + b) / 2, mz = (c + d) / 2;
  for (let j = 0, i = 0, acc = 0; j < n; j++) { const want = j * ds; for (;;) { const q = raw[i], e = raw[(i + 1) % raw.length], s = hyp(e[0] - q[0], e[1] - q[1]); if (acc + s >= want || i === raw.length - 1) { const t = s ? (want - acc) / s : 0; xs[j] = lerp(q[0], e[0], t) - mx; zs[j] = lerp(q[1], e[1], t) - mz; break; } acc += s; i++; } }
  // Country roads swing a little even where they are straight; streets do not.
  if (def.sway ?? 1) { const X = xs.slice(), Z = zs.slice(), q = Math.round(total / 190); for (let i = 0; i < n; i++) { const a = (i + n - 3) % n, b = (i + 3) % n, dx = X[b] - X[a], dz = Z[b] - Z[a], l = hyp(dx, dz), o = 4.5 * (def.sway ?? 1) * dsin((i / n) * TAU * q + def.seed); xs[i] += (dz / l) * o; zs[i] -= (dx / l) * o; } }
  ease(xs, zs, n); return { n, ds: even(xs, zs, n), xs, zs };
}
const line = (raw, x, z) => { const [a, b] = raw.at(-1), l = hyp(x - a, z - b), m = Math.max(1, Math.round(l / 6)); for (let j = 1; j <= m; j++) raw.push([lerp(a, x, j / m), lerp(b, z, j / m)]); };
/** Lets every bend begin and end gently. */
function ease(xs, zs, n) { for (let k = 0; k < 5; k++) for (const g of [3, 1]) { const x = xs.slice(), z = zs.slice(); for (let i = 0; i < n; i++) { const a = (i + n - g) % n, b = (i + g) % n; xs[i] = x[i] * 0.5 + (x[a] + x[b]) * 0.25; zs[i] = z[i] * 0.5 + (z[a] + z[b]) * 0.25; } } }
/** Spreads the points evenly along the line again; returns the step. */
function even(xs, zs, n) {
  const x = xs.slice(), z = zs.slice(), d = new Float64Array(n + 1); for (let i = 0; i < n; i++) { const j = (i + 1) % n; d[i + 1] = d[i] + hyp(x[j] - x[i], z[j] - z[i]); }
  const ds = d[n] / n; for (let i = 0, q = 0; i < n; i++) { const want = i * ds; while (q < n - 1 && d[q + 1] < want) q++; const t = (want - d[q]) / (d[q + 1] - d[q]), j = (q + 1) % n; xs[i] = lerp(x[q], x[j], t); zs[i] = lerp(z[q], z[j], t); } return ds;
}
/** Curvature over a few metres: 1/radius, + turns left (towards +x when driving to +z). */
function bend(xs, zs, n, j) {
  const g = 4, a = (j + n - g) % n, b = (j + g) % n, ax = xs[j] - xs[a], az = zs[j] - zs[a], bx = xs[b] - xs[j], bz = zs[b] - zs[j], la = hyp(ax, az), lb = hyp(bx, bz);
  return (az * bx - ax * bz) / (la * lb * 0.5 * (la + lb));
}

// ---------- the land ----------
export function buildWorld(def) {
  const bio = { ...BIOMES[def.biome], ...def.tune }, R = rng(def.seed * 7919 + 13), road = layRoad(def), n = road.n, S = def.seed;
  const rawH = (x, z) => {
    const w = bio.wave, big = fbm(x / w, z / w, S, 3), edge = smooth(HALF * 0.72, HALF, Math.max(Math.abs(x), Math.abs(z)));
    return bio.hills * big + bio.rough * 1.6 * noise2(x / 46, z / 46, S + 91) + edge * edge * bio.hills * 1.4 * (bio.sea === undefined ? 1 : -0.6);
  };
  // The road follows the land, only much smoother, then gets its own bumps and jumps.
  let h = new Float64Array(n); for (let i = 0; i < n; i++) h[i] = rawH(road.xs[i], road.zs[i]);
  for (const g of [40, 24, 12, 6, 3]) { const p = new Float64Array(n * 2 + 1); for (let i = 0; i < n * 2; i++) p[i + 1] = p[i] + h[i % n]; const q = new Float64Array(n); for (let i = 0; i < n; i++) { const a = i - g + n, b = i + g + 1 + n; q[i] = ((b <= 2 * n ? p[b] : p[2 * n] + p[b - 2 * n]) - p[a]) / (2 * g + 1); } h = q; }
  if (bio.sea !== undefined) for (let i = 0; i < n; i++) h[i] = Math.max(h[i], bio.sea + 2.6);
  // Where the road crosses itself, both ways lie on one flat place.
  road.cross = []; for (let i = 0; i < n; i++) for (let j = i + 60; j < n - (i < 60 ? 60 - i : 0); j++) { const q = (road.xs[i] - road.xs[j]) ** 2 + (road.zs[i] - road.zs[j]) ** 2; if (q < 9) { const c = road.cross.find((o) => Math.abs(o[0] - i) < 20); if (!c) road.cross.push([i, j, q]); else if (q < c[2]) { c[0] = i; c[1] = j; c[2] = q; } } }
  for (const [a, b] of road.cross) { const y = (h[a] + h[b]) / 2; for (const c of [a, b]) for (let j = -60; j <= 60; j++) { const i = (c + j + n) % n; h[i] = lerp(y, h[i], smooth(12, 60, Math.abs(j))); } }
  const near = (i, m) => road.cross.some((c) => [c[0], c[1]].some((q) => Math.min((i - q + n) % n, (q - i + n) % n) < m));
  road.near = near; road.k = new Float64Array(n); road.tx = new Float64Array(n); road.tz = new Float64Array(n); road.bank = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = (i + 1) % n, dx = road.xs[b] - road.xs[a], dz = road.zs[b] - road.zs[a], l = hyp(dx, dz);
    road.tx[i] = dx / l; road.tz[i] = dz / l; road.k[i] = bend(road.xs, road.zs, n, i);
  }
  for (let i = 0; i < n; i++) { let s = 0; for (let j = -9; j <= 9; j++) s += road.k[(i + j + n) % n]; road.bank[i] = clamp((s / 19) * 5, -0.09, 0.09); }
  // Start on the longest straight.
  let best = 0, at = 0; for (let i = 0; i < n; i += 5) { let j = 0; while (j < 200 && Math.abs(road.k[(i + j) % n]) < 1 / 150) j++; if (j > best) { best = j; at = i; } }
  road.start = (at + Math.min(60, Math.floor(best * 0.55))) % n;
  // Crests to fly over, on straight parts away from the start.
  const crest = new Float64Array(n); road.crests = [];
  for (let i = 0, last = -999; i < n; i += 7) {
    const away = Math.min((i - road.start + n) % n, (road.start - i + n) % n); let straight = true;
    for (let j = -14; j < 44 && straight; j += 4) if (Math.abs(road.k[(i + j + n) % n]) > 1 / 120) straight = false;
    if (straight && away > 70 && i - last > 130 && !near(i, 45) && R() < 0.75) { last = i; road.crests.push(i); const up = R.range(1.2, 2.2); for (let j = -16; j <= 12; j++) crest[(i + j + n) % n] += up * (j < 0 ? smooth(-16, 0, j) : 1 - smooth(0, 12, j)); }
  }
  road.h = new Float64Array(n); for (let i = 0; i < n; i++) road.h[i] = h[i] + crest[i] + 0.25;

  const H = new Float32Array(N * N), D = new Float32Array(N * N).fill(999), Q = new Float32Array(N * N); // height, metres left of the road's middle, metres along it
  const reach = 15, hw = def.width / 2;
  const dist2 = new Float32Array(N * N).fill(1e9), idx = new Int32Array(N * N).fill(-1);
  for (let i = 0; i < n; i++) {
    const cx = Math.round((road.xs[i] + HALF) / CELL), cz = Math.round((road.zs[i] + HALF) / CELL);
    for (let z = Math.max(0, cz - reach); z <= Math.min(N - 1, cz + reach); z++) for (let x = Math.max(0, cx - reach); x <= Math.min(N - 1, cx + reach); x++) {
      const dx = x * CELL - HALF - road.xs[i], dz = z * CELL - HALF - road.zs[i], q = dx * dx + dz * dz, c = z * N + x; if (q < dist2[c]) { dist2[c] = q; idx[c] = i; }
    }
  }
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const c = z * N + x, px = x * CELL - HALF, pz = z * CELL - HALF, i = idx[c]; let y = rawH(px, pz);
    if (i >= 0) {
      const dx = px - road.xs[i], dz = pz - road.zs[i], along = dx * road.tx[i] + dz * road.tz[i], d = dx * road.tz[i] - dz * road.tx[i], j = (i + (along >= 0 ? 1 : n - 1)) % n, t = Math.min(1, Math.abs(along) / road.ds);
      D[c] = d; Q[c] = i * road.ds + along;
      const flat = lerp(road.h[i], road.h[j], t) - clamp(d, -hw - 4, hw + 4) * lerp(road.bank[i], road.bank[j], t), k = smooth(hw + 9, hw + 48, Math.abs(d));
      y = lerp(flat - smooth(hw, hw + 5, Math.abs(d)) * 0.35, y, k);
    }
    H[c] = y;
  }
  const w = { def, bio, road, H, D, Q, hw, S, len: n * road.ds };
  w.props = placeProps(w, rng(def.seed * 104729 + 5)); index(w);
  return w;
}

export function heightAt(w, x, z) {
  const gx = clamp((x + HALF) / CELL, 0, N - 1.001), gz = clamp((z + HALF) / CELL, 0, N - 1.001), ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, c = iz * N + ix, H = w.H;
  return (H[c] * (1 - fx) + H[c + 1] * fx) * (1 - fz) + (H[c + N] * (1 - fx) + H[c + N + 1] * fx) * fz;
}
/** Height, slope and distance from the road at one point, written into o. */
export function ground(w, x, z, o) {
  const gx = clamp((x + HALF) / CELL, 0, N - 1.001), gz = clamp((z + HALF) / CELL, 0, N - 1.001), ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, c = iz * N + ix, H = w.H, D = w.D;
  const a = H[c], b = H[c + 1], e = H[c + N], f = H[c + N + 1], sx = ((b - a) * (1 - fz) + (f - e) * fz) / CELL, sz = ((e - a) * (1 - fx) + (f - b) * fx) / CELL, l = 1 / Math.sqrt(1 + sx * sx + sz * sz);
  o.h = (a * (1 - fx) + b * fx) * (1 - fz) + (e * (1 - fx) + f * fx) * fz; o.nx = -sx * l; o.ny = l; o.nz = -sz * l;
  o.d = (D[c] * (1 - fx) + D[c + 1] * fx) * (1 - fz) + (D[c + N] * (1 - fx) + D[c + N + 1] * fx) * fz;
  const ramps = w.ramps.get(Math.floor((x + HALF) / 32) * 64 + Math.floor((z + HALF) / 32));
  if (ramps) for (const r of ramps) {
    const dx = x - r.x, dz = z - r.z, u = dx * r.cos - dz * r.sin, v = dx * r.sin + dz * r.cos; // u across, v along
    if (Math.abs(u) < r.w && v > -r.l && v < r.l) { const t = (v + r.l) / (2 * r.l), y = r.y + r.up * t; if (y > o.h) { const s = r.up / (2 * r.l), q = 1 / Math.sqrt(1 + s * s); o.h = y; o.nx = -s * r.sin * q; o.ny = q; o.nz = -s * r.cos * q; o.ramp = r; } }
  }
  return o;
}

// ---------- things to hit ----------
/** The road is cut into the places of the map; the first one is around the start. */
function layPlaces(w) {
  const { road, def } = w, n = road.n, list = def.places ?? ["village"], step = n / list.length;
  w.zones = list.map((key, i) => ({ key, name: PLACES[key].name, from: Math.round(i * step - step * 0.3), to: Math.round((i + 1) * step - step * 0.3) })); // counted from the start line
  w.zoneAt = (i) => { const q = (i - road.start + n) % n; return w.zones.find((z) => (q >= z.from && q < z.to) || q - n >= z.from) ?? w.zones[0]; };
}
function choose(R, list) { let q = 0; for (const [, k] of list) q += k; q *= R(); for (const [t, k] of list) if ((q -= k) < 0) return t; return list[0][0]; }
function placeProps(w, R) {
  const { road, bio, hw } = w, n = road.n, out = [], ramps = (w.rampList = []), big = [], decor = (w.decor = []); layPlaces(w);
  const away = (i) => Math.min((i - road.start + n * 2) % n, (road.start - i + n * 2) % n), wrap = (i) => (Math.round(i) + n * 4) % n;
  const add = (type, i, d, turn = 0, extra) => {
    i = wrap(i); const x = road.xs[i] + road.tz[i] * d, z = road.zs[i] - road.tx[i] * d, p = PROPS[type];
    // On the inside of a bend something meant to stand beside the road may land on another part of it.
    const g = Math.abs(nearRoad(w, x, z)); if (g < Math.min(Math.abs(d), hw) - 0.6) return null; const y = heightAt(w, x, z); if (bio.sea !== undefined && y < bio.sea + 0.3) return null;
    const tx = road.tx[i], tz = road.tz[i], cs = dcos(turn), sn = dsin(turn), o = { type, x, z, y, sin: tx * cs + tz * sn, cos: tz * cs - tx * sn, p, id: out.length, s: 1, look: R.int(1000), ...extra }; if (type === "sapling") { o.kind = R.pick(bio.tree); o.turn = R() * TAU; }
    if (p.hard && type !== "block" && type !== "pillar" && type !== "rock") { const r = p.r ?? hyp(p.box[0], p.box[1]) * 0.86; if (g < hw + 2.5 + (p.r ?? Math.min(p.box[0], p.box[1]))) return null; for (const b of big) if ((b.x - x) ** 2 + (b.z - z) ** 2 < (b.reach + r) ** 2) return null; o.reach = r; big.push(o); }
    out.push(o); return o;
  };
  const face = (side) => (side > 0 ? -1.5708 : 1.5708), depth = (t) => PROPS[t].r ?? PROPS[t].box[1];
  // Ramps: beside the racing line, on straights.
  for (const pass of [0, 1]) for (let i = 0, last = -999; i < n && !(pass && ramps.length >= 4); i += 9) {
    let ok = i - last > (pass ? 90 : 130) && away(i) > (pass ? 45 : 60) && !road.near(i, 40) && !ramps.some((o) => Math.abs(o.i - i) < 90); for (let j = -8; j < 40 && ok; j += 4) if (Math.abs(road.k[(i + j + n) % n]) > 1 / 130) ok = false;
    for (const c of road.crests) if (Math.abs(c - i) < (pass ? 30 : 40)) ok = false;
    if (ok && (pass || R() < 0.8)) { last = i; const big = R() < 0.35, l = big ? 4.8 : 3.6, d = (R() < 0.5 ? -1 : 1) * R.range(1.5, hw - 2.6), x = road.xs[i] + road.tz[i] * d, z = road.zs[i] - road.tx[i] * d; ramps.push({ x, z, sin: road.tx[i], cos: road.tz[i], w: big ? 2.3 : 1.9, l, up: big ? 1.95 : 1.35, y: heightAt(w, x - road.tx[i] * l, z - road.tz[i] * l) - 0.05, i }); }
  }
  // Boards with arrows on the outside of every sharp bend, turned to those who come.
  for (let i = 0; i < n; i++) if (Math.abs(road.k[i]) > 1 / 55 && Math.abs(road.k[(i + n - 1) % n]) <= 1 / 55) {
    const s = Math.sign(road.k[i]); let m = 0; while (m < 60 && Math.abs(road.k[(i + m) % n]) > 1 / 55) m++; if (m < 5 || road.near(i, 14)) continue;
    const c = Math.max(3, Math.min(6, Math.round((m * road.ds) / 9))); for (let j = 0; j < c; j++) add(s > 0 ? "arrowp" : "arrown", i + 1 + (j * m) / c, -s * (hw + 2.4), s * 0.35);
  }
  for (const z of w.zones) {
    const P = PLACES[z.key], a = z.from + road.start + 4, b = z.to + road.start - 4, mid = (a + b) >> 1;
    // One big thing people remember the place by.
    for (const [k, t] of [P.one, ...(P.more ?? [])].filter(Boolean).entries()) for (let q = 0; q < 14; q++) { const side = R() < 0.5 ? 1 : -1; if (add(t, mid + k * 30 + R.int(60) - 30, side * (hw + depth(t) + R.range(5, 11)), face(side))) break; }
    // Buildings on both sides, a gap between them.
    const sum = P.build.reduce((s, [, k]) => s + k, 0); if (sum) for (const side of [1, -1]) for (let s = a * road.ds + R.range(0, P.gap); s < b * road.ds; ) {
      const t = choose(R, P.build), p = PROPS[t], half = p.r ?? p.box[0]; s += half; add(t, s / road.ds, side * (hw + depth(t) + R.range(P.back[0], P.back[1])), face(side)); s += half + P.gap * R.range(0.6, 1.4);
    }
    // Arches above the road.
    if (P.over) for (let i = a + 14; i < b - 10; i += P.over === "lights" ? 32 : 95) { const q = wrap(i); if (away(q) < 14 || Math.abs(road.k[q]) > 1 / 70) continue; decor.push({ type: P.over, x: road.xs[q], z: road.zs[q], y: road.h[q], sin: road.tx[q], cos: road.tz[q] }); for (const s of [-1, 1]) add("pillar", q, s * (hw + 1.6), 0, { hidden: true }); }
    // Small things along the edges, more of them outside the bends where cars fly off.
    const line = Object.entries(P.line); for (let i = a; i < b; i += P.every + R.int(P.every + 1)) {
      const q = wrap(i); if (away(q) < 16) continue; const k = road.k[q], side = Math.abs(k) > 1 / 130 && R() < 0.7 ? -Math.sign(k) : R() < 0.5 ? 1 : -1, t = choose(R, line), edge = hw + 1.3;
      if (t === "fence") { const m = 3 + R.int(8), d = side * (edge + R.range(1, 3.2)); for (let j = 0; j < m; j++) add("fence", i + (j * 3.1) / road.ds, d); i += m; }
      else if (t === "hay" || t === "logs") { const m = 1 + R.int(t === "hay" ? 5 : 2), d = side * (edge + R.range(-0.8, 4)); for (let j = 0; j < m; j++) add(t, i + (j * (t === "hay" ? 1.9 : 5.2)) / road.ds, d + side * (j % 2) * 1.2, t === "hay" ? R() * 3 : R.range(-0.3, 0.3)); }
      else if (t === "tyres" || t === "barrel" || t === "crate" || t === "box" || t === "pumpkin" || t === "pallet" || t === "tomb") { const m = 3 + R.int(6), g = t === "pallet" || t === "tomb" ? 2 : 1.35; for (let j = 0; j < m; j++) add(t, i + ((j >> 1) * g) / road.ds, side * (edge + R.range(-0.6, 1) + (j % 2) * g), t === "tomb" ? face(side) : R() * 6); }
      else if (t === "cone") { for (let j = 0; j < 7; j++) add("cone", i + (j * 3.4) / road.ds, side * (hw - 0.8 - j * 0.35)); }
      else if (t === "barrier") { const m = 2 + R.int(5); for (let j = 0; j < m; j++) add("barrier", i + (j * 2.2) / road.ds, side * (edge - 0.6), 1.5708 + R.range(-0.15, 0.15)); }
      else if (t === "sign" || t === "pole" || t === "lamp" || t === "flag" || t === "lantern") { add(t, i, side * (edge + (t === "pole" ? 3.2 : 0.7)), side > 0 ? 0 : 3.1416, { flip: side < 0 }); if (t !== "sign" && t !== "pole") add(t, i, -side * (edge + 0.7), side > 0 ? 3.1416 : 0); }
      else if (t === "junk") add(t, i, side * (edge + R.range(-0.4, 1.6)), R.range(-0.2, 0.2) + (R() < 0.5 ? 3.1416 : 0));
      else if (t === "umbrella" || t === "tent" || t === "table") { const m = 1 + R.int(4); for (let j = 0; j < m; j++) add(t, i + (j * 3.4) / road.ds, side * (edge + depth(t) + R.range(0.4, 3) + (j % 2) * 2.6), face(side) + R.range(-0.3, 0.3)); }
      else add(t, i, side * (edge + depth(t) + R.range(0.3, 2.4)), face(side));
    }
    // Soft things right on the road, so there is always something to smash.
    for (let i = a + 10; i < b; i += 26 + R.int(44)) {
      const q = wrap(i); if (away(q) < 50 || Math.abs(road.k[q]) > 1 / 80 || ramps.some((r) => Math.abs(r.i - q) < 18)) continue;
      const t = R.pick(P.on), p = PROPS[t], d = (R() < 0.5 ? -1 : 1) * R.range(1, hw - 1.4), m = p.box || p.hold > 1 ? 1 + R.int(2) : 3 + R.int(4), g = p.r ? p.r * 2.1 : p.box[0] * 2.2; for (let j = 0; j < m; j++) add(t, i + (j % 2) * 1.2, d + (j - m / 2) * g, p.box ? 0 : R() * 6);
    }
  }
  // Trees: thin near the road, thicker away from it, as many as the place has.
  for (let i = 0; i < bio.trees; i++) {
    let x, z; const near = i < bio.trees * 0.5;
    if (near) { const j = R.int(n), thick = PLACES[w.zoneAt(j).key].trees; if (thick < 1 ? R() > thick : false) continue; const d = (hw + 7 + R() * R() * (thick > 1 ? 55 : 75)) * (R() < 0.5 ? 1 : -1); x = road.xs[j] + road.tz[j] * d; z = road.zs[j] - road.tx[j] * d; if (thick > 1 && R() < (thick - 1) * 0.5) i -= 0.6; }
    else { x = R.range(-HALF + 20, HALF - 20); z = R.range(-HALF + 20, HALF - 20); if (noise2(x / 130, z / 130, w.S + 5) < 0.12) continue; }
    if (Math.abs(nearRoad(w, x, z)) < hw + 8 || big.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.reach + 3) ** 2)) continue; const y = heightAt(w, x, z); if (bio.sea !== undefined && y < bio.sea + 0.8) continue;
    const s = R.range(0.75, 1.35), young = R() < 0.2, p = young ? PROPS.sapling : PROPS.tree; out.push({ type: young ? "sapling" : "tree", kind: R.pick(bio.tree), x, z, y, sin: 0, cos: 1, p, id: out.length, s, turn: R() * TAU });
  }
  // Nothing inside a building, nothing on a ramp.
  const bad = new Set(); for (const o of out) if (!o.reach) for (const b of big) { const q = b.p.box, dx = o.x - b.x, dz = o.z - b.z; if (q ? Math.abs(dx * b.cos - dz * b.sin) < q[0] + 0.9 && Math.abs(dx * b.sin + dz * b.cos) < q[1] + 0.9 : dx * dx + dz * dz < (b.p.r + 1) ** 2) { bad.add(o); break; } }
  for (const o of out) for (const r of ramps) if ((r.x - o.x) ** 2 + (r.z - o.z) ** 2 < 40) bad.add(o);
  const kept = out.filter((o) => !bad.has(o)); kept.forEach((o, i) => { o.id = i; }); return kept;
}
/** Metres from the middle of the road at the nearest grid point (999 far away). */
function nearRoad(w, x, z) { const ix = clamp(Math.round((x + HALF) / CELL), 0, N - 1), iz = clamp(Math.round((z + HALF) / CELL), 0, N - 1); return w.D[iz * N + ix]; }

export const HASH = 12; // metres of one square of the search grid
const W = Math.ceil((HALF * 2) / HASH) + 2; export const cellOf = (x, z) => (Math.floor((z + HALF) / HASH) + 1) * W + Math.floor((x + HALF) / HASH) + 1; export const ROW = W;
function index(w) {
  w.grid = new Map(); w.ramps = new Map();
  for (const o of w.props) {
    const b = o.p.box, r = b ? hyp(b[0], b[1]) : o.p.r, seen = new Set();
    for (const dx of [-r, 0, r]) for (const dz of [-r, 0, r]) seen.add(cellOf(o.x + dx, o.z + dz)); for (const c of seen) { if (!w.grid.has(c)) w.grid.set(c, []); w.grid.get(c).push(o); }
  }
  for (const r of w.rampList) { const seen = new Set(); for (const dx of [-5, 0, 5]) for (const dz of [-5, 0, 5]) seen.add(Math.floor((r.x + dx + HALF) / 32) * 64 + Math.floor((r.z + dz + HALF) / 32)); for (const c of seen) { if (!w.ramps.has(c)) w.ramps.set(c, []); w.ramps.get(c).push(r); } }
}
