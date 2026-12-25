// The server's voice on a call (E-1223): used only while it is quick. Mocked speech, no engine and no phone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServerVoice, GREETING } from "../../src/call/server-voice.ts";
import { createLogger } from "../../src/shared/logger.ts";

const quiet = { info() {}, warn() {}, error() {}, redact: (s: string) => s } as unknown as ReturnType<typeof createLogger>;
const wav = { audio: Buffer.from("RIFF"), mime: "audio/wav" };
const engine = (ms: number, calls: string[] = [], fail = false) => ({
  speechEngine: () => "piper" as const,
  speak: async (text: string) => { calls.push(text); await new Promise((r) => setTimeout(r, ms)); if (fail) throw new Error("no"); return wav; },
});

test("a quick voice is tried once, and its greeting is ready before the call", async () => {
  const calls: string[] = [];
  const v = createServerVoice({ voice: engine(1, calls), logger: quiet });
  assert.deepEqual(await Promise.all([v.ready(), v.ready()]), [true, true]);
  assert.equal(await v.ready(), true);
  assert.equal((await v.speak(GREETING, new AbortController().signal)).mime, "audio/wav");
  assert.deepEqual(calls, [GREETING]);
});

test("a slow voice is given up in time and left alone for hours; the phone speaks (E-1223: 18 seconds of silence)", async () => {
  const calls: string[] = []; let now = 0;
  const v = createServerVoice({ voice: engine(2_000, calls), logger: quiet, now: () => now, quickMs: 30, restMs: 1_000 });
  const from = Date.now();
  assert.equal(await v.ready(), false);
  assert.ok(Date.now() - from < 1_000);
  assert.equal(await v.ready(), false);
  await assert.rejects(v.speak("Hello.", new AbortController().signal));
  assert.equal(calls.length, 1, "a resting voice costs the server nothing");
  now = 1_001; await v.ready(); assert.equal(calls.length, 2, "tried again later");
});

test("a voice that turns slow or fails during a call rests; one that he talked over does not", async () => {
  const slow = createServerVoice({ voice: engine(500), logger: quiet, quickMs: 2_000, sentenceMs: 30 });
  assert.equal(await slow.ready(), true);
  const cut = new AbortController(); const talkedOver = slow.speak("One.", cut.signal); cut.abort();
  void talkedOver.catch(() => {});
  assert.equal(await slow.ready(), true);
  await assert.rejects(slow.speak("Two.", new AbortController().signal));
  assert.equal(await slow.ready(), false);
  const broken = createServerVoice({ voice: engine(1, [], true), logger: quiet });
  assert.equal(await broken.ready(), false);
});

test("E-1515: on a line many people share, a text the voice cannot say costs only that text; a broken voice still rests for all", async () => {
  const calls: string[] = []; let broken = false;
  const picky = { speechEngine: () => "cloudflare" as const, speak: async (text: string) => { calls.push(text); if (broken || text === "\u{1F600}") throw new Error("422"); return wav; } };
  const v = createServerVoice({ voice: picky, logger: quiet, shared: true });
  const say = (text: string) => v.speak(text, new AbortController().signal);
  assert.equal(await v.ready(), true);
  await assert.rejects(say("\u{1F600}"));
  assert.equal(await v.ready(), true, "everybody else keeps the voice");
  assert.equal((await say("Hello.")).mime, "audio/wav");
  broken = true;
  await assert.rejects(say("Hello."));
  assert.equal(await v.ready(), false, "IMPEX's own words fail too: it is the voice");
  const tried = calls.length;
  await assert.rejects(say("Hello.")); assert.equal(await v.ready(), false);
  assert.equal(calls.length, tried, "it rests");
});
