// The test of an open model IMPEX runs itself (ADR-0416): not "does it start" but "does it answer rightly, through the
// adapter IMPEX uses". Four short tasks with one right answer each; code decides, no model judges another. Used by
// `scripts/probe-own-models.ts`, which loads one model after the other and writes what each one really did.
import type { AdapterRequest, ProviderAdapter, ProviderId, ToolSpec } from "./types.ts";

const SAVE_ORDER: ToolSpec = {
  name: "save_order",
  description: "Save a customer's order.",
  inputSchema: { type: "object", properties: { product: { type: "string" }, quantity: { type: "integer" } }, required: ["product", "quantity"] },
};

interface OwnTask { id: "sum" | "read" | "sort" | "tool"; text: string; tools?: ToolSpec[]; right: (text: string, calls: Array<{ name: string; input: unknown }>) => boolean }

const input = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export const OWN_TASKS: readonly OwnTask[] = [
  { id: "sum", text: "A box holds 17 red pens and 25 blue pens. How many pens are in the box? Answer with the number only.", right: (t) => /(?<!\d)42(?!\d)/.test(t) },
  { id: "read", text: "Read this note: \"Invoice 4471 from Acme Tools is due on 3 March. The amount is $250.\" What is the invoice number? Answer with the number only.", right: (t) => /(?<!\d)4471(?!\d)/.test(t) && !/250/.test(t) },
  { id: "sort", text: "A customer writes: \"The parcel came broken and nobody answers me. I want my money back.\" Is this customer happy or unhappy? Answer with one word: happy or unhappy.", right: (t) => /\bunhappy\b/i.test(t) && !/(?<!un)\bhappy\b/i.test(t.replace(/happy or unhappy/gi, "")) },
  {
    id: "tool", text: "Save this order: 3 garden chairs.", tools: [SAVE_ORDER],
    right: (_t, calls) => calls.some((c) => c.name === "save_order" && Number(input(c.input).quantity) === 3 && /chair/i.test(String(input(c.input).product))),
  },
];

export type OwnVerdict = "useful" | "answers" | "weak" | "failed";
export interface OwnResult {
  model: string;
  /** useful: all three text tasks right and the tool call too. answers: at least two of the three text tasks. weak: it ran and got fewer. failed: no answer came. */
  verdict: OwnVerdict;
  passed: string[];
  /** Milliseconds of the first answer (with loading) and of the ones after it. */
  loadMs: number;
  answerMs: number;
  tokensPerSecond?: number;
  detail?: string;
}

export function verdictOf(passed: readonly string[], answered: boolean): OwnVerdict {
  if (!answered) return "failed";
  const text = passed.filter((id) => id !== "tool").length;
  if (text === 3 && passed.includes("tool")) return "useful";
  return text >= 2 ? "answers" : "weak";
}

export async function probeOwnModel(adapter: ProviderAdapter, model: string, o: { timeoutMs?: number; maxTokens?: number; now?: () => number } = {}): Promise<OwnResult> {
  const now = o.now ?? Date.now;
  const passed: string[] = [];
  const times: number[] = [];
  let answered = false;
  let detail: string | undefined;
  let tokens = 0;
  for (const task of OWN_TASKS) {
    const request: AdapterRequest = {
      model: { provider: adapter.id as ProviderId, id: model, maxOutputTokens: 4_096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "own" },
      system: "You are a careful assistant. Be brief.",
      messages: [{ role: "user", text: task.text }],
      maxTokens: o.maxTokens ?? 2_048,
      signal: AbortSignal.timeout(o.timeoutMs ?? 300_000),
      ...(task.tools ? { tools: task.tools } : {}),
    };
    const start = now();
    try {
      const r = await adapter.complete(request);
      times.push(now() - start);
      const text = r.text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (text || r.toolCalls?.length) answered = true;
      if (times.length > 1) tokens += r.tokens.output;
      if (task.right(text, r.toolCalls ?? [])) passed.push(task.id);
      else detail ??= `${task.id}: ${text.replace(/\s+/g, " ").slice(0, 80) || `nothing said (${r.stopReason})`}`;
    } catch (e) {
      // "does not support tools" is an answer about the tool task, not a broken model.
      detail ??= `${task.id}: ${(e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 120)}`;
      if (task.id === "sum" && !/tool/i.test(detail)) return { model, verdict: "failed", passed, loadMs: now() - start, answerMs: 0, detail };
    }
  }
  const later = times.slice(1);
  const answerMs = later.length ? Math.round(later.reduce((a, b) => a + b, 0) / later.length) : 0;
  const seconds = later.reduce((a, b) => a + b, 0) / 1000;
  return { model, verdict: verdictOf(passed, answered), passed, loadMs: times[0] ?? 0, answerMs, ...(tokens && seconds ? { tokensPerSecond: Math.round((tokens / seconds) * 10) / 10 } : {}), ...(detail ? { detail } : {}) };
}
