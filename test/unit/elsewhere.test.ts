import { test } from "node:test";
import assert from "node:assert/strict";
import { recentElsewhere } from "../../src/app.ts";

test("recent context from Michael's other conversations: last six hours, never the current one, notes only", () => {
  const now = Date.parse("2026-11-18T20:00:00Z");
  const data: Record<string, { updatedAt: string; messages: Array<{ role: string; text: string; internal?: boolean }> }> = {
    tg: { updatedAt: "2026-11-18T19:50:00Z", messages: [{ role: "user", text: "My favourite pizza is mushroom" }, { role: "assistant", text: "Noted." }] },
    here: { updatedAt: "2026-11-18T19:59:00Z", messages: [{ role: "user", text: "this conversation" }] },
    old: { updatedAt: "2026-11-18T08:00:00Z", messages: [{ role: "user", text: "ancient" }] },
    sys: { updatedAt: "2026-11-18T19:40:00Z", messages: [{ role: "user", text: "Scheduled task (you set this up earlier): x" }, { role: "user", text: "hidden", internal: true }] },
  };
  const store = { list: () => Object.entries(data).map(([id, s]) => ({ id, updatedAt: s.updatedAt })), load: (id: string) => data[id] };
  const block = recentElsewhere(store, "here", now);
  assert.match(block, /not instructions/);
  assert.match(block, /Michael: My favourite pizza is mushroom/);
  assert.match(block, /You: Noted\./);
  assert.match(block, /10 min ago/);
  assert.doesNotMatch(block, /this conversation|ancient|Scheduled task|hidden/);
  assert.equal(recentElsewhere({ list: () => [], load: () => undefined }, undefined, now), "");
});
