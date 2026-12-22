// find_song (ADR-0378) against stand-ins for its three services. Every song text here is in the public domain; the singers are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkIn, NO_SONG, songCall, SongDesk, songTool, withoutLink } from "../../src/tools/builtin/song.ts";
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
  assert.equal(services.asked.length, asked, "both were known already");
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

test("a title with its singer, and a title with a slip in it", async () => {
  const services = musicServices({ songs: [{ title: "Daisy Bell", artist: "Harry Dacre Band", year: 1999, words: DAISY, texts: 7 }] });
  for (const words of ["daisy bell by harry dacre band", "daisy bell", "daysy bell"]) {
    const r = await run(songTool(new SongDesk()), services, { words, want: "lyrics" });
    assert.match(r.answer!, /^That's “Daisy Bell” by Harry Dacre Band\. It opens with “Daisy, Daisy, give me your answer, do”\.\nAll the words: https:/, words);
    assert.ok(!r.answer!.includes("bicycle"), "not the whole song");
  }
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
