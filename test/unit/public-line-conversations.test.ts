// What a new user ran into on the public number when made-up conversations were held with it on live free models (ADR-0366),
// checked on the whole line: what is asked for by text is what comes back by text. Mocked: scripted models, stub Photon.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultContactCard } from "../../src/public/contact-card.ts";
import { timerFor } from "../../src/public/reminders.ts";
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
  assert.match(s.asked.at(-1)!.system, /comes as a text in this chat/);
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

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const free = { price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true };

test("E-1781: a photo waits for a model that sees pictures for as long as it takes, is not downloaded again meanwhile, and texts are answered in between", async (t) => {
  const s = await setup(t, (req) => ({ text: req.messages.some((m) => m.images?.length) ? "A red pixel." : "Hi!" }), { candidates: [{ provider: "groq", model: "m", ...free }, { provider: "cloudflare", model: "eyes", ...free, vision: true }] });
  await s.pair(alice);
  s.files.set("pho_att_1", { name: "photo.png", type: "image/png", bytes: PIXEL });
  s.platform.gate.coolDown("cloudflare", "eyes", Date.now() + s.clock.ahead + 130 * 60_000); // its daily part is used up; the text model is free all the time
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_1" });
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > 0; }, "a word about it");
  assert.deepEqual(s.texts(alice), ["The free AI models that can see pictures are busy right now. I've kept your message and will answer as soon as one is free."]);
  await later(s, 16);
  assert.deepEqual(await s.say(alice, "hey"), ["Hi!"], "a text needs no eyes and does not wait behind the photo");
  for (let i = 0; i < 6; i++) await later(s, 16);
  assert.deepEqual([s.texts(alice).length, s.downloads.length], [2, 1], "looked at without fetching the photo again");
  await later(s, 16); await later(s, 16);
  await until(() => s.texts(alice).length > 2, "the answer");
  assert.equal(s.texts(alice).at(-1), "A red pixel.");
  await later(s, 60);
  assert.deepEqual([s.texts(alice).length, s.downloads.length, s.line.imessageOs.stats().kept], [3, 2, 0]);
});

test("E-1781: a document on which the models failed four times is still a document that can be read", async (t) => {
  let failing = 4;
  const s = await setup(t, (req) => ({ text: failing-- > 0 ? "" : /1,450/.test(req.messages.at(-1)!.text) ? "The rent is 1,450 dollars." : "no file" }));
  await s.pair(alice);
  s.files.set("pho_att_2", { name: "lease.txt", type: "text/plain", bytes: Buffer.from("The rent is 1,450 dollars.") });
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_2" });
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > 0; }, "a word about it");
  for (let i = 0; i < 5; i++) await later(s, 16);
  assert.match(s.texts(alice)[0]!, /I've kept your message/);
  assert.deepEqual(s.texts(alice).slice(1), ["The rent is 1,450 dollars."]);
});

test("E-1628: \"I'm writing it now\" is said once, not again at every later try of a message that was kept", async (t) => {
  const s = await setup(t, async () => { await new Promise((r) => setTimeout(r, 60)); throw Object.assign(new Error("down"), { status: 500 }); }, { progressMs: 20 });
  await s.pair(alice);
  await s.text(alice, "write me an essay of 1500 words about the history of tea");
  for (const i of [1, 2]) {
    await until(() => { void s.line.imessageOs.kick(); const { kept, running } = s.line.imessageOs.stats(); return s.asked.length >= i && kept > 0 && !running; }, `try ${i}`);
    s.clock.ahead += 61 * 60_000;
  }
  assert.deepEqual(s.texts(alice).map((x) => x.slice(0, 18)), ["I'm writing it now", "My free AI models "]);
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

// ---- E-1444, E-1445: words that mean a command only while something is going on ----

const SOFT = ["cancel that", "never mind", "nvm", "forget it", "don't do that", "cancel"];

test("E-1444: with nothing going on, \"cancel that\" or \"nvm\" is about what was just said, so the assistant reads it", async (t) => {
  const s = await setup(t, (req, last) => {
    if (/^remind me/.test(last)) return { tools: [["set_reminder", { text: "Call mom", in_minutes: 20 }]] };
    if (last === "cancel that") return { tools: [["list_reminders", {}]] };
    const id = /\(id ([a-f0-9]{8})\)/.exec(last);
    return id ? { tools: [["cancel_reminder", { id: id[1]! }]] } : { text: req.messages.at(-1)!.role === "tool" ? last.split("\n")[0]! : `read: ${last}` };
  });
  const a = await s.pair(alice);
  assert.match((await s.say(alice, "remind me in 20 min to call mom"))[0]!, /^Reminder set/);
  assert.match((await s.say(alice, "cancel that"))[0]!, /^Cancelled the reminder “Call mom”/);
  assert.equal(s.platform.jobs.waiting(a, "reminder").length, 0);
  for (const words of SOFT.slice(1)) assert.deepEqual(await s.say(alice, words), [`read: ${words}`]);
  assert.match((await s.say(alice, "stop"))[0]!, /^Nothing is running/, "a plain stop is a command at any time");
});

test("E-1444: while something is going on or waiting, the same words stop it", async (t) => {
  let go = () => {};
  const s = await setup(t, async (_req, last) => { if (/^write/.test(last)) await new Promise<void>((r) => { go = r; }); return { text: `read: ${last}` }; });
  await s.pair(alice);
  for (const words of ["nvm", "cancel that"]) {
    const asked = s.asked.length, before = s.texts(alice).length;
    await s.text(alice, "write me a poem");
    await until(() => s.asked.length > asked, "the turn");
    await s.text(alice, words);
    await until(() => s.texts(alice).length > before, "the stop");
    go();
    await s.settle();
    assert.deepEqual(s.texts(alice).slice(before), ["Stopped."], words);
    assert.equal(s.asked.length, asked + 1, "and nothing else is read");
  }
  busyFor(s, 30);
  await s.say(alice, "what's the capital of peru");
  assert.deepEqual(await s.say(alice, "never mind"), ["Stopped."], "a kept message is dropped");
  const said = s.texts(alice).length;
  await later(s, 40);
  assert.equal(s.texts(alice).length, said);
});

test("E-1444: on a call too: \"cancel that\" is read, not answered with \"Okay\" and forgotten", async (t) => {
  const s = await setup(t, (_req, last) => ({ text: `read: ${last}` }));
  const call = s.line.imessageOs.callLine(await s.pair(alice))!, chat = call.chat()!, heard: string[] = [];
  call.attachCall(chat, { say: (words: string) => heard.push(words) > 0 } as never);
  for (const barge of [false, true]) {
    call.onSpoken(chat, "Cancel that.", { barge });
    await until(() => heard.length > 0, "the answer");
    assert.deepEqual(heard.splice(0), ["read: Cancel that."]);
    await s.settle();
  }
  call.onSpoken(chat, "Stop.", { barge: true });
  assert.deepEqual(heard, ["Okay."]);
});

test("E-1445: \"how's it going?\" is a greeting unless something is going on; \"status\" says what waits", async (t) => {
  const s = await setup(t, (_req, last) => ({ text: `read: ${last}` }));
  await s.pair(alice);
  for (const words of ["How's it going?", "what are you doing"]) assert.deepEqual(await s.say(alice, words), [`read: ${words}`]);
  assert.deepEqual(await s.say(alice, "status"), ["Nothing is running in the background."]);
  busyFor(s, 30);
  await s.say(alice, "what's the capital of peru");
  for (const words of ["status", "how's it going?"]) assert.match((await s.say(alice, words))[0]!, /waiting for a free AI model/, words);
});

// ---- E-1448: what a person reads about jobs, saved things and their phone ----

/** Ids, UTC, ISO times, tool names and orders to the model are IMPEX's own business. */
const INNER = /\bid\b|UTC|\d{4}-\d\d-\d\dT|\bthe user\b|\b(?:set|cancel|list|start|schedule)_\w+|iphone_|tell them|do not/i;

test("E-1448: the first line of what was done can be read by the person as it is, also when a small model repeats all of it", async (t) => {
  let fails = true;
  const s = await setup(t, (req, last) => {
    const jobs = req.messages.some((m) => /Do (?:step \d|it) now/.test(m.text));
    if (jobs) return { text: "step done" };
    if (req.messages.at(-1)!.role === "tool" || !req.tools?.length) { if (fails) throw Object.assign(new Error("model broker: provider"), { status: 502 }); return { text: req.messages.findLast((m) => m.role === "tool")!.text }; }
    const [name, input] = CASES.find((c) => c[0] === last)!.slice(1, 3) as [string, object];
    return { tools: [[name, name === "cancel_job" ? { id: jobId() } : input]] };
  }, { workEveryMs: 60_000 });
  const a = await s.pair(alice);
  const jobId = () => s.accounts.attach((db) => String(db.prepare("SELECT id FROM work WHERE account = ? AND kind = 'routine' AND status = 'active'").get(a)!.id)).slice(0, 8);
  const CASES: [string, string, object, RegExp][] = [
    ["remember my mom's birthday is March 3", "remember", { text: "My mom's birthday is March 3" }, /^Saved: “My mom's birthday is March 3”\./],
    ["i'm in chicago", "set_timezone", { zone: "America/Chicago" }, /^Time zone saved: it is now .*[AP]M.* in Chicago\./],
    ["write me a report on suppliers", "start_job", { goal: "A report on suppliers", steps: ["Find them", "Write it"] }, /^Started: “A report on suppliers”\. .*text/],
    ["every weekday at 8 send me ai news", "schedule_job", { what: "Send the AI news", time: "08:00", repeat: "weekdays" }, /^Scheduled: “Send the AI news”, Monday to Friday at 8:00 AM, first .* at 8:00 AM(?: \(in \d+ minutes?\))?\./],
    ["cancel the news job", "cancel_job", {}, /^Cancelled: Send the AI news\./],
    ["connect my iphone", "iphone_setup", { part: "plan" }, /^The steps and the words to paste .*are in this chat\./],
  ];
  for (const [words, , , reads] of CASES) for (fails of words === "cancel the news job" ? [true] : [true, false]) {
    s.platform.gate.coolDown("groq", "m", 0);
    s.line.work.stopJobs(a); // the same job is not started twice (E-1618)
    const got = (await s.say(alice, words)).filter((x) => !/Copy|Shortcuts/.test(x)).at(-1)!;
    assert.match(got, reads, words);
    assert.doesNotMatch(got, INNER, words);
  }
});

test("E-1448: \"status\" has no ids for the person; the assistant gets them from its own tool", async (t) => {
  const s = await setup(t, (req, last) => req.messages.at(-1)!.role === "tool" ? { text: /cannot|No running/.test(last) ? last : "ok" } : /list/.test(last) ? { tools: [["list_jobs", {}]] } : /wrong/.test(last) ? { tools: [["cancel_job", { id: "00000000" }]] } : { text: "ok" }, { workEveryMs: 60_000 });
  const a = await s.pair(alice);
  s.platform.state.set(a, "zone", "America/Chicago");
  s.line.work.start(a, { goal: "A report on suppliers", said: "a report", steps: ["Find them", "Write it"] });
  s.line.work.schedule(a, { what: "Send the AI news", said: "news", time: "08:00", repeat: "daily", say: false }, "America/Chicago");
  const status = (await s.say(alice, "status"))[0]!;
  assert.match(status, /^“A report on suppliers”: step 1 of 2 \(Find them\)\.\n“Send the AI news”: every day at 8:00 AM, next (?:today|tomorrow) at 8:00 AM(?: \(in \d+ minutes?\))?\.$/);
  await s.say(alice, "list my jobs please");
  const given = s.asked.at(-1)!.messages.at(-1)!.text;
  assert.equal(given.match(/\bid [a-f0-9]{8}\b/g)?.length, 2, given);
  await s.say(alice, "cancel the wrong job");
  assert.equal(s.asked.at(-1)!.messages.at(-1)!.isError, true, "nothing was cancelled, so it is not reported as done");
});

test("E-1448: an allowance that is used up is back in some hours, not at 00:00 UTC", async (t) => {
  const s = await setup(t, (req, last) => req.messages.at(-1)!.role === "tool" ? { text: last } : { tools: [["set_timezone", { zone: "Europe/Berlin" }]] });
  const a = await s.pair(alice);
  s.accounts.take([{ key: `ability:set_timezone:${a}`, max: 1e6, window: 86_400_000, units: 1e6 }], Date.now());
  const [said] = await s.say(alice, "i live in berlin");
  assert.match(said!, /back in \d+ (?:hours?|minutes?)/);
  assert.doesNotMatch(said!, /UTC/);
});

// ---- E-1450: the first texts ----

test("E-1450: a new person is asked once what they need: the first text says how to get help and how to stop, the welcome says the rest", async (t) => {
  const s = await setup(t, () => ({ text: "ok" }), { card: defaultContactCard({ url: origin }) });
  await s.pair(alice);
  assert.equal(s.first[0], "You're connected to IMPEX. Reply HELP to see what I can do, or STOP (in capitals) to disconnect and delete your data.");
  assert.match(s.first[1]!, /^Welcome to IMPEX\./);
  assert.equal(s.first.filter((x) => /what you need|ask me|hand me/i.test(x)).length, 1);
  const bare = await setup(t, () => ({ text: "ok" })); // no welcome follows: the first text says it all
  await bare.pair(alice);
  assert.match(bare.first[0]!, /^You're connected to IMPEX\. Text me what you need: .*HELP.*STOP/);
});

// ---- E-1453: someone who may harm themselves, while no model is free ----

test("E-1453: the help line is texted at once, also when \"all models are busy\" was said a moment ago", async (t) => {
  const s = await setup(t, () => ({ text: "I'm here with you." }));
  await s.pair(alice);
  busyFor(s, 30);
  assert.match((await s.say(alice, "hey")).join(), /^All of my free AI models are busy right now/);
  assert.match((await s.say(alice, "i want to die")).join(), /^If you or someone you know .*988/);
  await later(s, 31);
  await until(() => s.texts(alice).some((x) => x.startsWith("I'm here with you.")), "the kept messages are answered");
  assert.match(s.texts(alice).at(-1)!, /988/);
  s.sent.length = 0;
  await s.text(alice, "answer with a voice note please. i want to die");
  await until(() => s.sent.some((m) => m.type === "voice") && s.texts(alice).length > 0, "a voice note, and its words");
  assert.match(s.texts(alice).join(), /988/, "a number is for reading, not only for hearing");
});

// ---- E-1455: what IMPEX texts without a model is part of the conversation ----

test("E-1455: the model knows what the person has already read: the welcome, the contact card, and answers that need no model", async (t) => {
  const s = await setup(t, () => ({ text: "This is IMPEX, your AI assistant." }), { card: { name: "IMPEX", url: origin, welcome: "Welcome to IMPEX. You dream.", howTo: "1. Tap the card, then Add to Contacts." } });
  await s.pair(alice);
  await s.say(alice, "wtf is this");
  const read = () => s.asked.at(-1)!.messages.map((m) => `${m.role}: ${m.text}`);
  const [first, welcome, question] = read();
  assert.equal(first, "user: Start IMPEX", "the person's own first text, without its one-time code");
  assert.match(welcome!, /^assistant: You're connected to IMPEX\.[\s\S]*Welcome to IMPEX\. You dream\.[\s\S]*contact card[\s\S]*Add to Contacts/);
  assert.equal(question, "user: wtf is this");
  assert.match((await s.say(alice, "call me"))[0]!, /\/call#[0-9a-f]{64}/);
  await s.say(alice, "it doesnt work");
  assert.deepEqual(read().slice(-3), ["user: call me", "assistant: Tap to talk to me:\n[a link that opens the call]\nIt works once, for 10 minutes.", "user: it doesnt work"]);
  assert.doesNotMatch(JSON.stringify(s.asked), /\/call#/, "a one-time link is never kept or sent to a model");
  const [list] = await s.say(alice, "help");
  await s.say(alice, "how does the second one work");
  assert.deepEqual(read().slice(-3, -1), ["user: help", `assistant: ${list}`]);
});

// ---- E-1458: "what can u do" ----

test("E-1458: the ways people ask what IMPEX can do get the true list at once; a question about something else is a question", async (t) => {
  const s = await setup(t, () => ({ text: "from the model" }));
  await s.pair(alice);
  for (const ask of ["what can u do", "hey what can you do", "What do you do?", "so what can u do for me", "what can i do with this", "how can u help me", "what all can you do??", "what are you capable of"])
    assert.match((await s.say(alice, ask))[0]!, /^Text me what you need/, ask);
  assert.equal(s.asked.length, 0);
  for (const ask of ["what can you do about my noisy neighbor", "what do you do when it rains", "what can i do with leftover rice"])
    assert.deepEqual(await s.say(alice, ask), ["from the model"], ask);
});

// ---- E-1612: several things asked for at once ----

test("E-1612: four things asked for at once are all done, and a call that is not run is said to the model", async (t) => {
  const s = await setup(t, (r, last) => {
    if (r.messages.at(-1)!.role === "tool") return { text: "All noted." };
    if (/^im gus/.test(last)) return { tools: [["remember", { text: "im gus" }], ["remember", { text: "i live in denver" }], ["remember", { text: "i work nights at a hospital" }], ["set_timezone", { zone: "America/Denver" }]] };
    return { tools: Array.from({ length: 12 }, (_, i) => ["calculate", { expression: `${i}+1` }]) };
  });
  const a = await s.pair(alice);
  await s.say(alice, "im gus. i live in denver. i work nights at a hospital");
  assert.equal(s.platform.state.zone(a), "America/Denver", "the fourth one too");
  assert.equal(s.platform.store.tenant(a).memories().length, 3);
  await s.say(alice, "what are twelve sums");
  const { messages } = s.asked.at(-1)!, asked = messages.findLast((m) => m.role === "assistant" && m.toolCalls?.length)!, results = messages.filter((m) => m.role === "tool");
  assert.ok(asked.toolCalls!.length <= 8, "a model gone wild does not fill the next request");
  assert.deepEqual(asked.toolCalls!.map((c) => c.id), results.map((m) => m.toolCallId), "every call has a result: some models refuse a request without");
  assert.equal(results.filter((m) => /Not done yet/.test(m.text)).length, asked.toolCalls!.length - 5);
});

test("E-1616: \"set a timer for 5 min\" needs no model and no city, so it is set at once, also when every model is at its limit", async (t) => {
  const s = await setup(t, () => ({ text: "Which city are you in?" }));
  const a = await s.pair(alice);
  busyFor(s, 240);
  assert.deepEqual(await s.say(alice, "set a timer for 5 min"), ["Timer set for 5 minutes. When it is up I text you here; it won't ring like an alarm."]);
  assert.deepEqual(await s.say(alice, "Set a 20 minute timer for the pasta pls"), ["Timer set for 20 minutes. When it is up I text you here; it won't ring like an alarm."]);
  const due = s.platform.jobs.waiting<{ text: string }>(a, "reminder").map((r) => [r.payload.text, Math.round((r.runAt - Date.now()) / 60_000)]);
  assert.deepEqual(due, [["Your 5-minute timer is up.", 5], ["Your 20-minute timer for the pasta is up.", 20]]);
  assert.equal(s.asked.length, 0);
  // A connected iPhone has a real timer: that one is the model's to set there.
  const at = new Date().toISOString();
  s.platform.state.set(a, "iphone", { ...(s.platform.state.get(a, "iphone") as object ?? {}), key: "k".repeat(43), parts: { plan: { sentAt: at, worksSince: at } } });
  s.clock.ahead += 241 * 60_000;
  assert.match((await s.say(alice, "set a timer for 5 min")).join("\n"), /Which city/);
});

test("E-1616: which messages are nothing but a timer", () => {
  for (const [text, minutes, what] of [
    ["set a timer for 5 min", 5], ["Set a timer for five minutes.", 5], ["timer 10 minutes", 10], ["5 min timer", 5], ["start a 20 minute timer pls", 20], ["hey can u set a timer for half an hour", 30],
    ["set timer 1 hour 30 minutes", 90], ["set a timer for an hour and a half", 90], ["timer for 1.5 hours", 90], ["set a 10-min timer for the pasta", 10, "the pasta"], ["set a 10-min timer for my nap please", 10, "my nap"], ["timer for 3 min for soft eggs", 3, "soft eggs"], ["set me a timer for twenty-five minutes please", 25],
    ["[Voice note] Set a timer for two hours.", 120], ["10m timer thx", 10],
  ] as const) assert.deepEqual(timerFor(text), { minutes, ...(what ? { what } : {}) }, text);
  for (const text of ["set a timer for 5", "cancel the timer", "how long is left on my timer", "set a timer for 5 min and text my mom", "set a timer for 45 seconds", "set a timer for 7am", "what's a good timer app", "timer",
    "set 2 timers for 5 and 10 min", "don't set a timer for 5 min", "set a timer for 0 minutes", "set a timer for 5 min every day", "remind me in 5 min to call mom", "set a 5 min timer for the pasta then tell me a joke"]) assert.equal(timerFor(text), undefined, text);
});
