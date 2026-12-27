// One call to a paid Claude model for a task that needs it (ADR-0402). It is made only through the gate (`gate.ts`), which
// holds the key, the count and the organization. Here: the conversation is put into a form Claude accepts and can read from
// its cache, the reply is given back like any model's, and whatever goes wrong only means that the free models go on:
// nothing is tried twice for money, and a reason that will last (no credit, a limit he set) is remembered for a while.
import { CLAUDE_HELPERS, CLAUDE_MAX_REPLY, microToUsd, usdToMicro, type ClaudeHelper } from "../../config/paid.ts";
import type { Logger } from "../../shared/logger.ts";
import { findModel } from "../catalog.ts";
import { classifyError, ModelError } from "../errors.ts";
import { AnthropicProvider } from "../providers/anthropic.ts";
import type { AdapterResult, ChatMessage, ModelResponse, ToolSpec } from "../types.ts";
import type { UsageTracker } from "../usage.ts";
import type { Gate, PaidAccount, PaidCall } from "./gate.ts";

/** What only Michael can change: no credit left, the limit he set at Claude, the lifetime share used up, the count unreadable. */
export type LaneProblem = "credit" | "console-limit" | "lifetime" | "count" | "locked";

/** Why a model may not be asked now. "peer": what the other computer has spent is not known yet. "busy": Claude is, or it cannot be reached. "model": this key does not have it. "declined": it did not take this task's request. */
export type LaneClosed = LaneProblem | "off" | "peer" | "day" | "task" | "busy" | "model" | "declined";

export interface PaidRequest {
  helper: ClaudeHelper;
  /** What the call is counted under, and what may be spent under that name on this model (USD). */
  task: string;
  capUsd: number;
  /** In a word, why a paid model was asked: it goes into the count and the log. Never a task's own words. */
  why: string;
  system: string;
  tools: ToolSpec[];
  messages: readonly ChatMessage[];
  effort: "low" | "medium";
  /** No later call begins like this one, so nothing is paid for keeping it in Claude's cache. */
  once?: boolean;
  sessionId: string;
  signal?: AbortSignal;
}

export interface PaidLane {
  /** Why this model may not be asked for this task now, as far as is known without asking; undefined when it may. */
  closed(helper: ClaudeHelper, task: string): LaneClosed | undefined;
  /** One reply, or undefined when there is none and the free models go on. Throws only when Michael stopped the task. */
  ask(r: PaidRequest): Promise<ModelResponse | undefined>;
}

export interface Lane extends PaidLane {
  /** He changed something (bought credit, entered a key): what rests is asked again now. */
  wake(): void;
}

export interface LaneOptions {
  /** There is a key and it is switched on. */
  ready: () => boolean;
  gate: Gate;
  usage: Pick<UsageTracker, "record">;
  logger: Logger;
  /** Said every time it is met; whoever listens decides how often he hears it. */
  onProblem: (p: LaneProblem) => void;
  now?: () => number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Longer than the gate waits for a reply, so the gate is the one that gives up. */
const TIMEOUT_MS = 11 * MINUTE;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The conversation as Claude accepts it, whatever the free models left in it: it begins with a user turn, no text is
 * empty, every call has one result right after it, and calls are named in order (free models use names Claude refuses, or
 * one name twice). Another model's raw content and Claude's own earlier thinking are left out. The same beginning always
 * comes out the same, so a later call finds it in the cache. Undefined when there is nothing to answer.
 */
export function wireMessages(messages: readonly ChatMessage[]): ChatMessage[] | undefined {
  const out: ChatMessage[] = [];
  let calls = 0;
  const said = (text: string) => (text.trim() ? text : "");
  const pictures = (m: ChatMessage) => (m.images?.length ? { images: m.images } : {});
  messages.forEach((m, i) => {
    if (m.role === "user") {
      if (said(m.text) || m.images?.length) out.push({ role: "user", text: said(m.text), ...pictures(m) });
      return;
    }
    if (m.role !== "assistant" || !out.length) return; // results are taken with their call, below
    if (!m.toolCalls?.length) {
      if (said(m.text)) out.push({ role: "assistant", text: m.text });
      return;
    }
    const next = messages.findIndex((x, k) => k > i && x.role === "assistant");
    const results = messages.slice(i + 1, next < 0 ? undefined : next).filter((x) => x.role === "tool");
    const pairs = m.toolCalls.map((c) => {
      const at = results.findIndex((x) => x.toolCallId === c.id);
      return { id: `t${++calls}`, c, result: at < 0 ? undefined : results.splice(at, 1)[0]! };
    });
    out.push({ role: "assistant", text: said(m.text), toolCalls: pairs.map(({ id, c }) => ({ id, name: c.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128) || "tool", input: isObj(c.input) ? c.input : {} })) });
    for (const { id, result } of pairs) {
      out.push(result
        ? { role: "tool", text: said(result.text) || "(empty)", toolCallId: id, ...(result.isError ? { isError: true } : {}), ...pictures(result) }
        : { role: "tool", text: "(no result)", toolCallId: id, isError: true });
    }
  });
  return out.length && out.at(-1)!.role !== "assistant" ? out : undefined;
}

export function createLane(o: LaneOptions): Lane {
  const now = o.now ?? Date.now;
  /** Until when a model, or both ("*"), are left alone, and why. */
  const rest = new Map<ClaudeHelper | "*", { until: number; why: LaneClosed }>();
  /** Tasks that get nothing more from a model, and why. */
  const over = new Map<string, LaneClosed>();
  const slot = (helper: ClaudeHelper, task: string) => `${helper} ${task}`;
  const close = (r: PaidRequest, why: LaneClosed) => void over.set(slot(r.helper, r.task), why);
  const hold = (ms: number, why: LaneClosed, who: ClaudeHelper | "*" = "*") => void rest.set(who, { until: now() + ms, why });
  const his = (ms: number, why: LaneProblem) => { hold(ms, why); o.onProblem(why); };
  const closed = (helper: ClaudeHelper, task: string): LaneClosed | undefined => {
    if (!o.ready()) return "off";
    for (const who of ["*", helper] as const) {
      const r = rest.get(who);
      if (r && now() < r.until) return r.why;
    }
    return over.get(slot(helper, task));
  };

  /** The gate did not let the call out: nothing was sent. */
  const heldBack = (r: PaidRequest, why: NonNullable<PaidCall["refused"]>): void => {
    if (why === "task") close(r, "task");
    else if (why === "amount" || why === "shape") close(r, "declined");
    else if (why === "day") hold(new Date(now()).setHours(24, 0, 0, 0) - now(), "day");
    else if (why === "lifetime") his(24 * HOUR, "lifetime");
    else if (why === "unreadable") his(10 * MINUTE, "count");
    else if (why === "locked") his(HOUR, "locked");
    else if (why === "peer") hold(2 * MINUTE, "peer");
    else if (why === "offline") hold(2 * MINUTE, "busy");
    // "off", "organization" and "key": there is no account any more, so nothing is asked.
  };

  /** Claude answered with an error, or no answer came. */
  const failed = (r: PaidRequest, e: ModelError, code: unknown): void => {
    if (e.kind === "BILLING") his(6 * HOUR, "credit");
    else if (code === "enforced_spend_limit_reached" || (e.kind === "BAD_REQUEST" && /\bAPI usage limits\b/i.test(e.message))) his(24 * HOUR, "console-limit");
    else if (e.kind === "BAD_REQUEST" || e.kind === "TOO_LARGE" || e.kind === "BAD_OUTPUT") close(r, "declined");
    else if (e.kind === "CONFIG") hold(24 * HOUR, "model", r.helper);
    else if (e.kind === "RATE_LIMIT") hold(Math.min(e.retryAfterMs ?? MINUTE, HOUR), "busy");
    else hold(2 * MINUTE, "busy");
  };

  return {
    closed,
    wake: () => rest.clear(),

    async ask(r) {
      const messages = closed(r.helper, r.task) ? undefined : wireMessages(r.messages);
      if (!messages) return undefined;
      const { id } = CLAUDE_HELPERS[r.helper];
      const model = findModel("anthropic", id)!;
      const call: PaidCall = { task: r.task, taskCap: usdToMicro(r.capUsd), why: r.why };
      // The client holds no key: the gate writes the headers itself, and takes nothing from the environment.
      const claude = new AnthropicProvider({ apiKey: "held-by-the-gate", effort: r.effort, timeoutMs: TIMEOUT_MS, stream: true, cache: !r.once, baseURL: "https://api.anthropic.com", fetch: o.gate.fetchFor(call) });
      const signal = r.signal ?? new AbortController().signal;
      const started = now();
      let res: AdapterResult;
      try {
        res = await claude.complete({ model, system: r.system, messages, tools: r.tools, maxTokens: CLAUDE_MAX_REPLY, effort: r.effort, signal });
      } catch (e) {
        if (signal.aborted) throw new ModelError("CANCELLED", "Cancelled.");
        const error = classifyError(e, "anthropic", { timeout: new AbortController().signal });
        const body = (e as { cause?: { error?: { error?: { details?: { error_code?: unknown } } } } }).cause?.error;
        if (call.refused) heldBack(r, call.refused);
        else failed(r, error, body?.error?.details?.error_code);
        // Kind and status only: an error's own words can quote the request.
        o.logger.warn("paid_call_failed", { task: r.task, model: id, why: r.why, reason: call.refused ?? error.kind, ...(error.status !== undefined ? { status: error.status } : {}), costUsd: microToUsd(call.cost ?? 0) });
        return undefined;
      }
      const latencyMs = now() - started;
      const response: ModelResponse = {
        ...res, native: undefined, provider: "anthropic", model: id, costUsd: microToUsd(call.cost ?? 0), priceEstimated: false, latencyMs,
        sent: { form: "full", system: r.system.length, tools: r.tools.length ? JSON.stringify(r.tools).length : 0, messages: JSON.stringify(messages.map((m) => [m.text, m.toolCalls])).length },
        attempts: [{ provider: "anthropic", model: id, outcome: "ok", latencyMs }],
      };
      try { o.usage.record(response, r.sessionId); } catch { /* the spending count is what holds; this record is for the reports */ }
      o.logger.info("paid_call", { task: r.task, model: id, why: r.why, costUsd: response.costUsd, stop: res.stopReason, latencyMs });
      if (res.stopReason === "refusal" || (!res.text.trim() && !res.toolCalls?.length)) { close(r, "declined"); return undefined; }
      return response;
    },
  };
}
