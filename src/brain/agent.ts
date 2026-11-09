// The execution loop: model → tools → model … until the model answers or a limit is hit.
// Every tool call passes the governor first. READ.md §3 (execution cycle) and §7 (autonomy).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { checkTool, type Autonomy } from "../governor.ts";
import { ModelError } from "../models/errors.ts";
import type { Router } from "../models/router.ts";
import type { ChatMessage, ModelResponse, ProviderId, StopReason, TokenCounts } from "../models/types.ts";
import type { Logger } from "../shared/logger.ts";
import type { Risk, ToolRegistry } from "../tools/registry.ts";
import { PLAN_TOOL, applyPlanUpdate, type Plan } from "./plan.ts";
import { checkCompletion, describeOpen, isAck, nudgeText } from "./verifier.ts";

export const PROVIDER_NAMES: Record<ProviderId, string> = { anthropic: "Claude", groq: "Groq" };

export interface TaskLimits {
  maxSteps: number; // model calls per task
  maxTimeMs: number;
  maxCostUsd: number;
}

export interface ApprovalRequest {
  tool: string;
  input: unknown;
  risk: Risk;
  reason: string;
}

export interface StepRecord {
  tool: string;
  input: unknown;
  ok: boolean;
  denied?: boolean;
  approved?: boolean; // set when Michael was asked
  output: string; // first 500 characters
  latencyMs: number;
}

export type TaskStatus = "done" | "limit" | "failed" | "cancelled";

export interface TaskRecord {
  id: string;
  sessionId: string;
  objective: string;
  status: TaskStatus;
  startedAt: string;
  endedAt: string;
  modelCalls: number;
  tokens: { input: number; output: number };
  costUsd: number;
  steps: StepRecord[];
  plan?: Plan; // the plan as it stood at the end
  nudged?: boolean; // the verifier sent the model back once
  error?: string;
}

export interface TaskOptions {
  router: Router;
  tools: ToolRegistry;
  logger: Logger;
  system: string;
  maxTokens: number;
  sessionId: string;
  limits: TaskLimits;
  tasksFile: string;
  signal?: AbortSignal;
  onlyProvider?: ProviderId;
  grants?: ReadonlySet<string>; // reversible tools allowed without asking
  autonomy?: Autonomy; // Michael's setting: ask (default) | auto | full
  approve?: (req: ApprovalRequest) => Promise<boolean>; // the interface asks Michael
  onStep?: (step: StepRecord) => void;
  onPlan?: (plan: Plan) => void; // after each accepted update_plan
  onWait?: (provider: ProviderId, ms: number) => void;
  /** Called with every finished task record (done, limit, failed or cancelled). */
  onRecord?: (record: TaskRecord) => void;
  now?: () => number;
  fetch?: typeof globalThis.fetch;
}

export interface TaskResult {
  text: string;
  messages: ChatMessage[]; // new messages to append to the session, in order
  record: TaskRecord;
  notices: string[];
  last: ModelResponse;
  stopReason: StopReason | "limit";
  tokens: TokenCounts;
  costUsd: number;
  latencyMs: number;
}

const isEmpty = (r: ModelResponse) => r.text.trim() === "";

/** User-facing notes about how a model call went (fallbacks, truncation, refusal, empty reply). */
export function noticesFor(r: ModelResponse): string[] {
  const notices = r.attempts
    .filter((a) => a.outcome !== "ok" && a.provider !== r.provider) // the answering provider recovered (retry, rate-limit wait)
    .map((a) => `${PROVIDER_NAMES[a.provider]} unavailable (${a.outcome === "skipped" ? (a.detail ?? "skipped") : (a.errorKind ?? "failed")}) - answered by ${r.provider}/${r.model}`);
  if (r.stopReason === "max_tokens") notices.push("Reply cut off at the token limit (IMPEX_MAX_TOKENS).");
  if (r.stopReason === "refusal") notices.push(`${PROVIDER_NAMES[r.provider]} declined this request.`);
  else if (r.stopReason !== "tool_use" && isEmpty(r)) notices.push(`${PROVIDER_NAMES[r.provider]} returned an empty reply.`);
  return notices;
}

const NEVER = new AbortController().signal;
const MAX_NUDGES = 1; // verifier turns per task

function urlsIn(text: string): string[] {
  return (text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, ""));
}

/** Give every tool call in the last assistant turn a result, so the history is valid for every provider. */
function pairUp(messages: ChatMessage[]): ChatMessage[] {
  const out = [...messages];
  const lastAssistant = [...out].reverse().find((m) => m.role === "assistant");
  const answered = new Set(out.filter((m) => m.role === "tool").map((m) => m.toolCallId));
  for (const c of lastAssistant?.toolCalls ?? []) {
    if (!answered.has(c.id)) out.push({ role: "tool", text: "Not run: the task was stopped before this step.", toolCallId: c.id, isError: true });
  }
  return out;
}

export async function runTask(opts: TaskOptions, history: ChatMessage[], objective: string): Promise<TaskResult> {
  const now = opts.now ?? Date.now;
  const started = now();
  const signal = opts.signal ?? NEVER;
  const toolCtx = { signal, now, fetch: opts.fetch ?? globalThis.fetch };
  const specs = [...opts.tools.specs(), PLAN_TOOL];
  const newMessages: ChatMessage[] = [{ role: "user", text: objective }];
  const notices: string[] = [];
  const tokens: TokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const record: TaskRecord = {
    id: randomUUID(), sessionId: opts.sessionId, objective, status: "done",
    startedAt: new Date(started).toISOString(), endedAt: "", modelCalls: 0,
    tokens: { input: 0, output: 0 }, costUsd: 0, steps: [],
  };

  const finish = (status: TaskStatus, error?: string) => {
    record.status = status;
    record.endedAt = new Date(now()).toISOString();
    record.tokens = { input: tokens.input, output: tokens.output };
    if (error) record.error = error;
    try {
      fs.mkdirSync(path.dirname(opts.tasksFile), { recursive: true });
      fs.appendFileSync(opts.tasksFile, opts.logger.redact(JSON.stringify(record)) + "\n", "utf8");
    } catch (e) {
      opts.logger.error("task_record_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
    try {
      opts.onRecord?.(record);
    } catch (e) {
      opts.logger.error("task_record_hook_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
  };

  let last: ModelResponse | undefined;
  let plan: Plan | undefined;
  let nudges = 0;
  let draft: string | undefined; // the answer given before the verifier's nudge
  let nudge: ChatMessage | undefined;
  const openSteps = () => {
    const c = checkCompletion(plan);
    return c.ok ? [] : c.open;
  };
  // Titles are shown to Michael only; they never go back to the model in IMPEX's voice.
  const stillOpen = (open: number[]) => open.length ? ` Still open: ${open.map((n) => `${n}. ${plan?.steps[n - 1]?.title ?? ""}`).join("; ")}.` : "";
  const limitReached = () =>
    record.modelCalls >= opts.limits.maxSteps ? `step limit (${opts.limits.maxSteps})`
    : now() - started >= opts.limits.maxTimeMs ? `time limit (${Math.round(opts.limits.maxTimeMs / 1000)}s)`
    : record.costUsd >= opts.limits.maxCostUsd ? `cost limit ($${opts.limits.maxCostUsd.toFixed(2)})`
    : undefined;
  let tainted = false; // set once a tool returns third-party text (web, MCP)
  const knownUrls = new Set(urlsIn(objective)); // safe to fetch even when tainted
  try {
    for (;;) {
      if (signal.aborted) throw new ModelError("CANCELLED", "Cancelled.");
      const limitHit = limitReached();
      if (limitHit && last) {
        finish("limit");
        const left = stillOpen(openSteps());
        const text = draft !== undefined
          ? `${draft}\n\n(Note: I stopped at the ${limitHit} while checking my plan.${left})`
          : `Stopped: reached the ${limitHit} before finishing.${left} Ask me to continue, or narrow the request.`;
        return { text, messages: newMessages, record, notices, last, stopReason: "limit", tokens, costUsd: record.costUsd, latencyMs: now() - started };
      }

      const r = await opts.router.complete({
        system: opts.system,
        messages: [...history, ...newMessages],
        maxTokens: opts.maxTokens,
        sessionId: opts.sessionId,
        tools: specs,
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.onlyProvider ? { onlyProvider: opts.onlyProvider } : {}),
        ...(opts.onWait ? { onWait: opts.onWait } : {}),
      });
      last = r;
      record.modelCalls += 1;
      record.costUsd += r.costUsd;
      tokens.input += r.tokens.input;
      tokens.output += r.tokens.output;
      for (const n of noticesFor(r)) if (!notices.includes(n)) notices.push(n);

      const wantsTools = r.stopReason === "tool_use" && Boolean(r.toolCalls?.length);
      // A reply cut off mid tool call (max_tokens etc.) must not keep a tool_use without a result:
      // Claude rejects such history, which would break the session for good.
      const native = !wantsTools && Array.isArray(r.native)
        ? (r.native as Array<{ type?: string }>).filter((b) => b?.type !== "tool_use")
        : r.native;
      const assistant: ChatMessage = {
        role: "assistant", text: r.text, native: { provider: r.provider, content: native },
        ...(wantsTools ? { toolCalls: r.toolCalls } : {}),
      };

      if (!wantsTools || !r.toolCalls) {
        // Final answer. Refused and empty turns stay out of history (Claude rejects empty assistant
        // turns); if nothing else happened in this task, leave the session untouched so the user can rephrase.
        const keep = r.stopReason !== "refusal" && !isEmpty(r);
        const open = openSteps();
        if (open.length && plan && keep && r.stopReason === "end" && nudges < MAX_NUDGES && !limitReached()) {
          // VERIFY: the plan still has open steps. Send the model back once; keep this answer as the draft.
          newMessages.push(assistant);
          draft = r.text;
          nudges += 1;
          record.nudged = true;
          nudge = { role: "user", text: nudgeText(open, plan), internal: true };
          newMessages.push(nudge);
          continue;
        }
        if (keep) newMessages.push(assistant);
        else if (nudge && newMessages.at(-1) === nudge) newMessages.pop(); // no reply to the nudge: drop it
        const text = draft !== undefined && (!keep || isAck(r.text)) ? draft : r.text;
        if (open.length && plan) notices.push(`Plan not finished: ${describeOpen(open, plan)}.`);
        const messages = keep || record.steps.length > 0 || draft !== undefined ? newMessages : [];
        finish("done");
        return { text, messages, record, notices, last: r, stopReason: r.stopReason, tokens, costUsd: record.costUsd, latencyMs: now() - started };
      }

      newMessages.push(assistant);
      for (const call of r.toolCalls) {
        if (signal.aborted) throw new ModelError("CANCELLED", "Cancelled.");
        if (call.name === PLAN_TOOL.name) {
          // Bookkeeping inside the task: no governor, not a tool step.
          const u = applyPlanUpdate(plan, call.input);
          if (u.ok) {
            plan = u.plan;
            record.plan = plan;
            opts.onPlan?.(plan);
          }
          opts.logger.info("plan_update", { ok: u.ok, steps: u.ok ? u.plan.steps.length : undefined });
          newMessages.push({ role: "tool", text: u.ok ? u.text : u.error, toolCallId: call.id, ...(u.ok ? {} : { isError: true }) });
          continue;
        }
        const tool = opts.tools.get(call.name);
        const valid = opts.tools.validate(call); // never ask Michael about a call that can't run
        const verdict = tool && valid.ok ? checkTool(tool, opts.grants, { input: valid.input, tainted, knownUrls, ...(opts.autonomy ? { autonomy: opts.autonomy } : {}) }) : { decision: "allow" as const };
        const t0 = now();
        let approved: boolean | undefined;
        let result: { text: string; isError: boolean; urls?: string[] };
        if (!valid.ok) {
          result = { text: valid.error, isError: true };
        } else if (verdict.decision === "ask" && tool) {
          if (!opts.approve) result = { text: `Denied: ${verdict.reason} No approval channel is available here.`, isError: true };
          else {
            approved = await opts.approve({ tool: call.name, input: call.input, risk: tool.risk, reason: verdict.reason });
            if (signal.aborted) throw new ModelError("CANCELLED", "Cancelled.");
            result = approved
              ? await opts.tools.execute(call, toolCtx)
              : { text: "Michael declined this action. Do not retry it; ask what he wants instead.", isError: true };
          }
        } else {
          result = await opts.tools.execute(call, toolCtx);
        }
        const denied = verdict.decision === "ask" && approved !== true;
        const step: StepRecord = {
          tool: call.name, input: call.input, ok: !result.isError,
          ...(denied ? { denied: true } : {}),
          ...(approved !== undefined ? { approved } : {}),
          output: result.text.slice(0, 500), latencyMs: now() - t0,
        };
        record.steps.push(step);
        if (tool?.untrustedOutput && approved !== false && valid.ok) tainted = true;
        if (tool?.vouchesForUrls && !result.isError) for (const u of (result as { urls?: string[] }).urls ?? []) knownUrls.add(u);
        opts.logger.info("tool_call", { tool: call.name, ok: step.ok, denied: step.denied, latencyMs: step.latencyMs });
        opts.onStep?.(step);
        newMessages.push({ role: "tool", text: result.text, toolCallId: call.id, ...(result.isError ? { isError: true } : {}) });
      }
    }
  } catch (e) {
    const cancelled = signal.aborted || (e instanceof ModelError && e.kind === "CANCELLED");
    if (draft !== undefined && last && !cancelled) {
      // The verification turn failed, not the task: the earlier answer stands.
      const detail = opts.logger.redact((e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 200));
      notices.push(`Verification step failed: ${detail}`);
      const left = openSteps();
      if (left.length && plan) notices.push(`Plan not finished: ${describeOpen(left, plan)}.`);
      finish("done", detail);
      const messages = pairUp(newMessages);
      if (nudge && messages.at(-1) === nudge) messages.pop();
      return { text: draft, messages, record, notices, last, stopReason: "end", tokens, costUsd: record.costUsd, latencyMs: now() - started };
    }
    finish(cancelled ? "cancelled" : "failed", e instanceof Error ? e.message : String(e));
    const err = cancelled && !(e instanceof ModelError && e.kind === "CANCELLED") ? new ModelError("CANCELLED", "Cancelled.") : e;
    // Actions that already ran must stay in history, or the model may plan to repeat them.
    if (record.steps.length > 0 && err instanceof ModelError) err.completed = pairUp(newMessages);
    throw err;
  }
}
