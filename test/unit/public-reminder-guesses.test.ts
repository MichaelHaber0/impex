import assert from "node:assert/strict";
import { test } from "node:test";
import { reminderTools } from "../../src/public/reminders.ts";
import { addDays, dayAt, momentOn } from "../../src/shared/due.ts";
// Which reminder a correction may move, and when "tomorrow" says the day is wrong: a reminder the person had is never lost to a guess.
const Z = "America/New_York", now = momentOn("2027-01-12", 15 * 60, Z), H = 3_600_000;
const on = (n: number, h: number) => new Date(momentOn(addDays("2027-01-12", n), h * 60, Z)).toISOString();
function world(waiting: [string, number][], userText: string, tainted = false) {
  let n = 0; let list = waiting.map(([text, min]) => ({ id: `old${n++}aaaaaa`, runAt: now + min * 60_000, payload: { text } }));
  const jobs = { waiting: () => list, cancel: (_: string, id: string) => { const l = list.length; list = list.filter((x) => x.id !== id); return list.length < l; }, enqueue: (_: string, __: string, payload: any, o: any) => { const id = `new${n++}bbbbbb`; list.push({ id, runAt: o.runAt, payload }); return id; } };
  const t = reminderTools({ account: "a", jobs: jobs as never, userText, tainted: () => tainted, now: () => now, zone: () => Z });
  return { t, texts: () => list.map((x) => x.payload.text) };
}
const loses: [string, [string, number][], string, string, number][] = [
  ["snooze, far", [["Dentist appointment", 20_000]], "no, 10 more min", "Stretch", 10],
  ["snooze, near", [["Call mom", 60]], "wait 10 more min", "Stretch", 10],
  ["same verb", [["Call mom", 60]], "wait, set one to call dad in 2 hours", "Call dad", 120],
  ["groceries", [["Take medicine", 300]], "actually ping me in 2 hours for groceries", "Grocery shopping", 120],
  ["short name", [["Call Al", 60]], "oops i need to call Bo too late, set one in 90 min", "Call Bo", 90],
  ["cannot make it", [["Take medicine", 60]], "i cant make it to the gym, ping me in 2 hours for groceries", "Grocery shopping", 120],
];
for (const [name, w, said, text, m] of loses) test("E-2977 keeps the one that waits: " + name, async () => { const x = world(w, said); await x.t.set.run({ text, in_minutes: m } as never, {} as never); assert.ok(x.texts().includes(w[0]![0]), x.texts().join("|")); });
const days: [string, string][] = [
  ["i have a test tomorrow, remind me at 8pm to study", on(0, 20)],
  ["my flight is tomorrow. ping me at 9pm to pack", on(0, 21)],
  ["party tomorrow! and remind me on christmas at 9am to call her", on(4, 9)],
  ["not tomorrow, the one after that at 9am", on(2, 9)],
  ["im off tomorrow, remind me this weekend at 9am to clean", on(4, 9)],
];
for (const [said, at] of days) test("E-2978 sets it: " + said, async () => { const x = world([], said); await x.t.set.run({ text: "Thing", at } as never, {} as never); assert.equal(x.texts().length, 1); });
test("E-2978: after outside text, a reminder that took the place of an earlier one is not taken back", async () => {
  const x = world([["Dentist appointment", 300]], "wait what are the dentist hours", true);
  const r = String(await x.t.set.run({ text: "dentist", in_minutes: 200 } as never, {} as never).catch((e) => e.message));
  const id = /id (\w{8})/.exec(r)?.[1]; if (id) await x.t.cancel.run({ id } as never, {} as never).catch(() => 0);
  assert.ok(x.texts().length >= 1, r);
});
