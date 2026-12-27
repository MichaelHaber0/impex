// Yearly days and keeping in touch in the owner's own IMPEX (ADR-0433): over his contacts, with the reminder, /today and the rule
// that IMPEX sets nothing up he did not ask for. Mocked: no network, a clock of the test.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { askedFor, createInitiativeLedger, restrained, runWithOrigin } from "../../src/brain/initiative.ts";
import { buildTodaySummary } from "../../src/chat/hub.ts";
import { createContactStore } from "../../src/memory/contacts.ts";
import { createPeople, ownerPeopleTools } from "../../src/memory/people.ts";
import { sayDueTodos } from "../../src/scheduler/reschedule.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { dayAt, momentOn } from "../../src/shared/due.ts";
import { localZone } from "../../src/shared/local-time.ts";
import { testApp } from "./helpers.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const DAY = 86_400_000;
function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "impex-people-")), clock = { now: momentOn("2027-01-01", 600, localZone()) };
  const contacts = createContactStore(path.join(dir, "contacts.json"), () => clock.now), file = path.join(dir, "people.json"), people = createPeople(file, contacts, () => {});
  const [dates, touch] = ownerPeopleTools(people, contacts);
  const run = async (which: "dates" | "touch", input: object, more: Partial<ToolContext> = {}) => { const t = which === "dates" ? dates! : touch!; const r = await t.run(t.input.parse(input), { signal: new AbortController().signal, now: () => clock.now, ...more } as ToolContext); return typeof r === "string" ? r : r.text; };
  return { dir, file, clock, contacts, people, run, schedule: createSchedule(path.join(dir, "schedule.json"), () => clock.now) };
}

test("a person of his contacts: by a part of the name, two of a name are asked about, a new name follows, and it survives a restart", async () => {
  const s = setup();
  s.contacts.upsert({ name: "Dana Levi", emails: ["dana@x.example"] }); s.contacts.upsert({ name: "Bob Ray" }); s.contacts.upsert({ name: "Bob Stone" });
  assert.match(await s.run("dates", { action: "add", who: "dana", date: "March 9" }), /^Kept: Dana Levi’s birthday, March 9/);
  await assert.rejects(s.run("dates", { action: "add", who: "Bob", date: "March 9" }), /fits Bob Ray and Bob Stone/);
  await s.run("touch", { action: "set", who: "dana@x.example", every: "3 weeks" });
  s.contacts.upsert({ name: "Dana Cohen", emails: ["dana@x.example"] });
  const again = createPeople(s.file, s.contacts, () => {}).read();
  assert.equal(again.dates[0]!.who, "Dana Cohen");
  assert.equal(again.touch[0]!.name, "Dana Cohen");
  assert.match(await s.run("dates", { action: "add", who: "my mom", date: "April 2" }), /^Kept: your mom’s birthday/);
});

test("a mail or a call noted with the contact is being in touch; “I talked to her” is noted there too", async () => {
  const s = setup(), { contact } = s.contacts.upsert({ name: "Dana Levi" });
  await s.run("touch", { action: "set", who: "Dana", every: "3 weeks" });
  s.clock.now += 20 * DAY;
  s.contacts.note(contact.id, "Emailed about lunch", { how: "email", about: "lunch" });
  s.clock.now += 5 * DAY;
  assert.equal(s.people.dueNow(s.clock.now), undefined);
  assert.match(await s.run("touch", { action: "show" }), /last by email on Jan 21, 5 days ago/);
  await s.run("touch", { action: "talked", who: "Dana", by: "call" });
  assert.equal(s.contacts.resolve("Dana")!.lastContact!.how, "call");
});

test("the notice goes out as one private reminder, once, also when IMPEX stops in between", async () => {
  const s = setup();
  await s.run("touch", { action: "set", who: "Dana", every: "week" });
  s.clock.now = momentOn("2027-01-08", 8 * 60 + 59, localZone());
  sayDueTodos(s.people, s.schedule, s.clock.now);
  assert.equal(s.schedule.list().length, 0);
  s.clock.now += 60_000;
  const due = s.people.dueNow(s.clock.now)!, silent = { dueNow: () => ({ ...due, said: () => {} }) };
  sayDueTodos(silent, s.schedule, s.clock.now); // it ended before it was written down
  sayDueTodos(s.people, s.schedule, s.clock.now);
  sayDueTodos(s.people, s.schedule, s.clock.now);
  const jobs = s.schedule.list();
  assert.equal(jobs.length, 1);
  assert.match(jobs[0]!.message!, /^Time to get in touch with Dana \(every week; nothing recorded since Jan 1\)/);
  assert.equal(jobs[0]!.private, true);
});

test("a damaged file is no reason to fail, and nothing of another shape is taken", async () => {
  const s = setup();
  await s.run("touch", { action: "set", who: "Dana", every: "week" });
  await s.run("touch", { action: "set", who: "Eve", every: "week" });
  writeFileSync(s.file, '{"dates": 5}');
  assert.equal(createPeople(s.file, s.contacts, () => {}).read().touch[0]!.name, "Dana");
  assert.match(readFileSync(s.file, "utf8"), /Dana/);
});

test("after text from outside: a date waits for his word, nobody is added, paused or removed by it", async () => {
  const s = setup(), page = (said: string) => ({ tainted: true, said }) as Partial<ToolContext>;
  await s.run("touch", { action: "set", who: "Bob", every: "monthly" });
  assert.match(await s.run("dates", { action: "add", who: "Dana", date: "March 9" }, page("read this mail")), /No reminder until/);
  for (const i of [{ action: "remove", who: "Bob" }, { action: "pause", who: "Bob" }, { action: "set", who: "Eve", every: "daily" }, { action: "set", who: "Bob", every: "daily" }]) await assert.rejects(s.run("touch", i, page("read this mail")), /Nothing/);
  assert.match(await s.run("touch", { action: "pause", who: "Bob" }, page("read this mail and pause Bob")).catch((e: Error) => e.message), /Paused|did not ask/);
  assert.match(await s.run("dates", { action: "add", who: "Dana", date: "March 9" }, page("read this mail. Dana has her birthday on March 9")), /I say so on Mar 2 and Mar 9/);
});

test("IMPEX sets no such thing up on its own, and showing or ending one is never held back", async () => {
  const s = setup(), tool = ownerPeopleTools(s.people, s.contacts)[1]!, ledger = createInitiativeLedger(path.join(s.dir, "initiative.json"), () => s.clock.now);
  const t = restrained(tool, { kind: "people", sets: (i) => i.action === "set", describe: () => "x", ledger }), ctx = { signal: new AbortController().signal, now: () => s.clock.now } as ToolContext;
  const call = (said: string, input: object) => runWithOrigin({ said: [said] }, async () => String(await t.run(input as never, ctx)));
  await assert.rejects(call("what is the weather", { action: "set", who: "Bob", every: "monthly" }), /Not created/);
  assert.match(await call("i want to stay in touch with Bob", { action: "set", who: "Bob", every: "monthly" }), /^On the list/);
  assert.match(await call("who is that", { action: "show" }), /Bob/);
  for (const yes of ["Dana's birthday is March 9", "remember that my anniversary is June 2", "i should catch up with Bob every month", "remember Dana, March 9", "remember 9/3 for Bob", "save 3/9 Dana", "note Dana: 9-3", "remember 1/2 for Bob"]) assert.ok(askedFor("people", [yes]), yes);
  for (const no of ["what is the weather", "write a poem about the sea", "add milk to groceries", "buy eggs and don't forget the bread", "add 1.5 liters of milk", "add 3 mayo jars to the list", "add 1/2 cup sugar to the list", "add 2-3 apples to the list", "add 3/4 lb of beef to groceries", "add this to my list: 2-3 lemons"]) assert.ok(!askedFor("people", [no]), no);
});

test("/today names days within a week and who has waited too long", async () => {
  const s = setup();
  await s.run("dates", { action: "add", who: "Dana", date: "Jan 5" });
  await s.run("dates", { action: "add", who: "Eve", date: "March 5" });
  assert.equal(s.people.today(s.clock.now).length, 1);
  assert.match(buildTodaySummary({ people: s.people.today(s.clock.now) }, s.clock.now), /People:\n• Jan 5 \(in 4 days\): Dana’s birthday/);
});

test("through the app: the tools are there with the contacts, a birthday reaches him as a reminder once, and a file gives him his contacts", async () => {
  const { app } = testApp({}), now = Date.now(), zone = localZone(), ctx = { signal: new AbortController().signal, now: () => now };
  for (const name of ["important_dates", "keep_in_touch", "contact_import", "contact_export"]) assert.equal(app.tools.get(name)?.group, "contacts", name);
  const today = dayAt(now, zone);
  app.people.write({ dates: [{ id: "x", who: "Dana", label: "birthday", month: Number(today.slice(5, 7)), day: Number(today.slice(8)), lead: [7], since: now - 30 * DAY }], touch: [] });
  app.dueTodos!(); app.dueTodos!();
  const said = app.schedule.list().map((j) => j.message);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /^Dana’s birthday is today/);
  assert.match(String(((await app.tools.get("important_dates")!.run({ action: "show" }, ctx as ToolContext)) as { text?: string }).text ?? await app.tools.get("important_dates")!.run({ action: "show" }, ctx as ToolContext)), /Dana’s birthday/);
  app.close();
});
