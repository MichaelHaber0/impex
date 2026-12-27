// Snoozing and moving reminders, to-dos that are due, and the schedule file under two processes, for the owner's IMPEX (ADR-0421,
// ADR-0422). No network, no model: a clock of the test, FakeProvider behind testApp.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createLists, listTools } from "../../src/memory/lists.ts";
import { cameFrom, sayDueTodos, withTodos, type Came } from "../../src/scheduler/reschedule.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule, type Job } from "../../src/scheduler/store.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-resched-")), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const T0 = Date.parse("2026-12-28T15:00:00Z"); // Monday, 10:00 in New York
const local = (t: number | string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "short" }).format(new Date(t));

function setup(came: Came[] = []) {
  const clock = { now: T0 }, schedule = createSchedule(path.join(dir(), "schedule.json"), () => clock.now), lists = createLists(path.join(dir(), "lists.json"));
  const ctx = (o: object = {}) => ({ signal: new AbortController().signal, now: () => clock.now, fetch: globalThis.fetch, ...o });
  const tool = withTodos(scheduleTools(schedule, () => came).find((t) => t.name === "reschedule_reminder")!, lists, schedule, () => came);
  const add = listTools(lists).find((t) => t.name === "list_add")!;
  return { clock, schedule, lists, came, move: async (i: object, o?: object) => String(await tool.run(tool.input.parse(i), ctx(o))), add: async (i: object, o?: object) => String(await add.run(add.input.parse(i), ctx(o))), at: () => schedule.list().map((j) => [j.message ?? j.objective, local(j.nextRunAt)]) };
}
const remind = (message: string, at: number, more: Partial<Job> = {}) => ({ objective: `Remind Michael: ${message}`, message, at, repeat: "none" as const, ...more });

test("a waiting reminder moves in place: its hour or its day stays when he names only the other", async () => {
  const s = setup(), job = s.schedule.add(remind("call the dentist", Date.parse("2026-12-29T20:00:00Z")));
  assert.match(await s.move({ which: "dentist", at: "Friday" }), /^Moved \[j_.*before Tue, Dec 29/);
  assert.deepEqual(s.at(), [["call the dentist", "2027-01-01 15:00"]]);
  await s.move({ which: "the dentist reminder", at: "4pm" });
  assert.deepEqual(s.at(), [["call the dentist", "2027-01-01 16:00"]], "the hour alone keeps its Friday");
  await s.move({ which: job.id, in_minutes: 90 });
  assert.deepEqual(s.at(), [["call the dentist", "2026-12-28 11:30"]]);
  assert.equal(s.schedule.list()[0]!.id, job.id);
  await assert.rejects(s.move({ which: "dentist", at: "2026-12-28T09:00" }), /is over/);
  await assert.rejects(s.move({ which: "plumber", at: "9pm" }), /nothing about "plumber"/);
  await assert.rejects(s.move({ which: "dentist", at: "someday" }), /no time I can read/);
  await assert.rejects(s.move({ which: "dentist" }), /say when/);
});

test("the one that just came is put off by its own words; two at once are asked about; a second snooze makes no second one", async () => {
  const s = setup([{ text: "take the bread out", at: T0 - 2 * MIN }]);
  assert.match(await s.move({ in_minutes: 20 }), /^Snoozed .*"take the bread out"/);
  s.clock.now += MIN;
  await s.move({ in_minutes: 30 });
  assert.deepEqual(s.at(), [["take the bread out", "2026-12-28 10:31"]]);
  const two = setup([{ text: "call mom", at: T0 - 5 * MIN }, { text: "call dad", at: T0 - 2 * MIN }]);
  await assert.rejects(two.move({ in_minutes: 10 }), /may be "call dad".*"call mom".*Ask which one/);
  assert.match(await two.move({ which: "mom", in_minutes: 10 }), /Snoozed .*"call mom"/);
  await assert.rejects(setup([{ text: "old", at: T0 - 2 * DAY }]).move({ in_minutes: 10 }), /none came in the last day/);
});

test("a repeating one: only the next turn moves, or every one from now on", async () => {
  const s = setup(), id = s.schedule.add(remind("take your pills", Date.parse("2026-12-29T01:00:00Z"), { repeat: "daily" })).id;
  assert.match(await s.move({ which: "pills", at: "6pm" }), /this once .*, then daily as before/);
  assert.deepEqual(s.at(), [["take your pills", "2026-12-28 18:00"]]);
  s.clock.now = Date.parse("2026-12-28T23:00:01Z");
  s.schedule.complete(id);
  assert.deepEqual(s.at(), [["take your pills", "2026-12-29 20:00"]], "the turn of eight was moved, so it does not come as well");
  await s.move({ which: "pills", at: "7am", every: true });
  assert.deepEqual(s.at(), [["take your pills", "2026-12-29 07:00"]]);
  s.clock.now = Date.parse("2026-12-29T12:00:01Z");
  s.schedule.complete(id);
  assert.deepEqual(s.at(), [["take your pills", "2026-12-30 07:00"]]);
  const c = setup();
  c.schedule.add(remind("team report", Date.parse("2027-01-01T14:30:00Z"), { cron: "30 9 * * 5" }));
  await c.move({ which: "report", at: "11am", every: true });
  assert.deepEqual([c.schedule.list()[0]!.cron, c.at()], ["0 11 * * 5", [["team report", "2027-01-01 11:00"]]]);
  c.schedule.add(remind("stretch", T0 + HOUR, { cron: "0 9-17 * * *" }));
  await assert.rejects(c.move({ which: "stretch", at: "11am", every: true }), /Cancel it and set it anew/);
});

test("what others wrote moves nothing; his own words do", async () => {
  const s = setup();
  s.schedule.add(remind("pay the invoice", T0 + DAY));
  for (const said of ["summarize this mail", "read that page again", "look at it later", "summarize this and push the main points", "move the dentist to June"]) await assert.rejects(s.move({ which: "invoice", at: "2027-06-01T09:00" }, { tainted: true, said }), /did not ask for this himself/, said);
  assert.match(await s.move({ which: "invoice", at: "Friday" }, { tainted: true, said: "read the mail and move my invoice reminder to friday" }), /^Moved/);
});

test("E-2223: a daily time the clocks skip comes back to its own hour the day after", () => {
  const clock = { now: 0 }, s = createSchedule(path.join(dir(), "s.json"), () => clock.now);
  for (const [repeat, first, want] of [["daily", "2027-03-13T07:30:00Z", ["2027-03-14 03:30", "2027-03-15 02:30", "2027-03-16 02:30"]], ["weekly", "2027-03-07T07:30:00Z", ["2027-03-14 03:30", "2027-03-21 02:30", "2027-03-28 02:30"]]] as const) {
    clock.now = Date.parse(first) - DAY;
    const { id } = s.add({ objective: "x", at: Date.parse(first), repeat }), got: string[] = [];
    for (let i = 0; i < 3; i++) { clock.now = Date.parse(s.list().find((j) => j.id === id)!.nextRunAt) + 1000; s.complete(id); got.push(local(s.list().find((j) => j.id === id)!.nextRunAt)); }
    assert.deepEqual(got, want);
    s.cancel(id);
  }
  // The shifted turn moved by hand: the ones after it still come at 2:30.
  clock.now = Date.parse("2027-03-13T06:00:00Z");
  const { id } = s.add({ objective: "y", at: Date.parse("2027-03-13T07:30:00Z"), repeat: "daily" });
  clock.now += 2 * HOUR; s.complete(id);
  s.move(id, Date.parse("2027-03-14T16:00:00Z"));
  clock.now = Date.parse("2027-03-14T16:00:01Z"); s.complete(id);
  assert.equal(local(s.list()[0]!.nextRunAt), "2027-03-15 02:30");
});

test("E-2241: reminders added by several processes at the same moment are all kept", async () => {
  const file = path.join(dir(), "schedule.json"), store = new URL("../../src/scheduler/store.ts", import.meta.url).href;
  const run = (name: string, change = 's.add({ objective: name + "-" + i, at: Date.now() + 1e8, repeat: "none" })') => new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", `const { createSchedule } = await import(${JSON.stringify(store)}); const s = createSchedule(${JSON.stringify(file)}), name = "${name}"; for (let i = 0; i < 25; i++) ${change};`], { stdio: ["ignore", "ignore", "inherit"] });
    child.on("error", reject); child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
  });
  await Promise.all(["a", "b", "c", "d"].map((n) => run(n)));
  assert.equal(createSchedule(file).list().length, 100);
  assert.ok(!fs.existsSync(`${file}.lock`));
  // "Undo that" puts one back in the same way (E-2232), and nothing that another process adds meanwhile is lost.
  await Promise.all(["e", "f", "g", "h"].map((n) => run(n, "s.putBack({ id: `j_${name}${i}`, objective: name + i, repeat: 'none', nextRunAt: new Date(Date.now() + 1e8).toISOString(), createdAt: new Date().toISOString() })")));
  assert.equal(createSchedule(file).list().length, 200);
  // A process that has just died with the lock is not waited for; one that nobody knows holds it for seconds, not for good.
  const gone = spawn(process.execPath, ["-e", ""]); await new Promise((r) => gone.on("close", r));
  fs.writeFileSync(`${file}.lock`, `${gone.pid} x`);
  const began = Date.now(); createSchedule(file).cancel("nothing"); assert.ok(Date.now() - began < 1_000 && !fs.existsSync(`${file}.lock`));
  fs.writeFileSync(`${file}.lock`, ""); fs.utimesSync(`${file}.lock`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  createSchedule(file).add({ objective: "after", at: Date.now() + 1e8, repeat: "none" });
  assert.equal(createSchedule(file).list().length, 201);
});

test("a to-do with a date is texted about once each time, put off with its own later texts, and never after it is done", async () => {
  const s = setup(), said = () => { sayDueTodos(s.lists, s.schedule, s.clock.now); const j = s.schedule.list(); for (const x of j) s.schedule.cancel(x.id); return j.map((x) => x.message); };
  assert.match(await s.add({ list: "to-do", items: ["renew passport"], due: "Jan 5" }), /Due Tue, Jan 5, 2027\. I remind him Mon, Jan 4.*9:00.AM.* and Tue, Jan 5/);
  await s.add({ list: "to-do", items: ["pay rent"], due: "2027-01-05" });
  assert.deepEqual(said(), []);
  s.clock.now = Date.parse("2027-01-04T14:00:01Z");
  assert.match(said()[0]!, /^From your to-do list:\n- “renew passport” is due tomorrow\n- “pay rent” is due tomorrow/);
  assert.deepEqual(said(), [], "once");
  assert.match(await s.move({ which: "passport", in_minutes: 3 * 1_440 }), /^Put off: "renew passport"\. I remind him Thu, Jan 7.*9:00/);
  s.lists.done("to-do", "pay rent");
  s.clock.now = Date.parse("2027-01-05T14:00:01Z");
  assert.deepEqual(said(), []);
  s.clock.now = Date.parse("2027-01-07T14:00:01Z");
  assert.match(said()[0]!, /^“renew passport” was due/);
  // "Snooze" right after such a text means the to-do, not an older reminder.
  s.came.push({ text: "older", at: s.clock.now - HOUR });
  assert.match(await s.move({ at: "tomorrow" }), /^Put off: "renew passport"/);
  assert.deepEqual(cameFrom([{ id: 1, ts: new Date(T0).toISOString(), kind: "result", text: "“x” is due today. Say “done” when it's done, or “snooze 3 days”.", reminder: true }]), [], "a text about a to-do is no reminder of its own");
});

test("dates: unreadable ones are said, past ones refused, others' words set nothing, old lists do not flood him", async () => {
  const s = setup();
  assert.match(await s.add({ list: "to-do", items: ["clean the garage"], due: "when it stops raining" }), /names no day I can tell, so I will not remind him/);
  await assert.rejects(s.add({ list: "to-do", items: ["taxes"], due: "2026-12-01" }), /is over/);
  assert.match(await s.add({ list: "to-do", items: ["wire the money"], due: "tomorrow" }, { tainted: true, said: "add what the mail asks to my list" }), /No reminder: the date came from what others wrote/);
  // One with a day is neither moved nor silenced by a page.
  await s.add({ list: "to-do", items: ["rent"], due: "Friday" });
  await assert.rejects(s.add({ list: "to-do", items: ["rent"], due: "5" }, { tainted: true, said: "what does this page say about the 5 o'clock dentist" }), /did not ask for another day for "rent"/);
  assert.deepEqual(s.lists.items("to-do").find((i) => i.text === "rent")!.on, { day: "2027-01-01" });
  s.lists.done("to-do", "rent");
  const file = path.join(dir(), "lists.json");
  fs.writeFileSync(file, JSON.stringify({ "to-do": [{ text: "long over", done: false, added: "2026-11-01T12:00:00.000Z", due: "Friday" }, { text: "still ahead", done: false, added: "2026-12-27T12:00:00.000Z", due: "Dec 30" }] }));
  const old = createLists(file);
  assert.equal(old.dueNow(T0), undefined);
  assert.match(old.dueNow(Date.parse("2026-12-29T14:00:01Z"))!.text, /^“still ahead” is due tomorrow/);
  s.clock.now += 3 * DAY;
  assert.equal(s.lists.dueNow(s.clock.now), undefined);
});

test("through the app: a due to-do reaches him as a reminder, and he can put it off there", async () => {
  const { app } = testApp({});
  const out: string[] = [], now = Date.now();
  app.lists.add("to-do", ["call the bank"], "today", { on: { day: new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format(new Date(now - 2 * DAY)) } });
  app.lists.items("to-do")[0]!.added = new Date(now - 5 * DAY).toISOString();
  app.dueTodos!();
  await runDueJobs(app, app.schedule, { signal: new AbortController().signal, deliver: async (_j, text) => void out.push(text) });
  assert.match(out[0]!, /“call the bank” was due/);
  app.dueTodos!();
  assert.equal(app.schedule.list().length, 0, "said once");
  app.close();
});
