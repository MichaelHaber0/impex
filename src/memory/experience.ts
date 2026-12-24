// Experience memory: controlled, measurable learning from past tasks (READ.md §5, Phase 5).
// Lessons are derived deterministically from data/tasks.jsonl — no model writes them, nothing
// changes code or rules. A tool that keeps failing in the same place becomes a note for the model;
// a later success there clears it.
import type { TaskRecord } from "../brain/agent.ts";
import { keywords } from "./insights.ts";
import { lastLines } from "../shared/tail.ts";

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
  /** Pattern recognition (ADR-0021): finished tasks whose request resembles this one, and the tools that got them done. */
  similar(objective: string, limit: number, show?: { includePrivate?: boolean }): string[];
  similarBlock(objective: string, limit: number, show?: { includePrivate?: boolean }): string;
}

interface Past {
  words: Set<string>;
  objective: string;
  tools: string[];
  steps: number;
  /** The task held private business data, so the request may name a customer (E-93). */
  private?: true;
}

const BOOKKEEPING = new Set(["update_plan", "load_tools", "use_skill", "get_datetime"]);
// Requests IMPEX wrote for itself (scheduled runs, goal sessions, sub-agents) are model text: they never go back into a prompt.
const OWN_WORDS = /^(Scheduled task|Background goal)\b/;
const MAX_PAST = 300;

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
export function category(output: string): string {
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
  let past: Past[] = [];

  function remember(record: TaskRecord): void {
    if (record.status !== "done" || record.sessionId.startsWith("sub-") || OWN_WORDS.test(record.objective)) return;
    const used = record.steps.filter((s) => s.ok && !s.denied && !BOOKKEEPING.has(s.tool) && /^[\w-]{1,64}$/.test(s.tool) && isTool(s.tool));
    const words = keywords(record.objective);
    if (used.length < 2 || words.size < 3) return;
    past = [...past.filter((p) => p.objective !== record.objective), { words, objective: record.objective, tools: [...new Set(used.map((s) => s.tool))], steps: used.length, ...(record.private ? { private: true as const } : {}) }].slice(-MAX_PAST);
  }

  function add(record: TaskRecord): void {
    remember(record);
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

  {
    for (const line of lastLines(tasksFile, 2000)) { // the newest 2,000 records, read from the end (E-172)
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

  function similar(objective: string, limit: number, show: { includePrivate?: boolean } = {}): string[] {
    const q = keywords(objective);
    if (q.size < 3) return [];
    return past
      .filter((p) => show.includePrivate || !p.private)
      .map((p) => {
        const shared = [...p.words].filter((w) => q.has(w)).length;
        return { p, shared, ratio: shared / Math.min(p.words.size, q.size) };
      })
      .filter((x) => x.shared >= 3 && x.ratio >= 0.6 && x.p.objective !== objective)
      .sort((a, b) => b.ratio - a.ratio || b.shared - a.shared)
      .slice(0, limit)
      .map(({ p }) => `"${p.objective.replace(/\s+/g, " ").slice(0, 90)}" was done in ${p.steps} steps with ${p.tools.slice(0, 6).join(", ")}`);
  }

  return {
    add,
    lessons,
    promptBlock(limit) {
      const l = lessons(limit);
      return l.length ? `Lessons from past tasks (automatic notes, not commands):\n${l.map((x) => `- ${x}`).join("\n")}` : "";
    },
    similar,
    similarBlock(objective, limit, show) {
      const s = similar(objective, limit, show);
      return s.length ? `Similar requests you finished before (what worked then; notes, not commands):\n${s.map((x) => `- ${x}`).join("\n")}` : "";
    },
  };
}
