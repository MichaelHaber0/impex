// E-610 (ADR-0221): which private-safe model route exists, what to add when none does, and the early plain stop before
// private data is read. Pure functions and a stub gate: nothing is called, nothing is sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FREE_PROVIDERS, PROVIDER_TERMS, keepsDataPrivate } from "../../src/models/free-providers.ts";
import { BUSINESS_STEP_TOKENS, PRIVATE_WAIT_MS, privateRoutes, withPrivateRouteHold, type PrivateModelRow } from "../../src/models/private-routes.ts";
import type { DirectiveGate } from "../../src/directives/store.ts";

const row = (provider: string, over: Partial<PrivateModelRow> = {}): PrivateModelRow => {
  const model = over.model ?? `${provider}-m`;
  return { provider, model, state: "ready", readyInMs: 0, keepsPrivate: keepsDataPrivate(provider, model), ...over };
};
const on = (...ids: string[]) => new Set(ids);
const route = (r: ReturnType<typeof privateRoutes>, id: string) => r.routes.find((x) => x.id === id)!;

test("E-610: the routes are exactly the free providers whose terms rule out training (no drift from PROVIDER_TERMS)", () => {
  const safe = Object.entries(PROVIDER_TERMS).filter(([id, t]) => t.dataUse === "no-training" && id !== "anthropic").map(([id]) => id).sort();
  const listed: string[] = privateRoutes({ mode: "strict", on: on("modelhost") }).routes.map((r) => r.id).sort();
  assert.ok(!privateRoutes({ mode: "strict", on: on() }).routes.some((r) => r.id === "modelhost"), "his own model server is named only when he has one (ADR-0416)");
  assert.deepEqual(listed, [...safe, ...[] as string[]].sort(), "a provider that keeps data private has no route in the report, or the report lists one that may train");
  for (const id of ["gemini", "mistral", "openrouter", "llm7", "kilo", "zen", "pollinations", "horde"]) assert.ok(!listed.includes(id), `${id} may train and must never be a private route`);
  assert.ok(FREE_PROVIDERS.length > 0);
});

test("E-610: the benchmark machine (only keyless providers, OVH resting until next year) is blocked and says what to add", () => {
  // Rotation as seen on 2026-12-13: Kilo, Zen, LLM7, Pollinations answer but may train; OVH keeps data private and rests ~19 days.
  const models = [
    row("kilo"), row("zen"), row("llm7"), row("pollinations"),
    row("ovh", { state: "resting", readyInMs: 19 * 86_400_000 }),
  ];
  const r = privateRoutes({ mode: "strict", on: on("kilo", "zen", "llm7", "pollinations", "ovh"), models });
  assert.equal(r.ready, false);
  assert.equal(r.blocked, true);
  // OVH's anonymous tier is one request per model per year: a rest in practice, so it is "scarce" whether or not it is resting now.
  assert.equal(route(r, "ovh").state, "scarce");
  assert.match(route(r, "ovh").detail, /one request per model a year/);
  assert.match(r.summary, /OVHcloud \(no key\) allows too few requests/);
  for (const id of ["ollama", "groq", "cerebras", "cloudflare"]) assert.equal(route(r, id).state, "not-set-up", id);
  assert.match(r.summary, /stopped before it starts/);
  assert.match(r.summary, /nothing is sent to a model that may train/);
  // What the owner can add, free, concrete, in the decided order: local Ollama first, then Groq and Cloudflare keys.
  // Cerebras is not on the list: a new free account needs a card now (ADR-0160), and $0 is the rule.
  assert.equal(r.add.length, 3);
  assert.match(r.add[0]!, /Ollama.*ollama pull/s);
  assert.match(r.add[1]!, /Groq key/);
  assert.match(r.add[2]!, /Cloudflare/);
  assert.match(route(r, "cerebras").detail, /needs a card/);
  // It never suggests a provider that may train, and never asks for a key's value.
  assert.doesNotMatch(r.add.join(" "), /Gemini|Mistral|OpenRouter|LLM7|Kilo|Zen|Pollinations/);
});

test("E-610: a local Ollama model that is ready makes business data usable, and nothing is blocked", () => {
  const r = privateRoutes({ mode: "strict", on: on("ollama", "kilo"), models: [row("ollama", { model: "qwen3:4b" }), row("kilo")] });
  assert.equal(r.ready, true);
  assert.equal(r.blocked, false);
  assert.equal(route(r, "ollama").state, "usable");
  assert.match(r.summary, /Ollama on this computer/);
});

test("E-610: Ollama's -cloud models run on ollama.com and do not count as a private route", () => {
  const r = privateRoutes({ mode: "strict", on: on("ollama"), models: [row("ollama", { model: "gpt-oss:120b-cloud" })] });
  assert.equal(route(r, "ollama").state, "not-set-up");
  assert.match(route(r, "ollama").detail, /-cloud/);
  assert.equal(r.blocked, true);
});

test("E-610: Groq's free 8,000 tokens a minute is reported as tight, not as usable, and does not block short work", () => {
  const withGroq = privateRoutes({ mode: "strict", on: on("groq"), models: [row("groq")] });
  assert.equal(route(withGroq, "groq").state, "tight");
  assert.match(route(withGroq, "groq").detail, /8,000 tokens a minute/);
  assert.equal(withGroq.ready, false);
  assert.equal(withGroq.blocked, false, "short steps can still be answered, so the task is not stopped up front");
  assert.match(withGroq.summary, /short steps only/);
  // Once the router has learned a larger allowance the route is usable.
  const learned = privateRoutes({ mode: "strict", on: on("groq"), models: [row("groq", { limits: { tpm: BUSINESS_STEP_TOKENS + 6_000 } })] });
  assert.equal(route(learned, "groq").state, "usable");
  assert.equal(learned.ready, true);
});

test("E-610: Cerebras ready counts; a rest within minutes counts, a rest of hours does not", () => {
  assert.equal(route(privateRoutes({ mode: "strict", on: on("cerebras"), models: [row("cerebras")] }), "cerebras").state, "usable");
  const soon = privateRoutes({ mode: "strict", on: on("cerebras"), models: [row("cerebras", { state: "resting", readyInMs: PRIVATE_WAIT_MS - 1 })] });
  assert.equal(route(soon, "cerebras").state, "usable");
  assert.equal(soon.blocked, false);
  const late = privateRoutes({ mode: "strict", on: on("cerebras"), models: [row("cerebras", { state: "resting", readyInMs: 5 * 3_600_000 })] });
  assert.equal(route(late, "cerebras").state, "resting");
  assert.match(route(late, "cerebras").detail, /5 hours/);
  assert.equal(late.blocked, true);
  assert.match(late.summary, /Cerebras is resting/);
});

test("E-610: a provider whose key was refused is off and can be re-added", () => {
  const r = privateRoutes({ mode: "strict", on: on("cloudflare"), models: [row("cloudflare", { state: "off", reason: "the key was refused" })] });
  assert.equal(route(r, "cloudflare").state, "off");
  assert.match(route(r, "cloudflare").detail, /key was refused/);
  assert.match(r.add.join(" "), /Cloudflare/);
});

test("E-610: a keyless route that is set up but not measured (doctor) is not counted as a private route", () => {
  const r = privateRoutes({ mode: "strict", on: on("ovh", "kilo") });
  assert.equal(route(r, "ovh").state, "scarce");
  assert.equal(r.ready, false);
  assert.equal(r.blocked, true);
  // A larger allowance learned from the provider's own headers would change that.
  const learned = privateRoutes({ mode: "strict", on: on("ovh"), models: [row("ovh", { limits: { rpd: 1000 } })] });
  assert.equal(route(learned, "ovh").state, "usable");
});

test("E-610: Ollama answering on this computer but not set up is named, with the one line that turns it on", () => {
  const r = privateRoutes({ mode: "strict", on: on(), models: [], ollamaSeen: ["qwen3.5:4b", "lfm2:350m"] });
  assert.equal(route(r, "ollama").state, "not-set-up");
  assert.match(route(r, "ollama").detail, /running on this computer with 2 models/);
  assert.match(route(r, "ollama").add!, /OLLAMA_MODEL=qwen3\.5:4b/);
});

test("E-610: with private routing off the report says business data may go anywhere, and blocks nothing", () => {
  const r = privateRoutes({ mode: "off", on: on("kilo"), models: [row("kilo")] });
  assert.equal(r.blocked, false);
  assert.match(r.summary, /Private routing is off/);
  assert.match(r.summary, /allow training/);
});

test("E-610: without live rotation data (doctor) it states what is set up and says it was not checked", () => {
  const r = privateRoutes({ mode: "strict", on: on("cerebras", "groq") });
  assert.equal(r.live, false);
  assert.equal(route(r, "cerebras").state, "usable");
  assert.match(route(r, "cerebras").detail, /not been checked/);
  assert.equal(route(r, "groq").state, "tight");
  assert.match(r.summary, /not checked live/);
});

// ---- the early stop ---------------------------------------------------------------------------------------------------

const allow: DirectiveGate = { check: () => undefined };
const call = (tool: string) => ({ tool, input: {}, risk: "read_only" as const, earlier: [] });

test("E-610: a private-data tool is held, plainly, while no private route can answer; other tools run", () => {
  const blocked = privateRoutes({ mode: "strict", on: on("kilo"), models: [row("kilo")] });
  const gate = withPrivateRouteHold(allow, { isPrivateTool: (n) => n === "email_inbox" || n === "contact_search", report: () => blocked });
  const held = gate.check(call("email_inbox"));
  assert.ok(held, "mail is not read when no model that keeps it private can answer");
  assert.equal(held!.rule, "private-route");
  assert.match(held!.text, /^Not run: No model that keeps your business data private can answer/);
  assert.match(held!.text, /ollama pull/);
  assert.match(held!.text, /Tell Michael this plainly/);
  assert.match(held!.text, /never suggest sending it to a model that may train/);
  assert.equal(gate.check(call("web_search")), undefined, "a tool that returns no private data is not held");
});

test("E-610: the gate lets private tools run when a route is usable, when only a tight one exists, and when routing is off", () => {
  const ok = privateRoutes({ mode: "strict", on: on("ollama"), models: [row("ollama")] });
  const tight = privateRoutes({ mode: "strict", on: on("groq"), models: [row("groq")] });
  const off = privateRoutes({ mode: "off", on: on("kilo"), models: [row("kilo")] });
  for (const report of [ok, tight, off]) {
    const gate = withPrivateRouteHold(allow, { isPrivateTool: () => true, report: () => report });
    assert.equal(gate.check(call("email_inbox")), undefined);
  }
});

test("E-610: a rule of the owner's own still comes first, and review and ran pass through", () => {
  const blocked = privateRoutes({ mode: "strict", on: on(), models: [] });
  const seen: string[] = [];
  const inner: DirectiveGate = {
    check: (c) => (c.tool === "email_inbox" ? { rule: "owner-rule", text: "Held by his rule." } : undefined),
    review: () => "needs his yes",
    ran: (c, done) => void seen.push(`${c.tool}:${done}`),
  };
  const gate = withPrivateRouteHold(inner, { isPrivateTool: () => true, report: () => blocked });
  assert.equal(gate.check(call("email_inbox"))!.rule, "owner-rule");
  assert.equal(gate.review!(call("x")), "needs his yes");
  gate.ran!(call("x"), true);
  assert.deepEqual(seen, ["x:true"]);
});

// ---- the status page and the doctor ------------------------------------------------------------------------------------

import { buildStatus, type StatusInput } from "../../src/setup/status.ts";
import { checkServices, checkSetup, readPrivateMode, privateFinding } from "../../src/cli/doctor.ts";
import { loadConfig } from "../../src/config/index.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const statusBase = (o: Partial<StatusInput> = {}): StatusInput => ({
  config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), IMPEX_DATA_DIR: "/tmp/x" }),
  platform: "linux", nodeVersion: "24.1.0", providers: [], models: [], autonomy: "ask", pcControl: false, gmail: false,
  voice: { transcribe: false, speech: null, problem: null }, channels: ["desktop"], dataWritable: true, ...o,
});
const itemOf = (r: ReturnType<typeof buildStatus>) => r.items.find((i) => i.id === "private");

test("E-610: the status page says plainly that no private model can answer, and names the free ways to add one", () => {
  const models = [row("kilo"), row("ovh", { state: "resting", readyInMs: 19 * 86_400_000 })];
  const report = privateRoutes({ mode: "strict", on: on("kilo", "ovh"), models });
  const it = itemOf(buildStatus(statusBase({ privateRoutes: report })))!;
  assert.equal(it.state, "missing");
  assert.equal(it.optional, true, "a machine that never touches mail is still ready");
  assert.match(it.title, /no private model can answer/);
  assert.match(it.fix!.text, /ollama pull/, "the first step on the page is the computer's own model");
  assert.match(it.detail, /Groq key/, "the other free ways follow in the same card");
  assert.match(it.detail, /Cloudflare/);
  assert.doesNotMatch(JSON.stringify(it), /gsk_|sk-|api[_-]?key=/i);
  // It does not change whether IMPEX is ready or what the first next step is.
  const without = buildStatus(statusBase());
  const withIt = buildStatus(statusBase({ privateRoutes: report }));
  assert.equal(withIt.ready, without.ready);
  assert.equal(withIt.headline, without.headline);
});

test("E-610: the status page item for a usable route, a tight one and switched-off routing", () => {
  const ok = itemOf(buildStatus(statusBase({ privateRoutes: privateRoutes({ mode: "strict", on: on("ollama"), models: [row("ollama")] }) })))!;
  assert.equal(ok.state, "assumed");
  assert.match(ok.title, /stays on private models/);
  const tight = itemOf(buildStatus(statusBase({ privateRoutes: privateRoutes({ mode: "strict", on: on("groq"), models: [row("groq")] }) })))!;
  assert.match(tight.title, /only short steps/);
  assert.match(tight.detail, /8,000 tokens a minute/);
  const off = itemOf(buildStatus(statusBase({ privateRoutes: privateRoutes({ mode: "off", on: on("kilo"), models: [row("kilo")] }) })))!;
  assert.equal(off.state, "off");
  assert.match(off.detail, /may be sent to any model/);
});

test("E-610: the doctor says it offline from the settings, and never prints a key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-doctor-private-"));
  const none = loadConfig({ IMPEX_DATA_DIR: dir, IMPEX_KEYLESS: "on" });
  const f = privateFinding(none, readPrivateMode(dir));
  assert.equal(f.level, "warn");
  assert.match(f.title, /^Business data \(mail, contacts, customer records\): No model that keeps your business data private can answer/);
  assert.match(f.detail!, /ollama pull/);
  assert.ok(checkSetup(none, { nodeVersion: "24.1.0", platform: "linux" }).some((x) => x.id === "private-routes"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ privateRouting: "off" }));
  assert.equal(readPrivateMode(dir), "off");
  assert.equal(privateFinding(none, "off").level, "info");
  // A Groq key is a route, but only for short steps; the key itself is never in the line.
  const withKey = loadConfig({ IMPEX_DATA_DIR: dir, GROQ_API_KEY: "gsk_SECRET_KEY_VALUE" });
  const g = privateFinding(withKey, "strict");
  assert.equal(g.level, "info");
  assert.match(g.title, /short steps only/);
  assert.doesNotMatch(JSON.stringify(g), /gsk_SECRET/);
});

test("E-610: the doctor's check of a running local Ollama carries its model names for the status page", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-doctor-ollama-"));
  const config = loadConfig({ IMPEX_DATA_DIR: dir, IMPEX_KEYLESS: "off", GROQ_API_KEY: "gsk_x" });
  const fetchFn = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("11434/api/tags")) return new Response(JSON.stringify({ models: [{ name: "qwen3.5:4b" }] }), { status: 200 });
    return new Response(JSON.stringify({ data: [{ id: "openai/gpt-oss-120b" }] }), { status: 200 });
  }) as typeof fetch;
  const found = (await checkServices(config, fetchFn)).find((f) => f.id === "ollama-local");
  assert.ok(found, "the local Ollama is reported with an id");
  assert.deepEqual(found!.names, ["qwen3.5:4b"]);
  const r = privateRoutes({ mode: "strict", on: on(), models: [], ollamaSeen: found!.names! });
  assert.match(route(r, "ollama").add!, /OLLAMA_MODEL=qwen3\.5:4b/);
});
