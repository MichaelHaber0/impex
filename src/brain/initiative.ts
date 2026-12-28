// Restraint for work IMPEX gives itself (ADR-0086). Michael, 2026-12-01: "IMPEX gives itself unnecessary things
// like reminders and tasks; give it common sense." The cause: at autonomy `auto` and `full` nothing asks, and
// asking was the only thing between the model and schedule_task / start_goal / list_add. So the model set up
// reminders, recurring tasks and background goals nobody asked for.
//
// The rule here is code, not prompt text:
// - A reminder, task, goal or list item Michael asked for (his own recent words say so) is created as before.
// - One he did not ask for is IMPEX's own idea: it is not created. IMPEX may suggest it in its reply, and his yes
//   is then him asking. (IMPEX_INITIATIVE=ask puts the question to him instead, at every autonomy level.)
// - A run nobody is watching (a scheduled job, a background goal session) cannot create new ones at all.
// - Where its own ideas are allowed (ask, allow): at most a few a day, each written down with its reason and told.
import { withoutSteer } from "./steer.ts";
import { rejectsAnswer } from "../shared/common-sense.ts";
import { WHEN_LANDS } from "../shared/folder-words.ts";
import { says } from "../shared/typos.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { ownWords } from "../shared/bare-words.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { DAY_OF_YEAR, DAY_WORDS, TOUCH_WORDS } from "../shared/people-words.ts";
import { quotedFrom } from "../shared/quoted.ts";
import { z } from "zod";
import { openByWord, type FullAccessTask } from "../override/gate.ts";
import type { Tool } from "../tools/registry.ts";

export type InitiativeKind = "schedule" | "goal" | "list" | "people";
/**
 * IMPEX_INITIATIVE. never (default): refused, and the model is told to suggest it in its reply; Michael's "yes" to
 * that suggestion is then him asking (he said the same day: "no asking me"). ask: he is asked first, at every
 * autonomy level. allow: created, counted and told.
 */
export type InitiativeMode = "ask" | "never" | "allow";

export interface TaskOrigin {
  /** What Michael wrote: this message and the few before it in the conversation. */
  said: string[];
  /** What IMPEX last wrote before his newest message (E-2210): "no" refuses a mail only when that did not ask about something else. */
  answered?: string;
  /** The same for the message before it, `said[1]`: "no" to "Should I cc Rita?" took nothing back, so "1850" after it does not wait. */
  answeredBefore?: string;
  /** His last messages before this one, the newest first: what he held back in them stays held until he lets it go. What he allowed is read from `said` alone. */
  earlier?: ReadonlyArray<{ text: string; answered?: string }>;
  /** Everything he wrote in this conversation (E-1414): which facts are his. What he allowed is read from `said` alone. */
  everWrote?: () => string[];
  /** The request as he wrote it himself (E-1298): this message, what he added since and the task it goes on with; never IMPEX's own offer, notes or evidence. */
  request?: () => string[];
  /** Set when no message from Michael started this run: what did ("a scheduled task", "a background goal"). */
  unattended?: string;
  /** The request of an unattended run (a scheduled task's or goal's objective, written when he asked for it). */
  objective?: string;
  /** The mission (goal id) or scheduled task (job id) this run works for: what a standing authorization is matched to (ADR-0244). */
  mission?: string;
  job?: string;
  /** He said his safeword (ADR-0404): set by the code that heard it, for a task he started himself. */
  fullAccess?: FullAccessTask;
  /** That scheduled task has another turn soon: this run gets little room and leaves a share of each model's day (E-2155). */
  often?: "soon" | "today";
  /** An earlier run of it broke off in the middle, its share used up: this one begins only with room to finish (E-2160). */
  roomFirst?: true;
  /** What Michael wrote in this very task, also while it ran: never an older message or an offer of IMPEX's (ADR-0402). */
  wrote?: string[];
  /** What this task sends is only written on a list he is shown, or is on the list he let go (ADR-0438): "don't send it yet" is about before that. */
  listed?: true;
  /** This task gets free models only, and so does what it hands on. */
  freeOnly?: true;
}

const store = new AsyncLocalStorage<TaskOrigin>();
export const runWithOrigin = <T>(origin: TaskOrigin, fn: () => T): T => store.run(origin, fn);
export const currentTaskOrigin = (): TaskOrigin | undefined => store.getStore();
/** He has said his safeword for the task that is running now (ADR-0404); the no-guardrails setting alone does not count (ADR-0478). */
export const fullAccessOpen = (): boolean => openByWord(currentTaskOrigin()?.fullAccess);

/** The words of his own request for the task that runs now, for a check that lets only those leave; "" when nobody knows them. */
export const requestWords = (): string => (currentTaskOrigin()?.request?.() ?? []).map(ownWords).join("\n");

const ASKS: Record<Exclude<InitiativeKind, "people">, RegExp> = {
  schedule: /\b(remind\w*|schedul\w*|every (?:day|morning|evening|night|week|weekday|month|hour|minute|other|few|\d+|mon|tue|wed|thu|fri|sat|sun)\w*|each (?:day|morning|evening|week|month|hour)|daily|nightly|weekly|hourly|monthly|recurring|wake me|alarm|timer|(?:tell|text|message|email|notify|alert|ping|warn) me (?:when|if|once|as soon as|every)|let me know (?:when|if|once|as soon as)|as soon as|when(?:ever)? .{0,80}\b(?:changes?|drops?|arrives?|posts?|replies|answers|is (?:back|up|down|available|out|released|ready))|watch (?:for|the|this|that|my|out)|monitor\w*|keep (?:an eye|checking|track|watching)|track (?:the|this|that|my)|follow up|check (?:back|again|every|on)|briefing|brief (?:me|us) .{0,40}\bbefore|(?:before|ahead of) (?:each|every|all|any of my) .{0,30}\b(?:meeting|call|appointment|event)s?|digest|automat\w*|cron)\b/i,
  goal: /\b(goals?|background|keep (?:working|going|at it|on it)|work on (?:this|it|that)|while i(?:'| a)?m (?:away|asleep|gone|out|sleeping|at work)|while (?:my |the )?(?:pc|computer|laptop) is (?:off|asleep|closed)|overnight|until (?:it(?:'| i)?s )?(?:done|finished|complete)|don'?t stop|do not stop|long[- ]term|by yourself|on your own|autonomous\w*|take (?:your|as much) time|over the next|project|build (?:me |us )?(?:a|an|the|my)|research (?:everything|all|deeply|thoroughly)|deep (?:research|dive))\b/i,
  // B-32: no everyday words such as "get", "need", "note" or "task" on their own.
  list: /\b(add|put .{0,60}\bon|lists?|to-?dos?|grocer\w*|shopping|buy|pick up|remember (?:to|that)|make a note|note (?:that|down|this|it)|jot|write (?:that|this|it) down|don'?t forget)\b/i,
};
/** "Dana's birthday is March 9" is told to be kept, as a note is (ADR-0433). */
const PEOPLE = (text: string): boolean => says(text, DAY_WORDS) || says(text, TOUCH_WORDS) || ((says(text, ASKS.list) || says(text, /\b(?:remember|save|keep|track|note)\b/i)) && says(text, DAY_OF_YEAR)); // "add milk" asks for neither
/**
 * A time on its own ("tomorrow", "at 7", "in 20 minutes") asks for a reminder only in an instruction ("call mom
 * tomorrow at 5", "in 20 minutes check the oven"), not in a question ("what is the weather like tomorrow?"). B-32.
 */
const WHEN = /\b(tomorrow|tonight|later (?:today|tonight|this)|in (?:a|an|one|two|three|four|five|ten|fifteen|twenty|thirty|half an?|\d+) ?(?:sec|min|hour|hr|day|week)\w*|at \d{1,2}(?::\d\d)? ?(?:am|pm|o'?clock)?|on (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
const QUESTION = /\?\s*$|^\s*(?:what|when|where|who|why|how|which|is|are|was|were|will|would|could|can|do|does|did|should)\b/i;
export const YES = /^\s*(?:y|yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead|go for it|sounds good|that works|correct|right|exactly|absolutely|definitely)\b.{0,40}$/i;

/** Whether Michael's own words ask for this kind of thing. Read by plain code, so a model cannot talk its way past it. */
export function askedFor(kind: InitiativeKind, said: readonly string[]): boolean {
  if (kind === "people") return said.some(PEOPLE);
  return said.some((text) => says(text, ASKS[kind]) || (kind === "schedule" && (says(text, WHEN_LANDS) || (says(text, WHEN) && !QUESTION.test(text)))));
}

const NOUN: Record<InitiativeKind, string> = { people: "a yearly day or a keep-in-touch reminder", schedule: "a reminder or scheduled task", goal: "a background goal", list: "a list item" };

/** Whose idea a creation is, in the task that is running now. No task at all (Michael's own panel, a script): his. */
export function whoseIdea(kind: InitiativeKind): { by: "michael" } | { by: "impex"; unattended?: string } {
  const origin = currentTaskOrigin();
  if (!origin) return { by: "michael" };
  if (origin.unattended) return { by: "impex", unattended: origin.unattended };
  return askedFor(kind, origin.said) ? { by: "michael" } : { by: "impex" };
}

/**
 * What to put in a task's origin: Michael's message, the one IMPEX's follow-up question answered, and IMPEX's last offer when
 * he just said yes. `repliedTo`: the IMPEX message he replied to inline: that is the offer he answers, not the last one.
 */
export function saidIn(text: string, history: ReadonlyArray<{ role: string; text: string; internal?: boolean; untrusted?: boolean }>, repliedTo?: string): string[] {
  const his = withoutSteer(text);
  const said = [his];
  const earlier = history.filter((m) => !m.internal && !(m.role === "user" && m.untrusted) && m.text.trim()); // a handed-over job is not his message (ADR-0377)
  const offer = repliedTo === undefined ? earlier.findLast((m) => m.role === "assistant")
    : earlier.findLast((m) => m.role === "assistant" && quotedFrom(repliedTo, m.text)) ?? { role: "assistant", text: repliedTo };
  // An answer to IMPEX's follow-up question ("Remind you of what?", "At what time?") continues the request before it,
  // so that one message counts too. Older ones do not: a reminder asked for three messages ago licensed a different
  // one now (B-32).
  // So does a correction: "no i said 5 pm" is still about the reminder he asked for (ADR-0379).
  if (offer && (/\?\s*$/.test(offer.text.trim()) || rejectsAnswer(text))) {
    const before = earlier.slice(0, Math.max(0, earlier.lastIndexOf(offer))).findLast((m) => m.role === "user");
    if (before) said.push(withoutSteer(before.text));
  }
  // "yes" to "Want me to remind you tomorrow?" is asking for the reminder.
  if (offer && YES.test(his)) said.push(offer.text.slice(-600));
  return said;
}

export interface OwnIdea { at: string; kind: InitiativeKind; what: string; why: string }

export interface InitiativeLedger {
  /** IMPEX's own ideas carried out today. */
  today(): OwnIdea[];
  all(): OwnIdea[];
  add(idea: Omit<OwnIdea, "at">): void;
}

/** data/initiative.json: what IMPEX set up on its own and why. The last 200 are kept. */
export function createInitiativeLedger(file: string, now: () => number = Date.now): InitiativeLedger {
  const load = (): OwnIdea[] => {
    try {
      const items = (JSON.parse(fs.readFileSync(file, "utf8")) as { items?: unknown }).items;
      return Array.isArray(items) ? items.filter((i): i is OwnIdea => Boolean(i) && typeof i.at === "string" && typeof i.what === "string") : [];
    } catch {
      return [];
    }
  };
  const day = (t: number) => new Date(t).toDateString();
  return {
    all: load,
    today: () => load().filter((i) => day(Date.parse(i.at)) === day(now())),
    add(idea) {
      const items = [...load(), { ...idea, at: new Date(now()).toISOString() }].slice(-200);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify({ items }, null, 1), "utf8");
        renameRetry(`${file}.tmp`, file);
      } catch {
        // the record is for Michael's eyes; failing to write it never undoes what was created
      }
    },
  };
}

export interface RestraintOptions<I> {
  kind: InitiativeKind;
  /** Calls that set nothing up (they show, change or end what is there) are not held back. */
  sets?: (input: I) => boolean;
  /** A short line saying what this call would create. */
  describe: (input: I) => string;
  ledger: InitiativeLedger;
  mode?: () => InitiativeMode;
  /** How many of its own ideas IMPEX may carry out in a day (default 3). */
  maxPerDay?: number;
  /** Told once something was created on IMPEX's own idea. */
  onOwnIdea?: (idea: OwnIdea) => void;
}

const REASON = z.string().min(3).max(300).optional().describe("Why this is being set up: Michael's own words that ask for it. Required when he did not ask in this conversation; he is then shown this reason and asked first.");

/**
 * The tool, held to the rule above. It gains an optional `reason` input (taken off again before the tool runs, so
 * the tool's own schema is unchanged) and a `mustAsk` the governor obeys at every autonomy level.
 */
export function restrained<I extends Record<string, unknown>>(tool: Tool<I>, o: RestraintOptions<I>): Tool<I & { reason?: string }> {
  const mode = o.mode ?? (() => "never" as const);
  const max = o.maxPerDay ?? 3;
  const input = (tool.input as unknown as z.ZodObject).extend({ reason: REASON }) as unknown as z.ZodType<I & { reason?: string }>;
  const strip = (given: I & { reason?: string }): { rest: I; reason: string } => {
    const { reason, ...rest } = given;
    return { rest: rest as unknown as I, reason: (reason ?? "").trim() };
  };
  return {
    ...tool,
    input,
    ...(tool.riskFor ? { riskFor: (given) => tool.riskFor!(strip(given).rest) } : {}),
    ...(tool.askWhenTainted ? { askWhenTainted: (given, ctx) => tool.askWhenTainted!(strip(given).rest, ctx) } : {}),
    ...(tool.untrustedFor ? { untrustedFor: (given) => tool.untrustedFor!(strip(given).rest) } : {}),
    mustAsk(given) {
      if (o.sets && !o.sets(given)) return undefined;
      const who = whoseIdea(o.kind);
      if (who.by === "michael" || who.unattended || mode() !== "ask") return undefined; // refused or allowed in run()
      const { rest, reason } = strip(given);
      return `Michael did not ask for ${NOUN[o.kind]} in this conversation. IMPEX wants to set one up on its own: ${o.describe(rest).slice(0, 200)}. Its reason: ${reason || "none given"}.`;
    },
    async run(given, ctx) {
      const { rest, reason } = strip(given);
      if (o.sets && !o.sets(rest)) return tool.run(rest, ctx);
      const who = whoseIdea(o.kind);
      if (who.by === "michael") return tool.run(rest, ctx);
      const what = o.describe(rest).slice(0, 200);
      if (who.unattended && mode() !== "allow") {
        throw new Error(`Not created. This run was started by ${who.unattended}, not by a message from Michael, so it may not set up ${NOUN[o.kind]} of its own. If one would really help him, say so in your reply and he can ask for it.`);
      }
      if (mode() === "never") {
        throw new Error(`Not created. Michael did not ask for ${NOUN[o.kind]}, and IMPEX does not set them up on its own. Suggest it in your reply instead; create it only after he says yes.`);
      }
      if (!reason) throw new Error(`Not created. Michael did not ask for ${NOUN[o.kind]} in this conversation. If it is truly needed, call again with reason (what in his words calls for it); he is asked first. Otherwise leave it out and just answer him.`);
      const done = o.ledger.today();
      if (done.length >= max) {
        throw new Error(`Not created. IMPEX has already set up ${done.length} things on its own today (the limit is ${max}). Suggest this one in your reply; Michael can ask for it.`);
      }
      const out = await tool.run(rest, ctx);
      const idea: OwnIdea = { at: new Date(ctx.now()).toISOString(), kind: o.kind, what, why: reason };
      o.ledger.add({ kind: o.kind, what, why: reason });
      try { o.onOwnIdea?.(idea); } catch { /* telling Michael never fails the tool */ }
      const note = " (Set up on IMPEX's own idea, not asked for by Michael: tell him so plainly in your reply, with the reason.)";
      return typeof out === "string" ? out + note : { ...out, text: out.text + note };
    },
  };
}

/** Words that carry the meaning of a reminder or task, for telling near-identical ones apart. */
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/^remind michael:\s*/i, "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|for|that|this|with|his|him|you|your|michael|please|about|from|into|have|will)$/.test(w)));
}

/** Two texts that say nearly the same thing (four fifths of their words in common). */
export function nearlySame(a: string, b: string): boolean {
  const x = words(a), y = words(b);
  if (x.size === 0 || y.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both) >= 0.8;
}
