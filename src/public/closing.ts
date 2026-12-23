// How a public turn ends (E-1440, ADR-0366). Free models go on looking things up for as long as they may: with six rounds
// for everything, the last one was often one more search, and the person read "I couldn't produce an answer" after their
// reminder had been set. So reading the web ends early enough to act on what was found, and when the rounds are used up
// a model is asked once more for words alone, with what the tools gave written out as plain text (a model that takes no
// tools can read it too). If none is left for that, the person reads what was really done, from the tools' own results.
import type { ToolCall } from "../models/types.ts";

/** Rounds in which a turn may use its tools, and tries after them for the answer alone. */
export const ROUNDS = 6, CLOSING_TRIES = 3, CLOSING_MS = 30_000;
/** Reading the web: at most this many rounds of it, or this long. A caller hears silence meanwhile, so sooner on a call. */
export const LOOKUPS: ReadonlySet<string> = new Set(["web_search", "read_page", "research"]);
export const LOOKUP_ROUNDS = 4, LOOKUP_MS = 60_000, CALL_LOOKUP_MS = 20_000;
/** On a call a model that hangs is given up after this long and another is asked, which may then take its time (E-1457). */
export const CALL_FIRST_MS = 12_000;
export const NO_MORE_LOOKUPS = "There are no more look-ups for this message. Do what is left with what you have, then answer, and say what you could not find out.";

/**
 * A model may ask for several things at once: so many are done in one round, and of the slow and long ones fewer (E-1612:
 * the fourth was left out without a word). Every call it is shown again has a result, which some models insist on; more
 * than CALLS_KEPT is a model gone wild.
 */
export const AT_ONCE = 5, LOOKUPS_AT_ONCE = 3, CALLS_KEPT = 8;
export const NOT_YET = "Not done yet: too many at once. Call it again if it is still needed.";

/** One tool call of the turn and what it gave. */
export interface Step { call: ToolCall; text: string; failed: boolean }

/** Tools that change something for the person. The first line of their result is a sentence they can read as it is. */
const CHANGES: ReadonlySet<string> = new Set(["set_reminder", "cancel_reminder", "remember", "set_timezone", "start_job", "schedule_job", "cancel_job", "iphone_setup", "iphone_do", "iphone_send_text", "email_send", "forget_file", "forget_memory"]);
/** Ids in these tools' results are handles for the model; the person knows a reminder by its words. */
const HANDLES: ReadonlySet<string> = new Set(["set_reminder", "list_reminders", "start_job", "schedule_job", "list_jobs"]);
/** What a tool tells the model alone: taken out again when a small model repeats the result word for word. */
export const aside = (note: string): string => `(For you only, never for the user: ${note})`;
const ASIDE = /[ \t]*\(For you only, never for the user: [^\n]*\)/gi;
/** Characters of results in the closing request: what goes to Groq is fitted to 17,000 with everything else (E-1367). */
const RESULTS = 11_000;

/** `room` shared out: a short result keeps all of itself, the long ones split what is left. */
function shares(lengths: readonly number[], room: number): number[] {
  const out = lengths.map(() => 0);
  lengths.map((n, i) => ({ n, i })).sort((a, b) => a.n - b.n).forEach(({ n, i }, k, all) => { room -= out[i] = Math.min(n, Math.floor(room / (all.length - k))); });
  return out;
}

/** The last request of a turn: the message, what was done for it, and nothing left to do but answer. */
export function closingRequest(said: string, steps: readonly Step[], clip: (text: string, max: number) => string): string {
  const room = shares(steps.map((s) => s.text.length), RESULTS);
  return [
    `The user's message: ${JSON.stringify(said.slice(0, 2_000))}`,
    "What you did for it so far (your own record, not the user's words):",
    ...steps.map((s, i) => `${i + 1}. ${s.call.name} ${JSON.stringify(s.call.input ?? {}).slice(0, 300)}${s.failed ? " (failed)" : ""}\n${clip(s.text, room[i]!)}`),
    "Now write your reply to the user. You have no more tool calls for this message, so do not announce another step. Say what was done and what you found, web facts with their link, and say plainly what you could not find out.",
  ].join("\n\n");
}

/** What the turn really changed, a line each; empty when it changed nothing. */
export function whatWasDone(steps: readonly Step[]): string {
  return [...new Set(steps.filter((s) => !s.failed && CHANGES.has(s.call.name)).map((s) => s.text.split("\n")[0]!.trim()))].filter(Boolean).join("\n");
}

const WANTS_REPEATS = /\b(?:times|repeat\w*|over and over|lyrics?|songs?|sing|chorus)\b|\d\s*x\b/i;
/** Is the model stuck, writing the same words again and again (E-1454, seen live)? Five times in a row, or one word 25 times. */
export function goesInCircles(reply: string, asked: string): boolean {
  if (WANTS_REPEATS.test(asked)) return false;
  const w = reply.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  for (let p = 1; p <= Math.min(40, w.length / 5); p++) {
    // `run`: words in a row that are the word `p` places before them.
    for (let i = p, run = 0; i < w.length; i++) {
      run = w[i] === w[i - p] ? run + 1 : 0;
      if (run >= (p === 1 ? 24 : 4 * p) && (p === 1 || new Set(w.slice(i - p, i)).size > 1)) return true;
    }
  }
  return false;
}

/** An answer goes out whole up to here (the line sends a long one as a file besides); of an older one the next message sees less. */
export const REPLY_CHARS = 24_000, TALK_CHARS = 6_000;
/** An answer longer than a model may write at once is gone on with, so often and as long as the person has not waited longer (E-1621). */
export const GO_ONS = 2, GO_ON_MS = 60_000;
export const GO_ON = "[IMPEX's note, not the user's words: you ran out of room for one reply. Go on right after your last sentence and write it to its end. Repeat nothing and do not mention this note.]";
export const THE_REST = "That's as far as I got in one go. Text “go on” and I'll write the rest.";

/** What a model wrote before it ran out of room, up to the last full sentence or line, with the space that follows it. */
export function fullSentences(text: string): string {
  const whole = /^[\s\S]*(?:[.!?](?<!(?:^|\n)\s*\d{1,3}\.)["”’)\]*_]*(?:\s+|$)|\n)/.exec(text)?.[0] ?? "";
  return !whole || /\s$/.test(whole) ? whole : `${whole} `;
}

/** What the next part adds: without what it says again of the end, and nothing when it starts all over. */
export function added(before: string, next: string): string {
  const end = before.trimEnd();
  for (let n = Math.min(end.length, next.length, 2_000); n > 10; n--) if (end.endsWith(next.slice(0, n))) return next.slice(n).trimStart();
  return end && end.includes(next.slice(0, 40)) ? "" : next;
}

/** A long text cut to size: in its words, seen by the "…", and not in the list of sources at its end (E-1613). */
export function shortened(text: string, max: number): string {
  if (text.length <= max) return text;
  const sources = (/(?:\n\[\d{1,3}\] https?:\/\/\S+)+\s*$/.exec(text)?.[0].trimEnd() ?? "").slice(0, max / 2);
  return `${text.slice(0, max - sources.length - 1).replace(/\s+\S{0,40}$/, "")}…${sources}`;
}

/** The reply without what the turn's tools told the model alone: small models repeat a result word for word (E-1446, E-1448). */
export function withoutHandles(reply: string, steps: readonly Step[]): string {
  const ids = new Set(steps.filter((s) => HANDLES.has(s.call.name)).flatMap((s) => [...s.text.matchAll(/\bid ([0-9a-f]{8})\b/gi)].map((m) => m[1]!)));
  let out = reply.replace(ASIDE, "");
  if (!ids.size && out === reply) return reply;
  for (const id of ids) {
    out = out.replace(new RegExp(`[ \\t]*[(\\[][^()\\[\\]\\n]{0,30}\\b${id}\\b[^()\\[\\]\\n]{0,10}[)\\]]`, "gi"), "") // "(id c8b6863d)"
      .replace(new RegExp(`(?:[,;:]?[ \\t]*(?:\\b(?:with|and|its|the|reminder|job)[ \\t]+)*[*_]*\\bid\\b[ \\t:#*_]*(?:is[ \\t]+)?|[ \\t]*)[\`*"“]*\\b${id}\\b[\`*"”]*`, "gi"), ""); // "ID: `c8b6863d`", or the bare id
  }
  return out.replace(/[ \t]+$/gm, "").trim();
}
