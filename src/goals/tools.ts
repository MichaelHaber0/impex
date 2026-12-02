import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Goal, GoalStore } from "./store.ts";
import { nearlySame } from "../brain/initiative.ts";

export const GOALS_GROUP = "goals";
export const GOALS_DESCRIPTION = "long work you keep doing in the background across sessions";
export const GOALS_GRANTED = ["cancel_goal", "resume_goal"] as const; // safe without asking

export function describeGoal(g: Goal): string {
  const state = g.status === "blocked" && g.needs ? `blocked: ${g.needs}` : g.status;
  return `[${g.id}] ${g.title} (${state}, session ${g.rounds}/${g.maxRounds}, $${g.costUsd.toFixed(2)})`;
}

export function goalTools(store: GoalStore, limits: { maxRounds: number }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const startInput = z
    .object({
      title: z.string().min(3).max(80).describe("A short name for the goal."),
      objective: z.string().min(10).max(2000).describe("The whole goal as a complete brief: what to achieve, what 'done' looks like, any limits. It runs later without this conversation."),
      max_sessions: z.number().int().min(1).max(limits.maxRounds).optional().describe(`Work sessions allowed before you stop and report. Default ${limits.maxRounds}.`),
    })
    .strict();
  const start: Tool<z.infer<typeof startInput>> = {
    name: "start_goal",
    description:
      "Start a background goal: work that is too long for this conversation (research across many sources, a multi-part build, anything Michael wants done while he is away). " +
      "You then work on it by yourself in sessions, each under the normal limits and approval rules, and message Michael when it is done or you need him. Michael is asked to approve each new goal.",
    risk: "reversible", // not granted: like a schedule, it creates future autonomous work
    input: startInput,
    async run({ title, objective, max_sessions }, ctx) {
      // The same goal again (ADR-0086): the one already running or waiting is enough.
      const twin = store.list().find((g) => (g.status === "active" || g.status === "blocked") && (nearlySame(g.title, title) || nearlySame(g.objective, objective)));
      if (twin) return `Already a goal: [${twin.id}] "${twin.title}" (${twin.status}). Nothing was added; use resume_goal or list_goals.`;
      const open = store.list().filter((g) => g.status === "active").length;
      if (open >= 5) throw new Error("Five goals are already running. Finish or cancel one first (list_goals).");
      const goal = store.add({ title, objective, maxRounds: max_sessions ?? limits.maxRounds, ...(ctx?.sessionId ? { parentSession: ctx.sessionId } : {}) });
      return `Started goal [${goal.id}] "${goal.title}". The first work session begins within a minute; Michael is told when it is done or blocked.`;
    },
  };

  const none = z.object({}).strict();
  const list: Tool<z.infer<typeof none>> = {
    name: "list_goals",
    description: "List background goals and where each stands.",
    risk: "read_only",
    input: none,
    async run() {
      const goals = store.list();
      return goals.length ? goals.map((g) => `${describeGoal(g)}${g.notes ? `\n   ${g.notes.replace(/\s+/g, " ").slice(0, 300)}` : ""}`).join("\n") : "No goals.";
    },
  };

  const byId = z.object({ id: z.string().regex(/^g_[0-9a-f]{8}$/) }).strict();
  const cancel: Tool<z.infer<typeof byId>> = {
    name: "cancel_goal",
    description: "Stop working on a background goal.",
    risk: "reversible",
    input: byId,
    async run({ id }) {
      const g = store.get(id);
      if (!g) throw new Error(`No goal with id ${id}.`);
      store.update(id, { status: "cancelled" });
      return `Cancelled goal [${id}] "${g.title}".`;
    },
  };

  const resumeInput = z
    .object({ id: byId.shape.id, answer: z.string().max(1000).optional().describe("What Michael said in reply to what the goal needed, in his words.") })
    .strict();
  const resume: Tool<z.infer<typeof resumeInput>> = {
    name: "resume_goal",
    description: "Continue a goal that is blocked or used up its sessions, passing on Michael's answer if it was waiting for one.",
    risk: "reversible",
    input: resumeInput,
    async run({ id, answer }) {
      const g = store.get(id);
      if (!g) throw new Error(`No goal with id ${id}.`);
      if (g.status === "active") return `Goal [${id}] is already running.`;
      store.resume(id, answer ? `${g.notes}\nMichael answered: ${answer}`.trim().slice(-1800) : undefined);
      return `Resumed goal [${id}] "${g.title}" with ${g.maxRounds} more sessions.`;
    },
  };

  return [start, list, cancel, resume].map((t) => ({ ...t, group: GOALS_GROUP }));
}
