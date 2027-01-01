import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Goal, GoalStore } from "./store.ts";
import { currentTaskOrigin, nearlySame, whoseIdea } from "../brain/initiative.ts";
import { declinesHelp, FREE_ONLY, handOn } from "../brain/paid-words.ts";
import { OWN_LINE } from "../governor-recipients.ts";
import { marksFrom } from "../execution/handover.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { notInBrief, piecesOf } from "./asked.ts";
import { isCodingJob, wantsFull } from "./full.ts";
import { missionState, STATE_WORDS } from "../missions/state.ts";
import { showsKept } from "../models/private-data.ts";
import { own } from "../shared/owner.ts";

export const GOALS_GROUP = "goals";
export const GOALS_DESCRIPTION = "long work in the background";
export const GOALS_GRANTED = ["cancel_goal", "resume_goal", "pause_goal"] as const; // safe without asking

export function describeGoal(g: Goal, now: number = Date.now(), halted = false): string {
  const state = (g.status === "blocked" || g.status === "failed") && g.needs ? `${g.status}: ${g.needs}`
    : g.status === "active" && g.cutOff ? "active, carrying on a session that was cut off" : g.status;
  // ADR-0241: the twelve-state reading, read from what is really happening, added after the plain status.
  const m = missionState(g, { now, halted });
  const stage = STATE_WORDS[m.state];
  const extra = stage !== g.status && stage !== "completed" && stage !== "executing" ? `, ${stage}${m.why && g.status === "active" ? ` (${m.why})` : ""}` : "";
  return `[${g.id}] ${g.title} (${state}, session ${g.full ? `${g.rounds}, until it is done` : `${g.rounds}/${g.maxRounds}`}, $${g.costUsd.toFixed(2)}${extra}${g.dueAt ? `, due ${g.dueAt.slice(0, 10)}` : ""})`;
}

/** What the model that starts or resumes a goal must know: told only "Resumed goal", it went on to do the goal's work in the chat, beside the goal's own session (E-1799). */
const ALONE = "Its own work session begins within a minute and it goes on by itself; Michael is told when it is done or needs him. Say only that to him: nothing of its work is to be done in this conversation.";

/** A message this long says more than a brief written from memory keeps; a shorter one is not looked at. */
const LONG_ASK = 300;
const MOST_CHARS = 4000;
/**
 * The goal's brief, with the line that no paid model may help it when he said so, or when the goal is not his idea (ADR-0402).
 * The brief is a model's text and he may have said it only in the conversation. The line holds here and on the server.
 */
function brief(objective: string): string {
  const o = currentTaskOrigin();
  return o && (handOn(o).freeOnly || whoseIdea("goal").by === "impex") ? withoutPaid(objective) : objective;
}
/** The brief of a goal that no paid model may help. */
export const withoutPaid = (objective: string, most = MOST_CHARS): string => (declinesHelp(objective) ? objective : `${objective.slice(0, most - FREE_ONLY.length - 1)}\n${FREE_ONLY}`);

/**
 * Adds a goal unless the same one is already open; the one place both start_goal and the cloud server's owner API
 * (a goal handed over from the PC, ADR-0100) create goals, so both keep the same rules.
 */
export function addGoal(store: GoalStore, g: { title: string; objective: string; ask?: string; outside?: boolean; maxRounds: number; maxHours?: number; parentSession?: string; dueAt?: string; full?: boolean }, notHis = false): string {
  // The same goal again (ADR-0086): the one already running or waiting is enough.
  const twin = store.list().find((x) => (x.status === "active" || x.status === "blocked") && (nearlySame(x.title, g.title) || nearlySame(x.objective, g.objective)));
  if (twin) {
    showsKept(twin);
    return `Already a goal: [${twin.id}] "${twin.title}" (${twin.status}). Nothing was added; use resume_goal or list_goals.`;
  }
  // He may give as many as he likes: they wait for their turn (ADR-0543). Goals that are IMPEX's own idea, or begun after outside text, stay few.
  if ((notHis || g.outside || whoseIdea("goal").by === "impex") && store.list().filter((x) => x.status === "active").length >= 5) {
    throw new Error("Five goals are already running, and only a job he gives himself to be carried on until it is done may be added to them. Finish or cancel one first (list_goals).");
  }
  const goal = store.add(g);
  return `Started goal [${goal.id}] "${goal.title}". ${own(ALONE)}`;
}

/**
 * The always-on cloud server's goals, reached from the PC over the cloud link (ADR-0100). A goal placed there keeps
 * running while the PC is off; it cannot use the PC's apps, files, screen or signed-in browser.
 */
export interface CloudGoals {
  add(g: { title: string; objective: string; maxRounds: number; maxHours?: number; outside?: true; said?: string; full?: true }): Promise<string>;
  list(): Promise<string>;
  /** Michael's "Where work runs" setting. */
  mode(): "both" | "computer" | "cloud";
}

export function goalTools(store: GoalStore, limits: { maxRounds: number; maxHours?: number }, cloud?: CloudGoals): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const baseInput = z
    .object({
      title: z.string().min(3).max(80).describe("A short name for the goal."),
      objective: z.string().min(10).max(MOST_CHARS).describe("The whole goal as a complete brief: what to achieve, what 'done' looks like, any limits. It runs later without this conversation."),
      max_sessions: z.number().int().min(1).max(limits.maxRounds).optional().describe(`Work sessions allowed before you stop and report. Default ${limits.maxRounds}.`),
      max_hours: z.number().int().min(1).max(limits.maxHours ?? 720).optional().describe(`Wall-clock hours the goal may work in all (waiting for free models counts). Default ${limits.maxHours ?? 72}; a big build such as a game may need a day or more.`),
      due: z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T[\d:.+Z-]+)?$/).optional().describe("The date he needs it done by (YYYY-MM-DD), only when he named one: IMPEX looks ahead to it and tells him when time is short."),
    })
    .strict();
  const placedInput = baseInput.extend({
    where: z.enum(["here", "cloud"]).optional().describe("here = this computer (can use its apps, files and browser; runs only while it is on). cloud = the always-on server (keeps going while this computer is off; no desktop, files or sign-ins of this computer). Default here, or cloud when Michael chose cloud only."),
  });
  // `where` is offered only when a cloud server is linked: naming an absent choice made models use it.
  const startInput = (cloud ? placedInput : baseInput) as z.ZodType<z.infer<typeof placedInput>>;
  let named: string | undefined; // the message whose left-out parts were named last
  const start: Tool<z.infer<typeof placedInput>> = {
    name: "start_goal",
    description:
      "Start a background goal: work that is too long for this conversation (research across many sources, a multi-part build, anything Michael wants done while he is away). " +
      "You then work on it by yourself in sessions, each under the normal limits and approval rules, and message Michael when it is done or you need him. Michael is asked to approve each new goal. A message of his that begins with /goal asks for one.",
    risk: "reversible", // not granted: like a schedule, it creates future autonomous work
    keepsText: true,
    input: startInput,
    async run({ title, objective: asked, max_sessions, max_hours, due, where }, ctx) {
      const objective = brief(asked);
      const maxRounds = max_sessions ?? limits.maxRounds, marks = marksFrom(ctx); // after outside text, its text is not his: what he wrote goes with it (E-1696)
      // A coding job he gave goes on until it is done, unless an end was set for it (ADR-0543).
      const coding = !marks.outside && !max_sessions && !max_hours && isCodingJob(ctx?.said) && isCodingJob(`${title}\n${objective}`) && whoseIdea("goal").by === "michael";
      const full = wantsFull(ctx?.said) || coding ? { full: true as const } : {};
      // The brief is all the goal and its final check ever see of the request. What it leaves out of his message is named, once: the model knows what belongs to the goal (E-1998).
      const his = marks.outside ? "" : ctx?.said ?? "", key = `${ctx?.sessionId ?? ""} ${his}`;
      const missing = named !== key && his.length > LONG_ASK ? notInBrief(piecesOf(his), `${title}\n${objective}`) : [];
      named = key;
      if (missing.length) throw new NotAttempted(`Not started yet. The goal sees only its objective, and this one leaves out what he wrote:\n${missing.map((m) => `- ${m}`).join("\n")}\nCall start_goal again with what of this belongs to the goal in the objective, in his words. What does not belong to it stays out.`);
      if (cloud) {
        const mode = cloud.mode();
        const place = mode === "cloud" ? "cloud" : where ?? "here";
        if (place === "cloud") {
          if (mode === "computer") throw new Error("Michael chose to run work on his computer only, so the goal is not sent to the cloud server. Start it here instead (where: here).");
          let out: string;
          try { out = await cloud.add({ title, objective, maxRounds, ...(max_hours ? { maxHours: max_hours } : {}), ...marks, ...full }); } catch (e) {
            throw new Error(`The cloud server could not take the goal, so nothing was started there: ${e instanceof Error ? e.message : String(e)}`);
          }
          return `On the cloud server: ${out}`;
        }
      }
      return addGoal(store, { title, objective, maxRounds, ...full, ...(max_hours ? { maxHours: max_hours } : {}), ...(due ? { dueAt: new Date(due.length === 10 ? `${due}T23:59:00` : due).toISOString() } : {}), ...(ctx?.sessionId ? { parentSession: ctx.sessionId } : {}), ...(marks.outside ? { outside: true, ask: marks.said } : {}) });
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
      showsKept(...goals);
      // What it needs and its notes are IMPEX's own words, each on a line that says so (E-1496).
      const here = goals.length ? goals.map(({ needs, ...g }) => [describeGoal(g), ...[needs, g.notes].flatMap((t) => (t ? [`${OWN_LINE}${t.replace(/\s+/g, " ").slice(0, 300)}`] : []))].join("\n")).join("\n") : "No goals.";
      if (!cloud) return here;
      let there: string;
      try { there = await cloud.list(); } catch (e) { there = `(could not be read: ${e instanceof Error ? e.message : String(e)})`; }
      return `On this computer:\n${here}\n\nOn the cloud server (to cancel or resume one of these, hand that to the server with cloud_do):\n${there}`;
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
      showsKept(g);
      store.update(id, { status: "cancelled" });
      return `Cancelled goal [${id}] "${g.title}".`;
    },
  };

  const pause: Tool<z.infer<typeof byId>> = {
    name: "pause_goal",
    description: "Pause a background goal at Michael's word: a session that is running stops now, nothing starts until resume_goal. What it already did is kept and is not repeated.",
    risk: "reversible",
    input: byId,
    async run({ id }) {
      const g = store.get(id);
      if (!g) throw new Error(`No goal with id ${id}.`);
      if (g.status !== "active") return `Goal [${id}] is ${g.status}, not running: nothing to pause.`;
      if (g.paused) return `Goal [${id}] is already paused.`;
      showsKept(g);
      store.pause(id);
      return `Paused goal [${id}] "${g.title}". Say "resume goal ${id}" to carry on from where it stopped.`;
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
      const o = currentTaskOrigin();
      if (o && !o.unattended && handOn(o).freeOnly) store.update(id, { objective: brief(g.objective) }); // his no counts from now on
      if (g.status === "active" && !g.paused) return `Goal [${id}] is already running. ${own(ALONE)}`;
      showsKept(g);
      const wasPaused = g.status === "active";
      // `answer` is the model's account of what he said, so it is a note; the message he typed is his word (E-1432).
      const origin = currentTaskOrigin();
      store.resume(id, answer ? `${g.notes}\nMichael answered: ${answer}`.trim().slice(-1800) : undefined, origin && !origin.unattended ? origin.said[0] : undefined);
      return `Resumed goal [${id}] "${g.title}" ${wasPaused ? "from where it was paused" : `with ${g.maxRounds} more sessions and a fresh time allowance`}. ${own(ALONE)}`;
    },
  };

  return [start, list, cancel, pause, resume].map((t) => ({ ...t, group: GOALS_GROUP }));
}
