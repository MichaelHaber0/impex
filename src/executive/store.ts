// Persistent state of the IMPEX Executive Controller (MemoryStore, SessionManager, EventLogger, the owner's controls and
// the single-instance lock). Everything lives in one folder (default `data/executive/`), written atomically so a crash
// or shutdown leaves the last good copy. Never holds a credential: session ids and message bodies only, and every text is scrubbed on its way in (`scrubbed`).
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MessageSchema } from "./protocol.ts";
import type { Message, Party } from "./protocol.ts";
import { QueueSchema, loadQueue, saveQueue } from "./queue.ts";
import type { Queue } from "./queue.ts";
import { redactRecord } from "../shared/logger.ts";

/**
 * A record as it may be kept: every text in it with credentials removed (key shapes, a password in words, a named
 * token, a password in a URL), the same rule as IMPEX's own log. What the models answer, what `git` prints and the
 * tail of a check's output are written here, shown on the dashboard and carried into the next report to GPT, and
 * none of it was scrubbed before (E-71). A text never grows, so a field stays inside its schema's limit.
 */
export function scrubbed<T>(value: T): T {
  if (typeof value === "string") {
    const clean = redactRecord(value, []);
    if (clean.length <= value.length) return clean as T;
    // The mark is longer than a short secret ("pwd: a1b2c3"): a shorter mark keeps the end of the text, which a cut
    // at the old length would lose (OpenCode review of PR 59). The cut stays only as the last resort.
    const short = clean.replaceAll("[REDACTED]", "[*]");
    return (short.length > value.length ? short.slice(0, value.length) : short) as T;
  }
  if (Array.isArray(value)) return value.map((v) => scrubbed(v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubbed(v)])) as T;
  return value;
}

export const STEPS = ["idle", "decide", "implement", "verify", "audit"] as const;
export type Step = (typeof STEPS)[number];

const VerificationSchema = z.object({
  check: z.string(),
  exitCode: z.number().int().nullable(),
  ok: z.boolean(),
  durationMs: z.number(),
  counts: z.object({ pass: z.number(), fail: z.number(), skipped: z.number(), cancelled: z.number() }).nullable(),
  tail: z.string().max(4000),
  /** A first run that failed and a second that passed: shown to GPT as possibly flaky, never hidden. */
  firstRun: z.string().max(4000).optional(),
}).strict();
export type Verification = z.infer<typeof VerificationSchema>;

export const StateSchema = z.object({
  version: z.literal(1),
  cycle: z.number().int().min(0),
  step: z.enum(STEPS),
  taskId: z.string().optional(),
  attempt: z.number().int().min(0),
  /** Executive thread kept across cycles; engineer sessions per task; auditors are fresh each time. */
  sessions: z.object({ executive: z.string().optional(), engineer: z.record(z.string(), z.string()) }).strict(),
  /** A provider resting after a usage limit: not asked again before this time. */
  rests: z.record(z.string(), z.object({ until: z.string(), reason: z.string() }).strict()),
  failures: z.object({ consecutive: z.number().int(), lastKey: z.string().optional(), repeats: z.number().int() }).strict(),
  /** What the next report carries to the executive about the last task. */
  pending: z.object({
    taskId: z.string().optional(),
    result: z.record(z.string(), z.unknown()).optional(),
    verification: z.array(VerificationSchema).optional(),
    audit: z.record(z.string(), z.unknown()).optional(),
  }).strict(),
  /** Calls per provider per UTC day: the usage monitor. */
  usage: z.record(z.string(), z.record(z.string(), z.number().int())),
  /** Short memory of recent executive decisions, carried into every report so a new session can pick up. */
  decisions: z.array(z.object({ at: z.string(), taskId: z.string().optional(), text: z.string().max(600) }).strict()).max(30),
  updatedAt: z.string(),
}).strict();
export type State = z.infer<typeof StateSchema>;

export const ControlSchema = z.object({
  mode: z.enum(["run", "paused", "stopped"]),
  by: z.string(),
  at: z.string(),
  reason: z.string().max(500),
}).strict();
export type Control = z.infer<typeof ControlSchema>;

export function freshState(now: Date): State {
  return {
    version: 1, cycle: 0, step: "idle", attempt: 0, sessions: { engineer: {} }, rests: {},
    failures: { consecutive: 0, repeats: 0 }, pending: {}, usage: {}, decisions: [], updatedAt: now.toISOString(),
  };
}

function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

export class Store {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }
  private file(name: string): string {
    return path.join(this.dir, name);
  }

  loadState(now: Date): State {
    const f = this.file("state.json");
    if (!fs.existsSync(f)) return freshState(now);
    return StateSchema.parse(JSON.parse(fs.readFileSync(f, "utf8")));
  }
  saveState(state: State, now: Date): void {
    const next = StateSchema.parse(scrubbed({ ...state, updatedAt: now.toISOString() }));
    const text = `${JSON.stringify(next, null, 2)}\n`;
    writeAtomic(this.file("state.json"), text);
    // A recoverable checkpoint at the end of every cycle (the owner can restore one from the dashboard).
    if (next.step === "idle" && next.cycle > 0) {
      const dir = this.file("checkpoints");
      writeAtomic(path.join(dir, `cycle-${String(next.cycle).padStart(5, "0")}.json`), text);
      if (fs.existsSync(this.file("queue.json"))) fs.copyFileSync(this.file("queue.json"), path.join(dir, `cycle-${String(next.cycle).padStart(5, "0")}.queue.json`));
      const old = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
      for (const f of old.slice(0, Math.max(0, old.length - 40))) fs.rmSync(path.join(dir, f), { force: true });
    }
  }

  checkpoints(): string[] {
    const dir = this.file("checkpoints");
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^cycle-\d+\.json$/.test(f)).sort() : [];
  }

  /** Puts state and queue back to the end of an earlier cycle and pauses, so nothing runs until the owner resumes. */
  restoreCheckpoint(name: string, by: string, now: Date): void {
    if (!/^cycle-\d+\.json$/.test(name)) throw new Error("Not a checkpoint name");
    const dir = this.file("checkpoints");
    const state = StateSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
    const queueFile = path.join(dir, name.replace(/\.json$/, ".queue.json"));
    this.setControl("paused", by, `restored ${name}`, now);
    if (fs.existsSync(queueFile)) this.saveQueue(QueueSchema.parse(JSON.parse(fs.readFileSync(queueFile, "utf8"))));
    writeAtomic(this.file("state.json"), `${JSON.stringify(state, null, 2)}\n`);
  }

  loadQueue(): Queue {
    const f = this.file("queue.json");
    return fs.existsSync(f) ? loadQueue(f) : QueueSchema.parse({ version: 1, items: [] });
  }
  saveQueue(queue: Queue): void {
    saveQueue(this.file("queue.json"), scrubbed(queue));
  }

  /** Appends one validated message to the log; the log is the audit trail and is never rewritten. */
  log(message: Message): void {
    const line = `${JSON.stringify(MessageSchema.parse(scrubbed(message)))}\n`;
    const fd = fs.openSync(this.file("messages.jsonl"), "a");
    try {
      fs.writeSync(fd, line);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  messages(limit = 200): Message[] {
    const f = this.file("messages.jsonl");
    if (!fs.existsSync(f)) return [];
    const lines = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
    const out: Message[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        out.push(MessageSchema.parse(JSON.parse(line)));
      } catch {
        // A torn last line after a power cut is skipped, never fatal.
      }
    }
    return out;
  }

  control(): Control {
    const f = this.file("control.json");
    if (!fs.existsSync(f)) return { mode: "run", by: "default", at: new Date(0).toISOString(), reason: "" };
    try {
      return ControlSchema.parse(JSON.parse(fs.readFileSync(f, "utf8")));
    } catch {
      // An unreadable control file is treated as a stop: the owner's brake fails safe.
      return { mode: "stopped", by: "controller", at: new Date().toISOString(), reason: "control.json unreadable" };
    }
  }
  setControl(mode: Control["mode"], by: string, reason: string, now: Date): Control {
    const control = ControlSchema.parse({ mode, by, at: now.toISOString(), reason });
    writeAtomic(this.file("control.json"), `${JSON.stringify(control, null, 2)}\n`);
    return control;
  }

  /**
   * Single instance: one controller per folder. A lock whose process is gone, or whose heartbeat is older than
   * `staleMs`, is taken over (the previous run crashed or the PC was shut down).
   */
  acquireLock(pid: number, now: Date, alive: (pid: number) => boolean, staleMs = 10 * 60_000): void {
    const f = this.file("lock.json");
    if (fs.existsSync(f)) {
      try {
        const held = JSON.parse(fs.readFileSync(f, "utf8")) as { pid: number; heartbeat: string };
        const fresh = now.getTime() - Date.parse(held.heartbeat) < staleMs;
        if (held.pid !== pid && fresh && alive(held.pid)) throw new Error(`The controller is already running (pid ${held.pid}).`);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("The controller is already running")) throw error;
      }
    }
    writeAtomic(f, JSON.stringify({ pid, heartbeat: now.toISOString() }));
  }
  heartbeat(pid: number, now: Date): void {
    writeAtomic(this.file("lock.json"), JSON.stringify({ pid, heartbeat: now.toISOString() }));
  }
  releaseLock(pid: number): void {
    const f = this.file("lock.json");
    try {
      const held = JSON.parse(fs.readFileSync(f, "utf8")) as { pid: number };
      if (held.pid === pid) fs.rmSync(f);
    } catch {
      // Already gone.
    }
  }
  lockInfo(): { pid: number; heartbeat: string } | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.file("lock.json"), "utf8")) as { pid: number; heartbeat: string };
    } catch {
      return undefined;
    }
  }

  /** Scratch files for one model call (schema, last message); kept for the audit trail. */
  /** A small JSON file of the store (sidecar notes, plan usage); `fallback` when missing or unreadable. */
  readJson<T>(name: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), "utf8")) as T;
    } catch {
      return fallback;
    }
  }
  writeJson(name: string, value: unknown): void {
    writeAtomic(this.file(name), `${JSON.stringify(value, null, 2)}\n`);
  }

  scratch(name: string): string {
    const dir = this.file("calls");
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, name);
  }
}

export function bumpUsage(state: State, who: Party, now: Date): void {
  const day = now.toISOString().slice(0, 10);
  const perDay = (state.usage[who] ??= {});
  perDay[day] = (perDay[day] ?? 0) + 1;
  // Keep two weeks.
  for (const d of Object.keys(perDay)) if (Date.parse(d) < now.getTime() - 14 * 86_400_000) delete perDay[d];
}

export function usageToday(state: State, who: Party, now: Date): number {
  return state.usage[who]?.[now.toISOString().slice(0, 10)] ?? 0;
}

/** Whether a process id is still running (EPERM means it runs as someone else). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Opens a log for a child process to append to, and never throws. On Windows another process can hold the log without
 * sharing it (EBUSY, e.g. a copy started with PowerShell's -RedirectStandardOutput); the self-update relaunch then died
 * before it spawned the new copy and the controller stayed down (2026-12-06). It falls back to a log of its own and,
 * if that fails too, to no log: a relaunch without a log beats no controller.
 */
export function openChildLog(dir: string, name: string, open: (file: string, flags: string) => number = fs.openSync): number | "ignore" {
  const base = name.replace(/\.log$/, "");
  for (const file of [`${base}.log`, `${base}-${process.pid}.log`]) {
    try {
      return open(path.join(dir, file), "a");
    } catch { /* busy or unwritable: try the next one */ }
  }
  return "ignore";
}
