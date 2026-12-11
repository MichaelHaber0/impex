// E-172 (2026-12-09): the newest task records are read from the end of data/tasks.jsonl, not by loading the whole file.
// The file is never cut back; the dashboard (25 records), the MCP server and the lessons (2,000) read only its end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lastLines, linesFromEnd } from "../../src/shared/tail.ts";
import { recentTasks } from "../../src/memory/tasks.ts";
import { createExperience } from "../../src/memory/experience.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-tail-"));

test("linesFromEnd: newest first, every block size, multi-byte text never cut, CRLF and a missing last newline", () => {
  const dir = tmp();
  const file = path.join(dir, "a.jsonl");
  const lines = Array.from({ length: 50 }, (_, i) => JSON.stringify({ i, text: "é€😀".repeat(i % 7) + "x".repeat(i * 3) }));
  fs.writeFileSync(file, lines.join("\n") + "\n");
  for (const block of [1, 2, 3, 7, 64, 1000, 1 << 20]) assert.deepEqual([...linesFromEnd(file, block)], [...lines].reverse(), `block ${block}`);
  fs.writeFileSync(file, "one\r\ntwo\r\n\nthree"); // no newline at the end; a blank line in the middle
  assert.deepEqual([...linesFromEnd(file, 2)], ["three", "two\r", "one\r"]);
  assert.deepEqual(lastLines(file, 2), ["two\r", "three"]);
  fs.writeFileSync(file, "");
  assert.deepEqual([...linesFromEnd(file)], []);
  assert.deepEqual([...linesFromEnd(path.join(dir, "missing.jsonl"))], []);
  assert.deepEqual(lastLines(file, 0), []);
});

test("E-172: the newest 25 task records come from the end of a 40 MB history, without reading the rest", () => {
  const dir = tmp();
  const file = path.join(dir, "tasks.jsonl");
  const rec = (i: number) => JSON.stringify({ id: `t${i}`, sessionId: "s", objective: `task ${i}`, status: "done", startedAt: "2026-12-09T00:00:00Z", endedAt: "2026-12-09T00:00:01Z", modelCalls: 1, tokens: { input: 1, output: 1 }, costUsd: 0, steps: [{ tool: "fetch_url", input: { url: "https://example.com", pad: "p".repeat(4000) }, ok: true, output: "o".repeat(500), latencyMs: 1 }] });
  const fd = fs.openSync(file, "w");
  const count = 9_000; // about 40 MB
  for (let i = 0; i < count; i++) fs.writeSync(fd, rec(i) + "\n");
  fs.writeSync(fd, "not json\n"); // a broken last line is skipped, not counted
  fs.closeSync(fd);
  assert.ok(fs.statSync(file).size > 40_000_000);

  let read = 0;
  const { readSync, readFileSync } = fs;
  fs.readSync = ((...a: Parameters<typeof readSync>) => { const n = readSync(...a); read += n; return n; }) as typeof readSync;
  fs.readFileSync = ((...a: Parameters<typeof readFileSync>) => { const out = readFileSync(...a); read += out.length; return out; }) as typeof readFileSync;
  let got;
  try { got = recentTasks(file, 25); } finally { fs.readSync = readSync; fs.readFileSync = readFileSync; }
  assert.deepEqual(got.map((t) => t.id), Array.from({ length: 25 }, (_, i) => `t${count - 1 - i}`));
  // Before: the whole file (40+ MB, about three times that in memory once split). Now: 25 records and one block.
  assert.ok(read < 300_000, `read ${read} bytes for 25 records`);
  assert.deepEqual(recentTasks(file, 0), []);
  assert.deepEqual(recentTasks(path.join(dir, "none.jsonl"), 5), []);
});

test("E-172: lessons still come from the newest 2,000 records only", () => {
  const dir = tmp();
  const file = path.join(dir, "tasks.jsonl");
  const fail = (i: number, tool: string) => JSON.stringify({ id: `t${i}`, sessionId: "s", objective: "x", status: "failed", startedAt: `2026-12-0${1 + (i % 8)}T00:00:00Z`, endedAt: `2026-12-0${1 + (i % 8)}T00:00:00Z`, modelCalls: 1, tokens: { input: 1, output: 1 }, costUsd: 0, steps: [{ tool, input: { url: "https://old.example" }, ok: false, output: "Error: HTTP 403 Forbidden", latencyMs: 1 }] });
  const lines: string[] = [];
  for (let i = 0; i < 3; i++) lines.push(fail(i, "old_tool")); // older than the newest 2,000: not a lesson any more
  for (let i = 0; i < 2000; i++) lines.push(i < 3 ? fail(i, "web_search") : JSON.stringify({ id: `ok${i}`, steps: [] }));
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const text = createExperience(file).lessons(10).join("\n");
  assert.doesNotMatch(text, /old_tool/);
  assert.match(text, /web_search/);
});
