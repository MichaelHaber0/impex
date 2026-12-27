import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { complexity, ModelGate, type Candidate, type ProviderPolicy } from "../../src/public/model-gate.ts";

const allowed = (provider: string, requestsPerDay = 100, trains: boolean | "unknown" = false): ProviderPolicy =>
  ({ provider, endUsers: "allowed", reviewedOn: "2026-12-02", trainsOnPrompts: trains, pool: { requestsPerDay, tokensPerDay: 1_000_000 } });
const free = (provider: string, model: string, tier: Candidate["tier"] = "efficient"): Candidate => ({ provider, model, price: { input: 0, output: 0 }, tier, context: 32_000, tools: true });

function gate(o: { policies?: ProviderPolicy[]; candidates?: Candidate[]; user?: { requestsPerDay: number; tokensPerDay: number }; off?: boolean; disabled?: string[] } = {}) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  return new ModelGate({
    accounts, policies: o.policies ?? [allowed("p1"), allowed("p2")],
    candidates: o.candidates ?? [free("p1", "small"), free("p2", "big", "strong")],
    user: o.user ?? { requestsPerDay: 50, tokensPerDay: 100_000 },
    settings: () => ({ inferenceOff: Boolean(o.off), disabledProviders: new Set(o.disabled ?? []) }),
  });
}
const ask = (text = "hi", account = "u1") => ({ account, text, estTokens: 500, needsTools: false, private: false });

test("only priced-at-zero models of providers reviewed for end users are ever chosen", () => {
  const g = gate({
    policies: [allowed("free-ok"), { ...allowed("unreviewed"), endUsers: "unreviewed" }, { ...allowed("banned"), endUsers: "forbidden" }],
    candidates: [
      { ...free("free-ok", "paid"), price: { input: 0.1, output: 0 } },
      { ...free("free-ok", "unknown-price"), price: undefined },
      free("unreviewed", "m"), free("banned", "m"), free("nopolicy", "m"),
    ],
  });
  const r = g.choose(ask());
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, "no-free-model");
  assert.deepEqual(g.eligible(), []);
});

test("hard requests go to strong models, simple ones to efficient", () => {
  const g = gate();
  const a = g.choose(ask("hello"));
  const b = g.choose(ask("Please analyze and compare these two strategies step by step"));
  assert.ok(a.ok && b.ok);
  assert.equal(a.ok && a.candidate.model, "small");
  assert.equal(b.ok && b.candidate.model, "big");
  assert.equal(complexity("x".repeat(700)), "complex");
});

test("E-1521: a short question goes to a strong model too, until most of its day's allowance is used; a live call stays quick", () => {
  const strong = { ...free("p2", "big", "strong"), pool: { requestsPerDay: 20, tokensPerDay: 1_000_000 } }; // its own allowance, as Groq gives each model
  const g = gate({ policies: [allowed("p1", 100), allowed("p2", 1000)], candidates: [free("p1", "small"), strong], user: { requestsPerDay: 500, tokensPerDay: 10_000_000 } });
  const who = (text: string, more: object = {}) => { const c = g.choose({ ...ask(text), ...more }); return c.ok ? c.candidate.model : c.reason; };
  assert.equal(who("who wrote sapiens"), "big");
  assert.equal(who("no"), "big");
  assert.equal(who("who wrote sapiens", { quick: true }), "small");
  assert.equal(who("thanks!"), "small");
  const next = Array.from({ length: 20 }, () => who("what song is this"));
  assert.equal(next.filter((m) => m === "big").length, 12, "14 of its 20 a day go to ordinary messages");
  assert.equal(next.at(-1), "small");
  assert.equal(who("compare these two plans"), "big", "the rest is there for the hard ones");
});

test("E-1521 with E-1504: of an allowance all models of a provider share, the rest is there for the hard questions of people who had little", () => {
  const g = gate({ policies: [allowed("p1", 1000), allowed("p2", 20)], user: { requestsPerDay: 500, tokensPerDay: 10_000_000 } });
  const who = (text: string, account?: string) => { const c = g.choose(ask(text, account)); return c.ok ? c.candidate.model : c.reason; };
  assert.equal(Array.from({ length: 20 }, () => who("what song is this")).filter((m) => m === "big").length, 13, "open to everybody: three quarters of 18");
  assert.equal(who("compare these two plans"), "small", "u1 had more than a tenth of it");
  assert.equal(who("compare these two plans", "u2"), "big");
  assert.equal(who("what song is this", "u3"), "small", "an ordinary one is not what it is kept for");
});

test("private requests skip providers that may train on or keep prompts", () => {
  const g = gate({ policies: [allowed("p1", 100, "unknown"), allowed("p2", 100, false)] });
  const r = g.choose({ ...ask("hello"), private: true });
  assert.equal(r.ok && r.candidate.provider, "p2");
});

test("a provider account's pool is shared by all its models and falls over to the next provider", () => {
  const g = gate({ policies: [allowed("p1", 3), allowed("p2", 1000)], candidates: [free("p1", "a"), free("p1", "b"), free("p2", "c")] });
  const used = Array.from({ length: 5 }, (_, i) => g.choose(ask("hi", `u${i}`))).map((r) => r.ok && r.candidate.provider);
  // Rotation (ADR-0175) spreads by how full each pool is, so the small pool is not emptied first; it still never takes more
  // than 90% of 3 = 2, and everyone is served.
  assert.ok(used.every(Boolean), JSON.stringify(used));
  assert.ok(used.filter((p) => p === "p1").length <= 2, JSON.stringify(used));
});

test("user allowance: refused with a reset time, never charged when refused", () => {
  const g = gate({ user: { requestsPerDay: 2, tokensPerDay: 100_000 } });
  assert.ok(g.choose(ask()).ok);
  assert.ok(g.choose(ask()).ok);
  const r = g.choose(ask());
  assert.equal(!r.ok && r.reason, "user-limit");
  assert.ok(!r.ok && r.retryAt! > Date.now());
  assert.ok(g.choose(ask("hi", "someone-else")).ok); // one heavy user does not block others
});

test("concurrent reservations never exceed a pool", async () => {
  const g = gate({ policies: [allowed("p1", 11)], candidates: [free("p1", "a")], user: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } });
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => Promise.resolve().then(() => g.choose(ask("hi", `u${i}`))))); // fifty people: a few would be stopped at their part of it (E-1504)
  assert.equal(results.filter((r) => r.ok).length, 9);
  assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "pool-limit"));
});

test("unused tokens are given back; operator switches and the circuit breaker stop providers", () => {
  const g = gate({ user: { requestsPerDay: 100, tokensPerDay: 1000 } });
  const r = g.choose({ ...ask(), estTokens: 900 });
  assert.ok(r.ok);
  r.ok && r.settle({ tokens: 100, outcome: "ok" });
  assert.ok(g.choose({ ...ask(), estTokens: 800 }).ok); // 100 + 800 fits only because 800 came back
  assert.equal((gate({ off: true }).choose(ask()) as { reason: string }).reason, "off");
  const d = gate({ disabled: ["p1"] }).choose(ask());
  assert.equal(d.ok && d.candidate.provider, "p2");
  const g2 = gate();
  for (let i = 0; i < 3; i++) g2.record("p1", false);
  const c = g2.choose(ask());
  assert.equal(c.ok && c.candidate.provider, "p2");
  assert.equal(g2.health().find((h) => h.provider === "p1")!.open, true);
});

test("usage beyond the reservation is charged; caller-side failures never open the breaker", () => {
  const g = gate({ user: { requestsPerDay: 100, tokensPerDay: 1000 } });
  const r = g.choose({ ...ask(), estTokens: 100 });
  assert.ok(r.ok);
  r.ok && r.settle({ tokens: 950, outcome: "ok" });
  const next = g.choose({ ...ask(), estTokens: 100 });
  assert.equal(!next.ok && next.reason, "user-limit"); // 950 + 100 > 1000
  const g2 = gate();
  for (let i = 0; i < 5; i++) { const c = g2.choose(ask()); assert.ok(c.ok); c.ok && c.settle({ tokens: 0, outcome: "caller" }); }
  assert.equal(g2.health().every((h) => !h.open), true);
});

test("E-1512: one person cannot use up the day's listening for everybody; what was not heard is given back", () => {
  const g = gate({ policies: [allowed("p1")] });
  const hear = (account: string, seconds = 5) => g.hear(account, "p1", seconds);
  let mine = 0;
  while (typeof hear("talker") !== "string") mine++;
  assert.ok(mine >= 60 && mine <= 70, `most of a quiet day, not all of it: ${mine}`);
  assert.match(String(hear("talker")), /your part of today's free listening/i);
  assert.equal(g.hear("local", "local", 300) instanceof Function, true, "a server on this machine has no such limit");
  // Five minutes cost as much of the provider's day as five sentences.
  const back = hear("reporter", 300);
  assert.ok(back instanceof Function);
  let left = 0;
  while (typeof hear("reporter") !== "string") left++;
  assert.equal(left, 9 - 5, "the rest of this person's part");
  back();
  assert.ok(hear("reporter") instanceof Function, "nothing was heard: it does not count");
  let others = 0;
  for (let i = 0; i < 20; i++) if (typeof hear(`person ${i}`) !== "string") others++;
  assert.ok(others >= 10, `the others are still heard: ${others}`);
  while (typeof hear(`late ${mine++}`) !== "string") { /* the whole day */ }
  assert.match(String(hear("nobody yet")), /^Today's free listening is used up/);
  assert.match(String(g.mayHear("nobody yet", "p1")), /used up/, "known before a call is offered");
});

test("the stress test's calls count in the day's pools and in nobody's own allowance, and stop at its share of a pool", () => {
  const accounts = new Accounts(":memory:", randomBytes(32)), DAY = 86_400_000, now = Date.now();
  const own = { ...free("p1", "own"), pool: { requestsPerDay: 10, tokensPerDay: 10_000 } }, paid = { ...free("p1", "paid"), price: { input: 1, output: 1 } };
  const g = new ModelGate({ accounts, policies: [allowed("p1", 100)], candidates: [own, free("p1", "plain"), paid], user: { requestsPerDay: 50, tokensPerDay: 100_000 }, settings: () => ({ inferenceOff: false, disabledProviders: new Set() }), now: () => now });
  const used = (key: string) => accounts.used(key, DAY, now);

  const first = g.reserve(own, 1_000, 0.5)!;
  assert.deepEqual([used("pool:p1:requests"), used("pool:p1:tokens"), used("pool:p1/own:requests"), used("pool:p1/own:tokens")], [1, 1_000, 1, 1_000]);
  first(300);
  assert.deepEqual([used("pool:p1:tokens"), used("pool:p1/own:tokens")], [300, 300], "what was not used is given back");
  g.reserve(own, 1_000, 0.5)!(1_500);
  assert.deepEqual([used("pool:p1:tokens"), used("pool:p1/own:tokens")], [1_800, 1_800], "what was used beyond it is charged");
  g.reserve(own, 1_000, 0.5)!();
  assert.deepEqual([used("pool:p1:requests"), used("pool:p1/own:requests"), used("pool:p1/own:tokens")], [2, 2, 1_800], "a call that never went out costs nothing");
  for (let i = 0; i < 3; i++) assert.ok(g.reserve(own, 10, 0.5));
  assert.equal(g.reserve(own, 10, 0.5), undefined, "five of its ten requests are used, the rest is for chats");
  assert.equal(used("pool:p1:requests"), 5, "a refusal takes nothing from the provider's pool either");
  assert.ok(g.reserve(free("p1", "plain"), 10, 0.5), "its sibling has none of its own and goes on");
  assert.ok(g.choose(ask()).ok, "the chats still have the other half");
  assert.equal(g.reserve(paid, 10, 0.5), undefined, "never a model that costs money");
  assert.equal(used("user:u1:requests"), 1, "only the chat's own request");
});

test("each model's standing: what is used of its day, until when it rests, and what the operator switched off", () => {
  const g = gate({ disabled: ["p2"], candidates: [{ ...free("p1", "small"), pool: { requestsPerDay: 10, tokensPerDay: 10_000 } }, free("p2", "big", "strong"), { ...free("p1", "paid"), price: { input: 1, output: 1 } }] });
  const until = Date.now() + 60_000;
  assert.ok(g.choose(ask()).ok);
  g.coolDown("p1", "small", until);
  const [small, big, ...none] = g.standing();
  assert.deepEqual(none, [], "a model that costs money is not one of them");
  assert.deepEqual({ model: small!.candidate.model, off: small!.off, restUntil: small!.restUntil, own: small!.own, requests: small!.provider.requests }, { model: "small", off: false, restUntil: until, own: { requestsPerDay: 10, tokensPerDay: 10_000, requests: 1, tokens: 500 }, requests: 1 });
  assert.deepEqual({ off: big!.off, own: big!.own, restUntil: big!.restUntil }, { off: true, own: undefined, restUntil: 0 });
});
