// The message protocol of the IMPEX Executive Controller: every report, directive, result and audit that passes between
// GPT (executive), Claude (engineer), Codex (auditor), OpenCode (support) and the owner is one validated JSON message.
// What a model writes is data: no field is ever run as a command. Checks a directive may ask for are named by id from
// the controller's own allow-list (`CHECKS`), never written as command text.
import crypto from "node:crypto";
import { z } from "zod";

export const PARTIES = ["gpt", "claude", "codex", "opencode", "owner", "controller"] as const;
export type Party = (typeof PARTIES)[number];

export const MESSAGE_TYPES = [
  "EXECUTIVE_REPORT", "EXECUTIVE_DIRECTIVE", "ENGINEERING_RESULT", "INVESTIGATION_REQUEST", "INVESTIGATION_RESULT",
  "AUDIT_REQUEST", "AUDIT_RESULT", "REGRESSION_DETECTED", "DECISION_REQUIRED", "TASK_COMPLETED", "TASK_FAILED",
  "USAGE_LIMIT_REACHED", "SECURITY_ALERT", "OWNER_ACTION_REQUIRED",
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;

/** The verification commands a directive may ask for, by id. Only the controller's config maps ids to argv. */
export const CHECK_IDS = ["typecheck", "test", "check"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

const text = (max: number) => z.string().max(max);
const list = (max: number, each = 600) => z.array(text(each)).max(max);

export const MessageSchema = z.object({
  id: z.string().regex(/^M-\d{8}T\d{6}Z-[0-9a-f]{8}$/),
  from: z.enum(PARTIES),
  to: z.enum(PARTIES),
  type: z.enum(MESSAGE_TYPES),
  taskId: z.string().regex(/^T-\d{3,}$/).optional(),
  parentTaskId: z.string().regex(/^T-\d{3,}$/).optional(),
  at: z.string().datetime(),
  priority: z.enum(PRIORITIES),
  objective: text(600),
  context: text(20_000),
  findings: list(60, 2000),
  evidence: list(60, 2000),
  actions: list(30),
  risks: list(30),
  acceptance: list(30),
  completion: list(30),
  status: z.enum(["new", "accepted", "rejected", "done", "failed", "info"]),
  /** Typed body for this message type (a directive, a result, an audit), already validated by its own schema. */
  body: z.record(z.string(), z.unknown()).optional(),
}).strict();
export type Message = z.infer<typeof MessageSchema>;

export function newMessageId(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `M-${stamp}-${crypto.randomBytes(4).toString("hex")}`;
}

export function makeMessage(input: Omit<Message, "id" | "at" | "findings" | "evidence" | "actions" | "risks" | "acceptance" | "completion" | "status"> &
  Partial<Pick<Message, "findings" | "evidence" | "actions" | "risks" | "acceptance" | "completion" | "status">>, now: Date): Message {
  return MessageSchema.parse({
    findings: [], evidence: [], actions: [], risks: [], acceptance: [], completion: [], status: "info",
    ...input, id: newMessageId(now), at: now.toISOString(),
  });
}

// ------------------------------------------------------------------ what each model must answer with
// Every field is required and objects are closed so the same schema works as an OpenAI structured-output schema
// (`codex exec --output-schema`) and a Claude Code `--json-schema`.

export const ExecutiveDecisionSchema = z.object({
  verdict: z.enum(["accept", "reject", "revise", "none"]).describe("Your judgement of the previous task's result; none if there was none"),
  verdict_reason: text(2000),
  decision: text(2000).describe("The decision you are making now, one or two sentences"),
  task: z.object({
    title: z.string().min(3).max(200),
    objective: text(1000),
    priority: z.enum(PRIORITIES),
    impact: z.number().int().min(1).max(5),
    urgency: z.number().int().min(1).max(5),
    value: z.number().int().min(1).max(5),
    effort: z.number().int().min(1).max(5),
    required_actions: list(15),
    constraints: list(15),
    risks: list(15),
    acceptance: list(15),
    checks: z.array(z.enum(CHECK_IDS)).max(3).describe("Verification the controller runs after the work, by id"),
    completion: list(10),
    owner_only: z.boolean().describe("True only if this task cannot be done without Michael (money, accounts, merge, deploy, live sends)"),
  }).strict(),
  next_report: list(10),
  owner_requests: list(10).describe("Things only Michael can do, batched; empty if none"),
}).strict();
export type ExecutiveDecision = z.infer<typeof ExecutiveDecisionSchema>;

/** Claude's plan for a task, made read-only with the planning model (owner, 2026-12-04: always plan with Fable 5.2). */
export const PlanSchema = z.object({
  summary: text(800).describe("The approach in two or three sentences"),
  steps: list(10, 300).describe("Ordered implementation steps, concrete: files and functions; one line each"),
  tests: list(6, 300).describe("Tests to write first; each must fail before the change"),
  risks: list(5, 300),
}).strict();
export type Plan = z.infer<typeof PlanSchema>;

export const EngineeringResultSchema = z.object({
  status: z.enum(["done", "partial", "failed", "challenged"]),
  summary: text(3000),
  files_changed: list(100, 300),
  findings: list(30, 1500),
  evidence: list(30, 1500).describe("Commands you ran and their results"),
  challenge: text(3000).describe("If you disagree with the directive: the evidence and the better approach; empty otherwise"),
  remaining: list(20),
}).strict();
export type EngineeringResult = z.infer<typeof EngineeringResultSchema>;

export const AuditResultSchema = z.object({
  verdict: z.enum(["pass", "fail"]),
  summary: text(3000),
  findings: z.array(z.object({
    severity: z.enum(PRIORITIES),
    file: text(300),
    line: z.number().int().min(0).describe("0 when not tied to a line"),
    problem: text(1500),
    evidence: text(1500),
  }).strict()).max(30),
}).strict();
export type AuditResult = z.infer<typeof AuditResultSchema>;

/** GPT's read-only research on an upcoming task, done while Claude builds something else (sidecar). */
export const InvestigationResultSchema = z.object({
  summary: text(2000).describe("What the task really involves in this codebase, in a few sentences"),
  files: list(20, 300).describe("Files and functions that matter, with why"),
  approach: text(3000).describe("The approach you recommend, step by step"),
  risks: list(10, 600),
  tests: list(10, 600).describe("Tests that should fail before the fix and pass after"),
  effort: z.number().int().min(1).max(5),
  owner_only: z.boolean().describe("true if any part needs Michael (merge, deploy, money, credentials, live sends)"),
}).strict();
export type InvestigationResult = z.infer<typeof InvestigationResultSchema>;

// Keywords some structured-output implementations refuse in strict mode. The controller still enforces every one of
// them locally with zod after the answer arrives, so dropping them from what the model sees loses nothing.
const UNSUPPORTED = new Set(["$schema", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "pattern", "format"]);

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).filter(([k]) => !UNSUPPORTED.has(k)).map(([k, v]) => [k, k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, strip(pv)])) : strip(v)]));
}

/** The JSON Schema sent with a model call (`codex exec --output-schema`, `claude --json-schema`). */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  return strip(z.toJSONSchema(schema, { target: "draft-7" })) as Record<string, unknown>;
}

/**
 * Reads a model's final answer as JSON for `schema`: plain JSON, or JSON inside one ```json fence. Anything else is
 * refused with a reason the model can act on when asked again.
 */
export function parseModelJson<T>(raw: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  let data: unknown;
  try {
    data = JSON.parse(fenced ? fenced[1]! : trimmed);
  } catch {
    return { ok: false, error: "The answer was not a single JSON object." };
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  }
  return { ok: true, value: parsed.data };
}

// ------------------------------------------------------------------ authority

// Kinds of action only Michael can authorize (docs/exec/OWNER_RULES.md). A directive that asks for one is not run:
// that task waits for the owner while other work goes on.
/** Kinds of action only Michael may take. One list, used for GPT's directives and hand-carried ones alike. */
export const OWNER_ONLY: readonly [string, RegExp][] = [
  // Engineering words ("merge the two helpers", "the deploy/ unit file") are not owner actions; merging a PR or branch is.
  ["merge or deploy", /\b(merge|merging)\b.{0,40}\b(pr|pull request|branch|into main|to main|main branch)\b|\bdeploy(ment|ing|ed|s)?\b(?!\/)|release to production|\b(push|force.?push)\b.{0,20}\b(main|master)\b/i],
  ["spending money", /\b(buy|purchase|pay for|paid plan|upgrade the|billing|subscribe|credit card|auto.?recharge|top.?up|buy credits)\b/i],
  ["credentials or .env", /(\.env\b|\bpassword|\bapi.?key|\bsecret\b|\b(access|auth|session|oauth|bearer|refresh) tokens?\b|\bcredential|auth\.json|\.credentials)/i],
  ["messages to real people", /\b(send|email|sms|whatsapp|outreach|campaign|post)\b.{0,40}\b(customers?|leads?|clients?|contacts?|people|recipients?|live|public)\b/i],
  ["deleting data or accounts", /\b(delete|purge|drop|wipe|close|remove)\b.{0,30}\b(data|accounts?|repo|repository|database|backups?|history|branch(es)?)\b/i],
  ["going live with Saunders", /\bsaunders\b.{0,60}\b(live|send|launch|go)\b/i],
  ["changing safety defaults", /\b(IMPEX_AUTONOMY|disable|turn off|bypass|weaken|skip)\b.{0,40}\b(safety|governor|fence|taint|approval|tests?|ask)\b/i],
  ["accounts and access", /\b(grant|give|change|transfer)\b.{0,30}\b(access|ownership|permissions?|admin)\b/i],
];

/** The owner-only kinds of action a directive asks for (empty when it asks for none). */
export function ownerOnlyKinds(decision: ExecutiveDecision): string[] {
  const t = decision.task;
  const words = [decision.decision, t.title, t.objective, ...t.required_actions].join("\n");
  const kinds = OWNER_ONLY.filter(([, re]) => re.test(words)).map(([name]) => name);
  if (t.owner_only && !kinds.length) kinds.push("marked owner-only by the executive");
  return kinds;
}

/** Same title, ignoring case, punctuation and filler words, is the same task. */
export function taskKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
    .filter((w) => w && !["the", "a", "an", "and", "to", "of", "for", "in", "on"].includes(w)).join(" ");
}
