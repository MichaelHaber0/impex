// Which words are the user's own. Only those may be saved, set or passed on without asking: what a model writes can come from
// a page, a quoted message or its own mistake (E-450, ADR-0170). A model seldom repeats the person word for word, though:
// "my sister's bday is march 9" came back as "Sister's birthday is March 9", was "saved as a suggestion" to be confirmed on
// a page iMessage does not have, and was never used (E-1449). So the person's own sentence is what is kept, and what they did
// not say themselves is asked about.
import { zoneOffsetMin } from "../shared/local-time.ts";

const parts = (t: string): string[] => t.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const words = (t: string) => parts(t).filter((w) => w.length > 2);
const numbers = (t: string) => new Set(parts(t).join(" ").match(/\d+/g) ?? []);
const within = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));

/** A text the model writes is the user's only when every content word and every number in it is theirs, from this message. */
export function inUsersWords(memory: string, userText: string): boolean {
  const said = new Set(words(userText)), m = words(memory);
  return m.length > 0 && m.every((w) => said.has(w)) && within(numbers(memory), numbers(userText));
}

export interface Said { text: string; at: number }

/** Words a model adds when it writes a fact down. */
const ADDED = new Set("user users the has have had are was his her their they with and that this for from name named called wants likes prefers".split(" "));
export const SHORT: Record<string, string> = { bday: "birthday", combo: "combination", appt: "appointment", fav: "favorite", favourite: "favorite" };
/** The same word, also as "lives" and "live". */
export const like = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) > 2 && Math.abs(a.length - b.length) <= 3 && (a.startsWith(b) || b.startsWith(a)));
/** Is a word one of these, also as "lives" and "live" (up to three letters more or less)? A look or two for each, however many words there are (E-1751). */
export function oneOf(words: readonly string[]): (word: string) => boolean {
  const whole = new Set(words), shorter = new Set<string>();
  const cut = (w: string) => [1, 2, 3].filter((n) => w.length - n > 2).map((n) => w.slice(0, -n));
  for (const w of whole) for (const c of cut(w)) shorter.add(c);
  return (word) => whole.has(word) || shorter.has(word) || cut(word).some((c) => whole.has(c));
}
const content = (t: string) => words(t).filter((w) => !/\d/.test(w)).map((w) => SHORT[w] ?? w);

/** "can you remember that ...": the request, not the fact. */
const REQUEST = /^(?:(?:hey|hi|ok(?:ay)?|also|and|so|oh|btw|impex|please|pls|plz|can|could|will|would|u|you)\b[\s,]*)*(?:remember|note|save|keep in mind|don'?t forget|make a note|write down)\b(?:\s+(?:that|this|for me|of|down))*[\s:,-]*/i;
const QUESTION = /\?\s*$|^(?:what|when|where|who|which|why|how|is|are|do|does|did|can|could|would|will|should)(?:'?s)?\b/i;
/** Said of a day, so it needs the day it was said. */
const WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day", MONTH = "january|february|march|april|may|june|july|august|september|october|november|december";
const RELATIVE = new RegExp(`\\b(?:today|tonight|tomorrow|tmrw|yesterday|${WEEKDAY}|(?:this|next|last|coming) (?:week|weekend|month|year|morning|afternoon|evening|night|${MONTH})|in (?:an?|a few|\\d+|two|three|four|five|six) (?:days?|weeks?|months?|years?))\\b`, "i");
const DATE = new RegExp(`^(?:${WEEKDAY}|${MONTH})$`);
const COUNTED = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|half|quarter|noon|midnight)\b/i;
const LONG = 400;

/** A sentence as something to keep: without the request to remember it; "" for a question. */
function statement(sentence: string): string {
  const fact = sentence.trim().replace(REQUEST, "");
  if (fact !== sentence.trim()) return QUESTION.test(fact.replace(/\?\s*$/, "")) ? "" : fact.replace(/\s*\?\s*$/, "");
  return QUESTION.test(fact) ? "" : fact;
}

/**
 * The person's own sentences that a model's note is made of, or undefined when they did not say it. `said`: this message
 * first, then earlier ones, newest first. In this message half of the note's words are enough, since it asks to remember
 * something; in an earlier one, or when `strict` (outside text was read), only one in four may be the model's: "remember that"
 * can mean what IMPEX wrote. A number the person did not say makes it another fact, or a wrong one.
 */
export function ownSentence(note: string, said: readonly Said[], strict: boolean, zone: string | undefined): string | undefined {
  const about = content(note).filter((w) => !ADDED.has(w)), noted = oneOf(about), n = numbers(note);
  for (const [i, { text, at }] of said.entries()) {
    const own = text.replace(/\[(?:Voice note|picture|file [^[\]]*)\]\s?/g, "").split(/(?<=[.!?])\s+|\n+/).map(statement)
      .filter((s) => { const d = numbers(s); return content(s).some(noted) || [...n].some((x) => d.has(x)); }).join(" ");
    if (!own || own.length > LONG) continue;
    const dated = RELATIVE.test(own), d = numbers(own);
    const need = about.filter((w) => !dated || !DATE.test(w)), theirs = need.filter(oneOf(content(own)));
    if (!theirs.length || theirs.length < need.length * (i || strict ? 0.75 : 0.5)) continue;
    if (!within(n, d) && !((dated || COUNTED.test(own)) && within(d, n))) continue;
    if (!dated) return own;
    const day = new Date(at + (zone ? zoneOffsetMin(zone, at) * 60_000 : 0));
    return `${own} (said on ${day.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" })})`;
  }
  return undefined;
}

const NOW = "(?:the )?user (?:has |had |just |is |was |also )*";
const ASKED = new RegExp(`^${NOW}(?:ask(?:ed|s|ing)|inquir(?:ed|es|ing)|wonder(?:ed|s|ing)) (?:me |you |impex )?(?:about|whether|if|how|what|when|where|who|why|which)\\b`, "i");
const ORDERED = new RegExp(`^${NOW}(?:request(?:ed|s|ing)?|ask(?:ed|s|ing) (?:me |you |impex )?(?:for|to))\\b`, "i");
/**
 * "User asked about the weather", "User requested a road trip plan as a PDF": what is wanted now, which is no fact about the
 * person, though a small model writes it down as one (E-1788). "User asked to be called Mike" is one. `work`: the message
 * asks for a file or a long text.
 */
export const asksForNow = (note: string, work: boolean): boolean => ASKED.test(note) || (work && ORDERED.test(note));

const YES = /^\s*(?:y|yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead|s[ií]|oui|ja|👍)(?:[\s,]+(?:yes|please|thanks|thank you|do it|do|go ahead|remember (?:it|that)|sure))*\s*[.!👍]*\s*$/iu;
/** Nothing but a yes. */
export const plainYes = (text: string): boolean => YES.test(text.replace(/^\[Voice note\] /, ""));

const quoted = (notes: readonly string[]) => notes.map((n) => `“${n}”`).join(" and ");
/** The question about notes that are not the person's own words: the last line of a reply, so a yes can only mean this. */
export const askToRemember = (notes: readonly string[]): string => `Should I remember this: ${quoted(notes)}? Say yes and I will.`;
/** Under an email draft, where a yes would send it. */
export const notRemembered = (notes: readonly string[]): string => `Not saved, because you didn't say it yourself: ${quoted(notes)}. Tell me in your own words if I should remember it.`;
