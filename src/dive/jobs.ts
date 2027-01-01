// Jobs the user saves under a name, jobs that start later, and "tell me when ..." (ADR-0540). IMPEX reads these wishes itself, out of the
// user's own words, so that no model has to keep the time or remember a job. What it does not surely recognise goes to the model as before.
import { beginsWithWork, takesBack } from "./words.ts";

const LEAD = String.raw`^\W*(?:(?:ok|okay|hey|impex|dive|please|now|and|so|also|can you|could you|will you|i want you to|i need you to)\W+)*`;
const TAIL = String.raw`(?:\W+(?:please|now|again|for me|thanks|thank you|impex|dive))*\W*$`;

// ---------- saved under a name ----------
export const NAME_MOST = 60;
/** A name as it is kept: one line, without quotes at its ends. */
export const tidyName = (name: string): string => name.replace(/[\p{Cc}\s]+/gu, " ").replace(/^[\s"'“”‘’.,:;]+|[\s"'“”‘’.,:;!?]+$/gu, "").trim().slice(0, NAME_MOST).trim();
const sameKey = (name: string): string => tidyName(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const sameJobName = (a: string, b: string): boolean => sameKey(a) !== "" && sameKey(a) === sameKey(b);
// "Job", "routine" or "task" has to be said: "save this as report.docx" is about the document on the screen.
const SAVE = new RegExp(`${LEAD}(?:save|keep|remember|store) (?:it|this|that|the(?: last)?|my last)?(?: ?last)? ?(?:(?:job|routine|task) (?:as|under(?: the name)?|called|named)|(?:as|under) (?:a |my |the )?(?:job|routine|task)(?: (?:called|named))?)\\s*:?\\s+(.+)$`, "i");
/** "Save this job as morning setup": the name. */
export function savesAs(words: string): string | undefined {
  const name = words.length < 160 ? tidyName((SAVE.exec(words)?.[1] ?? "").replace(/\W+(?:please|thanks|thank you)\W*$/i, "")) : "";
  return sameKey(name) ? name : undefined;
}
/** The whole sentence asks for a saved job, by its name: "run morning setup", "do my morning setup please", "morning setup". */
export function asksForSaved<T extends { name: string }>(words: string, saved: readonly T[]): T | undefined {
  if (words.length > NAME_MOST + 60) return undefined;
  const plain = words.replace(new RegExp(LEAD, "i"), "").replace(new RegExp(TAIL, "i"), "");
  const inner = plain.replace(/^(?:run|do|start|play|launch|begin|go with)\s+(?:(?:my|the)\s+)?(?:(?:job|routine|task)\s+)?/i, "").replace(/\s+(?:job|routine|task)$/i, "");
  return saved.find((j) => sameJobName(j.name, plain)) ?? saved.find((j) => sameJobName(j.name, inner));
}

// ---------- later ----------
const MIN = 60_000, HOUR = 60 * MIN;
export const LATEST_MS = 36 * HOUR;
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, "forty five": 45, fifty: 50, sixty: 60, ninety: 90, "half an": 0.5, "half a": 0.5, "a quarter of an": 0.25, "a couple of": 2, "a few": 3 };
const COUNT = String.raw`\d{1,4}(?:\.\d)?|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join("|")}`;
const SPAN = String.raw`(?:in|after) (${COUNT})[ -]?(seconds?|secs?|minutes?|mins?|hours?|hrs?)( and a half)?(?: from now)?`;
const CLOCK = String.raw`(?:(today|tonight|tomorrow)\s+)?at (?:(noon|midnight)|(\d{1,2})(?:[:.](\d{2}))?(?:\s?(a\.?m\.?|p\.?m\.?)(?![\p{L}])|\s?o['’]?clock)?)(?:\s+(today|tonight|tomorrow|this (?:morning|afternoon|evening)))?`;
const spanFirst = new RegExp(`${LEAD}${SPAN}(?:\\s*[,:]\\s*|\\s+)(?:then\\s+|please\\s+)*(.+)$`, "isu"), clockFirst = new RegExp(`${LEAD}${CLOCK}(?:\\s*[,:]\\s*|\\s+)(?:then\\s+|please\\s+)*(.+)$`, "isu");
// Behind the wish only for what is plainly started or ended at a time. "Finish this test in 20 minutes" is a limit and "book a table at 7 pm" an appointment.
const SWITCH = String.raw`${LEAD}((?:close|open|shut|turn|switch|restart|reboot|lock|play|pause|mute|unmute|run|start|launch)\b(?:(?!\b(?:i|we|that|which|from|until|till)\b)[^.!?\n]){0,60}?)`;
const spanLast = new RegExp(`${SWITCH}\\s+${SPAN}${TAIL}`, "iu"), clockLast = new RegExp(`${SWITCH}\\s+${CLOCK}${TAIL}`, "iu");
/** With a time of day these put something into a calendar or a clock: the time belongs to the thing. */
const SETS_A_TIME = /^(?:add|book|schedule|set|create|put|make|reserve|plan|change|move|arrange)\b/i;

function spanMs(n: string, unit: string, half: string | undefined): number {
  const many = (NUMBERS[n.toLowerCase()] ?? Number(n)) + (half ? 0.5 : 0);
  return many * (/^h/i.test(unit) ? HOUR : /^m/i.test(unit) ? MIN : 1000);
}
/** The next time the clock on the wall shows this. Without am or pm the next of the two; "tomorrow at 9" is the morning. */
function clockAt(now: number, m: { special?: string | undefined; h?: string | undefined; min?: string | undefined; half?: string | undefined; day?: string | undefined }): number | undefined {
  const day = (m.day ?? "").toLowerCase(), minute = Number(m.min ?? 0);
  let hour = m.special ? (/noon/i.test(m.special) ? 12 : 0) : Number(m.h);
  if (hour > 23 || minute > 59) return undefined;
  const half = m.half?.[0]?.toLowerCase();
  if (half && (hour < 1 || hour > 12)) return undefined;
  if (half === "p" && hour < 12) hour += 12;
  if (half === "a" && hour === 12) hour = 0;
  const open = !m.special && !half && hour >= 1 && hour <= 12; // could be either half of the day
  if (open && /tonight|evening|afternoon/.test(day)) hour = hour === 12 ? (day === "tonight" ? 0 : 12) : hour + 12;
  const on = (h: number, days: number): number => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, minute, 0, 0); return d.getTime(); };
  if (day === "tomorrow") return on(hour, 1);
  const either = open && !day.trim() ? [hour % 12, (hour % 12) + 12] : [hour];
  return [0, 1].flatMap((d) => either.map((h) => on(h, d))).filter((t) => t > now).sort((a, b) => a - b)[0];
}

export interface Later { at: number; words: string }
/** "In 20 minutes, close Chrome", "at 5 pm open Zoom", "shut down the computer in half an hour". `named`: whether the rest names a saved job. */
export function startsLater(said: string, now: number, named: (words: string) => boolean = () => false): Later | undefined {
  const words = said.trim();
  const fits = (at: number | undefined, rest: string | undefined): Later | undefined => {
    const work = (rest ?? "").trim();
    return at !== undefined && at > now && at - now <= LATEST_MS && work && !/\?\s*$/.test(work) && !takesBack(work) && (beginsWithWork(work) || named(work)) ? { at, words: work } : undefined;
  };
  const a = spanFirst.exec(words);
  if (a) return fits(now + spanMs(a[1]!, a[2]!, a[3]), a[4]);
  const b = clockFirst.exec(words);
  if (b) return SETS_A_TIME.test(b[7]!) ? undefined : fits(clockAt(now, { day: b[1] ?? b[6], special: b[2], h: b[3], min: b[4], half: b[5] }), b[7]);
  const c = spanLast.exec(words);
  if (c) return fits(now + spanMs(c[2]!, c[3]!, c[4]), c[1]);
  const d = clockLast.exec(words);
  // "Open the book at 5": a page, not a time, unless it reads like one.
  if (d && (d[3] || d[5] || d[6] || d[2] || d[7])) return fits(clockAt(now, { day: d[2] ?? d[7], special: d[3], h: d[4], min: d[5], half: d[6] }), d[1]);
  return undefined;
}

/** "at 5:20 PM", "tomorrow at 9:00 AM". */
export function sayWhen(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString(), next = new Date(now);
  next.setDate(next.getDate() + 1);
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
  return `${day(at) === day(now) ? "" : day(at) === next.toDateString() ? "tomorrow " : `on ${new Date(at).toLocaleDateString("en-US", { weekday: "long" })} `}at ${time}`;
}

// ---------- tell me when ----------
/** Something comes to an end or changes. "Tell me when the meeting is" and "when the store opens" are questions. */
const CHANGES = /\b(?:done|finish(?:ed|es)?|ready|complete[ds]?|load(?:ed|s)|download(?:ed|s)|upload(?:ed|s)|install(?:ed|s)|render(?:ed|s)|arriv(?:ed|es)|repl(?:y|ied|ies)|answer(?:ed|s)|writes? back|chang(?:ed|es)|appear(?:ed|s)?|shows? up|pops? up|comes? (?:in|back|up|online)|gets? (?:here|a|an|to|below|above|under|over|in)|goes (?:below|above|under|over|down|up|away|live|online|offline)|over|ends?|ended|stop(?:ped|s)|drop(?:ped|s)|reach(?:ed|es)|hits?|fail(?:ed|s)|crash(?:ed|es)|exports?|exported|sold out|back in stock|available|empty|full|gone|my turn|at \d+ ?%)\b/i;
const TELL = new RegExp(`${LEAD}(?:tell|let|notify|alert|warn|ping) me(?: know)? (?:when|as soon as|once|whenever|the moment) (?!i\\b|you\\b|we\\b|you['’])(.{3,300})$`, "is");
/** "Let me know when the download is done": something on the screen to wait for. `busy`: with a job of Dive's own under way "it" is that job. */
export function tellsWhen(words: string, busy: boolean): boolean {
  const what = TELL.exec(words.trim())?.[1];
  return what !== undefined && !/\?\s*$/.test(what) && CHANGES.test(what) && !(busy && /^(?:it|that|this|everything|all)\b/i.test(what));
}

/** How often it is asked whether it happened: soon at first, and seldom where nothing moves on the screen. */
const FIRST_MS = 2_000, PACES: ReadonlyArray<[sinceMs: number, movedMs: number, stillMs: number]> = [[10 * MIN, 15_000, MIN], [HOUR, 30_000, 2 * MIN], [Infinity, MIN, 5 * MIN]];
const GIVES_UP_MS = 12 * HOUR;
export interface Watch {
  /** What they wait for, in their words. "": nothing. */
  readonly words: string;
  set(words: string): void;
  /** Something changed on the screen. */
  moved(): void;
  /** It is time to ask; `still`: nobody tells here whether the screen moves. */
  due(unknown: boolean): boolean;
  asked(): void;
  readonly tired: boolean;
  clear(): void;
}
export function createWatch(now: () => number): Watch {
  let words = "", began = 0, last = 0, first = true, changed = false;
  return {
    get words() { return words; },
    set(text) { const next = text.trim().slice(0, 1000); if (next === words) return; words = next; began = last = now(); first = true; changed = false; },
    moved() { changed = true; },
    due(unknown) {
      if (!words) return false;
      const [, movedMs, stillMs] = PACES.find(([until]) => now() - began < until)!;
      return now() - last >= (first ? FIRST_MS : changed || unknown ? movedMs : stillMs);
    },
    asked() { last = now(); first = changed = false; },
    get tired() { return words !== "" && now() - began > GIVES_UP_MS; },
    clear() { words = ""; },
  };
}
