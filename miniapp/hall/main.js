// The 3D hall: controls, camera, what is on screen, and the link between the room and the games.
// The games are the usual ones: same API, same balances, same group tables as in the chat.
import * as THREE from "./vendor/three.min.js";
import { buildWorld, environment, fmt, isNewYear, ROOM, SYMS } from "./world.js";
import { Avatar, croupiers, EMOTES, HATS, SUITS } from "./people.js";
import { Particles } from "./gfx.js";
import { Room, Voice } from "./net.js";
import * as sound from "./sound.js";

const SUPABASE_URL = "https://ojadoyxeahepycpmjuvf.supabase.co";
// Publishable key: public by design.
const SUPABASE_KEY = "sb_publishable_J56z68XYw4Qn1nuivKO1Dw_zEb2zaEu";
const FN = window.__casinoApi ?? `${SUPABASE_URL}/functions/v1/casino-bot`;

const PI = Math.PI;
const tg = window.Telegram?.WebApp;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const params = new URLSearchParams(location.search);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(`hall.${k}`)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(`hall.${k}`, JSON.stringify(v)); } catch { /* private mode */ } } };

function haptic(kind) {
  try { if (kind === "tap") tg.HapticFeedback.impactOccurred("light"); else if (kind === "hit") tg.HapticFeedback.impactOccurred("medium"); else tg.HapticFeedback.notificationOccurred(kind); } catch { /* not in Telegram */ }
}
let toastT;
function toast(text, ms = 2600) { if (!text) return; $("toast").textContent = text; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), ms); }

// ---------------------------------------------------------------- server
let me = null, clockSkew = 0, jackpot = null, holdBalance = null;
const now = () => Date.now() + clockSkew;
async function api(game, action = "state", extra = {}) {
  const res = await fetch(`${FN}/app`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ initData: tg?.initData ?? "", game, action, ...extra }) });
  const r = await res.json();
  if (r.now) clockSkew = r.now - Date.now();
  if (r.me) me = r.me;
  if (r.jackpot) { jackpot = r.jackpot; world?.jackpot.set(jackpot.pool); }
  drawBalance();
  return r;
}
function drawBalance() { const v = holdBalance ?? me?.balance; $("bal").textContent = `${fmt(v ?? 0)} ₴`; $("bal").classList.toggle("poor", (v ?? 0) < 500); }

// ---------------------------------------------------------------- scene
let renderer, scene, camera, world, room = null, voice = null, player, coins, paper;
const people = new Map(); // sid → { a: Avatar, info, tag, net }
const npcs = [];
const keys = new Set();
let started = false, focus = null, path = null, pending = null, near = null, quality;
const cam = { yaw: 0, pitch: 0.3, dist: 5.6, pos: new THREE.Vector3(0, 2.6, 12), look: new THREE.Vector3(0, 1.5, 0), fov: 58, shift: 0 };
const joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 };
const QUALITY = [{ dpr: 0.8, mirror: 0 }, { dpr: 1.15, mirror: 0 }, { dpr: 1.5, mirror: 0.4 }, { dpr: 2, mirror: 0.5 }];

function initScene() {
  renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x0a0608); scene.fog = new THREE.Fog(0x140b10, 20, 46);
  scene.environment = environment(renderer); scene.environmentIntensity = 0.55;
  camera = new THREE.PerspectiveCamera(58, 1, 0.08, 60); camera.layers.enable(1);
  world = buildWorld(scene);
  npcs.push(...croupiers(scene));
  coins = new Particles(scene, 260, new THREE.CylinderGeometry(0.075, 0.075, 0.016, 12), new THREE.MeshStandardMaterial({ color: 0xffc84a, metalness: 1, roughness: 0.22, emissive: 0x8a5200, emissiveIntensity: 0.5 }), { gravity: 9.5 });
  paper = new Particles(scene, 320, new THREE.PlaneGeometry(0.1, 0.06), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), { gravity: 2.2, spin: 7, life: 5 });
  // Compile and upload everything now, behind the curtain, so the first steps don't stutter.
  setQuality(params.has("q") ? Number(params.get("q")) : store.get("q", (devicePixelRatio || 1) >= 2 ? 3 : 2));
  scene.traverse((o) => { if (!o.isSprite && !o.isPoints && o.material?.vertexColors) o.updateMatrix(); });
}
function setQuality(q) {
  quality = clamp(q, 0, 3);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, QUALITY[quality].dpr));
  world.floor.enabled = QUALITY[quality].mirror > 0;
  resize();
}
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  const p = renderer.getPixelRatio(), m = QUALITY[quality].mirror || 0.1;
  world.floor.resize(w * p * m, h * p * m);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------- walking
const RADIUS = 0.34;
function collide(p) {
  for (const c of world.colliders) {
    if (c.r) { const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), r = c.r + RADIUS; if (d < r && d > 1e-4) { p.x = c.x + (dx / d) * r; p.z = c.z + (dz / d) * r; } }
    else if (p.x > c.x0 - RADIUS && p.x < c.x1 + RADIUS && p.z > c.z0 - RADIUS && p.z < c.z1 + RADIUS) {
      const s = [p.x - (c.x0 - RADIUS), c.x1 + RADIUS - p.x, p.z - (c.z0 - RADIUS), c.z1 + RADIUS - p.z], k = s.indexOf(Math.min(...s));
      if (k === 0) p.x = c.x0 - RADIUS; else if (k === 1) p.x = c.x1 + RADIUS; else if (k === 2) p.z = c.z0 - RADIUS; else p.z = c.z1 + RADIUS;
    }
  }
  p.x = clamp(p.x, ROOM.x0 + 0.6, ROOM.x1 - 0.6); p.z = clamp(p.z, ROOM.z0 + 0.7, ROOM.z1 - 0.7);
  return p;
}
const free = (x, z) => { const p = collide({ x, z }); return Math.hypot(p.x - x, p.z - z) < 0.02; };
function clear(a, b) { const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.2); for (let i = 1; i < n; i++) if (!free(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false; return true; }
/** Shortest way around the furniture on a half-metre grid, then straightened. */
function route(from, to) {
  to = collide({ ...to });
  if (clear(from, to)) return [to];
  const S = 0.5, W = Math.ceil((ROOM.x1 - ROOM.x0) / S), H = Math.ceil((ROOM.z1 - ROOM.z0) / S);
  const cell = (p) => clamp(Math.floor((p.z - ROOM.z0) / S), 0, H - 1) * W + clamp(Math.floor((p.x - ROOM.x0) / S), 0, W - 1);
  const mid = (k) => ({ x: ROOM.x0 + ((k % W) + 0.5) * S, z: ROOM.z0 + (Math.floor(k / W) + 0.5) * S });
  const s = cell(from), g = cell(to), prev = new Map([[s, -1]]);
  let layer = [s];
  while (layer.length && !prev.has(g)) {
    const next = [];
    for (const k of layer) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const x = (k % W) + dx, z = Math.floor(k / W) + dz, n = z * W + x;
      if (x < 0 || z < 0 || x >= W || z >= H || prev.has(n)) continue;
      const m = mid(n); if (n !== g && !free(m.x, m.z)) continue;
      prev.set(n, k); next.push(n);
    }
    layer = next;
  }
  if (!prev.has(g)) return [to];
  const pts = [to]; for (let k = prev.get(g); k !== s && k !== -1 && k !== undefined; k = prev.get(k)) pts.push(mid(k));
  pts.reverse();
  const out = []; let at = from, i = 0;
  while (i < pts.length) { let j = pts.length - 1; while (j > i && !clear(at, pts[j])) j--; out.push(pts[j]); at = pts[j]; i = j + 1; }
  return out;
}
function walkTo(x, z, st = null) { path = route(player, { x, z }); pending = st; }
const inReach = (s, p) => (s.zr ? Math.abs(p.x - s.x) < s.r && Math.abs(p.z - s.z) < s.zr : Math.hypot(p.x - s.x, p.z - s.z) < s.r);

let stepAcc = 0, lastSent = { h: 0, v: 0, t: 0 };
function movePlayer(dt) {
  let vx = 0, vz = 0;
  const kx = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0), ky = (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) - (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0);
  const jx = clamp(joy.x + kx, -1, 1), jy = clamp(joy.y + ky, -1, 1), mag = Math.min(1, Math.hypot(jx, jy));
  if (!focus && mag > 0.12) {
    path = pending = null;
    const c = Math.cos(cam.yaw), s = Math.sin(cam.yaw); // yaw 0 looks north (−z)
    vx = jx * c + jy * s; vz = -jx * s + jy * c;
    const v = 3.7 * mag / (Math.hypot(vx, vz) || 1); vx *= v; vz *= v;
    cam.yaw -= jx * dt * 1.35; // the view slowly turns after you
  } else if (path?.length) {
    const p = path[0], dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz);
    if (d < 0.14) { path.shift(); if (!path.length) { path = null; arrive(); } }
    else { const v = Math.min(3.7, d * 9); vx = (dx / d) * v; vz = (dz / d) * v; if (!focus && (d > 1.4 || path.length > 1)) { const want = Math.atan2(-dx, -dz), dd = ((want - cam.yaw + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI; cam.yaw += dd * dt * 1.1; } }
  }
  const v = Math.hypot(vx, vz);
  if (v > 0.05) {
    const p = collide({ x: player.x + vx * dt, z: player.z + vz * dt });
    player.x = p.x; player.z = p.z; player.h = Math.atan2(vx, vz);
    stepAcc += v * dt; if (stepAcc > 0.95) { stepAcc = 0; sound.play("step"); }
  }
  player.speed = v;
  // Tell the others only when the walk changes, plus a sync once a second on the way.
  const t = performance.now(), turn = Math.abs(((player.h - lastSent.h + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI);
  const moving = v > 0.05, was = lastSent.v > 0.05;
  if (moving !== was || (moving && t - lastSent.t > 150 && (turn > 0.14 || Math.abs(v - lastSent.v) > 0.7 || t - lastSent.t > 900))) sendMove();
}
function sendMove() { lastSent = { h: player.h, v: player.speed, t: performance.now() }; room?.send("mv", { x: +player.x.toFixed(2), z: +player.z.toFixed(2), h: +player.h.toFixed(2), v: +player.speed.toFixed(1) }); }
function arrive() { const s = pending; pending = null; if (s) { player.h = s.stand[2]; enter(s); } }

function updateOthers(dt, t) {
  for (const o of people.values()) {
    const n = o.net;
    if (n.v > 0.05 && t - n.at < 2.5) { const p = collide({ x: n.x + Math.sin(n.h) * n.v * dt, z: n.z + Math.cos(n.h) * n.v * dt }); n.x = p.x; n.z = p.z; } else n.v = 0;
    const dx = n.x - o.a.x, dz = n.z - o.a.z, d = Math.hypot(dx, dz);
    if (d > 5) o.a.place(n.x, n.z, n.h);
    else { const k = Math.min(1, dt * 9); o.a.x += dx * k; o.a.z += dz * k; o.a.h = n.h; }
    o.a.speed = Math.max(n.v, d > 0.08 ? Math.min(3.7, d * 6) : 0);
    o.a.update(dt, t);
  }
}

// ---------------------------------------------------------------- camera
const V = new THREE.Vector3(), V2 = new THREE.Vector3();
function sheetHeight() { return $("sheet").classList.contains("on") ? $("sheet").offsetHeight : 0; }
function viewOf(st) {
  if (st.game === "rl") return rl.mode === "wheel" ? { look: [-6.85, 1.0, -4.4], dir: [0, 1.15, 0.8], w: 2.15, h: 2.1 } : { look: [-4.39, 0.93, -4.32], dir: [0, 1.4, 0.7], w: 3.02, h: 1.9 };
  if (st.game === "bar") return null;
  return st.view;
}
function moveCamera(dt, snap = false) {
  const W = innerWidth, H = innerHeight, k = snap ? 1 : 1 - Math.exp(-dt * (focus ? 4.2 : 7));
  let fov = W > H ? 46 : 60, shift = 0;
  const view = focus && viewOf(focus);
  if (view) {
    fov = 60;
    const top = 64 + safeTop, vis = Math.max(120, H - sheetHeight() - top), th = Math.tan((fov * PI) / 360);
    const d = Math.max(view.h / 2 / ((th * vis) / H), view.w / 2 / ((th * W) / H));
    V.set(...view.look); V2.set(...view.dir).normalize().multiplyScalar(d).add(V);
    V2.y = Math.min(V2.y, ROOM.h - 0.45); V2.x = clamp(V2.x, ROOM.x0 + 0.4, ROOM.x1 - 0.4); V2.z = clamp(V2.z, ROOM.z0 + 0.4, ROOM.z1 - 0.4);
    shift = H / 2 - (top + vis / 2);
  } else {
    const sway = player.beer >= 3 ? Math.min(1, (player.beer - 2) * 0.5) : 0, tt = performance.now() / 1000;
    const yaw = cam.yaw + Math.sin(tt * 0.9) * 0.16 * sway, pitch = cam.pitch + Math.sin(tt * 1.3) * 0.05 * sway;
    V.set(player.x, 1.55, player.z);
    V2.set(player.x + Math.sin(yaw) * Math.cos(pitch) * cam.dist, 1.55 + Math.sin(pitch) * cam.dist, player.z + Math.cos(yaw) * Math.cos(pitch) * cam.dist);
    V2.x = clamp(V2.x, ROOM.x0 + 0.5, ROOM.x1 - 0.5); V2.z = clamp(V2.z, ROOM.z0 + 0.6, ROOM.z1 - 0.6); V2.y = clamp(V2.y, 0.4, ROOM.h - 0.6);
    V.x -= Math.sin(yaw) * 1.2; V.z -= Math.cos(yaw) * 1.2; // look a little ahead of the character
    shift = -H * 0.03 + sheetHeight() * 0.4;
    cam.roll = Math.sin(tt * 1.1) * 0.06 * sway;
  }
  cam.pos.lerp(V2, k); cam.look.lerp(V, k); cam.fov += (fov - cam.fov) * k; cam.shift += (shift - cam.shift) * k;
  camera.position.copy(cam.pos); camera.up.set(0, 1, 0); camera.lookAt(cam.look);
  if (!focus && cam.roll) camera.rotateZ(cam.roll);
  camera.fov = cam.fov; camera.setViewOffset(W, H, 0, cam.shift, W, H); camera.updateMatrixWorld();
}

// ---------------------------------------------------------------- name tags, speech, floating emoji
function makeTag(info, mine) {
  const d = document.createElement("div"); d.className = `tag${mine ? " mine" : ""}`;
  d.innerHTML = `<div class="say"></div><div class="nm">${esc(info.name)}</div>`;
  $("tags").append(d); return d;
}
function say(o, text) { const s = o.tag.querySelector(".say"); s.textContent = text; s.classList.add("on"); clearTimeout(o.sayT); o.sayT = setTimeout(() => s.classList.remove("on"), 4500 + text.length * 40); }
function emote(o, key) {
  if (!EMOTES[key]) return;
  o.a.play(key);
  for (let i = 0; i < 4; i++) setTimeout(() => { const e = document.createElement("i"); e.className = "fly"; e.textContent = EMOTES[key]; e.style.setProperty("--dx", `${(Math.random() - 0.5) * 90}px`); o.tag.append(e); setTimeout(() => e.remove(), 1900); }, i * 170);
  if (key === "money") { V.set(o.a.x, 2.1, o.a.z); paper.burst(V, 36, { up: 3.4, spread: 1.7, colors: ["#6fcf7f", "#9be3a6", "#3f9d55", "#e8f5df"] }); }
  const d = Math.hypot(o.a.x - player.x, o.a.z - player.z); sound.play("pop", clamp(1 - d / 12, 0, 1));
}
function project(v) { V2.copy(v).project(camera); return { x: ((V2.x + 1) / 2) * innerWidth, y: ((1 - V2.y) / 2) * innerHeight, z: V2.z }; }
function placeTags() {
  const all = [[mine, player], ...[...people.values()].map((o) => [o, o.a])];
  const cut = innerHeight - sheetHeight();
  for (const [o, a] of all) {
    a.headPos(V); const dist = V.distanceTo(camera.position), p = project(V);
    const hide = p.z > 1 || p.x < -60 || p.x > innerWidth + 60 || (o === mine && focus && viewOf(focus)) || p.y > cut || (focus && viewOf(focus) && focus.game !== "bj" && focus.game !== "jp");
    o.tag.style.display = hide ? "none" : "";
    if (!hide) { const s = clamp(5.2 / dist, 0.55, 1.05); o.tag.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${s.toFixed(3)})`; o.tag.style.zIndex = String(Math.round(500 - dist * 10)); }
  }
  const lab = $("labels"), L = focus?.game === "bj" ? world.blackjack.labels : [];
  while (lab.children.length < L.length) lab.append(document.createElement("div"));
  while (lab.children.length > L.length) lab.lastChild.remove();
  L.forEach((l, i) => {
    const el = lab.children[i], p = project(V.set(l.x, l.y, l.z));
    el.className = `lab ${l.seat ? "seat" : ""} ${l.cls ?? ""}`; if (el.dataset.h !== l.html) { el.innerHTML = l.html; el.dataset.h = l.html; }
    el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(-50%,-50%)`;
  });
}

// ---------------------------------------------------------------- big moments
function party(pos, title, sub, size = 1) {
  V.set(pos.x, 1.6, pos.z);
  coins.burst(V, Math.round(70 * size), { up: 6.5, spread: 2.6 });
  paper.burst(V.clone().setY(3.2), Math.round(130 * size), { up: 3, spread: 4.5, radius: 1.4, colors: ["#ff4d5e", "#ffd166", "#6ee7ff", "#ff8ad4", "#8dff9d", "#ffffff"] });
  for (const o of people.values()) if (Math.random() < 0.8) setTimeout(() => o.a.play("cheer"), Math.random() * 500);
  const vol = clamp(1.15 - Math.hypot(pos.x - player.x, pos.z - player.z) / 26, 0.35, 1);
  sound.play(size > 1.5 ? "jackpot" : "win", vol); sound.play("coin", vol);
  if (title) bang(title, sub);
}
let bangT;
function bang(title, sub = "") { const b = $("bang"); b.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}`; b.classList.remove("on"); void b.offsetWidth; b.classList.add("on"); clearTimeout(bangT); bangT = setTimeout(() => b.classList.remove("on"), 3600); }
function feed(html, cls = "") { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; $("feed").prepend(d); while ($("feed").children.length > 3) $("feed").lastChild.remove(); setTimeout(() => d.classList.add("old"), 6500); setTimeout(() => d.remove(), 7200); }

const GAME = { slots: "🎰", blackjack: "🃏", duel: "🎲", roulette: "🎡", poker: "♠️", race: "🐗", crash: "✈️", predict: "🔮" };
/** A finished game somewhere in the group: at a machine here, in the 2D app or right in the chat. */
async function onRound(p) {
  const own = p.id === me?.id;
  if (own && p.game === "slots" && p.app) return; // my own spin is shown by the machine I play
  const o = [...people.values()].find((x) => x.info.id === p.id);
  const m = p.game === "slots" && p.app && String(o?.info.at).startsWith("sl") ? world.slots[Number(o.info.at.slice(2))] : null;
  if (m && m.state === "idle" && p.reels) { m.spin(); sound.play("lever", volumeAt(m.pos)); await m.stop(p.reels, () => sound.play("reel", volumeAt(m.pos))); if (p.mult > 0) m.celebrate(); }
  else await sleep({ roulette: 3600, slots: p.app ? 1800 : 2600 }[p.game] ?? 0);
  // several bets of one player in one round arrive as separate results: show their sum once
  const key = `${p.id}:${p.game}`, sum = onRound.sums ??= new Map();
  if (p.game !== "slots") {
    const s = sum.get(key);
    if (s) { s.bet += p.bet; s.payout += p.payout; return; }
    sum.set(key, p); await sleep(500); sum.delete(key);
  }
  const net = p.payout - p.bet, name = `<b>${esc(p.name)}</b>`, where = p.app || p.game !== "slots" ? "" : " у чаті";
  feed(net > 0 ? `${GAME[p.game] ?? "🎲"} ${name}${where} <em>+${fmt(net)} ₴</em>` : net < 0 ? `${GAME[p.game] ?? "🎲"} ${name}${where} −${fmt(-net)} ₴` : `${GAME[p.game] ?? "🎲"} ${name}${where}: при своїх`, net > 0 ? "up" : "");
  const big = net >= 10000 || (net > 0 && p.payout >= p.bet * 7);
  const at = own ? player : o?.a;
  if (net > 0 && o) o.a.play("cheer");
  if (big) party(at ?? { x: 0, z: 3.4 }, `+${fmt(net)} ₴`, own ? "Це твоє!" : `${p.name} ${p.game === "slots" && p.mult >= 20 ? "зриває 777" : "забирає банк"}`, p.mult >= 20 ? 2 : 1);
  else if (net < 0 && o && -net >= 5000) o.a.play("cry");
}
const volumeAt = (p) => clamp(1 - Math.hypot(p.x - player.x, p.z - player.z) / 12, 0, 1) * 0.7;

// ---------------------------------------------------------------- group games mirrored in 3D
const rl = { round: null, mode: "bets", shown: null, seen: null };
async function pull(game) {
  const s = (pull.s ??= {}), k = (s[game] ??= { busy: false, again: false });
  if (k.busy) { k.again = true; return; }
  k.busy = true;
  try { const r = await api(game); if (r.ok) ({ rl: gotRoulette, bj: gotBlackjack, cr: gotCrash, rc: gotRace })[game](r); } catch { /* the next ping tries again */ }
  await sleep(250); k.busy = false; if (k.again) { k.again = false; pull(game); }
}
async function gotRoulette(r) {
  const w = world.roulette, round = r.roulette; rl.round = round;
  if (!round) return;
  if (round.status === "open") { if (rl.betsN !== undefined && round.bets.length > rl.betsN) sound.play("chip", volumeAt(w)); rl.betsN = round.bets.length; w.clearResult(); w.setBets(round.bets); rl.mode = "bets"; rl.seen = round.id; if (w.mode === "spin") w.mode = "rest"; }
  else if (round.status === "spinning") { holdBalance ??= me?.balance ?? null; w.setBets(round.bets); w.spin(); rl.mode = "wheel"; rl.seen = round.id; }
  else if (round.status === "done" && rl.shown !== round.id) {
    rl.shown = round.id; w.setBets(round.bets);
    if (rl.seen === round.id) {
      holdBalance ??= me?.balance ?? null; rl.mode = "wheel";
      await w.land(round.result); sound.play("chip", volumeAt(w));
      holdBalance = null; drawBalance();
      if (rl.round?.id === round.id) { const won = round.bets.filter((b) => b.payout); if (won.length && focus?.game === "rl") coins.burst(V.set(w.x + 0.6, 1.1, w.z), 26, { up: 3.2, spread: 1.2 }); setTimeout(() => { if (rl.round?.id === round.id) rl.mode = "bets"; }, 2200); }
    } else w.rest(round.result);
  }
}
function gotBlackjack(r) {
  const t = r.table, bj = world.blackjack;
  if (bj.setTable(t) && t) sound.play("card", volumeAt(bj) + 0.1);
  for (const l of bj.labels) if (l.seat) {
    const s = l.seat, turn = t.status === "playing" && t.turnId === s.id, net = (s.payout ?? 0) - s.bet;
    l.cls = turn ? "turn" : t.status === "finished" ? (net > 0 ? "win" : net < 0 ? "lose" : "") : "";
    l.html = `<b>${s.id === me?.id ? "Ти" : esc(s.name)}</b>${s.hand.length ? `<u>${s.total}</u>` : ""}<br>${t.status === "finished" ? `${net > 0 ? "+" : ""}${fmt(net)} ₴` : `${fmt(s.bet)} ₴`}`;
  }
}
const cr = { d: null, last: null, history: [] };
function gotCrash(r) { cr.d = r.crash; cr.history = r.history ?? cr.history; }
function tickCrash() {
  const r = cr.d, scr = world.screen;
  if (!r) { scr.data = { phase: null, history: cr.history }; return; }
  let ph = r.status;
  if (ph === "betting" && now() >= r.startsAt) ph = r.bets.length ? "flying" : "betting";
  const m = ph === "crashed" ? r.crash ?? 100 : ph === "flying" ? Math.max(100, Math.floor(100 * Math.exp(0.00007 * (now() - r.startsAt)))) : 100;
  scr.data = { phase: ph === "cancelled" ? null : ph, m, left: Math.max(0, Math.ceil((r.startsAt - now()) / 1000)), bets: r.bets, history: cr.history };
  world.plane.hidden = !!focus && focus.game !== "cr"; // it would fly right past the close-up camera
  if (ph === "flying") world.plane.fly(m); else if (ph === "crashed") world.plane.crash(); else world.plane.off();
  const key = `${r.id}:${ph}`;
  if (key !== cr.last) { if (cr.last?.startsWith(`${r.id}:`)) { const v = Math.max(0.35, volumeAt({ x: 0, z: -9 })); if (ph === "flying") sound.play("takeoff", v); if (ph === "crashed") { sound.play("gone", v); if (focus?.game === "cr") haptic("hit"); } } cr.last = key; }
}
setInterval(() => { if (started && grouped && !document.hidden && cr.d && world.screen.data?.phase === "flying") pull("cr"); }, 3000);
setInterval(() => { if (started && !document.hidden && grouped) { pull("rl"); pull("bj"); pull("cr"); } }, 20000);

// ---------------------------------------------------------------- stations: walk up, sit down, play
const FRAMES = { rl: ["index.html", "rl", 0.5], bj: ["index.html", "bj", 0.27], cr: ["index.html", "cr", 0.5], pk: ["poker.html", "pk", 0.84] };
let grouped = false;
/** Boar races run on their own page; the hall only calls people there. */
let raceSeen = null;
function gotRace({ race: r }) {
  if (!r || raceSeen === r.id) return; raceSeen = r.id;
  const left = Math.round((r.startsAt - now()) / 1000);
  if (r.status !== "betting" || left < 5) return;
  feed(`🐗 ${r.kind === "evening" ? "Вечірній заїзд" : "Заїзд"} за ${left > 90 ? `${Math.round(left / 60)} хв` : `${left} с`}, ставки відкрито`, "up"); if (!focus && started) toast("🐗 На Кабанодромі приймають ставки! Вхід праворуч від великого екрана", 5000);
}
/** A free place at a station: the first player gets the middle, the next ones stand beside. */
function standAt(s) {
  const [x, z, h] = s.stand;
  if (s.game === "sl") return s.stand;
  for (const k of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4]) {
    let p;
    if (s.game === "bj") { const a = k / 2.5; p = [5.3 + Math.sin(a) * 2.5, -4.75 + Math.cos(a) * 2.5, PI + a]; } // around the arc
    else p = [x - Math.cos(h) * k, z + Math.sin(h) * k, h];
    if (![...people.values()].some((o) => Math.hypot(o.net.x - p[0], o.net.z - p[1]) < 0.6)) return p;
  }
  return s.stand;
}
function enter(s) {
  if (focus) return;
  if (s.game === "bar") return drink();
  if (!grouped && (FRAMES[s.game] || s.game === "rc")) { toast("Ця гра йде на всю групу. Напиши /hall у групі й зайди звідти"); return; }
  if (s.game === "rc") { haptic("hit"); room?.leave(); voice?.stop(); location.href = `race.html?from=hall${location.hash}`; return; }
  if (s.game === "sl" && [...people.values()].some((o) => o.info.at === s.id)) { toast("Цей автомат зайнятий, поруч є вільні"); return; }
  focus = s; path = pending = null; joy.x = joy.y = 0; near = null;
  player.place(...standAt(s)); player.speed = 0; sendMove();
  player.root.visible = s.game === "jp";
  if (s.sign) s.sign.visible = false;
  room?.update({ at: s.id }); haptic("tap"); sound.play("tap");
  document.body.classList.add("playing"); closePops();
  const f = FRAMES[s.game], sheet = $("sheet"), body = $("sheetBody");
  $("sheetTitle").textContent = s.name;
  if (f) {
    const hh = Math.max(s.game === "bj" ? 205 : 0, Math.round(innerHeight * f[2]));
    body.innerHTML = `<iframe title="${esc(s.name)}" src="${f[0]}?embed=1&tab=${f[1]}${location.hash}" allow="autoplay"></iframe>`; sheet.style.height = `${hh}px`;
  } else { sheet.style.height = "auto"; s.game === "sl" ? drawSlots() : drawJackpot(); }
  sheet.classList.add("on");
  try { tg?.BackButton?.show(); } catch { /* old client */ }
}
function leaveStation() {
  if (!focus || spinning) return;
  if (focus.sign) focus.sign.visible = true;
  focus = null; player.root.visible = true; room?.update({ at: null });
  $("sheet").classList.remove("on"); document.body.classList.remove("playing");
  setTimeout(() => { if (!focus) $("sheetBody").innerHTML = ""; }, 300);
  cam.yaw = player.h + PI; haptic("tap");
  api("sl").catch(() => {});
}

// ---- 🎰 native: the machine in the room is the machine you play ----
const BETS = [100, 500, 1000, 5000, 10000];
let bet = store.get("bet", 500), freeN = 1, spinning = false, slotNote = "";
function drawSlots() {
  if (focus?.game !== "sl") return;
  const free_ = me?.freeSpins ?? 0, dis = spinning ? "disabled" : "";
  freeN = clamp(freeN, 1, Math.max(1, free_));
  const picks = free_ > 1 ? [...new Set([1, 5, 10, 50].filter((n) => n < free_).concat(Math.min(free_, 1000)))] : [];
  $("sheetBody").innerHTML = `<div class="pad"><div class="note">${slotNote || "777 платить ×20 · три однакові ×7 · дві сімки ×2"}</div>
    <div class="chips">${BETS.map((b) => `<button data-bet="${b}" class="${b === bet ? "sel" : ""}" ${dis}>${b >= 1000 ? `${b / 1000}к` : b}</button>`).join("")}</div>
    ${picks.length ? `<div class="chips free">${picks.map((n) => `<button data-free="${n}" class="${n === freeN ? "sel" : ""}" ${dis}>🎟 ${n === free_ ? `усі ${n}` : n}</button>`).join("")}</div>` : ""}
    <div class="go"><button class="main" data-spin="spin" ${dis}>Крутити<small>${fmt(bet)} ₴</small></button>${free_ ? `<button class="alt" data-spin="free" ${dis}>Фріспін<small>як ${fmt(freeN * 100)} ₴</small></button>` : ""}
    ${!free_ && (me?.balance ?? 0) < bet ? `<button class="alt" data-wallet="${me?.canDeposit ? "deposit" : "bonus"}">${me?.canDeposit ? "Депозит" : "Бонус"}<small>${me?.canDeposit ? "+100 000 ₴" : "раз на добу"}</small></button>` : ""}</div></div>`;
}
async function spin(kind) {
  if (spinning || focus?.game !== "sl") return;
  const s = focus, m = world.slots[s.index];
  if (m.state !== "idle") return;
  sound.unlock(); spinning = true; slotNote = "Крутимо…";
  holdBalance = me?.balance ?? null; if (kind === "spin" && holdBalance >= bet) holdBalance -= bet;
  m.spin(); sound.play("lever"); haptic("hit"); drawSlots(); drawBalance();
  const ticks = setInterval(() => sound.play("tick"), 90);
  let r = null; try { r = await api("sl", kind, kind === "spin" ? { bet } : { count: freeN }); } catch { /* handled below */ }
  const got = r?.spin;
  await m.stop(got?.reels ?? ["🍇", "🍋", "BAR"], (i) => { sound.play("reel"); haptic("tap"); if (i === 2) clearInterval(ticks); });
  clearInterval(ticks); holdBalance = null; drawBalance(); spinning = false;
  if (!got) { slotNote = r?.alert ?? "Немає зв'язку, спробуй ще раз"; toast(slotNote); }
  else if (got.mult > 0) {
    m.celebrate(got.mult >= 20 ? 8 : 4); haptic("success"); slotNote = `<b class="up">+${fmt(got.payout)} ₴</b> · ×${got.mult}`;
    if (got.mult >= 7) party(m.pos, `+${fmt(got.payout)} ₴`, got.mult >= 20 ? "ДЖЕКПОТ 777" : "Три однакові", got.mult >= 20 ? 2 : 1);
    else { sound.play("win", 0.7); sound.play("coin"); coins.burst(V.copy(m.pos).setY(1.0), 24, { up: 3, spread: 0.9, dir: new THREE.Vector3(1.2, 0, 0) }); }
  } else { slotNote = got.free ? "Мимо. Фріспін згорів" : `Мимо · −${fmt(got.bet)} ₴`; sound.play("lose", 0.6); }
  drawSlots();
}

function drawJackpot() {
  const j = jackpot, left = j ? Math.max(0, j.nextDrawAt - now()) : 0, h = Math.floor(left / 3600e3), mi = Math.floor((left % 3600e3) / 60e3);
  $("sheetBody").innerHTML = `<div class="pad">${j ? `<div class="pool">${fmt(j.pool)} ₴</div>
    <p>Розіграш за <b>${h} год ${mi} хв</b>. Банк забере один випадковий гравець із тих, хто робив ставки. Зараз таких: <b>${j.players}</b>.</p>
    ${j.last ? `<p class="dim">Минулого разу: ${esc(j.last.name)}, ${fmt(j.last.amount)} ₴</p>` : ""}` : `<p>Джекпот є в кожної групи. Зайди в зал кнопкою з групи, щоб побачити банк.</p>`}</div>`;
}

// ---- 🍺 ----
let sober;
function drink() {
  if (performance.now() - (drink.at ?? -1e9) < 2600) return; drink.at = performance.now();
  player.h = PI / 2; player.setBeer(Math.min(6, player.beer + 1)); sound.play("beer"); haptic("hit"); npcs[3].play("wave");
  room?.update({ beer: player.beer });
  toast(["За рахунок закладу. Будьмо!", "Друге пішло краще за перше", "Підлога трохи пливе…", "Бармен дивиться з повагою", "Ставки після такого не радимо", "Все, бармен більше не наливає"][player.beer - 1]);
  clearInterval(sober); sober = setInterval(() => { player.setBeer(Math.max(0, player.beer - 1)); room?.update({ beer: player.beer }); if (!player.beer) clearInterval(sober); }, 40000);
}

// ---------------------------------------------------------------- interface
let safeTop = 0;
function readSafe() {
  const a = tg?.safeAreaInset ?? {}, b = tg?.contentSafeAreaInset ?? {};
  safeTop = (a.top ?? 0) + (b.top ?? 0);
  document.documentElement.style.setProperty("--st", `${safeTop}px`); document.documentElement.style.setProperty("--sb", `${(a.bottom ?? 0) + (b.bottom ?? 0)}px`);
}
function closePops() { $("emotes").classList.remove("on"); $("chat").classList.remove("on"); $("say").blur(); }
const mine = { a: null, tag: null, info: null };
let suit = store.get("suit", null), hatN = store.get("hat", null);
function setLook() { player.setLook(suit, hatN); store.set("suit", suit); store.set("hat", hatN); room?.update({ suit, hat: hatN }); player.play("cheer"); }

function wireUi() {
  $("emotes").innerHTML = `<div class="em">${Object.entries(EMOTES).map(([k, e]) => `<button data-em="${k}">${e}</button>`).join("")}</div><div class="look"><button data-look="suit">Змінити костюм</button><button data-look="hat">Змінити шапку</button></div>`;
  $("emotes").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return; haptic("tap");
    if (b.dataset.em) { emote(mine, b.dataset.em); room?.send("em", { e: b.dataset.em }); }
    if (b.dataset.look === "suit") { suit = (suit + 1) % SUITS.length; setLook(); } if (b.dataset.look === "hat") { hatN = (hatN + 1) % HATS.length; setLook(); }
  };
  $("bEm").onclick = () => { haptic("tap"); const v = !$("emotes").classList.contains("on"); closePops(); $("emotes").classList.toggle("on", v); };
  $("bChat").onclick = () => { haptic("tap"); const v = !$("chat").classList.contains("on"); closePops(); $("chat").classList.toggle("on", v); if (v) $("say").focus(); };
  $("chat").onsubmit = (e) => { e.preventDefault(); const t = $("say").value.trim().slice(0, 90); $("say").value = ""; closePops(); if (t) { say(mine, t); room?.send("say", { t }); } };
  $("bSnd").onclick = () => { const v = !sound.soundOn(); sound.setSound(v); store.set("snd", v); $("bSnd").classList.toggle("off", !v); haptic("tap"); };
  $("bMic").onclick = toggleMic;
  $("bMenu").onclick = goMenu;
  $("close").onclick = leaveStation;
  $("cta").onclick = () => { if (!near) return; const s = near; if (s.game === "bar") return enter(s); walkTo(s.stand[0], s.stand[1], s); };
  $("bal").onclick = async () => { haptic("tap"); const kind = me?.canDeposit ? "deposit" : "bonus"; const r = await api("wallet", kind).catch(() => null); toast(r?.alert ?? "Немає зв'язку"); if (r?.alert?.startsWith("🎁") || r?.alert?.startsWith("💸")) party(player, r.alert.startsWith("💸") ? "+100 000 ₴" : "+1 000 ₴", "На рахунку"); drawSlots(); };
  $("sheetBody").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return; sound.play("tap");
    if (b.dataset.bet) { bet = Number(b.dataset.bet); store.set("bet", bet); haptic("tap"); drawSlots(); }
    else if (b.dataset.free) { freeN = Number(b.dataset.free); haptic("tap"); drawSlots(); }
    else if (b.dataset.spin) spin(b.dataset.spin);
    else if (b.dataset.wallet) $("bal").onclick();
  };
  try { tg?.BackButton?.onClick(() => (focus ? leaveStation() : goMenu())); tg?.BackButton?.show(); } catch { /* old client */ }

  // left thumb: joystick; anywhere else: drag to look around, tap to walk or to use something
  const gl = $("gl"), look = { id: null };
  gl.addEventListener("pointerdown", (e) => {
    sound.unlock(); closePops();
    if (focus) return;
    if (joy.id == null && e.pointerType !== "mouse" && e.clientX < innerWidth * 0.5 && e.clientY > innerHeight * 0.58) { joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY; joy.t = performance.now(); $("joy").style.left = `${e.clientX}px`; $("joy").style.top = `${e.clientY}px`; $("joy").classList.add("on"); }
    else if (look.id == null) Object.assign(look, { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
    try { gl.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
  });
  gl.addEventListener("pointermove", (e) => {
    if (e.pointerId === joy.id) {
      const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy, d = Math.hypot(dx, dy), k = Math.min(1, d / 52) / (d || 1);
      joy.x = dx * k; joy.y = dy * k; $("knob").style.transform = `translate(${joy.x * 44}px,${joy.y * 44}px)`;
    } else if (e.pointerId === look.id) {
      if (Math.hypot(e.clientX - look.sx, e.clientY - look.sy) > 9) look.moved = true;
      if (look.moved) { cam.yaw -= (e.clientX - look.x) * 0.0062; cam.pitch = clamp(cam.pitch + (e.clientY - look.y) * 0.004, -0.12, 0.95); }
      look.x = e.clientX; look.y = e.clientY;
    }
  });
  const up = (e) => {
    if (e.pointerId === joy.id) { const tap = Math.hypot(e.clientX - joy.ox, e.clientY - joy.oy) < 9 && performance.now() - joy.t < 250; joy.id = null; joy.x = joy.y = 0; $("joy").classList.remove("on"); $("joy").removeAttribute("style"); $("knob").style.transform = ""; if (tap && e.type === "pointerup") tapAt(e.clientX, e.clientY); }
    else if (e.pointerId === look.id) { look.id = null; if (!look.moved && e.type === "pointerup") tapAt(e.clientX, e.clientY); }
  };
  gl.addEventListener("pointerup", up); gl.addEventListener("pointercancel", up);
  gl.addEventListener("wheel", (e) => { cam.dist = clamp(cam.dist + e.deltaY * 0.004, 2.6, 8); }, { passive: true });
  addEventListener("keydown", (e) => { if (e.target.tagName === "INPUT") return; keys.add(e.code); if ((e.code === "KeyE" || e.code === "Enter") && near && !focus) $("cta").onclick(); if (e.code === "Escape") leaveStation(); });
  addEventListener("keyup", (e) => keys.delete(e.code)); addEventListener("blur", () => keys.clear());
  addEventListener("resize", resize);
  // the game pages inside the sheet ask Telegram for vibration through us
  addEventListener("message", (e) => { if (e.origin !== location.origin) return; try { const m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; if (m?.eventType === "web_app_trigger_haptic_feedback") { const d = m.eventData; if (d.type === "impact") tg.HapticFeedback.impactOccurred(d.impact_style); else if (d.type === "notification") tg.HapticFeedback.notificationOccurred(d.notification_type); } } catch { /* not ours */ } });
}
function goMenu() { room?.leave(); voice?.stop(); location.href = `index.html?menu=1${location.hash}`; }

const ray = new THREE.Raycaster(), ball = new THREE.Sphere(), ndc = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function tapAt(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2); ray.setFromCamera(ndc, camera);
  for (const o of people.values()) { ball.set(V.set(o.a.x, 1.1, o.a.z), 0.6); if (ray.ray.intersectsSphere(ball)) { player.h = Math.atan2(o.a.x - player.x, o.a.z - player.z); emote(mine, "wave"); room?.send("em", { e: "wave" }); sendMove(); return; } }
  let best = null, bd = 1e9;
  for (const s of world.stations) { ball.set(V.set(...s.hit.slice(0, 3)), s.hit[3]); const h = ray.ray.intersectSphere(ball, V2); if (h && h.distanceTo(camera.position) < bd) { bd = h.distanceTo(camera.position); best = s; } }
  const f = ray.ray.intersectPlane(ground, V);
  if (best && (!f || f.distanceTo(camera.position) > bd - 1.2)) { haptic("tap"); return walkTo(best.stand[0], best.game === "bar" ? clamp(player.z, -0.5, 7.7) : best.stand[1], best); }
  if (f && f.x > ROOM.x0 && f.x < ROOM.x1 && f.z > ROOM.z0 && f.z < ROOM.z1) { haptic("tap"); $("spot").style.cssText = `left:${x}px;top:${y}px`; $("spot").classList.remove("on"); void $("spot").offsetWidth; $("spot").classList.add("on"); walkTo(f.x, f.z); }
}
function findNear() {
  let n = null, d = 1e9;
  if (!focus) for (const s of world.stations) if (inReach(s, player)) { const q = Math.hypot(player.x - s.stand[0], s.zr ? 0 : player.z - s.stand[1]); if (q < d) { d = q; n = s; } }
  if (n === near) return; near = n;
  $("cta").classList.toggle("on", !!n); if (n) { $("cta").innerHTML = `<span>${n.ico} ${n.name}</span><b>${n.cta}</b>`; haptic("tap"); }
}

// ---------------------------------------------------------------- voice
async function toggleMic() {
  haptic("tap"); sound.unlock();
  if (!room) { toast("Голос працює, коли заходиш у зал із групи"); return; }
  if (voice.stream) { voice.stop(); micUi(false); return; }
  if (!Voice.supported) { toast("Цей Telegram не дає доступу до мікрофона. Онови застосунок"); return; }
  try { await voice.start(); micUi(true); toast("Тебе чують ті, хто поруч"); }
  catch (e) { micUi(false); toast(e?.name === "NotAllowedError" ? "Дозволь Telegram мікрофон у налаштуваннях телефону" : "Мікрофон недоступний"); }
}
function micUi(v) { $("bMic").classList.toggle("live", v); room?.update({ mic: v }); }

// ---------------------------------------------------------------- others
const AV = /^\d{1,16}\/[0-9a-f]{24}$/;
function addPerson(sid, info) {
  const a = new Avatar(scene, { name: String(info.name ?? "Гравець").slice(0, 40), suit: Number(info.suit) || 0, hat: Number(info.hat) || 0 });
  if (AV.test(info.av ?? "")) a.loadPhoto(`${FN}/avatar/${info.av}`);
  a.place(Number(info.x) || 0, Number(info.z) || 8, Number(info.h) || PI); a.setBeer(Number(info.beer) || 0); a.gesture = null;
  const o = { a, info, tag: makeTag({ name: a.name }), net: { x: a.x, z: a.z, h: a.h, v: 0, at: 0 } };
  o.tag.classList.toggle("mic", !!info.mic); people.set(sid, o); count();
  // tell the newcomer where I really stand (their list has my place as of my last status change)
  setTimeout(sendMove, 200 + Math.random() * 500);
  if (started && performance.now() - startedAt > 3000) { feed(`<b>${esc(a.name)}</b> заходить у зал`); sound.play("door", 0.8); }
  if (voice?.stream) setTimeout(() => voice.call(sid), 600);
}
const count = () => { $("who").textContent = people.size + 1; $("alone").classList.toggle("on", started && !people.size); };
const roomEvents = {
  join: addPerson,
  leave: (sid) => { const o = people.get(sid); if (!o) return; o.a.remove(); o.tag.remove(); people.delete(sid); voice?.gone(sid); count(); },
  look: (sid, info) => { const o = people.get(sid); if (!o) return; o.info = info; o.a.setLook(Number(info.suit) || 0, Number(info.hat) || 0); o.a.setBeer(Number(info.beer) || 0); o.tag.classList.toggle("mic", !!info.mic); },
  status: (ok) => $("who").parentElement.classList.toggle("live", ok),
  msg: (e, p) => {
    if (e === "round") return onRound(p);
    const o = people.get(p.i); if (e === "rtc") return voice?.signal(p); if (!o) return;
    if (e === "mv") { const n = o.net; n.x = clamp(Number(p.x) || 0, ROOM.x0, ROOM.x1); n.z = clamp(Number(p.z) || 0, ROOM.z0, ROOM.z1); n.h = Number(p.h) || 0; n.v = clamp(Number(p.v) || 0, 0, 4); n.at = performance.now() / 1000; }
    else if (e === "em") emote(o, String(p.e)); else if (e === "say") { say(o, String(p.t ?? "").slice(0, 90)); sound.play("pop", 0.5); }
  },
};

// ---------------------------------------------------------------- main loop
let last = 0, startedAt = 0, frames = 0, slow = 0, nyDone = false;
function frame(ms) {
  requestAnimationFrame(frame);
  const raw = clamp((ms - last) / 1000 || 0.016, 0, 0.25), dt = Math.min(0.05, raw), t = ms / 1000; last = ms;
  if (document.hidden) return;
  if (started) movePlayer(raw); // real time, so a slow phone walks as fast as the others see
  else { cam.yaw = Math.sin(t * 0.12) * 0.35; }
  player.update(dt, t); updateOthers(raw, t); for (const n of npcs) n.update(dt, t);
  tickCrash();
  world.screen.active = player.z < -2 || focus?.game === "cr" ? 1 : 0.3;
  for (const u of world.updaters) u(dt, t);
  coins.update(dt); paper.update(dt);
  moveCamera(raw); findNear();
  voice?.update((sid) => { const o = people.get(sid); if (!o) return null; const dx = o.a.x - player.x, dz = o.a.z - player.z, d = Math.hypot(dx, dz); return { dist: d, side: d < 0.3 ? 0 : (dx * Math.cos(cam.yaw) - dz * Math.sin(cam.yaw)) / d }; });
  world.floor.reflect(renderer, scene, camera);
  renderer.render(scene, camera);
  placeTags();
  // step the quality down if the phone can't keep up
  if (started && !params.has("q") && raw < 0.24) { frames++; slow += raw; if (frames >= 90) { const fps = frames / slow; if (fps < 40 && quality > 0) { setQuality(quality - 1); store.set("q", quality); } frames = slow = 0; } }
}
function newYear() {
  if (!isNewYear() || nyDone || !started) return;
  const d = new Date(now() + 2 * 3600e3), y = d.getUTCMonth() === 11 ? d.getUTCFullYear() + 1 : null; if (!y) { nyDone = true; return; }
  const left = Date.UTC(y, 0, 1) - 2 * 3600e3 - now(); // midnight in Kyiv
  if (left <= 10500 && left > 500) bang(String(Math.ceil(left / 1000)), "До Нового року");
  else if (left <= 500) { nyDone = true; const go = (i) => { const a = (i / 8) * 2 * PI; party({ x: Math.cos(a) * 5, z: 1 + Math.sin(a) * 5 }, i ? null : `З Новим ${y} роком!`, i ? "" : "Щасливих ставок", 2); }; for (let i = 0; i < 16; i++) setTimeout(() => go(i), i * 700); }
}

// ---------------------------------------------------------------- start
async function start() {
  if (!tg?.initData) { $("load").innerHTML = `<h1>ПІВНИЙ ДЕП</h1><p>Зал працює всередині Telegram.<br>Напиши <b>/hall</b> у групі з ботом і натисни «Зайти в зал».</p>`; return; }
  tg.ready(); tg.expand(); readSafe();
  for (const [f, a] of [["requestFullscreen"], ["disableVerticalSwipes"], ["setHeaderColor", "#0a0608"], ["setBackgroundColor", "#0a0608"], ["setBottomBarColor", "#0a0608"]]) { try { if (f !== "requestFullscreen" || ["ios", "android"].includes(tg.platform)) tg[f]?.(a); } catch { /* old client */ } }
  for (const e of ["safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged", "viewportChanged"]) try { tg.onEvent(e, readSafe); } catch { /* old client */ }
  await Promise.all(['64px "Russo One"', '64px "Poiret One"'].map((f) => document.fonts.load(f, "АЇ7").catch(() => {})));
  await sleep(30); // let the curtain paint before the heavy part
  const u = tg.initDataUnsafe?.user ?? {};
  suit ??= Math.abs(Number(u.id) || 0) % SUITS.length; hatN ??= isNewYear() ? HATS.indexOf("santa") : (Number(u.id) || 0) % HATS.length;
  try { initScene(); } catch (e) {
    console.error(e); $("load").innerHTML = `<h1>ПІВНИЙ ДЕП</h1><p>Цей телефон не може показати 3D. Усі ігри працюють у звичайному меню.</p><button id="go">Відкрити меню</button>`; $("go").onclick = goMenu; return;
  }
  player = new Avatar(scene, { name: u.first_name ?? "Ти", suit, hat: hatN });
  player.place((Math.random() - 0.5) * 2.2, 8.2 + Math.random() * 1.4, PI); player.root.rotation.y = PI;
  Object.assign(mine, { a: player, tag: makeTag({ name: "Ти" }, true) });
  sound.setSound(store.get("snd", true)); $("bSnd").classList.toggle("off", !sound.soundOn());
  wireUi(); moveCamera(0.016, true);
  renderer.compile(scene, camera); requestAnimationFrame(frame);
  let r = null; for (let i = 0; i < 3 && !r; i++) r = await api("hl").catch(() => sleep(700).then(() => null));
  if (!r?.ok) { $("load").querySelector("p").textContent = r?.alert ?? "Немає зв'язку. Закрий і відкрий зал ще раз"; $("load").classList.add("bad"); return; }
  grouped = !!r.hall?.topic;
  if (AV.test(r.hall?.avatar ?? "")) player.loadPhoto(`${FN}/avatar/${r.hall.avatar}`);
  if (grouped) {
    room = new Room(SUPABASE_URL, SUPABASE_KEY, r.hall.topic, roomEvents);
    voice = new Voice(room, (sid, l) => { const a = sid ? people.get(sid)?.a : player; if (a) a.talk = Math.max(a.talk, l); });
    voice.onEnded = () => micUi(false);
    let told = 0; voice.onFail = (sid) => { if (performance.now() - told < 8000) return; told = performance.now(); toast(`${people.get(sid)?.a.name ?? "Хтось"} тебе не чує: мережа не пускає прямий зв'язок`); };
    for (const [g, topic] of Object.entries(r.topics ?? {})) room.watch(topic, () => pull(g));
    pull("rc");
    // take a seat in the room already now: the curtain shows who is inside
    room.join({ id: me.id, name: me.name, av: r.hall.avatar, suit, hat: hatN, x: player.x, z: player.z, h: player.h, at: null, mic: false, beer: 0 });
  }
  $("load").classList.add("ready"); $("go").disabled = false; $("go").textContent = "Зайти в зал";
  $("go").onclick = () => {
    sound.unlock(); sound.play("door"); haptic("hit"); started = true; startedAt = performance.now(); cam.yaw = 0;
    $("load").classList.add("gone"); document.body.classList.add("in"); setTimeout(() => $("load").remove(), 900); count(); drawBalance();
    if (!store.get("seen", false)) { store.set("seen", true); toast("Лівим пальцем ходиш, правим дивишся. Або просто тисни, куди йти", 5200); }
  };
  setInterval(newYear, 1000);
  addEventListener("pagehide", () => room?.leave());
}
if (params.has("dev")) window.hall = { get world() { return world; }, get player() { return player; }, people, cam, enter: (id) => enter(world.stations.find((s) => s.id === id)), leaveStation, walkTo, party, get room() { return room; }, get voice() { return voice; }, get renderer() { return renderer; }, drink, setQuality, events: roomEvents, mine, emote: (k) => emote(mine, k), onRound, get rl() { return rl; }, cr, now };
start();
