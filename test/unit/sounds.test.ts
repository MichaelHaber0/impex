// Tunes, beats and noises as a sound file (ADR-0400, E-1857), for both of IMPEX's lines. No network and no model. The programs run in
// the real sealed box; the MP3 is made by the ffmpeg of this computer (as on the server), and without it a WAV is given.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { noteHz, soundTool, tune } from "../../src/tools/builtin/sounds.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const ctx = {} as ToolContext;
const mp3 = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout?.includes("libmp3lame") ?? false;
const needs = { skip: mp3 ? false : "ffmpeg with MP3 is not installed" };
/** How often the wave goes up through zero in a second: the height of a tone. */
const height = (w: Int16Array, from: number, to: number) => { let n = 0; for (let i = from + 1; i < to; i++) if (w[i - 1]! < 0 && w[i]! >= 0) n++; return (n * 22_050) / (to - from); };

test("a note has its height by its name", () => {
  for (const [name, hz] of [["A4", 440], ["C4", 261.63], ["c4", 261.63], ["F#5", 739.99], ["Gb5", 739.99], ["Bb3", 233.08], ["B3", 246.94], ["C0", 16.35]] as const) assert.ok(Math.abs(noteHz(name)! - hz) < 0.01, `${name}: ${noteHz(name)}`);
  for (const no of ["H4", "C", "C11", "", "44", "Cx4"]) assert.equal(noteHz(no), undefined, no);
});

test("a tune is its notes in a row, with their lengths, rests, chords and drums, and tracks play together", async () => {
  const second = await tune(["A4:2 -:1 A5"], 120);
  assert.equal(Math.round(second.length / 22_050 * 10) / 10, 2.3, "4 beats at 120 are 2 seconds, and the last note rings out");
  assert.ok(Math.abs(height(second, 500, 15_000) - 440) < 6, `${height(second, 500, 15_000)}`);
  assert.ok(second.subarray(26_000, 32_000).every((v) => Math.abs(v) < 400), "a rest is silent");
  assert.ok(Math.abs(height(second, 33_500, 40_000) - 880) < 12);
  const loud = Math.max(...(await tune(["C4+E4+G4:4", "kick hat snare hat", "- clap - clap"], 100)).map(Math.abs));
  assert.ok(loud > 25_000 && loud <= 32_767, `${loud}`);
  assert.equal((await tune(["C4 | D4, E4"], 100)).length, (await tune(["C4 D4 E4"], 100)).length, "bar lines and commas are nothing to hear");
  for (const [track, says] of [["C4 H4 E4", /"H4"/], ["C4:x", /"C4:x"/], ["C4:0", /"C4:0"/], ["-:4", /no note/], ["", /no note/], ["C4:400 D4", /60 seconds/], [Array(3000).fill("C4:0.02").join(" "), /too many notes/i]] as const) await assert.rejects(tune([track], 120), says, track.slice(0, 20));
});

function studio(o: { convert?: () => Promise<undefined>; room?: boolean } = {}) {
  const made: { name: string; mime: string; bytes: Buffer }[] = [];
  return { made, sound: soundTool({ keep: (f) => { made.push(f); return `Made ${f.name}.`; }, room: () => o.room ?? true, ...(o.convert ? { convert: o.convert } : {}) }) };
}

test("a tune and a noise become an MP3 of the length asked for", needs, async () => {
  const s = studio();
  assert.match(String(await s.sound.run({ filename: "ringtone", tracks: ["E5 D5 F#4:2 G#4:2 C#5 B4 D4:2 E4:2"], bpm: 180, repeat: 2 }, ctx)), /^Made ringtone\.mp3\.\n8\.\d seconds/);
  assert.match(String(await s.sound.run({ filename: "rain.mp3", seconds: 10, repeat: 6, code: "let low = 0;\nfunction sample(t) { low += 0.1 * (Math.random() * 2 - 1 - low); return low * 2 + (Math.random() < 0.0004 ? 0.5 : 0); }" }, ctx)), /60 seconds/);
  assert.deepEqual(s.made.map((f) => [f.name, f.mime]), [["ringtone.mp3", "audio/mpeg"], ["rain.mp3", "audio/mpeg"]]);
  for (const f of s.made) assert.ok(f.bytes.subarray(0, 3).toString() === "ID3" || (f.bytes[0] === 0xff && (f.bytes[1]! & 0xe0) === 0xe0), f.name);
  assert.ok(s.made[1]!.bytes.length > 600_000 && s.made[1]!.bytes.length < 900_000, `${s.made[1]!.bytes.length} bytes for a minute`);
});

test("without the converter, or when a WAV is asked for, the file is a WAV that every phone plays", async () => {
  const s = studio({ convert: async () => undefined });
  const said = String(await s.sound.run({ filename: "beep.mp3", seconds: 1, code: "(t) => Math.sin(t * 6.283 * 1000) * 0.5" }, ctx));
  assert.match(said, /^Made beep\.wav\..*not an MP3/s);
  await studio().sound.run({ filename: "beep.wav", seconds: 1, code: "return Math.sin(t * 6.283 * 1000)" }, ctx);
  const f = s.made[0]!;
  assert.deepEqual([f.name, f.mime, f.bytes.subarray(0, 4).toString(), f.bytes.subarray(8, 12).toString(), f.bytes.readUInt32LE(24), f.bytes.length], ["beep.wav", "audio/wav", "RIFF", "WAVE", 22_050, 44 + 2 * 22_050]);
  const wave = new Int16Array(f.bytes.buffer.slice(f.bytes.byteOffset + 44, f.bytes.byteOffset + f.bytes.length));
  assert.ok(Math.abs(height(wave, 0, 22_050) - 1000) < 3);
});

test("a sound that would be silent, too long or cannot be worked out is told so, and no file is made", async () => {
  const s = studio({ convert: async () => undefined }), run = (i: object) => s.sound.run({ filename: "a.mp3", ...i } as never, ctx);
  await assert.rejects(run({}), /tracks.*code/s);
  await assert.rejects(run({ seconds: 1, code: "function sample(t) { return 0; }" }), /silent/i);
  await assert.rejects(run({ seconds: 1, code: "function sample(t) { return 'x'; }" }), /silent|number/i);
  await assert.rejects(run({ seconds: 1, code: "function sample(t) {\n  return wave(t);\n}" }), /wave is not defined.*line 2/s);
  await assert.rejects(run({ code: "function sample(t) { return 1; }", seconds: 20, repeat: 60 }), /5 minutes/);
  await assert.rejects(run({ filename: "a.ogg", tracks: ["C4"] }), /\.mp3 or \.wav/);
  await assert.rejects(run({ tracks: ["Q4"] }), /"Q4"/);
  await assert.rejects(studio({ room: false }).sound.run({ filename: "a.mp3", seconds: 1, code: "() => 1" }, ctx), /no room/i);
  assert.equal(s.made.length, 0);
});
