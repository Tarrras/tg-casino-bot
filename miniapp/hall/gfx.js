// Small graphics toolbox for the 3D hall: merged geometry, canvas textures, mirror floor, particles.
import * as THREE from "./vendor/three.min.js";

export const DISPLAY = '"Russo One", "Arial Black", sans-serif';
export const NEON = '"Poiret One", "Trebuchet MS", sans-serif';

// Safari before 16 has no roundRect.
CanvasRenderingContext2D.prototype.roundRect ??= function (x, y, w, h, r) { this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r); this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath(); };

export function canvasTexture(w, h, draw, { srgb = true, aniso = 4 } = {}) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.redraw = (fn) => { (fn ?? draw)(g, w, h); t.needsUpdate = true; };
  return t;
}

/** Collects many small coloured shapes and turns them into one mesh per material (few draw calls). */
export class Builder {
  constructor() { this.parts = new Map(); this.stack = [new THREE.Matrix4()]; }
  /** Runs fn with everything it adds moved to (x, y, z) and turned by ry. */
  at(x, y, z, ry, fn) {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    this.stack.push(this.stack.at(-1).clone().multiply(m));
    fn(this);
    this.stack.pop();
  }
  add(mat, geo, color, [x = 0, y = 0, z = 0] = [], [rx = 0, ry = 0, rz = 0] = [], [sx = 1, sy = 1, sz = 1] = []) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(this.stack.at(-1).clone().multiply(m));
    const c = new THREE.Color(color), n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
    return this;
  }
  box(mat, color, pos, size, rot) { return this.add(mat, new THREE.BoxGeometry(...size), color, pos, rot); }
  cyl(mat, color, pos, [rt, rb, h, seg = 24], rot) { return this.add(mat, new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot); }
  sph(mat, color, pos, r, scale) { return this.add(mat, new THREE.SphereGeometry(r, 16, 12), color, pos, [], scale); }
  tor(mat, color, pos, [r, tube, arc = Math.PI * 2], rot) { return this.add(mat, new THREE.TorusGeometry(r, tube, 8, 48, arc), color, pos, rot); }
  build(materials, parent) {
    for (const [name, list] of this.parts) {
      const mesh = new THREE.Mesh(THREE.mergeGeometries(list), materials[name]);
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      list.forEach((g) => g.dispose());
    }
    this.parts.clear();
  }
}

export function makeMaterials() {
  return {
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
    satin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05 }),
    brass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.24, metalness: 1 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
}

let glowTex;
export function glowTexture() {
  return glowTex ??= canvasTexture(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,.45)");
    r.addColorStop(0.6, "rgba(255,255,255,.1)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
}

export function glowSprite(color, size, opacity = 0.7) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  s.scale.setScalar(size);
  return s;
}

/** A flat patch on the floor: a coloured pool of light, or a soft contact shadow. */
export function floorPatch(x, z, w, d, color, opacity, shadow = false) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({
    map: glowTexture(), color: shadow ? 0x000000 : color, transparent: true, opacity, depthWrite: false,
    blending: shadow ? THREE.NormalBlending : THREE.AdditiveBlending,
  }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, shadow ? 0.012 : 0.018, z);
  m.renderOrder = shadow ? 1 : 2;
  m.layers.set(1); // not mirrored in the floor
  return m;
}

/** Neon lettering: a glowing halo and a bright core on a transparent plane. */
export function neonSign(text, color, height, { font = NEON, weight = 400 } = {}) {
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = `${weight} 150px ${font}`;
  const w = Math.min(2048, Math.ceil(probe.measureText(text).width) + 120), h = 256;
  const tex = canvasTexture(w, h, (g) => {
    g.clearRect(0, 0, w, h);
    g.font = `${weight} 150px ${font}`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    g.shadowColor = color;
    g.strokeStyle = color;
    for (const [blur, lw, a] of [[60, 10, 0.55], [30, 8, 0.7], [12, 7, 1]]) {
      g.globalAlpha = a; g.shadowBlur = blur; g.lineWidth = lw; g.strokeText(text, w / 2, h / 2 + 8);
    }
    g.globalAlpha = 1; g.shadowBlur = 6; g.lineWidth = 3.5; g.strokeStyle = "#fff"; g.strokeText(text, w / 2, h / 2 + 8);
    g.fillStyle = "#fff"; g.fillText(text, w / 2, h / 2 + 8);
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((height * w) / h, height), new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  return mesh;
}

// ---------- mirror floor ----------
/** A polished floor: its own texture plus a soft reflection of layer 0, stronger at low angles. */
export class MirrorFloor extends THREE.Mesh {
  constructor(geometry, map) {
    const target = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, samples: 0 });
    const matrix = new THREE.Matrix4();
    super(geometry, new THREE.ShaderMaterial({
      uniforms: { map: { value: map }, mirror: { value: target.texture }, toMirror: { value: matrix }, strength: { value: 1 }, px: { value: new THREE.Vector2() } },
      vertexShader: `uniform mat4 toMirror; varying vec2 vUv; varying vec4 vM; varying vec3 vW;
        void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; vM = toMirror * w; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform sampler2D map, mirror; uniform float strength; uniform vec2 px; varying vec2 vUv; varying vec4 vM; varying vec3 vW;
        void main(){
          vec3 base = texture2D(map, vUv).rgb;
          vec3 v = normalize(cameraPosition - vW);
          float f = mix(.16, .75, pow(1. - clamp(v.y, 0., 1.), 2.2));
          vec2 uv = vM.xy / vM.w;
          vec3 r = texture2D(mirror, uv).rgb * .28;
          r += texture2D(mirror, uv + px * vec2(1.6, .7)).rgb * .18 + texture2D(mirror, uv + px * vec2(-1.6, -.7)).rgb * .18;
          r += texture2D(mirror, uv + px * vec2(.7, -2.2)).rgb * .18 + texture2D(mirror, uv + px * vec2(-.7, 2.2)).rgb * .18;
          gl_FragColor = vec4(base + min(r, vec3(3.)) * f * strength, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.target = target; this.matrixUniform = matrix; this.cam = new THREE.PerspectiveCamera();
    this.enabled = true;
  }
  resize(w, h) {
    this.target.setSize(Math.max(64, Math.round(w)), Math.max(64, Math.round(h)));
    this.material.uniforms.px.value.set(1 / this.target.width, 1 / this.target.height);
  }
  /** Draws the scene as seen from below the floor. Call before the main render. */
  reflect(renderer, scene, camera) {
    this.material.uniforms.strength.value = this.enabled ? 1 : 0;
    if (!this.enabled || camera.position.y < 0.05) return;
    const c = this.cam;
    // Mirroring the camera in y = 0: same picture as drawing the scene upside down under the floor.
    const S = new THREE.Matrix4().makeScale(1, -1, 1);
    c.matrixAutoUpdate = false;
    c.matrixWorld.copy(camera.matrixWorld).premultiply(S).multiply(S); // keep it a proper rotation
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.projectionMatrix.copy(camera.projectionMatrix);
    c.projectionMatrix.elements[9] *= -1; // the picture is upside down, so an off-centre view shifts the other way
    // Clip everything under the floor (oblique near plane, Lengyel).
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.01).applyMatrix4(c.matrixWorldInverse);
    const p = c.projectionMatrix.elements, clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const q = new THREE.Vector4((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    p[2] = clip.x; p[6] = clip.y; p[10] = clip.z + 1; p[14] = clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.matrixUniform.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    this.visible = false;
    c.layers.set(0);
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(old);
    this.visible = true;
  }
}

// ---------- coins and confetti ----------
export class Particles {
  constructor(scene, max, geometry, material, { gravity = 9, spin = 9, floor = 0.03, life = 3.5 } = {}) {
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.p = Array.from({ length: max }, () => ({ t: 0, pos: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), s: 1 }));
    this.next = 0; this.opt = { gravity, spin, floor, life };
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.sc = new THREE.Vector3();
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    this.live = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }
  burst(at, n, { up = 5, spread = 2.4, colors = null, radius = 0.2, dir = null } = {}) {
    for (let i = 0; i < n; i++) {
      const k = this.next; this.next = (this.next + 1) % this.p.length;
      const p = this.p[k], a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      p.t = this.opt.life * (0.7 + Math.random() * 0.5);
      p.pos.set(at.x + Math.cos(a) * r * radius, at.y + Math.random() * 0.2, at.z + Math.sin(a) * r * radius);
      p.v.set(Math.cos(a) * r * spread, up * (0.5 + Math.random() * 0.6), Math.sin(a) * r * spread);
      if (dir) p.v.addScaledVector(dir, 0.6 + Math.random());
      p.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.s = 0.7 + Math.random() * 0.6;
      if (colors) this.mesh.setColorAt(k, new THREE.Color(colors[(Math.random() * colors.length) | 0]));
    }
    if (colors && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.live = this.opt.life * 1.3;
    this.mesh.visible = true;
  }
  update(dt) {
    if (this.live <= 0) { this.mesh.visible = false; return; }
    this.live -= dt;
    const { gravity, spin, floor } = this.opt;
    this.p.forEach((p, i) => {
      if (p.t <= 0) { if (p.s) { p.s = 0; this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); } return; }
      p.t -= dt;
      p.v.y -= gravity * dt;
      if (gravity < 4) p.v.multiplyScalar(1 - 1.6 * dt); // paper drifts
      p.pos.addScaledVector(p.v, dt);
      if (p.pos.y < floor) { p.pos.y = floor; p.v.y *= -0.35; p.v.x *= 0.6; p.v.z *= 0.6; if (Math.abs(p.v.y) < 0.6) p.r.x = p.r.z = 0; }
      else { p.r.x += spin * dt; p.r.z += spin * 0.7 * dt; }
      const s = p.s * Math.min(1, p.t * 2);
      this.mesh.setMatrixAt(i, this.m.compose(p.pos, this.q.setFromEuler(p.r), this.sc.set(s, s, s)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
