// Dates in the user's words, when a to-do is spoken of, free time, and calendar feeds (ADR-0421, ADR-0422). Pure functions, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayAt, dueNotice, momentsOf, momentOn, parseDue } from "../../src/shared/due.ts";
import { clashes, freeWindows, nearestStarts, parseBetween, sayWindows } from "../../src/shared/free-time.ts";
import { readFeed } from "../../src/shared/ics.ts";

const NY = "America/New_York";
const NOW = Date.parse("2026-12-26T15:00:00Z"); // Saturday, 10:00 in New York
const local = (t: number, zone = NY) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(new Date(t));

test("a due date in the user's words is the day they mean, by their own clock", () => {
  const cases: [string, string, number?][] = [
    ["2027-03-01", "2027-03-01"], ["March 1", "2027-03-01"], ["by March 1st", "2027-03-01"], ["1 March", "2027-03-01"], ["3/1", "2027-03-01"], ["Dec 28", "2026-12-28"],
    ["today", "2026-12-26"], ["tomorrow", "2026-12-27"], ["tomorrow 5pm", "2026-12-27", 17 * 60], ["tonight", "2026-12-26", 20 * 60], ["Friday", "2027-01-01"], ["next friday", "2027-01-01"],
    ["friday at 9:30am", "2027-01-01", 9 * 60 + 30], ["in 3 days", "2026-12-29"], ["in a week", "2027-01-02"], ["2027-01-08T15:00", "2027-01-08", 15 * 60], ["5pm", "2026-12-26", 17 * 60], ["9am", "2026-12-27", 9 * 60],
    ["end of the month", "2026-12-31"], ["noon tomorrow", "2026-12-27", 12 * 60], ["2027-01-08T20:00:00Z", "2027-01-08", 15 * 60],
  ];
  for (const [said, day, time] of cases) assert.deepEqual(parseDue(said, NOW, NY), { day, ...(time === undefined ? {} : { time }) }, said);
  for (const said of ["soon", "when I can", "after the trip", "2027-02-30", "13/45", "", "the 40th"]) assert.equal(parseDue(said, NOW, NY), undefined, said);
  // Late in the evening it is already tomorrow in UTC, and still today for them.
  assert.equal(parseDue("today", Date.parse("2026-12-27T03:00:00Z"), NY)!.day, "2026-12-26");
});

test("a to-do is spoken of the day before, on its day, and once when it is late", () => {
  const due = { day: "2027-03-15" }; // the clocks changed the day before
  const at = (x: Parameters<typeof momentsOf>[0]) => momentsOf(x, NY).map((t) => local(t));
  assert.deepEqual(at({ due, since: NOW }), ["2027-03-14 09:00", "2027-03-15 09:00", "2027-03-16 09:00"]);
  assert.deepEqual(at({ due, since: NOW, lead: 14 }), ["2027-03-01 09:00", "2027-03-15 09:00", "2027-03-16 09:00"]);
  assert.deepEqual(at({ due: { ...due, time: 17 * 60 }, since: NOW, lead: 0 }), ["2027-03-15 16:00", "2027-03-16 09:00"]);
  assert.deepEqual(at({ due, since: NOW, told: momentOn("2027-03-14", 540, NY) }), ["2027-03-15 09:00", "2027-03-16 09:00"], "what was said is not said again");
  assert.deepEqual(at({ due, since: NOW, told: momentOn("2027-03-14", 540, NY), again: momentOn("2027-03-17", 540, NY) }), ["2027-03-17 09:00"], "put off, nothing comes before");
  assert.deepEqual(at({ due: { day: "2026-12-26" }, since: NOW }), ["2026-12-26 18:00", "2026-12-27 09:00"], "added on its own day after nine");
  const now = momentOn("2027-03-14", 540, NY);
  assert.match(dueNotice([{ text: "renew passport", due }], now, NY), /^“renew passport” is due tomorrow\. Say “done”/);
  assert.match(dueNotice([{ text: "a", due: { day: "2027-03-13" } }, { text: "b", due: { day: "2027-03-14", time: 1020 } }], now, NY), /- “a” was due yesterday\n- “b” is due today at 5:00 PM/);
});

test("free time is what no event touches, inside the hours asked for", () => {
  const at = (d: string, h: number) => momentOn(d, h * 60, NY), mon = "2026-12-28";
  const busy = [{ start: at(mon, 9), end: at(mon, 10) }, { start: at(mon, 9.5), end: at(mon, 11) }, { start: at(mon, 15), end: at(mon, 16) }];
  const search = { from: at(mon, 0), days: 2, zone: NY, between: [9 * 60, 17 * 60] as const, minutes: 60 };
  const got = freeWindows(busy, search);
  assert.deepEqual(got.map((w) => [local(w.start), local(w.end)]), [["2026-12-28 11:00", "2026-12-28 15:00"], ["2026-12-28 16:00", "2026-12-28 17:00"], ["2026-12-29 09:00", "2026-12-29 17:00"]]);
  assert.deepEqual(freeWindows(busy, { ...search, gap: 30, days: 1 }).map((w) => local(w.start)), ["2026-12-28 11:30"]);
  assert.equal(freeWindows([], { ...search, from: at("2026-12-26", 10), weekdaysOnly: true }).length, 0, "Saturday and Sunday");
  assert.equal(local(freeWindows([], { ...search, from: at(mon, 10) + 7 * 60_000, days: 1 })[0]!.start), "2026-12-28 10:15");
  assert.equal(clashes(busy).length, 1);
  assert.deepEqual(clashes([{ start: 0, end: 5 }, { start: 5, end: 9 }]), [], "one after the other is no clash");
  assert.deepEqual(nearestStarts(got, at(mon, 9), 60).map((t) => local(t)), ["2026-12-28 11:00", "2026-12-28 16:00", "2026-12-29 09:00"]);
  assert.match(sayWindows(got, NY, [540, 1020]), /^Mon, Dec 28: 11:00.AM to 3:00.PM, 4:00.PM to 5:00.PM\nTue, Dec 29: free all day/);
  assert.deepEqual(parseBetween("1pm-5pm"), [780, 1020]);
  assert.equal(parseBetween("17:00-13:00"), undefined);
});

const ics = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e.split("|"), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
test("a calendar feed gives its events with the repeating ones, by the clock of each", () => {
  const from = Date.parse("2027-03-08T00:00:00Z"), to = Date.parse("2027-03-22T00:00:00Z");
  const read = (...e: string[]) => readFeed(ics(...e), from, to, NY);
  const weekly = "UID:a|SUMMARY:Standup\\, daily|DTSTART;TZID=America/New_York:20260105T090000|DTEND;TZID=America/New_York:20260105T093000|RRULE:FREQ=WEEKLY;BYDAY=MO,WE|EXDATE;TZID=America/New_York:20270310T090000";
  const moved = "UID:a|SUMMARY:Standup moved|RECURRENCE-ID;TZID=America/New_York:20270315T090000|DTSTART;TZID=America/New_York:20270316T140000|DTEND;TZID=America/New_York:20270316T143000";
  assert.deepEqual(read(weekly, moved).events.map((e) => [local(e.start), e.title]), [["2027-03-08 09:00", "Standup, daily"], ["2027-03-16 14:00", "Standup moved"], ["2027-03-17 09:00", "Standup, daily"]]);
  assert.deepEqual(read("UID:b|SUMMARY:Day off|DTSTART;VALUE=DATE:20270312|DTEND;VALUE=DATE:20270313").events.map((e) => [dayAt(e.start, NY), e.allDay]), [["2027-03-12", true]]);
  assert.equal(read("UID:c|SUMMARY:x|STATUS:CANCELLED|DTSTART:20270312T100000Z|DTEND:20270312T110000Z").events.length, 0);
  assert.equal(read("UID:d|SUMMARY:x|TRANSP:TRANSPARENT|DTSTART:20270312T100000Z|DURATION:PT45M").events[0]!.free, true);
  assert.equal(read("UID:e|SUMMARY:x|DTSTART;TZID=Pacific Standard Time:20270312T100000|DURATION:PT45M").events[0]!.start, Date.parse("2027-03-12T18:00:00Z"));
  assert.equal(read("UID:f|SUMMARY:x|DTSTART:20270101T100000Z|DTEND:20270101T110000Z|RRULE:FREQ=DAILY;COUNT=3").events.length, 0, "it ended in January");
  const odd = read("UID:g|SUMMARY:x|DTSTART:20270101T100000Z|DTEND:20270101T110000Z|RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU");
  assert.ok(odd.unsure >= 1 || odd.events.length > 0, "a rule it cannot read is counted, not dropped in silence");
  // A daily event since 1990 costs nothing.
  const began = Date.now();
  assert.equal(read("UID:h|SUMMARY:x|DTSTART:19900101T100000Z|DTEND:19900101T110000Z|RRULE:FREQ=DAILY").events.length, 14);
  // Nor does a feed made to keep this process busy.
  const many = readFeed(ics(...Array.from({ length: 3_000 }, (_, i) => `UID:m${i}|SUMMARY:x|DTSTART:19900101T100000Z|DTEND:19900101T110000Z|RRULE:FREQ=DAILY;COUNT=30000`)), from, to, NY);
  assert.ok(many.unsure > 0, "what was not worked out is counted");
  assert.ok(Date.now() - began < 3_000, `${Date.now() - began} ms`);
});
