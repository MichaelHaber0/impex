// When no free model can answer (E-1443, ADR-0366): what the person reads, and when to ask again. A new user read "No verified
// free AI model is available right now. Your message is saved; try again later" and "resets at 00:00 UTC", and nothing
// ever came back to the message that was "saved". Now the reason is in plain words with the time on their own clock, and a
// chat that can text first (the iMessage line) keeps the message and answers it by itself when a model is free again.
import { zoneOffsetMin } from "../shared/local-time.ts";
import { sayWhen } from "./clock.ts";

/** Why nobody could answer: refused by the gate, or ("no-answer") every model that was asked failed. */
export type Refusal = "off" | "no-free-model" | "user-limit" | "pool-limit" | "no-answer";
/** A message that was kept: when it was sent, how often every model failed on it, and whether newer words were joined to it. */
export interface Waited { since: number; times: number; joined?: boolean }

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** Kept this long at most, and asked this often at most when models fail on it instead of refusing. */
export const KEPT_MS = 24 * HOUR;
const FAIL_WAITS = [2, 5, 10, 15, 15];
/** Looked at again at least this often: a model may be back earlier than it said. */
const LOOK_MS = 15 * MINUTE;

const SAYS: Record<Refusal, { why: string; kept: string; again: string }> = {
  "no-free-model": { why: "All of my free AI models are busy right now.", kept: "will answer as soon as one is free", again: "in a few minutes" },
  "no-answer": { why: "My free AI models didn't answer just now.", kept: "will try again in a few minutes", again: "in a few minutes" },
  off: { why: "My AI is paused right now.", kept: "will answer it when it's back", again: "later" },
  "user-limit": { why: "You've used up today's free allowance.", kept: "will answer it after that", again: "then" },
  "pool-limit": { why: "My free AI capacity for today is used up.", kept: "will answer it after that", again: "then" },
};

/**
 * Two or three plain sentences. `kept`: the message is answered later by itself; otherwise the person is told to try again.
 * `part`: they have had theirs of the day (E-1504). `vision`: there is a picture to look at, which fewer models can.
 */
export function limitText(reason: Refusal, o: { now: number; retryAt?: number | undefined; zone?: string | undefined; kept?: boolean; part?: boolean | undefined; vision?: boolean }): string {
  const s = SAYS[reason], daily = reason === "user-limit" || reason === "pool-limit";
  const told = o.part ? "You've had your part of today's free AI; what is left is kept for the others."
    : o.vision && reason === "no-free-model" ? "The free AI models that can see pictures are busy right now."
    : o.vision && reason === "no-answer" ? "The free AI models that can see pictures didn't answer just now." : s.why;
  const why = daily && o.retryAt !== undefined ? `${told} It resets ${sayWhen(o.retryAt, o.now, o.zone)}.` : told;
  return o.kept ? `${why} I've kept your message and ${s.kept}.` : `${why} Please try again ${s.again}.`;
}

/** The end of a message that was kept for nothing. `vision`: it was a picture that no model could look at (E-2976). */
export function gaveUp(text: string, vision = false): string {
  const line = [...text.replace(/^\[Voice note\] /, "").trim().split("\n")[0]!]; // whole characters: an emoji is not cut in two
  const said = line.length ? `“${line.length > 80 ? `${line.slice(0, 79).join("").trimEnd()}…` : line.join("")}”` : "";
  if (vision) return `I couldn't get a look at the picture you sent${said ? ` with ${said}` : ""}, sorry. Send it again if you still need it.`;
  return `I couldn't get an answer to ${said || "your last message"}, sorry. Send it again if you still need it.`;
}

/** When to ask again, or undefined: the message is given up. */
export function askAgain(reason: Refusal, o: { now: number; retryAt?: number | undefined; waited?: Waited | undefined }): number | undefined {
  if (o.waited && o.now - o.waited.since >= KEPT_MS) return undefined;
  if (reason === "no-answer") {
    const wait = FAIL_WAITS[o.waited?.times ?? 0];
    return wait === undefined ? undefined : o.now + wait * MINUTE;
  }
  const back = Math.max(o.retryAt ?? o.now + 2 * MINUTE, o.now + 20_000) + Math.random() * 10_000; // spread out: many may be waiting for the same model
  return Math.min(back, o.now + LOOK_MS);
}

/** Eight in the morning when it is night for this person (10 PM to 8 AM), else undefined. */
export function untilMorning(now: number, zone: string): number | undefined {
  const minute = Math.floor((now + zoneOffsetMin(zone, now) * MINUTE) / MINUTE) % 1_440;
  return minute >= 8 * 60 && minute < 22 * 60 ? undefined : now + ((8 * 60 - minute + 1_440) % 1_440) * MINUTE;
}
