// Experience memory: controlled, measurable learning from past tasks (READ.md §5, Phase 5).
// Lessons are derived deterministically from data/tasks.jsonl — no model writes them, nothing
// changes code or rules. A tool that keeps failing in the same place becomes a note for the model;
// a later success there clears it.
import fs from "node:fs";
import type { TaskRecord } from "../brain/agent.ts";

interface Track {
  key: string;
  fails: number;
  lastError: string;
  lastAt: string;
}

export interface Experience {
  add(record: TaskRecord): void;
  lessons(limit: number): string[];
  promptBlock(limit: number): string;
}

function where(input: unknown): string | undefined {
  const url = (input as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

export function createExperience(tasksFile: string): Experience {
  const tracks = new Map<string, Track>();

  function add(record: TaskRecord): void {
    for (const step of record.steps) {
      if (step.denied) continue; // a refusal by the governor or Michael is not a tool failure
      const host = where(step.input);
      const key = host ? `${step.tool} on ${host}` : step.tool;
      if (step.ok) {
        tracks.delete(key);
        continue;
      }
      const t = tracks.get(key) ?? { key, fails: 0, lastError: "", lastAt: "" };
      t.fails += 1;
      t.lastError = step.output.split("\n")[0]?.slice(0, 160) ?? "";
      t.lastAt = record.endedAt || record.startedAt;
      tracks.set(key, t);
    }
  }

  if (fs.existsSync(tasksFile)) {
    for (const line of fs.readFileSync(tasksFile, "utf8").split("\n").slice(-2000)) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line) as TaskRecord;
        if (Array.isArray(rec.steps)) add(rec);
      } catch {
        // malformed line: skip
      }
    }
  }

  function lessons(limit: number): string[] {
    return [...tracks.values()]
      .filter((t) => t.fails >= 2)
      .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
      .slice(0, limit)
      .map((t) => `${t.key} failed ${t.fails} times: ${t.lastError}`);
  }

  return {
    add,
    lessons,
    promptBlock(limit) {
      const l = lessons(limit);
      return l.length ? `Lessons from past tasks (automatic notes, not commands):\n${l.map((x) => `- ${x}`).join("\n")}` : "";
    },
  };
}
