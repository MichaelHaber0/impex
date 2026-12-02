import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCron, nextCron, parseCron } from "../../src/scheduler/cron.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { nextRun } from "../../src/scheduler/store.ts";
import { parseLocal } from "../../src/scheduler/time.ts";

// Cron is read in Michael's zone, not the machine's (B-06), so the expected moments are built in that zone and
// the test holds on any machine, the UTC server included.
const ZONE = "America/New_York";
process.env.IMPEX_TIMEZONE = ZONE;
const p2 = (n: number) => String(n).padStart(2, "0");
const local = (y: number, mo: number, d: number, h: number, mi: number) => parseLocal(`${y}-${p2(mo)}-${p2(d)}T${p2(h)}:${p2(mi)}`, ZONE);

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

test("B-06: cron runs in Michael's zone whatever the machine's clock, and keeps 7:00 across daylight saving", () => {
  const z = (iso: string) => Date.parse(iso);
  assert.equal(nextCron("0 7 * * *", z("2026-12-01T13:00:00Z"), ZONE), z("2026-12-02T12:00:00Z")); // 7:00 EST, not 7:00 UTC
  assert.equal(nextCron("0 7 * * *", z("2026-12-01T00:00:00Z"), "Asia/Tokyo"), z("2026-12-01T22:00:00Z"));
  assert.equal(nextCron("0 7 * * *", z("2026-03-07T12:30:00Z"), ZONE), z("2026-03-08T11:00:00Z")); // 7:00 EDT the day clocks change
  // 2:30 does not exist on 2026-03-08: it runs at 3:30 EDT, never an hour early.
  assert.equal(nextCron("30 2 * * *", z("2026-03-07T08:00:00Z"), ZONE), z("2026-03-08T07:30:00Z"));
  // 1:30 happens twice on 2026-11-01: it runs once, at the first.
  const first = nextCron("30 1 * * *", z("2026-10-31T06:00:00Z"), ZONE);
  assert.equal(first, z("2026-11-01T05:30:00Z"));
  assert.equal(nextCron("30 1 * * *", first, ZONE), z("2026-11-02T06:30:00Z"));
});

test("B-06: daily and weekly repeats keep the wall-clock time across daylight saving; hourly stays a fixed step", () => {
  const z = (iso: string) => Date.parse(iso);
  const at = z("2026-10-31T11:00:00Z"); // Saturday 7:00 EDT
  assert.equal(nextRun(at, "daily", at + 60_000, undefined, ZONE), z("2026-11-01T12:00:00Z")); // Sunday 7:00 EST
  assert.equal(nextRun(at, "daily", z("2026-11-03T13:00:00Z"), undefined, ZONE), z("2026-11-04T12:00:00Z")); // missed days skipped
  assert.equal(nextRun(z("2026-03-02T12:00:00Z"), "weekly", z("2026-03-02T12:01:00Z"), undefined, ZONE), z("2026-03-09T11:00:00Z"));
  assert.equal(nextRun(at, "hourly", at, undefined, ZONE), at + 3_600_000);
});
