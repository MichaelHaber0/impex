// Pure helpers of the call page (ADR-0176): voice activity detection, resampling, WAV, sentence splitting.
// No DOM here, so node:test runs the same file the browser loads.

export const RATE = 16000;
export const FRAME = 320; // 20 ms at 16 kHz

export function rms(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / (frame.length || 1));
}

/** Linear resampler that keeps its place between blocks. */
export class Resampler {
  constructor(inRate, outRate = RATE) { this.step = inRate / outRate; this.pos = 0; this.last = 0; }
  push(block) {
    if (this.step === 1) return block;
    const out = [];
    // pos counts input samples from the start of `block`; -1 is the sample kept from the previous block.
    while (this.pos < block.length) {
      const i = Math.floor(this.pos), f = this.pos - i;
      const a = i < 0 ? this.last : block[i];
      const b = i + 1 < block.length ? block[i + 1] : null;
      if (b === null) break;
      out.push(a + (b - a) * f);
      this.pos += this.step;
    }
    this.pos -= block.length;
    this.last = block[block.length - 1] ?? this.last;
    return Float32Array.from(out);
  }
}

/** 16-bit mono PCM WAV of float samples. */
export function encodeWav(samples, rate = RATE) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE"); text(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}

/**
 * Cuts speech out of a stream of 20 ms frames. Feed it frames with `push(frame, playing)`; it answers a list of
 * events: {type:"start", barge} when a person begins to talk (barge: while IMPEX was talking), {type:"end", samples}
 * when they stop, {type:"discard"} for a noise too short to be speech. While IMPEX talks (`playing`) the bar is higher
 * and the onset longer, so its own voice leaking into the microphone does not cut it off.
 */
export class Vad {
  constructor(o = {}) {
    this.minLevel = o.minLevel ?? 0.012;      // never below this RMS (about -38 dBFS)
    this.ratio = o.ratio ?? 3.5;              // speech is this many times the noise floor
    this.startFrames = o.startFrames ?? 6;    // 120 ms of voice, in the last 200 ms, starts an utterance
    this.bargeFrames = o.bargeFrames ?? 12;   // 240 ms of voice in the last 400 ms while IMPEX is talking (speech has gaps between syllables)
    this.bargeBoost = o.bargeBoost ?? 2.2;
    this.endFrames = o.endFrames ?? 30;       // 600 ms of quiet ends it
    this.minVoiced = o.minVoiced ?? 10;       // under 200 ms of voice is a cough
    this.maxFrames = o.maxFrames ?? 1000;     // 20 s
    this.preRoll = o.preRoll ?? 15;           // 300 ms kept from before the start was noticed
    this.floor = 0.004;
    this.calibrating = o.calibrate ?? 25;       // the first 500 ms only listen to the room
    this.ring = [];
    this.recent = [];
    this.run = 0;
    this.speaking = false;
    this.frames = [];
    this.voiced = 0;
    this.quiet = 0;
    this.barged = false;
  }
  reset() { this.ring = []; this.recent = []; this.run = 0; this.speaking = false; this.frames = []; this.voiced = 0; this.quiet = 0; this.barged = false; }
  threshold(playing) { return Math.max(this.minLevel, this.floor * this.ratio) * (playing ? this.bargeBoost : 1); }

  push(frame, playing = false) {
    const level = rms(frame);
    const loud = level > this.threshold(playing);
    const events = [];
    if (!this.speaking) {
      // The floor follows quiet room noise slowly and never rises on voice.
      if (this.calibrating > 0 && level < 0.06) { this.calibrating--; this.floor = Math.min(0.03, Math.max(0.002, this.floor * 0.8 + level * 0.2)); this.ring.push(frame); return events; }
      if (!loud) this.floor = Math.min(0.03, Math.max(0.002, this.floor * 0.97 + level * 0.03));
      this.ring.push(frame);
      if (this.ring.length > this.preRoll + this.bargeFrames) this.ring.shift();
      // Voice has gaps between syllables: count loud frames inside a short window, not an unbroken run.
      const window = playing ? 2 * this.bargeFrames : Math.ceil(this.startFrames * 5 / 3);
      this.recent.push(loud ? 1 : 0);
      if (this.recent.length > window) this.recent.shift();
      this.run = this.recent.reduce((a, b) => a + b, 0);
      if (this.run >= (playing ? this.bargeFrames : this.startFrames) && loud) {
        this.speaking = true; this.barged = playing; this.frames = this.ring.slice(-(this.preRoll + this.recent.length)); this.ring = []; this.recent = []; this.voiced = this.run; this.quiet = 0;
        events.push({ type: "start", barge: playing });
      }
      return events;
    }
    this.frames.push(frame);
    if (loud) { this.voiced++; this.quiet = 0; } else this.quiet++;
    if (this.quiet >= this.endFrames || this.frames.length >= this.maxFrames) {
      const keep = this.frames.length - Math.max(0, this.quiet - 10); // leave 200 ms of the quiet at the end
      const used = this.frames.slice(0, Math.max(1, keep));
      const enough = this.voiced >= this.minVoiced;
      const barge = this.barged;
      this.reset();
      if (!enough) { events.push({ type: "discard", barge }); return events; }
      const samples = new Float32Array(used.length * FRAME);
      used.forEach((f, i) => samples.set(f, i * FRAME));
      events.push({ type: "end", samples, barge });
    }
    return events;
  }
}

/**
 * Splits a reply into pieces to speak one after the other. The first piece is kept short so speech can start
 * early; pieces under 25 characters join the next one; a very long sentence breaks at a comma.
 */
export function splitSentences(text, first = 110, max = 220) {
  const clean = String(text).replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const raw = clean.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [clean];
  const pieces = [];
  for (const s of raw) {
    if (s.length <= max) { pieces.push(s); continue; }
    let rest = s;
    while (rest.length > max) {
      const cut = rest.lastIndexOf(",", max);
      const at = cut > 40 ? cut + 1 : rest.lastIndexOf(" ", max);
      pieces.push(rest.slice(0, at > 0 ? at : max).trim());
      rest = rest.slice(at > 0 ? at : max).trim();
    }
    if (rest) pieces.push(rest);
  }
  const out = [];
  for (const p of pieces) {
    const prev = out[out.length - 1];
    if (prev !== undefined && (prev.length < 25 || (out.length > 1 && p.length < 25)) && prev.length + p.length < max) out[out.length - 1] = `${prev} ${p}`;
    else out.push(p);
  }
  // Short first piece: if it is long, break it at a comma so the first audio starts sooner.
  if (out[0] && out[0].length > first) {
    const cut = out[0].lastIndexOf(",", first);
    if (cut > 30) out.splice(0, 1, out[0].slice(0, cut + 1).trim(), out[0].slice(cut + 1).trim());
  }
  return out;
}

/** How good a device voice sounds, from its name (no browser reports quality). 3 or more is worth using. */
export function voiceScore(v) {
  const name = `${v.name} ${v.voiceURI ?? ""}`;
  if (!/^en\b/i.test(v.lang ?? "")) return -1;
  let score = 0;
  if (/natural|neural|online/i.test(name)) score += 5;               // Edge / Windows neural voices
  if (/premium|enhanced/i.test(name)) score += 3;                    // Apple downloaded voices
  if (/google (us|uk) english/i.test(name)) score += 4;               // Chrome's network voices
  if (/\b(samantha|ava|allison|serena|zoe|nicky|evan|nathan|siri)\b/i.test(name)) score += 3;
  if (/\b(aria|jenny|sonia|libby|michelle|guy|ryan)\b/i.test(name)) score += 2;
  if (/compact|espeak|festival|robot/i.test(name)) score -= 4;
  return score;
}
export function bestVoice(voices) {
  let best, top = 2;
  for (const v of voices) { const s = voiceScore(v); if (s > top) { top = s; best = v; } }
  return best;
}
