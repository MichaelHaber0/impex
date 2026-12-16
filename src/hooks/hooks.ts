// Lifecycle hooks (ADR-0095), the counterpart of Claude Code's hooks: Michael's own commands, listed in
// data/hooks.json, run at points of IMPEX's work.
//
//   { "hooks": [
//     { "event": "before_tool", "match": "email_send|shell", "command": "node C:/hooks/check.cjs", "timeout_s": 10 },
//     { "event": "after_tool",  "match": "edit_code|write_code", "command": "npm run lint --silent" },
//     { "event": "task_end",    "command": "node C:/hooks/log-task.cjs" },
//     { "event": "task_failed", "command": "node C:/hooks/alert.cjs" } ] }
//
// A hook gets IMPEX_HOOK_EVENT and IMPEX_HOOK_INPUT (JSON, secrets redacted) in its environment, beside the usual
// environment without keys. A before_tool hook that exits with code 2 blocks the call, and what it printed is the
// reason IMPEX sees. Any other result lets the call go on: a hook can add a restriction, never grant one, and a
// broken, slow or missing hook never stops IMPEX (it is logged). Only Michael writes data/: the code tools never do.
import fs from "node:fs";
import { z } from "zod";
import { runProcess, childEnv } from "../tools/builtin/pc.ts";
import { shellArgv } from "../tools/builtin/processes.ts";
import { redactValue } from "../shared/logger.ts";

export const HOOK_EVENTS = ["before_tool", "after_tool", "task_end", "task_failed"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

const hookSchema = z.object({
  event: z.enum(HOOK_EVENTS),
  match: z.string().min(1).max(300).optional(),
  command: z.string().min(1).max(4000),
  timeout_s: z.number().int().min(1).max(120).optional(),
  cwd: z.string().max(500).optional(),
}).strict();

export interface Hook { event: HookEvent; match?: RegExp; command: string; timeoutMs: number; cwd?: string }

/** The hooks in the file, and a warning for each entry left out. A missing file is no hooks. */
export function loadHooks(file: string): { hooks: Hook[]; warnings: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? { hooks: [], warnings: [] } : { hooks: [], warnings: [`hooks.json is not valid JSON: ${(e as Error).message}`] };
  }
  const list = raw && typeof raw === "object" && Array.isArray((raw as { hooks?: unknown }).hooks) ? (raw as { hooks: unknown[] }).hooks : [];
  const hooks: Hook[] = [];
  const warnings: string[] = [];
  list.forEach((entry, i) => {
    const p = hookSchema.safeParse(entry);
    if (!p.success) return void warnings.push(`hook ${i + 1} left out: ${p.error.issues.map((x) => `${x.path.join(".") || "entry"} ${x.message}`).join("; ")}`);
    let match: RegExp | undefined;
    if (p.data.match) {
      try { match = new RegExp(`^(?:${p.data.match})$`); } catch { return void warnings.push(`hook ${i + 1} left out: match is not a valid pattern`); }
    }
    hooks.push({ event: p.data.event, ...(match ? { match } : {}), command: p.data.command, timeoutMs: (p.data.timeout_s ?? 15) * 1000, ...(p.data.cwd ? { cwd: p.data.cwd } : {}) });
  });
  return { hooks, warnings };
}

export interface TaskSummary { id: string; sessionId: string; status: string; objective: string; tools: string[] }

export interface Hooks {
  /** Undefined: go on. A string: the call is blocked, for this reason. */
  before(tool: string, input: unknown, risk: string, sessionId?: string): Promise<string | undefined>;
  /** Fire and forget. */
  after(tool: string, input: unknown, result: { ok: boolean; output: string }, sessionId?: string): void;
  taskEnded(task: TaskSummary): void;
  /** Hooks of an event exist (callers skip the work of building an input otherwise). */
  has(event: HookEvent): boolean;
}

export interface HooksOptions {
  file: string;
  redact: (text: string) => string;
  warn?: (event: string, detail: Record<string, unknown>) => void;
  platform?: NodeJS.Platform;
}

const MAX_INPUT = 16_000;

export function createHooks(o: HooksOptions): Hooks {
  let cached: { mtime: number; hooks: Hook[] } | undefined;
  const warn = o.warn ?? (() => {});
  // Read again when the file changes, so Michael's edit applies without a restart.
  const current = (): Hook[] => {
    let mtime = -1;
    try { mtime = fs.statSync(o.file).mtimeMs; } catch { /* no file */ }
    if (cached?.mtime === mtime) return cached.hooks;
    const { hooks, warnings } = mtime < 0 ? { hooks: [], warnings: [] } : loadHooks(o.file);
    for (const w of warnings) warn("hook_config", { detail: w });
    cached = { mtime, hooks };
    return hooks;
  };
  const matching = (event: HookEvent, tool?: string) => current().filter((h) => h.event === event && (!h.match || (tool !== undefined && h.match.test(tool))));

  async function run(h: Hook, event: HookEvent, input: Record<string, unknown>): Promise<{ code: number | null; out: string } | undefined> {
    const json = JSON.stringify(redactValue({ event, ...input }, o.redact));
    const argv = shellArgv(h.command, o.platform);
    try {
      const r = await runProcess(argv.file, argv.args, {
        signal: new AbortController().signal, timeoutMs: h.timeoutMs,
        env: { ...childEnv(), IMPEX_HOOK_EVENT: event, IMPEX_HOOK_INPUT: json.length > MAX_INPUT ? json.slice(0, MAX_INPUT) : json },
        ...(h.cwd ? { cwd: h.cwd } : {}),
      });
      if (r.code !== 0 && r.code !== 2) warn("hook_failed", { event, code: r.code });
      return { code: r.code, out: `${r.stdout}\n${r.stderr}`.trim() };
    } catch (e) {
      warn("hook_failed", { event, detail: o.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
      return undefined;
    }
  }

  return {
    has: (event) => current().some((h) => h.event === event),
    async before(tool, input, risk, sessionId) {
      for (const h of matching("before_tool", tool)) {
        const r = await run(h, "before_tool", { tool, input, risk, ...(sessionId ? { sessionId } : {}) });
        if (r?.code === 2) return `Blocked by Michael's before_tool hook: ${r.out.slice(0, 1000) || "(the hook gave no reason)"}`;
      }
      return undefined;
    },
    after(tool, input, result, sessionId) {
      for (const h of matching("after_tool", tool)) void run(h, "after_tool", { tool, input, ok: result.ok, output: result.output.slice(0, 2000), ...(sessionId ? { sessionId } : {}) });
    },
    taskEnded(task) {
      const failed = ["failed", "incomplete", "limit", "interrupted"].includes(task.status);
      const input = { ...task, objective: task.objective.slice(0, 500) };
      for (const h of matching("task_end")) void run(h, "task_end", input);
      if (failed) for (const h of matching("task_failed")) void run(h, "task_failed", input);
    },
  };
}
