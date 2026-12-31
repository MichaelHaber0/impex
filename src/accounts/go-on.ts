// Going on with a job after he signed in again (ADR-0514, part 3). A job that stopped because a service ended the sign-in is
// kept here with its conversation. When that account works again, the job is carried on in its own conversation exactly as
// after a restart (ADR-0301): what was done is not repeated (the guard in src/brain/carry-on.ts) and he is told by a
// notification. Nothing here signs in: that stays his, on the service's own page.
import type { ApprovalRequest, TaskRecord } from "../brain/agent.ts";
import type { ChatMessage } from "../models/types.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { refusalClass } from "./registry.ts";

/** Older than this, the job may no longer be wanted (as after a restart). */
export const WAIT_MS = 6 * 3_600_000;
const MAX_WAITING = 5;
/** A turn's messages are stamped when the turn ends, shortly after its task record. */
const STAMP_MS = 10_000;
/** A job that stops at the same sign-in again is not carried on a third time. */
const MAX_TRIES = 2;

export interface WaitingJob { account: string; sessionId: string; objective: string; at: string; tries: number }

interface Reply { text: string }
interface Session { id: string; messages: ChatMessage[] }

export interface GoOnDeps {
  file: string;
  now: () => number;
  /** When the service last ended this account's sign-in, if that is its state now. */
  endedAt: (account: string) => string | undefined;
  /** The account's name in words for him. */
  title: (account: string) => string;
  load: (sessionId: string) => Session | undefined;
  /** Carries the conversation's job on (orchestrator.handle with resume). */
  carryOn: (session: Session, o: { signal: AbortSignal; approve: (req: ApprovalRequest) => Promise<boolean> }) => Promise<Reply>;
  ask: (req: ApprovalRequest, context: string) => Promise<boolean>;
  tell: (text: string, title: string, sessionId: string) => Promise<unknown>;
  halted: () => string | undefined;
  runner?: <T>(sessionId: string, work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  signal: AbortSignal;
  warn?: (event: string, detail: string) => void;
}

const brief = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120);

export function createGoOn(o: GoOnDeps) {
  const disk = jsonFile<{ jobs: WaitingJob[] }>(o.file, {
    holds: "jobs that wait for a sign-in", mode: 0o600, now: o.now, ...(o.warn ? { warn: (d: string) => o.warn!("accounts_waiting_file", d) } : {}),
    parse: (data) => {
      const list = objectOf(data).jobs;
      if (!Array.isArray(list)) throw new Error("no jobs list");
      return { jobs: list.filter((j): j is WaitingJob => Boolean(j) && typeof j.account === "string" && typeof j.sessionId === "string" && typeof j.objective === "string" && typeof j.at === "string" && !Number.isNaN(Date.parse(j.at)) && typeof j.tries === "number") };
    },
    empty: () => ({ jobs: [] }),
  });
  let jobs: WaitingJob[] = [];
  try { jobs = disk.read().jobs; } catch (e) { o.warn?.("accounts_waiting_file", e instanceof Error ? e.message : String(e)); }
  const save = () => { try { disk.write({ jobs }); } catch (e) { o.warn?.("accounts_waiting_save", e instanceof Error ? e.message : String(e)); } };
  const running = new Set<string>();
  const inWork = new Set<Promise<void>>();

  /**
   * A task ended. It waits for a sign-in when a step of it was refused in the words of an ended sign-in, no later call of that tool
   * worked, and the service ended that account's sign-in while the task ran. Decided from the step records and the account's state, never from the answer.
   */
  function taskEnded(r: TaskRecord, accounts: readonly string[]): WaitingJob | undefined {
    if (/^(?:sub|team|ultra)-/.test(r.sessionId)) return undefined;
    // Not by the task's status: a read that failed and was honestly reported counts as done (ADR-0094), and he still wants its answer.
    // A call that the same tool made good later in the task was overcome and waits for nothing.
    const stopped = r.steps.some((s, i) => !s.ok && !s.denied && refusalClass(`${s.output}\n${s.record ?? ""}`) === "sign_in_ended" && !r.steps.slice(i + 1).some((later) => later.ok && later.tool === s.tool));
    if (!stopped) return undefined;
    const from = Date.parse(r.startedAt) - 1000, to = Date.parse(r.endedAt) + 1000;
    const account = accounts.find((id) => { const at = Date.parse(o.endedAt(id) ?? ""); return at >= from && at <= to; });
    if (!account) return undefined;
    const known = jobs.find((j) => j.sessionId === r.sessionId);
    if (known && known.tries >= MAX_TRIES) { jobs = jobs.filter((j) => j !== known); save(); return undefined; }
    const job: WaitingJob = { account, sessionId: r.sessionId, objective: brief(r.objective), at: new Date(o.now()).toISOString(), tries: known?.tries ?? 0 };
    jobs = [...jobs.filter((j) => j.sessionId !== r.sessionId), job].slice(-MAX_WAITING);
    save();
    return job;
  }

  /**
   * He wrote there after it stopped: the conversation is his again. The turn that stopped gets its times a moment after its task
   * record is made (the orchestrator stamps a turn's messages at its end), so only what is clearly later counts.
   */
  const movedOn = (j: WaitingJob, messages: ChatMessage[]) => messages.some((m) => m.role === "user" && !m.internal && m.at !== undefined && Date.parse(m.at) > Date.parse(j.at) + STAMP_MS);

  async function carry(j: WaitingJob): Promise<void> {
    const what = `"${j.objective}"`, name = o.title(j.account);
    try {
      const session = o.load(j.sessionId);
      if (!session) { o.warn?.("accounts_go_on_left", "the conversation is gone"); return; }
      if (movedOn(j, session.messages)) { o.warn?.("accounts_go_on_left", "he wrote there since"); return; }
      if (o.now() - Date.parse(j.at) >= WAIT_MS) { await o.tell(`${name} is signed in again. ${what} stopped for it hours ago, so I did not go on by myself: it may no longer be wanted. Say "continue" there if it still is.`, "IMPEX: a job waited for a sign-in", j.sessionId); return; }
      if (o.halted()) { await o.tell(`${name} is signed in again. ${what} stopped for it, and the emergency stop is on, so it waits. Say "continue" there after you lift the stop.`, "IMPEX: a job waited for a sign-in", j.sessionId); return; }
      const work = (signal: AbortSignal) => o.carryOn(session, { signal: AbortSignal.any([signal, o.signal]), approve: (req) => o.ask(req, `going on with ${what.slice(0, 62)} after the sign-in`) });
      const reply = await (o.runner ? o.runner(j.sessionId, work) : work(o.signal));
      await o.tell(`${name} is signed in again, so I went on with ${what}:\n\n${reply.text}`, "IMPEX: went on after the sign-in", j.sessionId);
    } catch (e) {
      o.warn?.("accounts_go_on_failed", (e instanceof Error ? e.message : String(e)).slice(0, 200));
      if (!o.signal.aborted) await o.tell(`${name} is signed in again, but I could not go on with ${what} by myself. What was done stays done. Say "continue" there to try again.`, "IMPEX: a job waited for a sign-in", j.sessionId).catch(() => {});
    }
  }

  /** The account works again: every job that waited for it goes on, one conversation at a time. */
  function signedIn(account: string): number {
    const mine = jobs.filter((j) => j.account === account && !running.has(j.sessionId));
    if (!mine.length) return 0;
    jobs = jobs.map((j) => (mine.includes(j) ? { ...j, tries: j.tries + 1 } : j)); // kept while it runs: a second stop at the same sign-in counts
    save();
    for (const j of mine) {
      running.add(j.sessionId);
      const p: Promise<void> = carry(j).finally(() => {
        running.delete(j.sessionId);
        inWork.delete(p);
        // Still listed with the same time: it did not stop at the sign-in again, so it is over.
        const now = jobs.find((x) => x.sessionId === j.sessionId);
        if (now && now.at === j.at) { jobs = jobs.filter((x) => x !== now); save(); }
      });
      inWork.add(p);
    }
    return mine.length;
  }

  return {
    taskEnded, signedIn,
    waiting: () => jobs.map((j) => ({ ...j })),
    /** He took the conversation over or stopped it. */
    forget(sessionId: string): boolean { const n = jobs.length; jobs = jobs.filter((j) => j.sessionId !== sessionId); if (jobs.length !== n) save(); return jobs.length !== n; },
    /** Tests: every job that was started has ended. */
    async idle() { while (inWork.size) await Promise.allSettled([...inWork]); },
  };
}

export type GoOn = ReturnType<typeof createGoOn>;
