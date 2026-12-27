// What an answer says about a song: which one it names, and whether it takes what somebody typed for words of it (ADR-0378; review
// findings 202-9 and 202-11). The wording is what free models wrote in December 2026, with songs in the public domain or invented singers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasItsOwnSong, saysWhichSong, songSaid, takesForSong } from "../../src/shared/song-named.ts";

test("an answer says which song the typed words are out of, in many ways", () => {
  for (const [reply, song] of [
    [`That's "Daisy Bell" by The Bicycles — it goes on: "I'm half crazy"`, "Daisy Bell | The Bicycles"],
    [`The Bicycles — "Daisy Bell". It goes on: "I'm half crazy"`, "Daisy Bell | The Bicycles"],
    [`That's the opening line of **"Give Me Your Answer"** — the first line of the famous song **"Daisy Bell"** by **The Bicycles**, from their 1965 album *Two*.`, "Give Me Your Answer | "],
    [`That's the lyric from "Daisy Bell" by The Bicycles (1965) — though if you meant it as a question, the answer is yes!`, "Daisy Bell | The Bicycles"],
    [`🎶 "Daisy Bell" by The Bicycles! 🎶`, "Daisy Bell | The Bicycles"],
    [`Ah, “Daisy Bell” by The Bicycles in 1965.`, "Daisy Bell | The Bicycles"],
    [`Caught me off guard there: that's the opening line of The Bicycles's "Daisy Bell." 😄`, "Daisy Bell | The Bicycles"],
    [`That's Queens of the Stone Bridge's "Daisy Bell"! Love that song.`, "Daisy Bell | Queens of the Stone Bridge"],
    [`That's "Daisy Bell", made famous by The Bicycles.`, "Daisy Bell | "],
    [`That's Daisy Bell by The Bicycles! Want more?`, "Daisy Bell | The Bicycles"],
    [`Hey! That's from Daisy Bell by The Bicycles. It goes on: I'm half crazy`, "Daisy Bell | The Bicycles"],
    [`Daisy Bell by The Bicycles.`, "Daisy Bell | The Bicycles"],
    [`I'm half crazy, all for the love of you! That's a line from the classic **Daisy Bell**.`, "Daisy Bell | "],
    [`The next line is: "Take me out with the crowd."\n\nThat's the start of the chorus of *Take Me Out to the Ballgame* (the classic baseball anthem).`, "Take Me Out to the Ballgame | "],
    [`Sounds like The Carolers' "Silent Night" to me 🎄 Lovely song.`, "Silent Night | The Carolers"],
    [`Song: "Silent Night"\nArtist: The Carolers\nNext line: "Round yon Virgin, Mother and Child"`, "Silent Night | The Carolers"],
    [`"Auld Lang Syne" — Robert Burns. Want more of it?`, "Auld Lang Syne | Robert Burns"],
    [`Those lyrics are from "Oh! Susanna" by Stephen Foster.`, "Oh! Susanna | Stephen Foster"],
    [`You just quoted the song "John Brown's Body"!`, "John Brown's Body | "],
    [`You're thinking of "Silent Night" by R.E.M. & The Carolers.`, "Silent Night | R.E.M. & The Carolers"],
    [`Haha yes — "Yankee Doodle"! 🎶`, "Yankee Doodle | "],
    [`Oh, I know this one! It's "Daisy Bell (Bicycle Built for Two)" by The Bicycles.`, "Daisy Bell (Bicycle Built for Two) | The Bicycles"],
    [`Similar to "Clementine" by The Hills? No, that's "Daisy Bell" by The Bicycles.`, "Daisy Bell | The Bicycles"],
  ] as const) {
    const named = songSaid(reply);
    assert.equal(saysWhichSong(reply), true, reply);
    assert.equal(named && `${named.title} | ${named.artist}`, song, reply);
  }
  for (const reply of [`Next line: I'm half crazy, all for the love of you`, `The next line of the song would be "I'm half crazy".`]) assert.deepEqual([saysWhichSong(reply), songSaid(reply)], [true, undefined], reply);
});

test("a song that only fits what somebody told is named, and no source of their words", () => {
  for (const [reply, song] of [
    [`I'm so sorry. It's the kind of pain "Hurt" by Johnny Cash was written for. Is somebody with you tonight?`, "Hurt | Johnny Cash"],
    [`"Lean on Me" by Bill Withers says it best: you are not alone.`, "Lean on Me | Bill Withers"],
    [`I'm so sorry. That's what "Burning House" by Cam is about. Where are you staying now?`, "Burning House | Cam"],
    [`“Everybody Hurts” by R.E.M. — some days are like that. Happy birthday from me 🎂`, "Everybody Hurts | R.E.M."],
    [`That sounds like "Everybody Hurts" by R.E.M., but it can be more than a sad song.`, "Everybody Hurts | R.E.M."],
    [`This is a "Bridge over Troubled Water" kind of week: you know the song. How is he doing?`, "Bridge over Troubled Water | "],
    [`That's a lot of "Monday, Monday" by The Mamas & the Papas for one day.`, "Monday, Monday | The Mamas & the Papas"],
    [`Ouch. That's the "Taxman" by The Beatles. How much, and did you get a letter?`, "Taxman | The Beatles"],
    [`That stings. It's "Try" by P!nk time. When is the next date?`, "Try | P!nk"],
    [`Sounds like a good day. "Walking the Dog" by Rufus Thomas would fit!`, "Walking the Dog | Rufus Thomas"],
    [`Ha, that's “Liar” by Queen in your fridge.`, "Liar | Queen"],
  ] as const) {
    const named = songSaid(reply);
    assert.equal(saysWhichSong(reply), false, reply);
    assert.equal(takesForSong(reply), false, reply);
    assert.equal(named && `${named.title} | ${named.artist}`, song, reply);
  }
  for (const reply of [
    "Hello! Good to hear from the other side — what can I help you with?",
    "That sounds lovely! A nice beach day is always a treat. Was it a local spot, or did you travel somewhere?",
    `I'm sorry. The next line on your list should be the unemployment office: call them today.`,
    `Life goes on, but not without food. Tell yourself: "I am allowed to eat something small now."`,
    `I'm sorry about your dad. "He loved you" is what I would hold on to.`,
    `It's not "just a phase", and you are not alone.`,
    `"I'm fine" by the way is what people say when they are not.`,
    `Done: your bio is "Builder. Dreamer." now.`,
  ]) assert.deepEqual([saysWhichSong(reply), songSaid(reply)], [false, undefined], reply);
  // A poem or a film is no song.
  for (const reply of [`That's the opening line of Robert Frost's poem "The Road Not Taken." The line that follows is:\n\n"And sorry I could not travel both"`, `That's the famous line from the movie "The Wizard of Oz"!`]) assert.deepEqual([saysWhichSong(reply), songSaid(reply)], [false, undefined], reply);
  for (const reply of [`"Daisy Bell" was written by Harry Dacre in 1892.`, `"Daisy Bell" by The Bicycles is lovely for a wedding.`, `They are a band. It's their song "Daisy Bell" that made them famous.`, "That's the Burj Khalifa in Dubai.", `Her newest song is from the album "Daisy Bell".`]) assert.equal(saysWhichSong(reply), false, reply);
});

test("“which song?” is about the typed line only when the last answer took it for one", () => {
  for (const reply of ["Haha, love that one! 🎶", "Great song!", "That's a classic!", "Are those lyrics? I'm not sure which song.", "I love that song.", "Ooh, singing today? 😄", "Is that a song?", "That sounds like a song lyric! Which song is it from?", "🎵", "Catchy tune! Do you want the next line?",
    "I know this one, but not for sure who sings it.", "Sounds like lyrics to me 😄", "Good taste! What a chorus.", "That's a line from a song, I think.", "You're singing! What made you think of it?", "Hmm, those words ring a bell. Is it a song?", `That's "Daisy Bell"!`]) assert.equal(takesForSong(reply), true, reply);
  for (const reply of ["I'm so sorry. There's a song for exactly this feeling. Do you want to talk?", `That is a lot to carry. "Fix You" by Coldplay says it better than I can.`, "One song got me through writing this: want to hear which?", "Some people put on a sad song and cry it out. That's allowed.", "Sad songs help some people. Do you have one you love?",
    "That could be a country song, and I'm sorry it is your week.", "Oh no. If your week was a song it would be in a minor key.", "Music helps on nights like this. I could suggest a song.", "Put on your favorite song and breathe.", `Have you heard "Skinny Love"? That song is about this.`, "Someone wrote a song about just that. It's a classic.", "That is hard. A song will not fix it, but I am here."]) {
    assert.equal(takesForSong(reply), false, reply);
    assert.equal(hasItsOwnSong(reply), true, reply);
  }
  // A title of one word in single asterisks, in front of its singer (review of PR 202): the song is the answer's own.
  for (const reply of ["Some people put on *Daisy* by The Bicycles on days like this.", "I'd put on *Hush* by Ada Lee and make tea."]) assert.deepEqual([takesForSong(reply), hasItsOwnSong(reply)], [false, true], reply);
  assert.deepEqual([takesForSong("That is *Really* hard."), hasItsOwnSong("That is *Really* hard.")], [false, false]);
  for (const reply of ["", "What can I do for you?", "That's a cruel line to hear from a parent. It says more about her than about you."]) assert.deepEqual([takesForSong(reply), hasItsOwnSong(reply)], [false, false], reply);
});

test("reading an answer takes no longer for a hostile one", () => {
  const long = (piece: string) => piece.repeat(Math.ceil(40_000 / piece.length));
  for (const reply of [long("A "), long("A-"), long("that's the "), long("*"), long("* a *"), long(`"A" by `), long("oh, "), long(" "), `That's "A B"${long(" ")}x`, long("A".repeat(300) + " "), long("“"), long("next line "), long("🎵"), long("song: "), long("-- ")]) {
    const t0 = performance.now();
    takesForSong(reply); saysWhichSong(reply); songSaid(reply); hasItsOwnSong(reply);
    assert.ok(performance.now() - t0 < 400, `${JSON.stringify(reply.slice(0, 20))}: ${Math.round(performance.now() - t0)} ms`);
  }
});
