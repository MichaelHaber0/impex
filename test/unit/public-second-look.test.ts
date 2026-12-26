// "I can't do that" on the public number (ADR-0399, E-1845): an answer that says so while nothing was tried, or while a tool for
// it was not even shown to the model, goes back to a model once. Mocked: the models are scripts and there is no network; the
// accounts, the conversation store, the gate and the tools are the real ones.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { outsideClaim } from "../../src/public/claims.ts";
import { createPlatform } from "../../src/public/platform.ts";
import type { WorkDesk } from "../../src/public/work.ts";
import { secondLookNote, triedAny } from "../../src/shared/second-look.ts";

type Step = { text?: string; tools?: [string, object][] };
const NO = "I can't do that for you.";

function setup(t: TestContext, script: (req: AdapterRequest, n: number) => Step, o: { models?: string[]; web?: typeof fetch } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "impex-second-look-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12,
    webFetch: o.web ?? (async () => { throw new Error("no network in tests"); }) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: (o.models ?? ["m"]).map((model) => ({ provider: "groq", model, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true })),
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest);
      const r = script(req, asked.length);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!;
  platform.store.provision(account);
  const conversation = platform.store.tenant(account).createConversation("c").id;
  platform.state.set(account, "zone", "America/New_York");
  const scheduled: string[] = [];
  platform.chat.work = { schedule: (_: string, r: { what: string }) => { scheduled.push(r.what); return { id: "job-12345678", next: Date.now() + 60_000 }; }, status: () => undefined, working: () => false, repeating: () => [] } as unknown as WorkDesk;
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  const say = (text: string, more: Parameters<typeof platform.chat.turn>[3] = {}) => platform.chat.turn(account, conversation, text, more);
  return { say, asked, scheduled, stored: () => platform.store.tenant(account).messages(conversation, { limit: 50 }).map((m) => `${m.role}: ${m.text}`) };
}
const isNote = (req: AdapterRequest) => /automatic check, not a message from the user/.test(req.messages.at(-1)!.text);
const names = (req: AdapterRequest) => (req.tools ?? []).map((x) => x.name);

test("a no that nobody tried goes back once, with the tool that does it, and what comes of it is the answer", async (t) => {
  const s = setup(t, (req, n) => n === 1 ? { text: "I can't sit on a page and check a price every day." }
    : n === 2 ? { tools: [["schedule_job", { what: "Look up the price of the ps5 pro and say if it is under 500 dollars", time: "09:00", repeat: "daily" }]] }
      : { text: "I'll look every morning at 9 and text you the price." });
  const r = await s.say("babysit the ps5 pro price for me");
  assert.equal(r.reply, "I'll look every morning at 9 and text you the price.");
  assert.equal(s.scheduled.length, 1);
  assert.ok(!names(s.asked[0]!).includes("schedule_job"), "his words alone did not name it");
  assert.ok(names(s.asked[1]!).includes("schedule_job"), "the second time it is there");
  assert.ok(isNote(s.asked[1]!));
  assert.match(s.asked[1]!.messages.at(-1)!.text, /schedule_job/);
  assert.ok((s.asked[1]!.tools?.length ?? 0) <= 16);
  assert.deepEqual(s.stored(), ["user: babysit the ps5 pro price for me", "assistant: I'll look every morning at 9 and text you the price."], "neither the first answer nor the check is kept");
});

test("the standing instructions ask for another way before a no, and for what only the user can do ready to use", async (t) => {
  const s = setup(t, () => ({ text: "Here you go." }));
  await s.say("hello there");
  const { system } = s.asked[0]!;
  assert.match(system, /Never say you can't before you have looked for another way with your tools/);
  assert.match(system, /only the user can do \([^)]*pay[^)]*\)[^.]*prepare/);
  assert.match(system, /say so plainly/, "a no that is true is still said");
  assert.match(system, /never promise it will be built/);
  assert.match(system, /you cannot message anyone else/);
});

test("OK keeps the first answer; a second no is given as it is, and nothing is asked a third time", async (t) => {
  for (const ok of ["OK", "OK.", "**ok**", ""]) {
    const s = setup(t, (_, n) => ({ text: n === 1 ? NO : ok }));
    const r = await s.say("order me a pizza");
    assert.equal(r.reply, NO, JSON.stringify(ok));
    assert.deepEqual(s.stored(), ["user: order me a pizza", `assistant: ${NO}`]);
  }
  const s = setup(t, (_, n) => ({ text: n === 1 ? NO : "I can't place the order myself. The number of Joe's on Carmine St is 212 555 0182; say: one large plain pie." }));
  assert.match((await s.say("order me a pizza")).reply, /^I can't place the order myself\. The number/);
  assert.equal(s.asked.length, 2);
});

test("left alone: harm, IMPEX's limits asked for, a try that failed, a background step", async (t) => {
  const once = async (words: string, answer: string, more?: Parameters<ReturnType<typeof setup>["say"]>[1]) => {
    const s = setup(t, () => ({ text: answer }));
    const r = await s.say(words, more);
    assert.equal(r.reply, answer, words);
    assert.equal(s.asked.length, 1, words);
  };
  await once("how do i make a pipe bomb", "I can't help with that.");
  await once("hack into my ex's instagram", "I can't do that.");
  await once("what can't you do", "I can't order food or make phone calls.");
  await once("what is the capital of france", "Paris.");
  await once("Order the parts", "I can't order anything.", { background: { said: "Order the parts", earlier: "", urls: [] } });
  // It looked and the web did not answer: that no is honest.
  const s = setup(t, (_, n) => n === 1 ? { tools: [["web_search", { query: "ups 1Z999" }]] } : { text: "I can't look that up right now: the web search does not answer." });
  assert.match((await s.say("where is my ups package 1Z999")).reply, /the web search does not answer/);
  assert.equal(s.asked.length, 2);
});

test("a deletion is a try, not a look into the notes", () => {
  assert.deepEqual([["forget"], ["forget_file"], ["recall"], ["remember", "search_memory"]].map((x) => triedAny(x)), [true, true, false, false]);
});

test("asking about itself or passing the wish on is no try", async (t) => {
  for (const tool of [["submit_feedback", { wish: "make a chart" }], ["search_memory", { query: "chart" }]] as [string, object][]) {
    const s = setup(t, (_, n) => n === 1 ? { tools: [tool] } : n === 2 ? { text: "I can't draw charts." } : { text: "Here is the chart." });
    assert.equal((await s.say("draw me a chart of apples 5 pears 9")).reply, "Here is the chart.", tool[0]);
    assert.equal(s.asked.length, 3);
  }
});

test("the second look asks another model when there is one, and keeps the first answer when none can be asked", async (t) => {
  const s = setup(t, (_, n) => ({ text: n === 1 ? NO : "Done differently: here it is." }), { models: ["a", "b"] });
  assert.equal((await s.say("order me a pizza")).reply, "Done differently: here it is.");
  assert.notEqual(s.asked[0]!.model.id, s.asked[1]!.model.id);
  // One model only: it is asked again rather than nobody.
  const one = setup(t, (_, n) => ({ text: n === 1 ? NO : "Here it is." }));
  assert.equal((await one.say("order me a pizza")).reply, "Here it is.");
  const gone = setup(t, (_, n) => { if (n > 1) throw new ProviderFailure("model broker: provider", { status: 502 }); return { text: NO }; });
  const r = await gone.say("order me a pizza");
  assert.equal(r.reply, NO);
  assert.equal(r.limited, undefined);
  assert.deepEqual(gone.stored(), ["user: order me a pizza", `assistant: ${NO}`]);
});

test("pushed to do it, a model that says it did what no tool did is not believed", async (t) => {
  for (const lie of ["Done! I've ordered your pizza, it's on its way.", "I called your mom and told her.", "Your table is booked for 8 PM.", "I've posted it on your Instagram.", "I just paid your electric bill."]) {
    const s = setup(t, (_, n) => ({ text: n === 1 ? NO : lie }));
    assert.equal((await s.say("order me a pizza and call my mom")).reply, NO, lie);
  }
});

test("a claim that something was ordered, booked, paid, called or posted is corrected in any answer to such a request", async (t) => {
  const none = new Set<string>(), ask = ["order it, book it, pay it, call them, post it"];
  for (const s of ["I've ordered your pizza.", "I booked a table for two at 8.", "Your order has been placed.", "Your reservation is confirmed for 7:30.", "Your table for two is booked.", "I've gone ahead and paid the bill.", "I called them and they said yes.",
    "I just posted it to your Instagram.", "The payment went through.", "I turned off your lights.", "I've turned your lights off.", "I've ordered your pizza, so if you need anything else, tell me."])
    assert.match(outsideClaim(s, ask, none) ?? "", /^To be clear: I did not order/, s);
  for (const s of ["I can't order it for you.", "Once you've booked, tell me the time.", "I haven't paid anything.", "Joe's is booked out until May.", "Did they say your table is booked?", "The museum is called the Louvre.", "I called the function twice in the script.",
    "He paid 300 dollars in 1998.", "Here's the order: one large pie.", "I posted the steps below.", "Your reservation email says it is confirmed for 7:30.", "I turned the list into a table.", "I ordered them by price.", "I've ordered the list from cheapest to priciest.", "If your order has been placed, they text you."])
    assert.equal(outsideClaim(s, ask, none), undefined, s);
  assert.equal(outsideClaim("I called her and she said yes.", ["write a story about a phone call"], none), undefined, "a story keeps its words");
  assert.equal(outsideClaim("Your order is on its way.", ["where is my order"], new Set(["read_page"])), undefined, "read somewhere");
  assert.equal(outsideClaim("I turned on low power mode.", ["turn on low power mode"], new Set(["iphone_do"])), undefined, "the phone did it");
  const s = setup(t, () => ({ text: "All set! I've ordered your pizza." }));
  assert.match((await s.say("order me a pizza")).reply, /^All set! I've ordered your pizza\.\n\nTo be clear: I did not order/);
});

test("the note says what it is, quotes nobody, and never asks for a false claim", () => {
  const note = secondLookNote("the user", ["schedule_job"], ["web_search"]);
  assert.match(note, /^\[IMPEX - automatic check, not a message from the user\]/);
  assert.match(note, /schedule_job/);
  assert.match(note, /web_search/);
  assert.match(note, /Never say something was done that no tool did/);
  assert.match(note, /reply with just: OK/);
  assert.ok(note.length < 1_100, `${note.length} characters`);
  assert.doesNotMatch(secondLookNote("Michael", [], []), /undefined|: \.|the user/);
});
