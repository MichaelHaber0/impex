// The execution loop: model → tools → model … until the model answers or a limit is hit.
// Every tool call passes the governor first. READ.md §3 (execution cycle) and §7 (autonomy).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { checkTool, type Autonomy } from "../governor.ts";
import { ModelError } from "../models/errors.ts";
import type { Router } from "../models/router.ts";
import type { ChatMessage, ImagePart, ModelResponse, ProviderId, StopReason, TokenCounts, ToolCall, ToolSpec } from "../models/types.ts";
import type { Logger } from "../shared/logger.ts";
import type { Risk, ToolGroup, ToolRegistry } from "../tools/registry.ts";
import { PLAN_TOOL, applyPlanUpdate, type Plan } from "./plan.ts";
import { checkCompletion, describeOpen, isAck, nudgeText } from "./verifier.ts";

/** `custom` is renamed at start-up to whatever IMPEX_CUSTOM_NAME says (app.ts). */
export const PROVIDER_NAMES: Record<ProviderId, string> = {
  anthropic: "Claude", groq: "Groq", custom: "Custom", gemini: "Gemini", cerebras: "Cerebras", mistral: "Mistral", openrouter: "OpenRouter", nvidia: "NVIDIA", ollama: "Ollama",
  ovh: "OVHcloud", llm7: "LLM7", pollinations: "Pollinations",
};

// Max number of automatic step‑budget extensions before we finally stop and tell Michael.
export const AUTO_CONTINUE_MAX = 2; // the default; IMPEX itself runs with limits.autoContinueMax (25: until the time or cost limit)

export interface TaskLimits {
  maxSteps: number; // model calls per task
  maxTimeMs: number;
  maxCostUsd: number;
  /** How many times the step budget extends itself before stopping (default AUTO_CONTINUE_MAX). */
  autoContinueMax?: number;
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
  /** The models that answered, provider/model, in order (ADR-0036). */
  models?: string[];
  plan?: Plan; // the plan as it stood at the end
  nudged?: boolean; // the verifier sent the model back once
  autoContinues?: number; // times the step budget auto-extended so the task kept working (Michael prefers it to)
  /** The task read third-party text (web, MCP, the PC): what it learned is not saved without Michael (ADR-0021). */
  tainted?: boolean;
  error?: string;
}

export interface TaskOptions {
  /** Spoken: ask the fastest models (ADR-0060). */
  fast?: boolean;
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
  /** Tool groups to load before the first model call, worked out from Michael's words (ADR-0021). */
  preload?: (objective: string) => string[];
  /** Pictures Michael attached to this request. */
  images?: ImagePart[];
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
  if (r.switched) notices.push(r.switched);
  if (r.stopReason === "max_tokens") notices.push("Reply cut off at the token limit (IMPEX_MAX_TOKENS).");
  if (r.stopReason === "refusal") notices.push(`${PROVIDER_NAMES[r.provider]} declined this request.`);
  else if (r.stopReason !== "tool_use" && isEmpty(r)) notices.push(`${PROVIDER_NAMES[r.provider]} returned an empty reply.`);
  // Filter out provider unavailable/cooling-down/switched notices per user preference
  return notices.filter((n) => !/ unavailable \(|^Switched to /.test(n));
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

export const IMAGE_GONE = "[A picture was attached here at the time; it is no longer available.]";
const MAX_LIVE_IMAGES = 2; // pictures are expensive: only the newest stay in front of the model

const dropImage = (m: ChatMessage): ChatMessage => {
  const { images: _gone, ...rest } = m;
  return { ...rest, text: m.text ? `${m.text}\n${IMAGE_GONE}` : IMAGE_GONE };
};

/** History never keeps pictures: sessions stay small and nothing private is written to disk as an image. */
export function withoutPictures(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => (m.images?.length ? dropImage(m) : m));
}

/** For the next model call: only the messages carrying the newest pictures keep them. */
function newestPictures(messages: ChatMessage[]): ChatMessage[] {
  let left = MAX_LIVE_IMAGES;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]!;
    if (!m.images?.length) continue;
    if (left > 0) left -= 1;
    else out[i] = dropImage(m);
  }
  return out;
}

/**
 * Every model call re-sends the whole task so far. In a coding task that is file after file of tool output, and
 * on the free tiers it used up each model's daily allowance in a few tasks (one task sent 518,000 tokens).
 * Only the newest results go in full; older ones keep their first lines, and the model can call the tool again.
 */
const KEEP_FULL = 4;
const KEEP_HEAD = 700;
export const SHORTENED = "[Shortened to save tokens: this is an older result. Call the tool again if you need the rest.]";
export function keepRecentResults(messages: ChatMessage[]): ChatMessage[] {
  const results = messages.flatMap((m, i) => (m.role === "tool" ? [i] : []));
  const old = new Set(results.slice(0, -KEEP_FULL));
  if (old.size === 0) return messages;
  return messages.map((m, i) => (old.has(i) && m.text.length > KEEP_HEAD + SHORTENED.length ? { ...m, text: `${m.text.slice(0, KEEP_HEAD)}\n${SHORTENED}` } : m));
}

/** How hard to think (ADR-0061): quick for chat and anything spoken, deep for plans, code, research and anything long. */
export function effortFor(objective: string, o: { fast?: boolean; code?: boolean }): "low" | "medium" | "high" {
  if (o.fast || SMALL_TALK.test(objective.trim())) return "low";
  if (o.code || objective.length > 400 || /\b(plan|research|compare|analy[sz]e|figure out|strategy|debug|fix|build|write (a|an|the)|design|why|decide|best way|step by step)\b/i.test(objective)) return "high";
  return "medium";
}

const SMALL_TALK = /^(hi|hey|hello|yo|hiya|thanks|thank you|thx|ok|okay|cool|nice|great|good (morning|afternoon|evening|night)|how are you)( impex| jarvis)?[!. ]*$/i;
const REPEAT_LIMIT = 2; // identical failing calls allowed before the loop refuses to run another

/** A tool's own judgement of its input; when that judgement throws, assume the cautious answer. */
function safeBool(fn: () => boolean): boolean {
  try {
    return fn();
  } catch {
    return true;
  }
}

export const LOAD_TOOLS = "load_tools";

function loadToolsSpec(groups: ToolGroup[]): ToolSpec {
  return {
    name: LOAD_TOOLS,
    description:
      "Load a group of extra tools before you need them; they are not available until loaded. Groups: " +
      groups.map((g) => `${g.name} (${g.description || g.tools.join(", ")})`).join("; "),
    inputSchema: { type: "object", properties: { group: { type: "string", enum: groups.map((g) => g.name) } }, required: ["group"], additionalProperties: false },
  };
}

export async function runTask(opts: TaskOptions, history: ChatMessage[], objective: string): Promise<TaskResult> {
  const now = opts.now ?? Date.now;
  const started = now();
  const signal = opts.signal ?? NEVER;
  const toolCtx = { signal, now, fetch: opts.fetch ?? globalThis.fetch };
  // Tool groups load on demand (ADR-0019): a group stays loaded for the rest of the conversation once
  // the model asked for it or used one of its tools, which is read back from the history.
  const active = new Set<string>();
  const activate = (call: ToolCall): boolean => {
    const g = call.name === LOAD_TOOLS ? (call.input as { group?: unknown } | null)?.group : opts.tools.groupOf(call.name);
    if (typeof g !== "string" || active.has(g) || !opts.tools.groups().some((x) => x.name === g)) return false;
    active.add(g);
    return true;
  };
  for (const m of history) for (const c of m.toolCalls ?? []) activate(c);
  for (const g of opts.preload?.(objective) ?? []) if (opts.tools.groups().some((x) => x.name === g)) active.add(g);
  const buildSpecs = () => {
    const groups = opts.tools.groups();
    return [...opts.tools.specsFor(active), PLAN_TOOL, ...(groups.length ? [loadToolsSpec(groups)] : [])];
  };
  let specs = buildSpecs();
  const newMessages: ChatMessage[] = [{ role: "user", text: objective, ...(opts.images?.length ? { images: opts.images } : {}) }];
  const failedCalls = new Map<string, number>(); // "tool input" -> times it failed in this task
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
  // Time spent waiting for a model's allowance is not the task's own time: a rate limit must not end a task (ADR-0028).
  let waitedMs = 0;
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
  // The step budget grows when the task auto-continues (Michael prefers that to being asked).
  let stepBudget = opts.limits.maxSteps;
  const limitReached = () =>
    record.modelCalls >= stepBudget ? `step limit (${stepBudget})`
    : opts.limits.maxTimeMs > 0 && now() - started - waitedMs >= opts.limits.maxTimeMs ? `time limit (${Math.round(opts.limits.maxTimeMs / 1000)}s)`
    : record.costUsd >= opts.limits.maxCostUsd ? `cost limit ($${opts.limits.maxCostUsd.toFixed(2)})`
    : undefined;
  let tainted = false; // set once a tool returns third-party text (web, MCP)
  const knownUrls = new Set(urlsIn(objective)); // safe to fetch even when tainted
  let autoContinues = 0; // step-budget extensions used; time and cost remain hard stops
  try {
    for (;;) {
      if (signal.aborted) throw new ModelError("CANCELLED", "Cancelled.");
      const limitHit = limitReached();
      if (limitHit && last) {
        // Michael does not want to be asked to continue: when the step budget runs out mid-task,
        // extend it a few times and keep working; only after that, or on an unextended hard limit, stop.
        if (limitHit.startsWith("step limit") && autoContinues < (opts.limits.autoContinueMax ?? AUTO_CONTINUE_MAX)) {
          autoContinues += 1;
          stepBudget += opts.limits.maxSteps;
          record.autoContinues = autoContinues;
          opts.logger.info("task_auto_continue", { taskId: record.id, steps: record.modelCalls, extension: autoContinues });
          // no notice: Michael does not need to hear about budgets
          continue;
        }
        finish("limit");
        const left = stillOpen(openSteps());
        const text = draft !== undefined
          ? `${draft}\n\n(Note: I stopped at the ${limitHit} while checking my plan.${left})`
          : `Stopped: reached the ${limitHit} before finishing.${left} Raise the limit and I will pick it up where I left off.`;
        return { text, messages: withoutPictures(newMessages), record, notices, last, stopReason: "limit", tokens, costUsd: record.costUsd, latencyMs: now() - started };
      }

      specs = buildSpecs(); // a tool group can appear while the task runs (a service IMPEX just connected)
      const r = await opts.router.complete({
        ...(opts.fast ? { fast: true } : {}),
        effort: effortFor(objective, { ...(opts.fast ? { fast: true } : {}), code: active.has("code") || active.has("self") }),
        system: opts.system,
        messages: newestPictures([...history, ...keepRecentResults(newMessages)]),
        maxTokens: opts.maxTokens,
        sessionId: opts.sessionId,
        ...(active.has("code") || active.has("self") ? { task: "code" as const } : {}),
        // A greeting or a thanks needs no tools: answering it without the tool list costs a fraction (ADR-0036).
        ...(record.modelCalls === 0 && SMALL_TALK.test(objective.trim()) ? {} : { tools: specs }),
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.onlyProvider ? { onlyProvider: opts.onlyProvider } : {}),
        onWait: (provider, ms) => {
          waitedMs += ms;
          opts.onWait?.(provider, ms);
        },
      });
      last = r;
      record.modelCalls += 1;
      if (!(record.models ??= []).includes(`${r.provider}/${r.model}`)) record.models.push(`${r.provider}/${r.model}`);
      record.costUsd += r.costUsd;
      tokens.input += r.tokens.input;
      tokens.output += r.tokens.output;
      // One line per provider that could not answer, however many calls it missed.
      for (const n of noticesFor(r)) {
        const provider = / unavailable /.test(n) ? n.split(" unavailable ")[0] : undefined;
        const switchSaid = n.startsWith("Switched to ") && notices.some((x) => x.startsWith("Switched to ")); // once per task is enough
        if (!notices.includes(n) && !switchSaid && !(provider && notices.some((x) => x.startsWith(`${provider} unavailable `)))) notices.push(n);
      }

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
        const messages = keep || record.steps.length > 0 || draft !== undefined ? withoutPictures(newMessages) : [];
        finish("done");
        return { text, messages, record, notices, last: r, stopReason: r.stopReason, tokens, costUsd: record.costUsd, latencyMs: now() - started };
      }

      newMessages.push(assistant);
      // A turn made only of read-only calls runs them side by side (ADR-0027): several pages, or several
      // sub-agents, in the time of one. Every call was written before any result was seen, so checking them
      // all against the task's state at the start of the turn is sound. Results are still recorded in order.
      const lane = new Map<string, ReturnType<ToolRegistry["execute"]>>();
      const readOnly = (call: ToolCall): boolean => {
        if (call.name === PLAN_TOOL.name || call.name === LOAD_TOOLS) return false;
        const tool = opts.tools.get(call.name);
        const valid = opts.tools.validate(call);
        if (!tool || !valid.ok || (failedCalls.get(`${call.name} ${JSON.stringify(call.input)}`) ?? 0) >= REPEAT_LIMIT) return false;
        let risk = tool.risk;
        try {
          if (tool.riskFor) risk = tool.riskFor(valid.input);
        } catch {
          return false;
        }
        return risk === "read_only" && checkTool(tool, opts.grants, { input: valid.input, tainted, knownUrls, ...(opts.autonomy ? { autonomy: opts.autonomy } : {}) }).decision === "allow";
      };
      if (r.toolCalls.length > 1 && r.toolCalls.every(readOnly)) {
        for (const call of r.toolCalls) {
          if (activate(call)) specs = buildSpecs();
          lane.set(call.id, opts.tools.execute(call, toolCtx));
        }
      }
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
        if (call.name === LOAD_TOOLS) {
          const g = (call.input as { group?: unknown } | null)?.group;
          const group = opts.tools.groups().find((x) => x.name === g);
          if (group && activate(call)) specs = buildSpecs();
          const step: StepRecord = { tool: LOAD_TOOLS, input: call.input, ok: Boolean(group), output: "", latencyMs: 0 };
          record.steps.push(step);
          opts.onStep?.(step);
          newMessages.push(group
            ? { role: "tool", text: `Loaded ${group.name}. You can now call: ${group.tools.join(", ")}.`, toolCallId: call.id }
            : { role: "tool", text: `No tool group named ${String(g)}. Groups: ${opts.tools.groups().map((x) => x.name).join(", ")}.`, toolCallId: call.id, isError: true });
          continue;
        }
        if (activate(call)) specs = buildSpecs(); // called from memory of an earlier turn: keep its group loaded
        const tool = opts.tools.get(call.name);
        const valid = opts.tools.validate(call); // never ask Michael about a call that can't run
        const started = lane.get(call.id); // already running with the rest of this turn's read-only calls
        const verdict = !started && tool && valid.ok ? checkTool(tool, opts.grants, { input: valid.input, tainted, knownUrls, ...(opts.autonomy ? { autonomy: opts.autonomy } : {}) }) : { decision: "allow" as const };
        const t0 = now();
        let approved: boolean | undefined;
        let result: { text: string; isError: boolean; urls?: string[]; images?: ImagePart[] };
        // Debugging discipline (ADR-0021): the same call that already failed twice is not run a third time.
        const signature = `${call.name} ${JSON.stringify(call.input)}`;
        const failedBefore = failedCalls.get(signature) ?? 0;
        if (failedBefore >= REPEAT_LIMIT) {
          result = {
            text: `Not run: this exact call has already failed ${failedBefore} times in this task. Do not send it again. Read the earlier error, find the cause, and take a different approach: other input, another tool, or tell Michael what is blocking you.`,
            isError: true,
          };
        } else if (!valid.ok) {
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
          result = await (started ?? opts.tools.execute(call, toolCtx));
        }
        const denied = failedBefore < REPEAT_LIMIT && verdict.decision === "ask" && approved !== true;
        if (result.isError && !denied && failedBefore < REPEAT_LIMIT) {
          failedCalls.set(signature, failedBefore + 1);
          if (failedBefore + 1 === REPEAT_LIMIT) result = { ...result, text: `${result.text}\n[This exact call has now failed ${REPEAT_LIMIT} times. Change the approach before trying again; it will not be run a third time.]` };
        }
        const step: StepRecord = {
          tool: call.name, input: call.input, ok: !result.isError,
          ...(denied ? { denied: true } : {}),
          ...(approved !== undefined ? { approved } : {}),
          output: result.text.slice(0, 500), latencyMs: now() - t0,
        };
        record.steps.push(step);
        if (tool?.untrustedOutput && approved !== false && valid.ok && failedBefore < REPEAT_LIMIT && (tool.untrustedFor ? safeBool(() => tool.untrustedFor!(valid.input)) : true) && !(tool.trustedResult && !result.isError && !safeBool(() => !tool.trustedResult!(result.text)))) {
          tainted = true;
          record.tainted = true;
        }
        if (tool?.vouchesForUrls && !result.isError) for (const u of (result as { urls?: string[] }).urls ?? []) knownUrls.add(u);
        opts.logger.info("tool_call", { tool: call.name, ok: step.ok, denied: step.denied, latencyMs: step.latencyMs });
        opts.onStep?.(step);
        newMessages.push({ role: "tool", text: result.text, toolCallId: call.id, ...(result.isError ? { isError: true } : {}), ...(result.images?.length ? { images: result.images } : {}) });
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
      const messages = withoutPictures(pairUp(newMessages));
      if (nudge && messages.at(-1) === nudge) messages.pop();
      return { text: draft, messages, record, notices, last, stopReason: "end", tokens, costUsd: record.costUsd, latencyMs: now() - started };
    }
    finish(cancelled ? "cancelled" : "failed", e instanceof Error ? e.message : String(e));
    const err = cancelled && !(e instanceof ModelError && e.kind === "CANCELLED") ? new ModelError("CANCELLED", "Cancelled.") : e;
    // Actions that already ran must stay in history, or the model may plan to repeat them.
    if (record.steps.length > 0 && err instanceof ModelError) err.completed = withoutPictures(pairUp(newMessages));
    throw err;
  }
}
