import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLists } from "../../src/memory/lists.ts";
import { headsUpText } from "../../src/automations/index.ts";

test("lists: names are forgiving, duplicates skipped, items ticked by text or number, kept on disk", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-lists-")), "lists.json");
  const l = createLists(file);
  assert.deepEqual(l.add("Grocery list", ["milk", "eggs", "Milk"]).added, ["milk", "eggs"]);
  assert.equal(l.add("shopping", ["bread"]).list, "groceries");
  assert.equal(l.done("groceries", "egg"), "eggs");
  assert.equal(l.done("groceries", "1", true), "milk");
  assert.match(l.show("groceries"), /✓ eggs/);
  assert.equal(l.clear("groceries"), 1);
  l.add("todo", ["call mom"], "Friday");
  assert.match(createLists(file).show(), /to-do:\n1\. call mom \(by Friday\)/); // reloaded from disk
  assert.equal(l.done("to-do", "nothing like this"), undefined);
});

test("meeting heads-up names the time, people and the join link", () => {
  const now = Date.parse("2026-11-18T14:00:00Z");
  const text = headsUpText({ id: "a", summary: "Standup", hangoutLink: "https://meet.google.com/abc-defg-hij", attendees: [{ email: "sarah@x.com", displayName: "Sarah" }, { email: "me@x.com", self: true }], start: { dateTime: "2026-11-18T14:15:00Z" } }, now);
  assert.match(text, /^Standup at .+, in 15 min\./);
  assert.match(text, /With Sarah\./);
  assert.match(text, /Join: https:\/\/meet\.google\.com\/abc-defg-hij/);
  assert.match(headsUpText({ id: "b", summary: "Call", description: "Zoom: https://zoom.us/j/123 bring notes", start: { dateTime: "2026-11-18T14:10:00Z" } }, now), /Join: https:\/\/zoom\.us\/j\/123/);
});
