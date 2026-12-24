// "I'll remind you at 5" is true only if something waits in the account's queue for five (E-1887). A small model says it, or
// just "Will do!", without having set anything, and the person finds out when nothing comes. The words tell what is spoken of;
// whether it is so is decided by the queue and by what the tools did, never by the words.
import { zoneOffsetMin } from "../shared/local-time.ts";
import { says } from "../shared/typos.ts";
import { calendarSays } from "../shared/weekdays.ts";
import { CORRECTS, minutesIn, NAMES_TIME, SPAN } from "./reminders.ts";

/** A reminder or a repeating job that waits: when it comes next, and a reminder's own words. */
export interface Waiting { at: number; text?: string }

const DAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\b";
/** How long from now: "in 20 minutes", "in like an hour", "in 20" at the end. */
const FROM_NOW = `\\b(?:in|within) (?:(?:like|about|around|just) )?(?:${SPAN}\\b|(?:a (?:few|couple(?: of)?)|\\d+) (?:minutes?|mins?|hours?|days?|weeks?)\\b|\\d{1,3}(?=[.!,]|$))`;
const AT = "(?:\\b(?:at|by|around|before|for) ?|@ ?)(?:\\d{1,2}(?![\\d-]|\\.\\d|:\\d\\d:)|noon\\b|midnight\\b)|\\b\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\b|\\bwhen it['’]?s (?:\\d|noon)";
const TIME = `(?:${AT}|${FROM_NOW}|\\btomorrow\\b(?!['’]?s)|\\btonight\\b|\\blater\\b|\\bon (?:the \\d|${DAY})|\\b${DAY} (?:at|morning|afternoon|evening|night|noon)\\b|\\bthe (?:morning|afternoon|evening|night|day) (?:of|before)\\b|\\b(?:every|each|next|this) (?:\\d+ |other )?(?:hour|minute|day|morning|afternoon|evening|night|week|month|${DAY})s?|\\bdaily\\b|\\b(?:before|after) (?:my|your|the) )`;

// ---- What the person asks for

const KIND = "(?:reminder|alarm|timer)";
const QUESTION = "[\\s,:]*(?:(?:please|pls|plz|again|quickly|real quick)[\\s,:]*)*(?:what|how|who|whose|why|which|where|when|if|whether|of)";
const ORDER = new RegExp([
  `(?<!\\b(?:will|would|did|does|always|never)(?:n['’]?t)? |['’](?:ll|d) )\\bremind (?:me|us)\\b(?!${QUESTION})(?! about\\b(?![^\\n]*${TIME}))`,
  `\\b(?:set|make|create|add|put|schedule|need|want|give|send|get|move|change|push)\\b[^.!?\\n]{0,40}\\b${KIND}s?\\b(?:(?<!s)| (?:for|at|to|every)\\b)`,
  `^\\W*(?:(?:hey|hi|ok|okay|new|quick|an?|another|please|pls)\\W+)*${KIND}\\b(?: (?:at|in|for|on|to|tomorrow|tonight|every)\\b|:)`,
  `\\b(?:(?:text|message|msg|ping|nudge|buzz|hit|alert|notify|call|poke) (?:me|us)(?: up)?|hmu|let me know|(?:shoot|send|drop|give) me an? (?:text|message|ping|nudge|shout|buzz|call|heads[- ]?up)) (?:back )?(?:${AT}|${FROM_NOW}|every\\b|later\\b|(?:tomorrow|tonight) (?:at|to|morning|around)\\b|on ${DAY})`,
  `\\btell me to \\w(?=[^\\n]*${TIME})`, `${TIME}[^.!?\\n]{0,20}\\btell me to \\w`, `\\bmake sure (?:that )?i\\b(?=[^\\n]*${TIME})`,
  "\\bwake me\\b", "\\bdon['’]?t let me forget\\b",
  "(?<!\\p{L})(?:recu[eé]rda(?:me|nos)|av[ií]same|despi[eé]rtame|hazme acordar|ponme un(?:a alarma| recordatorio))(?!\\p{L})",
].join("|"), "iu");
const NO_ORDER = /\b(?:did(?:n['’]?t)?|why|forgot|have|haven['’]?t)\b[^.!?\n]{0,15}\b(?:remind|text(?:ed)? me|message|ping|call|alarm|timer)|^\W*(?:what|how|why|who|which|where|is|are|was|do|does|did)\b[^.!?\n]*\b(?:remind|alarm|timer)|\b(?:cancel|delete|remove|stop|turn off|clear)\b[^.!?\n]{0,30}\b(?:reminders?|alarms?|timers?)\b(?![^\n]*\bremind me\b)/i;
/** The message asks to be reminded, or to have a reminder moved. */
export const asksToBeReminded = (text: string): boolean => says(text, ORDER) && !says(text, NO_ORDER);

const WRITES = /\b(?:write|draft|compose|reword|rephrase|rewrite|translate|proofread|polish|shorten|reply to|respond to|answer (?:him|her|them)|what (?:should|do|can|could) I (?:say|write|reply|text)|(?:text|message|email|letter|note|caption|post|story|poem|script|card|invitation) (?:to|for|that says|saying))\b/i;
const CANCEL = /\b(?:cancel|delete|remove|scrap|drop|turn (?:it |that )?off|never ?mind|nvm|don['’]?t need)\b/i;

// ---- What an answer says

const YOU = "(?:you|u|ya)\\b", NOTE = "(?:reminders?|nudge|heads[- ]?up)\\b", A = "(?:an?|the|that|this|your|my|another)(?: [\\w:'’-]+){0,3}?";
const WILL = "\\b(?:I|we|IMPEX)(?:['’]?ll| will|(?:['’]?m| am|['’]?re| are| is) (?:going to|gonna))";
/** Between "I'll" and what comes: "I'll keep an eye on the time and remind you". */
const AND = "(?:(?!\\b(?:can|could|would|not|never|if|once|when)\\b)[^.!?\\n]){0,45}?";
const TIMED = `(?=[^.!?\\n]*${TIME})`; // these promise something to come only beside a time: "I'll text you the PDF" does not
const PROMISE = new RegExp([
  `${WILL}${AND} remind(?:ing)? ${YOU}(?! that I\\b)`, `(?:\\band will|(?:^|[,—–-]) ?reminding) (?:remind )?${YOU}${TIMED}`,
  `${WILL}${AND} (?:send|give|get|drop|shoot)(?: ${YOU})? ${A} ?${NOTE}`,
  `${WILL}${AND} (?:text|message|msg|ping|nudge|buzz|poke|alert|notify|call|ring|wake|let|hit) ${YOU}${TIMED}`,
  `${WILL}${AND} (?:give|send|drop|shoot) ${YOU} an? (?:shout|ping|buzz|ring|call|text|message|note)\\b${TIMED}`,
  `${WILL}${AND} (?:(?:check|touch|circle|get) (?:in|back|base)|reach out|follow up|be in touch|be back)\\b${TIMED}`,
  `${WILL}${AND} (?:set|schedule|add|create|put|make) ${A} ?${KIND}s?\\b`,
  `\\bI(?: will not| won['’]?t) let ${YOU} forget\\b`, `${WILL}${AND} make sure ${YOU} (?:don['’]?t|do not|won['’]?t|never) forget\\b`,
  `\\byou(?:['’]?ll| will)(?: \\w+)? (?:get|receive|have) ${A} ?(?:${NOTE}|(?:text|message|ping)\\b(?! from (?!me\\b|IMPEX\\b))${TIMED})`,
  `\\b(?:you(?:['’]?ll| will)(?: \\w+)? hear|expect an? (?:text|message|nudge|ping|reminder)) from me\\b${TIMED}`,
  `\\byou(?:['’]?ll| will)(?: \\w+)? be reminded\\b`,
  `\\b${KIND}s?\\b(?:(?!\\b(?:not|never|no|until|if|when|once|before|was|were|comes?|can|could)\\b|n['’]?t\\b)[^.!?\\n]){0,40}?\\b(?:set|scheduled|rescheduled|saved|added|created|booked|confirmed|locked in|in place|active|moved|updated|changed|(?:is|are) on)\\b(?! (?:an?|the|your|up|one|another|and|or)\\b)`,
  `(?:^|[—–:,-]) ?reminders? (?:at|for|on|in)\\b${TIMED}`, `\\b\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\.? reminder:`,
  `\\bI(?:['’]ve| have)?(?: got)?(?: just| now| also)* (?:set|scheduled|rescheduled|added|created|put|saved|made|booked|moved|changed|updated)\\b[^.!?\\n]{0,30}\\b${KIND}s?\\b`,
  "(?:^|[—–:,-]) ?(?:moved|updated|changed|rescheduled|scheduled|added|created) (?:the|your|that|this|an?) (?:[\\w:’'-]+ ){0,3}reminders?\\b",
  `(?:\\bI(?:['’]?m| am)(?: just| now)?|^|[—–:,-]) ?(?:setting|scheduling|adding|creating)\\b[^.!?\\n]{0,30}\\b${KIND}s?\\b(?! (?:is|takes|needs|requires|helps)\\b)`,
].join("|"), "i");
/** What makes it an offer or a denial: a condition, something the person is to say first, "no", "can". It ends with its own part of the sentence. */
const BEFORE = new RegExp([
  "\\b(?:if|once|unless|whenever|as soon as|until|when|after|before)\\b", "\\b(?:tell|give|send|text|let|say|share|reply|confirm|name|pick|choose|type|answer|connect|paste|write|ask)\\b[^.!?\\n]*(?:,|\\band\\b|\\bthen\\b|\\bso\\b)[^.!?\\n]*$",
  "(?:\\b(?:no|none|nothing|without|not|never|any|can|could|would|should|to|like|want|need|cancel\\w*|delet\\w+|remov\\w+)\\b|n['’]?t\\b)[^,;:—–]*$",
].join("|"), "i");
const THEN = /\b(?:if|once|unless|as soon as|when|after) (?:you\b|I (?:know|have|get)\b)/i;
const NICETY = /\b(?:no (?:problem|prob|worries|sweat|biggie)|not (?:to worry|a problem)|don['’]?t worry|can do|will do|happy to help)\b/gi;
const QUOTED = /“[^”\n]*”|"[^"\n]*"/g;
/** The answer asks for what is missing: nothing is promised yet. */
const ASKS_FIRST = /\b(?:city|town|time ?zone|where|when|what time|which|a\.?m\.? or p\.?m|morning or|what (?:should|would|do|is) (?:I|you|it)|how (?:long|many))\b/i;
const SAYS_NO = /\b(?:can(?:no|['’]?)t|can not|could ?n['’]?t|unable|not (?:able|set|possible|yet|connected|ready|available|allowed|supported|sure|working)|won['’]?t|did ?n['’]?t|have ?n['’]?t|is ?n['’]?t|no reminder|passed|need (?:your|to know|the|an?)|tell me|let me know|send me|give me|say (?:when|which)|sorry|unfortunately|no puedo|no pude|necesito|dime|lo siento)\b/i;
const GONE = /\b(?:cancel(?:l)?ed|deleted|removed|gone|scrapped|dropped|turned off)\b/i;
const sentencesOf = (reply: string) => reply.replace(QUOTED, " ").replace(NICETY, " ").split(/(?<=[.!?])\s+|\n+/);

/** The sentences of an answer that say a reminder is set or will come. */
export function promisesReminder(reply: string): string[] {
  const sentences = sentencesOf(reply);
  if (sentences.some((s) => s.includes("?") && ASKS_FIRST.test(s))) return [];
  return sentences.filter((s) => {
    const at = s.includes("?") ? -1 : s.search(PROMISE);
    return at >= 0 && !BEFORE.test(s.slice(0, /[,:—–]/.test(s[at]!) ? at + 1 : at)) && !THEN.test(s.slice(at));
  });
}

// ---- What is so

const CLOCK = /(?:\b(at|by|around|for)|@)? ?\b(\d{1,2})(?:[:.](\d\d))?(?: ?([ap])\.?m\b)?(?![\d:%]|[.,]\d)(?! ?(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times?|of)\b)|\b(noon|midnight)\b/gi;
const NEAR = 5 * 60_000;
/** The clock times a sentence names, each as the minutes of the day it can mean: "at 5" is five in the morning or in the afternoon. */
const clocksIn = (said: string): number[][] => [...said.matchAll(CLOCK)].filter((m) => m[5] || m[4] || m[3] || m[1] || m[0].startsWith("@")).map((m) => {
  if (m[5]) return [m[5].toLowerCase() === "noon" ? 720 : 0];
  const hour = Number(m[2]), minutes = Number(m[3] ?? 0), half = m[4]?.toLowerCase(), early = (hour % 12) * 60 + minutes;
  return (half ? [early + (half === "p" ? 720 : 0)] : hour > 12 ? [hour * 60 + minutes] : [early, early + 720]).filter((x) => x < 1_440);
}).filter((c) => c.length);
/** Does a sentence name no clock time but those of an earlier one? */
export function sameTimes(said: string, then: string): boolean {
  const before = clocksIn(then).flat();
  return clocksIn(said).every((c) => c.some((x) => before.includes(x)));
}
const PLAIN = new Set("the and for you your remind reminder reminders set will please pls tomorrow today tonight every day morning afternoon evening night noon midnight that this text about with from back get don let forget wake ping again can could would send need want make sure".split(" "));
const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !PLAIN.has(w) && !/^\d/.test(w));

/**
 * Does something wait that makes `said` true? Its clock time or its "in 20 minutes" must fit; without a time, or while nobody
 * knows whose clock it is, anything that waits will do. `about`: the message asked for this very reminder, so another one at
 * the same hour does not count.
 */
export function standsBehind(said: string, o: { waiting: readonly Waiting[]; now: number; zone?: string; about?: string }): boolean {
  const asked = o.about ? wordsOf(o.about) : [];
  const waiting = o.waiting.filter((w) => !asked.length || !w.text || !wordsOf(w.text).length || wordsOf(w.text).some((x) => asked.includes(x)));
  if (!waiting.length) return false;
  const span = new RegExp(`\\b(?:in|within) (?:(?:like|about|around|just) )?(${SPAN})|\\b(${SPAN}) from now\\b`, "i").exec(said);
  if (span) {
    const ms = minutesIn(span[1] ?? span[2]!) * 60_000;
    return !(ms > 0) || waiting.some((w) => Math.abs(w.at - o.now - ms) <= Math.max(NEAR, ms * 0.3));
  }
  const clocks = clocksIn(said).flat();
  if (!clocks.length || !o.zone) return true;
  return waiting.some((w) => {
    const local = Math.floor(w.at / 60_000 + zoneOffsetMin(o.zone!, w.at)) % 1_440;
    return clocks.some((c) => Math.min(Math.abs(local - c), 1_440 - Math.abs(local - c)) <= NEAR / 60_000);
  });
}

export interface ReminderFacts {
  text: string;
  /** The message before this one, and what IMPEX answered it. */
  asked?: string; answered?: string;
  waiting: () => readonly Waiting[];
  now: number;
  /** Their own zone, once they said it. */
  zone?: string;
  /** What the tools did for this message: set or moved one (or tried to, unconfirmed), took one away, wrote a note, refused to set one. */
  ran: { set?: boolean; gone?: boolean; noted?: boolean; refused?: boolean };
  /** Without an order in this message: is a sentence about something the queue does not hold, such as an alarm on their own iPhone or a text to somebody else? */
  elsewhere?: (said: string) => boolean;
  /** Their own iPhone takes alarms and timers. */
  phone?: boolean;
  /** How a waiting one is said to the person. */
  say: (w: Waiting) => string;
}

const NO_CHECK = "They have not seen your reply. Do not mention this check.";
/** A question that asks nothing about the reminder. */
const ANYTHING_ELSE = /\b(?:any|some)thing else\b[^?\n]{0,60}\?|\b(?:what|how) else\b[^?\n]{0,60}\?/gi;
/** A weekday that is not its date's own goes back once as well (E-1884). */
export const fitTheDates = (day: { date: string; is: string; not: string }): string => `[IMPEX check, not from the user] A weekday in your reply does not fit its date: ${calendarSays(day)} Work out the dates again and give the whole reply again. ${NO_CHECK}`;
/**
 * What an answer says about reminders that is not so: the word to the model, which gets one more try, and the sentence the
 * person reads if that changed nothing.
 */
export function untrueReminder(reply: string, f: ReminderFacts): { nudge: string; note: string } | undefined {
  const { text, asked = "", answered = "" } = f, short = text.trim().length <= 80;
  const listed = () => { const w = f.waiting(); return w.length ? `Waiting now: ${w.slice(0, 8).map(f.say).join("; ")}.` : "None is waiting."; };
  if (!f.ran.gone && !f.ran.set && says(text, CANCEL) && (/\breminders?\b/i.test(text) || (short && (asksToBeReminded(asked) || /\bremind/i.test(answered))))) {
    if (!sentencesOf(reply).some((s) => GONE.test(s) && !s.includes("?") && !SAYS_NO.test(s) && !/\balready\b/i.test(s)) || !f.waiting().length) return undefined;
    return { nudge: `[IMPEX check, not from the user] Your reply says it is cancelled, but nothing was cancelled for this message. ${listed()} Call cancel_reminder for the one they mean, then answer again; if that is none of these, say so. ${NO_CHECK}`, note: `To be clear: no reminder was cancelled. ${listed().replace("Waiting now", "Still set")}` };
  }
  if (f.ran.set) return undefined;
  // An order, the answer to what IMPEX asked about one ("Chicago"), or a new time for one ("actually 30 min").
  const answersIt = short && asksToBeReminded(asked) && ((answered.includes("?") && !/^\W*(?:no|nope|nah|never ?mind|nvm|thanks?|thx|ty)\b/i.test(text)) || (CORRECTS.test(text) && NAMES_TIME.test(text)));
  const order = asksToBeReminded(text) ? text : answersIt ? `${asked}\n${text}` : undefined;
  const said = promisesReminder(reply);
  if (!order && (says(text, WRITES) || (short && says(asked, WRITES)) || said.every((s) => f.elsewhere?.(s)))) return undefined;
  if (!said.length && (reply.replace(ANYTHING_ELSE, "").includes("?") || SAYS_NO.test(reply) || f.ran.refused || (f.ran.noted && !new RegExp(TIME, "i").test(order!)))) return undefined;
  const facts = { waiting: f.waiting(), now: f.now, ...(f.zone ? { zone: f.zone } : {}) };
  if (said.length ? said.every((s) => standsBehind(s, { ...facts, ...(order ? { about: `${order}\n${s}` } : {}) })) : standsBehind(CORRECTS.test(text) ? text : order!, { ...facts, about: order! })) return undefined;
  return {
    nudge: `[IMPEX check, not from the user] No reminder was set for this message, and your reply sounds as if one were. ${listed()} ${order ? `Call ${f.phone ? "iphone_do for an alarm or a timer, or set_reminder," : "set_reminder"} now, then answer again.` : "If they want one, call set_reminder now; if they did not ask for one, answer again without that promise."}${f.zone ? "" : " A clock time needs their city: if they never said it, ask for it instead."} If a time or anything else is missing, ask for that. ${NO_CHECK}`,
    note: "To be clear: no reminder is set yet. Tell me the time and what it's for, and I'll set it.",
  };
}

/** The sentences the person reads about what was not done, with the one about a reminder. After "no alarm was set" it goes on from there. */
export function withReminder(claims: readonly string[], note: string): string[] {
  const alarm = claims.findIndex((c) => /\balarm\b/.test(c));
  return alarm < 0 ? [...claims, note] : claims.map((c, i) => (i === alarm ? `${c} ${note.replace(/^To be clear: no reminder is set yet\./, "No reminder is set either.").replace(/^To be clear: no/, "No")}` : c));
}
