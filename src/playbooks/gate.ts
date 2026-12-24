// Drafts first (ADR-0101). While a business playbook is in force, the outbound actions it lists (sending email or
// messages, posting, paying) are held unless Michael's own words ask for that kind of action. Plain code reads his
// words, so a model that "helpfully" sends the chasing emails it was asked to prepare cannot. The hold is a result,
// not a question: the drafts stay, the task finishes, and the reply says what is waiting for his word. It never
// loosens anything: it is checked after his standing rules and the Business OS, and only adds holds.
import { doings, onlyShows } from "../brain/command-kind.ts";
import type { TaskOrigin } from "../brain/initiative.ts";
import { actionsOf, type ActionCall, type DirectiveAction, type DirectiveGate, type Hold } from "../directives/store.ts";
import { PLAYBOOKS, type Playbook } from "./library.ts";
import type { GoAheadStore } from "./standing.ts";

/** His words that ask for each kind of action. "Draft" without "send" asks for drafts; "don't send" asks for nothing. */
const GO: Record<DirectiveAction, RegExp> = {
  email: /\b(send|reply|respond|answer|forward|e-?mail (it|them|this|that|these|those|him|her|each|every|all|out|the \w+))\b/,
  bulk_email: /\b(send|e-?mail (them|these|those|each|every|all|out))\b/,
  messages: /\b(send|reply|respond|answer|text (him|her|them|it)|message (him|her|them))\b/,
  posting: /\b(publish|go live|post (it|them|this|that|these|those|now|today|the \w+)|upload (it|them))\b/,
  spending: /\b(pay|buy|purchase|order|spend|transfer|subscribe)\b/,
  deleting: /\b(delete|remove|cancel|trash|clear|unsubscribe)\b/,
};
const NOT = /\b(don'?t|do not|never|without|no need to|not yet|hold off on|before you)\s+(\w+\s+){0,2}?(send|post|publish|pay|reply|answer|e-?mail)/;
const DRAFT_ONLY = /\bdrafts?\b|\bdraft (it|them|a|the|some|replies)\b/;

const VERB: Record<DirectiveAction, string> = {
  email: "send email", bulk_email: "send bulk email", messages: "send messages", posting: "post or publish", spending: "spend money", deleting: "delete",
};

/** Whether these words ask for this kind of action. */
export function wordsAskFor(action: DirectiveAction, words: string): boolean {
  const w = words.toLowerCase().replace(/[’']/g, "'");
  if (NOT.test(w)) return false;
  if ((action === "email" || action === "bulk_email" || action === "messages") && DRAFT_ONLY.test(w) && !/\bsend\b/.test(w)) return false;
  return GO[action].test(w);
}

/** These words keep this task's sends back: "drafts only", "don't send them yet". Not just silence about sending. */
export function wordsHoldBack(words: string): boolean {
  const w = words.toLowerCase().replace(/[’']/g, "'");
  return NOT.test(w) || (DRAFT_ONLY.test(w) && !/\b(send|post|publish)\b/.test(w));
}

/** The playbook Michael's words name (first match), for a task that has not loaded one. */
export function playbookFor(words: string): Playbook | undefined {
  return PLAYBOOKS.find((p) => p.when.test(words));
}

/** The playbook in force for a call: the newest one this task loaded with use_skill, else the one his words name. */
export function playbookInForce(words: string, earlier: ActionCall["earlier"] = []): Playbook | undefined {
  for (const s of [...earlier].reverse()) {
    if (s.tool !== "use_skill" || !s.ok) continue;
    const name = (s.input as { name?: unknown } | undefined)?.name;
    const p = PLAYBOOKS.find((x) => x.name === name);
    if (p) return p;
  }
  return playbookFor(words);
}

/** Michael's words for this task: what he wrote, or the request of a scheduled task or goal (made from his words). */
export const wordsOf = (origin: TaskOrigin): string => (origin.unattended ? origin.objective ?? "" : origin.said.join("\n"));

export function playbookHold(call: ActionCall, origin: TaskOrigin | undefined, goAheads?: GoAheadStore): Hold | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const acts = actionsOf(call);
  if (!acts.size) return undefined;
  const words = wordsOf(origin);
  const p = playbookInForce(words, call.earlier);
  if (!p) return undefined;
  const held = p.holds.filter((a) => acts.has(a) && !wordsAskFor(a, words));
  if (!held.length) return undefined;
  // His standing go-ahead for this playbook lets these run (ADR-0105), within its daily limit; never a payment. Words
  // of this task that hold sends back ("drafts only", "don't send yet") win over it.
  if (!wordsHoldBack(words) && goAheads?.room(p.name, held)) return undefined;
  const what = [...new Set(held.map((a) => VERB[a]))].join(" and ");
  const spent = goAheads?.spent(p.name, held);
  if (spent) {
    return {
      rule: `playbook ${p.name}`,
      text: `Held, not run: Michael's go-ahead ${spent.n} lets the ${p.name} playbook ${what} up to ${spent.perDay} times a day, and today's ` +
        "are used. This is the expected result, not an error to work around: keep the rest as drafts (email_draft for email), do not retry, " +
        "finish the job, and end your reply with one line saying how many are waiting for tomorrow or for his 'send them'.",
    };
  }
  return {
    rule: `playbook ${p.name}`,
    text: `Held, not run: the ${p.name} playbook prepares this but does not ${what} unless Michael's own words ask for it, and they did not. ` +
      "This is the expected result, not an error to work around: keep it as a draft (email_draft for email), do not retry, finish the rest of the job, " +
      "and end your reply with one line saying what is ready and that he can say 'send them' (or 'post them', 'pay it').",
  };
}

/** The gate with the playbooks' holds added after everything it already checks. */
/** The go-ahead a call that ran used: the one that let it past the hold. Counted only once it has really run. */
export function goAheadUsedBy(call: ActionCall, origin: TaskOrigin | undefined): { playbook: string; actions: DirectiveAction[] } | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const acts = actionsOf(call);
  if (!acts.size) return undefined;
  const words = wordsOf(origin);
  const p = playbookInForce(words, call.earlier);
  if (!p || wordsHoldBack(words)) return undefined;
  const held = p.holds.filter((a) => acts.has(a) && !wordsAskFor(a, words));
  return held.length ? { playbook: p.name, actions: held } : undefined;
}

export function withPlaybookHolds(gate: DirectiveGate, origin: () => TaskOrigin | undefined, goAheads?: GoAheadStore): DirectiveGate {
  return {
    check: (call) => gate.check(call) ?? playbookHold(call, origin(), goAheads) ?? overwriteHold(call, origin()),
    ...(gate.review ? { review: (call: ActionCall) => gate.review!(call) } : {}),
    ran: (call, done) => {
      gate.ran?.(call, done);
      const used = goAheads && done ? goAheadUsedBy(call, origin()) : undefined;
      if (used) goAheads!.use(used.playbook, used.actions);
    },
  };
}

/** Files his words ask to be made, by name ("make overdue.csv with the columns ...", "save it as report.docx"), and data files a program names. */
const ASKED_FILE = /\b(?:make|create|write|build|generate|produce|prepare|save|export|put)\b[^.!?\n]{0,80}?((?:[\w.-]{1,60}[\\/]){0,8}[\w-]{1,80}\.(?:csv|tsv|xlsx?|md|txt|docx?|pdf|html?|json))\b/gi;
const DATA_FILE = /(?<![\w-])[\w-]{1,80}\.(?:csv|tsv|xlsx?|json|txt|db|sqlite3?|pdf)\b/gi;
const baseOf = (f: string) => f.trim().split(/[\\/]/).pop()!.toLowerCase();

/**
 * Whether the files he named are there, worked out by a program (E-1990, live 2026-12-24: asked for overdue.csv and summary.md, a model had
 * made both right from his messy orders.csv; sent back for the playbook's own aging, it wrote wrong figures over them). Every
 * file his words ask for was written in this task, and a program that also names a data file wrote one of them. Figures
 * that were only typed still go through the playbook's tool, and so does a request that names no file.
 */
function madeWhatHeNamed(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): boolean {
  const asked = [...new Set([...words.slice(0, 20_000).matchAll(ASKED_FILE)].map((m) => baseOf(m[1]!)))];
  if (!asked.length) return false;
  const names = (text: string, file: string) => text.toLowerCase().includes(file);
  const programs: Array<{ file: string; text: string }> = [];
  const written = new Set<string>();
  let workedOut = false;
  for (const s of steps) {
    if (!s.ok) continue;
    const i = (s.input ?? {}) as Record<string, unknown>;
    const target = [i.save_as, i.path].find((f): f is string => typeof f === "string" && f.trim() !== "");
    if (typeof i.command === "string") {
      const command = i.command;
      if (onlyShows(command) || !doings(command).some((d) => !/^(?:rm|del|rmdir|remove-item)\b/i.test(d))) continue;
      const text = [command, ...programs.filter((p) => names(command, p.file)).map((p) => p.text)].join("\n");
      const made = asked.filter((f) => names(text, f));
      made.forEach((f) => written.add(f));
      if (made.length && [...text.matchAll(DATA_FILE)].some((m) => !asked.includes(m[0].toLowerCase()))) workedOut = true;
    } else if (target && asked.includes(baseOf(target)) && (typeof i.save_as === "string" || typeof i.content === "string")) {
      written.add(baseOf(target));
      if (typeof i.file === "string") workedOut = true;
    } else if (target && typeof i.content === "string") programs.push({ file: baseOf(target), text: i.content });
  }
  return workedOut && asked.every((f) => written.has(f));
}

/**
 * The result check (seen live on free models, 2026-12-03): the task is about to end while the playbook in force names
 * a result that no step even tried to make (the calendar never went through plan_dates, the lead list was never
 * saved). Returns the words that send the model back once; undefined when the result was tried (a failed try is
 * reported by the task's evidence instead) or when this playbook names no result for these words.
 */
export function playbookResultMissing(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): string | undefined {
  const p = playbookInForce(words, steps);
  const want = p?.result;
  if (!p || !want || (want.asked && !want.asked.test(words))) return undefined;
  const named = (input: unknown) => {
    const i = (input ?? {}) as { save_as?: unknown; path?: unknown };
    return (typeof i.save_as === "string" && i.save_as.trim() !== "") || (typeof i.path === "string" && i.path.trim() !== "");
  };
  if (steps.some((s) => want.tools.includes(s.tool) && (!want.saved || named(s.input)))) return undefined;
  if (madeWhatHeNamed(words, steps)) return undefined;
  return `[IMPEX verifier - automatic check, not a message from Michael] The ${p.name} playbook is not finished: its result is ${want.what}, ` +
    "and no step has made it yet. Make it now with that tool, then give the answer again with the real figures and file name. " +
    "If it cannot be made (no data file, a tool missing), say plainly what is missing instead.";
}

/** Tools that read the web: a playbook's research. */
export const RESEARCH_TOOLS: ReadonlySet<string> = new Set(["web_search", "fetch_url", "research_read", "web_read", "web_go", "find_place"]);
/** Web reads a playbook may make before it must make its result from what it has (E-45). */
export const DEFAULT_RESEARCH_BUDGET = 12;

/**
 * The research budget (E-45, seen live 2026-12-03: a free model ran web_search 35 times in 15 minutes for five leads and
 * saved nothing). While the playbook in force has a result that no step has tried yet, its web reads are counted.
 * `over` at the budget: the model is told once to make the result now; `closed` at twice the budget: further web reads
 * are not run. Undefined when no playbook with a result is in force or its result was already tried.
 */
export function playbookResearch(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): { playbook: string; reads: number; budget: number; over: boolean; closed: boolean; note: string } | undefined {
  const p = playbookInForce(words, steps);
  const want = p?.result;
  if (!p || !want || playbookResultMissing(words, steps) === undefined) return undefined;
  const reads = steps.filter((s) => RESEARCH_TOOLS.has(s.tool)).length;
  const budget = want.research ?? DEFAULT_RESEARCH_BUDGET;
  return {
    playbook: p.name, reads, budget, over: reads >= budget, closed: reads >= budget * 2,
    note: `[IMPEX verifier - automatic check, not a message from Michael] ${reads} web reads for the ${p.name} playbook: enough research. ` +
      `Stop searching and make its result now from what you already found (${want.what}); fewer, well-supported items are fine. ` +
      `After ${budget * 2} reads, web reads are no longer run in this task.`,
  };
}

/**
 * His own file is not overwritten unless his words ask for it (E-46, seen live 2026-12-03: asked to clean customers.csv, a
 * free model saved over it with overwrite:true, though the playbook says to save next to it). While a playbook is in
 * force, a save with `overwrite` onto a file this task read as its input is held; the result goes to a new name.
 */
export function overwriteHold(call: ActionCall, origin: TaskOrigin | undefined): Hold | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const i = (call.input ?? {}) as { overwrite?: unknown; save_as?: unknown; path?: unknown; file?: unknown };
  if (i.overwrite !== true) return undefined;
  const target = typeof i.save_as === "string" ? i.save_as : typeof i.path === "string" ? i.path : undefined;
  if (!target) return undefined;
  const words = wordsOf(origin);
  if (!playbookInForce(words, call.earlier)) return undefined;
  if (/\b(overwrite|replace (it|the (file|original))|in place|same file|save over)\b/i.test(words)) return undefined;
  const norm = (f: string) => f.trim().replace(/\\/g, "/").replace(/^(\.\/|\/?workspace\/)/i, "").toLowerCase();
  const inputs = [i.file, ...(call.earlier ?? []).map((s) => (s.input as { file?: unknown } | undefined)?.file)].filter((f): f is string => typeof f === "string");
  if (!inputs.some((f) => norm(f) === norm(target))) return undefined;
  return {
    rule: "playbook: keep his file",
    text: `Held, not run: ${target} is Michael's own file and his words did not ask to replace it. Save the result next to it under a new name ` +
      "(for example name-clean.xlsx) without overwrite; this is the expected result, not an error to work around.",
  };
}
