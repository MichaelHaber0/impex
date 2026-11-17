import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCron, nextCron, parseCron } from "../../src/scheduler/cron.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Local-time arithmetic: build the expected moments with local Date constructors so the test holds in any zone.
const local = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).getTime();

test("cron: daily, weekdays, steps, month days and names", () => {
  assert.equal(nextCron("0 7 * * *", local(2026, 11, 16, 20, 40)), local(2026, 11, 17, 7, 0));
  assert.equal(nextCron("0 7 * * 1-5", local(2026, 11, 21, 10, 0)), local(2026, 11, 23, 7, 0)); // Saturday -> Monday
  assert.equal(nextCron("30 8 * * mon-fri", local(2026, 11, 20, 9, 0)), local(2026, 11, 23, 8, 30));
  assert.equal(nextCron("*/15 * * * *", local(2026, 11, 17, 7, 7)), local(2026, 11, 17, 7, 15));
  assert.equal(nextCron("30 18 1 * *", local(2026, 11, 17, 7, 0)), local(2026, 12, 1, 18, 30));
  assert.equal(nextCron("@daily", local(2026, 11, 17, 7, 0)), local(2026, 11, 18, 0, 0));
  assert.equal(nextCron("0 7 * * *", local(2026, 11, 17, 7, 0)), local(2026, 11, 18, 7, 0)); // strictly after
});

test("cron: bad schedules are refused with the reason", () => {
  assert.throws(() => parseCron("61 * * * *"), /minute/);
  assert.throws(() => parseCron("0 7 * *"), /5 fields/);
  assert.throws(() => parseCron("0 7 * * funday"), /day of week/);
});

test("cron: plain-words description", () => {
  assert.equal(describeCron("0 7 * * *"), "every day at 7:00 AM");
  assert.equal(describeCron("30 18 * * 1-5"), "weekdays at 6:30 PM");
  assert.equal(describeCron("*/15 * * * *"), 'cron "*/15 * * * *"');
});

test("a cron job is rescheduled by its pattern after each run", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-cron-"));
  let t = local(2026, 11, 17, 7, 0);
  const s = createSchedule(path.join(dir, "schedule.json"), () => t);
  const job = s.add({ objective: "briefing", at: t, repeat: "none", cron: "0 7 * * 1-5" });
  assert.equal(s.due().length, 1);
  s.complete(job.id);
  assert.equal(Date.parse(s.list()[0]!.nextRunAt), local(2026, 11, 18, 7, 0));
  t = local(2026, 11, 20, 7, 1); // Friday's run
  s.complete(job.id);
  assert.equal(Date.parse(s.list()[0]!.nextRunAt), local(2026, 11, 23, 7, 0)); // skips the weekend
});
