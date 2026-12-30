import * as THREE from "../hall/vendor/three.min.js";
import { rng } from "./dmath.js";

const C = (h) => new THREE.Color(h);
/** Coloured pieces glued into one geometry. */
export class Kit {
  constructor() { this.list = []; }
  add(geo, color, [x = 0, y = 0, z = 0] = [], [rx = 0, ry = 0, rz = 0] = [], [sx = 1, sy = 1, sz = 1] = [], shade = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(); for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k); g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    const c = C(color), n = g.attributes.position.count, a = new Float32Array(n * 3), R = rng(n + this.list.length); for (let i = 0; i < n; i += 3) { const k = 1 + (R() - 0.5) * shade; for (let j = 0; j < 3; j++) { a[(i + j) * 3] = c.r * k; a[(i + j) * 3 + 1] = c.g * k; a[(i + j) * 3 + 2] = c.b * k; } } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); this.list.push(g); return this;
  }
  box(c, p, s, r, shade) { return this.add(new THREE.BoxGeometry(...s), c, p, r, [], shade); }
  cyl(c, p, [a, b, h, seg = 12], r, shade) { return this.add(new THREE.CylinderGeometry(a, b, h, seg), c, p, r, [], shade); }
  done() { return THREE.mergeGeometries(this.list); }
}
/** Every thing of the maps by name: a function that builds its shape. Filled by land.js and things.js. */
export const SHAPES = {};
