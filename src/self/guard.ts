// Self-heal (ADR-0065, 2026-11-19). IMPEX changes its own code (self-edit, Claude on the server, its server shell),
// and on 2026-11-19 an edit that never went through self_check sat unnoticed until the next restart, which then
// crashed in a loop. So IMPEX keeps a copy of its source from the last start that ran a full minute ("last good").
// When a start fails twice in a row and the source differs from that copy, the broken source is set aside and
// the last good one put back, then the service manager (or the restart helper) starts it again, and IMPEX tells
// Michael what happened. Node built-ins only: nothing a broken change can break.
import crypto from "node:crypto";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";

export interface HealNote { at: string; reason: string; broken: string }

interface BootState { failures: number; lastFailure?: string }

/** Full disk, taken port, no memory or handles left, a disk that fails: older code meets the same (E-1550). */
const THE_COMPUTER = new Set(["ENOSPC", "EDQUOT", "EADDRINUSE", "ENOMEM", "EMFILE", "ENFILE", "EIO", "EROFS"]);

/** Whether this error comes from the computer IMPEX runs on, so that putting older code back would not help. */
export function notTheCode(e: unknown): boolean {
  return e instanceof Error && THE_COMPUTER.has(String((e as NodeJS.ErrnoException).code));
}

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

export function createGuard(o: { root: string; dataDir: string; now?: () => number }) {
  const now = o.now ?? Date.now;
  const src = path.join(o.root, "src");
  const dir = path.resolve(o.root, o.dataDir, "self-heal");
  const good = path.join(dir, "last-good");
  const stampFile = path.join(dir, "last-good.stamp");
  const stateFile = path.join(dir, "boot.json");
  const noteFile = path.join(dir, "healed.json");
  const read = <T>(f: string): T | undefined => { try { return JSON.parse(fs.readFileSync(f, "utf8")) as T; } catch { return undefined; } };
  const write = (f: string, v: unknown) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1)); };

  return {
    /** This start ran long enough: remember its source as the last good one, and forget earlier failures. */
    good(): boolean {
      write(stateFile, { failures: 0 } satisfies BootState);
      const stamp = sourceStamp(src);
      if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, "utf8") === stamp && fs.existsSync(good)) return false;
      const tmp = good + ".new";
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(src, tmp, { recursive: true });
      fs.rmSync(good, { recursive: true, force: true });
      renameRetry(tmp, good);
      fs.writeFileSync(stampFile, stamp);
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
      if (!fs.existsSync(good) || !fs.existsSync(stampFile)) return "nothing-to-restore";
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
 * `onRefused` is called when the start was turned away for a reason outside the code (IMPEX runs already, its port is
 * taken, the disk is full): that is no failure of the code, and counting it put the old code back over an update after
 * two clicks on the icon (E-1550). `onCrash` is called when an error nobody caught is about to end IMPEX: within the
 * first minute that is as much a broken change as a start that fails, and nothing else would ever undo it (E-1554).
 */
export async function guarded(o: {
  root: string; dataDir: string; log?: (line: string) => void;
  start: (onRunning: () => void, onRefused: (reason: string) => void, onCrash: (e: unknown) => void) => Promise<void>;
}): Promise<void> {
  const guard = createGuard(o);
  const log = o.log ?? ((l: string) => console.error(l));
  let up = false;
  let settled = false; // this run is judged: it was good for a minute, or it was refused, or it is counted
  const words = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  const failed = (reason: string) => {
    settled = true;
    try {
      const r = guard.failed(reason);
      if (r === "restored") log("Self-heal: IMPEX failed to start twice with changed code, so the last good version of its code was put back. It starts again now.");
    } catch (e) {
      log(`Self-heal failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const onRunning = () => {
    up = true;
    setTimeout(() => { settled = true; try { if (guard.good()) log("Self-heal: this code is now the last good version."); } catch (e) { log(`Self-heal: could not save the last good version (${e instanceof Error ? e.message : String(e)}).`); } }, 60_000).unref();
  };
  const onCrash = (e: unknown) => { if (!settled && !notTheCode(e)) failed(words(e)); };
  let reason = "";
  try {
    await o.start(onRunning, () => { settled = true; }, onCrash);
  } catch (e) {
    reason = words(e);
    process.exitCode = 1;
  }
  if (up || settled || process.exitCode !== 1) return;
  failed(reason || "IMPEX stopped before it was running");
}
