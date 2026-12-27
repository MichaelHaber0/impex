// E-2323 (GitHub 241): what is known before a meeting. Mocked: Google Calendar, the mailbox and the models.
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { Mail, MailThread, ThreadMail } from "../../src/email/gmail.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { joinLink, type GoogleEvent } from "../../src/tools/builtin/google-calendar.ts";
import { whichMeeting, type Meeting } from "../../src/tools/builtin/meeting-prep.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const GROUPS = ["schedule", "email", "contacts", "meetings"].map((name) => ({ name, description: "", tools: [] }));
process.env.IMPEX_TIMEZONE = "America/New_York";
const Z = "America/New_York", NOW = Date.parse("2026-12-28T17:00:00Z"), DAY = 86_400_000; // Monday noon in New York
const ME = "michael@gmail.com", DANA = "Dana Lee <dana@acme.example>";
const at = (day: string, from: string, to: string, more: Partial<GoogleEvent>): GoogleEvent => ({ id: `e${Math.random().toString(36).slice(2, 8)}`, start: { dateTime: `${day}T${from}:00-05:00` }, end: { dateTime: `${day}T${to}:00-05:00` }, ...more });
let n = 0;
const msg = (from: string, to: string, days: number, snippet: string, o: Partial<ThreadMail> = {}): ThreadMail => ({ id: `m${++n}`, from, to, cc: "", subject: "Quote", snippet, at: NOW - days * DAY, labels: from === ME ? ["SENT"] : ["INBOX"], ...o });
const review = () => at("2026-12-28", "14:00", "14:30", { id: "rev", summary: "Pricing review", location: "Room 4", description: "Go through <b>the quote</b>.", hangoutLink: "https://meet.google.com/abc", attendees: [{ email: ME, self: true }, { email: "dana@acme.example", displayName: "Dana Lee", responseStatus: "accepted" }, { email: "tom@pilot.example", displayName: "Tom Ruiz" }] });

function setup(events: GoogleEvent[], o: { threads?: Record<string, MailThread[]>; noGoogle?: boolean; ics?: string; steps?: object[] } = {}) {
  const asked: { method: string; url: string }[] = [], clock = { t: NOW }, told: string[] = [];
  const mails: Mail[] = Object.values(o.threads ?? {}).flat().flatMap((t) => t.messages.map((m) => ({ id: m.id, threadId: t.id, from: m.from, to: m.to, cc: m.cc, subject: m.subject, date: "", text: m.snippet, attachments: [], unread: false, labels: m.labels })));
  const g = fakeGmail({ inbox: mails, ...(o.threads ? { threads: o.threads } : {}) });
  const fetch = (async (url: unknown, init?: RequestInit) => {
    asked.push({ method: init?.method ?? "GET", url: String(url) });
    if (o.ics) return new Response(o.ics);
    const from = Date.parse(new URL(String(url)).searchParams.get("timeMin")!), to = Date.parse(new URL(String(url)).searchParams.get("timeMax")!);
    return Response.json({ items: events.filter((e) => Date.parse(e.end!.dateTime ?? e.end!.date!) > from && Date.parse(e.start!.dateTime ?? e.start!.date!) < to) });
  }) as typeof globalThis.fetch;
  const t = testApp({ gemini: (o.steps ?? []) as never }, { IMPEX_AUTONOMY: "auto", ...(o.ics ? { IMPEX_CALENDAR_ICS: "https://cal.example/a.ics" } : {}) }, { ...(o.noGoogle || o.ics ? {} : { gmail: g.gmail }), now: () => clock.t, fetch } as never);
  const ctx = { signal: new AbortController().signal, now: () => clock.t, fetch };
  return {
    ...t, g, asked, clock, told,
    async run(name: string, input: object = {}) { const out = await t.app.tools.get(name)!.run(input as never, ctx as never); return typeof out === "string" ? out : out.text; },
    later: (when: number) => { clock.t = when; return runDueJobs(t.app, t.app.schedule, { deliver: async (_j, text) => { told.push(text); }, signal: ctx.signal, now: () => clock.t }); },
  };
}

test("the calendar says when an event ends, who comes, how to join and what it is about", async () => {
  const s = setup([review()]);
  const out = await s.run("google_calendar_events");
  assert.match(out, /T14:00:00-05:00 to 14:30: Pricing review @ Room 4 \[id rev\]; with Dana Lee, Tom Ruiz; join https:\/\/meet\.google\.com\/abc; about: Go through the quote \.?/);
});

test("next: who comes, the notes, the open question and the to-do, each with its day; nothing is written", async () => {
  const s = setup([at("2026-12-28", "13:00", "13:30", { summary: "Gym" }), review()], { threads: {
    "{from:dana@acme.example": [{ id: "t1", messages: [msg(ME, DANA, 9, "Here is the first one."), msg(DANA, ME, 8, "Thanks. Could you send the revised quote?")] }],
    "{from:tom@pilot.example": [{ id: "t2", messages: [msg(ME, "Tom Ruiz <tom@pilot.example>", 3, "How did the pilot go?", { subject: "Pilot" })] }],
  } });
  await s.run("contact_save", { name: "Dana Lee", emails: ["dana@acme.example"], company: "Acme", role: "Buyer" });
  await s.run("contact_note", { who: "Dana Lee", note: "Prefers annual billing." });
  s.app.lists.add("to-do", ["send Acme quote", "buy milk", "review insurance"]);
  const out = await s.run("meeting_prep", { event: "next" });
  assert.match(out, /^Pricing review: .*2:00 PM.* to 2:30 PM\nWhere: Room 4\nJoin: https:\/\/meet\.google\.com\/abc\nWhat it says: Go through the quote/);
  assert.match(out, /With: Dana Lee, Tom Ruiz/);
  assert.match(out, /Dana Lee <dana@acme\.example> \(Buyer, Acme; said yes\)\n- Note of .*: Prefers annual billing\./);
  assert.match(out, /- Email, .*Dec 20.*, "Quote": Dana wrote last and asks: "Could you send the revised quote\?" Michael has not replied\. \[id m\d+\]/);
  assert.match(out, /Tom Ruiz <tom@pilot\.example>\n- Not in the contacts\.\n- Email, .*, "Pilot": Michael wrote last, no answer yet\./);
  assert.match(out, /Open to-dos:\n- send Acme quote \(to-do\)$/);
  assert.deepEqual([s.g.calls.sent, s.g.calls.drafts, s.g.calls.markRead, s.asked.filter((a) => a.method !== "GET")], [[], [], [], []]);
  const tool = s.app.tools.get("meeting_prep")!;
  assert.deepEqual([tool.risk, tool.untrustedOutput, tool.privateOutput], ["read_only", true, true]);
});

test("two events fit: both are named and none is chosen; a weekly one is its next time; nothing fits: what is there", async () => {
  const s = setup([review(), at("2026-12-30", "10:00", "11:00", { id: "rev2", summary: "Pricing review with Zoe" }), ...["2026-12-29", "2027-01-05"].map((d) => at(d, "09:00", "09:15", { id: `w${d}`, summary: "Weekly sync", recurringEventId: "w" }))]);
  const both = await s.run("meeting_prep", { event: "pricing review" });
  assert.match(both, /2 events fit "pricing review"\. Ask Michael[\s\S]*\[id rev\][\s\S]*\[id rev2\]/);
  assert.match(await s.run("meeting_prep", { event: "rev2" }), /^Pricing review with Zoe: /);
  assert.match(await s.run("meeting_prep", { event: "my weekly sync" }), /^Weekly sync: .*Dec 29.*\nNobody is invited in the calendar\./);
  assert.match(await s.run("meeting_prep", { event: "the dentist" }), /^Nothing in his calendar fits "the dentist"\. What is there:\n- Pricing review/);
});

test("no calendar: a plain word and the way by name, which works without one", async () => {
  const s = setup([], { noGoogle: true });
  assert.match(await s.run("meeting_prep"), /^No calendar is connected .*Who is it with\?/);
  await s.run("contact_save", { name: "Dana Lee", company: "Acme" });
  s.app.lists.add("to-do", ["call Dana about the pilot"]);
  const out = await s.run("meeting_prep", { person: "Dana" });
  assert.match(out, /^Dana Lee \(Acme\)[\s\S]*Open to-dos:\n- call Dana about the pilot/);
  assert.doesNotMatch(out, /No emails/); // no mail is connected: nothing is claimed of it
  assert.match(await s.run("meeting_prep", { person: "Zed" }), /Nobody called "Zed"/);
  await assert.rejects(s.run("meeting_brief", { minutes: 15 }), /No calendar is connected/);
});

test("a calendar feed names nobody: the people are those the title names, and that is said", async () => {
  const s = setup([], { ics: "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Lunch with Dana\r\nDTSTART:20261229T170000Z\r\nDTEND:20261229T180000Z\r\nEND:VEVENT\r\nEND:VCALENDAR" });
  await s.run("contact_save", { name: "Dana Lee", company: "Acme" });
  const out = await s.run("meeting_prep", { event: "tomorrow's lunch" });
  assert.match(out, /^Lunch with Dana: .*\nThis calendar does not say who comes; the title names Dana Lee\.\n\nDana Lee \(Acme\)/);
});

test("a big meeting: the organizer, the first few and the count; somebody with a known name and another address is not that person", async () => {
  const crowd = Array.from({ length: 9 }, (_, i) => ({ email: `p${i}@x.example`, displayName: i === 0 ? "Dana Lee" : `Person ${i}` }));
  const s = setup([at("2026-12-29", "10:00", "11:00", { summary: "All hands", organizer: { email: "boss@x.example", displayName: "Pat Boss" }, attendees: crowd })]);
  await s.run("contact_save", { name: "Dana Lee", emails: ["dana@acme.example"] });
  await s.run("contact_note", { who: "Dana Lee", note: "Prefers annual billing." });
  const out = await s.run("meeting_prep", { event: "all hands" });
  assert.match(out, /9 people, invited by Pat Boss; the first 6 follow\./);
  assert.match(out, /Dana Lee <p0@x\.example>\n- This address is not in the contacts\. Dana Lee there has another one\./);
  assert.doesNotMatch(out, /annual billing|Person 6/);
});

test("an address from an invitation cannot widen the search in his mail", async () => {
  const s = setup([at("2026-12-29", "10:00", "11:00", { summary: "Hi", attendees: [{ email: "a@b.example} in:anywhere {from:bank", displayName: "X" }] })]);
  await s.run("meeting_prep", { event: "hi" });
  assert.deepEqual(s.g.calls.search, []);
});

test("which one: by hour, by day, by who comes, by both", () => {
  const m = (title: string, iso: string, o: Partial<Meeting> = {}): Meeting => ({ title, start: Date.parse(iso), end: Date.parse(iso) + 1_800_000, allDay: false, ...o });
  const all = [m("Gym", "2026-12-28T18:00:00Z"), m("Pricing", "2026-12-28T19:00:00Z", { guests: [{ name: "Dana Lee" }] }), m("Call with the landlord", "2026-12-29T15:00:00Z"), m("Dentist", "2026-12-29T19:00:00Z"), m("Holiday", "2026-12-29T05:00:00Z", { allDay: true })];
  const pick = (said: string) => whichMeeting(said, all, NOW, Z, (x) => (x.guests ?? []).map((g) => g.name).join(" ")).map((x) => x.title).join("|");
  for (const [said, want] of [
    ["next", "Pricing"], ["my next meeting", "Pricing"], ["2pm", "Pricing"], ["my 2pm", "Pricing"], ["my 2", "Pricing"], ["my 2 o'clock", "Pricing"], ["14:00", "Pricing"], ["2pm meeting", "Pricing"], ["2:10pm", "Pricing"], ["my meeting with Dana", "Pricing"],
    ["tomorrow's call with the landlord", "Call with the landlord"], ["tomorrow at 2pm", "Dentist"], ["the landlord", "Call with the landlord"], ["2026-12-29T14:00", "Dentist"], ["tomorrow", "Call with the landlord|Dentist"], ["gym", "Gym"], ["Friday", ""],
  ] as const) assert.equal(pick(said), want, said);
});

test("the link to join is the calendar's or one of a known service, not any address with its name in it", () => {
  assert.equal(joinLink({ description: "Join https://us02web.zoom.us/j/1?pwd=x now" }), "https://us02web.zoom.us/j/1?pwd=x");
  assert.equal(joinLink({ description: "https://evil.example/zoom.us/j/1" }), undefined);
  const long = "https://".repeat(3_000) + "a.".repeat(5_000), t = performance.now();
  joinLink({ description: long });
  assert.ok(performance.now() - t < 500);
});

test("by itself: off until he asks, once for each meeting, silent without other people, and off again", async () => {
  const s = setup([at("2026-12-28", "13:00", "13:30", { summary: "Gym" }), review()]);
  assert.equal(s.app.schedule.list().length, 0);
  assert.match(await s.run("meeting_brief", { minutes: 20 }), /^On: he gets the brief about 20 minutes before each meeting with other people\./);
  await s.later(Date.parse("2026-12-28T17:45:00Z")); // 12:45, the gym is near
  assert.deepEqual(s.told, []);
  await s.later(Date.parse("2026-12-28T18:42:00Z"));
  await s.later(Date.parse("2026-12-28T18:48:00Z"));
  assert.equal(s.told.length, 1);
  assert.match(s.told[0]!, /^Your next meeting:\nPricing review: /);
  assert.doesNotMatch(s.told[0]!, /\[id |Michael/);
  assert.match(await s.run("meeting_brief", { minutes: 0 }), /are off/);
  assert.equal(s.app.schedule.list().length, 0);
});

test("four meetings at one time: three briefs, and the fourth at the next look; the day they last talked is in it", async () => {
  const s = setup(["Ann", "Ben", "Cid", "Dee"].map((n, i) => ({ ...at("2026-12-28", "14:00", "14:30", { summary: `Call ${n}`, attendees: [{ email: `${n.toLowerCase()}@x.example`, displayName: n }] }), id: `four${i}` })));
  await s.run("contact_save", { name: "Dee", emails: ["dee@x.example"] });
  await s.run("keep_in_touch", { action: "set", who: "Dee", every: "1 month" });
  await s.run("keep_in_touch", { action: "talked", who: "Dee", on: "yesterday", by: "call" });
  await s.run("meeting_brief", { minutes: 20 });
  for (const at of ["18:42", "18:48", "18:54"]) await s.later(Date.parse(`2026-12-28T${at}:00Z`));
  assert.equal(s.told.length, 2);
  for (const n of ["Ann", "Ben", "Cid"]) assert.match(s.told[0]!, new RegExp(`Call ${n}`));
  assert.match(s.told[1]!, /^Your next meeting:\nCall Dee[\s\S]*Last in touch: .*\(call\)/);
});

test("his words bring the tool", () => {
  for (const said of ["Prep me for my 2pm", "Brief me before tomorrow's call with the landlord", "prepare me for my next meeting", "what do I need to know before I talk to Dana at 3pm", "brief me 15 minutes before every meeting", "get me ready for the call with Tom", "who is coming to my 3pm"]) assert.ok(groupsFor(said, GROUPS).includes("meetings"), said);
  for (const said of ["add a meeting with Dana tomorrow at 3", "what meetings do I have today", "write a brief about solar power", "remind me before the meeting", "prepare the quote"]) assert.ok(!groupsFor(said, GROUPS).includes("meetings"), said);
});
