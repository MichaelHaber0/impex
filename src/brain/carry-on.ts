// Carrying on a task IMPEX was stopped in the middle of (ADR-0301), without doing an outside action twice.
//
// The replay guard of ADR-0094 refuses the very same call of a `noReplay` tool. That is not enough once a task is carried
// on by itself: tools without `noReplay` (a command, a click) can act too, and a model that is told to go on may write
// the same email or order again in other words. This file reads, from the saved conversation alone, what already ran or
// may have run, and says whether a new call is that same action again. Deterministic: no model decides it.
import type { ChatMessage } from "../models/types.ts";
import type { Risk, Settled, Tool, ToolContext, ToolRegistry } from "../tools/registry.ts";
import type { StepRecord } from "./agent.ts";
import { COMMAND_TOOLS, commandParts, TEST_COMMAND } from "./code-modes.ts";

/** Started again after a restart without harm: what they started ended with IMPEX (a dev server, a watcher). */
const ENDS_WITH_IMPEX: ReadonlySet<string> = new Set(["process_start"]);

/** Commands that look, build, test or bring a folder to a state: twice is the same as once. Anything else is not on it. */
const REPEATABLE = /^(?:cd|pwd|ls|dir|cat|type|head|tail|grep|findstr|sleep|timeout|echo|printf|wc|which|where|mkdir|Start-Sleep|Get-Content|Get-ChildItem|Select-String|git\s+(?:status|log|diff|show|add|commit|fetch|pull|push|clone|rev-parse|ls-files)|(?:npm|pnpm|yarn)\s+(?:ci|install|i|(?:run\s+)?(?:build|lint|typecheck|check|test))|pip3?\s+install|(?:node|python3?|npm|git|npx\s+tsc)\s+(?:--version|-v))(?:\s|$)/i;
const OUTWARD = /\b(?:deploy|publish|release|upload|send|post|pay|purge)\b/i;

/** A command line of which every part may run twice. A line this cannot read (a substitution, a script) may not. */
export function repeatableCommand(command: string): boolean {
  if (!command.trim() || /`|\$\(|<\(|>>/.test(command)) return false;
  const parts = commandParts(command).filter((p) => !/^[)}\s]*$/.test(p));
  return parts.length > 0 && parts.every((p) => (REPEATABLE.test(p) || TEST_COMMAND.exec(p)?.index === 0) && (/^git\s/i.test(p) || !OUTWARD.test(p)));
}

export function riskOf(tool: Tool | undefined, input: unknown): Risk {
  if (!tool) return "consequential";
  try { return tool.riskFor ? tool.riskFor(input) : tool.risk; } catch { return "consequential"; }
}

/** Running this call a second time does no harm outside IMPEX, so an unknown outcome does not hold it back. */
export function mayRepeat(tool: Tool | undefined, name: string, input: unknown): boolean {
  const risk = riskOf(tool, input);
  if (risk === "read_only" || tool?.repeatSafe || ENDS_WITH_IMPEX.has(name)) return true;
  if (COMMAND_TOOLS.has(name)) return repeatableCommand(String((input as { command?: unknown } | null)?.command ?? ""));
  if (name === "git") return repeatableCommand(`git ${String((input as { args?: unknown } | null)?.args ?? "").replace(/^git\s+/, "")}`);
  return risk !== "consequential" && !tool?.noReplay;
}

/**
 * What a second try, with this tool or another, would do twice outside IMPEX: a message, a payment, an upload. A file written here
 * is the same file when it is written again, and a program that was cut off is no such thing unless its line says so.
 */
export function outward(tool: Tool | undefined, name: string, input: unknown): boolean {
  if (WRITES_FILES.test(name) || mayRepeat(tool, name, input)) return false;
  const i = input as { command?: unknown; args?: unknown } | null;
  return !(COMMAND_TOOLS.has(name) || name === "git") || OUTWARD.test(String(i?.command ?? i?.args ?? ""));
}

const WRITES_FILES = /^(?:write|edit)_(?:file|code|document)$/;
/** Sent again, this leaves the same file here: nothing to look up first. */
export const sameFileAgain = (name: string, input: unknown): boolean => WRITES_FILES.test(name) && (input as { append?: unknown } | null)?.append !== true;

export interface PriorAction {
  tool: string;
  input: unknown;
  /** done: it ran and said so. unknown: it was running when IMPEX stopped, or its answer was lost. */
  state: "done" | "unknown";
  /** The message that holds its result, for the check after a restart to correct. */
  result: ChatMessage;
}

const signature = (name: string, input: unknown): string => {
  const sort = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v);
  return `${name} ${JSON.stringify(sort(input))}`;
};

/** The actions of a task so far that did or may have done something outside, oldest first. Later success settles an unknown one. */
export function priorActions(task: readonly ChatMessage[], tools: Pick<ToolRegistry, "get" | "validate">): PriorAction[] {
  const out = new Map<string, PriorAction>();
  task.forEach((m, i) => {
    for (const call of m.toolCalls ?? []) {
      // Ids are only unique within a turn with some providers: the result is the first one after this turn.
      const result = task.slice(i + 1).find((r) => r.role === "tool" && r.toolCallId === call.id);
      if (!result || (result.isError && !result.actionAttempted)) continue;
      const tool = tools.get(call.name);
      const valid = tool ? tools.validate(call) : undefined;
      const input = valid?.ok ? valid.input : call.input;
      if (mayRepeat(tool, call.name, input)) continue;
      const key = signature(call.name, input);
      const state = result.isError ? "unknown" as const : "done" as const;
      if (state === "unknown" && out.get(key)?.state === "done") continue; // refused as a repeat of what was done
      out.set(key, { tool: call.name, input, state, result });
    }
  });
  return [...out.values()];
}

/**
 * What the task did before this run, as the judges of the record read it (E-1419): each call with its result, from the saved
 * conversation. The results are whole: this copy is only judged, never written anywhere. A call without a tool of this setup
 * (the plan, a tool group) is bookkeeping, no step.
 */
export function earlierSteps(task: readonly ChatMessage[], tools: Pick<ToolRegistry, "get" | "validate">): StepRecord[] {
  return task.flatMap((m, i) => (m.toolCalls ?? []).flatMap((call): StepRecord[] => {
    const result = task.slice(i + 1).find((r) => r.role === "tool" && r.toolCallId === call.id), tool = tools.get(call.name);
    if (!result || !tool) return [];
    const valid = tools.validate(call), input = valid.ok ? valid.input : call.input;
    return [{
      tool: call.name, input, ok: !result.isError, output: result.text, latencyMs: 0, risk: riskOf(tool, input),
      ...(result.isError && result.actionAttempted ? { unknown: true } : {}), ...(result.isError && /^Denied\b/.test(result.text) ? { denied: true } : {}), ...(result.untrusted ? { untrusted: true } : {}),
    }];
  }));
}

const PEOPLE = /^(?:to|recipients?|payee|phone|phone_number)$/i;
/** Every plain value in an input, with the name it was given under; a JSON text (an API body) is read as what it holds. */
function values(v: unknown, key = "", out: Array<[string, string]> = [], depth = 0): Array<[string, string]> {
  if (depth > 6 || v === null || v === undefined) return out;
  if (typeof v === "string" && /^\s*[{[]/.test(v)) {
    try { return values(JSON.parse(v), key, out, depth + 1); } catch { /* plain text */ }
  }
  if (Array.isArray(v)) for (const x of v) values(x, key, out, depth + 1);
  else if (typeof v === "object") for (const [k, x] of Object.entries(v)) values(x, k, out, depth + 1);
  else out.push([key, String(v)]);
  return out;
}
function people(input: unknown): Set<string> {
  const who = values(input).filter(([k]) => PEOPLE.test(k)).flatMap(([, v]) => v.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/g) ?? v.toLowerCase().split(/[,;]/).map((x) => x.trim()));
  return new Set(who.filter(Boolean));
}
const wordsOf = (input: unknown) => new Set(values(input).flatMap(([, v]) => v.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
function overlap(a: Set<string>, b: Set<string>): number {
  const both = [...a].filter((x) => b.has(x)).length;
  const all = a.size + b.size - both;
  return all ? both / all : 1;
}
const SAME_WORDS = 0.6;

/**
 * Whether a new call is an earlier action again, in other words. The same person written to or paid by the same tool: yes.
 * For an action whose outcome is unknown also: a call that says mostly the same (an order, a request, a job in free
 * text), and any acting use of a user interface, where the same button has another name after the page was opened again.
 * A different person, or another item for the same service, is another action.
 */
export function sameActionAgain(prior: PriorAction, name: string, input: unknown, tool: Tool | undefined): boolean {
  if (prior.tool !== name || mayRepeat(tool, name, input) || riskOf(tool, input) !== "consequential") return false;
  const was = people(prior.input), is = people(input);
  if (was.size || is.size) return [...is].some((p) => was.has(p));
  if (prior.state !== "unknown") return false;
  return tool?.interaction !== undefined || overlap(wordsOf(prior.input), wordsOf(input)) > SAME_WORDS;
}

export const REPEAT_REFUSED: Record<PriorAction["state"], (tool: string) => string> = {
  unknown: (tool) => `Not run: this is the ${tool} that was running when IMPEX stopped, or the same thing in other words. Nothing could confirm whether it happened, so running it could do it twice. Do not reword it and do not use another tool for it. Finish everything else, then say in one line what Michael should check.`,
  done: (tool) => `Not run: before IMPEX restarted, this task already ran ${tool} for the same person, successfully. Running it again could send or pay twice. Go on with the rest. If his request really asks for a second one, say in your answer that it is still to do.`,
};

/**
 * What a task carried on by itself is told, out of Michael's sight and never as his words. `signedIn`: it had stopped at the ended sign-in of this
 * account, which works again (ADR-0514); told only of a restart, free models first went looking at the connection in 22 of 27 tries (E-2875).
 */
export function afterRestartNote(unknown: readonly PriorAction[], signedIn?: string): string {
  const names = [...new Set(unknown.map((a) => a.tool))];
  return "[IMPEX - automatic note, not a message from Michael] "
    + (signedIn
      ? `This task stopped because ${signedIn} no longer accepted the sign-in. Michael has signed in again since then: ${signedIn} works now, and what is said above about signing in is over. IMPEX is carrying the task on by itself. `
        + "What was done above stays done and is not to be repeated; a call that only failed because of the sign-in is to be made again now. "
      : "IMPEX stopped (a restart or a crash) in the middle of this task and is carrying it on by itself. "
        + "Everything above already happened; nothing was undone and none of it is to be repeated. Programs you had started in the background ended with IMPEX, and open browser pages are gone. ")
    + (names.length ? `Not known: whether ${names.join(", ")} (marked "Outcome unknown" above) happened. Look at the real state with a tool that only reads; never do it again yourself. ` : "")
    + `Do what is left of his request now and report the finished result. Do not ask ${signedIn ? "him to sign in and do not ask " : ""}whether to go on.`;
}

const SETTLE_TIMEOUT_MS = 30_000;

/**
 * Looks up, for each action a stop left unknown, whether it happened, and writes the answer into the task's own messages:
 * the guard and the model then both see what is true. Returns what is still unknown, and how long to wait before asking
 * again when a tool says it will be clearer then. Fixed wording: nothing a tool read ends up in the conversation here.
 */
export async function settleActions(task: readonly ChatMessage[], tools: Pick<ToolRegistry, "get" | "validate">, ctx: ToolContext): Promise<{ unknown: PriorAction[]; settled: number; retryInMs?: number }> {
  const unknown: PriorAction[] = [];
  let settled = 0;
  let retryInMs: number | undefined;
  for (const a of priorActions(task, tools)) {
    if (a.state !== "unknown") continue;
    const tool = tools.get(a.tool);
    let is: Settled = { unknown: true };
    if (tool?.settle) {
      try {
        is = await tool.settle(a.input, { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(SETTLE_TIMEOUT_MS)]) });
      } catch { /* could not look: it stays unknown */ }
    }
    if (typeof is === "object") {
      unknown.push(a);
      if (is.retryInMs) retryInMs = Math.max(retryInMs ?? 0, is.retryInMs);
      continue;
    }
    settled++;
    delete a.result.actionAttempted;
    if (is === "done") {
      delete a.result.isError;
      a.result.text = `Checked after the restart: this ${a.tool} did happen. It is done; do not do it again.`;
    } else {
      a.result.isError = true;
      a.result.text = `Checked after the restart: this ${a.tool} did not happen. If the request still needs it, do it now.`;
    }
  }
  return { unknown, settled, ...(retryInMs ? { retryInMs } : {}) };
}

/** The task's own mark that IMPEX stopped while one of its actions ran: it is carried on under the guard whoever says so. */
export const wasCutOff = (task: readonly ChatMessage[], marker: string): boolean => task.some((m) => m.role === "tool" && m.actionAttempted === true && m.text === marker);
