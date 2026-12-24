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
/** Without an answer for so long, the window says that a start takes long. */
const SLOW_MS = 2 * 60_000;
/** So long, and a start that never answered is ended and tried again; every try in a row gets as much more, up to half an hour (E-1719). */
const STUCK_MS = 5 * 60_000;
/** So long, and an IMPEX that did answer is taken for one that hangs: its longest work in one piece (a sync over a slow line) takes minutes. */
const HUNG_MS = 15 * 60_000;
/** A longer pause between two looks is the PC asleep, not IMPEX silent. */
const GAP_MS = 15_000;
/** Looks without an answer before the window acts when IMPEX ended on request or was started by another program: a minute.
 *  Its own restart begins within seconds, and `restarting` covers the rest of it. */
const PATIENCE = 6;
/** Failures in a row before the owner is told, once: IMPEX may be down while its window is hidden in the tray. The same for so many
 *  within an hour, with minutes of running in between, and at most every six hours (E-1724). */
const TELL_AFTER = 3;
const HOUR_MS = 3_600_000;
const TELL_PAUSE_MS = 6 * HOUR_MS;
/** Looks with an answer before earlier failures are forgotten: 5 minutes. One that breaks again and again waits longer each time. */
const STEADY = 30;

/**
 * `healthy`: does IMPEX answer now. `start`: start it, returns the process. `restarting`: is the restart helper at work.
 * `why`: what the last start printed. `runs`: did it say there that it is up. `show`: tells the window ("starting", "slow", "failed" or
 * "down" with why, "up"). `tell`: tells the owner, whatever the window shows.
 */
function createKeeper({ healthy, start, restarting = () => false, why = () => "", runs = () => false, show = () => {}, tell = () => {}, wait = setTimeout, cancel = clearTimeout, clock = Date.now }) {
  const quietly = (fn) => (...args) => { try { fn(...args); } catch { /* a window that is going away never stops the keeper (E-1717) */ } };
  show = quietly(show);
  tell = quietly(tell);
  let child = null; // the start that is under way, and then the IMPEX it became
  let byHand = false; // its end was asked for: the next one starts at once, and nothing has failed (E-1741)
  let own = ""; // the window's own reason for its end (no such program, no answer): it goes before what IMPEX printed
  let ran = false; // that one has answered
  let fails = 0; // starts in a row that ended before they answered, or soon after
  let ends = []; // when IMPEX ended without being asked, within the last hour
  let toldAt = -Infinity;
  let steady = 0; // looks in a row with an answer
  let silent = 0; // time without one, as far as the PC was awake
  let slow = false; // that is on the screen
  let looked = 0; // when the last look ended
  let patience = 0; // looks left before acting
  let timer;
  let looking = null;
  let stopped = false;

  /** The next look. While one is still out for an answer it comes after that one, never instead of it (E-1742). */
  const next = (ms) => { cancel(timer); if (!stopped) timer = wait(() => (looking ? next(START_LOOK_MS) : void look()), ms); };

  function startOne() {
    if (!fails) show({ state: "starting" }); // a retry leaves the reason of the last failure on the screen
    ran = slow = byHand = false;
    silent = 0;
    looked = clock();
    own = "";
    let mine;
    const ended = (code) => {
      if (child !== mine) return;
      child = null;
      if (stopped) return;
      if (byHand) {
        show({ state: "starting" });
        return startOne();
      }
      if (ran && code === 0) { // asked to stop or restart: whoever asked brings it back
        show({ state: "down" });
        patience = PATIENCE;
        return next(WATCH_MS);
      }
      const said = own || why();
      show({ state: ran ? "down" : "failed", why: said });
      patience = 0;
      fails += 1;
      steady = 0;
      const now = clock();
      ends = [...ends.filter((t) => now - t < HOUR_MS), now];
      if (fails === TELL_AFTER || (ends.length >= TELL_AFTER && now - toldAt > TELL_PAUSE_MS)) { toldAt = now; tell(said); }
      next(RETRY_MS[Math.min(fails, RETRY_MS.length) - 1]);
    };
    const broke = (e) => { own = `The program that runs IMPEX could not be started (${e.message}).`; ended(1); };
    try { mine = start(); } catch (e) { mine = child = null; return broke(e); }
    child = mine;
    mine.on("error", broke);
    mine.once("exit", (code) => ended(code));
    next(START_LOOK_MS);
  }

  /** End the IMPEX this window started. It is started again once it is gone. */
  function end(reason) {
    own = reason;
    silent = 0;
    child.kill("SIGKILL");
  }

  async function lookOnce() {
    const asked = child;
    const answers = await healthy();
    if (stopped || child !== asked) return; // it ended while it was asked: the next look is set already, after the whole pause (E-1710)
    const now = clock();
    silent = answers ? 0 : silent + Math.min(now - looked, GAP_MS);
    looked = now;
    if (answers) {
      ran = true;
      steady += 1;
      if (steady >= STEADY) fails = 0;
      patience = PATIENCE;
      show({ state: "up" });
      return next(WATCH_MS);
    }
    steady = 0;
    if (child) { // never a second one beside it
      next(ran ? WATCH_MS : START_LOOK_MS);
      const limit = ran ? HUNG_MS : STUCK_MS * Math.min(fails + 1, 6);
      if (silent >= limit) {
        if (ran || !runs()) return end(`It did not answer for ${limit / 60_000} minutes, so this window ended it.`);
        silent = 0; // it may well be working, for the phone or by itself: another port, or a program between the two
        show({ state: "slow", why: "It says that it runs, but this window does not reach it." });
      } else if (!ran && !slow && silent >= SLOW_MS) {
        slow = true;
        show({ state: "slow" });
      }
      return;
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

  /** Look now, and start IMPEX if nothing answers (the window opened, the icon was clicked). */
  async function now() {
    if (looking) await looking; // asked before the click
    patience = 0;
    return look();
  }

  return {
    now,
    /** The owner asked for a restart that IMPEX did not take. False: it answers, and it is not this window's to end (E-1725). */
    async again() {
      if (child) { byHand = true; end(""); } else await now();
      return child !== null;
    },
    /** The window is closing for good: leave IMPEX as it is. */
    stop() { stopped = true; cancel(timer); },
  };
}

/** The Node program to start IMPEX with: the one the shortcut names while it is there (an update of Node may have removed it, E-1714). */
const nodeProgram = (named, there = fs.existsSync) => (named && (!path.isAbsolute(named) || there(named)) ? named : "node");

const MARK = "--- IMPEX started from the window ";
const KEEP_BYTES = 128 * 1024;
/** Node's words about running out of memory go on for so long after the line that says it. */
const LAST_CHARACTERS = 16_000;

/**
 * The file IMPEX prints into when the window started it. Earlier runs stay in it: what the program says as it breaks
 * (out of memory, a missing part) is nowhere else. It is not in the data folder, which may be moved while IMPEX starts.
 */
function createOutput(file) {
  let trouble = "";
  /** What the newest run printed, and whether it said that it is up. A run that printed more than is read here was. */
  const newest = () => {
    let text = "";
    try { text = fs.readFileSync(file).subarray(-KEEP_BYTES).toString("utf8").replace(/\r/g, ""); } catch { /* no run yet */ }
    const begins = text.lastIndexOf(MARK);
    const run = begins < 0 ? text : text.slice(begins).replace(/^.*\n?/, "");
    return { run, up: Boolean(text) && (begins < 0 || /^IMPEX is running: /m.test(run)) };
  };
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
    /** Did the newest run say that it is up? */
    runs: () => newest().up,
    /**
     * Why the newest run ended, for the window: the error it broke with, else its last paragraph. Nothing when IMPEX was up and named no
     * error: then it was ended from outside, and its last line is about something else (E-1726). At most 400 characters.
     */
    lastWords() {
      if (trouble) return trouble;
      const { run, up } = newest();
      const error = run.slice(-LAST_CHARACTERS).match(/^(?:FATAL ERROR|\w*Error(?: \[\w+\])?): .*$/gm)?.at(-1);
      const remarks = /^(?:! |MCP: ).*\n?/gm;
      const said = error ?? (up ? "" : run.replace(remarks, "").trim().split(/\n\s*\n/).at(-1));
      return said.split("\n").slice(0, 4).map((l) => l.trim()).join("\n").slice(0, 400);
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

module.exports = { createKeeper, createOutput, helperAtWork, nodeProgram, RETRY_MS };
