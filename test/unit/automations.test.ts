import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dueHeadsUps, trimLog } from "../../src/automations/index.ts";

test("meeting heads-up: once per event, only inside the lead time, never for all-day events; a moved event counts again", () => {
  const now = Date.parse("2026-11-17T14:00:00Z");
  const at = (min: number) => new Date(now + min * 60_000).toISOString();
  const announced: Record<string, string> = {};
  const events = [
    { id: "a", summary: "Standup", start: { dateTime: at(10) } },
    { id: "b", summary: "Later", start: { dateTime: at(40) } },
    { id: "c", summary: "Holiday", start: {} },
    { id: "d", summary: "Started", start: { dateTime: at(-5) } },
  ];
  assert.deepEqual(dueHeadsUps(events, announced, now, 15).map((e) => e.id), ["a"]);
  assert.deepEqual(dueHeadsUps(events, announced, now + 60_000, 15).map((e) => e.id), []); // told once
  const moved = [{ id: "a", summary: "Standup", start: { dateTime: at(12) } }];
  assert.deepEqual(dueHeadsUps(moved, announced, now, 15).map((e) => e.id), ["a"]);
});

test("log upkeep: a log past the limit keeps only its newest whole lines", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-log-")), "log.jsonl");
  fs.writeFileSync(file, Array.from({ length: 200 }, (_, i) => JSON.stringify({ n: i, pad: "x".repeat(40) })).join("\n") + "\n");
  assert.equal(trimLog(file, 1000_000, 500), false); // under the limit: untouched
  assert.equal(trimLog(file, 2000, 500), true);
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.ok(lines.length > 0 && lines.length < 20);
  for (const l of lines) JSON.parse(l); // every line is whole
  assert.equal(JSON.parse(lines.at(-1)!).n, 199);
});
