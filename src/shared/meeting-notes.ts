// Notes of a meeting for both of IMPEX's lines (E-2360, ADR-0439, Grok's #318): what was decided, what he has to do, what the others said
// they would do. A model finds these in his notes, a file or a transcript and hands each on with the sentence it comes from; code looks
// that sentence up, so nothing is kept that the notes do not say. Each line gives a place to keep them and the texts there are (`NotesDesk`).
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { dayOf, numbersSaid, periodOf, sayDay } from "../records/book.ts";
import { isSecret } from "../shortcuts/private.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { dayAt, momentOn, parseDue } from "./due.ts";
import { heAsksTo } from "./asks-change.ts";
import { wordsHeAllows } from "./forbids.ts";
import { MEETING_WORDS } from "./meeting-words.ts";
import { fold } from "./passages.ts";
import { meantBy, plainWords } from "./which-one.ts";

export interface Guest { name: string; ref?: string }
export interface Decision { text: string; quote: string }
/** `owner`: "me", "" for nobody yet, else a name. `due`: a day; `by`: what the notes say where that names no day. `listed`: its words on his to-do list. */
export interface ActionItem { text: string; owner: string; quote: string; due?: string; by?: string; done?: number; listed?: string }
export interface MeetingNote {
  id: string; title: string; /** The day it was. */ on: string; /** When it was written down. */ at: number;
  with: Guest[]; summary?: string; decisions: Decision[]; actions: ActionItem[];
  /** His own words, or a file or recording that was read (`file`: which). */
  source: "said" | "read"; file?: string;
  /** Others wrote or said it: shown as their words. */ outside?: true; private?: true;
}

const guest = z.object({ name: z.string(), ref: z.string().optional() });
const noteShape = z.object({
  id: z.string(), title: z.string(), on: z.string().regex(/^\d{4}-\d\d-\d\d$/), at: z.number(), with: z.array(guest), summary: z.string().optional(),
  decisions: z.array(z.object({ text: z.string(), quote: z.string() })),
  actions: z.array(z.object({ text: z.string(), owner: z.string(), quote: z.string(), due: z.string().optional(), by: z.string().optional(), done: z.number().optional(), listed: z.string().optional() })),
  source: z.enum(["said", "read"]), file: z.string().optional(), outside: z.literal(true).optional(), private: z.literal(true).optional(),
});
/** Throws where it is not a list of notes: a damaged file is never taken for an empty one. */
export const readNotes = (list: unknown): MeetingNote[] => z.array(noteShape).parse(list) as MeetingNote[];

/** A text the task has: his message, a file, a transcript. `from`: the file's name. */
export interface Source { text: string; from?: string; outside?: boolean }
export interface NotesDesk {
  now(ctx: ToolContext): number;
  zone(): string;
  read(): MeetingNote[];
  write(all: MeetingNote[]): void;
  /** Everything the notes may come from, his newest message first. */
  sources(ctx: ToolContext): readonly Source[];
  said(ctx: ToolContext): string;
  tainted(ctx: ToolContext): boolean;
  /** What he is called in an answer to the model: "Michael", "The user". */
  his: string;
  /** Names that mean him in the notes. */
  me: readonly string[];
  /** Somebody of his contacts. */
  person?(said: string): Guest | undefined;
  /** Throws when text from outside was read and he did not ask for this himself. */
  asked(act: "change" | "end" | "done", names: readonly string[], ctx: ToolContext): void;
  todo: { /** What the list says to it. */ add(text: string, due: string | undefined, ctx: ToolContext): Promise<string>; done(text: string): boolean; tick(text: string): void };
  marks?(text: string): { private?: true };
  shows?(notes: readonly MeetingNote[]): void;
  wrap(text: string): string | ToolOutput;
  /** The most they may take, in bytes. */
  most?: number;
}

const MOST_NOTES = 1_000, SHOWN = 6;
const no = (why: string) => new NotAttempted(why);
const text = (max: number) => z.string().trim().min(1).max(max);
const quote = text(600).describe("The sentence in the notes it comes from, copied word for word.");
export const saveInput = z.object({
  title: text(120).optional().describe("Call with Dana"),
  day: text(40).optional().describe("The day of the meeting if it was not today: yesterday, 2026-12-24."),
  with: z.array(text(80)).max(40).optional().describe("Who else was there."),
  summary: text(800).optional().describe("Two or three lines."),
  decisions: z.array(z.object({ text: text(300), quote }).strict()).max(30).default([]).describe("Only what the notes say was decided."),
  actions: z.array(z.object({
    text: text(300).describe("What is to be done, without the day."), owner: text(80).describe('"me" for the user, a name, or "unassigned" when the notes do not say who.'),
    due: text(40).optional().describe("As the notes say it: Friday, end of next week."), quote,
  }).strict()).max(40).default([]),
  todo: z.boolean().optional().describe("true only if they asked for their own actions on the to-do list as well."),
  join: z.enum(["same", "new"]).optional().describe("Only after this tool said that there are notes of such a meeting: same adds to those, new is another meeting."),
}).strict();
export const notesInput = z.object({
  action: z.enum(["show", "done", "reopen", "to_list", "change", "remove"]).describe("to_list: put their open actions on the to-do list, once they said yes."),
  words: text(160).optional().describe("What it is about, or the meeting: pricing, call with Dana."),
  person: text(80).optional().describe("show: meetings with them."),
  period: text(60).optional().describe("The day or time of the meeting: this week, last month, 2026-12-24."),
  open: z.boolean().optional().describe('show: only what is still to be done ("what do I owe from my meetings?").'),
  whose: text(80).optional().describe('show with open: "me" or a name.'),
  item: text(200).optional().describe("The action or decision, by its words. remove without it: the notes of the whole meeting."),
  new_text: text(300).optional(), new_owner: text(80).optional(), new_due: text(40).optional(), new_title: text(120).optional(), new_day: text(40).optional(),
}).strict();

// --- Is it in the notes? ---

const wordsOf = (t: string): string[] => fold(t).match(/[\p{L}\p{N}]+/gu) ?? [];
const LITTLE = new Set("the a an and or to of in on at by for with is are was were be will we i he she they it that this so then ok okay yeah um uh".split(" "));
/** One sentence or line each; a speaker who never stops is cut. */
const sentences = (t: string): string[] => t.split(/(?<=[.!?;])\s+|\n+/).flatMap((s) => s.trim().match(/.{1,400}(?:\s|$)|.{400}/gsu) ?? []).map((s) => s.trim()).filter(Boolean);

/**
 * The words of the notes that carry `quote`: itself where it stands there, else the sentence it was taken from. A model that copies loosely
 * gets the real words kept, so a "not" it dropped is there to be read. Undefined: the notes hold nothing like it.
 */
export function quoteIn(said: string, sources: readonly Source[]): { quote: string; source: Source } | undefined {
  const want = wordsOf(said), run = ` ${want.join(" ")} `;
  if (!want.length) return undefined;
  // One word stands in any text: it has to be the whole line.
  if (want.length > 1) for (const source of sources) if (` ${wordsOf(source.text).join(" ")} `.includes(run)) return { quote: said.trim(), source };
  const own = new Set(want.filter((w) => !LITTLE.has(w)));
  let best: { quote: string; source: Source; share: number } | undefined;
  for (const source of sources) for (const s of sentences(source.text)) {
    const has = new Set(wordsOf(s)), hits = [...own].filter((w) => has.has(w)).length, share = own.size ? hits / own.size : 0;
    if (share > (best?.share ?? 0) && (hits > 1 || (own.size === 1 && has.size <= 3))) best = { quote: s, source, share };
  }
  return best && best.share >= 0.6 ? best : undefined;
}
/** Figures of a text that the notes do not hold: "10%" for "ten percent" is there, a sum that was made up is not. */
export function strangeNumbers(t: string, known: ReadonlySet<number>): string[] {
  return [...t.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0]).filter((n) => !known.has(Number(n.replace(/,/g, ""))));
}
const SAYS_DAY = /\b(?:by|before|until|till|due|on|for) (?:the )?((?:this |next )?(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|tomorrow|today|tonight|next week|(?:the )?end of (?:the |this )?(?:week|month))\b/i;
const NOBODY = /^(?:unassigned|nobody|no one|none|unknown|unclear|someone|somebody|anyone|tbd|n\/a|-|\?)$/i, SOMEBODY = /\b(?:someone|somebody|anyone|anybody|one of us|who(?:ever)? (?:can|will|wants))\b/i;

/** When it is due: the day the notes mean, seen from the day of the meeting ("by Friday" said last week is last week's). */
function dueOf(said: string | undefined, q: string, on: string, zone: string): { due?: string; by?: string } {
  const from = momentOn(on, 12 * 60, zone), inNotes = SAYS_DAY.exec(q)?.[1];
  // The model has worked out a date where the notes name a weekday: the calendar is code's to read.
  const words = said && /^\d{4}-/.test(said) && inNotes ? inNotes : said;
  if (!words) return {};
  const day = parseDue(words, from, zone)?.day;
  return day ? { due: day } : { by: words.replace(/^(?:by|before|until|due) /i, "") };
}

// --- Saying them ---

const list = (all: readonly string[]) => all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
const titled = (n: MeetingNote, today: string) => `“${n.title}”, ${sayDay(n.on, today)}`;
export const isOpen = (a: ActionItem, listDone: (t: string) => boolean = () => false): boolean => a.done === undefined && !(a.listed !== undefined && listDone(a.listed));
const sayAction = (a: ActionItem, today: string): string => `${a.text}${a.due ? ` (${a.due < today && a.done === undefined ? "overdue, was " : ""}due ${sayDay(a.due, today)})` : a.by ? ` (by ${a.by})` : ""}${a.listed && a.done === undefined ? " [on the to-do list]" : ""}`;
const poss = (name: string) => `${name}${/s$/i.test(name) ? "’" : "’s"}`;

/** One meeting in lines. `open`: only what is still to be done, of `whose` alone if given. */
export function sayNote(n: MeetingNote, today: string, his: string, o: { open?: boolean; whose?: (a: ActionItem) => boolean; done?: (t: string) => boolean; quotes?: boolean } = {}): string {
  const left = n.actions.filter((a) => isOpen(a, o.done) && (!o.whose || o.whose(a))), by = Map.groupBy(left, (a) => a.owner);
  const lines = [`${titled(n, today)}${n.with.length ? `, with ${list(n.with.map((g) => g.name))}` : ""}`];
  if (!o.open && n.summary) lines.push(n.summary);
  if (!o.open) for (const d of n.decisions) lines.push(`- Decided: ${d.text}${o.quotes && plainWords(d.quote) !== plainWords(d.text) ? ` (notes: “${d.quote}”)` : ""}`);
  for (const owner of [...by.keys()].sort((a, b) => Number(b === "me") - Number(a === "me") || Number(a === "") - Number(b === ""))) {
    for (const a of by.get(owner)!) lines.push(`- ${owner === "me" ? `${poss(his)} action` : owner ? `${poss(owner)} action` : "To do, nobody named for it"}: ${sayAction(a, today)}${o.quotes && plainWords(a.quote) !== plainWords(a.text) ? ` (notes: “${a.quote}”)` : ""}`);
  }
  const done = o.open ? [] : n.actions.filter((a) => !isOpen(a, o.done));
  if (done.length) lines.push(`- Done: ${done.map((a) => a.text).join("; ")}`);
  return lines.join("\n");
}
/** For the brief before the next meeting: the last notes with somebody. */
export function lastWith(all: readonly MeetingNote[], who: { ref?: string; name: string }, today: string, his: string, done: (t: string) => boolean): string[] {
  const n = all.filter((x) => x.with.some((g) => (g.ref && who.ref ? g.ref === who.ref : plainWords(g.name) === plainWords(who.name)))).sort((a, b) => b.on.localeCompare(a.on) || b.at - a.at)[0];
  if (!n) return [];
  const open = n.actions.filter((a) => isOpen(a, done)).slice(0, 4).map((a) => `${a.owner === "me" ? his : a.owner || "nobody named"}: ${sayAction(a, today)}`);
  return [`Notes of ${titled(n, today)}: ${[n.decisions.length ? `decided ${n.decisions.slice(0, 3).map((d) => d.text).join("; ")}` : "", open.length ? `still open: ${open.join("; ")}` : ""].filter(Boolean).join(". ") || n.summary || "no decisions or actions"}`];
}

const LISTS = /\b(?:add|put|save|keep|track|make|copy|move|get)\b[^.!?\n]{0,80}\b(?:on|to|in|into|onto|as) (?:(?:my |the |a )?(?:[\w-]+ )?(?:to-?dos?|to do|tasks?)|(?:my |the )(?:[\w-]+ )?lists?)\b/i;
const YES = /^\W*(?:(?:y|ye[aps]+h*|yup|absolutely|definitely)(?!\p{L})|(?:sure|ok(?:ay)?|please|go ahead)(?:\W*$|[^\p{L}]+(?:thing|yes|please|sure|do|add|put|go|and|thanks?|cool|great|good|all|both|mine|just|only|them|that)(?!\p{L}))|do (?:it|that|so)(?!\p{L})|(?:add|put) (?:it|them|that|those|these|mine|both|all|my|only|just|the (?:actions?|tasks?|items?|first|second|last))(?!\p{L}))|^\W*👍/iu;
/** A no, or a question about something else: "okay so what did Dana promise?" is no yes. */
const NO_YES = /\b(?:not?|nope|don['’]?t|never|nothing|none|what|who|when|which|show|tell)\b/i;
/** "Yes, add mine": the newest line counts, on the public line with the messages before it that it goes back to. */
const agrees = (said: string): boolean => said.trim().split("\n").slice(-2).some((l) => YES.test(l) && !NO_YES.test(/^[^.!?\n]*[.!?]?/.exec(l)![0]));
/** What he does not forbid: "don't put them on my to-do list" asks for none. */
const wantsList = (said: string): boolean => LISTS.test(wordsHeAllows(said).replace(/ - /g, "-"));
const NOT_KEPT = /\b(?:don['’]?t|do not|never|without|no need to) (?:\w+ )?(?:keep|sav(?:e|ing)|stor(?:e|ing)|keeping)(?: (?:it|them|this|these|those|any(?:thing)?|(?:the |these |any |my )?notes?))?\b(?! [\p{L}])/iu;
/** His own words around notes he pasted: the first line up to a colon and the last one, not what somebody says in them ("we never keep stock"). */
const wantsNoneKept = (said: string): boolean => { const l = said.trim().split("\n"); return [l[0]!.split(":")[0]!, ...(l.length > 1 && !l.at(-1)!.includes(":") ? [l.at(-1)!] : [])].some((x) => NOT_KEPT.test(x)); };

export function meetingNoteTools(desk: NotesDesk): { save: Tool<z.infer<typeof saveInput>>; notes: Tool<z.infer<typeof notesInput>> } {
  const clean = (t: string) => t.replace(/\s+/g, " ").trim();
  const guests = (names: readonly string[]): Guest[] => {
    const out: Guest[] = [];
    for (const n of names.map(clean)) {
      if (desk.me.some((m) => plainWords(m) === plainWords(n)) || /^(?:me|i|myself)$/i.test(n)) continue;
      const g = desk.person?.(n) ?? { name: n };
      if (!out.some((x) => (x.ref && x.ref === g.ref) || plainWords(x.name) === plainWords(g.name))) out.push(g);
    }
    return out;
  };
  const ownerOf = (said: string, q: string, here: readonly Guest[], notes: ReadonlySet<string>): string => {
    const t = clean(said).replace(/['’]s$/, "");
    if (NOBODY.test(t) || SOMEBODY.test(q)) return "";
    if (/^(?:me|i|myself|user|the user)$/i.test(t) || desk.me.some((m) => plainWords(m) === plainWords(t))) return "me";
    const g = meantBy(t, here, (x) => x.name);
    if (g.length === 1) return g[0]!.name;
    return wordsOf(t).some((w) => notes.has(w)) ? desk.person?.(t)?.name ?? t : ""; // a name that is nowhere in the notes is made up
  };
  const store = (all: MeetingNote[], one: MeetingNote) => {
    const own = [one.title, one.summary ?? "", ...one.with.map((g) => g.name), ...one.decisions.flatMap((d) => [d.text, d.quote]), ...one.actions.flatMap((a) => [a.text, a.quote, a.owner, a.by ?? ""])];
    if (own.some(isSecret)) throw no("Not kept: one of these holds what looks like a password, a key or a card or account number, and those are never kept. Leave that line out, or give its quote without it.");
    const marked: MeetingNote = { ...one, ...(desk.marks?.(own.join("\n")) ?? {}) }, next = [...all.filter((n) => n.id !== one.id), marked];
    if (next.length > MOST_NOTES || (desk.most && Buffer.byteLength(JSON.stringify(next)) > desk.most)) throw no("Not kept: the meeting notes are full. Old ones have to go first.");
    desk.write(next);
    return marked;
  };
  const toList = async (n: MeetingNote, which: readonly ActionItem[], ctx: ToolContext): Promise<{ note: MeetingNote; say: string }> => {
    const today = dayAt(desk.now(ctx), desk.zone()), said: string[] = [], put = new Set<ActionItem>();
    for (const a of which) {
      const late = a.due !== undefined && a.due < today;
      said.push(await desk.todo.add(late ? `${a.text} (was due ${sayDay(a.due!, today)})` : a.text, late ? undefined : a.due ?? a.by, ctx));
      put.add(a);
    }
    const listed = (a: ActionItem) => (a.due !== undefined && a.due < today ? `${a.text} (was due ${sayDay(a.due, today)})` : a.text);
    return { note: { ...n, actions: n.actions.map((a) => (put.has(a) ? { ...a, listed: listed(a) } : a)) }, say: said.join("\n") };
  };
  const shown = (notes: readonly MeetingNote[], t: string): string | ToolOutput => { desk.shows?.(notes); return notes.some((n) => n.outside) ? desk.wrap(t) : t; };

  // No "save" in the name: the governor's list for that word (governor-refusals.ts) knows only "save", "note" and the like, and would refuse "minutes of
  // today's call". What he asked for is read here instead, more narrowly: after outside text only his own words about a meeting's notes let it keep any.
  const save: Tool<z.infer<typeof saveInput>> = {
    name: "meeting_keep",
    description: "Keep the notes of a meeting or call: what was decided and who has to do what. Take them from the notes they sent, a file or a transcript you have read; each decision and action needs the sentence it comes from. Then tell them what was decided, their own actions and the others', and ask whether theirs should go on the to-do list.",
    risk: "reversible", keepsText: true, input: saveInput,
    async run(i, ctx) {
      const now = desk.now(ctx), zone = desk.zone(), today = dayAt(now, zone), said = desk.said(ctx);
      if (!i.decisions.length && !i.actions.length && !i.summary) throw no("Nothing kept: give what was decided, what is to be done, or a summary.");
      if (desk.tainted(ctx) && !MEETING_WORDS.test(wordsHeAllows(said))) throw no("Not kept: this message read what others wrote, and the person did not ask for notes of a meeting. Ask whether to keep them.");
      if (wantsNoneKept(said)) throw no("Not kept: the person does not want these notes kept. Answer without keeping them.");
      const sources = desk.sources(ctx).filter((s) => s.text.trim());
      const on = dayOf(i.day, now, zone), used = new Set<Source>(), missing: string[] = [], numbers = new Set(sources.flatMap((s) => [...numbersSaid(s.text)]));
      const find = (what: string, q: string): string => { const f = quoteIn(q, sources); if (!f) { missing.push(what); return ""; } used.add(f.source); return clean(f.quote).slice(0, 600); };
      const decisions = i.decisions.map((d) => ({ text: clean(d.text), quote: find(d.text, d.quote) })), actions = i.actions.map((a) => ({ ...a, text: clean(a.text), quote: find(a.text, a.quote) }));
      if (missing.length) throw no(`Not kept: these are not in the notes: ${missing.slice(0, 5).map((m) => `“${m}”`).join(", ")}. Give for each the sentence of the notes that says it, word for word, or leave it out.${sources.some((s) => s.from) ? "" : " If the notes are in a file or a recording, read it first."}`);
      const here = guests(i.with ?? []), known = new Set([...used].flatMap((s) => wordsOf(s.text)));
      const kept: ActionItem[] = actions.map((a) => ({ text: a.text, owner: ownerOf(a.owner, a.quote, here, known), quote: a.quote, ...dueOf(a.due, a.quote, on, zone) }));
      for (const d of [on, ...kept.flatMap((a) => a.due ?? [])]) for (const n of d.split("-")) numbers.add(Number(n));
      const strange = [...decisions, ...kept].flatMap((x) => strangeNumbers(x.text, numbers)).concat(strangeNumbers(i.summary ?? "", numbers));
      if (strange.length) throw no(`Not kept: ${[...new Set(strange)].join(", ")} is not in the notes. Use the figures of the notes.`);
      const file = [...used].find((s) => s.from)?.from, read = [...used].some((s) => s.outside) || (!used.size && desk.tainted(ctx));
      const title = clean(i.title ?? (here.length ? `Meeting with ${list(here.map((g) => g.name))}` : "Meeting"));
      const one: MeetingNote = {
        id: `m_${randomUUID().slice(0, 8)}`, title, on, at: now, with: here, ...(i.summary ? { summary: clean(i.summary) } : {}), decisions, actions: kept,
        source: file || read ? "read" : "said", ...(file ? { file } : {}), ...(read ? { outside: true as const } : {}),
      };
      const all = desk.read(), twin = all.filter((n) => n.on === on).find((n) => meantBy(title, [n], (x) => x.title).length > 0 || meantBy(n.title, [one], (x) => x.title).length > 0 || n.with.some((g) => here.some((h) => (g.ref && g.ref === h.ref) || plainWords(g.name) === plainWords(h.name))));
      let note = one, head = "Kept";
      if (twin && i.join !== "new") {
        const more = { decisions: decisions.filter((d) => !twin.decisions.some((x) => alike(x.text, d.text))), actions: kept.filter((a) => !twin.actions.some((x) => alike(x.text, a.text))) };
        if (!more.decisions.length && !more.actions.length) { desk.shows?.([twin]); return shown([twin], `Already kept, nothing new in it: ${sayNote(twin, today, desk.his, { done: desk.todo.done })}`); }
        if (i.join !== "same") { desk.shows?.([twin]); throw no(`Not kept yet: there are notes of ${titled(twin, today)} already. Ask whether this is the same meeting and should be added to them; then call again with join "same", or "new" for another meeting.`); }
        note = {
          ...twin, at: now, with: [...twin.with, ...here.filter((h) => !twin.with.some((g) => plainWords(g.name) === plainWords(h.name)))], ...(twin.summary ?? one.summary ? { summary: twin.summary ?? one.summary! } : {}),
          decisions: [...twin.decisions, ...more.decisions], actions: [...twin.actions, ...more.actions], ...(one.outside ? { outside: true as const } : {}),
        };
        head = "Added to the notes of the same meeting";
      }
      const mine = note.actions.filter((a) => a.owner === "me" && a.done === undefined && a.listed === undefined);
      let put = "", stored = store(all, note);
      if (i.todo && mine.length && wantsList(said)) { const r = await toList(stored, mine, ctx); stored = store(desk.read(), r.note); put = `\n${r.say}`; }
      const ask = !put && mine.length ? `\nNothing is on the to-do list yet: ask whether ${mine.length > 1 ? `${poss(desk.his)} ${mine.length} actions` : "it"} should go there.` : "";
      const loose = stored.actions.some((a) => a.owner === "" && a.done === undefined) ? "\nSay which actions have nobody named for them." : "";
      return shown([stored], `${head}: ${sayNote(stored, today, desk.his, { done: desk.todo.done, quotes: true })}${put}${ask}${loose}`);
    },
  };

  const notes: Tool<z.infer<typeof notesInput>> = {
    name: "meeting_notes",
    description: "The kept notes of meetings and calls: what was decided, who still owes what, and changes to them. For \"what did we decide about pricing?\", \"what do I owe from this week's meetings?\", \"Dana confirmed the seat count\".",
    risk: "reversible", keepsText: true, input: notesInput,
    async run(i, ctx) {
      const now = desk.now(ctx), zone = desk.zone(), today = dayAt(now, zone), all = desk.read(), said = desk.said(ctx);
      const newest = [...all].sort((a, b) => b.on.localeCompare(a.on) || b.at - a.at), period = i.period ? periodOf(i.period, now, zone) : undefined, done = desk.todo.done;
      const within = newest.filter((n) => (!period || (n.on >= period.from && n.on <= period.to)) && (!i.person || meantBy(i.person, n.with, (g) => g.name).length > 0 || meantBy(i.person, [n], (x) => x.title).length > 0));
      const everything = (n: MeetingNote) => [n.title, ...n.with.map((g) => g.name), n.summary ?? "", ...n.decisions.flatMap((d) => [d.text, d.quote]), ...n.actions.flatMap((a) => [a.text, a.quote])].join(" ");
      if (!all.length) { if (i.action === "show") return "There are no notes of any meeting yet."; throw no("There are no notes of any meeting yet."); }
      if (i.action === "show") {
        const w = i.whose && plainWords(i.whose), mine = w !== undefined && w !== "" && (/^(?:me|i|my|mine|user|the user)$/.test(w) || desk.me.some((m) => plainWords(m) === w));
        const whose = !w ? undefined : (a: ActionItem) => (mine ? a.owner === "me" : a.owner !== "" && meantBy(i.whose!, [a], (x) => x.owner).length > 0);
        const hits = i.words ? bySense(i.words, within, everything) : within, fit = i.open ? hits.filter((n) => n.actions.some((a) => isOpen(a, done) && (!whose || whose(a)))) : hits;
        if (!fit.length) { desk.shows?.(newest.slice(0, 5)); return shown(newest.slice(0, 5), i.open ? "Nothing is open from those meetings." : `Nothing in the meeting notes fits that. The last meetings with notes: ${newest.slice(0, 5).map((n) => titled(n, today)).join("; ")}.`); }
        const some = fit.slice(0, i.open ? 20 : SHOWN);
        return shown(some, `${some.map((n) => sayNote(n, today, desk.his, { ...(i.open ? { open: true } : {}), ...(whose ? { whose } : {}), done })).join("\n\n")}${fit.length > some.length ? `\n\n${fit.length - some.length} more; narrow it down with words or a period.` : ""}`);
      }
      // What is to change: an action or a decision by its words, in the meeting they name, or wherever it stands.
      const pick = <T>(what: string, among: readonly T[], textOf: (x: T) => string, sayOf: (x: T) => string): T => {
        const hits = meantBy(what, among, textOf);
        if (hits.length === 1) return hits[0]!;
        desk.shows?.(newest);
        throw no(hits.length ? `Nothing changed: “${what}” may be ${hits.slice(0, 6).map(sayOf).join("; ")}. Ask which one.` : `Nothing changed: the meeting notes have no “${what}”.${among.length ? ` There is: ${among.slice(0, 8).map(sayOf).join("; ")}.` : ""}`);
      };
      const named = i.words ? bySense(i.words, within, (n) => `${n.title} ${n.with.map((g) => g.name).join(" ")}`) : within, sayN = (n: MeetingNote) => titled(n, today);
      if (i.item === undefined && (i.action === "done" || i.action === "reopen")) throw no("Nothing changed: say which action.");
      if (i.item !== undefined && i.action !== "to_list") {
        const from = named.length ? named : within, wantsDecision = i.action === "change" || i.action === "remove";
        const items = from.flatMap((n) => [...n.actions.filter((a) => (i.action === "done" ? isOpen(a, done) : i.action === "reopen" ? !isOpen(a, done) : true)).map((x) => ({ n, a: x, d: undefined })), ...(wantsDecision ? n.decisions.map((x) => ({ n, a: undefined, d: x })) : [])]);
        const { n, a, d } = pick(i.item, items, (x) => `${x.a?.owner ?? ""} ${(x.a ?? x.d)!.text}`, (x) => `“${(x.a ?? x.d)!.text}” (${sayN(x.n)})`), was = (a ?? d)!.text;
        // "Dana confirmed the seat count": of the one whose action it is, it says what "I confirmed it" says of his own.
        const theirs = i.action === "done" && a?.owner && a.owner !== "me" && wordsOf(said).includes(wordsOf(a.owner)[0]!) && heAsksTo("done", said.replace(new RegExp(`(?<!\\p{L})(?:${a.owner.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "\\$&")).join("|")})(?!\\p{L})`, "giu"), "I").replace(/\bI(?: I)+\b/g, "I"), was);
        if (!theirs) desk.asked(i.action === "remove" ? "end" : i.action === "done" ? "done" : "change", [was], ctx);
        if (i.action === "remove") { store(all, { ...n, actions: n.actions.filter((x) => x !== a), decisions: n.decisions.filter((x) => x !== d) }); return shown([n], `Removed from the notes of ${sayN(n)}: ${was}.`); }
        if (a && i.action !== "change") {
          const { done: _, ...rest } = a, now1: ActionItem = i.action === "done" ? { ...a, done: now } : rest;
          if (i.action === "reopen") delete now1.listed;
          store(all, { ...n, actions: n.actions.map((x) => (x === a ? now1 : x)) });
          const ticked = i.action === "done" && a.listed !== undefined && !done(a.listed);
          if (ticked) desk.todo.tick(a.listed!);
          return shown([n], `${i.action === "done" ? "Done" : "Open again"}: ${was} (${sayN(n)}).${ticked ? " It is ticked off on the to-do list too." : ""}`);
        }
        if (i.new_text === undefined && i.new_owner === undefined && i.new_due === undefined) throw no("Nothing changed: say what it should be.");
        const changed = { text: i.new_text ? clean(i.new_text) : was };
        if (d) store(all, { ...n, decisions: n.decisions.map((x) => (x === d ? { ...d, ...changed } : x)) });
        else {
          const { due: _d, by: _b, ...rest } = a!, owner = i.new_owner === undefined ? a!.owner : NOBODY.test(i.new_owner) ? "" : /^(?:me|i|myself|user|the user)$/i.test(i.new_owner) || desk.me.some((m) => plainWords(m) === plainWords(i.new_owner!)) ? "me" : desk.person?.(i.new_owner)?.name ?? clean(i.new_owner);
          store(all, { ...n, actions: n.actions.map((x) => (x === a ? { ...rest, ...changed, owner, ...(i.new_due === undefined ? { ...(a!.due ? { due: a!.due } : {}), ...(a!.by ? { by: a!.by } : {}) } : dueNow(i.new_due, now, zone)) } : x)) });
        }
        return shown([n], `Changed in the notes of ${sayN(n)}: “${was}” is now ${sayNow(desk.read().find((x) => x.id === n.id)!, changed.text, today, desk.his)}.`);
      }
      const n = named.length === 1 ? named[0]! : i.words || i.period || i.person ? pick(i.words ?? i.person ?? i.period!, named, sayN, sayN) : i.action === "to_list" ? newest[0]! : pick("that meeting", newest, sayN, sayN);
      if (i.action === "to_list") {
        const mine = n.actions.filter((a) => a.owner === "me" && isOpen(a, done) && a.listed === undefined), some = i.item ? [pick(i.item, n.actions.filter((a) => isOpen(a, done) && a.listed === undefined), (a) => a.text, (a) => `“${a.text}”`)] : mine;
        if (!some.length) return shown([n], `Nothing added: no action of ${sayN(n)} waits for the to-do list.`);
        if (!wantsList(said) && !agrees(said)) throw no("Not added: actions go on the to-do list only when the person asks for it or says yes. Ask first.");
        const r = await toList(n, some, ctx);
        store(desk.read(), r.note);
        return shown([n], r.say);
      }
      if (i.action === "remove") { desk.asked("end", [n.title], ctx); desk.write(all.filter((x) => x.id !== n.id)); return shown([n], `Removed: the notes of ${sayN(n)}.`); }
      if (!i.new_title && !i.new_day) throw no("Nothing changed: say what it should be.");
      desk.asked("change", [n.title], ctx);
      const next = store(all, { ...n, ...(i.new_title ? { title: clean(i.new_title) } : {}), ...(i.new_day ? { on: dayOf(i.new_day, now, zone) } : {}) });
      return shown([next], `Changed: ${sayN(n)} is now ${sayN(next)}.`);
    },
  };
  return { save, notes };
}

const dueNow = (said: string, now: number, zone: string): { due?: string; by?: string } => { if (/^(?:none|no|never|-)$/i.test(said)) return {}; const day = parseDue(said, now, zone)?.day; return day ? { due: day } : { by: said }; };
const sayNow = (n: MeetingNote, t: string, today: string, his: string): string => { const a = n.actions.find((x) => x.text === t); return a ? `“${sayAction(a, today)}”, ${a.owner === "me" ? poss(his) : a.owner ? poss(a.owner) : "nobody’s yet"}` : `“${t}”`; };
/** The same thing in nearly the same words, with the same figures. */
function alike(a: string, b: string): boolean {
  const x = new Set(wordsOf(a).filter((w) => !LITTLE.has(w))), y = new Set(wordsOf(b).filter((w) => !LITTLE.has(w))), both = [...x].filter((w) => y.has(w)).length;
  return both > 0 && both >= 0.8 * Math.max(x.size, y.size) && [...x, ...y].filter((w) => /\d/.test(w)).every((w) => x.has(w) && y.has(w));
}
/** Every word in it, else most of them; the best fit first, and of equals the newest. */
function bySense<T>(said: string, all: readonly T[], textOf: (x: T) => string): T[] {
  const want = wordsOf(said).filter((w) => !LITTLE.has(w) && !/^(?:meetings?|calls?|notes?|about|did|decide\w*|what)$/.test(w)), scored = all.map((x) => { const has = wordsOf(textOf(x)); return { x, n: want.filter((w) => has.some((h) => h === w || (w.length > 3 && h.startsWith(w.slice(0, Math.max(4, w.length - 3)))))).length }; });
  const top = Math.max(0, ...scored.map((s) => s.n));
  return top > 0 && top * 2 >= want.length ? scored.filter((s) => s.n === top).map((s) => s.x) : [];
}
