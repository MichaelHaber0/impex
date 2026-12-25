// "Did you email Dan?" (E-1531): what asks about something done earlier, and whether a "Yes, I ..." stands in the talk's own record or in
// what was looked up. Pure code.
import { has, wordsIn } from "./word-work.ts";

const DOER = "(?:you|u|we|i|it|the|my|our|that|this|he|she|they)";
const DONE = "(?:sent|done|saved|set|added|booked|scheduled|created|deleted|removed|updated|changed|fixed|e-?mailed|texted|paid|ordered|posted|published|installed|cancell?ed|finished|deployed)";
const PAST = new RegExp(`^\\W*(?:(?:hey|hi|so|ok(?:ay)?|wait|and|but|impex|yo|um)[\\s,]+)*(?:(?:did|didn['’]?t|have|haven['’]?t|had|hadn['’]?t|has|hasn['’]?t) ${DOER}\\b(?! (?:know|heard|time|a|any|to)\\b)`
  + `|(?:was|were|is|are|isn['’]?t|wasn['’]?t|aren['’]?t) (?:it|that|this|they|(?:the|my|our) [^?\\n]{1,60}?) (?:(?:already|yet|really|actually) )?${DONE}\\b|(?:what|when|who|whom|where|why|how many|how much|which [^?\\n]{1,30}?) (?:did|have|had) ${DOER}\\b)`, "i");

/** "Did you email Dan?", "is my reminder set": asks what was done before, and wants nothing done now. */
export const asksAboutPast = (said: string): boolean => said.length <= 300 && PAST.test(said) && !/\bif (?:not|you (?:haven|didn))\b/i.test(said);

/** Tools that show nothing about what IMPEX did: the clock, sums, public pages. */
export const SHOWS_NOTHING = /^(?:|get_datetime|date_math|calculate|load_tools|update_plan|web_search|fetch_url|wikipedia|wayback|news|read_feed|get_weather)$/;
const FOUND_NOTHING = /^\W*(?:(?:no|none|nothing|0|empty|not found)\b|$)|\b(?:no|0|zero) (?:[\w-]+ ){0,3}(?:results?|match(?:es)?|found|messages?|mails?|e-?mails?|entries|items|tasks?|reminders?|files?|events?|records?)\b|\bnot found\b|\bfound nothing\b/i;
const CLOCK = /(?<!\d)(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b\.?|(?<!\d)(\d{1,2}):(\d\d)(?!\d)/giu;
/** Every question about the past has these; they do not say which thing it is about. */
const ANY_PAST = new Set(("did didnt do does done have havent had hadnt has hasnt was were wasnt werent is are isnt arent you your u we i me my mine it its the a an that this these those they them he him his she her our to of for from on in at by with about and or not yet "
  + "already still really actually again just so ok okay hey hi impex please pls what when who whom where why how many much which there all any some one time today yesterday tonight morning afternoon evening night week last earlier before now ever even go went get got make made tell told say said ask asked "
  + "send sent email mail text texted message write wrote reply replied remind reminder alarm timer schedule task set save saved add added create created delete deleted remove removed change changed update updated fix fixed book booked order ordered pay paid post posted publish published finish finished note file list").split(" "));
const NO_NAME = /^(?:I|I['’]\w+|AM|PM|IMPEX|Yes|No|Done|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|Gmail|Outlook|WhatsApp|Telegram|iMessage|Google|Calendar|Email)$/;

/**
 * A claim about something done earlier ("Yes, I emailed Dan at 5:02 PM") stands in what was looked up or in the talk's own record: the one the
 * question is about is in it, and so are every name, number and time the claim gives. "No sent mail matches that" shows nothing.
 */
export function standsIn(claim: string, question: string, found: string, about = ""): boolean {
  if (!found.trim()) return false;
  const text = found.toLowerCase(), known = wordsIn(found);
  const asked = (question.match(/[\p{L}\d]+(?:['’-][\p{L}\d]+)*/gu) ?? []).filter((w) => !ANY_PAST.has(w.toLowerCase().replace(/['’]/g, "")));
  if (asked.length && !asked.some((w) => has(known, w) || (w.length >= 3 && text.includes(w.toLowerCase())))) return false;
  const times = [...found.matchAll(CLOCK)], zoned = /\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)\b/.test(found) || /T\d\d:\d\d/.test(found);
  const minute = (m: RegExpMatchArray) => Number(m[2] ?? m[5] ?? 0), hour = (m: RegExpMatchArray) => Number(m[1] ?? m[4]) % 12;
  const said = [...claim.matchAll(CLOCK)];
  if (!said.every((m) => times.some((t) => (m[2] ?? m[5] ? minute(t) === minute(m) : true) && (zoned || hour(t) === hour(m))))) return false;
  const digits = (s: string) => (s.match(/(?<![\p{L}\d])\d+(?:[.,]\d+)*/gu) ?? []).map((n) => n.replace(/[.,]/g, "")), there = new Set([...digits(found), ...(found.match(/\d+/g) ?? [])]);
  const numbers = digits(claim.replace(CLOCK, " ")), rows = found.split(/\n/).filter((l) => l.trim()).length;
  if (!numbers.every((n) => there.has(n) || (n.length <= 2 && Number(n) <= rows))) return false; // "I sent 2 emails": counted, not read
  const names = [...claim.matchAll(/(?<=[^\s.!?:]\s)\p{Lu}[\p{L}'’-]*(?:\s\p{Lu}[\p{L}'’-]*)*/gu)].map((m) => m[0].split(/\s/).filter((w) => !NO_NAME.test(w))).filter((run) => run.length);
  if (!names.every((run) => run.some((w) => text.includes(w.toLowerCase().replace(/['’]s$/, ""))))) return false;
  if (asked.length || said.length || numbers.length || names.length) return true;
  // "Is my reminder set?", "Yes, I set it.": nothing to compare but what kind of thing was looked up.
  const kinds = question.toLowerCase().match(/mail|remind|alarm|timer|schedul|task|text|messag|note|file|list|event|calend|meet|appoint|book|order|pa(?:y|id)|post|publish|deploy|sent|send/g) ?? [];
  return kinds.some((k) => about.toLowerCase().includes(k.replace(/^sen[dt]$/, "sen").replace(/^paid$/, "pay")));
}

/** What a lookup found, as one text, what those tools are for, and whether it was his sent mail that was searched. */
export interface Seen { text: string; about: string; sent?: boolean }
/** What this task's lookups found that can show what was done before; undefined when nothing was looked up. */
export function lookedUp(results: ReadonlyArray<{ tool: string; about: string; text: string; input?: unknown }>): Seen | undefined {
  const real = results.filter((r) => !SHOWS_NOTHING.test(r.tool)), found = real.filter((r) => !FOUND_NOTHING.test(r.text));
  const sent = found.length > 0 && found.every((r) => /sent/i.test(r.tool) || /\b(?:in|label|folder)\W{1,4}sent\b|\bfrom:me\b/i.test(JSON.stringify(r.input) ?? ""));
  return real.length ? { text: found.map((r) => r.text).join("\n"), about: found.map((r) => `${r.tool} ${r.about}`).join("\n"), sent } : undefined;
}

/** What is still there shows no deletion; only a line that says so does. */
const UNDID = /\b(?:delet|remov|cancel|eras|clear|unsubscrib|unfollow|unpublish|uninstall|disconnect|revok)\w*\b|\btook\b[^.!?\n]{0,40}\b(?:off|down|out)\b|\bturned\b[^.!?\n]{0,40}\boff\b/i;
const GONE = /\b(?:deleted|removed|cancell?ed|erased|cleared|unsubscribed|unfollowed|unpublished|uninstalled|disconnected|revoked|trashed|declined|off)\b/i;
const SENT = /\b(?:sent|e-?mailed|mailed|texted|messaged|wrote|replied|answered|forwarded)\b/i;
/** What was paid, booked or bought leaves a payment, a confirmation or an order; the bill or the offer itself is none. */
const PAID = /\bpaid\b/i, PAYMENT = /\b(?:paid|payments?|receipts?|transactions?|charged?|debit(?:ed)?|cleared|posted|settled|transfer(?:red)?)\b/i;
const BOUGHT = /\b(?:booked|reserved|ordered|bought|purchased)\b/i, ORDER = /\b(?:booked|bookings?|reserved|reservations?|confirm(?:ed|ation)|itinerary|e-?tickets?|ordered|order (?:#|no\b|number|placed)|shipped|purchased?|receipts?)\b/i;
/** The line itself says that it did not happen, or not yet. */
const NOT_YET = /\b(?:not (?:yet )?(?:sent|delivered|done|paid|booked)|unsent|undelivered|unpaid|overdue|drafts?|pending|failed)\b/i;
/**
 * Whether what was looked up shows the claim itself, not only the thing it is about: a dentist appointment in the calendar does not show that it
 * was cancelled, and a mail from Dan is none to Dan. A search of the sent mail shows what was sent; else the line has to say to whom.
 */
export function lookupShows(claim: string, question: string, seen: Seen): boolean {
  const lines = seen.text.split("\n").filter((line) => !NOT_YET.test(line)), rows = (UNDID.test(claim) ? lines.filter((line) => GONE.test(line)) : lines).join("\n");
  if (!standsIn(claim, question, rows, seen.about) || (PAID.test(claim) && !PAYMENT.test(rows))) return false;
  if (BOUGHT.test(claim) && !ORDER.test(rows) && !/calendar/i.test(seen.about)) return false;
  if (!SENT.test(claim) || seen.sent) return true;
  const to = [...rows.matchAll(/(?<![\p{L}\d])(?:to|cc)(?![\p{L}\d])[^\n|;]{0,80}/giu)].map((m) => m[0]).join("\n");
  return to !== "" && standsIn(claim.replace(CLOCK, " ").replace(/\d+/g, " "), question, to, seen.about);
}
