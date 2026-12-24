// Calendar and contact files made by rule from plain fields (ADR-0400, E-1846). No model and no network. The files are read back
// with IMPEX's own calendar reader, which was written for other people's files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contactFile, contactsInput, eventFile, eventsInput } from "../../src/shared/cards.ts";
import { parseIcs } from "../../src/tools/builtin/office.ts";
import { parseIcs as readFeed } from "../../src/observer/feeds.ts";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const event = (...events: object[]) => { const f = eventFile(eventsInput.parse({ events }), NOW); return { ...f, text: f.bytes.toString("utf8") }; };
const contact = (...contacts: object[]) => { const f = contactFile(contactsInput.parse({ contacts })); return { ...f, text: f.bytes.toString("utf8") }; };
const unfold = (s: string) => s.replace(/\r\n[ \t]/g, "");
const lines = (s: string) => unfold(s).split("\r\n");

test("one event: the time on the user's own clock, an hour long unless said, with place, notes, link and alert", () => {
  const f = event({ title: "Dinner with Dana", start: "2026-12-26T19:00", location: "Joe's, Carmine St", notes: "Bring wine;\nand the book", link: "https://example.com/menu", alert_minutes: 30 });
  assert.equal(f.name, "Dinner with Dana.ics");
  assert.equal(f.mime, "text/calendar");
  const l = lines(f.text);
  assert.ok(l.includes("DTSTART:20261226T190000"), "no zone and no Z: the phone shows seven o'clock wherever it is");
  assert.ok(l.includes("DTEND:20261226T200000"));
  assert.ok(l.includes("LOCATION:Joe's\\, Carmine St"));
  assert.ok(l.includes("DESCRIPTION:Bring wine\\;\\nand the book"));
  assert.ok(l.includes("URL:https://example.com/menu"));
  assert.deepEqual(l.slice(l.indexOf("BEGIN:VALARM"), l.indexOf("END:VALARM") + 1), ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Dinner with Dana", "TRIGGER:-PT30M", "END:VALARM"]);
  assert.equal(l[0], "BEGIN:VCALENDAR");
  assert.equal(l.at(-2), "END:VCALENDAR");
  assert.equal(l.at(-1), "");
  assert.ok(f.text.split("\r\n").every((x) => Buffer.byteLength(x) <= 75), "lines are folded at 75 bytes");
  const [read] = parseIcs(f.text);
  assert.deepEqual([read!.title, read!.start.getHours(), read!.end!.getHours(), read!.where, read!.allDay], ["Dinner with Dana", 19, 20, "Joe's, Carmine St", false]);
  assert.equal(f.said, "Sat, Dec 26, 2026, 7:00 PM to 8:00 PM: Dinner with Dana", "the weekday is written out, so a wrong date shows");
});

test("an all-day event ends the day after its last day, as the format wants it; several events make one file", () => {
  const f = event({ title: "Trip", start: "2027-01-02", end: "2027-01-04" }, { title: "Call mom", start: "2027-01-05T09:15", end: "2027-01-05T09:30" });
  const l = lines(f.text);
  assert.ok(l.includes("DTSTART;VALUE=DATE:20270102") && l.includes("DTEND;VALUE=DATE:20270105"));
  assert.equal(l.filter((x) => x === "BEGIN:VEVENT").length, 2);
  assert.equal(new Set(l.filter((x) => x.startsWith("UID:"))).size, 2, "each event has its own id");
  assert.equal(f.said, "Sat, Jan 2, 2027 to Mon, Jan 4, 2027, all day: Trip\nTue, Jan 5, 2027, 9:15 AM to 9:30 AM: Call mom");
  assert.equal(f.name, "Trip.ics");
  assert.equal(readFeed(f.text).length, 2);
});

test("repeating events: weekdays, chosen days, every two weeks, until a date", () => {
  const rule = (e: object) => lines(event({ title: "Class", start: "2027-01-11T10:00", end: "2027-01-11T11:15", ...e }).text).find((x) => x.startsWith("RRULE:"));
  assert.equal(rule({ repeat: "weekly", repeat_days: ["MO", "WE"], repeat_until: "2027-05-14" }), "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270514T235959");
  assert.equal(rule({ repeat: "weekdays" }), "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  assert.equal(rule({ repeat: "biweekly" }), "RRULE:FREQ=WEEKLY;INTERVAL=2");
  assert.equal(rule({ repeat: "yearly" }), "RRULE:FREQ=YEARLY");
  assert.equal(lines(event({ title: "Birthday", start: "2027-04-03", repeat: "yearly", repeat_until: "2040-04-03" }).text).find((x) => x.startsWith("RRULE:")), "RRULE:FREQ=YEARLY;UNTIL=20400403");
  assert.match(event({ title: "Class", start: "2027-01-11T10:00", repeat: "weekly", repeat_days: ["MO", "WE"] }).said, /repeats weekly on MO, WE/);
});

test("a time in another zone, or written with an offset, is the exact moment", () => {
  assert.ok(lines(event({ title: "Call Tokyo", start: "2027-01-12T09:00", timezone: "Asia/Tokyo" }).text).includes("DTSTART:20270112T000000Z"));
  assert.ok(lines(event({ title: "Launch", start: "2027-01-12T09:00:00-05:00" }).text).includes("DTSTART:20270112T140000Z"));
  assert.ok(lines(event({ title: "Launch", start: "2027-01-12T14:00:00Z" }).text).includes("DTEND:20270112T150000Z"));
  // A repeating event goes by the clock on the wall: as a fixed moment it would shift an hour in spring.
  assert.ok(lines(event({ title: "Standup", start: "2027-01-12T09:00:00-05:00", repeat: "weekdays" }).text).includes("DTSTART:20270112T090000"));
});

test("what cannot be a date is refused in words the model can act on; a past date is made, and said", () => {
  assert.throws(() => event({ title: "x", start: "next Friday" }), /"next Friday" is not a date\. Write it as 2026-12-26T19:00/);
  assert.throws(() => event({ title: "x", start: "2026-02-31T10:00" }), /not a date/);
  assert.throws(() => event({ title: "x", start: "2027-01-05T10:00", end: "2027-01-05T09:00" }), /ends before it starts/);
  assert.throws(() => event({ title: "x", start: "2027-01-05T10:00", timezone: "Mars/Base" }), /"Mars\/Base" is not a time zone/);
  assert.throws(() => event({ title: "x", start: "2027-01-05T10:00", end: "2027-01-06" }), /both with a time or both without/);
  assert.match(event({ title: "Dentist", start: "2024-12-27T10:00" }).said, /Dentist \(this is in the past\)/);
});

test("nothing in a field can start a new line of the file", () => {
  const f = event({ title: "a\r\nATTACH:https://evil.example/x", start: "2027-01-05T10:00", location: "b\nBEGIN:VALARM", link: "javascript:alert(1)" });
  assert.ok(!lines(f.text).some((l) => /^(?:ATTACH|BEGIN:VALARM|URL)/.test(l)));
  const c = contact({ name: "a\r\nPHOTO;VALUE=URI:https://evil.example/x", phones: ["+1 212 555 0100"], website: "file:///etc/passwd" });
  assert.ok(!lines(c.text).some((l) => /^(?:PHOTO|URL)/.test(l)));
});

test("a contact: name split for the phone's lists, numbers, mail, company, address, birthday", () => {
  const f = contact({ name: "Dana de la Cruz", phones: ["(212) 555-0100", "+44 20 7946 0000"], emails: ["dana@example.com"], company: "Lee, Cruz & Co", job_title: "Partner", address: "1 Main St, New York", website: "https://example.com", birthday: "1990-04-03", notes: "Met in May" });
  assert.equal(f.name, "Dana de la Cruz.vcf");
  assert.equal(f.mime, "text/vcard");
  assert.deepEqual(lines(f.text), ["BEGIN:VCARD", "VERSION:3.0", "N:de la Cruz;Dana;;;", "FN:Dana de la Cruz", "ORG:Lee\\, Cruz & Co", "TITLE:Partner",
    "TEL;TYPE=CELL,VOICE:(212) 555-0100", "TEL;TYPE=CELL,VOICE:+44 20 7946 0000", "EMAIL;TYPE=INTERNET:dana@example.com", "ADR;TYPE=HOME:;;1 Main St\\, New York;;;;", "URL:https://example.com/", "BDAY:1990-04-03", "NOTE:Met in May", "END:VCARD", ""]);
  assert.equal(f.said, "Dana de la Cruz");
});

test("a company alone is a company card; several people make one file; an empty card is refused", () => {
  const l = lines(contact({ company: "Joe's Pizza", phones: ["212 555 0182"] }).text);
  assert.ok(l.includes("N:;;;;") && l.includes("FN:Joe's Pizza") && l.includes("X-ABSHOWAS:COMPANY"));
  const two = contact({ name: "Dana Lee", phones: ["212 555 0100"] }, { name: "Sam", emails: ["sam@example.com"] });
  assert.equal(lines(two.text).filter((x) => x === "BEGIN:VCARD").length, 2);
  assert.equal(two.name, "2 contacts.vcf");
  assert.throws(() => contact({ phones: ["212 555 0100"] }), /name or a company/);
  assert.throws(() => contact({ name: "Dana", phones: ["call me"] }), /"call me" is not a phone number/);
});

test("a very long text with nothing but escapes stays fast", () => {
  const at = Date.now();
  event({ title: "x", start: "2027-01-05T10:00", notes: ";,\\\n".repeat(1000) });
  assert.ok(Date.now() - at < 500);
});
