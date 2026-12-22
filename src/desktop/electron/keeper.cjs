// Keeps IMPEX running behind the desktop window (ADR-0381, E-1553). The window used to start IMPEX once: a start that was
// refused left "Reopen IMPEX to retry startup" on the screen, and an IMPEX that ended later stayed gone until somebody
// noticed. On the server systemd does this job; on the PC nobody did. No Electron in here, so the tests run it as it is.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

/** Waits after a start that failed, one after the other; the last one from then on. */
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
/** How often to look while IMPEX is starting, and while it runs. */
const START_LOOK_MS = 500;
const WATCH_MS = 10_000;
/** Looks without an answer before the window acts, when IMPEX ended on request or was started by another program: 150 s,
 *  longer than its own restart takes (src/cli/relaunch.ts). */
const PATIENCE = 15;
/** Looks with an answer before earlier failures are forgotten: 5 minutes. One that breaks again and again waits longer each time. */
const STEADY = 30;

/**
 * `healthy`: does IMPEX answer now. `start`: start it, returns the process. `restarting`: is the restart helper at work.
 * `why`: what the last start printed. `show`: tells the window ("starting", "failed" with why, "up", "down").
 */
function createKeeper({ healthy, start, restarting = () => false, why = () => "", show = () => {}, wait = setTimeout, cancel = clearTimeout }) {
  let child = null; // the start that is under way, and then the IMPEX it became
  let ran = false; // that one has answered
  let fails = 0; // starts in a row that ended before they answered, or soon after
  let steady = 0; // looks in a row with an answer
  let patience = 0; // looks left before acting
  let timer;
  let looking = null;
  let stopped = false;

  const next = (ms) => { cancel(timer); if (!stopped) timer = wait(() => void look(), ms); };

  function startOne() {
    show({ state: "starting", ...(fails ? { why: why() } : {}) });
    ran = false;
    let mine;
    const ended = (code) => {
      if (child !== mine) return;
      child = null;
      if (stopped) return;
      if (ran) {
        // Asked to stop or restart (0): whoever asked brings it back. Anything else: it broke or was killed.
        show({ state: "down" });
        if (code === 0) { patience = PATIENCE; return next(WATCH_MS); }
      } else show({ state: "failed", why: why() });
      patience = 0;
      fails += 1;
      steady = 0;
      next(RETRY_MS[Math.min(fails, RETRY_MS.length) - 1]);
    };
    try { mine = start(); } catch { mine = null; }
    child = mine;
    if (!mine) return ended(1);
    mine.once("error", () => ended(1));
    mine.once("exit", (code) => ended(code));
    next(START_LOOK_MS);
  }

  async function lookOnce() {
    const answers = await healthy();
    if (stopped) return;
    if (answers) {
      ran = true;
      steady += 1;
      if (steady >= STEADY) fails = 0;
      patience = PATIENCE;
      show({ state: "up" });
      return next(WATCH_MS);
    }
    steady = 0;
    if (child) return next(ran ? WATCH_MS : START_LOOK_MS); // starting, or too busy to answer: never a second one beside it
    if (restarting()) return next(WATCH_MS);
    if (patience > 0) { patience -= 1; return next(WATCH_MS); }
    startOne();
  }

  /** One look at a time. */
  function look() {
    cancel(timer);
    looking ??= lookOnce().finally(() => { looking = null; });
    return looking;
  }

  return {
    /** Look now, and start IMPEX if nothing answers (the window opened, the icon was clicked). */
    now() { patience = 0; return look(); },
    /** The window is closing for good: leave IMPEX as it is. */
    stop() { stopped = true; cancel(timer); },
  };
}

const MARK = "--- IMPEX started from the window ";
const KEEP_BYTES = 128 * 1024;

/**
 * The file IMPEX prints into, open for the next run (its descriptor), or "ignore" when it cannot be written. Earlier runs
 * stay in it: what the program says as it breaks (out of memory, a missing part) is nowhere else.
 */
function openOutput(file, now = new Date()) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let size = 0;
    try { size = fs.statSync(file).size; } catch { /* the first run */ }
    if (size > 2 * KEEP_BYTES) fs.writeFileSync(file, fs.readFileSync(file).subarray(-KEEP_BYTES));
    const fd = fs.openSync(file, "a");
    fs.writeSync(fd, `\n${MARK}${now.toISOString()}\n`);
    return fd;
  } catch {
    return "ignore";
  }
}

/** The last lines the newest run printed, for the window: at most three, 400 characters. */
function lastWords(file) {
  try {
    const text = fs.readFileSync(file).subarray(-KEEP_BYTES).toString("utf8");
    const run = text.slice(text.lastIndexOf(MARK)).replace(/^--- IMPEX started from the window .*\r?\n/, "");
    return run.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join("\n").slice(-400);
  } catch {
    return "";
  }
}

module.exports = { createKeeper, openOutput, lastWords, RETRY_MS };
