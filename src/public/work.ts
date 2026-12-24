// Longer jobs for public accounts (ADR-0345): "research these five suppliers and write me a report" goes on in the background
// while the chat stays free, texts how far it is, and texts the result. Also jobs that repeat every day or week. Built on the
// account's own durable queue (jobs.ts): each step is one queued job, so a restart goes on with the step it was at.
//
// What a job may do is less than a chat message: research, reading pages, sums and files (conversation.ts BACKGROUND_TOOLS).
// It cannot set reminders, touch the iPhone, write memory or start more jobs, because nobody is there to notice.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { localWhen, wallToInstant, zoneOffsetMin } from "../shared/local-time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import type { AccountState } from "./account-state.ts";
import type { TurnFile } from "./files.ts";
import type { Job, JobQueue } from "./jobs.ts";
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
interface JobBody { goal: string; said: string; steps: string[]; done: string[]; urls: string[]; files: number; quiet?: boolean; routine?: string; onlyIf?: string; told?: number; waits?: boolean; run?: JobRun }
interface RoutineBody { what: string; said: string; time: string; repeat: "daily" | "weekdays" | "weekly"; weekday?: number; say: boolean; next: number; /** "Tell me when": what must be so before the user hears of it. */ onlyIf?: string; /** Looks in a row that could not find out. */ blind?: number }
type Status = "active" | "done" | "failed" | "cancelled";
interface Row<B> { id: string; account: string; kind: "job" | "routine"; status: Status; job: string; created: number; body: B }

/** One step as the model gets it (PlatformChat.turn with `background`). */
export interface StepInput {
  said: string; prompt: string; earlier: string; urls: string[]; signal: AbortSignal;
  /** Set for a job of IMPEX's own; `asked`: when the person asked for it. */
  run?: JobRun; asked: number;
  /** How far the step is, for "status". */
  far: (words: string) => void;
}
export interface StepResult { reply: string; limited?: string; files?: TurnFile[]; urls?: string[] }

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

const brief = (s: string, n = 80) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one; };
const WANTS_FILE = /\b(?:word (?:doc\w*|file)|docx|spreadsheet|excel|xlsx|pdf|as a (?:file|document))\b/i;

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
  private readonly now: () => number;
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

  start(account: string, j: { goal: string; said: string; steps: string[]; routine?: string; onlyIf?: string; run?: JobRun }): string {
    return immediate(this.db, () => {
      const mine = this.active<JobBody>(account, "job");
      if (j.routine ? mine.some((r) => r.body.routine === j.routine) : mine.filter((r) => !r.body.routine).length >= WORK_LIMITS.active) {
        throw new NotAttempted(`Not started: ${WORK_LIMITS.active} longer jobs are already running, the most at once. The user can wait for one or cancel one.`);
      }
      const id = randomUUID();
      const body: JobBody = { goal: j.goal, said: j.said.slice(0, 4_000), steps: j.steps.slice(0, WORK_LIMITS.steps), done: [], urls: [], files: 0, ...(j.routine ? { quiet: true, routine: j.routine, ...(j.onlyIf ? { onlyIf: j.onlyIf } : {}) } : {}), ...(j.run ? { quiet: true, run: j.run } : {}) };
      this.insert({ id, account, kind: "job", status: "active", job: this.queueStep(account, id, 0), created: this.now(), body });
      return id;
    });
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
  private queueRoutine(account: string, id: string, at: number): string {
    return this.o.jobs.enqueue(account, ROUTINE_KIND, { id, at }, { key: `routine:${id}:${at}`, runAt: at, maxAttempts: 4 });
  }

  /** The account moved: its repeating jobs keep their clock time in the new zone. */
  rezone(account: string, zone: string): void {
    immediate(this.db, () => {
      for (const r of this.active<RoutineBody>(account, "routine")) {
        const next = nextRun(r.body, zone, this.now());
        if (next === r.body.next) continue;
        this.o.jobs.cancel(account, r.job);
        this.save({ ...r, job: this.queueRoutine(account, r.id, next), body: { ...r.body, next } });
      }
    });
  }

  /** In plain words, for the chat; undefined when there is nothing. */
  status(account: string): string | undefined {
    const zone = this.o.state.zone(account) ?? "UTC";
    const lines = [
      ...this.active<JobBody>(account, "job").map(({ id, body: b }) => `“${brief(b.goal)}”: ${b.done.length >= b.steps.length ? "finished, sending the result" : this.running?.id === id && this.running.far ? this.running.far : `step ${b.done.length + 1} of ${b.steps.length} (${brief(b.steps[b.done.length] ?? "", 60)})${b.waits ? ", waiting for a free model" : ""}`}. Id ${id.slice(0, 8)}.`),
      ...this.active<RoutineBody>(account, "routine").map(({ id, body: b }) => `“${brief(b.what)}”: ${repeatWords(b)}${b.onlyIf ? `, I text you only when ${brief(b.onlyIf)}` : ""}, next ${localWhen(b.next, zone)}. Id ${id.slice(0, 8)}.`),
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
    if (!row || row.status !== "active" || row.body.done.length !== Math.min(n, row.body.steps.length)) { this.o.jobs.complete(job); return; }
    const b = row.body, total = b.steps.length;
    if (n >= total) return this.report(job, row);

    const r = await this.o.step(account, {
      said: b.said, urls: b.urls, signal: AbortSignal.any([signal, AbortSignal.timeout(WORK_LIMITS.stepMs)]),
      asked: row.created, ...(b.run ? { run: b.run } : {}), far: (words) => { if (this.running?.job === job) this.running.far = words; },
      prompt: stepPrompt(b, n),
      earlier: b.done.map((d, i) => `Step ${i + 1} (${b.steps[i]}):\n${d}`).join("\n\n"),
    });
    if (signal.aborted || this.closed) return; // cancelled, or the lease was lost
    if (r.limited) {
      const midnight = (Math.floor(this.now() / DAY) + 1) * DAY + 5 * 60_000;
      const wait = r.limited === "user-limit" ? midnight - this.now() : r.limited === "busy" ? 60_000 : 10 * 60_000;
      this.o.jobs.fail(job, r.limited, wait);
      if (!b.waits) {
        this.save({ ...row, body: { ...b, waits: true } });
        if (r.limited === "user-limit" && !b.quiet) await this.tell(row, `Today's free allowance is used up, so I go on with “${brief(b.goal)}” after midnight UTC. ${b.done.length} of ${total} steps are done.`, "allowance");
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
    const done = [...b.done, r.reply.slice(0, WORK_LIMITS.resultChars)];
    const talk = !b.quiet && n + 1 < total && this.now() - (b.told ?? row.created) >= PROGRESS_GAP_MS;
    const { waits: _waits, ...rest } = b;
    const next: Row<JobBody> = { ...row, body: { ...rest, done, files: b.files + files, urls: [...new Set([...b.urls, ...(r.urls ?? [])])].slice(-40), ...(talk ? { told: this.now() } : {}) } };
    const ok = immediate(this.db, () => {
      if (!this.o.jobs.complete(job)) return false; // cancelled meanwhile
      next.job = this.queueStep(account, row.id, n + 1);
      this.save(next);
      return true;
    });
    if (ok && talk) await this.tell(next, `${n + 1} of ${total} done: ${brief(b.steps[n]!, 90)}. Next: ${brief(b.steps[n + 1]!, 90)}.`, `progress:${n}`);
  }

  private async report(job: Job, row: Row<JobBody>): Promise<void> {
    const b = row.body;
    if (b.onlyIf !== undefined) return this.looked(job, row, b.onlyIf);
    const nofile = !b.files && WANTS_FILE.test(`${b.said} ${b.goal}`) ? "\n\n(I did not get a file made for this. Ask me to make one from this text.)" : "";
    const text = `${b.quiet ? "" : `Done: ${brief(b.goal)}\n\n`}${b.done.at(-1)}${nofile}`;
    if (!await this.o.deliver(row.account, text, { origin: `work:${row.id}:report` })) throw new Error("NoChat");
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
      else try { this.start(account, { goal: b.what, said: b.said, steps: [b.what], routine: row.id, ...(b.onlyIf ? { onlyIf: b.onlyIf } : {}) }); } catch (e) { if (!(e instanceof NotAttempted)) throw e; } // the last run is still going
    }
    const next = nextRun(b, this.o.state.zone(account) ?? "UTC", Math.max(this.now(), due));
    immediate(this.db, () => { if (this.o.jobs.complete(job)) this.save({ ...row, job: this.queueRoutine(account, row.id, next), body: { ...b, next } }); });
  }

  /** Jobs whose step died (six failed tries, or the process ended with it too often): said, never silent. */
  private async sweep(): Promise<void> {
    this.o.jobs.recover();
    const rows = this.db.prepare("SELECT w.* FROM work w LEFT JOIN jobs j ON j.id = w.job WHERE w.status = 'active' AND (j.id IS NULL OR j.status NOT IN ('queued', 'running')) LIMIT 20").all();
    for (const raw of rows) {
      const row = this.read<JobBody | RoutineBody>(raw);
      if (row.kind === "routine") { // the time that failed is skipped, the routine goes on
        const r = row as Row<RoutineBody>;
        const next = nextRun(r.body, this.o.state.zone(r.account) ?? "UTC", this.now());
        this.save({ ...r, job: this.queueRoutine(r.account, r.id, next), body: { ...r.body, next } });
        continue;
      }
      const r = row as Row<JobBody>, b = r.body;
      this.save({ ...r, status: "failed" });
      const last = b.done.at(-1);
      await this.tell(r, `I couldn't finish “${brief(b.goal)}”: ${b.done.length} of ${b.steps.length} steps are done, and the free models kept failing on the next one.${last ? ` Here is what I have:\n\n${last}` : ""}\n\nAsk me again and I'll start over.`, "failed").catch(() => {});
    }
  }

  private async tell(row: Row<JobBody>, text: string, what: string): Promise<void> {
    if (await this.o.deliver(row.account, text, { origin: `work:${row.id}:${what}` })) this.keep(row.account, text);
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

export function workTools(o: { account: string; desk: WorkDesk; userText: string; tainted: () => boolean; zone: () => string | undefined }) {
  // A page or a file must not start work that runs later with nobody watching.
  const own = () => { if (o.tainted()) throw new NotAttempted("Not started: I only start jobs in a message where I have not read web pages, mail or files yet. Ask the user to say it again."); };
  const start: Tool<z.infer<typeof startInput>> = {
    name: "start_job",
    description: "Start a longer job in the background when the user asks for work that takes many searches or several parts (a report on several topics, a comparison of many options, a plan with files). Progress and the result are texted. Do quick things yourself.",
    risk: "reversible", noReplay: true, input: startInput,
    async run({ goal, steps }) {
      own();
      const id = o.desk.start(o.account, { goal, said: o.userText, steps });
      return `Started (id ${id.slice(0, 8)}, ${steps.length} steps). Tell the user it is running, that you will text progress and the result, and that "status" shows how far it is and "stop" ends it. Do not do the work now.`;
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
      const r = { what, said: o.userText, time, repeat, ...(weekday ? { weekday: WEEKDAYS.indexOf(weekday) } : {}), say: say === true, ...(only_if ? { onlyIf: only_if } : {}) };
      const { id, next } = o.desk.schedule(o.account, r, zone);
      if (only_if) return `Watching ${repeatWords(r)} (${zone}), first ${localWhen(next, zone)} (id ${id.slice(0, 8)}). The user is texted only when ${only_if}; then it ends. Tell them so, and what it is like now if you know.`;
      return `Scheduled ${repeatWords(r)} (${zone}), first ${localWhen(next, zone)} (id ${id.slice(0, 8)}).`;
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "list_jobs", description: "The user's running and repeating jobs with their ids.", risk: "read_only", input: z.object({}).strict(),
    async run() { return o.desk.status(o.account) ?? "No jobs are running or scheduled."; },
  };
  const cancel: Tool<z.infer<typeof cancelInput>> = {
    name: "cancel_job", description: "Cancel a running or repeating job by its id.", risk: "reversible", input: cancelInput,
    async run({ id }) { const r = o.desk.cancel(o.account, id); return "why" in r ? r.why : `Cancelled: ${r.cancelled}.`; },
  };
  return { start, schedule, list, cancel };
}
