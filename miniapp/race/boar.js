// A racing boar: built from simple shapes, one coat of paint, one numbered blanket and a hat.
import * as THREE from "../hall/vendor/three.min.js";
import { Builder, canvasTexture, DISPLAY, floorPatch } from "../hall/gfx.js";
import { hat, HATS } from "../hall/people.js";

const PI = Math.PI;
export const LANE_COLORS = ["#e5383b", "#f4f1ea", "#2f7de1", "#ffc93c", "#2fa65a", "#a855f7"];
export const LANE_INK = ["#fff", "#1a1420", "#fff", "#2b1c00", "#fff", "#fff"];
/** fur, mane and legs, belly, snout */
export const COATS = [
  ["#7b5138", "#3a231a", "#9a6e50", "#c58a78"], ["#46302a", "#1d1312", "#5f443a", "#a3736a"], ["#b5622b", "#5e2a10", "#d28a4c", "#e0a08a"],
  ["#7d808c", "#3b3d47", "#a2a5b0", "#c9a3a3"], ["#2c2730", "#100d13", "#443c49", "#8f6470"], ["#cda268", "#7a5427", "#e6c795", "#e3ab95"],
  ["#eda3a5", "#c4686f", "#f8c4c2", "#f57f8c"], ["#7f5bb0", "#3f2670", "#a688cf", "#dda0c8"],
];

const shared = {};
function materials() {
  return shared.m ??= {
    fur: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }),
    shine: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 }),
  };
}
/** Surface of the trunk: z from the rump (−1) to the neck (1), a = angle around it, 0 is the back. Heavy shoulders, round behind. */
function skin(z, a, grow = 1) {
  const r = (1 - Math.abs(z) ** 2.7) ** 0.5, w = 0.345 + 0.05 * z - 0.03 * z * z, up = 0.41 + 0.12 * z - 0.12 * (z - 0.35) ** 2, c = Math.cos(a);
  return [Math.sin(a) * r * w * grow, c * r * (c > 0 ? up : 0.32) * grow, z * 0.76];
}
function patch(z0, z1, a0, a1, nz, na, grow, round) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= nz; i++) for (let j = 0; j <= na; j++) {
    const k = i / nz, z = round ? -Math.cos(k * PI) : z0 + (z1 - z0) * k, a = a0 + ((a1 - a0) * j) / na;
    pos.push(...skin(Math.max(-1, Math.min(1, z)), a, grow)); uv.push(a > 0 ? 1 - k : k, 1 - Math.abs(a) / Math.max(-a0, a1));
    if (i < nz && j < na) { const q = i * (na + 1) + j; idx.push(q, q + na + 1, q + 1, q + 1, q + na + 1, q + na + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const trunk = () => patch(-1, 1, -PI, PI, 22, 26, 1, true);
/** Two halves, so that the number reads the right way on both sides. */
const blanket = () => THREE.mergeGeometries([patch(-0.66, 0.2, -1.75, 0, 10, 10, 1.05), patch(-0.66, 0.2, 0, 1.75, 10, 10, 1.05)]);
function numberTexture(lane) {
  return canvasTexture(256, 256, (g) => {
    g.fillStyle = LANE_COLORS[lane]; g.fillRect(0, 0, 256, 256);
    g.fillStyle = "rgba(0,0,0,.22)"; g.fillRect(0, 226, 256, 30); g.fillStyle = "#e9b657"; g.fillRect(0, 218, 256, 9);
    g.font = `168px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = LANE_INK[lane]; g.fillText(String(lane + 1), 128, 122);
  });
}

export class Boar {
  constructor(parent, { coat = 0, hat: h = 0, lane = null } = {}) {
    this.parent = parent; this.root = new THREE.Group(); this.body = new THREE.Group(); this.root.add(this.body);
    this.x = this.z = 0; this.h = 0; this.speed = 0; this.trip = 0; this.drunk = 1; this.phase = Math.random() * 6; this.seed = Math.random() * 50; this.joy = 0; this.hic = 2 + Math.random() * 6; this.lod = 1;
    this.shadow = floorPatch(0, 0, 1.6, 2.5, 0, 0.75, true); this.root.add(this.shadow);
    this.hatSlot = new THREE.Group(); this.lane = lane; this.paint(coat); this.wear(h);
    parent.add(this.root);
  }
  /** Builds (or rebuilds) everything that has fur on it. */
  paint(coat) {
    if (coat === this.coat) return; this.coat = coat;
    const [fur, dark, belly, snout] = COATS[coat % COATS.length], M = materials();
    this.body.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); }); this.body.clear();
    const part = (fn, x = 0, y = 0, z = 0, into = this.body) => { const g = new THREE.Group(), b = new Builder(); fn(b); b.build(M, g); g.children.forEach((c) => { c.userData.own = true; c.matrixAutoUpdate = true; }); g.position.set(x, y, z); into.add(g); return g; };
    part((b) => {
      b.add("fur", trunk(), fur, [0, 0.72, 0]);
      b.sph("fur", belly, [0, 0.6, 0.02], 0.3, [0.98, 0.8, 1.9]);
      for (let i = 0; i < 20; i++) { const z = 0.72 - (i / 19) * 1.35, [, y] = skin(z / 0.76 * 0.98, 0); b.add("fur", new THREE.ConeGeometry(0.05, 0.2 * (1 - Math.abs(i / 19 - 0.3) * 0.7), 5), dark, [Math.sin(i * 2.4) * 0.028, 0.735 + y, z], [-1.05 + Math.sin(i * 7) * 0.12, 0, Math.sin(i * 5) * 0.16], [0.9, 1, 1.5]); }
    });
    if (this.lane !== null) { const m = new THREE.Mesh(blanket(), new THREE.MeshStandardMaterial({ map: numberTexture(this.lane), roughness: 0.6, side: THREE.DoubleSide })); m.position.y = 0.72; m.userData.own = true; this.body.add(m); this.cloth = m; }
    this.head = part((b) => {
      b.sph("fur", fur, [0, 0.02, 0.1], 0.3, [0.9, 0.92, 1.12]);
      b.add("fur", new THREE.CylinderGeometry(0.115, 0.2, 0.42, 18), fur, [0, -0.07, 0.46], [PI / 2 + 0.12, 0, 0]);
      b.cyl("shine", snout, [0, -0.095, 0.68], [0.125, 0.118, 0.07, 20], [PI / 2 + 0.12, 0, 0]);
      for (const k of [-1, 1]) {
        b.sph("shine", "#3a1a1c", [k * 0.048, -0.085, 0.713], 0.024, [0.8, 1.25, 0.6]);
        b.add("fur", new THREE.ConeGeometry(0.105, 0.26, 10), dark, [k * 0.2, 0.3, 0.0], [-0.25, 0, -k * 0.5], [1, 1, 0.45]);
        b.add("fur", new THREE.ConeGeometry(0.065, 0.18, 10), snout, [k * 0.198, 0.29, 0.024], [-0.25, 0, -k * 0.5], [1, 1, 0.4]);
        b.sph("shine", "#ffffff", [k * 0.135, 0.12, 0.33], 0.075, [1, 1.1, 0.8]);
        b.sph("shine", "#120c10", [k * 0.128, 0.108 + k * 0.008, 0.388], 0.034, [1, 1.1, 0.7]);
        b.sph("fur", dark, [k * 0.138, 0.165, 0.325], 0.082, [1.05, 0.62, 0.95]); // heavy eyelids
        b.add("shine", new THREE.TorusGeometry(0.085, 0.021, 7, 12, PI * 0.8), "#fff6df", [k * 0.13, -0.1, 0.56], [0, k * 1.15, k > 0 ? -0.35 : PI * 0.2 + 0.35]);
      }
      for (let i = 0; i < 4; i++) b.add("fur", new THREE.ConeGeometry(0.06, 0.2, 5), dark, [(i % 2 ? 1 : -1) * 0.025, 0.31 - i * 0.012, 0.04 - i * 0.08], [-0.5, 0, 0]);
    }, 0, 0.84, 0.68);
    this.hatSlot.position.set(0, 0.27, 0.12); this.hatSlot.scale.setScalar(0.95); this.head.add(this.hatSlot);
    this.legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([k, f]) => part((b) => {
      b.add("fur", new THREE.CapsuleGeometry(0.095, 0.2, 4, 10), f > 0 ? fur : fur, [0, -0.1, 0], [], [1, 1, 1.25]);
      b.cyl("fur", dark, [0, -0.33, 0], [0.066, 0.055, 0.26, 10]);
      b.cyl("shine", "#1c1416", [0, -0.475, 0.012], [0.06, 0.078, 0.075, 10]);
    }, k * 0.19, 0.52, f > 0 ? 0.44 : -0.46));
    this.tail = part((b) => { b.add("fur", new THREE.TorusGeometry(0.075, 0.018, 6, 14, PI * 1.7), dark, [0, 0.05, -0.05], [0, PI / 2, 0]); b.cyl("fur", dark, [0, -0.02, 0.02], [0.018, 0.026, 0.12, 6], [-0.9, 0, 0]); }, 0, 0.84, -0.74);
  }
  wear(h) { if (h === this.hatKind) return; this.hatKind = h; this.hatSlot.clear(); const k = HATS[h % HATS.length]; if (k !== "none") this.hatSlot.add(hat(k)); }
  place(x, z, h) { this.x = x; this.z = z; this.h = h; }
  /** speed in m/s, trip 0…1, drunk 0 (fine) … 2 (barely stands). */
  update(dt, t) {
    this.root.position.set(this.x, 0, this.z); this.root.rotation.y = this.h;
    const v = Math.min(1, this.speed / 8.5), idle = 1 - Math.min(1, v * 3), tt = t + this.seed;
    this.phase += dt * (2 + this.speed * 1.75);
    const a = this.phase, s = Math.sin(a), swing = 1.05 * v, L = this.legs;
    L[0].rotation.x = Math.sin(a) * swing; L[1].rotation.x = Math.sin(a + 0.55) * swing; L[2].rotation.x = Math.sin(a + 2.9) * swing; L[3].rotation.x = Math.sin(a + 3.4) * swing;
    let y = Math.max(0, Math.sin(a + 1)) * 0.17 * v + Math.sin(tt * 2.1) * 0.006 * idle, pitch = Math.cos(a + 0.6) * 0.13 * v, roll = Math.sin(tt * 1.25) * 0.035 * this.drunk * (0.5 + idle), nod = -Math.cos(a) * 0.16 * v + Math.sin(tt * 0.8) * 0.08 * idle, turn = Math.sin(tt * 0.5) * 0.25 * idle;
    if (idle > 0.5) { this.hic -= dt * (0.4 + this.drunk * 0.5); if (this.hic < 0) { this.hic = 3 + Math.random() * 6; this.hicAt = t; this.onHic?.(this); } const q = t - (this.hicAt ?? -9); if (q < 0.3) { y += Math.sin((q / 0.3) * PI) * 0.09; nod -= Math.sin((q / 0.3) * PI) * 0.35; } }
    if (this.trip > 0.02) { const k = this.trip; roll += Math.sin(t * 17) * 0.24 * k; pitch += 0.34 * k; nod += 0.35 * k; y -= 0.05 * k; L.forEach((l, i) => { l.rotation.x = l.rotation.x * (1 - k * 0.5) + (i < 2 ? -0.7 : 0.6) * k; }); }
    if (this.joy > 0) { this.joy = Math.max(0, this.joy - dt); const q = Math.abs(Math.sin(t * 6)); y += q * 0.42; pitch -= 0.3 * q; nod -= 0.3; }
    this.body.position.y = y; this.body.rotation.set(pitch, 0, roll);
    this.head.rotation.set(nod, turn, Math.sin(tt * 0.9) * 0.07 * this.drunk);
    this.tail.rotation.set(0, Math.sin(tt * (3 + v * 9)) * 0.5, 0);
    this.shadow.material.opacity = 0.78 - y * 1.2;
  }
  remove() { this.parent.remove(this.root); this.body.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); }); if (this.cloth) { this.cloth.material.map.dispose(); this.cloth.material.dispose(); } }
}
