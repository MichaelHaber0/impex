// The owner's safeword as a service (ADR-0404): setting it, opening and closing full access, wrong tries and the lock, what is kept
// on disk, and that no answer ever carries the word. No network, no model; every word here is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setImmediate as soon } from "node:timers/promises";
import { createSafeword, type Place, type SafewordOptions } from "../../src/override/safeword.ts";
import { safewordCommand } from "../../src/override/words.ts";

const WORD = "Blue7Canoe!";
const HOUR = 3_600_000;
const secret = /blue\W*7\W*canoe/i;
const masked = (text: string) => text.replace(secret, "<word>");

function setup(o: Partial<SafewordOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-safeword-"));
  let t = Date.parse("2026-12-24T20:00:00Z"); // 3:00 PM in New York
  const alerts: string[] = [];
  const forgotten: Array<{ word: string; since: number }> = [];
  const make = () => createSafeword({ dataDir: dir, now: () => t, zone: () => "America/New_York", home: true, alert: (text) => { alerts.push(text); }, forget: (word, since) => { forgotten.push({ word, since }); }, ...o });
  let s = make();
  return {
    dir, alerts, forgotten,
    get s() { return s; },
    restart() { s = make(); },
    pass(ms: number) { t += ms; },
    say(text: string, place: Place = "imessage") {
      const h = s.hear(text, place);
      const answer = h.act?.();
      assert.doesNotMatch(`${h.text}\n${answer ?? ""}`, secret, `the word came back for: ${masked(text)}`);
      return { text: h.text, answer };
    },
    files: () => fs.readdirSync(dir).sort(),
    onDisk: () => fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n"),
    audit: () => { try { return fs.readFileSync(path.join(dir, "safeword-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>); } catch { return []; } },
  };
}
const withWord = (o: Partial<SafewordOptions> = {}) => {
  const x = setup(o);
  x.say(`set my safeword to ${WORD}`);
  x.say(WORD);
  return x;
};
const open = (o: Partial<SafewordOptions> = {}) => { const x = withWord(o); x.say(WORD); return x; };

// ---- setting it ------------------------------------------------------------------------------------------------------

test("before a word is set an ordinary message passes untouched and nothing is written", () => {
  const x = setup();
  assert.deepEqual(x.say("delete the old backups"), { text: "delete the old backups", answer: undefined });
  assert.equal(x.s.isSet(), false);
  assert.deepEqual(x.files(), []);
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
    const r = x.say(said);
    assert.equal(r.text, "", said);
    assert.ok(r.answer, said);
    assert.doesNotMatch(r.answer!, /once more/, said);
    assert.equal(x.s.isSet(), false, said);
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
  for (const no of ["ok", "send", "!!!!!!!!", "x7 ".repeat(60)]) for (let i = 0; i < 2; i++) assert.match(x.say(no).answer!, /characters/, no);
  assert.equal(x.s.isSet(), false);
});

test("on disk there is a fingerprint, readable by him alone, with no backup copy and no word anywhere", () => {
  const x = open();
  x.say(`${WORD} delete the old backups`);
  x.say("safeword: Blue8Canoe!");
  x.say("change my safeword");
  x.say("Green5Lantern");
  assert.match(x.say("Green5Lantern").answer!, /^Your safeword is set\./);
  const file = path.join(x.dir, "safeword.json");
  if (process.platform !== "win32") for (const f of x.files()) assert.equal(fs.statSync(path.join(x.dir, f)).mode & 0o777, 0o600, f);
  assert.ok(!x.files().some((f) => f.endsWith(".bak")), x.files().join(", "));
  assert.doesNotMatch(x.onDisk(), /canoe|blue|green|lantern/i);
  const kept = JSON.parse(fs.readFileSync(file, "utf8")) as { words: Array<Record<string, unknown>> };
  assert.equal(kept.words.length, 1);
  assert.deepEqual(Object.keys(kept.words[0]!).sort(), ["digit", "hash", "id", "length", "salt", "spaces", "tag", "updatedAt"]);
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
  assert.match(setup().say("give me full access").answer!, /set my safeword/);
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

// ---- changing, removing, forgetting --------------------------------------------------------------------------------------------

test("changing it needs the current word, said in the last hour or in the same message", () => {
  const x = withWord();
  assert.match(x.say("change my safeword").answer!, /current safeword/);
  assert.match(x.say("set my safeword to purple canoe lake").answer!, /current safeword/);
  assert.equal(x.say("purple canoe lake").text, "purple canoe lake", "nothing changed");
  x.say(WORD);
  assert.match(x.say("change my safeword").answer!, /next message/);
  assert.match(x.say(WORD).answer!, /have now/, "the old one is no new one");
  x.say("purple canoe lake");
  assert.match(x.say("purple canoe lake").answer!, /is set/);
  x.s.access.close();
  x.s.hear(WORD, "imessage").act?.();
  assert.equal(x.s.access.until(), undefined, "the old one is over");
  assert.match(x.say("change my safeword from purple canoe lake to green lantern street").answer!, /once more/);
  x.say("green lantern street");
  x.s.access.close();
  assert.match(x.say("green lantern street").answer!, /open until/);
  assert.deepEqual(x.audit().map((e) => e.event).filter((e) => e === "set" || e === "changed"), ["set", "changed", "changed"]);
});

test("removing it needs the word too, and closes full access", () => {
  const x = withWord();
  assert.match(x.say("remove my safeword").answer!, /current safeword/);
  x.say(WORD);
  const task = x.s.access.forTask();
  assert.match(x.say("remove my safeword").answer!, /gone/);
  assert.equal(x.s.isSet(), false);
  assert.equal(x.s.access.until(), undefined);
  assert.equal(task.open(), false);
  assert.equal(x.say("hello there").text, "hello there");
  const kept = JSON.parse(fs.readFileSync(path.join(x.dir, "safeword.json"), "utf8")) as { words: Array<Record<string, unknown>> };
  assert.deepEqual(Object.keys(kept.words[0]!).sort(), ["id", "removed", "updatedAt"], "what is left tells the other computer that it was removed, and no fingerprint");
  x.say(`set my safeword to ${WORD}`);
  assert.match(x.say(WORD).answer!, /is set/, "and a new one can be set");
});

test("forgotten: only the window on his own computer can reset it", () => {
  const x = withWord();
  const phone = x.say("I forgot my safeword");
  assert.match(phone.answer!, /reset my safeword/);
  assert.equal(x.s.isSet(), true);
  assert.match(x.say("reset my safeword", "imessage").answer!, /on your PC/);
  assert.equal(x.s.isSet(), true);
  assert.match(x.say("reset my safeword", "window").answer!, /gone/);
  assert.equal(x.s.isSet(), false);
  const server = withWord({ home: false });
  server.say("reset my safeword", "window");
  assert.equal(server.s.isSet(), true, "the window of the server is not his computer");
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
  here.say(WORD);
  here.say("remove my safeword");
  fs.copyFileSync(path.join(here.dir, "safeword.json"), path.join(there.dir, "safeword.json"));
  assert.equal(there.s.isSet(), false);
  assert.equal(there.s.access.until(), undefined, "removed on one computer closes it on the other");
});

/** The server and his PC with the same word, as the sync leaves them. */
function pair() {
  const server = withWord({ home: false }), pc = setup();
  fs.copyFileSync(path.join(server.dir, "safeword.json"), path.join(pc.dir, "safeword.json"));
  return { server, pc };
}

test("a job for the PC carries a proof that only a holder of the same fingerprint can make, for that job and a few minutes", () => {
  const { server, pc } = pair(), stranger = withWord();
  const proof = server.s.proof("tidy the desktop")!;
  assert.doesNotMatch(proof, secret);
  assert.equal(pc.s.forJob(proof, "wipe the desktop"), undefined, "another job");
  assert.equal(stranger.s.forJob(proof, "tidy the desktop"), undefined, "another fingerprint");
  assert.equal(pc.s.forJob(proof, "tidy the desktop")?.open(), true);
  assert.equal(pc.s.forJob(proof, "tidy the desktop"), undefined, "once only");
  const late = server.s.proof("tidy the desktop")!;
  pc.pass(10 * 60_000);
  assert.equal(pc.s.forJob(late, "tidy the desktop"), undefined, "too late");
  server.pass(20 * 60_000);
  assert.equal(pc.s.forJob(server.s.proof("tidy the desktop")!, "tidy the desktop"), undefined, "a clock that runs ahead makes none that lasts longer");
  assert.equal(setup().s.proof("x"), undefined, "no word, no proof");
  const fresh = withWord();
  const good = fresh.s.proof("tidy the desktop")!;
  const bent = good.slice(0, -1) + (good.endsWith("0") ? "1" : "0");
  const later = good.replace(/^\d+/, (n) => String(Number(n) + 60_000));
  for (const junk of ["", "1.2", "a.b.c", bent, later, `${good}0`]) assert.equal(fresh.s.forJob(junk, "tidy the desktop"), undefined, junk);
  assert.equal(fresh.s.forJob(good, "tidy the desktop")?.open(), true);
});

test("such a job has full access for itself alone, until it ends, he closes it there or the word is gone", () => {
  const { server, pc } = pair();
  let opened = 0;
  pc.s.access.onOpen(() => { opened++; });
  const job = () => pc.s.forJob(server.s.proof("tidy the desktop")!, "tidy the desktop")!;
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
  assert.match(pc.say("close full access", "window").answer!, /^Full access is closed on this PC\.$/);
  assert.equal(second.open(), false);
  const third = pc.s.forJob(server.s.proof("tidy the desktop")!, "tidy the desktop");
  assert.equal(third, undefined, "the two clocks are three hours apart now: no proof is good that long");
  const x = pair();
  const fourth = x.pc.s.forJob(x.server.s.proof("a")!, "a")!;
  x.pc.say(WORD, "window");
  x.pc.say("remove my safeword", "window");
  assert.equal(fourth.open(), false);
  const y = pair();
  const fifth = y.pc.s.forJob(y.server.s.proof("a")!, "a")!;
  y.server.say(WORD);
  y.server.say("remove my safeword");
  assert.equal(fifth.open(), true);
  fs.copyFileSync(path.join(y.server.dir, "safeword.json"), path.join(y.pc.dir, "safeword.json"));
  assert.equal(fifth.open(), false, "removed on the other computer: as soon as the sync brings it");
  assert.deepEqual(pc.audit().map((e) => [e.event, e.place, e.tool, e.rule].filter(Boolean).join(" ")), ["opened_for_job", "let_through shell rule 3", "opened_for_job", "closed window"]);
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

test("a damaged file is no word at all, never an open door", () => {
  const x = open({ warn: () => {} });
  fs.writeFileSync(path.join(x.dir, "safeword.json"), "{ broken");
  assert.equal(x.s.isSet(), false);
  assert.equal(x.s.access.until(), undefined);
  x.s.hear(WORD, "imessage").act?.();
  assert.equal(x.s.access.until(), undefined);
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

// ---- for the rest of IMPEX ------------------------------------------------------------------------------------------------------------

test("from the first time he says it in this process, any text can be cleared of it, however it is written", () => {
  const x = withWord();
  x.restart();
  assert.equal(x.s.hide(`it is ${WORD}`), `it is ${WORD}`, "a fingerprint alone does not know the word");
  x.say(WORD);
  assert.equal(x.s.hide(`a BLUE7CANOE b {"t":"blue7canoe\\n"} Blue7Canoes`), 'a [safeword] b {"t":"[safeword]\\n"} Blue7Canoes');
  x.say("change my safeword to purple canoe lake");
  x.say("purple canoe lake");
  assert.equal(x.s.hide(`${WORD}, Purple  Canoe Lake`), `${WORD}, [safeword]`, "the new one, and only that");
  x.say("purple canoe lake");
  x.say("remove my safeword");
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
  x.say("remove my safeword");
  assert.deepEqual(heard, ["changed", "opened", "changed"]);
});
