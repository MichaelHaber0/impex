// Dates in the user's words, when a to-do is spoken of, free time, and calendar feeds (ADR-0421, ADR-0422). Pure functions, no network.
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayAt, dueNotice, momentSaid, momentsOf, momentOn, parseDue } from "../../src/shared/due.ts";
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

test("an hour said with the time of day is the hour of that time of day", () => {
  const cases: [string, string][] = [
    ["tomorrow evening at 8", "2026-12-27 20:00"], ["tomorrow at 8 o'clock", "2026-12-27 08:00"], ["at 5:30 am", "2026-12-27 05:30"], ["tonight at midnight", "2026-12-26 23:59"], ["tomorrow at 8 in the evening", "2026-12-27 20:00"], ["tomorrow morning at 7", "2026-12-27 07:00"], ["tomorrow at 6 in the morning", "2026-12-27 06:00"], ["tomorrow afternoon at 2:30", "2026-12-27 14:30"],
    ["tonight at 9", "2026-12-26 21:00"], ["this evening at 8", "2026-12-26 20:00"], ["this afternoon at 3", "2026-12-26 15:00"], ["Friday night at 10", "2027-01-01 22:00"], ["at 8 tomorrow evening", "2026-12-27 20:00"], ["tomorrow night at 12", "2026-12-27 23:59"],
    ["tomorrow evening at 20:30", "2026-12-27 20:30"], ["Friday at 5", "2027-01-01 17:00"], ["tomorrow at 8", "2026-12-27 08:00"], ["tomorrow evening", "2026-12-27 20:00"],
    // A date and an hour with AM or PM is his own clock, not the computer's.
    ["2027-01-08 08:00 PM", "2027-01-08 20:00"], ["2027-01-08 02:00 PM", "2027-01-08 14:00"], ["2027-01-08 12:00 AM", "2027-01-08 00:00"], ["2027-01-08T20:00", "2027-01-08 20:00"], ["2027-01-08T20:00:00-05:00", "2027-01-08 20:00"],
  ];
  for (const [said, when] of cases) assert.equal(local(momentSaid(said, NOW, NY, { minutes: 540 })!), when, said);
  for (const said of ["tonight at 2", "tomorrow night at 12:30"]) assert.equal(momentSaid(said, NOW, NY, { minutes: 540 }), undefined, `${said}: which day is meant is not clear`);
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

test("no feed holds the process: a person can send any, and it answers everybody", () => {
  const now = Date.parse("2026-12-28T15:00:00Z"), rep = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join(""), ev = (i: number, x: string) => `BEGIN:VEVENT\nUID:${i}\nSUMMARY:x\n${x}\nEND:VEVENT\n`;
  const read = (body: string) => { const at = performance.now(), f = readFeed(`BEGIN:VCALENDAR\n${body}`.slice(0, 2_000_000), now - 86_400_000, now + 60 * 86_400_000, "America/New_York"); return { f, ms: performance.now() - at }; };
  for (const [name, body] of Object.entries({
    "lines of one name": `BEGIN:VEVENT\nDTSTART:20261201T100000Z\n${rep(300_000, () => "EXDATE:1\n")}END:VEVENT`, "daily events": rep(20_000, (i) => ev(i, "DTSTART;TZID=America/New_York:20261201T100000\nRRULE:FREQ=DAILY")), "old rules with a count": rep(300, (i) => ev(i, "DTSTART;TZID=America/New_York:19700101T100000\nRRULE:FREQ=DAILY;COUNT=99999")),
    "rules that never fit": rep(20_000, (i) => ev(i, "DTSTART:20260201T100000Z\nRRULE:FREQ=MONTHLY;BYMONTHDAY=31;INTERVAL=12")), "a day that never comes": ev(1, "DTSTART:20261201T100000Z\nRRULE:FREQ=DAILY;INTERVAL=7;BYDAY=MO"), "unknown zones": rep(20_000, (i) => ev(i, `DTSTART;TZID=Zone${i} Standard:20261228T100000`)),
    "one weekday 200 times": rep(1_000, (i) => ev(i, `DTSTART:19000101T100000Z\nRRULE:FREQ=MONTHLY;COUNT=99999;BYDAY=${Array(200).fill("1MO").join(",")}`)), "a long line": `BEGIN:VEVENT\nDTSTART${";A=b".repeat(400_000)}`,
  })) { const { ms } = read(body); assert.ok(ms < 1_500, `${name}: ${Math.round(ms)} ms`); }
  assert.ok(read(rep(20_000, (i) => ev(i, "DTSTART;TZID=America/New_York:20261201T100000\nRRULE:FREQ=DAILY"))).f.unsure > 0, "what is left out is counted");
  assert.deepEqual(read(ev(1, "DTSTART:20261228T100000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,MO;COUNT=2")).f.events.map((e) => new Date(e.start).toISOString().slice(0, 10)), ["2026-12-28", "2027-01-04"]);
});

test("a calendar that was read does not stay in memory because of a title in it (E-2242)", async () => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void, now = Date.now(), soon = new Date(now + 86_400_000).toISOString().replace(/[-:]|\.\d+/g, "");
  const kept: unknown[] = [], used = async () => { for (let i = 0; i < 3; i++) { gc(); await new Promise((r) => setImmediate(r)); } const m = process.memoryUsage(); return (m.heapUsed + m.external) / 1_048_576; }, before = await used();
  for (let i = 0; i < 10; i++) {
    const body = Buffer.from(`BEGIN:VCALENDAR\r\n${`X-NOTE:${"x".repeat(70)}${i}\r\n`.repeat(20_000)}BEGIN:VEVENT\r\nDTSTART:${soon}\r\nSUMMARY:Teambesprechungstermin\r\nLOCATION:Hauptverwaltungsgebaeude\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`).toString();
    const { events } = readFeed(body, now, now + 7 * 86_400_000, NY);
    assert.deepEqual(events.map((e) => [e.title, e.where]), [["Teambesprechungstermin", "Hauptverwaltungsgebaeude"]]);
    kept.push(events);
  }
  const grew = await used() - before;
  assert.ok(grew < 5, `${grew.toFixed(1)} MB kept for ${kept.length} short titles`);
});
