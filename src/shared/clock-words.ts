// What a sentence says about the clock: how long, which times of day, and which of them an order gives for itself. Shared by the public
// line's reminders and the owner's (E-2220); it came from src/public/clock.ts, which still hands it on.
import { zoneOffsetMin } from "./local-time.ts";

const ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const NUMBER = `\\d{1,3}(?:[.,]\\d)?|(?:${Object.keys(TENS).join("|")})(?:[ -](?:${ONES.slice(0, 9).join("|")}))?|${ONES.join("|")}|an?`;
const MINUTES = "(?:minutes?|mins?|m)";
/** A length of time in words, "half an hour" or "1 h 20 min"; `minutesIn` reads it. */
export const SPAN = `(?:half an? hour|(?:${NUMBER})(?: and a half)?[ -]?(?:hours?|hrs?|h|${MINUTES})(?: and a half)?(?:,? (?:and )?(?:${NUMBER})[ -]?${MINUTES})?)`;
const PARTS = new RegExp(`(${NUMBER})( and a half)?[ -]?(h|${MINUTES})[a-z]*( and a half)?`, "gi");
const amount = (w: string): number => {
  const [a = "", b] = w.toLowerCase().split(/[ -]/);
  return /^\d/.test(a) ? Number(a.replace(",", ".")) : /^an?$/.test(a) ? 1 : (TENS[a] ?? ONES.indexOf(a) + 1) + (b ? ONES.indexOf(b) + 1 : 0);
};
export const minutesIn = (span: string): number => /^half/i.test(span) ? 30 : [...span.matchAll(PARTS)].reduce((sum, p) => sum + (amount(p[1]!) + (p[2] || p[4] ? 0.5 : 0)) * (/^h/i.test(p[3]!) ? 60 : 1), 0);

const CLOCK = /(?:\b(at|by|around|for)|@)? ?\b(\d{1,2})(?:[:.](\d\d))?(?: ?([ap])\.?m\b)?(?![\d:%]|[.,]\d)(?! ?(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times?|of)\b)|\b(noon|midnight)\b/gi;
/** The clock times a sentence names, each as the minutes of the day it can mean: "at 5" is five in the morning or in the afternoon. */
export const clocksIn = (said: string): number[][] => [...said.matchAll(CLOCK)].filter((m) => m[5] || m[4] || m[3] || m[1] || m[0].startsWith("@")).map((m) => {
  if (m[5]) return [m[5].toLowerCase() === "noon" ? 720 : 0];
  const hour = Number(m[2]), minutes = Number(m[3] ?? 0), half = m[4]?.toLowerCase(), early = (hour % 12) * 60 + minutes;
  return (half ? [early + (half === "p" ? 720 : 0)] : hour > 12 ? [hour * 60 + minutes] : [early, early + 720]).filter((x) => x < 1_440);
}).filter((c) => c.length);
export const ANOTHER_PLACE = /\b(?:utc|gmt|[ecmp][sd]t|bst|cet|cest|ist|jst|aest)\b|\d ?(?:[ap]\.?m\.? ?)?(?:[ecmp]t|pacific|eastern|central|mountain)\b|\b(?!(?:my|own|the|this|that|same|every|each|next|first|any|one) )\p{L}+ time\b|\btime in\b/iu; // "10 PM London time"
/** "Remind me 3 hours before": counted from a time that is named. "A few hours" cannot be counted. */
export const APART = new RegExp(`(${SPAN})(?![\\p{L}\\p{N}])`, "giu");
export const BEFORE_IT = new RegExp(`(?:${SPAN})(?![\\p{L}\\p{N}])[^.!?\\n]{0,20}\\b(?:before|after|earlier|prior|ahead|later|early)\\b`, "iu");
export const SOME_TIME = /\b(?:few|couple(?: of)?|some|several) (?:minutes?|mins?|hours?|hrs?)\b/i;
const TELLS_WHEN = /\b(?:(?:remind|wake|text|message|msg|ping|nudge|buzz|notify|alert|call|tell|bug) (?:me|us)|be reminded|let me forget|reminders?|alarms?|timers?|(?:make|move|change|push|switch|shift|set) (?:it|that|this|them))\b/gi;
/** Between the order and a clock time: that time is another thing's, "remind me that the bus leaves at 9", "about the dentist at 3", "for my 9 am flight". */
const ANOTHERS = /[.!?]\s|\n|['’]s\b|\b(?:is|are|was|were|be|starts?|begins?|leaves?|departs?|boards?|lands?|arrives?|opens?|closes?|ends?|finish(?:es)?|due|have|has|got|about|for (?:my|the|an?|our|his|her|their)|that|because|cause|since|when|if|from|until|till?|between|before|after|early|earlier|later|beforehand|ahead)\b|\b(?:my|the|an?|our|his|her|their|this|that)\W*$/i;
const PART_OF_DAY = /,|\b(?:morning|afternoon|evening|night|tonight)\b/i;
const WHEN = "today tonight tomorrow on this next in the at by around morning afternoon evening night", SMALL_TALK = "hey hi ok okay oh yes yeah no wait actually sorry please pls and also then so maybe instead lets say can could would you u i need want to a an just is fine works good thanks thx sharp";
const onlyWords = (text: string, words: ReadonlySet<string>): boolean => (text.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).every((w) => words.has(w) || w.endsWith("day"));
const WHENS = new Set(WHEN.split(" ")), FILLERS = new Set(`${WHEN} ${SMALL_TALK}`.split(" "));
/** "8am tomorrow, trash reminder": up to the comma only words of time, and behind it no other time. */
const goesWith = (after: string): boolean => {
  const order = [...after.matchAll(TELLS_WHEN)][0]?.index, till = after.slice(0, order), comma = till.search(/[,;–—]/);
  return onlyWords(till, FILLERS) || (order !== undefined && comma >= 0 && onlyWords(till.slice(0, comma), FILLERS) && !/\d|\b(?:today|tonight|tomorrow|morning|afternoon|evening|night|noon|midnight|\w+day|before|after|in an?|later)\b/i.test(after.slice(comma)));
};
/** The clock times an order gives for itself: "remind me at 9", "tomorrow at 8 wake me", "actually 6 pm". */
export const itsOwn = (said: string): number[] => [...said.matchAll(CLOCK)].flatMap((m) => {
  const before = said.slice(0, m.index), after = said.slice(m.index + m[0].length), order = [...before.matchAll(TELLS_WHEN)].at(-1);
  // "Remind me tonight to set the alarm for 6": the six is the alarm's.
  if (order && /^(?:reminder|alarm|timer)/i.test(order[0]) && /\b(?:remind (?:me|us)|be reminded)\b[^.!?\n]*\bto\b[^.!?\n]*$/i.test(before.slice(0, order.index))) return [];
  if (!order) return onlyWords(before, FILLERS) && goesWith(after) ? clocksIn(m[0]).flat() : [];
  const between = before.slice(order.index + order[0].length), stop = between.search(PART_OF_DAY); // "in the morning about the dentist at 3"
  return !ANOTHERS.test(between) && (stop < 0 || onlyWords(between.slice(stop), WHENS)) ? clocksIn(m[0]).flat() : [];
});

const dayMinutes = (at: number, zone: string): number => (((Math.floor(at / 60_000) + zoneOffsetMin(zone, at)) % 1_440) + 1_440) % 1_440;
/**
 * He ordered it for a clock time, "remind me tomorrow at 8am", and a delay the model worked out lands somewhere else: 86400 seconds
 * at four in the afternoon is four in the afternoon (E-2220, GitHub 340). The minutes of the day he named; undefined when the moment
 * fits, when he named a length of time himself ("in 2 hours", "an hour before"), or when the clock is another thing's.
 */
export function clockMissed(words: string, when: number, zone: string): number[] | undefined {
  if (ANOTHER_PLACE.test(words) || SOME_TIME.test(words)) return undefined;
  const said = inDigits(words.slice(0, 2_000).replace(/:(?=\s)/g, (_, i: number) => (/[\dm]/i.test(words[i - 1] ?? "") ? "," : " ")));
  if (COUNTED.test(said.replace(/(\d ?[ap])\.?m\b/gi, "$1")) || BEFORE_IT.test(said)) return undefined; // "8 am" is no "a m"
  const own = itsOwn(said.replace(NO_TIME, " ")), at = dayMinutes(when, zone), near = /\b(?:around|about|roughly|approximately|whenever|ish)\b|\dish\b|\bor so\b/i.test(said) ? 30 : 5;
  // "Wake me at 7 and remind me tomorrow afternoon": which of the two this is, nobody can tell from here.
  if ((said.match(/\b(?:remind|wake|text|message|ping|call|tell) (?:me|us)\b/gi) ?? []).length > [...said.replace(NO_TIME, " ").matchAll(CLOCK)].length) return undefined;
  return own.length && !own.some((x) => { const off = Math.abs(x - at); return Math.min(off, 1_440 - off) <= near; }) ? own : undefined;
}
/** A length of time he counts from now: "in 2 hours", "a timer for 20 minutes". Not "to walk for an hour". */
const COUNTED = new RegExp(`\\b(?:in|within|after|every)\\s+(?:about |around |like |another )?${SPAN}(?![\\p{L}\\p{N}])|\\b(?:timer|alarm|snooze|nap)\\b[^.!?\\n]{0,20}${SPAN}(?![\\p{L}\\p{N}])|${SPAN} (?:from now|timer)\\b`, "iu");
/** A number behind "at" that is no time: "at 12 Main Street", "at 7-Eleven", "at 3rd and Main", "at 4 percent", "at 3 apartments". */
const NO_TIME = /(?<![\d:.])\b\d{1,2}(?:-(?=\p{L})|(?:st|nd|rd|th)\b| (?=(?:percent|dollars?|bucks|euros?|degrees|people|of)\b)| (?=(?!(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|Tomorrow|Today|Tonight|[AP]\.?M|I\b)\p{Lu}\p{Ll})| (?=(?!(?:this|us|as|is|was|plus|always|across|unless|besides|sometimes|minutes|hours|days|weeks|yes|thanks|pls|oclock)\b)\p{Ll}{3,}s\b))/gu;
const HOURS = ONES.slice(0, 12).join("|"), PAST: Record<string, number> = { quarter: 15, half: 30, five: 5, ten: 10, twenty: 20 };
const hourOf = (w: string): number => (/^\d/.test(w) ? Number(w) : ONES.indexOf(w.toLowerCase()) + 1);
/** "Half past eight", "quarter to 7", "6 thirty", "at eight in the morning", written as a clock shows it. */
function inDigits(said: string): string {
  const clock = (h: number, m: number) => { const t = (h * 60 + m + 720) % 720; return `${Math.floor(t / 60) || 12}:${String(t % 60).padStart(2, "0")}`; };
  return said
    .replace(new RegExp(`\\b(?:a )?(quarter|half|five|ten|twenty|twenty[ -]five|(?:[1-9]|[1-5]\\d)(?= past\\b)|(?<=\\b(?:at|by|around|me) )(?:[1-9]|[1-5]\\d)) (past|after|to|before|till) (\\d{1,2}|${HOURS})\\b(?![:.]\\d)`, "gi"), (_, part: string, way: string, h: string) => clock(hourOf(h), (PAST[part.toLowerCase()] ?? (Number(part) || 25)) * (/past|after/i.test(way) ? 1 : -1)))
    .replace(new RegExp(`\\b(at|by|around|for|me) (\\d{1,2}|${HOURS}) (ten|fifteen|twenty|thirty|forty|fifty|forty[ -]five)\\b`, "gi"), (_, a: string, h: string, m: string) => `${/me/i.test(a) ? "me at" : a} ${hourOf(h)}:${amount(m.replace("-", " "))}`)
    .replace(new RegExp(`\\b(at|by|around) (${HOURS})\\b(?=\\W*$|[,.;!?]| (?:in the|on|tonight|tomorrow|today|this|o['’]?clock|[ap]\\.?m)\\b)`, "gi"), (_, a: string, h: string) => `${a} ${hourOf(h)}`);
}
