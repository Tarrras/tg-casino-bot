// Turns the microphone into small packets for the relay (see Voice in net.js): 16 kHz, 4 bits a sample (IMA ADPCM), 0.32 s each.
// Every packet starts with the coder's state, so a lost one does no harm to the next.
const RATE = 16000, SIZE = 5120;
const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.pos = 0; this.last = 0; this.pred = 0; this.idx = 0; this.reset(); }
  reset() { this.n = 0; this.sum = 0; this.out = new Uint8Array(3 + SIZE / 2); this.out[0] = this.pred & 255; this.out[1] = (this.pred >> 8) & 255; this.out[2] = this.idx; }
  push(v) {
    const s = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    let d = s - this.pred, code = 0, step = STEP[this.idx], diff = step >> 3;
    if (d < 0) { code = 8; d = -d; }
    if (d >= step) { code |= 4; d -= step; diff += step; } step >>= 1;
    if (d >= step) { code |= 2; d -= step; diff += step; } step >>= 1;
    if (d >= step) { code |= 1; diff += step; }
    this.pred = Math.max(-32768, Math.min(32767, this.pred + (code & 8 ? -diff : diff)));
    this.idx = Math.max(0, Math.min(88, this.idx + MOVE[code & 7]));
    this.out[3 + (this.n >> 1)] |= this.n & 1 ? code << 4 : code;
    this.sum += v * v;
    if (++this.n === SIZE) { this.port.postMessage({ b: this.out, rms: Math.sqrt(this.sum / SIZE) }); this.reset(); }
  }
  process([input]) {
    const x = input[0]; if (!x) return true;
    const step = sampleRate / RATE; // samples of the phone per one of ours
    while (this.pos < x.length) { const i = Math.floor(this.pos), a = i ? x[i - 1] : this.last, f = this.pos - i; this.push(a + (x[i] - a) * f); this.pos += step; }
    this.pos -= x.length; this.last = x[x.length - 1];
    return true;
  }
}
registerProcessor("mic", Mic);
