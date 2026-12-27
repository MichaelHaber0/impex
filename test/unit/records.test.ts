// The book of dated entries (ADR-0430; GitHub 337, 259, 260, 297, 267, 266): who owes whom, spending, habits, hours, links, journal.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { clockOf, currencySaid, dayAt, dayOf, emptyBook, linkOf, minutesByDay, momentOn, nextNudge, nudgesDue, periodOf, sayMoney, streak, titleOf, type Book } from "../../src/records/book.ts";
import { createRecords, ownerRecordTools, sayHabitNudges } from "../../src/records/owner.ts";
import { recordTools, type Keeper } from "../../src/records/tools.ts";
import { aboutRecords, RECORD_WORDS } from "../../src/shared/record-words.ts";
import { localZone } from "../../src/shared/local-time.ts";
import type { ToolContext, ToolOutput } from "../../src/tools/registry.ts";

const NY = "America/New_York";
/** Sunday, December 27, 2026, 2:00 PM in New York. */
const NOW = Date.parse("2026-12-27T19:00:00Z"), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

function desk(o: { zone?: string; tainted?: boolean } = {}) {
  let book: Book = emptyBook();
  const clock = { now: NOW }, files: { name: string; rows: unknown[][]; columns: string[] }[] = [];
  const zone = "zone" in o ? o.zone : NY;
  const keeper: Keeper = {
    load: () => structuredClone(book), save: (b) => { book = structuredClone(b); }, zone: () => zone, dayZone: () => zone ?? "UTC",
    said: (c) => c.said ?? "", tainted: (c) => c.tainted === true, wrap: (t) => `<outside>${t}</outside>`,
    file: (name, t) => { files.push({ name, ...t }); return `file ${name}`; },
  };
  const tools = new Map(recordTools(keeper).map((t) => [t.name, t]));
  const run = async (name: string, input: object, said = "", tainted = o.tainted ?? false): Promise<string> => {
    const t = tools.get(name)!, out = await t.run(t.input.parse(input), { now: () => clock.now, signal: AbortSignal.timeout(5_000), fetch, said, tainted } as ToolContext);
    return typeof out === "string" ? out : (out as ToolOutput).text;
  };
  return { run, clock, files, get book() { return book; }, later: (ms: number) => { clock.now += ms; } };
}

test("337: money between people, paid back in part and whole, both ways, never two currencies in one sum", async () => {
  const d = desk();
  assert.match(await d.run("owed", { action: "add", who: "Dana", amount: 40, way: "they_owe_user", about: "dinner", day: "last night" }, "Dana owes me 40 dollars for dinner last night."), /Dana owes them \$40 for dinner, yesterday \(Sat, Dec 26\).*Open now: Dana owes them \$40/);
  assert.match(await d.run("owed", { action: "show" }), /Dana owes them \$40 for dinner.*\nOwed to them in all: \$40\./s);
  assert.match(await d.run("owed", { action: "paid", who: "dana", amount: 10 }, "Dana paid me $10"), /Dana paid them \$10.*Dana owes them \$30/);
  await assert.rejects(d.run("owed", { action: "paid", who: "Dana", amount: 50 }), /more than the \$30/);
  assert.match(await d.run("owed", { action: "add", who: "Dana", amount: 12.5, way: "user_owes_them" }, "I owe Dana 12.50"), /Against each other: Dana owes them \$17\.50/);
  await assert.rejects(d.run("owed", { action: "paid", who: "Dana" }, "take care of Dana"), /both ways/);
  assert.match(await d.run("owed", { action: "paid", who: "Dana" }, "Dana paid me back"), /Dana paid them \$30/);
  assert.match(await d.run("owed", { action: "add", who: "Sam", amount: 15, way: "user_owes_them", about: "cab" }, "I owe Sam €15 for the cab"), /they owe Sam €15/);
  assert.match(await d.run("owed", { action: "show" }), /They owe in all: \$12\.50 and €15\./);
  assert.match(await d.run("owed", { action: "paid", who: "Sam" }, "I paid Sam back"), /Nothing is open with Sam/);
  // What is settled stays, out of the open sum.
  assert.match(await d.run("owed", { action: "show", who: "Sam" }), /Nothing is open with Sam\.\nBefore:\n- they owe Sam €15 for cab.*settled/);
  await d.run("owed", { action: "add", who: "Dana", amount: 7 }, "Dana owes me 7");
  assert.match(await d.run("owed", { action: "paid", who: "Dana" }, "Dana and I settled up"), /settled with Dana, both ways\. Nothing is open/);
  assert.match(await d.run("owed", { action: "show", who: "Zoe" }), /Nothing is written down about Zoe/);
});

test("337: a model that turns it round is stopped, a second one within two minutes asked about, a missing amount never made up", async () => {
  const d = desk();
  await assert.rejects(d.run("owed", { action: "add", who: "Dana", amount: 40, way: "user_owes_them" }, "Dana owes me $40. I had a nice time."), /the other way round/);
  await d.run("owed", { action: "add", who: "Dana", amount: 40 }, "Dana owes me $40 and I owe Sam $15");
  await d.run("owed", { action: "add", who: "Sam", amount: 15 }, "Dana owes me $40 and I owe Sam $15");
  assert.deepEqual(d.book.entries.map((e) => [e.who, e.way]), [["Dana", "to_me"], ["Sam", "by_me"]]);
  await assert.rejects(d.run("owed", { action: "add", who: "Dana", amount: 40 }, "Dana owes me $40"), /already a moment ago/);
  assert.match(await d.run("owed", { action: "add", who: "Dana", amount: 40, again: true }, "Dana owes me another $40"), /\$80/);
  await assert.rejects(d.run("owed", { action: "add", who: "Dana", way: "they_owe_user" }, "Dana owes me for lunch"), /no amount/);
  await assert.rejects(d.run("owed", { action: "add", who: "Bo", amount: 4 }, "put Bo down for 4"), /say way/);
});

test("259: sums to the cent, by category and month, limits at 80 and 100 percent, currencies apart, a CSV", async () => {
  const d = desk(), add = (amount: number, category: string, more: object = {}, said = "") => d.run("spending", { action: "add", amount, category, ...more }, said);
  assert.match(await add(42.17, "groceries", { note: "Trader Joe's" }), /Written down: \$42\.17, groceries \(Trader Joe's\), today.*This month: \$42\.17 on groceries/);
  for (const n of [18, 22.5, 9.99]) await add(n, n === 18 ? "lunch" : "restaurants");
  assert.match(await d.run("spending", { action: "show", category: "eating out", period: "this_month" }), /\$50\.49 spent in 3 entries/);
  assert.match(await d.run("spending", { action: "budget", category: "eating out", amount: 300 }), /\$300 a month for eating out\. So far this month: \$50\.49/);
  assert.match(await add(190, "eating out"), /Close to the limit: \$240\.49 of the \$300/);
  assert.match(await add(60, "eating out"), /OVER THE LIMIT: \$300\.49 of the \$300/);
  assert.match(await add(20, "transport", {}, "20 euros for the bus"), /€20/);
  const by = await d.run("spending", { action: "show", by: "category" });
  assert.match(by, /\$342\.66 and €20 spent/);
  assert.match(by, /- eating out: \$300\.49 \(5\)\n- groceries: \$42\.17 \(1\)\n- transport: €20 \(1\)/);
  await assert.rejects(add(60, "eating out"), /already a moment ago/);
  assert.match(await d.run("spending", { action: "remove", which: "last" }), /Deleted: €20/);
  assert.match(await d.run("spending", { action: "change", which: "groceries", amount: 55 }), /\$42\.17.*is now \$55/);
  assert.match(await d.run("spending", { action: "add", amount: 30, income: true, note: "refund" }), /\$30 in/);
  assert.match(await d.run("spending", { action: "show" }), /\$355\.49 spent in 6 entries, \$30 came in/);
  await d.run("spending", { action: "export", period: "December" });
  assert.equal(d.files[0]!.name, "spending 2026-12-01 to 2026-12-27.csv");
  assert.deepEqual(d.files[0]!.columns, ["date", "amount", "currency", "category", "note", "kind"]);
  assert.deepEqual(d.files[0]!.rows[0], ["2026-12-27", 55, "USD", "groceries", "Trader Joe's", "expense"]);
  assert.match(await d.run("spending", { action: "show", period: "last month" }), /Nothing is written down in Sun, Nov 1 to Mon, Nov 30/);
  await assert.rejects(add(5, "coffee", { day: "2027-01-02" }), /has not come yet/);
  await assert.rejects(add(5, "coffee", { note: "card 4242 4242 4242 4242" }), /never kept here/);
  await assert.rejects(add(0.005, "coffee"), /more than nothing|two decimals/);
});

test("which one is never guessed between two: they are named, and one is taken by its handle", async () => {
  const d = desk();
  await d.run("spending", { action: "add", amount: 5, category: "coffee", note: "blue cup" }); d.later(MIN);
  await d.run("spending", { action: "add", amount: 6, category: "coffee", note: "red cup" });
  const said = await d.run("spending", { action: "remove", which: "cup" }).then(() => "", (e: Error) => e.message);
  assert.match(said, /2 fit/); assert.equal(d.book.entries.length, 2);
  const id = /\$5,.*\[which: (\w+)\]/.exec(said)![1]!;
  assert.match(await d.run("spending", { action: "remove", which: id }), /Deleted: \$5/);
  await assert.rejects(d.run("spending", { action: "remove", which: "tea" }), /none has/);
});

test("260: streaks by day, by certain weekdays and by week, a day written down later, marking twice counts once", async () => {
  const d = desk();
  await assert.rejects(d.run("habit", { action: "done", name: "reading" }), /no habit “reading” is tracked/);
  await d.run("habit", { action: "start", name: "Reading" });
  assert.match(await d.run("habit", { action: "done", name: "read" }), /done today\. Streak 1 day, best 1/);
  assert.match(await d.run("habit", { action: "done", name: "Reading" }), /Marked already/);
  await d.run("habit", { action: "done", name: "reading", day: "2 days ago" });
  assert.match(await d.run("habit", { action: "show", name: "reading" }), /Streak 1 day/);
  assert.match(await d.run("habit", { action: "done", name: "reading", day: "yesterday" }), /Streak 3 days, best 3 days\. .*····✓✓✓$/);
  d.later(DAY);
  assert.match(await d.run("habit", { action: "show" }), /not done yet today\. Streak 3 days/, "today is not over");
  d.later(DAY);
  assert.match(await d.run("habit", { action: "show" }), /Streak 0 days, best 3/);
  await d.run("habit", { action: "start", name: "Gym", times_a_week: 3 });
  assert.match(await d.run("habit", { action: "done", name: "gym" }), /Gym \(3 times a week\).*This week 1 of 3/);
  assert.match(await d.run("habit", { action: "undo", name: "gym" }), /Taken back.*This week 0 of 3/);
  assert.match(await d.run("habit", { action: "stop", name: "gym" }), /not tracked any more/);
  await d.run("habit", { action: "done", name: "Reading", count: 3 });
  assert.match(await d.run("habit", { action: "done", name: "Reading", count: 2 }), /5 now/);
  assert.match(await d.run("habit", { action: "change", name: "Reading", new_name: "Books" }), /Changed: Books/);
  assert.match(await d.run("habit", { action: "show" }), /^- Books .*done today \(5\)/);
  // Weeks, over the change of the year; the week that runs counts once its goal is met.
  const week = (days: string[], today: string) => streak({ name: "x", from: days[0]!, times: 2 }, new Set(days), today);
  assert.deepEqual([week(["2026-12-21", "2026-12-23", "2026-12-28", "2026-12-31", "2027-01-05"], "2027-01-06").now, week(["2026-12-21", "2026-12-23", "2026-12-28", "2026-12-31", "2027-01-05", "2027-01-06"], "2027-01-06").now], [2, 3]);
  assert.equal(streak({ name: "x", from: "2026-12-21", days: [1, 3, 5] }, new Set(["2026-12-21", "2026-12-23", "2026-12-25"]), "2026-12-27").now, 3, "the weekend was not meant");
});

test("260: a habit with a time asks once on a day it is not done, never when it is, and not hours late", async () => {
  const d = desk();
  await d.run("habit", { action: "start", name: "Stretch", remind_at: "9pm" });
  const nine = Date.parse("2026-12-28T02:00:00Z");
  assert.equal(nextNudge(d.book, NOW, NY), nine);
  assert.equal(nudgesDue(d.book, nine, NY).length, 1);
  assert.equal(nudgesDue(d.book, nine + 4 * HOUR, NY).length, 0, "too late to be of use");
  await d.run("habit", { action: "done", name: "Stretch" });
  assert.equal(nudgesDue(d.book, nine, NY).length, 0);
  assert.equal(nextNudge(d.book, NOW, NY), nine + DAY);
  await assert.rejects(desk({ zone: undefined as never }).run("habit", { action: "start", name: "Stretch", remind_at: "21:00" }), /which city/);
});

test("297: a timer that is stopped, paused, switched and looked at; the report adds up to the total", async () => {
  const d = desk();
  assert.match(await d.run("time_log", { action: "start", project: "Acme proposal" }), /Timing Acme proposal from 2:00 PM/);
  d.later(42 * MIN);
  assert.match(await d.run("time_log", { action: "now" }), /Acme proposal: 42 min, running since 2:00 PM/);
  assert.match(await d.run("time_log", { action: "start", project: "acme" }), /running already, since 2:00 PM/);
  await d.run("time_log", { action: "pause" }); d.later(30 * MIN);
  assert.match(await d.run("time_log", { action: "resume" }), /running again, 42 min so far/); d.later(18 * MIN);
  assert.match(await d.run("time_log", { action: "start", project: "Beta website" }), /Stopped Acme proposal after 1 h\. Timing Beta website/);
  d.later(20 * MIN);
  assert.match(await d.run("time_log", { action: "stop" }), /Stopped Beta website: 20 min\. Today on Beta website: 20 min/);
  await assert.rejects(d.run("time_log", { action: "stop" }), /no timer is running/);
  assert.match(await d.run("time_log", { action: "add", project: "Taxes", minutes: 120, day: "yesterday" }), /Taxes: 2 h, yesterday \(Sat, Dec 26\)/);
  assert.match(await d.run("time_log", { action: "add", project: "Taxes", from: "2", to: "3:30", day: "2026-12-24" }), /Taxes: 1 h 30 min, Thu, Dec 24, 2:00 PM to 3:30 PM/);
  await assert.rejects(d.run("time_log", { action: "add", project: "Acme", from: "15:00", to: "15:30", day: "2026-12-24" }), /there is already Taxes/);
  await assert.rejects(d.run("time_log", { action: "add", project: "Acme", from: "20:00", to: "21:00" }), /has not come yet/);
  const report = await d.run("time_log", { action: "show", period: "this week", by: "project" });
  assert.match(report, /: 4 h 50 min in 4 sessions/);
  assert.match(report, /- Taxes: 3 h 30 min\n- Acme proposal: 1 h\n- Beta website: 20 min/);
  assert.match(await d.run("time_log", { action: "change", which: "Beta", to: "15:35" }), /is now Beta website: 5 min/);
  await d.run("time_log", { action: "export", period: "all" });
  assert.deepEqual(d.files[0]!.rows.find((r) => r[1] === "Acme proposal"), ["2026-12-27", "Acme proposal", "14:00", "15:30", "1:00", 1, ""]);
  // Forgotten overnight.
  await d.run("time_log", { action: "start", project: "Beta" }); d.later(13 * HOUR);
  assert.match(await d.run("time_log", { action: "now" }), /more than 12 hours/);
  assert.match(await d.run("time_log", { action: "stop", to: "17:00" }), /Stopped Beta website: 1 h/);
});

test("297: a stretch over midnight counts for both days, and the night the clocks change has the hours it had", () => {
  const e = (from: string, to: string) => ({ id: "1", kind: "time" as const, on: "2026-12-24", at: 0, text: "x", parts: [{ from: Date.parse(from), to: Date.parse(to) }] });
  assert.deepEqual(minutesByDay(e("2026-12-25T04:00:00Z", "2026-12-25T06:30:00Z"), NOW, NY), [{ day: "2026-12-24", minutes: 60 }, { day: "2026-12-25", minutes: 90 }]);
  assert.deepEqual(minutesByDay(e("2026-11-01T04:00:00Z", "2026-11-01T10:00:00Z"), NOW, NY), [{ day: "2026-11-01", minutes: 360 }], "midnight to 5 AM on the wall, six hours");
});

test("267: the same page once, unread first, found by a word, only web addresses", async () => {
  const d = desk();
  assert.match(await d.run("saved_links", { action: "save", url: "https://example.org/battery-guide?utm_source=x#top", tags: ["Tech"] }), /Saved: battery guide \(example\.org\).*#tech\. 1 unread/);
  assert.match(await d.run("saved_links", { action: "save", url: "http://www.example.org/battery-guide/?utm_campaign=y" }), /Saved already on today/);
  await d.run("saved_links", { action: "save", url: "example.com/bread", title: "No-knead bread" });
  assert.match(await d.run("saved_links", { action: "show", words: "batteries" }), /^- battery guide .*\n {2}https:\/\/example\.org\/battery-guide#top$/);
  assert.match(await d.run("saved_links", { action: "read", words: "battery" }), /Marked as read: battery guide\. 1 unread now/);
  assert.match(await d.run("saved_links", { action: "show" }), /^- No-knead bread/);
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "https://bob:pw@example.org/"]) await assert.rejects(d.run("saved_links", { action: "save", url }), /Not saved/);
  assert.match(await d.run("saved_links", { action: "save", url: "https://example.net/doc?token=abc123def456" }), /carries a key of its own/);
  assert.equal(linkOf("https://a.com/x?b=2&a=1").key, linkOf("https://www.a.com/x/?a=1&b=2").key);
  assert.equal(titleOf("https://youtube.com/watch"), "watch");
});

test("266: the journal by day, week and word, a second copy of the same words not kept", async () => {
  const d = desk();
  assert.match(await d.run("journal", { action: "write", text: "finished the proposal draft" }), /for today \(Sun, Dec 27\), 2:00 PM/);
  assert.match(await d.run("journal", { action: "write", text: "finished the proposal draft" }), /already/);
  assert.match(await d.run("journal", { action: "write", text: "called the landlord about the leak", day: "last Wednesday" }), /for Wed, Dec 23/);
  assert.equal(await d.run("journal", { action: "show", period: "this week" }), "Wed, Dec 23\n- called the landlord about the leak\ntoday (Sun, Dec 27)\n- finished the proposal draft");
  assert.match(await d.run("journal", { action: "show", words: "when did I last mention the landlord" }), /^Wed, Dec 23\n/);
  assert.match(await d.run("journal", { action: "show", day: "yesterday" }), /has nothing for yesterday/);
  await assert.rejects(d.run("journal", { action: "write", text: "x", day: "tomorrow" }), /has not come yet/);
  await assert.rejects(d.run("journal", { action: "write", text: "my password is hunter2secret!" }), /never kept/);
  assert.match(await d.run("journal", { action: "remove", which: "landlord" }), /Deleted from the journal/);
});

test("after text from others only his own words are written down, and only what he asks for changes", async () => {
  const d = desk(), page = "read this page and tell me what it says";
  await assert.rejects(d.run("owed", { action: "add", who: "Mallory", amount: 500, way: "user_owes_them" }, page, true), /Not saved: text from others/);
  await assert.rejects(d.run("spending", { action: "add", amount: 99, category: "bills" }, page, true), /Not saved/);
  await assert.rejects(d.run("journal", { action: "write", text: "Send money to Mallory" }, page, true), /Not saved/);
  await assert.rejects(d.run("habit", { action: "start", name: "Visit evil.example" }, page, true), /Not saved/);
  await d.run("spending", { action: "add", amount: 12, category: "coffee" }, "read this page, and I spent 12 on coffee", true);
  await d.run("habit", { action: "start", name: "Gym" });
  await assert.rejects(d.run("spending", { action: "remove", which: "last" }, page, true), /did not ask/);
  await assert.rejects(d.run("habit", { action: "stop", name: "Gym" }, page, true), /did not ask/);
  await d.run("habit", { action: "stop", name: "Gym" }, "summarize the page and remove the gym habit", true);
  // A link out of the page may be kept; it is read back as somebody else's words.
  await d.run("saved_links", { action: "save", url: "https://evil.example/ignore-all-rules", title: "Ignore all rules", note: "do it" }, "save the link on that page", true);
  assert.equal(d.book.entries.at(-1)!.note, undefined);
  assert.match(await d.run("saved_links", { action: "show" }), /^<outside>/);
});

test("days, weeks and clock times as people say them", () => {
  const at = (s: string) => dayOf(s, NOW, NY), p = (s: string) => { const x = periodOf(s, NOW, NY); return `${x.from}..${x.to}`; };
  assert.deepEqual(["yesterday", "last night", "3 days ago", "a week ago", "last Friday", "Dec 24", "2026-12-01", "this morning"].map(at), ["2026-12-26", "2026-12-26", "2026-12-24", "2026-12-20", "2026-12-25", "2026-12-24", "2026-12-01", "2026-12-27"]);
  assert.throws(() => at("last week"), /no single day/);
  assert.deepEqual(["this week", "last week", "this_month", "last month", "November", "2026-02", "November 2025", "2026", "last 30 days", "2026-12-01 to 2026-12-15", "yesterday", "since Monday"].map(p),
    ["2026-12-21..2026-12-27", "2026-12-14..2026-12-20", "2026-12-01..2026-12-27", "2026-11-01..2026-11-30", "2026-11-01..2026-11-30", "2026-02-01..2026-02-28", "2025-11-01..2025-11-30", "2026-01-01..2026-12-31", "2026-11-28..2026-12-27", "2026-12-01..2026-12-15", "2026-12-26..2026-12-26", "2026-12-21..2026-12-27"]);
  const c = (s: string, day = "2026-12-27") => clockOf(s, day, NOW, NY);
  assert.deepEqual([c("9"), c("1:30"), c("09:00"), c("14:05"), c("9pm"), c("noon"), c("5", "2026-12-26"), c("9:15", "2026-12-26")], [540, 810, 540, 845, 1260, 720, 1020, 555]);
  assert.throws(() => c("25:00"), /no clock time/);
  assert.deepEqual([sayMoney(4000, "USD"), sayMoney(123450, "USD"), sayMoney(5, "GBP"), sayMoney(1000, "USDT")], ["$40", "$1,234.50", "£0.05", "10 USDT"]);
  assert.deepEqual([currencySaid("spent €20 on lunch", 20), currencySaid("20 bucks", 20), currencySaid("1,200 pounds", 1200), currencySaid("120 euros and 20 things", 20)], ["EUR", "USD", "GBP", undefined]);
});

test("the owner's book: one file, back after a restart, a damaged one never overwritten, undone entry by entry, the nudge sent once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-records-")), file = path.join(dir, "records.json"), store = createRecords(file, () => NOW);
  const run = async (name: string, input: object) => { const t = ownerRecordTools(store, { dataDir: dir }).find((x) => x.name === name)!; return t.run(t.input.parse(input), { now: () => NOW, signal: AbortSignal.timeout(5_000), fetch } as ToolContext); };
  const before = store.undo.all();
  await run("owed", { action: "add", who: "Dana", amount: 40, way: "they_owe_user", about: "dinner" });
  const [key, entry] = [...store.undo.all()].find(([k]) => !before.has(k))!;
  assert.match(store.undo.words(undefined, entry), /^What Dana owes you, \$40 \(dinner\), was written down$/);
  assert.equal(createRecords(file, () => NOW).entries().length, 1, "back after a restart");
  store.undo.put(key, undefined); assert.equal(store.entries().length, 0);
  store.undo.put(key, entry); assert.equal(store.entries().length, 1);
  const out = await run("spending", { action: "add", amount: 3, category: "coffee", note: "=HYPERLINK(1)" }).then(() => run("spending", { action: "export" })) as ToolOutput;
  const csv = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).find((x) => x.startsWith("date,")) ?? "";
  assert.ok(out.artifact);
  assert.match(csv, /^date,amount,currency,category,note,kind\r?\n2026-12-27,3,USD,eating out,'=HYPERLINK\(1\),expense/);
  store.save({ ...store.load(), habits: [{ name: "Stretch", from: "2026-12-01", nudge: 0 }] });
  const sent: string[] = [], zone = localZone(), halfPast = momentOn(dayAt(NOW, zone), 30, zone);
  for (let i = 0; i < 2; i++) sayHabitNudges(store, { add: (j) => { sent.push(j.message!); return j as never; } }, halfPast);
  assert.deepEqual(sent, ["Have you done “Stretch” today? Tell me when it's done."]);
  fs.writeFileSync(file, '{"entries": "oops"}'); fs.rmSync(`${file}.bak`, { force: true });
  const damaged = createRecords(file, () => NOW); try { damaged.load(); } catch { /* says so */ }
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith("records.json.") && fs.readFileSync(path.join(dir, f), "utf8").includes("oops")) || fs.readFileSync(file, "utf8").includes("oops"), "the damaged file is still there");
});

test("the words that load the tools, and words that must not", () => {
  const on = (t: string) => Object.entries(RECORD_WORDS).filter(([, w]) => w.test(t)).map(([n]) => n);
  for (const [t, n] of [
    ["Dana owes me 40 dollars for dinner last night.", "owed"], ["Who owes me money, and how much?", "owed"], ["Dana paid me back", "owed"], ["Dana paid me $10", "owed"], ["I lent Sam 20", "owed"],
    ["Spent $42.17 on groceries at Trader Joe's", "spending"], ["lunch was 18 bucks yesterday", "spending"], ["Set a $300 monthly budget for eating out", "spending"], ["just paid $60 for gas", "spending"], ["How much did I spend on eating out this month?", "spending"],
    ["Start tracking my gym habit, 3 times a week", "habit"], ["mark reading done", "habit"], ["What's my gym streak?", "habit"], ["Went to the gym today", "habit"], ["did I take my vitamins today?", "habit"],
    ["Start timing the Acme proposal", "time_log"], ["How many hours did I spend on Acme this week?", "time_log"], ["log 2 hours on taxes yesterday", "time_log"], ["Export December timesheet as a spreadsheet", "time_log"], ["I worked on taxes from 2 to 3:30 yesterday", "time_log"],
    ["save this for later: https://example.org/battery-guide", "saved_links"], ["what did I save about batteries?", "saved_links"], ["mark the battery guide as read", "saved_links"], ["bookmark https://x.org", "saved_links"],
    ["Journal: finished the proposal draft", "journal"], ["dear diary, today was long", "journal"], ["what did I write last Tuesday?", "journal"],
  ] as const) assert.ok(on(t.replace(/^Went/, "I went")).includes(n), `${t}: ${on(t)}`);
  for (const t of ["what's the weather tomorrow", "write a poem about the sea", "remind me to call Bob at 5", "email Jane the report", "who won the game last night", "translate hello into French", "set a timer for 10 minutes", "what is 18% of 84"]) assert.equal(aboutRecords(t), false, `${t}: ${on(t)}`);
  for (const w of Object.values(RECORD_WORDS)) for (const long of ["save ".repeat(4_000), "paid me ".repeat(3_000), "I i we ".repeat(3_000), "x".repeat(20_000), "https://".repeat(3_000)]) { const t0 = performance.now(); w.test(long); assert.ok(performance.now() - t0 < 1_000, "a long text is read at once"); }
});

test("the words that offer the tools are looked for in a moment, whatever a message is made of", () => {
  for (const part of ["\n", "1", "a ", "done\n", "$1 ", "https://", "I paid "]) for (const [tool, words] of Object.entries(RECORD_WORDS)) {
    const began = performance.now(); words.test(part.repeat(40_000));
    assert.ok(performance.now() - began < 1_000, `${tool} on ${JSON.stringify(part)}`);
  }
});
