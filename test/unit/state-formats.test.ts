// S-09: moving the stores onto src/shared/json-store.ts must not change a byte of their files (the memory sync, the
// server and older copies of IMPEX read them). Each file is compared whole with the text the store has always written.
// These pass on the code before S-09 as well: that is the point.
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
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-formats-"));
const text = (f: string) => fs.readFileSync(f, "utf8");
const owner = (f: string) => process.platform === "win32" || (fs.statSync(f).mode & 0o777) === 0o600;

test("S-09 formats: memory.json (with a deletion), contacts.json, insights.json", () => {
  const d = dir();
  const memory = createMemoryStore(path.join(d, "memory.json"), () => T0);
  const kept = memory.add("Michael prefers short emails", "preference").item;
  const gone = memory.add("Remove me", "fact").item;
  memory.remove(gone.id);
  assert.equal(text(path.join(d, "memory.json")), JSON.stringify({ version: 1, items: [kept], deletedIds: [gone.id] }, null, 2));

  const contacts = createContactStore(path.join(d, "contacts.json"), () => T0);
  const ada = contacts.upsert({ name: "Ada Example", kind: "person", emails: ["ada@example.com"] }).contact;
  assert.equal(text(path.join(d, "contacts.json")), JSON.stringify({ contacts: [ada] }, null, 1));

  const insights = createInsightStore(path.join(d, "insights.json"), () => T0, { seed: false });
  const lesson = insights.add({ when: "booking a table", advice: "check the opening hours first", source: "michael" }).insight;
  assert.equal(text(path.join(d, "insights.json")), JSON.stringify({ version: 1, seeded: 0, insights: [lesson] }, null, 2));
});

test("S-09 formats: lists.json, skills.json, skill-proposals.json", () => {
  const d = dir();
  const lists = createLists(path.join(d, "lists.json"));
  lists.add("groceries", ["milk"]);
  assert.equal(text(path.join(d, "lists.json")), JSON.stringify({ groceries: lists.items("groceries") }, null, 2));

  const skills = createSkillStore(path.join(d, "skills.json"), () => T0);
  const skill = skills.save("weekly-report", "Write the weekly report", "1. Gather\n2. Write\n3. Send").skill;
  assert.equal(text(path.join(d, "skills.json")), JSON.stringify({ version: 1, skills: [skill] }, null, 2));

  const proposals = createProposalStore(path.join(d, "skill-proposals.json"), () => T0);
  const p = proposals.add({ name: "first-skill", description: "First", steps: "1. a\n2. b\n3. c" }, "a task")!;
  assert.equal(text(path.join(d, "skill-proposals.json")), JSON.stringify({ version: 1, proposals: [p] }, null, 2));
});

test("S-09 formats: a conversation file and _threads.json", () => {
  const d = dir();
  const sessions = createSessionStore(d, () => T0);
  const messages = [{ role: "user" as const, text: "hello there" }];
  sessions.save({ id: "c1", messages });
  assert.equal(text(path.join(d, "c1.json")), JSON.stringify({ id: "c1", title: "hello there", updatedAt: new Date(T0).toISOString(), messages }));
  sessions.rename("c1", "Holiday plans");
  sessions.archive("c1", true);
  assert.equal(text(path.join(d, "_threads.json")), JSON.stringify({ c1: { title: "Holiday plans", archived: true } }));
});

test("S-09 formats: inbox.json and schedule.json", () => {
  const d = dir();
  const inbox = createInbox(path.join(d, "inbox.json"), () => T0);
  const item = inbox.add({ kind: "message", text: "Your report is ready", title: "Report" });
  assert.equal(text(path.join(d, "inbox.json")), JSON.stringify({ last: 1, items: [item] }));

  const schedule = createSchedule(path.join(d, "schedule.json"), () => T0);
  const job = schedule.add({ id: "j_fixed1", objective: "Call the dentist", at: T0 + 3_600_000, repeat: "daily" });
  assert.equal(text(path.join(d, "schedule.json")), JSON.stringify({ jobs: [job] }, null, 2));
});

test("S-09 formats: alert-mutes.json, directives.json (unknown fields kept), directives-held.json, the go-ahead files", () => {
  const d = dir();
  const mutes = createMuteStore({ dataDir: d, now: () => T0 });
  const venmo = mutes.add("venmo", "stop reminding me about venmo");
  assert.equal(text(path.join(d, "alert-mutes.json")), JSON.stringify({ mutes: [venmo] }, null, 2));

  // A field written by another version of IMPEX stays, in its place.
  fs.writeFileSync(path.join(d, "directives.json"), JSON.stringify({ note: "kept", directives: [] }));
  const rules = createDirectiveStore({ dataDir: d, now: () => T0, host: "pc" });
  const rule = rules.add({ said: "don't post anything", actions: ["posting"] });
  assert.equal(text(path.join(d, "directives.json")), JSON.stringify({ note: "kept", directives: [rule] }, null, 2));
  assert.ok(owner(path.join(d, "directives.json")), "owner-only, as before");
  assert.ok(rules.check({ tool: "post_tweet", input: { text: "hi" }, risk: "consequential" }));
  const t = new Date(T0).toISOString();
  assert.equal(text(path.join(d, "directives-held.json")), JSON.stringify({ [rule.id]: { first: t, count: 1, last: t, what: "post_tweet" } }, null, 2));

  const goAheads = createGoAheadStore({ dataDir: d, now: () => T0 });
  const g = goAheads.add({ playbook: "chase-invoices", actions: ["email"], said: "from now on send the invoice reminders automatically", perDay: 5 });
  assert.equal(text(path.join(d, "playbook-go-aheads.json")), JSON.stringify({ goAheads: [g] }, null, 2));
  assert.ok(owner(path.join(d, "playbook-go-aheads.json")));
  goAheads.use("chase-invoices", ["email"]);
  const day = new Date(T0);
  const local = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  assert.equal(text(path.join(d, "playbook-go-ahead-counts.json")), JSON.stringify({ day: local, used: { [g.id]: 1 } }, null, 2));
});
