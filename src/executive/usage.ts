// GPT's real plan usage (owner, 2026-12-04: "use gpt more, try to use my 5 hour usage every time"). The Codex CLI writes
// the ChatGPT plan's rate-limit reading into its own session log after each turn (`token_count` events with
// `rate_limits.primary` = the 5-hour window and `.secondary` = the weekly one). The controller reads only that object,
// from the newest session log, and paces GPT and Codex by it: work while the window has room, rest exactly until it
// resets. Nothing here signs in, reads a credential or prompt text, or works around a limit; the plan's own limit is the
// pace, a small reserve is left for Michael's own use.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export const WindowSchema = z.object({
  usedPercent: z.number().min(0).max(1000),
  windowMin: z.number().int().positive(),
  resetsAt: z.string(),
}).strict();
export type Window = z.infer<typeof WindowSchema>;

export const PlanUsageSchema = z.object({
  /** When the reading was taken (the session log's own time). */
  at: z.string(),
  plan: z.string().max(40).optional(),
  /** The short window (5 hours on ChatGPT plans). */
  primary: WindowSchema.optional(),
  /** The long window (weekly). */
  secondary: WindowSchema.optional(),
  /** Set by the provider when a limit was hit ("primary", "secondary", ...). */
  reached: z.string().max(80).optional(),
}).strict();
export type PlanUsage = z.infer<typeof PlanUsageSchema>;

interface RawWindow { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown; resets_in_seconds?: unknown }

function windowOf(raw: RawWindow | null | undefined, at: Date): Window | undefined {
  if (!raw || typeof raw.used_percent !== "number" || typeof raw.window_minutes !== "number") return undefined;
  const resets = typeof raw.resets_at === "number" ? new Date(raw.resets_at * 1000)
    : typeof raw.resets_in_seconds === "number" ? new Date(at.getTime() + raw.resets_in_seconds * 1000) : undefined;
  if (!resets || Number.isNaN(resets.getTime())) return undefined;
  return { usedPercent: raw.used_percent, windowMin: Math.round(raw.window_minutes), resetsAt: resets.toISOString() };
}

/** The last plan reading in a chunk of Codex session log (JSON lines); undefined when it has none. */
export function lastPlanUsage(jsonl: string): PlanUsage | undefined {
  const lines = jsonl.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"rate_limits"')) continue;
    try {
      const event = JSON.parse(line) as { timestamp?: string; payload?: { rate_limits?: Record<string, unknown> | null } };
      const limits = event.payload?.rate_limits;
      if (!limits) continue;
      const at = new Date(event.timestamp ?? NaN);
      if (Number.isNaN(at.getTime())) continue;
      const primary = windowOf(limits.primary as RawWindow, at);
      const secondary = windowOf(limits.secondary as RawWindow, at);
      if (!primary && !secondary) continue;
      const plan = typeof limits.plan_type === "string" ? limits.plan_type.slice(0, 40) : undefined;
      const reached = typeof limits.rate_limit_reached_type === "string" ? limits.rate_limit_reached_type.slice(0, 80) : undefined;
      return { at: at.toISOString(), ...(plan ? { plan } : {}), ...(primary ? { primary } : {}), ...(secondary ? { secondary } : {}), ...(reached ? { reached } : {}) };
    } catch {
      // A partial line at the start of the tail, or not an event.
    }
  }
  return undefined;
}

/** The newest session logs (the last three days' folders, by modification time). */
function newestLogs(codexHome: string, now: Date, count: number): string[] {
  const files: { f: string; t: number }[] = [];
  for (const day of [0, 1, 2]) {
    const d = new Date(now.getTime() - day * 86_400_000);
    const dir = path.join(codexHome, "sessions", String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"));
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.startsWith("rollout-") && n.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const n of names) {
      try {
        files.push({ f: path.join(dir, n), t: fs.statSync(path.join(dir, n)).mtimeMs });
      } catch {
        // Removed meanwhile.
      }
    }
  }
  return files.sort((a, b) => b.t - a.t).slice(0, count).map((x) => x.f);
}

function tail(file: string, bytes: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/** The plan's newest reading from the Codex CLI's session logs under `codexHome` (default `$CODEX_HOME` or ~/.codex). */
export function readPlanUsage(now: Date, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")): PlanUsage | undefined {
  let best: PlanUsage | undefined;
  for (const file of newestLogs(codexHome, now, 4)) {
    try {
      const u = lastPlanUsage(tail(file, 512 * 1024));
      if (u && (!best || u.at > best.at)) best = u;
    } catch {
      // Unreadable log: skip it.
    }
  }
  return best;
}

/** A window whose reset time has passed starts over at 0. */
export function current(w: Window | undefined, now: Date): Window | undefined {
  if (!w) return undefined;
  if (Date.parse(w.resetsAt) <= now.getTime()) {
    const next = new Date(Date.parse(w.resetsAt));
    while (next.getTime() <= now.getTime()) next.setTime(next.getTime() + w.windowMin * 60_000);
    return { usedPercent: 0, windowMin: w.windowMin, resetsAt: next.toISOString() };
  }
  return w;
}

export interface Pace {
  /** May GPT and Codex be asked now? */
  allow: boolean;
  /** When not: rest until then (the window's own reset). */
  until?: string;
  reason: string;
  /** Room left in the 5-hour window, in percent (after the reserve). */
  roomPercent?: number;
}

/**
 * Work while the plan has room; rest until the reset when it does not. `reservePercent` of each window is left unused
 * for Michael's own ChatGPT/Codex work. No reading yet (fresh install, no log): allowed, the daily cap still bounds it.
 */
export function pace(usage: PlanUsage | undefined, now: Date, reservePercent = 5): Pace {
  if (!usage) return { allow: true, reason: "no plan reading yet" };
  const short = current(usage.primary, now);
  const long = current(usage.secondary, now);
  const limit = 100 - reservePercent;
  if (long && long.usedPercent >= limit) return { allow: false, until: long.resetsAt, reason: `weekly window ${long.usedPercent}% used (reserve ${reservePercent}%), resets ${long.resetsAt}` };
  if (short && short.usedPercent >= limit) return { allow: false, until: short.resetsAt, reason: `5-hour window ${short.usedPercent}% used (reserve ${reservePercent}%), resets ${short.resetsAt}` };
  return {
    allow: true,
    reason: short ? `5-hour window ${short.usedPercent}% used, resets ${short.resetsAt}` : "no 5-hour reading",
    ...(short ? { roomPercent: Math.max(0, limit - short.usedPercent) } : {}),
  };
}
