// What a new user ran into on the public number when made-up conversations were held with it on live free models (ADR-0366),
// checked on the whole line: what is asked for by text is what comes back by text. Mocked: scripted models, stub Photon.
import assert from "node:assert/strict";
import { test } from "node:test";
import { alice, origin, setup, until, wav } from "./public-line-helper.ts";

// ---- E-1442: what IMPEX knows about itself ----

test("E-1442: the model has the true facts about IMPEX, so it need not invent a maker, a price or a privacy policy", async (t) => {
  const s = await setup(t, () => ({ text: "ok" }));
  await s.pair(alice);
  await s.say(alice, "who made you? is this free?");
  const { system } = s.asked[0]!;
  assert.match(system, /made by Michael Haber/);
  assert.match(system, /IMPEX is free: no card/);
  assert.match(system, /never say that you are one of them or that (?:its|their) maker made you/i, "a model says the name it was trained with");
  assert.match(system, /sent to the (?:AI )?company whose model answers/);
  assert.ok(system.includes(`${origin}/privacy`));
  assert.match(system, /STOP in capitals/);
  assert.doesNotMatch(system, /private assistant/, "personal, and not a promise of privacy");
  assert.ok(system.length < 7_000, `the broker takes 12,000 characters and every call pays for them: ${system.length}`);
});

test("E-1442: the model knows whether this person's iPhone is connected, so it does not promise what only the phone can do", async (t) => {
  const s = await setup(t, (req, last) => /^connect/.test(last) ? { tools: [["iphone_setup", { part: "plan" }]] } : { text: "ok" });
  const a = await s.pair(alice);
  await s.say(alice, "set an alarm for 7");
  assert.match(s.asked.at(-1)!.system, /iPhone is not connected/);
  assert.match(s.asked.at(-1)!.system, /offer a reminder in this chat/);
  await s.say(alice, "connect my iphone");
  assert.match(s.asked.at(-1)!.system, /iPhone is not connected/, "the steps were texted, the phone has not answered yet");
  const at = new Date().toISOString(), before = s.platform.state.get(a, "iphone") as object;
  s.platform.state.set(a, "iphone", { ...before, parts: { plan: { sentAt: at, worksSince: at } } });
  await s.say(alice, "set an alarm for 7");
  assert.match(s.asked.at(-1)!.system, /iPhone is connected for alarms, timers/);
  assert.match(s.asked.at(-1)!.system, /not (?:yet )?for [^.]*texts from (?:your|their) own number/);
});

// ---- E-1443: no free model can answer now ----

/** Every model rests for so many minutes (the clock can be moved on). */
const busyFor = (s: Awaited<ReturnType<typeof setup>>, minutes: number) => s.platform.gate.coolDown("groq", "m", Date.now() + s.clock.ahead + minutes * 60_000);
const later = async (s: Awaited<ReturnType<typeof setup>>, minutes: number) => { s.clock.ahead += minutes * 60_000; await s.settle(); };

test("E-1443: a message no model can answer now is kept, the person is told once, and it is answered by itself", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  busyFor(s, 55);
  assert.deepEqual(await s.say(alice, "what's the capital of peru"), ["All of my free AI models are busy right now. I've kept your message and will answer as soon as one is free."]);
  for (const minutes of [16, 16, 16]) await later(s, minutes);
  assert.equal(s.texts(alice).length, 1, "nothing more to say while it waits");
  assert.equal(s.asked.length, 0);
  await later(s, 16);
  await until(() => s.texts(alice).length > 1, "the answer");
  assert.deepEqual([s.texts(alice).slice(1), s.asked.length], [["Lima."], 1]);
  assert.match(s.asked[0]!.messages.at(-1)!.text, /sent 1 hour[^\]]*ago[^\]]*\]\nwhat's the capital of peru$/);
  await later(s, 60);
  assert.equal(s.texts(alice).length, 2, "answered once");
});

test("E-1443: a kept message is answered by the next run after a restart", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  busyFor(s, 30);
  await s.say(alice, "what's the capital of peru");
  await s.close(true);
  const next = await setup(t, () => ({ text: "Lima." }), { dir: s.dir, key: s.key });
  await next.settle();
  assert.deepEqual(next.texts(alice), [], "not reported as lost, and not asked before its time");
  await later(next, 16);
  await until(() => next.texts(alice).length > 0, "the answer");
  assert.deepEqual(next.texts(alice), ["Lima."]);
});

test("E-1443: what is written meanwhile is kept with it and read as one; commands still work and stop drops it all", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  busyFor(s, 30);
  await s.say(alice, "what's the capital of peru");
  await s.text(alice, "hello??");
  await s.settle();
  assert.equal(s.texts(alice).length, 1, "told a moment ago");
  assert.match((await s.say(alice, "help"))[0]!, /^Text me what you need/);
  await later(s, 31);
  await until(() => s.asked.length > 0 && s.texts(alice).at(-1) === "Lima.", "the answer");
  assert.match(s.asked[0]!.messages.at(-1)!.text, /what's the capital of peru\nhello\?\?$/);
  assert.equal(s.asked.length, 1);
  busyFor(s, 30);
  await s.say(alice, "and of chile?");
  assert.deepEqual(await s.say(alice, "stop"), ["Stopped."]);
  const said = s.texts(alice).length;
  await later(s, 40);
  assert.deepEqual([s.texts(alice).length, s.asked.length], [said, 1], "nothing comes back after a stop");
});

test("E-1443: the next message brings a kept one back as soon as a model is free, without waiting for the next look", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  busyFor(s, 14);
  await s.say(alice, "what's the capital of peru");
  s.platform.gate.coolDown("groq", "m", 0);
  assert.deepEqual(await s.say(alice, "you there?"), ["Lima."]);
  assert.match(s.asked[0]!.messages.at(-1)!.text, /peru\nyou there\?$/);
});

test("E-1443: a kept voice note is written down once, not at every look", async (t) => {
  const s = await setup(t, () => ({ text: "Rex." }));
  await s.pair(alice);
  s.files.set("pho_att_v1", { name: "note.wav", type: "audio/wav", bytes: wav("what is") });
  busyFor(s, 50);
  await s.send(alice, { type: "voice", attachmentId: "pho_att_v1" });
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > 0; }, "the note");
  assert.match(s.texts(alice)[0]!, /I've kept your message/);
  for (const minutes of [16, 16]) await later(s, minutes);
  assert.equal(s.speech.heard, 0, "nobody could answer it yet");
  await later(s, 20);
  await until(() => s.texts(alice).length > 1, "the answer");
  assert.deepEqual([s.speech.heard, s.texts(alice)[1]], [1, "Rex."]);
});

test("E-1443: on a call it is said at once, not kept", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  const call = s.line.imessageOs.callLine(await s.pair(alice))!, chat = call.chat()!, heard: string[] = [];
  busyFor(s, 30);
  call.attachCall(chat, { say: (words: string) => heard.push(words) > 0 } as never);
  call.onSpoken(chat, "what's the capital of peru", { barge: false });
  await until(() => heard.length > 0, "the answer");
  assert.deepEqual(heard, ["All of my free AI models are busy right now. Please try again in a few minutes."]);
  await later(s, 40);
  assert.deepEqual([heard.length, s.texts(alice).length, s.line.imessageOs.stats().kept], [1, 0, 0]);
});

test("E-1443: nothing of a kept message is left when the person deletes their data", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  busyFor(s, 30);
  await s.say(alice, "what's the capital of peru");
  assert.equal(s.line.imessageOs.stats().kept, 1);
  await s.text(alice, "STOP");
  await until(() => s.line.imessageOs.stats().kept === 0, "the deletion");
  const said = s.texts(alice).length;
  await later(s, 40);
  assert.deepEqual([s.texts(alice).length, s.asked.length], [said, 0]);
});

test("E-1443: after a day it is given up, naming the message", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  s.platform.control.update("test", { inferenceOff: true });
  assert.match((await s.say(alice, "what's the capital of peru"))[0]!, /paused right now/);
  for (let i = 0; i < 5; i++) await later(s, 5 * 60);
  await until(() => s.texts(alice).length > 1, "the end");
  assert.match(s.texts(alice)[1]!, /couldn't get an answer to “what's the capital of peru”.*[Ss]end it again/);
  s.platform.control.update("test", { inferenceOff: false });
  await later(s, 60);
  assert.deepEqual([s.texts(alice).length, s.asked.length], [2, 0]);
});
