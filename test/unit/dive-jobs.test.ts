// Saved jobs, jobs for later and "tell me when" in IMPEX Dive (ADR-0540): what IMPEX reads out of the user's words by itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { asksForSaved, callsOff, createWatch, savesAs, sayWhen, startsLater, tellsWhen } from "../../src/dive/jobs.ts";
import { createDiveStore } from "../../src/dive/store.ts";

const MIN = 60_000, at = (h: number, m = 0, day = 1) => new Date(2027, 0, day, h, m).getTime();

test("a job is saved only when it is called one, and asked for by its whole name", () => {
  for (const [said, name] of [["save this job as morning setup", "morning setup"], ["Save that as a job called \"Close everything\".", "Close everything"], ["ok impex, remember this routine as school", "school"], ["please save it as my job named Inbox please", "Inbox"]] as const) assert.equal(savesAs(said), name, said);
  for (const said of ["save this as report.docx", "save the file as job application", "save my job application as a pdf", "save this job as ...", "save it"]) assert.equal(savesAs(said), undefined, said);
  const saved = [{ name: "Morning setup" }, { name: "play" }];
  for (const said of ["morning setup", "run my morning setup", "Do the morning setup job please.", "hey impex, start morning setup now"]) assert.equal(asksForSaved(said, saved)?.name, "Morning setup", said);
  for (const said of ["what is my morning setup", "morning setup is wrong", "run", "play the next song", "change my morning setup"]) assert.equal(asksForSaved(said, saved), undefined, said);
});

test("a time in front of a job, or behind something that is switched at a time", () => {
  const now = at(15);
  for (const [said, when, words] of [
    ["in 20 minutes, close Chrome", now + 20 * MIN, "close Chrome"], ["In half an hour open Zoom", now + 30 * MIN, "open Zoom"], ["after an hour and a half please play the movie", now + 90 * MIN, "play the movie"],
    ["at 5 pm open Zoom and mute me", at(17), "open Zoom and mute me"], ["at 5, close Word", at(17), "close Word"], ["at 2 open the door list", at(2, 0, 2), "open the door list"], ["tomorrow at 9 open my mail", at(9, 0, 2), "open my mail"],
    ["at 17:45: shut down the computer", at(17, 45), "shut down the computer"], ["at noon tomorrow, open the recipe", at(12, 0, 2), "open the recipe"], ["tonight at 8 play the show", at(20), "play the show"],
    ["shut down the computer in 30 minutes", now + 30 * MIN, "shut down the computer"], ["close Chrome at 11 pm please", at(23), "close Chrome"],
  ] as const) assert.deepEqual(startsLater(said, now), { at: when, words }, said);
  for (const said of ["finish this test in 20 minutes", "at 5 pm add a meeting to my calendar", "book a table at 7 pm", "open the mail that I got at 5 pm", "open the book at 5", "play chess for 20 minutes", "send Sam a mail that we meet in 20 minutes",
    "in 20 minutes", "in 3 days close Chrome", "at 29:00 close Chrome", "at 5 pm there is a meeting", "what happens in 20 minutes", "in 2 minutes never mind", "at 5 pm open Zoom?"]) assert.equal(startsLater(said, now), undefined, said);
  assert.equal(startsLater("at 6 pm morning setup", now), undefined);
  assert.equal(startsLater("at 6 pm morning setup", now, (w) => w === "morning setup")?.at, at(18));
  assert.deepEqual([sayWhen(at(17, 20), now), sayWhen(at(9, 0, 2), now), sayWhen(at(1, 0, 3), now)], ["at 5:20 PM", "tomorrow at 9:00 AM", "on Sunday at 1:00 AM"]);
});

test("what is waited for on the screen, and what is only a question", () => {
  for (const said of ["tell me when the download is done", "let me know as soon as Sam replies", "hey impex, notify me when the price drops below 50", "alert me when it gets to 100%", "let me know when it's finished"]) assert.ok(tellsWhen(said, false), said);
  for (const said of ["tell me when the meeting is", "tell me when the store opens", "let me know when you're done", "tell me when I have to leave", "tell me when the download is done?", "let me know if that is right"]) assert.ok(!tellsWhen(said, false), said);
  assert.ok(!tellsWhen("let me know when it's finished", true), "with a job under way that is the job");
  assert.ok(tellsWhen("tell me when the download is done", true));
});

test("long sentences cost no time", () => {
  const began = performance.now();
  for (const s of ["please ".repeat(1100), `close ${"a ".repeat(4000)}`, `tell me when ${"the ".repeat(2000)}`, `in 20 minutes ${"and ".repeat(1900)}`, `save this job as ${"x ".repeat(3900)}`]) { savesAs(s); startsLater(s, 0); tellsWhen(s, false); asksForSaved(s, [{ name: "x" }]); }
  assert.ok(performance.now() - began < 500, String(performance.now() - began));
});

test("it asks soon at first, often while the screen moves and seldom while it stands still", () => {
  let t = 0;
  const w = createWatch(() => t);
  assert.ok(!w.due(false));
  w.set("tell me when it is done");
  assert.ok(!w.due(false));
  t = 2000; assert.ok(w.due(false)); w.asked();
  t += 20_000; assert.ok(!w.due(false)); assert.ok(w.due(true), "where nobody tells whether it moves"); w.moved(); assert.ok(w.due(false)); w.asked();
  t += 2 * 60 * MIN; w.asked(); w.moved(); t += 30_000; assert.ok(!w.due(false)); t += 30_000; assert.ok(w.due(false));
  assert.ok(!w.tired); t += 12 * 60 * MIN; assert.ok(w.tired);
});

test("saved jobs are kept on the disk, without secrets, and survive \"Forget it all\"", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-jobs-")), s = createDiveStore(dir);
  assert.equal(s.saveJob(" Morning\nsetup. ", "open Mail and my calendar"), undefined);
  assert.equal(s.saveJob("Inbox", "open Mail"), undefined);
  assert.equal(s.saveJob("morning SETUP", "open Mail"), undefined);
  assert.match(s.saveJob("login", "type the password: hunter2hunter2 into the field") ?? "", /password/);
  assert.match(s.saveJob("...", "open Mail") ?? "", /needs a name/);
  s.forgetAll();
  s.change({ speak: true });
  assert.deepEqual(createDiveStore(dir).jobs(), [{ name: "morning SETUP", words: "open Mail" }, { name: "Inbox", words: "open Mail" }]);
  assert.ok(s.dropJob("inbox") && !s.dropJob("inbox"));
  for (let i = 0; i < 29; i++) assert.equal(s.saveJob(`job ${i}`, "open Mail"), undefined);
  assert.match(s.saveJob("one more", "open Mail") ?? "", /30 jobs/);
  assert.equal(s.saveJob("job 3", "open Word"), undefined, "the same name takes its place");
});

test("what was wrongly read as a name, a time or something to wait for (review of PR 554)", () => {
  const now = at(14);
  for (const said of ["save this as a job application", "save this as a task in Todoist", "save this job as a PDF", "save the job as report.pdf", "save that as a task for Monday", "save this job as pdf"]) assert.equal(savesAs(said), undefined, said);
  for (const said of ["play the video at 2:15", "pause the song at 1:20", "play the movie at 8 pm", "open the email sent at 5 pm", "open my meeting at 3 pm", "open the calendar for tomorrow at 3 pm", "in 20 minutes close Chrome. Right now open Zoom", "in 20 minutes close Chrome and right now open Zoom"]) assert.equal(startsLater(said, now), undefined, said);
  assert.equal(startsLater("open Zoom at 5 pm", now)?.words, "open Zoom");
  assert.equal(startsLater("in 20 minutes, mail Dr. Smith the report. Thanks.", now)?.words, "mail Dr. Smith the report");
  assert.equal(startsLater("in 20 minutes open Mail. Then write to Bob", now)?.words, "open Mail. Then write to Bob");
  for (const said of ["tell me when World War 2 ended", "tell me when Queen Elizabeth stopped ruling"]) assert.ok(!tellsWhen(said, false), said);
  for (const said of ["tell me when the show has ended", "tell me when the upload's finished", "let me know when its done"]) assert.ok(tellsWhen(said, false), said);
});

test("taking back what is set for later: the one it fits or the only one, and a doubt where it is not sure", () => {
  const report = { words: "send the report to Bob at 5:00 PM" }, zoom = { words: "open Zoom at 6:00 PM" }, shut = { words: "close Zoom at 7:00 PM" };
  const off = (said: string, set = [report], newest: typeof report | undefined = undefined, idle = true) => { const c = callsOff(said, set, newest, idle); return c && { drop: c.drop, doubt: c.doubt }; };
  for (const said of ["never mind", "don't send it", "don't send the report after all", "cancel the report job", "don't send anything today", "no, don't do it", "forget the report", "I changed my mind", "you don't need to send it", "actually cancel the 5 pm job", "the numbers are wrong, don't send it"]) assert.deepEqual(off(said), { drop: [report], doubt: [] }, said);
  for (const said of ["don't forget to send the report", "don't wait for me", "I don't know", "what is the weather", "open the report", "thank you", "write to Ann but don't save it", "why don't you show me the report?"]) assert.equal(off(said), undefined, said);
  for (const said of ["don't send the email to Bob", "wait with the report until I say so", "I will send the report myself", "cancel my dentist appointment"]) assert.deepEqual(off(said), { drop: [], doubt: [report] }, said);
  assert.deepEqual(off("cancel the Zoom job", [report, zoom, shut]), { drop: [], doubt: [zoom, shut] });
  assert.deepEqual(off("cancel the Zoom job", [report, zoom]), { drop: [zoom], doubt: [] });
  assert.deepEqual(off("never mind", [report, zoom]), { drop: [], doubt: [report, zoom] });
  assert.deepEqual(off("never mind", [report, zoom], zoom), { drop: [zoom], doubt: [] });
  assert.deepEqual(off("cancel everything", [report, zoom]), { drop: [report, zoom], doubt: [] });
  assert.equal(off("never mind", [report], report, false), undefined, "with a job under way it is about that one");
  assert.deepEqual(off("don't send the report", [report], undefined, false), { drop: [report], doubt: [] });
  assert.equal(callsOff("never mind, open Word", [report], undefined, true)?.rest, "open Word");
  const began = performance.now();
  for (const x of ["don't ", "never mind, ", "i don't ", "a, ", "wait "]) callsOff(x.repeat(2000), [report], undefined, true);
  assert.ok(performance.now() - began < 300, String(performance.now() - began));
});
