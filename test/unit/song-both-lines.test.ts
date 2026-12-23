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
const says = (...texts: string[]) => texts.map((text) => ({ text }));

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
