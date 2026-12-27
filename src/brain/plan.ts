// The task plan: PLAN in RECEIVE → UNDERSTAND → PLAN → EXECUTE → VERIFY → LEARN (READ.md §3).
// The model keeps it with the loop-internal update_plan tool; the verifier checks it before the task ends.
// Plan state is per task, so the agent loop handles this tool itself instead of the global registry.
//
// ADR-0125 makes the plan machine-readable and its state transitions the runtime's, not the model's:
// - A step's title is its id: unique, never removed or renamed (a step that is no longer needed is closed with a reason).
// - Requirements (requirements.ts) seed the plan before any model call; a seeded step carries its requirement id in
//   `req`, and only a done step with that id covers it. Requirements are on the plan, so they survive compaction,
//   a model switch and a restart (the orchestrator re-seeds before replaying update_plan calls).
// - `after`: steps that must be finished first (a DAG; cycles are refused). A step cannot start or be done before them.
// - `superseded` + `replacedBy`: a replan. Finished work stays done (a done step cannot be superseded); a replacement
//   must still be open when it takes over, so it earns its own evidence, and it inherits the requirement.
// - Every accepted update that changes the plan's shape (new steps, a supersede) gets a new version and a log line.
import { z } from "zod";
import { stepGoesToSomeone, toReachSomeone } from "../governor-asked.ts";
import { parseLooseJson } from "../models/providers/tool-args.ts";
import type { ToolSpec } from "../models/types.ts";
import { own } from "../shared/owner.ts";
import { extractRequirements, type Requirement } from "./requirements.ts";
import { toolOfStep } from "./step-work.ts";

export type PlanStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed" | "superseded";

export interface PlanStep {
  title: string;
  check?: string; // how the model will confirm the step worked
  status: PlanStepStatus;
  note?: string; // evidence (done) or reason (skipped, failed, superseded)
  /** Requirement ids this step satisfies (seeded from the objective, or inherited by a replacement). */
  req?: string[];
  /** Titles of the steps that must be finished before this one starts. */
  after?: string[];
  /** superseded only: titles of the steps that do this step's job instead. */
  replacedBy?: string[];
}

export interface Plan {
  goal?: string;
  /** The method (ADR-0021): which known pattern this is and the algorithm chosen for it. */
  approach?: string;
  steps: PlanStep[];
  /** What the objective itself asks for (ADR-0125): the source of truth for completion. */
  requirements?: Requirement[];
  /** Bumped when the plan's shape changes (steps added, a step superseded). */
  version?: number;
  /** Why the shape changed, newest last (at most 20 lines). */
  changes?: string[];
}

export const MAX_PLAN_STEPS = 12;
export const OPEN_STATUSES: ReadonlySet<PlanStepStatus> = new Set(["pending", "in_progress"]);

/** An explicit top-level checklist (numbered, or bullets of work) already gives us the requirements, before any model call. */
export function planFromObjective(objective: string): Plan | undefined {
  const requirements = extractRequirements(objective);
  if (requirements.length < 2) return undefined;
  return { steps: requirements.map((r) => ({ title: r.text, status: "pending", req: [r.id] })), requirements, version: 1 };
}

const StepNumbers = z.array(z.number());
const Step = z.object({
  title: z.string().trim().min(1).max(200).describe("What this step does"),
  check: z.string().trim().max(200).optional().describe("How you will confirm it worked"),
  status: z.enum(["pending", "in_progress", "done", "skipped", "failed", "superseded"]),
  note: z.string().trim().max(300).optional().describe("done: the evidence (from a tool result). skipped/failed/superseded: the reason."),
  after: StepNumbers.optional().describe("Step numbers to finish first"),
  replacedBy: StepNumbers.optional().describe("superseded: the new steps' numbers"),
}).strict();

const PlanInput = z.object({
  goal: z.string().trim().min(1).max(300).optional().describe("What 'done' looks like for the whole objective. Kept from the previous version when omitted."),
  approach: z.string().trim().min(1).max(300).optional().describe("Your method in one line: the pattern this matches (a skill, a lesson, a similar past task) and the algorithm you will follow. Kept when omitted."),
  steps: z.array(Step).min(1).max(MAX_PLAN_STEPS).describe("The whole plan, in order (send every step each time)"),
}).strict().superRefine((plan, ctx) => {
  plan.steps.forEach((s, i) => {
    if (!OPEN_STATUSES.has(s.status) && !s.note) {
      ctx.addIssue({ code: "custom", path: ["steps", i, "note"], message: `a ${s.status} step needs a note (${s.status === "done" ? "the evidence" : "the reason"})` });
    }
    if (s.status !== "superseded" && s.replacedBy?.length) ctx.addIssue({ code: "custom", path: ["steps", i, "replacedBy"], message: "replacedBy is only for a superseded step" });
    for (const n of [...(s.after ?? []), ...(s.replacedBy ?? [])]) {
      if (!Number.isInteger(n) || n < 1 || n === i + 1 || n > plan.steps.length) ctx.addIssue({ code: "custom", path: ["steps", i], message: `step number ${n} is not another step of this plan` });
    }
  });
});

const STATUS_WORDS: ReadonlyArray<[RegExp, PlanStepStatus]> = [
  [/^(?:completed?|finished)$/i, "done"],
  [/^(?:in[ -]progress|active|started|ongoing)$/i, "in_progress"],
  [/^(?:to[ _-]?do|not[ _-]started|open|planned)$/i, "pending"],
];
/** The note of a done step sent without one: `unbackedDone` has checked the claim against the task's own record. */
const RECORD_NOTE = "no note given; IMPEX's record shows a tool step that succeeded for it";
/** The same for a step that only the answer can show ("Report the sum"): refused for its missing note, it cost a call each time (E-1872). */
const ANSWER_NOTE = "no note given; the answer is this step's result";
const PLAN_EXAMPLE = 'A plan looks like this: {"steps":[{"title":"Find the file","status":"done","note":"products.csv, 8 rows"},{"title":"Clean it","status":"in_progress"}]}';
const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const cut = (v: unknown, max: number): unknown => (typeof v === "string" && v.trim().length > max ? `${v.trim().slice(0, max - 1)}…` : v);
/** A step's title, under whichever name; one that is too long is cut the same way each time, so it stays the same step. */
const titleOf = (s: Record<string, unknown>): unknown => cut(s.title ?? s.content ?? s.step ?? s.task, 200);
const statusOf = (v: unknown): unknown => (typeof v === "string" ? STATUS_WORDS.find(([re]) => re.test(v.trim()))?.[1] ?? v.trim() : v);
/** Small letters and figures, one space between: "dedupe: 5 → 4 rows" reads like "dedupe: 5 -> 4 rows". */
const plain = (t: string) => t.toLowerCase().replaceAll("×", "x").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Words that carry no work of their own: a model drops or adds them when it sends the plan again. */
const SMALL_WORDS = new Set(["a", "an", "the", "any", "and", "or", "my", "your", "his", "her", "its", "our", "their", "this", "that", "these", "those"]);
/** A title for comparing: its number, its marks, its small words and a plural's s left out. */
const titleWords = (t: string) => plain(t.replace(/^\W*(?:step\s+)?\d+\s*[.):]\s*/i, "")).split(" ")
  .filter((w) => !SMALL_WORDS.has(w)).map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w));

/** Whether a sent title says all that a step's title says: the same words, more detail behind them, or one more among them after the same verb. */
function saysAll(sent: string, title: string): boolean {
  const [long, own] = [titleWords(sent), titleWords(title)];
  const more = long.length - own.length;
  if (more < 0) return false;
  if (own.every((w, i) => w === long[i])) return more === 0 || plain(title).length >= 12;
  let at = 0;
  for (const w of long) if (w === own[at]) at++;
  return at === own.length && long[0] === own[0] && own.length >= 3 && more <= Math.max(1, Math.floor(own.length / 4));
}

/** The same look-up with a figure of the model's own left out: "facts from source pages" for "facts from 2-3 source pages" (E-1609). */
const sameLook = (sent: string, own: PlanStep): boolean => !own.req?.length && LOOKING_STEP.test(own.title) && titleWords(sent).join(" ") === titleWords(own.title).filter((w) => !/^\d+$/.test(w)).join(" ");

/** The parts of a title that names several things to do, each in its words: "Draft and generate x.docx" is "draft" and "generate x docx". */
const partsOf = (title: string): string[][] => title.split(/[,;&+]|\b(?:and|then)\b/i).map((part) => titleWords(part).filter(Boolean)).filter((words) => words.length > 0);
/**
 * Whether a new step takes in an old one that was left out when the plan was sent again (E-1609): one of its parts says all that
 * the old title says, or, for a step whose product is the model's own words, a part begins with its verb and the new title has
 * its other words too; a bare verb ("Draft and generate x.docx") also takes in a draft of just "the document". Another thing, or
 * the same for somebody else, is not that (E-1774: the reply to Bob was lost in the offer for Alice). The old one is then
 * recorded as replaced, so the new one has to be done; every other step that is left out is asked for by name.
 */
function takesIn(sent: string, own: PlanStep): boolean {
  if (!OPEN_STATUSES.has(own.status) || own.req?.length) return false;
  const parts = partsOf(sent), old = partsOf(own.title).flat();
  if (parts.length < 2) return false;
  const all = new Set(parts.flat()), bare = titleWords(own.title.replace(/\bwith\b.*$/is, "")).slice(1);
  return parts.some((part, k) => {
    const from = parts.slice(k).flat();
    return (plain(own.title).length >= 12 && old.every((w, i) => w === from[i]))
      || (WORDS_STEP.test(own.title) && part[0] === old[0] && (old.every((w) => all.has(w)) || (part.length === 1 && bare.every((w) => NO_SUBJECT.has(w)))));
  });
}

/**
 * Titles of the plan that a sent title means without repeating it to the letter (E-1462, E-1591: one title without its "any" was
 * refused five times in a row). Only when nothing else sent could mean the same step, and a finished step only when it is sent
 * as finished; a title with less in it may leave part of the work out and is not guessed.
 */
function meantTitles(sent: ReadonlyArray<{ title: string; status: unknown }>, previous: Plan | undefined): Map<string, string> {
  const exact = new Set(sent.map((s) => s.title.trim().toLowerCase()));
  const left = (previous?.steps ?? []).filter((s) => !exact.has(s.title.toLowerCase()));
  const pairs = sent.flatMap(({ title, status }) => {
    const fits = left.filter((s) => (OPEN_STATUSES.has(s.status) || status === undefined || statusOf(status) === s.status) && (saysAll(title, s.title) || sameLook(title, s)));
    return fits.length === 1 ? [[title, fits[0]!.title] as const] : [];
  });
  return new Map(pairs.filter(([, own]) => pairs.filter(([, other]) => other === own).length === 1));
}

/**
 * A plan in the forms small models send it, read as the plan it is (E-1462: 4 of 13 plan calls of one live run were refused
 * for their form, 3 of them in a row just before the document was to be written): the list under another name or as JSON
 * text, a step as a bare title or with smaller steps inside it, "completed" for done, a note left out on a step that is
 * already finished or that the record will judge. What a step claims is held to the same rules as before.
 */
function planForm(sent: unknown, previous: Plan | undefined, judged: boolean, sendsHeld?: boolean): unknown {
  const readText = (v: unknown): unknown => {
    const read = typeof v === "string" ? parseLooseJson(v, { close: true }) : undefined;
    return read?.ok ? read.value : v;
  };
  const input = readText(sent);
  if (!isRecord(input)) return sent;
  const { steps, plan, todos, ...rest } = input;
  let list = readText(steps ?? plan ?? todos);
  if (Array.isArray(list) && list.length === 1 && isRecord(list[0]) && Array.isArray(list[0].steps) && titleOf(list[0]) === undefined) list = list[0]; // the plan itself, in a list
  let head = rest;
  if (isRecord(list) && Array.isArray(list.steps)) {
    head = { ...rest, ...(rest.goal === undefined && list.goal !== undefined ? { goal: list.goal } : {}), ...(rest.approach === undefined && list.approach !== undefined ? { approach: list.approach } : {}) };
    list = list.steps;
  }
  if (!Array.isArray(list)) return input;
  const inside = (s: unknown) => (isRecord(s) && Array.isArray(s.steps) ? s.steps as unknown[] : []);
  const flat = list.flatMap((s) => [s, ...inside(s)]);
  const meant = meantTitles(flat.flatMap((s) => { const title = isRecord(s) ? titleOf(s) : s; return typeof title === "string" ? [{ title, status: isRecord(s) ? s.status : undefined }] : []; }), previous);
  const own = new Map((previous?.steps ?? []).map((s) => [s.title.toLowerCase(), s]));
  const out = flat.flatMap((raw): unknown[] => {
    const s = typeof raw === "string" ? { title: raw } : raw;
    if (!isRecord(s)) return [s];
    const sent = titleOf(s);
    const title = typeof sent === "string" ? meant.get(sent) ?? sent : sent;
    const old = typeof title === "string" ? own.get(title.trim().toLowerCase()) : undefined;
    if (s.status === undefined && !old && inside(s).length) return []; // a heading over the smaller steps, not a step
    const status = statusOf(s.status ?? old?.status ?? "pending");
    const given = typeof s.note === "string" ? s.note.trim() : s.note;
    const note = given || (old && old.status === status ? old.note : undefined)
      || (judged && status === "done" && typeof title === "string" ? (!isAnswer(title, sendsHeld) ? RECORD_NOTE : onlyAnswers(title) ? ANSWER_NOTE : undefined) : undefined);
    return [{
      ...(title === undefined ? {} : { title }), status,
      ...(s.check === undefined ? {} : { check: cut(s.check, 200) }), ...(note === undefined ? {} : { note: cut(note, 300) }),
      ...(s.after === undefined ? {} : { after: s.after }), ...(s.replacedBy === undefined ? {} : { replacedBy: s.replacedBy }),
    }];
  });
  return { ...head, ...(head.goal === undefined ? {} : { goal: cut(head.goal, 300) }), ...(head.approach === undefined ? {} : { approach: cut(head.approach, 300) }), steps: out };
}

function jsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(PlanInput) as Record<string, unknown>;
  return rest;
}

export const PLAN_TOOL: ToolSpec = {
  name: "update_plan",
  description:
    "Write or update your plan for the current objective. Use it when the objective needs several steps or any action; skip it for simple questions. " +
    "Send the whole plan every time. Mark a step done only with evidence from a tool result (note), or skipped/failed with the reason. " +
    "Keep one step in_progress while you work on it. Do not give your final answer while steps are pending or in_progress. " +
    "To change approach, mark the old step superseded with replacedBy; done steps stay done.",
  inputSchema: jsonSchema(),
};

const numberOf = (plan: Plan, title: string) => plan.steps.findIndex((s) => s.title.toLowerCase() === title.toLowerCase()) + 1;

export function renderPlan(plan: Plan): string {
  const lines = [...(plan.goal ? [`Goal: ${plan.goal}`] : []), ...(plan.approach ? [`Approach: ${plan.approach}`] : [])];
  plan.steps.forEach((s, i) => {
    const after = s.after?.length && OPEN_STATUSES.has(s.status) ? ` (after ${s.after.map((t) => numberOf(plan, t)).join(", ")})` : "";
    const by = s.replacedBy?.length ? ` (replaced by ${s.replacedBy.map((t) => numberOf(plan, t)).join(", ")})` : "";
    lines.push(`${i + 1}. [${s.status}] ${s.title}${s.note ? ` - ${s.note}` : ""}${by}${after}${s.check && OPEN_STATUSES.has(s.status) ? ` (check: ${s.check})` : ""}`);
  });
  if (plan.steps.some((s) => s.after?.length)) {
    const ready = readySteps(plan);
    if (ready.length) lines.push(`Ready now: ${ready.join(", ")}${ready.length > 1 ? " (independent: their read-only calls can go in one turn)" : ""}.`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- the dependency graph (scheduler)

const key = (t: string) => t.toLowerCase();

/** A step is satisfied when it is done, or superseded and every replacement is satisfied. */
export function satisfied(plan: Plan, title: string, seen = new Set<string>()): boolean {
  if (seen.has(key(title))) return false;
  seen.add(key(title));
  const s = plan.steps.find((x) => key(x.title) === key(title));
  if (!s) return false;
  if (s.status === "done") return true;
  return s.status === "superseded" && Boolean(s.replacedBy?.length) && s.replacedBy!.every((t) => satisfied(plan, t, seen));
}

/** Pending steps whose prerequisites are all satisfied (1-based numbers): what may run now. */
export function readySteps(plan: Plan): number[] {
  return plan.steps.flatMap((s, i) => (s.status === "pending" && (s.after ?? []).every((t) => satisfied(plan, t)) ? [i + 1] : []));
}

/** A cycle in the edges (step title -> titles it points at), as 1-based step numbers; undefined when there is none. */
export function findCycle(plan: Plan, edges: (s: PlanStep) => readonly string[]): number[] | undefined {
  const state = new Map<string, 1 | 2>(); // 1 = on the current path, 2 = finished
  const path: string[] = [];
  const visit = (t: string): string[] | undefined => {
    const k = key(t);
    if (state.get(k) === 2) return undefined;
    if (state.get(k) === 1) return path.slice(path.indexOf(k));
    state.set(k, 1);
    path.push(k);
    const s = plan.steps.find((x) => key(x.title) === k);
    for (const next of s ? edges(s) : []) {
      const c = visit(next);
      if (c) return c;
    }
    path.pop();
    state.set(k, 2);
    return undefined;
  };
  for (const s of plan.steps) {
    const c = visit(s.title);
    if (c) return c.map((k) => numberOf(plan, k));
  }
  return undefined;
}

/** The longest chain of unfinished steps through `after` (how many turns the rest needs at the least). */
export function criticalPath(plan: Plan): number {
  const memo = new Map<string, number>();
  const depth = (s: PlanStep): number => {
    const k = key(s.title);
    if (memo.has(k)) return memo.get(k)!;
    memo.set(k, 0); // a cycle (refused on update) cannot loop here
    const open = OPEN_STATUSES.has(s.status) ? 1 : 0;
    const before = Math.max(0, ...(s.after ?? []).map((t) => plan.steps.find((x) => key(x.title) === key(t))).filter((x): x is PlanStep => Boolean(x)).map(depth));
    memo.set(k, before + open);
    return before + open;
  };
  return Math.max(0, ...plan.steps.map(depth));
}

/** Requirement ids no done step covers (a superseded step's requirement moved to its replacements). */
export function uncoveredRequirements(plan: Plan | undefined): Requirement[] {
  if (!plan?.requirements?.length) return [];
  return plan.requirements.filter((r) => !plan.steps.some((s) => s.status === "done" && s.req?.includes(r.id)));
}

/** How much planning a task needs (ADR-0125), decided from the plan, never by the model: 1 none, 2 a plan, 3 a graph. */
export function planLevel(plan: Plan | undefined): 1 | 2 | 3 {
  if (!plan) return 1;
  return plan.steps.some((s) => s.after?.length || s.status === "superseded") || plan.steps.length > 5 ? 3 : 2;
}

/** `joined`: the steps this update left out because a new one takes them in; that is no replan, so it excuses no failed action. */
export type PlanUpdate = { ok: true; plan: Plan; text: string; joined?: string[] } | { ok: false; error: string };

/**
 * What the task has actually done, for "done means verified" (audit P4): the number of successful tool steps so far,
 * and that number at the moment each step (by lower-cased title) was first seen pending or in progress.
 */
export interface PlanEvidence {
  okSteps: number;
  openedAt: ReadonlyMap<string, number>;
  /**
   * Successful tool steps that change something (not read-only) so far, and that number when each step opened (E-194).
   * Absent for a caller that does not count them (a saved plan replayed): then no step is held to it.
   */
  okChanges?: number;
  changeOpenedAt?: ReadonlyMap<string, number>;
  /** Tools whose newest result is a failure nothing settled, with the reason (E-1392, `failingTools`). */
  failing?: ReadonlyMap<string, string>;
  /** Of those, the ones whose work another tool did since: a page written by hand, the files handed over another way (`doneOtherwise`). */
  doneOtherwise?: ReadonlySet<string>;
  /** His words keep this task's sends back ("don't send it", "only a draft"): "Reply to the landlord" is then a text to write (E-983). */
  sendsHeld?: boolean;
  /** What each successful tool step answered and was given, in order, and whether it changed something: a done step's note can point at it (E-1474). */
  shown?: readonly Shown[];
  /** His own words for this task: whether what is made is for somebody else as well (E-1774). */
  asked?: string;
}
interface Shown { text: string; changes: boolean; tool?: string; input?: unknown }

/** A step whose result is the answer itself ("Summarize", "Report back"): the reply is its evidence, not a tool. */
const ANSWER_STEP = /\b(?:answer|reply|respond|report|summari[sz]e|summary|explain|tell|write[- ]?up|present|conclu(?:de|sion))\b/i;

/**
 * A step that hands the finished file to Michael himself ("Deliver the file to Michael", "Provide the download link"): the answer
 * does that (E-1605). Asked for a tool result of its own, models took a finished file through a second place to deliver it, until
 * the time was up. Only the file or link itself, once one was made: "Give the landlord the 30-day notice", "Return the broken
 * monitor" and "Give the user access" are work (E-1774). Where he asked for something to be given to somebody, only his name
 * says that the file is not for them.
 */
const HANDS_OVER = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:deliver|hand(?:\s+over)?|give|provide|return)\s+(?:(michael|him|the\s+user|the\s+owner)\s+)?(?:(?:the|his|its|this|that)\s+)?(\S.*?)(?:\s+to\s+(michael|him|the\s+user|the\s+owner))?\s*[.!]?\s*$/i;
const THE_FILE = /^(?:(?:finished|final|completed?|cleaned|new|updated|generated|created|saved|resulting|word|excel|powerpoint|pdf|csv|download|output)\s+)*(?:file|document|doc|spreadsheet|workbook|presentation|pdf|docx|xlsx|pptx|csv|download|link|path|result|output)s?$/i;
/** Whether he asked for somebody else to get what is made. The same request is asked about for every step of every plan call. */
let lastAsked = { text: "", somebody: false };
function forSomebody({ asked }: PlanEvidence): boolean {
  if (!asked) return false;
  if (lastAsked.text !== asked) lastAsked = { text: asked, somebody: toReachSomeone(asked) };
  return lastAsked.somebody;
}
/** A title that is about nothing but the file: the answer hands it over once there is one, and no other result ever does. */
function onlyTheFile(title: string): boolean {
  const thing = HANDS_OVER.exec(title)?.[2] ?? "";
  return /^(?:it|them)$/i.test(thing) || (THE_FILE.test(thing) && !/\b(?:result|output)s?$/i.test(thing));
}
/** A file a result names; "bob@rent.test" and "9.12.2026" are none. */
const MADE_FILE = /(?<![@\p{L}\p{N}_.-])[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}]{1,5}){0,8}\.(?=\d*\p{L})[\p{L}\p{N}]{1,5}(?![\p{L}\p{N}])/gu;
function handsOver(title: string, evidence: PlanEvidence): boolean {
  const [, before, thing, after] = HANDS_OVER.exec(title) ?? [];
  if (!thing) return false;
  const files = evidence.shown?.filter((r) => r.changes).flatMap((r) => wordsOf(r).files);
  if (files ? !files.length : evidence.okChanges === 0) return false;
  const whom = (before ?? after)?.toLowerCase(), his = whom === "michael";
  if (!his && forSomebody(evidence)) return false;
  return THE_FILE.test(thing) || (whom !== undefined && /^(?:it|them)$/i.test(thing)) || Boolean(files?.includes(` ${plain(thing)} `))
    || (his && !ACTION_TITLE.test(title) && Boolean(files?.some((f) => subjectOf(thing).some((w) => f.includes(` ${stem(w)}`)))));
}

const LEAD_IN = "^\\W*(?:\\d+[.)]\\s*)?(?:(?:then|and|finally|now|next)\\s+)?";
/** Michael himself, or this chat; "Michael's complaint" and "the user guide" are things. */
const HIM = "(?:michael|me|him|(?:the\\s+)?(?:user|owner|chat|conversation))\\b(?!['’]s|\\s+(?:guide|manual|list|data|survey|stor(?:y|ies)|profile|feedback|research)\\b)";
const A_THE = "(?:the|an?|my|our|his|her|their|your|every|each|all|both)\\s+";
const MESSAGES = new RegExp(`${LEAD_IN}(?:e-?mail|message|text|notify|invite)\\s+(?!${HIM})${A_THE}\\S`, "i");
const INVITES = new RegExp(`${LEAD_IN}(?:invite|notify)\\s+(?!${HIM})(\\S.*)$`, "i");
const SENDS = new RegExp(`${LEAD_IN}(?:(send|mail|e-?mail|forward|submit|post|deliver)|share)\\s+(?!${HIM})(\\S.*)$`, "i");
/** Behind "to" or "with": somebody, not a place of his own. */
const WHOM = new RegExp(`^(?!${HIM})(?:${A_THE}(?!(?:\\S+\\s+)?(?:spread ?sheet|sheet|table|file|document|folder|workspace|calendar|clipboard|library|archive|drafts?|notes?|memory|printer)\\b)\\S|\\S+@\\S)`, "i");
/** A step that sends something, whoever is to get it (E-1875): "Email the gym", "Mail the claim to the manufacturer"; not "Email validation" or "Share the results". */
function sends(title: string): boolean {
  if (MESSAGES.test(title)) return true;
  // In "Email Draft Creation" a capital names nobody.
  const plainCase = (t: string) => /(?:^|\s)(?!(?:an?|the|to|with|of|for|and|in|on|by)\b)\p{Ll}/u.test(t);
  const guest = INVITES.exec(title)?.[1];
  if (guest) return /^\p{Lu}/u.test(guest) && plainCase(guest);
  const [, to, rest = ""] = SENDS.exec(title) ?? [];
  return rest.split(to ? /(?<!\blinks?)(?:^|\s+)to\s+/i : /(?:^|\s+)with\s+/i).slice(1).some((who) => WHOM.test(who) || (plainCase(rest) && /^\p{Lu}/u.test(who) && !new RegExp(`^${HIM}`, "i").test(who)));
}

/**
 * A step that brings something to somebody else (E-1778): its title says whom ("Give the landlord the notice", "Email Bob the offer":
 * "named"), or it hands the thing over and he asked for somebody to get it ("Deliver the document": "unnamed").
 */
function toSomebody(title: string, evidence: PlanEvidence): "named" | "unnamed" | undefined {
  const others = forSomebody(evidence);
  // "Give him the file": Michael, unless he spoke of somebody else.
  if (toReachSomeone(title.replace(others ? /\b(?:michael|the\s+(?:user|owner))\b/gi : /\b(?:michael|him|her|them|the\s+(?:user|owner))\b/gi, "me"), true) || sends(title)) return "named";
  const [, before, thing, after] = HANDS_OVER.exec(title) ?? [];
  if (!others || !thing || /^michael$/i.test(before ?? after ?? "")) return undefined;
  return /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:deliver|hand)\b/i.test(title) || THE_FILE.test(thing) || /^(?:it|them)$/i.test(thing) ? "unnamed" : undefined;
}
/** Tools whose result stays with IMPEX or in his own drafts: it shows that nobody else got anything. A tool that is not known here counts. */
const STAYS_HERE = /^(?:create_artifact|data_table|generate_image|qr_code|download_file|speak|clipboard|open_app|focus_window|remember|forget|use_skill|email_(?:draft|compose|read|organize|settings)|set_timezone|site_(?!publish)[a-z]+|(?:write|edit|make|workspace|memory|project|list|contact|save|delete|rule|self)_[a-z_]+)$/;
/** Whether something went out to somebody else: an entry in his calendar does with guests, a task set for later when it is to send something (E-1875). */
function wentOut(r: Shown): boolean {
  if (!r.changes || STAYS_HERE.test(r.tool ?? "")) return false;
  if (r.tool === "google_calendar_add") return isRecord(r.input) && Array.isArray(r.input.attendees) && r.input.attendees.length > 0;
  if (r.tool === "google_calendar_update") return isRecord(r.input) && (r.input.notify_guests === true || (Array.isArray(r.input.attendees) && r.input.attendees.length > 0));
  return r.tool !== "schedule_task" || /\b(?:send|e-?mail|mail|text|message|notify|post|share|forward|invite|tell)\b/i.test(isRecord(r.input) ? String(r.input.objective ?? "") : "");
}

/**
 * A step that sends, posts or changes something outside the task: "Send the update", "Delete the old files". Narrow on purpose
 * (E-194): it starts with the verb and a determiner, so "Check the inbox", "Order the results by date" and "Post office hours"
 * are not held to it. A miss only keeps the older rule (any successful tool step backs the step).
 */
const CHANGING_STEP = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:send|post|publish|book|pay|buy|purchase|submit|forward|deploy|delete|invite|notify|cancel|refund|transfer|charge|upload)\s+(?:the|a|an|my|our|his|her|their|this|that|these|those|it|them|all|each|every|your|me|us|out)\b/i;
/** A report that is put somewhere, not told here: "Publish the report" (E-983). */
const PUTS_ELSEWHERE = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:publish|post|upload|forward|deploy)\s(?!.*\b(?:here|chat|conversation|thread)\b)/i;

/** The names a step may use for the person the answer goes to: "Tell Michael the result" is done by the reply. */
const selves = () => ["michael", "impex", "user", ...own("Michael").toLowerCase().split(/\s+/)];
/** It sends or changes something: by its first words, or because it goes to somebody else ("Email Bob the report", E-983). */
const isChanging = (title: string, sendsHeld = false) => CHANGING_STEP.test(title) || (!sendsHeld && stepGoesToSomeone(title, selves()));
/** The reply is its result. Not when the title goes to somebody else or puts the text somewhere ("Publish the report"). */
const isAnswer = (title: string, sendsHeld = false) => ANSWER_STEP.test(title) && (sendsHeld || !stepGoesToSomeone(title, selves())) && !PUTS_ELSEWHERE.test(title);

/** A step that looks something up or works it out: whatever a result showed can be its finding. */
const LOOKING_STEP = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:find|locate|look|search|read|open|load|get|fetch|collect|gather|identify|list|compare|research|profile|analy[sz]e|calculate|compute|determine|decide|choose|pick|count|extract|examine|explore|understand)\b/i;
/** The same for a step that is judged by its title alone; "Check with Dana" and "Check that it was sent" are no look-ups. */
export const looksUp = (title: string): boolean => LOOKING_STEP.test(title) || /^\W*(?:\d+[.)]\s*)?check(?!\s+(?:with|that)\b)/i.test(title);
/** A step whose product is the model's own words: they are in what the task then made of them. */
const WORDS_STEP = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:translate|draft|compose|outline|rewrite|rephrase|reword|brainstorm)\b/i;
/** A step that checks earlier work, or reaches somebody else: the result of another step never shows that it happened. */
const OWN_RESULT = /\b(?:verify|check|confirm|test|validate|review|proofread|inspect|ensure|make sure|send|e-?mail|mail|post|text|message|msg|dm|share|upload|publish|book|pay|order|buy|purchase|submit|forward|schedule|deploy|invite|tell|notify|call|ping|contact|reply|respond|cancel|charge|refund|transfer|whatsapp|slack|telegram)\b/i;
const FILE_NAME = /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}]{1,5})+/gu;

/** Whether a note repeats what a result says: four words in a row with a figure among them, or six without. */
function repeats(note: string, result: string): boolean {
  const words = plain(note).split(" ");
  const said = (from: number, n: number) => from + n <= words.length && result.includes(` ${words.slice(from, from + n).join(" ")} `);
  return words.some((_, i) => said(i, 6) || (words.slice(i, i + 4).some((w) => /\d/.test(w)) && said(i, 4)));
}

/** Whether the answer to him is all a step is for: nobody else is told, and no file is made. */
function onlyAnswers(title: string): boolean {
  const rest = title.replace(/\b(?:(?:tell|to|for)\s+)?(?:michael|him|me|the\s+(?:user|owner))\b(?!['’]s)/gi, " ");
  return ANSWER_STEP.test(title) && !MAKING_STEP.test(title) && !RECIPIENT.test(rest) && !/\b(?:tell|answer|reply|respond)\s+(?!(?:(?:the|his|user['’]s)\s+)*(?:questions?|request)\b)\S/i.test(rest);
}

/** A step that makes something: another one of the same plan makes something else, unless it names this file. */
const MAKING_STEP = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:write|create|make|generate|build|prepare|produce|design|translate|draft|compose|outline|rewrite)\b/i;
/** A step that works on what the plan already has, or puts something somewhere. */
const WORKS_ON = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:add|put|insert|include|enter|place|log|clean|tidy|de-?dup\w*|sort|order|filter|merge|join|combine|split|group|format|style|highlight|convert|turn|rename|move|copy|fill|remove|delete|drop|replace|update|edit|revise|fix|correct|change|adjust|apply|save|store|export|import|parse|normali[sz]e|standardi[sz]e|total|finish|complete|finali[sz]e|polish|improve|shorten|expand|deliver|give|hand|provide|return|use|run|start|open|set|keep|ask|wait|repeat|continue)\b/i;
/** Whether a step makes a thing of its own: it says so ("Write the menu"), or it only names it ("Menu for Bob", E-1774). */
const makes = (title: string): boolean => MAKING_STEP.test(title) || !(WORKS_ON.test(title) || LOOKING_STEP.test(title) || ANSWER_STEP.test(title) || OWN_RESULT.test(title));
/** Words of a title that do not say which thing it makes. */
const NO_SUBJECT = new Set(("write create make generate build prepare produce draft compose translate outline rewrite rephrase reword brainstorm design save store export " +
  "file document doc docx word excel powerpoint pdf csv xlsx pptx spreadsheet workbook text page copy version final finished new one the and for from into onto under name named called using use workspace folder michael him user").split(" "));
/** The words that do, without the verb; what comes behind "with" is how, not what. */
const subjectOf = (title: string): string[] => plain(bare(title).replace(/\bwith\b.*$/is, "")).split(" ")
  .map((w) => w.replace(/(?<=\p{L}{3})s$/u, "")).filter((w) => w.length >= 3 && !NO_SUBJECT.has(w) && !/^\d+$/.test(w));
/** A title behind its verb; nothing for "Convert it to CSV": that is about whatever the plan made. */
function bare(title: string): string {
  const verb = (WORKS_ON.exec(title) ?? MAKING_STEP.exec(title) ?? LOOKING_STEP.exec(title))?.[0] ?? "";
  const rest = title.slice(verb.length);
  return verb && /^\s+(?:it|them|everything|(?:this|that|these|those|all)(?=\s*$|\s+(?:as|to|in|into|for|with|on|and|by|from)\b))\b/i.test(rest) ? "" : rest;
}
/** Where a step puts something: "Put the dentist in the calendar on Friday", "Add milk to the shopping list". */
const PUTS = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:add|put|insert|enter|place|log|save|store|record|register)\b(?:.*\b(?:to|into|in|onto)\s+|.*?\bon\s+)(.+)$/i;
const placeOf = (title: string): string[] => subjectOf((PUTS.exec(title)?.[1] ?? "").split(/\b(?:on|for|at|by|from|and|before|after|until)\b/i)[0]!);
const stem = (w: string): string => w.slice(0, Math.max(4, Math.min(6, w.length - 2)));
/** Everything a tool was given; of a field that holds more than words its name too: { chart: {...} } made a chart. */
const textIn = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v)
  : Array.isArray(v) ? v.map(textIn).join(" ") : isRecord(v) ? Object.entries(v).map(([k, x]) => (typeof x === "string" || typeof x === "number" ? String(x) : `${x ? k : ""} ${textIn(x)}`)).join(" ") : "");
/** What a thing is called, of all a tool was given: short fields whole, of a long text its first line, its headings and the short lines that are no sentence. */
const namesIn = (v: unknown): string => {
  if (typeof v !== "string") return typeof v === "number" ? String(v) : v && typeof v === "object" ? Object.values(v).map(namesIn).join(" ") : "";
  const html = [...v.matchAll(/<(?:h[1-6]|title|th)\b[^<>]{0,200}>([^<]{1,200})/gi)].map((m) => m[1]!);
  return [...html, ...v.split("\n").map((l) => l.trim()).filter((l, i) => i === 0 || /^(?:#|\*\*)/.test(l) || (l.length <= 60 && !/[.!?,;:]$/.test(l))).map((l) => l.slice(0, 200))].join(" ");
};
/** The format a title says its file is made in: "Create the PDF", "Export the offer as a PDF"; not one it is read from ("the summary of the PDF"). */
const FORMATS: ReadonlyArray<[RegExp, RegExp]> = [[/^pdf$/i, /^pdf$/i], [/^(?:word|docx)$/i, /^(?:docx?|odt|rtf)$/i], [/^(?:excel|xlsx)$/i, /^(?:xlsx?|ods)$/i], [/^csv$/i, /^csv$/i], [/^(?:powerpoint|pptx)$/i, /^(?:pptx?|odp)$/i]];
const MADE_IN = /(?:\b(?:as|to|into)\s+(?:an?\s+|the\s+)?|\bin\s+|\(\s*|^\W*(?:\d+[.)]\s*)?(?:create|make|write|generate|build|prepare|produce|save|export)\s+(?:an?\s+|the\s+)?)(pdf|word|docx|excel|xlsx|csv|powerpoint|pptx)\b/gi;
/** IMPEX's own sentences about a file it wrote: they are about every file. */
const ABOUT_ANY_FILE = / Read back from the file:.*$|Give this path in your answer.*$/gm;

/**
 * What a result says, what the thing it made is called, and the files it names, as plain words. Worked out once for each result: every
 * step is judged by all of them at every plan call, and 60 long pages took a quarter of a second each time (E-1875).
 */
interface Words { said: string; made: string; called: string; files: string[]; endings: string[]; given?: string }
const WORDS = new WeakMap<Shown, Words>();
function wordsOf(r: Shown): Words {
  let w = WORDS.get(r);
  if (!w) {
    const text = r.text, own = text.replace(ABOUT_ANY_FILE, ""), made = ` ${plain(own)} `, files = text.match(MADE_FILE) ?? [];
    w = {
      said: own === text ? made : ` ${plain(text)} `, made, called: ` ${plain(`${r.tool ?? ""} ${namesIn(r.input)}`)} `,
      files: files.map((f) => ` ${plain(f)} `), endings: files.map((f) => f.slice(f.lastIndexOf(".") + 1)),
    };
    WORDS.set(r, w);
  }
  return w;
}

/**
 * How much a result is about a step, 0 for not at all: it names every file the title names; for a title without one, the thing
 * that was made (the tool, what it was given and what it answered, never the step's own note) holds words of the title. Where the
 * plan makes other things too, that has to be a word that sets this one apart (E-1774: the note of an invoice nobody had written
 * repeated the result of the offer; "the letter to the neighbor" is not the letter to the landlord); where the title says in what
 * the thing is put, that has to be it (E-1871: a letter that says "ready on Friday" is no entry in the calendar).
 */
function aboutness(title: string, r: Shown, plan: readonly PlanStep[]): number {
  const result = wordsOf(r), { made, called, endings } = result;
  const names = (t: string) => t.match(FILE_NAME)?.map((f) => made.includes(` ${plain(f)} `));
  const files = names(title);
  if (files) return files.every(Boolean) ? 1 : 0;
  const formats = [...title.matchAll(MADE_IN)].map((m) => FORMATS.find(([says]) => says.test(m[1]!))![1]);
  if (endings.length && formats.some((is) => !endings.some((e) => is.test(e)))) return 0;
  const has = (...all: string[]) => (w: string) => all.some((t) => t.includes(` ${stem(w)}`));
  if (!placeOf(title).every(has(made, called))) return 0;
  const words = subjectOf(title);
  const others = makes(title) ? plan.filter((s) => s.title !== title && makes(s.title) && !names(s.title)?.includes(true)) : [];
  const own = words.filter((w) => !others.some((s) => subjectOf(s.title).includes(w)));
  const language = /\btranslate\b.*\b(?:into|to)\s+(\p{L}+)/iu.exec(title)?.[1]?.toLowerCase();
  // The thing before the person: a cover letter for Alice is not her offer. Two letters are told apart by whom they are for.
  const thing = subjectOf(title.replace(/[\p{L}-]+['’]s\b/gu, " ").replace(/\b(?:for|to)\b.*$/is, " ")).filter((w) => own.includes(w));
  const need = others.length && own.length ? (thing.length ? thing : own) : words.filter((w) => w !== language);
  // Nothing says which of several things it is ("version 2", "the Word document" beside another one): one result is one of them.
  if (!need.length) return WORDS_STEP.test(title) || others.every((s) => WORDS_STEP.test(s.title) || !MAKING_STEP.test(s.title)) ? 0.1 : 0;
  // Beside other things only what the thing is called counts: an offer that says "the invoice follows" is no invoice.
  const all = others.length ? [made, called] : [made, called, result.given ??= ` ${plain(textIn(r.input))} `];
  return need.filter(has(...all)).length / need.length;
}
const isAbout = (title: string, r: Shown, plan: readonly PlanStep[]): boolean => aboutness(title, r, plan) > 0;

/**
 * The successful tool step a done step's note points at, by its place in `shown` (E-1474). One call can do several steps: a table
 * cleaned, deduplicated and saved by one data_table call was refused as "done" four times, with the right file made at the first
 * try. A step that makes something needs a result that changed something since the step opened, and that is about it.
 */
function pointedAt(step: PlanStep, opened: number, shown: readonly Shown[], plan: readonly PlanStep[]): number | undefined {
  if (!step.note || OWN_RESULT.test(step.title)) return undefined;
  const looking = LOOKING_STEP.test(step.title);
  const at = shown.findLastIndex((r, i) => {
    if (!looking && !(r.changes && i >= opened)) return false;
    const files = looking ? [] : step.note!.match(MADE_FILE) ?? [], { said } = wordsOf(r); // "Wrote flyer.docx (2 KB)" is not about menu.docx (2 KB)
    return repeats(step.note!, said) && (!files.length || files.some((f) => said.includes(` ${plain(f)} `))) && (looking ? canShow(step.title, r) : isAbout(step.title, r, plan));
  });
  return at < 0 ? undefined : at;
}

/** A step that checks earlier work: what it finds is its result, never the thing itself. */
const CHECKS = /^\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:(?:double-?)?check|verify|confirm|test|validate|review|proofread|inspect|ensure|make\s+sure)\b/i;
/** A summary or a report that is written, not told: a file that holds it is its own. */
const WRITTEN_ANSWER = /^\W*(?:\d+[.)]\s*)?(?:(?:the|an?|final|short)\s+)*(?:[\w-]+\s+)?(?:report|summary)\s+(?:for|of|on|about)\b/i;
/** Whether what was made can be the result of a step with this title. */
const owns = (title: string): boolean => !(LOOKING_STEP.test(title) || CHECKS.test(title) || (isAnswer(title) && !MAKING_STEP.test(title) && !WORKS_ON.test(title) && !WRITTEN_ANSWER.test(title)));

/** A step that sets a reminder or puts something in his calendar; "Make a list of reminders" and "Create a content calendar" make a text. */
const SETS_UP = new RegExp(`${LEAD_IN}(?:remind\\b|(?:set(?:\\s+up)?|create|add|make|schedule|put)\\s+(?:(?!(?:lists?|of|for|about|payment)\\b)\\S+\\s+){0,4}(?:reminder|alarm|timer)s?\\b(?!\\s+(?:texts?|e-?mails?|messages?|letters?|lists?|notes?|templates?|cards?)\\b)|` +
  "(?:add|put|enter|insert|save|place)\\b.*\\b(?:to|in|into|on|onto)\\s+(?:\\S+\\s+){0,2}calendar\\b|(?:create|make|add|schedule|set\\s+up)\\s+(?:\\S+\\s+){0,3}calendar\\s+(?:event|entry|appointment)|calendar\\s+(?:entry|event)\\b)", "i");
/** A step that makes a picture: no words of an answer are one. "Write a caption for the picture" and "Create image ideas" make words. */
const PICTURE = new RegExp(`${LEAD_IN}(?:(?:create|make|generate|produce|design|render|draw|paint)\\s+(?:(?!(?:of|for|about)\\b)\\S+\\s+){0,3}(?:picture|image|photo|drawing|illustration|logo|icon|painting|portrait|wallpaper)s?(?=\\s*(?:$|[.,:;!()]|(?:of|for|from|with|showing|in|as|to|and|using|based|that|where)\\b))|` +
  "draw\\s+(?:an?|the|our|my|his|her|your)\\s+(?!(?:\\S+\\s+)?(?:conclusion|comparison|distinction|parallel|line|lesson|inference|diagram|chart|graph|table|map|tree|timeline|flow ?chart|plan|lot|winner|name|card)s?\\b)\\S)", "i");
/** A step that looks something up, and what the clock and his contacts do show. */
const LOOKS_UP = new RegExp(`${LEAD_IN}(?:look\\s+(?:up|for)|search|research|find|google|browse)\\b`, "i");
const SHOWS_ONLY: Readonly<Record<string, RegExp>> = {
  get_datetime: /\b(?:date|day|time|today|tonight|tomorrow|yesterday|now|week|weekday|weekend|month|year|hour|clock|when|until|till|deadline|left|age|old|time ?zone|schedule|calendar)s?\b/i,
  contact_find: /\b(?:contact|address|addresses|number|phone|e-?mail|who|whom|name|people|person|recipient|client|customer|reach|company|companies)s?\b/i,
};
/**
 * Whether a result can show at all that a step happened (E-1875). A read beside the work is no reminder set and no picture made, and a
 * clock or an address is no answer about anything else: they backed any step, because every step may rest on any call that worked.
 */
function canShow(title: string, r: Shown): boolean {
  if (!r.tool || r.changes) return true;
  if (SETS_UP.test(title) || PICTURE.test(title)) return false;
  const only = LOOKS_UP.test(title) ? SHOWS_ONLY[r.tool] : undefined, words = only ? subjectOf(title) : [];
  return !only || !words.length || only.test(title) || words.some((w) => wordsOf(r).called.includes(` ${stem(w)}`));
}

/** A step that is to have a result of its own; `own`: only one that is about it will do; `any`: also one made for another step. */
interface Want { number: number; opened: number; own?: boolean; any?: boolean; fits?: (r: Shown) => boolean }

/**
 * Whose result is it (E-1871)? Deals the results out, one to a step, and says which steps got one. The rounds choose in turn: from
 * what is about them only, or from everything that came since they opened; who has one keeps one. What was made for one step is no
 * sign of another that makes a thing of its own, or puts one somewhere: the file with the summary is not the milk on the list, and
 * a menu that was written twice is no flyer.
 */
function deal(steps: readonly PlanStep[], shown: readonly Shown[], spent: ReadonlySet<number>, rounds: ReadonlyArray<{ who: readonly Want[]; about: boolean }>): Set<number> {
  const scores = new Map<string, number>();
  const score = (n: number, i: number): number => {
    const at = `${n}:${i}`, title = steps[n - 1]!.title;
    if (!scores.has(at)) scores.set(at, shown[i]!.changes && owns(title) ? aboutness(title, shown[i]!, steps) : 0);
    return scores.get(at)!;
  };
  const thing = (i: number) => `${shown[i]!.tool ?? ""} ${wordsOf(shown[i]!).files[0] ?? i}`;
  const madeForAnother = (n: number, i: number): boolean => {
    const { title } = steps[n - 1]!;
    if (!shown[i]!.changes || !(makes(title) || placeOf(title).length || SETS_UP.test(title) || LOOKS_UP.test(title) || /^\W*(?:\d+[.)]\s*)?schedule\b/i.test(title))) return false;
    return steps.some((_, k) => k !== n - 1 && score(k + 1, i) > 0 && !shown.some((_r, j) => thing(j) !== thing(i) && score(k + 1, j) > 0));
  };
  const since = (w: Want) => shown.flatMap((r, i) => (i >= w.opened && !spent.has(i) && (!w.fits || w.fits(r)) && (w.any || canShow(steps[w.number - 1]!.title, r)) ? [i] : []));
  const mine = (w: Want) => since(w).filter((i) => score(w.number, i) > 0).sort((x, y) => score(w.number, y) - score(w.number, x));
  const all = (w: Want) => (w.own ? mine(w) : [...mine(w), ...since(w).filter((i) => !score(w.number, i) && (w.any || !madeForAnother(w.number, i)))]);
  const holder = new Map<number, Want>();
  const give = (w: Want, from: readonly number[], tried = new Set<number>()): boolean => from.some((i) => {
    if (tried.has(i)) return false;
    tried.add(i);
    const now = holder.get(i);
    if (now && !give(now, all(now), tried)) return false;
    holder.set(i, w);
    return true;
  });
  const got = new Set<number>();
  for (const { who, about } of rounds) for (const w of who) if (!got.has(w.number) && give(w, about ? mine(w) : all(w))) got.add(w.number);
  return got;
}
/** The record, one entry for each success; for a caller that only counts them they say nothing. */
const resultsOf = (evidence: PlanEvidence): readonly Shown[] => evidence.shown ?? Array.from({ length: evidence.okSteps }, () => ({ text: "", changes: false }));

/**
 * Which steps newly marked done have no tool result of their own behind them (1-based numbers).
 * A step needs a successful tool step since it opened, and one success backs one step: marking two steps done after a
 * single success leaves one of them without evidence (audit E-28), unless its note repeats what that result shows for it
 * (E-1474). What was made for a step that was finished before, or that needs no evidence, is that step's (E-1871).
 */
export function unbackedDone(steps: readonly PlanStep[], previous: Plan | undefined, evidence: PlanEvidence): number[] {
  const before = new Map((previous?.steps ?? []).map((s) => [s.title.toLowerCase(), s.status]));
  const claims = steps.flatMap((s, i) => {
    if (s.status !== "done" || before.get(s.title.toLowerCase()) === "done" || isAnswer(s.title, evidence.sendsHeld) || handsOver(s.title, evidence)) return [];
    // A step that was open needs a successful tool step since it opened; one first written as done records work
    // already done in this task, so at least one tool step must have succeeded.
    return [{ number: i + 1, opened: evidence.openedAt.get(s.title.toLowerCase()) ?? 0 }];
  });
  claims.sort((a, b) => b.opened - a.opened || a.number - b.number);
  const shown = resultsOf(evidence);
  const others: Want[] = steps.flatMap((s, i) => (s.status === "done" && !claims.some((c) => c.number === i + 1) ? [{ number: i + 1, opened: 0, own: true }] : []));
  const without = (those: typeof claims, spent: ReadonlySet<number>) => {
    const got = deal(steps, shown, spent, [{ who: those, about: true }, { who: others, about: true }, { who: those, about: false }]);
    return those.filter((c) => !got.has(c.number)).map((c) => c.number);
  };
  let missing = without(claims, new Set());
  if (missing.length && evidence.shown) {
    // A step whose product is the model's own words rests on the thing they went into, and so does the step that made that thing;
    // for any other step that result is used up (E-1774: a contract for Bob on the strength of the offer for Alice).
    const holds = (title: string, r: Shown | undefined) => r !== undefined && !OWN_RESULT.test(title) && isAbout(title, r, steps);
    const wordsIn = new Map(claims.flatMap((c) => {
      const { title } = steps[c.number - 1]!;
      const at = WORDS_STEP.test(title) ? shown.findLastIndex((r, i) => r.changes && i >= c.opened && holds(title, r)) : -1;
      return at < 0 ? [] : [[c.number, at] as const];
    }));
    const rest = claims.filter((c) => !wordsIn.has(c.number))
      .map((c) => ({ ...c, at: pointedAt(steps[c.number - 1]!, c.opened, shown, steps) ?? [...wordsIn.values()].find((i) => i >= c.opened && holds(steps[c.number - 1]!.title, shown[i])) }));
    missing = without(rest.filter((c) => c.at === undefined), new Set([...wordsIn.values(), ...rest.flatMap((c) => c.at ?? [])]));
  }
  const unbacked = new Set(missing);
  // E-194: a step that sends or changes something also needs a successful tool step that changes something since it opened;
  // one such result backs one step.
  if (evidence.okChanges !== undefined) {
    const changing = claims.filter((c) => isChanging(steps[c.number - 1]!.title, evidence.sendsHeld))
      .map((c) => ({ number: c.number, opened: evidence.changeOpenedAt?.get(steps[c.number - 1]!.title.toLowerCase()) ?? 0 }))
      .sort((a, b) => b.opened - a.opened || a.number - b.number);
    changing.forEach((c, rank) => { if (evidence.okChanges! - c.opened < rank + 1) unbacked.add(c.number); });
  }
  // E-1778: a step that brings something to somebody else needs a result that went out since it opened, not a file written here or a
  // clock read beside it. One message backs one step that names who gets it.
  if (evidence.shown) {
    const went = evidence.shown.flatMap((r, i) => (wentOut(r) ? [i] : []));
    let named = 0;
    for (const c of claims) { // the steps opened latest first
      const to = toSomebody(steps[c.number - 1]!.title, evidence);
      if (to && went.filter((i) => i >= c.opened).length < (to === "named" ? ++named : 1)) unbacked.add(c.number);
    }
  }
  return [...unbacked].sort((a, b) => a - b);
}

/** A title that names an action on someone or something outside the task: the model's own evidence is needed, never the runtime's. */
const ACTION_TITLE = /\b(?:send|email|e-mail|mail|post|text|message|msg|dm|share|upload|publish|book|pay|order|buy|purchase|submit|forward|schedule|deploy|delete|remove|invite|tell|notify|call|ping|contact|reply|respond|report|cancel|charge|refund|transfer|invoice|whatsapp|slack|telegram|zendesk|ticket)\b/i;
/** Action words that are also the name of something written, and actions on his own things with what shows them in a result. */
const WRITTEN = new Set(["report", "invoice", "text", "post", "message", "email", "mail"]);
const IN_CALENDAR = /calendar|schedul|remind|alarm|timer/i;
const OWN_ACTIONS: ReadonlyArray<[string, RegExp]> = [["schedule", IN_CALENDAR], ["remove", /remov|delet|dropp|dedup|clear/i], ["delete", /remov|delet|dropp|dedup|clear/i]];
/** What he is to do then is no action of the step that reminds him: "Set a reminder to call the dentist", "Add the call with the bank to the calendar" (E-1875). */
const LATER: ReadonlyArray<[RegExp, string]> = [
  [/\b(remind(?:ers?)?\b(?:(?!\band\b)[^:]){0,60}?)(?:\s+to\s|:)(?:(?!\sand\s).)*/i, "$1"], [/^(\W*(?:\d+[.)]\s*)?(?:(?:then|and|finally|now|next)\s+)?(?:add|put|enter|insert|save|place)\s)(?:(?!\sand\s).)*?(\b(?:to|in|into|on|onto)\s+(?:\S+\s+){0,2}calendar\b)/i, "$1$2"],
  [/(\bcalendar\s+(?:event|entry|appointment)\b)(?:(?!\sand\s).)*/i, "$1"],
];
/**
 * What a result has to show for IMPEX to close an action step by itself (E-1870): nothing more than that it is about the step where
 * the word only names what was made ("Make the invoice", "Dan's report"; not "Invoice Acme", "... and text him"); the action itself
 * where it is one on his own calendar or files. Undefined for every other action: that needs the model's own evidence.
 */
function actionShown(title: string): ((r: Shown) => boolean) | undefined {
  const setsUp = SETS_UP.test(title), what = setsUp ? LATER.reduce((t, [is, by]) => t.replace(is, by), title) : title;
  const ws = plain(what.replace(/^\W*(?:step\s+)?\d+\s*[.):]\s*/i, "").replace(/\be-mail/gi, "email")).split(" ");
  const names = (w: string, i: number) => WRITTEN.has(w) && (i ? !/^(?:and|then|to|or|also|please|now|next|finally)$/.test(ws[i - 1]!) : /^(?:for|on|about|of)$/.test(ws[1] ?? ""));
  const signs = ws.filter((w, i) => ACTION_TITLE.test(w) && !names(w, i)).map((w) => OWN_ACTIONS.find(([verb]) => verb === w)?.[1]);
  if (setsUp) signs.push(IN_CALENDAR);
  return signs.every(Boolean) ? (r) => signs.every((is) => is!.test(`${r.tool ?? ""} ${r.text} ${textIn(r.input)}`)) : undefined;
}
/** An answer step ("Summarize the findings"): the reply is its result. Narrow on purpose: it must start with an answering verb and name no recipient. */
const PURE_ANSWER = /^\W*(?:\d+[.)]\s*)?(?:summari[sz]e|summary|answer|explain|write[- ]?up|present|conclu(?:de|sion)|give (?:the |a )?(?:answer|summary)|provide (?:the |a )?(?:answer|summary)|final answer)\b/i;
const RECIPIENT = /\b(?:to|via|through|into|for)\s+\S/i;

/**
 * E-330 (ADR-0205): small free models rarely keep plan state, so a finished task ended `incomplete` because a step stayed
 * "in_progress" although its work had run. When the task is over and nothing else contradicts "done" (the caller checks
 * that), the runtime closes the steps its own record backs:
 * - a step that is open (started or, E-421, never advanced), is not an action on someone or something outside the task (ACTION_TITLE: those
 *   need the model's own evidence), carries no requirement of the objective, and has a successful tool result of its own
 *   since it opened (one result backs one step; the latest-opened steps are matched first);
 * - an answer step that starts with an answering verb and names no recipient (PURE_ANSWER): the answer is its result.
 * Never a failed, skipped or superseded step, or one still waiting for an
 * unfinished step.
 */
export function closeFromEvidence(plan: Plan, evidence: PlanEvidence): { plan: Plan; closed: number[] } {
  const answerStep = (s: PlanStep) => OPEN_STATUSES.has(s.status) && !s.req?.length
    && ((PURE_ANSWER.test(s.title) && !ACTION_TITLE.test(s.title) && !RECIPIENT.test(s.title)) || handsOver(s.title, evidence));
  // E-421: a step the model never advanced (still pending) is held to the same bar as one it started: the live budget-sheet job
  // did all its work and left steps 2 and 3 "pending". One result still backs one step, so a plan with more open steps than
  // successful results keeps the surplus open.
  const at = (i: number): Want => ({ number: i + 1, opened: evidence.openedAt.get(plan.steps[i]!.title.toLowerCase()) ?? 0 });
  const latest = (a: Want, b: Want) => b.opened - a.opened || a.number - b.number;
  const worked = plan.steps.flatMap((s, i): Want[] => {
    if (!OPEN_STATUSES.has(s.status) || s.req?.length || answerStep(s) || onlyTheFile(s.title) || toSomebody(s.title, evidence)) return [];
    // Nor does it close a step about a tool whose newest result is a failure (E-1392).
    if (evidence.failing?.size && toolOfStep(s.title, evidence.failing, evidence.doneOtherwise)) return [];
    const setsUp = evidence.shown !== undefined && SETS_UP.test(s.title);
    if (!setsUp && !ACTION_TITLE.test(s.title)) return [at(i)];
    const fits = actionShown(s.title);
    return fits ? [{ ...at(i), ...(setsUp ? {} : { own: true }), fits }] : [];
  }).sort(latest);
  // Backing: the same bar as `unbackedDone`, without its exemption for answer-like titles.
  // A step the model already marked done spent a result of its own (unbackedDone held it to that), so it is not available to back
  // another: [A done, B pending] with one successful result leaves B open (E-128 tests; found when pending steps became closable).
  const shown = resultsOf(evidence), spent = new Set<number>();
  const done = plan.steps.flatMap((s, i): Want[] => {
    if (s.status !== "done") return [];
    const rests = pointedAt(s, at(i).opened, shown, plan.steps) ?? (WORDS_STEP.test(s.title) ? shown.findLastIndex((r) => r.changes && isAbout(s.title, r, plan.steps)) : -1);
    if (rests >= 0) spent.add(rests);
    return rests >= 0 ? [] : [{ ...at(i), ...(isAnswer(s.title, evidence.sendsHeld) || handsOver(s.title, evidence) ? { own: true } : { any: true }) }];
  }).sort(latest);
  const got = deal(plan.steps, shown, spent, [{ who: done, about: true }, { who: done, about: false }, { who: worked, about: true }, { who: worked, about: false }]);
  const backed = new Set(worked.filter((w) => got.has(w.number)).map((w) => w.number - 1));
  const candidates = plan.steps.flatMap((s, i) => (backed.has(i) || answerStep(s) ? [i] : []));
  let steps = plan.steps;
  const closed: number[] = [];
  for (let pass = 0; pass < candidates.length; pass++) { // a step that waited for another may be ready once that one is closed
    let moved = false;
    for (const i of candidates) {
      const s = steps[i]!;
      if (closed.includes(i + 1) || (s.after ?? []).some((t) => !satisfied({ ...plan, steps }, t))) continue;
      const note = backed.has(i) ? "closed by IMPEX from the task's record: a tool result of its own succeeded after it started" : "closed by IMPEX: the answer is this step's result";
      steps = steps.map((x, k) => (k === i ? { ...x, status: "done" as const, note } : x));
      closed.push(i + 1);
      moved = true;
    }
    if (!moved) break;
  }
  return closed.length ? { plan: { ...plan, steps }, closed: closed.sort((a, b) => a - b) } : { plan, closed: [] };
}

/** `record`: what the task has done, for judging the update; "accepted" for a call that was judged when it was made (a restart). */
export function applyPlanUpdate(previous: Plan | undefined, input: unknown, record?: PlanEvidence | "accepted"): PlanUpdate {
  const evidence = record === "accepted" ? undefined : record;
  const parsed = PlanInput.safeParse(planForm(input, previous, record !== undefined, evidence?.sendsHeld));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
    return { ok: false, error: `Invalid input for update_plan: ${issues}. ${PLAN_EXAMPLE}` };
  }
  const goal = parsed.data.goal ?? previous?.goal;
  const approach = parsed.data.approach ?? previous?.approach;
  let given = parsed.data.steps;
  const titles = new Set(given.map((step) => step.title.toLowerCase()));
  if (titles.size !== given.length) return { ok: false, error: "Plan step titles must be unique." };
  const left = (previous?.steps ?? []).filter((step) => !titles.has(step.title.toLowerCase()));
  let joined: string[] = [];
  if (left.length) {
    // Steps sent back without the others, none of them new and none referring to a number: the ones left out stay as they
    // are (E-1293). With a new or renamed step among them it is not clear which old one it means, so the answer names
    // what is missing: "keep every step" alone was sent back unchanged 13 times in one live task.
    const known = new Set(previous!.steps.map((step) => step.title.toLowerCase()));
    const numbered = given.some((s) => s.after || s.replacedBy);
    // Joined into a new step that is still to do: recorded as replaced by it, behind the others so that their numbers stay as sent (E-1609).
    const heir = (old: PlanStep) => (numbered ? -1 : given.findIndex((s) => !known.has(s.title.toLowerCase()) && OPEN_STATUSES.has(s.status) && takesIn(s.title, old)));
    const missing = left.filter((old) => heir(old) < 0);
    if (!missing.length) {
      joined = left.map((old) => old.title);
      given = [...given, ...left.map((old) => ({ title: old.title, status: "superseded" as const, note: "joined with other work into one step", replacedBy: [heir(old) + 1] }))];
    } else if (numbered || given.some((s) => !known.has(s.title.toLowerCase()))) {
      const names = missing.map((s) => `${numberOf(previous!, s.title)}. "${s.title}" (${s.status})`).join("; ");
      return { ok: false, error: `Keep every existing plan step. Missing: ${names}. Send them too, with these exact titles; record a skipped or failed step with its reason. The plan was not changed.` };
    } else given = previous!.steps.map((old) => given.find((s) => s.title.toLowerCase() === old.title.toLowerCase())
      ?? { title: old.title, status: old.status, ...(old.check ? { check: old.check } : {}), ...(old.note ? { note: old.note } : {}), ...(old.replacedBy ? { replacedBy: old.replacedBy.map((t) => numberOf(previous!, t)) } : {}) });
  }
  const before = new Map((previous?.steps ?? []).map((s) => [key(s.title), s]));
  const titleAt = (n: number) => given[n - 1]!.title;
  const steps: PlanStep[] = given.map((s) => {
    const old = before.get(key(s.title));
    const after = s.after ? s.after.map(titleAt) : old?.after; // omitted on a resend: the dependencies stay
    const replacedBy = s.status === "superseded" ? (s.replacedBy ? s.replacedBy.map(titleAt) : old?.replacedBy) : undefined;
    return {
      title: s.title, status: s.status,
      ...(s.check ? { check: s.check } : {}),
      ...(s.note ? { note: s.note } : {}),
      ...(old?.req?.length ? { req: old.req } : {}),
      ...(after?.length ? { after } : {}),
      ...(replacedBy?.length ? { replacedBy } : {}),
    };
  });
  // E-1392: a step about a tool's work is not done while that tool's newest result is a failure. It stays open, and so does what
  // waits for it; the rest of the update counts: a refused update is often sent again unchanged by a small model.
  const was = (s: PlanStep): PlanStepStatus => before.get(key(s.title))?.status ?? "pending";
  const moves = steps.filter((s) => (s.status === "done" || s.status === "in_progress") && was(s) !== s.status);
  const failed = new Map<PlanStep, string>();
  for (const s of moves) {
    const tool = s.status === "done" && evidence?.failing?.size ? toolOfStep(s.title, evidence.failing, evidence.doneOtherwise) : undefined;
    if (tool) failed.set(s, tool);
  }
  const waits = new Set<PlanStep>();
  const kept = (title: string) => [...failed.keys(), ...waits].some((h) => key(h.title) === key(title));
  for (let n = -1; n !== waits.size;) {
    n = waits.size;
    for (const s of moves) if (s.after?.some(kept)) waits.add(s);
  }
  for (const s of new Set([...failed.keys(), ...waits])) {
    s.status = waits.has(s) ? was(s) : "in_progress";
    const note = before.get(key(s.title))?.note;
    if (note) s.note = note;
    else delete s.note;
  }
  const draft: Plan = { steps };
  const numbers = (list: Iterable<PlanStep>) => [...list].map((s) => numberOf(draft, s.title)).sort((a, b) => a - b).join(", ");
  const held = [...failed].filter(([s]) => !waits.has(s)).map(([s, tool]) => `Step ${numbers([s])} stays in progress: the newest result of ${tool} is a failure (${evidence!.failing!.get(tool)}). Settle that first, or mark the step failed or skipped with the reason.`);
  if (waits.size) held.push(`${waits.size > 1 ? "Steps" : "Step"} ${numbers(waits)} ${waits.size > 1 ? "stay open: they wait" : "stays open: it waits"} for step ${numbers([...failed.keys()].filter((s) => !waits.has(s)))}.`);
  const bare = steps.findIndex((s) => s.status === "superseded" && !s.replacedBy?.length);
  if (bare >= 0) return { ok: false, error: `Invalid input for update_plan: steps.${bare}.replacedBy: a superseded step needs replacedBy: the numbers of the steps that replace it` };
  const n = (s: PlanStep) => numberOf(draft, s.title);
  // State transitions the model may not make (ADR-0125).
  for (const s of steps) {
    const was = before.get(key(s.title))?.status;
    const oldBy = before.get(key(s.title))?.replacedBy;
    if (was === "superseded" && s.status === "superseded" && (s.replacedBy ?? []).map(key).join("|") !== (oldBy ?? []).map(key).join("|")) {
      return { ok: false, error: `Step ${n(s)} is already superseded; what replaces it cannot change. Add a new step for new work. The plan was not changed.` };
    }
    if (was === "superseded" && s.status !== "superseded") return { ok: false, error: `Step ${n(s)} was superseded; it stays superseded. Add a new step for new work. The plan was not changed.` };
    if (was === "done" && (s.status === "skipped" || s.status === "superseded")) {
      return { ok: false, error: `Step ${n(s)} is done: finished work is kept, not ${s.status}. The plan was not changed.` };
    }
  }
  const depCycle = findCycle(draft, (s) => s.after ?? []);
  if (depCycle) return { ok: false, error: `Steps ${depCycle.join(", ")} wait for each other in a circle (after). Remove one of the dependencies. The plan was not changed.` };
  const byCycle = findCycle(draft, (s) => s.replacedBy ?? []);
  if (byCycle) return { ok: false, error: `Steps ${byCycle.join(", ")} replace each other in a circle (replacedBy). The plan was not changed.` };
  // A replan: the replacements must still be open, must not be superseded, and take over the requirement.
  const lines: string[] = [];
  for (const s of steps) {
    if (s.status !== "superseded" || before.get(key(s.title))?.status === "superseded") continue;
    for (const t of s.replacedBy ?? []) {
      const r = steps.find((x) => key(x.title) === key(t))!;
      const wasDone = before.get(key(t))?.status === "done";
      if (r.status === "superseded" || r.status === "done" || wasDone) {
        return { ok: false, error: `Step ${n(r)} cannot replace step ${n(s)}: a replacement must be a step still to do (pending or in_progress), so its own result shows the work was done. The plan was not changed.` };
      }
      if (s.req?.length) {
        if (r.req?.length && r.req.join() !== s.req.join()) {
          return { ok: false, error: `Step ${n(r)} already does another requirement of the request; give step ${n(s)} its own replacement step. The plan was not changed.` };
        }
        r.req = [...s.req];
      }
    }
    lines.push(`step ${n(s)} superseded by ${s.replacedBy!.map((t) => numberOf(draft, t)).join(", ")}: ${s.note ?? ""}`.slice(0, 200));
  }
  // The scheduler's rule: nothing starts or finishes before what it waits for.
  for (const s of steps) {
    if (s.status !== "in_progress" && s.status !== "done") continue;
    const was = before.get(key(s.title))?.status;
    if (was === s.status) continue;
    const waiting = (s.after ?? []).filter((t) => !satisfied(draft, t));
    if (waiting.length) {
      return { ok: false, error: `Step ${n(s)} cannot be ${s.status === "done" ? "done" : "started"} yet: it waits for step ${waiting.map((t) => numberOf(draft, t)).join(", ")}, which ${waiting.length === 1 ? "is" : "are"} not done. Do that first, or mark this step blocked with failed and the reason. The plan was not changed.` };
    }
  }
  if (evidence) {
    const unbacked = unbackedDone(steps, previous, evidence);
    if (unbacked.length) {
      return {
        ok: false,
        error: `Step ${unbacked.join(", ")} cannot be marked done: no successful tool result of its own since ${unbacked.length === 1 ? "it" : "they"} started shows it happened (one tool result backs one step; a step that sends, posts or changes something needs a tool that does that, a read does not count, and a file written here has reached nobody else). ` +
          "Do it with a tool first and mark it done with what the result showed, or mark it skipped or failed with the reason. " +
          "If one call did several steps, say in the note of each what its result shows for that step, in the result's own words. The plan was not changed.",
      };
    }
  }
  const added = steps.filter((s) => !before.has(key(s.title)));
  if (previous && added.length) lines.unshift(`added ${added.map((s) => numberOf(draft, s.title)).join(", ")}`);
  // Versions count shape changes only; a status change is progress, not a new plan.
  const version = (previous?.version ?? 1) + (lines.length ? 1 : 0);
  const changes = lines.length ? [...(previous?.changes ?? []), `v${version}: ${lines.join("; ")}`].slice(-20) : previous?.changes;
  const plan: Plan = {
    ...(goal ? { goal } : {}), ...(approach ? { approach } : {}), steps,
    ...(previous?.requirements?.length ? { requirements: previous.requirements } : {}),
    ...(lines.length || previous?.version !== undefined ? { version } : {}),
    ...(changes?.length ? { changes } : {}),
  };
  const done = steps.filter((s) => s.status === "done").length;
  const finished = steps.every((s) => !OPEN_STATUSES.has(s.status));
  const text = `Plan updated (${done}/${steps.length} done).\n${renderPlan(plan)}${held.length ? `\n${held.join("\n")}` : ""}${finished ? "\nAll steps are finished; give your final answer." : ""}`;
  return { ok: true, plan, text, ...(joined.length ? { joined } : {}) };
}
