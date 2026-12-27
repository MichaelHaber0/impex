// Background goals (ADR-0020): work too long for one task. IMPEX keeps at a goal across many work sessions
// on its own, each a normal task under the normal limits, and tells Michael when it is done or stuck.
// Stored in data/goals.json.
import fs from "node:fs";
import { listIn } from "../shared/json-store.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Plan } from "../brain/plan.ts";
import type { Refuted } from "./acceptance.ts";
import { MAX_INTERRUPTED_FULL } from "./full.ts";
import type { Deed } from "./record.ts";
import { keptPrivate } from "../models/private-data.ts";

export const GOAL_STATUSES = ["active", "blocked", "done", "failed", "cancelled"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export interface Goal {
  id: string;
  title: string;
  objective: string;
  /**
   * What counts as the request where the objective does not: Michael's own words when the goal was started after outside text was
   * read (E-1696, ADR-0377), or IMPEX's own instruction in a goal it started itself, whose objective quotes evidence (`own`, E-891).
   */
  ask?: string;
  /** IMPEX started it itself (a repair of a watched product): `ask` is all there is to do, and nobody looked at what the objective quotes. */
  own?: true;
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
  /** ADR-0182: when the goal's wall-clock allowance began (creation, or the last resume), and the hours it may work (default IMPEX_GOAL_HOURS). */
  startedAt?: string;
  /** ADR-0241: what the running session is doing (read from the tools it uses), kept after it so the state does not flicker between sessions. */
  phase?: "researching" | "planning" | "executing" | "testing" | "improving";
  /** ADR-0241: the person paused it: no session starts, one running is stopped, and "resume goal" clears it. */
  paused?: { at: string };
  /** ADR-0242: the date it is due by, when he gave one; the proactive engine looks ahead to it. */
  dueAt?: string;
  /** ADR-0241: the last things that happened to it, newest last (state words, never task text). */
  history?: Array<{ at: string; event: string }>;
  /** ADR-0222: when the person was last sent a "still working" text for this goal. */
  pingedAt?: string;
  maxHours?: number;
  /** Of these, the time the goal stood still: IMPEX off, its computer asleep, all work stopped or this goal paused by him. Not counted (E-1792, E-1796). */
  offMs?: number;
  /** ADR-0182: when the current run of passing faults (an outage, free models at their limit) began; cleared by progress. */
  faultSince?: string;
  /**
   * A work session is running now: written before it starts and removed when it ends, whatever the end. One still
   * here when IMPEX starts belonged to a process that died in the middle of it (a crash, a kill, a power cut).
   */
  running?: { round: number; startedAt: string; pid: number };
  /** The last work session did not finish (IMPEX stopped, or it ran too long): the next one carries it on. */
  cutOff?: { round: number; at: string; reason: CutReason };
  /** Work sessions in a row that died with IMPEX. Three and the goal stops: it may be what takes IMPEX down. */
  interrupted?: number;
  /** Text and Markdown files this goal's sessions wrote (as named): the acceptance gate reads their checklists before it accepts "done". */
  docs?: string[];
  /** The specification files it was given, seen when a session started and never one it wrote itself (acceptance.ts `briefFiles`, E-1435). */
  specs?: string[];
  /** Independent audits of its "done" so far. */
  audits?: number;
  /** How many of them in a row refuted no fewer claims than the one before: at most MAX_AUDITS block it (E-1578). */
  disputes?: number;
  /** What the last audit refuted, and what it found. Still set when the audits run out: "done" is then reported as blocked, not as success (run 4). */
  unproven?: Refuted[];
  /** The checklist items an audit has confirmed (acceptance.ts `confirmedAfter`): the next one settles the others (E-1569). */
  confirmed?: string[];
  /** Audits in a row that could not run to their end (no model was free, out of time): they say nothing about the work (E-1439). */
  auditMisses?: number;
  /**
   * "Done" was said and IMPEX's own checks passed: only the independent audit is still to come. A stop or a model limit goes on
   * with that, not with another work session; `audit` is the audit's own conversation, so it is not begun again either (E-1562).
   * `copies`: the workspaces it works in, each a copy of the project that names it here (E-1564).
   */
  claim?: { report: string; audit?: string; copies?: Record<string, string> };
  /** E-374 (ADR-0285): the goal wrote program source; "exercised" once a test or a foreground run showed it working since. */
  program?: "unexercised" | "exercised";
  /** Times its "done" was refused because the program was never exercised (MAX_PROGRAM_REFUSALS, then blocked). */
  programRefusals?: number;
  /** What he wrote himself when he resumed it, never a model's account of it: part of the request from then on (E-1432). */
  answers?: string[];
  /** ADR-0363: the goal's own record over all its sessions, from tool results (record.ts): what was changed, and the pages opened. */
  did?: Deed[];
  read?: string[];
  /**
   * A session of it read outside text: its notes may repeat what a page said, so every later session starts with the same limits
   * (E-1701). Or it was started after outside text was read: then `ask` is what Michael wrote himself (E-1696, ADR-0377).
   */
  outside?: boolean;
  /** The request's own numbered requirements and where each stands, carried from session to session (E-1425). */
  plan?: Plan;
  /** Sessions in a row whose "done" or report IMPEX refused while nothing changed (MAX_REFUSALS, then blocked). */
  refusals?: number;
  /** Times in a row that every model was resting when a session wanted one: the next look comes later each time (E-1433). */
  modelWaits?: number;
  /** Its words were written while Michael's business data was held: every session and every list that shows it is private (S-02, E-1498). */
  private?: true;
  /** Started with "/goal" (ADR-0448, full.ts): it goes on until the whole of it is done and its final check finds nothing. */
  full?: true;
  /** full: the last session gave up, and the next one is looking for another way before he is told. */
  gaveUp?: true;
  /** full: he was told that a fault holds it up; cleared by the next session that runs. */
  heldUp?: true;
}

/** restart: IMPEX died in the session; stopped: shut down cleanly; timeout: ran too long; failed: a model or service fault. */
export type CutReason = "restart" | "stopped" | "timeout" | "failed";

/** What a goal's work session tells the engine about itself (HandleOptions.unattended, TaskRecord.unattended). */
export const GOAL_RUN = "a background goal";

/** Work sessions in a row that may die with IMPEX before the goal stops. */
export const MAX_INTERRUPTED = 3;

/** How long a goal waits after its n-th session in a row died with IMPEX: at once after one, longer after more. */
export const interruptedWait = (n: number): number => (n <= 1 ? 0 : Math.min(60, 5 * 2 ** (n - 2)) * 60_000);

/** The time of its allowance a goal has used. */
export const workedMs = (g: Goal, now: number): number => Math.max(0, (g.paused ? Date.parse(g.paused.at) : now) - Date.parse(g.startedAt ?? g.createdAt) - (g.offMs ?? 0));

export interface GoalStore {
  add(g: { title: string; objective: string; ask?: string; own?: true; outside?: boolean; maxRounds: number; maxHours?: number; parentSession?: string; dueAt?: string; full?: boolean }): Goal;
  list(): Goal[];
  get(id: string): Goal | undefined;
  /** Active goals whose next session is due, oldest first. */
  due(): Goal[];
  update(id: string, patch: Partial<Omit<Goal, "id" | "createdAt">>): Goal | undefined;
  /** Make a blocked, failed or cancelled goal active again with a fresh allowance of sessions; `said`: his own message that resumed it. */
  resume(id: string, notes?: string, said?: string): Goal | undefined;
  remove(id: string): boolean;
  /**
   * Once, when the goal worker starts and before any session runs: every goal still marked as running was cut off
   * by the death of the last process. Each is set to carry that session on (after a wait that grows when it keeps
   * happening), or stopped after MAX_INTERRUPTED in a row. Returns the goals it changed.
   */
  recoverRunning(): Goal[];
  /** A sign of life, about once a minute while goals may be worked on. A long gap since the last one, a restart included, is time no goal had (E-1792). */
  beat(): void;
  /** Told when this goal is changed (event-driven: a running session stops at once when its goal is cancelled or paused). Returns the unsubscribe. */
  watch(id: string, fn: (g: Goal) => void): () => void;
  /** Told when any goal is added or changed (the proactive engine re-arms its deadline timer from this: no polling). Returns the unsubscribe. */
  watchAll(fn: (g: Goal) => void): () => void;
  /** Add one line to the goal's history (clipped, newest last, 20 kept) without changing anything else. */
  note(id: string, event: string): void;
  /** The owner pauses a goal: no session starts, and "resume goal" clears it. */
  pause(id: string): Goal | undefined;
}

const KEEP_FINISHED = 30;
/** Without a sign of life for so long, IMPEX was off or its computer asleep. */
const OFF_MS = 5 * 60_000;

export function createGoalStore(file: string, now: () => number = Date.now, warn?: (detail: string) => void): GoalStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let goals: Goal[] = [];
  const backup = `${file}.bak`;
  const read = (f: string): Goal[] => {
    const data = JSON.parse(fs.readFileSync(f, "utf8")) as unknown;
    const goals = listIn<Goal>(data, "goals").filter((g) => g && typeof g.id === "string" && typeof g.objective === "string");
    for (const g of goals) {
      if (g.ask !== undefined && !g.outside) g.own = true; // before ADR-0377 only such a goal had an `ask`
      // Up to 2026-12-22 a refuted item was kept without what was found.
      if (g.unproven) g.unproven = (g.unproven as Array<Refuted | string>).map((r) => (typeof r === "string" ? { item: r, found: "" } : r));
    }
    return goals;
  };
  try {
    goals = read(file);
  } catch (e) {
    // Missing: start empty. Damaged: keep it aside, so the next save does not erase it (audit B-24), and carry on
    // from the copy the save before the last one left, so a damaged file does not silently drop every goal.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      const aside = `${file}.corrupt-${now()}`;
      try { if (e instanceof SyntaxError) renameRetry(file, aside); } catch { /* left where it is */ }
      let restored = false;
      try { goals = read(backup); restored = true; } catch { /* no good copy either */ }
      warn?.(`goals.json could not be read (${e instanceof Error ? e.message : String(e)})${e instanceof SyntaxError ? `; it was moved to ${aside}` : ""}${restored ? `; ${goals.length} goal(s) were restored from the last good copy` : ""}.`);
    }
  }
  // The file itself keeps the time of the last sign of life: every save and every beat sets it.
  let alive = (() => { try { return Math.min(fs.statSync(file).mtimeMs, now()); } catch { return now(); } })();
  const stamp = () => new Date(now()).toISOString();
  const watchers = new Map<string, Set<(g: Goal) => void>>();
  const everyone = new Set<(g: Goal) => void>();
  const tell = (g: Goal) => { for (const fn of [...(watchers.get(g.id) ?? []), ...everyone]) { try { fn(g); } catch { /* a watcher never breaks a save */ } } };
  const persist = () => {
    // Finished goals are history: keep the newest few.
    const open = goals.filter((g) => g.status === "active" || g.status === "blocked");
    const closed = goals.filter((g) => g.status !== "active" && g.status !== "blocked").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, KEEP_FINISHED);
    goals = [...open, ...closed];
    // Written whole to a temporary file, flushed to the disk, then renamed over the real one: a crash or a power
    // cut leaves the old file or the new one, never half of one. The file it replaces stays as the last good copy.
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeFileSync(fd, JSON.stringify({ version: 1, goals }, null, 2), "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try { fs.copyFileSync(file, backup); } catch { /* the first save has nothing to keep */ }
    renameRetry(tmp, file);
  };
  return {
    add({ title, objective, ask, own, outside, maxRounds, maxHours, parentSession, dueAt, full }) {
      const goal: Goal = {
        id: `g_${randomBytes(4).toString("hex")}`, title: title.trim(), objective: objective.trim(), ...(ask?.trim() || outside ? { ask: ask?.trim() ?? "" } : {}), ...(own || (ask?.trim() && !outside) ? { own: true } : {}), ...(outside ? { outside } : {}), status: "active",
        createdAt: stamp(), updatedAt: stamp(), rounds: 0, maxRounds, costUsd: 0, notes: "", nextRunAt: stamp(), errors: 0,
        startedAt: stamp(), ...(maxHours ? { maxHours } : {}), ...(dueAt ? { dueAt } : {}), ...(full ? { full: true as const } : {}),
        history: [{ at: stamp(), event: "queued" }],
        ...(parentSession ? { parentSession } : {}),
        ...keptPrivate(title, objective, ...(ask?.trim() ? [ask] : [])),
      };
      goals.push(goal);
      persist();
      tell(goal);
      return goal;
    },
    list: () => [...goals].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    get: (id) => goals.find((g) => g.id === id),
    due: () => goals.filter((g) => g.status === "active" && !g.paused && Date.parse(g.nextRunAt) <= now()).sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt)),
    update(id, patch) {
      const goal = goals.find((g) => g.id === id);
      if (!goal) return undefined;
      // A session's report may repeat what it read, and so may its plan, its claim and what a check found: the goal keeps the mark with it.
      const tells = patch.notes || patch.needs || patch.title || patch.objective || patch.plan || patch.claim || patch.unproven;
      Object.assign(goal, patch, { updatedAt: stamp() }, tells ? keptPrivate() : {});
      // A field given as undefined is cleared (e.g. running when a session ends).
      for (const [k, v] of Object.entries(patch)) if (v === undefined) delete (goal as unknown as Record<string, unknown>)[k];
      persist();
      tell(goal);
      return goal;
    },
    resume(id, notes, said) {
      const goal = goals.find((g) => g.id === id);
      if (!goal) return undefined;
      // Resuming one the person only paused keeps its allowance (rounds, hours): pause and resume is not a way to a fresh one.
      const wasPausedOnly = goal.status === "active" && Boolean(goal.paused);
      delete goal.needs;
      delete goal.running;
      delete goal.faultSince;
      // Up to the last sign of life: what came after it, the next one takes off (E-1796).
      if (wasPausedOnly) goal.offMs = (goal.offMs ?? 0) + Math.max(0, alive - Date.parse(goal.paused!.at));
      delete goal.paused;
      // A fresh allowance is one of checks too: a goal that ended because they were used up would end the same way at once, whatever
      // it repaired (E-1434). What an audit refuted (`unproven`) stays until an audit clears it; what one confirmed is looked at again.
      if (!wasPausedOnly) for (const used of ["audits", "disputes", "confirmed", "auditMisses", "refusals", "programRefusals", "modelWaits", "gaveUp", "heldUp"] as const) delete goal[used];
      // Something new from him is work again, also when only the last check was still to come (E-1562).
      if (goal.claim && (!wasPausedOnly || said?.trim())) { delete goal.claim; delete goal.cutOff; }
      Object.assign(goal, { status: "active", errors: 0, interrupted: 0, nextRunAt: stamp(), updatedAt: stamp(), ...(wasPausedOnly ? {} : { rounds: 0, startedAt: stamp(), offMs: undefined }), ...(notes !== undefined ? { notes, ...keptPrivate() } : {}), ...(said?.trim() ? { answers: [...(goal.answers ?? []), said.trim().slice(0, 1_000)].slice(-8), ...keptPrivate(said) } : {}) });
      goal.history = [...(goal.history ?? []), { at: stamp(), event: "resumed" }].slice(-20);
      persist();
      tell(goal);
      return goal;
    },
    watchAll(fn) {
      everyone.add(fn);
      return () => { everyone.delete(fn); };
    },
    watch(id, fn) {
      const set = watchers.get(id) ?? new Set();
      set.add(fn);
      watchers.set(id, set);
      return () => { set.delete(fn); };
    },
    note(id, event) {
      const goal = goals.find((g) => g.id === id);
      if (!goal) return;
      const last = goal.history?.at(-1);
      if (last?.event === event) return;
      goal.history = [...(goal.history ?? []), { at: stamp(), event: event.slice(0, 120) }].slice(-20);
      persist();
    },
    pause(id) {
      const goal = goals.find((g) => g.id === id);
      if (!goal || goal.status !== "active") return undefined;
      goal.paused = { at: stamp() };
      goal.updatedAt = stamp();
      goal.history = [...(goal.history ?? []), { at: stamp(), event: "paused by you" }].slice(-20);
      persist();
      tell(goal);
      return goal;
    },
    remove(id) {
      const before = goals.length;
      goals = goals.filter((g) => g.id !== id);
      if (goals.length === before) return false;
      persist();
      return true;
    },
    beat() {
      const t = now(), since = alive;
      alive = t;
      const working = goals.filter((g) => g.status === "active");
      let still = false;
      for (const g of working) {
        // A pause is taken off when it ends; a goal younger than the last sign of life lost only its own time.
        const gap = (g.paused ? Math.min(t, Date.parse(g.paused.at)) : t) - Math.max(since, Date.parse(g.startedAt ?? g.createdAt));
        if (gap <= OFF_MS) continue;
        still = true;
        g.offMs = (g.offMs ?? 0) + gap;
        // Nor was any model asked in it: an outage is not a day old because the computer was off for one.
        if (g.faultSince) g.faultSince = new Date(Math.min(t, Date.parse(g.faultSince) + gap)).toISOString();
      }
      if (still) persist();
      if (working.length) try { fs.utimesSync(file, t / 1000, t / 1000); } catch { /* the next save sets it */ }
    },
    recoverRunning() {
      const changed: Goal[] = [];
      for (const goal of goals) {
        if (!goal.running) continue;
        const { round } = goal.running;
        delete goal.running;
        changed.push(goal);
        goal.updatedAt = stamp();
        if (goal.status !== "active") continue; // cancelled or finished while it ran: nothing to carry on
        const n = (goal.interrupted ?? 0) + 1;
        goal.interrupted = n;
        goal.cutOff = { round, at: stamp(), reason: "restart" };
        if (n >= (goal.full ? MAX_INTERRUPTED_FULL : MAX_INTERRUPTED)) {
          goal.status = "failed";
          goal.needs = `IMPEX stopped (a crash or a restart) in ${n} work sessions of this goal in a row, so it was not started again: it may be what takes IMPEX down.`;
        } else goal.nextRunAt = new Date(now() + interruptedWait(n)).toISOString();
      }
      if (changed.length) persist();
      return changed;
    },
  };
}
