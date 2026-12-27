// Reading a message about a song (ADR-0378) and a mistyped word (ADR-0379). Every song here is in the public domain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboutSong, fits, hear, letters, songAsk, songFollowUp, songLines, surely } from "../../src/shared/song-words.ts";
import { meant, mended, slips } from "../../src/shared/typos.ts";

test("slips counts a missing, added or wrong letter and a swap of neighbours as one each", () => {
  assert.equal(slips("lyrics", "lyrics"), 0);
  assert.equal(slips("lyrcs", "lyrics"), 1);
  assert.equal(slips("teh", "the"), 1);
  assert.equal(slips("fiunish", "finish"), 1);
  assert.equal(slips("fnihs", "finish"), 2);
  assert.equal(slips("song", "calendar"), 3, "more than the limit is only said to be more");
});

test("meant finds the word a mistyped one was meant to be, and leaves every other word alone", () => {
  const known = ["lyrics", "finish", "continue", "song", "songs", "the", "line", "reminder", "schedule"];
  for (const [typed, want] of [["lyrcs", "lyrics"], ["fiunish", "finish"], ["contineu", "continue"], ["teh", "the"], ["sogn", "song"], ["remidner", "reminder"], ["shcedule", "schedule"], ["LYRICS", "lyrics"]] as const) assert.equal(meant(typed, known), want, typed);
  // Real words one letter away are not typos of a short word, and a different first letter is another word.
  for (const other of ["sing", "long", "live", "lime", "them", "then", "fine", "punish", "to", "x"]) assert.equal(meant(other, known), undefined, other);
  assert.equal(meant("conract", ["contract", "contact"]), undefined, "two words are as near: not guessed");
});

const BALL = "take me out to the ball game";
test("a common word with two letters swapped or one doubled is put right for a search, any other word is left", () => {
  for (const [typed, right] of [["teh", "the"], ["oout", "out"], ["gmae", "game"], ["jsut", "just"], ["waht", "what"], ["liek", "like"], ["becuase", "because"], ["thinkk", "think"], ["Teh", "the"]] as const) assert.equal(mended(typed), right);
  for (const w of ["the", "form", "from", "trail", "bleed", "chalala", "Dacre", "on", "to", "soon", "good", "too", "off", "tow"]) assert.equal(mended(w), w);
});

test("a message about a song: what it asks for, and the line in the person's own spelling", () => {
  const asks: [string, string[], string, string][] = [
    // The owner's own case (2026-12-22): the line first, then the request, both mistyped.
    ["fiunish teh lyrics", ["take me oout to teh ball gmae"], "next", "take me oout to teh ball gmae"],
    ["look up the lyrics", [BALL, "\\"], "lyrics", BALL],
    ["finish the lyrics take me out to teh ball gmae", [], "next", "take me out to teh ball gmae"],
    [`finish the lyrics: ${BALL}`, [], "next", BALL],
    [`Can you finish the lyrics "${BALL}"`, [], "next", BALL],
    ["finsh the lyrcs: oh say can you see", [], "next", "oh say can you see"],
    ["complete this lyric: down in the valley the valley so low", [], "next", "down in the valley the valley so low"],
    ["sing the rest of the song down in the valley", [], "next", "down in the valley"],
    [`what song is this from ${BALL}`, [], "which", BALL],
    ["whats the song that goes daisy daisy give me your answer do", [], "which", "daisy daisy give me your answer do"],
    ["daisy daisy give me your answer do, what song is this?", [], "which", "daisy daisy give me your answer do"],
    ["what song is this", [BALL], "which", BALL],
    ["what song has the lyrics take me out with the crowd", [], "which", "take me out with the crowd"],
    ["lyrics to let me call you sweetheart", [], "lyrics", "let me call you sweetheart"],
    ["let me call you sweetheart lyrics", [], "lyrics", "let me call you sweetheart"],
    ["finish the song", ["oh say can you see by the dawn's early light"], "next", "oh say can you see by the dawn's early light"],
    [`can you finish this song for me: ${BALL}`, [], "next", BALL],
    // Asked at both ends: what stands between is the line.
    [`what comes after ${BALL} in that song`, [], "next", BALL],
    [`the song goes ${BALL} what comes next`, [], "next", BALL],
    [`who sings ${BALL} and whats the next line`, [], "next", BALL],
    [`the next part of the song ${BALL}`, [], "next", BALL],
  ];
  for (const [text, earlier, want, words] of asks) assert.deepEqual(songAsk(text, earlier), { want, words }, text);
});

test("a title of one short word is a title, and a stray word after the request is none", () => {
  // "lyrics to hello" looked up whatever had been written before it (2026-12-23).
  const before = ["my dog is three today and so big"];
  for (const [text, want, words] of [
    ["lyrics to hello", "lyrics", "hello"], ["hello lyrics", "lyrics", "hello"], ["what are the lyrics to imagine", "lyrics", "imagine"], ["lyrics halo", "lyrics", "halo"], ["halelujah lyrics pls", "lyrics", "halelujah"],
    ["bad guy lyrics", "lyrics", "bad guy"], ["lyrics of bad guy", "lyrics", "bad guy"], ["finish the lyrics to hello", "next", "hello"], ["lyrics to one", "lyrics", "one"],
  ] as const) assert.deepEqual(songAsk(text, before), { want, words }, text);
  for (const text of ["finish the lyrics bro", "lyrics man", "continue the lyrics thx", "finish the lyrics rn", "what are the lyrics to that one", "bro lyrics"]) assert.equal(songAsk(text, before)?.words, before[0], text);
  // A kind of song is no title, and not a question about what was written before either.
  for (const text of ["birthday song", "love song", "a christmas song", "the song hello"]) assert.equal(songAsk(text, before), undefined, text);
});

test("nothing is looked up for another kind of request, for work of their own, or for more than the song", () => {
  for (const [text, earlier] of [
    ["finish the report"], ["continue"], ["what is the next step"], ["whats next"], ["what comes after the meeting"], ["whats the next line in the csv file"],
    ["find the line that breaks the build"], ["complete the lines on the form"], ["tell me the words to say to my boss"],
    ["play the song take me out to the ball game"], ["write the next verse of my song: i walk alone"], ["finish my song: i walk alone at night"],
    ["write lyrics about the summer"], ["what does the song mean"], ["what song should i play at my wedding"], ["make a song list for the party"], ["songs like daisy bell"],
    ["what song won the grammy in 2024"], ["what song did queen sing at live aid"], ["what song is number one right now"], ["who sang the national anthem at the super bowl"], ["who sings daisy bell"],
    ["finish the lyrics and tell me who wrote it"], [`finish the lyrics ${BALL} and whats on tv tonight`], ["remind me to finish the song tomorrow"], ["finish the song", ["remind me at 5"]], ["finish the lyrics"], ["sing me a song"], ["lyrics"],
  ] as [string, string[]?][]) assert.equal(songAsk(text, earlier), undefined, text);
});

test("only words that are asked about go to the music services: what is said about a song is for a model to read", () => {
  // Found in review, 2026-12-23: each of these was sent to three music services, and answered with "Who sings it?".
  for (const text of [
    "tell sarah i loved the song", "text dan that i loved his song", "my dad died last night and he loved this song", "can you save this song", "add this song to my list", "that song made me think of my ex",
    "what a great song", "this song is stuck in my head", "john 3 16 verse", "whats the song called that sarah and i heard at the clinic", "the song in the tiktok that dana sent me", "lyrics for our wedding vows",
    "those lyrics hit me hard after my divorce", "the lyrics are so sad they made me cry", "my grandma loved those lyrics", "she sent me the lyrics", "do the lyrics make sense to you", "find the lyrics i sent you yesterday",
    "the chorus was so loud last night", "the rest of the song is boring and too long for the wedding", "whats that song dana told me about", "sarah cried at the wedding, what song was that", "who sang at the wedding when we all cried so much last year",
    "i cant get this song out of my head", "we danced to this song when i met my wife", "this is the song my mom sang to me",
  ]) assert.equal(songAsk(text), undefined, text);
  // What still is a question about words.
  for (const [text, want, words] of [
    [`the song goes ${BALL}`, "lyrics", BALL], [`what are the lyrics after ${BALL}`, "next", BALL], [`${BALL} song lyrics`, "lyrics", BALL], [`${BALL} whats this song`, "which", BALL], [`what song is that: ${BALL}`, "which", BALL],
    [`what song is this ${BALL}`, "which", BALL], [`show me the lyrics ${BALL}`, "lyrics", BALL], ["the chorus of daisy bell", "lyrics", "daisy bell"], [`who sings ${BALL} take me out with the crowd`, "which", `${BALL} take me out with the crowd`],
    [`whats the name of the song that goes ${BALL}`, "which", BALL], [`which song has the line ${BALL}`, "which", BALL], ["full lyrics of daisy bell", "lyrics", "daisy bell"], [`lyrics "${BALL}"`, "lyrics", BALL],
  ] as const) assert.deepEqual(songAsk(text), { want, words }, text);
});

test("\"finish the lyrics\" is about the last thing they said, and only when that can be a line of a song", () => {
  for (const [earlier, text] of [
    // IMPEX wrote the song that is meant: what they wrote before it is something else, and private.
    [["my bank pin is 4411 dont forget it", "write me a song about my dog rex"], "finish the lyrics"], [["i got fired today and i dont know how to tell my wife", "write me a song about being strong"], "finish the song"],
    [["i think sarah is cheating on me", "make me a poem about trust"], "continue the lyrics"], [["i am so sick of my boss", "i need a song about quitting"], "finish the lyrics"], [["i am so sick of my boss", "whats the weather"], "finish the lyrics"],
    // Closed with a thanks, or with numbers, addresses and work in it: no line of a song.
    [["the test came back, i am hiv positive", "ok thanks"], "what song is this"], [["i got fired today", "thanks"], "what song is this"], [["my bank pin is 4411 dont forget it"], "finish the lyrics"], [["my address is 12 oak street, the key is under the mat"], "name that song"],
    [["my email password is hunter, dont tell anyone"], "whats the next line of the song"], [["good night"], "finish the lyrics"],
  ] as const) assert.equal(songAsk(text, earlier), undefined, `${earlier.at(-1)} / ${text}`);
  // A no, a stray character or the same question again stands between the line and the request.
  for (const between of [[], ["\\"], ["no"], ["no thats wrong"], ["what song is this"], ["look up the lyrics"], ["continue"]]) assert.deepEqual(songAsk("finish the lyrics", [BALL, ...between]), { want: "next", words: BALL }, between.join());
  for (const line of ["hello its me", "hello my baby hello my honey"]) assert.deepEqual(songAsk("finish the lyrics", [line]), { want: "next", words: line }, line);
  for (const other of ["hey remind me at 5", "hello can you check my mail", "hi there"]) assert.equal(songAsk("finish the lyrics", [other]), undefined, other);
  assert.deepEqual(songAsk("finish it, the lyrics", [`what song is this: ${BALL}`]), { want: "next", words: BALL }, "the line stood in the last question");
});

test("when the song tool is at hand: a message about a song, or a bare line that could be out of one", () => {
  for (const t of ["who sings take me out to the ball game", "whats the next line", "lyrcs of amazing grace", "what's that song about a lonely boat", "take me out to the ball game, take me out with the crowd",
    "ive been workin on the railroad all the live long day", "Swing low, sweet chariot,\ncoming for to carry me home",
    "what are the words to daisy bell", "give me 3 lines from daisy bell", "write a birthday card for my mom with a line from daisy bell", "rap the next verse of daisy bell"]) assert.equal(aboutSong(t), true, t);
  for (const t of ["play the song on spotify", "write a song for my mom", "write the lyrics to a song about my dog", "write me a verse for my rap", "tell me the words to say to my boss", "play the chorus of daisy bell on spotify", "remind me to call dan about the car", "what is the capital of peru", "thanks", "email dan@example.com that the meeting moved to friday",
    "my flight lands at 17:40 on friday", "good morning impex", "how do i get to the ball game"]) assert.equal(aboutSong(t), false, t);
  // Work asked for in as many words is no line of a song: the tool's description went with every such request, and on a free
  // model's small allowance a private mail job waited seven minutes instead of one.
  for (const t of ["Go through my newest emails and tell me what Dana wants.", "Read Bob's invoice email and reply that we'll pay it on Friday.", "Build me a landing page for the bakery with a menu and a map", "export the invoices as CSV with semicolons",
    "Summarise report.pdf for me.", "please clean up this folder and rename the photos", "Research the history of the Suez canal and sum it up", "Fix the cart and run it again", "put the totals by customer into a spreadsheet"]) assert.equal(aboutSong(t), false, t);
  // The words of a song can be about work and still be a song.
  for (const t of ["Daisy, Daisy, give me your answer true", "I'm half crazy all for the love of you", "Let me call you sweetheart, I'm in love with you", "fifteen miles on the erie canal with her", "roll out the barrel and have a barrel of fun",
    "oh bury me not on the lone prairie", "whats the song that goes she brings him his mail on a monday", "lyrics of the one about the letter he never sent by email"]) assert.equal(aboutSong(t), true, t);
});

test("a few words right after a song: the next line, or another song", () => {
  for (const t of ["continue", "contineu", "next", "next line", "go on", "keep going", "the rest", "finish it", "and then?", "whats next", "more please", "finish the lyrics"]) assert.equal(songFollowUp(t), "next_line", t);
  for (const t of ["no", "No.", "nope", "wrong", "wrogn song", "not that one", "that's wrong", "thats not it", "another one", "try again"]) assert.equal(songFollowUp(t), "other_song", t);
  for (const t of ["", "ok", "yes", "thats right", "no thats right", "no thanks", "no it is by john smith", "what", "stop", "what's the weather", "next week remind me to call"]) assert.equal(songFollowUp(t), undefined, t);
});

const SONG = songLines(`[Chorus]
Take me out to the ball game
Take me out with the crowd
Buy me some peanuts and Cracker Jack
I don't care if I never get back

Let me root, root, root for the home team
If they don't win it's a shame
For it's one, two, three strikes you're out
At the old ball game
https://example.com/more lyrics
(Written by Jack Norworth)`);

test("lines of a song leave out headings, credits and links", () => {
  assert.equal(SONG.length, 8);
  assert.equal(SONG[0], "Take me out to the ball game");
  assert.equal(SONG[7], "At the old ball game");
});

test("words are found in a song however they are spelled, and the line that follows is known", () => {
  const next = (words: string) => { const h = hear(words, SONG)!; return { fits: fits(words, h.score), next: SONG[h.line + 1], rest: h.rest }; };
  assert.deepEqual(next("take me out to the ball game"), { fits: true, next: "Take me out with the crowd", rest: "" });
  assert.deepEqual(next("tkae me oout to teh bal gmae"), { fits: true, next: "Take me out with the crowd", rest: "" });
  assert.deepEqual(next("buy me some penuts an craker jack"), { fits: true, next: "I don't care if I never get back", rest: "" });
  assert.deepEqual(next("if they dont win its a shame"), { fits: true, next: "For it's one, two, three strikes you're out", rest: "" });
  // In the middle of a line: what is left of it comes first.
  assert.deepEqual(next("buy me some peanuts"), { fits: true, next: "I don't care if I never get back", rest: "and Cracker Jack" });
  // Two lines that do not follow each other, as people remember them.
  assert.equal(next("take me out with the crowd, for its one two three strikes your out").next, "At the old ball game");
});

test("other words do not pass for this song, and a few letters have to match almost exactly", () => {
  for (const words of ["i walk alone in the city at night", "we ate peanuts at the game yesterday", "daisy daisy give me your answer do", "let me root for you"]) {
    const h = hear(words, SONG)!;
    assert.equal(fits(words, h.score), false, `${words}: ${h.score.toFixed(2)}`);
  }
  // A line with a phrase of this song in it can still fit: then it is only a guess. Typos do not make it one, a few words alone do.
  const sure = (words: string) => surely(words, SONG, hear(words, SONG)!.line);
  for (const t of ["take me out to the ball game", "tkae me oout to teh bal gmae", "biy me sone peamuts and crakcer jakc", "if they dont win its a shame"]) assert.equal(sure(t), true, t);
  assert.equal(surely("take me out to the ballgame", SONG, 0), true, "one word or two");
  assert.equal(surely("take me out to teh ball game", ["Take me out to the ballgame"], 0), true, "two words or one");
  assert.equal(surely("take me oout to teh ballgmae", SONG, 0), true, "one word with a slip for two");
  assert.equal(surely("take me out to the bal gmae", ["Take me out to the ballgame"], 0), true, "two words with slips for one");
  for (const t of ["take me out to the old town", "take me out tonight with you", "take me out", "the ball game"]) assert.equal(sure(t), false, t);
  assert.equal(letters("Every day, you’re cuz"), letters("everyday your because"));
  assert.equal(hear("", SONG), undefined);
  // Live, 2026-12-24: what a crowd sings behind the line ("sweet caroline ba ba ba") is in no text, and moved it to another place.
  for (const crowd of ["ba ba ba", "la la la la", "oh oh oh!", "bum bum bum", "hey hey"]) assert.equal(hear(`take me out to the ball game ${crowd}`, SONG)!.line, hear("take me out to the ball game", SONG)!.line, crowd);
  assert.equal(hear("take me out", []), undefined);
});
