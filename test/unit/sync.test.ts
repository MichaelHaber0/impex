import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeDocs } from "../../src/cli/sync.ts";
import { reloading } from "../../src/memory/reload.ts";
import { createMemoryStore } from "../../src/memory/store.ts";

test("sync merges both sides, newer wins; a store reloads when its file changes (ADR-0037)", () => {
  const local = { version: 1, items: [{ id: "a", text: "old", updatedAt: "2026-01-01" }, { id: "b", text: "pc only", updatedAt: "2026-01-02" }] };
  const remote = { version: 1, items: [{ id: "a", text: "new", updatedAt: "2026-02-01" }, { id: "c", text: "server only", updatedAt: "2026-01-03" }] };
  const merged = mergeDocs(local, remote, "items", "id") as { items: Array<{ id: string; text: string }> };
  assert.deepEqual(merged.items.map((i) => i.id + ":" + i.text).sort(), ["a:new", "b:pc only", "c:server only"]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-")), "memory.json");
  const store = reloading(file, () => createMemoryStore(file));
  store.add("first note", "fact" as never);
  assert.equal(store.list().length, 1);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.items.push({ id: "m_x", text: "from the server", kind: "fact", createdAt: "2026-01-01", updatedAt: "2026-01-01" });
  fs.writeFileSync(file, JSON.stringify(data));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(store.list().length, 2);
});
