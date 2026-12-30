// How a map looks: sky, ground with the road painted into it, trees, grass, and everything that can be smashed.
import * as THREE from "../hall/vendor/three.min.js";
import { CELL, HALF, heightAt, N, PROPS } from "./world.js";
import { fbm, noise2, rng } from "./dmath.js";
import { SKIES } from "./maps.js";
import { Kit, SHAPES } from "./kit.js";
import { ARCHES, LOOKS, TINTS } from "./things.js"; // things.js adds its shapes to SHAPES

const PI = Math.PI, C = (h) => new THREE.Color(h), glsl = (c) => { c = c.isColor ? c : C(c); return `vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})`; }, num = (v) => (Number.isInteger(v) ? v + ".0" : String(v));

// ---------- light, haze, sky ----------
/** Haze that takes the colour of the sky behind it and glows towards the sun. Set before any material is made. */
export function setHaze(sky) {
  const d = new THREE.Vector3(...sky.sun).normalize(), sun = `vec3(${d.x.toFixed(4)},${d.y.toFixed(4)},${d.z.toFixed(4)})`;
  THREE.ShaderChunk.fog_pars_vertex = "#ifdef USE_FOG\nvarying vec3 vHaze;\n#endif";
  THREE.ShaderChunk.fog_vertex = "#ifdef USE_FOG\nvHaze = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif";
  THREE.ShaderChunk.fog_pars_fragment = "#ifdef USE_FOG\nvarying vec3 vHaze;\n#endif";
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG\n{ float l = length(vHaze); float f = 1.0 - exp(-pow(l / ${num(sky.haze)}, 1.35)); float g = pow(max(dot(vHaze / l, ${sun}), 0.0), 5.0);
    vec4 hz = vec4(mix(${glsl(sky.horizon)}, ${glsl(sky.glow)} * 1.15, g * 0.8), 1.0);
    #ifdef TONE_MAPPING
      hz.rgb = toneMapping(hz.rgb);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(hz).rgb, clamp(f, 0.0, 1.0)); }\n#endif`;
}
export function buildSky(scene, renderer, sky, noise) {
  const dir = new THREE.Vector3(...sky.sun).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { t: { value: 0 }, map: { value: noise }, soft: { value: 1 } },
    vertexShader: "varying vec3 p; void main() { p = position; vec4 q = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = q.xyww; }",
    fragmentShader: `varying vec3 p; uniform float t, soft; uniform sampler2D map; void main() { vec3 d = normalize(p); float y = d.y; vec3 S = vec3(${dir.toArray().map((v) => v.toFixed(4)).join()}); float s = max(dot(d, S), 0.0);
      vec3 c = mix(${glsl(sky.horizon)}, ${glsl(sky.zenith)}, pow(clamp(y, 0.0, 1.0), 0.55)); c = mix(c, ${glsl(sky.glow)} * 1.25, pow(s, 6.0) * (1.0 - clamp(y * 1.6, 0.0, 0.85)) * 0.85);
      if (y > 0.01) { vec2 q = d.xz / (y + 0.13); float n = texture2D(map, q * 0.055 + t * 0.0006).a * 0.6 + texture2D(map, q * 0.16 - t * 0.0011).a * 0.4; float k = smoothstep(${num(1.02 - sky.clouds)}, ${num(1.32 - sky.clouds)}, n + 0.25) * smoothstep(0.01, 0.18, y);
        float lit = smoothstep(0.2, 0.9, texture2D(map, q * 0.055 + S.xz * 0.02 + t * 0.0006).a); vec3 cl = mix(mix(${glsl(sky.horizon)}, vec3(1.0), 0.45) * 1.15, ${glsl(sky.zenith)} * 0.75 + 0.12, lit * 0.6) + ${glsl(sky.sunColor)} * pow(s, 8.0) * 0.6; c = mix(c, cl, k * 0.85); }
      ${sky.night || sky.stars ? "{ vec3 g = floor(d * 170.0); float r = fract(sin(dot(g, vec3(12.98, 78.23, 37.71))) * 43758.5); c += step(0.9968, r) * smoothstep(0.02, 0.3, y) * (0.35 + fract(r * 991.0)) * vec3(0.9, 0.95, 1.0); }" : ""}
      c += ${glsl(sky.sunColor)} * (pow(s, 900.0) * 18.0 * soft + pow(s, 60.0) * 0.35); if (y < 0.0) c = mix(c, ${glsl(sky.ground)} * 0.55, smoothstep(0.0, -0.12, y) * (1.0 - soft)); gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), mat); dome.frustumCulled = false; dome.renderOrder = -10;
  // What shiny things mirror: the same sky with the ground under it.
  const s2 = new THREE.Scene(), m2 = mat.clone(); m2.uniforms = { t: { value: 0 }, map: { value: noise }, soft: { value: 0 } }; m2.toneMapped = false; m2.vertexShader = "varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
  s2.add(new THREE.Mesh(new THREE.SphereGeometry(20, 40, 24), m2)); const spot = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 8), new THREE.MeshBasicMaterial({ color: C(sky.sunColor).multiplyScalar(14) })); spot.position.copy(dir).multiplyScalar(18); s2.add(spot);
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s2, 0.012, 0.1, 100), env = rt.texture; pm.dispose(); scene.environment = env; scene.userData.junk = [rt]; scene.environmentIntensity = 0.7 * sky.fill; scene.fog = new THREE.Fog(sky.horizon, 1, 1000); scene.add(dome);
  const sun = new THREE.DirectionalLight(sky.sunColor, sky.power); sun.dir = dir; sun.castShadow = true; Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 10, far: 320 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias = 0.05; sun.shadow.bias = -0.0004; scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(C(sky.zenith).lerp(C(sky.horizon), 0.45), sky.ground, 0.35 * sky.fill); scene.add(hemi); renderer.toneMappingExposure = sky.exposure;
  return { dome, sun, env, update(t) { mat.uniforms.t.value = t; } };
}
/** One tiling texture with four kinds of grain: grass, asphalt, earth, clouds. */
export function grainTexture() {
  const S = 512, d = new Uint8Array(S * S * 4), R = rng(77);
  const layer = (p, seed) => { const g = new Float32Array(p * p); const q = rng(seed); for (let i = 0; i < g.length; i++) g[i] = q(); return (x, y) => { const u = (x / S) * p, v = (y / S) * p, a = Math.floor(u), b = Math.floor(v), f = u - a, h = v - b, s = f * f * (3 - 2 * f), t = h * h * (3 - 2 * h), at = (i, j) => g[((j + p) % p) * p + ((i + p) % p)]; return (at(a, b) * (1 - s) + at(a + 1, b) * s) * (1 - t) + (at(a, b + 1) * (1 - s) + at(a + 1, b + 1) * s) * t; }; };
  const oct = (list, seed) => { const L = list.map((p, i) => layer(p, seed + i * 7)); return (x, y) => { let v = 0, a = 1, n = 0; for (const f of L) { v += f(x, y) * a; n += a; a *= 0.62; } return v / n; }; };
  const grass = oct([32, 96, 200], 3), dirt = oct([12, 40, 128, 256], 9), cloud = oct([5, 11, 23, 47, 95], 21);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (y * S + x) * 4, k = R(); d[i] = 255 * Math.min(1, grass(x, y) * 0.75 + k * 0.3); d[i + 1] = 255 * (k < 0.06 ? 0.95 : k > 0.93 ? 0.2 : 0.45 + R() * 0.25); d[i + 2] = 255 * Math.min(1, Math.max(0, (dirt(x, y) - 0.5) * 1.8 + 0.5)); d[i + 3] = 255 * Math.min(1, Math.max(0, (cloud(x, y) - 0.5) * 2.1 + 0.5)); }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}

// ---------- ground ----------
const CH = 32, CHN = (N - 1) / CH;
export class Ground {
  constructor(scene, w, grain) {
    this.w = w; const { bio, def, road, hw } = w, n = N * N, nd = new Uint8Array(n * 4), rd = new Uint16Array(n * 2), half = THREE.DataUtils.toHalfFloat;
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const c = z * N + x, l = w.H[z * N + Math.max(0, x - 1)], r = w.H[z * N + Math.min(N - 1, x + 1)], u = w.H[Math.max(0, z - 1) * N + x], d = w.H[Math.min(N - 1, z + 1) * N + x], nx = (l - r) / (2 * CELL), nz = (u - d) / (2 * CELL), k = 1 / Math.hypot(nx, 1, nz);
      nd[c * 4] = 127.5 + 127.5 * nx * k; nd[c * 4 + 1] = 127.5 + 127.5 * nz * k; nd[c * 4 + 2] = 255 * (fbm(x / 9, z / 9, w.S + 3, 3) * 0.5 + 0.5); nd[c * 4 + 3] = 255; rd[c * 2] = half(Math.max(-60, Math.min(60, w.D[c]))); rd[c * 2 + 1] = half(w.Q[c]);
    }
    for (const p of w.props) if (p.p.hard && p.type !== "rock") { const gx = Math.round((p.x + HALF) / CELL), gz = Math.round((p.z + HALF) / CELL), c = gz * N + gx; nd[c * 4 + 3] = Math.max(90, nd[c * 4 + 3] - 70); } // darker under trees
    const tex = (d, f, t, lin) => { const q = new THREE.DataTexture(d, N, N, f, t); q.magFilter = q.minFilter = lin ? THREE.LinearFilter : THREE.NearestFilter; q.needsUpdate = true; return q; };
    const tn = tex(nd, THREE.RGBAFormat, THREE.UnsignedByteType, true), tr = tex(rd, THREE.RGFormat, THREE.HalfFloatType, true), th = tex(w.H, THREE.RedFormat, THREE.FloatType, false);
    this.dispose = () => { for (const t of [tn, tr, th]) t.dispose(); };
    const g = bio.grass, f = bio.fields, mat = new THREE.MeshLambertMaterial(), kind = def.road; mat.customProgramCacheKey = () => `ground ${def.id}`; // the colours are written into the shader
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { tN: { value: tn }, tR: { value: tr }, tH: { value: th }, tG: { value: grain } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 spot; uniform highp sampler2D tH; varying vec2 vW;")
        .replace("#include <begin_vertex>", `vec2 gp = clamp(spot.xy + position.xz * spot.z, vec2(0.0), vec2(${num(N - 1)})); float hh = texelFetch(tH, ivec2(gp + 0.5), 0).r; vW = gp * ${num(CELL)} - ${num(HALF)}; vec3 transformed = vec3(vW.x, hh + position.y * spot.z, vW.y);`)
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform sampler2D tN, tG; uniform highp sampler2D tR; varying vec2 vW;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }`)
        .replace("#include <color_fragment>", `
        vec2 uv = (vW + ${num(HALF)}) / ${num(CELL)}; uv = (uv + 0.5) / ${num(N)}; vec4 nn = texture2D(tN, uv); vec2 rr = texture2D(tR, uv).rg; float d = abs(rr.x), along = rr.y; float near = clamp(1.0 - length(vViewPosition) / 140.0, 0.0, 1.0);
        vec4 g1 = texture2D(tG, vW * 0.11), g2 = texture2D(tG, vW * 0.017), g3 = texture2D(tG, vW * 0.43);
        float big = nn.b, fine = mix(g2.r, g1.r, 0.5 + 0.5 * near);
        vec3 col = mix(${glsl(g[0])}, ${glsl(g[1])}, smoothstep(0.35, 0.65, big + (g2.a - 0.5) * 0.5)); col = mix(col, ${glsl(g[2])}, smoothstep(0.45, 0.8, g2.b) * 0.7); col *= 0.62 + fine * 0.62; col *= mix(1.0, 0.72 + g3.r * 0.5, near);
        ${f ? `{ mat2 ro = mat2(0.921, 0.39, -0.39, 0.921); vec2 q = ro * vW / vec2(150.0, 105.0) + (g2.a - 0.5) * 0.05; vec2 id = floor(q), fr = fract(q); float hsh = h21(id + 3.7), inn = smoothstep(0.0, 0.02, min(min(fr.x, 1.0 - fr.x) * 1.5, min(fr.y, 1.0 - fr.y))) * smoothstep(${num(hw + 13)}, ${num(hw + 16)}, d + (g2.b - 0.5) * 4.0) * step(0.34, hsh);
          float rows = sin((h21(id) > 0.5 ? q.x * 150.0 : q.y * 105.0) * 2.6); vec3 fc = hsh < 0.56 ? ${glsl(f[0])} : hsh < 0.72 ? ${glsl(f[1])} : hsh < 0.86 ? ${glsl(f[2])} : ${glsl(f[3])}; fc *= (0.9 + rows * 0.13 * near) * (0.72 + fine * 0.5); col = mix(col, fc, inn); }` : ""}
        vec2 nxz = nn.rg * 2.0 - 1.0; float up = sqrt(max(0.0, 1.0 - dot(nxz, nxz))); col = mix(col, ${glsl(bio.rock)} * (0.6 + g1.b * 0.7), smoothstep(0.9, 0.8, up));
        float edge = d + (g1.b - 0.5) * 1.1 + (g3.b - 0.5) * 0.35; vec3 earth = ${glsl(bio.dirt)} * (0.55 + g1.b * 0.5 + g3.g * 0.25); col = mix(col, earth, smoothstep(${num(hw + 2.7)}, ${num(hw + 0.9)}, edge));
        ${kind === "asphalt" ? `{ vec3 as = vec3(0.128, 0.124, 0.124) * (0.72 + g3.g * 0.5) * (0.82 + g2.b * 0.36); as *= 1.0 - 0.26 * smoothstep(0.62, 0.75, texture2D(tG, vW * 0.031).a) ; float tr = exp(-pow((d - 1.9) / 0.75, 2.0)); as *= 1.0 - tr * 0.22;
          float wear = smoothstep(0.25, 0.6, g1.b + g3.b * 0.4); float line = smoothstep(0.11, 0.08, abs(d - ${num(hw - 0.42)})) + smoothstep(0.1, 0.07, d) * step(fract(along / 9.0), 0.4); as = mix(as, vec3(0.62, 0.6, 0.55), clamp(line, 0.0, 1.0) * (0.35 + 0.6 * wear));
          as = mix(as, earth * 0.8, smoothstep(${num(hw - 1.6)}, ${num(hw)}, edge) * 0.35 * g1.b); col = mix(col, as, smoothstep(${num(hw + 0.12)}, ${num(hw - 0.06)}, d + (g3.b - 0.5) * 0.3)); }` : `{ vec3 di = ${glsl(kind === "snow" ? 0xdfe6ee : bio.dirt)} * (0.62 + g1.b * 0.42 + g3.g * 0.2); float tr = exp(-pow((d - 1.8) / 0.8, 2.0)); di *= 1.0 - tr * 0.24; col = mix(col, di, smoothstep(${num(hw + 0.7)}, ${num(hw - 0.7)}, edge)); }`}
        float line0 = abs(along - ${num(road.start * road.ds)}); if (d < ${num(hw - 0.4)} && line0 < 1.2) { vec2 ch = floor(vec2(rr.x, along - ${num(road.start * road.ds)}) / 0.6); col = mix(col, mod(ch.x + ch.y, 2.0) < 0.5 ? vec3(0.8) : vec3(0.03), 0.85); }
        diffuseColor.rgb = col * nn.a;`)
        .replace("#include <normal_fragment_begin>", `vec2 nq = texture2D(tN, uv).rg * 2.0 - 1.0; vec3 wn = vec3(nq.x, sqrt(max(0.0, 1.0 - dot(nq, nq))), nq.y); wn.xz += (vec2(g3.b, g1.b) - 0.5) * 0.32 * near; vec3 normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;`);
    };
    this.lods = [1, 2, 4, 8].map((step) => {
      const m = CH / step + 1, p = [], ix = [], ring = []; for (let z = 0; z < m; z++) for (let x = 0; x < m; x++) p.push(x, 0, z); for (let z = 0; z + 1 < m; z++) for (let x = 0; x + 1 < m; x++) { const a = z * m + x; ix.push(a, a + m, a + 1, a + 1, a + m, a + m + 1); }
      for (let i = 0; i < m; i++) ring.push(i); for (let i = 1; i < m; i++) ring.push(i * m + m - 1); for (let i = m - 2; i >= 0; i--) ring.push((m - 1) * m + i); for (let i = m - 2; i >= 0; i--) ring.push(i * m); // a skirt hides the seams
      const b = p.length / 3; for (const k of ring) p.push(p[k * 3], -1.5, p[k * 3 + 2]); for (let i = 0; i + 1 < ring.length; i++) ix.push(ring[i], ring[i + 1], b + i, ring[i + 1], b + i + 1, b + i);
      const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); geo.setIndex(ix); const spot = new THREE.InstancedBufferAttribute(new Float32Array(CHN * CHN * 3), 3); spot.setUsage(THREE.DynamicDrawUsage); geo.setAttribute("spot", spot);
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; scene.add(mesh); return { mesh, spot, geo, step };
    });
    this.boxes = []; for (let z = 0; z < CHN; z++) for (let x = 0; x < CHN; x++) { let lo = 1e9, hi = -1e9; for (let j = 0; j <= CH; j += 2) for (let i = 0; i <= CH; i += 2) { const h = w.H[(z * CH + j) * N + x * CH + i]; lo = Math.min(lo, h); hi = Math.max(hi, h); } this.boxes.push(new THREE.Box3(new THREE.Vector3(x * CH * CELL - HALF, lo - 3, z * CH * CELL - HALF), new THREE.Vector3((x + 1) * CH * CELL - HALF, hi + 3, (z + 1) * CH * CELL - HALF))); }
    this.fr = new THREE.Frustum(); this.m4 = new THREE.Matrix4(); this.far = 1;
  }
  update(cam) {
    this.fr.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); const cnt = [0, 0, 0, 0], p = cam.position;
    this.boxes.forEach((b, i) => { if (!this.fr.intersectsBox(b)) return; const d = b.distanceToPoint(p) / this.far, l = d < 60 ? 0 : d < 190 ? 1 : d < 460 ? 2 : 3, L = this.lods[l], a = L.spot.array, k = cnt[l]++ * 3; a[k] = (i % CHN) * CH; a[k + 1] = Math.floor(i / CHN) * CH; a[k + 2] = L.step; });
    this.lods.forEach((L, i) => { L.geo.instanceCount = cnt[i]; L.mesh.visible = cnt[i] > 0; L.spot.needsUpdate = true; });
  }
}

// ---------- shapes of the things on the map ----------
const WOOD = [0x8a6a45, 0x7b5c3a, 0x96774f, 0x6f5234];
const prism = (w, h, d) => { const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); return g; };
Object.assign(SHAPES, {
  fence() { const k = new Kit(); for (const z of [-1.45, 0, 1.45]) k.box(WOOD[1], [0, 0.55, z], [0.1, 1.15, 0.1]); for (let i = 0; i < 3; i++) k.box(WOOD[i], [0.06, 0.3 + i * 0.32, 0], [0.035, 0.16, 3.1], [(i - 1) * 0.012, 0, 0], 0.15); return k.done(); },
  hay() { const k = new Kit(); k.add(new THREE.CylinderGeometry(0.72, 0.72, 1.3, 18, 1), 0xc9a24a, [0, 0.72, 0], [0, 0, PI / 2], [], 0.28); for (const x of [-0.35, 0.35]) k.add(new THREE.TorusGeometry(0.725, 0.018, 4, 18), 0x8f6f2c, [x, 0.72, 0], [0, PI / 2, 0]); k.add(new THREE.RingGeometry(0.05, 0.62, 18, 3), 0xb58d3a, [0.655, 0.72, 0], [0, PI / 2, 0], [], 0.5); k.add(new THREE.RingGeometry(0.05, 0.62, 18, 3), 0xb58d3a, [-0.655, 0.72, 0], [0, -PI / 2, 0], [], 0.5); return k.done(); },
  barrel(c = 0xb8401f) { const k = new Kit(); k.cyl(c, [0, 0.47, 0], [0.32, 0.32, 0.92, 18]); for (const y of [0.05, 0.33, 0.62, 0.9]) k.cyl(0x7a2a16, [0, y, 0], [0.338, 0.338, 0.045, 18]); k.cyl(0x55504a, [0, 0.935, 0], [0.29, 0.29, 0.01, 18]); k.box(0xe8d9a8, [0, 0.47, 0.318], [0.24, 0.2, 0.02]); return k.done(); },
  tyre() { const k = new Kit(); k.add(new THREE.LatheGeometry([[0.2, -0.1], [0.36, -0.12], [0.4, -0.06], [0.4, 0.06], [0.36, 0.12], [0.2, 0.1], [0.2, -0.1]].map(([x, y]) => new THREE.Vector2(x, y)), 18), 0x232326); return k.done(); },
  tyres() { const t = SHAPES.tyre(), g = []; for (let i = 0; i < 5; i++) { const q = t.clone(); q.rotateY(i); q.translate(((i * 37) % 7) * 0.014 - 0.04, 0.13 + i * 0.235, ((i * 53) % 7) * 0.014 - 0.04); if (i === 4) { const c = q.attributes.color.array; for (let j = 0; j < c.length; j++) c[j] = [0.62, 0.08, 0.06][j % 3]; } if (i === 2) { const c = q.attributes.color.array; for (let j = 0; j < c.length; j++) c[j] = 0.6; } g.push(q); } return THREE.mergeGeometries(g); },
  crate() { const k = new Kit(), s = 0.92; k.box(WOOD[3], [0, s / 2, 0], [s * 0.94, s * 0.94, s * 0.94]); for (const [r, o] of [[0, 1], [PI / 2, 1], [PI, 1], [-PI / 2, 1]]) { const c = Math.cos(r), n = Math.sin(r); for (const i of [-1, 0, 1]) k.box(WOOD[(i + 2) % 3], [n * s * 0.49 + c * 0 , s / 2 + i * s * 0.31, c * s * 0.49], [s, s * 0.27, 0.03], [0, r, 0], 0.1); k.box(WOOD[2], [n * s * 0.515, s / 2, c * s * 0.515], [s * 1.2, 0.09, 0.03], [0, r, 0.78]); } k.box(WOOD[0], [0, s, 0], [s, 0.03, s], [], 0.2); return k.done(); },
  cone() { const k = new Kit(); k.box(0x1d1d1f, [0, 0.02, 0], [0.42, 0.04, 0.42]); k.cyl(0xff5a14, [0, 0.31, 0], [0.03, 0.15, 0.56, 14]); k.cyl(0xf2f2f2, [0, 0.36, 0], [0.078, 0.106, 0.13, 14]); return k.done(); },
  sign() { const k = new Kit(); k.cyl(0x8c8f94, [0, 1.05, 0], [0.04, 0.045, 2.1, 8]); k.box(0xd8d8d8, [0, 1.95, -0.03], [0.86, 0.86, 0.03], [0, 0, PI / 4]); k.box(0xe8a800, [0, 1.95, -0.05], [0.76, 0.76, 0.03], [0, 0, PI / 4]); k.box(0x111111, [0, 1.95, -0.075], [0.1, 0.46, 0.015]); k.add(new THREE.ConeGeometry(0.19, 0.22, 3), 0x111111, [0, 2.2, -0.075], [0, PI, 0], [1, 1, 0.08]); return k.done(); },
  scarecrow() { const k = new Kit(); k.cyl(WOOD[1], [0, 0.9, 0], [0.035, 0.045, 1.8, 7]); k.cyl(WOOD[1], [0, 1.3, 0], [0.03, 0.03, 1.5, 7], [0, 0, PI / 2]); k.box(0x9c2f2a, [0, 1.12, 0], [0.5, 0.62, 0.24], [], 0.3); k.box(0x9c2f2a, [0.45, 1.3, 0], [0.5, 0.18, 0.18], [0, 0, -0.12], 0.3); k.box(0x9c2f2a, [-0.45, 1.3, 0], [0.5, 0.18, 0.18], [0, 0, 0.12], 0.3); k.add(new THREE.SphereGeometry(0.18, 10, 8), 0xd9bf83, [0, 1.62, 0]); k.cyl(0x4a3520, [0, 1.76, 0], [0.3, 0.32, 0.03, 14]); k.cyl(0x4a3520, [0, 1.87, 0], [0.13, 0.18, 0.2, 12]); k.box(0x2e4a7a, [0, 0.68, 0], [0.4, 0.4, 0.2], [], 0.3); return k.done(); },
  stand() { const k = new Kit(); for (const x of [-1.15, 1.15]) for (const z of [-0.65, 0.65]) k.box(WOOD[1], [x, 1.05, z], [0.08, 2.1, 0.08]); k.box(WOOD[0], [0, 0.85, 0.2], [2.4, 0.07, 0.95], [], 0.1); k.box(WOOD[2], [0, 0.45, 0.65], [2.35, 0.75, 0.04], [], 0.15); for (let i = 0; i < 6; i++) k.box(i % 2 ? 0xf3ead6 : 0xc23b2e, [-1.08 + i * 0.432, 2.12, 0.1], [0.432, 0.04, 1.9], [0.2, 0, 0]); for (let i = 0; i < 14; i++) k.add(new THREE.SphereGeometry(0.15 + (i % 3) * 0.03, 9, 7), i % 5 === 0 ? 0xe07a1c : 0x3f7a2a, [-0.95 + (i % 7) * 0.31, 1.0 + (i > 6 ? 0.03 : 0), i > 6 ? 0.42 : 0.05]); k.box(0xf3ead6, [0, 1.45, 0.7], [1.5, 0.3, 0.03]); return k.done(); },
  shed() { const k = new Kit(); for (let i = 0; i < 12; i++) { const x = -1.93 + i * 0.35; k.box(WOOD[i % 4], [x, 1.05, -1.62], [0.34, 2.1, 0.05], [], 0.15); if (i < 4 || i > 7) k.box(WOOD[(i + 1) % 4], [x, 1.05, 1.62], [0.34, 2.1, 0.05], [], 0.15); } for (let i = 0; i < 10; i++) for (const s of [-1, 1]) k.box(WOOD[(i + 2) % 4], [s * 2.08, 1.05, -1.5 + i * 0.335], [0.05, 2.1, 0.32], [], 0.15); for (const s of [-1, 1]) k.box(0x8d8f90, [s * 1.1, 2.52, 0], [2.5, 0.05, 3.75], [0, 0, -s * 0.36], 0.12); k.add(prism(4.2, 0.8, 0.06), WOOD[1], [0, 2.08, 1.62]); k.add(prism(4.2, 0.8, 0.06), WOOD[1], [0, 2.08, -1.62]); k.box(0x1c1510, [0, 0.95, 1.5], [1.3, 1.9, 0.03]); return k.done(); },
  pole() { const k = new Kit(); k.cyl(0x6b5138, [0, 3.5, 0], [0.11, 0.16, 7, 9]); k.box(0x5b4530, [0, 6.5, 0], [1.9, 0.11, 0.11]); for (const x of [-0.8, -0.3, 0.3, 0.8]) k.cyl(0xdfe6e6, [x, 6.64, 0], [0.04, 0.05, 0.15, 7]); return k.done(); },
  silo() { const k = new Kit(); k.cyl(0xb9bdbf, [0, 5, 0], [3.1, 3.1, 10, 22], [], 0.06); for (let i = 1; i < 10; i++) k.cyl(0x8e9395, [0, i, 0], [3.14, 3.14, 0.05, 22]); k.cyl(0x9aa0a3, [0, 10.9, 0], [0.4, 3.25, 1.9, 22], [], 0.08); k.box(0x6b6f72, [0, 5, 3.15], [0.5, 10, 0.08]); return k.done(); },
  block() { const k = new Kit(); k.box(0xa9a69e, [0, 0.2, 0], [0.7, 0.4, 3], [], 0.08); k.box(0xb5b2aa, [0, 0.62, 0], [0.34, 0.62, 3], [], 0.08); return k.done(); },
  rock() { const g = new THREE.IcosahedronGeometry(1.15, 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i), k = 1 + noise2(v.x * 1.7 + 9, v.y * 1.7 + v.z * 2.1, 4) * 0.3; p.setXYZ(i, v.x * k, v.y * k * 0.8 + 0.35, v.z * k); } g.computeVertexNormals(); return new Kit().add(g, 0x7f7a70, [], [], [], 0.12).done(); },
  ramp() { const k = new Kit(), len = 7.2, up = 1.35, a = Math.atan2(up, len), L = Math.hypot(len, up); for (let i = 0; i < 14; i++) { const t = (i + 0.5) / 14; k.box(WOOD[i % 4], [0, up * t - 0.03, -3.6 + len * t], [3.8, 0.06, L / 14 - 0.02], [-a, 0, 0], 0.12); } for (const x of [-1.7, 1.7]) { k.box(WOOD[3], [x, up / 2 - 0.12, 0], [0.14, 0.16, L], [-a, 0, 0]); k.box(WOOD[3], [x, up / 2 - 0.05, 3.45], [0.14, up, 0.14]); } for (const [x, c] of [[-0.9, 0xffcc00], [0.9, 0xffcc00]]) k.box(c, [x, up * 0.62, 0.9], [0.28, 0.03, 1.5], [-a, x > 0 ? 0.5 : -0.5, 0]); return k.done(); },
  house(v = 0) { // a white village house with a coloured roof
    const k = new Kit(), wall = [0xe9e2d0, 0xdcd3ba, 0xcfd9dc, 0xe6cfa9][v % 4], roof = [0x9b4a33, 0x5b6a72, 0x7d3b34, 0x4f6b4a][(v >> 1) % 4], W = 10, D = 8, H = 3.2; k.box(0x8b8378, [0, 0.25, 0], [W + 0.2, 0.9, D + 0.2]); k.box(wall, [0, 0.4 + H / 2, 0], [W, H, D]); k.add(prism(D + 0.05, 2.6, W), wall, [0, H + 0.38, 0], [0, PI / 2, 0]);
    const a = Math.atan2(2.75, D / 2 + 0.7), l = Math.hypot(2.75, D / 2 + 0.7) + 0.05; for (const s of [-1, 1]) k.box(roof, [0, H + 1.72, s * (D / 4 + 0.35)], [W + 1.1, 0.13, l], [s * a, 0, 0], 0.05); k.box(0x9b5a45, [2.6, H + 3, -1], [0.7, 1.9, 0.7], [], 0.1);
    const win = (x, z, ry) => { const c = Math.cos(ry), s = Math.sin(ry); k.box(0xf4f1ea, [x, 2.15, z], [1.35, 1.5, 0.1], [0, ry, 0]); k.box(0x26323c, [x + s * 0.03, 2.15, z + c * 0.03], [1.12, 1.27, 0.1], [0, ry, 0]); k.box(0xf4f1ea, [x + s * 0.05, 2.15, z + c * 0.05], [0.06, 1.27, 0.1], [0, ry, 0]); for (const q of [-1, 1]) k.box([0x3e6f8a, 0x6f8a3e, 0x8a5a3e][v % 3], [x + c * q * 0.95, 2.15, z - s * q * 0.95], [0.5, 1.5, 0.06], [0, ry, 0]); };
    win(-3, D / 2, 0); win(3, D / 2, 0); win(W / 2, 1.6, PI / 2); win(W / 2, -1.8, PI / 2); win(-W / 2, 0, -PI / 2); win(-2.5, -D / 2, PI); win(2.5, -D / 2, PI); k.box(0x6b4a2f, [0, 1.65, D / 2], [1.15, 2.3, 0.14]); k.box(0x8b8378, [0, 0.3, D / 2 + 0.6], [2, 0.5, 1.2]); k.box(roof, [0, 3.05, D / 2 + 0.75], [2.4, 0.09, 1.6], [0.16, 0, 0]); for (const x of [-1.05, 1.05]) k.box(0xe9e2d0, [x, 1.7, D / 2 + 1.35], [0.12, 2.7, 0.12]); return k.done();
  },
});

// ---------- trees ----------
function leafTexture(kind) {
  if (kind === "palm") { const c = document.createElement("canvas"); c.width = c.height = 8; const g = c.getContext("2d"); g.fillStyle = "#e8e8e8"; g.fillRect(0, 0, 8, 8); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
  const c = document.createElement("canvas"); c.width = c.height = 256; const g = c.getContext("2d"), R = rng(kind === "fir" ? 5 : 3);
  if (kind === "fir") { for (let i = 0; i < 26; i++) { const y = 20 + i * 8.6, w = 24 + i * 3.6; g.strokeStyle = `hsl(0 0% ${52 + R() * 40}%)`; for (let s = -1; s <= 1; s += 2) for (let j = 0; j < 9; j++) { g.lineWidth = 3; g.beginPath(); const x = 128 + s * (j / 9) * w; g.moveTo(x, y + j * 1.5); g.lineTo(x + s * 11, y + 12 + R() * 9); g.stroke(); } } }
  else for (let i = 0; i < 420; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 104, x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r * 0.94, s = 7 + R() * 8; g.fillStyle = `hsl(0 0% ${46 + R() * 50}%)`; g.save(); g.translate(x, y); g.rotate(R() * 6.283); g.beginPath(); g.ellipse(0, 0, s, s * 0.52, 0, 0, 6.283); g.fill(); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const KINDS = {
  oak: { h: 9, trunk: 3.2, crown: [[0, 5.6, 0, 2.7], [1.5, 5, 0.6, 1.9], [-1.4, 5.2, -0.7, 2], [0.3, 7.2, 0.3, 1.9], [-0.4, 4.9, 1.6, 1.7]], cards: 34, size: 2.5 },
  poplar: { h: 14, trunk: 2.4, crown: [[0, 3.6, 0, 1.3], [0, 5.6, 0, 1.5], [0, 7.7, 0, 1.45], [0, 9.8, 0, 1.2], [0, 11.8, 0, 0.8]], cards: 30, size: 2.1 },
  birch: { h: 10, trunk: 4, crown: [[0, 6, 0, 1.8], [0.7, 7.4, 0.2, 1.5], [-0.6, 7, -0.4, 1.5], [0, 8.8, 0, 1.2]], cards: 26, size: 2 },
  fir: { h: 12, trunk: 1.4, fir: true, cards: 0 },
  maple: { h: 9, trunk: 2.8, crown: [[0, 5.4, 0, 2.5], [1.3, 4.7, -0.5, 1.8], [-1.3, 5, 0.6, 1.9], [0, 7.3, 0, 1.7]], cards: 32, size: 2.4 },
  sakura: { h: 7.5, trunk: 2.4, crown: [[0, 4.8, 0, 2.2], [2, 4.4, 0.7, 1.8], [-1.9, 4.6, -0.8, 1.9], [0.4, 5.9, -1.2, 1.7], [-0.4, 4.4, 1.9, 1.7]], cards: 38, size: 2.3 },
  palm: { h: 10, trunk: 8.4, palm: true, cards: 0 },
  dead: { h: 7, trunk: 2.6, dead: true, cards: 0 },
};
/** [trunk, leaves] of one tree. */
function treeShape(kind) {
  const K = KINDS[kind], R = rng(kind.length * 31), tr = new Kit(), bark = kind === "birch" ? 0xd9d5ca : kind === "sakura" ? 0x4a3834 : 0x5b4632; if (K.palm) { for (let i = 0; i < 8; i++) { const t = i / 8, x = t * t * 1.5; tr.cyl(0x8a7350, [x, 0.55 + i * 1.08, 0], [0.15 - t * 0.03, 0.19 - t * 0.03, 1.15, 7], [0, 0, -t * 0.34], 0.2); } for (let i = 0; i < 3; i++) tr.add(new THREE.SphereGeometry(0.17, 7, 5), 0x5b4028, [1.5 + Math.cos(i * 2.1) * 0.26, 8.6, Math.sin(i * 2.1) * 0.26]); }
  else if (K.dead) { tr.cyl(0x6a5a4a, [0, 2, 0], [0.13, 0.3, 4.4, 7], [], 0.2); for (let i = 0; i < 9; i++) { const a = i * 2.4, y = 1.9 + i * 0.36, l = 2.6 - i * 0.16, t = 0.95 - i * 0.05; tr.cyl(0x6a5a4a, [Math.cos(a) * l * 0.4 * Math.sin(t), y + l * 0.45 * Math.cos(t), Math.sin(a) * l * 0.4 * Math.sin(t)], [0.025, 0.09, l, 5], [Math.sin(a) * t, 0, -Math.cos(a) * t], 0.2); } }
  else tr.cyl(bark, [0, K.h * 0.3, 0], [0.1, 0.27, K.h * 0.62, 7], [], 0.2); if (!K.fir && !K.palm && !K.dead) for (let i = 0; i < 4; i++) { const a = i * 1.7; tr.cyl(bark, [Math.cos(a) * 0.55, K.trunk + 0.9 + i * 0.2, Math.sin(a) * 0.55], [0.04, 0.1, 1.9, 5], [Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65]); }
  const p = [], n = [], u = [], c = [], quad = (o, ax, ay, nm, sh, uv = [0, 0, 1, 1]) => { const q = [[-1, -1, uv[0], uv[1]], [1, -1, uv[2], uv[1]], [1, 1, uv[2], uv[3]], [-1, 1, uv[0], uv[3]]].map(([x, y, s, t]) => [o.x + ax.x * x + ay.x * y, o.y + ax.y * x + ay.y * y, o.z + ax.z * x + ay.z * y, s, t]); for (const i of [0, 1, 2, 0, 2, 3]) { p.push(q[i][0], q[i][1], q[i][2]); u.push(q[i][3], q[i][4]); const v = nm(q[i]); n.push(v.x, v.y, v.z); const k = sh(q[i]); c.push(k, k, k); } };
  if (K.dead) quad(new THREE.Vector3(0, 5.6, 0), new THREE.Vector3(0.01, 0, 0), new THREE.Vector3(0, 0.01, 0), () => new THREE.Vector3(0, 1, 0), () => 0.5);
  else if (K.palm) for (let i = 0; i < 11; i++) { const a = i * 2.399, dx = Math.cos(a), dz = Math.sin(a), up = 0.5 - (i % 3) * 0.32; let px = 1.55, py = 8.75, pz = 0; for (let j = 0; j < 4; j++) { const s = up - j * 0.42, l = 0.82, qx = px + dx * l, qy = py + s * l, qz = pz + dz * l, w = [0.42, 0.62, 0.5, 0.26][j]; for (const m of [-1, 1]) quad(new THREE.Vector3((px + qx) / 2 - dz * w * 0.5 * m, (py + qy) / 2 - w * 0.22, (pz + qz) / 2 + dx * w * 0.5 * m), new THREE.Vector3(-dz * w * 0.5 * m, -w * 0.24, dx * w * 0.5 * m), new THREE.Vector3((qx - px) / 2, (qy - py) / 2, (qz - pz) / 2), () => new THREE.Vector3(dx * 0.4, 0.9, dz * 0.4), () => 0.55 + j * 0.13, [0.4, 0.4, 0.6, 0.6]); px = qx; py = qy; pz = qz; } }
  else if (K.fir) for (let l = 0; l < 7; l++) { const y = 1.5 + l * 1.42, r = 2.7 * (1 - l / 8.2), m = 6; for (let i = 0; i < m; i++) { const a = (i / m) * 6.283 + l * 0.5, dx = Math.cos(a), dz = Math.sin(a); quad(new THREE.Vector3(dx * r * 0.5, y + 0.55, dz * r * 0.5), new THREE.Vector3(-dz * r * 0.62, 0, dx * r * 0.62), new THREE.Vector3(-dx * r * 0.52, 0.85, -dz * r * 0.52), () => new THREE.Vector3(dx * 0.7, 0.7, dz * 0.7), (q) => 0.5 + 0.5 * Math.min(1, Math.hypot(q[0], q[2]) / r) * (0.7 + l * 0.05)); } }
  else { const mid = new THREE.Vector3(0, K.h * 0.6, 0); for (let i = 0; i < K.cards; i++) { const b = K.crown[i % K.crown.length], a = R() * 6.283, e = Math.acos(R.range(-0.75, 1)), d = new THREE.Vector3(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a)), o = new THREE.Vector3(b[0], b[1], b[2]).addScaledVector(d, b[3] * R.range(0.5, 0.85)), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().add(new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(1.1)).normalize()), s = (K.size / 2) * R.range(0.8, 1.15), roll = R() * 6; const ax = new THREE.Vector3(Math.cos(roll), Math.sin(roll), 0).applyQuaternion(q).multiplyScalar(s), ay = new THREE.Vector3(-Math.sin(roll), Math.cos(roll), 0).applyQuaternion(q).multiplyScalar(s); quad(o, ax, ay, (v) => new THREE.Vector3(v[0] - mid.x, (v[1] - mid.y) * 0.8 + 1.2, v[2] - mid.z).normalize(), (v) => 0.42 + 0.58 * Math.min(1, Math.hypot(v[0] - b[0], v[1] - b[1] + 0.8, v[2] - b[2]) / (b[3] + 0.4))); } }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(u, 2)); g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3)); return [tr.done(), g, K];
}
const sway = (mat, time) => { mat.onBeforeCompile = (s) => { s.uniforms.time = time; s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float time;").replace("#include <begin_vertex>", "#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat ph = instanceMatrix[3].x * 0.3 + instanceMatrix[3].z * 0.2; transformed.x += sin(time * 1.3 + ph + position.y * 0.4) * 0.018 * position.y; transformed.z += cos(time * 1.7 + ph) * 0.012 * position.y;\n#endif");
  // Leaves and grass are lit by the direction their crown faces, on both sides alike, and let some sun through.
  s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;"); }; return mat; };

/** Vertex colours above 1 are lamps and windows: dark glass by day, their own light when the lights are on. */
export const glow = (mat, lights) => { mat.customProgramCacheKey = () => `glow ${lights}`; mat.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <color_fragment>", `vec3 lamp = vec3(0.0); if (min(vColor.r, min(vColor.g, vColor.b)) > 8.0) { diffuseColor.rgb = vColor.rgb - 9.0; lamp = diffuseColor.rgb * 0.35; } else if (min(vColor.r, min(vColor.g, vColor.b)) > 1.0) { lamp = (vColor.rgb - 1.0) * ${num(lights * 0.62)}; diffuseColor.rgb = mix((vColor.rgb - 1.0) * 0.35 + vec3(0.03, 0.045, 0.06), vec3(0.02), ${num(lights)}); } else diffuseColor.rgb *= vColor.rgb;`).replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += lamp;"); }; return mat; };

/** Many copies of one shape, of which only the near ones are drawn. */
class Herd {
  constructor(scene, meshes, items, { near = 0, far = 300, shadow = true, receive = true } = {}) {
    this.items = items; this.near = near; this.far = far; this.gone = new Set(); this.meshes = meshes.map(([g, m]) => { const q = new THREE.InstancedMesh(g, m, Math.max(1, items.length)); q.frustumCulled = false; q.castShadow = shadow; q.receiveShadow = receive; q.count = 0; if (items[0]?.tint) q.setColorAt(0, items[0].tint); scene.add(q); return q; });
  }
  /** Picks what is in front of the camera and within reach. */
  update(p, dir, k) {
    let n = 0; const a = this.meshes[0].instanceMatrix.array, col = this.meshes[0].instanceColor?.array, far2 = (this.far * k) ** 2, near2 = (this.near * k) ** 2;
    for (const it of this.items) { if (it.gone) continue; const dx = it.x - p.x, dz = it.z - p.z, q = dx * dx + dz * dz; if (q > far2 || q < near2 || (q > 900 && dx * dir.x + dz * dir.z < -8 + -0.05 * Math.sqrt(q))) continue; a.set(it.m, n * 16); if (col) { const t = it.tint; col[n * 3] = t.r; col[n * 3 + 1] = t.g; col[n * 3 + 2] = t.b; } n++; }
    for (const m of this.meshes) { m.count = n; m.visible = n > 0; if (m !== this.meshes[0]) m.instanceMatrix.array.set(a.subarray(0, n * 16)); m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, n * 16); m.instanceMatrix.needsUpdate = true; if (m.instanceColor) { if (m !== this.meshes[0]) m.instanceColor.array.set(col.subarray(0, n * 3)); m.instanceColor.needsUpdate = true; } }
  }
}
const mtx = (x, y, z, ry, s = 1, sy = s) => { const c = Math.cos(ry), n = Math.sin(ry); return [c * s, 0, -n * s, 0, 0, sy, 0, 0, n * s, 0, c * s, 0, x, y, z, 1]; };

export class Scenery {
  constructor(scene, renderer, w, time) {
    this.w = w; this.herds = []; this.time = time; const { bio, props } = w, solid = (this.solid = glow(new THREE.MeshLambertMaterial({ vertexColors: true }), SKIES[w.def.sky].lights)), R = rng(w.S + 400);
    const byType = {}; for (const o of props) if (!o.hidden) (byType[o.type === "tree" || o.type === "sapling" ? "tree:" + o.kind : LOOKS[o.type] ? `${o.type}:${o.look % LOOKS[o.type]}` : o.type] ??= []).push(o);
    this.shapes = {}; this.of = new Map();
    for (const [key, list] of Object.entries(byType)) {
      const [type, kind] = key.split(":");
      if (type === "tree") {
        const [trunk, leaves, K] = treeShape(kind), map = leafTexture(kind), lm = sway(new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true }), time), base = C(bio.leaf[kind]);
        const items = list.map((o) => { const s = o.s * (o.type === "sapling" ? 0.42 : 1), it = { x: o.x, z: o.z, m: mtx(o.x, o.y - 0.1, o.z, o.turn, s, s * R.range(0.9, 1.12)), tint: base.clone().offsetHSL(R.range(-0.025, 0.02), R.range(-0.08, 0.05), R.range(-0.045, 0.045)) }; this.of.set(o.id, it); return it; });
        const near = new Herd(scene, [[leaves, lm], [trunk, solid]], items, { far: 150 }); near.meshes[1].instanceColor = null; this.herds.push(near);
        // Far away a tree is two crossed pictures of itself.
        const pic = snap(renderer, trunk, leaves, map, K); scene.userData.junk.push(pic.rt); const pg = new THREE.PlaneGeometry(pic.w, pic.h); pg.translate(0, pic.h / 2, 0); const p2 = pg.clone(); p2.rotateY(PI / 2); const cross = THREE.mergeGeometries([pg, p2]), nn = cross.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, 0.25, 0.9, 0.25);
        this.herds.push(new Herd(scene, [[cross, sway(new THREE.MeshLambertMaterial({ map: pic.map, alphaTest: 0.35, side: THREE.DoubleSide }), { value: 0 })]], items, { near: 150, far: 1500, shadow: false, receive: false }));
      } else {
        const geo = SHAPES[type](Number(kind) || 0), tints = type === "cliff" || type === "rock" ? [bio.rock] : TINTS[type]; this.shapes[type] = geo; const items = list.map((o) => { const it = { x: o.x, z: o.z, m: mtx(o.x, o.y, o.z, Math.atan2(o.sin, o.cos)), tint: tints ? C(tints[o.look % tints.length]) : undefined }; this.of.set(o.id, it); return it; });
        this.herds.push(new Herd(scene, [[geo, solid]], items, { far: PROPS[type].h > 12 ? 1500 : type === "seats" ? 420 : PROPS[type].hard ? 900 : PROPS[type].h < 1 ? 170 : 300 }));
      }
    }
    const arches = {}; for (const o of w.decor) (arches[o.type] ??= []).push(o); for (const [t, list] of Object.entries(arches)) this.herds.push(new Herd(scene, [[ARCHES[t](w.hw + 1.6), solid]], list.map((o) => ({ x: o.x, z: o.z, m: mtx(o.x, o.y, o.z, Math.atan2(o.sin, o.cos)) })), { far: 600 }));
    this.pools(scene, bio);
    if (w.rampList.length) this.herds.push(new Herd(scene, [[SHAPES.ramp(), solid]], w.rampList.map((r) => { const s = r.up / (2 * r.l); return { x: r.x, z: r.z, m: [(r.cos * r.w) / 1.9, 0, (-r.sin * r.w) / 1.9, 0, 0, r.up / 1.35, 0, 0, (r.sin * r.l) / 3.6, 0, (r.cos * r.l) / 3.6, 0, r.x, r.y, r.z, 1], s }; }), { far: 700 }));
    this.gate(scene); this.grass(scene, R); this.last = -1; this.k = 1;
  }
  /** Pools of light under the lamps at night, and the sea. */
  pools(scene, bio) {
    const sky = SKIES[this.w.def.sky]; if (sky.lights >= 1) {
      const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"), q = g.createRadialGradient(32, 32, 1, 32, 32, 31); q.addColorStop(0, "rgba(255,255,255,.85)"); q.addColorStop(0.35, "rgba(255,255,255,.35)"); q.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = q; g.fillRect(0, 0, 64, 64); const map = new THREE.CanvasTexture(c), geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-PI / 2);
      const items = []; for (const o of this.w.props) { const r = o.type === "lamp" ? 13 : o.type === "lantern" ? 5 : o.type === "kiosk" || o.type === "shop" ? 12 : o.type === "fuel" ? 17 : 0; if (!r) continue; const f = o.type === "shop" ? 7 : o.type === "kiosk" ? 2 : 0, l = o.type === "lamp" ? 1.7 : 0, x = o.x + o.sin * f - o.cos * l, z = o.z + o.cos * f + o.sin * l, it = { x, z, m: mtx(x, heightAt(this.w, x, z) + 0.16, z, 0, r, 1), tint: C(o.type === "lantern" ? 0xff9a4a : 0xffc98a).multiplyScalar(0.5) }; if (o.type === "lamp") this.of.set("pool" + o.id, it); items.push(it); }
      if (items.length) this.herds.push(new Herd(scene, [[geo, new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false })]], items, { far: 420, shadow: false, receive: false }));
    }
    if (bio.sea !== undefined) { const m = new THREE.MeshStandardMaterial({ color: sky.night ? 0x0a2030 : 0x1f7f92, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.86 }), t = this.time; m.onBeforeCompile = (s) => { s.uniforms.time = t; s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = position.xz;"); s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vP; uniform float time;").replace("#include <normal_fragment_maps>", "vec3 wv = vec3(sin(vP.x * 0.9 + time * 1.3) + sin(vP.y * 0.63 - time) + sin((vP.x + vP.y) * 0.21 + time * 0.7) * 1.5, 0.0, cos(vP.y * 0.8 + time * 1.1) + sin(vP.x * 0.47 - vP.y * 0.3 + time * 0.9) * 1.4) * 0.035; normal = normalize(normal + (viewMatrix * vec4(wv, 0.0)).xyz);"); }; const q = new THREE.PlaneGeometry(9000, 9000); q.rotateX(-PI / 2); const sea = new THREE.Mesh(q, m); sea.position.y = bio.sea; scene.add(sea); this.sea = sea; }
  }
  /** Shape and colour of one thing, for the moment it flies. */
  lookOf(o) { return { geo: this.shapes[o.type], tint: this.of.get(o.id)?.tint }; }
  /** The start arch. */
  gate(scene) {
    const { road, hw } = this.w, i = road.start, k = new Kit(), W = hw + 1.6; for (const s of [-1, 1]) { for (const z of [-0.35, 0.35]) k.cyl(0x2a2b2f, [s * W, 3, z], [0.05, 0.05, 6, 6]); for (let j = 0; j < 7; j++) k.box(0x2a2b2f, [s * W, 0.5 + j * 0.85, 0], [0.05, 0.05, 0.9], [j % 2 ? 0.8 : -0.8, 0, 0]); } k.box(0xd32f1e, [0, 6.1, 0], [W * 2 + 0.5, 1.25, 0.8]);
    const g = new THREE.Group(), m = new THREE.Mesh(k.done(), this.solid); m.castShadow = true; g.add(m); const c = document.createElement("canvas"); c.width = 1024; c.height = 128; const x = c.getContext("2d"); x.fillStyle = "#d32f1e"; x.fillRect(0, 0, 1024, 128); for (let q = 0; q < 16; q++) for (let j = 0; j < 2; j++) { x.fillStyle = (q + j) % 2 ? "#fff" : "#111"; x.fillRect(q < 4 ? q * 32 : 896 + (q - 4) * 32, j * 64, 32, 64); } x.fillStyle = "#fff"; x.font = '92px "Russo One", sans-serif'; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("ЖЕРСТЬ", 512, 70);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(W * 2 + 0.5, 1.2), new THREE.MeshLambertMaterial({ map: t })); b.position.set(0, 6.1, s * 0.42); if (s < 0) b.rotation.y = PI; g.add(b); } g.position.set(road.xs[i], road.h[i], road.zs[i]); g.rotation.y = Math.atan2(road.tx[i], road.tz[i]); scene.add(g); this.arch = g;
  }
  grass(scene, R) {
    const { bio } = this.w; if (!bio.tuft) return; const c = document.createElement("canvas"); c.width = 128; c.height = 64; const g = c.getContext("2d"); for (let i = 0; i < 46; i++) { const x = 8 + R() * 112, h = 24 + R() * 38, b = (R() - 0.5) * 22; g.strokeStyle = `hsl(0 0% ${48 + R() * 52}%)`; g.lineWidth = 1.6 + R() * 1.7; g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x, 64 - h * 0.6, x + b, 64 - h); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const p = new THREE.PlaneGeometry(1.35, 0.6); p.translate(0, 0.27, 0); const q = p.clone(); q.rotateY(PI / 2); const geo = THREE.mergeGeometries([p, q]), nn = geo.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, 0, 1, 0);
    const mat = sway(new THREE.MeshLambertMaterial({ map: t, alphaTest: 0.35, side: THREE.DoubleSide }), this.time); this.tufts = new THREE.InstancedMesh(geo, mat, 5200); this.tufts.frustumCulled = false; this.tufts.receiveShadow = true; this.tufts.count = 0; this.tufts.setColorAt(0, C(0xffffff)); scene.add(this.tufts); this.tuftAt = new THREE.Vector2(1e9, 0); this.tuftBase = C(bio.tuft);
  }
  growGrass(p, dir) {
    const step = 1.9, reach = 52, fx = p.x + dir.x * 30, fz = p.z + dir.z * 30; if (!this.tufts || !this.tufts.visible || Math.hypot(fx - this.tuftAt.x, fz - this.tuftAt.y) < 9) return; this.tuftAt.set(fx, fz); const a = this.tufts.instanceMatrix.array, col = this.tufts.instanceColor.array, { w } = this, hw = w.hw; let n = 0;
    const x0 = Math.floor((fx - reach) / step), z0 = Math.floor((fz - reach) / step), m = Math.ceil((reach * 2) / step);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const gx = x0 + i, gz = z0 + j, r1 = noise2(gx * 7.13 + 0.5, gz * 3.71 + 0.5, 1), r2 = noise2(gx * 2.77 + 0.5, gz * 9.31 + 0.5, 2), x = (gx + r1 * 0.8) * step, z = (gz + r2 * 0.8) * step; if ((x - fx) ** 2 + (z - fz) ** 2 > reach * reach || n >= 5200) continue; const ix = Math.round((x + HALF) / CELL), iz = Math.round((z + HALF) / CELL); if (ix < 1 || iz < 1 || ix > N - 2 || iz > N - 2) continue; const d = Math.abs(w.D[iz * N + ix]); if (d < hw + 2.2 || (d < hw + 5 && r1 > 0.1) || (w.bio.sparse && noise2(gx * 0.17, gz * 0.17, 8) < 0.25)) continue;
      const s = 0.75 + (r1 + 1) * 0.42, y = heightAt(w, x, z) - 0.05; if (w.bio.sea !== undefined && y < w.bio.sea + 1.4) continue; a.set(mtx(x, y, z, r2 * 3, s, s * (0.8 + (r2 + 1) * 0.35)), n * 16); const k = 0.72 + (r2 + 1) * 0.26; col[n * 3] = this.tuftBase.r * k * (1 + r1 * 0.18); col[n * 3 + 1] = this.tuftBase.g * k; col[n * 3 + 2] = this.tuftBase.b * k; n++; }
    this.tufts.count = n; this.tufts.instanceMatrix.needsUpdate = true; this.tufts.instanceColor.needsUpdate = true;
  }
  hide(id) { for (const k of [id, "pool" + id]) { const it = this.of.get(k); if (it) { it.gone = true; this.last = -1; } } }
  restore() { for (const h of this.herds) for (const i of h.items) i.gone = false; this.last = -1; }
  update(t, p, dir) { this.growGrass(p, dir); if (t - this.last < 0.16 && this.last >= 0) return; this.last = t; for (const h of this.herds) h.update(p, dir, this.k); }
}
/** A picture of a tree from the side, for the far ones. */
function snap(renderer, trunk, leaves, map, K) {
  const w = K.h * 0.85, h = K.h * 1.04, rt = new THREE.WebGLRenderTarget(160, 192, { colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), s = new THREE.Scene(), cam = new THREE.OrthographicCamera(-w / 2, w / 2, h, 0, 0.1, 100); cam.position.z = 50;
  s.add(new THREE.Mesh(leaves, new THREE.MeshBasicMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true })), new THREE.Mesh(trunk, new THREE.MeshBasicMaterial({ vertexColors: true }))); const tm = renderer.toneMapping, c = new THREE.Color(), al = renderer.getClearAlpha(); renderer.getClearColor(c); renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0x808080, 0); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(s, cam); renderer.setRenderTarget(null); renderer.setClearColor(c, al); renderer.toneMapping = tm; return { map: rt.texture, rt, w, h };
}
export { C, mtx, SKIES, PROPS, Kit, SHAPES };
