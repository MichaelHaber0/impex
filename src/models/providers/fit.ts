// Making a conversation fit a small model (ADR-0027). The free tiers allow only a few thousand tokens per
// request, and a task's own tool results (a web page is ~2,000 tokens) pass that within a few steps.
// Two steps, both keeping the history valid for every provider (no tool result without its call):
// 1. fitHistory: drop whole older turns, starting again at one of Michael's own messages.
// 2. fitRequest: inside what is left, shorten tool results, oldest first; the newest are what the model
//    is working from and are cut last, and never to nothing.
import type { ChatMessage, ToolSpec } from "../types.ts";

const size = (m: ChatMessage) => m.text.length + JSON.stringify(m.toolCalls ?? "").length;

/** A turn Michael wrote (not one IMPEX inserted, like the verifier's nudge, which needs the turns before it). */
const isTurnStart = (m: ChatMessage) => m.role === "user" && !m.internal;

/** Newest messages within budget, starting at a user message (so no tool result loses its call). */
export function fitHistory(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  let start = messages.length;
  let total = 0;
  while (start > 0 && total + size(messages[start - 1]!) <= maxChars) total += size(messages[--start]!);
  while (start < messages.length && !isTurnStart(messages[start]!)) start++;
  if (start >= messages.length) {
    // Even the last turn doesn't fit: keep from the newest user message anyway.
    const lastUser = messages.findLastIndex(isTurnStart);
    return lastUser >= 0 ? messages.slice(lastUser) : messages;
  }
  return messages.slice(start);
}

const firstSentence = (s: string, max: number) => {
  const one = /^[\s\S]*?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

function slimSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(slimSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) out[k] = k === "description" && typeof v === "string" ? firstSentence(v, 70) : slimSchema(v);
  return out;
}

/**
 * The tool list for a model with a small allowance: each description cut to its first sentence, parameter
 * notes kept short. Tool definitions are the heaviest fixed part of a request (the free Groq models count
 * about one token per 2.6 characters of them). `keep`: tools whose full description is needed (load_tools
 * carries the list of groups).
 */
export function slimTools(tools: ToolSpec[], keep: ReadonlySet<string> = new Set(["load_tools"])): ToolSpec[] {
  return tools.map((t) => (keep.has(t.name) ? t : { name: t.name, description: firstSentence(t.description, 160), inputSchema: slimSchema(t.inputSchema) as Record<string, unknown> }));
}

function bareSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(bareSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    // Only a schema's own notes go: a property may be called "description" or "examples" too (`properties` keeps every name).
    if ((k === "description" || k === "examples") && (typeof v === "string" || Array.isArray(v))) continue;
    out[k] = k === "properties" && v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).map(([name, s]) => [name, bareSchema(s)]))
      : bareSchema(v);
  }
  return out;
}

/**
 * The tool list for a model with a small per-minute window (ADR-0282): each tool's description cut to its first sentence
 * (at most 100 characters), the parameter notes left out (names, types, enums and limits stay). Free Groq counts about
 * one token per 2.6 characters of a tool list, and the full list of a mail step was about 22,000 characters. `keep`: tools
 * sent as they are (the caller already made load_tools' group listing short).
 */
export function tinyTools(tools: ToolSpec[], keep: ReadonlySet<string> = new Set(["load_tools"])): ToolSpec[] {
  return tools.map((t) => (keep.has(t.name) ? t : { name: t.name, description: firstSentence(t.description, 100), inputSchema: bareSchema(t.inputSchema) as Record<string, unknown> }));
}

export const TRIMMED ="[The rest of this earlier result was dropped to fit the model. Call the tool again if you need it.]";
const KEEP_OLD = 300; // what stays of an older result: enough to remember what it was
const KEEP_NEW = 1500; // the least a recent result is cut to
const RECENT = 2; // results the model is still working from

const clip = (m: ChatMessage, keep: number): ChatMessage => (m.text.length <= keep + TRIMMED.length ? m : { ...m, text: `${m.text.slice(0, keep)}\n${TRIMMED}` });

/** Shorten tool results until the messages fit `maxChars`. Returns the same array when nothing had to change. */
export function fitRequest(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  let total = messages.reduce((n, m) => n + size(m), 0);
  if (total <= maxChars) return messages;
  const out = [...messages];
  const results = out.flatMap((m, i) => (m.role === "tool" ? [i] : []));
  const shrink = (i: number, keep: number) => {
    const before = size(out[i]!);
    out[i] = clip(out[i]!, keep);
    total -= before - size(out[i]!);
  };
  // Oldest first, leaving the most recent results whole.
  for (const i of results.slice(0, -RECENT)) {
    if (total <= maxChars) return out;
    shrink(i, KEEP_OLD);
  }
  // Still too big: the recent ones give way too, largest first, sharing what room is left.
  const recent = results.slice(-RECENT).sort((a, b) => size(out[b]!) - size(out[a]!));
  for (const i of recent) {
    if (total <= maxChars) return out;
    const over = total - maxChars;
    shrink(i, Math.max(KEEP_NEW, out[i]!.text.length - over - TRIMMED.length - 1));
  }
  if (total <= maxChars) return out;
  // Shortening was not enough (a long task): whole earlier steps go, a call together with its results,
  // oldest first. The request itself and the latest steps stay, and the request says what was dropped.
  const steps: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < out.length; i++) {
    if (out[i]!.role !== "assistant" || !out[i]!.toolCalls?.length) continue;
    let to = i + 1;
    while (to < out.length && out[to]!.role === "tool") to++;
    steps.push({ from: i, to });
    i = to - 1;
  }
  const gone = new Set<number>();
  const names: string[] = [];
  for (const s of steps.slice(0, -RECENT)) {
    if (total <= maxChars) break;
    for (let i = s.from; i < s.to; i++) {
      gone.add(i);
      total -= size(out[i]!);
    }
    names.push(...(out[s.from]!.toolCalls ?? []).map((c) => c.name));
  }
  if (gone.size === 0) return out;
  const kept = out.filter((_, i) => !gone.has(i));
  const first = kept.findIndex((m) => m.role === "user");
  if (first >= 0) kept[first] = { ...kept[first]!, text: `${kept[first]!.text}\n\n[IMPEX: your first ${names.length} steps of this task (${[...new Set(names)].join(", ")}) are not shown, to fit the model. Go on from the latest results below; do not start over.]` };
  return kept;
}

/** Below this budget a model gets the tool list in its short form. */
export const SLIM_BELOW = 40_000;

export interface Fitted {
  messages: ChatMessage[];
  tools: ToolSpec[];
  /** What the request weighs as sent: prompt, tool list and conversation. */
  chars: number;
}

/** Everything a request carries, made to fit `budget` characters: the tool list in short form for a small model, then the conversation. */
export function fitToBudget(system: string, messages: ChatMessage[], tools: ToolSpec[] | undefined, budget: number, maxHistoryChars = Infinity): Fitted {
  const offered = tools?.length ? (budget < SLIM_BELOW ? slimTools(tools) : tools) : [];
  const fixed = system.length + (offered.length ? JSON.stringify(offered).length : 0);
  const room = Math.max(2_000, budget - fixed);
  const fitted = fitRequest(fitHistory(messages, Math.min(maxHistoryChars, room)), room);
  return { messages: fitted, tools: offered, chars: fixed + fitted.reduce((n, m) => n + size(m), 0) };
}
