// Lines of a song in an answer a model wrote are held against the song (ADR-0378, E-1539). The songs are in the public domain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLines, songIn, tellsALine, tellsOfSong, tellsWhich } from "../../src/shared/song-quotes.ts";
import { ownWords, songLines } from "../../src/shared/song-words.ts";
import { BALL_GAME, DAISY } from "./song-services.ts";

const lines = songLines(DAISY);
const CARD = "write a short birthday card for my mom with a line from daisy bell";
const check = (answer: string, o: { asked?: string; lines?: string[]; known?: string[] } = {}) => {
  const { text, wrong, missing } = checkLines({ asked: o.asked ?? CARD, answer, lines: o.lines ?? lines, known: o.known ?? [] });
  return { text, wrong, missing };
};
const fine = (answer: string, o?: Parameters<typeof check>[1]) => assert.deepEqual(check(answer, o), { text: answer, wrong: [], missing: false }, answer);

test("the song's own words for a half-remembered line: the same stretch of it, whole lines where it goes over a line end", () => {
  assert.equal(ownWords("Daisy, Daisy, give me your answer true", lines)!.words, "Daisy, Daisy, give me your answer, do");
  assert.equal(ownWords("give me your answer true", lines)!.words, "give me your answer, do");
  assert.equal(ownWords("Daisy, Daisy, give me your answer true, I'm half crazy over the love of you", lines)!.words, "Daisy, Daisy, give me your answer, do / I'm half crazy all for the love of you");
  assert.equal(ownWords("you'll look so sweet upon the seat of a bicycle", lines)!.words, "But you'll look sweet upon the seat", "of the second line less than half was said");
  assert.equal(ownWords("", lines), undefined);
  assert.equal(ownWords("anything", []), undefined);
});

test("a line that is right stays, a half-remembered one gets the song's own words, quoted or on a line of its own", () => {
  fine(`Happy birthday, Mom! "I'm half crazy, all for the love of you!" Love, Sam`);
  assert.deepEqual(check(`Happy birthday, Mom! "Daisy, Daisy, give me your answer true!" Love, Sam`), { text: `Happy birthday, Mom! "Daisy, Daisy, give me your answer, do!" Love, Sam`, wrong: [], missing: false });
  assert.equal(check("Happy birthday, Mom!\n\n🌼 *Daisy, Daisy, give me your answer true* 🌼\n\nLove from all of us, Sam").text, "Happy birthday, Mom!\n\n🌼 *Daisy, Daisy, give me your answer, do* 🌼\n\nLove from all of us, Sam");
  assert.equal(check("As the song goes, 'It won't be such a stylish marriage'.").text, "As the song goes, 'It won't be a stylish marriage'.");
});

test("a line that is not in the song is told apart from the answer's other quotes", () => {
  // What a free model wrote on the public line, 2026-12-23.
  const invented = "Daisy, Daisy, give me your hand, do you love me? I said yes…";
  assert.deepEqual(check(`Happy Birthday, Mom!\n\nThey sang, "${invented}" and I'd say yes to you a thousand times over.`), { text: `Happy Birthday, Mom!\n\nThey sang, "${invented}" and I'd say yes to you a thousand times over.`, wrong: [invented], missing: true });
  // No quotes at all: the card has no line of the song, and one was asked for.
  assert.deepEqual(check("Happy Birthday, Mom!\n\nMy heart rides out on wheels of gold"), { text: "Happy Birthday, Mom!\n\nMy heart rides out on wheels of gold", wrong: [], missing: true });
  // With a real line in it, the card's own words in quotes are its own words.
  fine(`Write on the front: "Happy birthday to the best mom ever". Inside: "I'm half crazy all for the love of you".`);
  // Titles, a few words, and what the person wrote are no lines of a song.
  fine(`"Daisy Bell (Bicycle Built for Two)" is a song from 1892. The line is "I can't afford a carriage".`, { asked: "what is the song daisy bell about" });
  fine(`You wrote "take me oout to teh ball gmae": the next line is "Take me out with the crowd".`, { asked: "whats the next line of the song i sent", lines: songLines(BALL_GAME), known: ["take me oout to teh ball gmae"] });
});

test("nothing was looked up: only what an answer about a song calls words of it is held back", () => {
  const none = { lines: [] };
  assert.deepEqual(check('The line "he walked alone along the silver shore" is about loss.', { ...none, asked: "what does the song silver shore mean" }).wrong, ["he walked alone along the silver shore"]);
  fine('She wrote it after "a long winter in the north of Norway".', { ...none, asked: "who wrote the song silver shore" });
  for (const [asked, answer] of [
    ["what should i text my sister", 'You could write: "I am so sorry about last night, can we talk?"'],
    ["my daughter sang at school today, write her a card", 'A line for the card: "You were amazing up there today, my star!"'],
    ["whats the first line of the readme", 'The first line is "this project turns your notes into a plan".'],
    ["what's the verse about love in corinthians", 'The verse goes "love is patient, love is kind".'],
    ["write a song about my dog", 'Chorus: "he runs along the river every day"'],
  ] as const) fine(answer, { ...none, asked });
});

test("somebody who wants other words than the song's gets them", () => {
  fine('"Mommy, Mommy, give me your answer, do!"', { asked: "write a funny version of daisy bell for my mom" });
  fine('"Mommy, Mommy, give me your answer true!"', { asked: "a card with a line from daisy bell but change daisy to mommy" });
});

// Live on the public line, 2026-12-24: `"Rise!" by ... — the next line is: "..."`. The words between the two quotes were taken for a quote, and the
// person read that they were IMPEX's own wording.
test("straight quotes are paired from the left, whatever stands in them", () => {
  const odd = "They rode away on wheels of silver";
  for (const title of ["Bell", "Bell!", "Daisy Bell"]) {
    const answer = `"${title}" by The Bicycles — the next line is: "${odd}."`;
    assert.deepEqual(check(answer, { asked: "what is the next line of the song daisy bell" }).wrong, [`${odd}.`], title);
  }
  assert.equal(check(`'Bell!' by The Bicycles goes 'I'm half crazy, all for the love of you'.`).text, `'Bell!' by The Bicycles goes 'I'm half crazy, all for the love of you'.`);
  // An inch sign opens nothing.
  fine(`A 12" record: "I'm half crazy, all for the love of you" is on side one.`);
});

test("a next line without quotes is a line all the same", () => {
  const odd = "They rode away on wheels of silver";
  for (const answer of [`That's Daisy Bell! The next line is: ${odd}`, `Next line: ${odd}`, `The following line goes like this:\n${odd}`, `Daisy Bell!\n\n🎶 ${odd} 🎶`]) assert.deepEqual(check(answer, { asked: "whats next in the song daisy bell" }).wrong, [odd], answer);
  assert.equal(check("The next line is: It won't be such a stylish marriage", { asked: "whats next in the song daisy bell" }).text, "The next line is: It won't be a stylish marriage");
  fine("🎶 It won't be a stylish marriage 🎶", { asked: "whats next in the song daisy bell" });
  fine("The next part is up to you: call her or write to her.", { asked: "what should i do now", lines: [] });
  assert.deepEqual(check(`The next line is ${odd}`, { asked: "whats next in the song daisy bell" }).wrong, [odd]);
  // Live, 2026-12-24: an offer is no line.
  for (const offer of ["Want me to check the next line, or is there something else you need?", "The next part is the chorus, want it?"]) fine(`That's "Daisy Bell" by The Bicycles. ${offer}`, { asked: "whats that song daisy daisy" });
});

test("what a reply says about a line somebody only typed: which song it is, or something else", () => {
  // The wording is what free models wrote on 2026-12-24, with songs in the public domain.
  for (const [reply, song] of [
    [`That's "Daisy Bell" by The Bicycles — it goes on: "I'm half crazy"`, "Daisy Bell | The Bicycles"],
    [`The Bicycles — "Daisy Bell". It goes on: "I'm half crazy"`, "Daisy Bell | The Bicycles"],
    [`That's the opening line of **"Give Me Your Answer"** — the first line of the famous song **"Daisy Bell"** by **The Bicycles**, from their 1965 album *Two*.`, "Daisy Bell | The Bicycles"],
    [`That's the lyric from "Daisy Bell" by The Bicycles (1965) — though if you meant it as a question, the answer is yes!`, "Daisy Bell | The Bicycles"],
    [`🎶 "Daisy Bell" by The Bicycles! 🎶`, "Daisy Bell | The Bicycles"],
    [`Ah, “Daisy Bell” by The Bicycles in 1965.`, "Daisy Bell | The Bicycles"],
    [`Caught me: that's the opening line of The Bicycles's "Daisy Bell." 😄`, "Daisy Bell | The Bicycles"],
    [`That's The Bicycles' "Daisy Bell"! Love that song.`, "Daisy Bell | The Bicycles"],
    [`That's the opening line of The Bicycles's "Daisy Bell", from 1965. 🎸`, "Daisy Bell | The Bicycles"],
    [`That's Queens of the Stone Bridge's "Daisy Bell"!`, "Daisy Bell | Queens of the Stone Bridge"],
    [`That's from Daisy Bell by The Bicycles! Want more?`, undefined],
    [`Next line: I'm half crazy, all for the love of you`, undefined],
    [`I'm half crazy, all for the love of you! That's a classic song: **Daisy Bell**`, undefined],
  ] as const) {
    assert.equal(tellsWhich(reply), true, reply);
    const named = songIn(reply);
    assert.equal(named && `${named.title} | ${named.artist}`, song, reply);
  }
  for (const reply of [
    "Hello! Good to hear from the other side — what can I help you with?",
    "That sounds lovely! A nice beach day is always a treat. Was it a local spot, or did you travel somewhere?",
    "That's a great thing to love! She is a huge fan favorite. What's your favorite song or album of hers?",
    `That's the opening line of Robert Frost's poem "The Road Not Taken." The line that follows is:\n\n"And sorry I could not travel both"`,
    `That's the famous line from the movie "The Wizard of Oz"!`,
    `That's from "Star Wars"! And with you.`,
    `Sounds like a good day. "Walking the Dog" by Rufus Thomas would fit!`,
    "Thank you! That's a lovely thing to hear. What can I help you with today?",
    `I'm sorry about your dad. "He loved you" is what I would hold on to.`,
  ]) assert.equal(tellsWhich(reply), false, reply);
  assert.equal(tellsOfSong("What's your favorite song or album of hers?"), true);
  // Words that could be a question are a line only when the answer says so of them.
  for (const reply of [`That's the opening line of The Bicycles' "Daisy Bell" — 1965.`, `"Daisy Bell" by The Bicycles! It goes on: "I'm half crazy"`, `**Daisy Bell** by The Bicycles 🎵`, `Haha, you're quoting "Daisy Bell"!`, `Ha, that's "Daisy Bell", a waltz by The Bicycles.`, `Great song! "Daisy Bell" by The Bicycles.`, `Love that one! That's "Daisy Bell".`, `That's Daisy Bell by The Bicycles!`, `Those are the lyrics of "Daisy Bell".`]) assert.equal(tellsALine(reply), true, reply);
  for (const reply of [`"Daisy Bell" was written by Harry Dacre in 1892.`, `"Daisy Bell" by The Bicycles is lovely for a wedding.`, `They are a band. It's their song "Daisy Bell" that made them famous.`, "That's the Burj Khalifa in Dubai.", `Her newest song is from the album "Daisy Bell".`]) assert.equal(tellsALine(reply), false, reply);
  assert.equal(tellsOfSong(`It's a line of the poem "The Road Not Taken" by Robert Frost.`), false);
});
