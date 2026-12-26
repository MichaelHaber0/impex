// Task history (READ.md §2 "Task Management"): reads data/tasks.jsonl, which the agent loop appends to.
import fs from "node:fs";
import path from "node:path";
import type { TaskRecord } from "../brain/agent.ts";
import { checkCompletion } from "../brain/verifier.ts";
import { redactValue } from "../shared/logger.ts";
import { linesFromEnd } from "../shared/tail.ts";

/** A task done outside the agent loop (a message answered by a program) goes into the same history. Never throws. */
export function appendTask(file: string, record: TaskRecord, redact: (t: string) => string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(redactValue(record, redact)) + "\n", "utf8");
  } catch { /* the history is a record of the work, never a reason to fail it */ }
}

/**
 * The newest `limit` task records, newest first. Malformed lines are skipped. Read from the end of the file, only as far
 * as needed (E-172): the file is never cut back.
 */
export function recentTasks(file: string, limit: number): TaskRecord[] {
  const out: TaskRecord[] = [];
  if (limit <= 0) return out;
  for (const line of linesFromEnd(file)) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as TaskRecord;
      if (typeof rec?.id === "string" && Array.isArray(rec.steps)) out.push(rec);
      if (out.length >= limit) break;
    } catch {
      // malformed line: skip
    }
  }
  return out;
}

/** Stopped early (limit, failure, cancel) or ended with plan steps still open. */
export function isUnfinished(record: TaskRecord): boolean {
  return record.status !== "done" || !checkCompletion(record.plan).ok;
}
