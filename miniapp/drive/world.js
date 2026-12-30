// The land of a map as numbers: heights, the road, everything one can hit. No graphics here, because the server builds
// the same land to replay a race. Only dmath functions, so that every device gets the same one.
import { clamp, dcos, dsin, fbm, hyp, lerp, noise2, rng, smooth, TAU } from "./dmath.js";
import { BIOMES } from "./maps.js";

export const CELL = 4, N = 513, HALF = ((N - 1) * CELL) / 2; // 2 x 2 km
export const STEP = 2; // metres between two points of the road

/** Things along the road. r: radius, h: height, m: mass in kg, hold: how hard it stands (m/s of speed it takes from a 1.2 t car), pay: nitro.
 *  hard: never breaks. box: half sizes for long things (across the road, along it). */
export const PROPS = {
  fence: { box: [0.1, 1.5], h: 1.1, m: 45, hold: 0.5, pay: 3 }, hay: { r: 0.85, h: 1.3, m: 130, hold: 0.6, pay: 5 }, barrel: { r: 0.34, h: 0.95, m: 40, hold: 0.3, pay: 4 },
  tyres: { r: 0.62, h: 1.2, m: 75, hold: 0.4, pay: 5 }, crate: { r: 0.6, h: 1.05, m: 35, hold: 0.3, pay: 4 }, sign: { r: 0.15, h: 2.4, m: 30, hold: 0.5, pay: 4 }, cone: { r: 0.22, h: 0.6, m: 4, hold: 0, pay: 1 },
  scarecrow: { r: 0.3, h: 2, m: 14, hold: 0.1, pay: 6 }, stand: { box: [1.3, 0.8], h: 2.3, m: 120, hold: 1, pay: 9 }, shed: { box: [2.1, 1.7], h: 2.7, m: 260, hold: 2.2, pay: 14 }, pole: { r: 0.16, h: 7, m: 220, hold: 3.2, pay: 8 },
  tree: { r: 0.36, h: 6, hard: true }, sapling: { r: 0.14, h: 3.4, m: 60, hold: 1.1, pay: 5 }, rock: { r: 1.1, h: 1.3, hard: true }, block: { box: [0.35, 1.5], h: 0.95, hard: true }, house: { box: [5, 4], h: 6, hard: true }, silo: { r: 3.2, h: 12, hard: true },
};

// ---------- the road ----------
function catmull(p, i, t) {
  const n = p.length, a = p[(i + n - 1) % n], b = p[i % n], c = p[(i + 1) % n], d = p[(i + 2) % n], t2 = t * t, t3 = t2 * t;
  const f = (k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
  return [f(0), f(1)];
}
/** A closed road of the wanted length that never comes near itself: random tries until one fits. */
function layRoad(def, R) {
  const [lo, hi] = def.length;
  for (let tries = 0; ; tries++) {
    const k = 9 + R.int(4), pts = [], turn = R() * TAU, size = R.range(0.62, 0.9) * (HALF - 190);
    for (let i = 0; i < k; i++) {
      const a = turn + ((i + R.range(-0.32, 0.32)) / k) * TAU, r = size * R.range(0.42, 1.12);
      pts.push([dcos(a) * r * 1.05, dsin(a) * r * 0.95]);
      if (R() < 0.45) { const a2 = a + (0.5 / k) * TAU, r2 = size * R.range(0.3, 0.75); pts.push([dcos(a2) * r2, dsin(a2) * r2]); } // a bend inwards
    }
    const raw = [];
    for (let i = 0; i < pts.length; i++) for (let j = 0; j < 40; j++) raw.push(catmull(pts, i, j / 40));
    let len = 0; for (let i = 0; i < raw.length; i++) { const q = raw[(i + 1) % raw.length]; len += hyp(q[0] - raw[i][0], q[1] - raw[i][1]); }
    const scale = clamp(R.range(lo, hi) / len, 0.5, 1.25), n = Math.round((len * scale) / STEP), ds = (len * scale) / n;
    const xs = new Float64Array(n), zs = new Float64Array(n); let i = 0, acc = 0, seg = 0;
    for (let j = 0; j < n; j++) {
      const want = j * ds; let a = raw[i], b = raw[(i + 1) % raw.length]; seg = hyp(b[0] - a[0], b[1] - a[1]) * scale;
      while (acc + seg < want && i < raw.length - 1) { acc += seg; i++; a = raw[i]; b = raw[(i + 1) % raw.length]; seg = hyp(b[0] - a[0], b[1] - a[1]) * scale; }
      const t = (want - acc) / seg; xs[j] = lerp(a[0], b[0], t) * scale; zs[j] = lerp(a[1], b[1], t) * scale;
    }
    relax(xs, zs, n); if (!widen(xs, zs, n, def.bend ?? 34)) continue;
    let ok = true, tight = 0;
    for (let j = 0; j < n && ok; j++) {
      if (Math.abs(xs[j]) > HALF - 130 || Math.abs(zs[j]) > HALF - 130) ok = false;
      const c = Math.abs(bend(xs, zs, n, j)); if (c > 1.12 / (def.bend ?? 34)) ok = false; if (c > 1 / 75) tight++;
      if (j % 6 === 0) for (let q = j + 45; q < n - (j < 45 ? 45 - j : 0); q += 6) { const dx = xs[j] - xs[q], dz = zs[j] - zs[q]; if (dx * dx + dz * dz < 62 * 62) { ok = false; break; } }
    }
    if (ok && (tight > n * 0.06 || tries > 250)) return { n, ds: even(xs, zs, n), xs, zs };
    if (tries > 2000) throw new Error("no road for " + def.id);
  }
}
function relax(xs, zs, n) { for (let k = 0; k < 6; k++) { const x = xs.slice(), z = zs.slice(); for (let i = 0; i < n; i++) { const a = (i + n - 4) % n, b = (i + 4) % n; xs[i] = x[i] * 0.5 + (x[a] + x[b]) * 0.25; zs[i] = z[i] * 0.5 + (z[a] + z[b]) * 0.25; } } }
/** Opens up bends tighter than the wanted radius, so that a thumb on a phone can take them. */
function widen(xs, zs, n, radius) {
  for (let k = 0; k < 400; k++) {
    let any = false; for (let i = 0; i < n && !any; i++) if (Math.abs(bend(xs, zs, n, i)) > 1 / radius) any = true; if (!any) return true;
    for (const g of [6, 3, 1]) { const x = xs.slice(), z = zs.slice(); for (let i = 0; i < n; i++) { const a = (i + n - g) % n, b = (i + g) % n; xs[i] = x[i] * 0.5 + (x[a] + x[b]) * 0.25; zs[i] = z[i] * 0.5 + (z[a] + z[b]) * 0.25; } }
    if (k % 10 === 9) even(xs, zs, n);
  }
  return false;
}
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
  const bio = { ...BIOMES[def.biome], ...def.tune }, R = rng(def.seed * 7919 + 13), road = layRoad(def, R), n = road.n, S = def.seed;
  const rawH = (x, z) => {
    const w = bio.wave, big = fbm(x / w, z / w, S, 3), edge = smooth(HALF * 0.72, HALF, Math.max(Math.abs(x), Math.abs(z)));
    return bio.hills * big + bio.rough * 1.6 * noise2(x / 46, z / 46, S + 91) + edge * edge * bio.hills * 1.4;
  };
  // The road follows the land, only much smoother, then gets its own bumps and jumps.
  let h = new Float64Array(n); for (let i = 0; i < n; i++) h[i] = rawH(road.xs[i], road.zs[i]);
  for (const g of [40, 24, 12, 6, 3]) { const p = new Float64Array(n * 2 + 1); for (let i = 0; i < n * 2; i++) p[i + 1] = p[i] + h[i % n]; const q = new Float64Array(n); for (let i = 0; i < n; i++) { const a = i - g + n, b = i + g + 1 + n; q[i] = ((b <= 2 * n ? p[b] : p[2 * n] + p[b - 2 * n]) - p[a]) / (2 * g + 1); } h = q; }
  road.k = new Float64Array(n); road.tx = new Float64Array(n); road.tz = new Float64Array(n); road.bank = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = (i + 1) % n, dx = road.xs[b] - road.xs[a], dz = road.zs[b] - road.zs[a], l = hyp(dx, dz);
    road.tx[i] = dx / l; road.tz[i] = dz / l; road.k[i] = bend(road.xs, road.zs, n, i);
  }
  for (let i = 0; i < n; i++) { let s = 0; for (let j = -9; j <= 9; j++) s += road.k[(i + j + n) % n]; road.bank[i] = clamp((s / 19) * 5, -0.09, 0.09); }
  // Start on the longest straight.
  let best = 0, at = 0; for (let i = 0; i < n; i += 5) { let j = 0; while (j < 200 && Math.abs(road.k[(i + j) % n]) < 1 / 260) j++; if (j > best) { best = j; at = i; } }
  road.start = (at + Math.min(60, Math.floor(best * 0.55))) % n;
  // Crests to fly over, on straight parts away from the start.
  const crest = new Float64Array(n); road.crests = [];
  for (let i = 0, last = -999; i < n; i += 7) {
    const away = Math.min((i - road.start + n) % n, (road.start - i + n) % n); let straight = true;
    for (let j = -14; j < 44 && straight; j += 4) if (Math.abs(road.k[(i + j + n) % n]) > 1 / 120) straight = false;
    if (straight && away > 70 && i - last > 170 && R() < 0.5) { last = i; road.crests.push(i); const up = R.range(1.1, 1.9); for (let j = -16; j <= 12; j++) crest[(i + j + n) % n] += up * (j < 0 ? smooth(-16, 0, j) : 1 - smooth(0, 12, j)); }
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
      const flat = lerp(road.h[i], road.h[j], t) - clamp(d, -hw - 4, hw + 4) * lerp(road.bank[i], road.bank[j], t), k = smooth(hw + 3.5, hw + 44, Math.abs(d));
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
function placeProps(w, R) {
  const { road, bio, hw } = w, n = road.n, out = [], ramps = (w.rampList = []);
  const add = (type, i, d, turn = 0, extra) => {
    i = (Math.round(i) + n * 4) % n; const x = road.xs[i] + road.tz[i] * d, z = road.zs[i] - road.tx[i] * d;
    // On the inside of a bend something meant to stand beside the road may land on another part of it.
    const g = nearRoad(w, x, z); if (Math.abs(g) < Math.min(Math.abs(d), hw) - 0.6) return null;
    const p = PROPS[type], tx = road.tx[i], tz = road.tz[i], cs = dcos(turn), sn = dsin(turn);
    const o = { type, x, z, y: heightAt(w, x, z), sin: tx * cs + tz * sn, cos: tz * cs - tx * sn, p, id: out.length, s: 1, ...extra }; out.push(o); return o;
  };
  // Ramps: beside the racing line, on straights.
  for (let i = 0, last = -999; i < n; i += 9) {
    let ok = i - last > 210 && Math.min((i - road.start + n) % n, (road.start - i + n) % n) > 60; for (let j = -8; j < 40 && ok; j += 4) if (Math.abs(road.k[(i + j + n) % n]) > 1 / 200) ok = false;
    for (const c of road.crests) if (Math.abs(c - i) < 40) ok = false;
    if (ok && R() < 0.55) { last = i; const d = R.range(-1, 1) * (hw - 2.6), x = road.xs[i] + road.tz[i] * d, z = road.zs[i] - road.tx[i] * d; ramps.push({ x, z, sin: road.tx[i], cos: road.tz[i], w: 1.9, l: 3.6, up: 1.35, y: heightAt(w, x - road.tx[i] * 3.6, z - road.tz[i] * 3.6) - 0.05, i }); }
  }
  // Clusters along the road, mostly on the outside of bends where cars fly off.
  const line = Object.entries(bio.line), sum = line.reduce((s, [, k]) => s + k, 0);
  const pick = () => { let q = R() * sum; for (const [t, k] of line) if ((q -= k) < 0) return t; return line[0][0]; };
  for (let i = 0; i < n; i += 4 + R.int(9)) {
    const away = Math.min((i - road.start + n) % n, (road.start - i + n) % n); if (away < 16) continue;
    const k = road.k[i], side = Math.abs(k) > 1 / 130 && R() < 0.75 ? -Math.sign(k) : R() < 0.5 ? 1 : -1, t = pick(), edge = hw + 1.2;
    if (t === "fence") { const m = 3 + R.int(8), d = side * (edge + R.range(1, 3.5)); for (let j = 0; j < m; j++) add("fence", i + j * 1.55, d); }
    else if (t === "hay") { const m = 1 + R.int(5), d = side * (edge + R.range(-1.5, 4)); for (let j = 0; j < m; j++) add("hay", i + j, d + side * (j % 2) * 1.2, R() * 3); }
    else if (t === "tyres" || t === "barrel" || t === "crate") { const m = 3 + R.int(6); for (let j = 0; j < m; j++) add(t, i + (j >> 1), side * (edge + R.range(-0.6, 1) + (j % 2) * 1.35), R() * 6); }
    else if (t === "cone") { for (let j = 0; j < 7; j++) add("cone", i + j * 2, side * (hw - 0.8 - j * 0.35)); }
    else if (t === "sign" || t === "pole") add(t, i, side * (edge + (t === "pole" ? 3.2 : 0.8)), 0, { flip: side < 0 });
    else add(t, i, side * (edge + PROPS[t].h + R.range(0.6, 5)), side > 0 ? -1.57 : 1.57);
  }
  // Chicanes of soft things right on the road, so there is always something to smash.
  for (let i = 40; i < n; i += 70 + R.int(90)) {
    if (Math.min((i - road.start + n) % n, (road.start - i + n) % n) < 60 || Math.abs(road.k[i]) > 1 / 90 || ramps.some((r) => Math.abs(r.i - i) < 22)) continue;
    const t = R.pick(["crate", "barrel", "hay", "tyres", "crate"]), d = R.range(-1, 1) * (hw - 1.6), m = t === "hay" ? 2 : 3 + R.int(4);
    for (let j = 0; j < m; j++) add(t, i + (j % 2), d + (j - m / 2) * 1.25 * 0.9, R() * 6);
  }
  // Houses, then trees: thin near the road, thicker away from it.
  for (let i = 20, k = 0; i < n; i += 34 + R.int(60), k++) { const side = R() < 0.5 ? 1 : -1; if (Math.abs(road.k[i]) > 1 / 100) continue; const silo = R() < 0.16; add(silo ? "silo" : "house", i, side * (hw + R.range(17, 34)), side > 0 ? -1.57 : 1.57, { look: R.int(1000) }); }
  const big = out.filter((o) => o.type === "house" || o.type === "silo");
  for (let i = 0; i < bio.trees; i++) {
    let x, z; const near = i < bio.trees * 0.45;
    if (near) { const j = R.int(n), d = (hw + 7 + R() * R() * 75) * (R() < 0.5 ? 1 : -1); x = road.xs[j] + road.tz[j] * d; z = road.zs[j] - road.tx[j] * d; }
    else { x = R.range(-HALF + 20, HALF - 20); z = R.range(-HALF + 20, HALF - 20); if (noise2(x / 130, z / 130, w.S + 5) < 0.12) continue; }
    if (Math.abs(nearRoad(w, x, z)) < hw + 5.5 || big.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < 100)) continue;
    const s = R.range(0.75, 1.35), young = R() < 0.2, p = young ? PROPS.sapling : PROPS.tree;
    out.push({ type: young ? "sapling" : "tree", kind: R.pick(bio.tree), x, z, y: heightAt(w, x, z), sin: 0, cos: 1, p, id: out.length, s, turn: R() * TAU });
  }
  // Nothing breakable inside a house, nothing on a ramp.
  const bad = new Set(); for (const o of out) if (o.p.box && !o.p.hard ? false : !o.p.hard || o.type === "tree") { for (const b of big) if ((b.x - o.x) ** 2 + (b.z - o.z) ** 2 < 49) bad.add(o); }
  for (const o of out) for (const r of ramps) if ((r.x - o.x) ** 2 + (r.z - o.z) ** 2 < 36) bad.add(o);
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
