import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier } from "../../src/notify/notifier.ts";
import { createQuiet, parseQuietHours } from "../../src/notify/quiet.ts";
import { notifyTools } from "../../src/notify/tools.ts";
import { createLogger } from "../../src/shared/logger.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-quiet-"));
const at = (iso: string) => Date.parse(iso);

test("quiet hours are read from the person's own words", () => {
  assert.deepEqual(parseQuietHours("10pm to 7am"), { start: 1320, end: 420 });
  assert.deepEqual(parseQuietHours("22:00-07:00"), { start: 1320, end: 420 });
  assert.deepEqual(parseQuietHours("10 to 7am"), { start: 1320, end: 420 }); // a night, not 21 hours
  assert.deepEqual(parseQuietHours("11:30 pm - 6:15 am"), { start: 1410, end: 375 });
  assert.equal(parseQuietHours("off"), "off");
  assert.equal(parseQuietHours("no quiet hours"), "off");
  assert.equal(parseQuietHours("whenever"), undefined);
  assert.equal(parseQuietHours("7am to 7am"), undefined);
});

test("quiet hours follow the person's time zone, wrap past midnight and end exactly at the end time", () => {
  const quiet = createQuiet({ file: path.join(tmp(), "q.json"), zone: "America/New_York", initial: "22:00-07:00" });
  assert.equal(quiet.isQuiet(at("2026-12-13T02:59:00Z")), false); // 21:59 in New York
  assert.equal(quiet.isQuiet(at("2026-12-13T03:00:00Z")), true); // 22:00
  assert.equal(quiet.isQuiet(at("2026-12-13T06:00:00Z")), true); // 01:00
  assert.equal(quiet.endsAt(at("2026-12-13T06:00:00Z")), at("2026-12-13T12:00:00Z"));
  assert.equal(quiet.isQuiet(at("2026-12-13T12:00:00Z")), false); // 07:00
  quiet.set(undefined); // his word "off" beats the environment default
  assert.equal(quiet.isQuiet(at("2026-12-13T06:00:00Z")), false);
  assert.equal(createQuiet({ file: quiet.get() ? "" : path.join(tmp(), "none.json"), zone: "UTC" }).isQuiet(), false);
});

test("background texts wait for the morning and arrive as one summary; reminders, alerts and urgent ones never wait", async () => {
  const dir = tmp();
  let t = at("2026-12-13T06:00:00Z"); // 01:00 in New York
  const quiet = createQuiet({ file: path.join(dir, "q.json"), zone: "America/New_York", initial: "22:00-07:00", now: () => t });
  const notifier = createNotifier({ inbox: createInbox(path.join(dir, "inbox.json"), () => t), logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] }), quiet, heldFile: path.join(dir, "held.json"), now: () => t });
  const got: Array<{ title?: string; text: string; files?: string[] }> = [];
  notifier.addChannel({ name: "phone", kind: "push", priority: 5, send: async (text, o) => void got.push({ text, ...o }) });
  await notifier.notify("Read 400 of 900.", { title: "Still on it: Invoices", deferrable: true });
  await notifier.notify("Totals ready.", { title: "Goal finished: Totals", deferrable: true, files: ["/tmp/a.csv"] });
  assert.equal(got.length, 0);
  await notifier.deliver("Take the pills.", { title: "Reminder: pills" }); // a reminder he set is not held
  await notifier.notify("Server on fire.", { urgent: true, deferrable: true });
  assert.deepEqual(got.map((g) => g.text), ["Take the pills.", "Server on fire."]);
  assert.equal(await notifier.flushHeld(), 0); // still night
  t = at("2026-12-13T12:01:00Z"); // 07:01
  assert.equal(await notifier.flushHeld(), 2);
  assert.match(got[2]!.text, /^While you were resting \(2 updates\):\n- Still on it: Invoices\n- Goal finished: Totals$/);
  assert.deepEqual(got[2]!.files, ["/tmp/a.csv"]);
  assert.equal(await notifier.flushHeld(), 0); // once
  // a held item survives a restart
  t = at("2026-12-14T06:00:00Z");
  await notifier.notify("One more.", { title: "Goal paused: X", deferrable: true });
  const again = createNotifier({ inbox: createInbox(path.join(dir, "inbox.json"), () => t), logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] }), quiet, heldFile: path.join(dir, "held.json"), now: () => t });
  again.addChannel({ name: "phone", kind: "push", priority: 5, send: async (text) => void got.push({ text }) });
  t = at("2026-12-14T13:00:00Z");
  assert.equal(await again.flushHeld(), 1);
  assert.equal(got.at(-1)?.text, "One more.");
});

test("the quiet_hours tool shows, sets and clears the setting from a chat", async () => {
  const dir = tmp();
  const quiet = createQuiet({ file: path.join(dir, "q.json"), zone: "America/New_York" });
  const notifier = createNotifier({ inbox: createInbox(path.join(dir, "inbox.json")), logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] }), quiet });
  const tool = notifyTools(notifier, quiet).find((x) => x.name === "quiet_hours")!;
  const run = async (input: unknown) => (await tool.run(input as never, {} as never)) as { text: string; failed?: boolean };
  assert.match((await run({})).text, /Quiet hours: off/);
  assert.match((await run({ hours: "10pm to 7am" })).text, /22:00 to 07:00/);
  assert.match((await run({})).text, /22:00 to 07:00/);
  assert.equal((await run({ hours: "sometime" })).failed, true);
  assert.match((await run({ hours: "off" })).text, /off/);
  assert.equal(quiet.get(), undefined);
});
