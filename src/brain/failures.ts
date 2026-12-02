// Which exact tool calls have failed in a task, and whether one may run again (ADR-0084, bug B-15 part 3).
//
// Before: the same call failing twice was refused, but ANY successful change (a write, a command) wiped the whole
// memory, so a model that alternated a failing call with a harmless write was never stopped. The wipe existed for
// a good reason (2026-11-26: a Deep code run stayed blocked from its tests after it had fixed the cause).
//
// Now: a failure is remembered with its error. A change since the last failure lets a blocked call run once more,
// and a DIFFERENT error after that starts the count again (the change did something: a new problem, not the old
// one). The SAME error keeps counting across changes, and at HARD_LIMIT the call is refused for the rest of the
// task. Fix-and-retest cycles that make progress go on; changes that do not touch the cause cannot reset it.

export const REPEAT_LIMIT = 2; // identical failures before a call needs a change (or another approach) to run again
export const HARD_LIMIT = 4; // identical failures after which the call is refused for the task, changes or not

interface Entry { count: number; error: string; changedSince: boolean }

/** The error with what varies between identical failures (timings, counters, ids, temp paths) taken out. */
export function errorKey(text: string): string {
  return text.slice(0, 3000).replace(/[0-9a-f]{8,}/gi, "#").replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim();
}

export interface FailureMemory {
  /** Why this call may not run now, or undefined when it may. */
  blocked(signature: string): string | undefined;
  /** The call failed with this error; returns how many identical failures in a row it now has. */
  failed(signature: string, error: string): number;
  /** The call worked: forget its failures. */
  succeeded(signature: string): void;
  /** Something changed (a write, a command): every remembered failure may be tried once more. */
  changed(): void;
}

export function createFailureMemory(): FailureMemory {
  const entries = new Map<string, Entry>();
  return {
    blocked(signature) {
      const e = entries.get(signature);
      if (!e) return undefined;
      if (e.count >= HARD_LIMIT) return `this exact call has failed ${e.count} times with the same error, with changes in between that did not fix it`;
      if (e.count >= REPEAT_LIMIT && !e.changedSince) return `this exact call has already failed ${e.count} times`;
      return undefined;
    },
    failed(signature, error) {
      const key = errorKey(error);
      const e = entries.get(signature);
      const count = e && e.error === key ? e.count + 1 : 1;
      entries.set(signature, { count, error: key, changedSince: false });
      return count;
    },
    succeeded(signature) {
      entries.delete(signature);
    },
    changed() {
      for (const e of entries.values()) e.changedSince = true;
    },
  };
}
