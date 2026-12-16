// The call page's pure helpers (ADR-0176): voice activity detection, resampling, WAV and sentence splitting.
// The browser loads the same file; nothing here touches a microphone.
import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error plain browser module
import { bestVoice, encodeWav, FRAME, Resampler, rms, splitSentences, Vad, voiceScore } from "../../src/public/web/call-vad.js";
import { checkWav, spoken } from "../../src/public/call.ts";

const frame = (level: number, seed = 1) => { const f = new Float32Array(FRAME); for (let i = 0; i < FRAME; i++) f[i] = level * Math.sin((i + seed) * 0.3) * 1.414; return f; };
const feed = (vad: any, level: number, frames: number, playing = false) => { const ev: any[] = []; for (let i = 0; i < frames; i++) ev.push(...vad.push(frame(level, i), playing)); return ev; };

test("a spoken phrase between silences makes one utterance, with a little before and after", () => {
  const vad = new Vad();
  assert.deepEqual(feed(vad, 0.002, 50), []);
  const a = feed(vad, 0.1, 40);
  assert.deepEqual(a.map((e) => e.type), ["start"]);
  const b = feed(vad, 0.002, 60);
  assert.deepEqual(b.map((e) => e.type), ["end"]);
  const n = b[0].samples.length / FRAME;
  assert.ok(n > 40 + 10 && n < 40 + 30, `frames ${n}`); // speech + pre-roll + about 200 ms of tail
  assert.ok(Math.abs(rms(b[0].samples.subarray(0, FRAME))) < 0.01, "starts in the quiet before the speech");
});
test("a cough shorter than 200 ms is discarded, not sent", () => {
  const vad = new Vad({ startFrames: 3 });
  feed(vad, 0.002, 30);
  const ev = [...feed(vad, 0.1, 6), ...feed(vad, 0.002, 60)];
  assert.deepEqual(ev.map((e) => e.type), ["start", "discard"]);
});
test("a pause inside a sentence does not cut it in two", () => {
  const vad = new Vad();
  feed(vad, 0.002, 30);
  const ev = [...feed(vad, 0.1, 30), ...feed(vad, 0.002, 20), ...feed(vad, 0.1, 30), ...feed(vad, 0.002, 60)];
  assert.deepEqual(ev.map((e) => e.type), ["start", "end"]);
});
test("IMPEX's own voice leaking in does not cut it off, but a person talking over it does", () => {
  const quiet = new Vad();
  feed(quiet, 0.002, 30);
  assert.deepEqual(feed(quiet, 0.015, 60, true), [], "faint echo while speaking is ignored");
  const loud = new Vad();
  feed(loud, 0.002, 30);
  const ev = feed(loud, 0.15, 20, true);
  assert.equal(ev[0].type, "start");
  assert.equal(ev[0].barge, true);
  const once = new Vad();
  feed(once, 0.002, 30);
  assert.equal(feed(once, 0.15, 8, true).length, 0, "too brief to count as talking over it");
});
test("real speech has gaps between syllables: it still starts an utterance and still talks over IMPEX", () => {
  const syllables = (vad: any, playing: boolean) => { const ev: any[] = []; for (let i = 0; i < 40; i++) ev.push(...vad.push(frame(i % 9 < 6 ? 0.1 : 0.003, i), playing)); return ev; };
  const a = new Vad(); feed(a, 0.002, 30);
  assert.equal(syllables(a, false)[0]?.type, "start");
  const b = new Vad(); feed(b, 0.002, 30);
  const ev = syllables(b, true);
  assert.equal(ev[0]?.type, "start");
  assert.equal(ev[0]?.barge, true);
});
test("a very long utterance is cut at 20 seconds", () => {
  const vad = new Vad();
  feed(vad, 0.002, 30);
  const ev = feed(vad, 0.1, 1100);
  assert.deepEqual(ev.map((e) => e.type), ["start", "end", "start"], "the cut ends one utterance; talk that goes on is the next one");
  assert.ok(ev[1].samples.length <= 1000 * FRAME);
});
test("noisy rooms raise the bar: steady noise is not speech", () => {
  const vad = new Vad();
  assert.deepEqual(feed(vad, 0.02, 200), [], "constant noise at 0.02 is not 3.5 times its own floor... and stays quiet");
});
test("the resampler turns 48 kHz into 16 kHz without losing its place between blocks", () => {
  const r = new Resampler(48000, 16000);
  const ramp = Float32Array.from({ length: 4800 }, (_, i) => i / 4800);
  const out = [...r.push(ramp.subarray(0, 1000)), ...r.push(ramp.subarray(1000, 2500)), ...r.push(ramp.subarray(2500))];
  assert.ok(Math.abs(out.length - 1600) <= 2, `got ${out.length}`);
  for (let i = 1; i < out.length; i++) assert.ok(out[i] > out[i - 1], "still a straight ramp");
});
test("the WAV the page builds is the WAV the server accepts, and only that", () => {
  const wav = Buffer.from(encodeWav(new Float32Array(16000).fill(0.2)));
  const ok = checkWav(wav);
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && Math.round(ok.seconds), 1);
  assert.equal(checkWav(Buffer.from("RIFF....WAVEfmt ")).ok, false);
  assert.equal(checkWav(Buffer.alloc(100)).ok, false);
  assert.equal(checkWav(Buffer.from(encodeWav(new Float32Array(100)))).ok, false, "under a quarter second");
  assert.equal(checkWav(Buffer.from(encodeWav(new Float32Array(16000 * 26)))).ok, false, "over the limit");
  const stereo = Buffer.from(wav); stereo.writeUInt16LE(2, 22);
  assert.equal(checkWav(stereo).ok, false);
  const eightBit = Buffer.from(wav); eightBit.writeUInt16LE(8, 34);
  assert.equal(checkWav(eightBit).ok, false);
  const lies = Buffer.from(wav); lies.writeUInt32LE(0x7fffffff, 40);
  assert.equal(checkWav(lies).ok, true, "a data size larger than the file is read as what is there");
});
test("replies are split so speech starts early and no piece is a stub", () => {
  const p = splitSentences("Sure. I found three flights, the cheapest leaves at six and costs two hundred dollars, which is a good price. Want me to book it?");
  assert.ok(p[0]!.length <= 120, p[0]);
  assert.ok(p.every((x: string) => x.length >= 8));
  assert.equal(p.join(" ").replace(/\s+/g, " "), "Sure. I found three flights, the cheapest leaves at six and costs two hundred dollars, which is a good price. Want me to book it?");
  assert.deepEqual(splitSentences("   "), []);
  assert.equal(splitSentences("x".repeat(500)).every((x: string) => x.length <= 220), true);
});
test("the best device voice is picked by name, and a robotic one is not good enough", () => {
  const v = (name: string, lang = "en-US") => ({ name, lang, voiceURI: name });
  assert.equal(bestVoice([v("eSpeak English"), v("Compact Fred")]), undefined);
  assert.equal(bestVoice([v("Microsoft Aria Online (Natural) - English (United States)"), v("Samantha")])?.name, "Microsoft Aria Online (Natural) - English (United States)");
  assert.equal(voiceScore(v("Amelie", "fr-FR")), -1);
});
test("what is read aloud has no markdown, links or code", () => {
  assert.equal(spoken("**Sure!** See [the docs](https://x.example/a) or https://y.example/b.\n- one\n- two\n```js\nboom()\n```"), "Sure! See the docs or a link. one two");
  const long = `${"Word ".repeat(10)}end. `.repeat(30);
  assert.ok(spoken(long).length <= 700);
  assert.ok(spoken(long).endsWith("."));
});
