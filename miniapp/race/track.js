// Кабанодром: the track under floodlights, the stand with the crowd, the field in the middle, the sky.
// Metres; the home straight is at z = +20 and runs towards +x, the stand is behind it.
import * as THREE from "../hall/vendor/three.min.js";
import { Builder, canvasTexture, DISPLAY, floorPatch, glowSprite, glowTexture, makeMaterials, neonSign } from "../hall/gfx.js";
import { FINISH_X, LANE_W, LAP, laneOffset, RADIUS, STRAIGHT, trackAt, WIDTH } from "./sim.js";
import { LANE_COLORS } from "./boar.js";

const PI = Math.PI;
export const STAND = { x0: -26, x1: 32, z: RADIUS + 9.6, rows: 6, step: 1.15, rise: 0.62 };
export const PADDOCK = { x: 1.5, z: 6.5 }; // where a player looks at their own boar
/** Seats for real players: the first two rows by the finish. */
export const SEATS = Array.from({ length: 28 }, (_, i) => { const row = i < 14 ? 0 : 1, k = i % 14; return { x: FINISH_X - 1 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 1.12 + row * 0.5, y: 1.15 + row * STAND.rise, z: STAND.z + 0.55 + row * STAND.step }; });

export function buildTrack(scene, winter) {
  const mats = makeMaterials(), b = new Builder(), updaters = [], world = { updaters };
  lights(scene, winter); sky(scene, winter); ground(scene, winter); ribbon(scene, winter); rails(scene);
  gate(b, scene); stand(b, scene, world); masts(b, scene); field(b, scene, updaters, winter);
  world.screen = new Screen(b, scene);
  world.crowd = crowd(scene, updaters);
  if (winter) snow(scene, updaters);
  b.build(mats, scene);
  return world;
}

function lights(scene, winter) {
  scene.add(new THREE.HemisphereLight(winter ? 0xaec4ff : 0x9db2e8, winter ? 0x8d93b8 : 0x4a4230, 1.15));
  const d = new THREE.DirectionalLight(0xffe9c4, 2.1); d.position.set(12, 30, 26); scene.add(d);
  const r = new THREE.DirectionalLight(0x86a8ff, 0.7); r.position.set(-20, 14, -30); scene.add(r);
}

function sky(scene, winter) {
  const tex = canvasTexture(1024, 512, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H * 0.52);
    for (const [k, c] of [[0, "#070b24"], [0.45, "#141b4d"], [0.8, "#3b2c6e"], [1, "#a34b6b"]]) gr.addColorStop(k, c);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 420; i++) { g.fillStyle = `rgba(255,${235 + Math.random() * 20},${200 + Math.random() * 55},${0.25 + Math.random() * 0.75})`; const r = Math.random() ** 4 * 1.5 + 0.4; g.beginPath(); g.arc(Math.random() * W, Math.random() * H * 0.4, r, 0, 7); g.fill(); }
    // two rows of hills, with a village under the nearer one
    for (const [y, amp, c, n] of [[0.475, 22, "#1d1640", 5], [0.497, 15, winter ? "#262b52" : "#120f2a", 8]]) {
      g.fillStyle = c; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 4) { const a = (x / W) * PI * 2; g.lineTo(x, y * H - (Math.sin(a * n) * 0.5 + Math.sin(a * (n + 4) + 2) * 0.3 + Math.sin(a * 23) * 0.09) * amp); }
      g.lineTo(W, H); g.fill();
    }
    for (let i = 0; i < 90; i++) { g.fillStyle = Math.random() < 0.8 ? "#ffcf7a" : "#ff9a6a"; g.fillRect(Math.random() * W, H * (0.487 + Math.random() * 0.016), 1.6, 1.6); }
  }, { aniso: 1 });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 40, 20), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false })); dome.renderOrder = -5; dome.position.y = -2; scene.add(dome);
  const moon = new THREE.Mesh(new THREE.CircleGeometry(6, 40), new THREE.MeshBasicMaterial({ color: 0xfff3d6, fog: false, toneMapped: false })); moon.position.set(-62, 62, -112); moon.lookAt(0, 0, 0); scene.add(moon);
  const halo = glowSprite(0xffe2b0, 52, 0.4); halo.material.fog = false; halo.position.copy(moon.position).multiplyScalar(0.98); scene.add(halo);
}

function ground(scene, winter) {
  const tex = canvasTexture(512, 512, (g, W, H) => {
    g.fillStyle = winter ? "#cfd8ee" : "#3c6b34"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 5200; i++) { const k = Math.random(); g.fillStyle = winter ? (k < 0.5 ? "rgba(160,176,214,.16)" : "rgba(255,255,255,.35)") : (k < 0.5 ? "rgba(20,46,20,.28)" : "rgba(120,170,80,.22)"); g.beginPath(); g.arc(Math.random() * W, Math.random() * H, winter ? 1 + Math.random() * 5 : 0.8 + Math.random() * 2, 0, 7); g.fill(); }
    if (!winter) { g.fillStyle = "rgba(255,255,255,.05)"; g.fillRect(0, 0, W / 2, H); }
  }, { aniso: 8 });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(26, 26);
  const m = new THREE.Mesh(new THREE.CircleGeometry(152, 48), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 })); m.rotation.x = -PI / 2; m.position.y = -0.03; scene.add(m);
}

/** A strip that follows the track, from offset d0 to d1; the texture runs along it. */
function strip(d0, d1, y, unit, n = 260) {
  const pos = [], uv = [], idx = [], p = {}, reps = Math.round(LAP / unit);
  for (let i = 0; i <= n; i++) { const s = (i / n) * LAP; for (const [d, v] of [[d0, 0], [d1, 1]]) { trackAt(s, d, p); pos.push(p.x, y, p.z); uv.push((i / n) * reps, v); } if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function ribbon(scene, winter) {
  const tex = canvasTexture(1024, 1024, (g, W, H) => {
    g.fillStyle = "#7a5436"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) { const r = 1 + Math.random() * 6; g.fillStyle = Math.random() < 0.55 ? "rgba(58,34,18,.2)" : "rgba(196,150,100,.17)"; g.beginPath(); g.ellipse(Math.random() * W, Math.random() * H, r * (2 + Math.random() * 3), r * 0.6, 0, 0, 7); g.fill(); }
    // raked lines and hoof prints
    for (let i = 0; i < 110; i++) { g.strokeStyle = `rgba(48,28,14,${0.06 + Math.random() * 0.12})`; g.lineWidth = 1 + Math.random() * 3; const y = Math.random() * H; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    for (let i = 0; i < 150; i++) { const x = Math.random() * W, y = Math.random() * H; g.fillStyle = "rgba(36,20,10,.42)"; for (const k of [-4, 4]) { g.beginPath(); g.ellipse(x, y + k, 8, 3.4, 0, 0, 7); g.fill(); } }
    g.fillStyle = "rgba(255,246,228,.4)"; for (let l = 1; l < 6; l++) { const y = H * (0.5 + ((l - 3) * LANE_W) / WIDTH); g.fillRect(0, y - 3, W * 0.56, 6); }
    if (winter) { for (const y of [0, H]) for (let i = 0; i < 260; i++) { g.fillStyle = "rgba(222,230,248,.6)"; g.beginPath(); g.arc(Math.random() * W, Math.abs(y - Math.random() ** 2 * 70), 4 + Math.random() * 13, 0, 7); g.fill(); } }
  }, { aniso: 8 });
  tex.wrapS = THREE.RepeatWrapping;
  scene.add(new THREE.Mesh(strip(-WIDTH / 2, WIDTH / 2, 0, WIDTH), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, side: THREE.DoubleSide })));
  for (const k of [-1, 1]) scene.add(new THREE.Mesh(strip(k * (WIDTH / 2), k * (WIDTH / 2 + 0.22), 0.012, 4), new THREE.MeshBasicMaterial({ color: 0xf4ecdc, side: THREE.DoubleSide })));
  const check = canvasTexture(64, 384, (g) => { for (let y = 0; y < 24; y++) for (let x = 0; x < 4; x++) { g.fillStyle = (x + y) % 2 ? "#15101a" : "#fffaf0"; g.fillRect(x * 16, y * 16, 16, 16); } });
  const line = new THREE.Mesh(new THREE.PlaneGeometry(1.6, WIDTH), new THREE.MeshBasicMaterial({ map: check })); line.rotation.x = -PI / 2; line.position.set(FINISH_X, 0.02, RADIUS); scene.add(line);
  for (let l = 0; l < 6; l++) { // lane numbers in front of the start
    const t = canvasTexture(96, 96, (g) => { g.font = `84px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = LANE_COLORS[l]; g.fillText(String(l + 1), 48, 52); });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.05), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false })); m.rotation.set(-PI / 2, 0, PI / 2); m.position.set(FINISH_X + 3.4, 0.03, RADIUS + laneOffset(l)); scene.add(m);
  }
}

function rails(scene) {
  const white = new THREE.MeshStandardMaterial({ color: 0xfaf4e6, roughness: 0.45 }), p = {};
  for (const d of [-WIDTH / 2 - 0.7, WIDTH / 2 + 0.7]) {
    const pts = []; for (let i = 0; i < 120; i++) { trackAt((i / 120) * LAP, d, p); pts.push(new THREE.Vector3(p.x, 1.02, p.z)); }
    const curve = new THREE.CatmullRomCurve3(pts, true); scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.06, 6, true), white));
    const n = 84, post = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 1.02, 6), white, n), m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) { trackAt((i / n) * LAP, d, p); post.setMatrixAt(i, m.makeTranslation(p.x, 0.51, p.z)); }
    post.computeBoundingSphere(); scene.add(post);
  }
  // little flags of light along the rail
  const pos = [], col = [], c = new THREE.Color(); for (let i = 0; i < 180; i++) { trackAt((i / 180) * LAP, WIDTH / 2 + 0.7, p); pos.push(p.x, 1.16, p.z); c.set(["#ffd166", "#ff5d73", "#6ee7ff", "#8dff9d"][i % 4]); col.push(c.r, c.g, c.b); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.55, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })));
}

function gate(b, scene) {
  const x = FINISH_X, z = RADIUS, w = WIDTH / 2 + 1.1;
  for (const k of [-1, 1]) { b.box("satin", "#b3182f", [x, 2.9, z + k * w], [0.5, 5.8, 0.5]); for (let i = 0; i < 5; i++) b.box("satin", "#fff4df", [x, 0.6 + i * 1.16, z + k * w], [0.52, 0.5, 0.52]); b.sph("glow", "#ffd98a", [x, 6.1, z + k * w], 0.28); }
  b.box("satin", "#1b1230", [x, 5.5, z], [0.35, 1.5, w * 2]); for (const y of [4.72, 6.28]) b.box("glow", "#ffcf6b", [x, y, z], [0.4, 0.07, w * 2]);
  const t = canvasTexture(1024, 144, (g, W, H) => { g.fillStyle = "#1b1230"; g.fillRect(0, 0, W, H); for (let i = 0; i < 8; i++) for (const s of [0, 1]) for (let y = 0; y < 6; y++) { g.fillStyle = (i + y) % 2 ? "#fffaf0" : "#1b1230"; g.fillRect(s ? W - 192 + i * 24 : i * 24, y * 24, 24, 24); } g.font = `112px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#ffe08a"; g.shadowColor = "#ff9d2e"; g.shadowBlur = 16; g.fillText("ФІНІШ", W / 2, H / 2 + 6); });
  for (const k of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - 0.6, 1.36), new THREE.MeshBasicMaterial({ map: t, toneMapped: false })); m.position.set(x + k * 0.19, 5.5, z); m.rotation.y = (k * PI) / 2; scene.add(m); }
}

function stand(b, scene, world) {
  const { x0, x1, z, rows, step, rise } = STAND, w = x1 - x0, cx = (x0 + x1) / 2;
  b.box("matte", "#43203a", [cx, 0.55, z - 0.35], [w, 1.1, 0.25]); b.box("glow", "#ffcf6b", [cx, 1.13, z - 0.35], [w, 0.05, 0.28]);
  for (let i = 0; i < 24; i++) b.box("satin", i % 2 ? "#e9b657" : "#7d1f3c", [x0 + (i + 0.5) * (w / 24), 0.6, z - 0.49], [w / 24 - 0.12, 0.74, 0.04]);
  for (let i = 0; i < rows; i++) { const y = 0.95 + i * rise; b.box("matte", i % 2 ? "#5a3426" : "#6b4130", [cx, y / 2, z + i * step + step / 2], [w, y, step]); b.box("satin", "#8a5638", [cx, y + 0.02, z + i * step + 0.14], [w, 0.06, 0.16]); }
  const back = z + rows * step, top = 8.6;
  b.box("matte", "#2a1530", [cx, top / 2, back + 0.15], [w, top, 0.3]);
  for (let i = 0; i <= 6; i++) for (const q of [z - 0.1, back]) if (q === back || (i % 2 === 0 && i !== 4)) b.cyl("satin", "#d9b36a", [x0 + (w * i) / 6, top / 2, q], [0.11, 0.13, top, 10]);
  b.box("satin", "#7d1f3c", [cx, top + 0.35, (z + back) / 2 - 0.7], [w + 1.6, 0.22, back - z + 3], [0.09, 0, 0]);
  for (let i = 0; i < 29; i++) b.box("satin", i % 2 ? "#f7ead0" : "#c22a49", [x0 - 0.8 + (i + 0.5) * ((w + 1.6) / 29), top + 0.02, z - 2.2], [(w + 1.6) / 29, 0.7, 0.08]);
  for (let i = 0; i < 40; i++) b.sph("glow", ["#ffd98a", "#ff8c7a", "#8fe3ff"][i % 3], [x0 + (i + 0.5) * (w / 40), top - 0.42, z - 2.2], 0.1);
  const sign = neonSign("КАБАНОДРОМ", "#ff7a3d", 3.1, { font: DISPLAY }); sign.position.set(cx + 6, top + 2.3, z - 1.4); sign.rotation.y = PI; sign.material.side = THREE.FrontSide; scene.add(sign); world.sign = sign;
  const halo = glowSprite(0xff7a3d, 26, 0.3); halo.position.set(cx + 6, top + 2, z - 1); halo.scale.y = 9; scene.add(halo);
  scene.add(floorPatch(cx, z - 3, w, 7, 0xffc27a, 0.35));
}

function masts(b, scene) {
  for (const [x, z] of [[-40, 31], [40, 31], [-40, -31], [40, -31], [0, -33]]) {
    b.cyl("satin", "#59627a", [x, 7.5, z], [0.16, 0.3, 15, 10]); const a = Math.atan2(-x, -z);
    b.at(x, 15.2, z, a, () => { b.box("satin", "#2a3044", [0, 0, 0], [3.6, 2.1, 0.3], [0.35, 0, 0]); for (let i = 0; i < 8; i++) b.box("glow", "#fff6dc", [-1.3 + (i % 4) * 0.87, i < 4 ? 0.48 : -0.45, i < 4 ? 0.34 : 0.02], [0.68, 0.68, 0.08], [0.35, 0, 0]); });
    const s = glowSprite(0xfff0cf, 15, 0.55); s.position.set(x * 0.985, 15.2, z * 0.985); scene.add(s);
  }
  for (const [x, z, w, d] of [[0, 20, 74, 24], [0, -20, 74, 22], [44, 0, 26, 40], [-44, 0, 26, 40]]) { const f = floorPatch(x, z, w, d, 0xffe2ad, 0.22); f.position.y = 0.035; scene.add(f); }
}

function field(b, scene, updaters, winter) {
  // the big mug in the middle
  const mx = -17, mz = -2;
  b.cyl("satin", "#5d3621", [mx, 0.4, mz], [4.6, 5, 0.8, 36]); b.tor("brass", "#e9b657", [mx, 0.82, mz], [4.5, 0.12], [PI / 2, 0, 0]);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(3, 2.6, 7.4, 36), new THREE.MeshStandardMaterial({ color: 0xffb02e, emissive: 0xd97400, emissiveIntensity: 0.75, roughness: 0.12, transparent: true, opacity: 0.94 })); glass.position.set(mx, 4.5, mz); scene.add(glass);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * 2 * PI; b.cyl("satin", "#ffd98f", [mx + Math.cos(a) * 2.86, 4.5, mz + Math.sin(a) * 2.86], [0.14, 0.12, 7.2, 8], [Math.sin(a) * 0.054, 0, -Math.cos(a) * 0.054]); }
  b.tor("satin", "#ffd98f", [mx + 3.6, 4.7, mz], [1.75, 0.36, PI * 1.25], [0, 0, -PI * 0.62]);
  for (let i = 0; i < 40; i++) { const a = i * 2.4, r = 2.7 * Math.sqrt((i + 0.5) / 40); b.sph("matte", "#fffaf0", [mx + Math.cos(a) * r, 8.3 + (1 - r / 3) * 0.9 + (i % 3) * 0.12, mz + Math.sin(a) * r], 0.75 + (i % 4) * 0.12); }
  for (const [a, h] of [[0.7, 2.4], [2.4, 3.3], [1.5, 1.4]]) b.sph("matte", "#fffaf0", [mx + Math.cos(a) * 3, 8 - h / 2, mz + Math.sin(a) * 3], 0.42, [1, h, 0.7]);
  const g = glowSprite(0xffa630, 21, 0.42); g.position.set(mx, 5, mz); scene.add(g); scene.add(floorPatch(mx, mz, 22, 22, 0xffa630, 0.4));
  const bub = [], bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff1c4 }), 36), M = new THREE.Matrix4(); bm.frustumCulled = false; scene.add(bm);
  for (let i = 0; i < 36; i++) bub.push({ a: i * 2.4, p: Math.random(), v: 0.05 + Math.random() * 0.09, k: 0.6 + Math.random() });
  updaters.push((dt) => { bub.forEach((q, i) => { q.p = (q.p + q.v * dt) % 1; const y = 1.1 + q.p * 6.9, r = 2.66 + q.p * 0.4; bm.setMatrixAt(i, M.makeScale(q.k, q.k, q.k).setPosition(mx + Math.cos(q.a) * r, y, mz + Math.sin(q.a) * r)); }); bm.instanceMatrix.needsUpdate = true; });
  // the paddock: a round pen with straw
  b.at(PADDOCK.x, 0, PADDOCK.z, 0, () => {
    b.cyl("matte", "#c79a4c", [0, 0.01, 0], [3.1, 3.2, 0.06, 40]); for (let i = 0; i < 90; i++) { const a = i * 2.4, r = 3 * Math.sqrt((i + 0.5) / 90); b.box("matte", i % 3 ? "#e3bf6d" : "#a97d35", [Math.cos(a) * r, 0.055, Math.sin(a) * r], [0.5, 0.02, 0.045], [0, i * 1.7, 0]); }
    for (let i = 0; i < 15; i++) { const a = PI * 0.92 + (i / 14) * PI * 1.16; b.cyl("matte", "#7a4f2c", [Math.cos(a) * 3.3, 0.6, Math.sin(a) * 3.3], [0.09, 0.1, 1.2, 7]); if (i < 14) for (const y of [0.45, 0.95]) { const c = a + (PI * 1.16) / 28; b.box("matte", "#936338", [Math.cos(c) * 3.28, y, Math.sin(c) * 3.28], [0.09, 0.15, 0.98], [0, -c, 0]); } }
    for (const [x, z, r] of [[-2.2, -1.6, 0.4], [2.3, -1.4, 1.1]]) { b.cyl("matte", "#d8ae55", [x, 0.42, z], [0.42, 0.42, 0.95, 18], [PI / 2, 0, r]); }
    b.cyl("satin", "#7a4424", [1.1, 0.5, -2.4], [0.4, 0.4, 1, 18]); for (const y of [0.2, 0.8]) b.tor("brass", "#c9ccd6", [1.1, y, -2.4], [0.41, 0.025], [PI / 2, 0, 0]);
  });
  scene.add(floorPatch(PADDOCK.x, PADDOCK.z, 9, 9, 0xffd28a, 0.5));
  // straw, barrels and trees around
  for (const [x, z, r] of [[-3, 14, 0.3], [-4.3, 13.6, 1.2], [21, 12.6, 0.6], [30, 10, 2], [-24, 13, 0.4], [18, -11, 1], [-30, -9, 0]]) { b.cyl("matte", "#d8ae55", [x, 0.75, z], [0.75, 0.75, 1.3, 20], [PI / 2, 0, r]); b.cyl("matte", "#b98d3b", [x, 0.75, z], [0.42, 0.42, 1.32, 16], [PI / 2, 0, r]); }
  for (const [x, z] of [[27, 13.6], [28.1, 13.2], [27.6, 12.4], [-34, 12]]) { b.cyl("satin", "#7a4424", [x, 0.55, z], [0.42, 0.42, 1.1, 18]); for (const y of [0.2, 0.9]) b.tor("brass", "#c9ccd6", [x, y, z], [0.43, 0.03], [PI / 2, 0, 0]); }
  const tree = (x, z, k) => { b.cyl("matte", "#4a2f20", [x, k * 0.6, z], [0.2 * k, 0.28 * k, 1.2 * k, 8]); for (let i = 0; i < 4; i++) { const y = (1.5 + i * 1.15) * k, r = (1.9 - i * 0.42) * k; b.add("matte", new THREE.ConeGeometry(r, 1.9 * k, 11), i % 2 ? "#17503a" : "#1b5c41", [x, y, z], [0, i, 0]); if (winter) b.add("matte", new THREE.ConeGeometry(r * 0.66, 0.8 * k, 11), "#e9effc", [x, y + 0.6 * k, z], [0, i, 0]); } };
  for (let i = 0; i < 46; i++) { const a = (i / 46) * 2 * PI + Math.sin(i * 7) * 0.05, r = 60 + ((i * 37) % 22), x = Math.cos(a) * r * 1.12, z = Math.sin(a) * r * 0.86; if (z > 26 && Math.abs(x) < 44) continue; tree(x, z, 1.3 + ((i * 13) % 10) / 9); }
  for (const [x, z, k] of [[36, -3, 1.2], [33, 4, 0.9], [-36, 5, 1.1], [10, -13, 0.8]]) tree(x, z, k);
}

/** People in the stand: one mesh, moved in the shader. excite 0…1 makes them jump. */
function crowd(scene, updaters) {
  const { x0, x1, z, rows, step, rise } = STAND, list = [];
  for (let r = 0; r < rows; r++) for (let x = x0 + 0.6; x < x1 - 0.4; x += 0.98) { if (r < 2 && Math.abs(x - FINISH_X) < 9.2) continue; if (Math.random() < 0.14) continue; list.push([x + (Math.random() - 0.5) * 0.3, 0.95 + r * rise, z + r * step + 0.62]); }
  const body = new THREE.CapsuleGeometry(0.23, 0.55, 3, 9), head = new THREE.SphereGeometry(0.21, 12, 9); body.translate(0, 0.5, 0); head.translate(0, 1.2, 0);
  const arms = [-1, 1].map((k) => { const a = new THREE.CapsuleGeometry(0.065, 0.4, 2, 6); a.translate(0, 0.25, 0); a.rotateZ(-k * 0.35); a.translate(k * 0.24, 0.8, 0); return a; });
  const mark = (g, v) => { const n = g.attributes.position.count; g.setAttribute("part", new THREE.Float32BufferAttribute(new Float32Array(n).fill(v), 1)); return g; };
  const geo = THREE.mergeGeometries([mark(body, 0), mark(head, 1), ...arms.map((a) => mark(a, 2))]);
  const u = { uTime: { value: 0 }, uExcite: { value: 0 } }, mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float part; attribute float seed; uniform float uTime, uExcite; varying float vPart; varying float vSeed;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vPart = part; vSeed = seed; float e = smoothstep(seed * .7, seed * .7 + .3, uExcite);
        if (part > 1.5) transformed.y -= (1. - e) * .62;
        transformed.y += abs(sin(uTime * (3. + seed * 3.) + seed * 40.)) * (.03 + .3 * e); transformed.x += sin(uTime * 1.3 + seed * 30.) * .05 * transformed.y;`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vPart; varying float vSeed;")
      .replace("#include <color_fragment>", "#include <color_fragment>\nif (vPart > .5) diffuseColor.rgb = mix(vec3(.72, .42, .28), vec3(.34, .17, .1), step(.8, vSeed)); ");
  };
  const mesh = new THREE.InstancedMesh(geo, mat, list.length), m = new THREE.Matrix4(), c = new THREE.Color(), seed = new Float32Array(list.length);
  const cols = ["#c2334d", "#2f6fc4", "#e0a63a", "#2c8c5a", "#7a4bb5", "#d9d2c3", "#33364a", "#d86a32"];
  list.forEach(([x, y, zz], i) => { const k = 0.9 + Math.random() * 0.22; m.makeRotationY(PI + (Math.random() - 0.5) * 0.7).scale(new THREE.Vector3(k, k, k)).setPosition(x, y, zz); mesh.setMatrixAt(i, m); mesh.setColorAt(i, c.set(cols[(Math.random() * cols.length) | 0])); seed[i] = Math.random(); });
  geo.setAttribute("seed", new THREE.InstancedBufferAttribute(seed, 1)); mesh.computeBoundingSphere(); scene.add(mesh);
  let want = 0; updaters.push((dt, t) => { u.uTime.value = t; u.uExcite.value += (want - u.uExcite.value) * Math.min(1, dt * 2.5); });
  return { excite: (v) => { want = v; } };
}

function snow(scene, updaters) {
  const n = 900, box = [90, 26, 74], pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = (Math.random() - (k === 1 ? 0 : 0.5)) * box[k];
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.2, map: glowTexture(), transparent: true, opacity: 0.85, depthWrite: false })); p.frustumCulled = false; scene.add(p);
  updaters.push((dt, t) => { for (let i = 0; i < n; i++) { pos[i * 3 + 1] -= dt * (1.1 + (i % 7) * 0.13); pos[i * 3] += Math.sin(t * 0.6 + i) * dt * 0.35; if (pos[i * 3 + 1] < 0) pos[i * 3 + 1] += box[1]; } g.attributes.position.needsUpdate = true; });
}

/** The big board across the track from the stand. */
class Screen {
  constructor(b, scene) {
    const x = 9, z = -7.5, y = 6.6; this.w = 13; this.h = 7;
    b.box("satin", "#151024", [x, y, z - 0.25], [this.w + 0.7, this.h + 0.7, 0.4]); for (const k of [-1, 1]) { b.cyl("satin", "#59627a", [x + k * 4.6, 1.6, z - 0.4], [0.2, 0.24, 3.3, 10]); b.box("glow", "#ffcf6b", [x, y + k * (this.h / 2 + 0.2), z], [this.w + 0.6, 0.09, 0.09]); b.box("glow", "#ffcf6b", [x + k * (this.w / 2 + 0.2), y, z], [0.09, this.h + 0.4, 0.09]); }
    this.tex = canvasTexture(832, 448, () => {}, { aniso: 4 }); this.tex.generateMipmaps = false; this.tex.minFilter = THREE.LinearFilter;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(this.w, this.h), new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false })); m.position.set(x, y, z); scene.add(m); this.key = "";
  }
  /** title and up to six rows: [{ lane, text, right }] */
  show(title, rows, sub = "") {
    const key = JSON.stringify([title, rows, sub]); if (key === this.key) return; this.key = key;
    this.tex.redraw((g, W, H) => {
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#221546"); bg.addColorStop(1, "#0e0a22"); g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.textBaseline = "middle"; g.textAlign = "center"; g.fillStyle = "#ffe08a"; let f = rows.length ? 58 : 120; g.font = `${f}px ${DISPLAY}`; while (g.measureText(title).width > W - 40) g.font = `${(f -= 4)}px ${DISPLAY}`;
      g.fillText(title, W / 2, rows.length ? 46 : H / 2 - (sub ? 40 : 0)); if (sub) { g.font = `38px ${DISPLAY}`; g.fillStyle = "#fff"; g.fillText(sub, W / 2, rows.length ? 92 : H / 2 + 66); }
      const top = sub && rows.length ? 118 : 88, rh = (H - top - 8) / 6; g.font = `36px ${DISPLAY}`;
      rows.forEach((r, i) => { const y = top + rh * (i + 0.5); g.fillStyle = i % 2 ? "rgba(255,255,255,.03)" : "rgba(255,255,255,.08)"; g.fillRect(16, y - rh / 2, W - 32, rh - 3); g.fillStyle = LANE_COLORS[r.lane]; g.beginPath(); g.roundRect(28, y - rh / 2 + 5, 52, rh - 13, 8); g.fill(); g.fillStyle = r.lane === 1 || r.lane === 3 ? "#1a1420" : "#fff"; g.textAlign = "center"; g.fillText(String(r.lane + 1), 54, y + 1); g.textAlign = "left"; g.fillStyle = "#fff"; g.fillText(r.text, 98, y + 1); if (r.right) { g.textAlign = "right"; g.fillStyle = "#8df0b8"; g.fillText(r.right, W - 32, y + 1); } });
    });
  }
}
