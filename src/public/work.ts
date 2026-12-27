// Longer jobs for public accounts (ADR-0345): "research these five suppliers and write me a report" goes on in the background
// while the chat stays free, texts how far it is, and texts the result. Also jobs that repeat every day or week. Built on the
// account's own durable queue (jobs.ts): each step is one queued job, so a restart goes on with the step it was at.
//
// What a job may do is less than a chat message: research, reading pages, sums and files (conversation.ts BACKGROUND_TOOLS).
// It cannot set reminders, touch the iPhone, write memory or start more jobs, because nobody is there to notice.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { dayAt, minuteOf, weekdayOf } from "../shared/due.ts";
import { wallToInstant, zoneOffsetMin } from "../shared/local-time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import type { AccountState } from "./account-state.ts";
import { sayWhen } from "./clock.ts";
import { aside, inShort, shortened } from "./closing.ts";
import { fileFrom, fileWish, type TurnFile } from "./files.ts";
import { afterTurn, type FullGoal, GOAL_LIMITS, goalFar, goalTurn, newGoal } from "./full-goal.ts";
import type { Job, JobQueue } from "./jobs.ts";
import { asksToCancel } from "./reminders.ts";
import { seal, subkey, unseal } from "./seal.ts";
import { immediate } from "./sqlite-tx.ts";

export const STEP_KIND = "work", ROUTINE_KIND = "routine";
export const WORK_LIMITS = { active: 2, routines: 3, steps: 6, stepMs: 8 * 60_000, resultChars: 4_000 };
/** Two progress texts are at least this far apart; the last word of a job always goes out. */
const PROGRESS_GAP_MS = 45_000;
/** A routine that comes due while IMPEX was off is made up for this long, then skipped. */
const LATE_MS = 6 * 3_600_000;
const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

/** A job that asks no model what to do: IMPEX's own test of its models (model-test.ts). */
export type JobRun = "models";
interface JobBody { goal: string; said: string; steps: string[]; done: string[]; urls: string[]; files: number; quiet?: boolean; routine?: string; onlyIf?: string; told?: number; waits?: boolean; run?: JobRun; /** Started with "/goal": it goes by this instead of its steps. */ full?: FullGoal }
interface RoutineBody { what: string; said: string; urls?: string[]; time: string; repeat: "daily" | "weekdays" | "weekly"; weekday?: number; say: boolean; next: number; /** "Tell me when": what must be so before the user hears of it. */ onlyIf?: string; /** Looks in a row that could not find out. */ blind?: number; /** Its next time was moved by hand: the time it had, which is not made up for. */ moved?: number }
type Status = "active" | "done" | "failed" | "cancelled";
interface Row<B> { id: string; account: string; kind: "job" | "routine"; status: Status; job: string; created: number; body: B }

/** One step as the model gets it (PlatformChat.turn with `background`). */
export interface StepInput {
  said: string; prompt: string; earlier: string; urls: string[]; files: boolean; signal: AbortSignal;
  /** Set for a job of IMPEX's own; `asked`: when the person asked for it. */
  run?: JobRun; asked: number;
  /** How far the step is, for "status". */
  far: (words: string) => void;
}
export interface StepResult { reply: string; limited?: string; retryAt?: number; files?: TurnFile[]; urls?: string[] }

export interface WorkOptions {
  db: DatabaseSync;
  key: Buffer;
  jobs: JobQueue;
  state: AccountState;
  step: (account: string, input: StepInput) => Promise<StepResult>;
  /** To the account's own chat; the same `origin` and words are never sent twice. False: it has no chat. */
  deliver: (account: string, text: string, o: { origin: string; files?: TurnFile[] }) => Promise<boolean>;
  /** Keeps what a job said in the account's conversation, so "make it shorter" afterwards is understood. */
  remember: (account: string, text: string) => void;
  /** False while the operator or a full server holds background work back. */
  allowed?: () => boolean;
  now?: () => number;
  log?: (event: string) => void;
}

const brief = (s: string, n = 80) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > n ? `${one.slice(0, n - 1).replace(/[\s,;:(]+[^\s,;:(]{0,25}$/, "")}…` : one; };
const stop = (s: string) => /[….!?]$/.test(s) ? s : `${s}.`;

/** Minutes until a step that no model answered is tried again: soon, because the one that hung is asked last by then (E-1617). */
const RETRY_MIN = [1, 3, 10, 20, 30];
const MAKES_FILE = /\b(?:pdf|word|docx|excel|xlsx|spreadsheet|sheet|document|file)s?\b/i;

/**
 * The file a job was asked for, when no model made one (E-1617): from its result, or from the step before when the result only
 * talks about a file. Free models often write the report as their answer, or have no time left for it.
 */
function madeHere(b: JobBody): TurnFile | undefined {
  const kind = b.files ? undefined : fileWish(`${b.said} ${b.goal}`), last = b.done.at(-1) ?? "", before = b.done.at(-2) ?? "";
  if (!kind) return undefined;
  for (const text of last.length >= Math.min(700, before.length) ? [last, before] : [before, last]) { const f = text && fileFrom(text, kind, b.goal); if (f) return f; }
  return undefined;
}

/** What two jobs are about, without the words every job has. */
const topic = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !/^(?:the|and|for|with|from|them|their|this|that|user|research\w*|find|search|compar\w*|best|top|good|make|create|produce|write|send|give|get|list|plan|report|summar\w*|pdf|word|docx|excel|xlsx|spreadsheet|file|document|key|main|specs?|prices?|options?|details?)$/.test(w)));
/** The same job in other words (E-1618): mostly the same subject, and nothing the person said that the running one leaves out. */
function sameJob(b: JobBody, j: { goal: string; said: string }): boolean {
  const mine = topic(b.goal), theirs = topic(j.goal), said = topic(j.said), covered = topic(`${b.goal} ${b.steps.join(" ")}`);
  const shared = [...theirs].filter((w) => mine.has(w)).length;
  return b.goal === j.goal || (shared > 0 && shared >= Math.min(mine.size, theirs.size) / 2 && ![...theirs].some((w) => said.has(w) && !covered.has(w)));
}

/** The next moment a routine is due after `after`, by the clock in `zone`. */
export function nextRun(r: Pick<RoutineBody, "time" | "repeat" | "weekday">, zone: string, after: number): number {
  const [h, m] = r.time.split(":").map(Number) as [number, number];
  const today = Math.floor((after + zoneOffsetMin(zone, after) * 60_000) / DAY) * DAY;
  for (let i = 0; i <= 8; i++) {
    const wall = today + i * DAY + h * 3_600_000 + m * 60_000;
    const dow = new Date(wall).getUTCDay();
    if (r.repeat === "weekdays" ? dow === 0 || dow === 6 : r.repeat === "weekly" && dow !== r.weekday) continue;
    const at = wallToInstant(wall, zone);
    if (at > after + 30_000) return at;
  }
  throw new Error("No next time.");
}

export class WorkDesk {
  private readonly o: WorkOptions;
  private readonly db: DatabaseSync;
  private readonly key: Buffer;
  readonly now: () => number;
  private readonly timer: ReturnType<typeof setInterval>;
  private running: { job: Job; abort: AbortController; id: string; far?: string } | undefined;
  private swept = 0;
  private closed = false;

  constructor(o: WorkOptions, everyMs = 2_000) {
    this.o = o; this.db = o.db; this.key = subkey(o.key, "work"); this.now = o.now ?? Date.now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS work (
      id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL, status TEXT NOT NULL,
      job TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS work_account ON work(account, status)`);
    this.timer = setInterval(() => { void this.tick().catch(() => this.o.log?.("public_work_failed")); }, everyMs);
    this.timer.unref?.();
  }

  // ---- Rows ----

  private read<B>(r: Record<string, unknown>): Row<B> {
    const id = String(r.id), account = String(r.account);
    return { id, account, kind: String(r.kind) as Row<B>["kind"], status: String(r.status) as Status, job: String(r.job), created: Number(r.created), body: unseal<B>(this.key, String(r.body), `work:${account}:${id}`) };
  }
  private get<B>(account: string, id: string): Row<B> | undefined {
    const r = this.db.prepare("SELECT * FROM work WHERE id = ? AND account = ?").get(id, account);
    return r ? this.read<B>(r) : undefined;
  }
  private active<B>(account: string, kind: Row<B>["kind"]): Row<B>[] {
    return this.db.prepare("SELECT * FROM work WHERE account = ? AND kind = ? AND status = 'active' ORDER BY created").all(account, kind).map((r) => this.read<B>(r));
  }
  private save<B>(r: Row<B>): void {
    this.db.prepare("UPDATE work SET status = ?, job = ?, body = ?, updated = ? WHERE id = ? AND account = ?")
      .run(r.status, r.job, seal(this.key, r.body, `work:${r.account}:${r.id}`), this.now(), r.id, r.account);
  }
  private insert<B>(r: Row<B>): void {
    this.db.prepare("INSERT INTO work VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.account, r.kind, r.status, r.job, seal(this.key, r.body, `work:${r.account}:${r.id}`), r.created, r.created);
  }
  private queueStep(account: string, id: string, step: number, runAt?: number): string {
    return this.o.jobs.enqueue(account, STEP_KIND, { id, step }, { key: `work:${id}:${step}`, maxAttempts: 6, ...(runAt ? { runAt } : {}) });
  }

  // ---- What the account asks for ----

  start(account: string, j: { goal: string; said: string; steps: string[]; urls?: readonly string[]; routine?: string; onlyIf?: string; run?: JobRun }): string {
    return immediate(this.db, () => {
      const mine = this.active<JobBody>(account, "job"), same = j.routine ? undefined : mine.find((r) => !r.body.routine && !r.body.full && sameJob(r.body, j));
      if (same) throw new NotAttempted(`Not started again: “${brief(same.body.goal)}” is already running (step ${Math.min(same.body.done.length + 1, same.body.steps.length)} of ${same.body.steps.length}). Its result comes as a text.`);
      if (j.routine ? mine.some((r) => r.body.routine === j.routine) : mine.filter((r) => !r.body.routine && !r.body.full).length >= WORK_LIMITS.active) {
        throw new NotAttempted(`Not started: ${WORK_LIMITS.active} longer jobs are already running, the most at once. The user can wait for one or cancel one.`);
      }
      const id = randomUUID();
      const body: JobBody = { goal: j.goal, said: j.said.slice(0, 4_000), steps: j.steps.slice(0, WORK_LIMITS.steps), done: [], urls: [...(j.urls ?? [])], files: 0, ...(j.routine ? { quiet: true, routine: j.routine, ...(j.onlyIf ? { onlyIf: j.onlyIf } : {}) } : {}), ...(j.run ? { quiet: true, run: j.run } : {}) };
      this.insert({ id, account, kind: "job", status: "active", job: this.queueStep(account, id, 0), created: this.now(), body });
      return id;
    });
  }

  /** "/goal <what>" (ADR-0448): goes on over days until the whole of it is done and passed its check. False: one is going already. */
  startGoal(account: string, words: string, urls: readonly string[] = []): boolean {
    return immediate(this.db, () => {
      if (this.goalOf(account)) return false;
      const id = randomUUID(), body: JobBody = { goal: words, said: words, steps: [], done: [], urls: [...urls], files: 0, full: newGoal() };
      this.insert({ id, account, kind: "job", status: "active", job: this.queueTurn(account, id, body.full!), created: this.now(), body });
      return true;
    });
  }
  private goalOf(account: string): Row<JobBody> | undefined { return this.active<JobBody>(account, "job").find((r) => r.body.full); }
  /** Where the account's goal is, for "/goal"; undefined without one. */
  goalStatus(account: string): string | undefined {
    const r = this.goalOf(account);
    return r && `“${brief(r.body.goal)}”: ${goalFar(r.body.full!)}${r.body.waits && this.running?.id !== r.id ? ", waiting for a free model" : ""}.`;
  }
  stopGoal(account: string): boolean {
    const r = this.goalOf(account);
    if (r) this.end(r, "cancelled");
    return Boolean(r);
  }
  private queueTurn(account: string, id: string, g: FullGoal, runAt?: number): string {
    return this.o.jobs.enqueue(account, STEP_KIND, { id, step: g.turn }, { key: `goal:${id}:${g.turn}:${g.dead}`, maxAttempts: 6, ...(runAt ? { runAt } : {}) });
  }

  /** One turn of a goal, and the next one queued with what it left. */
  private async goalStep(job: Job, row: Row<JobBody>, signal: AbortSignal): Promise<void> {
    const { account, body: b } = row, day = Math.floor(this.now() / DAY), g: FullGoal = b.full!.day === day ? b.full! : { ...b.full!, day, used: 0 };
    if (g.used >= GOAL_LIMITS.turnsADay) return this.goalWaits(job, row, "limit", (day + 1) * DAY + 5 * 60_000);
    const r = await this.o.step(account, { said: b.said, urls: b.urls, files: false, signal: AbortSignal.any([signal, AbortSignal.timeout(WORK_LIMITS.stepMs)]), asked: row.created, far: () => {}, ...goalTurn(b.goal, g) });
    if (signal.aborted || this.closed) return;
    if (r.limited) {
      const tomorrow = r.limited === "user-limit" || r.limited === "pool-limit";
      return this.goalWaits(job, row, r.limited, tomorrow ? (day + 1) * DAY + 5 * 60_000 : this.now() + Math.max(RETRY_MIN[Math.min(job.attempts, RETRY_MIN.length) - 1]! * 60_000, (r.retryAt ?? 0) - this.now()), !tomorrow);
    }
    const after = afterTurn(b.goal, { ...g, used: g.used + 1 }, r.reply), { waits: _waits, ...rest } = b;
    if ("end" in after) return this.goalEnds(job, row, after);
    const next: Row<JobBody> = { ...row, body: { ...rest, full: after.go, urls: [...new Set([...b.urls, ...(r.urls ?? [])])].slice(-40) } };
    const ok = immediate(this.db, () => {
      if (!this.o.jobs.complete(job)) return false; // cancelled meanwhile
      next.job = this.queueTurn(account, row.id, after.go);
      this.save(next);
      return true;
    });
    if (ok && after.say) await this.tell(next, `“${brief(b.goal)}” is written. My check found ${after.go.faults.length} point${after.go.faults.length === 1 ? "" : "s"} that ${after.go.faults.length === 1 ? "is" : "are"} not good enough yet, so I'm making it better and checking it again.`, "improving").catch(() => {});
  }

  private async goalWaits(job: Job, row: Row<JobBody>, why: string, until: number, soon = false): Promise<void> {
    this.o.jobs.fail(job, why, Math.max(1_000, until - this.now()));
    if (!row.body.waits) {
      this.save({ ...row, body: { ...row.body, waits: true } });
      if (!soon) await this.tell(row, `That is all the free AI for your goal today, so I go on with “${brief(row.body.goal)}” ${sayWhen(until, this.now(), this.o.state.zone(row.account))}. So far: ${goalFar(row.body.full!)}.`, `allowance:${Math.floor(this.now() / DAY)}`).catch(() => {});
    }
    await this.sweep();
  }

  private async goalEnds(job: Job | undefined, row: Row<JobBody>, e: { end: "done" | "doubted" | "impossible"; result: string; doubts?: { item: string; found: string }[]; why?: string }): Promise<void> {
    const b = row.body, name = `“${brief(b.goal)}”`, kind = fileWish(b.goal), made = kind && e.result ? fileFrom(e.result, kind, b.goal) : undefined;
    const body = made ? inShort(e.result) : e.result;
    const doubts = (e.doubts ?? []).slice(0, 4).map((d) => `- ${brief(d.item, 120)}${d.found ? `: ${brief(d.found, 200)}` : ""}`).join("\n");
    const text = [
      e.end === "done" ? `Goal reached: ${brief(b.goal)}` : e.end === "impossible" ? `I can't do ${name}: ${e.why}` : `I got as far as I can with ${name}, and I'm not fully satisfied with it${doubts ? `. These points still did not pass my check:\n${doubts}` : `: ${e.why}.`}`,
      body && `${e.end === "done" ? "" : e.end === "impossible" ? "What I have:\n" : "Here it is:\n"}${body}`,
      kind && !made && e.result ? "(I did not get a file made for this. Ask me to make one from this text.)" : "",
    ].filter(Boolean).join("\n\n");
    if (!await this.o.deliver(row.account, text, { origin: `work:${row.id}:report`, ...(made ? { files: [made] } : {}) })) throw new Error("NoChat");
    immediate(this.db, () => { if (job) this.o.jobs.complete(job); this.save({ ...row, status: e.end === "done" ? "done" : "failed", body: { ...b, urls: [], full: undefined } }); });
    this.keep(row.account, text);
  }

  /** Is this job of IMPEX's own already going for the account? */
  runs(account: string, run: JobRun): boolean {
    return this.active<JobBody>(account, "job").some((r) => r.body.run === run);
  }

  schedule(account: string, r: Omit<RoutineBody, "next">, zone: string): { id: string; next: number } {
    return immediate(this.db, () => {
      if (this.active(account, "routine").length >= WORK_LIMITS.routines) throw new NotAttempted(`Not scheduled: ${WORK_LIMITS.routines} repeating jobs are the most. The user can cancel one.`);
      const id = randomUUID(), next = nextRun(r, zone, this.now());
      this.insert<RoutineBody>({ id, account, kind: "routine", status: "active", job: this.queueRoutine(account, id, next), created: this.now(), body: { ...r, said: r.said.slice(0, 4_000), next } });
      return { id, next };
    });
  }
  /** `again`: moved away and back, the same time is a new job, for the first one was cancelled. */
  private queueRoutine(account: string, id: string, at: number, again = ""): string {
    return this.o.jobs.enqueue(account, ROUTINE_KIND, { id, at }, { key: `routine:${id}:${at}${again && `:${again}`}`, runAt: at, maxAttempts: 4 });
  }

  /** The account moved: its repeating jobs keep their clock time in the new zone. */
  rezone(account: string, zone: string): void {
    immediate(this.db, () => {
      for (const r of this.active<RoutineBody>(account, "routine")) {
        if (r.body.moved !== undefined) continue; // that one time was picked by hand; after it the clock of the new zone counts
        const next = nextRun(r.body, zone, this.now());
        if (next === r.body.next) continue;
        this.o.jobs.cancel(account, r.job);
        this.save({ ...r, job: this.queueRoutine(account, r.id, next), body: { ...r.body, next } });
      }
    });
  }

  /** In plain words, for the chat; undefined when there is nothing. `ids`: with the handles for cancel_job, for the model's tool only. */
  status(account: string, ids = false): string | undefined {
    const zone = this.o.state.zone(account), handle = (id: string) => ids ? ` (id ${id.slice(0, 8)})` : "";
    const lines = [
      ...this.active<JobBody>(account, "job").map(({ id, body: b }) => `“${brief(b.goal)}”: ${b.full ? `${goalFar(b.full)}${b.waits && this.running?.id !== id ? ", waiting for a free model" : ""}` : b.done.length >= b.steps.length ? "finished, sending the result" : this.running?.id === id && this.running.far ? this.running.far : `step ${b.done.length + 1} of ${b.steps.length} (${brief(b.steps[b.done.length] ?? "", 60)})${b.waits && this.running?.id !== id ? ", waiting for a free model" : ""}`}${handle(id)}.`),
      ...this.active<RoutineBody>(account, "routine").map(({ id, body: b }) => `“${brief(b.what)}”: ${repeatWords(b)}${b.onlyIf ? `, I text you only when ${brief(b.onlyIf)}` : ""}, next ${sayWhen(b.next, this.now(), zone)}${handle(id)}.`),
    ];
    return lines.length ? lines.join("\n") : undefined;
  }

  /** Cancels one job or repeating job by the start of its id; its goal, or why not. */
  cancel(account: string, prefix: string): { cancelled: string } | { why: string } {
    const all = [...this.active<JobBody>(account, "job"), ...this.active<RoutineBody>(account, "routine")].filter((r) => r.id.startsWith(prefix.toLowerCase()));
    if (all.length !== 1) return { why: all.length ? "That id fits several jobs; give more of it." : "No running or repeating job has that id." };
    this.end(all[0]!, "cancelled");
    const b = all[0]!.body;
    return { cancelled: brief("goal" in b ? b.goal : b.what) };
  }

  /** Its repeating jobs: when each comes next, and what for. */
  repeating(account: string): { id: string; at: number; text: string; say: boolean }[] { return this.active<RoutineBody>(account, "routine").map((r) => ({ id: r.id, at: r.body.next, text: r.body.what, say: r.body.say })); }

  /** Its next time only, or its time from now on (`every`). Undefined: there is no such one. */
  move(account: string, id: string, at: number, every: boolean): { at: number; words: string } | undefined {
    return immediate(this.db, () => {
      const row = this.get<RoutineBody>(account, id), zone = this.o.state.zone(account);
      if (!row || row.kind !== "routine" || row.status !== "active" || (every && !zone)) return undefined;
      const { moved, ...body } = row.body;
      if (every) {
        const minutes = minuteOf(at, zone!);
        body.time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        if (body.repeat === "weekly") body.weekday = weekdayOf(dayAt(at, zone!));
        body.next = nextRun(body, zone!, this.now());
      } else body.next = at;
      this.o.jobs.cancel(account, row.job);
      this.save<RoutineBody>({ ...row, job: this.queueRoutine(account, id, body.next, randomUUID()), body: { ...body, ...(every ? {} : { moved: moved ?? row.body.next }) } });
      return { at: body.next, words: repeatWords(body) };
    });
  }

  /** A longer job of this account is running. */
  working(account: string): boolean { return this.active<JobBody>(account, "job").length > 0; }

  /** "Stop" with nothing else going on: every running job ends. Repeating ones stay. */
  stopJobs(account: string): number {
    const mine = this.active<JobBody>(account, "job");
    for (const r of mine) this.end(r, "cancelled");
    return mine.length;
  }

  private end(r: Row<JobBody> | Row<RoutineBody>, status: Status): void {
    immediate(this.db, () => { this.o.jobs.cancel(r.account, r.job); this.save({ ...r, status } as Row<JobBody>); });
    if (this.running?.id === r.id) this.running.abort.abort();
  }

  // ---- Running ----

  /** One step or due routine at a time for the whole line: the server has 1 GB. */
  async tick(): Promise<void> {
    if (this.running || this.closed || this.o.allowed?.() === false) return;
    if (this.now() - this.swept > 30_000) { this.swept = this.now(); await this.sweep(); }
    if (this.running || this.closed) return;
    const job = this.o.jobs.claim<{ id: string; step?: number; at?: number }>([ROUTINE_KIND, STEP_KIND]);
    if (!job) return;
    const abort = new AbortController();
    this.running = { job, abort, id: job.payload.id };
    const beat = setInterval(() => { if (!this.closed && !this.o.jobs.heartbeat(job)) abort.abort(); }, Math.max(1_000, this.o.jobs.limits.leaseMs / 3));
    beat.unref?.();
    try {
      if (job.kind === ROUTINE_KIND) await this.routine(job);
      else await this.step(job, abort.signal);
    } catch (e) {
      if (this.closed) return; // the lease runs out and the next run takes the step again
      this.o.log?.("public_work_step_failed");
      this.o.jobs.fail(job, e instanceof Error ? e.name : "error");
      await this.sweep();
    } finally { clearInterval(beat); this.running = undefined; }
  }

  private async step(job: Job<{ id: string; step?: number }>, signal: AbortSignal): Promise<void> {
    const { account } = job, n = job.payload.step ?? 0;
    const row = this.get<JobBody>(account, job.payload.id);
    if (row?.status === "active" && row.body.full && row.job === job.id) return this.goalStep(job, row, signal);
    if (!row || row.status !== "active" || row.body.full || row.body.done.length !== Math.min(n, row.body.steps.length)) { this.o.jobs.complete(job); return; }
    const b = row.body, total = b.steps.length;
    if (n >= total) return this.report(job, row);

    const r = await this.o.step(account, {
      said: b.said, urls: b.urls, files: n + 1 === total || MAKES_FILE.test(b.steps[n]!), signal: AbortSignal.any([signal, AbortSignal.timeout(WORK_LIMITS.stepMs)]),
      asked: row.created, ...(b.run ? { run: b.run } : {}), far: (words) => { if (this.running?.job === job) this.running.far = words; },
      prompt: stepPrompt(b, n),
      earlier: b.done.map((d, i) => `Step ${i + 1} (${b.steps[i]}):\n${d}`).join("\n\n"),
    });
    if (signal.aborted || this.closed) return; // cancelled, or the lease was lost
    if (r.limited) {
      const midnight = (Math.floor(this.now() / DAY) + 1) * DAY + 5 * 60_000;
      const tomorrow = r.limited === "user-limit" || r.limited === "pool-limit"; // both start again at 00:00 UTC (E-1505)
      const again = Math.max(RETRY_MIN[Math.min(job.attempts, RETRY_MIN.length) - 1]! * 60_000, (r.retryAt ?? 0) - this.now());
      const wait = tomorrow ? midnight - this.now() : r.limited === "busy" ? 60_000 : again;
      this.o.jobs.fail(job, r.limited, wait);
      if (!b.waits) {
        this.save({ ...row, body: { ...b, waits: true } });
        if (tomorrow && !b.quiet) await this.tell(row, `Today's free allowance is used up, so I go on with “${brief(b.goal)}” ${sayWhen(midnight, this.now(), this.o.state.zone(account))}. ${b.done.length} of ${total} steps are done.`, "allowance");
      }
      await this.sweep();
      return;
    }
    // A file goes out with its step, before the step counts as done: a restart in between makes it again rather than losing it.
    let files = 0;
    if (r.files?.length) {
      if (await this.o.deliver(account, "", { origin: `work:${row.id}:files:${n}`, files: r.files })) files = r.files.length;
      else r.reply += "\n(The file could not be sent.)";
    }
    const done = [...b.done, n + 1 < total ? shortened(r.reply, WORK_LIMITS.resultChars) : r.reply]; // the last one is the person's answer: whole
    const talk = !b.quiet && n + 1 < total && this.now() - (b.told ?? row.created) >= PROGRESS_GAP_MS;
    const { waits: _waits, ...rest } = b;
    const next: Row<JobBody> = { ...row, body: { ...rest, done, files: b.files + files, urls: [...new Set([...b.urls, ...(r.urls ?? [])])].slice(-40), ...(talk ? { told: this.now() } : {}) } };
    const ok = immediate(this.db, () => {
      if (!this.o.jobs.complete(job)) return false; // cancelled meanwhile
      next.job = this.queueStep(account, row.id, n + 1);
      this.save(next);
      return true;
    });
    if (ok && talk) await this.tell(next, `${n + 1} of ${total} done: ${stop(brief(b.steps[n]!, 90))} Next: ${stop(brief(b.steps[n + 1]!, 90))}`, `progress:${n}`);
  }

  private async report(job: Job, row: Row<JobBody>): Promise<void> {
    if (row.body.onlyIf !== undefined) return this.looked(job, row, row.body.onlyIf);
    const b = row.body, last = b.done.at(-1)!, made = madeHere(b), wish = b.files || made ? undefined : fileWish(`${b.said} ${b.goal}`);
    const nofile = wish ? `\n\n(I did not get a ${wish === "xlsx" ? "spreadsheet" : "file"} made for this. Ask me to make one from this text.)` : "";
    const text = `${b.quiet ? "" : `Done: ${brief(b.goal)}\n\n`}${made ? inShort(last) : last}${nofile}`;
    if (!await this.o.deliver(row.account, text, { origin: `work:${row.id}:report`, ...(made ? { files: [made] } : {}) })) throw new Error("NoChat");
    immediate(this.db, () => { this.o.jobs.complete(job); this.save({ ...row, status: "done", body: { ...b, done: [], urls: [] } }); });
    this.keep(row.account, text);
  }

  /** One look of "tell me when": silent until it is so, and over once it was. An answer that is neither yes nor no counts as not found out. */
  private async looked(job: Job, row: Row<JobBody>, onlyIf: string): Promise<void> {
    const { account, body: b } = row, said = (b.done.at(-1) ?? "").trim(), watch = () => (b.routine ? this.get<RoutineBody>(account, b.routine) : undefined);
    const yes = /^\W*YES\b[\s.,:;!*_-]*(?=\S)/.exec(said), blind = yes || /^\W*NO\b/.test(said) ? 0 : (watch()?.body.blind ?? 0) + 1;
    const text = yes ? `${said.slice(yes[0].length)}\n\nThat is what you were waiting for, so I stopped watching. Tell me if I should go on.`
      : blind === 3 ? `I could not find out three times in a row whether ${onlyIf}. I keep looking. Say “stop watching” to end it.` : "";
    if (text && !await this.o.deliver(account, text, { origin: `work:${row.id}:report` })) throw new Error("NoChat");
    immediate(this.db, () => {
      this.o.jobs.complete(job);
      this.save({ ...row, status: "done", body: { ...b, done: [], urls: [] } });
      const w = watch();
      if (w?.status !== "active") return;
      if (yes) this.o.jobs.cancel(account, w.job);
      this.save({ ...w, ...(yes ? { status: "done" as const } : {}), body: { ...w.body, blind } });
    });
    if (text) this.keep(account, text);
  }

  private async routine(job: Job<{ id: string; at?: number }>): Promise<void> {
    const { account } = job, due = job.payload.at ?? this.now();
    const row = this.get<RoutineBody>(account, job.payload.id);
    if (!row || row.status !== "active" || row.job !== job.id) { this.o.jobs.complete(job); return; }
    const b = row.body;
    if (this.now() - due <= LATE_MS) {
      if (b.say) { if (await this.o.deliver(account, b.what, { origin: `routine:${row.id}:${due}` })) this.keep(account, b.what); }
      else try { this.start(account, { goal: b.what, said: b.said, steps: [b.what], urls: b.urls, routine: row.id, ...(b.onlyIf ? { onlyIf: b.onlyIf } : {}) }); } catch (e) { if (!(e instanceof NotAttempted)) throw e; } // the last run is still going
    }
    const next = nextRun(b, this.o.state.zone(account) ?? "UTC", Math.max(this.now(), due, b.moved ?? 0));
    immediate(this.db, () => { if (this.o.jobs.complete(job)) this.save({ ...row, job: this.queueRoutine(account, row.id, next), body: { ...b, next, moved: undefined } }); });
  }

  /** Jobs whose step died (six failed tries, or the process ended with it too often): said, never silent. */
  private async sweep(): Promise<void> {
    this.o.jobs.recover();
    const rows = this.db.prepare("SELECT w.* FROM work w LEFT JOIN jobs j ON j.id = w.job WHERE w.status = 'active' AND (j.id IS NULL OR j.status NOT IN ('queued', 'running')) LIMIT 20").all();
    for (const raw of rows) {
      const row = this.read<JobBody | RoutineBody>(raw);
      if (row.kind === "routine") { // the time that failed is skipped, the routine goes on
        const r = row as Row<RoutineBody>;
        const next = nextRun(r.body, this.o.state.zone(r.account) ?? "UTC", Math.max(this.now(), r.body.moved ?? 0));
        this.save({ ...r, job: this.queueRoutine(r.account, r.id, next), body: { ...r.body, next, moved: undefined } });
        continue;
      }
      const r = row as Row<JobBody>, b = r.body;
      if (b.full) { // nobody could answer this turn six times: later again, for about two days of nothing at all
        const full = { ...b.full, dead: b.full.dead + 1 };
        if (full.dead < GOAL_LIMITS.dead) this.save({ ...r, job: this.queueTurn(r.account, r.id, full, this.now() + Math.min(full.dead, 2) * 3_600_000), body: { ...b, full, waits: true } });
        else await this.goalEnds(undefined, r, { end: "doubted", result: full.result || full.parts.join("\n\n"), why: "the free models kept failing for days" }).catch(() => this.save({ ...r, status: "failed" }));
        continue;
      }
      this.save({ ...r, status: "failed" });
      const last = b.done.at(-1), made = madeHere(b), kind = made && (/\.pdf$/.test(made.name) ? "PDF" : /\.xlsx$/.test(made.name) ? "spreadsheet" : "Word file");
      const have = last ? made ? ` What I have is in the ${kind}:\n\n${inShort(last)}` : ` Here is what I have:\n\n${last}` : "";
      await this.tell(r, `I couldn't finish “${brief(b.goal)}”: ${b.done.length} of ${b.steps.length} steps are done, and the free models kept failing on the next one.${have}\n\nAsk me again and I'll start over.`, "failed", made).catch(() => {});
    }
  }

  private async tell(row: Row<JobBody>, text: string, what: string, file?: TurnFile): Promise<void> {
    if (await this.o.deliver(row.account, text, { origin: `work:${row.id}:${what}`, ...(file ? { files: [file] } : {}) })) this.keep(row.account, text);
  }
  private keep(account: string, text: string): void { try { this.o.remember(account, text); } catch { /* storage full: the text itself went out */ } }

  /** The account is gone (its rows went with it): what runs for it ends. */
  forget(account: string): void { if (this.running?.job.account === account) this.running.abort.abort(); }

  close(): void { this.closed = true; clearInterval(this.timer); this.running?.abort.abort(); }
}

function stepPrompt(b: JobBody, n: number): string {
  const last = n + 1 === b.steps.length;
  if (b.onlyIf !== undefined) return [
    `The user asked for this job: ${b.goal}`, `Do it now and find out whether this is so today: ${b.onlyIf}`,
    "If it is, begin your reply with YES and go on with the text for the user: what you found, with the figure and the link. If it is not, reply with just: NO. If you could not find out, reply with just: UNKNOWN. Nothing but a YES is sent to the user, and it ends the job.",
  ].join("\n\n");
  return [
    `The user asked for this job: ${b.goal}`,
    ...(b.steps.length > 1 ? [`The steps:\n${b.steps.map((s, i) => `${i + 1}. ${s}${i < n ? " (done)" : ""}`).join("\n")}`, `Do step ${n + 1} now: ${b.steps[n]}`] : ["Do it now."]),
    last ? "This is the last step: your reply is texted to the user as the result, so write the finished answer for them. Say what you could not find or do."
      : "Reply with everything this step found or made, with figures and source links: the next steps only get your reply.",
  ].join("\n\n");
}

const clock = (t: string) => { const [h, m] = t.split(":").map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);
function repeatWords(r: Pick<RoutineBody, "time" | "repeat" | "weekday">): string {
  return `${r.repeat === "daily" ? "every day" : r.repeat === "weekdays" ? "Monday to Friday" : `every ${capital(WEEKDAYS[r.weekday ?? 1]!)}`} at ${clock(r.time)}`;
}

// ---- Tools ----

export const WORK_TOOLS = ["start_job", "schedule_job", "list_jobs", "cancel_job"] as const;

const startInput = z.object({
  goal: z.string().trim().min(5).max(500).describe("What the user wants in the end, in one sentence."),
  steps: z.array(z.string().trim().min(3).max(200)).min(2).max(WORK_LIMITS.steps).describe("The steps in order; the last one makes the result (and the file, if one is wanted)."),
}).strict();
const scheduleInput = z.object({
  what: z.string().trim().min(3).max(500).describe("What to do each time, or with `say` the exact words to send."),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).describe("Local time, 24-hour HH:MM. Nothing said: 09:00."),
  repeat: z.enum(["daily", "weekdays", "weekly"]),
  weekday: z.enum(WEEKDAYS).optional().describe("Only for weekly."),
  say: z.boolean().optional().describe("true: only send these words each time (a repeating reminder)."),
  only_if: z.string().trim().min(5).max(300).optional().describe("For \"tell me when ...\": what must be so, as a statement (\"a PS5 Pro costs less than $500\"). The user is texted only then, once."),
}).strict();
const cancelInput = z.object({ id: z.string().min(4).max(40) }).strict();

/** `links`: the addresses in a text that this chat may open: the job may too, although its own words do not name them (E-1789). */
export function workTools(o: { account: string; desk: WorkDesk; userText: string; tainted: () => boolean; zone: () => string | undefined; links: (text: string) => string[]; /** Told what a result shows of their jobs (E-2243). */ seen?: (text: string) => void }) {
  // A page or a file must not start work that runs later with nobody watching.
  const own = () => { if (o.tainted()) throw new NotAttempted("Not started: I only start jobs in a message where I have not read web pages, mail or files yet. Ask the user to say it again."); };
  const start: Tool<z.infer<typeof startInput>> = {
    name: "start_job",
    description: "Start a longer job in the background when the user asks for work that takes many searches or several parts (a report on several topics, a comparison of many options, a plan with files). Progress and the result are texted. Do quick things yourself.",
    risk: "reversible", noReplay: true, input: startInput,
    async run({ goal, steps }) {
      own();
      const id = o.desk.start(o.account, { goal, said: o.userText, steps, urls: o.links([goal, ...steps].join("\n")) });
      return `Started: “${brief(goal)}”. Progress and the result will come as texts in this chat; "status" shows how far it is and "stop" ends it.\n${aside(`id ${id.slice(0, 8)}, ${steps.length} steps. Say that it is running and do not do the work now.`)}`;
    },
  };
  const schedule: Tool<z.infer<typeof scheduleInput>> = {
    name: "schedule_job",
    description: "Do something for the user again and again: every day, every weekday or once a week at a time (a morning news summary, a weekly check, a daily reminder with `say`), or watch something and tell them when it happens (`only_if`: a price, tickets, an opening).",
    risk: "reversible", noReplay: true, input: scheduleInput,
    async run({ what, time, repeat, weekday, say, only_if }) {
      own();
      const zone = o.zone();
      if (!zone) throw new NotAttempted("Not scheduled: the user's time zone is not known. Ask which city they are in, call set_timezone, then schedule it.");
      if (repeat === "weekly" && !weekday) throw new NotAttempted("Not scheduled: say which weekday.");
      if (say && only_if) throw new NotAttempted("Not scheduled: `say` sends the words every time; with `only_if` leave it out.");
      const r = { what, said: o.userText, urls: o.links(what), time, repeat, ...(weekday ? { weekday: WEEKDAYS.indexOf(weekday) } : {}), say: say === true, ...(only_if ? { onlyIf: only_if } : {}) };
      const { id, next } = o.desk.schedule(o.account, r, zone);
      if (only_if) return `Watching: “${brief(what)}”, ${repeatWords(r)}, first ${sayWhen(next, o.desk.now(), zone)}. I text you only when ${stop(only_if)}\n${aside(`id ${id.slice(0, 8)}, for cancel_job. The times are in ${zone}. It ends when that happens. Say what it is like now, if you know.`)}`;
      return `Scheduled: “${brief(what)}”, ${repeatWords(r)}, first ${sayWhen(next, o.desk.now(), zone)}.\n${aside(`id ${id.slice(0, 8)}, for cancel_job. The times are in ${zone}.`)}`;
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "list_jobs", description: "The user's running and repeating jobs with their ids.", risk: "read_only", input: z.object({}).strict(),
    async run() { const jobs = o.desk.status(o.account, true); o.seen?.(jobs ?? ""); return jobs ? `Jobs: ${aside("the ids are for cancel_job.")}\n${jobs}` : "No jobs are running or scheduled."; },
  };
  const cancel: Tool<z.infer<typeof cancelInput>> = {
    name: "cancel_job", description: "Cancel a running or repeating job by its id.", risk: "reversible", input: cancelInput,
    async run({ id }) {
      if (o.tainted() && !asksToCancel(o.userText)) throw new NotAttempted("Not cancelled: I read web pages, mail or files in this message, and in it the user did not ask to cancel anything.");
      const r = o.desk.cancel(o.account, id);
      if ("why" in r) throw new NotAttempted(r.why);
      return `Cancelled: ${r.cancelled}.`;
    },
  };
  return { start, schedule, list, cancel };
}
