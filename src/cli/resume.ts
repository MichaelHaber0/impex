// Carrying on work a restart cut off (ADR-0095). B-10 made an interrupted task a record and a message, never a
// re-run, because a repeated send or payment is worse than an unfinished task. That stays the rule for any task that
// may have changed something. A task whose every step only looked (read-only or contained tools, its plan, loading
// tools) and that had no action in flight cannot do anything twice by running again: it is carried on by itself, in
// its own conversation, and Michael gets the result. Only recent tasks: a question from yesterday is stale.
import type { App } from "../app.ts";
import type { TaskRecord } from "../brain/agent.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import { GOAL_RUN } from "../goals/store.ts";

const SAFE_STEPS = new Set(["update_plan", "load_tools"]);
const MAX_AGE_MS = 6 * 3_600_000;
const MAX_RESUMED = 3;

/**
 * Which interrupted tasks may run again by themselves, and which are only reported. A background goal's work session
 * is neither: the goal worker carries it on by itself, as a continuation with the replay guard (ADR-0104), so telling
 * Michael "it was not run again" would be untrue.
 */
export function splitResumable(records: TaskRecord[], tools: ToolRegistry, now = Date.now()): { resume: TaskRecord[]; report: TaskRecord[]; goals: TaskRecord[] } {
  const safe = (tool: string) => {
    if (SAFE_STEPS.has(tool)) return true;
    const t = tools.get(tool);
    return Boolean(t) && (t!.risk === "read_only" || (t!.contained === true && t!.risk !== "consequential"));
  };
  const resume: TaskRecord[] = [];
  const report: TaskRecord[] = [];
  const goals: TaskRecord[] = [];
  for (const r of records) {
    if (r.unattended === GOAL_RUN) {
      goals.push(r);
      continue;
    }
    const fresh = now - Date.parse(r.startedAt) < MAX_AGE_MS;
    // A schedule, watch or goal is never re-run from its saved request: that text is not Michael's (review finding 1).
    const ok = fresh && !r.unattended && r.objective.trim() && !r.steps.some((s) => s.unknown) && r.steps.every((s) => safe(s.tool));
    (ok && resume.length < MAX_RESUMED ? resume : report).push(r);
  }
  return { resume, report, goals };
}

export interface ResumeResult { id: string; status: string }

/** Runs each task again in its own conversation, one after another, and tells Michael what came of it. */
export async function resumeInterrupted(app: Pick<App, "sessions" | "orchestrator" | "notifier" | "logger" | "sessionRunner">, records: TaskRecord[], signal?: AbortSignal): Promise<ResumeResult[]> {
  const out: ResumeResult[] = [];
  for (const r of records) {
    // Through the window's own turn-taking when it runs: busy in the list, Stop ends it, a message waits its turn.
    const turn = <T,>(work: (s: AbortSignal | undefined) => Promise<T>): Promise<T> =>
      app.sessionRunner ? app.sessionRunner(r.sessionId, (s) => work(signal ? AbortSignal.any([s, signal]) : s)) : work(signal);
    const result = await turn((sig) => carryOn(app, r, sig));
    out.push(result);
  }
  return out;
}

async function carryOn(app: Pick<App, "sessions" | "orchestrator" | "notifier" | "logger">, r: TaskRecord, signal: AbortSignal | undefined): Promise<ResumeResult> {
  const session = app.sessions.load(r.sessionId);
  if (!session) return { id: r.id, status: "skipped" };
  // His request as the conversation holds it (the journal's copy is redacted and may be cut): the conversation goes
  // back to just before it, and the request is handled again from there, so it is not asked twice.
  const want = r.objective.trim();
  const at = session.messages.findLastIndex((m) => m.role === "user" && !m.internal && (m.text.trim() === want || m.text.trim().startsWith(want.slice(0, 200))));
  const text = at >= 0 ? session.messages[at]!.text : r.objective;
  if (at >= 0) session.messages.splice(at);
  try {
    app.logger.info("task_resumed", { taskId: r.id, sessionId: r.sessionId });
    const reply = await app.orchestrator.handle(session, text, signal ? { signal } : {});
    await app.notifier.notify(`IMPEX restarted while it was working on "${text.replace(/\s+/g, " ").slice(0, 120)}", and carried on by itself (nothing it had done could happen twice):\n\n${reply.text}`, { title: "IMPEX: finished after a restart", kind: "message", session: r.sessionId }).catch(() => {});
    return { id: r.id, status: reply.status ?? "done" };
  } catch (e) {
    app.logger.warn("task_resume_failed", { taskId: r.id, detail: app.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
    await app.notifier.notify(`IMPEX restarted while it was working on "${text.replace(/\s+/g, " ").slice(0, 120)}" and could not finish it after the restart. Send it again if you still want it.`, { title: "IMPEX: a task was cut off by a restart", kind: "message", session: r.sessionId }).catch(() => {});
    return { id: r.id, status: "failed" };
  }
}
