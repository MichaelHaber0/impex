// S-09: for every store moved onto src/shared/json-store.ts, a file cut off mid-write (a power cut without a flush, a
// sync tool, a crash in an older IMPEX) brings back the state before the last save, instead of an empty store whose
// next save erases everything. Each of these failed before S-09 (the store started empty, or never set the file aside).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStore } from "../../src/memory/store.ts";
import { createContactStore } from "../../src/memory/contacts.ts";
import { createInsightStore } from "../../src/memory/insights.ts";
import { createLists } from "../../src/memory/lists.ts";
import { createSkillStore } from "../../src/memory/skills.ts";
import { createProposalStore } from "../../src/memory/proposals.ts";
import { createSessionStore } from "../../src/memory/sessions.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createMuteStore } from "../../src/notify/mutes.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { createDirectiveStore } from "../../src/directives/store.ts";
import { createGoAheadStore } from "../../src/playbooks/standing.ts";

const T0 = Date.parse("2026-12-04T12:00:00Z");
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-recovery-"));
const quiet = (told: string[]) => (d: string) => void told.push(d);
/** What a save cut off half way leaves: the first half of the new file. */
const cutInHalf = (f: string) => {
  const text = fs.readFileSync(f, "utf8");
  fs.writeFileSync(f, text.slice(0, Math.floor(text.length / 2)));
};
/** The file is whole again, and the damaged one was kept for inspection. */
const repaired = (f: string) => {
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(f, "utf8")), `${path.basename(f)} is whole again`);
  assert.ok(fs.readdirSync(path.dirname(f)).some((n) => n.startsWith(`${path.basename(f)}.corrupt-`)), `${path.basename(f)}: the damaged file is kept aside`);
};

test("S-09 memory: notes cut off mid-write come back from the last good copy", () => {
  const f = path.join(dir(), "memory.json");
  const s = createMemoryStore(f, () => T0);
  s.add("Michael's office is in Boston", "fact");
  s.add("Michael prefers short emails", "preference");
  cutInHalf(f);
  const told: string[] = [];
  const back = createMemoryStore(f, () => T0, quiet(told));
  assert.deepEqual(back.list().map((m) => m.text), ["Michael's office is in Boston"]);
  repaired(f);
  assert.match(told[0] ?? "", /restored from the last good copy/);
});

test("S-09 contacts: a cut-off contacts file comes back", () => {
  const f = path.join(dir(), "contacts.json");
  const s = createContactStore(f, () => T0);
  s.upsert({ name: "Ada Example", kind: "person" });
  s.upsert({ name: "Acme Example", kind: "company" });
  cutInHalf(f);
  const back = createContactStore(f, () => T0, quiet([]));
  assert.deepEqual(back.list().map((c) => c.name), ["Ada Example"]);
  repaired(f);
});

test("S-09 lessons: a cut-off insights file comes back", () => {
  const f = path.join(dir(), "insights.json");
  const s = createInsightStore(f, () => T0, { seed: false });
  s.add({ when: "booking a table", advice: "check the opening hours first", source: "michael" });
  s.add({ when: "sending an invoice", advice: "attach the PDF, not a link", source: "michael" });
  cutInHalf(f);
  const back = createInsightStore(f, () => T0, { seed: false, warn: quiet([]) });
  assert.deepEqual(back.list().map((i) => i.when), ["booking a table"]);
  repaired(f);
});

test("S-09 lists: a cut-off lists file comes back", () => {
  const f = path.join(dir(), "lists.json");
  const s = createLists(f);
  s.add("groceries", ["milk"]);
  s.add("groceries", ["eggs"]);
  cutInHalf(f);
  const back = createLists(f, quiet([]));
  assert.deepEqual(back.items("groceries").map((i) => i.text), ["milk"]);
  repaired(f);
});

test("S-09 skills: a cut-off skills file comes back", () => {
  const f = path.join(dir(), "skills.json");
  const s = createSkillStore(f, () => T0);
  s.save("weekly-report", "Write the weekly report", "1. Gather\n2. Write\n3. Send");
  s.save("book-travel", "Book a trip", "1. Dates\n2. Flights\n3. Hotel");
  cutInHalf(f);
  const back = createSkillStore(f, () => T0, quiet([]));
  assert.deepEqual(back.list().map((x) => x.name), ["weekly-report"]);
  repaired(f);
});

test("S-09 skill proposals: a cut-off proposals file comes back", () => {
  const f = path.join(dir(), "skill-proposals.json");
  const s = createProposalStore(f, () => T0);
  s.add({ name: "first-skill", description: "First", steps: "1. a\n2. b\n3. c" }, "a task");
  s.add({ name: "second-skill", description: "Second", steps: "1. a\n2. b\n3. c" }, "another task");
  cutInHalf(f);
  const back = createProposalStore(f, () => T0, quiet([]));
  assert.deepEqual(back.list().map((p) => p.name), ["first-skill"]);
  repaired(f);
});

test("S-09 conversations: cut-off conversation names come back", () => {
  const d = dir();
  const s = createSessionStore(d, () => T0);
  s.save({ id: "c1", messages: [{ role: "user", text: "hello" }] });
  assert.ok(s.rename("c1", "Holiday plans"));
  assert.ok(s.rename("c1", "Holiday plans 2027"));
  const f = path.join(d, "_threads.json");
  cutInHalf(f);
  const back = createSessionStore(d, () => T0, quiet([]));
  assert.equal(back.list(10)[0]?.title, "Holiday plans");
  repaired(f);
});

test("S-09 inbox: a cut-off inbox comes back", () => {
  const f = path.join(dir(), "inbox.json");
  const s = createInbox(f, () => T0);
  s.add({ kind: "message", text: "Your report is ready" });
  s.add({ kind: "result", text: "The backup finished" });
  cutInHalf(f);
  const back = createInbox(f, () => T0, quiet([]));
  assert.deepEqual(back.after(0).map((i) => i.text), ["Your report is ready"]);
  repaired(f);
});

test("S-09 schedule: cut-off reminders come back instead of being set aside with nothing in their place", () => {
  const f = path.join(dir(), "schedule.json");
  const s = createSchedule(f, () => T0);
  s.add({ objective: "Call the dentist", at: T0 + 3_600_000, repeat: "none" });
  s.add({ objective: "Pay the rent", at: T0 + 7_200_000, repeat: "none" });
  cutInHalf(f);
  const told: string[] = [];
  const back = createSchedule(f, () => T0, quiet(told));
  assert.deepEqual(back.list().map((j) => j.objective), ["Call the dentist"]);
  repaired(f);
  assert.match(told[0] ?? "", /reminders were restored from the last good copy/);
});

test("S-09 mutes: cut-off mutes come back (read every time: the running store sees them at once)", () => {
  const dataDir = dir();
  const s = createMuteStore({ dataDir, now: () => T0, warn: quiet([]) });
  s.add("venmo", "stop reminding me about venmo");
  s.add("paypal", "stop telling me about paypal");
  const f = path.join(dataDir, "alert-mutes.json");
  cutInHalf(f);
  assert.deepEqual(s.active().map((m) => m.term), ["venmo"]);
  repaired(f);
});

test("S-09 standing rules: cut-off rules come back, so the next rule saved does not erase them", () => {
  const dataDir = dir();
  const s = createDirectiveStore({ dataDir, now: () => T0, host: "pc", warn: quiet([]) });
  s.add({ said: "don't bulk email for Saunders until I say so", actions: ["bulk_email"], business: "saunders" });
  s.add({ said: "never spend money without asking", actions: ["spending"] });
  const f = path.join(dataDir, "directives.json");
  cutInHalf(f);
  assert.deepEqual(s.active().map((d) => d.said), ["don't bulk email for Saunders until I say so"]);
  repaired(f);
  s.add({ said: "don't delete anything", actions: ["deleting"] });
  assert.deepEqual(s.active().map((d) => d.n), [1, 2], "the restored rule is still there after the next save");
});

test("S-09 standing go-aheads: cut-off go-aheads come back", () => {
  const dataDir = dir();
  const s = createGoAheadStore({ dataDir, now: () => T0, warn: quiet([]) });
  s.add({ playbook: "chase-invoices", actions: ["email"], said: "from now on send the invoice reminders automatically", perDay: 5 });
  s.add({ playbook: "customer-inbox", actions: ["email"], said: "from now on answer the customer emails automatically", perDay: 10 });
  const f = path.join(dataDir, "playbook-go-aheads.json");
  cutInHalf(f);
  assert.deepEqual(s.active().map((g) => g.playbook), ["chase-invoices"]);
  repaired(f);
});

// A file that is there but could not be read this time (on Windows: held by a sync client or a scan; here: a folder in
// its place) is not damage. It is never moved aside, a change never saves over it, and a rule never lapses because of it.

test("S-09 standing rules: while the file cannot be read, the rules last read still hold and a new rule is not saved over them", () => {
  const dataDir = dir();
  const s = createDirectiveStore({ dataDir, now: () => T0, host: "pc", warn: quiet([]) });
  s.add({ said: "don't post anything", actions: ["posting"] });
  const f = path.join(dataDir, "directives.json");
  const good = fs.readFileSync(f, "utf8");
  fs.rmSync(f);
  fs.mkdirSync(f); // unreadable now
  assert.ok(s.check({ tool: "post_tweet", input: { text: "hi" }, risk: "consequential" }), "the rule still holds the post back");
  assert.throws(() => s.add({ said: "don't delete anything", actions: ["deleting"] }), /could not be read/);
  fs.rmdirSync(f);
  fs.writeFileSync(f, good);
  assert.deepEqual(s.active().map((d) => d.said), ["don't post anything"]);
});

test("S-09 go-aheads: while today's counts cannot be read, nothing more is sent past the hold and the counts are not reset", () => {
  const dataDir = dir();
  const s = createGoAheadStore({ dataDir, now: () => T0, warn: quiet([]) });
  s.add({ playbook: "chase-invoices", actions: ["email"], said: "from now on send the invoice reminders automatically", perDay: 2 });
  s.use("chase-invoices", ["email"]);
  const f = path.join(dataDir, "playbook-go-ahead-counts.json");
  const counted = fs.readFileSync(f, "utf8");
  fs.rmSync(f);
  fs.mkdirSync(f);
  assert.equal(s.room("chase-invoices", ["email"]), undefined, "no room when the counts cannot be read");
  s.use("chase-invoices", ["email"]); // a send that already ran is not counted over counts it could not read
  fs.rmdirSync(f);
  fs.writeFileSync(f, counted);
  assert.ok(s.room("chase-invoices", ["email"]), "one of two used: room again once the counts read");
});

test("S-09 memory: a notes file that cannot be read is left where it is (it was moved aside as damaged, and memory started empty)", () => {
  const f = path.join(dir(), "memory.json");
  fs.mkdirSync(f);
  assert.throws(() => createMemoryStore(f, () => T0, quiet([])), /could not be read/);
  assert.ok(fs.statSync(f).isDirectory());
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ["memory.json"]);
});

test("S-09 schedule: a schedule file that cannot be read this time keeps the jobs in memory and is left where it is (audit B-25)", () => {
  const f = path.join(dir(), "schedule.json");
  const told: string[] = [];
  const s = createSchedule(f, () => T0, quiet(told));
  s.add({ objective: "Call the dentist", at: T0 + 3_600_000, repeat: "none" });
  fs.rmSync(f);
  fs.mkdirSync(f);
  assert.deepEqual(s.list().map((j) => j.objective), ["Call the dentist"]);
  assert.match(told[0] ?? "", /could not be read this time .*using what is in memory/);
  assert.ok(fs.statSync(f).isDirectory());
});
