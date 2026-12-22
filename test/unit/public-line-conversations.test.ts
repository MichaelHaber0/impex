// What a new user ran into on the public number when made-up conversations were held with it on live free models (ADR-0366),
// checked on the whole line: what is asked for by text is what comes back by text. Mocked: scripted models, stub Photon.
import assert from "node:assert/strict";
import { test } from "node:test";
import { alice, origin, setup } from "./public-line-helper.ts";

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
