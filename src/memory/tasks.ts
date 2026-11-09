// Task history (READ.md §2 "Task Management"): reads data/tasks.jsonl, which the agent loop appends to.
import fs from "node:fs";
import type { TaskRecord } from "../brain/agent.ts";
import { checkCompletion } from "../brain/verifier.ts";

/** The newest `limit` task records, newest first. Malformed lines are skipped. */
export function recentTasks(file: string, limit: number): TaskRecord[] {
  if (!fs.existsSync(file)) return [];
  const out: TaskRecord[] = [];
  const lines = fs.readFileSync(file, "utf8").split("\n");
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as TaskRecord;
      if (typeof rec?.id === "string" && Array.isArray(rec.steps)) out.push(rec);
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
