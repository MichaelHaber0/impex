// What a new user ran into on the public line when made-up conversations were held with it on live free models (ADR-0366):
// turns that ended without an answer. Mocked: the models are scripts and the web is a stub; SQLite is real. No network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test, type TestContext } from "node:test";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { sayWhen } from "../../src/public/clock.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { searchTiming } from "../../src/tools/builtin/web-search.ts";

searchTiming.gapMs = 0;
searchTiming.retryDelayMs = 0;

type Step = { text?: string; tools?: [string, object][] };
/** `can`: is this tool offered now? `n`: the model calls so far, this one included. */
type Script = (o: { req: AdapterRequest; can: (tool: string) => boolean; last: string; n: number }) => Step;

const page = `<html>${["one", "two"].map((n) => `<div><a class="result__a" href="https://${n}.example/hours">Costco hours ${n}</a><a class="result__snippet" href="https://${n}.example/hours">Sunday 10 AM to 6 PM</a></div>`).join("")}</html>`;

function chat(t: TestContext, script: Script, models = ["a", "b", "c"]) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const clock = { ahead: 0 };
  const now = () => Date.now() + clock.ahead;
  const asked: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: "/nonexistent", memoryLimit: 1e12, now,
    webFetch: (async () => new Response(page, { headers: { "content-type": "text/html" } })) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 1e9 } }],
    candidates: models.map((model) => ({ provider: "groq", model, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true })),
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest);
      const r = script({ req, can: (tool) => Boolean(req.tools?.some((x) => x.name === tool)), last: req.messages.at(-1)!.text, n: asked.length });
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("omar@example.com", "hash", now())!;
  platform.store.provision(account, now());
  const conversation = platform.store.tenant(account).conversations()[0]!.id;
  t.after(() => accounts.close());
  return { platform, account, conversation, asked, clock, say: (text: string) => platform.chat.turn(account, conversation, text), history: () => platform.store.tenant(account).messages(conversation).map((m) => m.text) };
}

// ---- E-1440: every turn ends with an answer ----

test("E-1440: a turn whose models never stop using tools still ends with an answer, written from what the tools gave", async (t) => {
  const s = chat(t, ({ req, last }) => {
    if (req.tools?.length) return { tools: [["search_memory", { query: `costco ${last.length}` }]] };
    return { text: "Costco closes at 6 PM on Sundays." };
  });
  const r = await s.say("what time does costco close on sunday");
  assert.equal(r.reply, "Costco closes at 6 PM on Sundays.");
  const last = s.asked.at(-1)!;
  assert.ok(!last.messages.some((m) => m.role === "tool" || m.toolCalls?.length), "a model that takes no tools can read it");
  assert.match(last.messages.at(-1)!.text, /what time does costco close on sunday[\s\S]*search_memory[\s\S]*Nothing found/);
  assert.equal(s.history().at(-1), "Costco closes at 6 PM on Sundays.");
});

test("E-1440: looking things up ends after four rounds, so the same turn can still make the file it was asked for", async (t) => {
  const s = chat(t, ({ can, n }) => {
    if (can("web_search")) return { tools: [["web_search", { query: `dog walking prices ${n}` }]] };
    if (can("make_spreadsheet") && !s.asked.at(-1)!.messages.some((m) => /Made prices/.test(m.text))) return { tools: [["make_spreadsheet", { filename: "prices", columns: ["Who", "Price"], rows: [["One", "$25"]] }]] };
    return { text: "Here is the table." };
  });
  const r = await s.say("compare dog walkers in Portland and send me a spreadsheet");
  assert.deepEqual([r.reply, r.files?.map((f) => f.name)], ["Here is the table.", ["prices.xlsx"]]);
  assert.equal(s.asked.filter((q) => q.tools?.some((x) => x.name === "web_search")).length, 4);
});

test("E-1440: a look-up that is no longer offered is not run either, and says so", async (t) => {
  const s = chat(t, ({ n, last }) => /no more look-ups/i.test(last) ? { text: "From what I found: 6 PM." } : { tools: [["web_search", { query: `hours ${n}` }]] });
  assert.equal((await s.say("costco sunday hours")).reply, "From what I found: 6 PM.");
  assert.equal(s.asked.length, 6, "four look-ups, one refused, one answer");
});

test("E-1440: after a minute of looking things up the turn answers with what it has", async (t) => {
  const s = chat(t, ({ can, n }) => {
    if (!can("web_search")) return { text: "It closes at 6 PM." };
    s.clock.ahead += 40_000; // a slow model
    return { tools: [["web_search", { query: `hours ${n}` }]] };
  });
  assert.equal((await s.say("costco sunday hours")).reply, "It closes at 6 PM.");
  assert.equal(s.asked.length, 3);
});

test("E-1440: words beside a tool call are not the answer, and an empty answer is not one either", async (t) => {
  const s = chat(t, ({ req, n }) => {
    if (req.tools?.length) return { text: "Let me look that up for you.", tools: [["calculate", { expression: `${n}+1` }]] };
    return n === 7 ? { text: " " } : { text: "It is 8." };
  });
  assert.equal((await s.say("add it all up")).reply, "It is 8.");
  const empty = chat(t, ({ n }) => ({ text: n === 1 ? "" : "Hi! What can I do for you?" }));
  assert.equal((await empty.say("hey")).reply, "Hi! What can I do for you?");
});

test("E-1440: when no model is left to write the answer, the person reads what was really done", async (t) => {
  const s = chat(t, ({ n }) => {
    if (n === 1) return { tools: [["set_reminder", { text: "Pick up my prescription", in_minutes: 30 }]] };
    throw new ProviderFailure("model broker: provider", { status: 502 });
  });
  const r = await s.say("remind me to pick up my prescription in 30 min, and what time does costco close");
  assert.match(r.reply, /Pick up my prescription/);
  assert.match(r.reply, /in 30 minutes/);
  assert.match(r.reply, /couldn't finish|could not finish/i);
  assert.doesNotMatch(r.reply, /try again\.$|\bid\b|\d{4}-\d\d-\d\d/i);
  assert.equal(s.history().at(-1), r.reply, "the next message knows it was done");
});

// ---- E-1446: times and ids in a person's words ----

const NOW = Date.parse("2026-12-22T23:09:00Z"); // 4:09 PM in Denver, a Tuesday
const denver = "America/Denver";

test("E-1446: a time is said on the person's own clock, or as how long from now while their zone is not known; never in UTC", () => {
  const at = (iso: string) => Date.parse(iso);
  assert.equal(sayWhen(at("2026-12-22T23:29:00Z"), NOW, undefined), "in 20 minutes");
  assert.equal(sayWhen(at("2026-12-23T01:24:00Z"), NOW, undefined), "in 2 hours 15 minutes");
  assert.equal(sayWhen(at("2026-12-27T23:09:00Z"), NOW, undefined), "in 5 days");
  assert.equal(sayWhen(at("2026-12-22T23:29:00Z"), NOW, denver), "today at 4:29 PM (in 20 minutes)");
  assert.equal(sayWhen(at("2026-12-23T01:00:00Z"), NOW, denver), "today at 6:00 PM", "already tomorrow in UTC, still today for them");
  assert.equal(sayWhen(at("2026-12-23T16:00:00Z"), NOW, denver), "tomorrow at 9:00 AM");
  assert.equal(sayWhen(at("2026-12-25T16:00:00Z"), NOW, denver), "Friday at 9:00 AM");
  assert.equal(sayWhen(at("2027-01-05T16:00:00Z"), NOW, denver), "Tue, Jan 5 at 9:00 AM");
});

test("E-1446: ids and UTC times never reach the person, even when a model repeats a tool's result word for word", async (t) => {
  const s = chat(t, ({ req, n }) => {
    const tool = req.messages.findLast((m) => m.role === "tool");
    if (tool && req.messages.at(-1) === tool) return { text: tool.text };
    if (n === 1) return { tools: [["set_reminder", { text: "Move the laundry", in_minutes: 20 }]] };
    if (/what/.test(req.messages.at(-1)!.text)) return { tools: [["list_reminders", {}]] };
    return { tools: [["cancel_reminder", { id: s.platform.jobs.waiting(s.account, "reminder")[0]!.id.slice(0, 8) }]] };
  });
  const id = () => s.platform.jobs.waiting(s.account, "reminder")[0]!.id.slice(0, 8);
  const set = await s.say("remind me in 20 min to move the laundry");
  assert.match(set.reply, /^Reminder set: “Move the laundry”, in 20 minutes\./);
  const list = await s.say("what reminders do i have");
  assert.match(list.reply, /“Move the laundry”, in 20 minutes/);
  for (const r of [set.reply, list.reply]) { assert.ok(!r.includes(id()), r); assert.doesNotMatch(r, /\bid\b|UTC|\d{4}-\d\d-\d\d/i); }
  assert.match((await s.say("cancel it")).reply, /Cancelled the reminder “Move the laundry”/);
  assert.equal(s.platform.jobs.waiting(s.account, "reminder").length, 0, "the model still had the id to work with");
});

test("E-1446: a clock time is not guessed while the person's zone is unknown", async (t) => {
  const s = chat(t, ({ req, last }) => req.messages.at(-1)!.role === "tool" ? { text: /Ask which city/.test(last) ? "Which city are you in?" : "Set." }
    : { tools: [["set_reminder", { text: "Call Rosa", at: new Date(Date.now() + 7_200_000).toISOString() }]] });
  assert.equal((await s.say("remind me at 6 to call rosa")).reply, "Which city are you in?");
  assert.equal(s.platform.jobs.waiting(s.account, "reminder").length, 0);
  s.platform.state.set(s.account, "zone", denver);
  assert.equal((await s.say("denver")).reply, "Set.");
  assert.equal(s.platform.jobs.waiting(s.account, "reminder").length, 1);
});

test("E-1447: a corrected time moves the reminder, a second one is added, and a repeated old request changes nothing", async (t) => {
  let calls: [string, object][] = [];
  const s = chat(t, ({ req }) => req.messages.at(-1)!.role === "tool" ? { text: "ok" } : { tools: calls });
  const due = () => s.platform.jobs.waiting<{ text: string }>(s.account, "reminder").map((j) => `${j.payload.text} ${Math.round((j.runAt - Date.now()) / 60_000)}`);
  const says = async (text: string, ...minutes: number[]) => { calls = minutes.map((m) => ["set_reminder", { text: "Call my mom", in_minutes: m }]); await s.say(text); return due(); };
  assert.deepEqual(await says("remind me in 20 min to call my mom", 20), ["Call my mom 20"]);
  assert.deepEqual(await says("actually 30 min", 30), ["Call my mom 30"], "moved, not kept at the old time and not doubled");
  assert.deepEqual(await says("thanks!", 25), ["Call my mom 30"], "the old request read again from the history");
  assert.deepEqual(await says("make it tomorrow instead", 1_440), ["Call my mom 1440"]);
  assert.deepEqual(await says("also remind me in an hour to call my mom", 60), ["Call my mom 60", "Call my mom 1440"]);
  assert.deepEqual(await says("remind me in 90 minutes to call my mom", 90), ["Call my mom 60", "Call my mom 90", "Call my mom 1440"], "asked for in full: one more, never one lost");
  const two = chat(t, ({ req }) => req.messages.at(-1)!.role === "tool" ? { text: "ok" } : { tools: [["set_reminder", { text: "Drink water", in_minutes: 60 }], ["set_reminder", { text: "Drink water", in_minutes: 120 }]] });
  await two.say("remind me to drink water in 1 hour and in 2 hours");
  assert.equal(two.platform.jobs.waiting(two.account, "reminder").length, 2, "both were asked for in one message");
});
