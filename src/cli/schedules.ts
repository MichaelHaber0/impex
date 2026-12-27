// On the server: one command for its schedule, read as JSON from stdin, answered as one JSON line (2026-11-26).
// The PC's IMPEX runs this over SSH (src/scheduler/remote.ts) so the schedule lives where it runs while the PC is off.
// The running IMPEX picks the change up by itself: the store re-reads data/schedule.json when the file changes.
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { createSchedule } from "../scheduler/store.ts";
import { createInbox } from "../notify/inbox.ts";
import { cameFrom } from "../scheduler/reschedule.ts";
import { handleScheduleCommand, type ScheduleCommand } from "../scheduler/remote.ts";

process.chdir(path.resolve(import.meta.dirname, "../.."));
loadEnvFile(".env"); // IMPEX_TIMEZONE, IMPEX_DATA_DIR
const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
let cmd: ScheduleCommand;
try {
  cmd = JSON.parse(Buffer.concat(chunks).toString("utf8")) as ScheduleCommand;
} catch {
  process.stdout.write(`${JSON.stringify({ ok: false, error: "The command was not valid JSON." })}\n`);
  process.exit(0);
}
const dataDir = path.resolve(process.env.IMPEX_DATA_DIR?.trim() || "data");
const schedule = createSchedule(path.join(dataDir, "schedule.json"));
const came = () => cameFrom(createInbox(path.join(dataDir, "inbox.json")).after(0, 200));
process.stdout.write(`${JSON.stringify(await handleScheduleCommand(schedule, cmd, Date.now, came))}\n`);
