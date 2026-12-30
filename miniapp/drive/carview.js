// A car on the screen: body, wheels, driver, dents, parts that fall off, lamps, flames.
import * as THREE from "../hall/vendor/three.min.js";
import { buildBody, buildWheel, Skin } from "./carmesh.js";
import { addParts, wheelStyle } from "./parts.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const TRIM = ["dark", "metal", "lampO", "plate"];
let shared;
function materials() {
  if (shared) return shared;
  const trim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  trim.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float metal; varying float vMetal;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvMetal = metal;"); s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vMetal;").replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.78, 0.2, vMetal);").replace("#include <metalnessmap_fragment>", "float metalnessFactor = step(0.5, vMetal);"); };
  return (shared = { trim, lamp: new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.1 }) });
}
/** finish: 0 gloss, 1 metallic, 2 matte, 3 chrome, 4 pearl */
export function paint(color, finish = 0, rich = true) {
  const f = [{ metalness: 0.1, roughness: 0.42 }, { metalness: 0.62, roughness: 0.34 }, { metalness: 0.15, roughness: 0.78 }, { metalness: 1, roughness: 0.06 }, { metalness: 0.45, roughness: 0.3 }][finish], o = { color, vertexColors: true, ...f };
  if (!rich || finish === 2 || finish === 3) { if (!rich && finish < 2) o.roughness = 0.24; return new THREE.MeshStandardMaterial(o); }
  return new THREE.MeshPhysicalMaterial({ ...o, clearcoat: 1, clearcoatRoughness: 0.04, ...(finish === 4 ? { iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 420 } : {}) });
}
let blobTex; const blob = () => { if (blobTex) return blobTex; const c = document.createElement("canvas"); c.width = 64; c.height = 128; const g = c.getContext("2d"); g.filter = "blur(9px)"; g.fillStyle = "#000"; g.fillRect(13, 14, 38, 100); return (blobTex = new THREE.CanvasTexture(c)); };
/** The person at the wheel, also used when they leave through the windscreen. */
export function driver(color = 0xd8452e, helmet = 0xf3f3f3) {
  const s = new Skin(), sp = (c, p, r, k) => s.add("dark", new THREE.SphereGeometry(r, 12, 9), c, p, [], k); s.box("dark", color, [0, 0.24, 0], [0.4, 0.5, 0.24], [], 0.07); sp(helmet, [0, 0.63, 0], 0.15); s.box("dark", 0x10141a, [0, 0.64, 0.11], [0.2, 0.08, 0.1], [], 0.03);
  const body = s, arms = new Skin(); for (const q of [1, -1]) arms.box("dark", color, [q * 0.23, 0.34, 0.17], [0.1, 0.1, 0.42], [0.25, -q * 0.25, 0], 0.04); return { body, arms };
}
export function dummy() { // sprawled: for the flight
  const g = new THREE.Group(), m = materials().trim, { body } = driver(), add = (skin, x, y) => { const b = new THREE.Mesh(skin.geometry(...TRIM), m); b.castShadow = true; const p = new THREE.Group(); p.position.set(x, y, 0); p.add(b); g.add(p); return p; }; add(body, 0, -0.1); g.limbs = [];
  for (const [x, y, l, c] of [[0.24, 0.38, 0.55, 0xd8452e], [-0.24, 0.38, 0.55, 0xd8452e], [0.11, -0.1, 0.8, 0x2b3550], [-0.11, -0.1, 0.8, 0x2b3550]]) { const s = new Skin(); s.box("dark", c, [0, -l / 2, 0], [0.12, l, 0.12], [], 0.045); s.box("dark", 0x222222, [0, -l, 0.03], [0.12, 0.12, 0.18], [], 0.04); g.limbs.push(add(s, x, y)); } return g;
}

const far1 = { mat: new THREE.MeshBasicMaterial({ color: 0x17181a }) };
export class CarView {
  /** look: { color, finish, parts: { slot: id }, rim } */
  constructor(scene, car, spec, look, { rich = true, shadows = true } = {}) {
    this.scene = scene; this.shadows = shadows; this.car = car; this.spec = spec; this.look = look; const M = materials(), g = (this.group = new THREE.Group()), b = buildBody(car, spec), at = b.at; this.at = at; this.pieces = addParts(b.skin, at, look.parts ?? {});
    this.mats = { paint: paint(look.color ?? 0xb3121d, look.finish ?? 0, rich), glass: new THREE.MeshStandardMaterial({ color: this.pieces.tint ?? 0x0a1014, metalness: 0.25, roughness: 0.03, transparent: true, opacity: this.pieces.tintA ?? 0.72 }), tail: new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff1200, emissiveIntensity: 0.25, roughness: 0.2 }) };
    const mesh = (skin, parent, cast = true) => { const out = []; for (const [names, m] of [[["paint"], this.mats.paint], [TRIM, M.trim], [["lamp"], M.lamp], [["tail"], this.mats.tail], [["glass"], this.mats.glass]]) { const geo = skin.geometry(...names); if (!geo) continue; const q = new THREE.Mesh(geo, m); q.castShadow = cast && shadows && m !== this.mats.glass && m !== M.lamp && m !== this.mats.tail; q.receiveShadow = m === this.mats.paint; q.userData.skin = m; parent.add(q); out.push(q); } return out; };
    this.body = new THREE.Group(); g.add(this.body); this.shell = mesh(b.skin, this.body); this.loose = [];
    const loosen = (skin, zone, limit, p) => { const o = new THREE.Group(); mesh(skin, o); this.body.add(o); this.loose.push({ o, zone, limit, p }); }; loosen(this.pieces.front ?? at.front, 0, 17, [0, at.y0 + 0.4, at.z(0)]); loosen(this.pieces.back ?? at.back, 1, 17, [0, at.y0 + 0.4, at.z(at.L)]); for (const x of this.pieces.loose) loosen(x.skin, x.zone, x.limit, x.p);
    const d = driver(look.suit), dg = (this.driver = new THREE.Group()); for (const s of [d.body, d.arms]) dg.add(new THREE.Mesh(s.geometry(...TRIM), M.trim)); dg.position.set(...at.seat); dg.scale.setScalar(Math.min(1, (at.H + at.y0 - at.seat[1] - 0.05) / 0.8)); this.body.add(dg);
    // Wheels.
    const st = wheelStyle(look.parts?.rims), wf = 0.2 + (look.parts?.tyres ? 0.02 : 0), ws = buildWheel(spec.radius, wf, st), wg = ws.geometry(...TRIM); this.wheels = spec.spots.map(([x, z]) => { const p = new THREE.Group(), m = new THREE.Mesh(wg, M.trim); m.castShadow = shadows; p.add(m); p.position.set(x, 0, z); g.add(p); return { p, m, x, z, a: 0 }; });
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(spec.wide * 1.55, spec.len * 1.28), new THREE.MeshBasicMaterial({ map: blob(), transparent: true, opacity: 0.62, depthWrite: false, color: 0x000000 })); this.blob.geometry.rotateX(-Math.PI / 2); this.blob.renderOrder = 1; scene.add(this.blob);
    if (this.pieces.neon) { const c = document.createElement("canvas"); c.width = c.height = 64; const q = c.getContext("2d"); q.filter = "blur(8px)"; q.fillStyle = "#fff"; q.fillRect(14, 14, 36, 36); this.neon = new THREE.Mesh(new THREE.PlaneGeometry(spec.wide * 2, spec.len * 1.35), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: this.pieces.neon, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 })); this.neon.geometry.rotateX(-Math.PI / 2); this.neon.renderOrder = 2; scene.add(this.neon); }
    this.flames = at.pipes.map((p) => { const f = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.9, 10, 1, true), new THREE.MeshBasicMaterial({ color: this.pieces.flame ?? 0x6fb4ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })); f.geometry.translate(0, 0.45, 0); f.position.set(...p); f.rotation.x = -Math.PI / 2; f.visible = false; this.body.add(f); return f; });
    this.dents = 0; this.pos = new THREE.Vector3(); this.q = new THREE.Quaternion(); scene.add(g);
  }
  /** Puts the car where the physics has it, between the last two ticks. p, c: snapshots (see snap in main.js) */
  update(p, c, k, dt, h) {
    const g = this.group; g.position.set(p.x + (c.x - p.x) * k, p.y + (c.y - p.y) * k, p.z + (c.z - p.z) * k); this.q.set(c.qx, c.qy, c.qz, c.qw); g.quaternion.set(p.qx, p.qy, p.qz, p.qw).slerp(this.q, k); this.pos.copy(g.position); const s = this.spec;
    this.wheels.forEach((w, i) => { const a = p.w[i], b = c.w[i], cc = a.c + (b.c - a.c) * k; w.p.position.y = -s.ride + s.radius + clamp(cc, -0.05, s.sag + s.travel) - s.sag; w.p.rotation.y = i < 2 ? b.turn : 0; w.a += b.spin * dt; w.m.rotation.x = w.a % 6.283; });
    this.blob.position.set(g.position.x, h + 0.03, g.position.z); this.blob.rotation.y = Math.atan2(c.fx, c.fz); const up = Math.max(0, g.position.y - s.ride - h); this.blob.material.opacity = 0.62 * clamp(1 - up * 0.7, 0, 1) * clamp(c.uy, 0, 1); if (this.neon) { this.neon.position.copy(this.blob.position); this.neon.position.y += 0.02; this.neon.rotation.y = this.blob.rotation.y; this.neon.material.opacity = 0.8 * clamp(1 - up, 0, 1); }
    this.mats.tail.emissiveIntensity = c.brake ? 3.2 : 0.25; for (const f of this.flames) { f.visible = c.burn; if (c.burn) f.scale.set(1, 0.7 + Math.random() * 0.8, 1); }
  }
  /** Far cars drop what nobody sees: the driver, spokes, shadows of small things. */
  lod(far) {
    if (far === this.far) return; this.far = far; const cyl = (far1.geo ??= (() => { const c = new THREE.CylinderGeometry(1, 1, 1, 12); c.rotateZ(Math.PI / 2); return c; })());
    this.wheels.forEach((w) => { w.near ??= w.m.geometry; w.m.geometry = far ? cyl : w.near; w.m.material = far ? far1.mat : materials().trim; w.m.scale.set(...(far ? [0.2, this.spec.radius, this.spec.radius] : [1, 1, 1])); w.m.castShadow = !far && this.shadows; });
    this.driver.traverse((o) => { if (o.isMesh) o.visible = !far; }); this.shell.forEach((m, i) => { m.castShadow = this.shadows && (!far || i === 0); }); for (const l of this.loose) for (const m of l.o.children) m.castShadow = this.shadows && !far;
  }
  /** Pushes the metal in where it was hit. The same formula for every piece, so nothing tears apart. */
  dent(x, y, z, nx, ny, nz, dv) {
    if (this.dents > 60) return; this.dents++; const depth = Math.min(0.34, 0.018 * dv + 0.02), R = 0.55 + Math.min(0.9, dv * 0.05), lim = 0.42;
    for (const m of [...this.shell, ...this.loose.filter((l) => !l.off).flatMap((l) => l.o.children)]) {
      const p = m.geometry.attributes.position, n = m.geometry.attributes.normal, a = p.array, q = n.array, o = (m.geometry.userData.o ??= a.slice()); let any = false;
      for (let i = 0; i < a.length; i += 3) {
        const dx = a[i] - x, dy = (a[i + 1] - y) * 0.8, dz = a[i + 2] - z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > R * R) continue; any = true; const t = 1 - Math.sqrt(d2) / R, w = t * t * (3 - 2 * t), r = Math.sin(o[i] * 17.3 + o[i + 1] * 11.1) * Math.cos(o[i + 2] * 13.7 + o[i + 1] * 7.3), k = depth * w * (1 + r * 0.75);
        a[i] = clamp(a[i] + nx * k, o[i] - lim, o[i] + lim); a[i + 1] = clamp(a[i + 1] + ny * k - w * depth * 0.12, o[i + 1] - lim, o[i + 1] + lim); a[i + 2] = clamp(a[i + 2] + nz * k, o[i + 2] - lim, o[i + 2] + lim);
        const c = w * Math.min(1, dv * 0.09) * 0.75; q[i] += Math.cos(o[i + 2] * 21 + o[i + 1] * 9) * c; q[i + 1] += Math.sin(o[i] * 19 + o[i + 2] * 15) * c; q[i + 2] += Math.cos(o[i] * 23 + o[i + 1] * 17) * c; const l = Math.hypot(q[i], q[i + 1], q[i + 2]) || 1; q[i] /= l; q[i + 1] /= l; q[i + 2] /= l;
      }
      if (any) { p.needsUpdate = true; n.needsUpdate = true; }
    }
  }
  /** Parts that can't hold on any more: returns them, ready to fly. */
  shed(zone, all = false) { const out = []; for (const l of this.loose) if (!l.off && (all || (zone[l.zone] > l.limit))) { l.off = true; this.body.remove(l.o); out.push(l); } return out; }
  dispose() { const { scene } = this; this.lod(false); scene.remove(this.group, this.blob); if (this.neon) { scene.remove(this.neon); this.neon.geometry?.dispose(); this.neon.material?.map?.dispose(); this.neon.material?.dispose(); } this.blob.geometry.dispose(); this.blob.material.dispose(); this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); for (const m of Object.values(this.mats)) m.dispose(); }
}
