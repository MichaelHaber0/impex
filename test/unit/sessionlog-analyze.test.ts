// ADR-0185: the review of a finished conversation. Each rule is shown with a conversation that has the defect and one
// that does not, and a conversation recorded as metadata (anyone but the owner) is shown to yield no text-based finding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeConversation } from "../../src/sessionlog/analyze.ts";
import type { ClosedConversation } from "../../src/sessionlog/recorder.ts";
import type { SessionEvent } from "../../src/sessionlog/events.ts";

let n = 0;
const at = () => new Date(Date.parse("2026-12-11T10:00:00Z") + ++n * 1000).toISOString();
const ev = (e: Omit<SessionEvent, "at">): SessionEvent => ({ ...e, at: at() });
const conv = (events: Array<Omit<SessionEvent, "at">>, over: Partial<ClosedConversation> = {}): ClosedConversation => ({
  id: "photon-abc123abc123-20261211T100000Z", channel: "photon", who: "abc123abc123", level: "owner", startedAt: at(), endedAt: at(), reason: "idle",
  events: events.map(ev), ...over,
});
const rules = (c: ClosedConversation) => analyzeConversation(c).findings.map((f) => f.fingerprint);

const ask = (text: string) => ({ t: "in" as const, len: text.length, text });
const done = (extra: Partial<SessionEvent> = {}) => ({ t: "task" as const, status: "done", len: 20, ms: 4000, steps: [], ...extra });

test("a clean conversation has no findings and counts what happened", () => {
  const r = analyzeConversation(conv([ask("what is on my calendar"), done({ text: "Two meetings today.", steps: [{ tool: "calendar_list", ok: true, risk: "read_only" }] })]));
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.stats, { requests: 1, tasks: 1, toolCalls: 1, toolFailures: 0, replies: 1, approvals: 0 });
});

test("a request with no reply, error or stop is a P1 unanswered request; commands, answers and stops are not requests", () => {
  assert.ok(rules(conv([ask("email Bob the report")])).includes("unanswered_request:any"));
  const f = analyzeConversation(conv([ask("email Bob the report")])).findings[0]!;
  assert.equal(f.severity, "P1");
  assert.deepEqual(rules(conv([{ t: "in", len: 4, text: "/new", outcome: "command" }, { t: "in", len: 3, text: "yes", outcome: "answer" }])), []);
  assert.deepEqual(rules(conv([ask("long job"), { t: "stopped" }])), [], "his own /stop is not a defect");
  assert.deepEqual(rules(conv([ask("a"), ask("b"), { t: "control", outcome: "dropped", count: 1 }, { t: "stopped" }])), [], "a queued request dropped by /stop is accounted for");
});

test("a conversation left open by a restart is a lead (P3), not a proven loss", () => {
  const r = analyzeConversation(conv([ask("do it")], { reason: "restart" }));
  assert.deepEqual(r.findings.map((f) => [f.fingerprint, f.severity]), [["restart_interrupted:left-open", "P3"]]);
  assert.ok(rules(conv([ask("do it"), { t: "restart_cut", count: 1 }])).includes("restart_interrupted:any"));
});

test("failed tool calls: an action that failed is P2, a failed read P3, an unknown outcome P1, a refusal or bad input nothing", () => {
  const r = analyzeConversation(conv([ask("send it"), done({ steps: [
    { tool: "send_email", ok: false, risk: "consequential", errorClass: "permanent", error: "550 mailbox full" },
    { tool: "web_search", ok: false, risk: "read_only", errorClass: "transient" },
    { tool: "pay_invoice", ok: false, risk: "consequential", unknown: true, errorClass: "ambiguous" },
    { tool: "delete_file", ok: false, denied: true, risk: "consequential" },
    { tool: "calendar_add", ok: false, rejected: true, risk: "reversible", errorClass: "invalid" },
  ] })]));
  const by = Object.fromEntries(r.findings.map((f) => [f.fingerprint, f.severity]));
  assert.equal(by["tool_failed:send_email:permanent"], "P2");
  assert.equal(by["tool_failed:web_search:transient"], "P3");
  assert.equal(by["action_unknown:pay_invoice"], "P1");
  assert.equal(Object.keys(by).some((k) => /delete_file|calendar_add/.test(k)), false);
  assert.equal(r.stats.toolFailures, 5);
  assert.match(r.findings.find((f) => f.rule === "tool_failed" && f.fingerprint.includes("send_email"))!.evidence[0]!, /550 mailbox full/);
});

test("the same tool failing three times in one request is a retry loop; refused inputs three times are tool misuse", () => {
  const bad = { tool: "browser_click", ok: false, risk: "reversible" as const, errorClass: "permanent" as const };
  assert.ok(rules(conv([ask("go"), done({ steps: [bad, bad, bad] })])).includes("retry_loop:browser_click"));
  assert.ok(!rules(conv([ask("go"), done({ steps: [bad, bad] })])).includes("retry_loop:browser_click"));
  const refused = { tool: "calendar_add", ok: false, rejected: true, errorClass: "invalid" as const };
  assert.ok(rules(conv([ask("go"), done({ steps: [refused, refused, refused] })])).includes("tool_misuse:calendar_add"));
});

test("the completion check's own words become findings: a false 'checks passed', an unconfirmed action, an unfinished plan", () => {
  const r = analyzeConversation(conv([ask("fix the tests"), done({
    status: "incomplete",
    notices: ["The answer says checks passed; IMPEX's record of this task says otherwise (see the note under it).", "An attempted action has an unconfirmed outcome.", "Plan not finished: step 3 open."],
  })]));
  const by = Object.fromEntries(r.findings.map((f) => [f.rule, f.severity]));
  assert.equal(by.false_completion, "P1");
  assert.equal(by.unconfirmed_action, "P1");
  assert.equal(by.plan_unfinished, "P2");
  assert.equal(by.task_not_done, "P2", "status incomplete is a finding of its own: the work was not finished");
});

test("timeouts, errors, empty replies, send failures and undelivered replies each have a rule; error text is normalized so one cause is one finding", () => {
  const r = analyzeConversation(conv([
    ask("a"), { t: "timeout", ms: 600_000 },
    ask("b"), { t: "error", detail: "HTTP 503 after 12 tries" },
    ask("c"), { t: "error", detail: "HTTP 503 after 40 tries" },
    ask("d"), { t: "reply_empty" }, { t: "send_failed", detail: "iMessage did not accept the message." },
    { t: "undelivered", count: 1 },
  ]));
  const fps = r.findings.map((f) => f.fingerprint);
  assert.ok(fps.includes("task_timeout:any"));
  assert.equal(fps.filter((f) => f.startsWith("task_error:")).length, 1, "two errors of one kind merge");
  assert.ok(fps.includes("empty_reply:none") && fps.includes("send_failed:reply") && fps.includes("undelivered:reply"));
  assert.match(r.findings.find((f) => f.rule === "task_error")!.detail, /2 times/);
});

test("E-1305: a text that was only never confirmed is a small finding of its own, not a lost reply", () => {
  const r = analyzeConversation(conv([ask("a"), { t: "undelivered", count: 2, outcome: "unconfirmed" }, { t: "undelivered", count: 1, outcome: "failed" }]));
  const of = (fingerprint: string) => r.findings.find((f) => f.fingerprint === fingerprint);
  assert.equal(of("undelivered:unconfirmed")?.severity, "P3");
  assert.match(of("undelivered:unconfirmed")!.title, /never confirmed/);
  assert.equal(of("undelivered:reply")?.severity, "P1");
});

test("slow replies: three minutes is P3, ten is P2; an approval nobody answered is P2", () => {
  assert.equal(analyzeConversation(conv([ask("x"), done({ ms: 200_000 })])).findings[0]!.severity, "P3");
  assert.equal(analyzeConversation(conv([ask("x"), done({ ms: 700_000 })])).findings[0]!.severity, "P2");
  assert.ok(rules(conv([ask("x"), { t: "approval", tool: "send_email", outcome: "timeout" }, done()])).includes("approval_unanswered:send_email"));
  assert.deepEqual(rules(conv([ask("x"), { t: "approval", tool: "send_email", outcome: "yes" }, done()])), []);
});

test("owner words: a correction after an answer, a permission question for work just asked, and 'I can't' are findings", () => {
  const r = analyzeConversation(conv([
    ask("email Bob that the meeting moved to 3pm"), done({ text: "Shall I send the email to Bob now?" }),
    ask("no, I told you to send it"), done({ text: "Sorry, I can't send emails from here.", steps: [{ tool: "send_email", ok: false, risk: "consequential", errorClass: "auth" }] }),
  ]));
  const fps = r.findings.map((f) => f.rule);
  assert.ok(fps.includes("hesitation"));
  assert.ok(fps.includes("user_correction"));
  assert.ok(fps.includes("capability_gap"));
  assert.match(r.findings.find((f) => f.rule === "user_correction")!.evidence[0]!, /I told you to send it/);
});

test("a question the owner did not ask for work is not hesitation, and a thank-you is not a correction", () => {
  assert.deepEqual(rules(conv([ask("summarize my inbox"), done({ text: "You have 3 new mails. Want me to reply to any?" }), ask("thanks, no"), done({ text: "Anytime." })])), []);
});

test("a metadata conversation (anyone but the owner) has no words, so the text rules find nothing and no line carries a message", () => {
  const meta = conv([{ t: "in", len: 30 }, done({ len: 50, steps: [{ tool: "research", ok: false, risk: "read_only", errorClass: "transient" }] }), { t: "in", len: 12 }, done({ len: 5 })], { level: "metadata", channel: "imessage-public" });
  const r = analyzeConversation(meta);
  assert.deepEqual(r.findings.map((f) => f.fingerprint), ["tool_failed:research:transient"]);
  assert.equal(JSON.stringify(r).includes('"text"'), false);
  assert.deepEqual(r.findings[0]!.evidence, [], "no error text for a non-owner");
});

test("findings are ordered worst first and carry what a fix must show; a fingerprint names the defect, not the conversation", () => {
  const r = analyzeConversation(conv([ask("a"), done({ ms: 200_000, steps: [{ tool: "x", ok: false, risk: "read_only" }] }), ask("b")]));
  assert.deepEqual(r.findings.map((f) => f.severity), ["P1", "P3", "P3"]);
  for (const f of r.findings) {
    assert.ok(f.acceptance.length > 10);
    assert.doesNotMatch(f.fingerprint, /abc123|photon-/);
  }
});
