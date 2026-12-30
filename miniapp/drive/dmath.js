// Maths that gives the same bits on every phone and on the server. The standard only promises exact results for
// + - * / and sqrt; Math.sin and friends differ between Safari and Chrome, so the game's physics never calls them.
export const PI = 3.141592653589793, TAU = 6.283185307179586;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const hyp = (x, y) => Math.sqrt(x * x + y * y);

export function dsin(x) {
  x -= Math.floor(x / TAU + 0.5) * TAU; // -PI..PI
  if (x > PI / 2) x = PI - x; else if (x < -PI / 2) x = -PI - x;
  const q = x * x;
  return x * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880 - q / 39916800)))));
}
export const dcos = (x) => dsin(x + PI / 2);
export function datan(x) {
  if (x < 0) return -datan(-x);
  if (x > 1) return PI / 2 - datan(1 / x);
  // One halving step, then a short series.
  const y = x / (1 + Math.sqrt(1 + x * x)), q = y * y;
  return 2 * y * (1 + q * (-1 / 3 + q * (1 / 5 + q * (-1 / 7 + q * (1 / 9 + q * (-1 / 11 + q * (1 / 13 - q / 15)))))));
}
export function datan2(y, x) {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + PI : datan(y / x) - PI;
  return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0;
}

/** Repeatable random numbers (mulberry32). */
export function rng(seed) {
  let a = seed | 0;
  const f = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.save = () => a; f.load = (v) => { a = v | 0; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (n) => Math.floor(f() * n);
  f.pick = (list) => list[Math.floor(f() * list.length)];
  return f;
}
const hash2 = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Smooth value noise, -1..1. */
export function noise2(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export function fbm(x, y, s, oct) { let v = 0, a = 0.5, n = 0; for (let i = 0; i < oct; i++) { v += noise2(x, y, s + i * 17) * a; n += a; a *= 0.5; x = x * 2.03 + 11.7; y = y * 2.03 - 5.3; } return v / n; }
