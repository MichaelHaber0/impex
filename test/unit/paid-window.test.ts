// ADR-0401 in the IMPEX window: the box on the Models page where Michael enters the key of his organization, its switch and
// its amounts; what the status page says; a message that must be answered for free; and a key that landed in the chat
// instead of in its box. The Claude API is a stand-in (claude-wire.ts): nothing leaves this computer, nothing is spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_HELPERS } from "../../src/config/paid.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho, PROOF } from "../../src/http/who.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { KEY, ORG, OTHER_ORG, claudeWire, onlyClaude, type WireReply } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "w".repeat(32), OWN = "o".repeat(43);
const ASKED = "Use Sonnet 5.6: what is a monad?";
const ENTER = { action: "enter", key: KEY, organization: ORG };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function win(t: { after(fn: () => unknown): void }, o: { free?: FakeStep[]; claude?: WireReply | WireReply[]; whose?: WireReply } = {}) {
  const wire = claudeWire(o.claude ?? { text: "Sonnet's answer." }, o.whose);
  const copies = process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-")); // never the real home folder
  const ta = testApp({ gemini: o.free ?? [] }, {}, { fetch: onlyClaude(wire) });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0, who: createWho({ windowKey: OWN }) });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", [PROOF]: `window ${OWN}` }; // as the desktop app sends it
  const ask = async (route: string, init: RequestInit = {}) => {
    const res = await fetch(base + route, { headers, ...init });
    const text = await res.text();
    return { status: res.status, text, data: (() => { try { return JSON.parse(text) as Json; } catch { return {}; } })() };
  };
  const get = (route: string) => ask(route);
  const post = (route: string, body: unknown) => ask(route, { method: "POST", body: JSON.stringify(body) });
  /** Everything IMPEX wrote into its data folder, as one text; the key lies locked in it. */
  const written = () => fs.readdirSync(ta.dataDir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "latin1")).join("\n");
  return { ...ta, wire, copies, base, get, post, ask, written };
}

test("window: without a key the box says so, costs nothing to look at, and needs the sign-in", async (t) => {
  const w = await win(t);
  const r = await w.get("/v1/models/claude");
  assert.equal(r.status, 200);
  assert.equal(r.data.state, "none");
  assert.deepEqual(r.data.models.map((m: Json) => m.name), ["Claude Sonnet 5.6", "Claude Opus 5.6"]);
  assert.equal(r.data.spent.limitUsd, 89);
  assert.equal(w.wire.sent.length, 0);
  for (const method of ["GET", "POST"]) {
    const res = await fetch(`${w.base}/v1/models/claude`, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify(ENTER) } : {}) });
    assert.equal(res.status, 401);
  }
  assert.equal((await w.ask("/v1/models/claude", { method: "PUT", body: "{}" })).status, 405);
  assert.equal(w.app.claude.status().state, "none");
});

test("window: the key of the organization he names is checked for free and switched on, and no page, report or log ever shows it", async (t) => {
  const w = await win(t);
  const r = await w.post("/v1/models/claude", ENTER);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.data.state, r.data.organization, r.data.spent.totalUsd], ["on", ORG, 0]);
  assert.deepEqual(r.data.models.map((m: Json) => m.usable), [true, true]);
  assert.equal(w.wire.paid.length, 0, "entering it costs nothing");
  assert.equal(w.wire.free.length, 2, "it asked whose key it is and for the two models");
  await w.post("/v1/messages", { text: ASKED });
  assert.equal(w.wire.paid.length, 1);
  for (const route of ["/v1/models/claude", "/v1/models", "/v1/state", "/v1/settings", "/v1/status", "/v1/costs", "/v1/ops", "/v1/overview", "/v1/logs", "/v1/sessions", "/v1/memory/export"]) {
    const seen = await w.get(route);
    assert.equal(seen.status, 200, route);
    assert.ok(!seen.text.includes(KEY.slice(0, 40)), route);
  }
  assert.ok(!w.written().includes(KEY.slice(0, 40)));
  assert.ok(!w.stderr.join("").includes(KEY.slice(0, 40)));
});

test("window: a key of another organization is refused in words that name both, and nothing is kept", async (t) => {
  const w = await win(t, { whose: { org: OTHER_ORG } });
  const r = await w.post("/v1/models/claude", ENTER);
  assert.equal(r.status, 400);
  assert.match(r.data.error, new RegExp(OTHER_ORG));
  assert.match(r.data.error, new RegExp(ORG));
  assert.ok(!r.text.includes(KEY.slice(0, 40)));
  assert.equal((await w.get("/v1/models/claude")).data.state, "none");
  assert.equal(fs.existsSync(path.join(w.dataDir, "paid-claude.json")), false);
  assert.equal(fs.existsSync(path.join(w.dataDir, "claude-spend.jsonl")), false);
});

test("window: the switch turns the help off and on again, and removing the key keeps what was spent", async (t) => {
  const w = await win(t, { free: [{ reply: "The free answer." }, { reply: "The free answer." }] });
  await w.post("/v1/models/claude", ENTER);
  const asked = async () => (await w.post("/v1/messages", { text: ASKED })).data.reply.text;
  assert.equal(await asked(), "Sonnet's answer.");
  const spent = (await w.get("/v1/models/claude")).data.spent.totalUsd;
  assert.ok(spent > 0);

  const off = await w.post("/v1/models/claude", { action: "off" });
  assert.deepEqual([off.status, off.data.state], [200, "off"]);
  assert.equal(await asked(), "The free answer.");

  const checks = w.wire.free.length;
  const on = await w.post("/v1/models/claude", { action: "on" });
  assert.deepEqual([on.status, on.data.state], [200, "on"]);
  assert.ok(w.wire.free.length > checks, "it asked again whose key it is");
  assert.equal(await asked(), "Sonnet's answer.");

  const gone = await w.post("/v1/models/claude", { action: "remove" });
  assert.deepEqual([gone.status, gone.data.state], [200, "none"]);
  assert.ok(gone.data.spent.totalUsd > spent, "the limit is for good: a new key goes on from here");
  assert.equal(await asked(), "The free answer.");
  const back = await w.post("/v1/models/claude", { action: "on" });
  assert.equal(back.status, 400);
  assert.match(back.data.error, /no key/i);
  assert.equal(w.wire.paid.length, 2);
});

test("window: a request that is not understood changes nothing, and no limit can be sent along", async (t) => {
  const w = await win(t);
  for (const body of [{ action: "enter", key: KEY }, { ...ENTER, limitUsd: 500 }, { action: "on", limitUsd: 500 }, { action: "raise" }, {}, { action: "enter", key: KEY, organization: ["x"] }, { ...ENTER, key: `${KEY}${"x".repeat(2000)}` }]) {
    const r = await w.post("/v1/models/claude", body);
    assert.equal(r.status, 400, r.text);
    assert.ok(!r.text.includes(KEY.slice(0, 40)), "what he typed is not sent back");
  }
  const torn = await w.ask("/v1/models/claude", { method: "POST", body: `{"action":"enter","key":"${KEY}` });
  assert.equal(torn.status, 400);
  assert.ok(!torn.text.includes(KEY.slice(0, 40)));
  assert.equal((await w.get("/v1/models/claude")).data.state, "none");
  assert.equal(w.wire.sent.length, 0);
  assert.ok(!w.written().includes(KEY.slice(0, 40)));
});

test("window: a key that cannot be saved is said in words, and nothing is switched on", async (t) => {
  const w = await win(t, { free: [{ reply: "The free answer." }] });
  fs.mkdirSync(path.join(w.dataDir, "paid-claude.json")); // as good as a full disk, on every system and for every user
  const r = await w.post("/v1/models/claude", ENTER);
  assert.equal(r.status, 400, r.text);
  assert.match(r.data.error, /could not save/);
  assert.ok(!r.text.includes(KEY.slice(0, 40)));
  assert.equal((await w.get("/v1/models/claude")).data.state, "none");
  assert.equal((await w.post("/v1/messages", { text: ASKED })).data.reply.text, "The free answer.");
  assert.equal(w.wire.paid.length, 0);
});

test("window: a message sent with freeOnly is answered by a free model, whatever it asks for, and is not taken up again after a restart", async (t) => {
  const w = await win(t, { free: [{ reply: "The free answer." }, { reply: "The free answer." }] });
  await w.post("/v1/models/claude", ENTER);
  let seen: unknown;
  const handle = w.app.orchestrator.handle.bind(w.app.orchestrator);
  w.app.orchestrator.handle = (s, text, h) => { seen = h?.noResume; return handle(s, text, h); };
  assert.equal((await w.post("/v1/messages", { text: ASKED, freeOnly: true })).data.reply.text, "The free answer.");
  assert.equal(seen, true);
  const res = await w.post("/v1/messages", { text: ASKED, freeOnly: true, stream: true });
  assert.match(res.text, /The free answer\./);
  assert.equal(seen, true, "a run that goes on after a restart would have forgotten the word");
  assert.equal(w.wire.paid.length, 0);
  assert.equal((await w.post("/v1/messages", { text: ASKED, freeOnly: false })).status, 400, "there is no way to ask for paid help this way");
  assert.equal((await w.post("/v1/messages", { text: ASKED })).data.reply.text, "Sonnet's answer.");
});

test("window: the status page names the one exception to $0 as soon as there is a key, and how it stands", async (t) => {
  const w = await win(t);
  const item = async (id: string) => (await w.get("/v1/status")).data.items.find((i: Json) => i.id === id) as Json | undefined;
  assert.equal(await item("claude"), undefined);
  assert.match((await item("budget"))!.detail, /^No paid model or service is used\./);
  await w.post("/v1/models/claude", ENTER);
  const on = (await item("claude"))!;
  assert.equal(on.title, "Claude Opus 5.6 and Sonnet 5.6: $0.00 spent of at most $89.00, ever");
  assert.equal(on.group, "Safety");
  assert.equal(on.state, "fact");
  assert.match(on.detail, new RegExp(ORG));
  const budget = (await item("budget"))!;
  assert.equal(budget.title, "Spending limit: $0, apart from Claude");
  assert.doesNotMatch(budget.detail, /^No paid model or service is used\./);
  await w.post("/v1/models/claude", { action: "off" });
  assert.equal((await item("claude"))!.state, "off");
  await w.post("/v1/models/claude", { action: "on" });
  for (const dir of [w.dataDir, w.copies]) fs.writeFileSync(path.join(dir, "claude-spend.jsonl"), "nothing of it can be read\n");
  const stopped = (await item("claude"))!;
  assert.equal(stopped.state, "broken");
  assert.equal(stopped.title, "Claude Opus 5.6 and Sonnet 5.6: stopped", "no amount is shown that is not known");
  assert.match(stopped.detail, /count/);
});

test("window: a Claude key that lands in the chat goes to no model and is kept nowhere; the reply says where it belongs", async (t) => {
  const w = await win(t, { free: [{ reply: "Go on." }] });
  for (const text of [`here is the key ${KEY}`, KEY, `ANTHROPIC_API_KEY=${KEY}\nplease use Opus`]) {
    const r = await w.post("/v1/messages", { text });
    assert.equal(r.status, 200);
    assert.match(r.data.reply.text, /Models page/);
    assert.ok(!r.text.includes(KEY.slice(0, 40)));
    assert.equal(w.gemini.calls.length, 0);
    assert.equal(w.wire.sent.length, 0);
  }
  assert.ok(!w.written().includes(KEY.slice(0, 40)));
  // The conversation goes on, and shows that something was held back.
  const first = await w.post("/v1/messages", { text: KEY });
  const next = await w.post("/v1/messages", { text: "What now?", session: first.data.session });
  assert.equal(next.data.reply.text, "Go on.");
  assert.ok(!JSON.stringify(w.gemini.calls[0]!.messages).includes(KEY.slice(0, 40)));
  assert.equal(w.app.claude.status().state, "none", "a key in the chat is not taken: he has not said which organization it is to bill");
  // Not even in this program's memory: whatever reads the conversation later cannot find it.
  const s = w.app.orchestrator.createSession();
  await w.app.orchestrator.handle(s, `take ${KEY}`);
  assert.equal(s.messages[0]!.text, "take [REDACTED]");
  assert.ok(!JSON.stringify(s).includes(KEY.slice(0, 40)));
});

test("window: a Claude key sent while a task runs does not reach the model either", async (t) => {
  const w = await win(t, { free: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "calculate", input: { expression: "17 * 23" } }] }, { reply: "391." }] });
  let told = false;
  const r = await w.app.orchestrator.handle(w.app.orchestrator.createSession(), "What is 17 times 23?", { inbox: () => (told ? [] : ((told = true), [`take this: ${KEY} and be quick`])) });
  assert.equal(r.text, "391.");
  const sent = JSON.stringify(w.gemini.calls.at(-1)!.messages);
  assert.match(sent, /and be quick/);
  assert.ok(!sent.includes(KEY.slice(0, 40)));
  assert.ok(!w.written().includes(KEY.slice(0, 40)));
});

test("window: made-up keys in ordinary text are no reason to stop", async (t) => {
  const w = await win(t, { free: [{ reply: "It is a placeholder." }] });
  assert.equal((await w.post("/v1/messages", { text: "In .env it says ANTHROPIC_API_KEY=sk-ant-your-key-here, is that right?" })).data.reply.text, "It is a placeholder.");
});

test("window: the key's name in the older box and on the chat's key command points to the right place", async (t) => {
  const w = await win(t);
  for (const provider of ["anthropic", "claude"]) {
    const r = await w.post("/v1/models/key", { provider, key: KEY });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Models page/);
  }
  assert.equal(w.wire.sent.length, 0);
  assert.equal(CLAUDE_HELPERS.sonnet.id, "claude-sonnet-5-6");
});
