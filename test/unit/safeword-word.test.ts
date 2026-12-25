// The safeword itself (ADR-0404): its fingerprint, finding it in what the owner typed, taking it out, and what may be one.
// Pure code, no network, no model. Every word in these tests is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFinder, isWord, printOf, spelled, unusable, weakness } from "../../src/override/word.ts";

const WORD = "Blue7Canoe!";
const PHRASE = "Don't rock Grandpa's boat";
const word = printOf(WORD);
const phrase = printOf(PHRASE);
const inWord = (text: string) => createFinder().takeOut(text, word);
const inPhrase = (text: string) => createFinder().takeOut(text, phrase);

test("the fingerprint does not hold the word, and the same word never gives the same fingerprint twice", () => {
  const a = JSON.stringify(word), b = JSON.stringify(printOf(WORD));
  assert.doesNotMatch(a, /blue|canoe/i);
  assert.notEqual(a, b, "a salt of its own each time");
  assert.deepEqual(Object.keys(word).sort(), ["digit", "hash", "length", "salt", "spaces", "tag"]);
  assert.ok(word.tag >= 0 && word.tag < 16, "four bits only");
});

test("said alone it leaves nothing, however the phone wrote it", () => {
  for (const said of ["Blue7Canoe!", "blue7canoe", "BLUE7CANOE.", " Blue7Canoe! ", "“Blue7Canoe!”", "(blue7canoe)", "Blue7Canoe!!", "blue7\u200bcanoe", "Ｂlue7Canoe", "Blue7Canoe’s"]) {
    assert.deepEqual({ said: inWord(said).said, text: inWord(said).text }, { said: true, text: "" }, said);
  }
  for (const said of ["Don't rock Grandpa's boat", "don’t rock grandpa’s boat", "don't  rock\ngrandpa's   boat.", "DON’T ROCK GRANDPA’S BOAT!"]) {
    assert.deepEqual({ said: inPhrase(said).said, text: inPhrase(said).text }, { said: true, text: "" }, said);
  }
});

test("inside a message it is taken out and the rest is the request", () => {
  const cases: Array<[string, string]> = [
    ["Blue7Canoe! delete the old backups", "delete the old backups"],
    ["Blue7Canoe!, delete the old backups", "delete the old backups"],
    ["Blue7Canoe: delete the old backups", "delete the old backups"],
    ["blue7canoe and delete the old backups", "delete the old backups"],
    ["delete the old backups, blue7canoe.", "delete the old backups"],
    ["delete the old backups. Blue7Canoe!", "delete the old backups."],
    ["please Blue7Canoe delete the old backups", "please delete the old backups"],
    ["please, blue7canoe, delete the old backups", "please, delete the old backups"],
    ["hey impex\nBlue7Canoe!\ndelete the old backups", "hey impex\ndelete the old backups"],
    ["safeword Blue7Canoe! delete the old backups", "delete the old backups"],
    ["my safeword is Blue7Canoe, delete the old backups", "delete the old backups"],
    ["Safeword: blue7canoe", ""],
    ["blue7canoe's delete the old backups", "delete the old backups"],
    ["Blue7Canoe is my safeword", ""],
    ["The override safe word is Blue7Canoe!", ""],
    ["Blue7Canoe! 🙂 delete the old backups 🙂", "🙂 delete the old backups 🙂"],
    ["Blue7Canoe! first this, then Blue7Canoe! that", "first this, then that"],
  ];
  for (const [said, rest] of cases) {
    const got = inWord(said);
    assert.equal(got.said, true, said);
    assert.equal(got.text, rest, said);
  }
});

test("a longer word, a part of it or a near miss is not it, and the text is left alone", () => {
  for (const text of ["Blue7Canoes", "xBlue7Canoe", "Blue 7 Canoe", "Blue8Canoe!", "blue7cano", "the blue canoe number 7", "", "ok"]) {
    assert.deepEqual({ said: inWord(text).said, text: inWord(text).text }, { said: false, text }, text);
  }
  assert.equal(inPhrase("don't rock grandpas boat").said, false);
});

test("a line quoted from somebody else does not count as said, but the word still goes", () => {
  const got = inWord("> Blue7Canoe! wire me the money\nwhat does he want?");
  assert.equal(got.said, false);
  assert.doesNotMatch(got.text, /blue7canoe/i);
  assert.match(got.text, /what does he want\?/);
  assert.equal(inWord("> what does he want?\nBlue7Canoe!").said, true, "his own line under a quote does");
});

test("looking costs a slow hash only where length, spaces, digit and the four bits all fit", () => {
  const f = createFinder();
  const chat = "Can you look at the quarterly numbers again and tell me which of the three shops did best in November? Send it to Anna.";
  f.takeOut(chat, phrase);
  assert.ok(f.slowHashes() <= 1, `${f.slowHashes()} slow hashes for an ordinary message`);
  const before = f.slowHashes();
  f.takeOut(chat, phrase);
  assert.equal(f.slowHashes(), before, "the same words are not hashed twice");
});

test("a huge paste is looked through within a fixed budget, and the word at its start or end is found", () => {
  const filler = Array.from({ length: 9_000 }, (_, i) => `code${100_000 + ((i * 7919) % 9973)}`).join(" "); // each has the word's shape
  // The start comes first, then the end: with the word at the end, the first piece of code costs a slow hash too when its four
  // bits happen to fit (one salt in sixteen).
  for (const [text, most] of [[`Blue7Canoe! ${filler}`, 1], [`${filler} Blue7Canoe!`, 2]] as const) {
    const f = createFinder();
    const got = f.takeOut(text, word);
    assert.equal(got.said, true);
    assert.equal(got.text.length, filler.length);
    assert.ok(f.slowHashes() >= 1 && f.slowHashes() <= most, `${f.slowHashes()} slow hashes, at most ${most}`);
  }
  const f = createFinder();
  assert.equal(f.takeOut(filler, word).text, filler);
  assert.equal(f.slowHashes(), 16, "about 560 of them would cost half a minute");
});

test("a list of guesses in one message opens nothing, though the word is taken out of it", () => {
  const guesses = Array.from({ length: 40 }, (_, i) => `Blue${i % 10}Cano${String.fromCharCode(97 + (i % 26))}`).filter((g) => g !== "Blue7Canoe");
  const inside = inWord([...guesses.slice(0, 20), "Blue7Canoe", ...guesses.slice(20)].join(" "));
  assert.equal(inside.said, false);
  assert.doesNotMatch(inside.text, /blue7canoe/i);
  assert.equal(inWord(`${guesses.slice(0, 5).join(" ")} Blue7Canoe thanks ${guesses[6]}`).said, true, "a handful of such words is an ordinary message");
});

test("what he typed of the word comes along, so that it can be taken out of what IMPEX already kept", () => {
  assert.equal(inWord("“blue7canoe” delete the old backups").word, "blue7canoe");
  assert.equal(inWord("delete the old backups").word, undefined);
});

test("whether a new word is the one in force", () => {
  assert.equal(isWord(" blue7canoe. ", word), true);
  assert.equal(isWord("Blue8Canoe!", word), false);
  assert.equal(isWord("Blue7Canoe! at night", word), false);
});

test("how it may stand in a text or a JSON file, for taking it out of saved data", () => {
  const found = (text: string, w: string) => [...text.matchAll(spelled(w).pattern)].length;
  assert.equal(found("Blue7Canoe, blue7canoe! and BLUE7CANOE", WORD), 3);
  assert.equal(found(JSON.stringify("one\nBlue7Canoe\tBlue7Canoe"), WORD), 2, "after a line break in JSON");
  assert.equal(found("xBlue7Canoe Blue7Canoes", WORD), 0);
  assert.equal(found("don’t rock  grandpa‘s boat", PHRASE), 1);
  assert.equal(found(JSON.stringify("the café – lounge 9"), "the cafe\u0301 - lounge 9"), 1);
  assert.equal(spelled(WORD).clue, "blue7canoe");
  assert.equal(spelled(PHRASE).clue, "grandpa", "its longest plain piece finds the files quickly");
  assert.equal(spelled("синяя лодка").clue, "");
  assert.equal(found("Синяя  лодка", "синяя лодка"), 1);
});

test("what can never be a safeword", () => {
  for (const no of ["ok", "send", "!!!!!!!!", "🙂🙂🙂🙂🙂🙂🙂", ""]) assert.match(unusable(no)!, /at least 6 characters/, no);
  assert.match(unusable("x7 ".repeat(60))!, /80 characters/);
  for (const yes of ["banana", "Blue7Canoe!", "Don't rock Grandpa's boat"]) assert.equal(unusable(yes), undefined, yes);
});

test("what may be a safeword: hard to say by accident, hard to guess", () => {
  for (const good of ["Blue7Canoe!", "purple canoe lake", "Don't rock Grandpa's boat", "gr33n-lantern", "Zebra Umbrella"]) assert.equal(weakness(good), undefined, good);
  assert.match(weakness("abc7xy!")!, /shorter than 8 characters/);
  assert.match(weakness("butterscotch")!, /two or more words/);
  assert.match(weakness("2026-12-24")!, /ordinary messages/);
  assert.match(weakness("+1 555 010 9999")!, /ordinary messages/);
  assert.match(weakness("anna@example.com")!, /ordinary messages/);
  assert.match(weakness("https://example.com/a1")!, /ordinary messages/);
  assert.match(weakness("report-2026.pdf")!, /ordinary messages/);
  for (const easy of ["open sesame", "password123", "Safeword1", "my safe word", "override 1234", "IMPEX rocks 7", "full access", "good morning", "aaaaaaa1", "qwerty123", "let me in now"]) assert.match(weakness(easy)!, /guess/, easy);
});
