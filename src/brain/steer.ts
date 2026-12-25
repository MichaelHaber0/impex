// A message Michael sends while a task runs (ADR-0095) joins it with this framing. The framing is IMPEX's words, not
// his: wherever his own words are gathered (governor matching, whose idea a reminder is), it is taken off first.
import type { ChatMessage } from "../models/types.ts";
import { own } from "../shared/owner.ts";

export const STEER_PREFIX = "[Michael wrote this while you were working on the task above. It is his own message: take it into account from now on. If it changes the task, change course; if it is a separate question, answer it too.]\n";

/** What a chat puts before his message when he reacted to one of IMPEX's. It quotes IMPEX: a thumbs up on "undo it with 'lift rule 3'" lifted that rule (E-1699). */
const REACTED = /^(?:\[Michael reacted [^\n]*\]\n+)+/;

/** His message without the framing. */
export const withoutSteer = (text: string): string => (text.startsWith(STEER_PREFIX) ? text.slice(STEER_PREFIX.length) : text).replace(REACTED, "");

/** A message as it goes to a model: IMPEX's own notes say who it works for (E-301); what he wrote and what a note quotes stay as they are. */
export function named(m: ChatMessage): ChatMessage {
  if (m.role !== "user") return m;
  const framed = m.text.startsWith(STEER_PREFIX) ? own(STEER_PREFIX) + m.text.slice(STEER_PREFIX.length) : m.internal && !m.text.startsWith(QUOTES) ? own(m.text) : m.text;
  return framed === m.text ? m : { ...m, text: framed };
}
/** The note about the message he points at (`src/shared/quoted.ts`) says the name itself, because the rest of it is a quote. */
const QUOTES = "[IMPEX note about ";
