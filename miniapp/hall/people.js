// Characters: players (Telegram photo as the face), croupiers and the barman.
import * as THREE from "./vendor/three.min.js";
import { canvasTexture, DISPLAY, floorPatch, glowSprite } from "./gfx.js";

const PI = Math.PI;
export const SUITS = ["#b3183a", "#1f5fb0", "#0f7a55", "#6b2fa0", "#c9741a", "#22242e", "#e8e0cf", "#d23f8c"];
export const HATS = ["none", "top", "crown", "cap", "cowboy", "santa", "party"];
export const EMOTES = { wave: "👋", dance: "🕺", cheer: "🎉", laugh: "😂", cry: "😭", money: "💸", fire: "🔥", heart: "❤️" };

const G = {};
function geo() {
  if (G.ready) return G;
  const lathe = (pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 24);
  G.torso = lathe([[0.001, 0], [0.2, 0.01], [0.235, 0.1], [0.215, 0.25], [0.24, 0.42], [0.2, 0.53], [0.09, 0.58], [0.001, 0.585]]);
  G.arm = new THREE.CapsuleGeometry(0.06, 0.28, 4, 10); G.arm.translate(0, -0.17, 0);
  G.hand = new THREE.SphereGeometry(0.075, 12, 10);
  G.leg = new THREE.CapsuleGeometry(0.082, 0.3, 4, 10); G.leg.translate(0, -0.2, 0);
  G.shoe = new THREE.SphereGeometry(0.105, 14, 10); G.shoe.scale(0.85, 0.6, 1.4);
  G.head = new THREE.SphereGeometry(0.27, 28, 22);
  // the face: a cap of a slightly larger sphere, photo projected flat from the front
  G.face = new THREE.SphereGeometry(0.276, 28, 14, 0, 2 * PI, 0, 1.12); G.face.rotateX(PI / 2);
  const p = G.face.attributes.position, uv = G.face.attributes.uv, r = 0.276 * Math.sin(1.12);
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * r), 0.5 + p.getY(i) / (2 * r));
  G.ring = new THREE.TorusGeometry(r, 0.016, 8, 40); G.ring.translate(0, 0, 0.276 * Math.cos(1.12));
  const shirt = new THREE.Shape(); shirt.moveTo(-0.085, 0.53); shirt.lineTo(0.085, 0.53); shirt.lineTo(0, 0.24); shirt.closePath();
  G.shirt = new THREE.ShapeGeometry(shirt);
  { const q = G.shirt.attributes.position; for (let i = 0; i < q.count; i++) q.setZ(i, q.getY(i) > 0.4 ? 0.205 : 0.226); G.shirt.computeVertexNormals(); }
  G.bow = new THREE.SphereGeometry(0.045, 8, 6); G.bow.scale(1, 0.75, 0.6);
  G.ready = true;
  return G;
}
const M = {};
const mat = (key, opt) => (M[key] ??= new THREE.MeshStandardMaterial(opt));
const dark = () => mat("dark", { color: 0x18151c, roughness: 0.45 });
const white = () => mat("white", { color: 0xfaf6ee, roughness: 0.7 });
const gold = () => mat("gold", { color: 0xe9b657, metalness: 1, roughness: 0.25 });

export function hat(kind) {
  const g = new THREE.Group();
  const add = (geometry, material, x = 0, y = 0, z = 0, rx = 0) => { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); m.rotation.x = rx; g.add(m); return m; };
  if (kind === "top") { add(new THREE.CylinderGeometry(0.33, 0.33, 0.025, 28), dark()); add(new THREE.CylinderGeometry(0.21, 0.19, 0.3, 28), dark(), 0, 0.15); add(new THREE.CylinderGeometry(0.2, 0.196, 0.05, 28), mat("ruby", { color: 0xc2183c, roughness: 0.5 }), 0, 0.05); }
  if (kind === "crown") { add(new THREE.CylinderGeometry(0.23, 0.2, 0.09, 24, 1, true), gold(), 0, 0.03).material.side = THREE.DoubleSide; for (let i = 0; i < 8; i++) { const a = (i / 8) * 2 * PI; add(new THREE.ConeGeometry(0.05, 0.13, 6), gold(), Math.cos(a) * 0.22, 0.13, Math.sin(a) * 0.22); add(new THREE.SphereGeometry(0.022, 8, 6), mat("ruby", { color: 0xc2183c, roughness: 0.2 }), Math.cos(a) * 0.225, 0.03, Math.sin(a) * 0.225); } }
  if (kind === "cap") { const c = mat("cap", { color: 0x1f5fb0, roughness: 0.8 }); add(new THREE.SphereGeometry(0.25, 20, 10, 0, 2 * PI, 0, PI / 2), c, 0, -0.03); const v = add(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 20, 1, false, -PI / 2, PI), c, 0, -0.02, 0.2); v.scale.z = 0.9; }
  if (kind === "cowboy") { const c = mat("cowboy", { color: 0x8a5a2b, roughness: 0.8 }); const brim = add(new THREE.CylinderGeometry(0.42, 0.42, 0.025, 28), c); brim.scale.z = 0.8; add(new THREE.CylinderGeometry(0.15, 0.21, 0.22, 20), c, 0, 0.11); add(new THREE.CylinderGeometry(0.213, 0.215, 0.04, 20), dark(), 0, 0.03); }
  if (kind === "santa") { const r = mat("santa", { color: 0xd01f35, roughness: 0.85 }); add(new THREE.TorusGeometry(0.21, 0.055, 10, 28), white(), 0, 0, 0, PI / 2); const c = add(new THREE.ConeGeometry(0.21, 0.42, 20), r, 0, 0.2, -0.03, -0.25); c.rotation.z = -0.28; add(new THREE.SphereGeometry(0.065, 12, 10), white(), 0.075, 0.41, -0.09); }
  if (kind === "party") { add(new THREE.ConeGeometry(0.15, 0.36, 20), mat("party", { color: 0xff4fa0, roughness: 0.5, emissive: 0x7a1748, emissiveIntensity: 0.6 }), 0, 0.17); add(new THREE.SphereGeometry(0.05, 10, 8), gold(), 0, 0.36); }
  return g;
}

export function faceTexture(name, color, npc) {
  return canvasTexture(256, 256, (g) => {
    if (npc) {
      g.fillStyle = "#e9c4a2"; g.fillRect(0, 0, 256, 256);
      g.fillStyle = npc.hair; g.beginPath(); g.ellipse(128, 26, 130, 58, 0, 0, 7); g.fill();
      g.fillStyle = "#fff"; for (const x of [88, 168]) { g.beginPath(); g.ellipse(x, 118, 17, 20, 0, 0, 7); g.fill(); }
      g.fillStyle = "#1c1418"; for (const x of [90, 166]) { g.beginPath(); g.arc(x, 121, 10, 0, 7); g.fill(); }
      g.strokeStyle = npc.hair; g.lineWidth = 9; g.lineCap = "round"; for (const [a, c] of [[70, 106], [186, 150]]) { g.beginPath(); g.moveTo(a, 92); g.quadraticCurveTo((a + c) / 2, 76, c, 86); g.stroke(); }
      if (npc.moustache) { g.fillStyle = npc.hair; g.beginPath(); g.moveTo(128, 158); g.quadraticCurveTo(170, 146, 192, 180); g.quadraticCurveTo(150, 186, 128, 172); g.quadraticCurveTo(106, 186, 64, 180); g.quadraticCurveTo(86, 146, 128, 158); g.fill(); }
      g.strokeStyle = "#a33b3f"; g.lineWidth = 7; g.beginPath(); g.arc(128, 172, 30, 0.35, PI - 0.35); g.stroke();
      return;
    }
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, color); gr.addColorStop(1, "#1c1220"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.fillStyle = "#fff"; g.font = `128px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText([...(name || "?")][0].toUpperCase(), 128, 138);
  });
}

export class Avatar {
  constructor(scene, { name = "Гравець", suit = 0, hat: h = 0, npc = null } = {}) {
    const q = geo();
    this.scene = scene; this.name = name; this.npc = npc;
    this.root = new THREE.Group(); this.body = new THREE.Group(); this.root.add(this.body);
    this.suitMat = new THREE.MeshStandardMaterial({ color: npc ? "#1b1a22" : SUITS[suit % SUITS.length], roughness: 0.55 });
    const mesh = (g, m, parent = this.body, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); parent.add(o); return o; };
    this.torso = new THREE.Group(); this.torso.position.y = 0.52; this.body.add(this.torso);
    mesh(q.torso, this.suitMat, this.torso).scale.z = 0.88;
    mesh(q.shirt, white(), this.torso).material.side = THREE.DoubleSide;
    for (const k of [-1, 1]) mesh(q.bow, npc ? mat("npcbow", { color: 0xc2183c }) : dark(), this.torso, k * 0.04, 0.5, 0.215);
    this.legs = [-1, 1].map((k) => { const l = new THREE.Group(); l.position.set(k * 0.105, 0.56, 0); mesh(q.leg, dark(), l); mesh(q.shoe, dark(), l, 0, -0.49, 0.045); this.body.add(l); return l; });
    this.arms = [-1, 1].map((k) => { const a = new THREE.Group(); a.position.set(k * 0.245, 0.46, 0); a.rotation.z = k * 0.16; mesh(q.arm, this.suitMat, a); mesh(q.hand, white(), a, 0, -0.4, 0); this.torso.add(a); return a; });
    this.head = new THREE.Group(); this.head.position.y = 0.83; this.torso.add(this.head);
    this.headMat = new THREE.MeshStandardMaterial({ color: npc ? npc.hair : 0x2b2028, roughness: 0.6 });
    mesh(q.head, this.headMat, this.head);
    this.faceMat = new THREE.MeshBasicMaterial({ map: faceTexture(name, npc ? "#000" : SUITS[suit % SUITS.length], npc), toneMapped: false, color: 0xe6e0da });
    mesh(q.face, this.faceMat, this.head);
    this.ring = mesh(q.ring, gold(), this.head);
    this.hatSlot = new THREE.Group(); this.hatSlot.position.set(0, 0.215, -0.02); this.head.add(this.hatSlot);
    this.shadow = floorPatch(0, 0, 1.15, 1.15, 0, 0.75, true); this.root.add(this.shadow);
    this.voice = glowSprite(0x7ef0b0, 1.5, 0); this.voice.position.set(0, 1.35, 0); this.root.add(this.voice);
    this.setLook(suit, h);
    this.x = 0; this.z = 0; this.h = 0; this.speed = 0; this.phase = Math.random() * 6; this.seed = Math.random() * 100;
    this.gesture = null; this.gt = 0; this.talk = 0; this.beer = 0;
    scene.add(this.root);
  }
  setLook(suit, h) {
    if (!this.npc) this.suitMat.color.set(SUITS[suit % SUITS.length]);
    if (this.hatKind === h) return;
    this.hatKind = h; this.hatSlot.clear();
    const k = HATS[h % HATS.length]; if (k !== "none") this.hatSlot.add(hat(k));
  }
  async loadPhoto(url) {
    try {
      const res = await fetch(url); if (!res.ok) return;
      const bmp = await createImageBitmap(await res.blob());
      const t = canvasTexture(256, 256, (g) => { const s = Math.min(bmp.width, bmp.height); g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 256, 256); });
      this.faceMat.map.dispose(); this.faceMat.map = t; this.faceMat.color.set(0xffffff);
    } catch { /* the initial stays */ }
  }
  setBeer(n) {
    if (n > 0 && !this.mug) {
      const g = this.mug = new THREE.Group();
      const add = (geometry, material, x, y, z = 0) => { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); g.add(m); return m; };
      add(new THREE.CylinderGeometry(0.06, 0.055, 0.15, 16), mat("beer", { color: 0xf5a81c, roughness: 0.15, emissive: 0x8a4d00, emissiveIntensity: 0.6 }), 0, 0);
      add(new THREE.SphereGeometry(0.066, 14, 8, 0, 2 * PI, 0, PI / 2), white(), 0, 0.07);
      add(new THREE.TorusGeometry(0.042, 0.012, 6, 16), mat("glass", { color: 0xffe3ad, roughness: 0.1 }), 0.075, 0);
      g.position.set(0, -0.45, 0.07); this.arms[1].add(g);
    }
    if (this.mug) this.mug.visible = n > 0;
    if (n > this.beer) this.play("drink");
    this.beer = n;
  }
  play(g) { this.gesture = g; this.gt = 0; }
  place(x, z, h) { this.x = x; this.z = z; if (h != null) this.h = h; }
  update(dt, t) {
    this.root.position.set(this.x, 0, this.z);
    let d = ((this.h - this.root.rotation.y + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;
    this.root.rotation.y += d * Math.min(1, dt * 11);
    const w = Math.min(1, this.speed / 2.6);
    this.walk = (this.walk ?? 0) + (w - (this.walk ?? 0)) * Math.min(1, dt * 9);
    this.phase += dt * (4 + this.speed * 2.6);
    const s = Math.sin(this.phase), k = this.walk, idle = 1 - k, tt = t + this.seed;
    this.legs[0].rotation.x = s * 0.75 * k; this.legs[1].rotation.x = -s * 0.75 * k;
    const [L, R] = this.arms; // L is the character's right hand side of the picture; both start as a walk swing
    let ax = [-s * 0.6 * k + Math.sin(tt * 1.4) * 0.04 * idle, s * 0.6 * k - Math.sin(tt * 1.4) * 0.04 * idle], az = [-0.16, 0.16];
    let y = Math.abs(Math.cos(this.phase)) * 0.045 * k, lean = 0.09 * k, roll = 0, nod = Math.sin(tt * 0.9) * 0.03 * idle, turn = Math.sin(tt * 0.45) * 0.14 * idle, spin = 0;
    this.torso.scale.y = 1 + Math.sin(tt * 1.9) * 0.008 * idle;
    if (this.beer > 0) ax[1] = -1.15 + Math.sin(tt * 1.2) * 0.05;
    if (this.npc) { ax = [-0.75 + Math.sin(tt * 0.9) * 0.12, -0.75 + Math.sin(tt * 1.1 + 1) * 0.12]; }
    if (this.gesture) {
      this.gt += dt; const g = this.gt, q = this.gesture;
      const len = { wave: 2, dance: 7, cheer: 2.4, laugh: 2, cry: 2.8, money: 2.4, fire: 2, heart: 2, drink: 2.6 }[q] ?? 2;
      const e = Math.min(1, g * 5, (len - g) * 5);
      if (q === "wave") { az[1] = 0.16 + e * (2.45 + Math.sin(g * 13) * 0.35); ax[1] *= 1 - e; }
      else if (q === "dance") { const b = g * 7.6; y += Math.abs(Math.sin(b)) * 0.09 * e; roll = Math.sin(b) * 0.16 * e; ax = [(-1.3 + Math.sin(b) * 1.1) * e, (-1.3 - Math.sin(b) * 1.1) * e]; az = [-0.16 - 0.55 * e, 0.16 + 0.55 * e]; this.legs[0].rotation.x = Math.sin(b) * 0.5 * e; this.legs[1].rotation.x = -Math.sin(b) * 0.5 * e; nod = Math.sin(b * 2) * 0.12 * e; spin = g > 3 && g < 4 ? (g - 3) * 2 * PI : 0; }
      else if (q === "cheer" || q === "money") { y += Math.abs(Math.sin(g * 7)) * 0.24 * e; az = [-0.16 - 2.6 * e, 0.16 + 2.6 * e]; ax = [0, 0]; nod = -0.18 * e; }
      else if (q === "laugh") { nod = (-0.25 + Math.sin(g * 24) * 0.07) * e; lean = -0.12 * e; ax = [-0.9 * e, -0.9 * e]; }
      else if (q === "cry") { nod = 0.42 * e; lean = 0.18 * e; ax = [-2.1 * e, -2.1 * e]; az = [0.12 * e, -0.12 * e]; roll = Math.sin(g * 16) * 0.02 * e; }
      else if (q === "drink") { ax[1] = -1.15 - 1.05 * e; az[1] = 0.16 - 0.42 * e; nod = -0.3 * e; }
      else { az[1] = 0.16 + e * 2.7; nod = -0.1 * e; }
      if (g >= len) this.gesture = null;
    }
    L.rotation.set(ax[0], 0, az[0]); R.rotation.set(ax[1], 0, az[1]);
    this.body.position.y = y; this.body.rotation.set(0, spin, roll + (this.beer >= 3 ? Math.sin(tt * 1.7) * 0.09 : 0));
    this.torso.rotation.x = lean;
    this.head.rotation.set(nod - lean * 0.6, turn, Math.sin(tt * 0.6) * 0.03);
    this.shadow.material.opacity = 0.75 - y * 1.6;
    this.talk = Math.max(0, this.talk - dt * 3);
    this.voice.material.opacity = Math.min(0.55, this.talk);
  }
  headPos(out) { return out.set(this.x, 1.98 + (this.hatKind ? 0.24 : 0), this.z); }
  remove() {
    this.scene.remove(this.root);
    this.faceMat.map.dispose(); this.faceMat.dispose(); this.suitMat.dispose(); this.headMat.dispose();
  }
}

export function croupiers(scene) {
  const list = [
    [{ hair: "#2a1a14", moustache: true }, -5.0, -5.95, 0], [{ hair: "#7a3318" }, 5.3, -5.95, 0],
    [{ hair: "#16131a" }, 7.75, 3.7, -PI / 2], [{ hair: "#8b8078", moustache: true }, 11.55, 3.6, -PI / 2],
  ];
  return list.map(([npc, x, z, h]) => { const a = new Avatar(scene, { npc }); a.place(x, z, h); a.root.rotation.y = h; return a; });
}
