// The way from the hall to the boar track: an open gate with the night track behind it, a sign and a boar on a stand.
import { canvasTexture, DISPLAY, floorPatch, neonSign } from "../hall/gfx.js";
import * as THREE from "../hall/vendor/three.min.js";
import { Boar } from "./boar.js";

const PI = Math.PI;
function view(g, w, h) {
  const sky = g.createLinearGradient(0, 0, 0, h * 0.55); sky.addColorStop(0, "#1b1440"); sky.addColorStop(1, "#8a3f78"); g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff6d8"; for (let i = 0; i < 60; i++) g.fillRect((i * 97) % w, (i * 53) % (h * 0.4), 2, 2);
  g.fillStyle = "#17382f"; for (let i = 0; i < 9; i++) { const x = i * w / 8, s = 60 + (i * 37) % 50; g.beginPath(); g.moveTo(x - s * 0.45, h * 0.56); g.lineTo(x, h * 0.56 - s * 1.5); g.lineTo(x + s * 0.45, h * 0.56); g.fill(); }
  g.fillStyle = "#eef2ff"; g.fillRect(0, h * 0.55, w, h * 0.45);
  const at = (k, y) => w / 2 + k * (y - h * 0.52) * 1.25; // the track runs away from the door
  g.fillStyle = "#a4663e"; g.beginPath(); g.moveTo(at(-1, h * 0.55), h * 0.55); g.lineTo(at(1, h * 0.55), h * 0.55); g.lineTo(at(1, h), h); g.lineTo(at(-1, h), h); g.fill();
  g.strokeStyle = "rgba(255,240,215,.75)"; g.lineWidth = 3; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(at(i / 3, h * 0.55), h * 0.55); g.lineTo(at(i / 3, h), h); g.stroke(); }
  for (let r = 0; r < 2; r++) for (let i = 0; i < 12; i++) { const y = h * (0.66 + r * 0.03), a = at(-1 + i / 6, y), b = at(-1 + (i + 1) / 6, y); g.fillStyle = (i + r) % 2 ? "#141018" : "#fff"; g.fillRect(a, y, b - a, h * 0.03); }
  for (const k of [-1, 1]) { g.strokeStyle = "#fff"; g.lineWidth = 7; g.beginPath(); g.moveTo(at(k * 1.05, h * 0.55), h * 0.53); g.lineTo(at(k * 1.05, h), h * 0.86); g.stroke(); }
  g.fillStyle = "#c8323e"; g.fillRect(w * 0.2, h * 0.3, 12, h * 0.3); g.fillRect(w * 0.8 - 12, h * 0.3, 12, h * 0.3); g.fillStyle = "#241a3e"; g.fillRect(w * 0.18, h * 0.26, w * 0.64, h * 0.1);
  g.fillStyle = "#ffd166"; g.font = `${h * 0.07}px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("ФІНІШ", w / 2, h * 0.312);
}

/** Into the east wall, x and z are the middle of the doorway. */
export function buildGate(b, scene, updaters, x, z) {
  const door = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.9), new THREE.MeshBasicMaterial({ map: canvasTexture(512, 620, view), toneMapped: false })); door.position.set(x - 0.2, 1.47, z); door.rotation.y = -PI / 2; scene.add(door);
  b.at(x, 0, z, -PI / 2, () => {
    for (const k of [-1, 1]) for (let i = 0; i < 6; i++) b.box("satin", i % 2 ? "#f6ead2" : "#c2183c", [k * 1.32, 0.25 + i * 0.5, 0.26], [0.26, 0.5, 0.3]);
    for (let i = 0; i < 10; i++) for (let r = 0; r < 2; r++) b.box("satin", (i + r) % 2 ? "#120b12" : "#f6ead2", [-1.31 + i * 0.291, 3.07 + r * 0.17, 0.28], [0.291, 0.17, 0.3]);
    b.box("brass", "#e9b657", [0, 3.45, 0.28], [3.1, 0.07, 0.36]);
  });
  const sign = neonSign("КАБАНОДРОМ", "#ff8a4c", 0.86); sign.position.set(x - 0.5, 4.05, z); sign.rotation.y = -PI / 2; scene.add(sign);
  scene.add(floorPatch(x - 1.6, z, 4, 4.4, 0xff8a4c, 0.34));
  // the champion on his stand
  const px = x - 1.15, pz = z - 2.55; b.cyl("satin", "#3b0c18", [px, 0.2, pz], [0.95, 1.05, 0.4, 24]); b.tor("brass", "#e9b657", [px, 0.4, pz], [0.95, 0.03], [PI / 2, 0, 0]);
  const boar = new Boar(scene, { coat: 2, hat: 2 }); boar.root.position.y = 0.4; boar.place(px, pz, -0.75); boar.drunk = 1; updaters.push((dt, t) => { boar.update(dt, t); boar.root.position.y = 0.4; });
}
