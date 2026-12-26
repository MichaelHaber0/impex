// ADR-0028: IMPEX learns each model's allowance and never stops for a rate limit while another model has room.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/config/index.ts";
import { loadStoredKeys, storeKey } from "../../src/config/keys.ts";
import { createApp } from "../../src/app.ts";
import { findModel } from "../../src/models/catalog.ts";
import { ModelError } from "../../src/models/errors.ts";
import { FREE_PROVIDERS, freeProvider, groqChatModels, pickModels, strength } from "../../src/models/free-providers.ts";
import { createLedger, parseDuration, parseRateHeaders, parseRateMessage } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { parseFreeList, renderModels } from "../../src/models/tools.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { testApp, testConfig } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-limits-"));
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("durations: the forms providers use for 'come back in'", () => {
  assert.equal(parseDuration("1m26.4s"), 86_400);
  assert.equal(parseDuration("735ms"), 735);
  assert.equal(parseDuration("6s"), 6_000);
  assert.equal(parseDuration("2h3m"), 7_380_000);
  assert.equal(parseDuration("59"), 59_000); // plain seconds
  assert.equal(parseDuration("1741305600000", 1741305540000), 60_000); // a point in time, in ms
  assert.equal(parseDuration("1741305600", 1741305540000), 60_000); // and in seconds
  assert.equal(parseDuration("soon"), undefined);
});

test("rate headers: Groq, Cerebras, OVH and OpenRouter dialects become one shape", () => {
  // Groq (as its API answered on 2026-11-15): requests are per day, tokens per minute.
  const groq = parseRateHeaders(new Headers({
    "x-ratelimit-limit-requests": "1000", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-requests": "999",
    "x-ratelimit-remaining-tokens": "7902", "x-ratelimit-reset-requests": "1m26.4s", "x-ratelimit-reset-tokens": "735ms",
  }), { requests: "day" });
  assert.deepEqual(groq, { limits: { rpd: 1000, tpm: 8000 }, left: { rpd: { remaining: 999, resetMs: 86_400 }, tpm: { remaining: 7902, resetMs: 735 } } });
  const cerebras = parseRateHeaders({ "x-ratelimit-limit-requests-day": "14400", "x-ratelimit-remaining-requests-day": "14000", "x-ratelimit-reset-requests-day": "3600.5", "x-ratelimit-limit-tokens-minute": "60000", "x-ratelimit-remaining-tokens-minute": "1000", "x-ratelimit-reset-tokens-minute": "12" });
  assert.deepEqual(cerebras?.limits, { rpd: 14400, tpm: 60000 });
  assert.deepEqual(cerebras?.left?.tpm, { remaining: 1000, resetMs: 12_000 });
  // OVH says the same allowance twice, once labelled.
  const ovh = parseRateHeaders({ "x-ratelimit-remaining-minute": "0", "x-ratelimit-limit-minute": "2", "ratelimit-remaining": "0", "ratelimit-limit": "2", "ratelimit-reset": "59" });
  assert.deepEqual(ovh, { limits: { rpm: 2 }, left: { rpm: { remaining: 0, resetMs: 59_000 } } });
  // OpenRouter: a time far away means the daily allowance.
  const now = Date.UTC(2026, 10, 15, 12);
  const or = parseRateHeaders({ "X-RateLimit-Limit": "50", "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(now + 6 * 3_600_000) }, { now });
  assert.deepEqual(or, { limits: { rpd: 50 }, left: { rpd: { remaining: 0, resetMs: 6 * 3_600_000 } } });
  assert.equal(parseRateHeaders({ "content-type": "application/json" }), undefined);
});

test("rate messages: which allowance ran out, how big it is, when to come back", () => {
  assert.deepEqual(
    parseRateMessage("Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Used 7405, Requested 1890. Please try again in 9.71s."),
    { meter: "tpm", limit: 8000, retryAfterMs: 9_710 },
  );
  assert.deepEqual(parseRateMessage("Rate limit reached ... on requests per day (RPD): Limit 1000, Used 1000, Requested 1. Please try again in 1m26.4s."), { meter: "rpd", limit: 1000, retryAfterMs: 86_400 });
  const gemini = parseRateMessage('Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 50. Please retry in 34.5s. {"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "retryDelay": "34s"}');
  // A per-day quota id: Google's short retry hint does not apply to it (E-05, see rate-limit-fixtures.test.ts).
  assert.deepEqual(gemini, { meter: "rpd", limit: 50 });
  assert.equal(parseRateMessage('Please retry in 34.5s. {"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}').retryAfterMs, 34_500);
  assert.equal(parseRateMessage("quotaId: GenerateContentInputTokensPerModelPerMinute-FreeTier").meter, "tpm");
  assert.equal(parseRateMessage("Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day").meter, "rpd");
  assert.equal(parseRateMessage("Free limit reached: 1 reply every 45 seconds per IP. Retry after 44s, or get unlimited replies").retryAfterMs, 44_000);
  assert.deepEqual(parseRateMessage("Too many requests"), {});
});

test("ledger: a token bucket refills steadily, so the wait is exactly what the request needs", () => {
  const clock = { t: 1_000_000 };
  const ledger = createLedger({ now: () => clock.t });
  // 8,000 a minute, 2,000 left, full again in 45 s (as Groq reports it).
  ledger.begin("groq/a", 100);
  ledger.settled("groq/a", { tokens: 6_000, rate: { limits: { tpm: 8000, rpd: 1000 }, left: { tpm: { remaining: 2000, resetMs: 45_000 }, rpd: { remaining: 999, resetMs: 86_400 } } } });
  assert.equal(ledger.waitMs("groq/a", 1_500), 0); // fits in what is left
  assert.equal(ledger.waitMs("groq/a", 5_000), 22_500); // half of the missing 6,000 is back after half the reset
  clock.t += 22_500;
  assert.equal(ledger.waitMs("groq/a", 5_000), 0);
  assert.equal(ledger.waitMs("groq/a", 9_000), Infinity); // more than a whole minute of this model: never
  // What was sent is counted before the reply comes back, so two calls in a row see each other.
  clock.t += 60_000;
  ledger.begin("groq/a", 5_000);
  assert.ok(ledger.waitMs("groq/a", 5_000) === 0, "the gauge had refilled to 8,000; 3,000 are left but the reset is over");
});

test("ledger: with no gauge from the provider it goes by its own count against the known limit", () => {
  const clock = { t: 5_000_000 };
  const ledger = createLedger({ now: () => clock.t, defaults: (key) => (key.startsWith("ovh/") ? { limits: { rpm: 2 } } : undefined) });
  assert.equal(ledger.waitMs("ovh/m", 100), 0);
  ledger.begin("ovh/m", 100);
  clock.t += 10_000;
  ledger.begin("ovh/m", 100);
  assert.equal(ledger.waitMs("ovh/m", 100), 50_000); // two a minute: the first leaves the window in 50 s
  assert.equal(ledger.waitMs("ovh/other", 100), 0); // each model has its own allowance
  clock.t += 50_000;
  assert.equal(ledger.waitMs("ovh/m", 100), 0);
});

test("ledger: a refusal is read, obeyed, and remembered across a restart", () => {
  const file = path.join(tmp(), "model-limits.json");
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const a = createLedger({ file, now: () => clock.t });
  const rest = a.limited("groq/a", { message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 5000. Please try again in 28m48s." });
  assert.deepEqual(rest, { ms: 1_728_000, hard: true, window: "day" });
  assert.equal(a.waitMs("groq/a", 10), 1_728_000);
  // A new process: the daily limit and the rest are still known, so the model is not asked in vain.
  clock.t += 60_000;
  const b = createLedger({ file, now: () => clock.t });
  assert.equal(b.waitMs("groq/a", 10), 1_668_000);
  const row = b.snapshot().find((m) => m.key === "groq/a")!;
  assert.equal(row.limits.tpd, 200_000);
  assert.equal(row.why, "daily allowance used up");
  // Out for the day and nobody said until when: look again in an hour. A minute limit with no time is IMPEX's own short pause.
  assert.deepEqual(a.limited("or/x", { message: "Rate limit exceeded: free-models-per-day" }), { ms: 3_600_000, hard: true, window: "day" });
  assert.deepEqual(a.limited("x/y", { message: "Too many requests" }), { ms: 30_000, hard: false, window: "minute" });
  assert.equal(a.waitMs("x/y", 10), 0); // the router keeps that one and may try again early
  assert.equal(a.limited("x/y", {}).ms, 60_000); // and backs off when it happens again
});

test("ledger: it learns how a model counts tokens, and sizes requests to a share of its minute", () => {
  const ledger = createLedger({ defaults: () => ({ charsPerToken: 2.7 }) });
  assert.equal(ledger.budgetChars("groq/a"), undefined); // nothing known yet: the adapter's own default applies
  ledger.begin("groq/a", 1000);
  ledger.settled("groq/a", { tokens: 5200, promptTokens: 5000, chars: 15_000, rate: { limits: { tpm: 8000 } } });
  assert.equal(ledger.snapshot()[0]!.charsPerToken, 3); // first real measurement replaces the guess
  assert.equal(ledger.budgetChars("groq/a"), 16_800); // 70% of 8,000 tokens at 3 characters each
  assert.equal(ledger.estimate("groq/a", 6_000), 2_000);
  // A 413 means the request was still too big: the next one is fitted smaller.
  ledger.tooLarge("groq/a", 16_800);
  assert.equal(ledger.budgetChars("groq/a"), 13_440);
  // A model that refuses while the arithmetic says it has room refills all at once: wait for its full reset.
  const clock = { t: 0 };
  const strict = createLedger({ now: () => clock.t });
  strict.begin("ovh/m", 10);
  strict.settled("ovh/m", { tokens: 10, rate: { limits: { rpm: 2 }, left: { rpm: { remaining: 0, resetMs: 60_000 } } } });
  assert.equal(strict.waitMs("ovh/m", 10), 30_000);
  clock.t = 30_000;
  strict.limited("ovh/m", { retryAfterMs: 30_000, rate: { left: { rpm: { remaining: 0, resetMs: 30_000 } } } });
  clock.t = 60_001;
  strict.begin("ovh/m", 10);
  strict.settled("ovh/m", { tokens: 10, rate: { left: { rpm: { remaining: 0, resetMs: 60_000 } } } });
  assert.equal(strict.waitMs("ovh/m", 10), 60_000);
});

const groqRefusal = (used: number, requested: number) => `Rate limit reached for model \`m\` on tokens per minute (TPM): Limit 8000, Used ${used}, Requested ${requested}. Please try again in 1s.`;

test("ledger: a request may turn out a little heavier than counted, so there has to be room for that too (E-923)", () => {
  const clock = { t: 0 };
  const ledger = createLedger({ now: () => clock.t });
  ledger.begin("groq/a", 100);
  ledger.settled("groq/a", { tokens: 8_000, rate: { limits: { tpm: 8000 }, left: { tpm: { remaining: 0, resetMs: 60_000 } } } });
  assert.equal(ledger.waitMs("groq/a", 4_000), 30_000);
  assert.equal(ledger.waitMs("groq/a", 4_000, 0.05), 31_500);
  // Never more than the whole minute: a request that just fits it is asked when the minute is full, not never.
  assert.equal(ledger.waitMs("groq/a", 7_900, 0.05), 60_000);
  assert.equal(ledger.waitMs("groq/a", 8_100, 0.05), Infinity);
  // With no gauge from the provider the same holds for IMPEX's own count.
  const own = createLedger({ now: () => clock.t, defaults: () => ({ limits: { tpm: 8000 } }) });
  own.begin("x/y", 4_100);
  assert.equal(own.waitMs("x/y", 3_800), 0);
  assert.equal(own.waitMs("x/y", 3_800, 0.05), 60_000);
});

test("ledger: refused because the request was heavier than counted, it corrects its count and still trusts the refill (E-923)", () => {
  const clock = { t: 0 };
  const ledger = createLedger({ now: () => clock.t, defaults: () => ({ charsPerToken: 3 }) });
  const used = () => ledger.settled("groq/a", { tokens: 8_000, rate: { limits: { tpm: 8000 }, left: { tpm: { remaining: 0, resetMs: 60_000 } } } });
  ledger.begin("groq/a", 100);
  used();
  clock.t = 30_000; // 4,000 are back, as counted for this request; it weighed 4,800
  assert.equal(ledger.estimate("groq/a", 12_000), 4_000);
  ledger.begin("groq/a", 4_000);
  ledger.limited("groq/a", { retryAfterMs: 6_000, message: groqRefusal(4_000, 4_800) });
  assert.equal(ledger.estimate("groq/a", 12_000), 4_800); // the same request is counted right the next time
  clock.t = 36_000;
  ledger.begin("groq/a", 4_800);
  used();
  assert.equal(ledger.waitMs("groq/a", 4_000), 30_000); // half a minute for half its allowance, as before
});

test("ledger: with two calls to a model under way, what comes back counts for the call it answers (E-923)", () => {
  const clock = { t: Date.UTC(2026, 11, 24, 12) };
  const ledger = createLedger({ now: () => clock.t, defaults: () => ({ charsPerToken: 3 }) });
  const minute = () => ledger.snapshot()[0]!.minute, day = () => ledger.snapshot()[0]!.day;
  // The big one is refused beside a small one: its own weight was counted right, so the count stays.
  const big = ledger.begin("groq/a", 5_000), small = ledger.begin("groq/a", 300);
  ledger.limited("groq/a", { call: big, message: groqRefusal(3_300, 5_000) });
  assert.equal(ledger.estimate("groq/a", 15_000), 5_000);
  // An answer, a refusal for the size and a call that never left change their own entry only.
  ledger.settled("groq/a", { call: small, tokens: 350 });
  assert.deepEqual([minute(), day()], [{ requests: 2, tokens: 5_350 }, { requests: 2, tokens: 5_350 }]);
  const [first, second, third] = [1_000, 200, 30].map((n) => ledger.begin("groq/a", n));
  ledger.tooLarge("groq/a", 3_000, {}, first);
  ledger.unsent("groq/a", second);
  ledger.replyTooLong("groq/a", 1_000, third);
  assert.deepEqual([minute(), day()], [{ requests: 4, tokens: 5_350 }, { requests: 4, tokens: 5_350 }]);
  // One that took longer than a minute is out of the minute's count, and still set right in the day's.
  const slow = ledger.begin("groq/a", 100);
  clock.t += 61_000;
  ledger.begin("groq/a", 40);
  ledger.settled("groq/a", { call: slow, tokens: 900 });
  assert.deepEqual([minute(), day()], [{ requests: 1, tokens: 40 }, { requests: 6, tokens: 6_290 }]);
});

test("ledger: a model whose allowance comes back all at once is believed to for a day, then tried again (E-923)", () => {
  const file = path.join(tmp(), "model-limits.json");
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const used = (l: ReturnType<typeof createLedger>) => {
    l.begin("ovh/m", 10);
    l.settled("ovh/m", { tokens: 10, rate: { limits: { tpm: 8000 }, left: { tpm: { remaining: 0, resetMs: 60_000 } } } });
  };
  const a = createLedger({ file, now: () => clock.t });
  used(a);
  clock.t += 30_000;
  a.begin("ovh/m", 4_000);
  a.limited("ovh/m", { retryAfterMs: 30_000, message: groqRefusal(8_000, 4_000) }); // counted right, and still no room
  clock.t += 60_001;
  used(a);
  assert.equal(a.waitMs("ovh/m", 4_000), 60_000);
  const b = createLedger({ file, now: () => clock.t }); // across a restart
  used(b);
  assert.equal(b.waitMs("ovh/m", 4_000), 60_000);
  clock.t += 25 * 3_600_000;
  used(b);
  assert.equal(b.waitMs("ovh/m", 4_000), 30_000);
  // A mark without a date was made before the count was corrected: Groq's models had it for a request 2 % too heavy.
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { models: Record<string, Record<string, unknown>> };
  fs.writeFileSync(file, JSON.stringify({ ...saved, models: { "ovh/m": { ...saved.models["ovh/m"], strict: true } } }));
  const c = createLedger({ file, now: () => clock.t });
  used(c);
  assert.equal(c.waitMs("ovh/m", 4_000), 30_000);
});

const entryOf = (provider: CatalogEntry["provider"], id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 4096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });
const req = () => ({ system: "s".repeat(400), messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s" });

function routerWith(scripts: Partial<Record<"groq" | "ovh" | "llm7", FakeStep[]>>, candidates: CatalogEntry[], maxWait = 600_000, timeoutMs = 1000) {
  const dir = tmp();
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const waits: number[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const fakes = Object.fromEntries(Object.entries(scripts).map(([id, steps]) => [id, new FakeProvider(id as "groq", steps!)])) as Record<string, FakeProvider>;
  const ledger = createLedger({ file: path.join(dir, "model-limits.json"), now: () => clock.t });
  const router = createRouter({
    candidates, usage, logger, ledger, now: () => clock.t, timeoutMs, dailyBudgetUsd: 5, registry: createRegistry(Object.values(fakes)),
    maxRateLimitWaitMs: maxWait, sleep: async (ms) => void (waits.push(ms), (clock.t += ms)),
  });
  return { router, fakes, waits, clock, ledger };
}

test("router: a model that is out of allowance is skipped, not asked and refused", async () => {
  const a = entryOf("groq", "a");
  const b = entryOf("groq", "b");
  const { router, fakes, waits } = routerWith({ groq: [
    { reply: "one", rate: { limits: { tpm: 8000 }, left: { tpm: { remaining: 10, resetMs: 50_000 } } } },
    { reply: "two" },
  ] }, [a, b]);
  assert.equal((await router.complete(req())).text, "one");
  const r = await router.complete(req()); // a has 10 tokens left: b answers, and a was never called
  assert.equal(r.text, "two");
  assert.deepEqual(fakes.groq!.calls.map((c) => c.model.id), ["a", "b"]);
  assert.deepEqual(r.attempts.map((x) => x.outcome), ["skipped", "ok"]);
  assert.deepEqual(waits, []);
  assert.equal(router.models().find((m) => m.model === "a")!.state, "ready"); // for a small request it still has room
});

test("router: when every model is at its limit it waits for the first to free up, then goes on", async () => {
  const a = entryOf("groq", "a");
  const o = entryOf("ovh", "o");
  const { router, fakes, waits } = routerWith({
    groq: [{ fail: { status: 429, message: "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 8000, Requested 500. Please try again in 40s." } }, { reply: "back" }],
    ovh: [{ fail: { status: 429, retryAfterMs: 55_000 } }],
  }, [a, o]);
  const r = await router.complete(req());
  assert.equal(r.text, "back");
  assert.deepEqual(waits, [40_000]); // the sooner of the two
  assert.equal(fakes.groq!.calls.length, 2);
  assert.equal(fakes.ovh!.calls.length, 1);
});

test("router: a big request refused while a small one runs beside it is still counted right the next time (E-923)", async () => {
  const refused = { fail: { status: 429, retryAfterMs: 6_000, message: "" } };
  const { router, fakes, ledger } = routerWith({ groq: [{ delayMs: 40, then: refused }, { delayMs: 80, then: { reply: "small" } }, { reply: "big" }] }, [entryOf("groq", "a")]);
  const ask = (letters: number) => router.complete({ ...req(), messages: [{ role: "user" as const, text: "x".repeat(letters) }] });
  const before = ledger.estimate("groq/a", 14_000), big = ask(14_000);
  while (!fakes.groq!.calls.length) await new Promise((go) => setImmediate(go));
  refused.fail.message = groqRefusal(3_300, ledger.snapshot()[0]!.minute.tokens); // it weighed what was counted for it
  const small = ask(1_000);
  assert.deepEqual([(await small).text, (await big).text], ["small", "big"]);
  assert.equal(ledger.estimate("groq/a", 14_000), before);
});

test("router: when the wait would be longer than allowed, the error says when a model is back", async () => {
  const a = entryOf("groq", "a");
  const { router } = routerWith({ groq: [{ fail: { status: 429, message: "on requests per day (RPD): Limit 1000, Used 1000. Please try again in 3h" } }] }, [a], 60_000);
  await assert.rejects(router.complete(req()), (e: unknown) => {
    assert.ok(e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED");
    assert.equal(e.retryAfterMs, 10_800_000);
    assert.match(e.message, /first is free again in about 180 minutes/);
    return true;
  });
  assert.equal(router.models()[0]!.state, "resting");
});

test("router: a model its provider no longer serves is dropped alone; the provider's other models go on", async () => {
  const gone = entryOf("groq", "retired");
  const live = entryOf("groq", "live");
  const { router, fakes } = routerWith({ groq: [{ fail: { status: 404, message: "The model `retired` has been decommissioned" } }, { reply: "ok" }, { reply: "again" }] }, [gone, live]);
  assert.equal((await router.complete(req())).text, "ok");
  assert.equal((await router.complete(req())).text, "again");
  assert.deepEqual(fakes.groq!.calls.map((c) => c.model.id), ["retired", "live", "live"]);
  assert.equal(router.providerStatus().groq, "ok");
  assert.deepEqual(router.models().map((m) => [m.model, m.state]), [["retired", "off"], ["live", "ready"]]);
});

test("router: the request is fitted to what the ledger learned, and a 413 makes the next one smaller", async () => {
  const a = entryOf("groq", "a");
  const b = entryOf("groq", "b");
  const { router, fakes, ledger } = routerWith({ groq: [
    { reply: "first", tokens: { input: 1000 }, sentChars: 3000, rate: { limits: { tpm: 8000 } } },
    { fail: { status: 413, message: "Request too large" } },
    { reply: "by b" },
  ] }, [a, b]);
  await router.complete(req());
  assert.equal(fakes.groq!.calls[0]!.budgetChars, undefined); // nothing known on the first call
  await router.complete(req());
  assert.equal(fakes.groq!.calls[1]!.budgetChars, 16_800); // 70% of 8,000 tokens at the measured 3 characters each
  assert.equal(fakes.groq!.calls[2]!.model.id, "b");
  assert.ok(ledger.budgetChars("groq/a")! < 4_001, "a's requests are fitted under what was just refused");
});

test("free providers: the best few models are taken from a list IMPEX has never seen", () => {
  const openrouter = freeProvider("openrouter")!;
  // The free models OpenRouter listed on 2026-11-15.
  const ids = ["inclusionai/ling-3.2-flash:free", "liquid/lfm-3-1.7b:free", "nvidia/nemotron-3.5-super-vl:free", "cohere/north-mini-code:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-26b-a4b-it:free", "google/gemma-4-31b-it:free", "openai/gpt-9:paid", "x/embed-large:free"];
  const picked = pickModels(openrouter, ids, 4);
  assert.equal(picked.length, 4);
  assert.ok(!picked.some((id) => id.startsWith("nvidia/")), "NVIDIA's free endpoints are trial-only (E-43)");
  assert.equal(picked[0], "google/gemma-4-31b-it:free"); // the preferred family, the biggest first
  assert.ok(!picked.includes("openai/gpt-9:paid") && !picked.includes("x/embed-large:free") && !picked.includes("liquid/lfm-3-1.7b:free"));
  assert.ok(strength("qwen3.5-397b") > strength("gemma-4-31b") && strength("gemma-4-31b") > strength("lfm-3-1.7b"));
  assert.deepEqual(pickModels(freeProvider("gemini")!, ["models/gemini-3.1-flash", "models/gemini-3.1-flash-lite", "models/gemini-2.5-flash", "models/gemma-3-27b-it"]), ["gemini-3.1-flash", "gemini-3.1-flash-lite"]); // 2.5 Flash answers 404 now (E-257)
  // Groq's list as it was on 2026-11-15: speech, safety and tiny models stay out.
  const groq = groqChatModels([
    { id: "allam-2-7b", context_window: 4096 }, { id: "canopylabs/orpheus-v1-english", context_window: 4000 }, { id: "meta-llama/llama-prompt-guard-2-86m", context_window: 512 },
    { id: "openai/gpt-oss-120b", context_window: 131072, max_completion_tokens: 65536 }, { id: "openai/gpt-oss-safeguard-20b", context_window: 131072 },
    { id: "qwen/qwen3.8-27b", context_window: 131072, max_completion_tokens: 16384 }, { id: "whisper-large-v3", context_window: 448 }, { id: "new/model-70b", context_window: 131072, active: false },
  ]);
  assert.deepEqual(groq, [{ id: "openai/gpt-oss-120b", maxOutputTokens: 65536 }, { id: "qwen/qwen3.8-27b", maxOutputTokens: 16384 }]);
  // LLM7 answers without a key only on its open tier.
  const llm7 = freeProvider("llm7")!;
  assert.equal(llm7.usable!({ id: "glm-5.3-flash", tier: "turbo", model_type: "chat", tools_calling: true, usage_based_only: false }), true);
  assert.equal(llm7.usable!({ id: "gemini-2.5-flash", tier: "pro", model_type: "chat", tools_calling: true, usage_based_only: true }), false);
});

test("keyless endpoints are on by default, tried last, and one switch turns them off", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(c.keyless, true);
  assert.deepEqual(c.freeProviders.map((p) => p.id), ["ovh", "llm7", "pollinations", "kilo", "zen"]);
  assert.deepEqual(c.modelOrder.slice(-3), ["ovh", "llm7", "pollinations"]);
  assert.equal(c.maxWaitMs, 180_000, "E-44: when every model rests, a call waits up to 3 minutes by default instead of failing the task");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MAX_WAIT_MIN: "0" }).maxWaitMs, 0, "0 still means never wait");
  const off = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_KEYLESS: "off", IMPEX_MAX_WAIT_MIN: "2" });
  assert.deepEqual(off.freeProviders, []);
  assert.equal(off.maxWaitMs, 120_000);
  // First run (ADR-0103): they are enough to start with; only with them off is a key truly required.
  const bare = loadConfig({});
  assert.deepEqual(bare.freeProviders.map((p) => p.id), ["ovh", "llm7", "pollinations", "kilo", "zen"]);
  assert.match(bare.warnings.join("\n"), /No free model key yet/);
  assert.throws(() => loadConfig({ IMPEX_KEYLESS: "off" }), /No model provider key set/);
  assert.ok(FREE_PROVIDERS.filter((p) => p.keyless).every((p) => p.baseUrl.startsWith("https://")));
});

test("a free tier that is used up for now is a rate limit, whatever status it comes with", async () => {
  const provider = new OpenAiCompatProvider({
    id: "pollinations", baseUrl: "https://text.pollinations.ai/openai",
    fetch: (async () => json({ status: 402, success: false, error: { code: "FREE_LIMIT", message: "Free limit reached: 1 reply every 45 seconds per IP. Retry after 44s, or get unlimited replies" } }, 402)) as typeof fetch,
  });
  const dir = tmp();
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const router = createRouter({ candidates: [entryOf("pollinations", "openai-fast")], usage: createUsageTracker({ file: path.join(dir, "u.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 5, registry: createRegistry([provider]) });
  await assert.rejects(router.complete(req()), (e: unknown) => e instanceof ModelError && e.kind === "ALL_PROVIDERS_FAILED" && e.attempts[0]!.errorKind === "RATE_LIMIT" && e.retryAfterMs !== undefined && e.retryAfterMs > 43_000 && e.retryAfterMs <= 44_000);
});

test("the OpenAI-compatible adapter reports the allowance from the reply's headers and what it sent", async () => {
  const provider = new OpenAiCompatProvider({
    id: "ovh", baseUrl: "https://example.test/v1",
    fetch: (async () => json({ model: "m", choices: [{ finish_reason: "stop", message: { content: "hi" } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }, 200, { "x-ratelimit-limit-minute": "2", "x-ratelimit-remaining-minute": "1", "ratelimit-reset": "42" })) as typeof fetch,
  });
  const r = await provider.complete({ model: entryOf("ovh", "m"), system: "sys", messages: [{ role: "user", text: "hello" }], maxTokens: 50, signal: new AbortController().signal, budgetChars: 8_000 });
  assert.deepEqual(r.rate, { limits: { rpm: 2 }, left: { rpm: { remaining: 1, resetMs: 42_000 } } });
  assert.equal(r.sentChars, "sys".length + "hello".length + 2);
});

test("a key pasted on the Models page is checked, switches the provider on at once, and is kept out of sight", async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    urls.push(String(url));
    const auth = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "");
    if (String(url).endsWith("/models")) return auth.endsWith("good-gemini-key-123") ? json({ data: [{ id: "models/gemini-3.1-flash" }, { id: "models/gemini-3.1-flash-lite" }] }) : json({ error: "bad key" }, 401);
    return json({}, 404);
  }) as typeof fetch;
  const { app, dataDir } = testApp({}, { GEMINI_API_KEY: "" }, { fetch: fetchFn });
  assert.equal(app.providers.includes("gemini"), false);
  assert.deepEqual(await app.addKey("gemini", "wrong-key-000000"), { ok: false, error: "The provider refused that key. Copy it again from its page." });
  assert.equal((await app.addKey("nope", "good-gemini-key-123")).ok, false);
  assert.deepEqual(await app.addKey("gemini", " good-gemini-key-123 "), { ok: true, models: ["gemini-3.1-flash", "gemini-3.1-flash-lite"] });
  assert.equal(app.providers.includes("gemini"), true);
  assert.deepEqual(app.models().filter((m) => m.provider === "gemini").map((m) => m.model), ["gemini-3.1-flash", "gemini-3.1-flash-lite"]);
  assert.equal(app.logger.redact("key good-gemini-key-123 here"), "key [REDACTED] here");
  assert.equal(JSON.stringify(app.modelProviders()).includes("good-gemini-key"), false);
  // It is there again after a restart: loaded wherever .env is, and .env wins when both name a key.
  const env: Record<string, string | undefined> = { IMPEX_DATA_DIR: dataDir };
  assert.deepEqual(loadStoredKeys(env), ["GEMINI_API_KEY"]);
  assert.equal(env.GEMINI_API_KEY, "good-gemini-key-123");
  assert.deepEqual(loadStoredKeys({ IMPEX_DATA_DIR: dataDir, GEMINI_API_KEY: "from-env" }), []);
  assert.throws(() => storeKey(dataDir, "IMPEX_AUTONOMY", "full"), /Not a provider key/);
  app.close();
});

test("the model tools tell IMPEX what is in its rotation and where more free models are", async () => {
  const { app } = testApp({ groq: [] });
  const text = renderModels(app.models(), app.modelProviders());
  assert.match(text, /Models in the rotation.*\(4 of 4 ready\)/);
  assert.match(text, /1\. Gemini gemini-flash-latest: ready/);
  assert.match(text, /2\. Groq openai\/gpt-oss-120b: ready/);
  assert.match(text, /Not switched on[\s\S]*Cerebras:/);
  assert.deepEqual(groupsFor("which models are you using and what is your rate limit", app.tools.groups()), ["models"]);
  const list = parseFreeList("# Title\n## Provider APIs\n### [Aion Labs](https://www.aionlabs.ai/app/api-keys/) x\n[Permalink: x](y)\n\nPermanent free tier. 15 RPM.\n\nBase URL: `https://api.aionlabs.ai/v1`\n\n| Model | Context |\n### [Groq](https://console.groq.com/keys)\nFast.\n## Notes\nnot a provider\n");
  assert.deepEqual(list, [
    { name: "Aion Labs", url: "https://www.aionlabs.ai/app/api-keys/", about: "Permanent free tier. 15 RPM. Base URL: https://api.aionlabs.ai/v1" },
    { name: "Groq", url: "https://console.groq.com/keys", about: "Fast." },
  ]);
  const find = app.tools.get("find_free_models")!;
  assert.equal(find.untrustedOutput, true);
  const out = await find.run({}, { signal: new AbortController().signal, now: Date.now, fetch: (async () => new Response("### [Groq](https://console.groq.com/keys)\nFast.\n### [Gemini](https://aistudio.google.com)\nBig.\n### [Zed AI](https://zed.example)\nNew.\n")) as typeof fetch });
  const body = typeof out === "string" ? out : out.text;
  assert.match(body, /- Groq \[in use\]/);
  assert.match(body, /- Gemini \[in use\]/);
  assert.match(body, /- Zed AI \[not supported yet\]/);
  app.close();
});

test("time spent waiting for a model's allowance is not the task's own time", async () => {
  // Enable waiting for this test so it can check how it counts against the task limit.
  const config = testConfig({ GEMINI_API_KEY: "", IMPEX_KEYLESS: "off", IMPEX_MAX_WAIT_MIN: "15" });
  const groq = new FakeProvider("groq", [
    { fail: { status: 429, retryAfterMs: 400_000 } }, { fail: { status: 429, retryAfterMs: 400_000 } }, { fail: { status: 429, retryAfterMs: 400_000 } },
    { reply: "", toolCalls: [{ id: "c1", name: "get_datetime", input: {} }], stopReason: "tool_use" },
    { reply: "done after the wait" },
  ]);
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const app = createApp(config, { adapters: [groq], now: () => clock.t, sleep: async (ms) => void (clock.t += ms), stderr: { write: () => true } });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "what time is it");
  assert.equal(reply.text, "done after the wait");
  assert.equal(reply.status, "done");
  app.close();
});

test("a model that hangs is given up on quickly and left alone for a while; its provider's other models carry on", async () => {
  const slow: CatalogEntry = { ...entryOf("ovh", "slow"), timeoutMs: 30 };
  const fine = entryOf("ovh", "fine");
  // The general limit (20 s) is far above the hang (5 s): only the model's own 30 ms limit can cut the call, so no wall-clock
  // bound is needed. Without it the hung call would answer "too late" after 5 s.
  const { router, fakes } = routerWith({ ovh: [{ delayMs: 5_000, then: { reply: "too late" } }, { reply: "from the other model" }, { reply: "again" }] }, [slow, fine], 600_000, 20_000);
  const r = await router.complete(req());
  assert.equal(r.text, "from the other model", "the hung call was cut at its own short limit, not the general one");
  assert.equal(r.attempts[0]!.errorKind, "TIMEOUT");
  assert.equal(router.models().find((m) => m.model === "slow")!.state, "resting");
  assert.deepEqual(fakes.ovh!.calls.map((c) => c.model.id), ["slow", "fine"]);
});

test("'out for the day, retry in a minute' said again and again: the rest grows instead of probing every minute", () => {
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const ledger = createLedger({ now: () => clock.t });
  const message = "Daily token quota exceeded. Retry after 60 seconds.";
  assert.deepEqual(ledger.limited("llm7/x", { message }), { ms: 60_000, hard: true, window: "day" }); // the first time it is believed
  clock.t += 60_000;
  assert.equal(ledger.limited("llm7/x", { message }).ms, 300_000);
  clock.t += 300_000;
  assert.equal(ledger.limited("llm7/x", { message }).ms, 600_000);
  for (let i = 0; i < 6; i++) ledger.limited("llm7/x", { message });
  assert.equal(ledger.limited("llm7/x", { message }).ms, 3_600_000); // never more than an hour between looks
  // A long wait the provider states is kept as it is, and an answer resets the count.
  assert.equal(ledger.limited("llm7/y", { message: "Daily token quota exceeded. Retry after 83051 seconds." }).ms, 83_051_000);
  ledger.begin("llm7/x", 10);
  ledger.settled("llm7/x", { tokens: 10 });
  assert.equal(ledger.limited("llm7/x", { message }).ms, 60_000);
});

test("a Gemini 'malformed function call' with no text is a failed call (next model), not an empty answer (audit B-20)", async () => {
  const provider = new OpenAiCompatProvider({
    id: "gemini", baseUrl: "https://example.test/v1",
    fetch: (async () => json({ model: "m", choices: [{ finish_reason: "function_call_filter: MALFORMED_FUNCTION_CALL", message: { content: "" } }], usage: { prompt_tokens: 12, completion_tokens: 0 } })) as typeof fetch,
  });
  await assert.rejects(
    provider.complete({ model: entryOf("gemini", "m"), system: "sys", messages: [{ role: "user", text: "hello" }], maxTokens: 50, signal: new AbortController().signal, budgetChars: 8_000 }),
    (e: unknown) => (e as { badOutput?: boolean }).badOutput === true,
  );
});

test("a provider whose key was refused takes a new key pasted on the Models page, and answers with it at once", async () => {
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const auth = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "");
    const fresh = auth.endsWith("new-gemini-key-4567");
    if (String(url).endsWith("/models")) return auth.endsWith("old-gemini-key-1234") || fresh ? json({ data: [{ id: "models/gemini-3.1-flash" }] }) : json({ error: "bad key" }, 401);
    if (String(url).endsWith("/chat/completions")) return fresh ? json({ model: "gemini-3.1-flash", choices: [{ finish_reason: "stop", message: { content: "hello again" } }], usage: { prompt_tokens: 12, completion_tokens: 3 } }) : json({ error: "key revoked" }, 401);
    return json({}, 404);
  }) as typeof fetch;
  const { app } = testApp({}, { GEMINI_API_KEY: "" }, { fetch: fetchFn });
  assert.equal((await app.addKey("gemini", "old-gemini-key-1234")).ok, true);
  assert.deepEqual(await app.addKey("gemini", "new-gemini-key-4567"), { ok: false, error: "That provider is already active." }, "a working provider is not re-keyed");
  await assert.rejects(app.router.complete(req())); // the key is refused: the provider is off
  assert.equal(app.router.providerStatus().gemini, "disabled");
  assert.equal((await app.addKey("gemini", "new-gemini-key-4567")).ok, true);
  assert.equal((await app.router.complete(req())).text, "hello again");
  assert.equal(app.router.providerStatus().gemini, "ok");
});
