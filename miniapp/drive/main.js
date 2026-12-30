// The page of the car races: the garage, the race, the show around it. sim.js moves the cars, this file only draws them.
import * as THREE from "../hall/vendor/three.min.js";
import { buildWorld, heightAt } from "./world.js";
import { MAPS, SKIES } from "./maps.js";
import { BRAKE, COUNTDOWN, GAS, HAND, NITRO, Race, RESET, TICK, Tape } from "./sim.js";
import { CARS, FINISHES, PAINTS, PARTS, ratings, specOf, STYLING, TUNING } from "./garage.js";
import { bank, dressedBy, me, paintPrice, part, REAL } from "./bank.js";
import { classOf, fits, FULL_RACES, lineup, payFor } from "./rules.js";
import { BOSS_NEEDS, CHAPTERS, isBoss, leagueOpen, nextStage, stageById, stageOpen, starsFor, starsIn } from "./career.js";
import { TRACKS } from "./tracks.js";
import { buildSky, grainTexture, Ground, Scenery, setHaze } from "./land.js";
import { CarView, dummy } from "./carview.js";
import { Puffs, Rubble, Skids, Weather } from "./effects.js";
import { assist } from "./assist.js";
import * as snd from "./audio.js";

const $ = (id) => document.getElementById(id), tg = window.Telegram?.WebApp, params = new URLSearchParams(location.search), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), fmt = (n) => Math.round(n).toLocaleString("uk-UA"), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
const haptic = (k) => { try { if (k === "ok" || k === "bad") tg.HapticFeedback.notificationOccurred(k === "ok" ? "success" : "error"); else tg.HapticFeedback.impactOccurred(k); } catch { /* not in Telegram */ } };
let toastT; const toast = (t, ms = 2300) => { $("toast").textContent = t; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), ms); };
const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), wait = () => new Promise((r) => setTimeout(r, 20));

// ---------- what the player owns (bank.js) and likes ----------
const opt = store.get("drive.opt", { auto: true, cam: 0, sound: true, music: true }); opt.help ??= 2;
const mine = (id) => me.cars[id];

// ---------- scene ----------
let renderer, scene, camera, sky, world, ground, scenery, puffs, skids, rubble, weather, beam, grain, quality = 2, auto = !params.has("q"); const time = { value: 0 };
const Q = [{ dpr: 0.9, shadow: 0, grass: false, k: 0.55, far: 0.6 }, { dpr: 1.15, shadow: 1024, grass: true, k: 0.75, far: 0.8 }, { dpr: 1.5, shadow: 1536, grass: true, k: 1, far: 1 }, { dpr: 2, shadow: 2048, grass: true, k: 1.15, far: 1.2 }];
function setQuality(q) { quality = clamp(q, 0, 3); const o = Q[quality]; renderer.setPixelRatio(Math.min(devicePixelRatio || 1, o.dpr)); if (sky) { sky.sun.castShadow = o.shadow > 0; if (o.shadow && sky.sun.shadow.mapSize.x !== o.shadow) { sky.sun.shadow.mapSize.set(o.shadow, o.shadow); sky.sun.shadow.map?.dispose(); sky.sun.shadow.map = null; } scenery.k = o.k; ground.far = o.far; if (scenery.tufts) scenery.tufts.visible = o.grass; } resize(); }
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); if (puffs) puffs.mat.uniforms.k.value = (h * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360)); }
/** Gives the memory of the last map back to the phone. Shared shapes simply go up to the graphics chip again when needed. */
function forget(old) {
  old?.traverse((o) => { o.geometry?.dispose(); if (o.isInstancedMesh) o.dispose(); { const sm = o.shadow?.map; if (sm) { sm.depthTexture?.dispose(); sm.dispose(); } } for (const m of [o.material ?? []].flat()) { for (const v of Object.values(m)) if (v?.isTexture && v !== grain) v.dispose(); for (const u of Object.values(m.uniforms ?? {})) if (u.value?.isTexture && u.value !== grain) u.value.dispose(); m.dispose(); } }); for (const x of old?.userData.junk ?? []) x.dispose(); renderer.renderLists.dispose();
}
async function loadMap(def) {
  if (world?.def === def) return; if (shown) { shown.dispose(); shown = null; } world = buildWorld(def); await wait(); const s = SKIES[def.sky]; setHaze(s); forget(scene); ground?.dispose(); scene = new THREE.Scene(); /* only now: until here the old one is still being drawn */ grain ??= grainTexture(); sky = buildSky(scene, renderer, s, grain); await wait(); ground = new Ground(scene, world, grain); await wait(); scenery = new Scenery(scene, renderer, world, time); weather = def.weather ? new Weather(scene, def.weather, s.night ? 0.3 : 1) : null; beam = null; if (s.night) { beam = new THREE.SpotLight(0xfff0d0, 260, 95, 0.62, 0.75, 1.6); scene.add(beam, beam.target); } puffs = new Puffs(scene); skids = new Skids(scene, world); rubble = new Rubble(scene, world, scenery.solid); setQuality(quality); drawMap();
}

// ---------- garage ----------
let state = "load", view = 0, tab = "cars", shown = null, tryOn = null, spinA = 0.7, spinV = 0, garageAt = new THREE.Vector3();
const lookOf = (id) => { const o = mine(id), i = CARS.findIndex((c) => c.id === id), c = CARS[i]; return { color: o?.color ?? PAINTS[c.paint ?? (i * 5 + 15) % 16], finish: o?.finish ?? c.finish ?? 0, parts: { ...(o?.parts ?? c.kit ?? {}) } }; };
dressedBy(lookOf);
function park() { // the garage is a spot on the map, right on the start line
  const { road } = world, i = (road.start + 6) % road.n; garageAt.set(road.xs[i], 0, road.zs[i]); garageAt.y = heightAt(world, garageAt.x, garageAt.z);
}
function showCar() {
  const car = CARS[view], look = lookOf(car.id); if (tryOn?.color !== undefined) look.color = tryOn.color; if (tryOn?.finish !== undefined) look.finish = tryOn.finish; if (tryOn?.part) look.parts[tryOn.part.slot] = tryOn.part.id;
  const spec = specOf(car, look.parts); shown?.dispose(); shown = new CarView(scene, car, spec, look, { rich: quality > 0 }); shown.still = snapOf({ ...still(spec) }); drawShop(spec);
}
const still = (s) => ({ x: garageAt.x, y: garageAt.y + s.ride, z: garageAt.z, qx: 0, qy: 0, qz: 0, qw: 1, fx: 0, fz: 1, uy: 1, wheels: [0, 1, 2, 3].map(() => ({ c: s.sag, turn: 0.32, spin: 0 })), burn: false, keys: 0 });
const TABS = [["cars", "Авто"], ["career", "Кар'єра"], ["maps", "Траси"], ["paint", "Фарба"], ...STYLING.map((g) => [g.slot, g.title]), ...TUNING.map((g) => [g.slot, g.title])];
let map = 0, stage = null, league = null;
const star = (on) => `<svg class="star${on ? " on" : ""}" viewBox="0 0 24 24"><path d="M12 2.6l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.6l-5.9 3.2 1.2-6.6L2.500 9.600l6.600-.9z"/></svg>`, stars3 = (n) => `<i class="stars">${[1, 2, 3].map((k) => star(k <= n)).join("")}</i>`;
const mapOf = (s) => MAPS.findIndex((m) => m.id === s.map), PLACE = (g) => (g === 1 ? "прийти першим" : `прийти не нижче ${g} місця`);
/** What to do for each star, in words. */
const goalText = (s, g, k) => ({ place: () => PLACE(g), boss: () => (k === 0 ? "випередити боса" : `випередити боса і ${PLACE(g)}`), smash: () => `розтрощити ${g} речей`, fly: () => `провести в повітрі ${g} секунд`, time: () => `фініш до ${mmss(g)}`, care: () => `стан авто від ${g}%, фініш до ${mmss(s.within)}` })[s.kind]();
const KIND = { place: "Гонка", boss: "Бос", smash: "Погром", fly: "Польоти", time: "На час", care: "Без вм'ятин" }, mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function careerCards() {
  stage ??= nextStage(me.stars, league);   league = stage?.league ?? league ?? 0; const c = CHAPTERS[league];
  return CHAPTERS.map((q, n) => `<button class="card lg${n === league ? " on" : ""}${leagueOpen(n, me.stars) ? "" : " shut"}" data-league="${n}">${esc(q.name)}<small>${leagueOpen(n, me.stars) ? `${starsIn(q, me.stars)} з 15 ★` : "закрито"}</small></button>`).join("") + `<span class="gap"></span>` +
    c.stages.map((s, i) => { const m = MAPS[mapOf(s)], open = stageOpen(s, me.stars); return `<button class="card map${stage === s ? " on" : ""}${open ? "" : " shut"}${isBoss(s) ? " chief" : ""}" data-stage="${s.id}">${outline(s.map)}${isBoss(s) ? `Бос: ${esc(c.boss.name)}` : `${i + 1}. ${KIND[s.kind]}`}<span>${open || !leagueOpen(league, me.stars) ? esc(m.name) : `Треба ${BOSS_NEEDS} зірок у лізі`}</span>${stars3(me.stars[s.id] ?? 0)}</button>`; }).join("");
}
function drawShop(spec) {
  const car = CARS[view], own = mine(car.id), r = ratings(spec), base = own && tryOn?.part ? ratings(specOf(car, own.parts)) : null; $("title").querySelector("h1").textContent = car.name; $("title").querySelector("p").textContent = `${car.note ?? ""}${car.note ? ". " : ""}${Math.round((spec.torque / 1.5 * spec.redline) / 9549 * 1.156)} к. с., ${fmt(spec.mass)} кг, ${spec.awd > 0.2 ? "повний" : "задній"} привід. Клас ${classOf(spec).name}`;
  $("title").querySelector(".rate").innerHTML = [["Швидкість", "speed"], ["Розгін", "accel"], ["Зчеплення", "grip"], ["Міцність", "tough"]].map(([n, k]) => `<span>${n}</span><div class="bar"><i style="transform:scaleX(${r[k] / 100});${base && r[k] > base[k] ? "background:#8dd35f" : ""}"></i></div>`).join("");
  $("cash").textContent = `${fmt(me.cash)} ₴`; $("snd").innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/>${snd.isOn() ? '<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>' : '<path d="M17 9.5l5 5M22 9.5l-5 5"/>'}</svg>`;
  const shop = own && tab !== "cars" && tab !== "maps" && tab !== "career"; $("prev").hidden = $("next").hidden = tab !== "cars"; $("tabs").innerHTML = TABS.filter(([k]) => own || k === "cars" || k === "maps" || k === "career").map(([k, n]) => `<button data-tab="${k}" class="${k === tab ? "on" : ""}">${n}</button>`).join("");
  let html = ""; const g = [...STYLING, ...TUNING].find((x) => x.slot === tab);
  if (tab === "career" && !stage) stage = nextStage(me.stars, league); if (tab === "career") html = careerCards(); else if (tab === "cars") html = CARS.map((c, i) => `<button class="card${i === view ? " on" : ""}${mine(c.id) ? " own" : ""}" data-car="${i}">${esc(c.name)}<small>${mine(c.id) ? "твоя" : `${fmt(c.price)} ₴`}</small></button>`).join("");
  else if (tab === "maps") html = MAPS.map((m, i) => `<button class="card map${i === map ? " on" : ""}" data-map="${i}">${outline(m.id)}${esc(m.name)}<span>${me.records[m.id] ? `Рекорд: ${esc(me.records[m.id].name)}, ${clock(me.records[m.id].time)}` : esc(m.note)}</span></button>`).join("");
  else if (tab === "paint" && own) html = PAINTS.map((c) => `<button class="sw${(tryOn?.color ?? own.color) === c ? " on" : ""}" data-color="${c}" style="background:#${c.toString(16).padStart(6, "0")}" aria-label="Колір"></button>`).join("") + FINISHES.map(([n, p], i) => `<button class="card${(tryOn?.finish ?? own.finish) === i ? " on" : ""}" data-finish="${i}">${n}<small>${p ? `${fmt(p)} ₴` : "безплатно"}</small></button>`).join("");
  else if (g && own) html = `<button class="card${!own.parts[tab] && !tryOn?.part ? " on" : ""}" data-off="1">Без нічого<small></small></button>` + g.parts.map((p) => { const has = own.stock.includes(`${p.slot}:${p.id}`), sel = tryOn?.part ? tryOn.part === p : own.parts[tab] === p.id; return `<button class="card${sel ? " on" : ""}${has ? " own" : ""}" data-part="${p.id}">${esc(p.name)}<small>${own.parts[tab] === p.id ? "стоїть" : has ? "у гаражі" : `${fmt(p.price)} ₴`}</small></button>`; }).join("");
  if ($("cards").dataset.tab !== tab) $("cards").scrollLeft = 0; $("cards").dataset.tab = tab; $("cards").innerHTML = html; { const on = $("cards").querySelector(tab === "career" && stage ? "[data-stage].on" : ".on"), t = $("tabs").querySelector(".on"); if (on) $("cards").scrollLeft = on.offsetLeft - $("cards").offsetLeft - ($("cards").clientWidth - on.clientWidth) / 2; if (t) $("tabs").scrollLeft = t.offsetLeft - $("tabs").offsetLeft - ($("tabs").clientWidth - t.clientWidth) / 2; }
  const buy = !own ? ["buyCar", "Купити авто", car.price] : tryOn?.part ? ["buyPart", own.stock.includes(`${tryOn.part.slot}:${tryOn.part.id}`) ? "Поставити" : "Поставити", own.stock.includes(`${tryOn.part.slot}:${tryOn.part.id}`) ? 0 : tryOn.part.price] : tryOn && shop ? ["paint", "Пофарбувати", paintPrice(own, tryOn.color, tryOn.finish)] : null;
  $("foot").innerHTML = `${buy ? `<button class="big ${own ? "alt" : ""}" data-do="${buy[0]}">${buy[1]}<small>${buy[2] ? `${fmt(buy[2])} ₴` : "безплатно"}</small></button>` : ""}${own && tab === "career" ? `<button class="big" data-do="brief"${stage ? "" : " disabled"}>До старту<small>${stage ? esc(`${KIND[stage.kind]}, ${MAPS[mapOf(stage)].name}`) : "вибери заїзд"}</small></button>` : own ? `<button class="big" data-do="race">Гонка<small>${esc(MAPS[map].name)}, перемога ${fmt(payFor(1, 0, specOf(car, own.parts), part()).prize)} ₴</small></button>` : ""}`;
}
let busy = false;
/** One deal with the shop at a time. */
async function deal(ask, money) {
  if (busy) return; busy = true; $("foot").classList.add("busy"); const r = await ask; busy = false; $("foot").classList.remove("busy"); if (r.alert) toast(r.alert); if (r.done) { tryOn = null; if (money) { snd.play("buy"); haptic("ok"); } } else haptic("bad"); if (state === "home") showCar();
}
function wireGarage() {
  const go = (d) => { view = (view + d + CARS.length) % CARS.length; tryOn = null; tab = "cars"; snd.play("tap"); showCar(); }; $("prev").onclick = () => go(-1); $("next").onclick = () => go(1); $("back").onclick = () => { location.href = `index.html?menu=1${location.hash}`; }; $("back").hidden = !tg?.initData; // opened as a page of its own
  $("snd").onclick = () => { snd.unlock(); opt.sound = !snd.isOn(); snd.setOn(opt.sound); store.set("drive.opt", opt); showCar(); };
  document.querySelector(".deck").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset, car = CARS[view], own = mine(car.id); snd.unlock(); if (!d.do) snd.play("tap"); haptic("light");
    if (d.tab) { tab = d.tab; tryOn = null; if (tab !== "cars" && own) me.car = car.id; return showCar(); }
    if (d.car) { view = Number(d.car); tryOn = null; return showCar(); } if (d.map) { map = Number(d.map); return showCar(); }
    if (d.league) { league = Number(d.league); stage = null; if (!leagueOpen(league, me.stars)) toast(`Спершу переможи боса ліги «${CHAPTERS[league - 1].name}»`); return showCar(); }
    if (d.stage) { const s = stageById(d.stage); if (!stageOpen(s, me.stars)) { toast(leagueOpen(s.league, me.stars) ? `Бос чекає на ${BOSS_NEEDS} зірок у цій лізі` : "Ця ліга ще закрита"); return; } const again = stage === s; stage = s; showCar(); if (again) brief(); return; }
    if (d.do === "brief") return brief();
    if (d.color) { tryOn = { ...tryOn, part: undefined, color: Number(d.color) }; return showCar(); } if (d.finish) { tryOn = { ...tryOn, part: undefined, finish: Number(d.finish) }; return showCar(); }
    if (d.off) { if (own.parts[tab]) return deal(bank.off(car.id, tab)); tryOn = null; return showCar(); }
    if (d.part) { const p = PARTS.get(`${tab}:${d.part}`); tryOn = own.parts[tab] === p.id ? null : { part: p }; return showCar(); }
    if (d.do === "buyCar") return deal(bank.buy(car.id), true);
    if (d.do === "buyPart") return deal(bank.fit(car.id, `${tryOn.part.slot}:${tryOn.part.id}`), true);
    if (d.do === "paint") return deal(bank.paint(car.id, tryOn.color ?? own.color, tryOn.finish ?? own.finish), true);
    if (d.do === "race" && !busy) { me.car = car.id; stage = null; begin(); }
  };
  let px = null; $("gl").addEventListener("pointerdown", (e) => { snd.unlock(); if (state === "home") px = e.clientX; }); addEventListener("pointermove", (e) => { if (px === null) return; spinV = (e.clientX - px) * 0.011; spinA -= spinV; px = e.clientX; }); addEventListener("pointerup", () => { px = null; });
}
async function home() {
  if (MAPS[map] !== world?.def) await loadMap(MAPS[map]); clearRace(); state = "home"; park(); snd.quiet(); snd.rock(opt.music); document.body.className = `home${opt.auto ? " auto" : ""}`; view = Math.max(0, CARS.findIndex((c) => c.id === me.car)); tab = stage ? "career" : "cars"; tryOn = null; showCar();
}

/** Before a race of the career: what it is about and what the stars are for. */
function brief() {
  const s = stage, c = CHAPTERS[s.league], car = CARS[view], own = mine(car.id), spec = own && specOf(car, own.parts), ok = own && fits(s, spec), box = $("sheet").firstElementChild, had = me.stars[s.id] ?? 0;
  box.innerHTML = `<h2 class="r">${isBoss(s) ? esc(c.boss.name) : KIND[s.kind]}</h2><p>${esc(isBoss(s) ? `«${c.boss.before}»` : `${c.text}`)}</p><div class="sum"><span>${esc(MAPS[mapOf(s)].name)}</span><b>${s.laps === 1 ? "1 коло" : `${s.laps} кола`}</b></div>${s.goal.map((g, k) => `<div class="goal${k < had ? " done" : ""}">${star(k < had)}<span>${esc(goalText(s, g, k))}</span><b>${k < had ? "є" : `${fmt(c.star)} ₴`}</b></div>`).join("")}${isBoss(s) && !had ? `<div class="sum t"><span>Трофей</span><span>${esc(CARS.find((q) => q.id === c.boss.car).name)}</span></div>` : ""}<p class="note${ok ? "" : " bad"}">${ok ? `Їдеш на ${esc(car.name)}, клас ${classOf(spec).name}. Ліга до класу ${c.cls}.${classOf(spec).name === c.cls ? "" : " Суперники швидші за твій клас."}` : own ? `Ліга до класу ${c.cls}, а ${esc(car.name)} має клас ${classOf(spec).name}. Візьми простіше авто або зніми деталі.` : "Спершу вибери своє авто."}</p><div class="foot"><button class="big alt" data-o="no">Назад</button><button class="big" data-o="go"${ok ? "" : " disabled"}>Старт</button></div>`;
  $("sheet").classList.add("on"); box.onclick = (e) => { const o = e.target.closest("[data-o]")?.dataset.o; if (!o) return; $("sheet").classList.remove("on"); if (o === "go" && !busy) { me.car = car.id; map = mapOf(s); begin(); } };
}

// ---------- the race ----------
let run = null, race = null, views = [], prev = [], cur = [], acc = 0, tape = null, seed = 1, entries = [], paused = false, camMode = opt.cam, shake = 0, body = null, endAt = 0, smashed = 0, combo = 0, comboT = 0, lastPlace = 0, slowmo = 0, fin = null;
const cam = { p: new THREE.Vector3(), l: new THREE.Vector3(), h: 0, fov: 62 }, SPOTS = [[6.1, 2.15], [8.4, 3.2], [0, 0]];
/** What the screen needs to know about a car at one tick. */
function snapOf(c, old) { const s = old ?? { w: [{}, {}, {}, {}] }; for (const k of ["x", "y", "z", "qx", "qy", "qz", "qw", "fx", "fy", "fz", "uy"]) s[k] = c[k]; c.wheels.forEach((w, i) => { const q = s.w[i]; q.c = w.c; q.turn = w.turn; q.spin = w.spin; }); s.burn = c.burn; s.brake = !!(c.keys & BRAKE); return s; }
function clearRace() { for (const v of views) v.dispose(); views = []; race = null; rubble?.clear(); body = null; if (shown) { shown.dispose(); shown = null; } scenery?.restore(); }
async function begin() {
  const car = CARS.find((c) => c.id === me.car); busy = true; state = "load"; /* nothing moves until every car is there */ $("load").classList.remove("off"); $("loadText").textContent = "Виїжджаємо на траву…"; const got = await bank.start(car.id, MAPS[map].id, stage?.id); busy = false; if (!got.run) { toast(got.alert, 4000); haptic("bad"); await home(); $("load").classList.add("off"); return; } run = got.run; const own = mine(car.id); if (MAPS[map] !== world?.def) await loadMap(MAPS[map]); clearRace();
  seed = !REAL && params.has("seed") ? Number(params.get("seed")) : run.seed; const spec = specOf(car, own.parts); entries = [{ name: tg?.initDataUnsafe?.user?.first_name ?? "Ти", car: car.id, parts: own.parts, color: own.color, finish: own.finish, spec, ai: null }, ...lineup(seed, spec, car, stage?.id)];
  race = new Race(world, entries, { seed, laps: stage?.laps ?? world.def.laps }); views = []; for (const e of entries) { views.push(new CarView(scene, CARS.find((c) => c.id === e.car), e.spec, e, { rich: quality > 1 && !e.ai })); await wait(); }
  prev = race.cars.map((c) => snapOf(c)); cur = race.cars.map((c) => snapOf(c)); tape = new Tape(); fin = null; acc = 0; paused = false; endAt = 0; smashed = 0; combo = 0; lastPlace = 0; shake = 0; slowmo = 0; zone = null; const c = race.cars[0]; cam.h = Math.atan2(c.fx, c.fz) + 2.2; cam.p.set(c.x + 9, c.y + 4, c.z + 9); cam.l.set(c.x, c.y, c.z);
  document.body.className = `racing${opt.auto ? " auto" : ""}`; state = "race"; snd.rock(false); $("pops").innerHTML = ""; $("load").classList.add("off"); for (const k in held) held[k] = false; steerTo(0); idle = false;
}
const pop = (t) => { const d = document.createElement("div"); d.textContent = t; $("pops").prepend(d); setTimeout(() => d.remove(), 1500); while ($("pops").children.length > 3) $("pops").lastChild.remove(); };

/** Everything that happened in the last tick, for the eyes and ears. */
function show(e) {
  const meCar = race.cars[0], c = race.cars[e.car], v = views[e.car], mineIt = e.car === 0, d = e.x !== undefined ? Math.hypot(e.x - meCar.x, e.z - meCar.z) : 0, vol = mineIt ? 1 : clamp(1.2 - d / 60, 0, 0.8);
  if (e.t === "smash") {
    const o = world.props[e.id]; scenery.hide(e.id); rubble.smash(o, e.vx, e.vz, scenery.lookOf(o)); snd.play(o.p.snd ?? "soft", vol * (o.p.big ? 1 : 0.7)); const y = o.y + 0.5; for (let i = 0; i < (o.p.big ? 12 : 4); i++) puffs.add(o.x + Math.random() - 0.5, y + Math.random(), o.z + Math.random() - 0.5, e.vx * 0.25 + Math.random() * 2 - 1, 1 + Math.random(), e.vz * 0.25 + Math.random() * 2 - 1, [0.5, 0.42, 0.3], 0.34, 0.7, 0.9, 2);
    if (mineIt) { combo++; comboT = 1.3; smashed++; shake = Math.max(shake, Math.min(0.5, 0.06 + o.p.hold * 0.13)); haptic(o.p.hold > 1 ? "heavy" : "light"); if (o.p.say && Math.random() < (o.p.big ? 1 : 0.5)) pop(o.p.say); }
  } else if (e.t === "splash") { for (let i = 0; i < 16; i++) puffs.add(e.x + Math.random() * 3 - 1.5, e.y + 0.2, e.z + Math.random() * 3 - 1.5, Math.random() * 6 - 3, 3 + Math.random() * 5, Math.random() * 6 - 3, [0.8, 0.9, 0.95], 0.6, 0.6, 0.9, 2, 7); if (d < 90) snd.play("soft", vol); if (mineIt) pop("Буль");
  } else if (e.t === "boom") {
    if (d < 160) snd.play("boom", clamp(1.3 - d / 110, 0.1, 1)); for (let i = 0; i < 30; i++) { const a = Math.random() * 6.283, r = Math.random() * 7; puffs.add(e.x, e.y + 0.6 + Math.random(), e.z, Math.cos(a) * r, 2 + Math.random() * 7, Math.sin(a) * r, i < 17 ? [5, 2, 0.4] : [0.07, 0.06, 0.055], 0.85, i < 17 ? 1.1 : 1.6, i < 17 ? 0.35 + Math.random() * 0.4 : 1.2 + Math.random(), 3, -1.2); } shake = Math.max(shake, clamp(1.1 - d / 32, 0, 0.9)); if (d < 25) haptic("heavy");
  } else if (e.t === "hit") {
    v.dent(e.px, e.py, e.pz, e.nx, e.ny, e.nz, e.dv); for (const l of v.shed(c.zone)) { const q = v.group.quaternion, p = v.group.localToWorld(V.set(...l.p)).clone(); const o = new THREE.Group(); l.o.position.set(-l.p[0], -l.p[1], -l.p[2]); o.add(l.o); rubble.fling(o, p, q, V2.set(c.vx * 0.7 + Math.random() * 4 - 2, 3 + Math.random() * 3, c.vz * 0.7 + Math.random() * 4 - 2), { r: 0.14, life: 30 }); }
    if (d < 90) { snd.play("crash", vol * clamp(e.dv / 11, 0.12, 1)); const n = Math.min(14, e.dv * 1.6); for (let i = 0; i < n; i++) puffs.add(e.x, e.y + 0.1, e.z, c.vx * 0.5 + Math.random() * 9 - 4.5, Math.random() * 5, c.vz * 0.5 + Math.random() * 9 - 4.5, [6, 3.2, 1], 1, 0.055, 0.25 + Math.random() * 0.35, 0, 9); if (e.dv > 4) for (let i = 0; i < 7; i++) rubble.toss("glass", e.x, e.y + 0.4, e.z, c.vx * 0.6 + Math.random() * 6 - 3, 1 + Math.random() * 4, c.vz * 0.6 + Math.random() * 6 - 3); }
    if (mineIt || e.by === 0) { shake = Math.max(shake, clamp(e.dv * 0.055, 0, 0.9)); haptic(e.dv > 5 ? "heavy" : "medium"); } if (e.by === 0 && e.dv > 4.5) pop(e.dv > 9 ? "Рознесло!" : "Таран!");
  } else if (e.t === "eject") {
    v.driver.visible = false; const m = dummy(), p = v.group.localToWorld(V.set(...v.at.seat)).clone().add(V2.set(0, 0.5, 0)), b = rubble.fling(m, p, v.group.quaternion, V2.set(e.vx * 0.95, Math.max(3.5, e.vy) + 5.2, e.vz * 0.95), { r: 0.22, spin: 9, life: 9, tick: (b) => m.limbs.forEach((l, i) => { l.rotation.x = Math.sin(b.age * 13 + i * 2) * (b.rest ? 0.4 : 1.2); l.rotation.z = Math.cos(b.age * 11 + i * 1.7) * (b.rest ? 0.5 : 1.1); }) });
    snd.play("scream", vol); if (mineIt) { body = b; slowmo = 1.1; pop("Вийшов крізь лобове!"); haptic("bad"); } else if (d < 80 || e.by === 0) pop(`${entries[e.car].name} полетів по хліб`);
  } else if (e.t === "wreck") { snd.play("boom", vol); for (let i = 0; i < 26; i++) puffs.add(c.x + Math.random() * 2 - 1, c.y + Math.random(), c.z + Math.random() * 2 - 1, Math.random() * 5 - 2.5, 2 + Math.random() * 5, Math.random() * 5 - 2.5, i < 12 ? [4, 1.6, 0.3] : [0.06, 0.055, 0.05], 0.8, 1.2, 1 + Math.random() * 1.4, 2.4, -1); for (const l of v.shed(c.zone, true)) rubble.fling(l.o, v.group.localToWorld(V.set(0, 0.5, 0)).clone(), v.group.quaternion, V2.set(c.vx + Math.random() * 8 - 4, 6, c.vz + Math.random() * 8 - 4)); if (mineIt) pop("Авто на брухт!"); else if (e.by === 0 || d < 60) pop(`${entries[e.car].name}: на металобрухт`); }
  else if (e.t === "respawn") { v.driver.visible = true; if (mineIt) { body = null; cam.h = Math.atan2(c.fx, c.fz); if (!fin && opt.auto && !handsOn()) { idle = true; $("count").textContent = "Бери кермо!"; $("count").className = "r ask"; } } }
  else if (e.t === "land") { if (mineIt) { snd.play("land", clamp(e.air, 0.3, 1)); shake = Math.max(shake, 0.25); if (e.air > 1) pop(`Політ ${e.air.toFixed(1)} с`); } }
  else if (e.t === "gear") { if (mineIt) snd.play("gear"); }
  else if (e.t === "scrape") { if (d < 60 && Math.random() < 0.3) puffs.add(e.x, e.y + 0.05, e.z, c.vx * 0.4 + Math.random() * 4 - 2, Math.random() * 3, c.vz * 0.4 + Math.random() * 4 - 2, [6, 3, 1], 1, 0.05, 0.3, 0, 9); }
  else if (e.t === "lap") { if (mineIt && e.lap === race.laps - 1) { pop("Останнє коло!"); snd.play("beep"); } }
  else if (e.t === "finish") { if (mineIt) { endAt = performance.now() + 2600; snd.play("win"); haptic("ok"); pop(e.place === 1 ? "Перемога!" : `Фініш: ${e.place} місце`); } }
}
/** Dust, tyre smoke, skid marks: from what the wheels are doing now. */
function trails(dt) {
  const m = race.cars[0]; race.cars.forEach((c, n) => {
    const d = Math.hypot(c.x - m.x, c.z - m.z); if (d > 95) return; const off = world.bio.dirt; c.wheels.forEach((w, i) => {
      const k = w.on ? w.slide : 0, x = c.x + w.ox, y = w.gh + 0.025, z = c.z + w.oz, on = Math.abs(w.d) < world.hw; if (n < 3 || d < 40) skids.mark(n * 4 + i, x, y, z, on ? clamp(k * 0.9, 0, 0.62) : 0); if (!w.on || quality < 1 && n) return;
      if (on && k > 0.25 && Math.random() < dt * 34 * k) puffs.add(x, y + 0.15, z, c.vx * 0.12, 0.5 + Math.random() * 0.6, c.vz * 0.12, [0.72, 0.7, 0.68], 0.22 * Math.min(1, k), 0.55, 1.1, 3.2); if (!on && c.speed > 7 && i > 1 && Math.random() < dt * c.speed * 0.75) puffs.add(x, y + 0.1, z, c.vx * 0.18 + Math.random() - 0.5, 0.7 + Math.random(), c.vz * 0.18 + Math.random() - 0.5, [0.46, 0.36, 0.24], 0.3, 0.6, 1.2, 3); });
    if (c.health < 45 || c.wrecked) { const s = 1 - c.health / 45, v = views[n].at; if (Math.random() < dt * (6 + s * 22)) puffs.add(c.x + c.fx * v.z(0.5), c.y + 0.25, c.z + c.fz * v.z(0.5), c.vx * 0.5, 1.3, c.vz * 0.5, s > 0.6 ? [0.05, 0.05, 0.05] : [0.5, 0.5, 0.5], 0.4, 0.5, 1.5, 3, -0.8); if (s > 0.75 && Math.random() < dt * 30) puffs.add(c.x + c.fx * v.z(0.5), c.y + 0.3, c.z + c.fz * v.z(0.5), c.vx * 0.8, 1.8, c.vz * 0.8, [4, 1.5, 0.2], 0.75, 0.42, 0.45, 0.6, -1); }
    if (c.burn && Math.random() < dt * 40) for (const p of views[n].at.pipes) { V.set(...p).applyQuaternion(views[n].group.quaternion); puffs.add(c.x + V.x, c.y + V.y, c.z + V.z, c.vx * 0.6, 0.2, c.vz * 0.6, [0.6, 1.4, 4], 0.35, 0.2, 0.25, 2); }
  });
}
function chase(dt, k) {
  const c = race.cars[0], p = views[0].pos, tall = innerHeight > innerWidth, wide = Math.min(1, innerWidth / innerHeight); if (body) { V.set(body.x, body.y + 1.6, body.z); V2.set(-body.vx, 0, -body.vz); if (V2.lengthSq() < 1) V2.set(-c.fx, 0, -c.fz); V2.normalize().multiplyScalar(5.5); cam.p.lerp(V.add(V2), 1 - Math.exp(-dt * 5)); cam.l.lerp(V2.set(body.x, body.y, body.z), 1 - Math.exp(-dt * 10)); cam.fov += (62 - cam.fov) * dt * 3; }
  else {
    const sp = Math.hypot(c.vx, c.vz), fwd = c.vx * c.fx + c.vz * c.fz, hd = Math.atan2(c.fx, c.fz), vel = sp > 5 && fwd > 0 ? Math.atan2(c.vx, c.vz) : hd; let want = hd + clamp(turn(vel - hd), -0.6, 0.6) * 0.55; cam.h += turn(want - cam.h) * (1 - Math.exp(-dt * (race.tick < COUNTDOWN ? 1.7 : 5.5))); const [d0, h0] = SPOTS[camMode], d = d0 + sp * 0.014 + (tall ? 0.7 : 0), h = h0;
    if (camMode === 2) { const v = views[0], a = v.at; V.set(0, a.top(a.uc * 0.75) + a.y0 + 0.42, a.z(a.uc * 0.8)); v.group.localToWorld(V); cam.p.copy(V); V2.set(0, 0.35, 30); v.group.localToWorld(V2); cam.l.copy(V2); }
    else { V.set(p.x - Math.sin(cam.h) * d, p.y + h - (views[0].spec.ride - 0.5), p.z - Math.cos(cam.h) * d); cam.p.x = V.x; cam.p.z = V.z; cam.p.y += (V.y - cam.p.y) * (1 - Math.exp(-dt * 9)); cam.l.set(p.x + Math.sin(cam.h) * 3.4, p.y + 0.75, p.z + Math.cos(cam.h) * 3.4); }
    const f = (tall ? 74 : 58) + sp * 0.2 + (c.burn ? 9 : 0); cam.fov += (Math.min(f, 98) - cam.fov) * (1 - Math.exp(-dt * 4)); }
  cam.p.y = Math.max(cam.p.y, heightAt(world, cam.p.x, cam.p.z) + 0.55); camera.position.copy(cam.p); shake *= Math.exp(-dt * 5.5); const s = shake + c.speed * 0.00035 + (c.burn ? 0.02 : 0); camera.position.x += (Math.random() - 0.5) * s; camera.position.y += (Math.random() - 0.5) * s; camera.up.copy(UP); if (camMode === 2 && !body) camera.up.set(c.ux, c.uy, c.uz).lerp(UP, 0.3).normalize(); camera.lookAt(cam.l); if (Math.abs(camera.fov - cam.fov) > 0.05) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
}
const turn = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

function stepRace(dt) {
  if (slowmo > 0) { slowmo -= dt; dt *= 0.32; } acc += Math.min(dt, 0.1); let n = 0;
  while (acc >= TICK) { acc -= TICK; if (++n > 5) { acc = 0; break; } // a slow phone runs the race slower rather than wrong
    let [s, k] = window.drive?.pilot?.() ?? input(); if (opt.help) [s, k] = assist(race, s, k, opt.help); if (!fin) tape.add(s, k); prev.forEach((p, i) => { const q = cur[i]; prev[i] = q; cur[i] = p; }); race.step(s, k); if (race.cars[0].done && !fin) fin = { place: race.result.indexOf(0) + 1, smash: race.cars[0].smash, health: race.cars[0].health, ticks: race.tick, time: race.cars[0].done, broke: race.cars[0].broke, fly: race.cars[0].fly, boss: !race.result.slice(0, race.result.indexOf(0)).includes(1) }; race.cars.forEach((c, i) => snapOf(c, cur[i])); for (const e of race.events) show(e); race.events.length = 0; const left = (COUNTDOWN - race.tick) * TICK;
    if (race.tick <= COUNTDOWN && race.tick % 60 === 30) { $("count").textContent = left > 0.1 ? Math.round(left) : "Жми!"; $("count").className = `r${left > 0.1 ? "" : " go"}`; snd.play(left > 0.1 ? "beep" : "go"); } if (race.tick === COUNTDOWN) { $("count").textContent = "Жми!"; $("count").className = "r go"; snd.play("go"); haptic("heavy"); snd.rock(opt.music); } if (race.tick === COUNTDOWN + 55) $("count").textContent = ""; }
  const k = acc / TICK; views.forEach((v, i) => { const c = race.cars[i]; v.update(prev[i], cur[i], k, dt, heightAt(world, c.x, c.z)); if (i) { const d = Math.hypot(c.x - cam.p.x, c.z - cam.p.z), lim = [16, 24, 34, 60][quality]; v.lod(d > (v.far ? lim * 0.88 : lim)); } }); trails(dt); if (comboT > 0 && (comboT -= dt) <= 0) { if (combo > 3) pop(`Розтрощено ${combo}`); combo = 0; }
  chase(dt, k); hud(); if (endAt && performance.now() > endAt) { endAt = 0; results(); }
  const c = race.cars[0]; let near = null, nd = 40; race.cars.forEach((o, i) => { if (!i || o.wrecked) return; const d = Math.hypot(o.x - c.x, o.z - c.z); if (d < nd) { nd = d; near = o; } }); let sl = 0; for (const w of c.wheels) sl += w.on && Math.abs(w.d) < world.hw ? w.slide : 0; snd.frame({ rpm: c.rpm, gas: c.keys & (GAS | BRAKE) ? 1 : 0.15, slide: Math.min(1.2, sl * 0.5), speed: c.speed, burn: c.burn, big: c.spec.redline < 6600, other: near ? { rpm: near.rpm, d: nd, big: near.spec.redline < 6600 } : null });
}

// ---------- input ----------
const held = {}, touch = { id: null, x: 0, v: 0 }; let keyS = 0, idle = false; // idle: put back on the road with nobody at the wheel, so the gas waits for a hand
const handsOn = () => touch.id !== null || Object.values(held).some(Boolean);
const steerTo = (v) => { touch.v = clamp(v, -1, 1); $("knob").querySelector("i").style.transform = `translateX(${touch.v * 54}px) rotate(${touch.v * 95}deg)`; };
function input() { if (idle && handsOn()) { idle = false; $("count").textContent = ""; } const left = held.ArrowLeft || held.KeyA, right = held.ArrowRight || held.KeyD, want = (left ? 1 : 0) - (right ? 1 : 0); keyS += clamp(want - keyS, -0.085, 0.085); const s = Math.abs(touch.v) > 0.02 ? -Math.sign(touch.v) * Math.abs(touch.v) ** 1.35 : keyS; const brake = held.ArrowDown || held.KeyS || held.pBrake, gas = held.ArrowUp || held.KeyW || held.pGas || (opt.auto && !brake && !idle); return [Math.round(s * 127) | 0, (gas ? GAS : 0) | (brake ? BRAKE : 0) | (held.Space || held.pHand ? HAND : 0) | (held.ShiftLeft || held.ShiftRight || held.KeyN || held.pNos ? NITRO : 0) | (held.KeyR || held.reset ? RESET : 0)]; }
function wireInput() {
  addEventListener("keydown", (e) => { if (state !== "race") return; held[e.code] = true; if (e.code === "KeyC") nextCam(); if (e.code === "Escape") pause(); if (/Arrow|Space/.test(e.code)) e.preventDefault(); }); addEventListener("keyup", (e) => { held[e.code] = false; }); addEventListener("blur", () => { for (const k in held) held[k] = false; });
  const pad = $("steer"); pad.addEventListener("pointerdown", (e) => { snd.unlock(); if (touch.id !== null) return; touch.id = e.pointerId; const r = $("knob").getBoundingClientRect(), inside = e.clientX > r.left - 12 && e.clientX < r.right + 12 && e.clientY > r.top - 24; touch.x = inside ? r.left + r.width / 2 : e.clientX; pad.setPointerCapture?.(e.pointerId); steerTo((e.clientX - touch.x) / 62); }); pad.addEventListener("pointermove", (e) => { if (e.pointerId === touch.id) steerTo((e.clientX - touch.x) / 62); }); const end = (e) => { if (e.pointerId === touch.id) { touch.id = null; steerTo(0); } }; pad.addEventListener("pointerup", end); pad.addEventListener("pointercancel", end);
  for (const id of ["pGas", "pBrake", "pNos", "pHand"]) { const el = $(id), set = (v) => (e) => { e.preventDefault(); held[id] = v; el.classList.toggle("on", v); if (v) { el.setPointerCapture?.(e.pointerId); if (id !== "pGas") haptic("light"); } }; el.addEventListener("pointerdown", set(true)); el.addEventListener("pointerup", set(false)); el.addEventListener("pointercancel", set(false)); }
  $("menuBtn").onclick = () => pause(); document.addEventListener("visibilitychange", () => { if (document.hidden && state === "race" && !paused && !endAt) pause(); }); document.addEventListener("contextmenu", (e) => e.preventDefault()); document.addEventListener("gesturestart", (e) => e.preventDefault());
}
const CAMN = ["Близько", "Далеко", "З капота"]; const nextCam = () => { camMode = (camMode + 1) % 3; opt.cam = camMode; store.set("drive.opt", opt); };
function pause() {
  if (state !== "race" || $("sheet").classList.contains("on")) return; paused = true; snd.quiet(); snd.rock(false); const box = $("sheet").firstElementChild, row = (id, n, v) => `<button class="opt" data-o="${id}"><span>${n}</span><em>${v}</em></button>`; const draw = () => { box.innerHTML = `<h2 class="r">Пауза</h2>${row("cam", "Камера", CAMN[camMode])}${row("auto", "Газ", opt.auto ? "сам тисне" : "педаль")}${row("help", "Допомога в поворотах", ["нема", "лише гальма", "легка", "сильна"][opt.help])}${row("sound", "Звук", snd.isOn() ? "є" : "нема")}${row("music", "Музика", opt.music ? "грає" : "нема")}${row("q", "Графіка", ["Проста", "Середня", "Гарна", "Найкраща"][quality])}<div class="foot"><button class="big alt" data-o="quit">Здатися</button><button class="big" data-o="go">Далі</button></div><p style="margin:12px 0 0"><button data-o="reset" style="text-decoration:underline">Повернути авто на дорогу</button></p>`; }; draw(); $("sheet").classList.add("on");
  box.onclick = (e) => { const o = e.target.closest("[data-o]")?.dataset.o; if (!o) return; const resume = () => { $("sheet").classList.remove("on"); paused = false; snd.rock(opt.music); }; if (o === "go") return resume(); if (o === "reset") { held.reset = true; setTimeout(() => { held.reset = false; }, 250); return resume(); } if (o === "quit") { $("sheet").classList.remove("on"); return home(); } if (o === "cam") nextCam(); if (o === "auto") { opt.auto = !opt.auto; document.body.classList.toggle("auto", opt.auto); } if (o === "help") opt.help = (opt.help + 3) % 4; if (o === "sound") { opt.sound = !opt.sound; snd.setOn(opt.sound); } if (o === "music") opt.music = !opt.music; if (o === "q") { auto = false; setQuality((quality + 1) % 4); store.set("drive.q", quality); } store.set("drive.opt", opt); draw(); };
}

// ---------- numbers on the screen ----------
let mapPic = null, hudN = 0, zone = null;
/** The shape of a track for its card, drawn from its corners. */
function outline(id) {
  const p = TRACKS[id].split(" ").map((t) => t.split(",").map((v) => -v)), n = p.length, xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x = Math.min(...xs) - 3, y = Math.min(...ys) - 3, f = (v) => v.toFixed(1);
  const to = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.min(3, l * 0.45) / l; return `${f(a[0] + (b[0] - a[0]) * k)} ${f(a[1] + (b[1] - a[1]) * k)}`; };
  return `<svg viewBox="${x} ${y} ${Math.max(...xs) + 3 - x} ${Math.max(...ys) + 3 - y}" aria-hidden="true"><path d="${p.map((q, i) => `${i ? "L" : "M"}${to(q, p[(i + n - 1) % n])}Q${f(q[0])} ${f(q[1])} ${to(q, p[(i + 1) % n])}`).join("")}Z"/></svg>`;
}
/** How the race went against its goal. */
const goalLine = (s, f) => ({ place: () => `Місце: ${f.place}. ${goalText(s, s.goal[0], 0)}`, boss: () => (f.boss ? "Боса позаду" : "Бос приїхав раніше"), smash: () => `Розтрощено речей: ${f.broke}`, fly: () => `У повітрі: ${f.fly.toFixed(1)} с`, time: () => `Час: ${clock(f.time * TICK)}`, care: () => `Стан авто: ${Math.round(f.health)}%, час ${clock(f.time * TICK)}` })[s.kind]();
/** The same while racing: what there is and what the next star needs. */
function goalNow(c) {
  const s = stage, up = (v) => s.goal.find((g) => v < g) ?? s.goal[2], t = (race.tick - COUNTDOWN) * TICK; if (race.tick < COUNTDOWN) return goalText(s, s.goal[0], 0);
  if (s.kind === "smash") return `Розтрощено ${c.broke} з ${up(c.broke)}`; if (s.kind === "fly") return `У повітрі ${(c.fly + (c.air > 0.7 ? c.air : 0)).toFixed(1)} з ${up(c.fly)} с`; if (s.kind === "time") { const g = [...s.goal].reverse().find((v) => t <= v); return g ? `Встигни до ${mmss(g)}` : "Час вийшов"; }
  if (s.kind === "care") return `Стан ${Math.round(c.health)}%, встигни до ${mmss(s.within)}`; if (s.kind === "boss") { const b = race.cars[1], d = Math.round((b.prog - c.prog) * world.road.ds); return b.wrecked ? "Бос на брухті" : d > 0 ? `Бос попереду: ${d} м` : `Бос позаду: ${-d} м`; } return goalText(s, s.goal.find((g) => c.place_ > g) ?? 1, 0);
}
function drawMap() { const { road } = world, c = document.createElement("canvas"); c.width = c.height = 208; const g = c.getContext("2d"); let a = 1e9, b = -1e9, e = 1e9, f = -1e9; for (let i = 0; i < road.n; i++) { a = Math.min(a, road.xs[i]); b = Math.max(b, road.xs[i]); e = Math.min(e, road.zs[i]); f = Math.max(f, road.zs[i]); } const s = 180 / Math.max(b - a, f - e), at = (x, z) => [104 - (x - (a + b) / 2) * s, 104 - (z - (e + f) / 2) * s]; for (const [w, col] of [[11, "rgba(0,0,0,.55)"], [5, "#f6efe2"]]) { g.lineWidth = w; g.strokeStyle = col; g.lineJoin = "round"; g.beginPath(); for (let i = 0; i < road.n; i += 4) g.lineTo(...at(road.xs[i], road.zs[i])); g.closePath(); g.stroke(); } g.fillStyle = "#e2552a"; g.beginPath(); g.arc(...at(road.xs[road.start], road.zs[road.start]), 7, 0, 7); g.fill(); mapPic = { c, at }; }
function hud() {
  const c = race.cars[0]; $("nos").firstElementChild.style.transform = `scaleX(${c.nitro})`; $("rush").style.opacity = clamp((c.speed - 45) / 60, 0, 0.35) + (c.burn ? 0.65 : 0); if (hudN++ % 3) return; const z = world.zoneAt(c.at); if (z !== zone && race.tick > COUNTDOWN + 40 && !c.done) { zone = z; $("zone").textContent = z.name; $("zone").classList.remove("on"); void $("zone").offsetWidth; $("zone").classList.add("on"); }
  $("kmh").textContent = Math.round(c.speed * 3.6); $("gear").textContent = `${c.gear < 0 ? "задня" : `${c.gear}-а`} · км/год`; $("hp").firstElementChild.style.transform = `scaleX(${c.health / 100})`; if (c.place_ && c.place_ !== lastPlace) { if (lastPlace && !c.done) snd.play("tap"); lastPlace = c.place_; } $("place").innerHTML = race.tick < COUNTDOWN ? "" : `${c.place_ ?? 8}<small>/${race.cars.length}</small>`; $("lap").textContent = race.tick < COUNTDOWN ? world.def.name : `Коло ${clamp(c.lap + 1, 1, race.laps)} з ${race.laps}   ${clock(((c.done || race.tick - COUNTDOWN)) * TICK)}`; if (stage && !c.done) $("lap").append(document.createElement("br"), goalNow(c));
  const g = $("map").getContext("2d"); g.clearRect(0, 0, 208, 208); g.drawImage(mapPic.c, 0, 0); for (let i = race.cars.length - 1; i >= 0; i--) { const o = race.cars[i]; g.fillStyle = i ? (o.wrecked ? "#555" : entries[i].boss ? "#c13bff" : "#ff7a4d") : "#ffcf33"; g.strokeStyle = "#17130f"; g.lineWidth = 3; g.beginPath(); g.arc(...mapPic.at(o.x, o.z), i ? 6 : 9, 0, 7); g.fill(); g.stroke(); }
}
function results() {
  const c = race.cars[0], { place, smash } = fin, spec = views[0].spec, mine = { ...payFor(place, smash, spec, run.part), ...fin }, goal = stage, league = goal && CHAPTERS[goal.league], won = goal ? starsFor(goal, fin) : 0, ride = run, tapes = tape.runs; lastRun = { seed, map: world.def.id, car: me.car, parts: entries[0].parts, tape: tapes, ticks: fin.ticks, time: c.done, place, smash, total: mine.total }; const title = place === 1 ? "Перемога" : place === 8 ? "Останній, зате живий" : `${place} місце`, name = goal && !won ? (isBoss(goal) ? "Бос сильніший" : "Ціль не виконано") : title;
  const list = [...race.order].map((o, i) => `<div class="line${o.id ? "" : " me"}"><b>${i + 1}</b><span>${esc(entries[o.id].name)}, ${esc(CARS.find((q) => q.id === entries[o.id].car).name)}</span>${o.done ? clock(o.done * TICK) : o.wrecked ? "брухт" : "їде"}</div>`).join(""), box = $("sheet").firstElementChild, health = Math.round(fin.health), broken = smashed, cls = classOf(spec);
  const draw = (pay, note, again) => { const off = pay === null && !again ? " disabled" : ""; box.innerHTML = `<h2 class="r">${name}</h2>${goal ? `<div class="stars big3">${[1, 2, 3].map((k) => star(k <= won)).join("")}</div><p>${esc(goalLine(goal, fin))}</p>` : `<p>Розтрощено речей: ${broken}. Стан авто: ${health}%</p>`}${list}<div style="height:10px"></div><div class="sum"><span>За місце, клас ${cls.name}</span><b>${pay ? `${fmt(pay.prize)} ₴` : "…"}</b></div><div class="sum"><span>За руйнування</span><b>${pay ? `${fmt(pay.bonus)} ₴` : "…"}</b></div>${goal && won ? `<div class="sum"><span>${pay && !pay.reward ? "Ці зірки вже були" : "За нові зірки"}</span><b>${pay ? `${fmt(pay.reward ?? 0)} ₴` : "…"}</b></div>` : ""}<div class="sum t r"><span>Разом</span><span>${pay ? `+${fmt(pay.total + (pay.reward ?? 0))} ₴` : "…"}</span></div>${note ? `<p class="note">${esc(note)}</p>` : ""}<div class="foot">${again ? `<button class="big alt" data-o="home">Гараж</button><button class="big" data-o="send">Надіслати ще раз</button>` : `<button class="big alt" data-o="home"${off}>Гараж</button><button class="big" data-o="${goal && won ? "next" : "again"}"${off}>${goal && won ? "Далі" : "Ще раз"}</button>`}</div>`; };
  const send = async () => {
    draw(null, REAL ? "Судді передивляються заїзд…" : ""); const r = await bank.check(ride, tapes, mine); if (state !== "race" || run !== ride) return; if (r.lost) return draw(null, "Немає зв'язку. Заїзд збережено на телефоні, приз не пропаде.", true);
    if (!r.result) return draw(undefined, r.alert); snd.play("buy"); haptic("ok"); const q = r.result; if (goal && q.stars > (me.stars[goal.id] ?? 0)) me.stars[goal.id] = q.stars; draw(q, q.trophy ? `${league.boss.name}: «${league.boss.after}» ${CARS.find((c) => c.id === q.trophy).name} тепер у твоєму гаражі.` : goal && isBoss(goal) && !won ? `${league.boss.name} сміється і чекає на реванш.` : q.record ? "Новий рекорд траси в групі!" : ride.part < 1 ? `Сьогодні вже було ${FULL_RACES} гонок, далі до півночі платять п'яту частину.` : "");
  };
  $("sheet").classList.add("on"); box.onclick = (e) => { const o = e.target.closest("[data-o]")?.dataset.o; if (!o) return; if (o === "send") return send(); $("sheet").classList.remove("on"); if (o === "next") { stage = nextStage(me.stars, goal.league); if (!stage || me.stars[stage.id]) stage = nextStage(me.stars); return home().then(brief); } o === "again" ? begin() : home(); }; send();
}
let lastRun = null;

// ---------- loop ----------
let last = 0, slow = 0, fast = 0;
function loop(now) {
  requestAnimationFrame(loop); const raw = (now - last) / 1000; last = now; if (raw <= 0) return; const dt = Math.min(raw, 0.1); if (state === "load" || paused && state === "race" || !scene) return; time.value += dt; sky.update(time.value);
  if (state === "race") stepRace(dt); else if (state === "home" && shown) {
    spinV *= 0.94; spinA += dt * 0.16 - spinV * 0.0; const tall = innerHeight > innerWidth, d = tall ? 11.5 : 8, s = shown.spec; shown.update(shown.still, shown.still, 1, dt, garageAt.y); camera.position.set(garageAt.x + Math.sin(spinA) * d, garageAt.y + 1.75, garageAt.z + Math.cos(spinA) * d); const g = heightAt(world, camera.position.x, camera.position.z) + 0.5; if (camera.position.y < g) camera.position.y = g; camera.up.copy(UP); camera.lookAt(garageAt.x, garageAt.y + s.tall * 0.42 - (tall ? 0.55 : 0.45), garageAt.z); if (camera.fov !== (tall ? 52 : 40)) { camera.fov = tall ? 52 : 40; camera.updateProjectionMatrix(); } snd.quiet();
  }
  if (weather) { const c = state === "race" ? race.cars[0] : null; weather.update(time.value, camera.position, c?.vx, c?.vz); weather.mesh.visible = quality > 0; }
  if (beam) { const v = state === "race" ? views[0] : shown; if (v) { v.group.updateMatrixWorld(); beam.position.copy(v.group.localToWorld(V.set(0, 0.75, 1.6))); beam.target.position.copy(v.group.localToWorld(V.set(0, -1.2, 22))); beam.target.updateMatrixWorld(); } }
  puffs.update(dt); skids.update(); rubble.update(slowmo > 0 ? dt * 0.32 : dt); camera.updateMatrixWorld(); const f = state === "race" ? views[0].pos : garageAt; camera.getWorldDirection(V); const t = sky.sun.target.position, texel = 96 / (Q[quality].shadow || 1024); t.set(f.x + (state === "race" ? V.x * 26 : 0), f.y, f.z + (state === "race" ? V.z * 26 : 0)); t.x = Math.round(t.x / texel) * texel; t.z = Math.round(t.z / texel) * texel; sky.sun.position.copy(t).addScaledVector(sky.sun.dir, 150);
  ground.update(camera); scenery.update(time.value, camera.position, V); renderer.render(scene, camera);
  if (auto && !document.hidden && raw < 0.3) { slow = raw > 1 / 42 ? slow + 1 : Math.max(0, slow - 1); fast = raw < 1 / 56 ? fast + 1 : 0; if (slow > 50 && quality > 0) { slow = -80; fast = 0; setQuality(quality - 1); store.set("drive.q", quality); capped = true; } else if (fast > 900 && quality < 3 && !capped) { fast = 0; setQuality(quality + 1); } }
}
let capped = false;
async function boot() {
  try { tg?.ready(); tg?.expand(); tg?.disableVerticalSwipes?.(); tg?.setHeaderColor?.("#17130f"); tg?.setBackgroundColor?.("#17130f"); if (tg?.isVersionAtLeast?.("8.0") && /android|ios/.test(tg.platform)) tg.requestFullscreen?.(); const ins = () => { const s = tg.safeAreaInset ?? {}, c = tg.contentSafeAreaInset ?? {}, r = document.documentElement.style; r.setProperty("--st", `${(s.top ?? 0) + (c.top ?? 0)}px`); r.setProperty("--sb", `${s.bottom ?? 0}px`); }; ins(); for (const e of ["safeAreaChanged", "contentSafeAreaChanged", "fullscreenChanged"]) tg?.onEvent?.(e, ins); } catch { /* an old client */ }
  await Promise.race([document.fonts?.load('20px "Russo One"', "Жерсть"), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
  renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, powerPreference: "high-performance" }); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; camera = new THREE.PerspectiveCamera(60, 1, 0.12, 3600); quality = params.has("q") ? Number(params.get("q")) : store.get("drive.q", 2); snd.setOn(opt.sound); 
  addEventListener("resize", resize); wireGarage(); wireInput(); const door = bank.enter(); await loadMap(MAPS[map]); let got = await door; while (!got.ok) { $("loadText").innerHTML = `${esc(got.alert ?? "Казино не відповідає")}<br><button class="big" style="margin-top:14px;padding:0 26px">Ще раз</button>`; await new Promise((r) => { $("loadText").querySelector("button").onclick = r; }); $("loadText").textContent = "Стукаємо в гараж…"; got = await bank.enter(); } $("trial").hidden = REAL; await home(); if (got.paid) toast(`Минулу гонку зараховано: +${fmt(got.paid.total)} ₴`, 4500); last = performance.now(); requestAnimationFrame(loop); setTimeout(() => $("load").classList.add("off"), 60);
}
if (params.has("dev")) window.drive = { mem: () => ({ ...renderer.info.memory, programs: renderer.info.programs.length }), get race() { return race; }, get lastRun() { return lastRun; }, get info() { return renderer.info.render; }, get q() { return quality; }, me, begin, home, held, step: (dt) => stepRace(dt), get state() { return state; }, get views() { return views; }, THREE, get renderer() { return renderer; }, get scene() { return scene; }, get camera() { return camera; }, world: () => world, setMap: (i) => { map = i; }, set paused(v) { paused = v; }, endNow: () => results() };
boot();
