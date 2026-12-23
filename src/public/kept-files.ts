// A document stays with its conversation (E-1441, ADR-0366). Its text used to reach the model only in the message that
// carried it, so the next question about it was answered from imagination, in the voice of someone who had read it. Now
// the text is kept the way messages are (sealed, counted, exported, deleted with the chat) and the model opens it again
// with read_file. It is still somebody else's text: wrapped as untrusted, and the turn that reads it is tainted.
import { z } from "zod";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import type { KeptFile, Tenant } from "./tenant-store.ts";
import type { WebTurn } from "./web.ts";

/** The newest files of a conversation, the most text kept of each, and for how long. */
export const KEPT_FILES = { count: 5, chars: 100_000, days: 90 };
/** What the model sees of a file in the message that carries it. */
const FIRST_CHARS = 20_000;
/** What one read_file gives: together with the rest of the request it still fits a free model's minute (E-1367). */
const READ_CHARS = 9_000;

const COMMON = new Set("the and for are was with that this these those what when where which who why how does did can could should would will you your about from into have has had its is it in of on or to an as at be by do if me my we our us not any all there their they say says said tell file document doc page part much many need ok okay".split(" "));
const fold = (t: string) => t.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
/** "Subletting", "sublets" and "sublet" are one word here. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ies|ing|ed|es|s|y)$/, "") : w.length === 4 ? w.replace(/s$/, "") : w).replace(/([bdgklmnprt])\1$/, "$1");
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const holds = (word: string) => (UNSPACED.test(word) ? (text: string) => text.includes(word) : ((re) => (text: string) => re.test(text))(new RegExp(`(?<![\\p{L}\\p{N}])${word}`, "u")));

const BLOCK = 500, HEADING = 80;
/** The text as paragraphs of at most BLOCK characters, cut where a line or a sentence ends. Together they are the text. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  for (let from = 0; from < text.length;) {
    const blank = text.indexOf("\n\n", from);
    let to = blank < 0 ? text.length : blank + 2;
    if (to - from > BLOCK) {
      const part = text.slice(from, from + BLOCK);
      const end = Math.max(part.lastIndexOf("\n"), part.lastIndexOf(". ") + 1);
      to = from + (end > BLOCK / 4 ? end + 1 : BLOCK);
    }
    out.push(text.slice(from, to));
    from = to;
  }
  return out;
}

const wordsIn = (find: string): string[] => [...new Set((fold(find).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length > 2 || /\d/.test(w) || UNSPACED.test(w)) && !COMMON.has(w)).map(stem))].slice(0, 12);
/** What a question about a price or an hour looks for besides its words: an amount, a time of day (E-1627). */
const KINDS: readonly (readonly [RegExp, RegExp])[] = [
  [/[$€£]|\b(?:price\w*|cost\w*|fees?|how much|cheap\w*|budget|afford\w*|rent|salar\w*|pay\w*|deposit)\b/, /[$€£] ?\d|\d ?(?:[€£]|dollars?\b|euros?\b|usd\b|eur\b)/],
  [/\b(?:hours?|open\w*|clos\w+|what time|check-?(?:in|out))\b/, /\b\d{1,2}(?::\d\d)? ?[ap]\.?m\b|\b\d{1,2}:\d\d\b/],
];

/** The whole text when it fits, else its first lines (what it is; a table's column names) and the parts that hold the words. */
export function passages(text: string, find: string, max: number): string {
  if (text.length <= max) return text;
  const found = fitting(text, find, max);
  if (found) return found;
  const why = wordsIn(find).length ? `(None of these words is in the file: ${find.trim().slice(0, 80)}. This is its beginning.)\n` : "";
  return `${why}${text.slice(0, max - why.length - 5)}\n[…]`;
}

/**
 * A long web page: its beginning in one piece (`share` of the room), then the parts further down that fit what is looked for.
 * A review's picks, a shop's hours and a park's fees come late on their page (E-1627).
 */
export function pageParts(text: string, find: string, max: number, share: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.floor(max * share)), at = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1);
  const beginning = cut.slice(0, at > cut.length / 2 ? at + 1 : cut.length), more = fitting(text.slice(beginning.length), find, max - beginning.length);
  return more ? `${beginning}${more}` : `${text.slice(0, max - 5)}\n[…]`;
}
/** The lines that hold two of the words, or the only one. */
export function linesWith(lines: readonly string[], find: string): string[] {
  const has = wordsIn(find).map(holds), need = Math.min(2, has.length);
  return has.length ? lines.filter((l) => { const line = fold(l); return has.filter((h) => h(line)).length >= need; }) : [];
}

/** The first part and the best parts that hold the words, in their order; undefined when none does. */
function fitting(text: string, find: string, max: number): string | undefined {
  const parts = paragraphs(text);
  const folded = parts.map(fold);
  const score = parts.map(() => 0);
  for (const has of [...wordsIn(find).map(holds), ...KINDS.flatMap(([asked, is]) => (asked.test(fold(find)) ? [(p: string) => is.test(p)] : []))]) {
    const hits = folded.flatMap((p, i) => (has(p) ? [i] : []));
    for (const i of hits) score[i]! += Math.log(1 + parts.length / hits.length); // a rare word says more than one found everywhere
  }
  const best = parts.map((_, i) => i).filter((i) => score[i]! > 0).sort((a, b) => score[b]! - score[a]! || a - b);
  if (!best.length) return undefined;
  const shown = new Set([0]);
  const render = (set: ReadonlySet<number>) => {
    let out = "";
    parts.forEach((p, i) => { if (set.has(i)) out += `${i && !set.has(i - 1) ? "[…]\n" : ""}${p}${p.endsWith("\n") || i === parts.length - 1 ? "" : set.has(i + 1) ? "" : "\n"}`; });
    return `${out}${set.has(parts.length - 1) ? "" : "[…]"}`;
  };
  for (const i of best) {
    // A heading brings the text under it, a paragraph the heading over it.
    const more = [i, ...(parts[i]!.length <= HEADING && i + 1 < parts.length ? [i + 1] : []), ...(i > 0 && parts[i - 1]!.length <= HEADING ? [i - 1] : [])];
    const next = new Set([...shown, ...more]);
    if (render(next).length > max) break;
    for (const k of more) shown.add(k);
  }
  return render(shown);
}

/** One part of a long file, for reading on. */
function partOf(text: string, part: number): string {
  const all = Math.ceil(text.length / READ_CHARS);
  if (all === 1) return `${text}\n[That is the whole file.]`; // so that "it says nothing about parking" needs no second look
  if (part > all) return `(The file has ${all} parts.)`;
  return `${text.slice((part - 1) * READ_CHARS, part * READ_CHARS)}${part < all ? `\n[Part ${part} of ${all}. Read on with part ${part + 1}, or look for words with find.]` : ""}`;
}

/** A file as it goes with its own message: whole, or its beginning and how to look at the rest. */
export function firstLook(text: string, kept: boolean): { text: string; whole: boolean } {
  if (text.length <= FIRST_CHARS) return { text, whole: true };
  return { text: `${text.slice(0, FIRST_CHARS)}\n[The file goes on for ${(text.length - FIRST_CHARS).toLocaleString("en-US")} more characters.${kept ? " Call read_file with find to look in all of it." : " Only its beginning was read."}]`, whole: false };
}

/** A file's name as one short line: whoever made the file chose it. */
export const plainName = (name: string) => name.replace(/[\p{C}"“”<>\s]+/gu, " ").trim().slice(0, 60) || "file";

/** Said to the model when files are kept: without it, models answered about a lease they could no longer see. */
export const FILES_SYSTEM = " There are files in this chat, sent by the user or made by you (named under 'Saved context'). You do not see their text now: call read_file before you say anything about what one contains, and never answer about a file from memory or by guessing. To change one you made, read it, then make the whole file again under its name.";
export const NO_FILES_NOW = " You cannot open the user's files for this message: if the answer is in one, say so plainly instead of guessing.";
export const PICTURE_GONE = " You can no longer see a picture from earlier in this chat: when the answer needs another look at it, ask the user to send it again.";

const readInput = z.object({
  name: z.string().max(120).optional().describe("Which file, when there are several."),
  find: z.string().trim().max(200).optional().describe("For a long file: words to look for, as they may be written in it."),
  part: z.number().int().min(1).max(50).optional().describe("For a long file read from start to end: 2 is the next part."),
}).strict();
const forgetInput = z.object({ name: z.string().trim().min(1).max(120) }).strict();
/** The user's own words ask to have something deleted. */
export const ASKS_TO_DELETE = /\b(?:delete|forget|remove|erase|clear|trash|get rid|borra\w*|elimina\w*|olvida\w*|supprime\w*|oublie\w*|l[öo]sch\w*|vergiss)\b/i;

/** The file itself is to go, not something in it: "delete that file", but not "remove the second paragraph of my essay" (E-1782). */
const TEXT_OF = /\b(?:copy|text|scan|version|files?|pdf|document|contents?)\s+of\b/gi, FROM_HERE = /\b(?:from|in|on)\s+(?:here|there|earlier|before|today|yesterday|last\s+\w+|(?:your|this|the|our)\s+(?:chat|memory|notes|side|system|servers?|storage|morning))\b/gi;
const IN_IT = /\b(?:of|from|in|inside|within|on|out|off|del?|du|des|vo[nm]|aus|im|dans|en)\b|\b(?:paragraph|section|sentence|line|page|part|word|title|heading|clause|row|column|table|chapter|bullet|point|name|date|number|intro\w*|conclusion|ending|beginning|typo|mistake)s?\b/i;
export function asksToDeleteFile(words: string): boolean {
  return words.split(/[.!?;\n]+|,\s+|\b(?:and|then|but|y|et|und)\b/i).some((part) => {
    const verb = ASKS_TO_DELETE.exec(part);
    return Boolean(verb) && !IN_IT.test(part.slice(verb!.index + verb![0].length).replace(/^\s*of\b/i, "").replace(TEXT_OF, "").replace(FROM_HERE, ""));
  });
}
const ANY_FILE = /^(?:(?:the|that|this|my|your|a|only|last)\s+)*(?:files?|documents?|docs?|pdfs?|spreadsheets?|sheets?|attachments?|text|it|that|this)$/i;

export function keptFileTools(o: { tenant: Tenant; conversation: string; web: WebTurn; userText: string }): { read: Tool<z.infer<typeof readInput>>; forget: Tool<z.infer<typeof forgetInput>> } {
  const files = () => o.tenant.files(o.conversation);
  /** `sure`: to delete it, where the only file there is does not stand for any name a model gives (E-1782). */
  const pick = (name: string | undefined, sure = false): KeptFile => {
    const all = files();
    const want = name && fold(name).trim();
    const hit = want ? all.find((f) => fold(f.name) === want) ?? (sure && want.length < 3 ? undefined : all.find((f) => fold(f.name).includes(want) || want.includes(fold(f.name).replace(/\.\w{1,5}$/, "")))) : undefined;
    const one = hit ?? (all.length === 1 ? (!sure || ANY_FILE.test(name ?? "") ? all[0] : undefined) : want ? undefined : all[0]); // to read: the only one there is, whatever a model calls it
    if (!one) throw new Error(all.length ? `There is no file with that name. The files in this chat: ${all.map((f) => `“${plainName(f.name)}”`).join(", ")}.` : "There is no file in this chat any more. Ask the user to send it again.");
    return one;
  };
  return {
    read: {
      name: "read_file",
      description: "Open a file from earlier in this chat, sent by the user or made by you, and read its text. For a long file give the words to look for.",
      risk: "read_only", untrustedOutput: true, input: readInput,
      async run({ name, find, part }): Promise<ToolOutput> {
        const f = pick(name);
        const text = o.tenant.fileText(f.id);
        if (text === undefined) throw new Error("That file is gone. Ask the user to send it again.");
        o.web.tainted = true;
        return { text: o.web.wrap(`file ${plainName(f.name)}`, find && !part && text.length > READ_CHARS ? passages(text, find, READ_CHARS) : partOf(text, part ?? 1)) };
      },
    },
    forget: {
      name: "forget_file",
      description: "Delete the text of a file of this chat, when the user asks for it.",
      risk: "reversible", input: forgetInput,
      async run({ name }) {
        // Text in a file or on a page must not be able to delete another one.
        if (!ASKS_TO_DELETE.test(o.userText)) throw new NotAttempted("Not deleted: only the user can ask for that.");
        if (!asksToDeleteFile(o.userText)) throw new NotAttempted("Not deleted: they ask for something in a file to go, not for the file. Read it with read_file, then make the changed file under its name. If they do mean the file itself, ask.");
        const f = pick(name, true);
        o.tenant.forgetFile(f.id);
        return `Deleted “${plainName(f.name)}”. I can't open it any more.`;
      },
    },
  };
}
