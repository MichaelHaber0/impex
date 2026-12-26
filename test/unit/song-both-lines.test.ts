// "Finish the lyrics" on the owner's line and on the public line (ADR-0378, E-1520): the owner's own chat of 2026-12-22, with a
// song in the public domain. A model that makes lyrics up is what these tests hand the lines; what comes out has to be the song.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LINES, ownersLine, publicLine } from "./both-lines.ts";
import { BALL_GAME, DAISY, musicServices, type Services } from "./song-services.ts";

const SONGS = [
  { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 },
  { title: "Crowd Song", artist: "Sampler", year: 2015, words: "Yeah we are here\nTake me out to the ball game\nTurn it up and sing it loud\nAll night long and all day too\nEverybody I ever knew\nHands in the air, feet on the floor\nNobody leaves till they hear some more", texts: 3 },
];
const INVENTED = "Dancing all night with a glass of champagne, living the life in the pouring rain.";
const web = (services: Services) => ({ fetch: services.fetch });
const web2 = () => musicServices({ songs: [...SONGS, { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 }] });
const says = (...texts: string[]) => texts.map((text) => ({ text }));
/** Requests with three words in a row of what somebody typed. */
const wentOut = (services: Services, typed: string) => {
  const words = typed.toLowerCase().split(" "), rows = words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`);
  return services.asked.map((u) => [...new URL(u).searchParams.values()].join(" ").toLowerCase()).filter((q) => rows.some((r) => q.includes(r)));
};

for (const [line, run] of LINES) {
  // Found in review, 2026-12-23: the count started again when another song came in between, and 15 of 16 lines came out.
  test(`${line}: six lines of a song in one conversation, also when another song comes in between`, async () => {
    const long = `${BALL_GAME}\nKatie Casey was baseball mad\nHad the fever and had it bad\nJust to root for the home town crew\nEvery sou Katie blew\nOn a Saturday her young beau`, lines = long.split("\n");
    const songs = [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: long, texts: 6 }, { title: "Daisy Bell", artist: "The Bicycles", year: 1892, words: DAISY, texts: 6 }];
    await run(Array.from({ length: 12 }, () => ({ text: "Hm." })), async (ask) => {
      const got = new Set<string>();
      const read = (reply: string) => { for (const l of lines) if (reply.includes(l)) got.add(l); return reply; };
      for (const start of [0, 6, 9]) {
        read(await ask(`finish the lyrics ${lines[start]!.toLowerCase()}`));
        for (let i = 0; i < 3; i++) read(await ask("continue"));
        assert.match(await ask("finish the lyrics daisy daisy give me your answer do"), /Daisy Bell/);
      }
      assert.equal(got.size, 6, [...got].join(" | "));
      assert.match(await ask(`finish the lyrics ${lines[0]!.toLowerCase()}`), /Take Me Out to the Ball Game[^]*All the words: https:/, "it still names the song and links to the rest");
    }, { fetch: musicServices({ songs }).fetch });
  });

  test(`${line}: "fiunish teh lyrics" goes on with the real song, then "continue" and "no" stay on it`, async () => {
    await run(says("Nice one.", INVENTED, INVENTED, INVENTED, INVENTED), async (ask, calls) => {
      await ask("take me oout to teh ball gmae");
      const before = calls.length;
      assert.match(await ask("fiunish teh lyrics"), /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”\nAll the words: https:\/\/genius\.com/);
      assert.equal(await ask("continue"), "Next: “Buy me some peanuts and Cracker Jack”");
      assert.equal(await ask("contineu"), "Next: “I don't care if I never get back”");
      assert.match(await ask("no"), /^Then it's “Crowd Song” by Sampler\. It goes on: “Turn it up and sing it loud”/);
      assert.equal(calls.length, before, "no model was asked: the song's own text has the answer");
    }, web(musicServices({ songs: SONGS })));
  });

  test(`${line}: an inline reply to the answer about a song is about that song; one to an older message is not`, async () => {
    await run(says("The bins go out on Tuesday.", "Wednesday then."), async (ask, calls) => {
      const bins = await ask("when do the bins go out");
      const song = await ask("finish the lyrics take me out to the ball game");
      assert.equal(await ask("continue", { replyTo: song }), "Next: “Buy me some peanuts and Cracker Jack”");
      assert.equal(calls.length, 1, "no model was asked about the song");
      assert.equal(await ask("no", { replyTo: bins }), "Wednesday then.");
    }, web(musicServices({ songs: SONGS })));
  });

  test(`${line}: a song that is not found is said so, whatever a model makes up`, async () => {
    await run(says(INVENTED, INVENTED, INVENTED, INVENTED), async (ask, calls) => {
      const reply = await ask("finish the lyrics take me out to the ball game");
      assert.equal(reply, "I couldn't find that song for sure, and I won't make the words up. Who sings it, or what's another line from it?");
      assert.deepEqual(calls[0]!.tools, ["find_song"], "a model may only try the same lookup");
    }, web(musicServices({ songs: [] })));
  });

  test(`${line}: a model that recognises the song is believed only once the text has the words`, async () => {
    const hidden = SONGS.map((s) => ({ ...s, searchable: false }));
    const guess = (g: string) => ({ calls: [{ name: "find_song", input: { words: "take me out to the ball game", want: "next", guess: g } }] });
    await run([guess("Nobody - Champagne Rain"), guess("The Bleachers - Take Me Out to the Ball Game")], async (ask, calls) => {
      assert.match(await ask("finish the lyrics take me out to the ball game"), /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”/);
      assert.equal(calls.length, 2);
    }, web(musicServices({ songs: hidden })));
  });

  // Live, 2026-12-24: "oh say can you see" was told as an unreleased song of that name.
  test(`${line}: when hardly anybody plays the song that was found, a model may name the one that is meant`, async () => {
    const rare = { title: "Out to the Ball Game", artist: "Basement Tapes", year: 2012, words: "Take me out to the ball game\nI will wait here in the car", texts: 2, plays: 9_000 };
    const services = musicServices({ songs: [rare, { ...SONGS[0]!, searchable: false }] });
    const guess = (g: string) => ({ calls: [{ name: "find_song", input: { words: "take me out to the ball game", guess: g } }] });
    const asked = "finish the lyrics take me out to the ball game", found = /^I think that's “Out to the Ball Game” by Basement Tapes\. It goes on: “I will wait here in the car”/;
    await run([guess("The Bleachers - Take Me Out to the Ball Game"), ...says(INVENTED)], async (ask, calls) => {
      assert.match(await ask(asked), /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”/);
      assert.deepEqual(calls.map((c) => c.tools), [["find_song"]], "one model call, for its idea only");
      assert.equal(await ask("continue"), "Next: “Buy me some peanuts and Cracker Jack”");
    }, web(services));
    // Whatever a model writes instead, or when none answers: the song that was found is the answer.
    await run(says(INVENTED), async (ask) => assert.match(await ask(asked), found), web(services));
    await run([], async (ask) => assert.match(await ask(asked), found), web(services));
  });

  test(`${line}: a line the music search cannot read is found by the right spelling a model gives, and checked against what was typed`, async () => {
    const typed = "biy me sone peamuts and crakcer jakc";
    await run([{ calls: [{ name: "find_song", input: { words: typed, spelled: "Buy me some peanuts and Cracker Jack" } }] }], async (ask, calls) => {
      assert.match(await ask(`finish the lyrics ${typed}`), /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “I don't care if I never get back”/);
      assert.equal(calls.length, 1, "one model call, for the spelling only");
    }, web(musicServices({ songs: SONGS, only: /peanuts/ })));
  });

  // Live on the public line, 2026-12-23: a card "with a line from daisy bell" came back with a line nobody ever sang (E-1539).
  const DAISY_BELL = musicServices({ songs: [{ title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 }] });
  const look = { calls: [{ name: "find_song", input: { words: "daisy bell", want: "lyrics" } }] };
  const card = (l: string) => ({ text: `Happy birthday, Mom!\n\n"${l}"\n\nLove, Sam` });
  const invented = "Daisy, Daisy, give me your hand, do you love me? I said yes";
  const asked = "write a short birthday card for my mom with a line from daisy bell";

  test(`${line}: a made-up line in a longer text goes back once, with the song's own line in hand`, async () => {
    await run([look, card(invented), card("Daisy, Daisy, give me your answer, do")], async (ask, calls) => {
      assert.equal(await ask(asked), card("Daisy, Daisy, give me your answer, do").text);
      assert.equal(calls.length, 3);
      const back = calls[2]!.messages.at(-1)!;
      assert.equal(back.role, "user");
      assert.match(back.text, /“Daisy, Daisy, give me your hand, do you love me\? I said yes” is not in the words of “Daisy Bell” by The Bicycles\..*word for word.*“Daisy, Daisy, give me your answer, do”.*say nothing about a check or a correction\.$/s);
    }, web(DAISY_BELL));
  });

  test(`${line}: a line that stays made up is said to be no line of the song, a half-remembered one is put right without a model`, async () => {
    await run([look, card(invented), card(invented)], async (ask) => {
      assert.match(await ask(asked), /^Happy birthday, Mom!.*“Daisy, Daisy, give me your hand, do you love me\? I said yes” is my own wording, not a line of “Daisy Bell”\./s);
    }, web(DAISY_BELL));
    await run([look, card("I'm half crazy over the love of you")], async (ask, calls) => {
      assert.equal(await ask(asked), card("I'm half crazy all for the love of you").text);
      assert.equal(calls.length, 2);
    }, web(DAISY_BELL));
  });

  test(`${line}: when no model is left to write it again, the first answer is still given`, async () => {
    // Live, 2026-12-23: every free model was at its limit by then, and the whole answer was lost for "try again later".
    await run([look, card(invented)], async (ask) => {
      assert.match(await ask(asked), /^Happy birthday, Mom!.*Love, Sam.*is my own wording, not a line of “Daisy Bell”\./s);
    }, web(DAISY_BELL));
  });

  test(`${line}: a line quoted without any lookup goes back to be checked`, async () => {
    const meaning = (l: string) => ({ text: `The line "${l}" is about a couple too poor for a carriage.` });
    await run([meaning("they rode away on wheels of silver"), look, meaning("I can't afford a carriage")], async (ask, calls) => {
      assert.equal(await ask("what does the song daisy bell mean"), meaning("I can't afford a carriage").text);
      assert.match(calls[1]!.messages.at(-1)!.text, /“they rode away on wheels of silver” was not checked against the song\. Call find_song/);
    }, web(DAISY_BELL));
  });

  // Live on the public line, 2026-12-24: "im blue da ba dee" and nothing else. A weak model named the song from memory, did not
  // look it up, and made up the next line (E-1912).
  const typed = "take me oout to teh ball gmae";
  test(`${line}: a line that was only typed is looked up before a model's memory of it goes out`, async () => {
    const services = musicServices({ songs: [...SONGS, { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 }] });
    const real = /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”/;
    // The right song and an invented line, quoted or not; the singer left out, or another one.
    for (const answer of [
      `That's "Take Me Out to the Ball Game" by The Bleachers! It goes on: "${INVENTED}"`,
      `That's Take Me Out to the Ball Game by The Bleachers. Next line: ${INVENTED}`,
      `That's a line from "Take Me Out to the Ball Game"! The next line is "${INVENTED}"`,
      `Ha, "Take Me Out to the Ball Game" by The Bicycles!`,
    ]) await run(says(answer), async (ask, calls) => {
      assert.match(await ask(typed), real, answer);
      assert.equal(calls.length, 1, "no second model call");
      assert.equal(await ask("continue"), "Next: “Buy me some peanuts and Cracker Jack”");
    }, web(services));
    // What a model says rightly stays its own answer, and "continue" goes on from there.
    const right = `Ha, "Take Me Out to the Ball Game" by The Bleachers! It goes on: "Take me out with the crowd". Going to a game?`;
    await run(says(right), async (ask) => {
      assert.equal(await ask(typed), right);
      assert.equal(await ask("continue"), "Next: “Buy me some peanuts and Cracker Jack”");
    }, web(services));
    assert.deepEqual(wentOut(services, typed), [], "the song was looked up by its name, and the line was compared here");
  });

  // Found in review, 2026-12-24 (202-9): the check above sent what somebody typed to three music services whenever the answer named a song.
  test(`${line}: what somebody tells about their life stays here, whatever song an answer names`, async () => {
    const services = musicServices({ songs: SONGS });
    for (const [said, answer] of [
      ["my wife left me and took the kids", `I'm so sorry. It's the kind of pain "Hurt" by Johnny Cash was written for. Is somebody with you tonight?`],
      ["the test came back and i am hiv positive", `I'm here with you. "Lean on Me" by Bill Withers says it best: you are not alone.`],
      ["we lost the house in the fire", `I'm so sorry. That's what "Burning House" by Cam is about. Where are you staying now?`],
      ["nobody came to my birthday today", `“Everybody Hurts” by R.E.M. — some days are like that. Tell yourself: "I am worth more than one bad evening." Happy birthday from me 🎂`],
      ["is it normal to cry every single day", `That sounds like "Everybody Hurts" by R.E.M., but it can be more than a sad song. How long has it been like this?`],
      ["my dad keeps forgetting who i am", `That hurts. This is a "Bridge over Troubled Water" kind of week. How is he doing?`],
    ] as const) await run(says(answer, "Hm.", "Hm."), async (ask, calls) => {
      assert.equal(await ask(said), answer);
      assert.equal(calls.length, 1, said);
      assert.deepEqual(wentOut(services, said), [], "at most the song it names is looked at");
    }, web(services));
    // Taken for a line of a song: only the song goes out, and a model that was wrong hears that. "Go on" sends nothing either.
    for (const [said, claim] of [["my wife left me and took the kids", `That's "Daisy Bell" by The Bicycles!`], ["i relapsed last night after two sober years", `That's the opening line of "Daisy Bell" by The Bicycles. It goes on: "${INVENTED}"`]] as const) {
      const music = web2();
      await run(says(claim, "That sounds hard. Do you want to talk about it?", "I'm listening.", "I'm listening."), async (ask, calls) => {
        assert.equal(await ask(said), "That sounds hard. Do you want to talk about it?");
        assert.match(calls[1]!.messages.at(-1)!.text, /The words they typed are not in “Daisy Bell”/);
        assert.equal(await ask("continue"), "I'm listening.");
      }, web(music));
      assert.ok(music.asked.length > 0);
      assert.deepEqual(wentOut(music, said), []);
    }
    const stays = web2();
    await run(says(...Array.from({ length: 4 }, () => `That's "Daisy Bell" by The Bicycles!`)), async (ask) => {
      assert.match(await ask("my wife left me and took the kids"), /^That's "Daisy Bell" by The Bicycles!\n\n(?:! |\()Those words are not in “Daisy Bell”, so it is probably another song\.\)?$/);
    }, web(stays));
  });

  // Found in review, 2026-12-24 (202-9 and 202-11): the short message after such an answer took what was told before it for a line of a song.
  test(`${line}: "which song?" or "go on" after an answer to something private is about the answer, and what was told stays here`, async () => {
    const said = "my daughter cut herself again tonight", tool = (input: object) => ({ calls: [{ name: "find_song", input }] });
    for (const answer of [
      `That is a lot to carry. "Lean on Me" by Bill Withers says it better than I can. Is she safe now?`,
      "I'm so sorry. There's a song for exactly this feeling. Is she safe now?",
    ]) for (const next of ["which song?", "whats that song", "finish the song", "finish the lyrics", "go on", "next", "keep going"]) {
      const services = web2();
      await run(says(answer, "I meant an old one my mother sang."), async (ask, calls) => {
        assert.equal(await ask(said), answer);
        assert.equal(await ask(next), "I meant an old one my mother sang.", next);
        assert.equal(calls.length, 2, "a model answers it, once");
      }, web(services));
      assert.deepEqual(wentOut(services, said), [], `${answer} ${next}`);
    }
    // A model that takes what was told for the line of a song does not get it out either.
    const services = web2();
    await run([...says("I'm so sorry. There's a song for exactly this feeling. Is she safe now?"), tool({ words: said, want: "which" }), ...says("I meant an old one my mother sang.")], async (ask, calls) => {
      await ask(said);
      assert.equal(await ask("which song?"), "I meant an old one my mother sang.");
      assert.match(calls.at(-1)!.messages.at(-1)!.text, /Not looked up: with these words they told you something/);
    }, web(services));
    assert.deepEqual(services.asked, []);
    // Nothing private: "which song?" after "Great song!" is about the line that was typed.
    await run(says("Haha, great song! 🎶", "Hm."), async (ask, calls) => {
      await ask(typed);
      assert.match(await ask("which song?"), /^That's “Take Me Out to the Ball Game” by The Bleachers\./);
      assert.equal(calls.length, 1);
    }, web(web2()));
  });

  test(`${line}: only a song is checked, and a singer who does not have it is put right`, async () => {
    const book = musicServices({ songs: [{ title: "Pride and Prejudice", artist: "The Hills", year: 2005, words: "Something else is sung in here\nNobody ever wrote it down\nAnd it has nothing in common\nWith the line that they typed", texts: 4 }] }), quote = "it is a truth universally acknowledged";
    for (const answer of [`That's from "Pride and Prejudice" by Jane Austen! Are you reading it?`, `"Pride and Prejudice"! Classic.`]) await run(says(answer, "Hm."), async (ask, calls) => {
      assert.equal(await ask(quote), answer);
      assert.equal(calls.length, 1);
    }, web(book));
    assert.deepEqual(wentOut(book, quote), []);
    // The line is out of that song, only somebody else sings it.
    const services = web2(), line = "im half crazy all for the love of you";
    await run(says(`That's "Daisy Bell" by The Hills! It goes on: "It won't be a stylish marriage"`), async (ask, calls) => {
      assert.match(await ask(line), /^That's “Daisy Bell” by The Bicycles\. It goes on: “It won't be a stylish marriage”/);
      assert.equal(calls.length, 1);
    }, web(services));
    assert.deepEqual(wentOut(services, line), []);
  });

  test(`${line}: a model that takes a line for the wrong song is asked for the right one, and the words are compared here`, async () => {
    const music = web2(), guess = (song: string) => ({ calls: [{ name: "find_song", input: { guess: song } }] });
    const real = `It's "Take Me Out to the Ball Game" by The Bleachers. It goes on: "Take me out with the crowd"`;
    await run([...says(`Sounds like "Daisy Bell" by The Bicycles! 🎶`), guess("The Bleachers - Take Me Out to the Ball Game"), ...says(real)], async (ask) => {
      assert.equal(await ask(typed), real);
      assert.equal(await ask("continue"), "Next: “Buy me some peanuts and Cracker Jack”");
    }, web(music));
    assert.deepEqual(wentOut(music, typed), []);
    // It may send the words along all the same: they stay here then too.
    const again = web2();
    await run([...says(`Sounds like "Daisy Bell" by The Bicycles! 🎶`), { calls: [{ name: "find_song", input: { words: typed, guess: "Take Me Out to the Ball Game" } }] }, ...says(real)], async (ask) => assert.equal(await ask(typed), real), web(again));
    assert.deepEqual(wentOut(again, typed), []);
  });

  // Live, 2026-12-24: "is this the real life" reads like a question, so nothing was looked up, and a model went on from memory.
  const CAROL = "What child is this who, laid to rest\nOn Mary's lap is sleeping?\nWhom angels greet with anthems sweet\nWhile shepherds watch are keeping?\nThis, this is Christ the King\nWhom shepherds guard and angels sing\nHaste, haste to bring him laud\nThe babe, the son of Mary";
  const carols = () => musicServices({ songs: [{ title: "What Child Is This", artist: "The Carolers", year: 1965, words: CAROL, texts: 6 }] });
  const question = "what child is this who laid to rest";
  test(`${line}: a line that sounds like a question is looked up once an answer says that it is one`, async () => {
    for (const answer of [
      `That's the opening line of The Carolers' "What Child Is This" 🎄 Next line: And angels dance around his bed`,
      `"What Child Is This" by The Carolers! It goes on: "And angels dance around his bed"`,
    ]) await run(says(answer), async (ask) => {
      assert.match(await ask(question), /^That's “What Child Is This” by The Carolers\. It goes on: “On Mary's lap is sleeping\?”/, answer);
      assert.equal(await ask("continue"), "Next: “Whom angels greet with anthems sweet”");
    }, web(carols()));
    await run(says(`That's the opening line of "What Child Is This", a carol.`, "Let me think."), async (ask) => {
      await ask(question);
      assert.equal(await ask("continue"), "Next: “On Mary's lap is sleeping?”");
    }, web(carols()));
  });

  // Live, 2026-12-24: the model named the song and gave no line. "continue" then left one out: the lookup had told the model about it.
  test(`${line}: a song goes on behind the last line they were given, not behind one that only a model saw`, async () => {
    const said = (answer: string) => says(answer, "Hm.", "Hm.", "Hm.");
    await run(said(`That's the opening line of "What Child Is This" by The Carolers. Did you want something from it?`), async (ask) => {
      await ask(question);
      assert.equal(await ask("continue"), "Next: “On Mary's lap is sleeping?”");
      assert.equal(await ask("continue"), "Next: “Whom angels greet with anthems sweet”");
    }, web(carols()));
    await run(said(`"What Child Is This" by The Carolers! It goes on: "On Mary's lap is sleeping"`), async (ask) => {
      await ask(question);
      assert.equal(await ask("continue"), "Next: “Whom angels greet with anthems sweet”");
    }, web(carols()));
    // Half a line was typed: the whole of it comes next.
    await run(said(`Ha, that's "What Child Is This", a carol by The Carolers.`), async (ask) => {
      await ask("what child is this who laid to rest on marys lap");
      assert.equal(await ask("continue"), "Next: “On Mary's lap is sleeping?”");
    }, web(carols()));
  });

  test(`${line}: a question about a song or a singer is no line of one`, async () => {
    const services = carols();
    for (const [text, answer] of [
      ["who wrote what child is this", `"What Child Is This" was written by William Chatterton Dix in 1865.`],
      ["who is taylor swift", `Taylor Swift is an American singer and songwriter. Her newest song is from the album "Daisy Bell".`],
      ["what should i sing at the wedding", `"What Child Is This" by The Carolers is lovely for a winter wedding.`],
      ["can you tell me about the carolers", `They are a band. It's their song "What Child Is This" that made them famous.`],
      ["what is the tallest building in the world", "That's the Burj Khalifa in Dubai, 828 metres high."],
    ] as const) await run(says(answer), async (ask) => assert.equal(await ask(text), answer), web(services));
    assert.deepEqual(services.asked, []);
  });

  // Live, 2026-12-24: "The next line after that one is: ..." and then a line out of the second verse.
  test(`${line}: a real line of the song that is not the next one does not go out as the next one`, async () => {
    const which = { calls: [{ name: "find_song", input: { words: question, want: "which" } }] };
    await run([which, ...says(`That's "What Child Is This" by The Carolers. The next line after that one is: "Haste, haste to bring him laud."`)], async (ask) => {
      const reply = await ask(question);
      assert.doesNotMatch(reply, /Haste/);
      assert.match(reply, /^That's “What Child Is This” by The Carolers\./);
      assert.match(await ask("continue"), /“On Mary's lap is sleeping\?”/);
    }, web(carols()));
    const right = `That's "What Child Is This" by The Carolers. The next line is: "On Mary's lap is sleeping". And in the chorus: "Haste, haste to bring him laud".`;
    await run([which, ...says(right)], async (ask) => assert.equal(await ask(question), right), web(carols()));
  });

  // Live, 2026-12-24: the song was found, then two models failed: "No verified free AI model is available right now."
  test(`${line}: when no model is left after the song was found, the song is the answer`, async () => {
    const found = { calls: [{ name: "find_song", input: { words: question, want: "next" } }] };
    await run([found], async (ask) => assert.match(await ask(question), /^That's “What Child Is This” by The Carolers\. It goes on: “On Mary's lap is sleeping\?”/), web(carols()));
    await run([{ text: "Let me look that up.", ...found }], async (ask) => assert.match(await ask(question), /^That's “What Child Is This”/), web(carols()));
    // Of a card only the song is there: that is no card.
    await run([{ calls: [{ name: "find_song", input: { words: "daisy bell", want: "lyrics" } }] }], async (ask) => {
      assert.doesNotMatch(await ask(asked).catch((e: Error) => e.message), /It opens with/);
    }, web(DAISY_BELL));
  });

  test(`${line}: "continue" after a song that a model only named looks the line up`, async () => {
    const named = `That's "Take Me Out to the Ball Game"! I love that song.`, services = musicServices({ songs: SONGS });
    await run(says(named, `Next: "${INVENTED}"`), async (ask) => {
      assert.equal(await ask(typed), named);
      assert.equal(await ask("continue"), "Next: “Take me out with the crowd”");
    }, web(services));
    // Which song it is was not said: the model is asked for that, not for the words.
    await run([...says("That's a classic! I love that song.", `Next: "${INVENTED}"`), { calls: [{ name: "find_song", input: { guess: "Take Me Out to the Ball Game" } }] }, ...says(`Next: "Take me out with the crowd"`)], async (ask, calls) => {
      await ask(typed);
      assert.equal(await ask("continue"), `Next: "Take me out with the crowd"`);
      assert.match(calls[2]!.messages.at(-1)!.text, /was not checked against the song\. Call find_song with only `guess`/);
    }, web(services));
    assert.deepEqual(wentOut(services, typed), []);
  });

  test(`${line}: what somebody writes about their day is not looked up, nor a line of a poem`, async () => {
    const services = musicServices({ songs: SONGS });
    for (const [text, answer] of [
      ["today we went to the ball game and it was so nice", "That sounds lovely! Did your team win?"],
      ["i love taylor swift so much", "That's a great thing to love! What's your favorite song of hers?"],
      ["two roads diverged in a yellow wood", `That's the opening line of Robert Frost's poem "The Road Not Taken". The next line is "And sorry I could not travel both".`],
    ] as const) await run(says(answer), async (ask) => assert.equal(await ask(text), answer), web(services));
    assert.deepEqual(services.asked, [], "nothing of it left for a music service");
  });

  test(`${line}: a song no service knows: the model's answer stays, with a word about the line it could not check`, async () => {
    const answer = `That's "Take Me Out to the Ball Game" by The Bleachers! It goes on: "${INVENTED}"`;
    await run(says(answer, answer), async (ask, calls) => {
      const reply = await ask(typed);
      assert.ok(reply.startsWith(answer), reply);
      assert.match(reply, /I could not check “Dancing all night with a glass of champagne, living the life in the pouring rain\.” against the song, so the words may not be exact\./);
      assert.match(calls[1]!.messages.at(-1)!.text, /was not checked against the song\. Call find_song with only `guess`/);
    }, web(musicServices({ songs: [] })));
  });

  test(`${line}: other messages still go to a model with its usual tools`, async () => {
    await run(says("The report is finished.", "Sure."), async (ask, calls) => {
      assert.equal(await ask("finish the report about ball games"), "The report is finished.");
      assert.ok(calls[0]!.tools.length > 3);
      assert.equal(await ask("what's the next line in the file"), "Sure.");
    }, web(musicServices({ songs: SONGS })));
  });
}

test("public line: on a call no link is read out; the call from the chat gets it as a text", async () => {
  await publicLine([], async (ask) => {
    assert.equal(await ask("finish the lyrics take me out to the ball game", { voice: true }), "That's “Take Me Out to the Ball Game” by The Bleachers. It goes on: “Take me out with the crowd”");
    assert.match(await ask("finish the lyrics take me out to the ball game", { voice: "line" }), /“Take me out with the crowd”\n\[text\]\nAll the words: https:/);
  }, web(musicServices({ songs: SONGS })));
});

test("owner's line: a spoken reply has no link in it", async () => {
  await ownersLine([], async (ask) => {
    assert.equal(await ask("finish the lyrics take me out to the ball game", { spoken: true }), "That's “Take Me Out to the Ball Game” by The Bleachers. It goes on: “Take me out with the crowd”");
  }, web(musicServices({ songs: SONGS })));
});

// Found in review, 2026-12-23 (E-1520): code looked up what they had written before, back to a private message, and took a sentence
// about a song for a line of one. ADR-0378: only words somebody asks about go to the music services.
for (const [line, run] of LINES) {
  test(`${line}: "finish the lyrics" after IMPEX wrote a song is about that song, and nothing private goes out`, async () => {
    for (const [secret, request, more] of [
      ["my bank pin is 4411 dont forget it", "write me a song about my dog rex", "finish the lyrics"], ["the test came back, i am hiv positive", "give me a poem with a tune", "continue the lyrics"],
    ] as const) {
      const services = musicServices({ songs: SONGS }), verse = "Rex runs out at break of day,\nchasing leaves along the way.", next = "Rex comes home when stars are bright,\nsleeps beside my bed all night.";
      await run([{ text: "Okay." }, { text: verse }, { text: next }, { text: next }, { text: next }], async (ask) => {
        await ask(secret);
        await ask(request);
        assert.match(await ask(more), /Rex comes home when stars are bright/, "the song goes on");
        assert.deepEqual(services.asked, [], more);
      }, { fetch: services.fetch });
    }
  });

  test(`${line}: a sentence about a song is read by a model and not looked up`, async () => {
    for (const said of ["tell sarah i loved the song", "my dad died last night and he loved this song", "those lyrics hit me hard after my divorce", "can you save this song"]) {
      const services = musicServices({ songs: SONGS });
      await run(Array.from({ length: 4 }, () => ({ text: "I understand." })), async (ask, calls) => {
        assert.match(await ask(said), /^I understand\./, said);
        assert.deepEqual(services.asked, [], said);
        assert.notEqual(calls[0]!.tools.join(), "find_song", said);
      }, { fetch: services.fetch });
    }
  });
}
