// What IMPEX can do on Michael's iPhone with nothing but the iPhone (ADR-0316). IMPEX texts one job to his own iMessage
// line; a shortcut on the phone, started by that text, does it and texts "iPhone done <ref>" back. No computer, no app to
// install, no key on the phone. iOS lets a shortcut run only the actions Apple offers, so this is a fixed list: it cannot
// tap around inside other apps.
//
// A job is lines in fixed places, because a shortcut can split text by line and compare it, and little more:
//   iPhone plan K7Q2M9        <- what the shortcut listens for; the code keeps anyone else's text from starting it
//   alarm                     <- the action
//   7:00 AM                   <- A
//   Gym                       <- B
//   -                         <- C
//   H4TN                      <- the reference it sends back
import { randomInt } from "node:crypto";
import { z } from "zod";
import { NotAttempted } from "../tools/outcome.ts";
import { parseLocal } from "../shared/local-time.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";

export const PARTS = ["plan", "device", "reach"] as const;
export type Part = (typeof PARTS)[number];

export interface Job { part: Part; action: string; a?: string; b?: string; c?: string }

/** What each shortcut can do, in Michael's words. */
export const PART_ABOUT: Record<Part, string> = {
  plan: "alarms, timers, reminders, calendar events and notes",
  device: "Do Not Disturb, volume, brightness, flashlight, Low Power Mode, battery level and where the phone is",
  reach: "texts from your own number and opening a link",
};

const STEPS: Record<Part, string[]> = {
  plan: [
    'alarm: create an alarm at the time in A, labeled B',
    'timer: start a timer for A minutes',
    'reminder: add a reminder titled A that alerts me at the date and time in B',
    'event: add a calendar event titled A that starts at B and ends at C',
    'note: create a note with the text A',
  ],
  device: [
    'quiet: turn Do Not Disturb on if A is on, otherwise turn it off',
    'volume: set the media volume to A percent',
    'brightness: set the brightness to A percent',
    'flashlight: turn the flashlight on if A is on, otherwise turn it off',
    'power: turn Low Power Mode on if A is on, otherwise turn it off',
    'battery: get the battery level and keep it as RESULT',
    'where: get my current location and keep its address as RESULT',
  ],
  reach: [
    'text: send the message B to the phone number A, without showing the compose sheet',
    'open: open the URL A',
  ],
};

/** The words Michael pastes into Shortcuts ("Describe a Shortcut", iOS 27): Apple's own builder makes the shortcut. */
export function shortcutPrompt(part: Part, code: string): string {
  const result = part === "device" ? ' followed by a space and RESULT if there is one' : "";
  return [
    `Make a shortcut named IMPEX ${part} that runs automatically, without asking, when I receive a message that contains "iPhone ${part} ${code}".`,
    "Split the text of the received message by new lines. Line 2 is ACTION, line 3 is A, line 4 is B, line 5 is C, line 6 is REF.",
    "Use If and Otherwise If on ACTION:",
    ...STEPS[part].map((s) => `If ACTION is ${s}.`),
    `For any other ACTION do nothing. After the If, always send the message "iPhone done" followed by a space and REF${result} to the sender of the received message, without showing the compose sheet.`,
  ].join("\n");
}

const LETTERS = "ABCDEFGHJKMNPQRTUVWXYZ2346789"; // none that look alike in a text
const letters = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]!).join("");
const newCode = () => { for (;;) { const c = letters(6); if (/\d/.test(c)) return c; } }; // a digit tells it from a word in any case
/** One line for the shortcut, which splits at every line break Apple knows; U+0085 is one that JavaScript's \s leaves out. */
const oneLine = (s: string | undefined) => (s ?? "").replace(/[\s\u0085]+/g, " ").trim() || "-";

/** `text` without any start code: a shortcut runs on whatever text holds its words, so only the link itself may send them (E-1507). */
export const hideCode = (text: string) => text.replace(/\b(iPhone\s+(?:plan|device|reach))\s+([A-Z0-9]{6})(?![A-Z0-9])/gi, (all, words: string, code: string) =>
  /\d/.test(code) || (code === code.toUpperCase() && words !== words.toUpperCase()) ? `${words} (code hidden)` : all);

export function jobText(job: Job, code: string, ref: string): string {
  return [`iPhone ${job.part} ${code}`, job.action, oneLine(job.a), oneLine(job.b), oneLine(job.c), ref].join("\n");
}

const ANSWER = new RegExp(`^\\s*iPhone done ([${LETTERS}]{4})(?:[\\s:]+([\\s\\S]*))?$`, "i");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/;

/** "17:05" as "5:05 PM": the form an iPhone reads whatever its 24-hour setting. */
export function phoneClock(time: string): string {
  const m = CLOCK.exec(time.trim());
  if (!m) throw new NotAttempted(`"${time}" is not a time. Use 24-hour HH:MM, like 07:00.`);
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** "2026-12-22 17:00" (his local time) as "December 22, 2026 at 5:00 PM"; a date that does not exist or has passed is refused. */
export function phoneDate(when: string, zone: string, now: number): string {
  const m = LOCAL.exec(when.trim());
  const [y, mo, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (!m || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) throw new NotAttempted(`"${when}" is not a date and time. Use the local time as YYYY-MM-DD HH:MM.`);
  if (parseLocal(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`, zone) < now) throw new NotAttempted(`${when} has already passed. Check the date and use a time that is still to come.`);
  return `${MONTHS[mo - 1]} ${d}, ${y} at ${phoneClock(`${m[4]}:${m[5]}`)}`;
}

const CODE = z.string().regex(/^[A-Z0-9]{6}$/).optional();
const stateSchema = z.object({
  code: CODE, // one for every part, until each set of words got its own (E-1508)
  /** `code`: the one in the newest words. `before`: the one of the shortcut that worked until then. */
  parts: z.record(z.string(), z.object({ sentAt: z.string(), worksSince: z.string().optional(), code: CODE, before: CODE })).default({}),
});
type State = z.infer<typeof stateSchema>;

export interface PhoneLink {
  /** Where each part stands: never set up, words sent but nothing heard yet, or it has answered. */
  state(part: Part): "none" | "sent" | "works";
  /** Texts him the two setup messages for a part: what to do, then the words to copy on their own. */
  setUp(part: Part): Promise<void>;
  /** Sends one job and waits for the phone. `undefined`: it was sent and the phone has not said it is done. */
  run(job: Job, signal?: AbortSignal): Promise<{ result: string } | undefined>;
  /** An incoming text. True when it was the shortcut's answer, which is never a request to IMPEX. */
  take(text: string): boolean;
}

/** Where one phone's code and shortcuts are kept: a file (the owner's line) or any other store of one value (a public account). */
export type PhoneStore = { file: string } | { store: { read(): unknown; write(value: unknown): void } };

export function createPhoneLink(o: PhoneStore & { send: (text: string) => Promise<void>; now?: () => number; waitMs?: number }): PhoneLink {
  const now = o.now ?? Date.now;
  const store: { read(): State; write(s: State): void } = "file" in o
    ? jsonFile<State>(o.file, { parse: (d) => stateSchema.parse(objectOf(d)), empty: () => ({ parts: {} }), holds: "the iPhone shortcuts" })
    : { read: () => stateSchema.parse(o.store.read() ?? {}), write: (s) => o.store.write(s) };
  const waiting = new Map<string, { part: Part; code: string; done?: (result: string) => void }>();
  // Every set of words has a code of its own: two shortcuts that listen for the same words would both do each job, and text
  // a person twice (E-1508). Jobs go to the shortcut known to work until the new one has answered a test.
  const newest = (s: State, part: Part) => (s.parts[part]?.code ?? s.code)!;
  const state = (part: Part) => { const p = store.read().parts[part]; return !p ? "none" : p.worksSince ? "works" : "sent"; };
  return {
    state,
    async setUp(part) {
      const was = store.read(), code = newCode();
      const before = state(part) === "works" ? newest(was, part) : was.parts[part]?.before;
      await o.send([
        `This lets me use ${PART_ABOUT[part]} on your iPhone. You need iOS 27 with Apple Intelligence on.`,
        "1. Touch and hold my next message and tap Copy.",
        "2. Open Shortcuts, tap +, paste it where it says to describe a shortcut, and send it.",
        "3. In the new shortcut, tap the first step and turn off Confirm Before Run.",
        '4. Come back here and text me "test my iPhone". If your iPhone asks, tap Always Allow.',
        ...(before ? [`5. When the test has answered, delete the older shortcut named IMPEX ${part}.`] : []),
      ].join("\n"));
      await o.send(shortcutPrompt(part, code));
      const s = store.read();
      store.write({ ...s, parts: { ...s.parts, [part]: { sentAt: new Date(now()).toISOString(), code, ...(before ? { before } : {}) } } });
    },
    async run(job, signal) {
      if (state(job.part) === "none") throw new NotAttempted(`The "${job.part}" shortcut is not on his iPhone yet, so nothing was sent. Call iphone_setup with part "${job.part}" first.`);
      let ref = letters(4);
      while (waiting.has(ref)) ref = letters(4);
      const s = store.read();
      const code = (job.action === "ping" ? undefined : s.parts[job.part]?.before) ?? newest(s, job.part);
      const entry: { part: Part; code: string; done?: (result: string) => void } = { part: job.part, code };
      waiting.set(ref, entry);
      if (waiting.size > 200) waiting.delete(waiting.keys().next().value!);
      let timer: NodeJS.Timeout | undefined;
      let stop: (() => void) | undefined;
      try {
        const answered = new Promise<{ result: string } | undefined>((resolve) => {
          entry.done = (result) => resolve({ result });
          stop = () => resolve(undefined);
          signal?.addEventListener("abort", stop, { once: true });
        });
        await o.send(jobText(job, code, ref));
        if (signal?.aborted) return undefined;
        timer = setTimeout(() => stop!(), o.waitMs ?? 30_000);
        return await answered;
      } catch (e) {
        waiting.delete(ref);
        throw e;
      } finally {
        clearTimeout(timer);
        if (stop) signal?.removeEventListener("abort", stop);
        delete entry.done; // a late answer is still recognised, and still proves the shortcut works
      }
    },
    take(text) {
      // Setup done a second time: the words he pastes hold the start phrase too, so the shortcut he has answers them.
      if (/^\s*iPhone done (?:If ACTION is|For any other ACTION)/.test(text)) return true;
      const m = ANSWER.exec(text);
      if (!m) return false;
      const ref = m[1]!.toUpperCase();
      const entry = waiting.get(ref);
      if (!entry) return true; // from before a restart, or a repeat: still not a request
      waiting.delete(ref);
      const s = store.read();
      const p = s.parts[entry.part];
      if (p && !p.worksSince && entry.code === newest(s, entry.part)) store.write({ ...s, parts: { ...s.parts, [entry.part]: { sentAt: p.sentAt, code: p.code, worksSince: new Date(now()).toISOString() } } });
      entry.done?.(oneLine(m[2]).slice(0, 300));
      return true;
    },
  };
}

// ---- What is asked for, checked the same way on every line ----

const ON_OFF = z.enum(["on", "off"]);
const digits = (s: string) => s.replace(/\D/g, "");

/** The phone number `to` is, when one of these texts holds it; undefined when it is no number or nobody wrote it. */
export function writtenNumber(to: string, said: readonly string[]): string | undefined {
  const plain = to.trim();
  if (!isNumber(plain)) return undefined;
  const d = digits(plain);
  const same = (other: string) => { const x = digits(other); return x.length >= 7 && (x === d || (x.length === 10 && d === `1${x}`) || (d.length === 10 && x === `1${d}`)); };
  return said.some((t) => (t.match(/\+?\d[\d\s().-]{5,}\d/g) ?? []).some(same)) ? plain : undefined;
}
export const isNumber = (plain: string) => /^\+?[\d\s().-]{7,20}$/.test(plain) && digits(plain).length >= 7;

/** A link the phone may open: a web page and nothing else (an app link could start an action in that app). */
function phoneUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new NotAttempted(`"${raw}" is not a full address. It must start with https://.`); }
  if (u.protocol !== "https:" || u.username || u.password) throw new NotAttempted("Only an https:// address can be opened on the iPhone.");
  return u.href;
}

export const phoneInput = z.object({
  action: z.enum(["alarm", "timer", "reminder", "event", "note", "quiet", "volume", "brightness", "flashlight", "power", "battery", "where", "open"])
    .describe("quiet: Do Not Disturb. power: Low Power Mode. where: the phone's address now."),
  text: z.string().min(1).max(500).optional().describe("The alarm's label, the reminder's or event's title, or the note."),
  at: z.string().max(20).optional().describe("Local time. alarm: HH:MM. reminder, event: YYYY-MM-DD HH:MM."),
  until: z.string().max(20).optional().describe("event: when it ends, YYYY-MM-DD HH:MM."),
  minutes: z.number().int().min(1).max(1440).optional().describe("timer"),
  percent: z.number().int().min(0).max(100).optional().describe("volume, brightness"),
  turn: ON_OFF.optional().describe("quiet, flashlight, power"),
  url: z.string().max(1500).optional().describe("open: an https address. The phone must be unlocked."),
}).strict();
export type PhoneDo = z.infer<typeof phoneInput>;
type Do = PhoneDo;

/** What the phone's owner asks for in one call, as the lines the shortcut reads. */
export function jobFor(i: Do, zone: string, now: number): Job {
  const need = <K extends keyof Do>(key: K): NonNullable<Do[K]> => {
    if (i[key] === undefined) throw new NotAttempted(`"${i.action}" needs "${key}".`);
    return i[key] as NonNullable<Do[K]>;
  };
  switch (i.action) {
    case "alarm": return { part: "plan", action: "alarm", a: phoneClock(need("at")), b: i.text ?? "Alarm" };
    case "timer": return { part: "plan", action: "timer", a: String(need("minutes")) };
    case "reminder": return { part: "plan", action: "reminder", a: need("text"), b: phoneDate(need("at"), zone, now) };
    case "event": {
      const from = need("at"), to = need("until");
      const job: Job = { part: "plan", action: "event", a: need("text"), b: phoneDate(from, zone, now), c: phoneDate(to, zone, now) };
      if (to.replace("T", " ") <= from.replace("T", " ")) throw new NotAttempted("The event must end after it starts.");
      return job;
    }
    case "note": return { part: "plan", action: "note", a: need("text") };
    case "volume": case "brightness": return { part: "device", action: i.action, a: String(need("percent")) };
    case "quiet": case "flashlight": case "power": return { part: "device", action: i.action, a: need("turn") };
    case "battery": case "where": return { part: "device", action: i.action };
    case "open": return { part: "reach", action: "open", a: phoneUrl(need("url")) };
  }
}
