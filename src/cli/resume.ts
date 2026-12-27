// Carrying on work a restart cut off, without Michael (ADR-0301; replaces the re-run of ADR-0095). B-10 made an interrupted
// task a record and a message, and only a task that had merely looked was run again. Now his own recent task goes on in its
// own conversation from where it stopped: what was done is not repeated (the guard in src/brain/carry-on.ts), what was
// running is looked up, and only what nobody can know reaches him.
//
// The desk keeps what is still to be carried on in data/task-resume.json, so a second restart, a wait for a model or the
// emergency stop does not lose it, and a task that brings IMPEX down every time is given up instead of looping. A chat
// (or the email channel) that knows the conversation claims it and runs it as its own work, so /stop, progress, questions
// and the answer are where he asked; everything else runs through the window and is told by a notification.
import path from "node:path";
import type { App } from "../app.ts";
import type { TaskMode, TaskRecord } from "../brain/agent.ts";
import { OUTCOME_UNKNOWN } from "../brain/agent.ts";
import { mayRepeat, priorActions, settleActions, type PriorAction } from "../brain/carry-on.ts";
import { lastTaskStart } from "../brain/compact.ts";
import { STEER_PREFIX, withoutSteer } from "../brain/steer.ts";
import type { ChatMessage } from "../models/types.ts";
import type { HandleOptions, Reply } from "../orchestrator.ts";
import { GOAL_RUN } from "../goals/store.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { stoppedByRestart } from "../shared/stopping.ts";

/** Older than this at its last sign of life, a request may no longer be wanted ("tell her I'm ten minutes late"). */
export const MAX_AGE_MS = 6 * 3_600_000;
/** Cut off this often in a row without one new finished step: it is probably what brings IMPEX down. */
export const MAX_STALLED = 3;
export const MAX_CUTS = 10;
const MAX_AT_ONCE = 3;
const HALT_POLL_MS = 30_000;
const PLAN_ONLY = new Set(["update_plan", "load_tools"]);
/** Part of another task's work: that task is carried on, and asks for it again if it still needs it. */
const SUB_AGENT = /^(?:sub|team|ultra)-/;

export interface ResumeEntry {
  /** The interrupted task's record id; its first one, however often it is cut off. */
  id: string;
  sessionId: string;
  objective: string;
  mode?: TaskMode;
  freeOnly?: boolean;
  /** When it was found cut off: anything he wrote after this comes first. */
  cutAt: string;
  lastAt: string;
  cuts: number;
  /** Cuts in a row without progress. */
  stalled: number;
  /** Actions of the run that was cut off, by name, for the check that the conversation has them. */
  acted: string[];
  running?: boolean;
  notBefore?: number;
  /** He was told it is waiting for the emergency stop. */
  toldHalt?: boolean;
  toldStart?: boolean;
}

/** What one try came to. `again`: nothing to say yet, try again after this long. Neither: it ended without a word (he stopped it). */
export interface Outcome { reply?: Reply; say?: string; again?: number }

export type ResumeOptions = Pick<HandleOptions, "signal" | "approve" | "ask" | "onStep" | "onPlan" | "systemHint" | "quoted"> & {
  /** A line to him before the result: that it goes on now, or why it waits. */
  say?: (text: string, about: "start" | "waiting") => void;
};

export interface Claim {
  readonly text: string;
  run(o: ResumeOptions): Promise<Outcome>;
}

export interface ResumeDesk {
  /** Takes the tasks found cut off at start-up: keeps those to carry on (on disk), returns those only to report. */
  take(records: TaskRecord[]): TaskRecord[];
  /** Whoever answers this conversation carries its task on: run it now, and again whenever `again` is called. */
  claim(sessionId: string, again: () => void): Claim | undefined;
  /** Everything is connected: claimed tasks go on, and those nobody claimed are run here. */
  start(): void;
  /** He stopped it while it was waiting. Returns what it was. */
  cancel(sessionId: string): string | undefined;
  waiting(): ResumeEntry[];
  /** Tests: every try that is due now has ended. */
  idle(): Promise<void>;
}

const brief = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120);

type DeskApp = Pick<App, "config" | "sessions" | "orchestrator" | "notifier" | "logger" | "sessionRunner" | "tools" | "halt" | "recovery" | "schedule" | "askMichael">;

export function createResumeDesk(app: DeskApp, o: { signal: AbortSignal; now?: () => number }): ResumeDesk {
  const now = o.now ?? Date.now;
  const disk = jsonFile<{ tasks: ResumeEntry[] }>(path.join(app.config.dataDir, "task-resume.json"), {
    holds: "tasks to carry on after a restart", mode: 0o600, now, warn: (detail) => app.logger.warn("task_resume_file", { detail }),
    parse: (data) => {
      const list = objectOf(data).tasks;
      if (!Array.isArray(list)) throw new Error("no tasks list");
      return { tasks: list.filter((e): e is ResumeEntry => Boolean(e) && typeof e.id === "string" && typeof e.sessionId === "string" && typeof e.objective === "string" && Array.isArray(e.acted)) };
    },
    empty: () => ({ tasks: [] }),
  });
  let entries: ResumeEntry[] = [];
  try { entries = disk.read().tasks; } catch (e) { app.logger.warn("task_resume_file", { detail: e instanceof Error ? e.message : String(e) }); }
  const save = () => {
    try { disk.write({ tasks: entries }); } catch (e) { app.logger.error("task_resume_save_failed", { detail: e instanceof Error ? e.message : String(e) }); }
  };
  const drop = (e: ResumeEntry) => { entries = entries.filter((x) => x !== e); save(); };
  const has = (e: ResumeEntry) => entries.includes(e);

  const claimed = new Map<string, () => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const inWork = new Map<string, Promise<unknown>>();
  let opened!: () => void;
  let open = false;
  const ready = new Promise<void>((r) => { opened = () => { open = true; r(); }; });
  let free = MAX_AT_ONCE;
  const queue: Array<() => void> = [];
  const slot = async () => { if (free > 0) free--; else await new Promise<void>((r) => queue.push(r)); };
  const release = () => { const next = queue.shift(); if (next) next(); else free++; };

  const changes = (tool: string) => !PLAN_ONLY.has(tool) && !mayRepeat(app.tools.get(tool), tool, {});
  const taskOf = (messages: ChatMessage[]) => messages.slice(Math.max(0, lastTaskStart(messages)));

  function take(records: TaskRecord[]): TaskRecord[] {
    const report: TaskRecord[] = [];
    const seen = new Set<ResumeEntry>();
    const cut = (e: ResumeEntry, progress: boolean, acted: string[], lastAt: string) => {
      e.cuts++; e.stalled = progress ? 0 : e.stalled + 1; e.acted = acted; e.lastAt = lastAt; e.cutAt = new Date(now()).toISOString();
      delete e.running; delete e.notBefore;
      seen.add(e);
    };
    for (const r of records) {
      if (SUB_AGENT.test(r.sessionId)) continue;
      // The goal worker carries its own sessions on (ADR-0104), and the scheduler a one-off task that keeps its conversation.
      if (r.unattended === GOAL_RUN || app.schedule.list().some((j) => j.sessionId === r.sessionId)) continue;
      const acted = r.steps.filter((s) => (s.ok || s.unknown) && changes(s.tool)).map((s) => s.tool);
      const lastAt = r.lastAt ?? r.startedAt;
      const progress = r.steps.some((s) => s.ok && !PLAN_ONLY.has(s.tool));
      const known = entries.find((e) => e.sessionId === r.sessionId);
      if (known && r.carriedOn) { cut(known, progress, acted, lastAt); continue; }
      if (known) entries = entries.filter((e) => e !== known); // he went on with something else himself: that is what was cut off now
      const fresh = now() - Date.parse(lastAt) < MAX_AGE_MS;
      // A schedule, watch or job from elsewhere is never carried on from its saved request: that text is not his (ADR-0095).
      if (!fresh || r.unattended || r.noResume || !r.objective.trim()) { report.push(r); continue; }
      const e: ResumeEntry = { id: r.id, sessionId: r.sessionId, objective: r.objective, ...(r.mode ? { mode: r.mode } : {}), ...(r.freeOnly ? { freeOnly: true } : {}), cutAt: new Date(now()).toISOString(), lastAt, cuts: 1, stalled: progress ? 0 : 1, acted };
      entries.push(e);
      seen.add(e);
    }
    // It went down before the task had even started again.
    for (const e of entries) if (e.running && !seen.has(e)) cut(e, false, e.acted, e.lastAt);
    save();
    return report;
  }

  /** The conversation ends in the task that was cut off (the journal's copy of his request is redacted). */
  function holds(e: ResumeEntry, messages: ChatMessage[]): boolean {
    const want = e.objective.trim().slice(0, 200);
    const his = messages.filter((m) => m.role === "user" && !m.internal).at(-1);
    return messages.length > 0 && [taskOf(messages)[0]?.text ?? "", withoutSteer(his?.text ?? "")].some((t) => app.logger.redact(t).trim().startsWith(want));
  }

  /** Why it cannot simply go on, in words for him; undefined when it can. `silent`: he has already taken it over himself. */
  function blockedBy(e: ResumeEntry, messages: ChatMessage[]): string | undefined | "silent" {
    const what = `"${brief(e.objective)}"`;
    if (now() - Date.parse(e.lastAt) >= MAX_AGE_MS) return `I restarted while I was working on ${what} and could not go on with it for hours, so I left it: it may no longer be wanted. Say "continue" there if it still is.`;
    if (e.stalled >= MAX_STALLED || e.cuts > MAX_CUTS) return `IMPEX went down ${e.cuts} times while working on ${what}, so I stopped trying: something in it may be what brings me down. What was done stays done. Say "continue" there to try once more.`;
    const his = messages.filter((m) => m.role === "user" && !m.internal);
    const later = his.filter((m) => !m.text.startsWith(STEER_PREFIX) && m.at && Date.parse(m.at) > Date.parse(e.cutAt));
    if (later.length) return later.some((m) => m.continuation) ? "silent" : `I restarted while I was working on ${what}. You have written something else there since, so I did not go on with it by myself. Say "go back to that" with what you still want.`;
    const task = taskOf(messages);
    const asked = holds(e, messages);
    // Nothing of it was saved and nothing was done: it starts over, from the request as the journal kept it.
    if (!asked && !e.acted.length && !e.objective.includes("[REDACTED]")) return undefined;
    // What the journal says was done has to be in the conversation, or the guard could not hold it back.
    const calls = task.flatMap((m) => m.toolCalls ?? []).map((c) => c.name);
    const missing = e.acted.filter((t) => { const i = calls.indexOf(t); if (i < 0) return true; calls.splice(i, 1); return false; });
    if (!asked || missing.length) return `I restarted while I was working on ${what} and the conversation does not hold all of what I had done${e.acted.length ? ` (${[...new Set(e.acted)].join(", ")})` : ""}, so I did not go on: something could have happened twice. Look at what is there, then tell me what is left.`;
    return undefined;
  }

  const unsure = (messages: ChatMessage[]): PriorAction[] => priorActions(taskOf(messages), app.tools).filter((a) => a.state === "unknown" && a.result.text === OUTCOME_UNKNOWN);
  const nameOf = (a: PriorAction) => {
    const i = a.input as { command?: unknown; to?: unknown } | null;
    const about = typeof i?.command === "string" ? i.command : typeof i?.to === "string" ? i.to : "";
    return about ? `${a.tool} (${app.logger.redact(brief(about)).slice(0, 80)})` : a.tool;
  };

  async function attempt(e: ResumeEntry, opts: ResumeOptions): Promise<Outcome> {
    const signal = opts.signal ? AbortSignal.any([opts.signal, o.signal]) : o.signal;
    let onAbort!: () => void;
    const aborted = new Promise<"aborted">((r) => { onAbort = () => r("aborted"); signal.addEventListener("abort", onAbort, { once: true }); if (signal.aborted) onAbort(); });
    // His stop ends it for good; IMPEX going down leaves it for the next start.
    const ended = (): Outcome => { if (!stoppedByRestart(signal)) drop(e); return {}; };
    let holding = false;
    try {
      if (await Promise.race([ready, aborted]) === "aborted") return ended();
      const mine = slot().then(() => { holding = true; });
      if (await Promise.race([mine, aborted]) === "aborted") { void mine.then(() => { if (holding) { holding = false; release(); } }); return ended(); }
      if (!has(e)) return {};
      if (app.halt.refusal("background")) {
        if (!e.toldHalt) { e.toldHalt = true; save(); opts.say?.(`I restarted in the middle of "${brief(e.objective)}". The emergency stop is on, so it waits; I go on with it when you lift the stop.`, "waiting"); }
        return { again: HALT_POLL_MS };
      }
      const session = app.sessions.load(e.sessionId) ?? { id: e.sessionId, messages: [] };
      const why = blockedBy(e, session.messages);
      if (why) {
        drop(e);
        app.logger.info("task_resume_left", { taskId: e.id, sessionId: e.sessionId, cuts: e.cuts, silent: why === "silent" });
        return why === "silent" ? {} : { say: why };
      }
      const there = holds(e, session.messages);
      if (there) {
        const s = await settleActions(taskOf(session.messages), app.tools, { signal, now, fetch: globalThis.fetch, sessionId: e.sessionId });
        if (s.settled) app.sessions.save(session);
        if (signal.aborted) return ended();
        if (s.retryInMs) return { again: s.retryInMs + 5_000 };
      }
      const before = there ? unsure(session.messages) : [];
      if (!e.toldStart) { e.toldStart = true; opts.say?.(`I restarted in the middle of "${brief(e.objective)}". Going on with it now.`, "start"); }
      e.running = true;
      save();
      app.logger.info("task_resumed", { taskId: e.id, sessionId: e.sessionId, cuts: e.cuts, unknown: before.length });
      const { say: _say, signal: _signal, quoted, ...rest } = opts;
      const mode = e.mode === "deepcode" ? { deepcode: true } : e.mode === "ultracode" ? { ultracode: true } : e.mode === "rehearsal" && !there ? { rehearse: true } : {}; // there: his message in the conversation says it
      const reply = await app.orchestrator.handle(session, there ? "continue" : e.objective, { ...rest, ...mode, ...(e.freeOnly ? { freeOnly: true } : {}), signal, ...(there ? { resume: true, carriedOn: true } : quoted?.length ? { quoted } : {}) }); // carried on, the conversation has the quote
      drop(e);
      app.recovery.ok(`task:${e.id}`);
      const open = before.filter((a) => !reply.text.includes(`${a.tool}: outcome unknown`)); // the answer's own record names it already
      if (open.length) reply.text = `${reply.text}\n\nPlease check: ${open.map(nameOf).join(", ")} ${open.length === 1 ? "was" : "were"} running when I stopped, and I could not find out whether ${open.length === 1 ? "it" : "they"} went through. I did not do ${open.length === 1 ? "it" : "them"} again.`;
      return { reply };
    } catch (err) {
      if (signal.aborted) return ended();
      delete e.running;
      e.lastAt = new Date(now()).toISOString(); // it is being worked on: a wait for a model does not make it stale
      const what = `Going on with "${brief(e.objective)}" after a restart`;
      const d = app.recovery.fail(`task:${e.id}`, err, what);
      app.logger.warn("task_resume_failed", { taskId: e.id, retry: d.action === "retry", detail: app.logger.redact(err instanceof Error ? err.message : String(err)).slice(0, 200) });
      if (d.action === "retry") {
        if (d.attempt === 1) opts.say?.(`I can't go on with "${brief(e.objective)}" right now: ${d.failure.cause}. I keep trying by myself.`, "waiting");
        return { again: d.retryInMs };
      }
      drop(e);
      app.recovery.ok(`task:${e.id}`); // it is over: no streak to retry or to call "back to normal" later
      app.recovery.learn(`task:${e.id}`, what, err, "gave_up", d.attempt);
      return { say: `I restarted while I was working on "${brief(e.objective)}" and could not finish it: ${d.failure.cause} (${d.failure.blocker}). What was done stays done. Say "continue" there to try again.` };
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (holding) { holding = false; release(); }
    }
  }

  /** One try, with a later one set when it says so. */
  function run(e: ResumeEntry, opts: ResumeOptions, again: () => void): Promise<Outcome> {
    const p = attempt(e, opts).then((r) => {
      if (r.again !== undefined && has(e) && !o.signal.aborted) {
        e.notBefore = now() + r.again;
        save();
        const t = setTimeout(() => { timers.delete(e.id); if (has(e) && !o.signal.aborted) again(); }, r.again);
        t.unref();
        timers.set(e.id, t);
      }
      return r;
    }).finally(() => { if (inWork.get(e.id) === p) inWork.delete(e.id); });
    inWork.set(e.id, p);
    return p;
  }

  /** Nobody claimed it: through the window's own turn-taking when it runs (busy in the list, Stop ends it), told by a notification. */
  function runHere(e: ResumeEntry): void {
    const tell = (text: string, title: string) => app.notifier.notify(text, { title, kind: "message", session: e.sessionId }).then(() => {}, () => {});
    const work = (signal: AbortSignal) => run(e, { signal, say: (t, about) => { if (about === "waiting") void tell(t, "IMPEX: waiting to go on"); }, approve: (req) => app.askMichael(req, `going on with "${brief(e.objective).slice(0, 60)}" after a restart`) }, () => runHere(e));
    void (app.sessionRunner ? app.sessionRunner(e.sessionId, work) : work(o.signal)).then(async (r) => {
      if (r.reply) await tell(`IMPEX restarted while it was working on "${brief(e.objective)}", and carried on by itself:\n\n${r.reply.text}`, "IMPEX: finished after a restart");
      else if (r.say) await tell(r.say, "IMPEX: a task was cut off by a restart");
    }).catch((err: unknown) => app.logger.error("task_resume_failed", { taskId: e.id, detail: app.logger.redact(err instanceof Error ? err.message : String(err)).slice(0, 200) }));
  }

  return {
    take,
    claim(sessionId, again) {
      const e = entries.find((x) => x.sessionId === sessionId);
      if (!e || open || claimed.has(sessionId)) return undefined;
      claimed.set(sessionId, again);
      return { text: e.objective, run: (opts) => (has(e) ? run(e, opts, again) : Promise.resolve({})) };
    },
    start() {
      if (open) return;
      opened();
      for (const e of [...entries]) if (!claimed.has(e.sessionId)) runHere(e);
    },
    cancel(sessionId) {
      const e = entries.find((x) => x.sessionId === sessionId);
      if (!e || inWork.has(e.id)) return undefined; // running: its own stop signal ends it
      const t = timers.get(e.id);
      if (t) { clearTimeout(t); timers.delete(e.id); }
      drop(e);
      return brief(e.objective);
    },
    waiting: () => entries.map((e) => ({ ...e })),
    async idle() { while (inWork.size) await Promise.allSettled([...inWork.values()]); },
  };
}
