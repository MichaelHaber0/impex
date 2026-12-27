// What Grok's testing of 2026-12-24 to 12-26 found in reminders and lists (E-2217..E-2223): a small model fills in one field too many or too
// few, the tool took it as it came, and Michael was told something else. The tools read his own words, or refuse with what to do instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recordAccount } from "../../src/brain/evidence.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { createLists, listTools } from "../../src/memory/lists.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { localWhen } from "../../src/scheduler/time.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import { clockMissed } from "../../src/shared/clock-words.ts";

const NY = "America/New_York";
const before = process.env.IMPEX_TIMEZONE;
process.env.IMPEX_TIMEZONE = NY;
test.after(() => { if (before === undefined) delete process.env.IMPEX_TIMEZONE; else process.env.IMPEX_TIMEZONE = before; });
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-kept-"));
const NOW = Date.parse("2026-12-26T21:07:26Z"); // Saturday, 4:07 PM in New York

function clock(start = NOW) {
  const at = { now: start }, schedule = createSchedule(path.join(dir(), "schedule.json"), () => at.now);
  const tool = scheduleTools(schedule).find((t) => t.name === "schedule_task")!;
  const call = (input: Record<string, unknown>, said?: string) => {
    const go = () => tool.run(input, { signal: new AbortController().signal, now: () => at.now } as never) as Promise<string>;
    return said === undefined ? go() : runWithOrigin({ said: [said] }, go);
  };
  return { at, schedule, call, next: () => schedule.list().map((j) => localWhen(Date.parse(j.nextRunAt), NY)) };
}
function lists() {
  const store = createLists(path.join(dir(), "lists.json")), tools = listTools(store);
  const call = (name: string, input: Record<string, unknown>, said = "") => runWithOrigin({ said: [said] }, () => tools.find((t) => t.name === name)!.run(input, {} as never) as Promise<string>);
  return { store, call };
}

test("E-2217: \"delete bread from my list\" deletes it, also when the model only ticks it off", async () => {
  for (const said of ["Delete bread from my shopping list.", "please remove the bread from my list", "take bread off my shopping list", "I got the milk, and remove bread"]) {
    const l = lists();
    l.store.add("shopping", ["milk", "eggs", "bread"]);
    assert.equal(await l.call("list_done", { list: "shopping", item: "bread" }, said), "Removed: bread.", said);
    assert.deepEqual(l.store.items("shopping").map((i) => i.text), ["milk", "eggs"], said);
  }
  for (const said of ["got the bread", "tick bread off my list", "cross bread off", "check bread off and remove milk", "I bought bread"]) {
    const l = lists();
    l.store.add("shopping", ["milk", "eggs", "bread"]);
    assert.match(await l.call("list_done", { list: "shopping", item: "bread" }, said), /^Done: bread\. It is ticked off and still on the list/, said);
    assert.equal(l.store.items("shopping").length, 3, said);
  }
  const step = (output: string) => ({ tool: "list_done", input: { list: "shopping", item: "bread" }, output, ok: true, risk: "reversible" }) as never;
  assert.match(recordAccount([step("Done: bread. It is ticked off and still on the list; remove: true deletes it.")])[0]!, /ticked off, still on the list\): done$/);
  assert.match(recordAccount([step("Removed: bread.")])[0]!, /removed from the list\): done$/);
});

test("E-2218: a list tool without a list takes the one he names or the only one, and never guesses", async () => {
  const l = lists();
  l.store.add("to-do", ["call the bank", "buy stamps"]);
  l.store.add("groceries", ["milk"]);
  await assert.rejects(l.call("list_clear", { everything: true }, "Clear my list."), /Say which list\. There is: to-do, groceries/);
  assert.match(await l.call("list_clear", {}, "Clear my to-do list."), /^Removed 0 ticked-off item\(s\)\. 2 not ticked off are still on the list; everything: true/);
  assert.equal(await l.call("list_clear", { everything: true }, "Clear my todo list"), "Deleted the to-do list with 2 item(s).");
  assert.deepEqual(l.store.names(), ["groceries"]);
  assert.match(await l.call("list_done", { item: "milk" }, "got the milk"), /^Done: milk/);
  assert.equal(await l.call("list_clear", { everything: true }, "empty my list"), "Deleted the groceries list with 1 item(s).");
  await assert.rejects(l.call("list_clear", {}, "clear my list"), /no lists yet, so nothing was changed/);
});

test("E-2218: a list he names that is not there, or one he wants kept, is never the one that is deleted", async () => {
  for (const said of ["Delete my movie list", "Clear the packing list please", "delete the list called Books", "Clear my list of movies", "clear my to-do list"]) {
    const l = lists();
    l.store.add("groceries", ["milk", "eggs"]);
    await assert.rejects(l.call("list_clear", { everything: true }, said), /Say which list\. There is: groceries/, said);
    assert.equal(l.store.items("groceries").length, 2, said);
  }
  for (const said of ["Keep groceries, clear the other list", "Clear my list but keep the groceries", "Clear everything except groceries", "Don't touch my groceries, delete the other"]) {
    const l = lists();
    l.store.add("groceries", ["milk"]);
    l.store.add("to-do", ["call the bank"]);
    await assert.rejects(l.call("list_clear", { everything: true }, said), /Say which list/, said);
  }
  const only = lists();
  only.store.add("groceries", ["milk", "eggs"]);
  await assert.rejects(only.call("list_clear", { everything: true }, "Delete everything on my calendar for tomorrow"), /Say which list/);
  assert.match(await only.call("list_done", { item: "milk" }, "I got the milk, keep the eggs"), /^Done: milk/, "one list, and an item he spares is on it");
  for (const said of ["Clear my list", "delete the whole list", "empty the list", "Delete my grocery list"]) {
    const l = lists();
    l.store.add("groceries", ["milk"]);
    assert.equal(await l.call("list_clear", { everything: true }, said), "Deleted the groceries list with 1 item(s).", said);
  }
});

test("E-2219: a reminder at a time never becomes a watch of a page", async () => {
  const c = clock(), said = "Remind me to call mom tomorrow at 10am", trigger = { kind: "web", url: "https://example.com" };
  for (const time of [{ at: "2026-12-27T10:00:00-05:00" }, { in_seconds: 86_400 }, { cron: "0 10 * * *" }]) await assert.rejects(c.call({ message: "Call mom", trigger, ...time }, said), /again without trigger/);
  await assert.rejects(c.call({ message: "Call mom", trigger }, said), /placeholder/);
  await assert.rejects(c.call({ objective: "Tell Michael when it changes", trigger: { kind: "web", url: "https://www.example.org/page" } }), /placeholder/);
  assert.deepEqual(c.schedule.list(), []);
  assert.match(await c.call({ objective: "Tell him", trigger }, "tell me when example.com changes"), /^Set up/);
  assert.match(await c.call({ objective: "Tell him", trigger: { kind: "web", url: "https://shop.acme.test/lamp" } }, "tell me when the lamp page changes"), /^Set up/);
});

test("E-2220: \"tomorrow at 8am\" is not stored as this time tomorrow", async () => {
  const c = clock(), said = "Remind me tomorrow at 8am to take out the recycling.", message = "Take out the recycling";
  await assert.rejects(c.call({ message, in_seconds: 86_400 }, said), /he named a clock time, and in_seconds 86400 would run at Sun, Dec 27, 4:07.PM EST\. Call again with at and without in_seconds: 2026-12-27T08:00:00-05:00 if that clock time is the one for this; 2026-12-27T16:07:26-05:00 if it is something else/);
  await assert.rejects(c.call({ objective: "Remind Michael tomorrow at 8am to take out the recycling", message, in_seconds: 86_400 }), /named a clock time/);
  assert.deepEqual(c.schedule.list(), []);
  await c.call({ message, at: "2026-12-27T08:00:00-05:00" }, said);
  assert.deepEqual(c.next(), ["Sun, Dec 27, 8:00 AM EST"]);
  // A delay that lands on the time he named, one he asked for as a delay, and a clock time that is another thing's.
  for (const [s, in_seconds] of [["remind me at 8pm to stretch", 14_040], ["remind me in 2 hours about my 5pm call", 7_200], ["Remind me about the dentist at 3 tomorrow", 60_000], ["remind me an hour before my 9am flight", 57_000], ["remind me in a minute to stretch", 60]] as const)
    assert.match(await c.call({ message: `m ${s}`, in_seconds }, s), /^Scheduled/, s);
  assert.deepEqual(clockMissed("wake me at 7", Date.parse("2026-12-27T21:00:00Z"), NY), [420, 1_140]);
  assert.equal(clockMissed("wake me at 7", Date.parse("2026-12-27T12:02:00Z"), NY), undefined);
  // The clock of another place, a number that is no time, an hour in words, two orders in one (the review of PR 348).
  const run = (h: number, m = 0, day = 27) => Date.parse(`2026-12-${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-05:00`);
  for (const [s, when] of [["Remind me at 9 am Pacific tomorrow to call LA", run(12)], ["remind me at 9am PT tomorrow", run(12)], ["wake me at 6 thirty", run(6, 30)], ["wake me at quarter to 7", run(6, 45)], ["remind me at ten to 9 tonight", run(20, 50, 26)], ["remind me at 10 past 8 tonight", run(20, 10, 26)], ["remind me at 5 to 7 tomorrow", run(6, 55)], ["remind me at half past eight tonight", run(20, 30, 26)],
    ["Remind me tomorrow to meet Dan at 12 Main Street", run(9)], ["remind me tomorrow to stop at 7-Eleven", run(9)], ["Remind me tomorrow to eat at 5 Guys", run(12)], ["remind me tomorrow to refinance at 4 percent", run(9)], ["remind me Monday to look at 3 apartments", run(9, 0, 28)], ["Remind me tomorrow to pick up Ana at 3rd and Main", run(9)],
    ["wake me at 7 and remind me tomorrow afternoon to call mom", run(14)], ["remind me tonight to set the alarm for 6", run(21, 0, 26)], ["remind me around 6ish", run(18, 10, 26)], ["remind me at 8 tonight or so", run(20, 15, 26)]] as const) assert.equal(clockMissed(s, when, NY), undefined, s);
  for (const s of ["Monday 9am: remind me to call the bank", "8am tomorrow, trash reminder", "Tomorrow at eight in the morning remind me to call", "remind me at half past eight tomorrow morning", "I need to be reminded tomorrow at 8 to take the trash out", "Remind me tomorrow at 8am to spend 10 minutes on Spanish", "Reminder: trash, tomorrow 8am", "remind me at 9 tomorrow about this"]) assert.ok(clockMissed(s, run(16, 7), NY), s);
  // The record that leads a small model's reply says when it really comes.
  const line = recordAccount([{ tool: "schedule_task", input: { message }, output: "Scheduled [j_1] once at Sun, Dec 27, 4:07 PM EST (2026-12-27T16:07:26-05:00, in 1 d 0 h): I will send \"x\"", ok: true, risk: "reversible" } as never])[0]!;
  assert.match(line, /\(once at Sun, Dec 27, 4:07 PM EST\): done$/);
});

test("E-2221: a pattern says when the first run is, whatever delay stands beside it", async () => {
  for (const [input, first] of [
    [{ in_seconds: 7_200, cron: "0 8 * * 1", repeat: "weekly" }, "Mon, Dec 28, 8:00 AM EST"], [{ in_seconds: 600, cron: "0 9 * * *" }, "Sun, Dec 27, 9:00 AM EST"], [{ cron: "0 8 * * 1" }, "Mon, Dec 28, 8:00 AM EST"],
    [{ at: "2027-01-05T08:00:00-05:00", cron: "0 8 * * 1" }, "Mon, Jan 11, 8:00 AM EST"], [{ at: "2027-01-04T08:00:00-05:00", cron: "0 8 * * 1" }, "Mon, Jan 4, 8:00 AM EST"], [{ at: "2026-12-01T08:00:00-05:00", cron: "0 8 * * 1" }, "Mon, Dec 28, 8:00 AM EST"],
  ] as const) {
    const c = clock();
    await c.call({ message: "Take out the recycling", ...input }, "Remind me every Monday at 8 am to take out the recycling.");
    assert.deepEqual(c.next(), [first], JSON.stringify(input));
  }
});

test("E-2222: reminders that differ in a number, a letter or a short name are two; the same one again is one", async () => {
  const at = "2026-12-27T08:00:00-05:00";
  for (const [a, b] of [["take pill 1", "take pill 2"], ["call room 3", "call room 5"], ["meeting at gate B", "meeting at gate C"], ["pick up order #12", "pick up order #15"], ["call Al back", "call Jo back"]] as const) {
    const c = clock();
    await c.call({ message: a, at });
    assert.match(await c.call({ message: b, at }), /^Scheduled/, b);
    assert.match(await c.call({ message: `${a.toUpperCase()}!`, at: "2026-12-27T08:02:00-05:00" }), /^Already scheduled/, a);
    assert.equal(c.schedule.list().length, 2, a);
  }
  const c = clock();
  await c.call({ message: "Call mom at 8am", at });
  assert.match(await c.call({ message: "Call mom", at }), /^Already scheduled|^Scheduled/);
});

test("E-2223: a daily or weekly time that the spring change skips comes back to itself", () => {
  const run = (first: string, repeat: "daily" | "weekly", days: number, at = { now: Date.parse(first) - 60_000 }) => {
    const s = createSchedule(path.join(dir(), "s.json"), () => at.now), job = s.add({ objective: "medicine", at: Date.parse(first), repeat }), out: string[] = [];
    for (let i = 0; i < days; i++) { const next = s.list()[0]!.nextRunAt; at.now = Date.parse(next) + 1_000; s.complete(job.id, next); out.push(localWhen(Date.parse(s.list()[0]!.nextRunAt), NY)); }
    return { out, s, at, job };
  };
  assert.deepEqual(run("2027-03-13T02:30:00-05:00", "daily", 3).out, ["Sun, Mar 14, 3:30 AM EDT", "Mon, Mar 15, 2:30 AM EDT", "Tue, Mar 16, 2:30 AM EDT"]);
  assert.deepEqual(run("2027-03-07T02:00:00-05:00", "weekly", 2).out, ["Sun, Mar 14, 3:00 AM EDT", "Sun, Mar 21, 2:00 AM EDT"]);
  assert.deepEqual(run("2027-03-12T02:59:00-05:00", "daily", 3).out, ["Sat, Mar 13, 2:59 AM EST", "Sun, Mar 14, 3:59 AM EDT", "Mon, Mar 15, 2:59 AM EDT"]);
  assert.deepEqual(run("2027-03-13T07:00:00-05:00", "daily", 2).out, ["Sun, Mar 14, 7:00 AM EDT", "Mon, Mar 15, 7:00 AM EDT"]);
  assert.deepEqual(run("2027-11-06T01:30:00-04:00", "daily", 2).out, ["Sun, Nov 7, 1:30 AM EDT", "Mon, Nov 8, 1:30 AM EST"]);
  // Off over the change and some days more: the next run is at his time, from the shifted run as from the one before it.
  for (const done of [0, 1]) {
    const r = run("2027-03-13T02:30:00-05:00", "daily", done);
    r.at.now = Date.parse("2027-03-18T15:00:00Z");
    r.s.complete(r.job.id);
    assert.equal(localWhen(Date.parse(r.s.list()[0]!.nextRunAt), NY), "Fri, Mar 19, 2:30 AM EDT");
    assert.equal("meant" in r.s.list()[0]!, false);
  }
});
