// A child process for the recovery kill test (ADR-0243, test/unit/recovery.test.ts): a repeating job fails for a passing
// reason, the retry is scheduled, and the process is killed with SIGKILL before it can do anything else.
//   node test/fixtures/inject-recovery-child.ts fail <dir>      one failure is recorded and a retry set, then this process kills itself
//   node test/fixtures/inject-recovery-child.ts resume <dir>    a later start: prints the streak and whether the retry is due
import path from "node:path";
import { createRecovery } from "../../src/recovery/store.ts";
import { createSchedule } from "../../src/scheduler/store.ts";

const [mode, dir] = process.argv.slice(2) as [string, string];
const T0 = Date.parse("2026-12-13T16:00:00Z");
const skew = mode === "resume" ? 10 * 60_000 : 0;
const now = () => T0 + skew;
const rec = createRecovery({ dataDir: dir, now, warn: () => {} });
const sched = createSchedule(path.join(dir, "schedule.json"), now);
if (mode === "fail") {
  const job = sched.add({ id: "j_weekly", objective: "Weekly report", at: T0 + 86_400_000, repeat: "daily" });
  const d = rec.fail(`job:${job.id}`, new Error("fetch failed: ECONNRESET"), "Weekly report");
  if (d.action === "retry") sched.retryLater(job.id, now() + d.retryInMs);
  process.stdout.write(`${d.action} ${d.attempt}\n`);
  process.kill(process.pid, "SIGKILL"); // dies right after scheduling the retry
} else {
  const due = sched.due();
  process.stdout.write(`streak ${rec.streak("job:j_weekly")?.failures ?? 0} due ${due.map((j) => `${j.id}:${j.retryOnly === true}`).join(",")}\n`);
}
