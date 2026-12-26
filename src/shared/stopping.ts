// Why a running task was stopped. Michael's Stop, /stop, a pause and the emergency stop end it for good; IMPEX itself going
// down (a restart, an update, a shutdown) only interrupts it, and the next start carries it on (ADR-0301). The reason
// travels with the abort signal: AbortSignal.any keeps the reason of whichever stopped first.
// An error of the kind a plain abort has, and not frozen: `fetch` writes a stack on it and hands it on as it is (E-1567).
export const RESTARTING = new DOMException("IMPEX is restarting.", "AbortError");

/** This signal was aborted because IMPEX is going down, not because Michael stopped the work. */
export const stoppedByRestart = (signal: AbortSignal | undefined): boolean => Boolean(signal?.aborted) && signal!.reason === RESTARTING;

/**
 * The exit code of a start that was turned away for a reason outside the code: IMPEX runs already, its port is taken, the disk is full,
 * a setting is wrong. Undoing a change to the code would not help, and whoever started it must be able to tell (E-1720).
 */
export const TURNED_AWAY_CODE = 69; // "service unavailable" in sysexits.h
