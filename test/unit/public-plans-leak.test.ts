// What the to-do list, the calendar, reminders and jobs show the model is known to the web tools as private (E-2243). Reviewer's test, and one for reminders.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { AccountState } from "../../src/public/account-state.ts";
import { PlanDesk, planTools } from "../../src/public/plans.ts";
import { reminderTools } from "../../src/public/reminders.ts";
import { moveReminderTool } from "../../src/public/snooze.ts";
import { WebTurn } from "../../src/public/web.ts";
import { workTools } from "../../src/public/work.ts";
test("the words of a list and of the calendar may not leave in a search after a page was read", async (t) => {
  const now = Date.parse("2026-12-28T15:00:00Z"), a = new Accounts(":memory:", randomBytes(32)); t.after(() => a.close());
  const state = a.attach((d, k) => new AccountState(d, k)), account = a.createPasswordAccount("u@example.com", "h", now)!; state.set(account, "zone", "America/New_York");
  const desk = new PlanDesk({ state, jobs: { enqueue: () => "x", cancel: () => true, waiting: () => [] } as never, now: () => now, fetch } as never);
  const ctx = { signal: new AbortController().signal, now: () => now } as never, words = "what is on my list and calendar, and what is new at example.com";
  const own = planTools({ account, desk, userText: "", web: new WebTurn("", "") });
  await own.todo.run({ action: "add", list: "gifts", items: ["engagement ring"] } as never, ctx); await own.calendar.run({ action: "add", title: "Oncologist", start: "2026-12-30T10:00", where: "Lenox clinic" } as never, ctx);
  for (const [name, input, query] of [["todo", { action: "show" }, "engagement ring prices"], ["calendar", { action: "show" }, "oncologist new york"], ["calendar", { action: "show" }, "lenox"]] as const) {
    const web = new WebTurn(words, ""); assert.match(String(await planTools({ account, desk, userText: words, web })[name].run(input as never, ctx)), /ring|Oncologist/);
    web.tainted = true; assert.match(web.leaks(query) ?? "goes out", /saved notes/, query); assert.equal(web.leaks("example.com news"), undefined);
  }
});

test("the words of reminders and jobs may not leave in a search after a page was read", async () => {
  const now = Date.parse("2026-12-28T15:00:00Z"), said = "which reminders do I have", ctx = { signal: new AbortController().signal, now: () => now } as never;
  const jobs = { waiting: (_: string, kind: string) => (kind === "reminder" ? [{ id: "abcdef12", payload: { text: "Refill lithium" }, runAt: now + 3_600_000 }] : []), recent: () => [], enqueue: () => "x", cancel: () => true, move: () => true } as never;
  const desk = { read: () => ({ todos: [], events: [] }), lastPeople: () => undefined, lastNotice: () => undefined, dayZone: () => "America/New_York" } as never;
  const work = { status: () => "- “Compare fertility clinics”, step 1 of 3 (id 1234)" } as never;
  for (const run of [
    (seen: (x: string) => void) => reminderTools({ account: "a", jobs, userText: said, tainted: () => false, now: () => now, seen }).list.run({}, ctx),
    (seen: (x: string) => void) => moveReminderTool({ account: "a", jobs, desk, userText: said, tainted: () => false, now: () => now, zone: () => "America/New_York", seen }).run({ in_minutes: 90 }, ctx),
    (seen: (x: string) => void) => workTools({ account: "a", desk: work, userText: said, tainted: () => false, zone: () => "America/New_York", links: () => [], seen }).list.run({}, ctx),
  ]) {
    const web = new WebTurn(said, "");
    assert.match(String(await run((x) => web.addPrivate(x))), /lithium|fertility/);
    web.tainted = true;
    assert.match(web.leaks("lithium") ?? web.leaks("fertility") ?? "goes out", /saved notes/);
    assert.equal(web.leaks("example.com news"), undefined);
  }
});
