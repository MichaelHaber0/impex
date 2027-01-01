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
// "Job", "routine" or "task" has to be said: "save this as report.docx" is about the document on the screen, and so is "as a job application".
const SAVE = new RegExp(`${LEAD}(?:save|keep|remember|store) (?:it|this|that|the(?: last)?|my last)?(?: ?last)? ?(?:(?:job|routine|task) (?:as|under(?: the name)?|called|named)|(?:as|under) (?:a |my |the )?(?:job|routine|task) (?:called|named))\\s*:?\\s+(.+)$`, "i");
/** "As a PDF", "for Monday", "report.docx": what becomes of a document, and no name. */
const NO_NAME = /^(?:in|for|an?|my|to)\b|^(?:pdfs?|docx?|word|excel|xlsx?|csv|pptx?|powerpoint|png|jpe?g|gif|txt|html?|zip|mp[34]|favou?rites?|drafts?|templates?)$|\.[a-z][a-z0-9]{1,4}$/i;
/** "Save this job as morning setup": the name. */
export function savesAs(words: string): string | undefined {
  const name = words.length < 160 ? tidyName((SAVE.exec(words)?.[1] ?? "").replace(/\W+(?:please|thanks|thank you)\W*$/i, "")) : "";
  return sameKey(name) && !NO_NAME.test(name) ? name : undefined;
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
/** Behind the wish a time of day can belong to the thing: "play the video at 2:15", "open the email sent at 5 pm", "open my meeting at 3 pm". */
const SHUTS = new RegExp(`${LEAD}(?:close|shut|lock|restart|reboot|turn|switch|mute|unmute)\\b`, "i");
const FILM = /\b(?:videos?|films?|movies?|clips?|songs?|tracks?|music|episodes?|shows?|recordings?|podcasts?|audio|playlists?|streams?|youtube|netflix|spotify|play|pause|unpause)\b/i;
const ITS_OWN_TIME = /\b(?:sent|taken|opened|closed|made|saved|written|received|created|changed|recorded|posted|got|from|starting|meetings?|events?|appointments?|calendars?|calls?|flights?|reminders?|alarms?)\b/i;
/** A second sentence, or something meant for now, is not put off with the first. */
const MORE = /(?<!\b(?:mr|mrs|ms|dr|st|vs|no|etc))[.!?;\n]\s+(?!(?:and |then|after that)\b)\S|\b(?:right now|right away|immediately|straight away|meanwhile|in the meantime|until then)\b/i;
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
    const work = (rest ?? "").trim().replace(/[.!]\s+(?:please|thanks|thank you)\W*$/i, "");
    if (MORE.test(work)) return undefined;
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
  const sure = d && (SHUTS.test(words) ? d[3] || d[5] || d[6] || d[2] || d[7] : (d[3] || d[6]) && !FILM.test(d[1]!));
  if (d && sure && !ITS_OWN_TIME.test(d[1]!)) return fits(clockAt(now, { day: d[2] ?? d[7], special: d[3], h: d[4], min: d[5], half: d[6] }), d[1]);
  return undefined;
}

// ---------- called off ----------
const FILLED = /^(?:\W|(?:no|nope|oh|ok|okay|wait|actually|sorry|hey|um+|uh+|well|but|so|and|please|impex|dive|can you|could you|now|just)\b)+/i;
/** "Don't forget to send it" and "don't wait" want it all the more. */
const ALL_THE_MORE = /\b(?:don['’]?t|do not|never) (?:\w+ )?(?:forget|stop|cancel|drop|skip|wait|worry|hesitate|miss)\b|\bwhy (?:don['’]?t|do not) you\b|\b(?:i|we|they) (?:don['’]?t|do not) (?!want|need)\w+/gi;
const OFF = /^(?:cancel|forget|drop|scrap|skip|stop|call off|abandon|never)\b|\b(?:don['’]?t|do not|cancel|call (?:it|that) off|no longer|no need|needn['’]?t|changed my mind|no more)\b|^(?:delete|remove|clear)\b.*\b(?:jobs?|tasks?|timers?|reminders?)\b/i;
const HOLD = /\b(?:hold off|hold on|wait|not yet|until|myself|postpone|delay)\b/i;
const EMPTY = new Set("a an the it its that this these those them one ones my your our his her their to for with from of in on at and or but so if i me we you he she they im ill id dont do does did not never no nope cancel forget drop scrap skip stop call off abandon delete remove clear mind about need neednt want have has been longer more changed after all any anymore now today tonight later please thanks thank job jobs task tasks routine timer timers reminder reminders thing things plan planned scheduled set actually wait oh ok okay sorry anything everything both every still yet impex dive be is isnt are because then instead just really leave give up enough thats can could will would should hold until myself postpone delay as well hey us".split(" "));
const keys = (words: string): string[] => words.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !EMPTY.has(w)).map((w) => (w.length > 3 ? w.replace(/(?:ing|ed|es|s|e)$/, "") : w));
export interface CalledOff<T> { /** Surely these. */ drop: T[]; /** Perhaps these: they are not started without another word. */ doubt: T[]; /** What they want instead, if anything. */ rest: string }
/** "Don't send it", "cancel the report job", "never mind", with jobs set for later: which of them they mean. `idle`: nothing else it could be about. */
export function callsOff<T extends { words: string }>(said: string, set: readonly T[], newest: T | undefined, idle: boolean): CalledOff<T> | undefined {
  const plain = said.slice(0, 600).replace(ALL_THE_MORE, " ");
  if (!set.length) return undefined;
  const parts = plain.split(/[,.;!\n]+\s*|\b(?:but|instead)\b/i).map((p) => p.replace(FILLED, "").trim()).filter(Boolean);
  const isOff = (p: string) => OFF.test(p) || takesBack(p);
  const from = parts.findIndex((p) => beginsWithWork(p) && !isOff(p)), head = from < 0 ? parts : parts.slice(0, from), rest = from < 0 ? "" : parts.slice(from).join(", ");
  const off = head.some(isOff) || takesBack(head.join(" "));
  if (!off && !HOLD.test(plain) && !parts.some(isOff)) return undefined;
  const key = keys((head.some(isOff) ? head.filter(isOff) : head).join(" ")), shared = (t: T, of: string[]) => { const has = new Set(keys(t.words)); return of.filter((k) => has.has(k)).length; };
  if (off && key.length) {
    const fits = set.filter((t) => shared(t, key) === key.length);
    if (fits.length === 1) return { drop: fits, doubt: [], rest };
    if (fits.length) return newest && fits.includes(newest) ? { drop: [newest], doubt: [], rest } : { drop: [], doubt: fits, rest };
  } else if (off && idle) {
    if (/\b(?:all|any|anything|everything|both|every)\b/i.test(head.join(" ").replace(/\bafter all\b/gi, ""))) return { drop: [...set], doubt: [], rest };
    const one = set.length === 1 ? set[0] : newest;
    return one ? { drop: [one], doubt: [], rest } : { drop: [], doubt: [...set], rest };
  }
  // A new wish with a "don't" of its own says nothing about the others, unless it is plainly about the same.
  const all = keys(plain), near = set.filter((t) => shared(t, all) >= (head.length && !rest ? 1 : 2));
  const doubt = idle && off ? [...set] : near.length || !idle || key.length || !head.length ? near : [...set];
  return doubt.length ? { drop: [], doubt, rest: said } : undefined;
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
const CHANGES = new RegExp(String.raw`\b(?:ready|complete|finish(?:es)?|completes|loads|downloads|uploads|installs|renders|arrives|repl(?:y|ies)|answers|writes? back|changes|appears?|shows? up|pops? up|comes? (?:in|back|up|online)|gets? (?:here|an?|to|below|above|under|over|in)|goes (?:below|above|under|over|down|up|away|live|online|offline)|over|ends?|stops|drops|reach(?:es)?|hits?|fails|crashes|exports?|back in stock|available|empty|full|my turn|at \d+ ?%)\b|`
  // "When the war ended" is a question about the past; "has ended" is waited for.
  + String.raw`(?:\b(?:is|are|was|were|has|have|gets?|been|being|its|theyre)|['’](?:s|re|ve)) (?:\w+ ){0,2}?(?:done|finished|completed|loaded|downloaded|uploaded|installed|rendered|arrived|replied|answered|changed|appeared|ended|stopped|dropped|reached|failed|crashed|exported|sold out|gone)\b`, "i");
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
