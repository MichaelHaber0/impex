// Sounds (ADR-0400, E-1857): a tune or a beat from the names of its notes, or a noise that a model's small program works out point by
// point in the sealed box (program.ts). The ffmpeg of this computer makes the MP3; without it the user gets a WAV. Nothing is fetched.
import { z } from "zod";
import { fileNameOf } from "../../shared/cards.ts";
import { convert as ffmpeg } from "../../shared/convert.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";
import { MOVING_LIMITS, withFunction, type StudioOptions } from "./animation.ts";
import { runProgram } from "./program.ts";

/** Points in a second: enough for all a phone's speaker plays of such sounds, and 20 seconds are worked out in the time a program has. */
const RATE = 22_050;
/** `program`: seconds a program may fill. `tune`: of one round. `all`: with its repeats. `ringing`: of all notes together. */
export const SOUND_LIMITS = { program: 20, tune: 60, all: 300, ringing: 300, notes: 2_000 };

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** How often the note swings in a second: "A4" is 440. */
export function noteHz(name: string): number | undefined {
  const m = /^([A-G])([#♯b♭]?)(10|\d)$/i.exec(name);
  if (!m) return undefined;
  const half = STEP[m[1]!.toUpperCase()]! + (/[#♯]/.test(m[2]!) ? 1 : m[2] ? -1 : 0) + 12 * (Number(m[3]) - 4);
  return 440 * 2 ** ((half - 9) / 12);
}

const DRUMS: Record<string, (t: number, noise: number, before: number) => number> = {
  kick: (t) => Math.sin(6.283 * (50 * t + 5 * (1 - Math.exp(-20 * t)))) * Math.exp(-9 * t) * 1.4,
  snare: (t, noise) => (noise * 0.7 + Math.sin(6.283 * 190 * t) * 0.5) * Math.exp(-17 * t),
  hat: (t, noise, before) => (noise - before) * 0.35 * Math.exp(-55 * t),
  clap: (t, noise) => noise * 0.8 * Math.exp(-28 * (t < 0.03 ? t % 0.01 : t - 0.03)),
};

/** The wave of the tracks: they start together, and a note takes its beats ("C4:2", one beat without a number). Others are answered in between. */
export async function tune(tracks: readonly string[], bpm: number, signal?: AbortSignal): Promise<Int16Array> {
  const beat = 60 / bpm, notes: { at: number; long: number; name: string }[] = [];
  let end = 0, ringing = 0;
  for (const track of tracks) {
    let at = 0;
    for (const word of track.split(/[\s,|]+/).filter(Boolean)) {
      const m = /^([^:]{1,60}?)(?::(\d{1,3}(?:\.\d{1,4})?|\.\d{1,4}))?$/.exec(word), beats = m?.[2] === undefined ? 1 : Number(m[2]), long = beats * beat;
      const names = m?.[1]!.split("+") ?? [];
      if (!m || !(beats > 0) || !names.every((n) => /^(?:-|r|rest)$/i.test(n) || Object.hasOwn(DRUMS, n.toLowerCase()) || noteHz(n) !== undefined)) throw new NotAttempted(`"${word.slice(0, 30)}" is no note. Write C4, F#5:0.5 (name:beats), C4+E4+G4:2 for a chord, -:1 for a rest, or kick, snare, hat, clap.`);
      for (const name of names) if (!/^(?:-|r|rest)$/i.test(name)) { notes.push({ at, long, name }); ringing += long; }
      at += long;
      if (at > SOUND_LIMITS.tune) throw new NotAttempted(`One round of a tune may last ${SOUND_LIMITS.tune} seconds here. Make it shorter and use repeat.`);
      if (notes.length > SOUND_LIMITS.notes || ringing > SOUND_LIMITS.ringing) throw new NotAttempted("Too many notes for one file. Write a shorter round and use repeat.");
    }
    end = Math.max(end, at);
  }
  if (!notes.length) throw new NotAttempted("There is no note in the tracks. Write them like this: C4 E4 G4:2");
  const wave = new Float32Array(Math.round((end + 0.3) * RATE)); // the last note rings out
  let began = performance.now();
  for (const { at, long, name } of notes) {
    if (performance.now() - began > 25) { await new Promise((r) => setImmediate(r)); signal?.throwIfAborted(); began = performance.now(); }
    const from = Math.round(at * RATE), drum = DRUMS[name.toLowerCase()], size = Math.min(wave.length - from, Math.round((drum ? 0.4 : long + 0.25) * RATE));
    if (drum) {
      for (let i = 0, before = 0; i < size; i++) { const noise = Math.random() * 2 - 1; wave[from + i]! += drum(i / RATE, noise, before); before = noise; }
      continue;
    }
    const hz = noteHz(name)!, fall = 2.2 / Math.max(0.35, long), off = Math.round(long * RATE);
    for (const [k, loud] of [[1, 0.55], [2, 0.22], [3, 0.1], [4, 0.05]] as const) {
      if (hz * k > RATE / 2.2) break;
      // A swing worked out from the two points before: many times faster than a sine for each.
      const turn = 2 * Math.cos((6.283185307 * hz * k) / RATE), less = Math.exp((-fall * k ** 0.5) / RATE), quiet = Math.exp(-40 / RATE);
      let a = -Math.sin((6.283185307 * hz * k) / RATE), b = 0, strong = loud;
      for (let i = 0; i < size; i++) {
        wave[from + i]! += i < 110 ? (b * strong * i) / 110 : b * strong;
        const c = turn * b - a;
        a = b; b = c;
        strong *= i < off ? less : quiet;
      }
    }
  }
  return pcm(wave);
}

/** The points as whole numbers, as loud as they can be. */
function pcm(wave: Float32Array): Int16Array {
  let top = 0;
  for (let i = 0; i < wave.length; i++) if (Math.abs(wave[i]!) > top) top = Math.abs(wave[i]!);
  const out = new Int16Array(wave.length);
  for (let i = 0; i < wave.length; i++) out[i] = Math.round((wave[i]! / (top || 1)) * 29_000);
  return out;
}

function wav(points: Int16Array): Buffer {
  const head = Buffer.alloc(44), size = points.length * 2;
  head.write("RIFF", 0); head.writeUInt32LE(36 + size, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(size, 40);
  return Buffer.concat([head, Buffer.from(points.buffer, points.byteOffset, size)]); // every computer IMPEX runs on keeps the low byte first
}

const input = z.object({
  filename: z.string().trim().min(1).max(80).describe("With .mp3 (or .wav)."),
  tracks: z.array(z.string().max(20_000)).min(1).max(6).optional().describe("For a tune or a beat. Each track is its notes in a row: C4, F#5:0.5 (name:beats), C4+E4+G4:2 (a chord), -:1 (a rest), kick, snare, hat, clap. All tracks start together."),
  bpm: z.number().min(30).max(300).optional(),
  code: z.string().min(1).max(30_000).optional().describe("Instead of tracks, for rain, noise, beeps, sirens: JavaScript that defines sample(t), t in seconds, and returns the wave from -1 to 1. Example, rain: let low = 0; function sample(t) { low += 0.1 * (Math.random() * 2 - 1 - low); return low * 2; }"),
  seconds: z.number().min(0.1).max(SOUND_LIMITS.program).optional().describe("How long the code plays, 10 unless you say."),
  repeat: z.number().int().min(1).max(600).optional().describe("Plays it so often in a row, 5 minutes in all at most."),
}).strict();

export function soundTool(o: StudioOptions & { convert?: typeof ffmpeg }): Tool<z.infer<typeof input>> {
  return {
    name: "make_sound",
    description: "Make a sound file (MP3) for the user: a tune, ringtone, jingle or beat from its notes, or rain, noise, beeps and alarms from a small program. No singing, voices, or recordings of real things.",
    risk: "reversible", contained: true, repeatSafe: true, timeoutMs: 120_000, ...(o.group ? { group: o.group } : {}), input,
    async run({ filename, tracks, bpm = 110, code, seconds = 10, repeat = 1 }, ctx) {
      const ending = /\.([a-z0-9]{2,5})$/i.exec(filename)?.[1]?.toLowerCase() ?? "mp3", name = filename.replace(/\.[a-z0-9]{2,5}$/i, "");
      if (ending !== "mp3" && ending !== "wav") throw new NotAttempted(`A sound is a .mp3 or .wav file here, not .${ending}.`);
      if (!tracks && !code) throw new NotAttempted("Give tracks (the notes of a tune or beat) or code (a program that defines sample(t)).");
      const points = tracks ? await tune(tracks, bpm, ctx.signal) : await worked(code!, seconds, o, ctx.signal), long = points.length / RATE;
      if (long * repeat > SOUND_LIMITS.all) throw new NotAttempted(`A sound file lasts 5 minutes at most here; this would be ${Math.round(long * repeat / 60)}. Lower repeat.`);
      const once = wav(points), said = (s: number) => `${Math.round(s * 10) / 10} seconds.`;
      const give = (f: { name: string; mime: string; bytes: Buffer }, about: string) => { const r = o.keep(f); return typeof r === "string" ? `${r}\n${about}` : { ...r, text: `${r.text}\n${about}` }; };
      if (ending === "mp3") {
        const bytes = await (o.convert ?? ffmpeg)(once, { ext: "mp3", ...(repeat > 1 ? { before: ["-stream_loop", String(repeat - 1)] } : {}), args: ["-c:a", "libmp3lame", "-b:a", "96k"] });
        if (bytes) return give({ name: fileNameOf(name, "mp3"), mime: "audio/mpeg", bytes }, said(long * repeat));
      }
      const rounds = Math.max(1, Math.min(repeat, Math.floor(MOVING_LIMITS.bytes / once.length))), body = once.subarray(44);
      const bytes = rounds === 1 ? once : Buffer.concat([once.subarray(0, 44), ...Array.from({ length: rounds }, () => body)]);
      if (rounds > 1) { bytes.writeUInt32LE(bytes.length - 8, 4); bytes.writeUInt32LE(bytes.length - 44, 40); }
      return give({ name: fileNameOf(name, "wav"), mime: "audio/wav", bytes }, `${said(long * rounds)}${ending === "mp3" ? " It is a WAV file, not an MP3: this computer cannot make MP3 files right now. Phones play it the same way." : ""}`);
    },
  };
}

/** The points a program gives, from the sealed box. */
async function worked(code: string, seconds: number, o: StudioOptions, signal?: AbortSignal): Promise<Int16Array> {
  if (o.room && !o.room()) throw new Error("There is no room for a program on this server right now. Try again in a minute.");
  const count = Math.round(seconds * RATE);
  const all = `${withFunction(code, "sample", "t, i")}
;(() => { const parts = []; for (let at = 0; at < ${count}; at += ${RATE}) { const list = []; for (let i = at; i < Math.min(${count}, at + ${RATE}); i++) { const v = Number(sample(i / ${RATE}, i)); list.push(v >= -1 && v <= 1 ? Math.round(v * 32767) : v > 1 ? 32767 : v < -1 ? -32767 : 0); } parts.push(list.join(" ")); } saveFile("sound", parts.join(" ")); })();`;
  const r = await runProgram(all, { signal, fileChars: MOVING_LIMITS.chars + 1_000_000, ...(o.bytes ? { bytes: o.bytes } : {}) });
  if (r.error !== undefined) throw new NotAttempted(`The program stopped: ${r.error}`);
  const points = Int16Array.from((r.files.find((f) => f.name === "sound")?.text ?? "").split(" "), Number);
  if (points.length !== count || points.every((v) => Math.abs(v) < 300)) throw new NotAttempted("This would be silent: sample(t) must return a number between -1 and 1 that swings, for example Math.sin(t * 6.283 * 440) * 0.5.");
  return points;
}
