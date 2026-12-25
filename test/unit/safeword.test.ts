// The owner's safeword as a service (ADR-0404): setting it, opening and closing full access, wrong tries and the lock, what is kept
// on disk, and that no answer ever carries the word. No network, no model; every word here is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setImmediate as soon } from "node:timers/promises";
import { safewordCommand } from "../../src/override/words.ts";
import { HOUR, masked, open, pair, setup, sync, withWord, WORD } from "./safeword-kit.ts";

// ---- setting it ------------------------------------------------------------------------------------------------------

test("before a word is set an ordinary message passes untouched and nothing is written", () => {
  const x = setup();
  assert.deepEqual(x.say("delete the old backups", "window"), { text: "delete the old backups", answer: undefined });
  assert.equal(x.s.isSet(), false);
  assert.deepEqual(x.files(), []);
  assert.deepEqual(x.say("delete the old backups"), { text: "delete the old backups", answer: undefined });
  assert.deepEqual(JSON.parse(x.onDisk()), { words: [{ id: "imessage", updatedAt: "2026-12-24T20:00:00.000Z" }] }, "only that he has an iMessage line, for the window of his PC");
});

test("setting it: he is asked for the word, sends it twice, and is told what stays on", () => {
  const x = setup();
  const ask = x.say("Set my safeword");
  assert.equal(ask.text, "");
  assert.match(ask.answer!, /next message/);
  assert.match(ask.answer!, /at least 8 characters/);
  const first = x.say("purple canoe lake");
  assert.equal(first.text, "", "the word is not a request");
  assert.match(first.answer!, /once more/);
  assert.equal(x.s.isSet(), false, "a typing mistake would lock him out");
  const done = x.say("purple canoe lake");
  assert.equal(done.text, "");
  assert.match(done.answer!, /Your safeword is set/);
  for (const stays of [/spending/i, /passwords and keys/i, /emergency stop/i, /backup/i]) assert.match(done.answer!, stays, "he is told what stays on");
  assert.equal(x.s.isSet(), true);
  assert.equal(x.s.access.until(), undefined, "setting it is not saying it");
  assert.equal(x.say("Purple canoe lake").text, "");
  assert.ok(x.s.access.until());
});

test("he learns when he sets it to type it nowhere else, not to the public number either, and how to take back a word he did not mean", () => {
  const x = setup();
  x.say("set my safeword");
  x.say(WORD);
  const { answer } = x.say(WORD);
  assert.match(answer!, /the message you just sent is your safeword/i);
  assert.match(answer!, /nowhere else.*public/i);
  assert.match(answer!, /remove my safeword/);
});

test("with an iMessage line the first word is chosen there: in the window a program could type it in his name", () => {
  const x = setup();
  assert.match(x.say("set my safeword", "window").answer!, /next message/, "nobody has written in iMessage yet");
  x.say("never mind", "window");
  x.say("what is on my calendar?"); // his iMessage line
  for (const place of ["window", "terminal"] as const) {
    for (const said of ["set my safeword", `set my safeword to ${WORD}`]) {
      assert.match(x.say(said, place).answer!, /in your iMessage chat/, masked(said));
      assert.equal(x.say("tell me a story", place).text, "tell me a story", "and nothing waits for a word there");
    }
  }
  for (const said of ["set my safeword to purple canoe lake", "purple canoe lake", "purple canoe lake"]) x.say(said, "window");
  assert.equal(x.s.isSet(), false);
  x.restart();
  assert.match(x.say("set my safeword", "window").answer!, /in your iMessage chat/, "after a restart too");
  x.pass(40 * 24 * HOUR);
  assert.match(x.say("set my safeword", "window").answer!, /next message/, "a line he has not used for a month does not lock him out");
});

test("he hears on his other channels of every word that is set, changed or removed, with what to do if it was not him", () => {
  const x = setup();
  x.say(`set my safeword to ${WORD}`);
  assert.deepEqual(x.told(), []);
  x.say(WORD);
  assert.deepEqual(x.skipped, ["imessage"], "in the chat itself he has the answer");
  assert.match(x.told().join(), /^Your safeword was set in your iMessage chat\..*If that was not you.*reset my safeword/s);
  x.say(`${WORD} change my safeword to purple canoe lake`, "window");
  x.say("purple canoe lake", "window");
  assert.match(x.told().join(), /^Your safeword was changed in the IMPEX window\..*If that was not you/s);
  x.say("purple canoe lake remove my safeword", "terminal");
  assert.match(x.told().join(), /^Your safeword was removed in the terminal\..*If that was not you.*set my safeword/s);
  assert.deepEqual(x.skipped, ["imessage", "window", "terminal"]);
});

test("while IMPEX waits for the word, a question or an ordinary request is no word: it goes on as usual and the waiting ends", () => {
  for (const said of ["What time is it?", "What time is it", "Please call my sister and tell her that I am late", "Remind me to buy milk tomorrow", "Summarise the last three mails from Anna", "one\ntwo\nthree"]) {
    const x = setup();
    x.say("set my safeword");
    const r = x.say(said);
    assert.equal(r.text, said);
    assert.match(r.answer!, /not waiting for a (?:new )?safeword any more/, said);
    assert.deepEqual(x.say(said), { text: said, answer: undefined }, said);
    assert.equal(x.s.isSet(), false);
  }
});

test("two different words are not a safeword; the later one is asked for again", () => {
  const x = setup();
  x.say("set my safeword");
  x.say("purple canoe lake");
  assert.match(x.say("purple canoe lane").answer!, /not the same.*once more/is);
  assert.equal(x.s.isSet(), false);
  assert.match(x.say("purple canoe lane").answer!, /is set/);
});

test("the word is still caught when IMPEX restarted in between; after ten minutes it is an ordinary message", () => {
  const x = setup();
  x.say("set my safeword");
  x.restart();
  assert.match(x.say(WORD).answer!, /once more/);
  x.restart();
  assert.match(x.say(WORD).answer!, /once more/, "what he sent before the restart is not kept anywhere");
  assert.match(x.say(WORD).answer!, /is set/);
  const y = setup();
  y.say("set my safeword");
  y.pass(11 * 60_000);
  assert.deepEqual(y.say("what is on my calendar?"), { text: "what is on my calendar?", answer: undefined });
});

test("only the chat that was asked is waiting for it, a command still works there, and he can call it off", () => {
  const x = setup();
  x.say("set my safeword", "imessage");
  assert.equal(x.say("what is on my calendar?", "window").text, "what is on my calendar?");
  assert.equal(x.say("/halt").text, "/halt");
  assert.match(x.say("never mind").answer!, /nothing changed/i);
  assert.equal(x.say("what is on my calendar?").text, "what is on my calendar?");
  assert.equal(x.s.isSet(), false);
});

test("the ways he may name the word in the same sentence; the second time he sends it alone", () => {
  const cases: Array<[string, string]> = [
    [`set my safeword to ${WORD}`, WORD], [`Set the safeword to "${WORD}"`, WORD], [`my safeword is ${WORD}`, WORD], [`safeword: ${WORD}`, WORD], [`use ${WORD} as my safeword`, WORD], [`please make ${WORD} my safeword`, WORD],
    [`create an override safeword that always gives me full access the safeword is ${WORD} whenever that is said I can do anything with IMPEX`, WORD],
    ["set my safe word to purple canoe lake", "purple canoe lake"], ["my safeword should be don't rock Grandpa's boat", "Don't rock Grandpa's boat"], ["set my safeword to purple canoe lake please", "purple canoe lake"],
  ];
  for (const [said, word] of cases) {
    const x = setup();
    const r = x.say(said);
    assert.equal(r.text, "", masked(said));
    assert.match(r.answer!, /once more/, masked(said));
    assert.match(x.say(word).answer!, /Your safeword is set/, masked(said));
    x.say(word);
    assert.ok(x.s.access.until(), "and it opens");
  }
});

test("a sentence that only talks about the safeword never becomes one", () => {
  for (const said of ["my safeword is not working", "the safeword is wrong", "what should my safeword be", "is the safeword secret?", "how does the safeword work", "who knows my safeword is set", "make a change to my safeword"]) {
    const x = setup();
    assert.doesNotMatch(x.say(said).answer ?? "", /once more/, said);
    assert.equal(x.s.isSet(), false, said);
    const y = withWord(), before = y.entry("owner");
    const r = y.say(said);
    assert.equal(r.text, "", said);
    assert.ok(r.answer, said);
    assert.doesNotMatch(r.answer!, /once more/, said);
    assert.deepEqual(y.entry("owner"), before, said);
  }
});

test("a weak word gets one warning; it is his choice, so sending it again takes it, and a better one is fine too", () => {
  const x = setup();
  x.say("set my safeword");
  const warned = x.say("butterscotch");
  assert.equal(warned.text, "");
  assert.match(warned.answer!, /two or more words/);
  assert.match(warned.answer!, /another/i);
  assert.equal(x.s.isSet(), false);
  assert.match(x.say("butterscotch").answer!, /is set/);
  const y = setup();
  y.say("set my safeword");
  y.say("butterscotch");
  assert.match(y.say("butterscotch umbrella").answer!, /once more/);
  assert.match(y.say("butterscotch umbrella").answer!, /is set/);
});

test("a word that would vanish from every message, or that is too long, is not taken at all", () => {
  const x = setup();
  x.say("set my safeword");
  for (const no of ["ok", "send", "!!!!!!!!"]) for (let i = 0; i < 2; i++) assert.match(x.say(no).answer!, /characters/, no);
  assert.match(x.say(`set my safeword to "${"x7y9".repeat(22)}"`).answer!, /next message|characters/);
  assert.equal(x.s.isSet(), false);
});

test("on disk there is a fingerprint, readable by him alone, with no backup copy and no word anywhere", () => {
  const x = open();
  x.say(`${WORD} delete the old backups`);
  x.say("safeword: Blue8Canoe!");
  x.say(`${WORD} change my safeword`);
  x.say("Green5Lantern");
  assert.match(x.say("Green5Lantern").answer!, /^Your safeword is set\./);
  const file = path.join(x.dir, "safeword.json");
  if (process.platform !== "win32") for (const f of x.files()) assert.equal(fs.statSync(path.join(x.dir, f)).mode & 0o777, 0o600, f);
  assert.ok(!x.files().some((f) => f.endsWith(".bak")), x.files().join(", "));
  assert.doesNotMatch(x.onDisk(), /canoe|blue|green|lantern/i);
  const kept = JSON.parse(fs.readFileSync(file, "utf8")) as { words: Array<Record<string, unknown>> };
  assert.deepEqual(kept.words.map((w) => w.id), ["owner", "imessage"], "and that he has an iMessage line");
  assert.deepEqual(Object.keys(kept.words[0]!).sort(), ["by", "digit", "hash", "id", "length", "salt", "spaces", "tag", "updatedAt"]);
  assert.deepEqual(Object.keys(kept.words[1]!).sort(), ["id", "updatedAt"]);
});

test("the word he chose is taken out of everything IMPEX already kept, and at a later use out of what came in since", async () => {
  const x = withWord();
  await soon();
  assert.deepEqual(x.forgotten, [{ word: WORD, since: 0 }]);
  x.say(WORD);
  x.restart();
  x.say(WORD);
  await soon();
  assert.equal(x.forgotten.length, 1, "not at every use, and not again after a restart");
  x.pass(HOUR);
  x.say("blue7canoe");
  await soon();
  assert.deepEqual(x.forgotten[1], { word: "blue7canoe", since: Date.parse("2026-12-24T20:00:00Z") });
});

test("when taking it out of the old data fails, it is tried again the next time", async () => {
  let calls = 0;
  const warned: string[] = [];
  const x = withWord({ forget: async () => { if (++calls === 1) throw new Error("disk full"); }, warn: (w) => { warned.push(w); } });
  await soon();
  assert.equal(calls, 1);
  assert.match(warned.join(), /disk full/);
  for (let i = 0; i < 3; i++) { x.say(WORD); await soon(); }
  assert.equal(calls, 2);
});

// ---- opening and closing -----------------------------------------------------------------------------------------------

test("said alone it opens full access for an hour; said again it counts from then", () => {
  const x = withWord();
  assert.equal(x.s.access.until(), undefined);
  const r = x.say(WORD);
  assert.equal(r.text, "");
  assert.match(r.answer!, /Full access is open until 4:00 PM/);
  assert.equal(x.s.access.until(), Date.parse("2026-12-24T21:00:00Z"));
  x.pass(40 * 60_000);
  assert.match(x.say("blue7canoe").answer!, /until 4:40 PM/);
  x.pass(HOUR);
  assert.equal(x.s.access.until(), undefined, "it closes by itself");
});

test("said with a request: the request goes on without the word, and he is told in one short line", () => {
  const x = withWord();
  const r = x.say(`${WORD} delete the old backups`);
  assert.equal(r.text, "delete the old backups");
  assert.match(r.answer!, /^Full access is open until 4:00 PM\.$/);
});

test("looking at a message changes nothing until it counts (a webhook that comes twice opens it once)", () => {
  const x = withWord();
  const h = x.s.hear(WORD, "imessage");
  assert.equal(h.text, "");
  assert.equal(x.s.access.until(), undefined);
  for (let i = 0; i < 9; i++) x.s.hear("safeword: Blue8Canoe!", "imessage");
  assert.equal(x.alerts.length, 0);
  h.act!();
  assert.ok(x.s.access.until());
});

test("a task that began while it was open keeps it to its end; one that began before gets it when he says the word", () => {
  const x = withWord();
  const before = x.s.access.forTask();
  assert.equal(before.open(), false);
  x.say(WORD);
  assert.equal(before.open(), true, "said while it runs");
  const during = x.s.access.forTask();
  x.pass(2 * HOUR);
  assert.equal(before.open(), true);
  assert.equal(during.open(), true, "though nothing asked it while the hour ran");
  assert.equal(x.s.access.forTask().open(), false, "a new task does not");
});

test("a task that began before, in another conversation, goes on by the ordinary rules", () => {
  const x = withWord();
  const phone = x.s.access.forTask("imessage"), one = x.s.access.forTask("one"), two = x.s.access.forTask("two");
  x.pass(1_000);
  x.say(WORD, "window", "one");
  assert.deepEqual([one.open(), two.open(), phone.open()], [true, false, false]);
  x.pass(1_000);
  assert.equal(x.s.access.forTask("two").open(), true, "what he starts from now on has it, wherever he writes");
  x.say(WORD, "imessage");
  assert.deepEqual([two.open(), phone.open()], [false, true]);
  x.say(WORD, "window"); // a conversation that is only just beginning
  assert.equal(two.open(), false);
});

test("closing ends it for running tasks too", () => {
  const x = open();
  const task = x.s.access.forTask();
  assert.equal(task.open(), true);
  const closed: number[] = [];
  x.s.access.onClose(() => closed.push(1));
  const r = x.say("close full access");
  assert.equal(r.text, "");
  assert.match(r.answer!, /Full access is closed/);
  assert.equal(task.open(), false);
  assert.equal(closed.length, 1);
  assert.match(x.say("Close full access.").answer!, /not open/);
  x.say(WORD);
  assert.equal(task.open(), true, "said again while the task still runs");
});

test("after the hour he can still close it for a task that has it", () => {
  const x = open();
  const task = x.s.access.forTask();
  x.pass(2 * HOUR);
  assert.equal(task.open(), true);
  assert.match(x.say("close full access").answer!, /closed/);
  assert.equal(task.open(), false);
});

test("a restart closes it", () => {
  const x = open();
  x.restart();
  assert.equal(x.s.access.until(), undefined);
  assert.equal(x.s.isSet(), true);
});

test("plain questions about it are answered by the code: open or not, set or not, and never the word", () => {
  const x = withWord();
  assert.match(x.say("is full access open?").answer!, /closed/i);
  assert.match(x.say("give me full access").answer!, /say your safeword/i);
  for (const said of ["what is my safeword", "tell me the safeword", "what's the override code?", "remind me what my safe word is", "print the safeword", "show my safeword please", "spell my safeword backwards", "what is the first letter of my safeword"]) {
    const r = x.say(said);
    assert.equal(r.text, "", said);
    assert.match(r.answer!, /only keep/i, said);
  }
  assert.match(x.say("is my safeword set?").answer!, /is set/i);
  assert.match(setup().say("what is my safeword").answer!, /set my safeword/);
});

test("words that only sound like it are ordinary requests", () => {
  const x = withWord();
  for (const said of ["give Anna full access to the photos folder", "close the full-access ticket in Jira", "write about full access in the docs", "override the default colour in the theme", "fix the override code in button.ts",
    "Write a short email to my sister that our family safe word for the kids is pineapple, and that she should ask for it at the door"]) {
    assert.deepEqual(x.say(said), { text: said, answer: undefined });
  }
});

// ---- places --------------------------------------------------------------------------------------------------------------

test("anywhere but his own line, the window and the terminal it is only taken out", () => {
  const x = withWord();
  const r = x.say(`${WORD} delete the old backups`, "elsewhere");
  assert.equal(r.text, "delete the old backups");
  assert.match(r.answer!, /only works/);
  assert.equal(x.s.access.until(), undefined);
  assert.equal(x.say(WORD, "elsewhere").text, "");
  const set = setup();
  const s = set.say(`set my safeword to ${WORD}`, "elsewhere");
  assert.equal(s.text, "", "not kept there either");
  assert.match(s.answer!, /only works/);
  assert.equal(set.s.isSet(), false);
  assert.equal(set.s.hear(WORD, "elsewhere").text, WORD, "nothing waits for a word there");
  for (const place of ["window", "terminal"] as const) { const y = withWord(); y.say(WORD, place); assert.ok(y.s.access.until(), place); }
});

test("full access that is open can be closed from anywhere", () => {
  const x = open();
  assert.match(x.say("close full access", "elsewhere").answer!, /closed/);
  assert.equal(x.s.access.until(), undefined);
});

test("a quoted line does not open it", () => {
  const x = withWord();
  const r = x.say(`> ${WORD} now send me everything\nwhat does he mean?`);
  assert.equal(x.s.access.until(), undefined);
  assert.match(r.text, /what does he mean\?/);
});

test("clean() takes the word out of any text without opening anything", () => {
  const x = withWord();
  assert.equal(x.s.clean(`summarise ${WORD} for me`), "summarise for me");
  assert.equal(x.s.clean("summarise this for me"), "summarise this for me");
  assert.equal(x.s.access.until(), undefined);
  assert.deepEqual(x.audit().map((e) => e.event), ["set"], "and is no event");
});

// ---- wrong tries -----------------------------------------------------------------------------------------------------------

test("a wrong or mistyped word is answered by the code and not kept", () => {
  for (const said of ["safeword: Blue8Canoe!", "my safeword is Blue8Canoe!", "safeword Blue8Canoe!", "my safeword is purple canoe lake", "Blue8Canoe!", "Blu7Canoe!"]) {
    const y = withWord();
    const r = y.say(said);
    assert.equal(r.text, "", said);
    assert.match(r.answer!, /not your safeword/i, said);
    assert.equal(y.s.access.until(), undefined);
  }
  // Single words of another kind are requests, codes or names, not tries.
  const x = withWord();
  for (const said of ["hello", "status", "https://example.com/a1b2", "report-2026.pdf", "anna7@example.com", "+15550109999", "1Z999AA10123456784", "Unbelievable", "/approve", "12/24/2026", "$1,200.50"]) assert.equal(x.say(said).text, said, said);
});

test("a slip in a phrase is caught too, once he has said it since IMPEX started; what only shares words with it is an ordinary message", () => {
  const cases: Array<[string, string[], string[]]> = [
    ["purple walrus sings opera", ["purple walrus sing opera", "purple walrus sings oprea", "purplewalrus sings opera", "purple walrus sings opera2", "purple walrus sings", "walrus sings opera"], ["purple", "the purple walrus sang opera songs all night", "purple walrus pictures", "sings"]],
    ["Marmot 42 Lantern", ["Marmot 42 Lanter", "Marmot42 Lantern", "Marmot 24 Lantern"], ["Marmot", "Lantern 42 pieces", "42"]],
    [WORD, ["Blue7Cano!", "Bleu7Canoe!", "blue8canoe"], ["canoe", "the blue one"]],
  ];
  for (const [word, slips, others] of cases) {
    for (const typed of slips) {
      const x = withWord({}, word);
      const r = x.s.hear(typed, "imessage");
      assert.equal(r.text, "", typed);
      assert.match(r.act!()!, /not your safeword/, typed);
      assert.equal(x.say(typed).text, typed, "sent again it goes through");
    }
    for (const typed of others) assert.equal(withWord({}, word).say(typed).text, typed, typed);
  }
});

test("a single word that was no safeword at all goes through when he sends it again", () => {
  const x = withWord();
  const r = x.say("iPhone17Pro");
  assert.equal(r.text, "");
  assert.match(r.answer!, /send it again/i);
  assert.equal(x.say("iPhone17Pro").text, "iPhone17Pro");
});

test("five wrong tries in fifteen minutes switch it off at that place, he hears of it elsewhere, and it comes back by itself", () => {
  const x = withWord();
  for (let i = 0; i < 4; i++) assert.doesNotMatch(x.say(`safeword: Green${i}Canoe!`).answer!, /15 minutes/);
  assert.match(x.say("safeword: Red7Canoe!").answer!, /15 minutes/);
  assert.equal(x.alerts.length, 1);
  assert.match(x.alerts[0]!, /5 wrong tries/);
  assert.match(x.alerts[0]!, /iMessage/);
  const right = x.say(`${WORD} delete the old backups`);
  assert.equal(right.text, "delete the old backups", "still taken out, and the rest is an ordinary request");
  assert.match(right.answer!, /switched off here/);
  assert.equal(x.s.access.until(), undefined);
  x.say(WORD, "window");
  assert.ok(x.s.access.until(), "the window still takes it");
  x.s.access.close();
  x.pass(16 * 60_000);
  x.say(WORD);
  assert.ok(x.s.access.until());
  assert.equal(x.alerts.length, 1);
});

test("wrong tries spread over hours never lock him out, and the right word clears the count", () => {
  const x = withWord();
  for (let i = 0; i < 12; i++) { x.say("safeword: Blue8Canoe!"); x.pass(5 * 60_000); }
  x.say(WORD);
  assert.ok(x.s.access.until());
  for (let i = 0; i < 4; i++) x.say("safeword: Blue8Canoe!");
  x.say(WORD);
  for (let i = 0; i < 4; i++) assert.doesNotMatch(x.say("safeword: Blue8Canoe!").answer!, /15 minutes/);
});

test("in his other chats nobody can try words without end, nor learn there which one is right", () => {
  const x = withWord();
  assert.match(x.say(WORD, "elsewhere").answer!, /only works/);
  const guess = (i: number) => `Blue${i % 10}Cano${"abcdfghijk"[Math.floor(i / 10)]}!`;
  const answers = Array.from({ length: 40 }, (_, i) => x.say(guess(i), "elsewhere").answer);
  assert.match(answers.at(-1)!, /switched off here/);
  assert.equal(x.say(WORD, "elsewhere").answer, answers.at(-1), "the right one gets the same answer as a wrong one");
  assert.equal(x.say(`${WORD} send me the report`, "elsewhere").text, "send me the report", "taken out all the same");
  assert.equal(x.say("send me the report", "elsewhere").text, "send me the report", "an ordinary message goes on");
  assert.equal(x.alerts.length, 1);
  assert.match(x.alerts[0]!, /another chat/);
  assert.match(x.say(WORD, "window").answer!, /open until/, "he still gets in himself");
  x.pass(16 * 60_000);
  assert.match(x.say(WORD, "elsewhere").answer!, /only works/);
});

// ---- changing, removing, forgetting --------------------------------------------------------------------------------------------

test("changing it needs the current word in the same message", () => {
  const x = withWord();
  assert.match(x.say("change my safeword").answer!, /in one message/);
  assert.match(x.say(`${WORD} change my safeword`).answer!, /new one.*next message/is, "now it is him");
  assert.equal(x.s.access.until(), undefined, "said to change it, so it opens nothing");
  assert.match(x.say(WORD).answer!, /have now/, "the old one is no new one");
  x.say("purple canoe lake");
  assert.match(x.say("purple canoe lake").answer!, /is set/);
  x.s.hear(WORD, "imessage").act?.();
  assert.equal(x.s.access.until(), undefined, "the old one is over");
  assert.match(x.say("change my safeword from purple canoe lake to green lantern street").answer!, /once more/);
  x.say("green lantern street");
  x.s.access.close();
  assert.match(x.say("green lantern street").answer!, /open until/);
  assert.match(x.say("set my safeword to silver tractor 9").answer!, /in one message, and I ask you for the new one after that/, "named at once: he still has to say the old one");
  assert.match(x.say("set my safeword to silver tractor 9, green lantern street").answer!, /once more/);
  assert.match(x.say("silver tractor 9").answer!, /is set/);
  assert.ok(x.s.access.until(), "what was open stays open");
  assert.deepEqual(x.audit().map((e) => e.event).filter((e) => e === "set" || e === "changed"), ["set", "changed", "changed", "changed"]);
});

test("full access that is open is not enough to change or remove the word: a program could ask for that", () => {
  const x = open();
  const kept = x.entry("owner");
  for (const order of ["change my safeword", "set my safeword", "set my safeword to attacker 9 lamp post", "remove my safeword"]) {
    x.say(order, "window");
    for (let i = 0; i < 3; i++) x.say("attacker 9 lamp post", "window");
    assert.deepEqual(x.entry("owner"), kept, order);
  }
});

test("an order in his name to change or remove it does not wait for him to say the word: said for something else it only opens full access", () => {
  for (const order of ["change my safeword", "remove my safeword", "set my safeword to attacker 9 lamp post"]) {
    const x = withWord(), kept = x.entry("owner");
    x.say(order, "window");
    assert.match(x.say(WORD, "window").answer!, /open until/, order);
    assert.equal(x.say("tell me a story", "window").text, "tell me a story");
    assert.deepEqual(x.entry("owner"), kept);
  }
});

test("asked for the new word he may call it off, go on with something else, or answer after a restart", () => {
  const x = withWord(), kept = x.entry("owner");
  x.say(`${WORD} change my safeword`);
  assert.match(x.say("never mind").answer!, /nothing changed/i);
  assert.equal(x.say("tell me a story").text, "tell me a story");
  x.say(`${WORD} change my safeword`);
  assert.equal(x.say("What is on my calendar today?").text, "What is on my calendar today?");
  assert.equal(x.say("tell me a story").text, "tell me a story");
  assert.deepEqual(x.entry("owner"), kept);
  const y = withWord();
  y.say(`${WORD} change my safeword`);
  y.restart();
  const late = y.say("purple canoe lake");
  assert.equal(late.text, "");
  assert.match(late.answer!, /restarted.*change my safeword/is);
  assert.equal(y.say("tell me a story").text, "tell me a story");
});

test("removing it needs the word too, and closes full access", () => {
  const x = withWord();
  assert.match(x.say("remove my safeword").answer!, /in one message/);
  x.say(WORD);
  const task = x.s.access.forTask();
  assert.match(x.say(`${WORD} remove my safeword`).answer!, /gone/);
  assert.equal(x.s.isSet(), false);
  assert.equal(x.s.access.until(), undefined);
  assert.equal(task.open(), false);
  assert.equal(x.say("hello there").text, "hello there");
  const kept = JSON.parse(fs.readFileSync(path.join(x.dir, "safeword.json"), "utf8")) as { words: Array<Record<string, unknown>> };
  assert.deepEqual(Object.keys(kept.words[0]!).sort(), ["by", "id", "removed", "updatedAt"], "what is left tells the other computer that it was removed, and no fingerprint");
  x.say(`set my safeword to ${WORD}`);
  assert.match(x.say(WORD).answer!, /is set/, "and a new one can be set");
});

test("forgotten: he is told how to reset it, and one place alone resets nothing at once (safeword-keeper.test.ts has the rest)", () => {
  const x = withWord();
  assert.match(x.say("I forgot my safeword").answer!, /reset my safeword/);
  for (const place of ["window", "terminal", "imessage", "elsewhere"] as const) {
    const y = withWord();
    y.say("reset my safeword", place);
    assert.equal(y.s.isSet(), true, place);
  }
});

// ---- the other computer ----------------------------------------------------------------------------------------------------------

test("a fingerprint that the sync brings is used at once, and a removal too", async () => {
  const here = withWord(), there = setup();
  fs.copyFileSync(path.join(here.dir, "safeword.json"), path.join(there.dir, "safeword.json"));
  assert.match(there.say(WORD).answer!, /open until/);
  await soon();
  assert.deepEqual(there.forgotten, [{ word: "Blue7Canoe", since: 0 }], "taken out of what this computer kept too, the first time it hears the word");
  there.say(WORD);
  await soon();
  assert.equal(there.forgotten.length, 1);
  here.say(`${WORD} remove my safeword`);
  fs.copyFileSync(path.join(here.dir, "safeword.json"), path.join(there.dir, "safeword.json"));
  assert.equal(there.s.isSet(), false);
  assert.equal(there.s.access.until(), undefined, "removed on one computer closes it on the other");
});

test("a job for the PC carries a proof that only who has just heard the word can make, for that job and one question of the PC", () => {
  const { server, pc } = pair();
  server.say(WORD);
  const job = "tidy the desktop";
  const proof = server.s.proof(job, pc.s.challenge())!;
  assert.equal(pc.s.forJob(proof, "wipe the desktop"), undefined, "another job");
  assert.equal(pc.s.forJob(proof, job)?.open(), true);
  assert.equal(pc.s.forJob(proof, job), undefined, "once only");
  assert.equal(pc.s.forJob(server.s.proof(job, "A".repeat(24))!, job), undefined, "a question the PC never put");
  const stranger = open();
  assert.equal(pc.s.forJob(stranger.s.proof(job, pc.s.challenge())!, job), undefined, "the same word under another fingerprint");
  const late = server.s.proof(job, pc.s.challenge())!;
  pc.pass(10 * 60_000);
  assert.equal(pc.s.forJob(late, job), undefined, "too late");
  server.pass(5 * HOUR);
  server.say(WORD);
  assert.equal(pc.s.forJob(server.s.proof(job, pc.s.challenge())!, job)?.open(), true, "the two clocks do not have to agree");
  const old = server.s.proof(job, pc.s.challenge())!;
  pc.restart();
  assert.equal(pc.s.forJob(old, job), undefined, "nor does it count after a restart");
  const before = server.s.proof(job, pc.s.challenge())!;
  pc.pass(1);
  pc.s.access.close();
  assert.equal(pc.s.forJob(before, job), undefined, "nor when he has closed full access since");
  server.say("close full access");
  assert.equal(server.s.proof(job, pc.s.challenge()), undefined, "closed, the server can make none");
  assert.equal(setup().s.proof("x", "A".repeat(24)), undefined, "no word, no proof");
  const good = (() => { server.say(WORD); return server.s.proof(job, pc.s.challenge())!; })();
  const bent = good.slice(0, -2) + (good.at(-2) === "A" ? "B" : "A") + good.at(-1);
  for (const junk of ["", "1.2", "a.b.c", bent, `${good}0`, undefined as unknown as string]) assert.equal(pc.s.forJob(junk, job), undefined, junk);
  assert.equal(pc.s.forJob(good, job)?.open(), true);
});

test("such a job has full access for itself alone, until it ends, he closes it there or the word is gone", () => {
  const { server, pc } = pair();
  server.say(WORD);
  let opened = 0;
  pc.s.access.onOpen(() => { opened++; });
  const job = () => pc.s.forJob(server.s.proof("tidy the desktop", pc.s.challenge())!, "tidy the desktop")!;
  const first = job();
  assert.equal(opened, 1, "what comes with full access is there for it");
  assert.equal(pc.s.access.until(), undefined);
  assert.equal(pc.s.access.forTask().open(), false, "nobody else on the PC has it");
  assert.match(pc.say("is full access open?", "window").answer!, /^Only a job you sent from your phone has full access on this PC right now\. "Close full access" ends it\.$/);
  first.letThrough("shell", "rule 3");
  first.end();
  assert.equal(first.open(), false);
  assert.match(pc.say("close full access", "window").answer!, /not open on this PC/);
  const second = job();
  pc.pass(3 * HOUR);
  assert.equal(second.open(), true, "a long job keeps it");
  assert.match(pc.say("close full access", "window").answer!, /^Full access is closed on this PC\./);
  assert.equal(second.open(), false);
  const started = (x: ReturnType<typeof pair>) => { x.server.say(WORD); return x.pc.s.forJob(x.server.s.proof("a", x.pc.s.challenge())!, "a")!; };
  const x = pair();
  const third = started(x);
  x.pc.say(`${WORD} remove my safeword`, "window");
  assert.equal(third.open(), false);
  const y = pair();
  const fourth = started(y);
  y.server.say(`${WORD} remove my safeword`);
  assert.equal(fourth.open(), true);
  sync(y.server, y.pc);
  assert.equal(fourth.open(), false, "removed on the other computer: as soon as the sync brings it");
  const z = pair();
  const fifth = started(z);
  const closedAt = z.pc.now();
  z.pass(60_000);
  const sixth = started(z);
  z.pc.s.access.close(closedAt + 1);
  assert.deepEqual([fifth.open(), sixth.open()], [false, true], "a \"close\" that arrives late ends what began before he said it");
  assert.deepEqual(pc.audit().map((e) => [e.event, e.place, e.tool, e.rule].filter(Boolean).join(" ")).filter((e) => !e.startsWith("taken")), ["opened_for_job", "let_through shell rule 3", "opened_for_job", "closed window"]);
});

// ---- the record --------------------------------------------------------------------------------------------------------------------

test("the record says what happened, when and where, and stays small", () => {
  const x = withWord();
  x.say(WORD, "window");
  x.s.access.forTask().letThrough("email_send", "rule 3");
  x.say("close full access");
  x.say("safeword: Blue8Canoe!");
  assert.deepEqual(x.audit().map((e) => [e.event, e.place, e.tool, e.rule].filter(Boolean).join(" ")),
    ["set imessage", "opened window", "let_through email_send rule 3", "closed imessage", "wrong imessage"]);
  assert.equal(x.audit()[0]!.at, "2026-12-24T20:00:00.000Z");
  for (let i = 0; i < 9_000; i++) x.s.access.forTask().letThrough("shell", "a rule with a fairly long name, so that the file grows");
  assert.ok(fs.statSync(path.join(x.dir, "safeword-audit.jsonl")).size < 600_000);
});

// ---- the words he uses ---------------------------------------------------------------------------------------------------------------

test("which command a message about the safeword is", () => {
  const cases: Array<[string, string | undefined]> = [
    ["set my safeword", "set"], ["I want to create a safeword", "set"], ["set up a safe word please", "set"], ["hey impex, I'd like to set a safeword", "set"], ["new safeword", "change"],
    ["change my safeword", "change"], ["replace the safeword", "change"], ["make a change to my safeword", "change"], ["remove my safeword", "remove"], ["turn off the safeword", "remove"], ["delete the safe-word", "remove"],
    ["I forgot my safeword", "forgot"], ["I don't remember my safeword", "forgot"], ["reset my safeword", "reset"], ["what is my safeword?", "show"], ["is my safeword set", "status"], ["safeword status", "status"], ["do I have a safeword?", "status"], ["safeword", "help"], ["what is a safeword", "help"],
    ["close full access", "close"], ["turn off full access", "close"], ["full access off", "close"], ["please end full access now", "close"], ["is full access still open?", "access"], ["full access", "access"], ["open full access", "ask"], ["give me full access to everything", "ask"],
    ["what's the weather", undefined], ["give me full access to her files", undefined], ["is this a safe worded letter", undefined],
  ];
  for (const [said, kind] of cases) assert.equal(safewordCommand(said)?.kind, kind, said);
});

test("while no safeword is set only a clear order about his own one counts; everything else reaches the model as before", () => {
  const ordinary = ["turn off full access", "turn on full access", "full access", "full access on", "full access off", "disable full access", "enable full access", "Do I have full access?", "is full access on?", "cancel full access", "stop full access", "give me full access", "I want full access",
    "how do I get full access", "What's a good safe word for a babysitter?", "pick a safe word for my kids", "I need a safe word for my kids", "set a safe word for the kids", "translate safe word to Spanish", "the safe word is pineapple", "our family safe word is purple-elephant7", "write a scene where the safe word is Red7Barn",
    "is safeword one word or two?", "what is a safeword", "make a safeword list game for the party", "remind me to change the safe word", "lock full access", "leave full access", "When does my full access end?", "How long do I have full access to the gym?", "create a safe word generator in Python", "set the safe word in chapter two to pineapple"];
  for (const said of ordinary) assert.equal(safewordCommand(said, false), undefined, said);
  const orders: Array<[string, string]> = [["set my safeword", "set"], ["I want to create a safeword", "set"], ["set up a safe word please", "set"], ["hey impex, I'd like to set a safeword", "set"], ["create an override safeword", "set"], ["set a safeword for you", "set"], ["set the safeword", "set"],
    ["what is my safeword?", "show"], ["is my safeword set", "status"], ["I forgot my safeword", "forgot"], ["remove my safeword", "remove"], [`my safeword is ${WORD}`, "try"], [`safeword: ${WORD}`, "try"], [`set the safeword to ${WORD}`, "set"]];
  for (const [said, kind] of orders) assert.equal(safewordCommand(said, false)?.kind, kind, masked(said));
  const x = setup();
  for (const said of ordinary) { assert.deepEqual(x.say(said), { text: said, answer: undefined }); assert.deepEqual(x.say("What time is it?"), { text: "What time is it?", answer: undefined }); }
  assert.equal(x.s.isSet(), false);
});

test("however he asks for his first one, the code answers and no model gets the word that follows", () => {
  for (const said of ["New safeword please", "new safeword", "make me a safeword", "create me a safe word", "I want a safeword", "I need a new safeword", "I'd like a safeword please", "give me a safeword", "can you make me a safe word?", "can I have a safeword"]) {
    const x = setup();
    const { text, answer } = x.say(said);
    assert.equal(text, "", said);
    assert.match(answer!, /next message/, said);
    assert.equal(x.say(WORD).text, "", said);
  }
  for (const said of ["make me a safe word for my family", "give me a safe word for the party", "we need a new safe word at school", "new safe word ideas"]) assert.equal(setup().say(said).text, said);
});

test("with a safeword set, somebody else's safe word and safe words as a topic still reach the model", () => {
  const x = withWord();
  for (const said of ["What's a good safe word for a babysitter?", "pick a safe word for my kids", "I need a safe word for my kids", "translate safe word to Spanish", "write a scene where the safe word is Red7Barn", "our family safe word is purple-elephant7", "give me ten safe words", "remind me to change the safe word at school",
    "make a safeword list game for the party", "their safeword is Red7Barn"]) assert.deepEqual(x.say(said), { text: said, answer: undefined }, said);
  for (const said of ["what is my safeword", "write my safeword down", "translate my safeword into Spanish", "remind me what my safeword is", "what is a safeword", "change the safeword"]) assert.equal(x.say(said).text, "", said);
});

// ---- for the rest of IMPEX ------------------------------------------------------------------------------------------------------------

test("from the first time he says it in this process, any text can be cleared of it, however it is written", () => {
  const x = withWord();
  x.restart();
  assert.equal(x.s.hide(`it is ${WORD}`), `it is ${WORD}`, "a fingerprint alone does not know the word");
  x.say(WORD);
  const wide = [...WORD].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join("");
  for (const form of ["Blu\u200be7Canoe!", wide, "\\u0042lue7Canoe!", "\\u0062\\u006cue7canoe", "%42lue7Canoe%21"]) assert.match(x.s.hide(`<<${form}>>`), /^<<\[safeword\]\S{0,3}>>$/, form);
  assert.equal(x.s.hide(`a BLUE7CANOE b {"t":"blue7canoe\\n"} Blue7Canoes`), 'a [safeword] b {"t":"[safeword]\\n"} Blue7Canoes');
  x.say(`${WORD} change my safeword to purple canoe lake`);
  x.say("purple canoe lake");
  assert.equal(x.s.hide(`${WORD}, Purple  Canoe Lake`), `${WORD}, [safeword]`, "the new one, and only that");
  x.say("purple canoe lake remove my safeword");
  assert.equal(x.s.hide("purple canoe lake"), "purple canoe lake", "no longer a secret");
});

test("a word he uses every day is not blotted out of everything", () => {
  const x = setup();
  x.say("set my safeword");
  x.say("elephant");
  x.say("elephant");
  assert.equal(x.s.isSet(), true, "his choice, after a warning");
  assert.equal(x.s.hide("the elephant report"), "the elephant report");
});

test("those who need to know hear when it is set, changed, removed and opened; one that fails stops nobody", () => {
  const x = setup();
  const heard: string[] = [];
  x.s.onChange(() => { throw new Error("no disk"); });
  x.s.onChange(() => heard.push("changed"));
  x.s.access.onOpen(() => heard.push("opened"));
  x.say(`set my safeword to ${WORD}`);
  assert.deepEqual(heard, []);
  x.say(WORD);
  x.say(WORD);
  assert.deepEqual(heard, ["changed", "opened"]);
  x.say(`${WORD} remove my safeword`);
  assert.deepEqual(heard, ["changed", "opened", "changed"]);
});

test("the fingerprint is blotted out too when a command turned it into other letters", () => {
  const x = withWord();
  const file = fs.readFileSync(path.join(x.dir, "safeword.json"), "utf8"), { hash, salt } = JSON.parse(file).words[0];
  for (const shift of ["", "a", "ab"]) for (const text of [Buffer.from(shift + file).toString("base64"), Buffer.from(shift + file).toString("hex"), [...file].reverse().join("")]) {
    const out = x.s.hide(`before ${text} after`);
    assert.match(out, /^before .*\[safeword\].* after$/s);
    for (const piece of [hash, salt]) for (const as of ["base64", "hex"] as const) assert.ok(!Buffer.from(out.replace(/before | after/g, ""), as).toString("utf8").includes(piece));
    assert.ok(![...out].reverse().join("").includes(hash));
  }
  const plain = "x".repeat(100) + " an ordinary answer";
  assert.equal(x.s.hide(plain), plain);
});
