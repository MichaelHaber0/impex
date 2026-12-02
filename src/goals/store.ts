// Background goals (ADR-0020): work too long for one task. IMPEX keeps at a goal across many work sessions
// on its own, each a normal task under the normal limits, and tells Michael when it is done or stuck.
// Stored in data/goals.json.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";

export const GOAL_STATUSES = ["active", "blocked", "done", "failed", "cancelled"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export interface Goal {
  id: string;
  title: string;
  objective: string;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
  /** The goal's own conversation: every work session continues it. */
  sessionId?: string;
  /** The conversation the goal was started from: its thread is shown as a child of it (ADR-0095). */
  parentSession?: string;
  /** Work sessions done so far, and the most allowed. */
  rounds: number;
  maxRounds: number;
  costUsd: number;
  /** Where the work stands: IMPEX's own report from the last session (clipped). */
  notes: string;
  /** blocked: what Michael has to provide. */
  needs?: string;
  nextRunAt: string;
  /** Sessions in a row that could not run at all (no model available). */
  errors: number;
}

export interface GoalStore {
  add(g: { title: string; objective: string; maxRounds: number; parentSession?: string }): Goal;
  list(): Goal[];
  get(id: string): Goal | undefined;
  /** Active goals whose next session is due, oldest first. */
  due(): Goal[];
  update(id: string, patch: Partial<Omit<Goal, "id" | "createdAt">>): Goal | undefined;
  /** Make a blocked, failed or cancelled goal active again with a fresh allowance of sessions. */
  resume(id: string, notes?: string): Goal | undefined;
  remove(id: string): boolean;
}

const KEEP_FINISHED = 30;

export function createGoalStore(file: string, now: () => number = Date.now, warn?: (detail: string) => void): GoalStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let goals: Goal[] = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { goals?: Goal[] };
    if (Array.isArray(data.goals)) goals = data.goals.filter((g) => g && typeof g.id === "string" && typeof g.objective === "string");
  } catch (e) {
    // Missing: start empty. Damaged: keep it aside, so the next save does not erase it (audit B-24).
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      const aside = `${file}.corrupt-${now()}`;
      try { if (e instanceof SyntaxError) renameRetry(file, aside); } catch { /* left where it is */ }
      warn?.(`goals.json could not be read (${e instanceof Error ? e.message : String(e)})${e instanceof SyntaxError ? `; it was moved to ${aside}` : ""}.`);
    }
  }
  const stamp = () => new Date(now()).toISOString();
  const persist = () => {
    // Finished goals are history: keep the newest few.
    const open = goals.filter((g) => g.status === "active" || g.status === "blocked");
    const closed = goals.filter((g) => g.status !== "active" && g.status !== "blocked").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, KEEP_FINISHED);
    goals = [...open, ...closed];
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, goals }, null, 2), "utf8");
    renameRetry(tmp, file);
  };
  return {
    add({ title, objective, maxRounds, parentSession }) {
      const goal: Goal = {
        id: `g_${randomBytes(4).toString("hex")}`, title: title.trim(), objective: objective.trim(), status: "active",
        createdAt: stamp(), updatedAt: stamp(), rounds: 0, maxRounds, costUsd: 0, notes: "", nextRunAt: stamp(), errors: 0,
        ...(parentSession ? { parentSession } : {}),
      };
      goals.push(goal);
      persist();
      return goal;
    },
    list: () => [...goals].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    get: (id) => goals.find((g) => g.id === id),
    due: () => goals.filter((g) => g.status === "active" && Date.parse(g.nextRunAt) <= now()).sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt)),
    update(id, patch) {
      const goal = goals.find((g) => g.id === id);
      if (!goal) return undefined;
      Object.assign(goal, patch, { updatedAt: stamp() });
      persist();
      return goal;
    },
    resume(id, notes) {
      const goal = goals.find((g) => g.id === id);
      if (!goal) return undefined;
      delete goal.needs;
      Object.assign(goal, { status: "active", rounds: 0, errors: 0, nextRunAt: stamp(), updatedAt: stamp(), ...(notes !== undefined ? { notes } : {}) });
      persist();
      return goal;
    },
    remove(id) {
      const before = goals.length;
      goals = goals.filter((g) => g.id !== id);
      if (goals.length === before) return false;
      persist();
      return true;
    },
  };
}
