// The file with the safeword's fingerprint (ADR-0404, E-1930, E-1934): what IMPEX knows is in its memory, so whoever else writes the file
// changes nothing; what his two computers tell each other still counts, and he hears of every change. No network; every word is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { mergeDocs } from "../../src/cli/sync.ts";
import { printOf } from "../../src/override/word.ts";
import { DAY, HOUR, forged, open, pair, setup, sync, withWord, WORD, type Computer } from "./safeword-kit.ts";

const MINE = "attacker 9 lamp post"; // what somebody else would like to be the safeword
const at = (ms: number) => new Date(ms).toISOString();
const opens = (x: Computer, word: string, place: "imessage" | "window" = "window") => { x.s.access.close(); return /open until/.test(x.s.hear(word, place).act?.() ?? ""); };

// ---- somebody else writes the file -----------------------------------------------------------------------------------------

test("whatever something else does to the file, it is put back exactly as it was, his word stays in force and he is told", () => {
  const damage: Record<string, (x: Computer) => void> = {
    "another word, dated later": (x) => x.put({ words: [forged(printOf(MINE), at(x.now() + 1_000))] }),
    "another word, dated 2099": (x) => x.put({ words: [forged(printOf(MINE), "2099-01-01T00:00:00.000Z")] }),
    "another word with the rest as it was": (x) => x.put({ words: [forged(printOf(MINE), at(x.now() + 1_000)), x.entry("imessage")!] }),
    "removed": (x) => x.put({ words: [{ id: "owner", updatedAt: at(x.now() + 1_000), removed: true }] }),
    "an empty list": (x) => x.put({ words: [] }),
    "damaged": (x) => x.put("{ broken"),
    "empty": (x) => x.put(""),
    "gone": (x) => fs.rmSync(x.file),
  };
  for (const [what, harm] of Object.entries(damage)) {
    const x = withWord();
    const before = x.text();
    x.pass(HOUR);
    harm(x);
    x.s.check();
    assert.equal(x.text(), before, what);
    assert.equal(x.told().filter((t) => /fingerprint of your safeword.*put it back/is.test(t)).length, 1, `${what}: he hears of it`);
    assert.equal(opens(x, MINE), false, what);
    assert.equal(opens(x, WORD), true, what);
  }
});

test("a forged fingerprint counts not even for the first message, and closes nothing he has open", () => {
  const x = open();
  const task = x.s.access.forTask();
  x.put({ words: [forged(printOf(MINE), at(x.now() + 1_000))] });
  assert.equal(task.open(), true);
  assert.ok(x.s.access.until());
  x.put({ words: [forged(printOf(MINE), at(x.now() + 1_000))] });
  assert.equal(opens(x, MINE), false);
});

test("a program that writes the file again and again is told to him once an hour, not every time", () => {
  const x = withWord();
  for (let i = 0; i < 5; i++) { x.put("{}"); x.s.check(); x.pass(60_000); }
  assert.equal(x.told().length, 1);
  x.pass(HOUR);
  x.put("{}");
  x.s.check();
  assert.equal(x.told().length, 1);
});

test("nothing is written or said while there is no safeword", () => {
  const x = setup();
  x.s.check();
  assert.deepEqual(x.files(), []);
  assert.deepEqual(x.told(), []);
});

test("a first word that comes with the file counts while IMPEX knows of no iMessage line, and he is told; with a line it does not", () => {
  const theirs = { words: [forged(printOf(MINE), "2026-12-24T19:00:00.000Z")] };
  const without = setup();
  without.put(theirs);
  without.s.check();
  assert.equal(without.s.isSet(), true);
  assert.match(without.told().join("\n"), /safeword.*was set.*If that was not you/is);
  const line = setup();
  line.say("hello there"); // he has written in his iMessage chat
  line.put(theirs);
  line.s.check();
  assert.equal(line.s.isSet(), false);
  assert.equal(opens(line, MINE), false);
});

test("the file is read when IMPEX starts; one that is damaged then is no word at all, never an open door", () => {
  const x = withWord({ warn: () => {} });
  x.restart();
  assert.equal(opens(x, WORD), true);
  x.put("{ broken");
  x.restart();
  assert.equal(x.s.isSet(), false);
  assert.equal(opens(x, WORD), false);
  assert.match(x.told().join("\n"), /could not be read/);
});

test("the file holds a fingerprint with which nothing can be signed: no word, no proof", () => {
  const { server, pc } = pair();
  const nonce = pc.s.challenge();
  assert.equal(server.s.proof("tidy up", nonce), undefined, "he has not said it since IMPEX started to hold it closed");
  server.say(WORD);
  assert.ok(server.s.proof("tidy up", nonce));
  server.restart();
  assert.equal(server.s.proof("tidy up", nonce), undefined, "after a restart he has to say it again");
});

// ---- his two computers -------------------------------------------------------------------------------------------------------

test("set on the phone it counts on the PC; changed or removed there with the word it counts on the phone; nobody is alarmed", () => {
  const { server, pc, sync, pass } = pair();
  assert.equal(opens(pc, WORD), true);
  pass(HOUR);
  pc.say(`${WORD} change my safeword to purple canoe lake`, "window");
  pc.say("purple canoe lake", "window");
  sync();
  assert.equal(opens(server, "purple canoe lake", "imessage"), true);
  assert.equal(opens(server, WORD, "imessage"), false);
  assert.match(server.told().join("\n"), /safeword was changed.*If that was not you/is, "the phone hears of what was done at the PC");
  pass(HOUR);
  pc.say("purple canoe lake remove my safeword", "window");
  sync();
  assert.equal(server.s.isSet(), false);
  assert.match(server.told().join("\n"), /safeword was removed/i);
  pass(HOUR);
  server.say("set my safeword to green lantern street");
  server.say("green lantern street");
  sync();
  assert.equal(opens(pc, "green lantern street"), true, "a new one after that");
  for (const x of [server, pc]) assert.doesNotMatch(x.told().join("\n"), /put it back/);
  assert.equal(server.text(), pc.text(), "both hold the same");
});

test("two changes before the sync: the last one arrives, because each word he left behind has signed it", () => {
  const { server, pc, sync } = pair();
  pc.say(`${WORD} change my safeword to purple canoe lake`, "window");
  pc.say("purple canoe lake", "window");
  pc.say("purple canoe lake change my safeword to green lantern street", "window");
  pc.say("green lantern street", "window");
  pc.told();
  sync();
  assert.equal(opens(server, "green lantern street", "imessage"), true);
  assert.equal(opens(server, WORD, "imessage"), false);
  assert.match(server.told().join("\n"), /safeword was changed/i);
  assert.equal(server.text(), pc.text(), "one word for both");
});

test("both computers changed at once: the phone's word counts, and he hears of it at the PC", () => {
  const { server, pc, sync } = pair();
  pc.say(`${WORD} change my safeword to purple canoe lake`, "window");
  pc.say("purple canoe lake", "window");
  server.say(`${WORD} change my safeword to green lantern street`);
  server.say("green lantern street");
  pc.told();
  sync();
  assert.equal(opens(server, "green lantern street", "imessage"), true);
  assert.equal(opens(pc, "green lantern street"), true);
  assert.match(pc.told().join("\n"), /safeword was changed/i);
  sync();
  assert.equal(server.text(), pc.text());
});

test("a word that the server suddenly has without a signature does not reach the PC while it runs: he is told once, and a start of IMPEX there takes it", () => {
  const { server, pc, sync } = pair();
  // On the server IMPEX was started on a file that something had changed; or he had lost the old word there with the disk.
  server.put({ words: [forged(printOf("green lantern street"), at(server.now() + 1_000)), server.entry("imessage")!] });
  server.restart();
  for (let i = 0; i < 3; i++) sync();
  assert.equal(opens(pc, "green lantern street"), false);
  assert.equal(opens(pc, WORD), true);
  assert.equal(opens(server, "green lantern street", "imessage"), true, "and the PC does not overrule the server");
  const told = pc.told();
  assert.equal(told.length, 1);
  assert.match(told[0]!, /different safewords.*start it again.*change my safeword/is);
  pc.restart();
  sync();
  assert.equal(opens(pc, "green lantern street"), true);
});

test("an IMPEX beside the one that runs believes no changed file either, and leaves the putting back to the other", () => {
  let beside = true;
  const x = withWord({ beside: () => beside });
  const theirs = JSON.stringify({ words: [forged(printOf(MINE), at(x.now() + 1_000))] });
  x.put(theirs);
  x.s.check();
  assert.equal(x.text(), theirs);
  assert.deepEqual(x.told(), []);
  assert.equal(opens(x, MINE), false);
  assert.equal(opens(x, WORD), true);
  beside = false;
  x.put("{}");
  x.s.check();
  assert.notEqual(x.text(), "{}");
});

test("a change that the word before it has not signed does not travel, on neither computer", () => {
  const forgery = (x: Computer) => ({ words: [forged(printOf(MINE), at(x.now() + 60_000), { by: "A".repeat(86) }), x.entry("imessage")!] });
  const onPc = pair();
  onPc.pc.put(forgery(onPc.pc));
  onPc.sync();
  assert.equal(opens(onPc.server, MINE, "imessage"), false);
  assert.equal(opens(onPc.pc, MINE), false);
  const onServer = pair();
  onServer.server.put(forgery(onServer.server)); // as a stand-alone sync from a PC with a forged file would leave it
  onServer.server.s.check();
  onServer.sync();
  assert.equal(opens(onServer.server, WORD, "imessage"), true);
  assert.equal(opens(onServer.pc, MINE), false);
  assert.equal(opens(onServer.pc, WORD), true);
});

test("a PC that was started on a forged file gets the word back from the server with his line, and he is told", () => {
  const { server, pc, sync } = pair();
  pc.put({ words: [forged(printOf(MINE), at(pc.now() + 1_000))] });
  pc.restart();
  sync();
  assert.equal(opens(pc, MINE), false);
  assert.equal(opens(pc, WORD), true);
  assert.match(pc.told().join("\n"), /safeword was changed/i);
  assert.equal(opens(server, WORD, "imessage"), true);
});

test("an older version of its own file, left there by a sync that was slower than he, is replaced without a word to him", () => {
  const server = withWord({ home: false }), pc = setup();
  sync(server, pc);
  const old = server.text()!;
  server.say(`${WORD} change my safeword to purple canoe lake`);
  server.say("purple canoe lake");
  const now = server.text();
  server.told();
  server.put(old);
  server.s.check();
  assert.equal(server.text(), now);
  assert.deepEqual(server.told(), []);
  assert.equal(opens(server, "purple canoe lake", "imessage"), true);
});

test("clocks that differ by an hour change nothing for him", () => {
  for (const off of [-HOUR, HOUR]) {
    const server = withWord({ home: false }), pc = setup();
    pc.pass(off);
    sync(server, pc);
    pc.say(`${WORD} change my safeword to purple canoe lake`, "window");
    pc.say("purple canoe lake", "window");
    sync(server, pc);
    assert.equal(opens(server, "purple canoe lake", "imessage"), true, `the PC is ${off / HOUR} hour ahead`);
    server.say("purple canoe lake change my safeword to green lantern street");
    server.say("green lantern street");
    sync(server, pc);
    assert.equal(opens(pc, "green lantern street"), true, `the PC is ${off / HOUR} hour ahead`);
  }
});

test("without an iMessage line the window's word reaches the server, and later changes too", () => {
  const pc = withWord({}, WORD, "window"), server = setup({ home: false });
  sync(server, pc);
  assert.equal(opens(server, WORD, "imessage"), true);
  pc.say(`${WORD} change my safeword to purple canoe lake`, "window");
  pc.say("purple canoe lake", "window");
  sync(server, pc);
  assert.equal(opens(server, "purple canoe lake", "imessage"), true);
});

test("the sync by hand (npm run sync) does not carry a forged one either: a date far ahead loses, and so does a word the other did not sign", () => {
  const x = withWord(), real = JSON.parse(x.text()!) as Record<string, unknown>;
  const word = (d: object) => (d as { words: Array<{ id: string; hash?: string }> }).words.find((w) => w.id === "owner")!.hash;
  const lies = { words: [forged(printOf(MINE), "2099-01-01T00:00:00.000Z")] };
  assert.equal(word(mergeDocs(real, lies, "words", "id")), x.entry("owner")!.hash);
  assert.equal(word(mergeDocs(lies, real, "words", "id")), x.entry("owner")!.hash);
  const soon = { words: [forged(printOf(MINE), at(Date.now()))] };
  assert.equal(word(mergeDocs(soon, real, "words", "id")), x.entry("owner")!.hash, "the server's, where his line is");
});

// ---- closing -----------------------------------------------------------------------------------------------------------------

test("\"close full access\" in the window of his PC ends his phone's hour with the next sync, not what he opens after it", () => {
  const { server, pc, sync, pass } = pair();
  server.say(WORD);
  const task = server.s.access.forTask();
  pass(5 * 60_000);
  assert.match(pc.say("close full access", "window").answer!, /phone.*within a minute/i);
  sync();
  assert.equal(server.s.access.until(), undefined);
  assert.equal(task.open(), false);
  pass(5 * 60_000);
  server.say(WORD);
  sync();
  assert.ok(server.s.access.until());
});

test("closing by the time it was said leaves what he opened later", () => {
  const x = open();
  const said = x.now();
  x.pass(10_000);
  assert.equal(x.s.access.close(said + 1), true);
  assert.equal(x.s.access.until(), undefined);
  x.say(WORD);
  assert.equal(x.s.access.close(said + 1), false);
  assert.ok(x.s.access.until(), "opened again after he had closed it");
});

// ---- a reset without the word ---------------------------------------------------------------------------------------------------

test("forgotten: his chat and his window together reset it, whichever comes first, and each step is told on his other channels", () => {
  for (const [first, second] of [["server", "pc"], ["pc", "server"]] as const) {
    const x = pair();
    const where = { server: "imessage", pc: "window" } as const;
    const asked = x[first].say("reset my safeword", where[first]).answer!;
    assert.match(asked, first === "server" ? /IMPEX window on your PC/ : /iMessage chat/);
    assert.match(asked, /tomorrow/);
    assert.match(x[first].told().join("\n"), /asked.*reset your safeword.*keep my safeword/is);
    x.sync();
    assert.match(x[second].told().join("\n"), /asked.*reset your safeword.*keep my safeword/is, "the other computer tells him too");
    assert.equal(opens(x[second], WORD, where[second]) && x[second].s.isSet(), true, "until then it keeps working");
  }
  const y = pair();
  y.server.say("reset my safeword");
  y.sync();
  assert.match(y.pc.say("reset my safeword", "window").answer!, /gone/);
  assert.equal(y.pc.s.isSet(), false);
  y.sync();
  assert.equal(y.server.s.isSet(), false, "the server sees both wishes too");
  assert.match(y.server.told().join("\n"), /safeword was reset/i);
  assert.equal(y.pc.text(), y.server.text());
  const z = pair();
  z.pc.say("reset my safeword", "window");
  z.sync();
  assert.match(z.server.say("reset my safeword").answer!, /gone/);
  z.sync();
  assert.equal(z.pc.s.isSet(), false);
  z.server.say("set my safeword to green lantern street");
  z.server.say("green lantern street");
  z.sync();
  assert.equal(opens(z.pc, "green lantern street"), true, "the old wishes do not touch the new word");
});

test("one place alone has to ask again a day later, and only what this IMPEX has known that long counts", () => {
  const x = withWord();
  x.say("reset my safeword");
  x.pass(HOUR);
  assert.match(x.say("reset my safeword").answer!, /tomorrow/);
  assert.equal(x.s.isSet(), true);
  x.pass(DAY - 2 * HOUR);
  x.say("reset my safeword");
  assert.equal(x.s.isSet(), true, "23 hours");
  x.pass(HOUR);
  assert.match(x.say("reset my safeword").answer!, /gone/);
  assert.equal(x.s.isSet(), false);
  // The file says that he asked long ago: a command wrote that.
  for (const id of ["reset-window", "reset-imessage"]) {
    const y = withWord();
    y.pass(3 * DAY);
    y.put({ words: [y.entry("owner")!, y.entry("imessage")!, { id, updatedAt: at(y.now()), since: at(y.now() - 2 * DAY) }] });
    y.s.check();
    y.say("reset my safeword", id === "reset-window" ? "window" : "imessage");
    assert.equal(y.s.isSet(), true, id);
  }
  // A wish is forgotten after a week.
  const z = withWord();
  z.say("reset my safeword");
  z.pass(8 * DAY);
  z.say("reset my safeword");
  assert.equal(z.s.isSet(), true);
});

test("a wish for his chat, written into the file of the PC, resets nothing there", () => {
  const { server, pc, sync } = pair();
  pc.put({ words: [pc.entry("owner")!, pc.entry("imessage")!, { id: "reset-imessage", updatedAt: at(pc.now()), since: at(pc.now()) }] });
  pc.s.check();
  pc.say("reset my safeword", "window");
  assert.equal(pc.s.isSet(), true);
  sync();
  assert.equal(server.s.isSet(), true);
  assert.equal(opens(server, WORD, "imessage"), true);
});

test("\"keep my safeword\" and the word itself call it off, on both computers", () => {
  const x = pair();
  x.pc.say("reset my safeword", "window");
  x.sync();
  assert.match(x.server.say("keep my safeword").answer!, /stays/);
  x.sync();
  x.pass(DAY);
  x.pc.say("reset my safeword", "window");
  assert.equal(x.pc.s.isSet(), true, "the count begins anew");
  const y = pair();
  y.server.say("reset my safeword");
  y.sync();
  y.pc.say(WORD, "window"); // he remembers it
  y.sync();
  y.pc.say("reset my safeword", "window");
  y.sync();
  assert.equal(y.pc.s.isSet() && y.server.s.isSet(), true);
});

test("a program that asks for a reset a hundred times is told to him once, not a hundred times", () => {
  const x = withWord();
  for (let i = 0; i < 100; i++) x.say("reset my safeword", "window");
  assert.equal(x.told().length, 1);
});
