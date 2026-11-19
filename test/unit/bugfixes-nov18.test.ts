import { test } from "node:test";
import assert from "node:assert/strict";
import { dateMath } from "../../src/tools/builtin/datetime.ts";
import { googleCalendarTools } from "../../src/tools/builtin/extras.ts";

const ctx = (t = Date.parse("2026-11-18T17:00:00Z")) => ({ signal: new AbortController().signal, now: () => t }) as never;

test("date_math: days between dates and N days later, with weekdays", async () => {
  assert.match(String(await dateMath.run({ from: "2026-11-18", to: "2026-12-25" }, ctx())), /37 days/);
  assert.match(String(await dateMath.run({ from: "2026-11-18", add_days: 6 }, ctx())), /Tuesday, November 24, 2026/);
});

test("calendar: a guessed UTC offset is dropped (local time wins) and 24:00 becomes next-day midnight", async () => {
  const sent: Array<Record<string, any>> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "e1", htmlLink: "x" }), { status: 200 });
  }) as typeof fetch;
  try {
    const add = googleCalendarTools(async () => "t").find((t) => t.name === "google_calendar_add")!;
    await add.run({ title: "Routine", start: "2026-11-21T06:38:00-04:00", end: "2026-11-21T24:00:00-04:00" }, ctx());
    await add.run({ title: "Shave", start: "2026-11-24T07:30:00", minutes: 15, repeat_weekly_on: ["TU", "FR"] }, ctx());
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(sent[0]!.start.dateTime, "2026-11-21T06:38:00");
  assert.equal(sent[0]!.end.dateTime, "2026-11-22T00:00:00");
  assert.ok(sent[0]!.start.timeZone);
  assert.equal(sent[1]!.end.dateTime, "2026-11-24T07:45:00");
  assert.deepEqual(sent[1]!.recurrence, ["RRULE:FREQ=WEEKLY;BYDAY=TU,FR"]);
});

import { fromAPerson, parseJudgement } from "../../src/automations/email-watch.ts";
test("email watch: robots are skipped before the model; the model's JSON is read safely", () => {
  const m = (from: string) => ({ id: "1", from, subject: "", snippet: "", date: "" });
  assert.equal(fromAPerson(m("Sarah Kim <sarah@brightline.studio>")), true);
  assert.equal(fromAPerson(m("Temu <noreply@temu.com>")), false);
  assert.equal(fromAPerson(m("Google <no-reply@accounts.google.com>")), false);
  assert.equal(fromAPerson(m("MLC <newsletter@meaningfullife.com>")), false);
  assert.deepEqual(parseJudgement('ok {"items":[{"id":"a","important":true,"title":"New lead"}]}').map((x) => x.id), ["a"]);
  assert.deepEqual(parseJudgement("not json"), []);
});
test("email watch never reports IMPEX's own mail or social notifications", () => {
  const m = (from: string, subject = "") => ({ id: "1", from, subject, snippet: "", date: "" });
  assert.equal(fromAPerson(m("IMPEX <mikejhaber@gmail.com>", "IMPEX has a message for you")), false);
  assert.equal(fromAPerson(m("Michael <mikejhaber@gmail.com>", "note"), "mikejhaber@gmail.com"), false);
  assert.equal(fromAPerson(m("Snapchat <no_reply@snapchat.com>")), false);
});
