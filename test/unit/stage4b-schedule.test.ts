// Stage 4b: scheduled work in Michael's zone across a daylight-saving change, run end to end through the store and
// the runner with a moving clock (B-04, B-05, B-06, B-25). The unit tests of each piece are in cron.test.ts and
// scheduler*.test.ts; these run the whole path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { zoneOffsetMin } from "../../src/scheduler/time.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const ZONE = "America/New_York";
const DAY = 86_400_000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-4b-sched-"));
const wall = (t: number) => new Date(t + zoneOffsetMin(ZONE, t) * 60_000).toISOString().slice(0, 16).replace("T", " ");

/** Runs the real runner once a minute over a span of days with a moving clock and returns the moments the job fired. */
async function simulate(o: { start: string; days: number; add: (s: ReturnType<typeof createSchedule>, t0: number) => void }): Promise<number[]> {
  const t0 = Date.parse(o.start);
  let clock = t0;
  const { app } = testApp({ gemini: [] });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => clock);
  o.add(s, t0);
  const fired: number[] = [];
  const signal = new AbortController().signal;
  const end = t0 + o.days * DAY;
  // Jump straight to the next due time instead of ticking every minute (the same thing the 5-second tick finds).
  while (clock < end) {
    const next = Math.min(...s.list().map((j) => Date.parse(j.nextRunAt)));
    if (!Number.isFinite(next) || next > end) break;
    clock = Math.max(clock, next);
    const before = fired.length;
    await runDueJobs(app, s, { signal, deliver: async () => { fired.push(clock); } });
    if (fired.length === before) clock += 60_000;
  }
  return fired;
}

test("a cron reminder at 07:00 fires at 07:00 New York time every day across the autumn and the spring change", async () => {
  for (const [start, days] of [["2026-10-29T00:00:00Z", 8], ["2027-03-11T00:00:00Z", 8]] as const) {
    const fired = await simulate({ start, days, add: (s, t0) => void s.add({ objective: "Morning check", message: "Good morning", at: t0, repeat: "none", cron: "0 7 * * *" }) });
    // The first run is at t0 (a job is due when added); every run after it comes from the cron rule.
    const later = fired.slice(1);
    assert.ok(later.length >= 7, `${start}: ${later.length} runs`);
    for (const t of later) assert.match(wall(t), / 07:00$/, `${start}: fired at ${wall(t)}`);
    const gaps = later.slice(1).map((t, i) => (t - later[i]!) / 3_600_000);
    assert.ok(gaps.some((g) => g === 23 || g === 25), `${start}: one day is 23 or 25 hours long at the change, got ${gaps}`);
    assert.ok(gaps.every((g) => g === 24 || g === 23 || g === 25));
  }
});

test("daily and weekly repeats keep their wall-clock time across the change; the PC's own clock zone does not matter", async () => {
  const daily = await simulate({ start: "2026-10-30T15:00:00Z", days: 6, add: (s, t0) => void s.add({ objective: "Daily thing", message: "d", at: t0, repeat: "daily" }) });
  for (const t of daily) assert.match(wall(t), / 11:00$/, wall(t)); // 11:00 EDT = 15:00Z; after the change 11:00 EST = 16:00Z
  assert.ok(daily.length >= 6);
  const weekly = await simulate({ start: "2027-03-02T12:00:00Z", days: 22, add: (s, t0) => void s.add({ objective: "Weekly thing", message: "w", at: t0, repeat: "weekly" }) });
  assert.ok(weekly.length >= 3);
  for (const t of weekly) assert.match(wall(t), / 07:00$/, wall(t));
  assert.equal(new Date(weekly[1]!).getUTCDay(), new Date(weekly[0]!).getUTCDay());
});

test("on a UTC machine (the server) the schedule still runs in New York time", () => {
  // A child process with TZ=UTC and no IMPEX_TIMEZONE, as on the server.
  const cron = pathToFileURL(path.resolve("src/scheduler/cron.ts")).href;
  const time = pathToFileURL(path.resolve("src/scheduler/time.ts")).href;
  const script = `import { nextCron } from ${JSON.stringify(cron)}; import { localZone } from ${JSON.stringify(time)};
    const t = nextCron("0 7 * * *", Date.parse("2026-12-01T13:00:00Z"));
    console.log(JSON.stringify({ zone: localZone(), t: new Date(t).toISOString() }));`;
  const env = { ...process.env, TZ: "UTC" } as NodeJS.ProcessEnv;
  delete env.IMPEX_TIMEZONE;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()!), { zone: "America/New_York", t: "2026-12-02T12:00:00.000Z" });
});

/** What `body` (an ES module's text, with `out` to fill) puts out on a UTC machine without IMPEX_TIMEZONE, as on the server. */
function onTheServer(imports: Record<string, string>, body: string): Record<string, unknown> {
  const env = { ...process.env, TZ: "UTC" } as NodeJS.ProcessEnv;
  delete env.IMPEX_TIMEZONE;
  const lines = Object.entries(imports).map(([names, file]) => `import { ${names} } from ${JSON.stringify(pathToFileURL(path.resolve(file)).href)};`);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `${lines.join("\n")}\nconst out = {};\n${body}\nconsole.log(JSON.stringify(out));`], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop()!) as Record<string, unknown>;
}

test("E-1737: on a UTC machine (the server) the clock in the prompt and a calendar event are in New York time", () => {
  // Seen live: the prompt said 1:55 PM (UTC), the tools said 08:55 (America/New_York). After seven in the evening the
  // prompt's "today" was already tomorrow, and dinner at seven went into the calendar as seven UTC.
  const out = onTheServer({ clockLine: "src/app.ts", googleCalendarTools: "src/tools/builtin/extras.ts" }, `
    const now = Date.parse("2026-12-24T01:30:00Z");
    out.clock = clockLine(now);
    const add = googleCalendarTools(async () => "t", async (_url, init) => { out.event = JSON.parse(init.body).start; return Response.json({ id: "e1" }); }).find((t) => t.name === "google_calendar_add");
    await add.run({ title: "Dinner", start: "2026-12-24T19:00:00" }, { signal: new AbortController().signal, now: () => now });
    out.spring = clockLine(Date.parse("2027-03-14T04:30:00Z"));`);
  assert.match(String(out.clock), /^Right now it is Wednesday, December 23, 2026 at 8:30 PM \(America\/New_York\)\. Next days: 2026-12-23 Wed, 2026-12-24 Thu, .*2026-12-30 Wed\. /);
  assert.deepEqual(out.event, { dateTime: "2026-12-24T19:00:00", timeZone: "America/New_York" });
  // Half past eleven on the night before the clocks change: 24 hours later is already Monday, and Sunday was left out.
  assert.match(String(out.spring), /Next days: 2027-03-13 Sat, 2027-03-14 Sun, 2027-03-15 Mon, /);
});

test("E-1737: an IMPEX program on a UTC machine keeps the owner's days: 'until tomorrow' ends at his midnight, eight is his eight", () => {
  const out = onTheServer({ loadEnvFile: "src/config/env-file.ts", untilIn: "src/directives/owner.ts", localZone: "src/scheduler/time.ts" }, `
    const now = Date.parse("2026-12-24T01:30:00Z");
    loadEnvFile("no-such.env"); // the first thing every program does
    out.until = untilIn("no more posts until tomorrow", now);
    out.hour = new Date(now).getHours();
    out.zone = localZone();`);
  assert.deepEqual(out, { until: "2026-12-24T05:00:00.000Z", hour: 20, zone: "America/New_York" });
});

test("a delivery that throws loses neither the reminder nor the jobs due after it, and a one-off is gone only after it was tried", async () => {
  const { app } = testApp({ gemini: [] });
  const t0 = Date.parse("2026-12-01T15:00:00Z");
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => t0);
  s.add({ objective: "one", message: "first words", at: t0 - 2000, repeat: "none" });
  s.add({ objective: "two", message: "second words", at: t0 - 1000, repeat: "none" });
  const got: string[] = [];
  await runDueJobs(app, s, { signal: new AbortController().signal, deliver: async (_j, text) => { got.push(text); if (text === "first words") throw new Error("Telegram is down"); } });
  assert.deepEqual(got, ["first words", "second words"]);
  assert.ok(app.inbox.after(0).some((i) => i.text === "first words"), "the inbox still has the reminder whose delivery failed");
  assert.equal(s.list().length, 0);
});

test("a timed-out schedule over SSH that was kept on the server and again on the PC is one job, not two", () => {
  const t0 = Date.parse("2026-12-01T15:00:00Z");
  const pc = createSchedule(path.join(tmp(), "pc.json"), () => t0);
  const server = createSchedule(path.join(tmp(), "server.json"), () => t0);
  const job = pc.add({ objective: "Call the dentist", message: "Call the dentist", at: t0 + 3_600_000, repeat: "none" });
  server.add({ ...job, at: Date.parse(job.nextRunAt) }); // the server did get it
  server.add({ ...job, at: Date.parse(job.nextRunAt) }); // a retry of the same command
  assert.equal(server.list().length, 1);
  // The PC later moves its own jobs to the server (migrate): the same id is not added twice, however often it is sent.
  assert.deepEqual(server.importJobs(pc.list()), [job.id]);
  assert.deepEqual(server.importJobs(pc.list()), [job.id]);
  assert.equal(server.list().length, 1);
});

test("a schedule file damaged half-way is set aside and the jobs written after it are not lost to an empty overwrite", () => {
  const dir = tmp();
  const file = path.join(dir, "schedule.json");
  const t0 = Date.parse("2026-12-01T15:00:00Z");
  const warnings: string[] = [];
  createSchedule(file, () => t0).add({ objective: "keep", message: "keep", at: t0 + 1000, repeat: "none" });
  fs.writeFileSync(file, '{"jobs": [{"id": "j_a1"');
  const s = createSchedule(file, () => t0, (w) => void warnings.push(w));
  assert.equal(s.list().length, 0);
  assert.equal(warnings.length, 1, "Michael is told");
  const aside = fs.readdirSync(dir).filter((n) => n.includes(".corrupt-"));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, aside[0]!), "utf8"), '{"jobs": [{"id": "j_a1"');
  s.add({ objective: "new", message: "new", at: t0 + 1000, repeat: "none" });
  assert.equal(createSchedule(file, () => t0).list().length, 1);
});
