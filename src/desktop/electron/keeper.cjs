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
/** Looks without an answer before the window says that a start takes long: two minutes. */
const SLOW = 240;
/** Looks without an answer before the window acts when IMPEX ended on request or was started by another program: a minute.
 *  Its own restart begins within seconds, and `restarting` covers the rest of it. */
const PATIENCE = 6;
/** Failures in a row before the owner is told, once: IMPEX may be down while its window is hidden in the tray. */
const TELL_AFTER = 3;
/** Looks with an answer before earlier failures are forgotten: 5 minutes. One that breaks again and again waits longer each time. */
const STEADY = 30;

/**
 * `healthy`: does IMPEX answer now. `start`: start it, returns the process. `restarting`: is the restart helper at work.
 * `why`: what the last start printed. `show`: tells the window ("starting", "slow", "failed" or "down" with why, "up").
 * `tell`: tells the owner, whatever the window shows.
 */
function createKeeper({ healthy, start, restarting = () => false, why = () => "", show = () => {}, tell = () => {}, wait = setTimeout, cancel = clearTimeout }) {
  let child = null; // the start that is under way, and then the IMPEX it became
  let ran = false; // that one has answered
  let fails = 0; // starts in a row that ended before they answered, or soon after
  let steady = 0; // looks in a row with an answer
  let silent = 0; // looks in a row without one while it starts
  let patience = 0; // looks left before acting
  let timer;
  let looking = null;
  let stopped = false;

  const next = (ms) => { cancel(timer); if (!stopped) timer = wait(() => void look(), ms); };

  function startOne() {
    if (!fails) show({ state: "starting" }); // a retry leaves the reason of the last failure on the screen
    ran = false;
    silent = 0;
    let mine;
    const ended = (code) => {
      if (child !== mine) return;
      child = null;
      if (stopped) return;
      if (ran && code === 0) { // asked to stop or restart: whoever asked brings it back
        show({ state: "down" });
        patience = PATIENCE;
        return next(WATCH_MS);
      }
      show({ state: ran ? "down" : "failed", why: why() });
      patience = 0;
      fails += 1;
      steady = 0;
      if (fails === TELL_AFTER) tell(why());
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
    if (child && ran) return next(WATCH_MS); // too busy to answer: never a second one beside it
    if (child) {
      silent += 1;
      if (silent === SLOW) show({ state: "slow" });
      return next(START_LOOK_MS);
    }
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
 * The file IMPEX prints into when the window started it. Earlier runs stay in it: what the program says as it breaks
 * (out of memory, a missing part) is nowhere else. It is not in the data folder, which may be moved while IMPEX starts.
 */
function createOutput(file) {
  let trouble = "";
  return {
    /** Open for the next run: its descriptor, or "ignore" when that cannot be. Never throws. */
    open(now = new Date()) {
      trouble = "";
      let fd = "ignore";
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        let size = 0;
        try { size = fs.statSync(file).size; } catch { /* the first run */ }
        if (size > 2 * KEEP_BYTES) fs.writeFileSync(file, fs.readFileSync(file).subarray(-KEEP_BYTES));
        fd = fs.openSync(file, "a");
        fs.writeSync(fd, `\n${MARK}${now.toISOString()}\n`);
      } catch (e) {
        trouble = e.code === "ENOSPC" ? "The disk is full. Free some space." : `${file} cannot be written (${e.code}).`;
      }
      return fd;
    },
    /** What the newest run said last, for the window: the error it broke with, else its last paragraph. At most 400 characters. */
    lastWords() {
      if (trouble) return trouble;
      try {
        const text = fs.readFileSync(file).subarray(-KEEP_BYTES).toString("utf8").replace(/\r/g, "");
        const run = text.slice(Math.max(0, text.lastIndexOf(MARK))).replace(/^--- IMPEX started from the window .*\n?/, "");
        const error = run.match(/^(?:FATAL ERROR|\w*Error(?: \[\w+\])?): .*$/gm)?.at(-1);
        const said = error ?? run.trim().split(/\n\s*\n/).at(-1);
        return said.split("\n").slice(0, 4).map((l) => l.trim()).join("\n").slice(0, 400);
      } catch {
        return "";
      }
    },
  };
}

/** The restart helper's longest silence is one wait of 90 s for a start (src/cli/relaunch.ts). */
const HELPER_QUIET_MS = 120_000;

/** Whether IMPEX's own restart helper is at work: `file` is its log, which ends with the outcome once it is done. */
function helperAtWork(file, now = Date.now()) {
  try {
    if (now - fs.statSync(file).mtimeMs > HELPER_QUIET_MS) return false;
    return !/^\d{4}-\S+Z restart over: (?:up|rolled-back|failed)\r?$/m.test(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
}

module.exports = { createKeeper, createOutput, helperAtWork, RETRY_MS };
