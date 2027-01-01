// E-2985: on a Linux desktop that keeps no list of its windows, Electron 45 answers the question for it only after three seconds (33
// answered at once). Dive asked before every picture and every 700 ms, so the first picture came after 6 s instead of 1.5 s and a step
// of the real-window check ran out of time on GitHub's Linux. The wait is bounded now, and one question is open at a time.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const folder = path.join(import.meta.dirname, "..", "..", "src", "desktop", "electron", "dive");
const { inTime } = createRequire(import.meta.url)(path.join(folder, "places.cjs")) as { inTime(ask: () => Promise<void> | void, ms: () => number): () => Promise<boolean> };

test("E-2985: an answer that comes in time counts, a late one is not waited for, and behind an open question waits one more, never a pile", async () => {
  let asked = 0, answered = 0, takes = 5;
  const listed = inTime(async () => { asked++; const ms = takes; await sleep(ms); answered++; }, () => 80);
  assert.equal(await listed(), true, "a real desktop says it at once");
  assert.equal(answered, 1);

  takes = 400; // a desktop that keeps no list
  const began = Date.now();
  assert.equal(await listed(), false, "the picture goes on without the list");
  assert.ok(Date.now() - began < 300, `it waited ${Date.now() - began} ms, not the whole answer`);
  assert.equal(await listed(), false);
  assert.equal(await listed(), false);
  assert.equal(asked, 2, "the next pictures ask nothing while a question is open");
  takes = 5;
  await sleep(450);
  assert.deepEqual([asked, answered], [3, 3], "the late answer is still taken, and one question stood behind it for both pictures");
  assert.equal(await listed(), true, "and the next question is a new one");
  assert.equal(asked, 4);
});

// What stands in a password manager is not sent to anyone: the list a picture goes with must have been made after the picture.
test("E-2985: a password window that opened behind an open question is in the list of the picture that shows it", async () => {
  const open = ["Notes"], lists: string[][] = [];
  const listed = inTime(async () => { const names = [...open]; await sleep(40); lists.push(names); }, () => 400);
  void listed(); // the timer's question looks now
  await sleep(10);
  open.push("KeePassXC"); // it opens, and the picture of it is taken
  assert.equal(await listed(), true);
  assert.deepEqual(lists, [["Notes"], ["Notes", "KeePassXC"]]);
});

test("E-2985: a question that fails is an answer too: nothing hangs, and the next one is asked", async () => {
  let asked = 0;
  const listed = inTime(() => { asked++; throw new Error("no such thing here"); }, () => 80);
  assert.equal(await listed(), true);
  assert.equal(await listed(), true);
  assert.equal(asked, 2);
});

test("E-2985: Dive asks for the window list only through that wait: before a picture, when it starts watching, and on its timer", () => {
  const dive = fs.readFileSync(path.join(folder, "dive.cjs"), "utf8");
  assert.match(dive, /const listedNow = inTime\(listWindows, \(\) => \(lists\.length \? SLOW_LIST_MS : LIST_WAIT_MS\)\);/); // a desktop that has given one is waited for
  assert.equal(dive.match(/listWindows\(\)/g)?.length, 1, "only the function itself: no place waits for the list without a limit");
  assert.match(dive, /const listed = LISTS && await listedNow\(\);/);
  assert.match(dive, /seen = listed && lists\.length > 1/, "a late list names no windows: IMPEX counts them as unknown, not as none");
});
