// E-2155 (seen on the server 2026-12-25): one job that ran every 30 minutes used about 683,000 tokens by the early morning,
// nearly the whole day of all three Groq models, so Michael's own private chats would have failed too. FakeProvider only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLedger } from "../../src/models/limits.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { ModelError, ProviderFailure } from "../../src/models/errors.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createSchedule, repeatsOften, type Repeat } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { checkTrigger } from "../../src/scheduler/triggers.ts";
import type { AdapterResult, CatalogEntry, ChatMessage, ModelRequest, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { smallModelNote } from "../../src/brain/evidence.ts";
import { testApp } from "./helpers.ts";

const T0 = Date.parse("2026-12-25T16:00:00Z"), MIN = 60_000, HOUR = 60 * MIN;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-e2155-"));
const free = (provider: ProviderId, id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 8_192, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });

/** Models that take 10,000 tokens a request; the listed ones have a day of 200,000, as Groq's have. */
function rig(entries: CatalogEntry[], daily: string[], refuses: ProviderId[] = [], runKind?: () => object) {
  const dir = tmp(), clock = { t: T0 };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const adapter = (id: ProviderId): ProviderAdapter => ({ id, complete: async (r): Promise<AdapterResult> => { if (refuses.includes(id)) throw new ProviderFailure("Provider returned error", { status: 400 }); return { text: "ok", model: r.model.id, stopReason: "end", tokens: { input: 9_900, output: 100, cacheRead: 0, cacheWrite: 0 }, native: null }; } });
  const ledger = createLedger({ now: () => clock.t });
  for (const k of daily) ledger.limited(k, { message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 9000.", retryAfterMs: 1 });
  clock.t += 25 * HOUR; // a new day: the limit is known, nothing is used
  const router = createRouter({ candidates: entries, registry: createRegistry([...new Set(entries.map((e) => e.provider))].map(adapter)), ledger, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0, ...(runKind ? { runKind } : {}), now: () => clock.t, sleep: async (ms) => { clock.t += ms; } });
  const ask = async (n: number, more: Partial<ModelRequest>) => {
    const by: string[] = [];
    for (let i = 0; i < n; i++) {
      try { by.push((await router.complete({ system: "s", messages: [{ role: "user", text: "hello" }], maxTokens: 100, sessionId: "s", ...more })).provider); } catch { by.push("none"); }
      clock.t += 2 * MIN;
    }
    return by;
  };
  return { ask, ledger, clock };
}
const count = (by: string[], who: string) => by.filter((b) => b === who).length;

test("E-2155: background work leaves half of a day's TOKENS too, and still uses them when nothing else answers", async () => {
  const both = rig([free("groq", "g"), free("kilo", "k")], ["groq/g"]);
  assert.equal(both.ledger.limitsOf("groq/g").tpd, 200_000);
  assert.equal(count(await both.ask(16, { background: true }), "groq"), 11, "100,000 of 200,000, and what came back meanwhile");
  assert.equal(count(await both.ask(3, {}), "groq"), 3, "his own messages still get it");
  const alone = rig([free("groq", "g")], ["groq/g"]);
  assert.ok(count(await alone.ask(18, { background: true }), "groq") > 15, "a goal is not stopped while an allowance is left");
});

test("E-2155: a job that repeats often stops at three quarters of a day, and his own message is still answered", async () => {
  const a = rig([free("groq", "g")], ["groq/g"]);
  const by = await a.ask(20, { background: true, recurring: true });
  assert.equal(count(by, "groq"), 16, "150,000 of 200,000, and what came back meanwhile");
  assert.deepEqual(await a.ask(3, {}), ["groq", "groq", "groq"]);
});

test("E-2155: OpenRouter's 50 a day, shared by its models, keep their quarter too", async () => {
  const a = rig([free("openrouter", "a:free"), free("openrouter", "b:free")], []);
  assert.equal(count(await a.ask(45, { background: true, recurring: true }), "openrouter"), 38);
  assert.equal(count(await a.ask(3, {}), "openrouter"), 3);
});

test("E-2155: which jobs repeat often", () => {
  const often = (o: { repeat?: Repeat; everyMs?: number; cron?: string }) => repeatsOften({ repeat: "none", ...o }, T0);
  assert.equal(often({ everyMs: 30 * MIN }), true);
  assert.equal(often({ repeat: "hourly" }), true);
  assert.equal(often({ cron: "*/30 9-17 * * 1-5" }), true);
  assert.equal(often({ cron: "0 7 * * *" }), false);
  assert.equal(often({ cron: "0 8,20 * * *" }), false);
  assert.equal(often({ cron: "0 8,14,20 * * *" }), false);
  for (let h = 0; h < 24; h++) assert.equal(repeatsOften({ repeat: "none", cron: "0 8,12,16,20 * * *" }, T0 + h * HOUR), true, "the same at every hour");
  assert.equal(often({ repeat: "daily" }), false);
  assert.equal(often({ repeat: "weekly" }), false);
  assert.equal(often({}), false);
});

const loops = (n: number): FakeStep[] => Array.from({ length: n }, (_, i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `c${i}`, name: "recall", input: { query: `thing ${i}` } }] }));
const quiet = { deliver: async () => {}, signal: new AbortController().signal, now: () => T0 };

for (const [repeat, everyMs, continues] of [["hourly", undefined, 1], ["none", 4 * HOUR, 3], ["daily", undefined, 3]] as const) test(`E-2155: a job (${everyMs ? "every 4 hours" : repeat}) goes on after its step limit at most ${continues} times`, async () => {
  const t = testApp({ gemini: loops(60), groq: loops(60) }, { IMPEX_MAX_STEPS: "3", IMPEX_AUTO_CONTINUE: "3" });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
  s.add({ objective: "Look at what is new", at: T0 - 1000, repeat, ...(everyMs ? { everyMs } : {}) });
  await runDueJobs(t.app, s, quiet as never);
  const log = fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8");
  assert.equal(log.split("task_auto_continue").length - 1, continues);
});

test("E-2155: a job that repeats often waits for its next turn after a failure; a daily one is tried again as before", async () => {
  const failing = Array.from({ length: 60 }, () => ({ fail: { status: 503, message: "fake outage" } }));
  const run = async (repeat: Repeat, everyMs?: number) => {
    const { app } = testApp({ gemini: failing, groq: failing });
    const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
    const job = s.add({ objective: "Check the prices", at: T0 - 1000, repeat, ...(everyMs ? { everyMs } : {}) });
    await runDueJobs(app, s, quiet as never);
    return { retryAt: s.list()[0]!.retryAt, failures: app.recovery.streak(`job:${job.id}`)?.failures };
  };
  assert.deepEqual(await run("hourly"), { retryAt: undefined, failures: 1 });
  assert.ok((await run("daily")).retryAt);
  assert.ok((await run("none", 4 * HOUR)).retryAt, "four hours are too long to wait for a passing failure");
});

test("E-2156: two gateways that refuse in the same words do not end a request while a model held back for him can answer it", async () => {
  const a = rig([free("groq", "g"), free("kilo", "k"), free("zen", "z")], ["groq/g"], ["kilo", "zen"]);
  assert.equal(count(await a.ask(14, { background: true }), "groq"), 14);
});

/** The runner with the model's part replaced: what it is told about each run, and what he reads. */
function scripted(text: string | ((prompt: string, session: { messages: ChatMessage[] }) => string)) {
  let now = T0;
  const { app } = testApp({}, {}, { now: () => now });
  const often: unknown[] = [], room: unknown[] = [], told: string[] = [];
  const handle = async (session: { messages: ChatMessage[] }, prompt: string, h: { often?: string; roomFirst?: true }) => { often.push(h.often); room.push(h.roomFirst); return { text: typeof text === "string" ? text : text(prompt, session), steps: [], notices: [] }; };
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => now);
  const opts = { deliver: async (_j: unknown, t: string) => void told.push(t), signal: new AbortController().signal, now: () => now };
  const turn = async () => { await runDueJobs({ ...app, orchestrator: { ...app.orchestrator, handle } } as never, s, opts as never); now += 31 * MIN; };
  return { s, often, room, told, turn };
}

test("E-2157: a watch that fires at every look counts as a job that repeats often from the fourth look on, and one quiet look ends that", async () => {
  let page = 0, still = false;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(`<p>Visitors: ${still ? page : ++page}</p>`, { headers: { "content-type": "text/html" } })) as typeof fetch;
  try {
    const r = scripted("Something changed.");
    r.s.add({ objective: "Tell me what changed", at: T0, repeat: "none", everyMs: 30 * MIN, trigger: { kind: "web", url: "https://93.184.216.34/" } as never });
    for (let i = 0; i < 6; i++) await r.turn(); // the first look only takes the baseline
    assert.deepEqual(r.often, [undefined, undefined, undefined, "soon", "soon"]);
    still = true; await r.turn();
    still = false; await r.turn();
    assert.equal(r.often.length, 6);
    assert.equal(r.often.at(-1), undefined);
  } finally { globalThis.fetch = real; }
});

test("E-2157: what a busy watch found while the models were away is told once they are back, and a run that had already sent something is not done twice", async () => {
  let news = 0, away = false, sends = false;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { news++; return new Response(`<rss><channel>${Array.from({ length: news }, (_, i) => `<item><title>News ${news - i}</title><link>https://a.example/${news - i}</link></item>`).join("")}</channel></rss>`, { headers: { "content-type": "application/rss+xml" } }); }) as typeof fetch;
  try {
    const r = scripted((prompt, session) => {
      if (sends) session.messages.push({ role: "assistant", text: "", toolCalls: [{ id: "c1", name: "send_it", input: {} }] }, { role: "tool", toolCallId: "c1", text: "Sent." });
      if (away) throw new Error("fetch failed: ECONNRESET");
      return `Found ${[...prompt.matchAll(/News (\d+)/g)].map((m) => m[1]).join(", ")}.`;
    });
    r.s.add({ objective: "Tell me what is new", at: T0, repeat: "none", everyMs: 30 * MIN, trigger: { kind: "feed", url: "https://93.184.216.34/" } as never });
    for (let i = 0; i < 5; i++) await r.turn(); // the first look only takes the baseline
    assert.equal(r.told.length, 4);
    away = true; await r.turn(); await r.turn();
    assert.equal(r.told.length, 4, "a passing failure is waited out");
    away = false; await r.turn();
    assert.match(r.told.at(-1)!, /Found 8, 7, 6\./);
    away = true; sends = true; await r.turn();
    assert.match(r.told.at(-1)!, /^Scheduled task failed/, "it had sent something: he hears of it at once");
    away = false; sends = false; await r.turn();
    assert.match(r.told.at(-1)!, /Found 10\./);
  } finally { globalThis.fetch = real; }
});

test("E-2158: 'nothing new' from a small model stays silent too", async () => {
  const r = scripted(`NO_UPDATE${smallModelNote("groq/small")}`);
  r.s.add({ objective: "Tell me only when there is news", at: T0, repeat: "none", everyMs: 30 * MIN, quiet: true });
  await r.turn();
  assert.deepEqual(r.told, []);
});

test("E-2159: a day's tokens come back steadily, and a refusal's own count is believed", async () => {
  const a = rig([free("groq", "g")], ["groq/g"]);
  assert.equal(count(await a.ask(19, {}), "groq"), 19);
  assert.ok(a.ledger.waitMs("groq/g", 60_000) > 0);
  a.clock.t += 8 * HOUR; // a third of 200,000 is back
  assert.equal(a.ledger.waitMs("groq/g", 60_000), 0);
  // Groq's own words: 193,487 used by everybody on this key, 7,464 asked: 410.832 s.
  a.ledger.limited("groq/g", { message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 193487, Requested 7464. Please try again in 6m50.832s.", retryAfterMs: 1 });
  a.clock.t += 1000;
  assert.ok(Math.abs(a.ledger.waitMs("groq/g", 7_464) - 409_832) < 90_000, String(a.ledger.waitMs("groq/g", 7_464)));
});

test("E-2159: weeks of use without a known limit are not waited for once a refusal names one, nor is a clock that was set back", () => {
  const clock = { t: T0 }, l = createLedger({ now: () => clock.t });
  const use = (tokens: number) => l.settled("gemini/g", { call: l.begin("gemini/g", tokens), tokens });
  for (let day = 0; day < 30; day++) { use(80_000); clock.t += 24 * HOUR; }
  l.limited("gemini/g", { message: "You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_input_token_count, limit: 250000, quotaId: GenerateContentInputTokensPerModelPerDay-FreeTier" });
  clock.t += 2 * HOUR;
  assert.equal(l.waitMs("gemini/g", 8_000), 0);
  use(20_000);
  clock.t -= 24 * 30 * HOUR;
  assert.equal(l.waitMs("gemini/g", 8_000), 0);
});

test("E-2160: a run that needs room first begins only under half of a model's day, and then goes on to three quarters", async () => {
  let kind: object = {};
  const run = () => (kind = { background: true, recurring: true, run: {} });
  const a = rig([free("groq", "g"), free("kilo", "k")], ["groq/g"], [], () => kind);
  const groq = async (n: number) => count(await a.ask(n, { onlyProvider: "groq" }), "groq");
  await groq(13); // his own messages: 130,000 of 200,000
  run();
  assert.equal(await groq(1), 0, "over half: not begun");
  assert.deepEqual(await a.ask(1, {}), ["kilo"], "another free model may still do it");
  assert.equal(await groq(1), 0, "which is no beginning on Groq's day");
  a.clock.t += 4 * HOUR; // under half again
  assert.equal(await groq(8), 6, "begun, it goes on to three quarters");
  run();
  assert.equal(await groq(1), 0, "the next run waits for room again");
  kind = { background: true, recurring: true }; a.clock.t += 2 * HOUR;
  assert.equal(await groq(1), 1, "a job that never broke off keeps its three quarters");
});

test("E-2160: a frequent job on his private data still finishes runs when its share is used up, and he hears once that turns are left out", async () => {
  let now = T0, size = 150_000, finished = 0;
  const groq: ProviderAdapter = { id: "groq", complete: async (r): Promise<AdapterResult> => {
    now += 2_000;
    const did = r.messages.slice(r.messages.findLastIndex((m) => m.role === "user" && !m.internal)).filter((m) => m.role === "tool").length;
    const more = size === 6_000 && did < 5;
    if (size === 6_000 && !more) finished++;
    return { text: more ? "" : "Three new orders.", model: r.model.id, stopReason: more ? "tool_use" : "end", ...(more ? { toolCalls: [{ id: `c${now}`, name: "recall", input: { query: `thing ${did}` } }] } : {}), tokens: { input: size - 100, output: 100, cacheRead: 0, cacheWrite: 0 }, native: null } as AdapterResult;
  } };
  const { app } = testApp({}, {}, { adapters: [groq], now: () => now, sleep: async (ms: number) => { now += ms; } });
  for (let i = 0; i < 3; i++) await app.orchestrator.handle(app.orchestrator.createSession(), "Good morning, how are you?"); // three quarters of each model's day
  size = 6_000;
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => now), told: string[] = [];
  s.add({ objective: "Look in my mail for new orders", at: now, repeat: "none", everyMs: 30 * MIN, private: true, quiet: true });
  for (const end = now + 24 * HOUR; now < end; now += 10 * MIN) await runDueJobs(app, s, { deliver: async (_j: unknown, t: string) => void told.push(t), signal: new AbortController().signal, now: () => now } as never);
  assert.ok(finished >= 8, `${finished} finished runs of 6 calls in a day that gives back 600,000 tokens`);
  assert.equal(told.filter((t) => /some turns of this task/.test(t)).length, 1);
  assert.deepEqual(told.filter((t) => /failed/i.test(t)), []);
});

test("E-2160: turns left out for the share are told as a failure only after a day without a finished run, and a good quiet run ends the count", async () => {
  let short = true;
  const r = scripted((_prompt, session) => {
    if (!short) return "NO_UPDATE";
    session.messages.push({ role: "assistant", text: "Looking." });
    throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed", { attempts: [{ provider: "groq", model: "g", outcome: "skipped", detail: "the rest of its day is kept for Michael's own messages", latencyMs: 0 }] });
  });
  r.s.add({ objective: "Tell me only when there is news", at: T0, repeat: "none", everyMs: 30 * MIN, quiet: true });
  for (let i = 0; i < 40; i++) await r.turn();
  assert.equal(r.told.length, 1);
  assert.match(r.told[0]!, /some turns of this task/);
  assert.deepEqual(r.room.slice(0, 3), [undefined, true, true]);
  for (let i = 0; i < 20; i++) await r.turn();
  assert.equal(r.told.length, 2);
  assert.match(r.told[1]!, /failed after \d+ tries/);
  short = false; await r.turn();
  assert.match(r.told[2]!, /^Back to normal/);
  for (let i = 0; i < 50; i++) await r.turn();
  assert.equal(r.told.length, 3);
  assert.equal(r.room.at(-1), undefined, "a day without a run that broke off: as before");
});

test("E-2160: of two jobs that wait for room the one that has waited longer goes first", async () => {
  let room = 0;
  const done: string[] = [];
  const r = scripted((prompt, session) => {
    if (room-- > 0) { done.push(/part (\w)/.exec(prompt)![1]!); return "Done."; }
    session.messages.push({ role: "assistant", text: "Looking." });
    throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed", { attempts: [{ provider: "groq", model: "g", outcome: "skipped", detail: "the rest of its day is kept for Michael's own messages", latencyMs: 0 }] });
  });
  for (const part of ["A", "B"]) r.s.add({ objective: `Look through my mail, part ${part}`, at: T0, repeat: "none", everyMs: 30 * MIN });
  await r.turn();
  for (let i = 0; i < 4; i++) { room = 1; await r.turn(); }
  assert.deepEqual(done, ["A", "B", "A", "B"]);
});

test("E-2160: a frequent job that waits for room does not push in before his one-time order or a daily job", async () => {
  const ran: string[] = [];
  const r = scripted((prompt, session) => {
    ran.push(/part (\w)/.exec(prompt)![1]!);
    if (ran.at(-1) !== "W") return "Done.";
    session.messages.push({ role: "assistant", text: "Looking." });
    throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed", { attempts: [{ provider: "groq", model: "g", outcome: "skipped", detail: "the rest of its day is kept for Michael's own messages", latencyMs: 0 }] });
  });
  for (const [part, repeat] of [["O", "none"], ["D", "daily"]] as const) r.s.add({ objective: `Do part ${part}`, at: T0 + 62 * MIN, repeat });
  r.s.add({ objective: "Look through my mail, part W", at: T0, repeat: "none", everyMs: 30 * MIN });
  for (let i = 0; i < 3; i++) await r.turn();
  assert.deepEqual(ran, ["W", "W", "O", "D", "W"]);
});

test("E-2160: a watch that had to wait names everything that came meanwhile", async () => {
  const mails = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, from: "shop@example.com", subject: `Order ${i}.`, date: "", snippet: "" }));
  const mail = await checkTrigger({ kind: "email", query: "order" } as never, { ready: true, seen: [] }, { searchMail: async () => mails } as never);
  assert.deepEqual(mails.filter((m) => !mail.what!.includes(m.subject)), []);
  const items = Array.from({ length: 23 }, (_, i) => `<item><title>News ${i}.</title><link>https://a.example/${i}</link></item>`).join("");
  const feed = await checkTrigger({ kind: "feed", url: "https://93.184.216.34/" }, { ready: true, seen: [] }, { fetch: (async () => new Response(`<rss><channel>${items}</channel></rss>`)) as typeof fetch });
  assert.match(feed.what!, /^23 new items .*[\s\S]*News 19\.[\s\S]*\(\+3 more\)$/);
});
