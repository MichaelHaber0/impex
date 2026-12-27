// Yearly days and keeping in touch (ADR-0433, GitHub 240 and 286): what the words mean, when it is said and how often.
import assert from "node:assert/strict";
import { test } from "node:test";
import { comingUp, dateDue, dateLine, dateMoments, dayIn, nextDay, parseEvery, parseYearDay, pastDay, sayEvery, touched, touchMoment, toldOf, type InTouch, type KeptDate } from "../../src/shared/people-dates.ts";
import { nobody, peopleDue, peopleMoments, peopleToday, peopleTools, type People, type PeopleBook } from "../../src/shared/people-tools.ts";
import { dayAt } from "../../src/shared/due.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const Z = "America/New_York", at = (s: string) => Date.parse(s), DAY = 86_400_000;
const date = (x: Partial<KeptDate>): KeptDate => ({ id: "d1", who: "Dana", label: "birthday", month: 3, day: 9, lead: [7, 0], since: at("2027-01-01T12:00:00Z"), ...x });

test("a day of the year in the ways people write it, and what is none", () => {
  for (const [said, want] of [["March 9", [3, 9]], ["Mar 9th", [3, 9]], ["9 March 1990", [3, 9, 1990]], ["the 9th of March", [3, 9]], ["March 9, 1990", [3, 9, 1990]], ["1990-03-09", [3, 9, 1990]], ["03-09", [3, 9]], ["--03-09", [3, 9]], ["3/9/1990", [3, 9, 1990]], ["Sept. 4", [9, 4]], ["Feb 29", [2, 29]]] as const)
    assert.deepEqual(parseYearDay(said), { month: want[0], day: want[1], ...(want[2] ? { year: want[2] } : {}) }, said);
  for (const no of ["March", "Feb 30", "13/1", "2027-02-29", "ma 9", "tomorrow", "9", "March 9 90", ""]) assert.equal(parseYearDay(no), undefined, no);
});

test("how often: spans as people say them, back in the same words", () => {
  for (const [said, days] of [["3 weeks", 21], ["every other week", 14], ["monthly", 30], ["every month", 30], ["twice a year", 183], ["three times a year", 122], ["a couple of weeks", 14], ["quarter", 91], ["10 days", 10], ["once a week", 7], ["every 2 months.", 60]] as const) assert.equal(parseEvery(said), days, said);
  for (const no of ["sometimes", "0 days", "11 years", "zero weeks", "often", ""]) assert.equal(parseEvery(no), undefined, no);
  assert.deepEqual([21, 7, 30, 60, 10, 365, 1].map(sayEvery), ["3 weeks", "week", "month", "2 months", "10 days", "year", "1 day"]);
});

test("a day that is over: weekdays look back, never ahead", () => {
  const today = "2027-01-06"; // a Wednesday
  for (const [said, want] of [["today", today], ["yesterday", "2027-01-05"], ["last Monday", "2027-01-04"], ["Wednesday", "2026-12-30"], ["3 days ago", "2027-01-03"], ["two weeks ago", "2026-12-23"], ["last week", "2026-12-30"], ["Dec 20", "2026-12-20"], ["2027-01-02", "2027-01-02"]] as const) assert.equal(pastDay(said, today), want, said);
  for (const no of ["tomorrow", "2027-01-08", "soon"]) assert.equal(pastDay(no, today), undefined, no);
});

test("February 29 is the 28th where there is none, and the next day is never one that is over", () => {
  assert.equal(dayIn({ month: 2, day: 29 }, 2027), "2027-02-28");
  assert.equal(dayIn({ month: 2, day: 29 }, 2028), "2028-02-29");
  assert.equal(nextDay({ month: 3, day: 9 }, "2027-03-09"), "2027-03-09");
  assert.equal(nextDay({ month: 3, day: 9 }, "2027-03-10"), "2028-03-09");
  assert.equal(nextDay({ month: 1, day: 2 }, "2027-12-30"), "2028-01-02");
});

test("a date is said a week before and on the day at nine there, across the change of the clocks; after a stop only the last one, late ones said to be late", () => {
  const d = date({});
  assert.deepEqual(dateMoments(d, d.since, Z).slice(0, 3).map((t) => new Date(t).toISOString()), ["2027-03-02T14:00:00.000Z", "2027-03-09T14:00:00.000Z", "2028-03-02T14:00:00.000Z"]);
  assert.equal(new Date(dateMoments(date({ day: 20 }), d.since, Z)[1]!).toISOString(), "2027-03-20T13:00:00.000Z");
  assert.equal(dateDue(d, at("2027-03-02T13:59:00Z"), Z), undefined);
  assert.deepEqual(dateDue(d, at("2027-03-02T14:00:00Z"), Z), { on: "2027-03-09" });
  assert.equal(dateDue({ ...d, told: at("2027-03-02T14:00:01Z") }, at("2027-03-05T14:00:00Z"), Z), undefined);
  assert.deepEqual(dateDue(d, at("2027-03-11T14:00:00Z"), Z), { on: "2027-03-09" }, "two days late is still said");
  assert.deepEqual(dateDue(d, at("2027-04-20T14:00:00Z"), Z), {}, "six weeks late is only written off");
  assert.equal(dateDue({ ...d, outside: true }, at("2027-03-09T15:00:00Z"), Z), undefined);
  assert.match(peopleDue({ dates: [d], touch: [] }, at("2027-03-11T14:00:00Z"), Z)!.text, /Dana’s birthday was 2 days ago, Mar 9 \(I am late with this\)\./);
  const over = peopleDue({ dates: [d], touch: [] }, at("2027-04-20T14:00:00Z"), Z)!;
  assert.equal(over.text, "");
  assert.equal(over.said.dates[0]!.told, at("2027-04-20T14:00:00Z"));
  // New Year: the week before January 3 lies in the old year.
  assert.deepEqual(dateDue(date({ month: 1, day: 3, since: at("2027-12-01T00:00:00Z") }), at("2027-12-27T15:00:00Z"), Z), { on: "2028-01-03" });
});

test("the age and the years of an anniversary are said only when the first year is known", () => {
  assert.equal(dateLine(date({ year: 1990 }), "2027-03-09", "2027-03-03"), "Mar 9 (in 6 days): Dana’s birthday, turns 37");
  assert.equal(dateLine(date({}), "2027-03-09", "2027-03-09"), "Mar 9 (today): Dana’s birthday");
  assert.equal(dateLine(date({ label: "wedding anniversary", year: 2026 }), "2027-03-09", "2027-03-08"), "Mar 9 (tomorrow): Dana’s wedding anniversary, 1 year");
  assert.equal(dateLine({ ...date({ label: "car insurance", year: 2020 }), who: undefined } as unknown as KeptDate, "2028-01-09", "2027-12-31"), "Jan 9 (in 9 days): car insurance");
  assert.deepEqual(comingUp([date({}), date({ id: "d2", month: 3, day: 4 }), date({ id: "d3", month: 2, day: 28 })], "2027-03-01", 30).map((x) => x.date.id), ["d2", "d1"]);
});

test("keeping in touch: said when the time is over, once more after two weeks, then not until they were in touch", () => {
  const p: InTouch = { name: "Dana", everyDays: 21, since: at("2027-01-01T15:00:00Z") };
  const first = touchMoment(p, Z)!;
  assert.equal(new Date(first).toISOString(), "2027-01-22T14:00:00.000Z");
  const once = toldOf(p, first, Z), again = touchMoment(once, Z)!;
  assert.equal(again, first + 14 * DAY);
  const twice = toldOf(once, again, Z);
  assert.equal(touchMoment(twice, Z), undefined);
  const met = touched(twice, at("2027-02-20T18:00:00Z"), "lunch");
  assert.equal(dayAt(touchMoment(met, Z)!, Z), "2027-03-13");
  assert.equal(touched(met, at("2027-02-01T18:00:00Z"), "call"), met, "an older day changes nothing");
  assert.equal(touchMoment({ ...p, paused: true }, Z), undefined);
  // Put off: then, and counted as the first word about it, not the second.
  const off = { ...once, again: first + 5 * DAY };
  assert.equal(touchMoment(off, Z), first + 5 * DAY);
  assert.equal(toldOf(off, first + 5 * DAY, Z).twice, undefined);
});

// ---- the two tools, over a book in memory

const book = (now: { at: number }, start: People = nobody(), more: Partial<PeopleBook> = {}) => {
  let kept = start;
  const b: PeopleBook = { now: () => now.at, zone: () => Z, read: () => structuredClone(kept), write: (p) => { kept = p; }, person: (said) => ({ name: said }), own: () => true, asked: () => {}, ...more };
  const t = peopleTools(b), ctx = { signal: new AbortController().signal } as ToolContext;
  return { kept: () => kept, dates: async (i: unknown) => String(await t.dates.run(t.dates.input.parse(i) as never, ctx)), touch: async (i: unknown) => String(await t.touch.run(t.touch.input.parse(i) as never, ctx)) };
};

test("a birthday is kept, shown, changed and removed, and the answer names the days it is spoken of", async () => {
  const now = { at: at("2027-01-06T15:00:00Z") }, b = book(now);
  assert.equal(await b.dates({ action: "add", who: "Dana", date: "March 9" }), "Kept: Dana’s birthday, March 9 (in 62 days). I say so on Mar 2 and Mar 9 at 9 AM, and every year.");
  assert.match(await b.dates({ action: "add", who: "dana", what: "bday", date: "1990-03-09", remind_days_before: [1] }), /^Changed: dana’s birthday, March 9, 1990 .*on Mar 8 at 9 AM/);
  assert.equal(b.kept().dates.length, 1);
  assert.match(await b.dates({ action: "add", what: "passport renewal", date: "Jan 10", remind_days_before: [] }), /No reminder\./);
  assert.equal(await b.dates({ action: "show" }), "- Jan 10 (in 4 days): passport renewal (no reminder)\n- Mar 9 (in 62 days): dana’s birthday, turns 37");
  assert.equal(await b.dates({ action: "show", within_days: 30 }), "- Jan 10 (in 4 days): passport renewal (no reminder)");
  await assert.rejects(b.dates({ action: "remove", who: "Bob" }), /no “Bob”.*On it: dana’s birthday; passport renewal/);
  assert.equal(await b.dates({ action: "remove", who: "Dana" }), "Removed: dana’s birthday, March 9, 1990.");
  await assert.rejects(b.dates({ action: "add", who: "Dana", date: "sometime in spring" }), /no day of the year/);
  await assert.rejects(b.dates({ action: "add", date: "March 9" }), /whose day/);
  assert.match(await b.dates({ action: "add", who: "Eve", date: "Jan 6" }), /which is today\. I say so on Dec 30 and Jan 6, 2028/);
});

test("a date from what others wrote waits for his word: shown as such, never spoken of", async () => {
  const now = { at: at("2027-03-01T15:00:00Z") };
  let own = false;
  const b = book(now, nobody(), { own: () => own });
  assert.match(await b.dates({ action: "add", who: "Dana", date: "March 9" }), /No reminder until the user confirms/);
  assert.match(await b.dates({ action: "show" }), /not confirmed: no reminder/);
  assert.deepEqual(peopleMoments(b.kept(), Z), []);
  assert.deepEqual(peopleToday(b.kept(), now.at, Z), []);
  await assert.rejects(b.touch({ action: "set", who: "Dana", every: "3 weeks" }), /only what the user asks for himself/);
  own = true;
  assert.match(await b.dates({ action: "add", who: "Dana", date: "March 9" }), /I say so on Mar 2 and Mar 9/);
});

test("keep in touch: set, reminder, 'I talked to them', put off, pause", async () => {
  const now = { at: at("2027-01-01T15:00:00Z") }, met: string[] = [], b = book(now, nobody(), { met: (p, how) => { met.push(`${p.name} ${how}`); } });
  assert.match(await b.touch({ action: "set", who: "Dana", every: "every 3 weeks" }), /^On the list: Dana \(every 3 weeks; nothing recorded since Jan 1\)\. If I hear of nothing until then, I remind on Jan 22 at 9 AM\.$/);
  await b.touch({ action: "set", who: "Bob", every: "monthly" });
  now.at = peopleMoments(b.kept(), Z).sort((x, y) => x.at - y.at)[0]!.at;
  const due = peopleDue(b.kept(), now.at, Z)!;
  assert.equal(due.text, "Time to get in touch with Dana (every 3 weeks; nothing recorded since Jan 1). Say “I talked to Dana” or “snooze Dana a week”.");
  const c = book(now, due.said, { met: (p, how) => { met.push(`${p.name} ${how}`); } });
  assert.match(await c.touch({ action: "put_off", until: "Monday" }), /^Put off: Dana\. I say so again on Jan 25/);
  assert.match(await c.touch({ action: "put_off", who: "Bob", until: "3 days" }), /not due before/);
  assert.match(await c.touch({ action: "talked", by: "call" }), /^Written down: Dana, call\. The next reminder comes on Feb 12\.$/);
  assert.deepEqual(met, ["Dana call"]);
  assert.match(await c.touch({ action: "talked", who: "Dana", on: "last week" }), /a later day is written down already/);
  assert.match(await c.touch({ action: "pause", who: "Dana" }), /^Paused/);
  assert.match(await c.touch({ action: "show" }), /^Nobody is over their time\.\nThe others:\n- Bob .*next Jan 31\n- Dana .*paused$/);
  assert.match(await c.touch({ action: "resume", who: "Dana" }), /^Resumed: Dana \(every 3 weeks; last by call on Jan 22, today\)/);
  assert.match(await c.touch({ action: "remove", who: "Dana" }), /^Off the/);
  await assert.rejects(c.touch({ action: "talked" }), /say who/);
  await assert.rejects(c.touch({ action: "set", who: "Eve", every: "now and then" }), /no span/);
});

test("one morning is one text: dates first, then everybody who is over the time", () => {
  const p: People = { dates: [date({ day: 9 }), date({ id: "d2", who: "Eve", day: 2 })], touch: [{ name: "Bob", everyDays: 30, since: at("2027-01-01T15:00:00Z") }, { name: "Al", everyDays: 7, since: at("2027-01-01T15:00:00Z"), last: { at: at("2027-02-20T15:00:00Z"), how: "text" } }] };
  const due = peopleDue(p, at("2027-03-02T14:00:00Z"), Z)!;
  assert.equal(due.text, "- Eve’s birthday is today.\n- Dana’s birthday is in a week, Mar 9.\n\nTime to get in touch:\n- Bob (every month; nothing recorded since Jan 1)\n- Al (every week; last by text on Feb 20, 10 days ago)\nTell me whom you talked to, or “snooze Bob a week”.");
  assert.equal(peopleDue(due.said, at("2027-03-02T14:00:01Z"), Z), undefined);
  assert.deepEqual(peopleToday(p, at("2027-03-02T14:00:00Z"), Z).map((l) => l.split("(")[0]), ["Mar 2 ", "Mar 9 ", "Get in touch with Bob ", "Get in touch with Al "]);
});

test("what a message about these says, and what it does not", async () => {
  const { DAY_WORDS, TOUCH_WORDS } = await import("../../src/shared/people-words.ts");
  for (const yes of ["when is dana's birthday", "whose bday is next", "our anniversary is June 2", "my passport renewal is every year in May"]) assert.ok(DAY_WORDS.test(yes), yes);
  for (const yes of ["i want to stay in touch with Bob", "who have i not talked to in a while", "i haven't called my mom", "just called Dana", "had lunch with Sam", "i should catch up with Rita monthly", "spoke with Dana yesterday"]) assert.ok(TOUCH_WORDS.test(yes), yes);
  for (const no of ["what is the weather", "write an essay about the sea", "remind me at 5 to eat", "is the store open today"]) assert.ok(!DAY_WORDS.test(no) && !TOUCH_WORDS.test(no), no);
  const t = Date.now();
  for (const long of ["just called my ".repeat(4_000), "have not ".repeat(5_000), "a".repeat(60_000), "had a call with ".repeat(4_000)]) { DAY_WORDS.test(long); TOUCH_WORDS.test(long); }
  assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
});
