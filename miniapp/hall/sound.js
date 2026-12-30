// All sounds are made on the spot with Web Audio: no files to load.
let ctx = null, master, music, fx, on = true, noise, voices, loud, limit, mic = false, talk = false;
const UA = navigator.userAgent;
export const IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), ANDROID = /Android/.test(UA);

export function audio() { return ctx; }

/** Call from a tap: phones only let sound start then. tune: "jazz" for the hall, "polka" for the races. */
export function unlock(tune = "jazz") {
  if (ctx) { wake(); return ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  // Other people's voices go past the sound button, through a limiter that evens out loud and quiet phones.
  voices = ctx.createDynamicsCompressor(); voices.threshold.value = -20; voices.ratio.value = 5; voices.attack.value = 0.004; voices.connect(ctx.destination);
  loud = ctx.createGain(); limit = ctx.createDynamicsCompressor(); limit.threshold.value = -6; limit.ratio.value = 12; master.connect(loud).connect(ctx.destination);
  // A call, the microphone or a locked screen can stop the sound of the page. Start it again at once, or on the next touch.
  ctx.onstatechange = wake; document.addEventListener("visibilitychange", wake); for (const e of ["pointerdown", "touchend", "click"]) addEventListener(e, wake, { capture: true, passive: true });
  music = ctx.createGain(); music.gain.value = 0.16;
  fx = ctx.createGain(); fx.gain.value = 0.5;
  const room = ctx.createConvolver(), len = ctx.sampleRate * 1.6, imp = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = imp.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
  room.buffer = imp; const wet = ctx.createGain(); wet.gain.value = 0.16;
  music.connect(master); fx.connect(master); music.connect(room); fx.connect(room); room.connect(wet); wet.connect(master);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  master.gain.value = on ? 1 : 0;
  if (ctx.state !== "running") ctx.resume();
  tune === "polka" ? polka() : band();
  return ctx;
}
export function setSound(v) { on = v; if (ctx) master.gain.setTargetAtTime(v ? 1 : 0, ctx.currentTime, 0.05); }
export const soundOn = () => on;
function wake() { if (ctx && ctx.state !== "running" && ctx.state !== "closed" && !document.hidden) ctx.resume().catch(() => {}); }
/** Quieter band while other people talk. My own voice doesn't count: the microphone hears the band too and would keep it down for ever. */
export function duck(v) { talk = v; levels(); }
function levels() { if (ctx) music.gain.setTargetAtTime(talk ? 0.06 : mic && ANDROID ? 0.11 : 0.16, ctx.currentTime, 0.3); }
export const voiceOut = () => voices;

/** iPhone: tells the system what the sound is for. Without it voices are silent while the ring switch is off. */
export function session(type) { try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch { /* old phone */ } }
/** Call with true just before the microphone opens and with false after it is closed. */
export function micMode(v) {
  mic = v; session(v ? "play-and-record" : "playback"); if (!ctx) return; levels();
  // iPhones play the page at about half the volume while they record: give the lost part back.
  loud.disconnect(); if (v && IOS) { loud.gain.value = 1.8; loud.connect(limit).connect(ctx.destination); } else { loud.gain.value = 1; loud.connect(ctx.destination); }
}
/** Once the microphone is open: iPhones may leave the sound stopped, or "running" with a clock that stands still. */
export async function revive() {
  if (!ctx) return; wake(); await sleep(250); const t = ctx.currentTime; await sleep(350);
  if (ctx.currentTime === t) { await Promise.race([ctx.suspend().catch(() => {}), sleep(500)]); await Promise.race([ctx.resume().catch(() => {}), sleep(500)]); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tone(f, at, dur, { type = "sine", vol = 0.3, out = fx, to = null, attack = 0.005 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, at); if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + attack); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(out); o.start(at); o.stop(at + dur + 0.02);
}
function hiss(at, dur, { vol = 0.2, freq = 5000, q = 0.8, type = "bandpass", out = fx } = {}) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g).connect(out); s.start(at, Math.random() * 0.8); s.stop(at + dur + 0.02);
}

/** play("coin"), optionally quieter when it happens across the room. */
export function play(name, vol = 1) {
  if (!ctx || !on || ctx.state !== "running" || vol < 0.03) return;
  const t = ctx.currentTime + 0.01, v = vol;
  if (name === "tap") tone(880, t, 0.06, { vol: 0.12 * v, type: "triangle" });
  else if (name === "step") hiss(t, 0.06, { vol: 0.05 * v, freq: 420, q: 0.7 });
  else if (name === "lever") { hiss(t, 0.12, { vol: 0.25 * v, freq: 900 }); tone(140, t + 0.05, 0.18, { vol: 0.3 * v, type: "square", to: 70 }); }
  else if (name === "reel") { tone(320, t, 0.07, { vol: 0.35 * v, type: "square", to: 160 }); hiss(t, 0.05, { vol: 0.2 * v, freq: 2400 }); }
  else if (name === "tick") hiss(t, 0.02, { vol: 0.12 * v, freq: 3800, q: 2 });
  else if (name === "card") hiss(t, 0.12, { vol: 0.2 * v, freq: 3200, q: 0.6 });
  else if (name === "chip") { tone(2100, t, 0.06, { vol: 0.12 * v }); tone(2900, t + 0.04, 0.07, { vol: 0.1 * v }); }
  else if (name === "coin") for (let i = 0; i < 7; i++) { const at = t + i * 0.055 + Math.random() * 0.02; tone(1600 + Math.random() * 1500, at, 0.12, { vol: 0.09 * v }); }
  else if (name === "win") [523, 659, 784, 1047].forEach((f, i) => { tone(f, t + i * 0.09, 0.35, { vol: 0.2 * v, type: "triangle" }); tone(f * 2, t + i * 0.09, 0.25, { vol: 0.06 * v }); });
  else if (name === "jackpot") { for (let r = 0; r < 3; r++) [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f * 2 ** (r / 6), t + r * 0.5 + i * 0.08, 0.4, { vol: 0.18 * v, type: i % 2 ? "triangle" : "sawtooth" })); for (let i = 0; i < 40; i++) tone(1500 + Math.random() * 2000, t + i * 0.05, 0.12, { vol: 0.06 * v }); }
  else if (name === "lose") { tone(330, t, 0.22, { vol: 0.14 * v, type: "triangle", to: 260 }); tone(247, t + 0.18, 0.35, { vol: 0.14 * v, type: "triangle", to: 170 }); }
  else if (name === "pop") tone(420, t, 0.12, { vol: 0.2 * v, to: 900 });
  else if (name === "door") { tone(784, t, 0.5, { vol: 0.12 * v }); tone(988, t + 0.14, 0.6, { vol: 0.12 * v }); }
  else if (name === "beer") { hiss(t, 0.5, { vol: 0.12 * v, freq: 1800 }); tone(1244, t + 0.45, 0.4, { vol: 0.12 * v }); }
  else if (name === "takeoff") { tone(90, t, 1.6, { vol: 0.2 * v, type: "sawtooth", to: 260, attack: 0.3 }); hiss(t, 1.6, { vol: 0.12 * v, freq: 700 }); }
  else if (name === "hoof") { hiss(t, 0.07, { vol: 0.16 * v, freq: 170 + Math.random() * 120, q: 0.9 }); tone(74, t, 0.07, { vol: 0.12 * v, to: 46 }); }
  else if (name === "oink") for (let i = 0; i < (Math.random() < 0.4 ? 1 : 2); i++) { const at = t + i * 0.19, f = 150 + Math.random() * 60; tone(f, at, 0.15, { vol: 0.13 * v, type: "sawtooth", to: f * 1.7, attack: 0.02 }); hiss(at, 0.15, { vol: 0.2 * v, freq: 850, q: 3 }); }
  else if (name === "squeal") { tone(620, t, 0.42, { vol: 0.1 * v, type: "sawtooth", to: 1250, attack: 0.03 }); hiss(t, 0.35, { vol: 0.12 * v, freq: 2300, q: 4 }); }
  else if (name === "hic") { tone(330, t, 0.08, { vol: 0.16 * v, type: "triangle", to: 720 }); }
  else if (name === "beep") tone(660, t, 0.13, { vol: 0.16 * v, type: "square" });
  else if (name === "horn") [392, 494, 587].forEach((f) => { tone(f, t, 0.75, { vol: 0.12 * v, type: "sawtooth", attack: 0.02 }); });
  else if (name === "bell") for (let i = 0; i < 6; i++) { tone(1568, t + i * 0.13, 0.4, { vol: 0.09 * v }); tone(2349, t + i * 0.13, 0.25, { vol: 0.04 * v }); }
  else if (name === "gone") { hiss(t, 0.9, { vol: 0.35 * v, freq: 500, q: 0.4 }); tone(420, t, 0.8, { vol: 0.16 * v, type: "sawtooth", to: 60 }); }
}

// ---- a lounge trio that plays for ever: bass, soft keys, brushes ----
const CHORDS = [[38, [60, 65, 69, 72]], [43, [59, 65, 69, 74]], [36, [59, 64, 67, 74]], [45, [61, 64, 67, 73]]]; // Dm7 G7 Cmaj7 A7
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
function band() {
  const beat = 60 / 92; let n = 0, next = ctx.currentTime + 0.3;
  const loop = () => {
    if (document.hidden) { next = Math.max(next, ctx.currentTime + 0.2); return; }
    if (next < ctx.currentTime) next = ctx.currentTime + 0.1;
    while (next < ctx.currentTime + 0.5) {
      const bar = Math.floor(n / 4) % 4, b = n % 4, [root, notes] = CHORDS[bar], at = next;
      const walk = [0, 4, 7, bar % 2 ? 11 : 9][b];
      tone(hz(root + (b === 2 ? 7 : walk > 8 ? 9 : walk === 4 ? 3 + (bar === 2 ? 1 : 0) : walk)), at, beat * 0.95, { vol: 0.5, type: "triangle", out: music });
      hiss(at, 0.09, { vol: 0.1, freq: 7500, out: music }); if (b % 2) { hiss(at, 0.16, { vol: 0.16, freq: 5200, out: music }); hiss(at + beat * 0.66, 0.07, { vol: 0.07, freq: 7500, out: music }); }
      if (b === 0 || (b === 2 && Math.random() < 0.6)) for (const m of notes) tone(hz(m), at + (b ? beat * 0.66 : 0), beat * (b ? 1.1 : 1.9), { vol: 0.1, type: "sine", out: music, attack: 0.02 });
      if (Math.random() < 0.42) { const m = notes[(Math.random() * 4) | 0] + 12; tone(hz(m), at + (Math.random() < 0.5 ? beat * 0.66 : 0), beat * 1.3, { vol: 0.13, type: "sine", out: music }); }
      n++; next += beat;
    }
  };
  setInterval(loop, 200);
}

// ---- the races: a village polka, and a crowd that gets louder ----
const POLKA = [[43, [59, 62, 67]], [43, [59, 62, 67]], [38, [57, 60, 66]], [43, [59, 62, 67]], [36, [60, 64, 67]], [43, [59, 62, 67]], [38, [57, 60, 66]], [43, [59, 62, 67]]]; // G G D7 G C G D7 G
const TUNE = [74, 71, 74, 79, 78, 76, 74, 71, 72, 74, 72, 69, 71, 74, 67, null, 76, 79, 76, 72, 74, 79, 74, 71, 69, 72, 78, 76, 79, null, 79, null];
function polka() {
  const beat = 60 / 132; let n = 0, next = ctx.currentTime + 0.3;
  setInterval(() => {
    if (document.hidden) { next = Math.max(next, ctx.currentTime + 0.2); return; }
    if (next < ctx.currentTime) next = ctx.currentTime + 0.1;
    while (next < ctx.currentTime + 0.5) {
      const [root, notes] = POLKA[Math.floor(n / 4) % 8], b = n % 4, at = next, m = TUNE[n % 32], verse = Math.floor(n / 32) % 4;
      if (b % 2 === 0) tone(hz(root - (b ? 5 : 0)), at, beat * 0.8, { vol: 0.5, type: "triangle", out: music });
      else { for (const k of notes) tone(hz(k), at, beat * 0.4, { vol: 0.07, type: "sawtooth", out: music, attack: 0.01 }); hiss(at, 0.06, { vol: 0.12, freq: 6500, out: music }); }
      if (m && verse !== 3) for (const d of [1, 1.006]) tone(hz(m) * d, at, beat * 0.85, { vol: 0.085, type: "square", out: music, attack: 0.02 }); // two reeds slightly apart, like an accordion
      n++; next += beat;
    }
  }, 200);
}
let roar = null;
/** The crowd: 0 is a murmur, 1 is the finish. */
export function crowd(level) {
  if (!ctx) return;
  if (!roar) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noise; s.loop = true; f.type = "bandpass"; f.frequency.value = 600; f.Q.value = 0.5; g.gain.value = 0;
    s.connect(f).connect(g).connect(fx); s.start(); roar = { f, g };
  }
  const t = ctx.currentTime; roar.g.gain.setTargetAtTime(0.03 + level * 0.34, t, 0.5); roar.f.frequency.setTargetAtTime(480 + level * 700 + Math.random() * 90, t, 0.4);
}
