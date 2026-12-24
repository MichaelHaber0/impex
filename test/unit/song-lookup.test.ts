// find_song (ADR-0378) against stand-ins for its three services. Every song text here is in the public domain; the singers are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findSong, linkIn, NO_SONG, plainTitle, songCall, songCheck, SongDesk, songTool, withoutLink } from "../../src/tools/builtin/song.ts";
import { createToolRegistry, type ToolOutput } from "../../src/tools/registry.ts";
import { BALL_GAME, DAISY, musicServices, VALLEY, type Services } from "./song-services.ts";

const ctx = (services: Services, sessionId = "s1") => ({ signal: new AbortController().signal, now: Date.now, fetch: services.fetch, sessionId });
const run = async (tool: ReturnType<typeof songTool>, services: Services, input: Parameters<ReturnType<typeof songTool>["run"]>[0], sessionId?: string) =>
  await tool.run(input, ctx(services, sessionId)) as Exclude<ToolOutput, string>;

test("a mistyped line is matched to its own song and the line that follows is read out of the text", async () => {
  const services = musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }] });
  const tool = songTool(new SongDesk());
  const r = await run(tool, services, { words: "take me oout to teh ball gmae", want: "next" });
  assert.match(r.answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”\nAll the words: https:\/\/genius\.com\/search\?q=/);
  assert.match(r.text, /Take me out with the crowd/);
  // A music search does not see through typos: it is asked with the common ones put right (live, 2026-12-23: with "oout" and "gmae" none found it).
  assert.equal(new URL(services.asked[0]!).searchParams.get("term"), "take me out to the ball game");
  // Which song it is: named, with the line it was found by.
  assert.match((await run(tool, services, { words: "buy me some penuts and craker jack", want: "which" })).answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\. The line is “Buy me some peanuts and Cracker Jack”\.$/);
  // Only the words went out, to the three services, over https.
  assert.deepEqual([...new Set(services.asked.map((u) => new URL(u).hostname))].sort(), ["api.deezer.com", "itunes.apple.com", "lrclib.net"]);
  assert.ok(services.asked.every((u) => u.startsWith("https://")));
});

test("a search result whose text does not have the words is never named", async () => {
  // The search suggests two popular songs first; only the third has the line.
  const services = musicServices({ songs: [
    { title: "Peanut Days", artist: "A", year: 2001, words: "We sold peanuts all day long\nAnd counted every coin", texts: 3 },
    { title: "Ball Game Tonight", artist: "B", year: 1999, words: "There is a ball game tonight\nAnd I will not be home", texts: 3 },
    { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 },
  ] });
  const r = await run(songTool(new SongDesk()), services, { words: "buy me some peanuts and cracker jack", want: "next" });
  assert.match(r.answer!, /“Take Me Out to the Ball Game” by The Bleachers\. It goes on: “I don't care if I never get back”/);
  const none = await run(songTool(new SongDesk()), musicServices({ songs: services.songs.slice(0, 2) }), { words: "buy me some peanuts and cracker jack" });
  assert.equal(none.failed, true);
  assert.equal(none.answer, undefined);
  assert.match(none.text, /No song with those words was found.*Never write a line of a song yourself\./s);
});

test("a cover the search puts first does not get the credit, and a song everybody sings gets no singer", async () => {
  const cover = musicServices({ songs: [
    { title: "Daisy Bell", artist: "Cover Machine", year: 2019, words: DAISY, texts: 1 },
    { title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7, searchable: false },
  ] });
  assert.match((await run(songTool(new SongDesk()), cover, { words: "daisy daisy give me your answer do", want: "which" })).answer!, /^That's “Daisy Bell” by Harry Dacre Band\./);
  const everybody = musicServices({ songs: ["A", "B", "C", "D", "E", "F"].map((artist, i) => ({ title: "Down in the Valley", artist: `Singer ${artist}`, year: 1990 + i, words: VALLEY, texts: 1 })) });
  assert.match((await run(songTool(new SongDesk()), everybody, { words: "down in the valley the valley so low", want: "next" })).answer!, /^That's “Down in the Valley”\. It goes on: “Hang your head over, hear the wind blow”/);
});

test("who gets the credit: every text counts, then who is played most, and never a made-up name like Various Artists", async () => {
  const which = async (services: Services, words: string) => (await run(songTool(new SongDesk()), services, { words, want: "which" })).answer!;
  const own = (i: number) => `${BALL_GAME}\n${"La la la ".repeat(i + 1)}`; // the same song with an ending of its own
  // Twelve singers with a text each and one with three of them, first in the list: nobody's song in particular. Counting only
  // the first eight different texts gave it to that one (live, 2026-12-23).
  const everybody = musicServices({ songs: [
    { title: "Take Me Out to the Ball Game", artist: "Loud Cover Band", year: 2004, words: own(0), texts: 3, plays: 50_000 },
    ...Array.from({ length: 12 }, (_, i) => ({ title: "Take Me Out to the Ball Game", artist: `Singer ${"ABCDEFGHIJKL"[i]}`, year: 1990 + i, words: own(i + 1), texts: 1, plays: 100_000 - i })),
  ] });
  assert.match(await which(everybody, "take me out to the ball game take me out with the crowd"), /^That's “Take Me Out to the Ball Game”\. The line is/);
  // The version from a film has more texts, but everybody plays the other one.
  const film = { title: "Daisy Bell", artist: "Film Cast", year: 2019, words: DAISY, texts: 7, plays: 90_000 };
  const known = { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 3, plays: 800_000 };
  assert.match(await which(musicServices({ songs: [film, known] }), "daisy daisy give me your answer do"), /^That's “Daisy Bell” by The Bicycles\./);
  // More played, but another song of that name: its text does not have the words.
  const other = { title: "Daisy Bell", artist: "Somebody Else", year: 2020, words: "Ring the bell for Daisy\nShe is out tonight", texts: 2, plays: 990_000 };
  assert.match(await which(musicServices({ songs: [other, film, known] }), "daisy daisy give me your answer do"), /^That's “Daisy Bell” by The Bicycles\./);
  const sampler = musicServices({ songs: [{ title: "Down in the Valley", artist: "Various Artists", year: 1990, words: VALLEY, texts: 4 }, { title: "Down in the Valley", artist: "The Hills", year: 1980, words: VALLEY, texts: 2, searchable: false }] });
  assert.match(await which(sampler, "down in the valley the valley so low"), /^That's “Down in the Valley” by The Hills\./);
});

// Live, 2026-12-24: "what song goes look if you had one shot" was answered with "That's “Lose Yourself”. The line is “One shot”.": the
// library's first page for that title has other singers only, and the text there breaks the line in three.
test("the singer somebody named gets the credit when the words are theirs, and the line is told as far as it was said", async () => {
  const covers = Array.from({ length: 5 }, (_, i) => ({ title: "Daisy Bell", artist: `Singer ${"ABCDE"[i]}`, year: 2001 + i, words: DAISY, texts: 1, plays: 60_000 - i }));
  const known = { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 9, plays: 900_000, further: true }, small = { ...known, artist: "Tandem Two", plays: 200_000 };
  const services = musicServices({ songs: [...covers, known, small] }), words = "daisy daisy give me your answer do";
  const which = async (input: Parameters<typeof run>[2]) => (await run(songTool(new SongDesk()), services, { want: "which", ...input })).answer!;
  assert.match(await which({ words, guess: "The Bicycles - Daisy Bell" }), /^That's “Daisy Bell” by The Bicycles\./);
  // A guess is no proof that it is this singer's song: far behind the one everybody plays, the known one is told.
  assert.doesNotMatch(await which({ words, guess: "Singer A - Daisy Bell" }), /Singer A/);
  // Whoever names a singer means that singer.
  assert.match(await which({ words: `${words} by tandem two` }), /^That's “Daisy Bell” by Tandem Two\./);
  for (const title of ["daisy bell by tandem two", "daisy bell tandem two"]) assert.match(await which({ words: title, want: "lyrics" }), /^That's “Daisy Bell” by Tandem Two\. It opens with “Daisy, Daisy, give me your answer, do”/, title);
  assert.doesNotMatch(await which({ words: "daisy bell", want: "lyrics" }), /Singer|Tandem/);
  const broken = musicServices({ songs: [{ ...known, words: DAISY.replace("Daisy, Daisy, give me", "Daisy, Daisy\nGive me").replace("answer, do", "answer\nDo"), further: false }] });
  assert.match((await run(songTool(new SongDesk()), broken, { words, want: "which" })).answer!, /The line is “Daisy, Daisy\nGive me your answer\nDo”\.$/);
});

test("a version of a song is that song: its title is told without the version, and \"no\" never offers another version", async () => {
  for (const [t, plain] of [
    ["Take Me Out to the Ball Game (Summer Version)", "Take Me Out to the Ball Game"], ["Daisy Bell (Remastered)", "Daisy Bell"], ["Daisy Bell (Pudding Mix)", "Daisy Bell"], ["Daisy Bell (Radio Edit)", "Daisy Bell"],
    ["Daisy Bell - 2024 Remaster", "Daisy Bell"], ["Daisy Bell (feat. Somebody) [Live at Home]", "Daisy Bell"],
    // Part of the title, not a version.
    ["(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction"], ["Don't You (Forget About Me)", "Don't You (Forget About Me)"], ["Alive", "Alive"],
  ]) assert.equal(plainTitle(t!), plain);
  const services = musicServices({ songs: [
    { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 },
    { title: "Take Me Out to the Ball Game (Summer Version)", artist: "Nursery Channel", year: 2021, words: BALL_GAME, texts: 2 },
    { title: "The Ball Game Song", artist: "Kids Again", year: 2022, words: BALL_GAME, texts: 2 },
  ] });
  const tool = songTool(new SongDesk());
  assert.match((await run(tool, services, { words: "take me out with the crowd buy me some peanuts", want: "next" })).answer!, /“Take Me Out to the Ball Game” by The Bleachers\./);
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^I found no other song with those words: they are in “Take Me Out to the Ball Game” by The Bleachers\./);
  // With another song that has the words, it is that one.
  services.songs.push({ title: "Crowd Song", artist: "Sampler", year: 2015, words: "Yeah we are here\nTake me out with the crowd\nBuy me some peanuts\nTurn it up and sing it loud\nAll night long and all day too\nEverybody I ever knew\nHands in the air, feet on the floor\nNobody leaves till they hear some more", texts: 3 });
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^Then it's “Crowd Song” by Sampler\. It goes on: “Turn it up and sing it loud”/);
});

test("several songs of one name with the same line in them: the one most singers sing is meant, told in its own words with its own singer", async () => {
  // Live, 2026-12-23: "take me out to the ballgame" was answered with the next line of a newer song of that name.
  const old = ["A", "B", "C", "D", "E", "F"].map((x, i) => ({ title: "Take Me Out to the Ball Game", artist: `Singer ${x}`, year: 1990 + i, words: BALL_GAME, texts: 2, plays: 90_000 + i, searchable: i === 0 }));
  const newer = { title: "Take Me Out to the Ballgame", artist: "New Star", year: 1985, words: "The truck is on the driveway\nWon't you take me out to the ballgame\nMeet me there at seven\nBring your brother and his glove", texts: 2, plays: 900_000 };
  const desk = new SongDesk(), tool = songTool(desk), services = musicServices({ songs: [newer, ...old] });
  assert.match((await run(tool, services, { words: "take me oout to teh ballgmae", want: "next" })).answer!, /^That's “Take Me Out to the Ball ?[Gg]ame”\. It goes on: “Take me out with the crowd”/);
  // "No" is the other one, and "no" once more is no way back to the first.
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^Then it's “Take Me Out to the Ballgame” by New Star\. It goes on: “Meet me there at seven”/);
  assert.equal((await run(tool, services, { then: "next_line" })).answer, "Next: “Bring your brother and his glove”");
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^I found no other song with those words/);
  // Two songs known about as well: whichever it is, the singer and the words are of one song (live: one's name with the other's next line).
  const road = { title: "The Valley Road", artist: "The Early Birds", year: 1985, words: "They say the valley road\nIs a curious thing\nIt brings the old folks home", texts: 5, plays: 800_000 };
  const lane = { title: "The Valley Road", artist: "Vera Lane", year: 1993, words: "I am ready to learn\nAbout the valley road\nThe sound of the river running\nThe voice that called me home", texts: 9, plays: 810_000 };
  const both = musicServices({ songs: [road, lane] }), two = songTool(new SongDesk());
  assert.match((await run(two, both, { words: "the valley road", want: "next" })).answer!, /^I think that's “The Valley Road” by Vera Lane\. It goes on: “The sound of the river running”/);
  assert.match((await run(two, both, { then: "other_song" })).answer!, /^Then I think it's “The Valley Road” by The Early Birds\. It goes on: “Is a curious thing”/);
  // Asked which song it is, both are told.
  assert.match((await run(songTool(new SongDesk()), both, { words: "the valley road", want: "which" })).answer!, /^I think that's “The Valley Road” by Vera Lane\. The line is “About the valley road”\. The same words are in “The Valley Road” by The Early Birds\.$/);
  // The singer was named: that one's song, however many texts the other has.
  assert.match((await run(songTool(new SongDesk()), both, { words: "the valley road", want: "next", guess: "The Early Birds - The Valley Road" })).answer!, /by The Early Birds\. It goes on: “Is a curious thing”/);
});

test("a song goes on the way most of its singers sing it, not with what one of them says in between", async () => {
  // Live, 2026-12-23: "when the saints go marching in" went on with a spoken greeting to the trombone player.
  const spoken = VALLEY.replace("so low\n", "so low\nHere he comes, brother Tom, with his trombone\n");
  const services = musicServices({ songs: [
    { title: "Down in the Valley", artist: "Big Band Leader", year: 1950, words: spoken, texts: 8, plays: 700_000 },
    ...["A", "B", "C"].map((x, i) => ({ title: "Down in the Valley", artist: `Singer ${x}`, year: 1960 + i, words: VALLEY, texts: 1, plays: 100_000 })),
  ] });
  assert.match((await run(songTool(new SongDesk()), services, { words: "down in the valley the valley so low", want: "next" })).answer!, /^That's “Down in the Valley” by Big Band Leader\. It goes on: “Hang your head over, hear the wind blow”/);
});

test("a song that quotes another one does not get its credit, and the title is spelled the way most have it", async () => {
  // Live, 2026-12-23: a rap song that takes two lines of "Danny Boy" was named as the singer of it, with 19 texts of 20.
  const quoting = "Daisy, Daisy, your answer, do\nI'm half crazy all for the love of you\nThat's what my grandma used to say\nBack when we lived down by the bay\nNow I am grown and on my own\nI count the bricks, I count the stones\nNobody rides with me today\nI pawned the bicycle anyway";
  const services = musicServices({ songs: [
    { title: "Daisy Bell (Daisy, Daisy)", artist: "The Bicycles", year: 1965, words: DAISY, texts: 1, plays: 500_000 },
    { title: "Daisy Bell (Daisy, Daisy)", artist: "Street Crew", year: 1992, words: quoting, texts: 9, plays: 100_000, searchable: false },
  ] });
  assert.match((await run(songTool(new SongDesk()), services, { words: "daisy daisy give me your answer do", want: "next" })).answer!, /^That's “Daisy Bell \(Daisy, Daisy\)” by The Bicycles\. It goes on: “I'm half crazy all for the love of you”/);
  // The same with a title of its own, and a date that the old song's recording does not have: more singers sing the old one.
  const line = "Oh Daisy, give me your answer do\nMy phone is dead, my rent is due\nI walk the city, block by block\nAnd wait for you at two o'clock";
  const others = musicServices({ songs: [
    { title: "Answer Do", artist: "New Star", year: 2016, words: line, texts: 3, plays: 500_000 },
    ...["A", "B", "C", "D"].map((x, i) => ({ title: "Daisy Bell", artist: `Singer ${x}`, year: 2018 + i, words: DAISY, texts: 1, plays: 20_000 })),
  ] });
  assert.match((await run(songTool(new SongDesk()), others, { words: "daisy give me your answer do", want: "next" })).answer!, /“Daisy Bell”.* It goes on: “I'm half crazy all for the love of you”/);
  const spelled = musicServices({ songs: [{ title: "Daisy (Bell)", artist: "Odd Cover", year: 2020, words: DAISY, texts: 1 }, { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 5, searchable: false }] });
  assert.match((await run(songTool(new SongDesk()), spelled, { words: "daisy daisy give me your answer do", want: "which" })).answer!, /^That's “Daisy Bell” by The Bicycles\./);
});

test("a song whose versions have a title of their own: one song, told with the name and the singer it is known by", async () => {
  // Live, 2026-12-23: "im blue da ba dee" was given to a cover band. Its versions are called "I'm Blue (Da Ba Dee)", the song itself
  // "Blue (Da Ba Dee)": under "Blue" the library and the count of plays only have other songs, so nobody seemed to sing it.
  const known = { title: "Daisy (A Bicycle Built for Two)", artist: "The Bicycles", year: 1965, words: DAISY, texts: 9, plays: 900_000 };
  const covers = ["Loud Cover Band", "The Moonlit Trio", "Party Singers", "Anna Bell"].map((artist, i) => ({ title: "My Daisy (A Bicycle Built for Two)", artist, year: 2008 + i, words: `${DAISY}\n${"Ding dong ".repeat(i + 1)}`, texts: i ? 1 : 6, plays: 300_000 - i }));
  const namesakes = Array.from({ length: 24 }, (_, i) => ({ title: "Daisy", artist: `Flower ${"ABCDEFGHIJKLMNOPQRSTUVWX"[i]}`, year: 2000, words: `Petal number ${i} falls down\nAnd nobody is in town`, texts: 1, searchable: false }));
  // The same when a version stands first and with the older date.
  for (const found of [[known, ...covers], [{ ...covers[0]!, year: 1948 }, known, ...covers.slice(1)]]) {
    const services = musicServices({ songs: [...namesakes, ...found] }), stub = services.fetch;
    // Asked for one common word, Deezer's first fifteen are other songs too.
    services.fetch = ((input: string | URL, init?: RequestInit) => (/deezer\.com.*[?&]q=daisy(?:&|$)/i.test(String(input)) ? Promise.resolve(new Response(JSON.stringify({ data: namesakes.slice(0, 15).map((s) => ({ title: s.title, artist: { name: s.artist }, rank: 500_000 })) }))) : stub(input, init))) as typeof fetch;
    const tool = songTool(new SongDesk());
    assert.match((await run(tool, services, { words: "daisy daisy give me your answer do", want: "next" })).answer!, /^That's “Daisy \(A Bicycle Built for Two\)” by The Bicycles\. It goes on: “I'm half crazy all for the love of you”/);
    // "No" does not offer one of its versions as another song.
    assert.match((await run(tool, services, { then: "other_song" })).answer!, /^I found no other song with those words/);
  }
});

test("a next line that is only sounds, or the same words again, is read together with the one after it", async () => {
  const words = "Down in the valley, the valley so low\nOoh-ooh, ooh, yeah\nHang your head over, hear the wind blow\nHear the wind blow, dear, hear the wind blow\nHear the wind blow, dear, hear the wind blow\nHang your head over, hear the wind blow\nLa la la la\nRoses love sunshine, violets love dew\nAngels in heaven know I love you";
  const services = musicServices({ songs: [{ title: "Down in the Valley", artist: "The Hills", year: 1980, words, texts: 4 }] });
  const tool = songTool(new SongDesk());
  assert.match((await run(tool, services, { words: "down in the valley the valley so low", want: "next" })).answer!, /^That's “Down in the Valley” by The Hills\. It goes on: “Ooh-ooh, ooh, yeah\nHang your head over, hear the wind blow”\n/);
  assert.equal((await run(tool, services, { then: "next_line" })).answer, "Next: “Hear the wind blow, dear, hear the wind blow”");
  assert.equal((await run(tool, services, { then: "next_line" })).answer, "Next: “Hear the wind blow, dear, hear the wind blow\nHang your head over, hear the wind blow”");
  // Six lines are the most, whatever they are.
  assert.equal((await run(tool, services, { then: "next_line" })).answer, "Next: “La la la la”");
  assert.match((await run(tool, services, { then: "next_line" })).answer!, /^That's as much of/);
});

test("continue, no and a guess stay on the song of this conversation", async () => {
  const services = musicServices({ songs: [
    { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 },
    { title: "Crowd Song", artist: "Sampler", year: 2015, words: "Yeah we are here\nTake me out with the crowd\nTurn it up and sing it loud", texts: 3 },
  ] });
  const desk = new SongDesk(), tool = songTool(desk);
  assert.match((await run(tool, services, { words: "take me out with the crowd", want: "next" })).answer!, /“Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Buy me some peanuts and Cracker Jack”/);
  const asked = services.asked.length;
  assert.equal((await run(tool, services, { then: "next_line" })).answer, "Next: “I don't care if I never get back”");
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^Then it's “Crowd Song” by Sampler\. It goes on: “Turn it up and sing it loud”/);
  assert.ok(services.asked.slice(asked).every((u) => !u.includes("itunes")), "both were known already: only whose song the other one is was looked up");
  const last = await run(tool, services, { then: "other_song" });
  assert.match(last.answer!, /^I found no other song with those words.*tell me who sings it or one more line\.$/s);
  // Another conversation has no song yet.
  await assert.rejects(async () => run(tool, services, { then: "next_line" }, "s2"), /Give `words`/);
});

test("no more than six lines of a song are quoted in a conversation, whichever way they are asked for", async () => {
  const services = musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }] });
  const tool = songTool(new SongDesk());
  const said: string[] = [(await run(tool, services, { words: "take me out to the ball game", want: "next" })).answer!];
  for (let i = 0; i < 6; i++) said.push((await run(tool, services, { then: "next_line" })).answer!);
  said.push((await run(tool, services, { words: "take me out with the crowd", want: "next" })).answer!);
  assert.equal(said.join("\n").match(/“/g)!.length - said.filter((s) => s.includes("“Take Me Out to the Ball Game”")).length, 6);
  assert.match(said[6]!, /^That's as much of “Take Me Out to the Ball Game” by The Bleachers as I can quote here\.\nAll the words: https:/);
  assert.match(said[7]!, /I can't quote more of it here\.\nAll the words: https:/);
});

test("what counts as quoted is what they got to read, also a line a model knew by itself", async () => {
  const services = musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }] });
  const lines = BALL_GAME.split("\n"), desk = new SongDesk(), tool = songTool(desk), typed = "take me out to the ball game";
  const found = async () => { songCall(desk, "s1", { text: typed, said: [], answered: "" }, Date.now()); return run(tool, services, { words: typed }); }; // each time a new message
  const answered = async (answer: string) => { const since = Date.now(); await found(); songCheck(desk, "s1", { asked: typed, answer, since }, Date.now()); return desk.get("s1", Date.now())!.quoted; };
  assert.equal(await answered(`That's "Take Me Out to the Ball Game", the old waltz.`), 0, "named, and no line of it");
  assert.equal(await answered(`"Take Me Out to the Ball Game"! It goes on: "${lines[1]}".`), 1);
  assert.equal(await answered(`"Take Me Out to the Ball Game"! "${lines[1]} / ${lines[2]} / ${lines[3]} / ${lines[4]}"`), 5);
  assert.match((await found()).answer!, /It goes on: “Take me out with the crowd”/);
  assert.match((await run(tool, services, { then: "next_line" })).answer!, /as much of “Take Me Out to the Ball Game” by The Bleachers as I can quote/);
});

test("a song somebody thinks it is counts only when its text has the words", async () => {
  const services = musicServices({ songs: [
    { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6, searchable: false },
    { title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7, searchable: false },
  ] });
  const tool = songTool(new SongDesk());
  assert.equal((await run(tool, services, { words: "take me out with the crowd" })).failed, true);
  assert.equal((await run(tool, services, { words: "take me out with the crowd", guess: "Harry Dacre Band - Daisy Bell" })).failed, true, "a wrong guess is not believed");
  assert.match((await run(tool, services, { words: "take me out with the crowd", guess: "The Bleachers - Take Me Out to the Ball Game" })).answer!, /It goes on: “Buy me some peanuts and Cracker Jack”/);
});

// Found in review, 2026-12-24 (202-9): what somebody typed may be about their life. A song an answer names is looked up by its name.
test("words that stay here are held against a song that is asked for by its name alone, however the name is put", async () => {
  const RIVER = "Gonna lay down my burden\nDown by the riverside\nDown by the riverside\nDown by the riverside\nAin't gonna study war no more\nAin't gonna study war no more";
  const all = [
    { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 },
    { title: "Down by the Riverside", artist: "The Hills", year: 1918, words: RIVER, texts: 6 },
    { title: "Down", artist: "Sampler", year: 2009, words: "Nothing here is what they said\nAnd nobody is coming down", texts: 5 },
  ];
  const look = async (words: string, guess: string, songs = all) => { const services = musicServices({ songs }); return { services, found: await findSong(words, ctx(services), { guess, here: true, want: "next" }) }; };
  for (const [words, guess, song] of [
    ["take me out with the crowd", "The Bleachers - Take Me Out to the Ball Game", "Take Me Out to the Ball Game | The Bleachers"],
    ["take me out with the crowd", "Take Me Out to the Ball Game – The Bleachers", "Take Me Out to the Ball Game | The Bleachers"],
    ["take me out with the crowd", "Take Me Out to the Ball Game by The Bleachers", "Take Me Out to the Ball Game | The Bleachers"],
    ["take me out with the crowd", "“Take Me Out to the Ball Game”", "Take Me Out to the Ball Game | The Bleachers"],
    ["gonna lay down my burden", "Down by the Riverside", "Down by the Riverside | The Hills"],
    ["gonna lay down my burden", "The Hills - Down by the Riverside", "Down by the Riverside | The Hills"],
  ] as const) {
    const { services, found } = await look(words, guess), [m] = found.matches;
    assert.equal(m && `${m.title} | ${m.artist}`, song, guess);
    assert.equal(found.notBy, undefined, guess);
    assert.ok(services.asked.every((u) => !/burden|crowd/i.test(decodeURIComponent(u))), services.asked.join("\n"));
  }
  // Not in it: that is only said of a text that was read, and once the song has the words but another singer, that is said too.
  assert.deepEqual((await look("my wife left me and took the kids", "The Bleachers - Take Me Out to the Ball Game")).found, { matches: [], without: { title: "Take Me Out to the Ball Game", artist: "The Bleachers", theirs: true } });
  assert.deepEqual((await look("my wife left me and took the kids", "The Hills - Take Me Out to the Ball Game")).found, { matches: [], without: { title: "Take Me Out to the Ball Game", artist: "The Hills", theirs: false } });
  assert.deepEqual((await look("my wife left me and took the kids", "The Hills - Nobody Home")).found, { matches: [] });
  for (const guess of ["The Hills - Take Me Out to the Ball Game", "Take Me Out to the Ball Game by The Hills"]) assert.equal((await look("take me out with the crowd", guess)).found.notBy, "The Hills", guess);
  // A line they misheard, or typed in other letters than the text has: neither the song's nor not the song's.
  assert.deepEqual((await look("nobody cares if i never go home", "The Bleachers - Take Me Out to the Ball Game")).found.matches, []);
  assert.deepEqual((await look("tum hi ho ab tum hi ho", "The Hills - Tum Hi Ho", [{ title: "Tum Hi Ho", artist: "The Hills", year: 2013, words: "तुम ही हो अब तुम ही हो\nज़िन्दगी अब तुम ही हो\nचैन भी मेरा दर्द भी", texts: 4 }])).found, { matches: [] });
  // The library does not answer: an answer that is waiting for it asks once.
  const down = musicServices({ songs: all, down: ["lrclib.net"] });
  const none = await findSong("take me out with the crowd", ctx(down), { guess: "The Bleachers - Take Me Out to the Ball Game", here: true });
  assert.deepEqual([none.matches, none.unchecked?.title, down.asked.length], [[], "Take Me Out to the Ball Game", 1]);
});

test("words that may be private, or that somebody only told, reach no music service through the tool either", async () => {
  const songs = [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }], told = "my wife left me and took the kids", now = Date.now();
  // Words out of his mail (E-93): held against the song a model takes them for.
  const services = musicServices({ songs }), tool = songTool(new SongDesk(), { keepsHere: (words) => /crowd|wife/.test(words) });
  assert.match((await run(tool, services, { words: "take me out with the crowd" })).text, /^Not looked up: these words may be private.*only `guess`/s);
  assert.deepEqual(services.asked, []);
  assert.match((await run(tool, services, { words: "take me out with the crowd", guess: "The Bleachers - Take Me Out to the Ball Game" })).answer!, /It goes on: “Buy me some peanuts and Cracker Jack”/);
  assert.match((await run(tool, services, { words: told, guess: "The Bleachers - Take Me Out to the Ball Game" }, "s2")).text, /^The words they typed are not in “Take Me Out to the Ball Game”\./);
  assert.ok(services.asked.length > 0 && services.asked.every((u) => !/crowd|wife/i.test(u)));
  // "Which song?" after "there's a song for exactly this feeling" (202-11): about that song, and what was told before it is no line.
  for (const text of ["which song?", "finish the lyrics", "next"]) {
    const desk = new SongDesk(), music = musicServices({ songs }), asks = songTool(desk);
    assert.equal(songCall(desk, "s1", { text, said: [told], answered: "I'm so sorry. There's a song for exactly this feeling. Do you want to talk?" }, now), undefined, text);
    const r = await run(asks, music, { words: told, want: "which" });
    assert.deepEqual([r.failed, music.asked], [true, []], text);
    assert.match(r.text, /^Not looked up: with these words they told you something\./);
    assert.match((await run(asks, music, { guess: "Take Me Out to the Ball Game" })).answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\./, "the song it meant can still be looked up");
  }
  // A guess alone is held against the words they asked about.
  const desk = new SongDesk(), music = musicServices({ songs, only: /nothing/ });
  assert.ok(songCall(desk, "s1", { text: "what song goes take me out with the crowd", said: [], answered: "" }, now));
  assert.match((await run(songTool(desk), music, { guess: "The Bleachers - Take Me Out to the Ball Game", want: "next" })).answer!, /It goes on: “Buy me some peanuts and Cracker Jack”/);
});

test("a song that shares only a phrase with the line is said to be a guess, and \"no\" stays one", async () => {
  const s = musicServices({ songs: [{ title: "Down in the Valley", artist: "The Hills", year: 1980, words: VALLEY, texts: 4 }, { title: "Tall Trees", artist: "The Woods", year: 1990, words: "Hear the wind blow, dear, under the sky\nWatch the leaves fall down", texts: 4 }] });
  const tool = songTool(new SongDesk()), words = "hear the wind blow dear in the tall trees";
  assert.match((await run(tool, s, { words, want: "next" })).answer!, /^I think that's “/);
  assert.match((await run(tool, s, { then: "other_song" })).answer!, /^Then I think it's “/);
  // Typos alone do not make it a guess.
  assert.match((await run(songTool(new SongDesk()), s, { words: "donw in teh vallye teh valley so olw", want: "next" })).answer!, /^That's “Down in the Valley”/);
});

test("a search that answers only the letters as they were typed still gets them, after the corrected ones", async () => {
  const s = musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }], only: /^tkae me oout to teh ball gmae$/ });
  const found = await run(songTool(new SongDesk()), s, { words: "tkae me oout to teh ball gmae, take me out wiht the crowd", want: "which" });
  assert.match(found.answer!, /“Take Me Out to the Ball Game” by The Bleachers/);
  const apple = s.asked.filter((u) => u.includes("itunes")).map((u) => new URL(u).searchParams.get("term"));
  assert.match(apple[0]!, /^take me out to the ball game take me out with the crowd$/);
});

test("a line with too many typos for the search is found by its right spelling, and still has to fit what was typed", async () => {
  const services = () => musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }, { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 }], only: /peanuts|answer do/ });
  const words = "biy me sone peamuts and crakcer jakc", desk = new SongDesk();
  const none = await run(songTool(desk), services(), { words, want: "next" });
  assert.equal(none.failed, true);
  assert.match(none.text, /find_song again with `spelled`, the same line with its typos put right/);
  const found = await run(songTool(desk), services(), { words, spelled: "Buy me some peanuts and Cracker Jack", want: "next" });
  assert.match(found.answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “I don't care if I never get back”/);
  // The spelling is only for the search: a song without the words that were typed is not the answer, and the note does not ask for a spelling twice.
  const daisy = musicServices({ songs: [{ title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 }] });
  const other = await run(songTool(new SongDesk()), daisy, { words, spelled: "Daisy, Daisy, give me your answer do", want: "next" });
  assert.equal(other.answer, undefined);
  assert.equal(other.failed, true);
  assert.doesNotMatch(other.text, /`spelled`/);
});

// Live, 2026-12-24: "oh say can you see by the dawns erly light" was told as a rap song with those words in it. The anthem was
// among what the search found, but so far down that it was not read, and under a name the lyrics library does not have.
test("an old song is found behind newer ones that have its words, also when a store adds its first line to the title", async () => {
  const newer = [["Ball Park Nights", "Neon over every seat\nNobody goes home before the last bus\nPaper cups and thunder in our hands"], ["Peanut Money", "Counting coins behind the stand\nMama said to save the green ones\nI spent mine on a radio"], ["Nobody Out", "Running from the third to first\nDust all over these white shoes\nSomebody shouts and I just fly"]]
    .map(([title, rest], i) => ({ title: title!, artist: `Rapper ${"ABC"[i]}`, year: 2015 + i, words: `Take me out to the ball game\n${rest}`, texts: 1, plays: 700_000 }));
  const old = { title: "Take Me Out to the Ball Game", words: BALL_GAME, texts: 1 };
  const listed = { ...old, title: 'Take Me Out to the Ball Game, "Take me out to the ball game ..." (USA)', artist: "National Brass Band", year: 1998, texts: 0 };
  const services = musicServices({ songs: [...newer, listed, ...["A", "B", "C", "D", "E"].map((a, i) => ({ ...old, artist: `Singer ${a}`, year: 1990 + i, searchable: false }))] });
  assert.match((await run(songTool(new SongDesk()), services, { words: "take me out to the ball game", want: "next" })).answer!, /^That's “Take Me Out to the Ball Game”\. It goes on: “Take me out with the crowd”/);
  assert.equal(plainTitle(listed.title), "Take Me Out to the Ball Game");
  assert.equal(plainTitle('Say "Hello" to Her'), 'Say "Hello" to Her', "a quote in the middle belongs to the title");
});

// "Oh say can you see" alone is also the name of a song that was never released; both of the search's first answers were that one.
test("a song hardly anybody plays is only likely: a well-known one with the same words is asked for, and checked", async () => {
  // Live, 2026-12-24: a mix of two famous songs that some people play (335,545) was told for "look if you had one shot".
  const rare = { title: "Out to the Ball Game", artist: "Basement Tapes", year: 2012, words: "Take me out to the ball game\nI will wait here in the car\nTurn the radio way down low", texts: 2, plays: 336_000 };
  const services = musicServices({ songs: [rare, { title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6, searchable: false }] });
  const words = "take me out to the ball game", tool = songTool(new SongDesk());
  const first = await run(tool, services, { words, want: "next" });
  assert.equal(first.unsure, true);
  assert.match(first.answer!, /^I think that's “Out to the Ball Game” by Basement Tapes\. It goes on: “I will wait here in the car”/);
  assert.match(first.text, /call find_song once more with the same `words` and that song as `guess`/i);
  const better = await run(tool, services, { words, guess: "The Bleachers - Take Me Out to the Ball Game", want: "next" });
  assert.equal(better.unsure, undefined);
  assert.match(better.answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\. It goes on: “Take me out with the crowd”/);
  // An idea that does not have the words changes nothing, and it is not asked for a second one.
  const wrong = await run(songTool(new SongDesk()), services, { words, guess: "The Bicycles - Daisy Bell", want: "next" });
  assert.match(wrong.answer!, /“Out to the Ball Game” by Basement Tapes/);
  assert.equal(wrong.unsure, undefined);
  // Played a lot, or sung by many: that is the song they mean.
  for (const known of [[{ ...rare, plays: 600_000 }], ["A", "B", "C", "D", "E"].map((a) => ({ ...rare, artist: `Singer ${a}`, texts: 1 }))]) {
    const sure = await run(songTool(new SongDesk()), musicServices({ songs: known }), { words, want: "next" });
    assert.equal(sure.unsure, undefined);
    assert.match(sure.answer!, /^That's “Out to the Ball Game”/);
  }
});

test("a title with its singer, and a title with a slip in it", async () => {
  const services = musicServices({ songs: [{ title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7 }] });
  for (const words of ["daisy bell by harry dacre band", "daisy bell", "daysy bell"]) {
    const r = await run(songTool(new SongDesk()), services, { words, want: "lyrics" });
    assert.match(r.answer!, /^That's “Daisy Bell” by Harry Dacre Band\. It opens with “Daisy, Daisy, give me your answer, do”\.\nAll the words: https:/, words);
    assert.ok(!r.answer!.includes("bicycle"), "not the whole song");
  }
});

test("a song asked for by its title is opened at its first line, also when the title is words of the song", async () => {
  // Live, 2026-12-23: a card "with a line from daisy bell". The title was found in the middle of the text, the tool went on from
  // there, and the model that did not see the line everybody knows made one up.
  const hills = (texts: number, searchable = true) => ({ title: "Down in the Valley", artist: searchable ? "Cover Machine" : "The Hills", year: searchable ? 2020 : 1980, words: `Birds in the morning, sing to me now\n${VALLEY}`, texts, searchable });
  const services = musicServices({ songs: [hills(1), hills(7, false)] });
  for (const input of [{ words: "down in the valley" }, { words: "Down in the Valley", guess: "The Hills - Down in the Valley" }]) {
    const r = await run(songTool(new SongDesk()), services, { ...input, want: "lyrics" });
    assert.match(r.answer!, /^That's “Down in the Valley” by The Hills\. It opens with “Birds in the morning, sing to me now”\.\nAll the words: https:/);
    // A model that needs a line for a card is given the one that comes back in the song as well.
    assert.match(r.text, /The line that comes back most: “Hang your head over, hear the wind blow”/);
    assert.doesNotMatch(r.answer!, /Hang your head/);
  }
  // The rest of a line that is also the title is still the rest of that line.
  assert.match((await run(songTool(new SongDesk()), services, { words: "down in the valley", want: "next" })).answer!, /It goes on: “the valley so low\nHang your head over, hear the wind blow”/);
  // An opening line that only says the title again says nothing: the one after it comes with it.
  const ball = musicServices({ songs: [{ title: "Take Me Out to the Ball Game", artist: "The Bleachers", year: 1908, words: BALL_GAME, texts: 6 }] });
  assert.match((await run(songTool(new SongDesk()), ball, { words: "take me out to the ballgame", want: "lyrics" })).answer!, /^That's “Take Me Out to the Ball Game” by The Bleachers\. It opens with “Take me out to the ball game\nTake me out with the crowd”\./);
});

// Live, 2026-12-24: "lyrics to stand by me" went on after the first "stand by me" of the song: "by" was taken for "by whom".
test("a title with \"by\" in it is a title, and one that is said twice is told once", async () => {
  const DAY = "Strength I find to meet my trials here\nDay by day, and with each passing moment\nTrusting in my Father's wise bestowment\nI've no cause for worry or for fear";
  const services = musicServices({ songs: [{ title: "Day by Day (Day By Day)", artist: "The Rowers", year: 1959, words: DAY, texts: 6 }] });
  const ask = async (words: string) => (await run(songTool(new SongDesk()), services, { words, want: "lyrics" })).answer!;
  for (const words of ["day by day", "day by day by the rowers", "day by day the rowers"]) assert.match(await ask(words), /^That's “Day by Day” by The Rowers\. It opens with “Strength I find to meet my trials here”/, words);
  assert.ok(services.asked.every((u) => !/artist_name=day/i.test(u)), "a day sings nothing");
});

test("a title of one short word finds the song of that name, never a song that only has the word in it", async () => {
  const greeting = { title: "Good Morning", artist: "The Early Birds", year: 1970, words: "Hello, hello, the sun is up\nHello to everyone", texts: 5 };
  const hello = { title: "Hello", artist: "The Neighbours", year: 1980, words: "I waved across the garden wall\nAnd you waved back to me", texts: 5 };
  const services = musicServices({ songs: [greeting, hello] });
  for (const want of ["lyrics", "next"] as const) assert.match((await run(songTool(new SongDesk()), services, { words: "hello", want })).answer!, /^That's “Hello” by The Neighbours\. It opens with “I waved across the garden wall”\./);
  assert.equal((await run(songTool(new SongDesk()), services, { words: "hello", want: "which" })).answer, "That's “Hello” by The Neighbours.");
  assert.equal((await run(songTool(new SongDesk()), musicServices({ songs: [greeting] }), { words: "hello", want: "lyrics" })).failed, true);
});

test("a title that is also a singer's name: the song of that name is found, not one by that singer", async () => {
  // Live, 2026-12-23: "lyrics to danny boy" gave a song by a singer called Danny Boy.
  const services = musicServices({ songs: [
    ...["Come Home", "One More Mile", "Red Shoes"].map((title, i) => ({ title, artist: "Daisy Bell", year: 2010 + i, words: `It is ${title.toLowerCase()} for me\nSigned with love, your daisy bell\nAnd nothing more to tell`, texts: 2 })),
    { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 5, searchable: false },
  ] });
  assert.match((await run(songTool(new SongDesk()), services, { words: "daisy bell", want: "lyrics" })).answer!, /^That's “Daisy Bell” by The Bicycles\. It opens with “Daisy, Daisy, give me your answer, do”/);
  // Without a song of that name, one with the words in it is still better than nothing.
  assert.match((await run(songTool(new SongDesk()), musicServices({ songs: services.songs.slice(0, 3) }), { words: "daisy bell", want: "lyrics" })).answer!, /“(?:Come Home|One More Mile|Red Shoes)” by Daisy Bell/);
});

test("\"no\" to a title: another song of that name, never the same one by somebody else", async () => {
  const bicycles = { title: "Daisy Bell", artist: "The Bicycles", year: 1965, words: DAISY, texts: 6 };
  const cover = { title: "Daisy Bell", artist: "Cover Machine", year: 2019, words: DAISY, texts: 1 };
  const other = { title: "Daisy Bell", artist: "Somebody Else", year: 2020, words: "Ring the bell for Daisy\nShe is out tonight\nWho will let her in", texts: 2 };
  const tool = songTool(new SongDesk()), services = musicServices({ songs: [bicycles, cover, other] });
  assert.match((await run(tool, services, { words: "daisy bell", want: "lyrics" })).answer!, /^That's “Daisy Bell” by The Bicycles\./);
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^Then it's “Daisy Bell” by Somebody Else\. It opens with “Ring the bell for Daisy”\./);
  assert.match((await run(tool, services, { then: "other_song" })).answer!, /^I found no other song called “Daisy Bell”\. If you mean another one, tell me who sings it or a line from it\.$/);
});

test("a service that refuses: the others answer, and when none does it is an error, never an invention", async () => {
  const songs = [{ title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7 }];
  const words = "daisy daisy give me your answer do";
  assert.match((await run(songTool(new SongDesk()), musicServices({ songs, down: ["itunes.apple.com"] }), { words })).answer!, /“Daisy Bell”/);
  assert.match((await run(songTool(new SongDesk()), musicServices({ songs, down: ["api.deezer.com"] }), { words })).answer!, /“Daisy Bell”/);
  await assert.rejects(async () => run(songTool(new SongDesk()), musicServices({ songs, down: ["itunes.apple.com", "api.deezer.com"] }), { words }), /HTTP 403 from itunes\.apple\.com/);
  // The words could not be checked: said so, and no line is quoted.
  const unchecked = await run(songTool(new SongDesk()), musicServices({ songs, down: ["lrclib.net"] }), { words });
  assert.match(unchecked.answer!, /^It might be “Daisy Bell” by Harry Dacre Band, but I couldn't read its words just now to check\.\n/);
  assert.ok(!/It goes on/.test(unchecked.answer!));
});

test("the registry passes the finished reply on, and never one of a failed call", async () => {
  const services = musicServices({ songs: [{ title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7 }] });
  const registry = createToolRegistry([songTool(new SongDesk())]);
  const ok = await registry.execute({ id: "1", name: "find_song", input: { words: "daisy daisy give me your answer do", want: "which" } }, ctx(services));
  assert.match(ok.answer!, /^That's “Daisy Bell”/);
  assert.equal(ok.unsure, undefined);
  const rare = await registry.execute({ id: "3", name: "find_song", input: { words: "daisy daisy give me your answer do" } }, ctx(musicServices({ songs: [{ ...services.songs[0]!, plays: 900 }] })));
  assert.equal(rare.unsure, true);
  const none = await registry.execute({ id: "2", name: "find_song", input: { words: "nobody ever sang these words anywhere" } }, ctx(services));
  assert.equal(none.isError, true);
  assert.equal(none.answer, undefined);
});

test("which call a message makes: a line, a follow-up only while the song is the subject, nothing otherwise", async () => {
  const services = musicServices({ songs: [{ title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7 }] });
  const desk = new SongDesk(), tool = songTool(desk);
  const call = (text: string, said: string[] = [], answered = "") => songCall(desk, "s1", { text, said, answered }, Date.now());
  assert.deepEqual(call("fiunish teh lyrics", ["daisy daisy give me yuor answer"]), { name: "find_song", input: { want: "next", words: "daisy daisy give me yuor answer" }, otherwise: NO_SONG });
  assert.equal(call("continue"), undefined, "no song yet");
  const answer = (await run(tool, services, { words: "daisy daisy give me your answer do" })).answer!;
  assert.deepEqual(call("continue", [], answer)?.input, { then: "next_line" });
  assert.deepEqual(call("no", [], answer)?.input, { then: "other_song" });
  const next = (await run(tool, services, { then: "next_line" })).answer!;
  assert.deepEqual(call("contineu", [], next)?.input, { then: "next_line" }, "also after a line that does not repeat the title");
  assert.equal(call("no", [], "It is 21 degrees in Haifa. Want the forecast?"), undefined, "a no to something else");
  assert.equal(call("what's the weather"), undefined);
});

test("a spoken reply can leave the link out", () => {
  const answer = "That's “Daisy Bell”. It goes on: “I'm half crazy”\nAll the words: https://genius.com/search?q=Daisy%20Bell";
  assert.equal(withoutLink(answer), "That's “Daisy Bell”. It goes on: “I'm half crazy”");
  assert.equal(linkIn(answer), "All the words: https://genius.com/search?q=Daisy%20Bell");
  assert.equal(linkIn("Next: “x”"), "");
});
