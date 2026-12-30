// The shared room: who is here, where they walk, what they do, and voice between them.
// Everything goes through one Supabase Realtime topic that only group members get.
// Movement is sent when it changes (not every frame): others continue it on their own.
import { RealtimeClient } from "./vendor/realtime.min.js";
import { audio, duck, voiceOut, session, micMode, revive, ANDROID } from "./sound.js";

export class Room {
  /** on: { join(sid, info), leave(sid), look(sid, info), msg(event, payload), status(ok) } */
  constructor(url, key, topic, on) {
    this.sid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    this.on = on; this.here = new Map();
    this.topic = topic; this.client = new RealtimeClient(`${url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: key } });
    this.ch = this.client.channel(topic, { config: { broadcast: { self: false }, presence: { key: this.sid } } });
    this.ch.on("presence", { event: "sync" }, () => this.sync());
    for (const e of ["mv", "em", "say", "rtc", "round"]) this.ch.on("broadcast", { event: e }, ({ payload }) => { if (payload) on.msg(e, payload); });
  }
  join(info) {
    this.info = info;
    this.ch.subscribe(async (s) => { this.ok = s === "SUBSCRIBED"; this.on.status(this.ok); if (this.ok) await this.ch.track(this.info); });
  }
  /** Calls cb whenever the server says that something changed on another topic (a game table). */
  watch(topic, cb) { this.client.channel(topic).on("broadcast", { event: "changed" }, cb).subscribe((s) => { if (s === "SUBSCRIBED") cb(); }); }
  /** The voice relay has its own topic: only the people who need it join, so nobody else gets the packets. */
  relay(cb) { if (!this.vox) { this.vox = this.client.channel(`${this.topic}-v`, { config: { broadcast: { self: false } } }); this.vox.on("broadcast", { event: "v" }, ({ payload }) => { if (payload) cb(payload); }).subscribe((s) => { this.voxOk = s === "SUBSCRIBED"; }); } }
  sendVoice(b) { if (this.voxOk) this.vox.send({ type: "broadcast", event: "v", payload: { i: this.sid, b } }); }
  update(patch) { Object.assign(this.info, patch); if (this.ok) this.ch.track(this.info); }
  send(event, payload) { if (this.ok) this.ch.send({ type: "broadcast", event, payload: { i: this.sid, ...payload } }); }
  sync() {
    const st = this.ch.presenceState(), seen = new Set();
    for (const [sid, metas] of Object.entries(st)) {
      if (sid === this.sid) continue;
      const info = metas.at(-1); seen.add(sid);
      if (!this.here.has(sid)) { this.here.set(sid, info); this.on.join(sid, info); } else { this.here.set(sid, info); this.on.look(sid, info); }
    }
    for (const sid of [...this.here.keys()]) if (!seen.has(sid)) { this.here.delete(sid); this.on.leave(sid); }
  }
  leave() { try { this.ch.untrack(); this.client.disconnect(); } catch { /* closing anyway */ } }
}

const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }] };
const MAX_LISTENERS = 10, DIRECT_WAIT = 5000; // ms to wait for a direct connection
const HEAR_FULL = 2.5, HEAR_END = 13, HEAR_MIN = 0.35; // metres; nobody in the room is quieter than HEAR_MIN

/**
 * Voice: whoever turns the microphone on opens a one-way connection to every other player.
 * Two people talking are two separate connections, so there is never a clash of offers.
 * Where the networks don't let two phones connect directly, the voice goes through the room's
 * Realtime channel in small packets: half a second late, but it arrives.
 */
export class Voice {
  constructor(room, onLevel) { this.room = room; this.onLevel = onLevel; this.out = new Map(); this.in = new Map(); this.stream = null; }
  static get supported() { return !!(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection); }
  async start() {
    micMode(true);
    // Android's own echo canceller switches the whole phone to call mode, and the game goes quiet or into the earpiece.
    // So it stays off there and update() keeps the others' voices from going back. On iPhones it is the other way round: off means earpiece.
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !ANDROID, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { micMode(false); throw e; }
    const ctx = audio(), track = this.stream.getAudioTracks()[0];
    track.onended = () => { this.stop(); this.onEnded?.(); };
    this.sent = this.stream; this.heard = false;
    if (ctx) {
      this.src = ctx.createMediaStreamSource(this.stream); this.meter = this.analyser(this.src); this.tap = this.src;
      if (ANDROID) { const d = ctx.createMediaStreamDestination(); this.gate = ctx.createGain(); this.src.connect(this.gate).connect(d); this.tap = this.gate; this.sent = d.stream; }
    }
    revive();
    for (const sid of this.room.here.keys()) this.call(sid);
    this.timer = setInterval(() => this.check(), 1000);
    clearTimeout(this.quiet); this.quiet = setTimeout(() => { if (this.stream && ctx?.state === "running" && !this.heard) this.onSilent?.(); }, 5000);
  }
  stop() {
    clearInterval(this.timer); clearTimeout(this.quiet);
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.stream = this.sent = null; this.meter = null;
    for (const n of [this.src, this.gate, this.low, this.coder]) try { n?.disconnect(); } catch { /* already gone */ }
    this.src = this.gate = this.tap = this.low = this.coder = this.coding = null;
    for (const [sid, c] of this.out) { c.pc.close(); this.room.send("rtc", { to: sid, k: "bye" }); }
    this.out.clear(); micMode(false); revive();
  }
  analyser(src) { if (!src) return null; const a = audio().createAnalyser(); a.fftSize = 256; src.connect(a); return { a, buf: new Uint8Array(a.fftSize) }; }
  level(m) { if (!m) return 0; m.a.getByteTimeDomainData(m.buf); let s = 0; for (const v of m.buf) s += (v - 128) ** 2; return Math.min(1, Math.sqrt(s / m.buf.length) / 22); }

  async call(sid) {
    if (!this.stream || this.out.has(sid) || this.out.size >= MAX_LISTENERS) return;
    const pc = new RTCPeerConnection(ICE), c = { pc, wait: [], at: performance.now(), relay: false };
    this.out.set(sid, c);
    this.sent.getAudioTracks().forEach((t) => pc.addTrack(t, this.sent));
    pc.onicecandidate = (e) => { if (e.candidate) this.room.send("rtc", { to: sid, k: "ice", side: "talk", c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === "connected") { if (c.relay) { c.relay = false; this.room.send("rtc", { to: sid, k: "direct" }); } }
      else if (s === "disconnected") c.at = performance.now();
      else if (s === "failed") { c.at = -1e9; this.check(); pc.close(); }
    };
    try { await pc.setLocalDescription(await pc.createOffer()); this.room.send("rtc", { to: sid, k: "offer", sdp: pc.localDescription.sdp }); } catch (e) { console.error("voice offer", e); c.at = -1e9; }
  }
  /** Every second while the microphone is on: whoever has no direct connection gets the relay. */
  check() {
    if (!this.stream) return;
    for (const [sid, c] of this.out) if (!c.relay && c.pc.connectionState !== "connected" && performance.now() - c.at > DIRECT_WAIT) { c.relay = true; this.room.relay((p) => this.packet(p)); this.room.send("rtc", { to: sid, k: "relay" }); this.code(); }
  }
  /** Starts cutting the microphone into packets (see mic-worklet.js). They are sent only while someone needs them and I am talking. */
  async code() {
    const ctx = audio(); if (this.coding || !ctx?.audioWorklet || !this.tap) return; this.coding = true;
    try {
      await (this.worklet ??= ctx.audioWorklet.addModule(new URL("./mic-worklet.js", import.meta.url))); if (!this.tap) return;
      this.low = ctx.createBiquadFilter(); this.low.type = "lowpass"; this.low.frequency.value = 7000;
      this.coder = new AudioWorkletNode(ctx, "mic", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
      let tail = 0;
      this.coder.port.onmessage = ({ data }) => {
        tail = data.rms > 0.006 ? 2 : tail - 1; // two more packets after the voice ends
        if (tail >= 0 && [...this.out.values()].some((c) => c.relay)) this.room.sendVoice(btoa(String.fromCharCode(...data.b)));
      };
      this.tap.connect(this.low).connect(this.coder);
    } catch (e) { console.error("voice relay", e); this.worklet = null; this.coding = null; }
  }
  drop(sid) { this.out.get(sid)?.pc.close(); this.out.delete(sid); }
  hangup(sid) { const c = this.in.get(sid); if (c) { c.pc?.close(); c.el?.remove(); try { c.src?.disconnect(); c.pan?.disconnect(); } catch { /* already gone */ } this.in.delete(sid); } }
  gone(sid) { this.drop(sid); this.hangup(sid); }

  async signal(p) {
    if (p.to !== this.room.sid) return;
    const from = p.i;
    try {
      if (p.k === "offer") {
        this.hangup(from);
        const pc = new RTCPeerConnection(ICE), c = { pc, wait: [] }; this.in.set(from, c);
        pc.onicecandidate = (e) => { if (e.candidate) this.room.send("rtc", { to: from, k: "ice", side: "hear", c: e.candidate.toJSON() }); };
        pc.ontrack = (e) => { c.stream = e.streams[0] ?? new MediaStream([e.track]); this.wire(c); };
        await pc.setRemoteDescription({ type: "offer", sdp: p.sdp });
        for (const x of c.wait.splice(0)) await pc.addIceCandidate(x);
        await pc.setLocalDescription(await pc.createAnswer());
        this.room.send("rtc", { to: from, k: "answer", sdp: pc.localDescription.sdp });
      } else if (p.k === "answer") {
        const c = this.out.get(from); if (!c || c.pc.signalingState === "closed") return;
        await c.pc.setRemoteDescription({ type: "answer", sdp: p.sdp });
        for (const x of c.wait.splice(0)) await c.pc.addIceCandidate(x);
      } else if (p.k === "ice") {
        const c = (p.side === "talk" ? this.in : this.out).get(from); if (!c?.pc || c.pc.signalingState === "closed") return;
        if (c.pc.remoteDescription) await c.pc.addIceCandidate(p.c); else c.wait.push(p.c);
      } else if (p.k === "relay") {
        if (!this.in.has(from)) this.in.set(from, { wait: [] });
        this.in.get(from).relay = true; this.room.relay((v) => this.packet(v));
      } else if (p.k === "direct") { const c = this.in.get(from); if (c) c.relay = false; }
      else if (p.k === "bye") this.hangup(from);
    } catch (e) { console.error("voice", p.k, e); }
  }
  /** Connects a speaker to the loudspeaker. Before the first tap there is no sound yet, so update() tries again later. */
  wire(c) {
    const ctx = audio(); if (!ctx) return;
    if (!c.gain) {
      c.mix = ctx.createGain(); c.meter = this.analyser(c.mix); c.gain = ctx.createGain(); c.gain.gain.value = 0;
      c.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      c.mix.connect(c.gain).connect(c.pan).connect(voiceOut()); if (!this.stream) session("playback");
    }
    if (c.stream && !c.src) {
      // Chrome only decodes a remote stream that is also attached to an element.
      c.el = document.createElement("audio"); c.el.srcObject = c.stream; c.el.autoplay = true; c.el.playsInline = true; c.el.muted = true; document.body.append(c.el); c.el.play?.().catch(() => {});
      c.src = ctx.createMediaStreamSource(c.stream); c.src.connect(c.mix);
    }
  }
  /** A packet of the relay: decoded and put right after the previous one. */
  packet(p) {
    const c = this.in.get(p.i), ctx = audio(); if (!c?.relay || !ctx || ctx.state !== "running" || typeof p.b !== "string" || p.b.length > 8000) return;
    this.wire(c); let pcm; try { pcm = decode(Uint8Array.from(atob(p.b), (x) => x.charCodeAt(0))); } catch { return; }
    const t = ctx.currentTime; if (!(c.next > t + 0.02)) c.next = t + 0.2; if (c.next > t + 1.5) return;
    const buf = ctx.createBuffer(1, pcm.length, 16000), s = ctx.createBufferSource(); buf.copyToChannel(pcm, 0); s.buffer = buf; s.connect(c.mix); s.start(c.next); c.next += buf.duration;
  }
  /** place(sid) → { dist, side } of a speaker: the closer, the louder; side −1…1 is left…right. */
  update(place) {
    let others = 0;
    for (const [sid, c] of this.in) {
      this.wire(c); const w = place(sid); if (!w || !c.gain) continue;
      const v = HEAR_MIN + (1 - HEAR_MIN) * Math.max(0, Math.min(1, (HEAR_END - w.dist) / (HEAR_END - HEAR_FULL))) ** 1.7, t = audio().currentTime;
      c.gain.gain.setTargetAtTime(v * 1.6, t, 0.08); if (c.pan.pan) c.pan.pan.setTargetAtTime(w.side * 0.7, t, 0.08);
      const l = this.level(c.meter); if (l > 0.08) { this.onLevel(sid, l); others = Math.max(others, l * v); }
    }
    const now = performance.now(); if (others) this.lastLoud = now;
    if (this.stream) {
      const l = this.level(this.meter); if (!this.heard && this.meter) { const f = new Float32Array(256); this.meter.a.getFloatTimeDomainData(f); this.heard = f.some((x) => Math.abs(x) > 1e-6); } if (l > 0.08) this.onLevel(null, l);
      // While others speak from my loudspeaker, my microphone lets through only a voice that is clearly nearer than them.
      if (this.gate) { if (l > 0.45) this.near = now; this.gate.gain.setTargetAtTime(now - (this.lastLoud ?? -1e9) < 350 && now - (this.near ?? -1e9) > 500 ? 0.06 : 1, audio().currentTime, 0.03); }
    }
    const q = now - (this.lastLoud ?? -1e9) < 1500; if (q !== this.ducked) { this.ducked = q; duck(q); }
  }
}

const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];
/** The other half of mic-worklet.js: packet → samples −1…1. */
export function decode(b) {
  let pred = ((b[0] | (b[1] << 8)) << 16) >> 16, idx = Math.min(88, b[2]); const n = (b.length - 3) * 2, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const code = (b[3 + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15, step = STEP[idx];
    let d = step >> 3; if (code & 4) d += step; if (code & 2) d += step >> 1; if (code & 1) d += step >> 2;
    pred = Math.max(-32768, Math.min(32767, pred + (code & 8 ? -d : d))); idx = Math.max(0, Math.min(88, idx + MOVE[code & 7])); out[i] = pred / 32768;
  }
  return out;
}
