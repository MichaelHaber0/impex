// Runs due scheduled tasks through the normal engine (same governor, limits and budget).
import type { App } from "../app.ts";
import { formatError } from "../cli/commands.ts";
import type { ApprovalRequest } from "../orchestrator.ts";
import type { Job, Schedule } from "./store.ts";

export interface RunnerOptions {
  deliver: (job: Job, text: string) => Promise<void>;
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
      await opts.deliver(job, [`Scheduled: ${job.objective}`, reply.text, notices].filter(Boolean).join("\n\n"));
    } catch (e) {
      await opts.deliver(job, `Scheduled task failed: ${job.objective}\n${app.logger.redact(formatError(e))}`);
    }
  }
  return ran;
}
