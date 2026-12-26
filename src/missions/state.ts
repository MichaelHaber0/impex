// What a mission is doing, in the words the owner uses (ADR-0241, E-710..E-716). A mission is a background goal. Its twelve
// states are never stored as a claim: they are read from facts that exist (the goal's own record, whether a session is
// running, which tool it last used, the emergency stop), so a state cannot say "executing" while nothing runs.
import type { Goal } from "../goals/store.ts";

export const MISSION_STATES = [
  "queued", "researching", "planning", "executing", "testing", "improving",
  "waiting_for_authorization", "temporarily_blocked", "scheduled", "completed", "failed", "cancelled",
] as const;
export type MissionState = (typeof MISSION_STATES)[number];
/** The states of a session that is running now. */
export type Phase = "researching" | "planning" | "executing" | "testing" | "improving";

export const STATE_WORDS: Record<MissionState, string> = {
  queued: "queued", researching: "researching", planning: "planning", executing: "executing", testing: "testing", improving: "improving",
  waiting_for_authorization: "waiting for you", temporarily_blocked: "temporarily blocked", scheduled: "scheduled", completed: "completed", failed: "failed", cancelled: "cancelled",
};

const RESEARCH = /(?:^|_)(?:web_search|search|fetch_url|read_feed|wikipedia|news|research|browse|scrape|crawl|read_page|exchange_rate|weather)(?:$|_)|^web_/;
const TEST = /(?:^|_)(?:run_checks|self_check|run_tests?|test|lint|typecheck|verify|screenshot|lighthouse|accessibility|audit)(?:$|_)/;
const EDIT = /(?:^|_)(?:edit|write|create|patch|apply|build|save|generate|code|deploy)(?:$|_)/;

/** The phase a session is in after it used this tool; `previous` lets a repair after a failed check read as improving. */
export function nextPhase(previous: Phase | undefined, step: { tool: string; ok: boolean }, failedCheck: boolean): { phase: Phase; failedCheck: boolean } {
  const tool = step.tool.toLowerCase();
  if (tool === "update_plan" || tool === "plan") return { phase: previous && previous !== "planning" ? previous : "planning", failedCheck };
  if (TEST.test(tool)) return { phase: "testing", failedCheck: !step.ok };
  if (failedCheck && EDIT.test(tool)) return { phase: "improving", failedCheck };
  if (RESEARCH.test(tool)) return { phase: previous === "executing" || previous === "improving" ? previous : "researching", failedCheck };
  if (EDIT.test(tool)) return { phase: "executing", failedCheck: false };
  return { phase: previous ?? "executing", failedCheck };
}

export interface MissionFacts {
  now: number;
  /** The emergency stop is on. */
  halted?: boolean;
  /** A question from this mission is on the approval desk. */
  asking?: boolean;
}

export interface MissionStateInfo { state: MissionState; why?: string }

const RESOURCE = /\b(?:allowance|sessions?|hours?|budget|limit)\b/i;

/** The state of a goal now. Order matters: an end is an end; then what holds it back; then what it is doing. */
export function missionState(g: Goal, f: MissionFacts): MissionStateInfo {
  if (g.status === "cancelled") return { state: "cancelled" };
  if (g.status === "done") return { state: "completed" };
  if (g.status === "failed") return { state: "failed", ...(g.needs ? { why: g.needs } : {}) };
  if (g.status === "blocked") {
    // It used its allowance: it can go on when he gives more (temporary). Anything else it needs from him is a question to him. What stands
    // after a colon is quoted, a checklist's "a session lasts eight hours" for one, and says nothing about the goal (E-1798).
    const says = (g.needs ?? "").split(": ")[0]!;
    return RESOURCE.test(says) && !/\b(?:approve|permission|authori[sz]|allow|credential|password|log ?in)\b/i.test(g.needs ?? "")
      ? { state: "temporarily_blocked", why: g.needs ?? "it used its allowance" }
      : { state: "waiting_for_authorization", why: g.needs ?? "it needs an answer from you" };
  }
  if (f.asking) return { state: "waiting_for_authorization", why: "a question is waiting for your yes or no" };
  if (g.paused) return { state: "temporarily_blocked", why: "paused by you" };
  if (f.halted) return { state: "temporarily_blocked", why: "the emergency stop is on" };
  if (g.running) return { state: g.phase ?? "executing" };
  if (g.faultSince) return { state: "temporarily_blocked", why: `waiting out a fault since ${g.faultSince}` };
  if (g.rounds === 0 && !g.cutOff) return Date.parse(g.nextRunAt) - f.now > 5 * 60_000 ? { state: "scheduled" } : { state: "queued" };
  if (Date.parse(g.nextRunAt) - f.now > 5 * 60_000) return { state: "scheduled", why: `next session ${g.nextRunAt}` };
  // Between two sessions nothing is being researched or tested: the mission is going on, and says only that.
  return { state: "executing" };
}
