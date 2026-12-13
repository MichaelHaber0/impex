// The emergency stop (ADR-0200, E-464): one switch kept on disk (data/halt.json) that survives a restart. While it is on,
// nothing that changes anything runs: tools that are not read-only are refused at the tool boundary, background goals and
// scheduled model runs do not start, and a goal session already running is cut off and carried on after the resume.
// Reading and answering still work, so Michael can ask what is going on. Only Michael turns it on or off (the HTTP route
// and the CLI command are his; no tool can reach it, so no model can lift it).
import path from "node:path";
import fs from "node:fs";
import { jsonFile, objectOf } from "./json-store.ts";

export interface HaltState {
  halted: boolean;
  /** When it was switched, why (Michael's words, clipped) and by what route. */
  at?: string;
  reason?: string;
  by?: string;
}

export interface Halt {
  get(): HaltState;
  halt(reason: string, by: string): HaltState;
  resume(by: string): HaltState;
  /** The plain refusal a tool call or a background run gets while halted; undefined when it may go on. */
  refusal(kind?: "tool" | "background"): string | undefined;
}

const MAX_REASON = 200;

export function createHalt(file: string, now: () => number = Date.now, warn?: (detail: string) => void): Halt {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A switch file found damaged is treated as ON and rewritten as ON until Michael resumes: a guard that fails open is no
  // guard. (A missing file just means it was never used: off. A file deleted while halted reads as off: nothing inside IMPEX
  // can do that, only something outside it.)
  let damaged = false;
  const disk = jsonFile<HaltState>(file, {
    holds: "emergency-stop switch", indent: 2, mode: 0o600, now,
    warn: (detail) => { damaged = true; (warn ?? ((d: string) => console.error(`IMPEX: ${d}`)))(detail); },
    parse: (data) => {
      const o = objectOf(data);
      if (typeof o.halted !== "boolean") throw new Error("no halted flag");
      return { halted: o.halted, ...(typeof o.at === "string" ? { at: o.at } : {}), ...(typeof o.reason === "string" ? { reason: o.reason } : {}), ...(typeof o.by === "string" ? { by: o.by } : {}) };
    },
    empty: () => ({ halted: false }),
  });
  // Checked on every tool call, so the file is read again only when it changed (mtime and size), not each time.
  let cached: HaltState = { halted: false };
  let seen = "";
  const stamp = () => {
    try { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; } catch { return ""; }
  };
  const get = (): HaltState => {
    const s = stamp();
    if (s !== seen) {
      try {
        cached = disk.read();
        seen = s;
      } catch {
        // The file is there but cannot be read this moment: keep the last known state, and do not remember this stamp.
      }
      if (damaged) {
        // Found damaged: the switch is ON, and the file is written that way now. The store may have put its backup back, and
        // the backup is usually the OFF state from before the last halt; other processes and the next start must not read that.
        damaged = false;
        cached = { halted: true, at: new Date(now()).toISOString(), reason: "its switch file was damaged; resume it to clear this", by: "system" };
        try { disk.write(cached); seen = stamp(); } catch { seen = ""; }
      }
    }
    return cached;
  };
  const write = (state: HaltState): HaltState => {
    disk.write(state);
    cached = state;
    seen = stamp();
    return state;
  };
  return {
    get,
    halt: (reason, by) => write({ halted: true, at: new Date(now()).toISOString(), reason: reason.trim().slice(0, MAX_REASON) || "no reason given", by }),
    resume: (by) => write({ halted: false, at: new Date(now()).toISOString(), by }),
    refusal(kind = "tool") {
      const s = get();
      if (!s.halted) return undefined;
      const why = s.reason ? ` (${s.reason})` : "";
      return kind === "tool"
        ? `IMPEX is halted by Michael's emergency stop${why}. Nothing that changes anything runs until he resumes it; reading and answering still work.`
        : `halted${why}`;
    },
  };
}
