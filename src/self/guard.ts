// Self-heal (ADR-0065, 2026-11-19). IMPEX changes its own code (self-edit, Claude on the server, its server shell),
// and on 2026-11-19 an edit that never went through self_check sat unnoticed until the next restart, which then
// crashed in a loop. So IMPEX keeps a copy of its source from the last start that ran a full minute ("last good").
// When a start fails twice in a row and the source differs from that copy, the broken source is set aside and
// the last good one put back, then the service manager (or the restart helper) starts it again, and IMPEX tells
// Michael what happened. Node built-ins only: nothing a broken change can break.
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import net from "node:net";
import { renameRetry } from "../shared/fs-retry.ts";
import { readOwn } from "../shared/own-files.ts";
import { TURNED_AWAY_CODE } from "../shared/stopping.ts";
import path from "node:path";
import { pathToFileURL } from "node:url";

export interface HealNote { at: string; reason: string; broken: string }

interface BootState { failures: number; lastFailure?: string }

/** Full disk, taken port, no memory left, a disk that fails: older code meets the same (E-1550). Not EMFILE: too many files open in IMPEX itself. */
const THE_COMPUTER = new Set(["ENOSPC", "EDQUOT", "EADDRINUSE", "ENOMEM", "ENFILE", "EIO", "EROFS"]);

/** What Windows says of a file that a virus scan, a backup or a sync client holds. */
const HELD = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * Whether this error comes from the computer IMPEX runs on, so that putting older code back would not help. Also a port the
 * system keeps for itself (Windows: Hyper-V, WSL and Docker reserve ranges, E-1559), and a data file somebody else holds or
 * that cannot be read (E-1715), which a store tells with the real error as its cause. `freePort`: IMPEX's own port, which nobody
 * had when this start began. When it is taken now, a change to IMPEX took it, and older code would help (E-1722).
 */
export function notTheCode(e: unknown, dataDir?: string, freePort?: number): boolean {
  if (!(e instanceof Error)) return false;
  const { code, syscall, path: file, port } = e as NodeJS.ErrnoException & { port?: number };
  if (freePort !== undefined && port === freePort && syscall === "listen") return false;
  if (THE_COMPUTER.has(String(code)) || e.name === "JsonFileUnreadable") return true;
  if (code === "EACCES" && syscall === "listen") return true;
  if (HELD.has(String(code)) && dataDir !== undefined && file !== undefined && !path.relative(dataDir, file).startsWith("..") && !path.isAbsolute(path.relative(dataDir, file))) return true;
  return e.cause !== e && notTheCode(e.cause, dataDir, freePort);
}

/** Throws what opening this port would throw: another program has it, or Windows keeps it for itself. */
export const canListen = (port: number): Promise<void> => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(port, "127.0.0.1", () => s.close(() => resolve()));
});

/** A fingerprint of every file under src: names, sizes and contents. */
export function sourceStamp(srcDir: string): string {
  const h = crypto.createHash("sha256");
  const walk = (dir: string): void => {
    let names: string[];
    try { names = fs.readdirSync(dir).sort(); } catch { return; }
    for (const n of names) {
      const p = path.join(dir, n);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) { h.update(path.relative(srcDir, p).split(path.sep).join("/")); h.update("\0"); h.update(fs.readFileSync(p)); h.update("\0"); }
    }
  };
  walk(srcDir);
  return h.digest("hex");
}

const mayWrite = (dir: string): boolean => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } };

export function createGuard(o: { root: string; dataDir: string; now?: () => number }) {
  const now = o.now ?? Date.now;
  const src = path.join(o.root, "src");
  const dir = path.resolve(o.root, o.dataDir, "self-heal");
  const good = path.join(dir, "last-good");
  const stampFile = path.join(dir, "last-good.stamp");
  const stateFile = path.join(dir, "boot.json");
  const noteFile = path.join(dir, "healed.json");
  const read = <T>(f: string): T | undefined => { try { return JSON.parse(fs.readFileSync(f, "utf8")) as T; } catch { return undefined; } };
  /** The copy is there, and it is the one whose fingerprint was written down: nothing else has been put into it since (ADR-0408). */
  const whole = (): boolean => { try { return sourceStamp(good) === readOwn(stampFile).toString("utf8"); } catch { return false; } };
  const write = (f: string, v: unknown) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); };

  return {
    /** This start ran long enough: remember its source as the last good one, and forget earlier failures. */
    good(): boolean {
      write(stateFile, { failures: 0 } satisfies BootState);
      const stamp = sourceStamp(src);
      if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, "utf8") === stamp && whole()) return false;
      const tmp = good + ".new";
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(src, tmp, { recursive: true });
      fs.rmSync(good, { recursive: true, force: true });
      renameRetry(tmp, good);
      fs.writeFileSync(`${stampFile}.tmp`, stamp);
      renameRetry(`${stampFile}.tmp`, stampFile);
      return true;
    },
    /**
     * This start failed. The second failure in a row (within ten minutes) with source that is not the last good
     * one puts the last good source back. Returns what was done, for the log.
     */
    failed(reason: string): "restored" | "counted" | "nothing-to-restore" {
      const st = read<BootState>(stateFile) ?? { failures: 0 };
      const recent = st.lastFailure && now() - Date.parse(st.lastFailure) < 10 * 60_000;
      const failures = (recent ? st.failures : 0) + 1;
      write(stateFile, { failures, lastFailure: new Date(now()).toISOString() } satisfies BootState);
      if (failures < 2) return "counted";
      if (!whole()) return "nothing-to-restore";
      if (sourceStamp(src) === fs.readFileSync(stampFile, "utf8")) return "nothing-to-restore"; // the code is not the problem
      const broken = path.join(dir, `broken-${new Date(now()).toISOString().replace(/[:.]/g, "-")}`);
      fs.cpSync(src, broken, { recursive: true }); // nothing is lost: the broken source is kept
      fs.cpSync(good, src, { recursive: true, force: true });
      // Files the broken change added are removed, so src is exactly the last good source again.
      const keep = new Set<string>();
      const list = (d: string, base: string, out: Set<string>) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) list(p, base, out); else out.add(path.relative(base, p)); } };
      list(good, good, keep);
      const now_ = new Set<string>();
      list(src, src, now_);
      for (const f of now_) if (!keep.has(f)) fs.rmSync(path.join(src, f), { force: true });
      write(noteFile, { at: new Date(now()).toISOString(), reason: reason.slice(0, 500), broken } satisfies HealNote);
      write(stateFile, { failures: 0 } satisfies BootState);
      return "restored";
    },
    /**
     * Whether the last good version refuses these settings as well: then a setting is wrong, and undoing an update would not
     * help (E-1711). When that version cannot be asked, the code stays the suspect. It lies in the data folder, which may be
     * anywhere; the packages it needs are found as from the program folder (E-1743).
     */
    async refusesSettings(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
      if (!whole()) return false;
      let copy: string; // as Node names the modules in it: a data folder that is a link counts by where it leads (E-1769)
      try { copy = pathToFileURL(fs.realpathSync(good) + path.sep).href; } catch { return false; }
      const here = pathToFileURL(path.join(src, "index.ts")).href;
      const packages = registerHooks({
        resolve: (name, context, next) => next(name, context.parentURL?.startsWith(copy) && !/^(?:[./]|node:|file:)/.test(name) ? { ...context, parentURL: here } : context),
      });
      try {
        const old = (await import(pathToFileURL(path.join(good, "config", "index.ts")).href)) as { loadConfig(env: NodeJS.ProcessEnv): unknown };
        old.loadConfig(env);
        return false;
      } catch (e) {
        return e instanceof Error && e.name === "ConfigError";
      } finally {
        packages.deregister();
      }
    },
    /** Once per heal: what happened, for Michael. */
    takeNote(): HealNote | undefined {
      const n = read<HealNote>(noteFile);
      if (n) fs.rmSync(noteFile, { force: true });
      return n;
    },
  };
}

/**
 * Run IMPEX under the guard: `start` imports and runs it (a dynamic import, so even a change that breaks loading
 * is caught). `onRunning` is called once it is up; after a minute of running, its source becomes the last good one.
 * `onFailed` is called with the reason when the start failed. `outside`: it was turned away for a reason outside the code (IMPEX
 * runs already, the disk is full): that is no failure of the code, and counting it put the old code back over an update after
 * two clicks on the icon (E-1550). `onCrash` is called when an error nobody caught is about to end IMPEX: within the
 * first minute that is as much a broken change as a start that fails, and nothing else would ever undo it (E-1554).
 * `port` is asked for before any of IMPEX's own code is loaded: taken then, another program has it, and a start that would fail in the
 * end begins nothing (E-1716, E-1721). A start that failed ends the program (`exit`): it is started again only once it is gone, and a
 * tool server that was still connecting could hold it open for ever (E-1557).
 */
export async function guarded(o: {
  root: string; dataDir: string; port?: number | undefined; log?: (line: string) => void; exit?: (code: number) => void;
  /** Tests: whether this process may write into a folder. */
  writable?: (dir: string) => boolean;
  start: (onRunning: () => void, onFailed: (reason: string, outside: boolean) => void, onCrash: (e: unknown) => void) => Promise<void>;
}): Promise<void> {
  // A downloaded copy gets its code from releases, and its launcher takes a bad one back (ADR-0412): old code would stand there under the new number.
  // The same for code this process may not write: a release the server's updater placed belongs to root, and the updater takes a bad one
  // back. There the copy could never be saved, and every start said so a minute later (E-2981).
  const fixed = fs.existsSync(path.join(o.root, "pc-app.json")) || !(o.writable ?? mayWrite)(path.join(o.root, "src"));
  const guard = fixed ? { ...createGuard(o), good: () => false, failed: () => "counted" as const } : createGuard(o);
  const data = path.resolve(o.dataDir); // where IMPEX itself has it
  const log = o.log ?? ((l: string) => console.error(l));
  let up = false;
  let settled = false; // this run is judged: it was good for a minute, or it was turned away, or it is counted
  let reason = "";
  const words = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  const failed = (why: string) => {
    settled = true;
    try {
      const r = guard.failed(why);
      if (r === "restored") log("Self-heal: IMPEX failed to start twice with changed code, so the last good version of its code was put back. It starts again now.");
    } catch (e) {
      log(`Self-heal failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const onRunning = () => {
    up = true;
    setTimeout(() => { settled = true; try { if (guard.good()) log("Self-heal: this code is now the last good version."); } catch (e) { log(`Self-heal: could not save the last good version (${e instanceof Error ? e.message : String(e)}).`); } }, 60_000).unref();
  };
  const onFailed = (why: string, outside: boolean) => { reason = why; settled ||= outside; };
  const onCrash = (e: unknown) => { if (!settled && !notTheCode(e, data, o.port)) failed(words(e)); };

  // A port that is no port at all is a wrong setting: IMPEX says so itself.
  const taken = o.port === undefined ? undefined : await canListen(o.port).then(() => undefined, (e: NodeJS.ErrnoException) => (e.syscall === "listen" ? e : undefined));
  if (taken) {
    process.exitCode = TURNED_AWAY_CODE;
    settled = true;
    try {
      (await import("./last-words.ts")).noteFailedStart(undefined, data, taken, false);
      log(`\n${(await import("../setup/friendly.ts")).explainLines(taken)}\n  (Technical detail: ${taken.message})`);
    } catch { log(`\nIMPEX could not start: ${taken.message}`); }
    return;
  }
  try {
    await o.start(onRunning, onFailed, onCrash);
  } catch (e) {
    // `start` says and logs what goes wrong in it. What it throws is code that cannot even be loaded: nobody said so yet (E-1558).
    reason = words(e);
    process.exitCode = 1;
    log(`\nIMPEX could not start: a part of its own code cannot be loaded.\n  ${reason}`);
    try {
      const { noteFailedStart, placeOf } = await import("./last-words.ts"); // imported here: it may be the part that is broken
      const at = placeOf(e);
      if (at) log(`  In ${at}.`);
      noteFailedStart(undefined, data, e, false);
    } catch { /* said above */ }
    log(/^Cannot find package /.test(e instanceof Error ? e.message : "")
      ? "  What to do: run \"npm install\" in the IMPEX folder once."
      : "  What to do: nothing yet. When a change broke it, IMPEX puts the last version that worked back after the second failed start.");
  }
  if (up || (process.exitCode !== 1 && process.exitCode !== TURNED_AWAY_CODE)) return;
  setTimeout(() => (o.exit ?? ((code) => process.exit(code)))(Number(process.exitCode)), 3_000).unref();
  if (!settled && await guard.refusesSettings()) {
    settled = true;
    process.exitCode = TURNED_AWAY_CODE;
  }
  if (!settled) failed(reason || "IMPEX stopped before it was running");
}
