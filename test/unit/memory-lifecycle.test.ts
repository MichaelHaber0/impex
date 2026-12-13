// ADR-0212 (E-530..E-532): a note can be temporary, expired notes stop being facts, and the owner can take everything
// IMPEX holds about them out in one file. Before: a note lived forever ("Michael is travelling this week" was still
// shown a year later), and there was no export.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStore } from "../../src/memory/store.ts";
import { exportMemory } from "../../src/memory/export.ts";
import { memoryTools } from "../../src/memory/tools.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-13T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-memlife-")), "memory.json");

function store(file = tmpFile()) {
  let t = T0;
  const s = createMemoryStore(file, () => t);
  return { s, file, at: (ms: number) => { t = ms; } };
}

test("E-530: an expired note is not current: not shown, not searched, not in a prompt; it stays in the record", () => {
  const m = store();
  const keep = m.s.add("Michael prefers short answers.", "preference");
  const trip = m.s.add("Michael is travelling to Lisbon this week.", "fact", { expiresAt: iso(T0 + 5 * DAY) });
  assert.match(m.s.promptBlock(10), /travelling to Lisbon/);
  assert.match(m.s.relevantBlock("where is michael travelling", 10), /until 2026-12-18/);
  assert.equal(m.s.search("Lisbon", 5).length, 1);

  m.at(T0 + 6 * DAY);
  assert.deepEqual(m.s.current().map((x) => x.id), [keep.item.id]);
  assert.equal(m.s.search("Lisbon", 5).length, 0);
  assert.doesNotMatch(m.s.promptBlock(10), /Lisbon/);
  assert.doesNotMatch(m.s.relevantBlock("where is michael travelling", 10), /Lisbon/);
  assert.ok(m.s.list().some((x) => x.id === trip.item.id), "kept for the record until it is pruned");
});

test("E-530: confirming an expired note does not bring it back", () => {
  const m = store();
  const trip = m.s.add("Michael is travelling this week.", "fact", { expiresAt: iso(T0 + DAY) });
  m.at(T0 + 2 * DAY);
  assert.equal(m.s.confirm(trip.item.id), undefined);
});

test("E-530: a note that expired a month ago is dropped from the file and does not come back from a sync", () => {
  const m = store();
  const trip = m.s.add("Michael is travelling this week.", "fact", { expiresAt: iso(T0 + DAY) });
  m.s.add("Michael lives in Boston.", "fact");
  m.at(T0 + 40 * DAY);
  const reopened = createMemoryStore(m.file, () => T0 + 40 * DAY); // a restart prunes
  assert.equal(reopened.list().some((x) => x.id === trip.item.id), false);
  assert.equal(reopened.list().length, 1);
  const doc = JSON.parse(fs.readFileSync(m.file, "utf8"));
  assert.ok((doc.deletedIds as string[]).includes(trip.item.id), "tombstoned so a synced copy cannot resurrect it");
});

test("E-531: the remember tool takes a lifetime in days; an out-of-range one is refused", async () => {
  const m = store();
  const [remember] = memoryTools(m.s) as any[];
  const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };
  const parsed = remember.input.safeParse({ text: "Michael is in Lisbon until Friday.", expires_in_days: 5 });
  assert.equal(parsed.success, true);
  await remember.run(parsed.data, ctx);
  const note = m.s.current().find((x) => /Lisbon/.test(x.text))!;
  assert.equal(note.expiresAt, iso(T0 + 5 * DAY));
  assert.equal(note.source, "model");
  for (const bad of [0, -3, 400, 1.5]) assert.equal(remember.input.safeParse({ text: "Michael is somewhere.", expires_in_days: bad }).success, false, String(bad));

  // Correcting a note with a lifetime sets it on the corrected note.
  const lasting = m.s.add("Michael's office is in Boston.", "fact").item;
  await remember.run(remember.input.parse({ text: "Michael's office is in Austin for the summer.", replaces: lasting.id, expires_in_days: 30 }), ctx);
  assert.equal(m.s.get(lasting.id)!.expiresAt, iso(T0 + 30 * DAY));
});

test("E-532: the export has every note with where it came from, how sure it is and whether it is current", () => {
  const m = store();
  m.s.add("Michael lives in Boston.", "fact", { source: "owner", confidence: "confirmed" });
  m.s.add("Michael prefers short answers.", "preference", { source: "learned", confidence: "tentative" });
  const old = m.s.add("Michael's office is in Boston.", "fact", { source: "model" });
  m.s.add("Michael's office is in Austin.", "fact", { source: "owner", confidence: "confirmed" }); // retires the Boston note
  m.s.add("Michael is on a call.", "fact", { source: "model", expiresAt: iso(T0 + DAY), private: true });
  m.at(T0 + 2 * DAY);

  const out = exportMemory(m.s, T0 + 2 * DAY);
  assert.equal(out.exportedAt, iso(T0 + 2 * DAY));
  assert.equal(out.count, 5);
  const by = (text: string) => out.notes.find((n) => n.text === text)!;
  assert.equal(by("Michael lives in Boston.").status, "current");
  assert.equal(by("Michael lives in Boston.").source, "owner");
  assert.equal(by("Michael lives in Boston.").confidence, "confirmed");
  assert.equal(by("Michael prefers short answers.").confidence, "tentative");
  assert.equal(by("Michael's office is in Boston.").status, "outdated");
  assert.equal(by("Michael's office is in Boston.").supersededBy, by("Michael's office is in Austin.").id);
  assert.equal(by("Michael is on a call.").status, "expired");
  assert.equal(by("Michael is on a call.").private, true);
  assert.ok(old.item.id);
  assert.deepEqual(Object.keys(out).sort(), ["count", "exportedAt", "notes", "version"]);
});

test("E-532: GET /v1/memory/export needs the token and returns the whole record as a download", async (t) => {
  const ta = testApp({});
  ta.app.memory.add("Michael lives in Boston.", "fact", { source: "owner", confidence: "confirmed" });
  const srv = await startHttpServer(ta.app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.port}/v1/memory/export`;
  assert.equal((await fetch(url)).status, 401);
  const res = await fetch(url, { headers: { authorization: `Bearer ${"t".repeat(32)}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /attachment; filename="impex-memory-\d{4}-\d{2}-\d{2}\.json"/);
  const body = (await res.json()) as { count: number; notes: Array<{ text: string; status: string }> };
  assert.equal(body.count, 1);
  assert.deepEqual(body.notes.map((n) => [n.text, n.status]), [["Michael lives in Boston.", "current"]]);
});

test("E-532: the memory_export tool lists every note in chat, loads with the dashboard group, and marks the task private", async () => {
  const ta = testApp({});
  ta.app.memory.add("Michael lives in Boston.", "fact", { source: "owner", confidence: "confirmed" });
  ta.app.memory.add("Michael is on a call.", "fact", { source: "model", expiresAt: iso(Date.now() - DAY) });
  const tool = ta.app.tools.get("memory_export")!;
  assert.equal(tool.group, "dashboard");
  assert.equal(tool.risk, "read_only");
  assert.equal(tool.privateOutput, true);
  const out = await tool.run({}, { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
  const text = typeof out === "string" ? out : out.text;
  assert.match(text, /^2 notes \(1 current, 0 outdated, 1 expired\)/);
  assert.match(text, /current fact, from owner, confirmed: Michael lives in Boston\./);
  assert.match(text, /expired fact, from model, until \d{4}-\d{2}-\d{2}: Michael is on a call\./);
});
