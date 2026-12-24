// Reads one finished conversation and says what went wrong in it (ADR-0185). Deterministic and free: plain rules over
// the recorded events, no model call, so a review costs nothing and gives the same answer twice. What a rule can see is
// what the runtime recorded (step outcomes, the completion check's reasons, delivery states) plus, for Michael's own
// chats only, his words and IMPEX's replies (a correction, a permission question, "I can't"). A conversation recorded as
// metadata carries no text, so the text rules simply find nothing there.
//
// A finding's `fingerprint` names the defect, never the conversation (a tool and an error class, a rule): the same
// defect seen in ten conversations is one finding with ten sightings, not ten tasks.
import { asksForWork, hesitates } from "../brain/hesitation.ts";
import type { ClosedConversation } from "./recorder.ts";
import type { SessionEvent, StepSummary } from "./events.ts";

export type Severity = "P1" | "P2" | "P3";

export interface Finding {
  rule: string;
  severity: Severity;
  title: string;
  /** What happened, in a sentence or two, no private text. */
  detail: string;
  fingerprint: string;
  /** Short redacted lines from the record that show it (owner conversations only carry words). */
  evidence: string[];
  /** What a fix must show. */
  acceptance: string;
}

export interface Review {
  id: string;
  channel: string;
  level: ClosedConversation["level"];
  startedAt: string;
  endedAt: string;
  reason: string;
  stats: { requests: number; tasks: number; toolCalls: number; toolFailures: number; replies: number; approvals: number };
  findings: Finding[];
}

const SEV_ORDER: Record<Severity, number> = { P1: 0, P2: 1, P3: 2 };

/** The runtime's own notice texts (src/brain/agent.ts) mapped to a rule. */
const NOTICE_RULES: Array<[RegExp, string, Severity, string]> = [
  [/says checks passed|record of this task says otherwise/i, "false_completion", "P1", "A reply claimed checks passed while IMPEX's own record of the task says they did not"],
  [/unconfirmed outcome/i, "unconfirmed_action", "P1", "An action was attempted and IMPEX could not confirm whether it happened"],
  [/plan not finished|failed or skipped steps/i, "plan_unfinished", "P2", "A task ended with plan steps not done"],
  [/reply cut off at the token limit/i, "reply_cut_off", "P2", "A reply was cut off at the token limit"],
  [/declined this request/i, "model_refused", "P2", "A model refused a request"],
  [/returned an empty reply/i, "model_empty", "P2", "A model returned an empty reply"],
];

// Words of the person that say the last answer was wrong or not done (Michael's chats only).
const CORRECTION = /^(?:no\b|nope\b|wrong\b|that(?:'s| is| was) (?:not|wrong|incorrect)|you (?:didn'?t|did not|never|forgot|missed|still|keep)|i (?:said|told you|asked (?:you )?for)|not what i|why (?:did|didn'?t|did not) you|again\b|still (?:not|no|doesn'?t|isn'?t|nothing)|(?:it )?(?:doesn'?t|didn'?t|does not|did not) work|it'?s not working|that didn'?t)/i;
// IMPEX saying it could not do something.
const CANNOT = /\b(?:i (?:can(?:no|')t|could not|couldn'?t|am (?:not able|unable)|'m (?:not able|unable)|don'?t have (?:access|a way|the ability|a tool))|unable to|i wasn'?t able to)\b/i;

const clip = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);
const norm = (s: string) => s.toLowerCase().replace(/\d+/g, "#").replace(/[^a-z# ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);

interface Add { rule: string; severity: Severity; title: string; detail: string; key: string; evidence?: string; acceptance: string }

export function analyzeConversation(c: ClosedConversation): Review {
  const found = new Map<string, Finding & { n: number }>();
  const add = (a: Add) => {
    const fingerprint = `${a.rule}:${a.key}`;
    const have = found.get(fingerprint);
    if (have) {
      have.n++;
      if (a.evidence && have.evidence.length < 3 && !have.evidence.includes(a.evidence)) have.evidence.push(a.evidence);
      if (SEV_ORDER[a.severity] < SEV_ORDER[have.severity]) have.severity = a.severity;
      return;
    }
    found.set(fingerprint, { rule: a.rule, severity: a.severity, title: a.title, detail: a.detail, fingerprint, evidence: a.evidence ? [a.evidence] : [], acceptance: a.acceptance, n: 1 });
  };
  const owner = c.level === "owner";

  let requests = 0, consumed = 0, tasks = 0, replies = 0, toolCalls = 0, toolFailures = 0, approvals = 0;
  let lastRequest: SessionEvent | undefined;
  let lastTask: SessionEvent | undefined;

  for (const e of c.events) {
    switch (e.t) {
      case "in": {
        // Commands, answers to a question IMPEX asked and control words are not requests for work.
        const asked = !e.outcome || e.outcome === "task";
        if (asked) { requests++; lastRequest = e; }
        if (owner && e.text && lastTask && asked && CORRECTION.test(e.text)) {
          const top = lastTask.steps?.[lastTask.steps.length - 1]?.tool ?? "none";
          add({ rule: "user_correction", severity: "P2", key: top, title: "Michael corrected or complained about an answer",
            detail: "A message right after an answer says it was wrong, not done or not what he asked.",
            evidence: `he said: "${clip(e.text, 140)}"`, acceptance: "Find what the previous answer got wrong from the record, fix the cause with a test that failed before" });
        }
        break;
      }
      case "task": {
        tasks++; consumed++;
        lastTask = e;
        if ((e.len ?? 0) > 0) replies++;
        const steps = e.steps ?? [];
        toolCalls += steps.length;
        stepRules(steps, add, owner);
        for (const s of steps) { if (!s.ok) toolFailures++; if (s.approved !== undefined) approvals++; }
        for (const n of e.notices ?? []) {
          for (const [re, rule, severity, title] of NOTICE_RULES) if (re.test(n)) add({ rule, severity, key: "any", title, detail: title + ".", evidence: owner ? clip(n) : "", acceptance: "A test that reproduces it fails before the fix and passes after; add an eval:reliability scenario if the completion claim was false" });
        }
        if (e.status && ["incomplete", "limit", "failed", "interrupted"].includes(e.status)) {
          const reason = e.incomplete?.[0] ?? e.status;
          add({ rule: "task_not_done", severity: e.status === "failed" ? "P1" : "P2", key: `${e.status}:${norm(reason)}`,
            title: `A request ended ${e.status}, not done`, detail: `The completion check did not call it done (${e.status}${e.incomplete?.length ? `: ${e.incomplete.join("; ")}` : ""}).`,
            evidence: owner && lastRequest?.text ? `request: "${clip(lastRequest.text, 120)}"` : "", acceptance: "Say what was left undone, make IMPEX finish or honestly say it cannot; test that failed before" });
        }
        if ((e.ms ?? 0) >= 180_000 && e.status === "done") {
          add({ rule: "slow_reply", severity: (e.ms ?? 0) >= 600_000 ? "P2" : "P3", key: (e.ms ?? 0) >= 600_000 ? "10min" : "3min",
            title: "A request took minutes to answer", detail: `One request took ${Math.round((e.ms ?? 0) / 1000)} seconds from message to reply.`,
            acceptance: "Find where the time went (model waits, tool retries) from tasks.jsonl and cut it, or send a progress note sooner" });
        }
        if (owner && e.text && lastRequest?.text) {
          const pending = !steps.some((s) => s.ok && s.risk && s.risk !== "read_only");
          if (hesitates(e.text, { said: lastRequest.text, pending, canAct: true }) && asksForWork(lastRequest.text)) {
            add({ rule: "hesitation", severity: "P2", key: "ask-instead-of-do", title: "IMPEX asked permission for work Michael had just asked for",
              detail: "The reply stops to ask whether to do what the request already asked (the owner's rule: never bug him for what he just requested).",
              evidence: `asked: "${clip(lastRequest.text, 100)}" / reply: "${clip(e.text, 100)}"`, acceptance: "The same request completes without a question (src/brain/hesitation.ts); add the phrasing to the questions eval" });
          }
          if (CANNOT.test(e.text)) {
            const top = [...steps].reverse().find((s) => !s.ok)?.tool ?? "none";
            add({ rule: "capability_gap", severity: "P3", key: top, title: "IMPEX said it could not do something",
              detail: "A reply says IMPEX cannot or was unable to do what was asked; either a missing tool or a wrong refusal.",
              evidence: `asked: "${clip(lastRequest.text, 100)}" / reply: "${clip(e.text, 100)}"`, acceptance: "Decide whether a tool is missing (build it, $0) or the refusal was wrong (fix the cause); test that failed before" });
          }
        }
        break;
      }
      case "reply_empty":
        consumed++;
        add({ rule: "empty_reply", severity: "P2", key: "none", title: "A request got no reply text", detail: "The task finished and nothing was said back.", acceptance: "Every finished request says what happened; test that failed before" });
        break;
      case "timeout":
        consumed++;
        add({ rule: "task_timeout", severity: "P2", key: "any", title: "A request was cut off by the time limit", detail: `A request was stopped after ${Math.round((e.ms ?? 0) / 60_000)} minutes.`, acceptance: "Find what held the task; it finishes, reports progress, or says why it cannot" });
        break;
      case "error":
        consumed++;
        add({ rule: "task_error", severity: "P2", key: norm(e.detail ?? "unknown"), title: "A request failed with an error", detail: "A request ended in an error instead of an answer.", evidence: e.detail ? clip(e.detail) : "", acceptance: "The error's cause is fixed with a test that failed before, or the reply says plainly what to do" });
        break;
      case "stopped":
        consumed++; // Michael's own /stop is not a defect
        break;
      case "send_failed":
        add({ rule: "send_failed", severity: "P1", key: "reply", title: "A reply could not be sent to the chat", detail: "The chat interface refused or lost a reply; the person may never have seen it.", evidence: e.detail ? clip(e.detail) : "", acceptance: "The reply reaches the chat or is retried and reported; test that failed before" });
        break;
      case "undelivered":
        // Most missing confirmations say nothing about the text itself (E-1305): only one known to have failed is a lost reply.
        if (e.outcome === "unconfirmed") add({ rule: "undelivered", severity: "P3", key: "unconfirmed", title: "A text was never confirmed as delivered", detail: `The messaging service took ${e.count ?? 1} text(s) and never said whether they arrived.`, evidence: e.detail ? clip(e.detail) : "", acceptance: "imessage_status names the service's reason and the person was told once" });
        else add({ rule: "undelivered", severity: "P1", key: "reply", title: "The line accepted a reply and never delivered it", detail: "A reply was accepted by the messaging service but never reached the phone.", evidence: e.detail ? clip(e.detail) : "", acceptance: "The person is told or the reply is re-sent once; test that failed before" });
        break;
      case "approval":
        if (e.outcome === "timeout") add({ rule: "approval_unanswered", severity: "P2", key: e.tool ?? "any", title: "A question to the owner went unanswered", detail: `IMPEX asked before using ${e.tool ?? "a tool"} and no answer came, so the work stopped.`, acceptance: "Work that needs a yes is queued on the approvals desk instead of blocking the chat" });
        break;
      case "restart_cut":
        consumed += e.count ?? 0;
        add({ rule: "restart_interrupted", severity: "P2", key: "any", title: "IMPEX restarted while requests were open", detail: `${e.count ?? 0} request(s) were cut off by a restart and not run again.`, acceptance: "A restart loses no request silently (hub queue file); person is told" });
        break;
      case "control":
        if (e.outcome === "dropped") consumed += e.count ?? 0;
        break;
      default:
        break;
    }
  }

  if (requests > consumed) {
    const open = requests - consumed;
    if (c.reason === "restart") {
      // IMPEX stopped with requests open. Its chat queue resumes what never began, so this is a lead, not a proven loss.
      add({ rule: "restart_interrupted", severity: "P3", key: "left-open", title: "IMPEX stopped while requests were open", detail: `${open} request(s) had no answer when IMPEX stopped; a request that never began is run again at the next start, one that was running is reported.`,
        acceptance: "A restart loses no request silently: each is resumed or the person is told (hub queue file)" });
    } else {
      add({ rule: "unanswered_request", severity: "P1", key: "any", title: "A request got no answer", detail: `${open} of ${requests} request(s) in this conversation never got a reply, an error or a stop.`,
        evidence: owner && lastRequest?.text ? `last request: "${clip(lastRequest.text, 120)}"` : "", acceptance: "Every message ends in a reply, an error told to the person, or an explicit stop; test that failed before" });
    }
  }

  const findings = [...found.values()]
    .map(({ n, ...f }) => (n > 1 ? { ...f, detail: `${f.detail} (${n} times in this conversation)` } : f))
    .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.fingerprint.localeCompare(b.fingerprint));
  return { id: c.id, channel: c.channel, level: c.level, startedAt: c.startedAt, endedAt: c.endedAt, reason: c.reason, stats: { requests, tasks, toolCalls, toolFailures, replies, approvals }, findings };
}

function stepRules(steps: StepSummary[], add: (a: Add) => void, owner: boolean): void {
  const perTask = new Map<string, number>();
  for (const s of steps) {
    if (s.ok || s.denied || s.rejected) continue; // a refusal or a bad input did nothing; a repeated one is below
    const cls = s.errorClass ?? "none";
    const risky = s.risk === "consequential" || s.risk === "reversible";
    perTask.set(s.tool, (perTask.get(s.tool) ?? 0) + 1);
    if (s.unknown) {
      add({ rule: "action_unknown", severity: "P1", key: s.tool, title: `${s.tool}: an action may or may not have happened`, detail: `The answer to ${s.tool} was lost; IMPEX cannot say whether it acted.`,
        evidence: owner && s.error ? `error: ${s.error}` : "", acceptance: "The outcome is looked up before the task says anything about it; a retry never doubles an action" });
      continue;
    }
    add({ rule: "tool_failed", severity: risky ? "P2" : "P3", key: `${s.tool}:${cls}`, title: `${s.tool} failed (${cls})`, detail: `A call to ${s.tool} failed${s.risk ? ` (${s.risk})` : ""}.`,
      evidence: owner && s.error ? `error: ${s.error}` : "", acceptance: `Why ${s.tool} fails (${cls}) is found from the error text; fixed, or the task picks another way and says so` });
  }
  for (const [tool, n] of perTask) {
    if (n >= 3) add({ rule: "retry_loop", severity: "P2", key: tool, title: `${tool} failed ${n} times in one request`, detail: `One request called ${tool} ${n} times and it failed each time.`, acceptance: "After two failures of the same kind the task changes approach or stops with the reason" });
  }
  // Calls refused for their input over and over: the model cannot use the tool as described.
  const bad = new Map<string, number>();
  for (const s of steps) if (s.rejected) bad.set(s.tool, (bad.get(s.tool) ?? 0) + 1);
  for (const [tool, n] of bad) if (n >= 3) add({ rule: "tool_misuse", severity: "P3", key: tool, title: `${tool} was refused for its input ${n} times in one request`, detail: `The model kept sending ${tool} input that did not fit its schema.`, acceptance: "The tool's description or schema is made clearer; the same request succeeds first time" });
}
