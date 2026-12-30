// The race page: bets, the live race with a TV-style camera, the group in the stand, everybody's own boar.
// The server decides who wins and pays (game "rc"); sim.js turns its result into the run.
import * as THREE from "../hall/vendor/three.min.js";
import { environment, fmt, isNewYear } from "../hall/world.js";
import { Avatar, EMOTES, HATS, SUITS } from "../hall/people.js";
import { Particles } from "../hall/gfx.js";
import { Room, Voice } from "../hall/net.js";
import * as sound from "../hall/sound.js";
import { Boar, COATS, LANE_COLORS, LANE_INK } from "./boar.js";
import { buildTrack, PADDOCK, SEATS } from "./track.js";
import { FINISH_X, isSlow, laneOffset, LAP, makeRun, place, RADIUS, standings, trackAt, warp } from "./sim.js";

const SUPABASE_URL = "https://ojadoyxeahepycpmjuvf.supabase.co";
// Publishable key: public by design.
const SUPABASE_KEY = "sb_publishable_J56z68XYw4Qn1nuivKO1Dw_zEb2zaEu";
const FN = window.__casinoApi ?? `${SUPABASE_URL}/functions/v1/casino-bot`;
const PI = Math.PI, tg = window.Telegram?.WebApp, params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fx = (c) => `×${(c / 100).toFixed(2)}`;
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
function haptic(kind) { try { if (kind === "tap") tg.HapticFeedback.impactOccurred("light"); else if (kind === "hit") tg.HapticFeedback.impactOccurred("medium"); else tg.HapticFeedback.notificationOccurred(kind); } catch { /* not in Telegram */ } }
let toastT; function toast(text, ms = 2600) { if (!text) return; $("toast").textContent = text; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), ms); }

// ---------------------------------------------------------------- server
let S = null, me = null, skew = 0, busy = false;
const now = () => Date.now() + skew;
async function api(action, extra = {}, game = "rc") {
  const res = await fetch(`${FN}/app`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ initData: tg?.initData ?? "", game, action, ...extra }) });
  const r = await res.json();
  if (r.now) skew = r.now - Date.now();
  if (r.me) me = r.me;
  if (r.chips) got(r);
  drawBalance(); return r;
}
/** An action of the player: one at a time, with its answer on screen. */
async function act(action, extra, game) {
  if (busy) return null; busy = true; let r = null;
  try { r = await api(action, extra, game); toast(r.alert); } catch { toast("Немає зв'язку, спробуй ще раз"); }
  busy = false; drawSheet(); return r;
}
let pulling = false, again = false;
async function pull() {
  if (pulling) { again = true; return; } pulling = true;
  try { await api("state"); } catch { /* the next ping or the timer tries again */ }
  await sleep(200); pulling = false; if (again) { again = false; pull(); }
}
function got(r) {
  const before = S?.race; S = r;
  const x = r.race;
  if (x && x.id !== before?.id) {
    lineUp(x);
    if (started && x.status === "betting") { sound.play("bell"); haptic("success"); tab = "bets"; openSheet(true); }
  } else if (x && before && x.bets.length > before.bets.length) sound.play("chip", 0.6);
  if (x?.finish && run?.id !== x.id) { run = makeRun(x); run.id = x.id; }
  drawSheet();
}
function drawBalance() { $("bal").textContent = `${fmt(me?.balance ?? 0)} ₴`; }
function phase() {
  const x = S?.race; if (!x) return "none";
  if (x.settled || x.status === "cancelled") return x.status === "cancelled" ? "cancelled" : seen === x.id && clockOf(x) < run?.total + 1.6 ? "running" : "done";
  const t = now() - x.startsAt; return t < 0 || (!x.bets.length && !x.finish) ? "betting" : t < S.raceMs ? "running" : "done";
}
const clockOf = (x) => (now() - x.startsAt) / 1000; // seconds since the start, negative before it

// ---------------------------------------------------------------- scene
let renderer, scene, camera, world, dust, paper, boars = [], pet = null, player, run = null, seen = 0, room = null, voice = null, quality, safeTop = 0;
const people = new Map();
const DPR = [0.8, 1.1, 1.5, 2];
function initScene() {
  renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  scene = new THREE.Scene(); scene.fog = new THREE.Fog(0x2a2350, 60, 190); scene.background = new THREE.Color(0x141b4d);
  scene.environment = environment(renderer); scene.environmentIntensity = 0.5;
  camera = new THREE.PerspectiveCamera(58, 1, 0.15, 400); camera.layers.enable(1);
  const winter = isNewYear(); world = buildTrack(scene, winter);
  dust = new Particles(scene, 150, new THREE.SphereGeometry(0.09, 5, 4), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75 }), { gravity: 5, spin: 0, life: 0.7, floor: 0.02 });
  dust.colors = winter ? ["#d9e2f5", "#a98362", "#8a6446"] : ["#a98362", "#8a6446", "#6d4b32"];
  paper = new Particles(scene, 300, new THREE.PlaneGeometry(0.17, 0.1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), { gravity: 2.2, spin: 7, life: 5 });
  setQuality(params.has("q") ? Number(params.get("q")) : store.get("race.q", (devicePixelRatio || 1) >= 2 ? 3 : 2));
}
function setQuality(q) { quality = clamp(q, 0, 3); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, DPR[quality])); resize(); }
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }

function lineUp(x) {
  for (const b of boars) { b.remove(); b.tag.remove(); }
  boars = x.runners.map((r) => {
    const b = new Boar(scene, { coat: r.coat, hat: r.hat, lane: r.lane }); b.drunk = [0.5, 1, 2][r.form]; b.name = r.name; b.info = r; b.q = {}; b.at = {};
    b.tag = document.createElement("div"); b.tag.className = "tag"; $("tags").append(b.tag); b.onHic = () => hiccup(b); return b;
  });
  $("board").innerHTML = x.runners.map((r) => `<div data-l="${r.lane}"><b class="no r" style="background:${LANE_COLORS[r.lane]};color:${LANE_INK[r.lane]}">${r.lane + 1}</b><span>${esc(r.name)}</span><em></em></div>`).join("");
  run = null; said = -1; cheered = 0;
}
function hiccup(b) { if (phase() !== "betting" || Math.random() < 0.4) return; b.hicT = performance.now() + 1300; if (!focusBoar || focusBoar === b) sound.play(Math.random() < 0.5 ? "hic" : "oink", 0.5); }

/** Moves every boar to where it is at this moment. */
const P = {};
function moveBoars(dt, t) {
  const x = S?.race, ph = phase(); if (!x) return;
  const c = clockOf(x), go = run && c > 0 && (ph === "running" || (seen === x.id && ph === "done")), r = go ? warp(c) : 0;
  if (go && ph === "running") seen = x.id;
  for (const b of boars) {
    const l = b.info.lane;
    if (go) {
      place(run, l, r, b.q); b.trip = b.q.trip;
      // The result came late: catch up smoothly instead of jumping.
      if (b.s === undefined) b.s = b.q.s > 25 ? b.q.s : 0; b.s = Math.abs(b.q.s - b.s) > 0.02 ? b.s + (b.q.s - b.s) * Math.min(1, dt * 7) : b.q.s; if (c > 6) b.s = b.q.s;
      trackAt(b.s, b.q.d, P); b.place(P.x, P.z, Math.atan2(P.tx, P.tz)); b.speed = b.q.v * (isSlow(c) ? 0.42 : 1);
      if (b.speed > 4 && Math.random() < dt * (isSlow(c) ? 8 : 16) && quality > 0) dust.burst(V.set(P.x - P.tx * 0.7, 0.05, P.z - P.tz * 0.7), 2, { up: 1.7, spread: 0.9, colors: dust.colors });
      if (b.q.trip > 0.8 && !b.tripped) { b.tripped = true; sound.play("squeal", 0.6); dust.burst(V.set(P.x, 0.1, P.z), 9, { up: 2.6, spread: 1.9, colors: dust.colors }); } else if (b.q.trip < 0.2) b.tripped = false;
    } else { trackAt(0, laneOffset(l), P); b.place(P.x - 0.55, P.z, PI / 2); b.speed = 0; b.trip = 0; b.s = undefined; }
    b.update(isSlow(c) && go ? dt * 0.4 : dt, t);
  }
  if (go) live(x, c, r, dt);
}

// ---------------------------------------------------------------- the show
let order = [], said = -1, cheered = 0, hoof = 0;
function live(x, c, r, dt) {
  order = standings(run, r); const lead = boars[order[0]];
  const home = clamp((lead.q.s - LAP + 60) / 60, 0, 1);
  world.crowd.excite(c > run.total + 5 ? 0.25 : 0.3 + home * 0.7); sound.crowd(c > run.total + 5 ? 0.1 : 0.22 + home * 0.78);
  hoof -= dt * (isSlow(c) ? 0.4 : 1); if (hoof < 0 && lead.speed > 3) { hoof = 0.062 + Math.random() * 0.05; sound.play("hoof", 0.8); }
  $("slow").classList.toggle("on", isSlow(c));
  order.forEach((l, i) => { const d = $("board").querySelector(`[data-l="${l}"]`); d.style.transform = `translateY(${i * 31}px)`; });
  let i = run.lines.length - 1; while (i >= 0 && run.lines[i].r > r) i--; if (i > said) { said = i; if (r - run.lines[i].r < 1.2) speak(run.lines[i].text); }
  if (r >= run.lanes[run.finish[0]].T && cheered < 1) {
    cheered = 1; if (r - run.lanes[run.finish[0]].T < 2) { paper.burst(V.set(FINISH_X, 5.5, RADIUS), 170, { up: 3.5, spread: 6, radius: 4, colors: ["#ff4d5e", "#ffd166", "#6ee7ff", "#ff8ad4", "#8dff9d", "#ffffff"] }); sound.play("win"); }
  }
  if (c > run.total && cheered < 2) {
    cheered = 2; if (c > run.total + 4) return;
    const mine = myBets(x), net = mine.reduce((s, b) => s + payOf(b, x) - b.amount, 0), w = boars[run.finish[0]]; w.joy = 7;
    for (const o of [player, ...[...people.values()].map((q) => q.a)]) if (Math.random() < 0.8) o.play("cheer");
    if (mine.length && net > 0) { bang(`+${fmt(net)} ₴`, `«${w.name}» забирає перше місце`); sound.play("jackpot"); sound.play("coin"); haptic("success"); player.play("cheer"); }
    else { bang(w.name, mine.length ? "перемагає. Твої кабани підвели" : "перемагає!"); sound.play(mine.length ? "lose" : "win"); if (mine.length) haptic("error"); }
    setTimeout(() => { tab = "bets"; openSheet(true); }, 3600);
  }
}
let sayT; function speak(text) { $("say").firstChild.textContent = text; $("say").classList.add("on"); clearTimeout(sayT); sayT = setTimeout(() => $("say").classList.remove("on"), 2400); }
let bangT; function bang(title, sub = "") { const b = $("bang"); b.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`; b.classList.remove("on"); void b.offsetWidth; b.classList.add("on"); clearTimeout(bangT); bangT = setTimeout(() => b.classList.remove("on"), 3500); }
function big(text) { const c = $("count"); c.textContent = text; c.classList.remove("on"); void c.offsetWidth; c.classList.add("on"); }
const myBets = (x) => (x?.bets ?? []).filter((b) => b.id === me?.id);
const isWon = (b, x) => (b.kind === "win" ? x.finish[0] === b.lane : x.finish.indexOf(b.lane) < 3);
const payOf = (b, x) => (isWon(b, x) ? Math.floor((b.amount * b.odds) / 100) : 0);

/** Everything that happens by the clock: countdown, start, asking for the result and for the money. */
let ticked = null, asked = 0;
function clockwork() {
  const x = S?.race, ph = phase(), c = x ? clockOf(x) : 0; document.body.classList.toggle("race", ph === "running" && c < (run?.total ?? 99) + 0.5);
  const el = $("clock"), left = Math.max(0, Math.ceil(-c));
  if (ph === "betting") {
    const text = left > 3600 ? new Date(x.startsAt).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    el.firstChild.textContent = text; el.classList.toggle("hot", left <= 10);
    const bank = x.bets.reduce((s, b) => s + b.amount, 0); el.lastChild.textContent = `${x.kind === "evening" ? "Вечірній заїзд" : "До старту"}${bank ? `, у ставках ${fmt(bank)} ₴` : ""}`;
    if (left !== ticked) { ticked = left; if (started) { if (left <= 3 && left > 0) { if (left === 3) openSheet(false); big(left); sound.play("beep"); haptic("tap"); } else if (left <= 10 && left > 3) sound.play("tick"); } }
    world.crowd.excite(left < 8 ? 0.4 : 0.06); sound.crowd(left < 8 ? 0.35 : 0.05);
    world.screen.show(`СТАРТ ЗА ${text}`, x.runners.map((r) => ({ lane: r.lane, text: r.name, right: fx(r.odds.win) })));
  } else if (ph === "running") {
    if (ticked !== "go") { ticked = "go"; if (started && c < 3) { openSheet(false); big("Гоп!"); sound.play("horn"); haptic("hit"); } }
    if (run) world.screen.show(c > run.total ? "ПЕРЕМОЖЕЦЬ" : isSlow(c) ? "ФОТОФІНІШ" : "НАЖИВО", c > run.total ? [] : order.map((l) => ({ lane: l, text: boars[l].name })), c > run.total ? boars[run.finish[0]].name : "");
  } else {
    if (ticked !== ph) { if (ph === "cancelled" && started && ticked !== null) { tab = "bets"; openSheet(true); toast("Ніхто не поставив, тож кабани пішли спати"); } ticked = ph; drawSheet(); }
    const at = S ? new Date(S.eveningAt).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" }) : "";
    if (x?.finish) world.screen.show(`ПЕРЕМІГ ${boars[x.finish[0]].name.toUpperCase()}`, x.finish.map((l) => ({ lane: l, text: boars[l].name }))); else world.screen.show(at, [], "Вечірній заїзд");
    if (!(seen === x?.id && c < (run?.total ?? 0) + 5)) { world.crowd.excite(0.05); sound.crowd(0.03); }
  }
  el.style.display = ph === "betting" ? "" : "none";
  // the result comes right after the start, the money right after the finish
  if (x && !x.settled && x.status !== "cancelled" && performance.now() - asked > 700 && ((c > 0.05 && !x.finish) || (c > S.raceMs / 1000 + 0.6 && performance.now() - asked > 1600))) { asked = performance.now(); pull(); }
}

// ---------------------------------------------------------------- camera
const V = new THREE.Vector3(), CAMS = ["auto", "mine", "seat"], CAM_NAMES = { auto: "Режисер", mine: "За своїм", seat: "З трибуни" };
let mode = "auto", focusBoar = null, focusT = 0;
const cam = { key: "", pos: new THREE.Vector3(26, 3, 26), look: new THREE.Vector3(FINISH_X, 1, RADIUS), fov: 58, shift: 0 }, goal = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 58, k: 5, key: "" };
const on = (v, s, d, y) => { trackAt(s, d, P); return v.set(P.x, y, P.z); };
const mineLane = () => { const x = S?.race, b = [...myBets(x)].sort((a, q) => q.amount - a.amount)[0]; return b?.lane ?? x?.runners.find((r) => r.ownerId === me?.id)?.lane ?? order[0] ?? 0; };
function aim(t) {
  const x = S?.race, ph = phase(), c = x ? clockOf(x) : 0, g = goal; g.fov = 58; g.k = 5;
  const tall = innerWidth < innerHeight;
  if (sheetOn && tab === "boar" && ph !== "running") { const a = 0.55 + Math.sin(t * 0.25) * 0.75; g.key = "pet"; g.pos.set(PADDOCK.x + Math.sin(a) * 4.7, 1.6, PADDOCK.z + Math.cos(a) * 4.7); g.look.set(PADDOCK.x, 0.8, PADDOCK.z); g.fov = 50; return; }
  if (ph === "running" && run) {
    const lead = boars[order[0]], r = warp(c), ls = lead.q.s, mid = order.slice(0, 4).reduce((s, l) => s + boars[l].q.s, 0) / 4, tail = boars[order[3]].q.s;
    if (c > run.total - 0.2) { const w = boars[run.finish[0]], a = c * 0.35; g.key = "winner"; g.pos.set(w.x + Math.cos(a) * 4.6, 1.5, w.z + Math.sin(a) * 4.6 * 0.7); g.look.set(w.x, 1.0, w.z); g.fov = 52; return; }
    if (mode === "mine") { const b = boars[mineLane()]; g.key = "mine"; g.k = 7; on(g.pos, b.q.s - 5.4, b.q.d * 0.8, 2.6); on(g.look, b.q.s + 4, b.q.d * 0.6, 0.6); return; }
    if (mode === "seat") { const d = Math.hypot(player.x - lead.x, player.z - lead.z); g.key = "seat"; g.pos.set(player.x + 0.4, (player.seatY ?? 1) + 1.75, player.z - 0.5); on(g.look, mid, 0, 0.8); g.fov = clamp((tall ? 1500 : 900) / d, 14, 62); g.k = 4; return; }
    if (r < 2.4) { g.key = "a"; on(g.pos, ls + 9.5, -2.4, 1.7); on(g.look, ls - 1.5, 0.2, 1); }
    else if (r < 6.6) { g.key = "b"; on(g.pos, mid + 7.5, -7.6, 3.1); on(g.look, mid + 0.4, 0, 0.6); }
    else if (r < 11.6) { g.key = "c"; on(g.pos, tail - 7, 0.6, 4.4); on(g.look, ls - 1, 0, 0.2); }
    else if (r < 16.6) { g.key = "d"; on(g.pos, ls + 8, 1.6, 2); on(g.look, ls - 3.5, -0.3, 0.7); }
    else if (r < 20.6) { g.key = "e"; on(g.pos, mid - 7, 9, 10.5); on(g.look, mid + 2.5, 0, 0); }
    else if (r < 23.4) { g.key = "f"; on(g.pos, tail - 6, -1, 3); on(g.look, ls + 1, 0, 0.6); }
    else { g.key = "g"; on(g.pos, LAP + 7.4, -5.5, 1.9); on(g.look, Math.min(ls, LAP + 0.4), lead.q.d * 0.8, 0.8); g.fov = 56; g.k = 6; }
    return;
  }
  if (sheetOn && tab === "top") { const a = t * 0.05; g.key = "drone"; g.k = 1.2; g.pos.set(Math.sin(a) * 26 + 8, 15, -6 + Math.cos(a) * 12); g.look.set(12, 2, 26); return; }
  if (focusBoar && performance.now() < focusT) { const b = focusBoar; g.key = "face"; g.pos.set(b.x + 3.7, 1.35, b.z - 1.3); g.look.set(b.x + 0.1, 0.85, b.z); g.fov = 50; return; }
  const a = 0.62 + Math.sin(t * 0.16) * 0.24, d = tall ? 12.4 : 9.4; g.key = "line"; g.k = 2.4; g.pos.set(FINISH_X + Math.cos(a) * d, 3 + Math.sin(t * 0.11) * 0.7, RADIUS - Math.sin(a) * d); g.look.set(FINISH_X - 0.3, 0.9, RADIUS + 0.1); g.fov = 56;
}
function moveCamera(dt, t) {
  aim(t); const cut = goal.key !== cam.key && (phase() === "running" || cam.key === ""), k = cut ? 1 : 1 - Math.exp(-dt * goal.k); cam.key = goal.key;
  cam.pos.lerp(goal.pos, k); cam.look.lerp(goal.look, k); cam.fov += (goal.fov - cam.fov) * k;
  const H = innerHeight, sh = sheetOn ? $("sheet").offsetHeight : 0, want = sh / 2 - (sh ? 30 + safeTop / 2 : 0); cam.shift += (want - cam.shift) * (1 - Math.exp(-dt * 6));
  camera.position.copy(cam.pos); camera.lookAt(cam.look); camera.fov = cam.fov; camera.setViewOffset(innerWidth, H, 0, cam.shift, innerWidth, H); camera.updateMatrixWorld();
}
function placeTags() {
  const ph = phase(), cut = innerHeight - (sheetOn ? $("sheet").offsetHeight : 0), mine = ph === "running" ? mineLane() : -1, t = performance.now();
  for (const b of boars) {
    const l = b.info.lane, hic = b.hicT > t, name = ph !== "running" ? cam.key === "face" || hic : l === order[0] || l === mine;
    V.set(b.x, 1.62 + (HATS[b.info.hat] !== "none" ? 0.32 : 0) + b.body.position.y * 0.5, b.z); const far = V.distanceTo(camera.position); V.project(camera);
    const hide = V.z > 1 || Math.abs(V.x) > 1.05 || cam.key === "pet" || cam.key === "winner" || cam.key === "drone" || far > 48, y = ((1 - V.y) / 2) * innerHeight;
    b.tag.style.display = hide || y > cut ? "none" : ""; if (hide) continue;
    const html = hic && ph !== "running" ? `<span class="hic">Гик!</span>` : `<span${name ? "" : ' style="padding-right:4px"'}><i style="background:${LANE_COLORS[l]};color:${LANE_INK[l]}">${l + 1}</i>${name ? esc(b.name) : ""}</span>`;
    if (b.html !== html) { b.html = html; b.tag.innerHTML = html; }
    b.tag.style.transform = `translate(${(((V.x + 1) / 2) * innerWidth).toFixed(1)}px,${y.toFixed(1)}px) scale(${clamp(10 / far, 0.6, 1).toFixed(2)})`; b.tag.style.zIndex = String(Math.round(500 - far * 5));
  }
}

// ---------------------------------------------------------------- the sheet: bets, my boar, the stable
let tab = "bets", sheetOn = false, chip = store.get("race.chip", 1000), draft = null;
function openSheet(v) { sheetOn = v && started; document.body.classList.toggle("sheet", sheetOn); if (v) { closePops(); drawSheet(); } }
const badge = (l) => `<span class="no r" style="background:${LANE_COLORS[l]};color:${LANE_INK[l]}">${l + 1}</span>`;
const ownerOf = (r) => (r.ownerId === me?.id ? "твій" : r.owner ? esc(r.owner) : "з ферми");
function eveningLine() { const m = Math.max(0, Math.round((S.eveningAt - now()) / 60000)); return `Вечірній заїзд о ${S.evening}, ${m >= 60 ? `за ${Math.floor(m / 60)} год ${m % 60} хв` : `за ${m} хв`}. Призи власникам: ${S.purse.map(fmt).join(", ")} ₴.`; }
const poor = () => ((me?.balance ?? 0) < S.min ? `<button class="cta" data-do="${me?.canDeposit ? "deposit" : "bonus"}">${me?.canDeposit ? "Взяти депозит" : "Забрати бонус"}<small>${me?.canDeposit ? "+100 000 ₴, один раз" : "+1 000 ₴, раз на добу"}</small></button>` : "");
function betsView() {
  const x = S.race, ph = phase(), mine = myBets(x);
  if (ph === "betting") {
    return `${poor()}<div class="chips">${S.chips.map((c) => `<button data-chip="${c}" class="${c === chip ? "sel" : ""}">${c >= 1000 ? `${c / 1000}к` : c}</button>`).join("")}</div>
      <div class="hd"><i>Тисни на коефіцієнт, щоб поставити${S.boarsMax ? `. До ${S.boarsMax} кабанів за заїзд` : ""}</i><span>Перемога</span><span>У трійці</span></div>
      ${x.runners.map((r) => { const f = S.forms[r.form], odd = (kind) => { const b = mine.find((q) => q.lane === r.lane && q.kind === kind); return `<button class="odd r${b ? " got" : ""}" data-lane="${r.lane}" data-kind="${kind}">${fx(r.odds[kind])}${b ? `<small>${fmt(b.amount)} ₴</small>` : ""}</button>`; };
        return `<div class="row">${badge(r.lane)}<button class="who${r.ownerId === me?.id ? " me" : ""}" data-look="${r.lane}"><b>${esc(r.name)} ${f.ico}</b><small>${f.name}, рівень ${r.level}, ${ownerOf(r)}</small></button>${odd("win")}${odd("top")}</div>`; }).join("")}
      <div class="fair">Результат уже зафіксовано: sha256 = ${x.hash.slice(0, 24)}… Після старту побачиш сам ключ. Натовп на швидкість не впливає.</div>`;
  }
  if (ph === "running") return `<p class="p">Ставки закрито, кабани біжать.</p>${mine.map((b) => `<div class="row">${badge(b.lane)}<div class="who"><b>${esc(x.runners[b.lane].name)}</b><small>${b.kind === "win" ? "перемога" : "у трійці"} ${fx(b.odds)}</small></div><b class="r">${fmt(b.amount)} ₴</b></div>`).join("")}`;
  let head = "";
  if (ph === "done" && x.finish) {
    const paid = mine.reduce((s, b) => s + payOf(b, x), 0), put = mine.reduce((s, b) => s + b.amount, 0), prize = x.prizes.find((p) => p.ownerId === me?.id);
    head = `${mine.length ? `<div class="win${paid > put ? "" : " lost"}"><b class="r">${paid >= put ? "+" : "−"}${fmt(Math.abs(paid - put))} ₴</b><span>${paid ? `Виграш ${fmt(paid)} ₴ зі ставок на ${fmt(put)} ₴` : "Цього разу мимо"}</span></div>` : ""}
      ${prize ? `<p class="p">🏆 Твій «${esc(prize.boar)}» заробив <b>${fmt(prize.cut + prize.purse)} ₴</b></p>` : ""}
      ${x.finish.slice(0, 3).map((l, i) => `<div class="row"><span style="font-size:22px">${["🥇", "🥈", "🥉"][i]}</span>${badge(l)}<div class="who${x.runners[l].ownerId === me?.id ? " me" : ""}"><b>${esc(x.runners[l].name)}</b><small>${ownerOf(x.runners[l])}</small></div><b class="r">${fx(x.runners[l].odds[i ? "top" : "win"])}</b></div>`).join("")}`;
  } else if (ph === "cancelled") head = `<p class="p">Заїзд не відбувся: ніхто не поставив.</p>`;
  return `${head}<button class="cta" data-do="open">Оголосити заїзд<small>45 секунд на ставки, і старт</small></button><p class="p dim">${eveningLine()}</p>${ph === "done" && x?.seed ? `<div class="fair">Перевірка заїзду №${x.id}: sha256(${x.seed}) = ${x.hash}</div>` : ""}`;
}
const HAT_ICO = ["🚫", "🎩", "👑", "🧢", "🤠", "🎅", "🥳"];
function boarView() {
  const b = S.boar; draft ??= { name: b?.name ?? "", coat: b?.coat ?? 0, hat: b?.hat ?? 0 };
  const coats = `<div class="sw">${COATS.map((c, i) => `<button data-coat="${i}" class="${i === draft.coat ? "sel" : ""}" style="background:${c[0]}" aria-label="Масть ${i + 1}"></button>`).join("")}</div>`;
  const name = (label) => `<form class="sw" id="nameForm"><input id="name" maxlength="16" placeholder="Ім'я кабана" autocomplete="off" enterkeyhint="done" value="${esc(draft.name)}">${label ? `<button class="ok">${label}</button>` : ""}</form>`;
  if (!b) return `<p class="p">Заведи свого кабана. Коли він перемагає, ти отримуєш <b>${S.cut * 100}% усіх ставок</b> заїзду, а щовечора ще й приз до <b>${fmt(S.purse[0])} ₴</b>.</p>${name("")}${coats}<button class="cta" data-do="buy">Купити кабана<small>${fmt(S.price)} ₴</small></button>`;
  const max = b.level >= S.levelMax;
  return `<div class="stats"><div><b class="r">${b.races}</b>заїздів</div><div><b class="r">${b.wins}</b>перемог</div><div><b class="r">${b.podiums}</b>у трійці</div><div><b class="r">${b.earned >= 10000 ? `${Math.round(b.earned / 1000)}к` : fmt(b.earned)}</b>заробив, ₴</div></div>
    <div class="p" style="margin-bottom:5px">Рівень ${b.level} з ${S.levelMax}. Що вищий, то більший шанс прийти першим.</div><div class="lv">${Array.from({ length: S.levelMax }, (_, i) => `<i class="${i < b.level ? "f" : ""}"></i>`).join("")}</div>
    <button class="cta" data-do="train" ${max || b.trainedToday ? "disabled" : ""}>${max ? "Сильніших не буває" : b.trainedToday ? "Відпочиває до завтра" : "Потренувати"}<small>${max ? "найвищий рівень" : b.trainedToday ? "одне тренування на день" : `${fmt(b.trainCost)} ₴, раз на день`}</small></button>
    ${name("Зберегти")}${coats}<div class="sw">${HAT_ICO.map((h, i) => `<button data-hat="${i}" class="${i === draft.hat ? "sel" : ""}">${h}</button>`).join("")}</div>`;
}
const topView = () => (S.stable.length ? S.stable.map((b, i) => `<div class="row"><b class="r" style="width:22px;text-align:center">${i + 1}</b><span class="no" style="background:${COATS[b.coat][0]};font-size:17px">🐗</span><div class="who${b.ownerId === me?.id ? " me" : ""}"><b>${esc(b.name)}</b><small>${esc(b.owner)}, рівень ${b.level}</small></div><span>${b.wins} 🏆 з ${b.races}</span></div>`).join("") : `<p class="p">У вашій групі ще ніхто не має кабана. Будь першим: вкладка «Мій кабан».</p>`);
function drawSheet() {
  if (!S || !sheetOn) return; if (document.activeElement?.id === "name" && tab === "boar") return;
  document.querySelectorAll("#sheet [data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  const html = tab === "bets" ? betsView() : tab === "boar" ? boarView() : topView(); if (drawSheet.last !== html) { drawSheet.last = html; $("body").innerHTML = html; }
  drawPet();
}
function drawPet() {
  const b = tab === "boar" && sheetOn && S ? draft ?? S.boar : null;
  if (!b) { if (pet) { pet.remove(); pet = null; } return; }
  pet ??= new Boar(scene, { coat: b.coat, hat: b.hat }); pet.paint(b.coat); pet.wear(b.hat); pet.place(PADDOCK.x, PADDOCK.z, 0.5); pet.drunk = 1;
}
/** A new coat or hat is kept at once; the name waits for its button. */
let lookT;
function lookSoon() { if (!S.boar) return; const look = { name: S.boar.name, coat: draft.coat, hat: draft.hat }; clearTimeout(lookT); lookT = setTimeout(() => api("look", look).catch(() => toast("Не збереглося, спробуй ще раз")), 500); }
async function saveLook() { const name = ($("name")?.value ?? draft.name).trim(); draft.name = name; $("name")?.blur(); const r = await act("look", { ...draft, name }); if (r?.done) { draft = null; sound.play("oink"); drawSheet(); } }

function wireUi() {
  $("sheet").onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if (d.tab) { tab = d.tab; draft = null; haptic("tap"); sound.play("tap"); $("body").scrollTop = 0; return drawSheet(); }
    if (d.chip) { chip = Number(d.chip); store.set("race.chip", chip); haptic("tap"); return drawSheet(); }
    if (d.look) { focusBoar = boars[d.look]; focusT = performance.now() + 5000; sound.play("oink"); haptic("tap"); return; }
    if (d.lane) { haptic("tap"); focusBoar = boars[d.lane]; focusT = performance.now() + 2600; const r = await act("bet", { race: S.race.id, lane: Number(d.lane), kind: d.kind, amount: chip }); if (r?.done) { sound.play("chip"); haptic("hit"); } return; }
    if (d.coat) { draft.name = $("name")?.value ?? draft.name; draft.coat = Number(d.coat); haptic("tap"); lookSoon(); return drawSheet(); }
    if (d.hat) { draft.name = $("name")?.value ?? draft.name; draft.hat = Number(d.hat); haptic("tap"); lookSoon(); return drawSheet(); }
    if (d.do === "open") { const r = await act("open"); if (r) sound.play("bell"); }
    if (d.do === "train") { const r = await act("train"); if (r?.done) { sound.play("win"); haptic("success"); if (pet) pet.joy = 2.5; } }
    if (d.do === "buy") { const name = $("name").value.trim(); if (name.length < 2) { toast("Дай кабанові ім'я, хоча б 2 літери"); return $("name").focus(); } $("name").blur(); draft.name = name; const r = await act("buy", { name, coat: draft.coat }); if (r?.done) { draft = null; sound.play("jackpot"); haptic("success"); bang(name, "тепер твій!"); drawSheet(); if (pet) pet.joy = 3; } }
    if (d.do === "deposit" || d.do === "bonus") act(d.do, {}, "wallet");
  };
  $("sheet").addEventListener("submit", (e) => { e.preventDefault(); if (S.boar) saveLook(); else $("name").blur(); });
  $("sheet").addEventListener("focusout", (e) => { if (e.target.id === "name" && draft) draft.name = e.target.value; });
  $("bUp").onclick = () => { haptic("tap"); openSheet(true); };
  $("gl").addEventListener("pointerdown", () => { sound.unlock("polka"); closePops(); document.activeElement?.blur?.(); if (sheetOn) openSheet(false); });
  $("bCam").onclick = () => { haptic("tap"); mode = CAMS[(CAMS.indexOf(mode) + 1) % 3]; camName(); }; camName();
  $("bal").onclick = async () => { haptic("tap"); await act(me?.canDeposit ? "deposit" : "bonus", {}, "wallet"); };
  $("bSnd").onclick = () => { const v = !sound.soundOn(); sound.setSound(v); store.set("hall.snd", v); $("bSnd").classList.toggle("off", !v); haptic("tap"); };
  $("bMic").onclick = toggleMic; $("bBack").onclick = goBack;
  $("emotes").innerHTML = Object.entries(EMOTES).map(([k, e]) => `<button data-em="${k}">${e}</button>`).join("");
  $("emotes").onclick = (e) => { const k = e.target.closest("button")?.dataset.em; if (!k) return; haptic("tap"); emote(player, k, "Ти"); room?.send("em", { e: k }); };
  $("bEm").onclick = () => { haptic("tap"); const v = !$("emotes").classList.contains("on"); closePops(); $("emotes").classList.toggle("on", v); };
  $("bChat").onclick = () => { haptic("tap"); closePops(); $("chat").classList.add("on"); $("text").focus(); };
  $("chat").onsubmit = (e) => { e.preventDefault(); const t = $("text").value.trim().slice(0, 90); $("text").value = ""; closePops(); if (t) { shout("Ти", t); room?.send("say", { t }); } };
  try { tg?.BackButton?.onClick(() => (sheetOn && phase() === "betting" ? openSheet(false) : goBack())); tg?.BackButton?.show(); } catch { /* old client */ }
  addEventListener("resize", resize);
}
const camName = () => { $("bCam").lastElementChild.textContent = CAM_NAMES[mode]; };
function closePops() { $("emotes").classList.remove("on"); $("chat").classList.remove("on"); if (document.activeElement?.id === "text") $("text").blur(); }
function goBack() { room?.leave(); voice?.stop(); location.href = `${params.get("from") === "hall" ? "hall.html" : "index.html?menu=1"}${location.hash}`; }

// ---------------------------------------------------------------- the group in the stand
function emote(a, key, name) {
  if (!EMOTES[key]) return; a.play(key); sound.play("pop", 0.6);
  const e = document.createElement("div"); e.className = "fly"; e.style.setProperty("--dx", `${(Math.random() - 0.7) * 90}px`); e.innerHTML = `${EMOTES[key]}<small>${esc(name)}</small>`; document.body.append(e); setTimeout(() => e.remove(), 2700);
}
function shout(name, text) { const d = document.createElement("div"); d.innerHTML = `<b>${esc(name)}</b> ${esc(text)}`; $("feed").append(d); while ($("feed").children.length > 4) $("feed").firstChild.remove(); sound.play("pop", 0.5); setTimeout(() => d.classList.add("old"), 7000); setTimeout(() => d.remove(), 7700); }
function seat(a, i) { const s = SEATS[i % SEATS.length]; a.seat = i; a.place(s.x, s.z, PI); a.seatY = s.y - 0.2; a.root.rotation.y = PI; }
function freeSeat() { const used = new Set([player, ...[...people.values()].map((o) => o.a)].map((a) => a?.seat)); let i = 0; while (used.has(i)) i++; return i; }
const AV = /^\d{1,16}\/[0-9a-f]{24}$/;
const count = () => { $("who").textContent = people.size + 1; };
const events = {
  join(sid, info) {
    const a = new Avatar(scene, { name: String(info.name ?? "Гравець").slice(0, 40), suit: Number(info.suit) || 0, hat: Number(info.hat) || 0 });
    if (AV.test(info.av ?? "")) a.loadPhoto(`${FN}/avatar/${info.av}`); seat(a, freeSeat()); people.set(sid, { a, info }); count();
    if (started && performance.now() - startedAt > 3000) shout(a.name, "займає місце на трибуні"); if (voice?.stream) setTimeout(() => voice.call(sid), 600);
  },
  leave(sid) { const o = people.get(sid); if (!o) return; o.a.remove(); people.delete(sid); voice?.gone(sid); count(); },
  look(sid, info) { const o = people.get(sid); if (o) o.info = info; },
  status: (ok) => $("who").parentElement.classList.toggle("live", ok),
  msg(e, p) { if (e === "rtc") return voice?.signal(p); const o = people.get(p.i); if (!o) return; if (e === "em") emote(o.a, String(p.e), o.a.name); else if (e === "say") shout(o.a.name, String(p.t ?? "").slice(0, 90)); },
};
async function toggleMic() {
  haptic("tap"); sound.unlock("polka"); if (!room) return;
  if (voice.stream) { voice.stop(); $("bMic").classList.remove("live"); return; }
  if (!Voice.supported) return toast("Цей Telegram не дає доступу до мікрофона. Онови застосунок");
  try { await voice.start(); $("bMic").classList.add("live"); toast("Тебе чує вся трибуна"); } catch (e) { toast(e?.name === "NotAllowedError" ? "Дозволь Telegram мікрофон у налаштуваннях телефону" : "Мікрофон недоступний"); }
}

// ---------------------------------------------------------------- main loop
let started = false, startedAt = 0, last = 0, frames = 0, slow = 0;
function frame(ms) {
  requestAnimationFrame(frame);
  const raw = clamp((ms - last) / 1000 || 0.016, 0, 0.25), dt = Math.min(0.05, raw), t = ms / 1000; last = ms; if (document.hidden) return;
  moveBoars(raw, t); if (S) clockwork(); pet?.update(dt, t);
  for (const a of [player, ...[...people.values()].map((o) => o.a)]) { a.update(dt, t); a.root.position.y = a.seatY; }
  for (const u of world.updaters) u(dt, t); dust.update(dt); paper.update(dt);
  moveCamera(raw, t); voice?.update((sid) => { const o = people.get(sid); return o ? { dist: 2, side: clamp((o.a.x - player.x) / 8, -1, 1) } : null; });
  player.root.visible = cam.key !== "seat";
  renderer.render(scene, camera); placeTags();
  if (started && !params.has("q") && raw < 0.24) { frames++; slow += raw; if (frames >= 90) { if (frames / slow < 40 && quality > 0) { setQuality(quality - 1); store.set("race.q", quality); } frames = slow = 0; } } // step down if the phone can't keep up
}
function readSafe() { const a = tg?.safeAreaInset ?? {}, b = tg?.contentSafeAreaInset ?? {}; safeTop = (a.top ?? 0) + (b.top ?? 0); document.documentElement.style.setProperty("--st", `${safeTop}px`); document.documentElement.style.setProperty("--sb", `${(a.bottom ?? 0) + (b.bottom ?? 0)}px`); }

async function start() {
  const fail = (text) => { $("load").querySelector("p").innerHTML = text; $("load").classList.add("bad"); };
  if (!tg?.initData) return fail("Кабанодром працює всередині Telegram.<br>Напиши <b>/race</b> у групі з ботом і натисни «На кабанодром».");
  tg.ready(); tg.expand(); readSafe();
  for (const [f, a] of [["requestFullscreen"], ["disableVerticalSwipes"], ["setHeaderColor", "#160f2c"], ["setBackgroundColor", "#160f2c"], ["setBottomBarColor", "#160f2c"]]) { try { if (f !== "requestFullscreen" || ["ios", "android"].includes(tg.platform)) tg[f]?.(a); } catch { /* old client */ } }
  for (const e of ["safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged", "viewportChanged"]) try { tg.onEvent(e, readSafe); } catch { /* old client */ }
  await document.fonts.load('64px "Russo One"', "ФІНІШ7").catch(() => {}); await sleep(30);
  try { initScene(); } catch (e) { console.error(e); return fail("Цей телефон не може показати 3D. Ставити можна просто в чаті: /race"); }
  const u = tg.initDataUnsafe?.user ?? {}, suit = store.get("hall.suit", Math.abs(Number(u.id) || 0) % SUITS.length), hat = store.get("hall.hat", isNewYear() ? HATS.indexOf("santa") : (Number(u.id) || 0) % HATS.length);
  player = new Avatar(scene, { name: u.first_name ?? "Ти", suit, hat }); seat(player, 0);
  sound.setSound(store.get("hall.snd", true)); $("bSnd").classList.toggle("off", !sound.soundOn());
  let r = null; for (let i = 0; i < 3 && !r; i++) r = await api("enter").catch(() => sleep(700).then(() => null));
  if (!r?.room) return fail(esc(r?.alert ?? "Немає зв'язку. Закрий і відкрий кабанодром ще раз"));
  wireUi(); renderer.compile(scene, camera); requestAnimationFrame(frame);
  if (AV.test(r.room.avatar)) player.loadPhoto(`${FN}/avatar/${r.room.avatar}`);
  room = new Room(SUPABASE_URL, SUPABASE_KEY, r.room.topic, events);
  voice = new Voice(room, (sid, l) => { const a = sid ? people.get(sid)?.a : player; if (a) a.talk = Math.max(a.talk, l); }); voice.onEnded = () => $("bMic").classList.remove("live"); voice.onSilent = () => toast("Мікрофон увімкнено, але він мовчить. Вимкни й увімкни його ще раз", 5000);
  room.watch(r.topics.rc, pull); room.join({ id: me.id, name: me.name, av: r.room.avatar, suit, hat, mic: false });
  setInterval(() => { if (!document.hidden) pull(); }, 15000); document.addEventListener("visibilitychange", () => { if (!document.hidden) pull(); });
  $("load").classList.add("ready"); $("go").disabled = false; $("go").textContent = "На трибуну";
  $("go").onclick = () => { sound.unlock("polka"); sound.play("bell"); haptic("hit"); started = true; startedAt = performance.now(); document.body.classList.add("in"); $("load").classList.add("gone"); setTimeout(() => $("load").remove(), 800); if (phase() !== "running") openSheet(true); };
  addEventListener("pagehide", () => room?.leave());
}
if (params.has("dev")) window.race = { get S() { return S; }, get boars() { return boars; }, get run() { return run; }, get me() { return me; }, get voice() { return voice; }, people, events, cam, openSheet, setQuality, get renderer() { return renderer; }, setTab: (t) => { tab = t; draft = null; openSheet(true); }, setMode: (m) => { mode = m; camName(); }, get quality() { return quality; }, phase, clock: () => clockOf(S.race) };
start();
