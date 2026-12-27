// A rehearsal (ADR-0438): he sees every change and every message first, and nothing is done. Reading runs as always; every other call is
// written down instead of carried out. "Go ahead" then runs exactly that list, without a model, through the same loop as any task: his
// rules, the questions he is asked and the records are the usual ones.
import { ownWords } from "../shared/bare-words.ts";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Router } from "../models/router.ts";
import type { ModelResponse } from "../models/types.ts";
import { jsonFile } from "../shared/json-store.ts";
import { questionOf, toYou } from "../shared/approval.ts";
import type { Risk, Tool, ToolRegistry } from "../tools/registry.ts";
import type { ApprovalRequest, StepRecord } from "./agent.ts";
import { DELEGATE_TOOL_NAME, TEAM_TOOL_NAME } from "./delegate.ts";
import { ULTRACODE_TOOL_NAME } from "./ultracode.ts";

const LASTS = 24 * 3_600_000, MOST_STEPS = 60, READ = 4_000;

/** One call he was shown. `files`: what stood there then, so that a file changed since is left alone. */
export interface Planned { n: number; tool: string; input: unknown; risk: Risk; says: string; details: string; files: Record<string, string>; done?: true }
export interface Rehearsed {
  id: string; session: string; at: number;
  /** What he asked for, in his words: what the steps are held to when they run. */
  said: string;
  /** Outside text was read for it: the steps run as in a task that read it. */
  outside?: true;
  private?: true;
  /** The answer that showed it. "Go ahead" is about it only while that is the last thing IMPEX said. */
  shown: string;
  steps: Planned[];
}
const shape = z.looseObject({ id: z.string(), session: z.string(), at: z.number(), said: z.string(), shown: z.string(), steps: z.array(z.looseObject({ n: z.number(), tool: z.string(), risk: z.enum(["read_only", "reversible", "consequential"]), says: z.string(), details: z.string(), files: z.record(z.string(), z.string()) })) });

// ---- His words ----

const NOT_ONE = /\b(?:no|not|skip|without|stop|never mind|forget) (?:an? |the |another |any )?(?:dry[- ]?run|rehearsal)\b/i;
const ASKS = new RegExp([
  String.raw`^\W*(?:(?:please|can you|could you|do|run|make|give me|start with|first) )*(?:an? |the )?(?:dry[- ]?run|rehearsal)\b`,
  String.raw`\b(?:as|in|do|make it|only|just) (?:an? |the )?(?:dry[- ]?run|rehearsal)(?: mode)?\b|\bdry[- ]?run (?:it|this|that|first|only|mode)\b|\b(?:dry[- ]?run|rehearsal) (?:only|first|mode)\b`,
  String.raw`\brehearse (?:it|this|that)(?: first)?\W*(?:$|[:.,;])|^\W*(?:please )?rehearse\s*:`,
  String.raw`\b(?:show|tell|list(?: for)?) me (?:exactly |first |a list of )*(?:what|everything|which \w+|all (?:the )?(?:changes|steps|messages)|the (?:changes|steps|messages))(?: that)? (?:you(?:['’]d| would| will|['’]re going to| are going to| plan to| want to)|it would)\b(?!(?: \w+)? if (?:you were|i)\b)`,
  String.raw`\bwithout (?:actually |really )?(?:chang|do|send|delet|touch|mov|runn|execut|mak|sav|writ)\w*(?: or \w+)? (?:anything|any (?:changes?|files?|messages?|of it))(?: (?:yet|for now))`,
  String.raw`\b(?:before|until) you (?:actually )?(?:change|do|send|delete|touch|move|run) (?:anything|any of it|it),? (?:please )?(?:show|tell|list|let me see)\b`,
  String.raw`\bpreview (?:the |all |every |your )*(?:changes?|steps?|messages?)\b[^.!?\n]{0,30}\b(?:first|before)\b`,
].join("|"), "i");
/** "Don't send anything yet" alone is a hold on an order, and "tell Jane don't send anything until Monday" is Jane's. With "just show me" it asks for this. */
const HOLD = /(?:^|[.!?,;:\n]\s*|\b(?:but|and|please|just) )(?:do\s?n['’]?t|do not) (?:actually |really )?(?:change|do|send|delete|touch|move|run|execute|make|save|write)(?: or \w+)? (?:anything|any (?:changes?|files?|messages?|of it))(?: (?:yet|for now))/i;
const SHOWS = /\b(?:show|list|plan|outline|preview|walk) (?:me|it|that|this|them|what|the|your|out)\b|\b(?:tell me what|let me see)\b/i;
/** Words he dictates or quotes are not his order. */
const QUOTED = /"[^"\n]{0,600}"|“[^”\n]{0,600}”/g;
/** He wants to see it first. */
export const asksToRehearse = (text: string): boolean => {
  const t = ownWords(text.slice(0, 2_000)).replace(QUOTED, "\"\"");
  return (ASKS.test(t) || (HOLD.test(t) && SHOWS.test(t))) && !NOT_ONE.test(t);
};

const GO = /^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|sure|great|perfect|good|looks good|all good|fine|alright|please|now)\W+){0,3}(?:please )?(?:go(?: ahead|(?= for it| on))(?: and do (?:it|that|them|all of (?:it|them)|everything))?(?: for it| on(?: with (?:it|the rest))?)?|do (?:it|that|them|this|all of (?:it|them)|everything|the rest)|run (?:it|them|the plan|the rest)|execute(?: (?:it|them|the plan))?|make it (?:so|happen)|proceed|carry (?:it|them) out|for real)(?: (?:now|please|for real|then|thanks|thank you|impex))*\W*$/i;
const PART = /^(.*?)[,;.]?\s*\b(but (?:skip|leave out|not|without)|except(?: for)?|skip|without|only|just)\s+((?:(?:number|step|no\.?|#)s?\s*)?\d{1,2}(?:\s*(?:,|and|&|or|\+)\s*(?:(?:number|step|no\.?|#)s?\s*)?\d{1,2})*)\W*$/i;
const NUMBERS = /^\W*(?:(?:ok(?:ay)?|yes|please)\W+)*(?:only |just )?do (?:only |just )?((?:(?:number|step|no\.?|#)s?\s*)?\d{1,2}(?:\s*(?:,|and|&|\+)\s*(?:(?:number|step|no\.?|#)s?\s*)?\d{1,2})*)\W*$/i;
/** "Go ahead", "go ahead but skip 2", "do only 1 and 3": which steps he wants. Undefined: he said something else. */
export function goesAhead(text: string): ((n: number) => boolean) | undefined {
  const t = text.trim(); if (t.length > 120 || t.includes("?")) return undefined;
  const nums = (s: string) => new Set((s.match(/\d+/g) ?? []).map(Number)), only = NUMBERS.exec(t);
  if (only) { const s = nums(only[1]!); return (n) => s.has(n); }
  if (GO.test(t)) return () => true;
  const part = PART.exec(t);
  if (!part || !(GO.test(part[1]!) || (!part[1]!.trim() && /^(?:only|just)$/i.test(part[2]!)))) return undefined;
  const s = nums(part[3]!), these = /^(?:only|just)$/i.test(part[2]!);
  return (n) => s.has(n) === these;
}
/** After a rehearsal: a change to what was shown ("send it on Friday instead", "also move the PDFs") is shown again, not done. */
export const amends = (text: string): boolean => text.length <= 600 && /\b(?:step|number|no\.) ?\d|#\d|\b(?:instead|rather|also|too|as well|leave out|skip|without|except|but|change|make it|add|the list|the plan|nicer|shorter|longer|not that|don['’]?t)\b/i.test(text) && !/^\W*(?:thanks|thank you|never mind|cancel|forget it|no(?:pe)?)\W*$/i.test(text);

// ---- The rehearsal itself ----

export const REHEARSAL_PROMPT = `REHEARSAL. Michael wants to see first what you would do. Work as you would for real: read and look up what you need, then make every call you would make, with its full final input (the whole mail, the whole file). A call that changes, sends or starts something is not carried out: it is written on the list he is shown. Take it as done for the rest of the plan and do not check or repeat it. Do not ask whether to go on. When all calls are made, end with one or two sentences in the conditional: what this would reach, and what cannot be known beforehand. The list itself is added for you.`;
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
/**
 * A registry whose calls do nothing but read. `steps` fills with what would have been done. The loop around it checks each call as in earnest, so
 * an invented address or a standing rule stops it here already; `approve` keeps him from being asked about what is not going to happen.
 */
export function rehearsing(tools: ToolRegistry, o: { roots: readonly string[]; approve?: (r: ApprovalRequest) => Promise<boolean> }): { tools: ToolRegistry; steps: Planned[]; approve(r: ApprovalRequest): Promise<boolean> } {
  const steps: Planned[] = [];
  const real = (tool: Tool, input: unknown): Risk => { try { return tool.riskFor ? tool.riskFor(input) : tool.risk; } catch { return "consequential"; } };
  const reads = (tool: Tool, input: unknown) => real(tool, input) === "read_only" && !HELPERS.has(tool.name);
  return {
    steps,
    // A look that needs his yes (a page address that could carry something out) is a real call: that one is put to him.
    approve: async (r) => (tools.get(r.tool) && !reads(tools.get(r.tool)!, r.input) ? true : (await o.approve?.(r)) ?? false),
    tools: {
      ...tools,
      async execute(call, ctx) {
        const t = tools.get(call.name), v = tools.validate(call);
        if (!t || !v.ok || reads(t, v.input)) return tools.execute(call, ctx);
        if (HELPERS.has(t.name)) return { text: "REHEARSAL: no helpers here, they could change something. Do this part yourself.", isError: true, rejected: true, errorClass: "invalid" };
        const same = steps.find((s) => s.tool === call.name && JSON.stringify(s.input) === JSON.stringify(v.input));
        if (same) return { text: `REHEARSAL: that is planned action #${same.n} already. Go on with the rest, or end.`, isError: true, rejected: true, errorClass: "invalid" };
        if (steps.length >= MOST_STEPS) return { text: `REHEARSAL: ${MOST_STEPS} actions are on the list, more are not shown at once. End now and say what would follow.`, isError: true, rejected: true, errorClass: "invalid" };
        const files = filesNamed(v.input, o.roots), risk = real(t, v.input), q = questionOf({ tool: call.name, input: v.input, risk, reason: "", ...(t.description ? { about: t.description } : {}) }, READ);
        const n = steps.length + 1, says = capital(q.head.replace(/^OK to /, "").replace(/\?$/, ""));
        steps.push({ n, tool: call.name, input: v.input, risk, says, details: [onFile(v.input, files), q.details].filter(Boolean).join("\n"), files });
        // Not carried out, and recorded so: no record of this task can say that a mail went out.
        return { text: `REHEARSAL: not done; written down as planned action #${n}. Take it as done and go on with the rest.`, isError: true, rejected: true, errorClass: "invalid" };
      },
    },
  };
}

const UNSURE = /^(?:run_|web_act|browser_|workspace_run|click|type_|press)|__/;
/** What he is shown. `words`: the model's one or two sentences. */
export function showPlan(steps: readonly Planned[], words: string): string {
  if (!steps.length) return words;
  const room = Math.max(300, Math.floor(12_000 / steps.length)), clip = (s: string) => (s.length > room ? `${s.slice(0, room).toWellFormed()} … (${(s.length - room).toLocaleString("en-US")} more characters)` : s);
  const list = steps.map((s) => `${s.n}. ${s.says}${s.risk === "consequential" ? " (I will ask you again before this one)" : ""}${UNSURE.test(s.tool) ? " (what it does cannot be known beforehand)" : ""}${s.details ? `\n${clip(s.details).split("\n").map((l) => `   ${l}`).join("\n")}` : ""}`);
  return [`A rehearsal: nothing was changed and nothing was sent. This is what I would do:`, list.join("\n"), words.trim(), `Say "go ahead" to do it, "go ahead but skip 2", or tell me what to change. The list is good for 24 hours.`].filter(Boolean).join("\n\n");
}

// ---- Going ahead ----

/** In place of a model: the calls of the list, one after the other, then what became of each. Nothing is thought up, so nothing is spent. */
export function playback(plan: Rehearsed, wants: (n: number) => boolean): { router: Router; onStep(s: StepRecord): void; done(): Rehearsed } {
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
      return answer([`${did === all.length ? (did === 1 ? "Done." : `All ${did} are done.`) : `${did} of ${all.length} done.`}`, all.map((s) => `${s.n}. ${say.get(s.n)}`).join("\n"), broke !== undefined && open ? 'Say "go on with the rest" for what is left, or tell me what to change.' : ""].filter(Boolean).join("\n\n"));
    },
  };
  return { router, onStep: settle, done: () => plan };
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
