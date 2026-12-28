// E-2350: words and signs that come many times are read in one go. A list like `(?:sign|word)*` in which something can be read in two
// ways is tried in 2^n ways when the text does not fit in the end, and Node has one thread: one message then held IMPEX, and on the
// public number everybody in it, for minutes or hours. Pure code: no model, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isSound } from "../../src/dive/words.ts";
import { safewordCommand } from "../../src/override/words.ts";
import { untrueReminder } from "../../src/public/promises.ts";
import { deletions, isHello } from "../../src/public/told.ts";
import { onlyIn } from "../../src/shortcuts/starts.ts";
import { markScratch } from "../../src/tools/builtin/scratch.ts";
import { commandIsThirdParty } from "../../src/tools/builtin/trust.ts";

const NOW = Date.parse("2026-12-22T19:00:00Z");
/** What the public number checks after its answer "Done, it is cancelled." while a reminder waits and nothing was cancelled. */
const untrue = (text: string, talk = true) => untrueReminder("Done, it is cancelled.", {
  text, ...(talk ? { asked: "remind me at 5 to call the dentist", answered: "Will do." } : { asked: "hi", answered: "Hello!" }), now: NOW, phone: true, waiting: () => [{ at: NOW + 3_600_000, text: "call the dentist" }],
  say: (w) => w.text ?? "", elsewhere: () => false, ran: { set: 0, phone: false, gone: false, noted: false, refused: false },
});

test("E-2350: no message, sound or command holds IMPEX up, however often a word or a sign comes in it", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-names-")), own = path.join(dir, "mail");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.writeFileSync(path.join(dir, "mail.txt"), "somebody else's");
  fs.writeFileSync(own, "IMPEX's own");
  markScratch(own, true);
  const all: [string, number, (n: number) => unknown][] = [
    ["colons after \"cancel\"", 21, (n) => untrue(`cancel ${":".repeat(n)}x`)],
    ["the same with no talk about a reminder before", 21, (n) => untrue(`cancel ${":".repeat(n)}x`, false)],
    ["\"today\" after \"cancel\"", 26, (n) => untrue(`cancel ${"today ".repeat(n)}x`)],
    ["\"ok\" in a line beside a deletion", 26, (n) => deletions(`${"ok ".repeat(n)}x\ndelete my data`)],
    ["dots in the middle", 28, (n) => safewordCommand(`wait${".".repeat(n)} what`)],
    ["a line of a receipt", 27, (n) => safewordCommand(`Coffee ${".".repeat(n)} 4.50`)],
    ["blanks in the middle", 28, (n) => safewordCommand(`name${" ".repeat(n)}price`)],
    ["a long \"hmm\"", 42, (n) => isSound(`h${"m".repeat(n)} nice`)],
    ["blanks before what a start says", 2_000, (n) => onlyIn(`charger${" ".repeat(n)}x`)],
    ["file names before a path", 27, (n) => commandIsThirdParty(`cat ${"part.js ".repeat(n)}> ${own}`, process.cwd())],
  ];
  for (const [what, n, read] of all) {
    read(3); // the first use of a pattern compiles it
    const from = performance.now();
    read(n);
    const ms = performance.now() - from;
    assert.ok(ms < 1_000, `${what}: ${ms.toFixed(0)} ms`);
  }
});

test("E-2350: what counts as nothing else, a greeting, a sound and a safeword command stays what it was", () => {
  for (const text of ["cancel it", "cancel it today", "no longer need it monday", "cancel the 10:30 pm one", "nvm, drop the 5pm one!", "cancel all: today, tomorrow and friday"]) assert.ok(untrue(text), text);
  for (const text of ["cancel my netflix", "cancel it todays", "cancel the 5th one"]) assert.equal(untrue(text), undefined, text);
  for (const text of ["ok ok thanks bro", "right away please", "please and thank you", "good morning impex", "thanks for all the help, really", "Right now!", "once and for all"]) assert.ok(isHello(text), text);
  for (const text of ["right behind you", "away", "for", "ok delete it"]) assert.ok(!isHello(text), text);
  for (const text of ["hmmm", "umm", "uhhm", "mm mmm", "ummhm", "Ehm..."]) assert.ok(isSound(text), text);
  for (const text of ["m", "hmm nice", "mhm"]) assert.ok(!isSound(text), text);
  assert.deepEqual(safewordCommand("close full access now please..."), { kind: "close" });
  assert.deepEqual(onlyIn("charger   at night"), onlyIn("charger at night"));
});
