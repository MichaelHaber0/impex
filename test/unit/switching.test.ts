// ADR-0031: IMPEX switches to the next model by how much of each one's allowance is used, before a provider refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/config/index.ts";
import { createLedger } from "../../src/models/limits.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { renderModels } from "../../src/models/tools.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { CatalogEntry } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-switch-"));
const entryOf = (provider: CatalogEntry["provider"], id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 4096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });
const req = () => ({ system: "s".repeat(300), messages: [{ role: "user" as const, text: "hi" }], maxTokens: 100, sessionId: "s" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("ledger: how much of a model's minute and day is used, from the provider's gauge and from IMPEX's own count", () => {
  const clock = { t: 10_000_000 };
  const ledger = createLedger({ now: () => clock.t, defaults: (key) => (key === "groq/a" ? { limits: { tpd: 200_000 } } : undefined) });
  assert.deepEqual(ledger.usage("x/unknown"), {}); // nothing known about it
  ledger.begin("groq/a", 100);
  ledger.settled("groq/a", { tokens: 6_000, rate: { limits: { tpm: 8000, rpd: 1000 }, left: { tpm: { remaining: 2000, resetMs: 45_000 }, rpd: { remaining: 999, resetMs: 86_400 } } } });
  assert.deepEqual(ledger.usage("groq/a"), { minute: 0.75, day: 0.03 }); // 6,000 of 8,000 a minute; 6,000 of 200,000 tokens a day
  assert.equal(ledger.usage("groq/a", 1_600).minute, 0.95); // what the next request would take it to
  clock.t += 22_500; // half of the reset: half of what was used is back
  assert.equal(ledger.usage("groq/a").minute, 0.375);
  clock.t += 30_000; // past the reset: the provider said it is full again
  assert.equal(ledger.usage("groq/a").minute, 0);
  // The day does not come back with the minute, but steadily: 52.5 seconds of 24 hours, as Groq counts it (E-2159).
  assert.ok(Math.abs(ledger.usage("groq/a").day! - (0.03 - 52.5 / 86_400)) < 1e-9);
  // No gauge from the provider: IMPEX's own count against the known limit.
  const own = createLedger({ now: () => clock.t, defaults: () => ({ limits: { rpm: 2 } }) });
  own.begin("ovh/m", 50);
  assert.deepEqual(own.usage("ovh/m"), { minute: 0.5 });
  assert.equal(own.usage("ovh/m", 50).minute, 1);
});

function routerWith(scripts: Partial<Record<"groq" | "ovh", FakeStep[]>>, candidates: CatalogEntry[], switchAt?: number) {
  const dir = tmp();
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now: () => clock.t });
  const fakes = Object.fromEntries(Object.entries(scripts).map(([id, steps]) => [id, new FakeProvider(id as "groq", steps!)])) as Record<string, FakeProvider>;
  const ledger = createLedger({ now: () => clock.t });
  const router = createRouter({
    candidates, usage, logger, ledger, now: () => clock.t, timeoutMs: 1000, dailyBudgetUsd: 5, registry: createRegistry(Object.values(fakes)),
    ...(switchAt !== undefined ? { switchAt } : {}), sleep: async (ms) => void (clock.t += ms),
  });
  return { router, fakes, clock, ledger, dir };
}
// A reply that leaves the model at 95% of its minute: 400 of 8,000 tokens left, full again in a minute.
const nearlySpent = (reply: string): FakeStep => ({ reply, rate: { limits: { tpm: 8000 }, left: { tpm: { remaining: 400, resetMs: 60_000 } } } });

test("router: a model past the switching point is passed over before it is refused, and the reply says so", async () => {
  const a = entryOf("groq", "best");
  const b = entryOf("groq", "second");
  const { router, fakes, dir } = routerWith({ groq: [nearlySpent("one"), { reply: "two" }] }, [a, b], 0.9);
  const first = await router.complete(req());
  assert.equal(first.switched, undefined);
  // "best" still has room for this small request, but it is at 95% of its minute: "second" answers.
  const second = await router.complete(req());
  assert.equal(second.text, "two");
  assert.deepEqual(fakes.groq!.calls.map((c) => c.model.id), ["best", "second"]);
  assert.match(second.switched ?? "", /^Switched to groq\/second: this request would take groq\/best to 9\d% of its minute allowance\.$/);
  assert.match(fs.readFileSync(path.join(dir, "log.jsonl"), "utf8"), /"event":"model_switch","from":"groq\/best","to":"groq\/second"/);
  const rows = router.models();
  assert.deepEqual(rows.map((m) => [m.model, m.state, m.saving, m.next]), [["best", "ready", true, false], ["second", "ready", false, true]]);
  assert.ok(rows[0]!.usage.minute! > 0.9);
});

test("router: what is being saved is still used when nothing with more room can answer, so no allowance is lost", async () => {
  const a = entryOf("groq", "best");
  const b = entryOf("ovh", "other");
  const { router, fakes } = routerWith({ groq: [nearlySpent("one"), { reply: "from the saved one" }], ovh: [{ fail: { status: 500 } }] }, [a, b], 0.9);
  await router.complete(req());
  const r = await router.complete(req());
  assert.equal(r.text, "from the saved one"); // the other model failed: the last 5% of "best" is there for exactly this
  assert.equal(r.switched, undefined);
  assert.equal(fakes.ovh!.calls.length, 1);
});

test("router: the switching point is Michael's to set; at 100% a model is used until its limit", async () => {
  const a = entryOf("groq", "best");
  const b = entryOf("groq", "second");
  const off = routerWith({ groq: [nearlySpent("one"), { reply: "still best" }] }, [a, b]); // no switchAt: the limit itself
  await off.router.complete(req());
  assert.equal((await off.router.complete(req())).text, "still best");
  assert.deepEqual(off.fakes.groq!.calls.map((c) => c.model.id), ["best", "best"]);
  assert.equal(off.router.models()[0]!.saving, false);
  // Every model past the point: the order stays as it is.
  const all = routerWith({ groq: [nearlySpent("a1"), nearlySpent("b1"), { reply: "a2" }] }, [a, b], 0.5);
  await all.router.complete(req());
  await all.router.complete(req());
  assert.equal((await all.router.complete(req())).text, "a2");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x" }).switchAt, 0.9);
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_SWITCH_AT: "75" }).switchAt, 0.75);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_SWITCH_AT: "20" }), /IMPEX_SWITCH_AT/);
});

test("in the app: Michael is told once per task that the model switched, and the model list shows usage and who answers next", async () => {
  const step = (id: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "get_datetime", input: {} }] });
  const { app, gemini, groq } = testApp({
    gemini: [{ ...step("1"), rate: { limits: { tpm: 30_000 }, left: { tpm: { remaining: 100, resetMs: 60_000 } } } }],
    groq: [step("2"), { reply: "done" }],
  });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "Read the clock twice and compare the readings.");
  assert.equal(reply.text, "done");
  assert.equal(gemini.calls.length, 1);
  assert.equal(groq.calls.length, 2);
  // Provider unavailable / switched notices are filtered per user preference
  assert.deepEqual(reply.notices, []);
  const rows = app.models();
  assert.deepEqual(rows.slice(0, 2).map((m) => [m.model, m.saving, m.next]), [["gemini-flash-latest", true, false], ["openai/gpt-oss-120b", false, true]]);
  const text = renderModels(rows, app.modelProviders());
  assert.match(text, /1\. Gemini gemini-flash-latest: ready.*used (9\d|100)% of its minute; being saved \(others have more room\)/);
  assert.match(text, /2\. Groq openai\/gpt-oss-120b: ready.*answers next/);
  app.close();
});

test("a model a provider starts offering is announced in the window; a provider Michael just added is not news", async () => {
  let ids = ["models/gemini-3.1-flash"];
  const fetchFn = (async () => json({ data: ids.map((id) => ({ id })) })) as typeof fetch;
  const { app } = testApp({}, { GEMINI_API_KEY: "", IMPEX_KEYLESS: "off" }, { fetch: fetchFn });
  // testApp passes its own two adapters, so Gemini is switched on the way the Models page does it.
  assert.deepEqual(await app.addKey("gemini", "g-key-000000000000"), { ok: true, models: ["gemini-3.1-flash"] });
  await app.discoverModels();
  assert.equal(app.inbox.after(0).length, 0); // the first look is the baseline
  await app.discoverModels();
  assert.equal(app.inbox.after(0).length, 0); // nothing changed
  ids = ["models/gemini-3.1-flash", "models/gemini-3.8-flash"];
  await app.discoverModels();
  const news = app.inbox.after(0);
  assert.equal(news.length, 1);
  assert.equal(news[0]!.title, "New models");
  assert.equal(news[0]!.text, "New in my rotation: Gemini gemini-3.8-flash. I use them automatically.");
  assert.equal(app.modelOf("gemini"), "gemini-3.8-flash"); // and the newer one is tried first
  app.close();
});

test("a model that hangs or is overloaded is passed over quickly instead of thinking forever (ADR-0032)", async () => {
  const dir = tmp();
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const make = (steps: FakeStep[], candidates: CatalogEntry[], timeoutMs = 400) => {
    const fake = new FakeProvider("gemini", steps);
    return { fake, router: createRouter({ candidates, usage, logger, timeoutMs, quickTimeoutMs: 40, dailyBudgetUsd: 5, registry: createRegistry([fake]), retry: { attempts: 1, delayMs: 1 } }) };
  };
  const a = entryOf("gemini", "new-flash");
  const b = entryOf("gemini", "old-flash");
  // The first model hangs: cut at the short limit, the second answers, and the first rests.
  // The general limit (20 s) is above the hang (5 s), so only the short limit can cut it: no wall-clock bound is needed.
  const hung = make([{ delayMs: 5_000, then: { reply: "late" } }, { reply: "quick answer" }], [a, b], 20_000);
  assert.equal((await hung.router.complete(req())).text, "quick answer");
  assert.equal(hung.router.models()[0]!.state, "resting");
  // Overloaded (503): no second try on it while another model can answer, and only that model rests.
  const busy = make([{ fail: { status: 503, message: "This model is currently experiencing high demand." } }, { reply: "from the other" }], [a, b]);
  assert.equal((await busy.router.complete(req())).text, "from the other");
  assert.deepEqual(busy.fake.calls.map((c) => c.model.id), ["new-flash", "old-flash"]);
  assert.deepEqual(busy.router.models().map((m) => m.state), ["resting", "ready"]);
  // An answer that is simply long: the last model that can answer always gets the full time.
  const long = make([{ delayMs: 120, then: { reply: "x" } }, { delayMs: 120, then: { reply: "the long answer" } }], [a, b]);
  assert.equal((await long.router.complete(req())).text, "the long answer");
  // The only model: it keeps the full time and its second try.
  const only = make([{ fail: { status: 503 } }, { delayMs: 120, then: { reply: "alone" } }], [a]);
  assert.equal((await only.router.complete(req())).text, "alone");
});

test("a long task sends only its newest tool results in full, so it does not burn a day's allowance", async () => {
  const { keepRecentResults, SHORTENED } = await import("../../src/brain/agent.ts");
  const big = "x".repeat(5_000);
  const msgs = [{ role: "user" as const, text: "go" }, ...Array.from({ length: 6 }, (_, i) => [
    { role: "assistant" as const, text: "", toolCalls: [{ id: String(i), name: "read_code", input: {} }] },
    { role: "tool" as const, text: big, toolCallId: String(i) },
  ]).flat()];
  const out = keepRecentResults(msgs);
  const tools = out.filter((m) => m.role === "tool");
  assert.equal(tools.filter((m) => m.text.endsWith(SHORTENED)).length, 2);
  assert.equal(tools.slice(-4).every((m) => m.text === big), true);
  assert.equal(msgs[2]!.text, big); // the saved conversation itself is untouched
});
