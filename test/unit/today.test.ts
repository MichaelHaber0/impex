import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTodaySummary } from "../../src/chat/hub.ts";

test("buildTodaySummary returns nothing message when all empty", () => {
  const result = buildTodaySummary({});
  assert.equal(result, "Nothing on today. Enjoy it.");
});

test("buildTodaySummary returns nothing message when all inputs empty arrays", () => {
  const result = buildTodaySummary({ events: [], todos: [], jobs: [] });
  assert.equal(result, "Nothing on today. Enjoy it.");
});

test("buildTodaySummary formats calendar events with times and all-day events", () => {
  const d = new Date(2026, 10, 18, 10, 0, 0);
  const now = d.getTime();
  const eventTime = new Date(2026, 10, 18, 14, 0, 0).toISOString();
  const events = [
    { summary: "Team Sync", start: { dateTime: eventTime } },
    { summary: "Vacation", start: { date: "2026-11-18" } },
    { summary: "Event without time" },
  ];
  const result = buildTodaySummary({ events }, now);
  assert.ok(result.includes("Calendar:"));
  assert.ok(result.includes("Team Sync"));
  assert.ok(result.includes("Vacation"));
  assert.ok(result.includes("All day"));
  assert.ok(result.includes("2:00 PM"));
});

test("buildTodaySummary formats open todos only (excludes done items)", () => {
  const todos = [
    { text: "Buy milk", done: false, added: "" },
    { text: "Done item", done: true, added: "" },
    { text: "Call dentist", done: false, added: "" },
  ];
  const result = buildTodaySummary({ todos });
  assert.ok(result.includes("To-dos:"));
  assert.ok(result.includes("Buy milk"));
  assert.ok(result.includes("Call dentist"));
  assert.ok(!result.includes("Done item"));
});

test("buildTodaySummary formats scheduled jobs for today only", () => {
  const now = new Date(2026, 10, 18, 10, 0, 0).getTime();
  const todayJobTime = new Date(2026, 10, 18, 23, 0, 0).toISOString();
  const tomorrowJobTime = new Date(2026, 10, 19, 8, 0, 0).toISOString();
  const yesterdayJobTime = new Date(2026, 10, 17, 8, 0, 0).toISOString();
  const jobs = [
    { objective: "Backup database", nextRunAt: todayJobTime },
    { objective: "Tomorrow job", nextRunAt: tomorrowJobTime },
    { objective: "Yesterday job", nextRunAt: yesterdayJobTime },
  ];
  const result = buildTodaySummary({ jobs }, now);
  assert.ok(result.includes("Scheduled jobs:"));
  assert.ok(result.includes("Backup database"));
  assert.ok(!result.includes("Tomorrow job"));
  assert.ok(!result.includes("Yesterday job"));
  assert.ok(result.includes("11:00 PM"));
});

test("buildTodaySummary combines all sections when all have items", () => {
  const now = new Date(2026, 10, 18, 10, 0, 0).getTime();
  const eventTime = new Date(2026, 10, 18, 15, 0, 0).toISOString();
  const jobTime = new Date(2026, 10, 18, 20, 0, 0).toISOString();
  const events = [{ summary: "Meeting", start: { dateTime: eventTime } }];
  const todos = [{ text: "Task 1", done: false, added: "" }];
  const jobs = [{ objective: "Job 1", nextRunAt: jobTime }];
  const result = buildTodaySummary({ events, todos, jobs }, now);
  assert.ok(result.includes("Calendar:"));
  assert.ok(result.includes("To-dos:"));
  assert.ok(result.includes("Scheduled jobs:"));
  assert.ok(result.includes("Meeting"));
  assert.ok(result.includes("Task 1"));
  assert.ok(result.includes("Job 1"));
});

test("buildTodaySummary skips empty sections", () => {
  const now = new Date(2026, 10, 18, 10, 0, 0).getTime();
  const eventTime = new Date(2026, 10, 18, 15, 0, 0).toISOString();
  const events = [{ summary: "Meeting", start: { dateTime: eventTime } }];
  const result = buildTodaySummary({ events, todos: [], jobs: [] }, now);
  assert.ok(result.includes("Calendar:"));
  assert.ok(!result.includes("To-dos:"));
  assert.ok(!result.includes("Scheduled jobs:"));
});

test("buildTodaySummary opens with the date and shows a long job objective as a short title (Claude review)", () => {
  const now = new Date(2026, 10, 19, 6, 0, 0).getTime();
  const jobs = [{ objective: "Morning briefing: today's calendar and emails that need a reply. Steps: get_datetime first, then lots more instructions here.", nextRunAt: new Date(2026, 10, 19, 7, 0, 0).toISOString() }];
  const result = buildTodaySummary({ jobs }, now);
  assert.match(result, /^Today, Thursday, November 19\n/);
  assert.match(result, /7:00 AM: Morning briefing$/m);
  assert.ok(!result.includes("Steps"));
});
