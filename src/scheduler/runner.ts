// Runs due scheduled tasks through the normal engine (same governor, limits and budget).
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import type { Job, Schedule } from "./store.ts";

export interface RunnerOptions {
  /** `sessionId`: the job's conversation, so an interface can let Michael reply to continue it. */
  deliver: (job: Job, text: string, sessionId?: string) => Promise<void>;
  signal: AbortSignal;
  approve?: (job: Job, req: ApprovalRequest) => Promise<boolean>;
}

/** Run every due job once; returns how many ran. A job is advanced (or removed) even if it fails. */
export async function runDueJobs(app: App, schedule: Schedule, opts: RunnerOptions): Promise<number> {
  let ran = 0;
  for (const job of schedule.due()) {
    if (opts.signal.aborted) break;
    schedule.complete(job.id); // advance first: a crash or failure never causes a tight retry loop
    ran++;
    const session = app.orchestrator.createSession();
    try {
      const reply = await app.orchestrator.handle(session, `Scheduled task (you set this up earlier): ${job.objective}`, {
        signal: opts.signal,
        ...(opts.approve ? { approve: (req: ApprovalRequest) => opts.approve!(job, req) } : {}),
      });
      const notices = reply.notices.map((n) => `! ${n}`).join("\n");
      await opts.deliver(job, [`Scheduled: ${job.objective}`, reply.text, notices].filter(Boolean).join("\n\n"), session.id);
    } catch (e) {
      await opts.deliver(job, `Scheduled task failed: ${job.objective}\n${app.logger.redact(formatError(e))}`);
    }
  }
  return ran;
}

/** Check for due jobs every `everyMs` (default 30 s) until the signal aborts. Used when no Telegram bot runs the schedule. */
export async function runScheduler(
  app: App,
  schedule: Schedule,
  opts: RunnerOptions & { everyMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      opts.signal.removeEventListener("abort", done);
      resolve();
    }
    opts.signal.addEventListener("abort", done, { once: true });
  }));
  while (!opts.signal.aborted) {
    try {
      await runDueJobs(app, schedule, opts);
    } catch (e) {
      app.logger.error("schedule_run_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
    if (opts.signal.aborted) break;
    await sleep(opts.everyMs ?? 30_000);
  }
}
