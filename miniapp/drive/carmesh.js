// Cars from numbers. A body is a skin stretched over cross-sections: the lower part from bumper to bumper, the cabin on
// top of it. Everything else (lamps, bumpers, spoilers, scoops) is placed on that skin, so any part fits any car.
// Model space is the one of the physics: +z forward, +x left, the origin in the centre of mass.
import * as THREE from "../hall/vendor/three.min.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, ease = (t) => t * t * (3 - 2 * t);
const along = (pts, u) => { if (u <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (u <= pts[i][0]) { const a = pts[i - 1], b = pts[i]; return lerp(a[1], b[1], (u - a[0]) / (b[0] - a[0] || 1)); } return pts.at(-1)[1]; };

/** Triangles by material, with colour per corner. */
class Skin {
  constructor() { this.m = {}; }
  tri(mat, a, b, c, na, nb, nc, col) { const q = (this.m[mat] ??= { p: [], n: [], c: [] }); q.p.push(...a, ...b, ...c); q.n.push(...na, ...nb, ...nc); for (let i = 0; i < 3; i++) q.c.push(col[0], col[1], col[2]); }
  /** Any three.js geometry, coloured and moved. */
  add(mat, geo, color, [x = 0, y = 0, z = 0] = [], [rx = 0, ry = 0, rz = 0] = [], [sx = 1, sy = 1, sz = 1] = []) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(); g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    const q = (this.m[mat] ??= { p: [], n: [], c: [] }), c = new THREE.Color(color), p = g.attributes.position.array, n = g.attributes.normal.array;
    // A mirrored shape is inside out: turn its triangles round.
    const flip = sx * sy * sz < 0 || geo.type === "LatheGeometry"; for (let i = 0; i < p.length; i += 9) for (const k of flip ? [0, 6, 3] : [0, 3, 6]) { q.p.push(p[i + k], p[i + k + 1], p[i + k + 2]); q.n.push(n[i + k], n[i + k + 1], n[i + k + 2]); q.c.push(c.r, c.g, c.b); } return this;
  }
  box(mat, color, pos, size, rot, soft = 0) { return this.add(mat, soft ? roundBox(...size, soft) : new THREE.BoxGeometry(...size), color, pos, rot); }
  cyl(mat, color, pos, [a, b, h, seg = 16], rot, scale) { return this.add(mat, new THREE.CylinderGeometry(a, b, h, seg), color, pos, rot, scale); }
  /** The same thing on both sides. */
  pair(fn) { fn(1); fn(-1); return this; }
  /** One geometry out of several materials; `metal` says per corner how metallic it is. */
  geometry(...mats) {
    const list = mats.filter((m) => this.m[m]); if (!list.length) return null; const all = (k) => { let n = 0; for (const m of list) n += this.m[m][k].length; const a = new Float32Array(n); let o = 0; for (const m of list) { a.set(this.m[m][k], o); o += this.m[m][k].length; } return a; };
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(all("p"), 3)); g.setAttribute("normal", new THREE.BufferAttribute(all("n"), 3)); g.setAttribute("color", new THREE.BufferAttribute(all("c"), 3));
    if (mats.length > 1) { const f = []; for (const m of list) for (let i = 0; i < this.m[m].p.length / 3; i++) f.push(m === "metal" ? 1 : m === "lampO" ? 0.35 : 0); g.setAttribute("metal", new THREE.Float32BufferAttribute(f, 1)); } return g;
  }
}
const boxCache = new Map();
/** A box with bevelled edges, so that it catches the light. */
export function roundBox(w, h, d, r) {
  const key = [w, h, d, r].map((v) => v.toFixed(3)).join(); if (boxCache.has(key)) return boxCache.get(key);
  r = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3); const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3), p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3(), c = new THREE.Vector3();
  const snap = (x, s) => (Math.abs(x) > s / 2 - 1e-6 ? x : Math.sign(x) * (s / 2 - r));
  for (let i = 0; i < p.count; i++) { v.set(snap(p.getX(i), w), snap(p.getY(i), h), snap(p.getZ(i), d)); c.set(clamp(v.x, r - w / 2, w / 2 - r), clamp(v.y, r - h / 2, h / 2 - r), clamp(v.z, r - d / 2, d / 2 - r)); v.sub(c); const m = new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i)); if (v.lengthSq() < 1e-9) v.copy(m); v.normalize(); p.setXYZ(i, c.x + v.x * r, c.y + v.y * r, c.z + v.z * r); n.setXYZ(i, v.x, v.y, v.z); }
  boxCache.set(key, g); return g;
}

/** Turns the few numbers of a car into functions: how high and how wide it is at every place. u: metres from the front bumper. */
export function shapeOf(car, spec) {
  const s = { nose: 0.12, tail: 0.12, plan: 0.2, soft: 0.1, flare: 0.02, clear: 0.2, over: 0.75, roofW: 0.76, crown: 0.03, hoodC: 0.02, taper: 0.04, belly: 0, lamps: "rect", rear: "rect", grille: "wide", bumper: "color", doors: 4, ...car.shape };
  const L = spec.len, H = spec.tall, W = spec.wide / 2, zF = spec.base * spec.cgBack + s.over, y0 = -spec.ride, uf = s.over, ur = s.over + spec.base; let R = spec.radius * (s.arch ?? 1.18);
  const cab = s.cab, uc = cab[0] * L, uw = cab[1] * L, ue = cab[2] * L, ub = cab[3] * L; // cowl, top of the windscreen, end of the roof, foot of the rear window
  const top = s.top.map(([u, h]) => [u * L, h * H]), roundEnd = (u, r) => (u >= r ? 0 : 1 - Math.sqrt(Math.max(0, 1 - (1 - u / r) ** 2)));
  const at = {
    s, L, H, W, zF, y0, uf, ur, R, uc, uw, ue, ub, spec, z: (u) => zF - u,
    top: (u) => { const i = top.findIndex((p) => u <= p[0]); let y; if (i <= 0) y = i ? top.at(-1)[1] : top[0][1]; else { const a = top[i - 1], b = top[i], t = (u - a[0]) / (b[0] - a[0]); y = lerp(a[1], b[1], b[2] ? 1 - (1 - t) ** b[2] : t); } return y - s.nose * roundEnd(u, s.nose * 1.6) - s.tail * roundEnd(L - u, s.tail * 1.6); },
    half: (u) => { const t = Math.abs(u / L - 0.5) * 2; return W * (1 - s.taper * t * t * t) - s.plan * roundEnd(u, s.plan * 1.5) - s.plan * 0.7 * roundEnd(L - u, s.plan * 1.2); },
    bottom: (u) => s.clear + 0.1 * roundEnd(u, uf - R) + (s.belly + 0.1) * roundEnd(L - u, L - ur - R),
    roof: (u) => { const t0 = at.top(uc) - 0.015, t1 = at.top(Math.min(ub, L)) - 0.015; if (u < uw) { const t = (u - uc) / (uw - uc); return lerp(t0, H - s.crown * 0.6, 1 - (1 - t) ** 1.25); } if (u > ue) { const t = (u - ue) / (ub - ue); return lerp(H - (s.drop ?? 0.02), t1, t ** (s.back ?? 1.2)); } const t = (u - uw) / (ue - uw); return H - s.crown * 0.6 * (1 - t) ** 2 - (s.drop ?? 0.02) * t * t; },
  };
  at.R = R = Math.min(R, ...[uf, ur].map((u) => at.top(u) - Math.min(s.soft, 0.1) * 0.9 - spec.radius * 1.02 - 0.015));
  /** Half cross-section of the lower body: points from the sill over the shoulder to the middle. */
  at.section = (u) => {
    const w = at.half(u), yt = at.top(u), r = Math.min(s.soft, (yt - at.bottom(u)) * 0.35), ys = yt - r, yb = at.bottom(u), near = Math.max(...[uf, ur].map((a) => 1 - Math.abs(u - a) / (R * 1.5))), fl = near > 0 ? s.flare * ease(near) : 0, h = ys - yb;
    const p = [[w * 0.84, yb - 0.015], [w * 0.965, yb + 0.012], [w * 0.985 + fl * 0.6, yb + h * 0.18], [w + fl, yb + h * 0.5], [w * 0.998 + fl, yb + h * 0.74], [w * 0.975 + fl * 0.75, ys - 0.01], [w * 0.975 - r * 0.22 + fl * 0.5, ys + r * 0.55], [w * 0.975 - r * 0.75, ys + r * 0.92], [w * 0.62, yt + s.hoodC * 0.55], [w * 0.3, yt + s.hoodC * 0.9], [0, yt + s.hoodC]];
    for (const a of [uf, ur]) { const d = Math.abs(u - a); if (d <= R + 1e-6) { const ya = spec.radius * 1.02 + Math.sqrt(Math.max(0, R * R - d * d)), k = p.findIndex((q) => q[1] > ya), x = k > 0 ? lerp(p[k - 1][0], p[k][0], (ya - p[k - 1][1]) / (p[k][1] - p[k - 1][1])) : p[k][0]; for (let i = 0; i < k; i++) p[i] = [x + (i === k - 1 ? 0 : 0.004), ya]; if (!(at.cut === "keep")) p.cut = true; } }
    return p;
  };
  at.sideX = (u, y) => { const p = at.section(u); for (let i = 1; i < 8; i++) if (y <= p[i][1]) return lerp(p[i - 1][0], p[i][0], clamp((y - p[i - 1][1]) / (p[i][1] - p[i - 1][1] || 1), 0, 1)); return p[7][0]; };
  at.cabin = (u) => {
    const yR = at.roof(u), yb = Math.min(at.top(clamp(u, 0, L)) - 0.012, yR - 0.004), h = yR - yb, xb = at.half(u) * 0.975 - s.soft * 0.5, k = clamp((yR - yb) / Math.max(0.1, H - yb), 0, 1), xr = lerp(xb, W * s.roofW, ease(k) * 0.35 + k * 0.65), r = Math.min(0.1, h * 0.35);
    return [[xb, yb], [lerp(xb, xr, 0.06), yb + h * 0.09], [lerp(xb, xr, 0.55) + 0.01 * k, yb + h * 0.55], [lerp(xb, xr, 0.88), yb + (h - r) * 0.93], [xr, yR - r * 0.6], [xr - r * 0.45, yR - r * 0.12], [xr - r * 1.1, yR], [xr * 0.45, yR + s.crown * k * 0.5], [0, yR + s.crown * k * 0.65]];
  };
  return at;
}

/** Stretches a skin over half sections (mirrored) and gives its faces to materials. */
function loft(skin, at, us, section, matOf, shade) {
  const rows = us.map((u) => { const h = section(u), full = [...h.map(([x, y]) => [x, y]), ...h.slice(0, -1).reverse().map(([x, y]) => [-x, y])]; return full.map(([x, y]) => [x, y + at.y0, at.z(u)]); });
  const m = rows[0].length, half = (m - 1) / 2, N = rows.map((r) => r.map(() => [0, 0, 0])), sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const face = (a, b, c, i) => { const p = sub(b, a), q = sub(c, a), n = [p[2] * q[1] - p[1] * q[2], p[0] * q[2] - p[2] * q[0], p[1] * q[0] - p[0] * q[1]]; for (const [r, k] of i) for (let j = 0; j < 3; j++) N[r][k][j] += n[j]; };
  for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k + 1 < m; k++) { const A = rows[r][k], B = rows[r][k + 1], C = rows[r + 1][k + 1], D = rows[r + 1][k]; face(A, B, C, [[r, k], [r, k + 1], [r + 1, k + 1]]); face(A, C, D, [[r, k], [r + 1, k + 1], [r + 1, k]]); }
  for (const r of N) for (const n of r) { const l = Math.hypot(...n) || 1; n[0] /= l; n[1] /= l; n[2] /= l; }
  for (let r = 0; r + 1 < rows.length; r++) for (let k = 0; k + 1 < m; k++) {
    const j = k < half ? k : m - 2 - k, mat = matOf((us[r] + us[r + 1]) / 2, j); if (!mat) continue; const col = shade(us[r], j, mat);
    skin.tri(mat, rows[r][k], rows[r + 1][k + 1], rows[r][k + 1], N[r][k], N[r + 1][k + 1], N[r][k + 1], col); skin.tri(mat, rows[r][k], rows[r + 1][k], rows[r + 1][k + 1], N[r][k], N[r + 1][k], N[r + 1][k + 1], col);
  }
  return rows;
}
function cap(skin, row, dir, mat, col) { const n = [0, 0, dir], y = (row[0][1] + row[(row.length - 1) / 2][1]) / 2, c = [0, y, row[0][2] + dir * 0.012]; for (let k = 0; k + 1 < row.length; k++) dir < 0 ? skin.tri(mat, c, row[k + 1], row[k], n, n, n, col) : skin.tri(mat, c, row[k], row[k + 1], n, n, n, col); const a = row[0], b = row.at(-1); dir < 0 ? skin.tri(mat, c, a, b, n, n, n, col) : skin.tri(mat, c, b, a, n, n, n, col); }

const DARK = 0x15161a, RUBBER = 0x1b1b1d, WHITE = [1, 1, 1];
/** The bare car: { skin, at }. look: { tint } */
export function buildBody(car, spec) {
  const at = shapeOf(car, spec), { s, L, W, H, uf, ur, R, uc, uw, ue, ub, z, y0 } = at, skin = new Skin();
  const us = new Set([0, 0.012, 0.035, 0.08, 0.14, 0.21, 0.3, L, L - 0.012, L - 0.035, L - 0.08, L - 0.15, L - 0.24, uc, ub]); for (let u = 0.42; u < L - 0.3; u += 0.115) if (Math.min(Math.abs(u - uf), Math.abs(u - ur)) > R + 0.04) us.add(u);
  for (const a of [uf, ur]) { for (let k = 0; k <= 12; k++) us.add(a - R * Math.cos((k / 12) * Math.PI)); us.add(a - R - 0.004); us.add(a + R + 0.004); }
  const list = [...us].filter((u) => u >= 0 && u <= L).sort((a, b) => a - b).filter((u, i, l) => !i || u - l[i - 1] > 0.003), open = s.bed; // a pickup's bed
  const cabTop = (u, j) => j >= 7 && u > uc + 0.02 && u < Math.min(ub, L) - 0.02, bed = (u, j) => open && j >= 7 && u > ub + 0.04 && u < L - 0.1;
  const rows = loft(skin, at, list, at.section, (u, j) => (cabTop(u, j) || bed(u, j) ? "dark" : s.two && j < 3 && u > 0.05 ? "dark" : "paint"), (u, j, m) => { if (m === "dark") return [0.018, 0.018, 0.022]; const v = j < 1 ? 0.45 : j < 2 ? 0.8 : 1; return [v, v, v]; });
  cap(skin, rows[0], 1, "paint", WHITE); cap(skin, rows.at(-1), -1, "paint", WHITE);
  if (open) { const a = ub + 0.02, b = L - 0.05; skin.pair((q) => skin.box("dark", 0x222327, [q * (at.half((a + b) / 2) * 0.975 - 0.05), at.top((a + b) / 2) + y0 + 0.02, z((a + b) / 2)], [0.09, 0.05, b - a], [], 0.02)); }

  // The cabin: glass between the pillars.
  const pil = s.pillars ?? (s.doors === 2 ? [[uw * 0.35 + uc * 0.65, 0.035], [uc + (uw - uc) * 0.6 + (ue - uw) * 0.72 + 0.12, 0.045], [ue + (ub - ue) * (s.sail ?? 0.3), 0.05]] : [[uw * 0.35 + uc * 0.65, 0.035], [(uw + ue) / 2 + 0.06, 0.05], [ue + (ub - ue) * 0.12, 0.06]]);
  const cu = [uc, uc + 0.02]; for (let i = 1; i <= 8; i++) cu.push(lerp(uc, uw, i / 8)); for (let i = 1; i <= 7; i++) cu.push(lerp(uw, ue, i / 7)); for (let i = 1; i <= 7; i++) cu.push(lerp(ue, ub, i / 7)); for (const [p, w] of pil) cu.push(p - w, p + w); cu.push(uw - 0.05, ue + 0.05, ub - 0.05);
  const cl = [...new Set(cu)].filter((u) => u >= uc && u <= ub).sort((a, b) => a - b).filter((u, i, l) => !i || u - l[i - 1] > 0.004);
  if (!s.noRoof) {
    const last = pil.at(-1)[0], van = s.van; loft(skin, at, cl, at.cabin, (u, j) => {
      const front = u > uc + 0.03 && u < uw - 0.03, rear = u > ue + 0.05 && u < ub - 0.04 && !s.solidBack; if (j >= 6 && (front || rear)) return "glass"; if (j === 5 && (front || rear)) return "dark";
      if (j >= 1 && j < 3 && u > uc + (uw - uc) * 0.3 && !pil.some(([p, w]) => Math.abs(u - p) < w) && u < (s.quarter ? ub - (ub - ue) * 0.35 : last)) return van && u > van * L ? "paint" : "glass"; return "paint";
    }, (u, j, m) => (m === "dark" ? [0.02, 0.02, 0.022] : WHITE));
  }
  // An open car: the frame of the windscreen, and hoops instead of a roof, which hold whatever goes on top.
  else {
    loft(skin, at, cl.filter((u) => u <= uw + 0.001), at.cabin, (u, j) => (u > uc + 0.03 && u < uw - 0.03 && j >= 6 ? "glass" : j >= 5 || u > uw - 0.05 ? "dark" : null), () => [0.02, 0.02, 0.022]);
    for (const u of [ue, lerp(ue, ub, 0.4)]) { const x = W * s.roofW * 0.9, y1 = at.roof(Math.min(u, ue)) + y0 - 0.03, y2 = at.top(u) + y0 - 0.05; skin.pair((q) => skin.cyl("metal", 0x9a9da3, [q * x, (y1 + y2) / 2, z(u)], [0.022, 0.022, y1 - y2, 8])); skin.cyl("metal", 0x9a9da3, [0, y1, z(u)], [0.022, 0.022, x * 2, 8], [0, 0, Math.PI / 2]); }
    skin.pair((q) => skin.cyl("metal", 0x9a9da3, [q * W * s.roofW * 0.88, H + y0 - 0.045, z((uw + ue) / 2)], [0.018, 0.018, ue - uw, 8], [Math.PI / 2, 0, 0]));
  }
  // Inside: two seats, the wheel.
  const seatU = (uw + ue) / 2 - 0.12, belt = Math.min(at.top(seatU), H - 0.62) + y0; skin.pair((q) => { skin.box("dark", 0x2a2523, [q * W * 0.42, belt + 0.02, z(seatU + 0.36)], [0.46, 0.56, 0.13], [-0.2, 0, 0], 0.05); skin.box("dark", 0x2a2523, [q * W * 0.42, belt + 0.36, z(seatU + 0.42)], [0.24, 0.17, 0.09], [-0.2, 0, 0], 0.04); });
  skin.add("dark", new THREE.TorusGeometry(0.17, 0.018, 6, 18), 0x111111, [W * 0.42, belt + 0.1, z(uw - 0.05)], [-0.45, 0, 0]); at.seat = [W * 0.42, belt, z(seatU + 0.24)];

  // Wheel wells, floor.
  for (const a of [uf, ur]) skin.pair((q) => { const p = [q * (W - 0.24), y0 + spec.radius * 1.02, z(a)]; skin.add("dark", new THREE.CylinderGeometry(R * 1.01, R * 1.01, 0.4, 20, 1, true), 0x08080a, p, [0, 0, Math.PI / 2]); skin.cyl("dark", 0x08080a, [q * (W - 0.44), p[1], p[2]], [R, R, 0.01, 20], [0, 0, Math.PI / 2]); });
  skin.box("dark", 0x0c0c0e, [0, y0 + s.clear + 0.05, z(L / 2)], [W * 1.55, 0.1, L * 0.9]);

  // Lines of the doors and the bonnet: thin dark ribbons a hair above the skin.
  const line = (pts, w = 0.007) => { for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], d = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)), l = d.length(); if (l < 1e-4) continue; const m = new THREE.Vector3(...a).addScaledVector(d, 0.5), e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize())); skin.box("dark", 0x050506, [m.x, m.y, m.z], [w, w, l + 0.002], [e.x, e.y, e.z]); } };
  const down = (u, u2 = u, y1 = 0) => { const a = at.top(u) - 0.02, b = Math.max(at.bottom(u2) + 0.06, y1); return Array.from({ length: 7 }, (_, i) => { const t = i / 6, y = lerp(a, b, t), v = lerp(u, u2, ease(t)); return [v, y]; }); };
  const d0 = uc + (uw - uc) * 0.18, d2 = ue + (ub - ue) * 0.1, d1 = s.doors === 4 ? pil[1][0] : Math.min(pil[1][0], ur - R - 0.06), sideLine = (pts) => skin.pair((q) => line(pts.map(([u, y]) => [q * (at.sideX(u, y) + 0.001), y + y0, z(u)])));
  sideLine(down(Math.max(d0, uf + R + 0.05))); sideLine(down(d1)); if (s.doors === 4) sideLine(down(Math.min(d2, ur + 0.1), Math.min(d2, ur - R - 0.05), Math.min(d2, ur + 0.1) > ur - R ? spec.radius * 1.4 : 0));
  const bot = Array.from({ length: 9 }, (_, i) => { const u = lerp(Math.max(d0, uf + R + 0.05), s.doors === 4 ? Math.min(d2, ur - R - 0.05) : d1, i / 8); return [u, at.bottom(u) + 0.06]; }); sideLine(bot);
  skin.pair((q) => { for (const u of s.doors === 4 ? [d1 - 0.16, Math.min(d2, ur) - 0.18] : [d1 - 0.17]) { const y = at.top(u) - 0.13; skin.box(s.chrome ? "metal" : "dark", s.chrome ? 0xdddddd : 0x111214, [q * (at.sideX(u, y) + 0.012), y + y0, z(u)], [0.03, 0.026, 0.15], [], 0.01); } });
  if (!s.noHood) { const hoodY = (u) => at.top(u) + s.hoodC * 0.75 + y0 + 0.001, hw = (u) => at.half(u) * 0.975 - s.soft * 0.95; for (const q of [1, -1]) line(Array.from({ length: 8 }, (_, i) => { const u = lerp(0.13, uc - 0.03, i / 7), x = hw(u); return [q * x, at.top(u) + y0 + s.hoodC * 0.2 + 0.001, z(u)]; })); if (uc > uf * 1.1) line(Array.from({ length: 7 }, (_, i) => { const x = lerp(-1, 1, i / 6) * hw(uc - 0.03); return [x, hoodY(uc - 0.03) - Math.abs(i - 3) * 0.004, z(uc - 0.03)]; })); }

  lamps(skin, at); bumpers(skin, at);
  // Mirrors.
  const mu = uc + (uw - uc) * 0.42; skin.pair((q) => { const y = at.top(mu) + 0.1, x = at.half(mu) * 0.975; skin.box("paint", 0xffffff, [q * (x + 0.07), y + y0, z(mu)], [0.17, 0.11, 0.09], [0, q * 0.15, 0], 0.035); skin.box("metal", 0xbfd4e4, [q * (x + 0.07), y + y0, z(mu) - 0.046], [0.14, 0.085, 0.008], [0, q * 0.15, 0]); });
  // Exhausts: where the flames come out, too. Parts may replace them.
  const py = y0 + s.clear + 0.03; at.pipes = (s.pipes === 2 ? [1, -1] : s.pipes === 0 ? [] : [1]).map((q) => [q * W * 0.55, py, z(L) - 0.1]);
  return { skin, at };
}

function lamps(skin, at) {
  const { s, L, z, y0 } = at, zf = z(0), zr = z(L), wf = at.half(0.02), wr = at.half(L - 0.02), yf = at.top(0.02), lens = 0xf4f8ff, y = y0 + (s.lampY ?? 0.68) * yf;
  const seat = (q, x, h, w, t) => skin.box("dark", 0x0d0d10, [q * x, h, zf - 0.01], [w + 0.03, t + 0.03, 0.06], [], 0.015);
  skin.pair((q) => {
    if (s.lamps === "round" || s.lamps === "quad") { const r = s.lampR ?? 0.088, xs = s.lamps === "quad" ? [wf - r - 0.05, wf - r * 3.15 - 0.05] : [wf - r - 0.07]; for (const x of xs) { skin.cyl("metal", 0xe6e6e6, [q * x, y, zf + 0.012], [r * 1.14, r * 1.2, 0.05, 22], [Math.PI / 2, 0, 0]); skin.add("lamp", new THREE.SphereGeometry(r, 16, 8, 0, 6.3, 0, 1.2), lens, [q * x, y, zf + 0.0], [Math.PI / 2, 0, 0], [1, 0.62, 1]); } }
    else if (s.lamps === "slim") { skin.box("dark", 0x08080a, [q * (wf - 0.19), y, zf - 0.03], [0.4, 0.075, 0.1], [0, q * 0.42, q * 0.12], 0.02); skin.box("lamp", lens, [q * (wf - 0.19), y + 0.004, zf - 0.018], [0.34, 0.035, 0.1], [0, q * 0.42, q * 0.12], 0.012); }
    else if (s.lamps === "pop") { const u = 0.32, yy = at.top(u) + s.hoodC + y0; skin.box("paint", 0xffffff, [q * (wf - 0.2), yy + 0.055, z(u)], [0.3, 0.12, 0.2], [0, 0, 0], 0.025); skin.box("lamp", lens, [q * (wf - 0.2), yy + 0.06, z(u) + 0.1], [0.24, 0.08, 0.02], [], 0.01); skin.box("lampO", 0xffa030, [q * (wf - 0.14), y - 0.06, zf + 0.004], [0.16, 0.04, 0.03], [], 0.01); }
    else if (s.lamps === "bar") { if (q > 0) { skin.box("dark", 0x050507, [0, y, zf + 0.002], [wf * 1.95, 0.075, 0.04], [], 0.01); skin.box("lamp", lens, [0, y, zf + 0.018], [wf * 1.88, 0.028, 0.02], [], 0.006); } }
    else { const w = s.lampW ?? 0.32, h = s.lampH ?? 0.13; seat(q, wf - w / 2 - 0.03, y, w, h); skin.box("lamp", lens, [q * (wf - w / 2 - 0.03), y, zf + 0.004], [w, h, 0.05], [0, q * 0.1, 0], 0.02); skin.box("lampO", 0xffa030, [q * (wf - 0.015), y, zf - 0.045], [0.05, h * 0.9, 0.09], [], 0.012); }
  });
  const yr = y0 + (s.tailY ?? 0.72) * at.top(L - 0.02), red = 0xff2618;
  skin.pair((q) => {
    if (s.rear === "round") for (const [i, x] of [wr - 0.13, wr - 0.33].entries()) { if (s.oneTail && i) break; skin.cyl("dark", 0x0c0c0e, [q * x, yr, zr - 0.006], [0.088, 0.088, 0.04, 20], [Math.PI / 2, 0, 0]); skin.cyl("tail", red, [q * x, yr, zr - 0.016], [0.07, 0.07, 0.04, 20], [Math.PI / 2, 0, 0]); }
    else if (s.rear === "bar") { if (q > 0) { skin.box("dark", 0x09090b, [0, yr, zr - 0.004], [wr * 1.9, 0.12, 0.04], [], 0.01); skin.box("tail", red, [0, yr, zr - 0.02], [wr * 1.82, 0.05, 0.03], [], 0.008); } }
    else if (s.rear === "tall") { skin.box("tail", red, [q * (wr - 0.07), yr, zr - 0.004], [0.11, 0.34, 0.06], [], 0.015); skin.box("lampO", 0xffa030, [q * (wr - 0.07), yr + 0.13, zr - 0.012], [0.09, 0.07, 0.06], [], 0.01); }
    else { const w = s.tailW ?? 0.36, h = s.tailH ?? 0.13; skin.box("dark", 0x0c0c0e, [q * (wr - w / 2 - 0.02), yr, zr + 0.002], [w + 0.025, h + 0.025, 0.05], [], 0.012); skin.box("tail", red, [q * (wr - w / 2 + 0.03), yr, zr - 0.006], [w * 0.68, h, 0.05], [], 0.012); skin.box("lampO", 0xffb060, [q * (wr - w * 0.86 - 0.01), yr, zr - 0.006], [w * 0.24, h, 0.05], [], 0.012); }
  });
  // Grille and plates.
  const gy = y0 + (s.grilleY ?? s.lampY ?? 0.68) * yf, inner = s.grilleW ?? 0.9;
  if (s.grille === "wide") { skin.box("dark", 0x070708, [0, gy, zf + 0.004], [inner, s.grilleH ?? 0.13, 0.04], [], 0.01); for (let i = 0; i < 4; i++) skin.box("metal", s.chrome ? 0xcfcfcf : 0x2c2d31, [0, gy - 0.045 + i * 0.03, zf + 0.026], [inner * 0.96, 0.007, 0.012]); if (s.chrome) skin.box("metal", 0xe0e0e0, [0, gy, zf - 0.004], [inner + 0.03, (s.grilleH ?? 0.13) + 0.03, 0.04], [], 0.01); }
  else if (s.grille === "kidney") skin.pair((q) => { skin.box("metal", 0xd8d8d8, [q * 0.085, gy, zf + 0.006], [0.155, 0.17, 0.05], [], 0.03); skin.box("dark", 0x050506, [q * 0.085, gy, zf + 0.014], [0.128, 0.142, 0.05], [], 0.025); });
  else if (s.grille === "tall") { skin.box("metal", 0xe2e2e2, [0, gy, zf + 0.012], [0.5, 0.34, 0.07], [], 0.02); skin.box("dark", 0x101114, [0, gy, zf + 0.022], [0.44, 0.28, 0.07], [], 0.01); for (let i = -3; i <= 3; i++) skin.box("metal", 0xcccccc, [i * 0.06, gy, zf + 0.056], [0.008, 0.27, 0.01]); }
  else if (s.grille === "slots") for (let i = -3; i <= 3; i++) skin.box("dark", 0x060607, [i * 0.1, gy, zf + 0.008], [0.055, 0.17, 0.03], [], 0.012);
  const plate = plateGeo(); skin.add("plate", plate, 0xffffff, [0, y0 + s.clear + 0.17, zf + 0.075]); skin.add("plate", plate, 0xffffff, [0, y0 + (s.plateY ?? 0.5) * at.top(L - 0.02), zr - 0.03], [0, Math.PI, 0]);
}
let plateG; const plateGeo = () => (plateG ??= new THREE.BoxGeometry(0.5, 0.11, 0.012));

/** A bar bent around a corner of the car. w: half width, r: corner radius, side: how far it goes back, prof: [y, out] from the bottom up. */
export function wrap(skin, mat, color, w, r, side, z0, dir, prof, spread = 1) {
  const path = []; for (let i = 0; i <= 5; i++) path.push([w * spread, -r - side * (1 - i / 5), 1, 0]); for (let i = 1; i < 8; i++) { const a = (i / 8) * Math.PI / 2; path.push([w * spread - r + Math.cos(a) * r, -r + Math.sin(a) * r, Math.cos(a), Math.sin(a)]); }
  for (let i = 0; i <= 4; i++) path.push([(w * spread - r) * (1 - i / 4), 0, 0, 1]); const full = [...path, ...path.slice(0, -1).reverse().map(([x, y, a, b]) => [-x, y, -a, b])], c = new THREE.Color(color), col = [c.r, c.g, c.b];
  const at = (k, j) => { const [x, z, nx, nz] = full[k], [y, o] = prof[j]; return [x + nx * o, y, z0 + dir * (z + nz * o)]; };
  const nor = (k, j) => { const [, , nx, nz] = full[k], a = prof[Math.max(0, j - 1)], b = prof[Math.min(prof.length - 1, j + 1)], dy = b[0] - a[0], d = b[1] - a[1], l = Math.hypot(dy, d) || 1; return [(nx * dy) / l, -d / l, (dir * nz * dy) / l]; };
  for (let k = 0; k + 1 < full.length; k++) for (let j = 0; j + 1 < prof.length; j++) { const q = [[k, j], [k, j + 1], [k + 1, j + 1], [k + 1, j]], P = q.map((e) => at(...e)), Q = q.map((e) => nor(...e)), o = dir < 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]; for (let i = 0; i < 6; i += 3) skin.tri(mat, P[o[i]], P[o[i + 1]], P[o[i + 2]], Q[o[i]], Q[o[i + 1]], Q[o[i + 2]], col); }
}
/** Bumpers sit in their own skins (at.front, at.back), because they fall off. */
function bumpers(skin, at) {
  const { s, L, z, y0, uf, ur, R } = at; at.front = new Skin(); at.back = new Skin();
  for (const [k, u, dir] of [["front", 0, 1], ["back", L, -1]]) {
    const w = at.half(k === "front" ? 0.06 : L - 0.06), zz = z(u), y = y0 + s.clear + 0.13, B = at[k];
    if (s.bumper === "chrome") { B.box("metal", 0xe8e8e8, [0, y + 0.06, zz + dir * 0.055], [w * 1.98, 0.115, 0.075], [], 0.032); B.pair((q) => { B.box("metal", 0xe8e8e8, [q * (w - 0.0), y + 0.06, zz - dir * 0.09], [0.06, 0.11, 0.3], [], 0.026); B.box("dark", 0x141416, [q * 0.36, y + 0.06, zz + dir * 0.096], [0.06, 0.16, 0.05], [], 0.02); }); }
    else if (s.bumper === "black") { B.box("dark", 0x1c1d20, [0, y + 0.06, zz + dir * 0.045], [w * 2, 0.17, 0.12], [], 0.045); B.pair((q) => B.box("dark", 0x1c1d20, [q * (w - 0.02), y + 0.06, zz - dir * 0.11], [0.1, 0.165, 0.36], [], 0.04)); }
    else { // coloured, part of the body
      const lo = y0 + s.clear - 0.045, hi = y0 + s.clear + Math.min(0.29, at.top(k === "front" ? 0.03 : L - 0.03) * 0.5 - 0.02), m = lerp(lo, hi, 0.5), side = Math.max(0.05, (k === "front" ? uf : L - ur) - R - 0.2);
      wrap(B, "paint", 0xffffff, w + 0.006, 0.17, side, zz + dir * 0.012, dir, [[lo, -0.05], [lo + 0.012, 0.004], [lo + 0.05, 0.02], [m, 0.026], [hi - 0.03, 0.016], [hi, -0.02]]);
      if (dir > 0) { const h = (hi - lo) * 0.42; B.box("dark", 0x070708, [0, lo + 0.05 + h / 2, zz + 0.034], [w * 1.12, h, 0.02], [], 0.008); for (let i = 0; i < 3; i++) B.box("dark", 0x2a2b30, [0, lo + 0.07 + i * h * 0.3, zz + 0.046], [w * 1.1, 0.008, 0.006]); B.pair((q) => B.box("dark", 0x070708, [q * (w - 0.2), lo + 0.05 + h * 0.45, zz + 0.026], [0.17, h * 0.8, 0.03], [0, q * 0.25, 0], 0.012)); }
      else { B.box("dark", 0x101013, [0, lo + 0.05, zz - 0.036], [w * 1.25, 0.075, 0.02], [], 0.008); B.pair((q) => B.box("tail", 0xaa1408, [q * (w - 0.17), m + 0.03, zz - 0.036], [0.14, 0.025, 0.01], [0, -q * 0.12, 0])); }
    }
  }
}

// ---------- wheels ----------
/** A wheel lies along x. style: number of the rim, w: width */
export function buildWheel(r, w, style = {}) {
  const k = new Skin(), rim = r * (style.rim ?? 0.66), pts = [[rim, -w / 2], [r * 0.93, -w / 2], [r * 0.985, -w * 0.4], [r, -w * 0.25], [r, w * 0.25], [r * 0.985, w * 0.4], [r * 0.93, w / 2], [rim, w / 2]].map(([x, y]) => new THREE.Vector2(x, y));
  k.add("dark", new THREE.LatheGeometry(pts, 28), RUBBER, [], [0, 0, Math.PI / 2]);
  const c = style.color ?? 0xb9bdc4, mat = style.mat ?? "metal", lip = new THREE.LatheGeometry([[rim * 0.86, -w * 0.3], [rim * 0.93, w * 0.42], [rim * 1.0, w * 0.5], [rim * 1.03, w * 0.47]].map(([x, y]) => new THREE.Vector2(x, y)), 28);
  for (const q of [1, -1]) {
    k.add(mat, lip, style.lip ?? c, [], [0, 0, (-q * Math.PI) / 2]); const face = q * w * (0.36 - (style.dish ?? 0) * 0.25); // both sides look the same: the left and the right wheel share one model
    if (style.type === "steel" || !style.type) { k.add(mat, new THREE.LatheGeometry([[0.001, 0.02], [rim * 0.3, 0.022], [rim * 0.42, -0.005], [rim * 0.7, 0.012], [rim * 0.95, -0.02]].map(([x, y]) => new THREE.Vector2(x, y)), 24), c, [face, 0, 0], [0, 0, (-q * Math.PI) / 2]); for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; k.cyl("dark", 0x08080a, [face + q * 0.008, Math.sin(a) * rim * 0.62, Math.cos(a) * rim * 0.62], [rim * 0.1, rim * 0.1, 0.012, 8], [0, 0, Math.PI / 2]); } }
    else { k.cyl("dark", 0x0a0a0c, [face - q * 0.05, 0, 0], [rim * 0.95, rim * 0.95, 0.01, 24], [0, 0, Math.PI / 2]); const n = style.n ?? 5, sp = style.sp ?? 0.16; for (let i = 0; i < n; i++) for (const e of style.type === "twin" ? [-0.13, 0.13] : [0]) { const a = (i / n) * 6.283 + e, t = style.type === "mesh" ? 0.3 : 0; for (const v of t ? [t, -t] : [0]) k.box(mat, c, [face + q * 0.0, Math.cos(a) * rim * 0.55, Math.sin(a) * rim * 0.55], [0.03 + (style.fat ?? 0), rim * 0.92, rim * sp], [a + v, 0, 0], 0.008); } }
    k.cyl(style.type ? mat : "metal", style.cap ?? c, [face + q * 0.015, 0, 0], [rim * 0.17, rim * 0.2, 0.05, 14], [0, 0, (-q * Math.PI) / 2]);
  }
  k.cyl("dark", 0x3a3a3e, [0, 0, 0], [rim * 0.72, rim * 0.72, 0.03, 20], [0, 0, Math.PI / 2]);
  return k;
}
export { Skin };
