// Going on with a job after he signed in again (ADR-0514, part 3). A job that stopped because a service ended the sign-in is
// kept here with its conversation. When that account works again, the job is carried on in its own conversation exactly as
// after a restart (ADR-0301): what was done is not repeated (the guard in src/brain/carry-on.ts), and he is told with the
// result, in the chat it belongs to or by a notification. Nobody asks at that moment, so whether it still may go on is looked
// at when its turn in the conversation has come. Nothing here signs in: that stays his, on the service's own page.
import { createHash } from "node:crypto";
import type { ApprovalRequest, TaskMode, TaskRecord } from "../brain/agent.ts";
import { lastTaskStart } from "../brain/compact.ts";
import type { Claim, Outcome, ResumeOptions } from "../cli/resume.ts";
import type { ChatMessage } from "../models/types.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { stoppedByRestart } from "../shared/stopping.ts";
import { refusalClass } from "./registry.ts";

/** Older than this, the job may no longer be wanted (as after a restart). */
export const WAIT_MS = 6 * 3_600_000;
const MAX_WAITING = 5;
/** A turn's messages get their time after its end; what he writes himself comes later than this, or as a task of its own. */
const STAMPED_MS = 10_000;
/** A job that stops at the same sign-in again is not carried on a third time. */
const MAX_TRIES = 2;

export interface WaitingJob {
  account: string; sessionId: string; objective: string; at: string; tries: number;
  mode?: TaskMode; freeOnly?: true;
  /** Who was signed in, as a mark that says only whether it is the same person. */
  who?: string;
}

interface Reply { text: string }
interface Session { id: string; messages: ChatMessage[] }

/** How a run goes on: what the chat it runs in gives it, his limits, and the account that works again, in words. */
export type RunOptions = ResumeOptions & { signal: AbortSignal; approve: (req: ApprovalRequest) => Promise<boolean>; mode?: TaskMode; freeOnly?: true; signedIn: string };

export interface GoOnDeps {
  file: string;
  now: () => number;
  /** When the service last ended this account's sign-in, if that is its state now. */
  endedAt: (account: string) => string | undefined;
  /** The account's name in words for him. */
  title: (account: string) => string;
  /** Who is signed in to it, when that is known. */
  who?: (account: string) => string | undefined;
  load: (sessionId: string) => Session | undefined;
  /** Carries the conversation's job on (orchestrator.handle with resume). */
  carryOn: (session: Session, o: RunOptions) => Promise<Reply>;
  ask: (req: ApprovalRequest, context: string) => Promise<boolean>;
  tell: (text: string, title: string, sessionId: string) => Promise<unknown>;
  halted: () => string | undefined;
  runner?: <T>(sessionId: string, work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  signal: AbortSignal;
  /** Takes keys out of his words before they are kept or shown. */
  redact?: (text: string) => string;
  warn?: (event: string, detail: string) => void;
}

export function createGoOn(o: GoOnDeps) {
  const brief = (s: string) => (o.redact?.(s) ?? s).replace(/\s+/g, " ").trim().slice(0, 120);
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
  /** One stop is one job: the same conversation that stops again is another. */
  const key = (j: WaitingJob) => `${j.sessionId} ${j.at}`;
  const drop = (j: WaitingJob) => { const n = jobs.length; jobs = jobs.filter((x) => key(x) !== key(j)); if (jobs.length !== n) save(); };
  const whoIs = (account: string) => { const who = o.who?.(account); return who ? createHash("sha256").update(who.toLowerCase()).digest("hex").slice(0, 16) : undefined; };
  /** Given to its conversation, once; and the ones that go on now, by conversation. */
  const given = new Set<string>(), running = new Map<string, WaitingJob>();
  const inWork = new Set<Promise<void>>();
  /** Chats that answer conversations of their own: a job goes on there, in the chat's own order. */
  const chats = new Set<(sessionId: string, job: Claim) => boolean>();

  /**
   * The account a finished task waits for: a step of it was refused in the words of an ended sign-in, no later call of that tool worked,
   * and the service ended that account's sign-in while the task ran. Decided from the step records and the account's state, never from the
   * answer, and not by the task's status: a read that failed and was honestly reported counts as done (ADR-0094), and he still wants its answer.
   * Not one he stopped, nor one that nothing could carry on as it was (a scoped job of his phone, a program's, one with pictures), as after a restart.
   */
  function waitsFor(r: TaskRecord, accounts: readonly string[]): string | undefined {
    if (r.status === "cancelled" || r.noResume) return undefined;
    // A call that the same tool made good later in the task was overcome and waits for nothing.
    if (!r.steps.some((s, i) => !s.ok && !s.denied && refusalClass(`${s.output}\n${s.record ?? ""}`) === "sign_in_ended" && !r.steps.slice(i + 1).some((later) => later.ok && later.tool === s.tool))) return undefined;
    const from = Date.parse(r.startedAt) - 1000, to = Date.parse(r.endedAt) + 1000;
    return accounts.find((id) => { const at = Date.parse(o.endedAt(id) ?? ""); return at >= from && at <= to; });
  }

  /** A task ended. Whatever ended there after a job stopped has taken the conversation over (his next message, a restart's run): only a new stop waits. */
  function taskEnded(r: TaskRecord, accounts: readonly string[]): WaitingJob | undefined {
    if (/^(?:sub|team|ultra)-/.test(r.sessionId)) return undefined;
    const before = jobs.find((j) => j.sessionId === r.sessionId), tries = running.get(r.sessionId)?.tries ?? 0; // what he asks for himself counts anew
    const account = waitsFor(r, accounts);
    if (!account || tries >= MAX_TRIES) { if (before) drop(before); return undefined; }
    const who = whoIs(account);
    const job: WaitingJob = { account, sessionId: r.sessionId, objective: brief(r.objective), at: new Date(o.now()).toISOString(), tries, ...(r.mode ? { mode: r.mode } : {}), ...(r.freeOnly ? { freeOnly: true as const } : {}), ...(who ? { who } : {}) };
    jobs = [...jobs.filter((j) => j !== before), job].slice(-MAX_WAITING);
    save();
    return job;
  }

  /** Its turn in the conversation has come. What he wrote or stopped while it waited, the emergency stop and the account are looked at now. */
  async function goOn(j: WaitingJob, h: ResumeOptions & { signal: AbortSignal }): Promise<{ reply?: Reply; say?: string; what: string }> {
    await null; // the tools of a new sign-in are made in the same moment
    let what = `"${j.objective}"`;
    if (!jobs.some((x) => key(x) === key(j)) || stoppedByRestart(h.signal)) return { what }; // stopped, or another task took its place; and IMPEX going down leaves it for the next start
    drop(j); // from here on the journal has it like every task (ADR-0301), and a second stop at the sign-in makes a new one
    if (h.signal.aborted) return { what }; // his Stop
    const session = o.load(j.sessionId), messages = session?.messages ?? [];
    // A task of his since then has taken this one's place already; words IMPEX answered without a task count too. The stopped task's own are stamped a moment after its end.
    const his = messages.findLast((m) => m.role === "user" && !m.internal);
    if (!session || (his && Date.parse(his.at ?? "") > Date.parse(j.at) + STAMPED_MS)) { o.warn?.("accounts_go_on_left", session ? "he wrote there since" : "the conversation is gone"); return { what }; }
    const first = messages[lastTaskStart(messages)];
    if (first) what = `"${brief(first.text)}"`; // "continue" has the name of what it continued
    const name = o.title(j.account);
    const left = (why: string) => ({ what, say: `${name} is signed in again. ${what} stopped for it${why}` });
    if (j.who && j.who !== whoIs(j.account)) return left(`, but I can't see that it is the same account as before, so I did not go on by myself. Say "continue" there if it should use the one that is signed in now.`);
    if (o.now() - Date.parse(j.at) >= WAIT_MS) return left(` hours ago, so I did not go on by myself: it may no longer be wanted. Say "continue" there if it still is.`);
    if (o.halted()) return left(`, and the emergency stop is on, so it waits. Say "continue" there after you lift the stop.`);
    h.say?.(`${name} is signed in again. I go on with ${what} now.`, "start");
    running.set(j.sessionId, j);
    try {
      return { what, reply: await o.carryOn(session, { ...h, approve: h.approve ?? ((req) => o.ask(req, `going on with ${what.slice(0, 62)} after the sign-in`)), ...(j.mode ? { mode: j.mode } : {}), ...(j.freeOnly ? { freeOnly: true } : {}), signedIn: name }) };
    } catch (e) {
      if (h.signal.aborted) return { what }; // his Stop, or IMPEX going down: then the next start carries it on
      o.warn?.("accounts_go_on_failed", (e instanceof Error ? e.message : String(e)).slice(0, 200));
      return { what, say: `${name} is signed in again, but I could not go on with ${what} by myself. What was done stays done. Say "continue" there to try again.` };
    } finally {
      running.delete(j.sessionId);
    }
  }
  const inTurn = (j: WaitingJob, h: ResumeOptions) => {
    const run = (signal: AbortSignal) => goOn(j, { ...h, signal: AbortSignal.any([signal, o.signal, ...(h.signal ? [h.signal] : [])]) });
    return o.runner ? o.runner(j.sessionId, run) : run(o.signal);
  };

  /** No chat answers there: he is told by a notification. */
  async function here(j: WaitingJob): Promise<void> {
    try {
      const r = await inTurn(j, {});
      if (r.reply) await o.tell(`${o.title(j.account)} is signed in again, so I went on with ${r.what}:\n\n${r.reply.text}`, "IMPEX: went on after the sign-in", j.sessionId);
      else if (r.say) await o.tell(r.say, "IMPEX: a job waited for a sign-in", j.sessionId);
    } catch (e) {
      o.warn?.("accounts_go_on_failed", (e instanceof Error ? e.message : String(e)).slice(0, 200));
    }
  }

  /** The account works: every job that waited for it goes on, each in its conversation. */
  function signedIn(account: string): number {
    const mine = jobs.filter((j) => j.account === account && !given.has(key(j)));
    if (!mine.length) return 0;
    for (const j of mine) { j.tries++; given.add(key(j)); }
    save();
    for (const j of mine) {
      if ([...chats].some((take) => take(j.sessionId, { text: j.objective, run: (h) => inTurn(j, h) as Promise<Outcome> }))) continue;
      const p: Promise<void> = here(j).finally(() => inWork.delete(p));
      inWork.add(p);
    }
    return mine.length;
  }

  return {
    taskEnded, signedIn, chats,
    waiting: () => jobs.map((j) => ({ ...j })),
    /** His Stop: a job that waits there is not gone on with. Returns what it was. One that goes on now is ended by its own signal. */
    cancel(sessionId: string): string | undefined {
      const j = jobs.find((x) => x.sessionId === sessionId);
      if (j) drop(j);
      return j?.objective;
    },
    /** Tests: every job that was started here has ended. */
    async idle() { while (inWork.size) await Promise.allSettled([...inWork]); },
  };
}

export type GoOn = ReturnType<typeof createGoOn>;
