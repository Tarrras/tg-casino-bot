// The run itself. The server fixes only the order of the finish (from the seed); this file turns the
// seed and that order into the same race on every phone: who leads when, who trips, how close it is.
// Nothing here can change the result.

export const STRAIGHT = 60, RADIUS = 20, WIDTH = 9.6, FINISH_X = 14; // metres, the middle of the track
export const LAP = 2 * STRAIGHT + 2 * Math.PI * RADIUS;
export const LANE_W = 1.38;
export const laneOffset = (lane) => (lane - 2.5) * LANE_W; // lane 1 is the inner one
const GATE = 1.2;       // seconds between the start on the clock and the gate (the result arrives meanwhile)
const WINNER = 25.5;    // the winner's time
const SLOW = 0.3, SLOW_FOR = 2.6; // slow motion around the finish

/** Point of the track: s metres after the finish line, d metres to the outside. dir = heading. */
export function trackAt(s, d, out = {}) {
  s = ((s % LAP) + LAP) % LAP;
  const a = STRAIGHT / 2 - FINISH_X, turn = Math.PI * RADIUS;
  if (s < a) return set(out, FINISH_X + s, RADIUS + d, 0);
  s -= a;
  if (s < turn) return arc(out, STRAIGHT / 2, Math.PI / 2 - s / RADIUS, d);
  s -= turn;
  if (s < STRAIGHT) return set(out, STRAIGHT / 2 - s, -RADIUS - d, Math.PI);
  s -= STRAIGHT;
  if (s < turn) return arc(out, -STRAIGHT / 2, -Math.PI / 2 - s / RADIUS, d);
  return set(out, -STRAIGHT / 2 + s - turn, RADIUS + d, 0);
}
function set(o, x, z, dir) { o.x = x; o.z = z; o.tx = Math.cos(dir); o.tz = -Math.sin(dir); return o; }
function arc(o, cx, a, d) { o.x = cx + Math.cos(a) * (RADIUS + d); o.z = Math.sin(a) * (RADIUS + d); o.tx = Math.sin(a); o.tz = -Math.cos(a); return o; }

/** Small seeded generator (sfc32), fed from the race's seed. */
export function random(seed) {
  let [a, b, c, d] = [0, 8, 16, 24].map((i) => parseInt(seed.slice(i, i + 8), 16) | 0);
  const next = () => { const t = (((a + b) | 0) + d) | 0; d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); c = (c + t) | 0; return (t >>> 0) / 4294967296; };
  for (let i = 0; i < 12; i++) next();
  return next;
}

const N = 260;
/** race: { seed, finish: [lanes], runners: [{ form }] } → the whole run. */
export function makeRun({ seed, finish, runners }) {
  const rnd = random(seed), time = [], lanes = [];
  let t = WINNER;
  finish.forEach((lane, place) => { if (place) t += (place === 1 ? 0.1 : 0.16) + rnd() * (place === 1 ? 0.45 : 0.6); time[lane] = t; });
  for (let lane = 0; lane < runners.length; lane++) {
    const waves = [1, 2, 3, 5].map((k) => ({ k, a: (0.095 / k ** 0.5) * (rnd() * 2 - 1), p: rnd() * 6.28 }));
    const trips = [], n = rnd() < [0.35, 0.55, 0.95][runners[lane].form] ? (rnd() < 0.3 ? 2 : 1) : 0;
    for (let i = 0; i < n; i++) trips.push(0.14 + rnd() * 0.68);
    const speed = (u) => {
      let v = 1; for (const w of waves) v += w.a * Math.sin(w.k * Math.PI * 2 * u + w.p) * Math.min(1, (1 - u) * 9);
      for (const c of trips) { const q = (u - c) / 0.022; v *= 1 - 0.62 * Math.exp(-q * q); }
      return Math.max(0.2, v) * Math.min(1, 0.25 + u * 14);
    };
    const sum = new Float64Array(N + 1); for (let i = 1; i <= N; i++) sum[i] = sum[i - 1] + speed((i - 0.5) / N);
    for (let i = 0; i <= N; i++) sum[i] = (sum[i] / sum[N]) * LAP;
    lanes[lane] = { T: time[lane], sum, trips: trips.map((c) => c * time[lane]), end: (sum[N] - sum[N - 4]) / ((4 / N) * time[lane]), sway: 0.16 + 0.2 * runners[lane].form, p: rnd() * 6.28 };
  }
  const run = { lanes, finish, last: time[finish.at(-1)], total: unwarp(time[finish.at(-1)]) };
  run.lines = commentary(run, runners, rnd);
  return run;
}

/** Seconds since the start on the clock → seconds of the run: everybody sees the finish in the same slow motion. */
export function warp(t) {
  t -= GATE; const a = WINNER - 0.42;
  return t < a ? Math.max(0, t) : t < a + SLOW_FOR ? a + (t - a) * SLOW : a + SLOW_FOR * SLOW + (t - a - SLOW_FOR);
}
function unwarp(r) { const a = WINNER - 0.42; return GATE + (r < a ? r : r < a + SLOW_FOR * SLOW ? a + (r - a) / SLOW : r + SLOW_FOR * (1 - SLOW)); }
export const isSlow = (t) => { t -= GATE; return t > WINNER - 0.42 && t < WINNER - 0.42 + SLOW_FOR; };

/** Where a boar is at r seconds of the run: s along the track, v in m/s, d across it, trip 0…1. */
export function place(run, lane, r, out = {}) {
  const L = run.lanes[lane], u = r / L.T;
  if (u >= 1) { const x = r - L.T, k = 2.1; out.s = LAP + L.end * k * (1 - Math.exp(-x / k)); out.v = L.end * Math.exp(-x / k); }
  else { const f = Math.max(0, u) * N, i = Math.min(N - 1, Math.floor(f)); out.s = L.sum[i] + (L.sum[i + 1] - L.sum[i]) * (f - i); out.v = r <= 0 ? 0 : (L.sum[i + 1] - L.sum[i]) / (L.T / N); }
  out.trip = 0; for (const c of L.trips) { const q = (r - c - 0.1) / 0.55; out.trip = Math.max(out.trip, Math.exp(-q * q)); }
  const go = Math.min(1, r / 3);
  out.d = laneOffset(lane) * (1 - 0.06 * go) + Math.sin(r * 0.9 + L.p) * L.sway * 0.55 * go + Math.sin(r * 2.3 + L.p * 2) * L.sway * 0.18 * go;
  return out;
}

/** Lanes from the first to the last at r seconds of the run. */
export function standings(run, r) {
  return run.lanes.map((L, lane) => ({ lane, s: r >= L.T ? 1e6 - L.T : place(run, lane, r).s })).sort((a, b) => b.s - a.s).map((x) => x.lane);
}

const say = {
  lead: ["{n} виривається вперед!", "{n} обходить усіх!", "Тепер веде {n}!", "{n} бере лідерство за роги. Тобто за ікла!"],
  trip: ["{n} перечепився об власні ноги!", "{n} побачив пиво й загальмував!", "Ой, {n} хитнуло!", "{n} на мить забув, куди біжить!"],
  back: ["Протилежна пряма, {n} попереду!", "Половина кола, веде {n}!"],
  home: ["Фінішна пряма! {n} і {m} поруч!", "Останні метри! {n}, за ним {m}!"],
};
function commentary(run, runners, rnd) {
  const pick = (k, a, b) => say[k][Math.floor(rnd() * say[k].length)].replace("{n}", `«${runners[a].name}»`).replace("{m}", b == null ? "" : `«${runners[b].name}»`);
  const raw = [{ r: 0, text: "Побігли!", w: 9 }], half = LAP * 0.42, home = LAP - 40;
  let lead = null, wasHalf = false, wasHome = false;
  for (let r = 2.5; r < WINNER; r += 0.2) {
    const [a, b] = standings(run, r), s = place(run, a, r).s;
    if (!wasHalf && s > half) { wasHalf = true; raw.push({ r, text: pick("back", a), w: 4 }); }
    if (!wasHome && s > home) { wasHome = true; raw.push({ r, text: pick("home", a, b), w: 8 }); }
    if (a !== lead) { if (lead !== null) raw.push({ r, text: pick("lead", a), w: 3 }); lead = a; }
  }
  run.lanes.forEach((L, i) => L.trips.forEach((r) => raw.push({ r: r + 0.1, text: pick("trip", i), w: 5 })));
  const [a, b] = run.finish, close = run.lanes[b].T - run.lanes[a].T < 0.25;
  raw.push({ r: WINNER + 0.05, text: close ? `Фотофініш! «${runners[a].name}» на п'ятачок попереду!` : `«${runners[a].name}» перемагає!`, w: 10 });
  // Lines need time to be read: the more important one wins the slot.
  const out = []; for (const x of raw.sort((p, q) => q.w - p.w)) if (out.every((y) => Math.abs(y.r - x.r) > 1.9)) out.push(x);
  return out.sort((p, q) => p.r - q.r);
}
