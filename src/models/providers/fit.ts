// Making a conversation fit a small model (ADR-0027). The free tiers allow only a few thousand tokens per
// request, and a task's own tool results (a web page is ~2,000 tokens) pass that within a few steps.
// Two steps, both keeping the history valid for every provider (no tool result without its call):
// 1. fitHistory: drop whole older turns, starting again at one of Michael's own messages; the summary of what came before stays.
// 2. fitRequest: inside what is left, shorten tool results, oldest first; the newest are what the model
//    is working from and are cut last, and never to nothing.
import { onlyStartNote, startOf } from "../../shared/only-start.ts";
import type { ChatMessage, ToolSpec } from "../types.ts";

const size = (m: ChatMessage) => m.text.length + JSON.stringify(m.toolCalls ?? "").length;

/**
 * A message of Michael's that begins a task. Not one IMPEX inserted (the verifier's nudge), and not one that goes on with the task
 * before it ("continue", what he adds while it runs): these need the turns before them. Taken for a beginning, "continue" was all
 * that a small model was sent of a long task (E-1704).
 */
export const startsTurn = (m: ChatMessage): boolean => m.role === "user" && !m.internal && !m.continuation;

/** The most of the room that the summary of the earlier conversation may take: one part in this many. Below `SUMMARY_LEAST` characters it says nothing. */
const SUMMARY_SHARE = 3, SUMMARY_LEAST = 400;
/** A summary cut to `keep` characters: its beginning (what he asked for) and its end (the newest, what is unfinished). */
const shortSummary = (m: ChatMessage, keep: number): ChatMessage =>
  m.role !== "user" || m.text.length <= keep ? m : { ...m, text: `${startOf(m.text, Math.floor(keep * 0.4))}\n[Shortened here, to fit the model.]\n${m.text.slice(-Math.floor(keep * 0.6))}` };
/** What the task he is on weighs at the least, once `fitRequest` has left out its earlier steps and shortened the results of the latest. */
const leastOf = (turn: ChatMessage[]): number => {
  const steps = turn.flatMap((m, i) => (m.toolCalls?.length ? [i] : [])).at(-RECENT) ?? 0;
  const newest = turn.flatMap((m, i) => (m.role === "tool" ? [i] : [])).at(-RECENT) ?? 0;
  const least = (m: ChatMessage, i: number) => m.role === "tool" ? Math.min(size(m), (i < newest ? KEEP_OLD : KEEP_NEW) + TRIMMED.length + 3) : size(m);
  return turn.reduce((n, m, i) => (i < steps && (m.role === "tool" || m.toolCalls?.length) ? n : n + least(m, i)), 0);
};

/**
 * Newest messages within budget, starting at a user message (so no tool result loses its call). What stands before the first turn is
 * IMPEX's own summary of everything before it (ADR-0017), and it stays: it used to be left out of every request, also when all of it
 * fitted, so no free model ever knew what had been said before a long conversation was summed up (E-1703).
 */
export function fitHistory(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  const first = messages.findIndex(startsTurn), turns = messages.slice(Math.max(0, first));
  const share = Math.floor(Math.min(maxChars / SUMMARY_SHARE, maxChars - leastOf(turns.slice(turns.findLastIndex(startsTurn)))));
  const summary = first > 0 && messages[0]!.role === "user" && share >= SUMMARY_LEAST ? messages.slice(0, first).map((m) => shortSummary(m, share)) : [];
  const room = maxChars - summary.reduce((n, m) => n + size(m), 0);
  let start = turns.length;
  let total = 0;
  while (start > 0 && total + size(turns[start - 1]!) <= room) total += size(turns[--start]!);
  while (start < turns.length && !startsTurn(turns[start]!)) start++;
  // Even the last turn doesn't fit: keep from its start anyway.
  if (start >= turns.length) start = Math.max(0, turns.findLastIndex(startsTurn));
  return [...summary, ...turns.slice(start)];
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
 * carries the list of groups). A tool that cannot be used from its first sentence brings its own short form (`brief`).
 */
export function slimTools(tools: ToolSpec[], keep: ReadonlySet<string> = new Set(["load_tools"])): ToolSpec[] {
  return tools.map((t) => t.brief?.() ?? (keep.has(t.name) ? t : { name: t.name, description: firstSentence(t.description, 160), inputSchema: slimSchema(t.inputSchema) as Record<string, unknown> }));
}

function bareSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(bareSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    // Only a schema's own notes go: a property may be called "description" or "examples" too (`properties` keeps every name).
    if ((k === "description" || k === "examples") && (typeof v === "string" || Array.isArray(v))) continue;
    if ((k === "minLength" || k === "maxLength") && typeof v === "number") continue; // the registry holds them all the same, and says so
    out[k] = k === "properties" && v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).map(([name, s]) => [name, bareSchema(s)]))
      : bareSchema(v);
  }
  return out;
}

/**
 * The tool list for a model with a small per-minute window (ADR-0282): each tool's description cut to its first sentence
 * (at most 100 characters), the parameter notes left out (names, types, enums and number limits stay). Free Groq counts about
 * one token per 2.6 characters of a tool list, and the full list of a mail step was about 22,000 characters. `keep`: tools
 * sent as they are (the caller already made load_tools' group listing short).
 */
export function tinyTools(tools: ToolSpec[], keep: ReadonlySet<string> = new Set(["load_tools"])): ToolSpec[] {
  return tools.map((t) => t.brief?.() ?? (keep.has(t.name) ? t : { name: t.name, description: firstSentence(t.description, 100), inputSchema: bareSchema(t.inputSchema) as Record<string, unknown> }));
}

/** A tool by its name and its line only: what is left of one whose parameters do not fit. The registry answers a wrong call with what is missing. */
const nameOnly = (t: ToolSpec): ToolSpec => {
  const left: ToolSpec = { name: t.name, description: t.description, inputSchema: { type: "object", properties: {} } };
  return t.brief ? { ...left, brief: () => left } : left; // its own short words are not cut again
};

/**
 * The small-window tool list cut to `room` characters (E-1360). A conversation that loaded five connector groups carried
 * about 50,000 characters of tools into every later request, which no free Groq model could take, however short the
 * message was. The tools in no group always stay. The loaded groups follow, the one used last first, each whole while it
 * fits; of the newest group that does not fit whole, the tools that fit stay whole and the others keep their name and
 * line. Older groups that do not fit wait to be loaded again. The list keeps its order, so an unchanged choice is an
 * unchanged prompt prefix.
 */
export function toolsWithin(tools: ToolSpec[], groups: readonly (readonly string[])[], room: number): ToolSpec[] {
  const size = (t: ToolSpec) => JSON.stringify(t).length + 1;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const grouped = new Set(groups.flat());
  const chosen = new Map<string, ToolSpec>(tools.filter((t) => !grouped.has(t.name)).map((t) => [t.name, t]));
  let left = room - [...chosen.values()].reduce((n, t) => n + size(t), 0);
  groups.forEach((names, i) => {
    const members = names.flatMap((n) => byName.get(n) ?? []).filter((t) => !chosen.has(t.name));
    const whole = members.reduce((n, t) => n + size(t), 0);
    if (whole <= left) {
      for (const t of members) chosen.set(t.name, t);
      left -= whole;
    } else if (i === 0) {
      const short = members.map(nameOnly);
      let spare = left - short.reduce((n, t) => n + size(t), 0);
      members.forEach((t, j) => {
        const more = size(t) - size(short[j]!);
        const fits = more <= spare;
        if (fits) spare -= more;
        chosen.set(t.name, fits ? t : short[j]!);
      });
      left = Math.min(left, spare);
    }
  });
  return tools.flatMap((t) => chosen.get(t.name) ?? []);
}

export const TRIMMED = onlyStartNote("earlier result, to fit the model");
const KEEP_OLD = 300; // what stays of an older result: enough to remember what it was
const KEEP_NEW = 1500; // the least a recent result is cut to
const RECENT = 2; // results the model is still working from

const clip = (m: ChatMessage, keep: number): ChatMessage => (m.text.length <= keep + TRIMMED.length ? m : { ...m, text: `${startOf(m.text, keep)}\n${TRIMMED}` });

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
  const task = kept.findIndex(startsTurn), first = task >= 0 ? task : kept.findIndex((m) => m.role === "user");
  if (first >= 0) kept[first] = { ...kept[first]!, text: `${kept[first]!.text}\n\n[IMPEX: your first ${names.length} steps of this task (${[...new Set(names)].join(", ")}) are not shown, to fit the model. Go on from the latest results below; do not start over.]` };
  return kept;
}

/**
 * What a request weighs as the JSON it travels in (the chat form nearly every free provider takes): quotes, line breaks and
 * the wrapping of each message, call and tool make it 5 to 30% heavier than IMPEX's own count of its text. For a provider
 * whose ceiling is counted that way (E-1544). Pictures are left out: such a provider cannot see them.
 */
export function wireChars(system: string, messages: readonly ChatMessage[], tools: readonly ToolSpec[] | undefined): number {
  const wired = messages.map((m) =>
    m.role === "tool" ? { role: "tool", tool_call_id: m.toolCallId ?? "", content: m.text }
    : m.role === "assistant" && m.toolCalls?.length
      ? { role: "assistant", content: m.text || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) }
    : { role: m.role, content: m.text });
  return JSON.stringify([{ role: "system", content: system }, ...wired]).length
    + (tools?.length ? JSON.stringify(tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }))).length : 0);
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
