// ADR-0255 (E-790..E-795): memory the owner can tell apart by what it is about, that says when it was last checked, and
// that is not trusted just because it is old. Before: ten kinds of knowledge were one list of three kinds, a note never
// said when anyone last confirmed it, and a project fact from last spring read exactly like one from yesterday.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStore } from "../../src/memory/store.ts";
import { MEMORY_TOPICS, STALE_AFTER_DAYS, isStale, topicOf } from "../../src/memory/topics.ts";
import { exportMemory } from "../../src/memory/export.ts";
import { memoryTools } from "../../src/memory/tools.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-13T12:00:00Z");
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-memtopic-")), "memory.json");
function store() {
  let t = T0;
  const s = createMemoryStore(tmpFile(), () => t);
  return { s, at: (ms: number) => { t = ms; } };
}
const ctx = (now: number) => ({ signal: new AbortController().signal, now: () => now, fetch: globalThis.fetch });

test("E-790: ten topics, each note sorted into one by plain rules; the model or the owner can say it outright", () => {
  assert.deepEqual([...MEMORY_TOPICS].sort(), ["business", "decision", "environment", "objective", "personal", "preference", "project", "mission", "responsibility", "workflow"].sort());
  const cases: Array<[string, "fact" | "preference" | "instruction", string]> = [
    ["Michael prefers short answers.", "preference", "preference"],
    ["Michael's wife is called Dana.", "fact", "personal"],
    ["The website project uses Next.js and deploys to Vercel.", "fact", "project"],
    ["Saunders Wholesale sells bamboo bedding to retailers.", "fact", "business"],
    ["Michael wants to reach $50k a month in wholesale revenue this year.", "fact", "objective"],
    ["Michael runs Node 24 on Windows 11 and a 1 GB Oracle server.", "fact", "environment"],
    ["Michael decided to use Brevo for email instead of Resend.", "fact", "decision"],
    ["Every Monday Michael reviews the lead report.", "fact", "responsibility"],
    ["When a customer asks for a quote, send the price list first.", "instruction", "workflow"],
    ["Michael lives in Boston.", "fact", "personal"],
  ];
  for (const [text, kind, want] of cases) assert.equal(topicOf(text, kind), want, text);
  assert.equal(topicOf("something with no clear subject at all", "fact"), "personal", "the safe default: never invented as a project or a decision");
});

test("E-790: add() stores the topic, and an explicit topic wins over the reading", () => {
  const m = store();
  const read = m.s.add("The website project uses Next.js.", "fact");
  assert.equal(read.item.topic, "project");
  const said = m.s.add("Acme is a customer.", "fact", { topic: "business" });
  assert.equal(said.item.topic, "business");
  assert.equal(m.s.list().find((x) => x.id === said.item.id)?.topic, "business");
});

test("E-791: a note nobody has confirmed for a long time is marked as possibly outdated, by topic; instructions never are", () => {
  const m = store();
  m.s.add("The website project uses Next.js.", "fact");
  m.s.add("Michael's wife is called Dana.", "fact");
  m.s.add("Always cite sources when researching.", "instruction");
  assert.doesNotMatch(m.s.relevantBlock("website", 10).split("\n").slice(1).join("\n"), /since|outdated|unconfirmed/i, "fresh notes read as before");

  m.at(T0 + (STALE_AFTER_DAYS.project! + 5) * DAY);
  const block = m.s.relevantBlock("website project", 10);
  assert.match(block, /website project uses Next\.js/);
  assert.match(block, /not confirmed since 2026-12-13, may be outdated/);
  const dana = block.split("\n").find((l) => l.includes("Dana"));
  assert.ok(dana && !/outdated/.test(dana), "a personal fact has no shelf life");
  const rule = block.split("\n").find((l) => l.includes("cite sources"));
  assert.ok(rule && !/outdated/.test(rule), "a standing instruction is never called stale");
  assert.match(m.s.promptBlock(10), /may be outdated/);
});

test("E-791: confirming, or the owner saying it again, starts the clock again", () => {
  const m = store();
  const a = m.s.add("The website project uses Next.js.", "fact", { source: "model" });
  const later = T0 + (STALE_AFTER_DAYS.project! + 10) * DAY;
  m.at(later);
  assert.equal(isStale(m.s.get(a.item.id)!, later), true);
  m.s.confirm(a.item.id);
  assert.equal(isStale(m.s.get(a.item.id)!, later), false);

  const b = m.s.add("Acme is a customer.", "fact", { source: "model", topic: "business" });
  const much = later + (STALE_AFTER_DAYS.business! + 10) * DAY;
  m.at(much);
  assert.equal(isStale(m.s.get(b.item.id)!, much), true);
  const again = m.s.add("Acme is a customer.", "fact", { source: "owner", confidence: "confirmed" });
  assert.equal(again.created, false);
  assert.equal(isStale(m.s.get(b.item.id)!, much), false, "said again by the owner = verified today");
  assert.equal(m.s.get(b.item.id)!.confirmedAt, new Date(much).toISOString());
});

test("E-792: a fact keeps its source, confidence, creation date and last verification date through export; a stale one says so", () => {
  const m = store();
  m.s.add("Acme is a customer.", "fact", { source: "model", confidence: "tentative", topic: "business" });
  m.at(T0 + 400 * DAY);
  const out = exportMemory(m.s, T0 + 400 * DAY);
  const note = out.notes[0]!;
  assert.equal(note.topic, "business");
  assert.equal(note.source, "model");
  assert.equal(note.confidence, "tentative");
  assert.equal(note.createdAt, new Date(T0).toISOString());
  assert.equal(note.verifiedAt, new Date(T0).toISOString(), "never confirmed: last verified when it was written");
  assert.equal(note.stale, true);
  assert.equal(note.assumption, true, "a tentative or model-written, never-confirmed note is an assumption, not a fact");
});

test("E-793: the remember tool takes a topic; recall can be narrowed to one topic and says how sure and how old each note is", async () => {
  const m = store();
  const [remember, recall] = memoryTools(m.s);
  await remember!.run({ text: "The shop project uses Shopify.", topic: "project" } as never, ctx(T0));
  await remember!.run({ text: "Michael's sister is called Eve.", topic: "personal" } as never, ctx(T0));
  const projects = await recall!.run({ query: "Shopify Eve", topic: "project" } as never, ctx(T0)) as string;
  assert.match(projects, /Shopify/);
  assert.doesNotMatch(projects, /Eve/);
  m.at(T0 + 200 * DAY);
  const stale = await recall!.run({ query: "Shopify", topic: "project" } as never, ctx(T0 + 200 * DAY)) as string;
  assert.match(stale, /not confirmed since 2026-12-13/);
  assert.match(stale, /assumption/);
});

test("E-793: a note an old file holds without a topic reads the same way (nothing is migrated)", () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ version: 1, items: [{ id: "m_00000001", text: "The old project uses Rails.", kind: "fact", createdAt: new Date(T0 - 300 * DAY).toISOString(), updatedAt: new Date(T0 - 300 * DAY).toISOString() }] }));
  const s = createMemoryStore(file, () => T0);
  assert.match(s.relevantBlock("project rails", 10), /may be outdated/);
});
