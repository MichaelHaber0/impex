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

/** Registrable-looking domain only (last two labels, DNS characters): no free text from the model. */
function where(input: unknown): string | undefined {
  const url = (input as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return undefined;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/[^a-z0-9.-]/g, "");
    return host.split(".").filter(Boolean).slice(-2).join(".").slice(0, 40) || undefined;
  } catch {
    return undefined;
  }
}

/** Map an error to a fixed category, so no attacker-controlled text reaches the prompt. */
function category(output: string): string {
  const status = output.match(/\bHTTP (\d{3})\b/)?.[1];
  if (status) return `HTTP ${status}`;
  if (/timed? ?out|timeout/i.test(output)) return "timeout";
  if (/not allowed/i.test(output)) return "blocked address";
  if (/invalid input|not a valid url/i.test(output)) return "invalid input";
  if (/rate.?limit/i.test(output)) return "rate-limited";
  if (/denied|declined/i.test(output)) return "not approved";
  return "error";
}

const MAX_TRACKS = 500;

export function createExperience(tasksFile: string, isTool: (name: string) => boolean = () => true): Experience {
  const tracks = new Map<string, Track>();

  function add(record: TaskRecord): void {
    for (const step of record.steps) {
      if (step.denied) continue; // a refusal by the governor or Michael is not a tool failure
      if (!/^[\w-]{1,64}$/.test(step.tool) || !isTool(step.tool)) continue; // model-invented names never become lessons
      const host = where(step.input);
      const key = host ? `${step.tool} on ${host}` : step.tool;
      if (step.ok) {
        tracks.delete(key);
        continue;
      }
      const t = tracks.get(key) ?? { key, fails: 0, lastError: "", lastAt: "" };
      t.fails += 1;
      t.lastError = category(step.output);
      t.lastAt = record.endedAt || record.startedAt;
      tracks.set(key, t);
      if (tracks.size > MAX_TRACKS) tracks.delete(tracks.keys().next().value as string);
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
      .map((t) => `${t.key} failed ${t.fails} times (${t.lastError})`);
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
