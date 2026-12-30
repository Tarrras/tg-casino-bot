// The shared room: who is here, where they walk, what they do, and voice between them.
// Everything goes through one Supabase Realtime topic that only group members get.
// Movement is sent when it changes (not every frame): others continue it on their own.
import { RealtimeClient } from "./vendor/realtime.min.js";
import { audio, duck } from "./sound.js";

export class Room {
  /** on: { join(sid, info), leave(sid), look(sid, info), msg(event, payload), status(ok) } */
  constructor(url, key, topic, on) {
    this.sid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    this.on = on; this.here = new Map();
    this.client = new RealtimeClient(`${url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: key } });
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
const MAX_LISTENERS = 10;
const HEAR_FULL = 2.5, HEAR_END = 13; // metres

/**
 * Voice: whoever turns the microphone on opens a one-way connection to every other player.
 * Two people talking are two separate connections, so there is never a clash of offers.
 */
export class Voice {
  constructor(room, onLevel) { this.room = room; this.onLevel = onLevel; this.out = new Map(); this.in = new Map(); this.stream = null; }
  static get supported() { return !!(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection); }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.stream.getAudioTracks()[0].onended = () => { this.stop(); this.onEnded?.(); };
    this.meter = this.analyser(audio()?.createMediaStreamSource(this.stream));
    for (const sid of this.room.here.keys()) this.call(sid);
  }
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.meter = null;
    for (const [sid, c] of this.out) { c.pc.close(); this.room.send("rtc", { to: sid, k: "bye" }); }
    this.out.clear();
  }
  analyser(src) { if (!src) return null; const a = audio().createAnalyser(); a.fftSize = 256; src.connect(a); return { a, buf: new Uint8Array(a.fftSize) }; }
  level(m) { if (!m) return 0; m.a.getByteTimeDomainData(m.buf); let s = 0; for (const v of m.buf) s += (v - 128) ** 2; return Math.min(1, Math.sqrt(s / m.buf.length) / 22); }

  async call(sid) {
    if (!this.stream || this.out.has(sid) || this.out.size >= MAX_LISTENERS) return;
    const pc = new RTCPeerConnection(ICE), c = { pc, wait: [] };
    this.out.set(sid, c);
    this.stream.getAudioTracks().forEach((t) => pc.addTrack(t, this.stream));
    pc.onicecandidate = (e) => { if (e.candidate) this.room.send("rtc", { to: sid, k: "ice", side: "talk", c: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") { this.onFail?.(sid); this.drop(sid); } };
    try { await pc.setLocalDescription(await pc.createOffer()); this.room.send("rtc", { to: sid, k: "offer", sdp: pc.localDescription.sdp }); } catch (e) { console.error("voice offer", e); this.drop(sid); }
  }
  drop(sid) { this.out.get(sid)?.pc.close(); this.out.delete(sid); }
  hangup(sid) { const c = this.in.get(sid); if (c) { c.pc.close(); c.el?.remove(); try { c.src?.disconnect(); c.pan?.disconnect(); } catch { /* already gone */ } this.in.delete(sid); } }
  gone(sid) { this.drop(sid); this.hangup(sid); }

  async signal(p) {
    if (p.to !== this.room.sid) return;
    const from = p.i;
    try {
      if (p.k === "offer") {
        this.hangup(from);
        const pc = new RTCPeerConnection(ICE), c = { pc, wait: [], gain: null }; this.in.set(from, c);
        pc.onicecandidate = (e) => { if (e.candidate) this.room.send("rtc", { to: from, k: "ice", side: "hear", c: e.candidate.toJSON() }); };
        pc.ontrack = (e) => this.play(c, e.streams[0] ?? new MediaStream([e.track]));
        await pc.setRemoteDescription({ type: "offer", sdp: p.sdp });
        for (const x of c.wait.splice(0)) await pc.addIceCandidate(x);
        await pc.setLocalDescription(await pc.createAnswer());
        this.room.send("rtc", { to: from, k: "answer", sdp: pc.localDescription.sdp });
      } else if (p.k === "answer") {
        const c = this.out.get(from); if (!c) return;
        await c.pc.setRemoteDescription({ type: "answer", sdp: p.sdp });
        for (const x of c.wait.splice(0)) await c.pc.addIceCandidate(x);
      } else if (p.k === "ice") {
        const c = (p.side === "talk" ? this.in : this.out).get(from); if (!c) return;
        if (c.pc.remoteDescription) await c.pc.addIceCandidate(p.c); else c.wait.push(p.c);
      } else if (p.k === "bye") this.hangup(from);
    } catch (e) { console.error("voice", p.k, e); }
  }
  play(c, stream) {
    const ctx = audio();
    // Chrome only decodes a remote stream that is also attached to an element.
    c.el = document.createElement("audio"); c.el.srcObject = stream; c.el.autoplay = true; c.el.playsInline = true; c.el.muted = true; document.body.append(c.el); c.el.play?.().catch(() => {});
    if (!ctx) { c.el.muted = false; return; }
    c.src = ctx.createMediaStreamSource(stream); c.meter = this.analyser(c.src);
    c.gain = ctx.createGain(); c.gain.gain.value = 0;
    c.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    c.src.connect(c.gain).connect(c.pan).connect(ctx.destination);
  }
  /** place(sid) → { dist, side } of a speaker: the closer, the louder; side −1…1 is left…right. */
  update(place) {
    let loud = false;
    for (const [sid, c] of this.in) {
      const w = place(sid); if (!w || !c.gain) continue;
      const v = Math.max(0, Math.min(1, (HEAR_END - w.dist) / (HEAR_END - HEAR_FULL))) ** 1.7, t = audio().currentTime;
      c.gain.gain.setTargetAtTime(v * 1.3, t, 0.08); if (c.pan.pan) c.pan.pan.setTargetAtTime(w.side * 0.7, t, 0.08);
      const l = this.level(c.meter); if (l > 0.08) { this.onLevel(sid, l); if (v > 0.1) loud = true; }
    }
    if (this.stream) { const l = this.level(this.meter); if (l > 0.08) { this.onLevel(null, l); loud = true; } }
    if (loud) this.lastLoud = performance.now();
    const q = performance.now() - (this.lastLoud ?? -1e9) < 1500; if (q !== this.ducked) { this.ducked = q; duck(q); }
  }
}
