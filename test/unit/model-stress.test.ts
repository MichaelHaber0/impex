// The stress test of IMPEX's own models (ADR-0398, E-1840). The models here are scripted, on a clock that jumps from one
// wait to the next; they read the questions the way a model would, so a question that cannot be answered fails the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageOf, planStress, runStress, stressAnswer, stressRests, stressText, type StressCall, type StressModel, type StressReply, type StressReport } from "../../src/models/stress.ts";
import type { ProbeReply, ProbeRequest } from "../../src/models/scout.ts";

function clock() {
  let t = 1_800_000_000_000;
  const start = t;
  const timers: Array<{ at: number; go: () => void }> = [];
  const sleep = (ms: number) => new Promise<void>((go) => void timers.push({ at: t + ms, go }));
  async function run<T>(p: Promise<T>): Promise<T> {
    let done = false;
    const end = p.finally(() => (done = true));
    end.catch(() => {});
    while (!done) {
      for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
      if (done) break;
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift();
      if (!next) throw new Error("the test waits for something that never comes");
      t = Math.max(t, next.at);
      next.go();
    }
    return end;
  }
  return { now: () => t, spent: () => t - start, sleep, run };
}

const model = (name: string, more: Partial<StressModel> = {}): StressModel => {
  const [provider, id] = name.split("/") as [string, string];
  return { provider, model: id, service: provider[0]!.toUpperCase() + provider.slice(1), tools: true, ...more };
};

/** Reads the question like a model: the big job by its marked orders, a quick one by its sum. */
function solve(req: ProbeRequest): { a: number; b: number; big: boolean } {
  const text = req.messages.at(-1)!.text;
  const rush = [...text.matchAll(/^Order \d+: (\d+) boxes .*RUSH$/gm)].map((m) => Number(m[1]));
  if (rush.length) return { a: rush[0]!, b: rush[1]!, big: true };
  const sum = /(\d+) \+ (\d+)/.exec(text)!;
  return { a: Number(sum[1]), b: Number(sum[2]), big: false };
}
const right = (req: ProbeRequest, ms: number): ProbeReply => {
  const { a, b, big } = solve(req);
  return big && req.tools.length ? { ok: true, text: "", ms, toolCalls: [{ id: "1", name: "add", input: { a, b } }] } : { ok: true, text: String(a + b), ms };
};
const fail = (kind: Extract<ProbeReply, { ok: false }>["kind"], message = "", more: object = {}): StressReply => ({ ok: false, kind, message, ms: 50, ...more });

type Script = (req: ProbeRequest, nth: number, big: boolean) => StressReply | Promise<StressReply>;
/** Scripted models; `log` holds every call with its start, its end and what was asked. */
function models(c: ReturnType<typeof clock>, scripts: Record<string, Script | number>) {
  const log: Array<{ key: string; big: boolean; from: number; to: number; req: ProbeRequest }> = [];
  const asked = new Map<string, number>();
  const call: StressCall = async (provider, id, req) => {
    const key = `${provider}/${id}`;
    const nth = (asked.get(key) ?? 0) + 1;
    asked.set(key, nth);
    const { big } = solve(req);
    const entry = { key, big, from: c.now(), to: c.now(), req };
    log.push(entry);
    const s = scripts[key] ?? 1_000;
    const reply = typeof s === "number" ? right(req, s) : await s(req, nth, big);
    await c.sleep(reply.ms);
    entry.to = c.now();
    return reply;
  };
  return { call, log, count: (key: string) => asked.get(key) ?? 0 };
}
const test1 = async (list: StressModel[], scripts: Record<string, Script | number> = {}, more: object = {}) => {
  const c = clock();
  const m = models(c, scripts);
  const report = await c.run(runStress({ models: list, call: m.call, now: c.now, sleep: c.sleep, ...more }));
  return { report, ...m, c, one: report.results[0]! };
};

test("a healthy model gets one full-size job with a tool, then quick questions all at once", async () => {
  const { report, log, one } = await test1([model("groq/a")], { "groq/a": 1_200 });
  assert.deepEqual({ state: one.state, right: one.right, asked: one.asked, ms: one.ms }, { state: "works", right: 4, asked: 4, ms: 1_200 });
  assert.equal(report.calls, 4);
  const [big, ...quick] = log;
  assert.ok(big!.big && big!.req.tools.some((t) => t.name === "add"));
  const size = big!.req.messages[0]!.text.length;
  assert.ok(size > 10_000 && size < 13_000, `${size} characters is not a real step of IMPEX's work`);
  assert.equal(quick.length, 3);
  assert.ok(quick.every((q) => q.from === quick[0]!.from && q.from >= big!.to), "the quick questions do not come at once");
  assert.equal(new Set(quick.map((q) => q.req.messages[0]!.text)).size, 3, "the same question three times proves less than three questions");
});

test("the numbers are new in every run, so a model that always says the same fails", async () => {
  // 7: smaller than any sum it is asked. "42" was right by chance in one run of 120.
  const { log, one } = await test1([model("groq/a")], { "groq/a": () => ({ ok: true, text: "7", ms: 100 }) });
  const again = await test1([model("groq/a")]);
  assert.notEqual(log[0]!.req.messages[0]!.text, again.log[0]!.req.messages[0]!.text);
  assert.equal(one.state, "down");
  assert.match(one.why!, /wrong|tool/);
});

test("a model that carries no tools does the job in words", async () => {
  const { log, one } = await test1([model("horde/a", { tools: false })]);
  assert.equal(log[0]!.req.tools.length, 0);
  assert.equal(one.state, "works");
  const { one: comma } = await test1([model("horde/a", { tools: false })], { "horde/a": (req) => ({ ok: true, text: `The sum is ${(solve(req).a + solve(req).b).toLocaleString("en-US")}.`, ms: 10 }) });
  assert.equal(comma.state, "works", "1,234 is 1234");
});

test("a model that was handed a tool and does not use it is no help in IMPEX's work", async () => {
  const { one } = await test1([model("groq/a")], { "groq/a": (req) => ({ ok: true, text: String(solve(req).a + solve(req).b), ms: 10 }) });
  assert.equal(one.state, "shaky");
  assert.equal(one.right, 3);
  assert.match(one.why!, /tool/);
});

test("a slow model and a model that answers one of its questions wrong are told apart from a good one", async () => {
  const { report } = await test1([model("a/slow"), model("b/shaky")], { "a/slow": 25_000, "b/shaky": (req, nth) => (nth === 3 ? { ok: true, text: "7", ms: 900 } : right(req, 900)) });
  const [slow, shaky] = report.results;
  assert.equal(slow!.state, "slow");
  assert.deepEqual([shaky!.state, shaky!.right, shaky!.asked], ["shaky", 3, 4]);
  assert.match(shaky!.why!, /wrong/);
});

test("a model that refuses a full-size job is asked a short question before it is written off", async () => {
  const { one, log } = await test1([model("pollinations/a")], { "pollinations/a": (req, _n, big) => (big ? fail("TOO_LARGE", "413: too long") : right(req, 700)) });
  assert.equal(one.state, "limited");
  assert.match(one.why!, /too long|full-size/);
  assert.equal(log.length, 2);
  const dead = await test1([model("pollinations/a")], { "pollinations/a": (_r, _n, big) => (big ? fail("TOO_LARGE") : fail("CONFIG", "gone", { status: 404 })) });
  assert.equal(dead.one.state, "down");
});

test("a short rate limit is waited out once, a long one is not", async () => {
  const short = await test1([model("groq/a")], { "groq/a": (req, nth) => (nth === 1 ? fail("RATE_LIMIT", "429: Please try again in 9.7s") : right(req, 500)) });
  assert.equal(short.one.state, "works");
  assert.ok(short.log[1]!.from - short.log[0]!.to >= 9_700);
  const long = await test1([model("groq/a")], { "groq/a": () => fail("RATE_LIMIT", "429: tokens per day (TPD): Limit 200000, Used 199990. Please try again in 3h2m1s") });
  assert.equal(long.log.length, 1);
  assert.equal(long.one.state, "limited");
  assert.equal(long.one.right, 0);
  assert.match(long.one.why!, /free/);
});

test("questions its free limit stops are not wrong answers", async () => {
  const { one } = await test1([model("ovh/a")], { "ovh/a": (req, nth) => (nth > 2 ? fail("RATE_LIMIT", "429: slow down") : right(req, 800)) });
  assert.deepEqual([one.state, one.right, one.asked], ["limited", 2, 4]);
  assert.match(one.why!, /limit/);
});

test("an allowance all of a provider's models share ends the test for that provider only", async () => {
  const out = fail("RATE_LIMIT", "429: Rate limit exceeded: free-models-per-day");
  const { report, count } = await test1([model("openrouter/a"), model("openrouter/b"), model("groq/a")], { "openrouter/a": () => out, "openrouter/b": () => out });
  assert.equal(count("openrouter/b"), 0);
  assert.equal(report.results[1]!.state, "untested");
  assert.equal(report.results[2]!.state, "works");
});

test("a hiccup of the service gets one more try, a second failure is the result", async () => {
  const once = await test1([model("kilo/a")], { "kilo/a": (req, nth) => (nth === 1 ? fail("SERVER", "502", { status: 502 }) : right(req, 500)) });
  assert.equal(once.one.state, "works");
  const twice = await test1([model("kilo/a")], { "kilo/a": () => fail("SERVER", "503", { status: 503 }) });
  assert.equal(twice.log.length, 2, "and no quick questions to a service that is down");
  assert.equal(twice.one.state, "down");
  assert.match(twice.one.why!, /503/);
});

test("what a model answers with is told in words a person understands", async () => {
  const why = async (reply: ProbeReply) => (await test1([model("x/a")], { "x/a": () => reply })).one;
  const timeout = await why(fail("TIMEOUT", "timed out"));
  assert.equal(timeout.state, "down");
  assert.match(timeout.why!, /no answer within 60 seconds/);
  assert.match((await why(fail("CONFIG", "model not found", { status: 404 }))).why!, /no longer offered|not offered/);
  assert.match((await why(fail("AUTH", "401"))).why!, /key/);
  assert.match((await why(fail("BILLING", "402"))).why!, /money|payment|paid/);
  assert.match((await why({ ok: true, text: "", ms: 5 })).why!, /empty|nothing/);
  for (const w of [timeout.why!]) assert.doesNotMatch(w, /TIMEOUT|undefined/);
});

test("a time-out is told with the time that was waited, not with the longest one there is", async () => {
  const { one } = await test1([model("groq/a")], { "groq/a": () => fail("TIMEOUT", "", { ms: 25_300 }) });
  assert.match(one.why!, /no answer within 25 seconds/);
});

test("a model that was never asked after all is not down: the caller's reason stands, and its provider's other models are tried", async () => {
  const { report, count } = await test1([model("groq/a"), model("groq/b")], { "groq/a": () => fail("CONFIG", "", { unasked: true, why: "not allowed on this server" }) });
  assert.deepEqual({ ...report.results[0]!, provider: "", model: "", service: "" }, { provider: "", model: "", service: "", state: "untested", right: 0, asked: 0, why: "not allowed on this server" });
  assert.equal(count("groq/a"), 1);
  assert.equal(report.results[1]!.state, "works");
  assert.match(stressText(report), /Not tested:\nGroq a: not allowed on this server/);
});

test("a reason that holds for the whole provider is found out once, and told once with the time it is over", async () => {
  const until = 5 * 3_600_000;
  const { report, count } = await test1([model("groq/a"), model("groq/b"), model("ovh/c")], { "groq/a": () => fail("RATE_LIMIT", "", { unasked: true, all: true, why: "the shared free allowance is used up for today", retryAfterMs: until }) });
  assert.equal(count("groq/a"), 1);
  assert.equal(count("groq/b"), 0);
  assert.equal(report.results[2]!.state, "works");
  assert.match(stressText(report), /Not tested:\nGroq, 2 models: the shared free allowance is used up for today \(back in 5 h\)/);
});

test("a place that is free again in a moment is waited for, also when nothing was sent", async () => {
  const { one, count } = await test1([model("groq/a")], { "groq/a": (req, nth) => (nth === 1 ? fail("RATE_LIMIT", "", { unasked: true, why: "busy", retryAfterMs: 4_000 }) : right(req, 500)) });
  assert.equal(one.state, "works");
  assert.equal(count("groq/a"), 5);
});

test("a call that breaks is a failed call, not the end of the test", async () => {
  const { report } = await test1([model("a/x"), model("b/y")], { "a/x": () => { throw new Error("boom"); } });
  assert.deepEqual(report.results.map((r) => r.state), ["down", "works"]);
});

test("providers are tested side by side, the models of one provider one after another", async () => {
  const { log, c } = await test1([model("a/1"), model("a/2"), model("b/1"), model("c/1")], { "a/1": 5_000, "a/2": 5_000, "b/1": 5_000, "c/1": 5_000 });
  const first = (key: string) => log.find((l) => l.key === key)!;
  assert.equal(first("a/1").from, first("b/1").from);
  assert.equal(first("a/1").from, first("c/1").from);
  assert.ok(first("a/2").from >= Math.max(...log.filter((l) => l.key === "a/1").map((l) => l.to)));
  assert.ok(c.spent() < 30_000, `${c.spent()} ms`);
});

test("the test ends after its time: what was not reached is said, not guessed", async () => {
  const hang: Script = () => ({ ok: false, kind: "TIMEOUT", message: "", ms: 60_000 });
  const list = Array.from({ length: 12 }, (_, i) => model(`a/${i}`));
  const { report, c } = await test1(list, Object.fromEntries(list.map((m) => [`a/${m.model}`, hang])), { budgetMs: 240_000 });
  assert.ok(c.spent() <= 305_000, `${c.spent()} ms`);
  const missed = report.results.filter((r) => r.state === "untested");
  assert.ok(missed.length >= 6 && missed.every((r) => /time/.test(r.why!)));
});

test("stopped half way, it asks nothing more and gives what it has", async () => {
  const stop = new AbortController();
  const c = clock();
  const m = models(c, { "a/1": (req) => right(req, 1_000), "a/2": (req) => (stop.abort(), right(req, 1_000)) });
  const report = await c.run(runStress({ models: [model("a/1"), model("a/2"), model("a/3")], call: m.call, now: c.now, sleep: c.sleep, signal: stop.signal }));
  assert.equal(report.stopped, true);
  assert.equal(m.count("a/3"), 0);
  assert.equal(report.results[0]!.state, "works");
  assert.equal(report.results[2]!.state, "untested");
});

test("progress is told at the start and after every model", async () => {
  const seen: string[] = [];
  await test1([model("a/1"), model("a/2"), model("b/1"), model("c/off", { off: "costs money" })], {}, { onProgress: (p: { done: number; total: number }) => seen.push(`${p.done}/${p.total}`) });
  assert.deepEqual(seen, ["0/3", "1/3", "2/3", "3/3"]);
  seen.length = 0;
  await test1([model("c/off", { off: "costs money" })], {}, { onProgress: () => seen.push("told") });
  assert.deepEqual(seen, [], "nothing is asked, so there is no progress");
});

// --- What it may use -----------------------------------------------------------------------------------------------

test("a paid model, a model that is off and one out of allowance are never asked, and the report says why", async () => {
  const { report, log } = await test1([
    model("anthropic/claude", { off: "costs money" }),
    model("groq/spent", { restMs: 5 * 3_600_000, restWhy: "today's free allowance is used up" }),
    model("groq/soon", { restMs: 20_000, restWhy: "this minute's free allowance is used up" }),
  ]);
  assert.deepEqual(report.results.map((r) => r.state), ["untested", "untested", "works"]);
  assert.match(report.results[0]!.why!, /costs money/);
  assert.match(report.results[1]!.why!, /used up/);
  assert.ok(log.every((l) => l.key === "groq/soon"));
  assert.ok(log[0]!.from - 1_800_000_000_000 >= 20_000, "it waits out a short rest first");
});

test("a small allowance gets few calls: by the minute, by the day, and by what the chats already used", () => {
  const calls = (more: Partial<StressModel>) => planStress([model("a/x", more)])[0]!;
  assert.equal(calls({}).calls, 4);
  assert.equal(calls({ limits: { rpm: 1 } }).calls, 1);
  assert.equal(calls({ limits: { rpm: 2 } }).calls, 2);
  assert.equal(calls({ limits: { rpd: 20 } }).calls, 2, "a tenth of the day");
  assert.equal(calls({ limits: { rpd: 100, rpm: 10 } }).calls, 4);
  const used = calls({ limits: { rpd: 100 }, used: { requests: 60, tokens: 0 } });
  assert.match(used.skip!, /half|rest/, "more than half of the day is used: the rest is for his chats");
  assert.match(calls({ limits: { tpd: 100_000 }, used: { requests: 3, tokens: 70_000 } }).skip!, /half|rest/);
});

test("models that share one small daily allowance get one call each, and only a few of them", () => {
  const plan = planStress(Array.from({ length: 30 }, (_, i) => model(`openrouter/${i}`, { shared: { requestsPerDay: 50, used: 4 } })));
  const asked = plan.filter((t) => !t.skip);
  assert.ok(asked.length >= 5 && asked.length <= 8, `${asked.length} models`);
  assert.ok(asked.every((t) => t.calls === 1));
  assert.match(plan.at(-1)!.skip!, /share/);
  const roomy = planStress(Array.from({ length: 4 }, (_, i) => model(`requesty/${i}`, { shared: { requestsPerDay: 200, used: 0 } })));
  assert.ok(roomy.every((t) => !t.skip && t.calls >= 2));
  const spent = planStress([model("openrouter/a", { shared: { requestsPerDay: 50, used: 40 } })]);
  assert.match(spent[0]!.skip!, /share|half|rest/);
});

test("a job and its reply fit what the model takes in a minute", () => {
  const groq = planStress([model("groq/a", { limits: { rpm: 10, tpm: 8_000, rpd: 100, tpd: 200_000 } })])[0]!;
  assert.equal(groq.calls, 4);
  const whole = groq.chars / 3 + groq.replyTokens + (groq.calls - 1) * (100 + groq.quickTokens);
  assert.ok(whole <= 8_000, `${Math.round(whole)} tokens in one minute of 8,000`);
  assert.ok(groq.chars >= 10_000 && groq.replyTokens >= 800);
  const small = planStress([model("x/a", { requestChars: 14_000 })])[0]!;
  assert.ok(small.chars <= 13_000);
  assert.ok(planStress([model("x/a", { replyCap: 1_000 })])[0]!.replyTokens <= 1_000);
  assert.ok(planStress([model("x/a")])[0]!.replyTokens >= 2_048, "a model that thinks first needs room to think");
});

// --- What comes out of it ------------------------------------------------------------------------------------------

const report = (over: Partial<StressReport> = {}): StressReport => ({
  at: Date.UTC(2026, 11, 24, 1, 0), ms: 152_000, calls: 41,
  results: [
    { provider: "groq", model: "openai/gpt-oss-20b", service: "Groq", state: "works", right: 4, asked: 4, ms: 812 },
    { provider: "groq", model: "openai/gpt-oss-120b", service: "Groq", state: "works", right: 4, asked: 4, ms: 1_240 },
    { provider: "gemini", model: "gemini-3-flash", service: "Gemini", state: "slow", right: 4, asked: 4, ms: 23_400 },
    { provider: "ovh", model: "Qwen3-32B", service: "OVHcloud", state: "limited", right: 1, asked: 2, ms: 3_000, why: "its free limit stopped 1 question" },
    { provider: "kilo", model: "x/y:free", service: "Kilo", state: "shaky", right: 3, asked: 4, ms: 2_000, why: "1 wrong answer" },
    { provider: "llm7", model: "gemma4:31b", service: "LLM7", state: "down", right: 0, asked: 1, why: "no answer within 60 seconds" },
    { provider: "anthropic", model: "claude-sonnet-5-6", service: "Claude", state: "untested", right: 0, asked: 0, why: "costs money" },
    { provider: "openrouter", model: "a:free", service: "OpenRouter", state: "untested", right: 0, asked: 0, why: "they share 50 free requests a day" },
    { provider: "openrouter", model: "b:free", service: "OpenRouter", state: "untested", right: 0, asked: 0, why: "they share 50 free requests a day" },
  ],
  ...over,
});

test("the report says first how it went, then each model with its speed or its fault", () => {
  const text = stressText(report());
  const [first] = text.split("\n");
  assert.match(first!, /6 .*models/);
  assert.match(first!, /2 min 32 s|3 min/);
  assert.match(text, /\$0/);
  assert.match(text, /gpt-oss-20b 0\.8 s/);
  assert.match(text, /gpt-oss-120b 1\.2 s/);
  assert.match(text, /gemini-3-flash 23 s/);
  assert.match(text, /Qwen3-32B: its free limit stopped 1 question/);
  assert.match(text, /gemma4:31b: no answer within 60 seconds/);
  assert.match(text, /OpenRouter.*2.*share 50 free requests/s, "models left out for one reason are counted, not listed one by one");
  assert.match(text, /Fastest: .*gpt-oss-20b/);
  assert.ok(text.length < 1_400, `${text.length} characters on a phone`);
  assert.doesNotMatch(text, /[*#`|—]/, "plain words, the phone shows no Markdown");
  assert.doesNotMatch(text, /undefined|NaN|null/);
});

test("a test where nothing answered does not blame the models", () => {
  const all = report({ results: report().results.slice(0, 2).map((r) => ({ ...r, state: "down" as const, right: 0, why: "could not be reached" })) });
  assert.match(stressText(all), /none|no model/i);
  assert.match(stressText(all), /connection|internet/i);
  assert.deepEqual(stressRests(all), { rest: [], back: [] }, "the fault may be the connection: nobody is left out for it");
});

test("a stopped test and a test of nothing say so", () => {
  assert.match(stressText(report({ stopped: true })), /stopped/i);
  assert.match(stressText(report({ results: report().results.slice(6) })), /no model|nothing/i);
});

test("models that failed are left out for a while, models that did the work come back", () => {
  assert.deepEqual(stressRests(report()), { rest: ["llm7/gemma4:31b"], back: ["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "gemini/gemini-3-flash", "ovh/Qwen3-32B", "kilo/x/y:free"] });
});

test("times are said on the reader's clock, or from now on when it is not known", () => {
  const results = [{ ...report().results[3]!, until: report().at + 5 * 3_600_000 }, report().results[0]!];
  const r = report({ results });
  assert.match(stressText(r, { timeZone: "America/New_York" }), /back 1:00 AM/);
  assert.match(stressText(r, { now: r.at + 3_600_000 }), /back in 4 h\)/);
  assert.match(stressText(r, { now: r.at + 4.5 * 3_600_000 }), /back in 30 min\)/);
  assert.match(stressText(r, { now: r.at + 6 * 3_600_000 }), /back by now/);
});

test("the fastest is one that was right", () => {
  const [good, , slow, , shaky] = report().results;
  assert.match(stressText(report({ results: [good!, { ...shaky!, ms: 100 }] })), /Fastest: Groq gpt-oss-20b/);
  assert.match(stressText(report({ results: [slow!, { ...shaky!, ms: 100 }] })), /Fastest: Gemini gemini-3-flash/);
  assert.doesNotMatch(stressText(report({ results: [shaky!] })), /Fastest/);
});

test("models with the same fault share a line, also when their allowance is back a few minutes apart", () => {
  const limited = (model: string, inMinutes: number) => ({ ...report().results[3]!, model, why: "its free allowance is used up for now", until: report().at + inMinutes * 60_000 });
  const text = stressText(report({ results: [limited("a", 60), limited("b", 62), limited("c", 300)] }), { timeZone: "UTC" });
  assert.match(text, /OVHcloud a, b: their free allowance is used up for now \(back 2:02 AM\)\nOVHcloud c: its free allowance is used up for now \(back 6:00 AM\)/);
});

test("what follows from the result is said as long as it holds", () => {
  const r = report(), end = r.at + r.ms;
  assert.match(stressAnswer(r, { now: end }), /I leave the one that is down out of my work for 2 hours, the others take over\.$/);
  assert.doesNotMatch(stressAnswer(r, { now: end + 3 * 3_600_000 }), /I leave/);
  assert.doesNotMatch(stressAnswer(report({ results: r.results.slice(0, 2) }), { now: end }), /I leave/);
});

test("the age of a result in a word or two", () => {
  assert.deepEqual([10_000, 20 * 60_000, 89 * 60_000, 2 * 3_600_000, 7.6 * 3_600_000].map(ageOf), ["1 min", "20 min", "89 min", "2 h", "8 h"]);
});

test("a long list of models still fits a phone", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ provider: `p${i % 6}`, model: `family/some-long-model-name-${i}-instruct:free`, service: `Provider ${i % 6}`, state: "works" as const, right: 4, asked: 4, ms: 900 + i }));
  const text = stressText(report({ results: many }));
  assert.ok(text.length < 3_500, `${text.length} characters`);
  assert.match(text, /60/);
});
