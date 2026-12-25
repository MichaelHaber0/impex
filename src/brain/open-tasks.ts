// Tasks that are running now, written down as they go (bug B-10). tasks.jsonl only gets a record when a task
// ends, so a restart in the middle (self-restart, crash, update) left no trace of the task or of what it had
// already done. This journal (data/tasks-open.jsonl, beside tasks.jsonl) gets a line when a task starts, one per
// step, and one when it ends. At start-up, what is still open belonged to a process that is gone: it becomes an
// "interrupted" record in tasks.jsonl, with the steps that ran, and is carried on by itself where that can do
// nothing twice (src/cli/resume.ts, ADR-0301); the rest is told to Michael.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord, TaskMode, TaskRecord } from "./agent.ts";
import { writeFileAtomic } from "../shared/json-store.ts";
import { redactValue } from "../shared/logger.ts";
import { appendOwn } from "../shared/own-files.ts";
import type { Plan } from "./plan.ts";

interface StartLine { t: "start"; id: string; sessionId: string; objective: string; startedAt: string; pid: number; unattended?: string; carriedOn?: boolean; mode?: TaskMode; noResume?: boolean; freeOnly?: boolean; service?: boolean }
/** `at`: when it returned, so a task's age counts from its last sign of life, not from its start. */
interface StepLine { t: "step"; id: string; tool: string; ok: boolean; denied?: boolean; unknown?: boolean; at?: string }
interface EndLine { t: "end"; id: string }
/** An action that changes something is about to start (ADR-0094, every such tool since E-1140); its step line follows when it returns. */
interface InflightLine { t: "inflight"; id: string; tool: string; at?: string }
/** The plan as it stands after an accepted update (ADR-0125): an interrupted record keeps its requirements and progress. */
interface PlanLine { t: "plan"; id: string; plan: Plan }
type Line = StartLine | StepLine | EndLine | InflightLine | PlanLine;

export const openTasksFile = (tasksFile: string): string => path.join(path.dirname(tasksFile), "tasks-open.jsonl");

/** Open tasks of this process, per journal file: when the last one ends the file is emptied, so it never grows. */
const openHere = new Map<string, Set<string>>();
/** Journals that also hold a task left open on purpose (IMPEX is going down): not emptied by the last task that ends. */
const leftOpen = new Set<string>();

/** This process holds the data folder's lock (boot.ts): once another holds it, this one is gone and its tasks are cut off. */
let service = false;
export const journalAsService = (): void => { service = true; };

function append(file: string, line: Line): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    appendOwn(file, JSON.stringify(line) + "\n");
  } catch {
    // The journal is a safety net; a failed write never stops the task.
  }
}

export interface OpenTask {
  step(step: Pick<StepRecord, "tool" | "ok" | "denied" | "unknown">): void;
  /** An action that must not run twice starts now: if IMPEX stops before it returns, its outcome is unknown. */
  inflight(tool: string): void;
  /** The plan changed (only the newest counts). */
  plan(plan: Plan): void;
  end(): void;
  /** IMPEX is going down in the middle of the task: it stays in the journal, and the next start finds it cut off (E-1141). */
  leave(): void;
}

export interface OpenTaskStart {
  id: string; sessionId: string; objective: string; startedAt: string; unattended?: string;
  /** IMPEX carried this task on by itself after a restart (ADR-0301). */
  carriedOn?: boolean;
  mode?: TaskMode;
  /** Never carried on by itself (a job with limits that live only as long as the process). */
  noResume?: boolean;
  /** Carried on with free models only, as it was started (ADR-0402). */
  freeOnly?: boolean;
}

/** Note that a task has started. `objective` must already be redacted. */
export function beginOpenTask(tasksFile: string, task: OpenTaskStart): OpenTask {
  const file = openTasksFile(tasksFile);
  let mine = openHere.get(file);
  if (!mine) openHere.set(file, (mine = new Set()));
  mine.add(task.id);
  append(file, { t: "start", id: task.id, sessionId: task.sessionId, objective: task.objective.slice(0, 20_000), startedAt: task.startedAt, pid: process.pid, ...(task.unattended ? { unattended: task.unattended } : {}), ...(task.carriedOn ? { carriedOn: true } : {}), ...(task.mode ? { mode: task.mode } : {}), ...(task.noResume ? { noResume: true } : {}), ...(task.freeOnly ? { freeOnly: true } : {}), ...(service ? { service: true } : {}) });
  let ended = false;
  return {
    step(step) {
      if (!ended) append(file, { t: "step", id: task.id, tool: step.tool, ok: step.ok, ...(step.denied ? { denied: true } : {}), ...(step.unknown ? { unknown: true } : {}), at: new Date().toISOString() });
    },
    inflight(tool) {
      if (!ended) append(file, { t: "inflight", id: task.id, tool, at: new Date().toISOString() });
    },
    plan(plan) {
      if (!ended) append(file, { t: "plan", id: task.id, plan });
    },
    end() {
      if (ended) return;
      ended = true;
      mine.delete(task.id);
      if (mine.size === 0 && !leftOpen.has(file)) {
        try { writeFileAtomic(file, ""); } catch { append(file, { t: "end", id: task.id }); }
      } else append(file, { t: "end", id: task.id });
    },
    leave() {
      if (ended) return;
      ended = true;
      mine.delete(task.id);
      leftOpen.add(file);
    },
  };
}

/**
 * Called once at start-up, by the one process that holds the data folder's lock: every task the journal still
 * shows as open was cut off. Each becomes an "interrupted" record in tasks.jsonl. Returns them, oldest first.
 * `keep` is told them before the journal is emptied, so a crash in between cannot lose a task that is to be carried on.
 * `alive`: whether the process that ran a task still runs. Asked only for one that did not hold the lock (the terminal
 * chat, the MCP server share the folder): its task is its own and still going, never carried on beside it (E-1145).
 */
export function recoverInterrupted(tasksFile: string, o: { now?: () => number; redact?: (text: string) => string; keep?: (records: TaskRecord[]) => void; alive?: (pid: number, startedAt: string) => boolean } = {}): TaskRecord[] {
  const file = openTasksFile(tasksFile);
  let text: string;
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const open = new Map<string, { start: StartLine; steps: StepLine[]; running?: string; lastAt?: string; plan?: Plan }>();
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    let line: Line;
    try { line = JSON.parse(raw) as Line; } catch { continue; } // a half-written last line
    if (!line || typeof line.id !== "string") continue;
    if (line.t === "start" && typeof line.objective === "string") open.set(line.id, { start: line, steps: [] });
    else if (line.t === "step") {
      const task = open.get(line.id);
      if (task) {
        task.steps.push(line);
        if (line.at) task.lastAt = line.at;
        if (task.running === line.tool) delete task.running;
      }
    } else if (line.t === "inflight" && typeof line.tool === "string") {
      const task = open.get(line.id);
      if (task) { task.running = line.tool; if (line.at) task.lastAt = line.at; }
    }
    else if (line.t === "plan" && line.plan && Array.isArray(line.plan.steps)) {
      const task = open.get(line.id);
      if (task) task.plan = line.plan;
    }
    else if (line.t === "end") open.delete(line.id);
  }
  // A task of this very process is still running (recovery is meant for start-up, before any task).
  const cut = [...open.values()].filter((x) => (x.start.pid === process.pid ? !openHere.get(file)?.has(x.start.id) : x.start.service || !o.alive?.(x.start.pid, x.start.startedAt)));
  const endedAt = new Date((o.now ?? Date.now)()).toISOString();
  const redact = o.redact ?? ((s: string) => s);
  const records = cut.map(({ start, steps, running, lastAt, plan }): TaskRecord => ({
    id: start.id, sessionId: start.sessionId, objective: start.objective, status: "interrupted", ...(start.unattended ? { unattended: start.unattended } : {}),
    ...(start.carriedOn ? { carriedOn: true } : {}), ...(start.mode ? { mode: start.mode } : {}), ...(start.noResume ? { noResume: true } : {}), ...(start.freeOnly ? { freeOnly: true } : {}), ...(lastAt ? { lastAt } : {}),
    startedAt: start.startedAt, endedAt, modelCalls: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
    steps: [
      ...steps.map((s) => ({ tool: s.tool, input: {}, ok: s.ok, ...(s.denied ? { denied: true } : {}), ...(s.unknown ? { unknown: true } : {}), output: "", latencyMs: 0 })),
      // The action that was running when the process died: it may or may not have happened.
      ...(running ? [{ tool: running, input: {}, ok: false, unknown: true, risk: "consequential" as const, output: "Outcome unknown: IMPEX stopped while this action was running.", latencyMs: 0 }] : []),
    ],
    error: "IMPEX stopped (a restart or a crash) while this task was running.",
    ...(plan ? { plan } : {}),
  }));
  try {
    if (records.length) o.keep?.(records);
    if (records.length) fs.appendFileSync(tasksFile, records.map((r) => JSON.stringify(redactValue(r, redact)) + "\n").join(""), "utf8");
    const still = [...open.values()].filter((x) => !cut.includes(x));
    writeFileAtomic(file, still.flatMap((x): Line[] => [x.start, ...x.steps, ...(x.plan ? [{ t: "plan" as const, id: x.start.id, plan: x.plan }] : []), ...(x.running ? [{ t: "inflight" as const, id: x.start.id, tool: x.running }] : [])]).map((l) => JSON.stringify(l) + "\n").join(""));
    leftOpen.delete(file);
  } catch {
    return []; // could not record them: leave the journal for the next start
  }
  return records;
}

/** One line per interrupted task for Michael: what it was and which of its steps changed something. */
export function describeInterrupted(records: TaskRecord[], changes: (tool: string) => boolean): string {
  const lines = records.slice(0, 5).map((r) => {
    const ran = r.steps.filter((s) => s.ok && !s.denied);
    const changed = [...new Set(ran.filter((s) => changes(s.tool)).map((s) => s.tool))];
    const unknown = r.steps.filter((s) => s.unknown).map((s) => s.tool);
    const running = unknown.length ? ` ${unknown.join(", ")} was running when IMPEX stopped: its outcome is unknown, so check it before doing it again.` : "";
    const what = r.objective.replace(/\s+/g, " ").slice(0, 140);
    const left = r.plan?.steps.filter((s) => s.status === "pending" || s.status === "in_progress").length ?? 0;
    const planLeft = left ? ` ${left} of its ${r.plan!.steps.length} plan steps were still open.` : "";
    return `- "${what}": ${ran.length} step${ran.length === 1 ? "" : "s"} had run${changed.length ? `, including ones that change things: ${changed.slice(0, 8).join(", ")}` : ", none that change anything"}.${planLeft}${running}`;
  });
  const more = records.length > 5 ? `\n(and ${records.length - 5} more, under Tasks)` : "";
  return `IMPEX restarted while ${records.length === 1 ? "a task was" : `${records.length} tasks were`} still running. I did not run ${records.length === 1 ? "it" : "them"} again, so nothing is done twice:\n${lines.join("\n")}${more}\nSay "continue" in that conversation, or send the request again, if you still want it.`;
}
