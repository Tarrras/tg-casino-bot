// The hall itself: room, machines, tables, the jackpot diamond, the bar and the big screen.
// Units are metres; the entrance is at the south (+z), the big screen at the north (-z).
import * as THREE from "./vendor/three.min.js";
import { buildGate } from "../race/gate.js";
import { Builder, canvasTexture, DISPLAY, NEON, floorPatch, glowSprite, makeMaterials, MirrorFloor, neonSign } from "./gfx.js";

export const ROOM = { x0: -13, x1: 13, z0: -12, z1: 13, h: 7.4 };
const PI = Math.PI;
const C = {
  wall: "#0f3b36", wallDark: "#0a2624", wood: "#2a1210", woodLight: "#4b2018", brass: "#e9b657", felt: "#0e6b4a", feltBlue: "#173f78",
  wine: "#6d1226", cream: "#f6ead2", ink: "#120b12", ruby: "#c2183c",
};
export const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
export const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const fmt = (n) => Number(n).toLocaleString("uk-UA").replace(/\u00a0/g, " ");

export const isNewYear = (d = new Date()) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 14);

// =====================================================================
export function buildWorld(scene) {
  const mats = makeMaterials();
  const b = new Builder();
  const colliders = [];
  const circle = (x, z, r) => colliders.push({ x, z, r });
  const block = (x0, x1, z0, z1) => colliders.push({ x0, x1, z0, z1 });
  const updaters = [];
  const world = { mats, colliders, stations: [], updaters };

  buildLights(scene);
  world.floor = buildFloor(scene);
  buildRoom(b, scene, updaters);

  // ---- 🎰 slot machines along the west wall ----
  world.slots = [];
  for (let i = 0; i < 6; i++) {
    const z = -2.2 + i * 2.05, x = -12.15;
    const m = new SlotMachine(b, scene, mats, x, z, PI / 2, i);
    world.slots.push(m);
    updaters.push((dt, t) => m.update(dt, t));
    block(x - 0.8, x + 0.55, z - 0.7, z + 0.7);
    scene.add(floorPatch(x + 0.2, z, 2.6, 2.4, 0, 0.8, true));
    world.stations.push({
      id: `sl${i}`, game: "sl", index: i, name: "Слоти", ico: "🎰", cta: "Крутити", x: x + 1.0, z, y: 1.4, r: 1.25, hit: [x, 1.3, z, 0.95],
      stand: [x + 1.15, z, -PI / 2], view: { look: [x + 0.1, 1.56, z], dir: [1, 0.2, 0], w: 1.62, h: 2.0 },
    });
  }
  const sl = neonSign("ДОДЕП?", "#ff3d81", 1.5); sl.position.set(-12.6, 4.6, 2.9); sl.rotation.y = PI / 2; scene.add(sl);
  flicker(sl, updaters, 0.4);
  scene.add(floorPatch(-10.6, 2.9, 5, 15, 0xff2f74, 0.3));

  // ---- 🎡 roulette ----
  world.roulette = new Roulette(b, scene, mats, -5.3, -4.4);
  updaters.push((dt, t) => world.roulette.update(dt, t));
  block(-7.9, -2.7, -5.5, -3.3);
  world.stations.push({
    id: "rl", game: "rl", name: "Рулетка", ico: "🎡", cta: "До столу", x: -5.3, z: -2.6, y: 1.2, r: 2.3, hit: [-5.3, 1, -4.4, 1.9],
    stand: [-4.6, -2.75, PI], view: null,
  });
  world.stations.at(-1).sign = hang(scene, b, "РУЛЕТКА", "#ff4d5e", -5.3, -4.4);

  // ---- 🃏 blackjack ----
  world.blackjack = new Blackjack(b, scene, mats, 5.3, -4.9);
  updaters.push((dt, t) => world.blackjack.update(dt, t));
  circle(5.3, -4.7, 1.95);
  world.stations.push({
    id: "bj", game: "bj", name: "Блекджек", ico: "🃏", cta: "Сісти за стіл", x: 5.3, z: -2.5, y: 1.2, r: 2.1, hit: [5.3, 1, -4.6, 1.8],
    stand: [5.3, -2.35, PI], view: { look: [5.3, 0.95, -4.35], dir: [0, 1.25, 0.8], w: 3.7, h: 2.75 },
  });
  world.stations.at(-1).sign = hang(scene, b, "21", "#ffc14d", 5.3, -4.9);

  // ---- ♠️ poker ----
  buildPoker(b, scene, mats, 5.6, 3.7);
  circle(5.6, 3.0, 1.7); circle(5.6, 4.4, 1.7);
  world.stations.push({
    id: "pk", game: "pk", name: "Покер", ico: "♠️", cta: "До столу", x: 3.6, z: 3.7, y: 1.2, r: 2.0, hit: [5.6, 1, 3.7, 1.8],
    stand: [3.35, 3.7, PI / 2], view: { look: [5.6, 0.9, 3.7], dir: [-0.8, 1.1, 0], w: 3.2, h: 2.4 },
  });
  world.stations.at(-1).sign = hang(scene, b, "ПОКЕР", "#6ee7ff", 5.6, 3.7);

  // ---- 🍺 bar ----
  buildBar(b, scene, updaters);
  block(9.9, 13, -1.4, 8.6);
  world.stations.push({
    id: "bar", game: "bar", name: "Бар", ico: "🍺", cta: "Взяти пиво", x: 9.2, z: 3.6, y: 1.2, r: 1.5, zr: 4.6, hit: [10.8, 1.2, 3.6, 1.5],
    stand: [9.35, 3.6, PI / 2], view: null,
  });

  // ---- ✈️ big screen and the plane over everybody's heads ----
  world.screen = new BigScreen(b, scene);
  updaters.push((dt, t) => world.screen.update(dt, t));
  block(-2.6, 2.6, -9.75, -8.75);
  world.stations.push({
    id: "cr", game: "cr", name: "Літачок", ico: "✈️", cta: "На посадку", x: 0, z: -7.7, y: 1.2, r: 2.2, hit: [0, 1, -9.2, 1.6],
    stand: [0, -7.9, PI], view: { look: [0, 3.95, -11.8], dir: [0, -0.02, 1], w: 7.3, h: 4.8 },
  });
  world.plane = new Plane3D(scene);
  updaters.push((dt, t) => world.plane.update(dt, t));

  // ---- 💎 jackpot ----
  world.jackpot = new Jackpot(b, scene, mats, 0, 1);
  updaters.push((dt, t) => world.jackpot.update(dt, t));
  circle(0, 1, 1.75);
  world.stations.push({
    id: "jp", game: "jp", name: "Джекпот", ico: "💎", cta: "Що в банку", x: 0, z: 1, y: 1.8, r: 2.9, hit: [0, 2, 1, 1.1],
    stand: [0, 3.3, PI], view: { look: [0, 2.15, 1], dir: [0, 0.12, 1], w: 3.2, h: 3.6 },
  });

  // ---- 🐗 the gate to the boar track (race.html) ----
  buildGate(b, scene, updaters, 13, -5.75);
  block(12.5, 13, -7.4, -4.1); circle(11.85, -8.3, 1.1);
  world.stations.push({
    id: "rc", game: "rc", name: "Кабанодром", ico: "🐗", cta: "На перегони", x: 11.9, z: -5.75, y: 1.2, r: 1.7, hit: [12.8, 1.5, -5.75, 1.5],
    stand: [11.9, -5.75, PI / 2], view: null,
  });

  if (isNewYear()) {
    buildTree(b, scene, updaters, 9.9, 10.9); circle(9.9, 10.9, 1.45);
    buildTree(b, scene, updaters, -9.9, 11.1, 0.8); circle(-9.9, 11.1, 1.2);
  } else {
    for (const x of [-10, 10]) { palm(b, x, 11); circle(x, 11, 0.7); }
  }

  b.build(mats, scene);
  return world;
}

function flicker(mesh, updaters, amount = 0.25) {
  const seed = Math.random() * 100;
  updaters.push((dt, t) => { mesh.material.opacity = Math.sin(t * 1.7 + seed) > 0.985 ? 1 - amount : 1; });
}

function hang(scene, b, text, color, x, z) {
  const s = neonSign(text, color, 0.95);
  s.position.set(x, 3.75, z);
  scene.add(s);
  const w = s.geometry.parameters.width;
  b.box("brass", C.brass, [x, 4.28, z], [w * 0.8, 0.035, 0.035]);
  for (const k of [-0.36, 0.36]) b.cyl("brass", C.brass, [x + w * k, (4.28 + ROOM.h) / 2, z], [0.012, 0.012, ROOM.h - 4.28, 6]);
  scene.add(floorPatch(x, z + 0.3, 6.6, 5.6, new THREE.Color(color), 0.26));
  return s;
}

// ---------------------------------------------------------------- lights
function buildLights(scene) {
  scene.add(new THREE.HemisphereLight(0xffdcb0, 0x3a1824, 0.75));
  const p = (color, k, x, y, z, d) => { const l = new THREE.PointLight(color, k, d, 1.6); l.position.set(x, y, z); scene.add(l); };
  p(0xffc983, 60, 0, 5.2, 1.5, 20);
  p(0xff5a90, 34, -9.6, 4.2, 2.6, 13);
  p(0xffa640, 34, 8.8, 3.9, 3.4, 13);
  p(0x8fc4ff, 40, 0, 4.4, -7.6, 15);
}

/** What shiny things reflect: a dark room with warm lamps and a couple of coloured signs. */
export function environment(renderer) {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x0b0708);
  const lamp = (c, k, x, y, z, w, h, d) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) }));
    m.position.set(x, y, z); s.add(m);
  };
  lamp(0xffd9a0, 9, 0, 7, 0, 5, 0.2, 5);
  lamp(0xffe7c4, 4, 5, 3, 9, 4, 1.6, 0.2);
  lamp(0xff3d81, 4, -9, 3, 1, 0.2, 2, 8);
  lamp(0xffa63d, 4, 9, 2.6, 1, 0.2, 2, 8);
  lamp(0x7fb8ff, 4, 0, 4, -9, 8, 4, 0.2);
  lamp(0x2a1510, 1, 0, -5, 0, 20, 0.2, 20);
  const pm = new THREE.PMREMGenerator(renderer);
  const t = pm.fromScene(s, 0.03).texture;
  pm.dispose();
  return t;
}

// ---------------------------------------------------------------- floor
function buildFloor(scene) {
  const w = ROOM.x1 - ROOM.x0, d = ROOM.z1 - ROOM.z0;
  const map = canvasTexture(1664, 1600, (g, W, H) => {
    const k = W / w, X = (x) => (x - ROOM.x0) * k, Z = (z) => (z - ROOM.z0) * k;
    g.fillStyle = "#0b0709"; g.fillRect(0, 0, W, H);
    // marble veins
    g.lineCap = "round";
    for (let i = 0; i < 90; i++) {
      let x = Math.random() * W, y = Math.random() * H, a = Math.random() * 6;
      g.strokeStyle = `rgba(210,180,170,${0.02 + Math.random() * 0.05})`; g.lineWidth = 0.6 + Math.random() * 2;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 14; j++) { a += (Math.random() - 0.5) * 0.9; x += Math.cos(a) * 24; y += Math.sin(a) * 24; g.lineTo(x, y); }
      g.stroke();
    }
    // brass fan pattern (deco scales) inlaid in the marble
    const r = k * 1.3;
    g.strokeStyle = "rgba(214,160,72,.26)"; g.lineWidth = 1.6;
    for (let row = 0, y = 0; y < H + r; y += r / 2, row++) {
      for (let x = row % 2 ? r / 2 : 0; x < W + r; x += r) {
        for (const q of [1, 0.72, 0.44]) { g.beginPath(); g.arc(x, y, (r / 2) * q, PI, 2 * PI); g.stroke(); }
      }
    }
    // red carpet from the door to the diamond
    g.fillStyle = "#4a0b1a"; g.fillRect(X(-1.35), Z(1), k * 2.7, H);
    g.strokeStyle = "#a9792f"; g.lineWidth = 5; g.strokeRect(X(-1.22), Z(0), k * 2.44, H + 20);
    g.strokeStyle = "rgba(233,182,87,.35)"; g.lineWidth = 2;
    for (let z = 1; z < 14; z += 0.7) { g.beginPath(); g.moveTo(X(0), Z(z)); g.lineTo(X(0.55), Z(z + 0.35)); g.lineTo(X(0), Z(z + 0.7)); g.lineTo(X(-0.55), Z(z + 0.35)); g.closePath(); g.stroke(); }
    // medallion around the diamond
    const cx = X(0), cy = Z(1);
    g.fillStyle = "#13090d"; g.beginPath(); g.arc(cx, cy, k * 3.1, 0, 7); g.fill();
    for (let i = 0; i < 32; i++) {
      g.fillStyle = i % 2 ? "#3a0d18" : "#8a6226";
      g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, k * (i % 2 ? 2.85 : 2.95), (i / 32) * 2 * PI, ((i + 1) / 32) * 2 * PI); g.fill();
    }
    g.fillStyle = "#0d0709"; g.beginPath(); g.arc(cx, cy, k * 2.05, 0, 7); g.fill();
    g.strokeStyle = "#c18f3e"; g.lineWidth = 6;
    for (const q of [3.1, 2.05]) { g.beginPath(); g.arc(cx, cy, k * q, 0, 7); g.stroke(); }
  }, { aniso: 8 });
  const floor = new MirrorFloor(new THREE.PlaneGeometry(w, d), map);
  floor.rotation.x = -PI / 2;
  floor.position.set((ROOM.x0 + ROOM.x1) / 2, 0, (ROOM.z0 + ROOM.z1) / 2);
  scene.add(floor);
  scene.add(floorPatch(0, 1, 11, 11, 0xffb45c, 0.32));
  scene.add(floorPatch(0, -8.4, 11, 6, 0x5ea8ff, 0.3));
  return floor;
}

// ---------------------------------------------------------------- room
function buildRoom(b, scene, updaters) {
  const { x0, x1, z0, z1, h } = ROOM;
  /** A wall of velvet flutes over dark panelling; local x runs along the wall, +z faces the room. */
  const wall = (len) => {
    b.box("matte", C.wallDark, [0, h / 2, -0.12], [len, h, 0.1]);
    const n = Math.round(len / 0.5);
    for (let i = 0; i < n; i++) b.cyl("matte", i % 2 ? C.wall : "#124640", [-len / 2 + (i + 0.5) * (len / n), (1.25 + h) / 2, -0.09], [len / n / 2, len / n / 2, h - 1.25, 7]);
    b.box("satin", C.wood, [0, 0.6, 0], [len, 1.2, 0.12]);
    const p = Math.round(len / 1.6);
    for (let i = 0; i < p; i++) b.box("satin", C.woodLight, [-len / 2 + (i + 0.5) * (len / p), 0.62, 0.06], [len / p - 0.3, 0.8, 0.03]);
    b.box("brass", C.brass, [0, 1.23, 0.05], [len, 0.06, 0.1]);
    b.box("brass", C.brass, [0, 0.06, 0.07], [len, 0.12, 0.04]);
    b.box("brass", C.brass, [0, h - 0.45, 0.1], [len, 0.07, 0.12]);
    b.box("satin", C.wood, [0, h - 0.2, 0.1], [len, 0.44, 0.3]);
  };
  const column = (x, z, ry) => {
    b.at(x, 0, z, ry, () => {
      b.box("satin", C.wood, [0, h / 2, 0.1], [0.72, h, 0.3]);
      for (const k of [-0.2, 0, 0.2]) b.box("brass", C.brass, [k, h / 2 + 0.3, 0.27], [0.045, h - 2.2, 0.05]);
      b.box("brass", C.brass, [0, 1.3, 0.22], [0.8, 0.1, 0.3]);
      // fan-shaped lamp
      for (let i = -3; i <= 3; i++) b.box("glow", "#ffcf87", [i * 0.055, 3.0 + 0.32 - Math.abs(i) * 0.045, 0.36], [0.042, 0.62 - Math.abs(i) * 0.09, 0.03], [0, 0, -i * 0.13]);
      b.cyl("brass", C.brass, [0, 2.93, 0.34], [0.12, 0.05, 0.16, 12]);
    });
    const s = glowSprite(0xffb35c, 2.6, 0.42);
    s.position.set(x + Math.sin(ry) * 0.6, 3.2, z + Math.cos(ry) * 0.6);
    scene.add(s);
  };
  const midX = (x0 + x1) / 2, midZ = (z0 + z1) / 2;
  b.at(midX, 0, z0, 0, () => wall(x1 - x0));
  b.at(midX, 0, z1, PI, () => wall(x1 - x0));
  b.at(x0, 0, midZ, PI / 2, () => wall(z1 - z0));
  b.at(x1, 0, midZ, -PI / 2, () => wall(z1 - z0));
  for (const x of [-12.6, -8.6, -4.6, 4.6, 8.6, 12.6]) column(x, z0, 0);
  for (const x of [-12.6, -7.4, -3, 3, 7.4, 12.6]) column(x, z1, PI);
  for (const z of [-7.6, -3.9, 10.6]) { column(x0, z, PI / 2); column(x1, z, -PI / 2); }

  // doors at the south
  b.at(0, 0, z1, PI, () => {
    b.box("satin", "#3b0c18", [0, 1.55, 0.12], [3, 3.1, 0.12]);
    for (const k of [-1, 1]) {
      b.box("satin", C.wine, [k * 0.73, 1.5, 0.2], [1.32, 2.8, 0.06]);
      b.cyl("brass", C.brass, [k * 0.2, 1.5, 0.3], [0.03, 0.03, 0.9, 8]);
      b.tor("brass", C.brass, [k * 0.73, 1.9, 0.24], [0.36, 0.02]);
    }
    b.box("brass", C.brass, [0, 3.12, 0.16], [3.2, 0.1, 0.2]);
  });
  const exit = neonSign("ПІВНИЙ ДЕП", "#ffb347", 1.35); exit.position.set(0, 4.3, z1 - 0.35); exit.rotation.y = PI; scene.add(exit);

  // ceiling: dark coffers, small stars, a stepped ring over the diamond
  b.box("matte", "#120a0f", [midX, h + 0.05, midZ], [x1 - x0, 0.1, z1 - z0]);
  for (let x = -10; x <= 10; x += 5) b.box("satin", "#241013", [x, h - 0.08, midZ], [0.24, 0.18, z1 - z0]);
  for (let z = -9; z <= 11; z += 5) b.box("satin", "#241013", [midX, h - 0.08, z], [x1 - x0, 0.18, 0.24]);
  const stars = new Float32Array(420 * 3);
  for (let i = 0; i < 420; i++) { stars[i * 3] = x0 + Math.random() * 26; stars[i * 3 + 1] = h - 0.03; stars[i * 3 + 2] = z0 + Math.random() * 25; }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(stars, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffdca6, size: 0.045, transparent: true, opacity: 0.85 })));

  chandelier(scene, updaters, 0, 1);
}

function chandelier(scene, updaters, x, z) {
  const b = new Builder(), g = new THREE.Group();
  [[2.5, 0, 26], [1.8, -0.42, 20], [1.05, -0.8, 12]].forEach(([r, y, n]) => {
    b.tor("brass", C.brass, [0, y, 0], [r, 0.05], [PI / 2, 0, 0]);
    b.tor("glow", "#ffd9a0", [0, y - 0.07, 0], [r - 0.02, 0.028], [PI / 2, 0, 0]);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * PI;
      b.add("satin", new THREE.OctahedronGeometry(0.075), "#ffe9cc", [Math.cos(a) * r, y - 0.32 - (i % 2) * 0.1, Math.sin(a) * r], [], [0.7, 2.2, 0.7]);
    }
  });
  for (let i = 0; i < 4; i++) { const a = (i / 4) * 2 * PI + 0.4; b.cyl("brass", C.brass, [Math.cos(a) * 1.2, 0.5, Math.sin(a) * 1.2], [0.012, 0.012, 1.4, 5], [Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9]); }
  b.build(makeMaterials(), g);
  g.position.set(x, 6.35, z);
  scene.add(g);
  g.children.forEach((c) => { c.matrixAutoUpdate = true; });
  updaters.push((dt) => { g.rotation.y += dt * 0.05; });
  const s = glowSprite(0xffc27a, 7.5, 0.34); s.position.set(x, 6, z); scene.add(s);
}

// ---------------------------------------------------------------- 🎰
export const SYMS = ["BAR", "🍇", "🍋", "7️⃣"];
const STRIP = [3, 1, 0, 2, 3, 2, 0, 1]; // symbols around a reel
let reelTex;
function reelTexture() {
  return reelTex ??= canvasTexture(256, 1664, (g, W, H) => {
    const s = H / 8;
    g.fillStyle = "#fff9ec"; g.fillRect(0, 0, W, H);
    g.textAlign = "center"; g.textBaseline = "middle";
    STRIP.forEach((sym, i) => {
      const y = H - (i + 0.5) * s; // v grows upwards
      g.fillStyle = i % 2 ? "#fff3da" : "#fffdf7"; g.fillRect(0, y - s / 2, W, s);
      g.fillStyle = "rgba(150,110,50,.35)"; g.fillRect(0, y + s / 2 - 2, W, 3);
      if (sym === 3) {
        g.save(); g.translate(W / 2, y + 6); g.transform(1, 0, -0.12, 1, 0, 0);
        g.font = `900 188px ${DISPLAY}`; g.lineJoin = "round";
        g.lineWidth = 20; g.strokeStyle = "#8a5b12"; g.strokeText("7", 0, 0);
        g.lineWidth = 10; g.strokeStyle = "#ffd166"; g.strokeText("7", 0, 0);
        const gr = g.createLinearGradient(0, -80, 0, 80); gr.addColorStop(0, "#ff4b4b"); gr.addColorStop(1, "#b30d23");
        g.fillStyle = gr; g.fillText("7", 0, 0); g.restore();
      } else if (sym === 0) {
        g.fillStyle = "#17131c"; g.beginPath(); g.roundRect(20, y - 50, W - 40, 100, 16); g.fill();
        g.lineWidth = 6; g.strokeStyle = "#e9b657"; g.stroke();
        g.font = `900 78px ${DISPLAY}`; g.fillStyle = "#ffe3a3"; g.fillText("BAR", W / 2, y + 5);
      } else {
        g.fillStyle = "#000"; g.font = `150px "Apple Color Emoji","Noto Color Emoji",sans-serif`; g.fillText(SYMS[sym], W / 2, y + 10);
      }
    });
  }, { aniso: 8 });
}
let reelGeo;
function reelGeometry(r, w) {
  if (reelGeo) return reelGeo;
  const N = 48, pos = [], uv = [], nor = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * 2 * PI;
    for (const s of [0, 1]) { pos.push((s - 0.5) * w, r * Math.sin(a), r * Math.cos(a)); nor.push(0, Math.sin(a), Math.cos(a)); uv.push(s, i / N); }
    if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2); }
  }
  reelGeo = new THREE.BufferGeometry();
  reelGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  reelGeo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  reelGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  reelGeo.setIndex(idx);
  return reelGeo;
}
const reelMat = () => (reelMat.m ??= new THREE.MeshStandardMaterial({ map: reelTexture(), roughness: 0.55, emissive: 0xffffff, emissiveMap: reelTexture(), emissiveIntensity: 0.42 }));

const CAB = ["#a3142f", "#14507a", "#5b2a86", "#0d6b4c", "#a35a12", "#8b1450"];
class SlotMachine {
  constructor(b, scene, mats, x, z, ry, i) {
    this.pos = new THREE.Vector3(x + 0.55, 1.35, z);
    const g = this.group = new THREE.Group();
    g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    const col = CAB[i % CAB.length];
    b.at(x, 0, z, ry, () => {
      b.box("satin", "#1a1014", [0, 0.06, 0], [1.2, 0.12, 0.95]);
      b.box("satin", col, [0, 0.5, -0.02], [1.1, 0.82, 0.84]);
      b.box("brass", C.brass, [0, 0.5, 0.405], [0.82, 0.56, 0.02]);
      b.box("satin", "#1b1015", [0, 0.5, 0.415], [0.76, 0.5, 0.02]);
      // sloping button panel
      b.box("satin", "#20141b", [0, 0.98, 0.3], [1.12, 0.1, 0.5], [0.28, 0, 0]);
      for (let k = 0; k < 4; k++) b.cyl("glow", ["#ffd166", "#7ef0b0", "#6ee7ff", "#ff5a7d"][k], [-0.36 + k * 0.19, 1.045, 0.34], [0.055, 0.055, 0.04, 14], [0.28, 0, 0]);
      b.box("glow", "#ff3355", [0.4, 1.045, 0.34], [0.17, 0.04, 0.12], [0.28, 0, 0]);
      // cabinet around the window (window: x ±0.47, y 1.21..1.77)
      b.box("satin", col, [0, 1.12, -0.05], [1.12, 0.14, 0.72]);
      for (const k of [-1, 1]) b.box("satin", col, [k * 0.525, 1.5, -0.05], [0.09, 0.66, 0.72]);
      b.box("satin", col, [0, 1.86, -0.05], [1.14, 0.16, 0.74]);
      b.box("matte", "#050304", [0, 1.5, -0.38], [1.0, 0.66, 0.05]);
      for (const k of [-0.157, 0.157]) b.box("brass", C.brass, [k, 1.5, 0.285], [0.02, 0.6, 0.03]);
      b.box("brass", C.brass, [0, 1.785, 0.31], [1.0, 0.03, 0.03]); b.box("brass", C.brass, [0, 1.205, 0.31], [1.0, 0.03, 0.03]);
      for (const k of [-0.485, 0.485]) b.box("brass", C.brass, [k, 1.495, 0.31], [0.03, 0.6, 0.03]);
      for (const k of [-0.445, 0.445]) b.box("glow", "#ff2d55", [k, 1.495, 0.3], [0.05, 0.035, 0.02]);
      // sunburst top
      b.cyl("satin", col, [0, 1.94, -0.05], [0.57, 0.57, 0.5, 32, 1], [PI / 2, 0, 0]);
      b.tor("brass", C.brass, [0, 1.94, 0.2], [0.55, 0.03, PI]);
      for (let k = 0; k <= 12; k++) { const a = (k / 12) * PI; b.sph("glow", k % 2 ? "#ffe2a0" : "#ff7aa2", [Math.cos(a) * 0.47, 1.94 + Math.sin(a) * 0.47, 0.22], 0.026); }
      b.cyl("brass", C.brass, [0.6, 1.2, 0], [0.06, 0.06, 0.1, 14], [0, 0, PI / 2]);
      // stool
      b.cyl("brass", C.brass, [0, 0.03, 1.15], [0.22, 0.25, 0.05, 20]); b.cyl("brass", C.brass, [0, 0.3, 1.15], [0.03, 0.03, 0.55, 8]);
      b.cyl("satin", C.wine, [0, 0.6, 1.15], [0.23, 0.21, 0.1, 24]);
    });
    const top = canvasTexture(256, 128, (c) => {
      c.fillStyle = "#1a0710"; c.fillRect(0, 0, 256, 128);
      c.font = `900 82px ${DISPLAY}`; c.textAlign = "center"; c.textBaseline = "middle"; c.shadowColor = "#ff3b3b"; c.shadowBlur = 18; c.fillStyle = "#ffd76a"; c.fillText("777", 128, 70);
    });
    this.sign = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.31), new THREE.MeshBasicMaterial({ map: top, toneMapped: false }));
    this.sign.position.set(0, 2.14, 0.206); g.add(this.sign);
    this.reels = [0, 1, 2].map((k) => {
      const m = new THREE.Mesh(reelGeometry(0.33, 0.285), reelMat());
      m.position.set((k - 1) * 0.314, 1.495, -0.06); g.add(m);
      const r = { mesh: m, a: this.angleOf(3, k), v: 0, to: null };
      m.rotation.x = r.a;
      return r;
    });
    // lever
    this.lever = new THREE.Group(); this.lever.position.set(0.65, 1.2, 0);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.55, 8), mats.brassPlain ??= new THREE.MeshStandardMaterial({ color: C.brass, metalness: 1, roughness: 0.24 }));
    rod.position.y = 0.27;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.065, 16, 12), new THREE.MeshStandardMaterial({ color: 0xe0203f, roughness: 0.2 }));
    knob.position.y = 0.56; this.lever.add(rod, knob); g.add(this.lever);
    this.pull = 0;
    this.win = glowSprite(0xffd166, 3, 0); this.win.position.set(0, 1.6, 0.5); g.add(this.win);
    this.winT = 0; this.state = "idle";
  }
  angleOf(sym, reel) { const k = reel % 2 ? STRIP.lastIndexOf(sym) : STRIP.indexOf(sym); return ((k + 0.5) / 8) * 2 * PI; }
  spin() { this.state = "spin"; this.pull = 1; this.winT = 0; this.reels.forEach((r, i) => { r.to = null; r.v = 17 + i * 1.5; }); this.started = performance.now(); }
  /** Stops the reels one by one on the given symbols; resolves when the last one is still. onStop(i) at each. */
  stop(symbols, onStop) {
    const wait = Math.max(0, 750 - (performance.now() - (this.started ?? 0)));
    return new Promise((done) => {
      this.reels.forEach((r, i) => setTimeout(() => {
        const base = this.angleOf(Math.max(0, SYMS.indexOf(symbols[i])), i);
        let to = base + Math.ceil((r.a + 2.4 - base) / (2 * PI)) * 2 * PI;
        r.from = r.a; r.to = to; r.t = 0; r.dur = Math.max(0.3, (2 * (to - r.a)) / 17); r.v = 0;
        setTimeout(() => { onStop?.(i); if (i === 2) { this.state = "idle"; done(); } }, r.dur * 1000);
      }, wait + i * 420));
    });
  }
  celebrate(sec = 4) { this.winT = sec; }
  update(dt, t) {
    for (const r of this.reels) {
      if (r.to != null) {
        r.t = Math.min(1, r.t + dt / r.dur);
        const e = 1 - (1 - r.t) ** 2;
        r.a = r.from + (r.to - r.from) * e + (r.t > 0.75 ? Math.sin((r.t - 0.75) * 4 * PI) * 0.07 * (1 - r.t) * 4 : 0);
        if (r.t >= 1) { r.a = r.to % (2 * PI); r.to = null; }
      } else if (r.v) r.a += r.v * dt;
      r.mesh.rotation.x = r.a;
    }
    this.pull = Math.max(0, this.pull - dt * 1.6);
    this.lever.rotation.x = Math.sin(this.pull * PI) * 1.25;
    if (this.winT > 0) { this.winT -= dt; this.win.material.opacity = 0.35 + 0.35 * Math.sin(t * 16); this.sign.visible = Math.sin(t * 20) > -0.4; }
    else { this.win.material.opacity = 0; this.sign.visible = true; }
  }
}

// ---------------------------------------------------------------- 🎡
const CHIP_COLORS = ["#e23b4e", "#2f7de1", "#f0b429", "#34b87a", "#a155d9", "#f07f2e", "#e8e3d6", "#22b8cf"];
export const colorFor = (id) => CHIP_COLORS[Math.abs(Number(id) || 0) % CHIP_COLORS.length];

class Roulette {
  constructor(b, scene, mats, x, z) {
    this.x = x; this.z = z; this.top = 0.93;
    b.at(x, 0, z, 0, () => {
      b.box("satin", C.wood, [0, 0.8, 0], [5.0, 0.22, 2.1]);
      b.box("matte", C.felt, [0, 0.915, 0], [4.8, 0.02, 1.9]);
      b.box("brass", C.brass, [0, 0.86, 1.055], [5.0, 0.03, 0.02]); b.box("brass", C.brass, [0, 0.86, -1.055], [5.0, 0.03, 0.02]);
      for (const k of [-1.7, 1.7]) { b.cyl("satin", C.woodLight, [k, 0.36, 0], [0.24, 0.42, 0.72, 20]); b.cyl("brass", C.brass, [k, 0.04, 0], [0.55, 0.6, 0.08, 28]); }
      // wheel bowl
      b.cyl("satin", "#3b160f", [-1.55, 0.97, 0], [0.9, 0.84, 0.14, 48]);
      b.tor("brass", C.brass, [-1.55, 1.04, 0], [0.88, 0.025], [PI / 2, 0, 0]);
    });
    scene.add(floorPatch(x, z, 7, 3.6, 0, 0.85, true));
    // layout
    const W = 1500, H = 860;
    this.layout = { x0: -0.52, w: 2.86, d: 1.64 };
    const tex = canvasTexture(W, H, (g) => this.drawLayout(g, W, H), { aniso: 8 });
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(this.layout.w, this.layout.d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, transparent: true }));
    cloth.rotation.x = -PI / 2; cloth.position.set(x + this.layout.x0 + this.layout.w / 2, 0.928, z); scene.add(cloth);
    // wheel
    this.wheel = new THREE.Group(); this.wheel.position.set(x - 1.55, 1.045, z); scene.add(this.wheel);
    const wt = canvasTexture(1024, 1024, (g) => this.drawWheel(g), { aniso: 8 });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.8, 74), new THREE.MeshStandardMaterial({ map: wt, roughness: 0.35, metalness: 0.1, emissive: 0xffffff, emissiveMap: wt, emissiveIntensity: 0.25 }));
    disc.rotation.x = -PI / 2; this.wheel.add(disc);
    const wb = new Builder();
    wb.cyl("satin", "#4b2018", [0, 0.05, 0], [0.1, 0.44, 0.1, 40]);
    wb.cyl("brass", C.brass, [0, 0.16, 0], [0.035, 0.06, 0.18, 16]); wb.sph("brass", C.brass, [0, 0.27, 0], 0.055);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * 2 * PI; wb.cyl("brass", C.brass, [Math.cos(a) * 0.13, 0.17, Math.sin(a) * 0.13], [0.012, 0.012, 0.26, 6], [0, -a, PI / 2]); wb.sph("brass", C.brass, [Math.cos(a) * 0.26, 0.17, Math.sin(a) * 0.26], 0.028); }
    const hub = new THREE.Group(); wb.build(mats, hub); this.wheel.add(hub);
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15 }));
    scene.add(this.ball);
    this.a = 0; this.v = 0.25; this.ballA = 0; this.ballR = 0.63; this.mode = "rest"; this.n = 0;
    this.chips = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.062, 0.062, 0.02, 20), new THREE.MeshStandardMaterial({ roughness: 0.4 }), 400);
    this.chips.count = 0; this.chips.frustumCulled = false; scene.add(this.chips);
    this.marker = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.014, 8, 28), new THREE.MeshBasicMaterial({ color: 0xfff1b8, toneMapped: false }));
    this.marker.rotation.x = PI / 2; this.marker.visible = false; scene.add(this.marker);
  }
  /** Cell rectangle of a bet kind on the 1500×860 layout. */
  static cell(kind) {
    const c = 98, x0 = 122, y0 = 40, r = 150, yD = y0 + 3 * r, h = 140;
    if (kind === "zero") return [20, y0, 98, 3 * r];
    if (kind[0] === "n") { const n = Number(kind.slice(1)), col = Math.floor((n - 1) / 3), row = 2 - ((n - 1) % 3); return [x0 + col * c, y0 + row * r, c, r]; }
    if (/^d\d$/.test(kind)) return [x0 + (Number(kind[1]) - 1) * 4 * c, yD, 4 * c, h];
    const i = ["low", "even", "red", "black", "odd", "high"].indexOf(kind);
    return [x0 + i * 2 * c, yD + h, 2 * c, h];
  }
  drawLayout(g, W, H) {
    g.clearRect(0, 0, W, H);
    g.lineWidth = 5; g.strokeStyle = "#f3e3bd"; g.textAlign = "center"; g.textBaseline = "middle";
    const cell = (kind, label, fill, size = 62, turn = false) => {
      const [x, y, w, h] = Roulette.cell(kind);
      if (fill) { g.fillStyle = fill; g.beginPath(); if (kind[0] === "n") g.ellipse(x + w / 2, y + h / 2, 41, 60, 0, 0, 7); else g.rect(x + 6, y + 6, w - 12, h - 12); g.fill(); }
      g.strokeRect(x, y, w, h);
      g.save(); g.translate(x + w / 2, y + h / 2 + 3); if (turn) g.rotate(-PI / 2);
      g.fillStyle = "#fff8e6"; g.font = `${size}px ${DISPLAY}`; g.fillText(label, 0, 0); g.restore();
    };
    cell("zero", "0", "#13804a", 84);
    for (let n = 1; n <= 36; n++) cell(`n${n}`, n, REDS.has(n) ? "#b3202e" : "#17141a", 56);
    cell("d1", "1–12"); cell("d2", "13–24"); cell("d3", "25–36");
    cell("low", "1–18", null, 50); cell("even", "ПАРНЕ", null, 40); cell("red", "", "#b3202e"); cell("black", "", "#17141a"); cell("odd", "НЕПАРНЕ", null, 32); cell("high", "19–36", null, 50);
  }
  drawWheel(g) {
    const R = 512, st = (2 * PI) / 37;
    g.translate(R, R);
    g.fillStyle = "#2a100b"; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
    ORDER.forEach((n, i) => {
      g.fillStyle = n === 0 ? "#13804a" : REDS.has(n) ? "#c01f30" : "#16131a";
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 486, (i - 0.5) * st, (i + 0.5) * st); g.closePath(); g.fill();
      g.strokeStyle = "#e9b657"; g.lineWidth = 3; g.stroke();
      g.save(); g.rotate(i * st); g.translate(448, 0); g.rotate(PI / 2); g.fillStyle = "#fff"; g.font = `46px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(n, 0, 0); g.restore();
    });
    g.strokeStyle = "#e9b657"; g.lineWidth = 6; for (const r of [486, 410]) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
    g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.arc(0, 0, 330, 0, 7); g.fill();
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  cellPos(kind, out = new THREE.Vector3()) {
    const [x, y, w, h] = Roulette.cell(kind);
    return out.set(this.x + this.layout.x0 + ((x + w / 2) / 1500) * this.layout.w, this.top, this.z - this.layout.d / 2 + ((y + h / 2) / 860) * this.layout.d);
  }
  setBets(bets) {
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), height = {}, col = new THREE.Color();
    let k = 0;
    for (const bet of bets) {
      this.cellPos(bet.kind, p);
      const o = ((Number(bet.id) % 7) / 7 - 0.43) * 0.09;
      const key = `${bet.kind}:${bet.id}`;
      const n = Math.max(1, Math.min(8, Math.round(Math.log2(bet.amount / 50))));
      for (let i = 0; i < n && k < 400; i++) {
        const y = height[key] = (height[key] ?? 0) + 0.021;
        this.chips.setMatrixAt(k, m.makeTranslation(p.x + o, p.y + y, p.z + o * 0.8));
        this.chips.setColorAt(k++, col.set(i % 2 ? "#fff6e0" : colorFor(bet.id)));
      }
    }
    this.chips.count = k; this.chips.instanceMatrix.needsUpdate = true;
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
  }
  /** Angle of a number's pocket in the wheel's own turn (texture x+ = angle 0, counted down in world). */
  pocket(n) { return -(ORDER.indexOf(n) * 2 * PI) / 37; }
  spin() { if (this.mode === "spin") return; this.mode = "spin"; this.v = 2.2; this.marker.visible = false; this.ballR = 0.76; }
  land(n) {
    this.n = n;
    if (this.mode !== "spin") { this.ballR = 0.76; this.v = 2.2; }
    this.mode = "land"; this.t = 0;
    // the ball ends in pocket n of a wheel that keeps turning: work in the wheel's frame
    const rel = this.ballA - this.a, goal = this.pocket(n);
    this.relFrom = rel; this.relTo = goal + Math.floor((rel - goal) / (2 * PI)) * 2 * PI - 4 * PI;
    return new Promise((r) => setTimeout(r, 3400));
  }
  rest(n) { this.mode = "rest"; this.n = n; this.showMarker(); }
  showMarker() { this.cellPos(this.n === 0 ? "zero" : `n${this.n}`, this.marker.position); this.marker.position.y += 0.03; this.marker.visible = true; }
  clearResult() { this.marker.visible = false; }
  update(dt, t) {
    const target = this.mode === "spin" ? 2.2 : this.mode === "land" ? 1.1 : 0.25;
    this.v += (target - this.v) * Math.min(1, dt * 1.2);
    this.a += this.v * dt;
    this.wheel.rotation.y = this.a;
    let y = 1.075;
    if (this.mode === "spin") { this.ballA -= dt * 7.5; this.ballR = 0.76; y = 1.1; }
    else if (this.mode === "land") {
      this.t = Math.min(1, this.t + dt / 3.3);
      const e = 1 - (1 - this.t) ** 2.4;
      this.ballA = this.a + this.relFrom + (this.relTo - this.relFrom) * e;
      const f = Math.max(0, (this.t - 0.55) / 0.45);
      this.ballR = 0.76 - 0.17 * Math.min(1, f * 1.25);
      y = 1.1 - 0.025 * f + (f > 0 && f < 1 ? Math.abs(Math.sin(f * 11)) * 0.06 * (1 - f) : 0);
      if (this.t >= 1) { this.mode = "rest"; this.showMarker(); }
    } else { this.ballA = this.a + this.pocket(this.n); this.ballR = 0.59; }
    this.ball.position.set(this.wheel.position.x + Math.cos(this.ballA) * this.ballR, y, this.z - Math.sin(this.ballA) * this.ballR);
    if (this.marker.visible) this.marker.scale.setScalar(1 + Math.sin(t * 6) * 0.12);
  }
}

// ---------------------------------------------------------------- 🃏
const cardTex = new Map();
function cardTexture(c) {
  if (cardTex.has(c)) return cardTex.get(c);
  const t = canvasTexture(192, 272, (g) => {
    g.fillStyle = "#fffdf8"; g.beginPath(); g.roundRect(0, 0, 192, 272, 20); g.fill();
    if (c === "?") {
      g.fillStyle = "#7c1226"; g.beginPath(); g.roundRect(12, 12, 168, 248, 12); g.fill();
      g.strokeStyle = "#e9b657"; g.lineWidth = 3;
      for (let y = 40; y < 260; y += 28) for (let x = 24; x < 190; x += 28) { g.beginPath(); g.arc(x, y, 12, PI, 2 * PI); g.stroke(); }
      return;
    }
    const rank = c.slice(0, -1), suit = c.slice(-1);
    g.fillStyle = suit === "♥" || suit === "♦" ? "#cf1f34" : "#17141a";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `92px ${DISPLAY}`; g.fillText(rank, rank.length > 1 ? 66 : 50, 60);
    g.font = `140px "DejaVu Sans","Segoe UI Symbol",sans-serif`; g.fillText(suit + "\ufe0e", 116, 186);
  });
  cardTex.set(c, t);
  return t;
}
const cardGeo = new THREE.PlaneGeometry(0.33, 0.468);

class Blackjack {
  constructor(b, scene, mats, x, z) {
    this.x = x; this.z = z; this.scene = scene; this.cards = new Map(); this.id = null; this.labels = [];
    b.at(x, 0, z, 0, () => {
      const half = (r, h) => new THREE.CylinderGeometry(r, r, h, 48, 1, false, -PI / 2, PI);
      b.add("satin", half(2.0, 0.14), C.wood, [0, 0.84, -0.45]);
      b.add("matte", half(1.88, 0.02), C.feltBlue, [0, 0.92, -0.43]);
      b.box("satin", C.wood, [0, 0.84, -0.5], [4.0, 0.14, 0.12]);
      b.cyl("satin", C.woodLight, [0, 0.4, 0.2], [0.4, 0.6, 0.76, 24]); b.cyl("brass", C.brass, [0, 0.04, 0.2], [0.85, 0.9, 0.08, 32]);
      b.box("satin", "#160d12", [1.3, 1.02, -0.27], [0.42, 0.18, 0.24], [0, 0.1, 0]); // shoe
      b.box("brass", C.brass, [-1.27, 0.95, -0.27], [0.6, 0.04, 0.2], [0, -0.05, 0]);
      for (let i = 0; i < 6; i++) for (let k = 0; k < 5; k++) b.cyl("satin", k % 2 ? "#fff3da" : CHIP_COLORS[i], [-1.51 + i * 0.095, 0.985 + k * 0.018, -0.27], [0.038, 0.038, 0.017, 12]);
    });
    scene.add(floorPatch(x, z + 0.4, 5.6, 4.6, 0, 0.85, true));
    const t = canvasTexture(1024, 512, (g) => {
      g.clearRect(0, 0, 1024, 512);
      g.strokeStyle = "rgba(243,227,189,.85)"; g.lineWidth = 4; g.fillStyle = "rgba(243,227,189,.9)"; g.textAlign = "center"; g.textBaseline = "middle";
      const arcText = (text, r, size) => { g.font = `${size}px ${DISPLAY}`; const n = text.length, step = (size * 0.74) / r; for (let i = 0; i < n; i++) { const a = PI / 2 + ((n - 1) / 2 - i) * step; g.save(); g.translate(512 + Math.cos(a) * r, Math.sin(a) * r); g.rotate(a - PI / 2); g.fillText(text[i], 0, 0); g.restore(); } };
      arcText("БЛЕКДЖЕК 3:2 · ДИЛЕР СТОЇТЬ НА 17", 205, 25);
      for (const r of [180, 228]) { g.beginPath(); g.arc(512, 0, r, 0.25, PI - 0.25); g.stroke(); }
      for (let i = 0; i < 6; i++) { const [sx, sz] = this.seat(i); const px = 512 + (sx / 1.88) * 512, py = ((sz + 0.43) / 1.88) * 512; g.beginPath(); g.arc(px, py, 58, 0, 7); g.stroke(); }
    }, { aniso: 8 });
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(3.76, 1.88), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    cloth.rotation.x = -PI / 2; cloth.position.set(x, 0.934, z - 0.43 + 0.94); scene.add(cloth);
  }
  seat(i) { const a = PI * (0.86 - (i * 0.72) / 5); return [Math.cos(a) * 1.4, -0.43 + Math.sin(a) * 1.4]; }
  /** Order of seats that keeps few players in the middle. */
  seatIndex(i, n) { return n <= 1 ? 2 : n === 2 ? [1, 4][i] : n === 3 ? [0, 2, 5][i] : n === 4 ? [0, 2, 3, 5][i] : i; }
  /** Puts the table's cards where the server says; new cards fly out of the shoe. */
  setTable(t) {
    const want = new Map();
    this.labels = [];
    if (t) {
      const lay = (cards, key, cx, cz, step) => cards.forEach((c, i) => want.set(`${t.id}:${key}:${i}`, { c, x: cx + (i - (cards.length - 1) / 2) * step, z: cz + (key === "d" ? 0 : (i % 2) * 0.02), y: 0.945 + i * 0.004 }));
      lay(t.dealer, "d", 0, -0.12, Math.min(0.36, 1.5 / Math.max(1, t.dealer.length)));
      if (t.dealer.length) this.labels.push({ x: this.x, y: 1.0, z: this.z - 0.46, html: `Дилер <b>${t.dealerTotal}${t.dealer.includes("?") ? "+?" : ""}</b>` });
      t.seats.forEach((s, i) => {
        const [sx, sz] = this.seat(this.seatIndex(i, t.seats.length));
        lay(s.hand, `s${s.id}`, sx, sz - 0.02, Math.min(0.17, 0.5 / Math.max(1, s.hand.length)));
        this.labels.push({ x: this.x + sx, y: 0.95, z: this.z + sz + 0.36, seat: s });
      });
    }
    for (const [k, o] of this.cards) if (!want.has(k)) { this.cards.delete(k); o.gone = 1; this.leaving = [...(this.leaving ?? []), o]; }
    let delay = 0;
    for (const [k, w] of want) {
      let o = this.cards.get(k);
      const goal = new THREE.Vector3(this.x + w.x, w.y, this.z + w.z);
      if (!o) {
        const m = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: cardTexture(w.c), transparent: true, roughness: 0.6, emissive: 0xffffff, emissiveMap: cardTexture(w.c), emissiveIntensity: 0.25 }));
        m.rotation.set(-PI / 2, 0, 0.6); m.position.set(this.x + 1.3, 1.1, this.z - 0.1); m.visible = false;
        this.scene.add(m);
        o = { mesh: m, from: m.position.clone(), t: -delay }; delay += 0.22;
        this.cards.set(k, o);
      } else if (o.c !== w.c) {
        m_swap(o, w.c); // the dealer's hidden card opens
      } else if (o.goal && o.goal.distanceToSquared(goal) > 1e-5) { o.from = o.mesh.position.clone(); o.t = 0.4; }
      o.c = w.c; o.goal = goal;
    }
    return delay > 0;
  }
  update(dt) {
    for (const o of this.cards.values()) {
      if (o.t < 1) {
        o.t += dt * 2.6;
        if (o.t > 0) {
          o.mesh.visible = true;
          const e = 1 - (1 - Math.min(1, o.t)) ** 3;
          o.mesh.position.lerpVectors(o.from, o.goal, e); o.mesh.position.y += Math.sin(Math.min(1, o.t) * PI) * 0.22;
          o.mesh.rotation.z = 0.6 * (1 - e);
        }
      }
      if (o.flip > 0) { o.flip = Math.max(0, o.flip - dt * 3); o.mesh.scale.x = Math.abs(Math.cos(o.flip * PI)) || 0.01; if (o.flip < 0.5 && o.next) { o.mesh.material.map = o.mesh.material.emissiveMap = cardTexture(o.next); o.next = null; } }
    }
    if (this.leaving?.length) this.leaving = this.leaving.filter((o) => { o.gone -= dt * 3; o.mesh.material.opacity = Math.max(0, o.gone); if (o.gone > 0) return true; this.scene.remove(o.mesh); o.mesh.material.dispose(); return false; });
  }
}
function m_swap(o, c) { o.flip = 1; o.next = c; }

// ---------------------------------------------------------------- ♠️
function buildPoker(b, scene, mats, x, z) {
  const oval = (r, h) => new THREE.CylinderGeometry(r, r, h, 48);
  b.at(x, 0, z, 0, () => {
    b.add("satin", oval(1.25, 0.16), "#1d0e14", [0, 0.84, 0], [], [1, 1, 1.55]);
    b.add("matte", oval(1.08, 0.03), C.wine, [0, 0.92, 0], [], [1, 1, 1.6]);
    b.tor("brass", C.brass, [0, 0.93, 0], [1.1, 0.012], [PI / 2, 0, 0]);
    b.cyl("satin", C.woodLight, [0, 0.4, 0], [0.35, 0.6, 0.76, 24]); b.cyl("brass", C.brass, [0, 0.04, 0], [0.8, 0.86, 0.08, 32]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 2 * PI + PI / 6, sx = Math.cos(a) * 1.75, sz = Math.sin(a) * 2.35;
      if (sx < -1.2 && Math.abs(sz) < 1.6) continue; // the side players walk up to
      b.at(sx, 0, sz, Math.atan2(-sx, -sz), () => {
        b.cyl("satin", C.wine, [0, 0.5, 0], [0.28, 0.26, 0.12, 24]); b.cyl("brass", C.brass, [0, 0.24, 0], [0.03, 0.03, 0.46, 8]); b.cyl("brass", C.brass, [0, 0.02, 0], [0.22, 0.24, 0.04, 20]);
        b.box("satin", C.wine, [0, 0.82, -0.24], [0.46, 0.5, 0.08], [-0.12, 0, 0]);
      });
      for (let k = 0; k < 7; k++) b.cyl("satin", k % 2 ? "#fff3da" : CHIP_COLORS[i], [Math.cos(a) * 0.78, 0.945 + k * 0.021, Math.sin(a) * 1.22], [0.06, 0.06, 0.02, 16]);
    }
  });
  scene.add(floorPatch(x, z, 4.6, 6, 0, 0.85, true));
  ["A♠", "K♠", "Q♠", "J♠", "10♠"].forEach((c, i) => {
    const m = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: cardTexture(c), transparent: true, roughness: 0.6 }));
    m.scale.setScalar(0.72); m.rotation.set(-PI / 2, 0, -PI / 2); m.position.set(x, 0.945, z + (i - 2) * 0.28); scene.add(m);
  });
}

// ---------------------------------------------------------------- 🍺
function buildBar(b, scene, updaters) {
  const z = 3.6;
  b.at(10.7, 0, z, -PI / 2, () => { // local +z faces the room (west)
    b.box("satin", C.wood, [0, 0.55, 0], [9.6, 1.1, 0.7]);
    for (let i = 0; i < 12; i++) b.box("satin", C.woodLight, [-4.4 + i * 0.8, 0.58, 0.36], [0.62, 0.78, 0.04]);
    b.box("satin", "#120a0d", [0, 1.13, 0.05], [9.9, 0.08, 0.95]);
    b.box("brass", C.brass, [0, 1.13, 0.53], [9.9, 0.05, 0.03]);
    b.box("glow", "#ffab4a", [0, 1.07, 0.47], [9.6, 0.02, 0.02]);
    b.cyl("brass", C.brass, [0, 0.2, 0.55], [0.03, 0.03, 9.6, 8], [0, 0, PI / 2]);
    for (let i = 0; i < 6; i++) { const x = -4 + i * 1.6; b.cyl("brass", C.brass, [x, 0.38, 1.05], [0.028, 0.028, 0.72, 8]); b.cyl("brass", C.brass, [x, 0.02, 1.05], [0.2, 0.22, 0.04, 18]); b.cyl("satin", C.wine, [x, 0.78, 1.05], [0.21, 0.19, 0.1, 20]); }
    // taps
    b.box("brass", C.brass, [0, 1.42, -0.12], [1.3, 0.1, 0.12]); for (const k of [-0.5, 0.5]) b.cyl("brass", C.brass, [k, 1.28, -0.12], [0.035, 0.035, 0.26, 10]);
    for (const k of [-0.36, 0, 0.36]) { b.cyl("brass", C.brass, [k, 1.35, 0.0], [0.016, 0.016, 0.14, 8]); b.cyl("satin", "#d23b3b", [k, 1.58, -0.08], [0.028, 0.02, 0.22, 10]); }
    // back shelf with lit bottles
    b.box("satin", "#160b0d", [0, 2.0, -1.95], [9.6, 3.6, 0.2]);
    const cols = ["#d98a1f", "#3f9d55", "#b3262e", "#e8d9a8", "#3a6fd0", "#8a3fb0", "#e26a2c"];
    for (let r = 0; r < 3; r++) {
      const y = 1.35 + r * 0.72;
      b.box("satin", C.woodLight, [0, y, -1.7], [9.3, 0.05, 0.36]); b.box("glow", "#ffb45c", [0, y + 0.035, -1.84], [9.2, 0.015, 0.02]);
      for (let i = 0; i < 34; i++) {
        const x = -4.45 + i * 0.27 + Math.sin(i * 7 + r) * 0.03, h = 0.26 + ((i * 7 + r * 5) % 5) * 0.035, c = cols[(i * 3 + r * 2) % cols.length];
        b.cyl("satin", c, [x, y + 0.03 + h / 2, -1.68], [0.055, 0.055, h, 8]); b.cyl("satin", c, [x, y + 0.03 + h + 0.05, -1.68], [0.018, 0.035, 0.12, 6]);
      }
    }
  });
  scene.add(floorPatch(9.6, z, 5, 12, 0xffa03a, 0.34));
  scene.add(floorPatch(10.6, z, 2.4, 11, 0, 0.8, true));
  const sign = neonSign("ПІВНИЙ ДЕП", "#ffa630", 1.75); sign.position.set(12.45, 4.75, z); sign.rotation.y = -PI / 2; scene.add(sign);
  flicker(sign, updaters, 0.5);
  // neon beer mug
  const mug = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    map: canvasTexture(256, 256, (g) => {
      g.lineCap = g.lineJoin = "round";
      const path = () => { g.beginPath(); g.roundRect(70, 90, 90, 120, 12); g.moveTo(160, 115); g.arc(168, 145, 30, -PI / 2, PI / 2); g.moveTo(92, 120); g.lineTo(92, 185); g.moveTo(115, 120); g.lineTo(115, 185); g.moveTo(138, 120); g.lineTo(138, 185); };
      const foam = () => { g.beginPath(); g.arc(80, 82, 18, PI * 0.8, PI * 1.9); g.arc(112, 68, 22, PI * 1.1, PI * 1.9); g.arc(148, 80, 18, PI * 1.2, PI * 2.3); };
      for (const [f, c] of [[path, "#ffa630"], [foam, "#fff2cf"]]) { g.shadowColor = c; g.strokeStyle = c; for (const [bl, lw] of [[30, 9], [14, 7]]) { g.shadowBlur = bl; g.lineWidth = lw; f(); g.stroke(); } g.shadowBlur = 0; g.strokeStyle = "#fff"; g.lineWidth = 2.5; f(); g.stroke(); }
    }),
  }));
  mug.position.set(12.45, 4.75, z - 4.2); mug.rotation.y = -PI / 2; scene.add(mug);
}

// ---------------------------------------------------------------- ✈️
class BigScreen {
  constructor(b, scene) {
    this.w = 7; this.h = 4.4; this.data = null; this.active = 1; this.acc = 0; this.shift = 0;
    b.at(0, 0, ROOM.z0, 0, () => {
      b.box("satin", "#0b0609", [0, 3.95, 0.2], [7.5, 4.9, 0.25]);
      for (const k of [-1, 1]) { b.box("brass", C.brass, [k * 3.68, 3.95, 0.34], [0.09, 4.75, 0.06]); b.box("brass", C.brass, [0, 3.95 + k * 2.33, 0.34], [7.45, 0.09, 0.06]); }
      b.box("glow", "#7fc3ff", [0, 1.5, 0.3], [7.2, 0.03, 0.03]);
      // check-in desk in front of it
      b.box("satin", "#101a2c", [0, 0.5, 2.8], [4.9, 1.0, 0.7]); b.box("brass", C.brass, [0, 1.03, 2.8], [5.0, 0.06, 0.8]); b.box("glow", "#7fc3ff", [0, 0.1, 3.16], [4.7, 0.025, 0.02]);
      for (const k of [-1.6, 0, 1.6]) { b.box("satin", "#0a0d14", [k, 1.25, 2.72], [0.62, 0.42, 0.05], [-0.25, 0, 0]); b.box("glow", "#3f8fd6", [k, 1.252, 2.752], [0.55, 0.35, 0.01], [-0.25, 0, 0]); }
    });
    scene.add(floorPatch(0, -9.2, 6.6, 2.4, 0, 0.8, true));
    this.tex = canvasTexture(896, 564, () => {}, { aniso: 2 });
    this.tex.generateMipmaps = false; this.tex.minFilter = THREE.LinearFilter;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(this.w, this.h), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false }));
    this.mesh.position.set(0, 3.95, ROOM.z0 + 0.36); scene.add(this.mesh);
    this.clouds = Array.from({ length: 8 }, (_, i) => ({ x: i / 8 + Math.random() * 0.08, y: 0.1 + Math.random() * 0.5, s: 1.4 + Math.random() * 1.6, v: 0.5 + Math.random() }));
    this.tex.redraw((g, W, H) => this.draw(g, W, H, 0));
  }
  /** data: { phase, m (hundredths), left (s), bets: [{name, amount, out}], history: [cents] } or null */
  update(dt) {
    this.acc += dt;
    const flying = this.data?.phase === "flying";
    if (this.acc < (flying ? 1 / 24 : this.active > 0.5 ? 1 / 10 : 1 / 3)) return;
    const d = this.acc; this.acc = 0;
    this.tex.redraw((g, W, H) => this.draw(g, W, H, d));
  }
  draw(g, W, H, dt) {
    const d = this.data, ph = d?.phase ?? null, m = d?.m ?? 100, flying = ph === "flying";
    this.shift += dt * (flying ? 0.08 * Math.min(4, m / 100) : 0.012);
    const sky = g.createLinearGradient(0, 0, 0, H);
    for (const [k, c] of ph === "crashed" ? [[0, "#3a1746"], [0.6, "#c2475a"], [1, "#f5a25d"]] : [[0, "#174a93"], [0.55, "#3f8fd6"], [1, "#a9d8f5"]]) sky.addColorStop(k, c);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(255,255,255,.42)";
    for (const c of this.clouds) {
      const x = ((((c.x - this.shift * c.v) % 1.3) + 1.3) % 1.3) * W - 0.15 * W, y = c.y * H;
      for (const [dx, dy, r] of [[0, 0, 14], [14, -6, 12], [26, 0, 13], [12, 5, 12], [-12, 4, 10]]) { g.beginPath(); g.arc(x + dx * c.s, y + dy * c.s, r * c.s, 0, 7); g.fill(); }
    }
    g.fillStyle = "#2f7a44"; g.fillRect(0, H - 34, W, 34);
    g.fillStyle = "rgba(255,255,255,.75)"; for (let x = -((this.shift * 700) % 60); x < W; x += 60) g.fillRect(x, H - 20, 30, 5);
    const k = 0.00007, ground = H - 46;
    if (flying || ph === "crashed") {
      const tEnd = Math.max(1, Math.log(m / 100) / k), tMax = Math.max(8000, tEnd * 1.15), mMax = Math.max(2, (m / 100) * 1.25);
      const P = (t) => [70 + ((W - 170) * t) / tMax, ground - ((ground - 150) * (Math.exp(k * t) - 1)) / (mMax - 1)];
      g.setLineDash([16, 13]); g.lineDashOffset = -performance.now() / 14; g.strokeStyle = "#fff"; g.lineWidth = 7; g.lineCap = "round";
      g.beginPath(); for (let i = 0; i <= 50; i++) { const [x, y] = P((tEnd * i) / 50); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.setLineDash([]);
      if (flying) { const [x, y] = P(tEnd), [px, py] = P(tEnd * 0.94); flatPlane(g, x, y, Math.atan2(y - py, x - px), 2.6); }
    } else flatPlane(g, 100, ground - 14, 0, 2.6);
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.shadowColor = "rgba(8,30,70,.7)"; g.shadowBlur = 16;
    const big = ph === "betting" ? `${d.left} с` : flying || ph === "crashed" ? `×${(m / 100).toFixed(2)}` : "ЛІТАЧОК";
    g.font = `${ph === "betting" ? 150 : flying || ph === "crashed" ? 160 : 118}px ${DISPLAY}`;
    if (ph === "crashed") g.fillStyle = "#ffe08a";
    const text = (s, y, lw) => { g.lineJoin = "round"; g.lineWidth = lw; g.strokeStyle = "rgba(10,34,82,.85)"; g.strokeText(s, W / 2, y); g.shadowBlur = 0; g.fillText(s, W / 2, y); };
    text(big, 205, 18);
    g.font = `36px ${DISPLAY}`; g.fillStyle = "#fff";
    const pax = new Set((d?.bets ?? []).map((x) => x.id)).size;
    text(ph === "betting" ? (pax ? `Посадка. На борту: ${pax}` : "Посадка. Став, поки не злетів") : flying ? "Летимо. Забирай!" : ph === "crashed" ? "Полетів" : "Став, і злітаємо", 312, 9);
    g.shadowBlur = 0;
    // last flights
    let x = 26; g.textAlign = "left"; g.font = `28px ${DISPLAY}`;
    for (const c of (d?.history ?? []).slice(0, 8)) {
      const s = `×${(c / 100).toFixed(2)}`, w = g.measureText(s).width + 24; if (x + w > W - 20) break;
      g.fillStyle = "rgba(8,24,52,.62)"; g.beginPath(); g.roundRect(x, 22, w, 44, 10); g.fill();
      g.fillStyle = c < 200 ? "#a9cdff" : c < 1000 ? "#86f3b6" : "#ffd166"; g.fillText(s, x + 12, 46); x += w + 9;
    }
  }
}
function flatPlane(g, x, y, ang, s) {
  g.save(); g.translate(x, y); g.rotate(ang); g.scale(s, s); g.lineJoin = "round"; g.strokeStyle = "#7a4b12"; g.lineWidth = 1.3;
  g.fillStyle = "#e05a47"; g.beginPath(); g.moveTo(-13, -3); g.lineTo(-20, -14); g.lineTo(-24, -14); g.lineTo(-22, -1); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = "#fff8e6"; g.beginPath(); g.moveTo(22, 0); g.quadraticCurveTo(21, -6, 11, -6); g.lineTo(-18, -3); g.lineTo(-24, -1); g.lineTo(-24, 2); g.lineTo(-16, 4); g.lineTo(11, 5); g.quadraticCurveTo(21, 5, 22, 0); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = "#e05a47"; g.fillRect(-16, 1, 30, 2);
  g.fillStyle = "#ffd166"; g.beginPath(); g.moveTo(6, 1); g.lineTo(-5, 15); g.lineTo(-11, 15); g.lineTo(-4, 1); g.closePath(); g.fill(); g.stroke();
  const p = 3 + Math.abs(Math.sin(performance.now() / 25)) * 7; g.strokeStyle = "rgba(60,60,70,.75)"; g.lineWidth = 2.2; g.beginPath(); g.moveTo(23, -p); g.lineTo(23, p); g.stroke();
  g.restore();
}

/** The same plane as a toy that circles over the hall while the round is in the air. */
class Plane3D {
  constructor(scene) {
    const b = new Builder(), g = this.group = new THREE.Group();
    b.add("satin", new THREE.CapsuleGeometry(0.24, 1.1, 6, 16), "#fff6e0", [0, 0, 0], [PI / 2, 0, 0]);
    b.box("satin", "#e05a47", [0, -0.02, 0], [0.5, 0.06, 1.3]);
    b.box("satin", "#ffd166", [0, 0.02, 0.18], [2.5, 0.05, 0.46]); b.box("satin", "#e05a47", [0, 0.03, -0.72], [0.95, 0.04, 0.26]); b.box("satin", "#e05a47", [0, 0.26, -0.74], [0.05, 0.42, 0.3], [-0.3, 0, 0]);
    b.sph("satin", "#3b82c4", [0, 0.17, 0.32], 0.17, [1, 0.8, 1.5]); b.cyl("brass", C.brass, [0, 0, 0.82], [0.03, 0.07, 0.12, 12], [PI / 2, 0, 0]);
    for (const [k, c] of [[-1.24, "#ff3b3b"], [1.24, "#4dff88"]]) b.sph("glow", c, [k, 0.03, 0.18], 0.045);
    b.build(makeMaterials(), g);
    this.prop = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.07, 0.02), new THREE.MeshStandardMaterial({ color: 0x3a3036, roughness: 0.5 })); this.prop.position.z = 0.88; g.add(this.prop);
    g.visible = false; scene.add(g);
    // vapour trail
    this.N = 46; this.trail = Array.from({ length: this.N }, () => new THREE.Vector3());
    this.trailGeo = new THREE.BufferGeometry(); this.trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.N * 3), 3));
    this.trailMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.3, map: glowSprite(0xffffff, 1).material.map, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(this.trailGeo, this.trailMat); this.points.frustumCulled = false; this.points.visible = false; scene.add(this.points);
    this.a = PI; this.mode = "off"; this.y = 2; this.m = 100; this.acc = 0;
  }
  fly(m) { this.m = m; if (this.mode === "fly") return; this.mode = "fly"; this.y = 2.2; this.group.visible = true; this.a = PI; this.place(0); this.trail.forEach((p) => p.copy(this.group.position)); this.points.visible = true; }
  crash() { if (this.mode !== "fly") return; this.mode = "leave"; this.t = 0; }
  off() { if (this.mode === "fly") { this.mode = "off"; this.group.visible = this.points.visible = false; } }
  place(dt) {
    const r = 5.3, x = Math.sin(this.a) * r * 1.15, z = 1 + Math.cos(this.a) * r;
    this.group.position.set(x, this.y + Math.sin(this.a * 3) * 0.16, z);
    this.group.rotation.set(-0.08, this.a + PI / 2, -0.38, "YXZ");
  }
  update(dt, t) {
    if (this.mode === "off") return;
    this.group.visible = this.points.visible = !this.hidden;
    this.prop.rotation.z += dt * 40;
    if (this.mode === "fly") { this.a += dt * (0.75 + Math.min(1.3, this.m / 700)); this.y += (4.6 - this.y) * Math.min(1, dt * 0.7); this.place(dt); }
    else {
      this.t += dt;
      const f = new THREE.Vector3(0, 0.55, 1).applyQuaternion(this.group.quaternion).normalize();
      this.group.position.addScaledVector(f, dt * (6 + this.t * 26)); this.group.rotation.x -= dt * 0.9;
      this.group.scale.setScalar(Math.max(0.01, 1 - this.t * 0.7));
      if (this.t > 1.4) { this.mode = "off"; this.group.visible = this.points.visible = false; this.group.scale.setScalar(1); }
    }
    this.acc += dt;
    if (this.acc > 0.035) { this.acc = 0; const last = this.trail.pop(); last.copy(this.group.position); this.trail.unshift(last); const p = this.trailGeo.attributes.position; this.trail.forEach((v, i) => p.setXYZ(i, v.x, v.y, v.z)); p.needsUpdate = true; }
  }
}

// ---------------------------------------------------------------- 💎
class Jackpot {
  constructor(b, scene, mats, x, z) {
    this.pos = new THREE.Vector3(x, 2.4, z);
    b.at(x, 0, z, 0, () => {
      b.cyl("satin", "#1a0c12", [0, 0.12, 0], [1.6, 1.7, 0.24, 48]); b.tor("brass", C.brass, [0, 0.24, 0], [1.6, 0.03], [PI / 2, 0, 0]); b.tor("glow", "#ffcf87", [0, 0.03, 0], [1.72, 0.02], [PI / 2, 0, 0]);
      b.cyl("satin", C.wine, [0, 0.4, 0], [1.1, 1.3, 0.32, 48]); b.tor("brass", C.brass, [0, 0.56, 0], [1.1, 0.03], [PI / 2, 0, 0]);
      b.cyl("satin", "#1a0c12", [0, 0.85, 0], [0.5, 0.72, 0.6, 12]); b.cyl("brass", C.brass, [0, 1.17, 0], [0.62, 0.52, 0.08, 32]);
      // heaps of coins
      for (let i = 0; i < 150; i++) { const a = i * 2.399, r = 0.72 + ((i * 37) % 100) / 100 * 0.62; b.cyl(i % 9 ? "brass" : "glow", i % 9 ? "#ffcf62" : "#fff0b8", [Math.cos(a) * r, 0.27 + Math.max(0, 1.3 - r) * 0.34 + (i % 3) * 0.03, Math.sin(a) * r], [0.085, 0.085, 0.02, 12], [Math.sin(i) * 0.5, 0, Math.cos(i * 3) * 0.5]); }
    });
    scene.add(floorPatch(x, z, 5, 5, 0, 0.8, true));
    // brilliant cut
    const gem = (r, h, g) => { const top = new THREE.CylinderGeometry(r * 0.56, r, h * 0.3, 10, 1), bot = new THREE.CylinderGeometry(r, 0.001, h * 0.7, 10, 1); top.translate(0, h * 0.15, 0); bot.translate(0, -h * 0.35, 0); bot.rotateY(PI / 10); return THREE.mergeGeometries([top.toNonIndexed(), bot.toNonIndexed()]); };
    const geo = gem(0.62, 1.15); geo.computeVertexNormals();
    this.gem = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xbdeeff, metalness: 0.65, roughness: 0.04, flatShading: true, envMapIntensity: 2.6, emissive: 0x2a7fd0, emissiveIntensity: 0.55 }));
    this.gem.position.set(x, 2.35, z); scene.add(this.gem);
    this.halo = glowSprite(0x8fd4ff, 3.6, 0.4); this.halo.position.copy(this.gem.position); scene.add(this.halo);
    this.sparks = [0, 1, 2, 3, 4].map(() => { const s = glowSprite(0xffffff, 0.5, 0); scene.add(s); return { s, t: Math.random() * 2 }; });
    // light shaft
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.3, 5.2, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd08a, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    shaft.position.set(x, 3.5, z); shaft.layers.set(1); scene.add(shaft);
    // turning band with the live sum
    this.tex = canvasTexture(2048, 160, () => {}, { aniso: 8 });
    this.band = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.18, 0.56, 64, 1, true), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false, depthWrite: false }));
    this.band.position.set(x, 1.55, z); scene.add(this.band);
    this.text = ""; this.set(null);
  }
  set(pool) {
    const s = pool == null ? "ДЖЕКПОТ  ♦  ДЖЕКПОТ  ♦  ДЖЕКПОТ  ♦  " : `ДЖЕКПОТ ${fmt(pool)} ₴  ♦  `.repeat(2);
    if (s === this.text) return;
    this.text = s; if (this.pool != null && pool > this.pool) this.bump = 1; this.pool = pool;
    this.tex.redraw((g, W, H) => {
      g.clearRect(0, 0, W, H);
      g.fillStyle = "rgba(20,6,10,.55)"; g.fillRect(0, 18, W, H - 36); g.fillStyle = "#e9b657"; g.fillRect(0, 14, W, 5); g.fillRect(0, H - 19, W, 5);
      g.font = `92px ${DISPLAY}`; g.textBaseline = "middle"; g.textAlign = "left"; g.fillStyle = "#ffe19a"; g.shadowColor = "#ff9d2e"; g.shadowBlur = 14;
      g.save(); g.scale(W / g.measureText(s).width, 1); g.fillText(s, 0, H / 2 + 4); g.restore(); g.shadowBlur = 0;
    });
  }
  update(dt, t) {
    this.bump = Math.max(0, (this.bump ?? 0) - dt * 1.4);
    this.gem.rotation.y += dt * (0.55 + this.bump * 8); this.gem.position.y = 2.42 + Math.sin(t * 1.3) * 0.07;
    this.gem.scale.setScalar(1 + Math.sin(this.bump * PI) * 0.25);
    this.halo.material.opacity = 0.3 + Math.sin(t * 2.1) * 0.08 + this.bump * 0.15;
    this.band.rotation.y -= dt * 0.35;
    for (const p of this.sparks) { p.t -= dt; if (p.t < 0) { p.t = 0.7 + Math.random() * 1.4; p.d = p.t; const a = Math.random() * 7; p.s.position.set(this.pos.x + Math.cos(a) * 0.6, 2.1 + Math.random() * 0.7, this.pos.z + Math.sin(a) * 0.6); } p.s.material.opacity = Math.max(0, Math.sin((1 - p.t / (p.d ?? 1)) * PI)) * 0.9; }
  }
}

// ---------------------------------------------------------------- 🎄
function buildTree(b, scene, updaters, x, z, k = 1) {
  const cols = ["#ff4d5e", "#ffd166", "#6ee7ff", "#ff8ad4", "#8dff9d"];
  b.cyl("satin", C.woodLight, [x, 0.25 * k, z], [0.18 * k, 0.22 * k, 0.5 * k, 12]);
  for (let i = 0; i < 6; i++) {
    const y = (0.75 + i * 0.62) * k, r = (1.45 - i * 0.22) * k;
    b.add("matte", new THREE.ConeGeometry(r, 1.05 * k, 14, 1), i % 2 ? "#0f5c38" : "#127046", [x, y + 0.3 * k, z], [0, i, 0]);
    for (let j = 0; j < 11 - i; j++) { const a = j * 2.399 + i, q = r * 0.86; b.sph(j % 3 ? "satin" : "glow", cols[(i + j) % 5], [x + Math.cos(a) * q, y - 0.08 * k, z + Math.sin(a) * q], 0.075 * k); }
  }
  const star = glowSprite(0xffe28a, 1.7 * k, 0.9); star.position.set(x, 4.75 * k, z); scene.add(star);
  b.add("glow", new THREE.OctahedronGeometry(0.17 * k), "#fff0b8", [x, 4.75 * k, z], [], [1, 1.5, 1]);
  scene.add(floorPatch(x, z, 5 * k, 5 * k, 0x6dff9e, 0.2)); scene.add(floorPatch(x, z, 3.6 * k, 3.6 * k, 0, 0.8, true));
  [["#c2183c", 1.15, 0.5, 0.42], ["#173f78", -0.9, 0.85, 0.5], ["#e9b657", 0.2, 1.3, 0.36]].forEach(([c, dx, dz, s]) => { const s2 = s * k, dir = z > 0 ? -1 : 1; b.box("satin", c, [x + dx * k, s2 / 2, z + dir * dz * k], [s2, s2, s2], [0, dx, 0]); b.box("satin", "#fff3da", [x + dx * k, s2 / 2, z + dir * dz * k], [s2 * 1.02, s2 * 1.02, s2 * 0.2], [0, dx, 0]); });
  updaters.push((dt, t) => { star.material.opacity = 0.75 + Math.sin(t * 3) * 0.2; });
}
function palm(b, x, z) {
  b.cyl("brass", C.brass, [x, 0.35, z], [0.45, 0.32, 0.7, 24]); b.cyl("matte", "#5a3a22", [x, 1.3, z], [0.05, 0.07, 1.4, 8]);
  for (let i = 0; i < 12; i++) { const a = i * 2.399; b.sph("matte", i % 2 ? "#1c6b3f" : "#227d49", [x + Math.cos(a) * 0.5, 2 + (i % 3) * 0.2, z + Math.sin(a) * 0.5], 0.5, [0.9, 0.12, 0.3]); }
}
