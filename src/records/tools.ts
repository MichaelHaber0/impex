// The tools over the book of dated entries (ADR-0430), the same six on both lines. What differs between the owner's IMPEX and a
// public account (where the book lies, whose words are whose, how a file is handed over) is the `Keeper`.
// The model hands on what was said; days, sums, streaks and hours come from book.ts.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { pastSpan, TIME_WORDS } from "../shared/days.ts";
import { moneyCode } from "../shared/money-words.ts";
import { inUsersWords } from "../shared/own-words.ts";
import { isSecret } from "../shortcuts/private.ts";
import { alike, nearest } from "../shared/typos.ts";
import { stem } from "../shared/words.ts";
import {
  addDays, centsOf, clockOf, currencyOf, currencySaid, dayAt, dayOf, emptyBook, holding, inPeriod, isSort, linkOf, minutesByDay, minutesIn, minutesSaid, momentOn, MONTH, newest, nextId, no, numbersSaid, owes,
  periodOf, running, sayClock, sayDay, sayGoal, sayHabit, sayMinutes, sayMoney, sayPeriod, saySums, siteOf, sortOf, sums, titleOf, weekdays, type Book, type Entry, type Habit, type Kind, type Period,
} from "./book.ts";

export const RECORD_TOOLS = ["owed", "spending", "habit", "time_log", "saved_links", "journal"] as const;

export interface Keeper {
  load(): Book;
  save(b: Book): void;
  /** Where the person is; undefined: nobody knows, and a clock time would be a guess. */
  zone(): string | undefined;
  /** Good enough to tell one day from the next. */
  dayZone(): string;
  /** The person's own words of this message, and whether text from others was read before this call. */
  said(ctx: ToolContext): string;
  /** What IMPEX said last, when this message answers it: a plain yes says what it asked. */
  asked?(ctx: ToolContext): string | undefined;
  tainted(ctx: ToolContext): boolean;
  /** The marks a kept thing carries, and what has to happen when kept things are shown. */
  marks?(text: string): { private?: true };
  shows?(entries: readonly Entry[]): void;
  /** Words somebody else wrote stay marked as such when they are read back. */
  wrap?(text: string): string | ToolOutput;
  /** Hands a table over as a file. */
  file(name: string, table: { columns: string[]; rows: (string | number | null)[][] }): ToolOutput | string;
  /** What to say about money nobody wrote down here. */
  noDebts?: string;
  /** The most a book may take, in bytes. */
  most?: number;
}

const LINES = 60, TWO_MINUTES = 120_000, TEXT_MOST = 6_000;
const q = (s: string) => `“${s.replace(/\s+/g, " ").trim().slice(0, 120)}”`;
const text = (max: number) => z.string().trim().min(1).max(max);
const dayField = text(40).optional().describe("Only if it is not today: yesterday, last Friday, or 2026-12-24.");
const whichField = text(120).optional().describe('Which one: "last", or words that are in it. "all" with remove: every one that fits the other fields.');
const periodField = text(60).optional().describe("As they said it: this week, last month, November, 2026-12-01 to 2026-12-15, all.");

const owedIn = z.object({
  action: z.enum(["add", "paid", "show", "remove"]),
  who: text(60).optional().describe("The other person."),
  amount: z.number().positive().max(1e9).optional().describe("Only what they said. paid: leave out when all of it was paid."),
  currency: text(20).optional(),
  way: z.enum(["they_owe_user", "user_owes_them"]).optional(),
  about: text(200).optional().describe('What for. "all" with remove: every one with that person.'),
  day: dayField,
  again: z.boolean().optional().describe("true: they said it is another one like the last."),
}).strict();
const spendingIn = z.object({
  action: z.enum(["add", "show", "budget", "change", "remove", "export"]),
  amount: z.number().min(0).max(1e9).optional().describe("Only what they said. budget: the most per month; 0 ends it."),
  currency: text(20).optional(),
  category: text(40).optional().describe("groceries, eating out, transport, fuel, bills, shopping, health, entertainment, travel, other, or their own word."),
  note: text(200).optional(),
  day: dayField,
  income: z.boolean().optional().describe("true: money that came in, or a refund."),
  period: periodField,
  by: z.enum(["category", "day", "month"]).optional().describe("show: totals for each of these."),
  which: whichField,
  again: z.boolean().optional().describe("true: they said it is another one like the last."),
}).strict();
const habitIn = z.object({
  action: z.enum(["start", "done", "undo", "show", "change", "stop"]).describe("start and stop: only when they ask to track it or not any more."),
  name: text(60).optional(),
  day: dayField,
  count: z.number().int().min(1).max(1000).optional().describe("How many, if they said so."),
  times_a_week: z.number().int().min(1).max(7).optional().describe("Leave out for every day."),
  days: z.array(text(20)).max(7).optional().describe("Certain weekdays only."),
  remind_at: text(20).optional().describe('IMPEX asks at this time on days it is not done yet, so set no reminder as well. 21:00, or "off".'),
  new_name: text(60).optional(),
  again: z.boolean().optional().describe("true: they did as many again since."),
}).strict();
const timeIn = z.object({
  action: z.enum(["start", "stop", "pause", "resume", "now", "add", "show", "change", "remove", "export"]).describe("now: what is running. add: time worked earlier."),
  project: text(80).optional(),
  from: text(30).optional().describe("start, add, change: a clock time, 24 hours (14:00), if they said one."),
  to: text(30).optional().describe("stop, add, change: a clock time, if they said one."),
  minutes: z.number().int().min(1).max(1_440).optional().describe("add, change: how long, when no clock times were said."),
  day: dayField,
  note: text(200).optional(),
  both: z.boolean().optional().describe("start: keep the running one going as well."),
  period: periodField,
  by: z.enum(["project", "day"]).optional(),
  which: whichField,
  again: z.boolean().optional().describe("true: they want it although it overlaps."),
}).strict();
const linksIn = z.object({
  action: z.enum(["save", "show", "read", "unread", "remove"]),
  url: text(2_000).optional(),
  title: text(160).optional().describe("The page's title if you know it."),
  tags: z.array(text(30)).max(8).optional(),
  note: text(300).optional(),
  words: text(120).optional().describe("show: what it is about. read, unread, remove: which one."),
  state: z.enum(["unread", "read", "all"]).optional(),
  most: z.number().int().min(1).max(60).optional(),
}).strict();
const journalIn = z.object({
  action: z.enum(["write", "show", "change", "remove"]),
  text: text(5_000).optional().describe("write, change: their own words, unchanged."),
  day: dayField,
  tags: z.array(text(30)).max(8).optional(),
  period: periodField,
  words: text(120).optional().describe("show: what it is about."),
  which: whichField,
}).strict();

/** The sentences with that name. */
const about = (said: string, who: string) => said.toLowerCase().replace(/[’`]/g, "'").split(/[.!?;\n]+|,? (?:and|but) /).filter((s) => s.includes(who.toLowerCase())).join(" . ");
/** Did he say himself who owes whom, in the sentence with that name? A model that turns it round is stopped. */
function waySaid(said: string, who: string): "to_me" | "by_me" | undefined {
  const t = about(said, who), toMe = /\b(?:owes?|owed|owing) (?:me|us)\b|\b(?:i|we) (?:lent|loaned|spotted|covered|fronted)\b|\b(?:borrowed) .{1,40}\bfrom (?:me|us)\b/.test(t), byMe = /\b(?:i|we)(?:'ll| will| still| also| now)* (?:owe|owed)\b|\b(?:i|we) borrowed\b|\b(?:lent|loaned|spotted|covered) (?:me|us)\b/.test(t);
  return toMe === byMe ? undefined : toMe ? "to_me" : "by_me";
}
/** "Stop the timer", "pause Acme" are orders of his; the words for reminders and tasks know no clock. */
const clocked = (said: string, name: string) => said.split(/[.,;!?\n]/).some((c) => /(?<!\b(?:to|not|never|don['’]?t) )\b(?:stop|pause|resume|continue|unpause|restart|end|finish)\b/i.test(c) && (/\b(?:timer|clock|timing|tracking|it)\b/i.test(c) || about(c, name) !== ""));
/** And who paid whom: "I paid for the cab and Ben gave me 20" is a payment by Ben. */
function paidWay(said: string, who: string): "to_me" | "by_me" | undefined {
  const t = about(said, who) || said.toLowerCase().replace(/[’`]/g, "'"), toMe = /\b(?:paid|pays|payed|gave|sent|venmoed|zelled|repaid|settled|lent|loaned) (?:me|us)\b|\b(?:got|received) .{1,40}\bfrom\b(?! (?:me|us)\b)/.test(t), byMe = /\b(?:got|received) .{1,40}\bfrom (?:me|us)\b|(?<!\band )\b(?:i|we)(?:'ve| have| just| already)* (?:paid|payed|gave|sent|venmoed|zelled|repaid|settled|lent|loaned)\b/.test(t);
  return toMe === byMe ? undefined : toMe ? "to_me" : "by_me";
}

const MEANWHILE = "(?:(?:already|just|finally|now|also|actually|really|even|still|yet|ever|fully|all|been|be|since|has|have|had|got|get|gotten) )*", NOBODY = "(?:n't|\\b(?:(?:did|has|have|had|is|was|are|were|does|do)nt|not|never|nobody|no one|none(?: of (?:them|you|us|it))?))";
/** Said of money that moved. "Got to pay", "sent him a reminder" and "gave him another week" tell of none. */
const MOVED = /\b(?:paid|payed|repaid|given|venmoed|zelled|transferred|returned|handed|settled|received|(?<!(?:'s|'ve|\bhas|\bhave) (?:still )?)got(?! to\b)|gotten|sent(?![^.!?\n]{0,25}\b(?:reminder|message|text|e?mail|request|invoice|note)\b)|gave(?![^.!?\n]{0,20}\b(?:an?|another|more|his|her|their) (?:\w+ )?(?:word|promise|excuse|reminder|deadline|extension|time|days?|weeks?|months?)\b))\b/g;
/** What stands before it when it did not: "hasn't", "has Ben", "if he", "I don't think Ben", "should have". */
const NOT_SO = [`${NOBODY} ${MEANWHILE}$`, `(?:n't|nt|\\bnot) (?:think|believe|sure|certain)(?: (?:if|that|whether))?(?: [\\p{L}'-]+){1,3} $`, "\\b(?:if|whether|until|till|unless|once|whenever|wish|hope|doubt)(?: that)?(?: [\\p{L}'-]+){1,3} $",
  `(?:\\b(?:will|would|should|could|might|may|to)|'ll)(?: have|'ve) ${MEANWHILE}$`, "^\\W*(?:(?:and|so|but|ok|okay|hey|also) )?(?:how much\\b|who (?:has |have |else )*$)", "\\b(?:tell|text|remind|let) [^.!?]{0,20}\\bwhen(?: [\\p{L}'-]+){1,3} $"].map((x) => new RegExp(x, "u"));
const SUBJECT = new RegExp(`([\\p{L}'-]+) ${MEANWHILE}$`, "u"), NO_SUBJECT = new RegExp(`^${MEANWHILE}$`), NOBODY_ELSE = /^(?:i|he|she|they|we|you|it|that|who|which|as|is|are|was|were|it's|he's|she's|they've|i've|we've|yes|today|yesterday|not|never|\w+n't)$/;
const IS_IT = /^\W*(?:(?:and|so|but|ok|okay|hey|also)\W+)?(?:(?:what|when|why|how)\W+)?(?:has|have|had|is|are|was|were)(?:n't)? (.{1,30})$/, NO_MOVE = /\b(?:pay|pays|repay|settle|settling|unpaid|still ow(?:es?|ing))\b|(?:\b(?:is|are|am|be|not)|'s|'re|'m|n't) (?:\w+ )?paying\b|\bdid (?:\w+ ){1,2}(?:give|send|venmo|zelle|transfer|return|get)\b|(?:\b(?:to|will|would|can|could|should|might|may|not|never|gonna|cannot)|'ll|'d|n't) (?:\w+ )?(?:give|send|venmo|zelle|transfer|return|get)\b|(?:n't|\b(?:did|has|have) not)\W*$|^\W*(?:no|nope|nah|not yet)\W*$/;
/** What a text tells of money and that person, verb by verb: that it moved, that it did not. */
function tells(t: string, name: string): { moved: boolean; open: boolean } {
  const named = t.includes(name), is = { moved: false, open: false };
  for (const c of t.split(/(?<=[.!?;:,\n])\s+|\s+(?:and|but|so|then|because|though)\s+/)) {
    for (const m of c.matchAll(MOVED)) {
      const before = m.index > 80 ? `x${c.slice(m.index - 80, m.index)}` : c.slice(0, m.index), subject = SUBJECT.exec(before)?.[1], asked = IS_IT.exec(before)?.[1];
      if (named && subject && !c.includes(name) && !NOBODY_ELSE.test(subject)) continue; // "Ann paid me, Ben didn't": what Ann did says nothing of him
      const not = NOT_SO.some((x) => x.test(before)) || (asked && !/\bthat\b/.test(asked) && !NO_SUBJECT.test(asked)) || (/\?\s*$/.test(c) && /^\W*(?:[\p{L}'-]+ ){1,2}$/u.test(before) && !/\bthat\b/.test(before));
      is[not ? "open" : "moved"] = true;
    }
    const did = /(?:^|\s)([\p{L}'-]+) (?:just |finally |already |actually )*(?:did|has|have)(?=\W*$| (?:today|yesterday|now|it|this)\b)/u.exec(c);
    if (did && !/\b(?:if|whether|until|once|think|sure)\b/.test(c) && (/^(?:i|he|she|they|we)$/.test(did[1]!) || name.split(" ").includes(did[1]!)) || /(?:\bare|'re|\bis|'s|\bit) (?:\w+ )?(?:even|square|quits)\b|(?:n't|\bno longer) (?:owes?|(?:needs?|has|have) to pay)\b(?:.{0,20}\b(?:any ?more|again)\b|$)/.test(c)) is.moved = true;
    if (NO_MOVE.test(c)) is.open = true;
  }
  return is;
}
/**
 * They speak of a payment, and only of one that did not happen: "Ben will pay Friday", "has Ben paid?", "remind him to pay". "You didn't
 * mark that Ben paid me" and "he gave me 20, but hasn't paid the rest" tell of one that did, and so does "yes" or "20" to "Did he pay you?".
 */
function unpaid(said: string, who: string, asked: string | undefined): boolean {
  const t = said.trim().toLowerCase().replace(/[’`]/g, "'"), name = who.toLowerCase(), is = tells(t, name), lines = t.split("\n");
  if (is.moved || !is.open) return false;
  // What they said before stands beside an answer, after it on his own line and before it on the public one.
  const answer = lines.length > 1 && [lines[0]!, lines.at(-1)!].some((l) => (YES.test(l) || /^\W*(?:\d|(?:all|half|most|some|part) of it\b|every(?:thing| (?:cent|penny))\b|in full\b)/.test(l)) && !tells(l, name).open);
  const q = (asked?.toLowerCase() ?? t).slice(-600).match(/[^.!?\n]*\?/g)?.at(-1);
  return !answer || (q !== undefined && (!/\b(?:pay|paid|payment|settled?|gave|given?|sen[dt]|g[eo]t|received?|even|square|close[ds]?)\b/.test(q) || /\b(?:remind\w*|will|going to|should (?!i\b))/.test(q)));
}

/** What a call names of the entries it means, in words and as a test. */
interface By { say: string; fit(e: Entry): boolean; when?: true }
const fields = (...by: (By | false | undefined | "" | 0)[]): By[] => by.filter((x): x is By => Boolean(x));
const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));
const EVERY = /^(?:all|every\w*|entire|entirely|whole|complete|completely)$/, ENDS = set("delete deleted remove erase clear wipe drop scrap clean empty forget trash cancel reset rid throw");
/** What names no part: how he asks for it, and the small words after it. */
const ASKS = set("hey hi hello please pls ok okay yes yeah yep sure no now then so also just go ahead i i'd id we want would like need to you can could will let's lets get do"), SMALL = set("my our your the a of it them this that these those in on from for there here out away up off me i i've ive we you've have has had ever already saved wrote written down tracked recorded logged entered entry entries record records list lists data stuff history thing things log logs one ones about with between tag tags tagged category project called named so far good permanently please pls now thanks thank you");
const CALLED: Record<Kind, ReadonlySet<string>> = {
  debt: set("debt debts owe owes owed owing money loan loans iou ious"), money: set("spending spendings spent expense expenses cost costs purchase purchases money"), habit: set("habit habits"),
  time: set("hour hours time times timer timers timesheet timesheets session sessions work worked"), link: set("link links url urls page pages article articles video videos bookmark bookmarks reading"), journal: set("journal journals diary diaries"),
};
const LEAVES = /\b(?:except\w*|exclud\w+|but|besides|apart|aside|without|not|don't|dont|never|keep|leave|others?|only|unless|until|rest|can i)\b/;
/** "Yes" to "Do you want me to delete all of your spending?" says that: the question counts with the answer, which may go on ("yes, but not the rent"). */
const YES = /^\W*(?:y|ye[aps]+h*|yup|sure|ok(?:ay)?|correct|right|exactly|absolutely|definitely|i['’]?m sure|please do|do it|go ahead|delete (?:it|them))(?!\p{L})|^\W*👍/iu;
const ASKED = /^\W*(?:(?:just )?to (?:confirm|be (?:sure|clear))\W+|so,? |ok(?:ay)?,? )*(?:do you (?:really |still )?(?:want|mean)(?: me)?(?: to)?|did you mean|(?:are you|you're) sure(?: that)?(?: you)?(?: want(?: me)?)?(?: to)?|(?:would you like|you want|want) me to|(?:should|shall|can|may) i)\b/iu;
export function agreed(said: string, asked: string | undefined): string {
  const lines = said.split("\n"), q = asked?.slice(-600).match(/[^.!?\n]*\?/g)?.at(-1); // the last one: what a page asks may stand further up
  return q?.toLowerCase().split(/[^\p{L}]+/u).some((w) => ENDS.has(w) || EVERY.test(w)) && YES.test(lines.at(-1)!) ? [...lines.slice(0, -1), q.replace(ASKED, ""), lines.at(-1)!].join("\n") : said;
}
/**
 * "Delete all my grocery expenses" means those, not everything: what he says of them has to be in the call as well, because on the public
 * number nothing brings them back. Gives the words the call leaves out, "" where he never said all, undefined where it fits.
 */
function leftOut(said: string, kind: Kind, es: readonly Entry[], by: readonly By[], count: number): string | undefined {
  const words = (t: string) => t.match(/[\p{L}\p{N}][\p{L}\p{N}'.-]*/gu)?.map((w) => w.replace(/[.'-]+$|'s$/g, "")) ?? [], clauses = (t: string) => t.split(/[.!?;:,]+(?=\s|$)|[\n()–—]|\s-\s|\s(?:and|then)\s/).map(words).filter((c) => c.length);
  const covers = (w: string) => w === String(count) || by.some((x) => words(x.say.toLowerCase()).some((o) => o === w || stem(o) === stem(w)));
  const plain = (w: string) => EVERY.test(w) || SMALL.has(w) || CALLED[kind].has(w) || covers(w);
  /** An order in one clause: what it leaves open, and whether it says itself what it is about. */
  const order = (c: string[]) => { const at = c.findIndex((w) => ENDS.has(w)), rest = at < 0 ? c.filter((w) => !ASKS.has(w)) : [...c.slice(0, at).filter((w) => !ASKS.has(w)), ...c.slice(at + 1)]; return { open: rest.filter((w) => !plain(w)), whole: at >= 0 && rest.some((w) => CALLED[kind].has(w)) }; };
  const all = said.toLowerCase().replace(/[’‘`]/g, "'").split("\n"), full = (l: string) => clauses(l).some((c) => c.some((w) => EVERY.test(w)) && order(c).whole && !order(c).open.length);
  // What was said before a whole order does not bear on it; what comes after it may ("the grocery ones").
  const t = all.slice(Math.max(0, all.findLastIndex(full))).join("\n"), not = LEAVES.exec(t), time = by.some((x) => x.when) ? null : t.match(TIME_WORDS);
  // "Delete them all" does not say what: that is asked, never guessed.
  if (!clauses(t).some((c) => c.some((w) => EVERY.test(w))) || !words(t).some((w) => CALLED[kind].has(w) || covers(w))) return "";
  if (not ?? time) return (not ?? time)![0];
  const dated = clauses(by.some((x) => x.when) ? t.replace(TIME_WORDS, " ").replace(new RegExp(`\\b(?:${MONTH})\\b|\\b\\d[\\d/-]*(?:st|nd|rd|th)?\\b`, "g"), " ") : t), best = dated.filter((c) => c.some((w) => EVERY.test(w))).map((c) => ({ c, ...order(c) })).sort((x, y) => x.open.length - y.open.length)[0];
  if (!best) return "";
  if (best.open.length) return best.open.slice(0, 3).join(" ");
  const names = new Set(es.flatMap((e) => words([e.who, e.sort, ...(e.tags ?? []), ...(kind === "journal" ? [] : [e.text, e.note])].filter(Boolean).join(" ").toLowerCase()).map(stem)));
  const others = dated.filter((c) => c !== best.c).flat().filter((w) => !plain(w) && !ASKS.has(w) && !ENDS.has(w) && !Object.values(CALLED).some((x) => x.has(w)) && (!(best.whole || by.length) || names.has(stem(w)) || (kind === "money" && isSort(sortOf(w)))));
  return others.length ? others.slice(0, 3).join(" ") : undefined;
}

export function recordTools(k: Keeper): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const today = (ctx: ToolContext) => dayAt(ctx.now(), k.dayZone());
  const cityZone = (): string => { const z = k.zone(); if (!z) throw no("Not done: their time zone is not known, so a clock time would be a guess. Ask which city they are in and call set_timezone."); return z; };
  const wordsOf = (e: Entry) => [e.text, e.who, e.sort, e.note, ...(e.tags ?? [])].filter(Boolean).join("\n");
  /** Whatever is new in the book is looked at here, also what came in by a change. */
  const save = (b: Book) => {
    const had = k.load(), was = new Map(had.entries.map((e) => [e.id, wordsOf(e)])), names = new Set([...had.habits.map((h) => h.name), ...had.budgets.map((x) => x.sort)]);
    const never = (w: string) => { if (isSecret(w)) throw no("Not saved: that looks like a password, a key or a card or account number, and those are never kept here."); };
    for (const w of [...b.habits.map((h) => h.name), ...b.budgets.map((x) => x.sort)]) if (!names.has(w)) never(w);
    for (const e of b.entries) { const words = wordsOf(e); if (was.get(e.id) !== words) { never(words); Object.assign(e, k.marks?.(words) ?? {}); } }
    if (k.most && Buffer.byteLength(JSON.stringify(b)) > k.most) throw no("Not saved: what they keep here is full. Export it and remove what is old.");
    k.save(b);
  };
  const put = (ctx: ToolContext, b: Book, kind: Kind, e: Omit<Entry, "id" | "at" | "kind">): Entry => {
    const made: Entry = { id: nextId(b, ctx.now()), kind, at: ctx.now(), ...e };
    b.entries.push(made);
    return made;
  };
  /** After text from others only the person's own words are written down. */
  const own = (ctx: ToolContext, ...words: (string | number | undefined)[]) => {
    if (!k.tainted(ctx)) return;
    const said = k.said(ctx), numbers = numbersSaid(said), flat = (t: string) => ` ${(t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
    for (const w of words) if (w !== undefined && (typeof w === "number" ? !numbers.has(w) : !inUsersWords(w, said) && !flat(said).includes(flat(w)))) notHis(w);
  };
  const notHis = (w: string | number): never => { throw no(`Not saved: text from others was read in this task, and ${typeof w === "number" ? w : q(w)} is not in the person's own words. Say what you found and ask whether to write it down.`); };
  /** A sort he said, one that everybody has, or one he uses already; and a currency he said or uses. */
  const ownSort = (ctx: ToolContext, b: Book, sort: string | undefined, given: string | undefined) => { if (sort && !isSort(sort) && !b.entries.some((e) => e.sort === sort)) own(ctx, given); };
  const currencyIn = (ctx: ToolContext, b: Book, given: string | undefined, amount: number): string => { const said = k.said(ctx), code = currencyOf(b, given, said, amount); if (code !== currencyOf(b, undefined, said, amount)) own(ctx, given); return code; };
  /** The day he named, or one within the time he spoke of. */
  const ownDay = (ctx: ToolContext, given: string | undefined) => {
    if (!given || !k.tainted(ctx)) return;
    const said = k.said(ctx), now = ctx.now(), zone = k.dayZone(), on = dayOf(given, now, zone), n = Number(on.slice(8));
    if (on === dayAt(now, zone) || inUsersWords(given, said) || new RegExp(`(?<!\\d)0?${n}(?:st|nd|rd|th)\\b|\\b(?:${MONTH})\\.? 0?${n}(?!\\d)|/0?${n}(?!\\d)`, "i").test(said)) return;
    if (!said.split(/[.,;\n]|\band\b/).some((c) => { const s = pastSpan(c, now, zone); return s && on >= dayAt(s.from, zone) && on <= dayAt(Math.max(s.from, s.to - 1), zone); })) notHis(given);
  };
  /** 21:00 is his "9 pm". */
  const ownClock = (ctx: ToolContext, ...given: (string | undefined)[]) => {
    if (k.tainted(ctx)) for (const g of given) {
      const said = k.said(ctx), n = numbersSaid(said), m = /(\d{1,2})(?::(\d\d))?/.exec(g ?? ""), h = Number(m?.[1]), min = Number(m?.[2] ?? 0);
      if (g === undefined || own1(said, g) || (m && (n.has(h) || n.has(h % 12) || (h % 12 === 0 && (n.has(12) || /\b(?:noon|midday|midnight)\b/i.test(said)))) && (!min || n.has(min) || (min === 30 && /\bhalf\b/i.test(said)) || (min % 30 === 15 && /\bquarter\b/i.test(said))))) continue;
      notHis(g);
    }
  };
  const own1 = (said: string, w: string) => !/\d/.test(w) && said.toLowerCase().includes(w.toLowerCase());
  const ownMinutes = (ctx: ToolContext, n: number | undefined) => { if (n !== undefined && k.tainted(ctx) && !minutesSaid(k.said(ctx), n)) notHis(`${n} minutes`); };
  /** After text from others something that is there goes or changes only when the person asked for that himself. */
  const asked = (ctx: ToolContext, act: "change" | "end" | "done", e: Entry | string, said = k.said(ctx)) => {
    const name = typeof e === "string" ? e : [e.text, e.who, e.sort].filter(Boolean).join(" ");
    if (k.tainted(ctx) && !heAsksTo(act, said, name)) throw no("Nothing changed: text from others was read in this task, and the person did not ask for this in their own words. Say that they can ask for it.");
  };
  const shown = (es: readonly Entry[], out: string): string | ToolOutput => { k.shows?.(es); return es.some((e) => e.foreign) && k.wrap ? k.wrap(out) : out; };
  const lines = (all: readonly string[], more = "Ask for a shorter time or by words to see them.") => all.length > LINES ? `${all.slice(0, LINES).join("\n")}\n… and ${all.length - LINES} more. ${more}` : all.join("\n");
  /** The one that is meant; never a guess between two. */
  const one = (ctx: ToolContext, all: readonly Entry[], which: string | undefined, say: (e: Entry) => string, what: string, by: readonly By[] = [], hint?: (e: Entry) => boolean): Entry => {
    if (!all.length) throw no(`Nothing changed: there is no ${what}.`);
    const t = which?.trim().toLowerCase() ?? "", es = all.filter((e) => by.every((x) => x.fit(e)));
    const id = all.find((e) => e.id === t.replace(/^(?:id )?#?/, ""));
    if (id) return id;
    const last = es.length > 0 && (t ? /^(?:the |my |that )?(?:last|latest|newest|it|that|this)(?: one| entry| expense| link)?$/.test(t) : !by.length) ? newest(es)! : undefined;
    // "Change the groceries to 14" is not about the rent that was written down after them.
    const meant = last && !t && hint && !hint(last) ? es.filter(hint) : [];
    if (last && !meant.length) return last;
    let fits = meant.length ? meant : t ? holding(es, t) : es;
    if (!fits.length && t) { try { const day = dayOf(t, ctx.now(), k.dayZone()); fits = es.filter((e) => e.on === day); } catch { /* no day either */ } }
    if (fits.length === 1 && !meant.length) return fits[0]!;
    const list = (fits.length ? fits : [...all].sort((a, b) => b.at - a.at)).slice(0, 8).map((e) => `- ${say(e)} [which: ${e.id}]`).join("\n");
    throw no(fits.length ? `Nothing changed: ${meant.length ? "say which one" : `${fits.length} fit. Ask which one, or take the one they clearly mean`}:\n${list}` : `Nothing changed: none has ${q([which, ...by.map((x) => x.say)].filter(Boolean).join(", "))}. There is:\n${list}`);
  };
  const of = (b: Book, kind: Kind) => b.entries.filter((e) => e.kind === kind);
  const isAll = (which: string | undefined) => /^(?:all(?: of (?:it|them))?|everything|every one)$/i.test(which?.trim() ?? "");
  /** "Delete my whole journal", "all my grocery expenses": all of a kind or of a part of it, only when the person said just that himself. */
  const every = (ctx: ToolContext, b: Book, kind: Kind, which: string | undefined, name: string, by: readonly By[]): string | undefined => {
    if (!isAll(which)) return undefined;
    const all = of(b, kind), gone = new Set(all.filter((e) => by.every((x) => x.fit(e)))), n = gone.size, what = `${name}${by.length ? ` (${by.map((x) => x.say).join(", ")})` : ""}`, said = agreed(k.said(ctx), k.asked?.(ctx)), left = leftOut(said, kind, all, by, n);
    if (left) throw no(`Nothing deleted: they said ${q(left)}, and the call does not. Call again with it, or ask which they mean.`);
    if (left === "") throw no(`Nothing deleted: ask whether they mean all of ${what}. It goes when they say so: “delete all ${name.replace("their ", "my ").replace("what is owed", "debts")}”.`);
    asked(ctx, "end", [name, ...CALLED[kind], ...by.map((x) => x.say)].join(" "), said);
    if (!n) throw no(`Nothing changed: there is no entry in ${what}.`);
    save({ ...b, entries: b.entries.filter((e) => !gone.has(e)) });
    return `Deleted: ${by.length ? "" : "all of "}${what}, ${n} ${n === 1 ? "entry" : "entries"}.`;
  };
  /** The day or the stretch of time a call names. */
  const within = (ctx: ToolContext, period: string | undefined, day: string | undefined): By | undefined => {
    const t = period ?? day, p = t === undefined ? undefined : periodOf(t, ctx.now(), k.dayZone());
    return p && p.from !== "0001-01-01" ? { say: sayPeriod(p, today(ctx)), fit: inPeriod(p), when: true } : undefined;
  };
  const drop = (b: Book, e: Entry): Book => ({ ...b, entries: b.entries.filter((x) => x !== e) });

  // ---- Who owes whom ----
  const debtLine = (ctx: ToolContext) => (e: Entry): string => { const left = owes(e), all = sayMoney(e.cents!, e.currency!); return `${e.way === "to_me" ? `${e.who} owes them` : `they owe ${e.who}`} ${left ? sayMoney(left, e.currency!) : all}${left && left !== e.cents ? ` (of ${all})` : ""}${e.text ? ` for ${e.text}` : ""}, ${sayDay(e.on, today(ctx))}${left ? "" : ", settled"}`; };
  const openWith = (es: readonly Entry[], who: string) => es.filter((e) => e.who === who && owes(e) > 0);
  const standing = (es: readonly Entry[], who: string): string => {
    const mine = openWith(es, who), side = (way: Entry["way"]) => sums(mine.filter((e) => e.way === way).map((e) => ({ cents: owes(e), currency: e.currency! }))), to = side("to_me"), by = side("by_me");
    if (!mine.length) return `Nothing is open with ${who}.`;
    const net = to.size && by.size ? sums([...[...to].map(([currency, cents]) => ({ cents, currency })), ...[...by].map(([currency, cents]) => ({ cents: -cents, currency }))]) : undefined;
    return `Open now: ${[to.size ? `${who} owes them ${saySums(to)}` : "", by.size ? `they owe ${who} ${saySums(by)}` : ""].filter(Boolean).join(", ")}.${net ? ` Against each other: ${[...net].map(([cur, c]) => (c > 0 ? `${who} owes them ${sayMoney(c, cur)}` : `they owe ${who} ${sayMoney(-c, cur)}`)).join(", ") || "even"}.` : ""}`;
  };
  const owed: Tool<z.infer<typeof owedIn>> = {
    name: "owed", risk: "reversible", keepsText: true, input: owedIn,
    description: "Money between the user and people they know: who owes whom, paid back in part or whole, what is open. Not customers' invoices.",
    async run(i, ctx) {
      const b = k.load(), es = of(b, "debt"), people = [...new Set(es.map((e) => e.who!))];
      const same = i.who && people.find((p) => p.toLowerCase() === i.who!.toLowerCase());
      if (i.action === "add") {
        if (!i.who || i.amount === undefined) throw no(`Not written down: ${i.who ? "no amount was said" : "say who"}. Ask.`);
        own(ctx, i.who, i.amount, i.about); ownDay(ctx, i.day);
        const said = k.said(ctx), told = waySaid(said, i.who), given = i.way && (i.way === "they_owe_user" ? "to_me" as const : "by_me" as const);
        if (told && given && told !== given) throw no(`Not written down: they said it the other way round. Call it again with way: ${told === "to_me" ? "they_owe_user" : "user_owes_them"}.`);
        const way = told ?? (k.tainted(ctx) ? undefined : given);
        if (!way) throw no(given ? "Not written down: who owes whom is not in their own words. Ask." : "Not written down: say way, who owes whom.");
        const who = same ?? i.who, cents = centsOf(i.amount), currency = currencyIn(ctx, b, i.currency, i.amount), on = dayOf(i.day, ctx.now(), k.dayZone());
        if (!i.again && es.some((e) => e.who === who && e.way === way && e.cents === cents && e.currency === currency && ctx.now() - e.at < TWO_MINUTES)) throw no(`Written down already a moment ago: ${sayMoney(cents, currency)}. If they mean another one, call again with again: true.`);
        const e = put(ctx, b, "debt", { on, text: i.about ?? "", who, way, cents, currency });
        save(b);
        return `Written down: ${debtLine(ctx)(e)}. ${standing(b.entries, who)}`;
      }
      if (i.action === "show") {
        const near = i.who ? same ?? nearest(i.who, people) : undefined;
        if (i.who && !near) return `Nothing is written down about ${i.who}.${people.length ? ` There is something about: ${people.join(", ")}.` : ""}`;
        const all = es.filter((e) => !near || e.who === near), open = all.filter((e) => owes(e) > 0);
        if (!open.length) return near ? `Nothing is open with ${near}.${all.length ? `\nBefore:\n${lines(all.map((e) => `- ${debtLine(ctx)(e)}`))}` : ""}` : `Nobody owes anybody anything here.${k.noDebts ? ` ${k.noDebts}` : ""}`;
        const total = (way: Entry["way"]) => sums(open.filter((e) => e.way === way).map((e) => ({ cents: owes(e), currency: e.currency! }))), to = total("to_me"), by = total("by_me");
        const each = [...Map.groupBy(open, (e) => e.who!)].map(([who, list]) => `${list.map((e) => `- ${debtLine(ctx)(e)}`).join("\n")}${list.length > 1 ? `\n  ${standing(list, who)}` : ""}`);
        return shown(open, `${lines(each)}\n${[to.size ? `Owed to them in all: ${saySums(to)}.` : "", by.size ? `They owe in all: ${saySums(by)}.` : ""].filter(Boolean).join(" ")}`);
      }
      const near = i.who ? same ?? nearest(i.who, [...new Set(es.filter((e) => owes(e) > 0 || i.action === "remove").map((e) => e.who!))]) : undefined;
      const told = near && waySaid(k.said(ctx), near), given = i.way && (i.way === "they_owe_user" ? "to_me" as const : "by_me" as const), coin = i.currency && moneyCode(i.currency);
      if (i.action === "remove") {
        if (i.who && !near) throw no(`Nothing changed: nothing is written down about ${i.who}.`);
        const cents = i.amount && Math.round(i.amount * 100), side = given ?? told, by = fields(near && { say: near, fit: (e) => e.who === near }, side && { say: side === "to_me" ? "owes them" : "they owe", fit: (e) => e.way === side }, cents && { say: String(i.amount), fit: (e) => e.cents === cents || owes(e) === cents }, coin && { say: `${i.currency} ${coin}`, fit: (e) => e.currency === coin }, within(ctx, undefined, i.day));
        const gone = every(ctx, b, "debt", i.about, "what is owed", by);
        if (gone) return gone;
        const e = one(ctx, es, i.about, debtLine(ctx), "such debt", by);
        asked(ctx, "end", e);
        save(drop(b, e));
        return `Deleted, as if it had never been: ${debtLine(ctx)(e)}. (If it was paid, action paid keeps it as settled.)`;
      }
      if (!i.who) throw no("Nothing changed: say who.");
      if (!near) throw no(`Nothing changed: nothing is open with ${i.who}.${people.length ? ` Open: ${[...new Set(es.filter((e) => owes(e) > 0).map((e) => e.who!))].join(", ") || "nothing at all"}.` : ""}`);
      asked(ctx, "done", near);
      own(ctx, i.amount); ownDay(ctx, i.day);
      const said = k.said(ctx), paid = paidWay(said, near);
      if (unpaid(said, near, k.asked?.(ctx))) throw no(`Nothing changed: they did not say that anything was paid. ${standing(es, near)}`);
      let open = openWith(es, near);
      if (!open.length) throw no(`Nothing changed: nothing is open with ${near}.`);
      const ways = new Set(open.map((e) => e.way)), way = given ?? (ways.size === 1 ? [...ways][0]! : paid);
      const even = !way && i.amount === undefined && /\b(?:settled|settle|even|square|quits)\b/i.test(said);
      if (way && paid && paid !== way) throw no(`Nothing changed: they said that ${paid === "to_me" ? `${near} paid them` : `they paid ${near}`}, and that is no payment of what is open. ${standing(es, near)} If it is new money between them, use add; otherwise ask.`);
      if (i.amount === undefined && /\b(?:part|some|half|most|a bit|a little) of (?:it|that|what|the)\b|\bpart(?:ly|ially)\b|\bhalf\b/i.test(said)) throw no("Nothing changed: only a part was paid. Ask how much.");
      if (!way && !even) throw no(`Nothing changed: money is open both ways. ${standing(es, near)} Say way: who paid.`);
      if (way) open = open.filter((e) => e.way === way);
      if (i.about) {
        const about = holding(open, i.about);
        if (about.length) open = about;
        else if (i.amount === undefined && open.length > 1) throw no(`Nothing changed: nothing open with ${near} is for ${q(i.about)}. There is:\n${lines(open.map((e) => `- ${debtLine(ctx)(e)}`))}\nAsk which was paid.`);
      }
      if (!open.length) throw no(`Nothing changed: ${way === "to_me" ? `${near} owes them nothing` : `they owe ${near} nothing`}. ${standing(es, near)}`);
      const currencies = [...new Set(open.map((e) => e.currency!))], named = (i.amount !== undefined && currencySaid(said, i.amount)) || coin || undefined, currency = named ?? (currencies.length === 1 ? currencies[0]! : undefined);
      if (named && !currencies.includes(named)) throw no(`Nothing changed: they said ${i.amount === undefined ? named : sayMoney(centsOf(i.amount), named)}, and what is open is ${saySums(sums(open.map((e) => ({ cents: owes(e), currency: e.currency! }))))}. Ask how much of it that settles.`);
      if (i.amount !== undefined && !currency) throw no(`Nothing changed: money is open in ${currencies.join(" and ")}. Ask in which of them it was paid.`);
      if (currency) open = open.filter((e) => e.currency === currency);
      const due = open.reduce((n, e) => n + owes(e), 0), cents = i.amount === undefined ? undefined : centsOf(i.amount), on = dayOf(i.day, ctx.now(), k.dayZone());
      if (cents !== undefined && cents > due) throw no(`Nothing changed: that is more than the ${sayMoney(due, currency ?? open[0]?.currency ?? "USD")} that is open. Ask what the rest was for.`);
      // The same payment, told twice within a moment, is one.
      const before = es.filter((e) => e.who === near && (!way || e.way === way)).flatMap((e) => e.paid ?? []), newestAt = Math.max(0, ...before.map((p) => p.at ?? 0));
      if (cents !== undefined && !i.again && ctx.now() - newestAt < TWO_MINUTES && before.filter((p) => p.at === newestAt).reduce((n, p) => n + p.cents, 0) === cents) throw no(`Written down already a moment ago: ${sayMoney(cents, currency!)}. ${standing(es, near)} If they mean another payment, call again with again: true.`);
      let left = cents ?? Infinity;
      for (const e of [...open].sort((x, y) => x.on.localeCompare(y.on) || x.at - y.at)) { const part = Math.min(left, owes(e)); if (part > 0) { (e.paid ??= []).push({ on, cents: part, at: ctx.now() }); left -= part; } }
      save(b);
      const what = cents !== undefined ? sayMoney(cents, currency!) : saySums(sums(open.map((e) => ({ cents: e.paid!.at(-1)!.cents, currency: e.currency! }))));
      if (even) return `Written down: settled with ${near}, both ways. ${standing(es, near)}`;
      return `Written down: ${way === "to_me" ? `${near} paid them` : `they paid ${near}`} ${what}${on === today(ctx) ? "" : ` ${sayDay(on, today(ctx))}`}. ${standing(es, near)}`;
    },
  };

  // ---- Spending ----
  const moneyLine = (ctx: ToolContext) => (e: Entry): string => `${sayMoney(e.cents!, e.currency!)}${e.income ? " in" : ""}, ${e.sort}${e.text ? ` (${e.text})` : ""}, ${sayDay(e.on, today(ctx))}`;
  const spentIn = (b: Book, p: Period, sort?: string) => of(b, "money").filter((e) => !e.income && inPeriod(p)(e) && (!sort || e.sort === sort));
  /** Where this month stands against the limits this entry counts for. */
  const limits = (b: Book, e: Pick<Entry, "on" | "sort" | "cents" | "currency">, ctx: ToolContext): string => {
    const month: Period = { from: `${e.on.slice(0, 7)}-01`, to: `${e.on.slice(0, 7)}-31` }, same = (sort?: string) => spentIn(b, month, sort).filter((x) => x.currency === e.currency).reduce((n, x) => n + x.cents!, 0), name = e.on.slice(0, 7) === today(ctx).slice(0, 7) ? "This month" : e.on.slice(0, 7);
    const all = b.budgets.filter((x) => (x.sort === "all" || x.sort === e.sort) && x.currency === e.currency).map((x) => {
      const n = same(x.sort === "all" ? undefined : x.sort), what = x.sort === "all" ? "in all" : `on ${x.sort}`, of = `${sayMoney(n, x.currency)} of the ${sayMoney(x.cents, x.currency)} limit ${what}`;
      return n > x.cents ? ` OVER THE LIMIT: ${of}. Tell them.` : n >= x.cents * 0.8 ? ` Close to the limit: ${of}. Tell them.` : ` ${of}.`;
    });
    return ` ${name}: ${sayMoney(same(e.sort), e.currency!)} on ${e.sort}.${all.join("")}`;
  };
  const spending: Tool<z.infer<typeof spendingIn>> = {
    name: "spending", risk: "reversible", keepsText: true, input: spendingIn,
    description: "The user's own spending as they tell it: write it down, exact totals for any time, monthly limits, a CSV. Not a bank statement.",
    async run(i, ctx) {
      const b = k.load(), es = of(b, "money"), sort = i.category ? sortOf(i.category) : undefined, line = moneyLine(ctx);
      if (i.action === "add") {
        if (!i.amount) throw no("Not written down: no amount was said. Ask.");
        own(ctx, i.amount, i.note); ownSort(ctx, b, sort, i.category); ownDay(ctx, i.day);
        const cents = centsOf(i.amount), currency = currencyIn(ctx, b, i.currency, i.amount), on = dayOf(i.day, ctx.now(), k.dayZone()), kind = sort ?? sortOf(i.note && sortOf(i.note) !== i.note.toLowerCase() ? i.note : undefined);
        const twin = es.find((e) => e.cents === cents && e.currency === currency && e.sort === kind && e.on === on && Boolean(e.income) === Boolean(i.income) && ctx.now() - e.at < TWO_MINUTES);
        if (twin && !i.again) throw no(`Written down already a moment ago: ${line(twin)}. If they mean another one, call again with again: true.`);
        const e = put(ctx, b, "money", { on, text: i.note ?? "", cents, currency, sort: kind, ...(i.income ? { income: true as const } : {}) });
        save(b);
        return `Written down: ${line(e)}.${i.income ? "" : limits(b, e, ctx)}`;
      }
      if (i.action === "budget") {
        const name = !i.category || /^(?:all|overall|total|everything)$/i.test(i.category) ? "all" : sort!;
        if (i.amount === undefined) {
          const month = today(ctx).slice(0, 7);
          return b.budgets.length ? b.budgets.map((x) => { const n = spentIn(b, { from: `${month}-01`, to: `${month}-31` }, x.sort === "all" ? undefined : x.sort).filter((e) => e.currency === x.currency).reduce((s, e) => s + e.cents!, 0); return `- ${x.sort === "all" ? "in all" : x.sort}: ${sayMoney(n, x.currency)} of ${sayMoney(x.cents, x.currency)} this month${n > x.cents ? ", over it" : `, ${sayMoney(x.cents - n, x.currency)} left`}`; }).join("\n") : "No limit is set.";
        }
        asked(ctx, "change", `${name} budget limit`);
        const had = b.budgets.find((x) => x.sort === name);
        if (i.amount === 0) { if (!had) throw no(`Nothing changed: there is no limit ${name === "all" ? "in all" : `for ${name}`}.`); save({ ...b, budgets: b.budgets.filter((x) => x !== had) }); return `The limit ${name === "all" ? "in all" : `for ${name}`} is gone.`; }
        own(ctx, i.amount); ownSort(ctx, b, name === "all" ? undefined : name, i.category);
        const made = { sort: name, cents: centsOf(i.amount), currency: currencyIn(ctx, b, i.currency, i.amount) };
        const next = { ...b, budgets: [...b.budgets.filter((x) => x !== had), made] };
        save(next);
        const month = today(ctx).slice(0, 7), n = spentIn(next, { from: `${month}-01`, to: `${month}-31` }, name === "all" ? undefined : name).filter((e) => e.currency === made.currency).reduce((s, e) => s + e.cents!, 0);
        return `The limit is ${sayMoney(made.cents, made.currency)} a month ${name === "all" ? "in all" : `for ${name}`}${had ? ` (before: ${sayMoney(had.cents, had.currency)})` : ""}. So far this month: ${sayMoney(n, made.currency)}. I say so when it comes close.`;
      }
      if (i.action === "change" || i.action === "remove") {
        // "Coffee" is no name for everything that was eaten out.
        const raw = i.category?.toLowerCase(), same = raw && (isSort(raw) || raw === sort || stem(raw) === stem(sort!)), cents = i.amount && Math.round(i.amount * 100), coin = i.currency && moneyCode(i.currency);
        const by = i.action === "change" ? [] : fields(raw && { say: raw, fit: (e) => (same ? e.sort === sort : holding([e], raw).length > 0) }, i.note && { say: i.note, fit: (e) => holding([e], i.note!).length > 0 }, cents && { say: String(i.amount), fit: (e) => e.cents === cents }, coin && { say: `${i.currency} ${coin}`, fit: (e) => e.currency === coin }, i.income !== undefined && { say: i.income ? "income" : "expenses", fit: (e) => Boolean(e.income) === i.income }, within(ctx, i.period, i.day));
        const gone = i.action === "remove" && every(ctx, b, "money", i.which, "their spending", by);
        if (gone) return gone;
        const day = i.day && dayOf(i.day, ctx.now(), k.dayZone()), e = one(ctx, es, i.which, line, "spending written down", by, (x) => x.sort === sort || x.on === day || Boolean(i.note && holding([x], i.note).length)), was = line(e);
        asked(ctx, i.action === "remove" ? "end" : "change", e);
        if (i.action === "remove") { const next = drop(b, e); save(next); return `Deleted: ${was}.${limits(next, e, ctx)}`; }
        own(ctx, i.amount, i.note); ownSort(ctx, b, sort, i.category); ownDay(ctx, i.day);
        if (i.amount) { e.cents = centsOf(i.amount); if (i.currency || currencySaid(k.said(ctx), i.amount)) e.currency = currencyIn(ctx, b, i.currency, i.amount); }
        if (sort) e.sort = sort;
        if (i.note) e.text = i.note;
        if (i.day) e.on = dayOf(i.day, ctx.now(), k.dayZone());
        if (i.income !== undefined) { if (i.income) e.income = true; else delete e.income; }
        if (line(e) === was) throw no("Nothing changed: say what is to be different.");
        save(b);
        return `Changed: ${was} is now ${line(e)}.${limits(b, e, ctx)}`;
      }
      const p = periodOf(i.period ?? i.day ?? "this month", ctx.now(), k.dayZone()), when = sayPeriod(p, today(ctx));
      const all = es.filter(inPeriod(p)).filter((e) => (!sort || e.sort === sort) && (!i.note || holding([e], i.note).length)).sort((x, y) => x.on.localeCompare(y.on) || x.at - y.at);
      if (!all.length) return `Nothing is written down${sort ? ` for ${sort}` : ""} in ${when}.${es.length ? ` The latest is ${line(newest(es)!)}.` : " Nothing has been written down at all yet."}`;
      k.shows?.(all);
      if (i.action === "export") return k.file(`spending ${p.from === "0001-01-01" ? "all" : `${p.from} to ${p.to}`}.csv`, { columns: ["date", "amount", "currency", "category", "note", "kind"], rows: all.map((e) => [e.on, e.cents! / 100, e.currency!, e.sort!, e.text, e.income ? "income" : "expense"]) });
      const out = all.filter((e) => !e.income), money = (es: readonly Entry[]) => saySums(sums(es.map((e) => ({ cents: e.cents!, currency: e.currency! })))), came = all.filter((e) => e.income);
      const key = i.by === "category" ? (e: Entry) => e.sort! : i.by === "day" ? (e: Entry) => e.on : i.by === "month" ? (e: Entry) => e.on.slice(0, 7) : undefined;
      const groups = key ? [...Map.groupBy(out, key)].map(([name, list]) => ({ name: i.by === "day" ? sayDay(name, today(ctx)) : name, list, n: list.reduce((s, e) => s + e.cents!, 0) })).sort((x, y) => (i.by === "category" ? y.n - x.n : 0)) : [];
      const body = key ? lines(groups.map((g) => `- ${g.name}: ${money(g.list)} (${g.list.length})`)) : lines(all.map((e) => `- ${line(e)}`));
      return shown(all, `${when}${sort ? `, ${sort}` : ""}: ${money(out)} spent in ${out.length} ${out.length === 1 ? "entry" : "entries"}${came.length ? `, ${money(came)} came in` : ""}.\n${body}`);
    },
  };

  // ---- Habits ----
  const habit: Tool<z.infer<typeof habitIn>> = {
    name: "habit", risk: "reversible", keepsText: true, input: habitIn,
    description: "Habits the user tracks: mark one done for a day, streaks, this week against the goal.",
    async run(i, ctx) {
      const b = k.load(), now = ctx.now(), alive = b.habits.filter((h) => !h.gone), names = alive.map((h) => h.name), day = today(ctx);
      const minute = (said: string) => clockOf(said, addDays(day, -1), now, cityZone());
      const shape = (h: Habit): Habit => {
        const days = i.days && weekdays(i.days), off = i.remind_at && /^(?:off|none|no|never)$/i.test(i.remind_at);
        const { days: d0, times: t0, nudge: n0, ...rest } = h;
        const goal = i.times_a_week !== undefined ? (i.times_a_week === 7 ? {} : { times: i.times_a_week }) : i.days ? (days ? { days } : {}) : { ...(d0 ? { days: d0 } : {}), ...(t0 ? { times: t0 } : {}) };
        const nudge = off ? undefined : i.remind_at ? minute(i.remind_at) : n0;
        return { ...rest, ...goal, ...(nudge === undefined ? {} : { nudge }) };
      };
      const about = (h: Habit) => `${sayGoal(h)}${h.nudge === undefined ? "" : `; I ask at ${sayClock(momentOn(day, h.nudge, k.dayZone()), k.dayZone())} on days it is not done yet`}`;
      if (i.action === "show" && !i.name) return alive.length ? alive.map((h) => `- ${sayHabit(b, h, day)}`).join("\n") : "No habit is tracked yet.";
      if (!i.name) { if (alive.length === 1 && i.action !== "start") i = { ...i, name: names[0]! }; else throw no(`Nothing changed: say which habit.${names.length ? ` There is: ${names.join(", ")}.` : ""}`); }
      const said = i.name!, exact = (h: Habit) => h.name.toLowerCase() === said.toLowerCase();
      if (i.action === "start" || i.action === "change") {
        const his = weekdays([k.said(ctx)]) ?? [];
        own(ctx, i.times_a_week === 7 && /\b(?:every ?day|daily)\b/i.test(k.said(ctx)) ? undefined : i.times_a_week); if (!/^(?:off|none|no|never)$/i.test(i.remind_at ?? "")) ownClock(ctx, i.remind_at);
        if (k.tainted(ctx) && i.days && !(weekdays(i.days) ?? []).every((d) => his.includes(d))) notHis(i.days.join(", "));
      }
      if (i.action === "start") {
        own(ctx, said);
        const there = b.habits.find(exact);
        if (there && !there.gone) throw no(`${there.name} is tracked already (${about(there)}). Use change for another goal.`);
        if (alive.length >= 50) throw no("Not started: 50 habits are tracked already.");
        const { gone: _g, ...old } = there ?? { name: said, from: day }, made = shape(old);
        save({ ...b, habits: [...b.habits.filter((h) => h !== there), made] });
        return `${there ? "Tracked again, with what was there before" : "Tracked from today"}: ${made.name}, ${about(made)}.`;
      }
      const found = alive.find(exact) ?? alive.filter((h) => holding([{ id: "", kind: "habit", on: day, at: 0, text: h.name }], said).length).find((_h, _n, all) => all.length === 1) ?? alive.find((h) => h.name === nearest(said, names));
      if (!found) { const near = alike(said, names, 3); throw no(`Nothing changed: no habit ${q(said)} is tracked. ${near.length ? `Did they mean ${near.join(" or ")}?` : names.length ? `There is: ${names.join(", ")}.` : "None is."} Start one only if they ask to track it; you may offer that.`); }
      if (i.action === "show") return sayHabit(b, found, day);
      if (i.action === "stop" || i.action === "change") {
        asked(ctx, i.action === "stop" ? "end" : "change", found.name);
        if (i.action === "stop") { save({ ...b, habits: b.habits.map((h) => (h === found ? { ...h, gone: day } : h)) }); return `${found.name} is not tracked any more. What was marked is kept: "start" brings it back.`; }
        if (i.new_name && b.habits.some((h) => h !== found && h.name.toLowerCase() === i.new_name!.toLowerCase())) throw no(`Nothing changed: there is a habit ${q(i.new_name)} already.`);
        own(ctx, i.new_name);
        const made = { ...shape(found), ...(i.new_name ? { name: i.new_name } : {}) };
        save({ ...b, habits: b.habits.map((h) => (h === found ? made : h)), entries: b.entries.map((e) => (e.kind === "habit" && e.text === found.name ? { ...e, text: made.name } : e)) });
        return `Changed: ${made.name}, ${about(made)}.`;
      }
      const on = dayOf(i.day, now, k.dayZone()), had = b.entries.find((e) => e.kind === "habit" && e.text === found.name && e.on === on);
      if (i.action === "undo") {
        if (!had) throw no(`Nothing changed: ${found.name} was not marked for ${sayDay(on, day)}.`);
        asked(ctx, "change", found.name);
        const next = drop(b, had); save(next);
        return `Taken back for ${sayDay(on, day)}. ${sayHabit(next, found, day)}`;
      }
      asked(ctx, "done", found.name); own(ctx, i.count); ownDay(ctx, i.day);
      if (on < addDays(day, -60)) throw no("Not marked: that is more than 60 days ago. Ask whether they mean that day.");
      if (had && !i.count) return `Marked already for ${sayDay(on, day)}. ${sayHabit(b, found, day)}`;
      if (had && !i.again && now - had.at < TWO_MINUTES && (had.added ?? had.count) === i.count) throw no(`Marked already a moment ago, ${i.count}. If they did as many again, call again with again: true.`);
      if (had) { had.count = (had.count ?? 1) + i.count!; had.added = i.count!; had.at = now; } else put(ctx, b, "habit", { on, text: found.name, ...(i.count ? { count: i.count } : {}) });
      save(b);
      return `Marked for ${sayDay(on, day)}${had ? `, ${had.count} now` : i.count ? `, ${i.count}` : ""}. ${sayHabit(b, found, day)}`;
    },
  };

  // ---- Hours ----
  const LONG = 12 * 60;
  const time: Tool<z.infer<typeof timeIn>> = {
    name: "time_log", risk: "reversible", keepsText: true, input: timeIn,
    description: "Hours the user works on projects or for clients: start, stop and pause a timer, add time, exact totals, a timesheet (CSV). Not a countdown.",
    async run(i, ctx) {
      const b = k.load(), es = of(b, "time"), now = ctx.now(), zone = k.dayZone(), day = today(ctx), projects = [...new Set(es.toSorted((x, y) => y.at - x.at).map((e) => e.text))];
      // Where nobody knows the city, a clock time would be a guess: how long is known all the same.
      const clocks = k.zone() !== undefined, stretch = (e: Entry) => clocks && e.parts?.length ? `${sayClock(e.parts[0]!.from, zone)} to ${e.parts.at(-1)!.to === undefined ? "now" : sayClock(e.parts.at(-1)!.to!, zone)}` : "";
      const line = (e: Entry) => `${e.text}: ${sayMinutes(minutesIn(e, now, zone))}, ${sayDay(e.on, day)}${stretch(e) ? `, ${stretch(e)}` : ""}${e.note ? ` (${e.note})` : ""}${running(e) ? ", still running" : e.open ? ", paused" : ""}`;
      /** "acme" is the Acme proposal, where only one fits. */
      const known = (said: string): string | undefined => { const same = projects.find((p) => p.toLowerCase() === said.toLowerCase()); if (same) return same; const fit = projects.filter((p) => holding([{ id: "", kind: "time", on: day, at: 0, text: p }], said).length); return fit.length === 1 ? fit[0] : nearest(said, projects); };
      const open = es.filter((e) => e.open), runs = open.filter(running), long = (e: Entry) => minutesIn(e, now, zone) > LONG ? ` That is more than 12 hours: ask whether it was left running, and since when they were done (stop or change with to).` : "";
      const todayOn = (project: string) => { const n = es.filter((e) => e.text === project).reduce((s, e) => s + minutesIn(e, now, zone, { from: day, to: day }), 0); return `Today on ${project}: ${sayMinutes(n)}.`; };
      const end = (e: Entry, at: number) => { const last = e.parts!.at(-1)!; if (last.to === undefined) { if (at < last.from) throw no(`Nothing changed: ${e.text} was started at ${sayClock(last.from, zone)}, after that time.`); last.to = at; } delete e.open; };
      const pick = (from: readonly Entry[], what: string): Entry => {
        if (!from.length) throw no(`Nothing changed: ${what}.`);
        if (i.project) { const p = known(i.project), e = from.find((x) => x.text === p); if (!e) throw no(`Nothing changed: ${q(i.project)} is not among them: ${from.map((x) => x.text).join(", ")}.`); return e; }
        if (from.length > 1) throw no(`Nothing changed: say which one: ${from.map((x) => x.text).join(", ")}.`);
        return from[0]!;
      };
      /** A clock time of today that has been, or of last night if today it has not come yet. */
      const been = (said: string): number => {
        const z = cityZone(), at = momentOn(day, clockOf(said, day, now, z), z), before = momentOn(addDays(day, -1), clockOf(said, addDays(day, -1), now, z), z);
        if (at > now && now - before > 12 * 3_600_000) throw no(`Nothing changed: ${sayClock(at, z)} has not come yet. Ask when it was.`);
        return at <= now ? at : before;
      };
      if (i.action === "start") {
        if (!i.project) throw no("Not started: say what they work on.");
        own(ctx, i.project, i.note); ownClock(ctx, i.from);
        const at = i.from ? been(i.from) : now, project = known(i.project) ?? i.project, there = open.find((e) => e.text === project);
        if (there && running(there)) return `${project} is running already${clocks ? `, since ${sayClock(there.parts!.at(-1)!.from, zone)}` : ""}: ${sayMinutes(minutesIn(there, now, zone))}.`;
        const stopped: string[] = [];
        if (!i.both) for (const e of runs) { end(e, Math.max(e.parts!.at(-1)!.from, at)); stopped.push(`${e.text} after ${sayMinutes(minutesIn(e, now, zone))}`); }
        if (there) { there.parts!.push({ from: Math.max(at, there.parts!.at(-1)!.to!) }); save(b); return `${stopped.length ? `Stopped ${stopped.join(" and ")}. ` : ""}Going on with ${project}, ${sayMinutes(minutesIn(there, now, zone))} so far.`; }
        put(ctx, b, "time", { on: dayAt(at, zone), text: project, open: true, parts: [{ from: at }], ...(i.note ? { note: i.note } : {}) });
        save(b);
        return `${stopped.length ? `Stopped ${stopped.join(" and ")}. ` : ""}Timing ${project} from ${clocks ? sayClock(at, zone) : "now"}.`;
      }
      if (i.action === "stop" || i.action === "pause" || i.action === "resume") {
        const e = i.action === "resume" ? pick(open.filter((x) => !running(x)), "nothing is paused") : pick(i.action === "pause" ? runs : runs.length ? runs : open, "no timer is running");
        if (!clocked(k.said(ctx), e.text)) asked(ctx, i.action === "stop" ? "done" : "change", e.text);
        own(ctx, i.note); ownClock(ctx, i.to);
        if (i.action === "resume") { e.parts!.push({ from: now }); save(b); return `${e.text} is running again, ${sayMinutes(minutesIn(e, now, zone))} so far.`; }
        const at = i.to ? been(i.to) : now;
        if (i.action === "pause") { end(e, at); e.open = true; save(b); return `Paused ${e.text} at ${sayMinutes(minutesIn(e, now, zone))}.`; }
        const warn = i.to ? "" : long(e);
        end(e, at); if (i.note) e.note = i.note;
        save(b);
        return `Stopped ${e.text}: ${sayMinutes(minutesIn(e, now, zone))}. ${todayOn(e.text)}${warn}`;
      }
      if (i.action === "now") return open.length ? open.map((e) => `- ${e.text}: ${sayMinutes(minutesIn(e, now, zone))}, ${running(e) ? `running${clocks ? ` since ${sayClock(e.parts!.at(-1)!.from, zone)}` : ""}${e.on === day ? "" : `, started ${sayDay(e.on, day)}`}` : "paused"}.${running(e) ? long(e) : ""}`).join("\n") : `No timer is running.${es.length ? ` The last was ${line(newest(es)!)}.` : ""}`;
      /** From and to on one day, or into the next one. */
      const between = (on: string, from: string, to: string): { from: number; to: number } => {
        const z = cityZone(), a = momentOn(on, clockOf(from, on, now, z), z);
        let e = momentOn(on, clockOf(to, on, now, z), z);
        const m = /^(\d{1,2})(?::(\d\d))?$/.exec(to.trim());
        if (e <= a && m && Number(m[1]) <= 12 && e + 12 * 3_600_000 > a) e += 12 * 3_600_000; // "from 11 to 1"
        if (e <= a) e = momentOn(addDays(on, 1), clockOf(to, on, now, z), z);
        if (e > now) throw no(`Not written down: ${sayClock(e, z)} on ${sayDay(dayAt(e, z), day)} has not come yet.`);
        if (e - a > 24 * 3_600_000) throw no("Not written down: that is more than a day.");
        return { from: a, to: e };
      };
      const clash = (p: { from: number; to: number }, not?: Entry) => es.find((e) => e !== not && e.parts?.some((x) => x.from < p.to && (x.to ?? now) > p.from));
      if (i.action === "add") {
        if (!i.project) throw no("Not written down: say what they worked on.");
        own(ctx, i.project, i.note); ownMinutes(ctx, i.minutes); ownClock(ctx, i.from, i.to); ownDay(ctx, i.day);
        const on = dayOf(i.day, now, zone), project = known(i.project) ?? i.project;
        if (!(i.from && i.to) && !i.minutes) throw no("Not written down: say how long (minutes), or from when to when.");
        const p = i.from && i.to ? between(on, i.from, i.to) : undefined, other = p && !i.again ? clash(p) : undefined;
        if (other) throw no(`Not written down: at that time there is already ${line(other)}. Ask; if they want both, call again with again: true.`);
        if (!p && !i.again && es.some((e) => e.text === project && e.on === on && e.mins === i.minutes && now - e.at < TWO_MINUTES)) throw no("Written down already a moment ago. If they mean another one, call again with again: true.");
        const e = put(ctx, b, "time", { on, text: project, ...(p ? { parts: [p] } : { mins: i.minutes! }), ...(i.note ? { note: i.note } : {}) });
        save(b);
        return `Written down: ${line(e)}.`;
      }
      if (i.action === "change" || i.action === "remove") {
        const p = i.project && known(i.project), by = i.action === "change" ? [] : fields(i.project && { say: `${i.project}${p ? ` ${p}` : ""}`, fit: (e) => e.text === p }, i.minutes && { say: `${i.minutes} minutes`, fit: (e) => minutesIn(e, now, zone) === i.minutes }, i.note && { say: i.note, fit: (e) => holding([e], i.note!).length > 0 }, within(ctx, i.period, i.day));
        const gone = i.action === "remove" && every(ctx, b, "time", i.which, "their hours", by);
        if (gone) return gone;
        const on = i.day && dayOf(i.day, now, zone), e = one(ctx, es, i.which, line, "time written down", by, (x) => (p ? x.text === p : x.on === on)), was = line(e);
        asked(ctx, i.action === "remove" ? "end" : "change", e);
        if (i.action === "remove") { save(drop(b, e)); return `Deleted: ${was}.`; }
        own(ctx, i.project, i.note); ownMinutes(ctx, i.minutes); ownClock(ctx, i.from, i.to); ownDay(ctx, i.day);
        if (i.project) e.text = projects.find((p) => p.toLowerCase() === i.project!.toLowerCase()) ?? i.project;
        if (i.note) e.note = i.note;
        if (i.minutes) { e.mins = i.minutes; delete e.parts; delete e.open; }
        if (i.from || i.to) {
          if (!e.parts?.length && !(i.from && i.to)) throw no("Nothing changed: no clock times were kept for this one. Give both from and to, or minutes.");
          const on = i.day ? dayOf(i.day, now, zone) : e.on, z = cityZone(), hhmm = (t: number) => new Date(t).toLocaleTimeString("en-GB", { timeZone: z, hour: "2-digit", minute: "2-digit" }), first = e.parts?.[0], last = e.parts?.at(-1);
          const p = between(on, i.from ?? hhmm(first!.from), i.to ?? hhmm(last!.to ?? now));
          const pauses = (e.parts ?? []).slice(1).length && !i.day ? e.parts!.map((x, n, all) => ({ from: n === 0 ? p.from : x.from, to: n === all.length - 1 ? p.to : x.to! })).filter((x) => x.to > x.from) : [p];
          const other = i.again ? undefined : clash(p, e);
          if (other) throw no(`Nothing changed: at that time there is already ${line(other)}. If they want both, call again with again: true.`);
          e.parts = pauses; delete e.open; delete e.mins; e.on = dayAt(p.from, zone);
        } else if (i.day) {
          const on = dayOf(i.day, now, zone);
          if (e.parts?.length) { const by = momentOn(on, 0, zone) - momentOn(e.on, 0, zone); e.parts = e.parts.map((x) => ({ from: x.from + by, ...(x.to === undefined ? {} : { to: x.to + by }) })); }
          e.on = on;
        }
        if (line(e) === was) throw no("Nothing changed: say what is to be different.");
        save(b);
        return `Changed: ${was} is now ${line(e)}.`;
      }
      const p = periodOf(i.period ?? i.day ?? "this week", now, zone), when = sayPeriod(p, day), project = i.project ? known(i.project) : undefined;
      if (i.project && !project) return `No time is written down for ${q(i.project)}.${projects.length ? ` There is: ${projects.slice(0, 20).join(", ")}.` : ""}`;
      const all = es.filter((e) => (!project || e.text === project) && minutesByDay(e, now, zone).some((x) => x.day >= p.from && x.day <= p.to)).sort((x, y) => x.on.localeCompare(y.on) || x.at - y.at);
      if (!all.length) return `No time is written down${project ? ` for ${project}` : ""} in ${when}.${es.length ? ` The last was ${line(newest(es)!)}.` : ""}`;
      k.shows?.(all);
      if (i.action === "export") {
        const at = (t: number | undefined) => t === undefined || !clocks ? "" : new Date(t).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
        return k.file(`timesheet ${p.from === "0001-01-01" ? "all" : `${p.from} to ${p.to}`}.csv`, { columns: ["date", "project", "start", "end", "duration", "hours", "note"], rows: all.map((e) => { const m = minutesIn(e, now, zone, p); return [e.on, e.text, at(e.parts?.[0]?.from), at(e.parts?.at(-1)?.to), `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`, Math.round(m / 0.6) / 100, [e.note, running(e) ? "still running" : ""].filter(Boolean).join("; ")]; }) });
      }
      const total = all.reduce((n, e) => n + minutesIn(e, now, zone, p), 0), by = new Map<string, number>();
      for (const e of all) for (const x of minutesByDay(e, now, zone)) if (x.day >= p.from && x.day <= p.to) { const key = i.by === "day" ? x.day : e.text; by.set(key, (by.get(key) ?? 0) + x.minutes); }
      const rows = i.by || !project ? [...by].sort((x, y) => (i.by === "day" ? x[0].localeCompare(y[0]) : y[1] - x[1])).map(([n, m]) => `- ${i.by === "day" ? sayDay(n, day) : n}: ${sayMinutes(m)}`) : all.map((e) => `- ${line(e)}`);
      const live = all.filter(running);
      return shown(all, `${project ?? "All projects"}, ${when}: ${sayMinutes(total)} in ${all.length} session${all.length === 1 ? "" : "s"}${live.length ? ` (with ${live.map((e) => e.text).join(" and ")} still running)` : ""}.\n${lines(rows)}${live.map(long).join("")}`);
    },
  };

  // ---- Saved links ----
  const links: Tool<z.infer<typeof linksIn>> = {
    name: "saved_links", risk: "reversible", keepsText: true, input: linksIn,
    description: "Pages, videos and articles the user saves for later: save a link, find it by what it is about, mark it read.",
    async run(i, ctx) {
      const b = k.load(), es = of(b, "link"), day = today(ctx), unread = (x: readonly Entry[]) => x.filter((e) => !e.read).length;
      /** Words somebody else wrote stand only in a list that is marked as such; anywhere else the site does. */
      const title = (e: Entry) => (e.foreign ? siteOf(e.url!) : e.text), line = (e: Entry, name = title(e)) => `${name}${siteOf(e.url!) === name ? "" : ` (${siteOf(e.url!)})`}, saved ${sayDay(e.on, day)}${e.read ? ", read" : ""}${e.tags?.length ? `, ${e.tags.map((t) => `#${t}`).join(" ")}` : ""}${e.note ? `: ${e.note}` : ""}`;
      if (i.action === "save") {
        if (!i.url) throw no("Not saved: which link? Ask for it.");
        const { url, key } = linkOf(i.url), tags = (i.tags ?? []).map((t) => t.toLowerCase().replace(/^#/, "")), had = es.find((e) => linkOf(e.url!).key === key);
        if (had) {
          const more = tags.filter((t) => !had.tags?.includes(t));
          if (more.length || (i.note && !had.note)) { own(ctx, ...more, i.note); if (more.length) had.tags = [...(had.tags ?? []), ...more]; if (i.note && !had.note) had.note = i.note; save(b); return `Saved already on ${sayDay(had.on, day)}; I added what is new: ${line(had)}.`; }
          return `Saved already on ${sayDay(had.on, day)}: ${line(had)}.`;
        }
        // An address out of a page or a mail may be kept, it is never opened by itself; its words stay somebody else's.
        const foreign = k.tainted(ctx), said = k.said(ctx), ours = (w: string | undefined) => !foreign || (w !== undefined && inUsersWords(w, said));
        const e = put(ctx, b, "link", { on: day, text: i.title && ours(i.title) ? i.title : titleOf(url), url, ...(tags.filter(ours).length ? { tags: tags.filter(ours) } : {}), ...(i.note && ours(i.note) ? { note: i.note } : {}), ...(foreign && !said.includes(i.url.trim()) ? { foreign: true as const } : {}) });
        save(b);
        return `Saved: ${line(e)}. ${unread(of(b, "link"))} unread now.${/[?&](?:token|key|sig(?:nature)?|auth|access_token|code|password)=/i.test(url) ? " The address carries a key of its own, so whoever has it can open the page. Tell them." : ""}`;
      }
      if (i.action === "show") {
        const tag = i.tags?.map((t) => t.toLowerCase().replace(/^#/, "")), about = es.filter((e) => (!tag?.length || tag.every((t) => e.tags?.includes(t)))), fit = i.words ? holding(about, i.words) : about;
        const state = i.state ?? (i.words || tag?.length ? "all" : "unread"), all = fit.filter((e) => state === "all" || Boolean(e.read) === (state === "read")).sort((x, y) => y.at - x.at);
        if (!es.length) return "No link is saved yet.";
        if (!all.length) return `No ${state === "all" ? "" : `${state} `}saved link${i.words ? ` about ${q(i.words)}` : ""}. There are ${es.length} saved, ${unread(es)} unread.`;
        const some = all.slice(0, i.most ?? 20);
        return shown(some, `${some.map((e) => `- ${line(e, e.text)}\n  ${e.url}`).join("\n")}${all.length > some.length ? `\n… and ${all.length - some.length} more.` : ""}`);
      }
      const tag = i.tags?.map((t) => t.toLowerCase().replace(/^#/, "")), by = fields(tag?.length && { say: tag.join(" "), fit: (e) => tag.every((t) => e.tags?.includes(t)) }, i.state && i.state !== "all" && { say: i.state, fit: (e) => Boolean(e.read) === (i.state === "read") });
      const gone = i.action === "remove" && every(ctx, b, "link", i.words, "their saved links", by);
      if (gone) return gone;
      let key: string | undefined; try { key = i.url && linkOf(i.url).key; } catch { /* by its words then */ }
      const e = es.find((x) => key && linkOf(x.url!).key === key) ?? one(ctx, es, i.words ?? i.title ?? i.url, (x) => line(x), "saved link", i.action === "remove" ? by : []);
      if (i.action === "remove") { asked(ctx, "end", e); save(drop(b, e)); return `Deleted: ${line(e)}.`; }
      if (i.action === "read") e.read = true; else delete e.read;
      save(b);
      return `Marked as ${i.action}: ${title(e)}. ${unread(es)} unread now.`;
    },
  };

  // ---- Journal ----
  const journal: Tool<z.infer<typeof journalIn>> = {
    name: "journal", risk: "reversible", keepsText: true, input: journalIn,
    description: "The user's diary, by day. For what happened and how it was; a fact to know later goes to remember.",
    async run(i, ctx) {
      const b = k.load(), es = of(b, "journal"), now = ctx.now(), zone = k.dayZone(), day = today(ctx), line = (e: Entry) => `${sayDay(e.on, day)}: ${e.text.replace(/\s+/g, " ").slice(0, 160)}`;
      if (i.action === "write") {
        if (!i.text) throw no("Not written: say what goes into the journal.");
        own(ctx, i.text, ...(i.tags ?? [])); ownDay(ctx, i.day);
        const on = dayOf(i.day, now, zone), tags = (i.tags ?? []).map((t) => t.toLowerCase().replace(/^#/, ""));
        if (es.some((e) => e.on === on && e.text === i.text && now - e.at < 10 * 60_000)) return `That is in the journal for ${sayDay(on, day)} already.`;
        put(ctx, b, "journal", { on, text: i.text, ...(tags.length ? { tags } : {}) });
        save(b);
        return `Written into the journal for ${sayDay(on, day)}${on === day && k.zone() ? `, ${sayClock(now, zone)}` : ""}.`;
      }
      if (i.action === "change" || i.action === "remove") {
        const tag = i.tags?.map((t) => t.toLowerCase().replace(/^#/, "")), taken = i.action === "remove", by = fields(taken && tag?.length && { say: tag.join(" "), fit: (e) => tag.every((t) => e.tags?.includes(t)) }, i.which && i.words && { say: i.words, fit: (e) => holding([e], i.words!).length > 0 }, (taken || !i.which) && within(ctx, i.period, i.day));
        const gone = taken && every(ctx, b, "journal", i.which ?? i.words, "their journal", by);
        if (gone) return gone;
        const on = i.day ? dayOf(i.day, now, zone) : undefined, e = one(ctx, es, i.which ?? i.words, line, "journal entry", by);
        asked(ctx, i.action === "remove" ? "end" : "change", e);
        if (i.action === "remove") { save(drop(b, e)); return `Deleted from the journal: ${line(e)}`; }
        own(ctx, i.text, ...(i.tags ?? [])); ownDay(ctx, i.which && i.day);
        if (!i.text && !i.tags && !(on && i.which)) throw no("Nothing changed: say what is to be different.");
        if (i.text) e.text = i.text;
        if (i.tags) e.tags = i.tags.map((t) => t.toLowerCase().replace(/^#/, ""));
        if (on && i.which) e.on = on;
        save(b);
        return `Changed in the journal: ${line(e)}`;
      }
      const about = Boolean(i.words || i.tags?.length), p = periodOf(i.period ?? i.day ?? (about ? "all" : "last 7 days"), now, zone), tag = i.tags?.map((t) => t.toLowerCase().replace(/^#/, ""));
      const fit = es.filter(inPeriod(p)).filter((e) => !tag?.length || tag.every((t) => e.tags?.includes(t))), all = (i.words ? holding(fit, i.words) : fit).sort((x, y) => x.on.localeCompare(y.on) || x.at - y.at);
      if (!all.length) return `The journal has nothing${i.words ? ` about ${q(i.words)}` : ""} for ${sayPeriod(p, day)}.${es.length ? ` The latest entry is of ${sayDay(newest(es)!.on, day)}.` : " It is empty."}`;
      // By day, the oldest first; what does not fit is what lies furthest back, and that is said.
      const some: Entry[] = []; let room = TEXT_MOST;
      for (const e of all.toReversed()) { if (some.length && room < e.text.length) break; some.unshift(e); room -= e.text.length + 20; }
      const body = [...Map.groupBy(some, (e) => e.on)].map(([on, list]) => `${sayDay(on, day)}\n${list.map((e) => `- ${e.text}${e.tags?.length ? ` ${e.tags.map((t) => `#${t}`).join(" ")}` : ""}`).join("\n")}`).join("\n");
      return shown(some, `${body}${some.length < all.length ? `\n${all.length - some.length} earlier entries are left out: ask for a shorter time.` : ""}`);
    },
  };
  // Looking changes nothing: no "I did that" and nothing to undo.
  const looks = (i: { action?: string; amount?: number }) => i.action === "show" || i.action === "now" || (i.action === "budget" && i.amount === undefined);
  const flat = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase(), rows = (b: Book): Entry[] => [...b.entries, ...[...b.habits.map((h) => h.name), ...b.budgets.map((x) => x.sort)].map((text) => ({ id: "", kind: "habit" as const, on: "", at: 0, text }))];
  /** Whatever a result or a refusal names out of the book is known to the search from then on (E-2243), whichever way it got into the text. */
  const named = (out: string, ...books: Book[]) => {
    const t = flat(out), in_ = (w: string | undefined) => w !== undefined && flat(w).length > 2 && t.includes(flat(w).slice(0, 40));
    k.shows?.(books.flatMap(rows).filter((e) => [e.text, e.who, e.note, ...(e.tags ?? [])].some(in_) || (e.sort !== undefined && !isSort(e.sort) && in_(e.sort))));
  };
  return ([owed, spending, habit, time, links, journal] as Tool<any>[]) // eslint-disable-line @typescript-eslint/no-explicit-any
    .map((t) => ({
      ...t, riskFor: (i: { action?: string; amount?: number }) => (looks(i) ? "read_only" as const : "reversible" as const),
      async run(i: { action?: string; amount?: number }, ctx: ToolContext) {
        if (!k.shows) return t.run(i, ctx);
        const was = k.load(), tell = (out: string) => named(out, was, ...(looks(i) ? [] : [k.load()]));
        try { const out = await t.run(i, ctx); tell(typeof out === "string" ? out : out.text); return out; }
        catch (e) { tell(e instanceof Error ? e.message : ""); throw e; }
      },
    }));
}
export { emptyBook };
