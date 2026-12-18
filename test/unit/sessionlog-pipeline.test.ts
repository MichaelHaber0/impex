// ADR-0185, end to end and mocked (FakeProvider and stub handlers; no network, no phone): a chat through the hub is
// recorded, reviewed when it ends, and its defects land in the findings the executive controller reads. The public
// iMessage line records metadata only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createChatHub } from "../../src/chat/hub.ts";
import { createSessionLog, publicLineHook } from "../../src/sessionlog/index.ts";
import { markFinding, openFindings, readFindings, recordFindings, findingId, renderReport } from "../../src/sessionlog/findings.ts";
import type { Review } from "../../src/sessionlog/analyze.ts";
import type { Reply } from "../../src/orchestrator.ts";
import { testApp } from "./helpers.ts";
import { loadConfig } from "../../src/config/index.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-sessionlog-"));
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const redact = (t: string) => t.replace(/gsk_\w+/g, "[REDACTED]");

const reply = (over: Partial<Reply> = {}): Reply => ({ text: "Done.", provider: "gemini", model: "m", stopReason: "end", status: "done", tokens: { input: 1, output: 1 } as Reply["tokens"], costUsd: 0, latencyMs: 5, notices: [], steps: [], ...over });

function chatSetup(handle: (text: string) => Promise<Reply>) {
  const { app, dataDir } = testApp({});
  app.orchestrator.handle = (_s, text) => handle(text);
  const dir = tmp();
  const reviews: string[][] = [];
  const log = createSessionLog({ dir, idleMs: 60_000, redact, onReview: (r) => void reviews.push(r.findings.map((f) => f.fingerprint)) });
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async (_c, t) => void sent.push(t), sessionLog: log });
  return { hub, log, dir, sent, reviews, app };
}

test("a chat through the hub is recorded; /new ends it and the review finds the failed tool and the \"I could not\" reply, with the key and the address masked", async () => {
  const s = chatSetup(async (text) => {
    if (/mail/.test(text)) return reply({ text: "I could not send it.", steps: [{ tool: "send_email", input: {}, ok: false, risk: "consequential", errorClass: "auth", output: "401 invalid_grant for me@example.test", latencyMs: 40 }] });
    return reply();
  });
  s.hub.onMessage(1, "email Bob my key gsk_abcdef123456 now");
  await s.hub.idle();
  await tick();
  s.hub.onMessage(1, "/new");
  await s.hub.idle();
  await tick(50);
  assert.equal(s.reviews.length, 1, "the conversation was reviewed when /new ended it");
  assert.deepEqual(s.reviews[0], ["tool_failed:send_email:auth", "capability_gap:send_email"], "the failed call, and the reply that says it could not");
  const f = readFindings(s.dir)[0]!;
  assert.equal(f.status, "open");
  assert.ok(f.evidence[0]!.includes("[email]"), "the error text is kept without the address");
  const closed = fs.readdirSync(path.join(s.dir, "closed"));
  assert.equal(closed.length, 1);
  const body = fs.readFileSync(path.join(s.dir, "closed", closed[0]!), "utf8");
  assert.doesNotMatch(body, /gsk_abcdef/, "the key pasted into the chat is not in the record");
  assert.doesNotMatch(body, /me@example\.test/);
  assert.match(body, /email Bob my key \[REDACTED\] now/);
  assert.ok(fs.readdirSync(path.join(s.dir, "reports")).length === 1);
  assert.match(fs.readFileSync(path.join(s.dir, "reports", fs.readdirSync(path.join(s.dir, "reports"))[0]!), "utf8"), /send_email failed \(auth\)/);
});

test("a request that ends in an error, a stop or a timeout is told apart from one that got no answer; /stop is not a defect", async () => {
  let release!: () => void;
  const s = chatSetup((text) => /boom/.test(text) ? Promise.reject(new Error("socket hang up")) : new Promise((resolve) => { release = () => resolve(reply()); }));
  s.hub.onMessage(1, "boom");
  await s.hub.idle();
  s.hub.onMessage(1, "a long job");
  await tick();
  s.hub.onMessage(1, "/stop");
  await tick();
  s.hub.onMessage(1, "/new");
  await s.hub.idle();
  await tick(50);
  assert.deepEqual(s.reviews[0], ["task_error:unexpected error socket hang up"], "the error is a finding; his own stop and the commands are not");
  release?.();
});

test("a reply the chat could not send is a P1 finding; an approval nobody answered is recorded", async () => {
  const { app, dataDir } = testApp({});
  app.orchestrator.handle = async (_s, _t, o) => { await o?.approve?.({ tool: "send_email", input: {}, risk: "consequential", reason: "r" }); return reply(); };
  const dir = tmp();
  const reviews: Array<{ fp: string; sev: string }[]> = [];
  const log = createSessionLog({ dir, idleMs: 60_000, redact, onReview: (r) => void reviews.push(r.findings.map((f) => ({ fp: f.fingerprint, sev: f.severity }))) });
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), approvalTimeoutMs: 10,
    sendOne: async () => { throw new Error("Photon refused: 400"); }, sessionLog: log });
  hub.onMessage(1, "do the thing");
  await hub.idle();
  await tick(30);
  hub.onMessage(1, "/new");
  await hub.idle();
  await tick(50);
  const fps = reviews[0]!.map((r) => r.fp);
  assert.ok(fps.includes("send_failed:reply"));
  assert.ok(fps.includes("approval_unanswered:send_email"));
  assert.equal(reviews[0]!.find((r) => r.fp === "send_failed:reply")!.sev, "P1");
});

test("IMPEX stopping mid-request is recorded as a restart, not as the person's stop", async () => {
  const { app, dataDir } = testApp({});
  app.orchestrator.handle = (_s, _t, o) => new Promise((_ok, no) => o?.signal?.addEventListener("abort", () => no(new Error("Cancelled")), { once: true }));
  const dir = tmp();
  const reviews: string[][] = [];
  const log = createSessionLog({ dir, idleMs: 60_000, redact, onReview: (r) => void reviews.push(r.findings.map((f) => f.fingerprint)) });
  const stopping = new AbortController();
  const hub = createChatHub<number>(app, { name: "test", signal: stopping.signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async () => {}, sessionLog: log });
  hub.onMessage(1, "a long job");
  await tick();
  stopping.abort();
  await hub.idle();
  await log.end({ channel: "test", chat: 1 }, "idle");
  assert.deepEqual(reviews[0], ["restart_interrupted:any"]);
});

test("a hub with no session log records nothing and behaves as before", async () => {
  const { app, dataDir } = testApp({});
  app.orchestrator.handle = async () => reply({ text: "plain" });
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async (_c, t) => void sent.push(t) });
  hub.onMessage(1, "hello");
  await hub.idle();
  assert.deepEqual(sent, ["plain"]);
});

test("findings: a defect seen again gains a sighting; one marked fixed and seen again is reopened as a regression; the file is bounded and survives damage", () => {
  const dir = tmp();
  const mk = (id: string): Review => ({ id, channel: "photon", level: "owner", startedAt: "", endedAt: "", reason: "idle", stats: { requests: 1, tasks: 1, toolCalls: 1, toolFailures: 1, replies: 1, approvals: 0 },
    findings: [{ rule: "tool_failed", severity: "P3", title: "web_search failed (transient)", detail: "d", fingerprint: "tool_failed:web_search:transient", evidence: [`line ${id}`], acceptance: "a" }] });
  recordFindings(dir, mk("c1"), "2026-12-11T10:00:00Z");
  recordFindings(dir, mk("c2"), "2026-12-11T11:00:00Z");
  let f = readFindings(dir);
  assert.equal(f.length, 1);
  assert.equal(f[0]!.sightings, 2);
  assert.deepEqual(f[0]!.sessions, ["c2", "c1"]);
  assert.equal(markFinding(dir, findingId("tool_failed:web_search:transient"), "fixed", "T-009"), true);
  assert.equal(openFindings(dir).length, 0);
  recordFindings(dir, mk("c3"), "2026-12-11T12:00:00Z");
  f = readFindings(dir);
  assert.equal(f[0]!.status, "open");
  assert.equal(f[0]!.regressions, 1);
  assert.equal(markFinding(dir, "nope", "fixed"), false);
  // A worse sighting raises the severity, never lowers it.
  const worse = mk("c4"); worse.findings[0]!.severity = "P1";
  recordFindings(dir, worse, "2026-12-11T13:00:00Z");
  assert.equal(readFindings(dir)[0]!.severity, "P1");
  // A damaged file is set aside and the last good copy is put back instead of throwing.
  fs.writeFileSync(path.join(dir, "findings.json"), "{ not json");
  assert.equal(readFindings(dir, () => {}).length, 1);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith("findings.json.corrupt-")));
  // Worst first, then oldest.
  const two = mk("c5"); two.findings.push({ rule: "unanswered_request", severity: "P1", title: "A request got no answer", detail: "d", fingerprint: "unanswered_request:any", evidence: [], acceptance: "a" });
  recordFindings(dir, two, "2026-12-11T14:00:00Z");
  assert.deepEqual(openFindings(dir).map((x) => x.severity), ["P1", "P3"].sort());
  assert.match(renderReport({ ...two, stats: two.stats }), /Conversation review c5/);
});

test("the public iMessage line records metadata only: no message, no reply, no number, no step text reaches the record", async () => {
  const dir = tmp();
  const log = createSessionLog({ dir, idleMs: 60_000, redact });
  const hook = publicLineHook(log);
  hook("acct_alice", { t: "in", len: 22, text: "my wife's phone is 555 123 4567", files: 1, outcome: "task" } as never);
  hook("acct_alice", { t: "task", status: "done", len: 40, ms: 3000, text: "reply text", steps: [{ tool: "research", ok: false }], notices: ["private"] } as never);
  hook("acct_alice", { t: "error", detail: "TypeError", ms: 10 });
  await log.end({ channel: "imessage-public", chat: "acct_alice" }, "new");
  const all = fs.readdirSync(path.join(dir, "closed")).map((f) => fs.readFileSync(path.join(dir, "closed", f), "utf8")).join("");
  // The wall-clock timestamps are not content: "17:30:43.555Z" matched /555/ one run in a thousand and failed CI (PR 153).
  // Nor is the session id, which carries a hash and the start time: "...-20261216T235552Z" failed Windows CI on PR 169 (E-925).
  // Nor is `who`, a hex hash of the chat id: "00fb4bb3555f" matched /555/ at random (about 1 run in 300).
  assert.doesNotMatch(all.replace(/"at":"[^"]*"/g, "").replace(/"id":"[^"]*"/g, "").replace(/"who":"[0-9a-f]+"/g, ""), /wife|555|reply text|research|private|acct_alice/);
  assert.match(all, /"level":"metadata"/);
  assert.match(all, /"len":22/);
});

test("settings: the session log is on by default with a 30-minute idle time and its own folder; each can be changed", () => {
  const base = { IMPEX_DATA_DIR: path.join(tmp(), "data") } as NodeJS.ProcessEnv;
  const a = loadConfig(base);
  assert.equal(a.sessionLog.enabled, true);
  assert.equal(a.sessionLog.idleMs, 30 * 60_000);
  assert.equal(a.sessionLog.dir, path.join(path.resolve(base.IMPEX_DATA_DIR!), "session-reports"));
  const b = loadConfig({ ...base, IMPEX_SESSION_LOG: "off", IMPEX_SESSION_IDLE_MIN: "5", IMPEX_SESSION_REPORTS_DIR: path.join(tmp(), "r") });
  assert.equal(b.sessionLog.enabled, false);
  assert.equal(b.sessionLog.idleMs, 5 * 60_000);
  assert.throws(() => loadConfig({ ...base, IMPEX_SESSION_IDLE_MIN: "1" }), /IMPEX_SESSION_IDLE_MIN/);
});

// The first version of this feature built the log and forgot to put it on the app, so no real chat was ever recorded
// while every hub test (which passed its own log) was green. These two tests close that gap.
test("the app carries the session log by default, and not when it is switched off", () => {
  const on = testApp({});
  assert.ok(on.app.sessionLog, "recording is on by default");
  assert.equal(on.app.sessionLog!.dir, path.join(path.resolve(on.dataDir), "session-reports"));
  on.app.close();
  const off = testApp({}, { IMPEX_SESSION_LOG: "off" });
  assert.equal(off.app.sessionLog, undefined);
  off.app.close();
});

test("every chat interface hands the app's session log to its hub", () => {
  for (const file of ["src/telegram/bot.ts", "src/whatsapp/whatsapp.ts", "src/photon/channel.ts"]) {
    const src = fs.readFileSync(path.join(import.meta.dirname, "../..", file), "utf8");
    assert.match(src, /createChatHub[^]*?sessionLog: app\.sessionLog/, `${file} must pass sessionLog to createChatHub`);
  }
});

test("a chat on the real app (its own session log, a FakeProvider) is recorded and reviewed at /new", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "hello there" }] });
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), sendOne: async () => {}, sessionLog: app.sessionLog! });
  hub.onMessage(1, "say hello");
  await hub.idle();
  hub.onMessage(1, "/new");
  await hub.idle();
  await tick(50);
  const dir = app.sessionLog!.dir;
  const index = fs.readFileSync(path.join(dir, "index.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { channel: string; requests: number; findings: string[] });
  assert.equal(index.length, 1);
  assert.equal(index[0]!.requests, 1);
  assert.deepEqual(index[0]!.findings, [], "a plain answered request is clean");
  app.close();
});
