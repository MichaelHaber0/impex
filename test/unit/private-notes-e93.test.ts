// E-93 (memory notes): a note the model saved while a task held Michael's private business data is not put into the prompt
// of a conversation that does not hold such data (that prompt may go to a provider that trains on it), and recalling it
// makes the task private. Temp files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStore } from "../../src/memory/store.ts";
import { memoryTools } from "../../src/memory/tools.ts";
import { inTaskScope, taskHoldsPrivate } from "../../src/models/private-data.ts";

const store = () => createMemoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-mem-")), "memory.json"));
const ctx = { signal: new AbortController().signal } as never;
const tool = (s: ReturnType<typeof store>, name: string) => memoryTools(s).find((t) => t.name === name)!;

test("remember inside a private task marks the note private; outside it does not", async () => {
  const s = store();
  await inTaskScope(true, () => tool(s, "remember").run({ text: "Michael's customer Acme Motels pays net 60" }, ctx));
  await inTaskScope(false, () => tool(s, "remember").run({ text: "Michael prefers short answers" }, ctx));
  const byText = Object.fromEntries(s.list().map((m) => [m.text, m.private === true]));
  assert.deepEqual(byText, { "Michael's customer Acme Motels pays net 60": true, "Michael prefers short answers": false });
});

test("a prompt without private data never shows a private note; one that holds private data does", async () => {
  const s = store();
  await inTaskScope(true, () => tool(s, "remember").run({ text: "Acme Motels owes Michael 4000 dollars" }, ctx));
  await inTaskScope(false, () => tool(s, "remember").run({ text: "Michael lives in Columbus" }, ctx));
  const plain = s.relevantBlock("anything", 10);
  assert.match(plain, /Columbus/);
  assert.equal(plain.includes("Acme"), false);
  assert.equal(s.promptBlock(10).includes("Acme"), false);
  assert.match(s.relevantBlock("anything", 10, undefined, { includePrivate: true }), /Acme/);
  assert.match(s.promptBlock(10, { includePrivate: true }), /Acme/);
});

test("the mark survives a restart and a correction keeps it", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-mem-")), "memory.json");
  const a = createMemoryStore(file);
  const id = a.add("Acme Motels pays net 60", "fact", { source: "model", private: true }).item.id;
  const b = createMemoryStore(file);
  assert.equal(b.get(id)?.private, true);
  assert.equal(b.update(id, "Acme Motels pays net 45")?.private, true);
});

test("recall of a private note makes the task private; recall of ordinary notes does not", async () => {
  const s = store();
  s.add("Acme Motels pays net 60", "fact", { source: "model", private: true });
  s.add("Michael likes tea", "fact", { source: "owner" });
  const recall = tool(s, "recall");
  await inTaskScope(false, async () => {
    await recall.run({ query: "tea" }, ctx);
    assert.equal(taskHoldsPrivate(), false);
    const out = await recall.run({ query: "Acme" }, ctx);
    assert.match(String(out), /Acme/);
    assert.equal(taskHoldsPrivate(), true);
  });
});
