// Reminders for public accounts (ADR-0170): a durable job (kind "reminder") in the account's own queue. When it is due
// the platform's worker writes it into the account's conversation and hands it to the channel's deliver hook, which
// sends only to that account's own chat; no tool here takes a recipient. After web text was read, a reminder must be in
// the user's own words, so a page cannot schedule messages.
import { z } from "zod";
import { clockMissed } from "../shared/clock-words.ts";
import { addDays, dayAt, minuteOf } from "../shared/due.ts";
import { wordsHeAllows } from "../shared/forbids.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { minutesIn, momentOf, sayWhen, SPAN } from "./clock.ts";
import { aside } from "./closing.ts";
import type { JobQueue } from "./jobs.ts";
import { inUsersWords } from "./own-words.ts";

const ENDS = /\b(?:cancel|delete|remove|stop|clear|drop|end|(?<!\b(?:don't|dont|not|never) )forget|call off|turn off)\b/;
const NO_MORE = /\b(?:(?:don'?t|do not) (?:\w+ ){0,2}?(?:remind|send|text|message|notify|need|want)\b(?! (?:you )?to\b)|no longer|no more|never ?mind)\b/i;
/** Does the message end something? After outside text was read, only such a message cancels a reminder or a job (E-1510). "Don't cancel anything" ends nothing, "don't remind me" does (E-1747). */
export const asksToCancel = (text: string): boolean => NO_MORE.test(text.replace(/[‘’ʼ]/g, "'")) || ENDS.test(wordsHeAllows(text));

export const REMINDER_KIND = "reminder";
export interface ReminderPayload { text: string }
const YEAR = 366 * 86_400_000;

const setInput = z.object({
  text: z.string().trim().min(1).max(300).describe("What to remind the user of, in their words."),
  at: z.iso.datetime({ offset: true }).optional().describe("When, as an ISO time with the user's UTC offset."),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("Or: how many minutes from now."),
}).strict();
const cancelInput = z.object({ id: z.string().min(4).max(40) }).strict();

// Is a reminder with the words of a waiting one that reminder? (E-1447)
export const CORRECTS = /\b(?:actually|instead|rather|i meant|make (?:it|that)|(?:change|move|push|reschedule) (?:it|that|the (?:time|reminder)))\b|^\s*(?:no|wait|sorry|oops)\b/i;
const ONE_MORE = /\b(?:remind me|also|another|too|as well|both|again)\b/i;
export const NAMES_TIME = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|half|quarter|noon|midnight|hours?|minutes?|mins?|later|earlier|sooner|today|tonight|tomorrow|morning|afternoon|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
const NEAR = 2 * 3_600_000;
/** The words of a reminder without what a model adds or changes: "Call mom now", "It's time to call your mom". */
function norm(t: string): string {
  const plain = t.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return plain.replace(/^(?:(?:hey|please|reminder(?: to)?|(?:its )?time to|remember to|dont forget to)\b ?)+/, "").replace(/\b(?:my|your|the|a|an|please|now)\b/g, " ").replace(/\s+/g, " ").trim() || plain;
}
/** Words that say what a reminder is about, without its time: "Wake up — 6:30 AM" is about "wake". */
const NOT_ABOUT = /^(?:\d+|its|time|reminder|remind|today|tonight|tomorrow|morning|afternoon|evening|night|noon|minutes?|mins?|hours?|for|and|you|that|this|with|am|pm|is|it|to|up|at|on|in|of|by|be|me|so)$/;
const about = (t: string): string[] => norm(t).split(" ").filter((w) => w.length > 1 && !NOT_ABOUT.test(w));
/** Two wordings of one reminder: all one is about, the other is about too. "Call mom" and "Call dad" share a word and are two things. */
const sameThing = (a: string, b: string): boolean => {
  const x = about(a), y = about(b), [few, many] = x.length <= y.length ? [x, y] : [y, x];
  return few.length > 0 && few.every((w) => many.includes(w));
};
// "Tmrw at 9am", and a model wrote the day after: it counted from UTC, where it was the next day already (E-2978). Only where
// "tomorrow" is the one day the message names, and never for a time before it: "test tomorrow, remind me at 8pm to study" is today.
const TOMORROW = /\b(?:tomorrow|tomorow|tommorow|tommorrow|tmrw?|tmw|2moro|2morrow|tomoz)\b/i;
const OTHER_DAY = /\b(?:today|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|mon|tues?|wed|thurs?|fri|sat|sun|day after|after that|one after|not tomorrow|weekend|fortnight|christmas|xmas|new years?|easter|thanksgiving|halloween|birthday|hours?|next|every|each|daily|weekly|weeks?|months?|years?|days?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\d+(?:st|nd|rd|th)\b|\d[/.-]\d/i;
function notTomorrow(said: string, when: number, now: number, zone: string): string | undefined {
  if (!TOMORROW.test(said) || OTHER_DAY.test(said)) return undefined;
  const tomorrow = addDays(dayAt(now, zone), 1), day = dayAt(when, zone);
  const night = day === addDays(tomorrow, 1) && minuteOf(when, zone) < 5 * 60;
  return day <= tomorrow || night ? undefined : tomorrow;
}
/** More than one thing may be asked for: "to call mom and to feed the cat". */
const JOINS = /[,;&+\n]|\b(?:and|also|plus|then|another|y|et|und)\b/i;

// "Set a timer for 5 min" as a rule (E-1616): two of four free models asked for a city first, and at a model limit there was none.
const TIMER = new RegExp(`^(?:(?:hey|hi|ok|okay|yo|please|pls|plz|impex|(?:can|could|will|would) (?:you|u))[,!]? )*(?:(?:set|start|make|give|do)(?: me| up)? )?(?:an? |the |another )?(?:(?<before>${SPAN})[ -]timer|timer (?:for |of )?(?<after>${SPAN}))(?: for (?<what>(?:the |my |our )?[\\p{L}'-]+(?: [\\p{L}'-]+)??))??(?: (?:please|pls|plz|thanks|thank you|thx|ty))*[.!]*$`, "iu");
const TIME_WORD = /\b(?:now|later|today|tonight|tomorrow|every|each|daily|morning|noon|evening|night|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
/** A message that asks for a timer and nothing else: how long, and what for. */
export function timerFor(text: string): { minutes: number; what?: string } | undefined {
  const m = text.length > 200 ? null : TIMER.exec(text.replace(/^\[Voice note\] /, "").trim().replace(/\s+/g, " "));
  if (!m) return undefined;
  const span = (m.groups!.before ?? m.groups!.after)!, what = m.groups!.what;
  const minutes = minutesIn(span);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1_440 || (what && TIME_WORD.test(what))) return undefined;
  return { minutes, ...(what ? { what } : {}) };
}

/**
 * `sentAt`: the message waited for a free model since then, so "in 20 minutes" counts from there (E-1443). `request`: all they said of it, when IMPEX had asked
 * for something in between (E-2016).
 */
export function reminderTools(o: { account: string; sentAt?: number; jobs: Pick<JobQueue, "enqueue" | "waiting" | "cancel">; userText: string; request?: string; tainted: () => boolean; now: () => number; zone?: () => string | undefined; /** Told what a result shows of what they keep here (E-2243). */ seen?: (text: string) => void }) {
  // The first line of each result can be read by the person as it is (closing.ts); the id is for the model alone.
  const say = (at: number) => sayWhen(at, o.now(), o.zone?.());
  const idNote = (id: string) => aside(`id ${id.slice(0, 8)}, for cancel_reminder.`);
  const mine = new Set<string>(); // set in this very turn: two at once were both asked for
  const inPlace = new Set<string>(); // of those, the ones that took the place of an earlier one: all the person has of it now
  const set: Tool<z.infer<typeof setInput>> = {
    name: "set_reminder",
    description: "Remind the user at a time: the reminder is sent to them in this chat. Use the current time in the system prompt to work out `at`.",
    risk: "reversible", noReplay: true, input: setInput,
    async run({ text, at, in_minutes }) {
      if (o.tainted() && !inUsersWords(text, o.request ?? o.userText)) throw new Error("Not set: after reading web pages or a picture, I only set reminders in the user's own words.");
      const now = o.now();
      const when = at ? momentOf(at, o.userText, o.zone?.()) : in_minutes ? (o.sentAt ?? now) + in_minutes * 60_000 : NaN;
      if (!Number.isFinite(when)) throw new Error("Give a time: `at` (ISO with offset) or `in_minutes`.");
      // "Tomorrow at 8am" as 1440 minutes is this time tomorrow (E-2220).
      const there = o.zone?.(), missed = !at && there ? clockMissed(o.userText, when, there) : undefined;
      if (missed) throw new Error(`Not set: they named a clock time, and in_minutes ${in_minutes} would come ${say(when)}. Call again with \`at\` (ISO with their offset) and without in_minutes: that clock time, or this very moment if the clock time is something else's.`);
      if (when <= now + 30_000) throw new Error("That time has already passed; pick a later time.");
      if (when > now + YEAR) throw new Error("Reminders can be at most a year ahead.");
      if (at && o.zone && !o.zone()) throw new NotAttempted("Not set: the user's time zone is not known, so a clock time would be a guess. Ask which city they are in and call set_timezone, or use in_minutes for a time from now.");
      const tomorrow = at && there ? notTomorrow(o.userText, when, now, there) : undefined;
      if (tomorrow) throw new Error(`Not set: they said tomorrow, which is ${tomorrow} where they are, and \`at\` falls on ${dayAt(when, there!)}. Call again with \`at\` on ${tomorrow}.`);
      // A corrected time ("actually 30 min") moves the waiting reminder. A model that re-reads an earlier "remind me ..." in
      // the history (seen live on the pilot, 2026-12-09) changes nothing: the message it answers names no time. Asked for one
      // more, or for two in one message, there are two.
      const apart = (x: { runAt: number }) => Math.abs(x.runAt - when), waiting = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 200);
      const same = waiting.filter((x) => norm(x.payload.text) === norm(text)).sort((x, y) => apart(x) - apart(y))[0];
      const corrects = CORRECTS.test(o.userText);
      const reread = same && apart(same) <= NEAR && !mine.has(same.id) && !corrects && !NAMES_TIME.test(o.userText);
      if (same && (reread || apart(same) <= 60_000)) return `That reminder is already set: “${same.payload.text}”, ${say(same.runAt)}.\nNothing new was added. ${idNote(same.id)}`;
      // One thing for one time, and a second model sets it once more in other words: the fuller ones stay (E-2038).
      const says = (a: string, b: string) => norm(a).split(" ").every((w) => norm(b).split(" ").includes(w));
      const twice = same || JOINS.test(o.userText) || !NAMES_TIME.test(o.userText) ? undefined : waiting.find((x) => mine.has(x.id) && apart(x) <= 60_000 && (says(text, x.payload.text) || says(x.payload.text, text)));
      if (twice && says(text, twice.payload.text)) return `That reminder is already set: “${twice.payload.text}”, ${say(twice.runAt)}.\nNothing new was added. ${idNote(twice.id)}`;
      if (twice) o.jobs.cancel(o.account, twice.id);
      // "No wait, make it 6:30": a model words the reminder anew ("Wake up — 6:30 AM" for "Wake up! It's 6 AM."), so its words find
      // none and there were two (E-2977). Only one that is about the same thing moves, and not where the person named something new: "no,
      // 10 more min" is often said of one that has just gone off, and then the one still waiting is another. Two are better than one lost.
      const named = new Set(about(o.userText)), fits = (x: { payload: ReminderPayload }) => sameThing(text, x.payload.text) && about(text).every((w) => !named.has(w) || about(x.payload.text).includes(w));
      const others = same || !corrects || ONE_MORE.test(o.userText) ? [] : waiting.filter((x) => !mine.has(x.id) && fits(x)), near = others.filter((x) => apart(x) <= NEAR);
      const other = near.length === 1 ? near[0] : others.length === 1 ? others[0] : undefined;
      const old = same && !mine.has(same.id) && (corrects || (apart(same) <= NEAR && !ONE_MORE.test(o.userText))) ? same : other;
      const moves = old && o.jobs.cancel(o.account, old.id);
      const id = o.jobs.enqueue(o.account, REMINDER_KIND, { text } satisfies ReminderPayload, { runAt: when, maxAttempts: 3 });
      mine.add(id);
      if (moves || (twice && inPlace.has(twice.id))) inPlace.add(id);
      return `Reminder ${moves ? "moved" : "set"}: “${text}”, ${say(when)}${moves ? ` (before: ${old === same ? "" : `“${old!.payload.text}”, `}${say(old!.runAt)})` : ""}.\n${idNote(id)}`;
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "list_reminders", description: "List the user's upcoming reminders.", risk: "read_only", input: z.object({}).strict(),
    async run() {
      const r = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 20);
      o.seen?.(r.map((x) => x.payload.text).join("\n"));
      return r.length ? `Upcoming reminders: ${aside("the ids are for cancel_reminder.")}\n${r.map((x) => `- “${x.payload.text}”, ${say(x.runAt)} (id ${x.id.slice(0, 8)})`).join("\n")}` : "No upcoming reminders.";
    },
  };
  const cancel: Tool<z.infer<typeof cancelInput>> = {
    name: "cancel_reminder", description: "Cancel one of the user's reminders by its id.", risk: "reversible", input: cancelInput,
    async run({ id }) {
      // The short id the user sees: matched among this account's own reminders only.
      const match = o.jobs.waiting<ReminderPayload>(o.account, REMINDER_KIND, 200).filter((x) => x.id.startsWith(id.toLowerCase()));
      // One set in this very message may be taken back in it: a model that sets the wrong day corrects itself, and no page loses the person anything they had (E-2978).
      if (o.tainted() && !asksToCancel(o.userText) && !(match.length === 1 && mine.has(match[0]!.id) && !inPlace.has(match[0]!.id))) throw new NotAttempted("Not cancelled: I read web pages, mail or files in this message, and in it the user did not ask to cancel anything.");
      if (match.length !== 1) throw new NotAttempted(match.length ? "That id matches several reminders; give more of it." : "No upcoming reminder has that id.");
      const { id: found, runAt, payload } = match[0]!;
      o.seen?.(payload.text);
      if (!o.jobs.cancel(o.account, found)) throw new NotAttempted("It already went off or was cancelled.");
      return `Cancelled the reminder “${payload.text}” (${say(runAt)}).`;
    },
  };
  return { set, list, cancel };
}
