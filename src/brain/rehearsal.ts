// A rehearsal (ADR-0438): he sees every change and every message first, and nothing is done. Reading runs as always; every other call is
// written down instead of carried out. "Go ahead" then runs exactly that list, without a model, through the same loop as any task: his
// rules, the questions he is asked and the records are the usual ones.
import { ownWords } from "../shared/bare-words.ts";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Router } from "../models/router.ts";
import type { ChatMessage, ModelResponse } from "../models/types.ts";
import { jsonFile } from "../shared/json-store.ts";
import { questionOf, toYou } from "../shared/approval.ts";
import type { Risk, Tool, ToolRegistry, ToolResult } from "../tools/registry.ts";
import type { ApprovalRequest, StepRecord } from "./agent.ts";
import { actionsOf } from "../directives/store.ts";
import { DELEGATE_TOOL_NAME, TEAM_TOOL_NAME } from "./delegate.ts";
import { ULTRACODE_TOOL_NAME } from "./ultracode.ts";

const LASTS = 24 * 3_600_000, MOST_STEPS = 60, READ = 4_000;

/** One call he was shown. `files`: what stood there then, so that a file changed since is left alone. */
export interface Planned {
  n: number; tool: string; input: unknown; risk: Risk; says: string; details: string; files: Record<string, string>;
  /** The loop would have put it to him: he hears so in the list, and only then. */
  asks?: true;
  done?: true;
  /** It was running when he stopped the go-ahead: it may have gone through, so it does not run again. */
  unsure?: true;
}
export interface Rehearsed {
  id: string; session: string; at: number;
  /** What he asked for, in his words: what the steps are held to when they run. */
  said: string;
  /** Outside text was read for it: the steps run as in a task that read it. */
  outside?: true;
  private?: true;
  /** The answer that showed it. "Go ahead" is about it only while that is the last thing IMPEX said. */
  shown: string;
  /** What the model wrote below the list asks him something: a plain "yes" answers that. */
  asks?: true;
  steps: Planned[];
}
const shape = z.looseObject({ id: z.string(), session: z.string(), at: z.number(), said: z.string(), shown: z.string(), steps: z.array(z.looseObject({ n: z.number(), tool: z.string(), risk: z.enum(["read_only", "reversible", "consequential"]), says: z.string(), details: z.string(), files: z.record(z.string(), z.string()) })) });

// ---- His words ----

const A_RUN = String.raw`(?:just |only )?(?:an? |the |another |any |one )?(?:dry[- ]?runs?|rehearsals?)\b`, DONT = "(?:do\\s?n['’]?t|do not|no need|never)";
/** He wants none. That is his own wish: "you didn't do a dry run" says that he misses one. */
const NOT_ONE = new RegExp(String.raw`\b(?:no|not|skip|without|stop|never mind|forget|${DONT} (?:do|run|make|start|need|want|like|ask for|bother with|for)|${DONT} (?:(?:need|want|have) )?(?:(?:you|us|me) )?to (?:do|run|make|start)|(?:did\s?n['’]?t|did not|never|nobody|no one) (?:need|want|like|ask for|needed|wanted|asked for)) ${A_RUN}`, "i"), NOT_ONES = new RegExp(NOT_ONE.source, "gi");
/** A no to that no: "don't send it without a dry run", "nothing goes out without one of those", "don't skip the rehearsal". */
const INSISTS = new RegExp(String.raw`\b(?:\w{2,6}n['’]t|dont|cant|wont|cannot|not|never|nothing|nobody|no one|none|no (?!problem|need|worr|way|thanks|matter)\w+)(?! (?:wait|worry|bother|ask|hesitate|mind|care|need)\b)(?:(?!\b(?:just|but|instead|then)\b)[^.!?;\n]){1,200}?\bwithout ${A_RUN}|\b(?:do\s?n['’]?t|do not|never|not) (?:skip|forget|leave out|drop) ${A_RUN}`, "i");
// A rehearsal is also something in a theatre or before a wedding: the word counts where nothing follows that makes it one.
const LEAD = String.raw`^\W*(?:(?:please|can you|could you|do|run|make|give me|start with|first) )*(?:an? |the )?`, SHOWN = String.raw`(?=\s*(?:$|[:.,;!]|(?:please|first|only|now|mode|of (?:it|this|that|what|everything))\b))`;
const NO_DATE = String.raw`(?! ?(?:is|was|went|has|had|at \d|on (?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|yesterday|last|next|starts?|complete[ds]?|failed|passed|means?|flag|option|button|output|logs?)\b)`;
const IT = "(?:it|that|this|them)", ACTS = "(?:do|change|send|delete|touch|move|run|execute|make|save|write|start)";
const ASKS = new RegExp([
  String.raw`${LEAD}dry[- ]?run\b(?! ?(?:is|was|went|has|had|at|on (?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|today|tonight|yesterday|next|starts?|complete[ds]?|failed|passed|flag|option|button|output|logs?)\b)|${LEAD}rehearsal\b${SHOWN}`,
  String.raw`\b(?:as an?|in|do an?|do the|do|make it an?|only an?|just an?) dry[- ]?run\b(?! (?:flag|option|button|output|logs?)\b)|\b(?:as|do|make it|only|just) a rehearsal\b${SHOWN}|\bdry[- ]?run (?:it|this|that|first|only|mode)\b|\brehearsal mode\b`,
  // Any "a dry run" of his is one, unless he asks what that is or speaks of an appointment: shown once too often costs a "go ahead", the other way round it is done unseen.
  String.raw`(?<!\b(?:what(?:['’]?s| is| are| does)|means?|explain|define|about|called|remind me (?:of|to do)) )\b(?:an?|another|one) dry[- ]?run\b${NO_DATE}|(?:^|[.!?:;\n]\s*)dry[- ]?run(?=\s*(?:$|[.!:;\n]))|\b(?:only after|start(?:ing)? with|skipped|forgot|missed) the dry[- ]?run\b|\b(?:want|like|need|only after|starting with) a rehearsal\b${SHOWN}`,
  String.raw`\brehearse (?:it|this|that)(?: first)?\W*(?:$|[:.,;])|^\W*(?:please )?rehearse\s*:`,
  String.raw`\b(?:show|tell|list(?: for)?) me (?:exactly |first |a list of )*(?:what|everything|which \w+|all (?:the )?(?:changes|steps|messages)|the (?:changes|steps|messages))(?: that)? (?:you(?:['’]d| would| will|['’]re going to| are going to| plan to| want to)|it would)\b(?!(?: \w+)? if (?:you were|i)\b)`,
  String.raw`\bwithout (?:actually |really )?(?:chang|do|send|delet|touch|mov|runn|execut|mak|sav|writ)\w*(?: or \w+)? (?:anything|any (?:changes?|files?|messages?|of it))(?: (?:yet|for now))`,
  String.raw`\b(?:before|until) you (?:actually )?(?:change|do|send|delete|touch|move|run) (?:anything|any of it|it),? (?:please )?(?:show|tell|list|let me see)\b`,
  String.raw`\bpreview (?:the |all |every |your )*(?:changes?|steps?|messages?)\b[^.!?\n]{0,30}\b(?:first|before)\b`,
  String.raw`\bshow me (?:the |your )?(?:plan|list|steps|changes|everything)\b[^.!?\n]{0,30} before you (?:actually )?${ACTS}\b`,
].join("|"), "i");
/**
 * "Let me see it first", "show me first": of a mail, a text or a picture that is the thing itself. He gets it as always, and a mail waits for his word
 * (src/playbooks/gate.ts). Where something that is there changes or goes, he means what would be done.
 */
const LOOK = new RegExp([
  String.raw`\bshow me (?:the draft|${IT})\b[^.!?\n]{0,30} before you (?:actually )?${ACTS}\b`,
  String.raw`\blet me (?:see|check|read|review|look at) (?:${IT}|everything)\b[^.!?\n]{0,20}\b(?:first|before you)\b`,
  String.raw`(?:^|[.,;:!?]\s*|\b(?:but|and|then|please) )show me first(?=\s*(?:$|[.,;:!]|(?:and|what|before|please)\b))`,
].join("|"), "i"), CHANGES_IT = /\b(?:delete|remove|clean|clear|empty|erase|trash|archive|move|rename|sort|organi[sz]e|tidy|merge|change|edit|update|replace|overwrite|convert|cancel|unsubscribe|install|uninstall|pay|buy|transfer|reset)\b/i;
/** "Don't send anything yet" alone is a hold on an order, and "tell Jane don't send anything until Monday" is Jane's. With "just show me" it asks for this. */
const HOLD = new RegExp(String.raw`(?:^|[.!?,;:\n]\s*|\b(?:but|and|please|just) )(?:do\s?n['’]?t|do not) (?:(?:actually |really )?${ACTS}(?: or \w+)? (?:anything|any (?:changes?|files?|messages?|of it))(?: (?:yet|for now))|(?:actually |really )${ACTS} (?:${IT}|anything)\b|(?:do|change|delete|touch|move|run|execute) ${IT} (?:yet|for now)\b)`, "i");
const SHOWS = /\b(?:show|list|plan|outline|preview|walk) (?:me|it|that|this|them|what|the|your|out)\b|\b(?:tell me what|let me see)\b/i;
/** Words he dictates or quotes are not his order. */
const QUOTED = /"[^"\n]{0,600}"|“[^”\n]{0,600}”/g;
/** He wants to see it first. */
export const asksToRehearse = (text: string): boolean => {
  const t = ownWords(text.slice(0, 2_000)).replace(QUOTED, "\"\"");
  if (INSISTS.test(t)) return true;
  const rest = t.replace(NOT_ONES, " ");
  return ASKS.test(rest) || (LOOK.test(rest) && CHANGES_IT.test(rest)) || (HOLD.test(rest) && SHOWS.test(rest));
};

const EVERY = "(?:it|that|them|this|everything|all(?: of (?:it|them|that))?)", LAST = String.raw`(?: (?:now|please|for real|then|thanks|thank you|impex))*\W*$`;
const GO = new RegExp(String.raw`^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|yup|sure|great|perfect|good|looks good|all good|fine|alright|please|now)\W+){0,3}(?:please )?(?:go(?: ahead)?(?: and do ${EVERY})?(?: for it| on(?: with (?:it|the rest))?| with ${EVERY})?|(?:let['’]?s )?do (?:${EVERY}(?: all)?|the rest)|let['’]?s go|run (?:${EVERY}|the plan|the rest)|execute(?: (?:it|them|the plan))?|make it (?:so|happen)|proceed|carry (?:it|them) out|for real|approved?|confirm(?:ed)?|to all|all of (?:it|them)|everything)${LAST}`, "i");
/** A plain yes, right after the list. */
const YES = new RegExp(String.raw`^\W*(?:ok(?:ay)?|yes|yep|yeah|yup|sure|of course|absolutely)(?:\W+(?:ok(?:ay)?|yes|sure|of course))?${LAST}`, "i");
const ONE = String.raw`(?:(?:number|step|no\.?|#)s?\s*)?\d{1,2}(?:\s*(?:-|–|to|through)\s*#?\s*\d{1,2})?`, SOME = String.raw`(${ONE}(?:\s*(?:,|and|&|or|\+)\s*(?:and\s+)?${ONE})*)`;
const PART = new RegExp(String.raw`^(.*?)[,;.]?\s*\b(but (?:skip|leave out|not|without)|except(?: for)?|skip|without|only|just)\s+${SOME}\W*$`, "i");
const NUMBERS = new RegExp(String.raw`^\W*(?:(?:ok(?:ay)?|yes|please)\W+)*(?:only |just )?(?:do|run|go ahead with|go with) (?:only |just )?${SOME}(?: only)?\W*$`, "i");
/** "Go ahead", "go ahead but skip 2", "do only 1 and 3", "do 1-3": which steps he wants. Undefined: he said something else. `asked`: the list ended with a question of its own, which a plain "yes" answers. */
export function goesAhead(text: string, asked = false, last = Infinity): ((n: number) => boolean) | undefined {
  const t = text.trim(); if (t.length > 120 || t.includes("?")) return undefined;
  const nums = (s: string) => { const out = new Set<number>(); for (const m of s.matchAll(/(\d+)(?:\s*(?:-|–|to|through)\s*#?\s*(\d+))?/gi)) { const a = Number(m[1]), b = Number(m[2] ?? m[1]); for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.add(n); } return out; };
  const only = NUMBERS.exec(t);
  if (only) { const s = nums(only[1]!); return (n) => s.has(n); }
  if (GO.test(t) || (!asked && YES.test(t))) return () => true;
  const part = PART.exec(t);
  if (!part || !(GO.test(part[1]!) || (!part[1]!.trim() && /^(?:only|just)$/i.test(part[2]!)))) return undefined;
  const s = nums(part[3]!), these = /^(?:only|just)$/i.test(part[2]!);
  if (!these && [...s].some((n) => n < 1 || n > last)) return undefined; // "skip 5" of three: he means another one, so the list is shown again
  return (n) => s.has(n) === these;
}

const SEND_IT = new RegExp(String.raw`^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|yup|sure|great|perfect|good|looks good|all good|fine|alright|please|now|go ahead and|just)\W+){0,3}(?:send|mail|e-?mail|text|post|publish|forward)(?: ${EVERY}| the (?:e-?mails?|messages?|texts?|posts?))?(?: off| out)?${LAST}`, "i");
/** "Send it": a go-ahead too, where all that is left on the list is mail and messages. */
export const sendsIt = (text: string, steps: readonly Planned[]): boolean => SEND_IT.test(text) && steps.filter((s) => !s.done).every((s) => { const acts = actionsOf(s); return acts.has("email") || acts.has("bulk_email") || acts.has("messages") || acts.has("posting"); });

const CLOSES = /^\W*(?:thanks|thank you|thx|never ?mind|cancel|forget it|no(?:pe)?|no,? thank(?:s| you))\W*$/i;
const OWN_MATTER = /^\W*(?:(?:hey|hi|ok(?:ay)?|and|also|now|then|so|please|oh|impex|by the way|btw|can you|could you)\W+){0,4}(?:(?:remind|wake) me\b|set (?:an?|my|the) (?:[\w-]+ ){0,3}(?:alarm|timer|reminder)s?\b|play\b|what(?:['’]?s| is| are| was| were| time| day| did| do| does)\b|who\b|whose\b|when(?:['’]?s| is| are| was| did| does| do)\b|where\b|how (?:many|much|old|far|long|tall|big|is|are|was|do|does|did|can)\b|why (?:is|are|was|were|do|does|did)\b)/i;
const AT_THE_LIST = /\b(?:it|its|that|those|these|them|they|both|rest|first|second|third|last|next one|others?|ones?|same|steps?|numbers?|list|plan|instead|rather|too|as well|but|except|without|skip|only|just|not|don['’]?t|files?|e-?mails?|messages?|subject|attachments?)\b|#\d/i;
/**
 * Whatever he writes after a rehearsal is about it, and shown again, unless it is plainly something else: one of these beginnings, and no word that
 * points at the list. A closed list, because no list of the words that change something is ever whole ("the second one to Ann", "tomorrow", "cc Bob"):
 * what is shown once too often costs him a "go ahead", what is done unseen cannot be taken back.
 */
export const somethingElse = (text: string): boolean => CLOSES.test(text) || NOT_ONE.test(text) || (OWN_MATTER.test(text) && !AT_THE_LIST.test(text));
/** His last order here was to be shown first, within the day, and nothing was let go since. */
export const stillRehearsal = (order: ChatMessage | undefined): boolean => order?.rehearsal === true && !(Date.now() - Date.parse(order.at ?? "") > LASTS);

// ---- The rehearsal itself ----

export const REHEARSAL_PROMPT = `REHEARSAL. Michael wants to see first what you would do. Work as you would for real: read and look up what you need, then make every call you would make, with its full final input (the whole mail, the whole file). A call that changes, sends or starts something is not carried out: it is written on the list he is shown. Take it as done for the rest of the plan and do not check or repeat it. Do not ask whether to go on. Only what you call in this turn is on the list: when he changes an earlier list, make every call of the new one, also those that stay as they were. When all calls are made, end with one or two sentences in the conditional: what this would reach, and what cannot be known beforehand. The list itself is added for you.`;
/** Tools that start helpers: those have the real tools, so none is started. */
const HELPERS = new Set([DELEGATE_TOOL_NAME, TEAM_TOOL_NAME, ULTRACODE_TOOL_NAME]);

const PATHS = /^(?:path|file|files|from|to|source|target|dest(?:ination)?|save_as|out(?:put)?|folder|dir|attachments?|older|newer)$/i;
/** What stands at a path now: a hash, "none", or that it is a folder. */
export function standsAt(file: string): string {
  try {
    const s = fs.statSync(file);
    if (s.isDirectory()) return "folder";
    if (!s.isFile()) return "other";
    if (s.size > 50 * 1024 * 1024) return `big:${s.size}:${Math.round(s.mtimeMs)}`;
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 32);
  } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR" ? "none" : "unreadable"; }
}
/** The files an input names, with what stands there: absolute ones, and others where the tools would look for them. */
export function filesNamed(input: unknown, roots: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const look = (v: unknown, key: string, deep: number) => {
    if (Object.keys(out).length >= 40 || deep > 4) return;
    if (Array.isArray(v)) { for (const x of v) look(x, key, deep + 1); return; }
    if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) look(x, k, deep + 1); return; }
    if (typeof v !== "string" || !v || v.length > 500 || /[\n\0]/.test(v) || /^[a-z][a-z\d+.-]+:\/\//i.test(v)) return;
    const named = PATHS.test(key) && !/@/.test(v), places = path.isAbsolute(v) ? [v] : named ? roots.map((r) => path.resolve(r, v)) : [];
    for (const p of places) { const is = standsAt(p); if (is !== "none" || named) out[p] = is; }
  };
  look(input, "", 0);
  return out;
}

const lines = (s: string) => (s ? s.split("\n").length : 0);
/** What writing this would do to the file that is there: sizes only, its words are not repeated. */
function onFile(input: unknown, files: Record<string, string>): string {
  const i = input as { content?: unknown; text?: unknown } | null, next = typeof i?.content === "string" ? i.content : undefined, at = Object.entries(files);
  if (!at.length) return "";
  const there = at.find(([, is]) => is !== "none" && is !== "folder");
  if (next === undefined) return "";
  if (!there) return `A new file, ${lines(next)} line${lines(next) === 1 ? "" : "s"}.`;
  let old = ""; try { if (fs.statSync(there[0]).size <= 1_000_000) old = fs.readFileSync(there[0], "utf8"); } catch { /* only its size is missing */ }
  if (!old || old.includes("\0")) return "Replaces the file that is there.";
  const count = (t: string) => { const m = new Map<string, number>(); for (const l of t.split("\n")) m.set(l, (m.get(l) ?? 0) + 1); return m; }, a = count(old), b = count(next);
  const gone = [...a].reduce((n, [l, k]) => n + Math.max(0, k - (b.get(l) ?? 0)), 0), came = [...b].reduce((n, [l, k]) => n + Math.max(0, k - (a.get(l) ?? 0)), 0);
  return gone + came ? `Replaces the file that is there: ${gone} of its ${lines(old)} lines go, ${came} new.` : "The file there already says this.";
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const WRITTEN = "REHEARSAL: not done; written down as planned action #", ASKED = ", he is asked again before it";
/**
 * A registry whose calls do nothing but read. `steps` fills with what would have been done. The loop around it checks each call as in earnest, so
 * an invented address or a standing rule stops it here already; `approve` keeps him from being asked about what is not going to happen.
 */
export function rehearsing(tools: ToolRegistry, o: { roots: readonly string[]; approve?: (r: ApprovalRequest) => Promise<boolean> }) {
  const steps: Planned[] = [], asks = new Set<string>(), key = (name: string, input: unknown) => `${name} ${JSON.stringify(input)}`;
  const real = (tool: Tool, input: unknown): Risk => { try { return tool.riskFor ? tool.riskFor(input) : tool.risk; } catch { return "consequential"; } };
  const reads = (tool: Tool, input: unknown) => real(tool, input) === "read_only" && !HELPERS.has(tool.name);
  const write = (t: Tool, input: unknown, asked: boolean): ToolResult => {
    const files = filesNamed(input, o.roots), risk = real(t, input), q = questionOf({ tool: t.name, input, risk, reason: "", ...(t.description ? { about: t.description } : {}) }, READ);
    const n = steps.length + 1, says = capital(q.head.replace(/^OK to /, "").replace(/\?$/, ""));
    steps.push({ n, tool: t.name, input, risk, says, details: [onFile(input, files), q.details].filter(Boolean).join("\n"), files, ...(asked ? { asks: true as const } : {}) });
    // Not carried out, and recorded so: no record of this task can say that a mail went out.
    return { text: `${WRITTEN}${n}${asked ? ASKED : ""}. Take it as done and go on with the rest.`, isError: true, rejected: true, errorClass: "invalid", planned: true };
  };
  return {
    steps,
    /** A rehearsal that goes on (his answer to its question, "continue", a restart): what it wrote down before that is on the list already. */
    goesOn(task: readonly ChatMessage[]): void {
      for (const c of task.flatMap((m) => m.toolCalls ?? [])) {
        const was = task.find((m) => m.role === "tool" && m.toolCallId === c.id && m.text.startsWith(WRITTEN)), t = tools.get(c.name), v = was && tools.validate(c);
        if (was && t && v?.ok && !reads(t, v.input) && steps.length < MOST_STEPS) write(t, v.input, was.text.includes(ASKED));
      }
    },
    // A look that needs his yes (a page address that could carry something out) is a real call: that one is put to him.
    approve: async (r: ApprovalRequest): Promise<boolean> => { const t = tools.get(r.tool); if (!t || reads(t, r.input)) return (await o.approve?.(r)) ?? false; asks.add(key(r.tool, r.input)); return true; },
    tools: {
      ...tools,
      async execute(call, ctx) {
        const t = tools.get(call.name), v = tools.validate(call);
        if (!t || !v.ok || reads(t, v.input)) return tools.execute(call, ctx);
        if (HELPERS.has(t.name)) return { text: "REHEARSAL: no helpers here, they could change something. Do this part yourself.", isError: true, rejected: true, errorClass: "invalid" };
        const same = steps.find((s) => s.tool === call.name && JSON.stringify(s.input) === JSON.stringify(v.input));
        if (same) return { text: `REHEARSAL: that is planned action #${same.n} already. Go on with the rest, or end.`, isError: true, rejected: true, errorClass: "invalid" };
        if (steps.length >= MOST_STEPS) return { text: `REHEARSAL: ${MOST_STEPS} actions are on the list, more are not shown at once. End now and say what would follow.`, isError: true, rejected: true, errorClass: "invalid" };
        return write(t, v.input, asks.has(key(call.name, call.input)));
      },
    } satisfies ToolRegistry as ToolRegistry,
  };
}

const UNSURE = /^(?:run_|web_act|browser_|workspace_run|click|type_|press)|__/;
/** What he is shown. `words`: the model's one or two sentences. `asksHim`: false while he has opened full access, which lets every step through. */
export function showPlan(steps: readonly Planned[], words: string, asksHim = true): string {
  if (!steps.length) return words;
  const room = Math.max(300, Math.floor(12_000 / steps.length)), clip = (s: string) => (s.length > room ? `${s.slice(0, room).toWellFormed()} … (${(s.length - room).toLocaleString("en-US")} more characters)` : s);
  const list = steps.map((s) => `${s.n}. ${s.says}${s.asks && asksHim ? " (I will ask you again before this one)" : ""}${UNSURE.test(s.tool) ? " (what it does cannot be known beforehand)" : ""}${s.details ? `\n${clip(s.details).split("\n").map((l) => `   ${l}`).join("\n")}` : ""}`);
  return [`A rehearsal: nothing was changed and nothing was sent. This is what I would do:`, list.join("\n"), words.trim(), `Say "go ahead" to do it, "go ahead but skip 2", or tell me what to change. The list is good for 24 hours.`].filter(Boolean).join("\n\n");
}

// ---- Going ahead ----

/** In place of a model: the calls of the list, one after the other, then what became of each. Nothing is thought up, so nothing is spent. */
export function playback(plan: Rehearsed, wants: (n: number) => boolean): { router: Router; onStep(s: StepRecord): void; done(): Rehearsed; stopped(): Rehearsed } {
  const say = new Map<number, string>(), todo = plan.steps.filter((s) => !s.done), touched = new Set<string>();
  let at = 0, now: Planned | undefined, broke: number | undefined;
  const changed = (s: Planned) => Object.entries(s.files).find(([f, was]) => !touched.has(f) && standsAt(f) !== was)?.[0];
  const settle = (s: StepRecord) => {
    if (!now || s.tool !== now.tool) return;
    const why = toYou((/^(?:Refused: |Tool \S+ failed: )?(.{1,300}?[.!?](?=\s|$)|.{1,300})/.exec(s.output.split("\n")[0]!)?.[1] ?? "").replace(/^\S+ was not run because /, "I may not: "));
    if (s.ok) { now.done = true; for (const f of Object.keys(now.files)) touched.add(f); say.set(now.n, `Done: ${now.says}.`); }
    else { broke = now.n; say.set(now.n, s.approved === false && !s.unanswered ? `Not done, you said no: ${now.says}.` : s.unknown ? `Not sure whether it went through, please check: ${now.says}. ${why}` : `Not done: ${now.says}. ${why}`); if (s.unknown) now.done = true; }
    now = undefined;
  };
  const answer = (text: string, call?: Planned): ModelResponse => ({
    text, toolCalls: call ? [{ id: `reh_${plan.id}_${call.n}`, name: call.tool, input: call.input }] : [], model: "no model", provider: "custom", native: undefined, stopReason: call ? "tool_use" : "end",
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, priceEstimated: false, latencyMs: 0, attempts: [],
  });
  const router: Router = {
    providerStatus: () => ({}), canSee: () => false, models: () => [],
    async complete() {
      if (now) { broke = now.n; say.set(now.n, `Not done: ${now.says}.`); now = undefined; }
      while (at < todo.length) {
        const s = todo[at++]!;
        if (!wants(s.n)) { say.set(s.n, `Left out, as you said: ${s.says}.`); continue; }
        // What follows a step that failed may have counted on it: a copy that was not made, and then the original deleted.
        if (broke !== undefined) { say.set(s.n, `Not started, because ${broke} did not go through: ${s.says}.`); continue; }
        const file = changed(s);
        if (file) { say.set(s.n, `Left alone, ${path.basename(file)} is not as it was when I showed you this: ${s.says}.`); continue; }
        now = s;
        return answer("", s);
      }
      const all = todo.filter((s) => say.has(s.n)), did = all.filter((s) => s.done && say.get(s.n)!.startsWith("Done")).length, open = plan.steps.some((s) => !s.done && wants(s.n));
      const cut = plan.steps.filter((s) => s.unsure).map((s) => `${s.n}. It was running when you stopped me, so I do not start it again; please check whether it went through: ${s.says}.`);
      return answer([`${did === all.length ? (did === 1 ? "Done." : `All ${did} are done.`) : `${did} of ${all.length} done.`}`, [...cut, ...all.map((s) => `${s.n}. ${say.get(s.n)}`)].join("\n"), broke !== undefined && open ? 'Say "go on with the rest" for what is left, or tell me what to change.' : ""].filter(Boolean).join("\n\n"));
    },
  };
  return { router, onStep: settle, done: () => plan, stopped: () => { if (now) { now.done = now.unsure = true; now = undefined; } return plan; } };
}

// ---- Kept for a day ----

const MOST_KEPT = 20;
/** data/rehearsals.json: one per conversation. It is on the list of IMPEX's own state, so a command that writes into it is noticed: "go ahead" runs what stands there. */
export function createRehearsals(file: string, now: () => number, warn?: (detail: string) => void) {
  const disk = jsonFile<{ open: Rehearsed[] }>(file, { holds: "rehearsals", mode: 0o600, ...(warn ? { warn } : {}), empty: () => ({ open: [] }), parse: (d) => ({ open: z.object({ open: z.array(shape) }).parse(d).open as unknown as Rehearsed[] }) });
  const others = (session: string) => disk.read().open.filter((r) => r.session !== session && now() - r.at <= LASTS);
  return {
    /** A new one takes the place of the last one in its conversation. */
    keep(r: Omit<Rehearsed, "id" | "at"> & { id?: string }): void { disk.write({ open: [...others(r.session), { ...r, id: r.id ?? randomBytes(4).toString("hex"), at: now() }].slice(-MOST_KEPT) }); },
    /** The one that IMPEX's last answer in this conversation showed. */
    open(session: string, lastAnswer: string | undefined): Rehearsed | undefined {
      let r: Rehearsed | undefined;
      try { r = disk.read().open.find((x) => x.session === session); } catch { return undefined; }
      return r && now() - r.at <= LASTS && lastAnswer !== undefined && r.shown === lastAnswer ? structuredClone(r) : undefined;
    },
    forget: (session: string): void => { if (disk.read().open.some((r) => r.session === session)) disk.write({ open: others(session) }); },
  };
}
export type Rehearsals = ReturnType<typeof createRehearsals>;
