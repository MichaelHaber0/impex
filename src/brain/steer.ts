// A message Michael sends while a task runs (ADR-0095) joins it with this framing. The framing is IMPEX's words, not
// his: wherever his own words are gathered (governor matching, whose idea a reminder is), it is taken off first.
export const STEER_PREFIX = "[Michael wrote this while you were working on the task above. It is his own message: take it into account from now on. If it changes the task, change course; if it is a separate question, answer it too.]\n";

/** His message without the framing. */
export const withoutSteer = (text: string): string => (text.startsWith(STEER_PREFIX) ? text.slice(STEER_PREFIX.length) : text);
