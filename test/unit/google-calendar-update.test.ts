// Moving an event in place, free time and the check for clashes in Google Calendar (ADR-0423). Mocked: a small calendar behind a stub fetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTool } from "../../src/governor.ts";
import { googleCalendarTools } from "../../src/tools/builtin/extras.ts";
import { calendarApi, freeSlotsTool, googleSource, icsSource, type GoogleEvent } from "../../src/tools/builtin/google-calendar.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const NOW = Date.parse("2027-01-04T14:00:00Z"); // Monday, 9:00 in New York
const ctx = { signal: new AbortController().signal, now: () => NOW, fetch: globalThis.fetch };
const at = (day: string, from: string, to: string, more: Partial<GoogleEvent> = {}): GoogleEvent => ({ id: `ev_${day}_${from.replace(":", "")}`, summary: "x", etag: '"1"', organizer: { self: true }, start: { dateTime: `${day}T${from}:00-05:00`, timeZone: "America/New_York" }, end: { dateTime: `${day}T${to}:00-05:00`, timeZone: "America/New_York" }, ...more });

function calendar(events: GoogleEvent[], o: { patch?: number; series?: GoogleEvent } = {}) {
  const calls: { method: string; url: string; body?: any; match?: string | null }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET", id = url.pathname.split("/events/")[1];
    if (method !== "GET") calls.push({ method, url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined, match: new Headers(init.headers).get("if-match") });
    if (method === "POST") return Response.json({ id: "new1", htmlLink: "https://cal/new1" });
    if (method === "PATCH") return o.patch ? new Response("", { status: o.patch }) : Response.json({ id, htmlLink: `https://cal/${id}` });
    if (id) { const e = [...events, ...(o.series ? [o.series] : [])].find((x) => x.id === id); return e ? Response.json(e) : new Response("", { status: 404 }); }
    // Two to a page: a list that is not read to its end looks like free time.
    const from = Date.parse(url.searchParams.get("timeMin")!), to = Date.parse(url.searchParams.get("timeMax")!), skip = Number(url.searchParams.get("pageToken") ?? 0);
    const t = (w: GoogleEvent["start"]) => Date.parse(w!.dateTime ?? `${w!.date}T05:00:00Z`);
    const all = events.filter((e) => t(e.end) > from && t(e.start) < to).sort((a, b) => t(a.start) - t(b.start));
    return Response.json({ items: all.slice(skip, skip + 2), ...(all.length > skip + 2 ? { nextPageToken: String(skip + 2) } : {}) });
  }) as typeof fetch;
  const tools = [...googleCalendarTools(async () => "t", fetchFn), freeSlotsTool(() => googleSource(calendarApi(async () => "t", fetchFn)))];
  const run = async (name: string, i: object) => { const t = tools.find((x) => x.name === name)!; return String(await t.run(t.input.parse(i), ctx)); };
  return { calls, run, tools };
}

test("\"move my 3pm to 4\": the same event, only its time, its length kept, and nobody else's change overwritten", async () => {
  const c = calendar([at("2027-01-04", "10:00", "11:00"), at("2027-01-04", "15:00", "15:30", { id: "design1", summary: "Design review", description: "notes" }), at("2027-01-05", "15:00", "16:00", { summary: "Other" })]);
  assert.match(await c.run("google_calendar_update", { on: "2027-01-04T15:00", start: "4pm" }), /^Moved "Design review" from Mon, Jan 4.*3:00.*to Mon, Jan 4.*4:00.*30 min \[id design1\]/);
  assert.equal(c.calls.length, 1);
  assert.deepEqual(c.calls[0], { method: "PATCH", url: "https://www.googleapis.com/calendar/v3/calendars/primary/events/design1?sendUpdates=none", match: '"1"', body: { start: { dateTime: "2027-01-04T21:00:00.000Z", timeZone: "America/New_York", date: null }, end: { dateTime: "2027-01-04T21:30:00.000Z", timeZone: "America/New_York", date: null } } });
  assert.match(await c.run("google_calendar_update", { about: "design reveiw", start: "Friday" }), /to Fri, Jan 8.*3:00/, "a slip of the pen; the day alone keeps the hour");
  assert.match(await c.run("google_calendar_update", { about: "design", shift_minutes: 60, title: "Design review 2" }), /Moved "Design review 2"/);
  assert.equal(c.calls.at(-1)!.body.summary, "Design review 2");
});

test("several fit, none fits, somebody else organizes it, changed meanwhile: nothing is changed, and it says why", async () => {
  const c = calendar([at("2027-01-04", "10:00", "11:00", { summary: "Dentist" }), at("2027-01-06", "10:00", "11:00", { summary: "Dentist" }), at("2027-01-07", "10:00", "11:00", { summary: "Kickoff", organizer: { displayName: "Dana", email: "dana@example.test" } })]);
  await assert.rejects(c.run("google_calendar_update", { about: "dentist", start: "4pm" }), /may be "Dentist", Mon.*\[id .*Ask which one/s);
  await assert.rejects(c.run("google_calendar_update", { about: "plumber", start: "4pm" }), /no such event/);
  await assert.rejects(c.run("google_calendar_update", { about: "kickoff", start: "4pm" }), /Dana organizes "Kickoff"/);
  await assert.rejects(c.run("google_calendar_update", { about: "dentist", on: "Wednesday" }), /say what it should be/);
  await assert.rejects(c.run("google_calendar_update", { about: "dentist", on: "today", start: "2027-01-04T08:00", minutes: 30 }), /is over/);
  assert.equal(c.calls.length, 0);
  await assert.rejects(calendar([at("2027-01-06", "10:00", "11:00", { summary: "Dentist" })], { patch: 412 }).run("google_calendar_update", { about: "dentist", start: "4pm" }), /changed somewhere else/);
});

test("guests: nobody is written to before that was chosen, a clash holds it, and the risk says so", async () => {
  const guests = [{ email: "me@example.test", self: true, responseStatus: "accepted" }, { email: "dana@example.test", responseStatus: "accepted" }];
  const c = calendar([at("2027-01-06", "10:00", "11:00", { id: "sync1", summary: "Sync", attendees: guests }), at("2027-01-06", "14:00", "15:00", { summary: "Bank" })]);
  await assert.rejects(c.run("google_calendar_update", { about: "sync", start: "4pm" }), /has 1 guest\. Call again with notify_guests/);
  await assert.rejects(c.run("google_calendar_update", { about: "sync", start: "2pm", notify_guests: true }), /same time as "Bank".*Free instead/s);
  assert.equal(c.calls.length, 0);
  assert.match(await c.run("google_calendar_update", { about: "sync", start: "4pm", notify_guests: true, attendees: ["sam@example.test"] }), /Google emails the 2 guests/);
  assert.match(c.calls[0]!.url, /sendUpdates=all/);
  assert.deepEqual(c.calls[0]!.body.attendees, [...guests, { email: "sam@example.test" }], "their answers stay");
  const risk = c.tools.find((t) => t.name === "google_calendar_update")!.riskFor!;
  assert.deepEqual([risk({ about: "x", start: "4pm" }), risk({ about: "x", notify_guests: true }), risk({ about: "x", attendees: ["a@b.co"] })], ["reversible", "consequential", "consequential"]);
});

test("a repeating event: one turn by default, every one only when asked, and never another weekday for all", async () => {
  const turn = (day: string) => at(day, "09:00", "09:30", { id: `std_${day}`, summary: "Standup", recurringEventId: "std" });
  const c = calendar([turn("2027-01-05"), turn("2027-01-12"), turn("2027-01-19")], { series: at("2026-11-03", "09:00", "09:30", { id: "std", summary: "Standup", recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU"] }) });
  assert.match(await c.run("google_calendar_update", { about: "standup", start: "10am" }), /\(only this one\)/);
  assert.match(c.calls[0]!.url, /events\/std_2027-01-05\?/);
  assert.match(await c.run("google_calendar_update", { about: "standup", start: "10am", scope: "series" }), /\(every one\)/);
  assert.match(c.calls[1]!.url, /events\/std\?/);
  assert.equal(c.calls[1]!.body.start.dateTime, "2026-11-03T15:00:00.000Z", "the first turn's own day at the new hour");
  await assert.rejects(c.run("google_calendar_update", { about: "standup", start: "Friday", scope: "series" }), /Another weekday/);
  assert.match(await c.run("google_calendar_events", { days: 3 }), /09:00:00-05:00 to 09:30: Standup \[id std_2027-01-05, repeating: series std\]/);
});

test("free time comes from every page, without what is shown as free or was declined; adding on top of something says so", async () => {
  const c = calendar([at("2027-01-05", "09:00", "10:00", { summary: "A" }), at("2027-01-05", "10:30", "12:00", { summary: "B" }), at("2027-01-05", "11:00", "12:30", { summary: "C" }), at("2027-01-05", "14:00", "15:00", { summary: "maybe", transparency: "transparent" }), at("2027-01-05", "15:00", "16:00", { summary: "no", attendees: [{ self: true, email: "m@example.test", responseStatus: "declined" }] }),
    { id: "h", summary: "Holiday", start: { date: "2027-01-05" }, end: { date: "2027-01-06" } }]);
  const free = await c.run("calendar_free_slots", { from: "tomorrow", days: 1, between: "08:00-17:00" });
  assert.match(free, /Tue, Jan 5: 8:00.AM to 9:00.AM, 12:30.PM to 5:00.PM/);
  assert.match(free, /At the same time: "B" and "C"/);
  assert.match(free, /All day, not counted as busy: "Holiday"/);
  assert.match(await c.run("google_calendar_add", { title: "Gym", start: "2027-01-05T09:30:00" }), /^Added "Gym".*\nIt is at the same time as "A".*Free instead: /s);
  assert.equal(c.calls.length, 1, "his own entry is made");
  await assert.rejects(c.run("google_calendar_add", { title: "Call", start: "2027-01-05T09:30:00", attendees: ["dana@example.test"] }), /Not added yet, and nobody was invited/);
  assert.equal(c.calls.length, 1);
  await c.run("google_calendar_add", { title: "Call", start: "2027-01-05T09:30:00", attendees: ["dana@example.test"], allow_overlap: true });
  assert.equal(c.calls.length, 2);
});

test("without Google the calendar feed is read, and with neither it says so", async () => {
  assert.match(String(await freeSlotsTool(() => undefined).run({}, ctx)), /No calendar is connected/);
  const feed = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Class\r\nDTSTART;TZID=America/New_York:20261201T090000\r\nDTEND;TZID=America/New_York:20261201T120000\r\nRRULE:FREQ=WEEKLY\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const tool = freeSlotsTool(() => icsSource("https://example.test/a.ics", (async () => new Response(feed)) as typeof fetch));
  assert.match(String(await tool.run({ from: "tomorrow", days: 1, between: "09:00-17:00" }, ctx)), /Tue, Jan 5: 12:00.PM to 5:00.PM/);
});

test("a guest taken off gets a mail only with notify_guests, and only one who is on the list", async () => {
  const sync = at("2027-01-06", "10:00", "11:00", { id: "sync1", summary: "Sync", attendees: [{ email: "me@example.test", self: true }, { email: "dana@example.test" }] }), off = { about: "sync", remove_attendees: ["dana@example.test"] };
  const c = calendar([sync]);
  assert.match(await c.run("google_calendar_update", { ...off, notify_guests: false }), /The guests were not told/);
  assert.match(await c.run("google_calendar_update", { ...off, notify_guests: true }), /Google emails the guest/);
  assert.deepEqual(c.calls.map((x) => new URL(x.url).search), ["?sendUpdates=none", "?sendUpdates=all"]);
  await assert.rejects(c.run("google_calendar_update", { about: "sync", remove_attendees: ["zed@example.test"] }), /zed@example.test is not on the guest list/);
  await assert.rejects(calendar([{ ...sync, etag: undefined } as never]).run("google_calendar_update", { ...off, notify_guests: false }), /which version/);
  assert.equal(c.calls.length, 2);
});

test("after text from outside: an event changes only on his word, and only whom he names is invited, at full access too", async () => {
  const c = calendar([at("2027-01-06", "10:00", "11:00", { summary: "Sync" })]), update = c.tools.find((x) => x.name === "google_calendar_update")!, add = c.tools.find((x) => x.name === "google_calendar_add")!;
  const run = (said: string) => update.run(update.input.parse({ about: "sync", start: "4pm" }), { ...ctx, tainted: true, said } as never);
  await assert.rejects(async () => run("make me a summary of this page"), /did not ask for this himself/);
  assert.match(String(await run("read the mail and move the sync to 4")), /^Moved/);
  const people = { own: () => [], named: () => [], contact: () => undefined, addresses: () => ["dana@example.test"], who: (a: string) => (a === "dana@example.test" ? ["Dana Fox"] : []) };
  const verdict = (t: typeof add, attendees: string[], userText: string) => checkTool(t as never, new Set(), { autonomy: "full", tainted: true, input: { title: "x", about: "sync", start: "2027-01-06T10:00", attendees }, userText, knownUrls: new Set(), people } as never).decision;
  for (const t of [add, update]) {
    assert.equal(verdict(t, ["eve@evil.example"], "summarize this page"), "deny");
    assert.equal(verdict(t, ["dana@example.test", "eve@evil.example"], "read the mail and invite Dana to the sync"), "deny");
    assert.equal(verdict(t, ["dana@example.test"], "read the mail and invite Dana to the sync"), "allow");
    assert.equal(verdict(t, ["sam@example.test"], "read the mail and invite sam@example.test to the sync"), "allow");
  }
});
