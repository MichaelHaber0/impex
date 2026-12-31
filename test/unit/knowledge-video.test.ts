// ADR-0510 (E-2829..E-2831): learning from a video. Mocked: YouTube's page and captions are texts made here in the shape the
// real ones have; nothing touches the network. The real site is tried from the owner's PC only (it refuses servers).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chapters, clock, objectAfter, parseCaptions, parseWatchPage, parseOpenVideoPage, parseVtt, passages, videoLearning, youtubeId } from "../../src/knowledge/video.ts";
import { VIDEO_WORDS, knowledgeTools } from "../../src/knowledge/tools.ts";
import { createKnowledgeStore } from "../../src/knowledge/store.ts";
import { Ledger } from "../../src/research/ledger.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";

const T0 = Date.parse("2026-12-31T12:00:00Z");
const ID = "aBcDeFgH123";
const player = (o: { tracks?: unknown[]; status?: string } = {}) => ({
  playabilityStatus: { status: o.status ?? "OK", ...(o.status ? { reason: "Sign in to confirm you're not a bot" } : {}) },
  videoDetails: { videoId: ID, title: "Git rebase explained {for beginners}", lengthSeconds: "754", author: 'Dev "Tips" Daily', shortDescription: "Learn interactive rebase.\n\n0:00 Intro\n1:10 What rebase does\n4:30 Interactive rebase\n9:05 Fixing conflicts\n\nSubscribe!" },
  microformat: { playerMicroformatRenderer: { publishDate: "2026-03-14T08:00:00-07:00" } },
  ...(o.tracks ? { captions: { playerCaptionsTracklistRenderer: { captionTracks: o.tracks } } } : {}),
});
const page = (p: unknown) => `<html><head><title>x</title></head><body><script>var ytInitialPlayerResponse = ${JSON.stringify(p)};var meta = {"a":1};</script></body></html>`;
const TRACKS = [
  { baseUrl: `https://www.youtube.com/api/timedtext?v=${ID}&lang=en&kind=asr`, languageCode: "en", kind: "asr" },
  { baseUrl: `https://www.youtube.com/api/timedtext?v=${ID}&lang=en`, languageCode: "en" },
  { baseUrl: "https://evil.example/timedtext?v=1", languageCode: "en" },
];
const CAPTIONS = JSON.stringify({ events: [
  { tStartMs: 0, segs: [{ utf8: "welcome back today we look at git rebase" }] },
  { tStartMs: 4000, segs: [{ utf8: "welcome back today we look at git rebase" }] },
  { tStartMs: 70000, segs: [{ utf8: "rebase replays your commits " }, { utf8: "on top of another branch" }] },
  { tStartMs: 270000, segs: [{ utf8: "run git rebase -i HEAD~3 to edit the last three commits" }] },
  { tStartMs: 275000, segs: [{ utf8: "\n" }] },
  { tStartMs: 545000, segs: [{ utf8: "when a conflict stops it fix the file then git add and git rebase --continue" }] },
] });
type Reply = { status?: number; body?: string; location?: string };
function web(routes: (url: URL) => Reply | undefined) {
  const asked: string[] = [];
  const fetch = (async (input: URL | string) => {
    const url = new URL(String(input)); asked.push(url.href);
    const r = routes(url) ?? { status: 404, body: "" };
    return new Response(r.location ? null : r.body ?? "", { status: r.status ?? 200, headers: r.location ? { location: r.location } : {} });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}
const ctx = (fetch: typeof globalThis.fetch, sessionId = "s1"): ToolContext => ({ signal: new AbortController().signal, now: () => T0, fetch, sessionId });
const text = (o: unknown) => (typeof o === "string" ? o : (o as { text: string }).text);

test("E-2829: a video's address, page, captions and sections are read by rule", () => {
  for (const u of [`https://www.youtube.com/watch?v=${ID}&t=30s`, `https://youtu.be/${ID}?si=x`, `https://m.youtube.com/shorts/${ID}`, `https://www.youtube.com/embed/${ID}`]) assert.equal(youtubeId(u), ID, u);
  for (const u of ["https://vimeo.com/123", "https://www.youtube.com/watch?v=short", "https://youtube.com.evil.example/watch?v=aBcDeFgH123", "not an address"]) assert.equal(youtubeId(u), undefined, u);
  assert.deepEqual(objectAfter('x = {"a":"}{\\"","b":{"c":[1,{"d":2}]}}; y = {}', "x ="), { a: '}{"', b: { c: [1, { d: 2 }] } });
  const p = parseWatchPage(page(player({ tracks: TRACKS })));
  assert.equal(p.title, "Git rebase explained {for beginners}");
  assert.equal(p.creator, 'Dev "Tips" Daily');
  assert.equal(p.published, "2026-03-14");
  assert.equal(p.seconds, 754);
  assert.equal(p.tracks.length, 2, "a caption address that is not YouTube's is dropped");
  assert.deepEqual(chapters(p.description).map((c) => `${clock(c.at)} ${c.text}`), ["0:00 Intro", "1:10 What rebase does", "4:30 Interactive rebase", "9:05 Fixing conflicts"]);
  assert.deepEqual(chapters("Call 12:30 tomorrow"), []);
  const lines = parseCaptions(CAPTIONS);
  assert.equal(lines.length, 4, "a repeated line and an empty one are dropped");
  assert.equal(passages(lines).split("\n")[2], "[4:30] run git rebase -i HEAD~3 to edit the last three commits");
  assert.deepEqual(parseCaptions("<html>sorry</html>"), []);
  assert.equal(clock(3725), "1:02:05");
  assert.match("learn git rebase from a youtube tutorial", VIDEO_WORDS);
  assert.match("watch this video and tell me the steps", VIDEO_WORDS);
  assert.doesNotMatch("make a video of my holiday photos", VIDEO_WORDS);
  for (const said of ["https://youtu.be/dQw4w9WgXcQ what does he do at 2:10?", "sum up https://www.youtube.com/watch?v=dQw4w9WgXcQ", "watch a youtube video about sourdough and tell me the steps", "what does this YouTube video say about rebase?"]) assert.match(said, VIDEO_WORDS);
  // His own channels, playlists and sign-in have their own tools: these notes would only make the first request too long for the small free models.
  for (const said of ["Which channels am I subscribed to on YouTube?", "connect my YouTube", "add it to my YouTube playlist Cooking", "open YouTube"]) assert.doesNotMatch(said, VIDEO_WORDS);
});

test("E-2829: with captions the transcript is read, its maker's captions first, and the answer says nothing of the picture was seen", async () => {
  const v = videoLearning({ now: () => T0 });
  const w = web((u) => u.pathname === "/watch" ? { body: page(player({ tracks: TRACKS })) } : u.pathname === "/api/timedtext" && !u.searchParams.has("kind") && u.searchParams.get("fmt") === "json3" ? { body: CAPTIONS } : undefined);
  const out = text(await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(w.fetch)));
  assert.match(out, /^Video v1: "Git rebase explained \{for beginners\}" by Dev "Tips" Daily, published 2026-03-14, 12:34 long\. https:\/\/www\.youtube\.com\/watch\?v=aBcDeFgH123/);
  assert.match(out, /Taken in: TRANSCRIPT ONLY, captions its maker wrote \(en\)\. Nothing of the picture was seen/);
  assert.match(out, /Sections its maker lists: 0:00 Intro; 1:10 What rebase does/);
  assert.match(out, /\[4:30\] run git rebase -i HEAD~3/);
  assert.match(out, /knowledge_keep \(sources: \["v1"\]\)/);
  assert.equal(v.tool.untrustedOutput, true);
  assert.equal(v.tool.risk, "read_only");
  assert.equal(v.sourcesFor("s1").get("v1")!.how, "video-transcript");
  assert.ok(w.asked.every((a) => new URL(a).hostname === "www.youtube.com"), w.asked.join(" "));
  const part = text(await v.tool.run({ url: `https://youtu.be/${ID}`, find: "conflict" }, ctx(w.fetch)));
  assert.match(part, /the parts with "conflict"/);
  assert.match(part, /git rebase --continue/);
  assert.equal(v.sourcesFor("s1").size, 1, "the same video is one source");
  // Only captions a program made: said so.
  const auto = web((u) => u.pathname === "/watch" ? { body: page(player({ tracks: TRACKS.slice(0, 1) })) } : u.pathname === "/api/timedtext" ? { body: CAPTIONS } : undefined);
  assert.match(text(await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(auto.fetch, "s2"))), /captions a program made from the sound \(en\): names, commands and numbers may be misheard/);
});

test("E-2830: a video whose words could not be read is metadata only, says it was NOT watched, and cannot be a source of knowledge", async () => {
  const v = videoLearning({ now: () => T0 });
  const card = JSON.stringify({ title: "Git rebase explained", author_name: "Dev Tips Daily" });
  // A server: the page redirects to the "are you a person" wall; the small public card still answers.
  const blocked = web((u) => u.pathname === "/watch" ? { status: 302, location: "https://www.google.com/sorry/index?continue=x" } : u.hostname === "www.google.com" ? { status: 429, body: "sorry" } : u.pathname === "/oembed" ? { body: card } : undefined);
  const out = text(await v.tool.run({ url: `https://www.youtube.com/watch?v=${ID}` }, ctx(blocked.fetch)));
  assert.match(out, /^Video v1: "Git rebase explained" by Dev Tips Daily\. https/);
  assert.match(out, /Taken in: TITLE AND DESCRIPTION ONLY \(YouTube did not hand the page to this computer.*It was NOT watched and its words were not read/);
  assert.doesNotMatch(out, /Transcript,/);
  // The page came, the captions did not (YouTube asks for proof of a browser), or there are none.
  const empty = web((u) => u.pathname === "/watch" ? { body: page(player({ tracks: TRACKS })) } : u.pathname === "/api/timedtext" ? { body: "" } : undefined);
  assert.match(text(await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(empty.fetch, "s2"))), /TITLE AND DESCRIPTION ONLY \(it has captions, but YouTube gives their text only to its own player\)/);
  const none = web((u) => u.pathname === "/watch" ? { body: page(player()) } : undefined);
  assert.match(text(await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(none.fetch, "s3"))), /TITLE AND DESCRIPTION ONLY \(it has no captions\)/);
  // Nothing at all.
  const gone = web(() => ({ status: 404, body: "" }));
  const nothing = await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(gone.fetch, "s4")) as { text: string; failed?: boolean };
  assert.match(nothing.text, /^Unavailable: nothing of .* could be read.*Nothing was learned from it; do not describe it/);
  assert.equal(nothing.failed, true);
  assert.equal((await v.tool.run({ url: "https://vimeo.com/123" }, ctx(gone.fetch)) as { failed?: boolean }).failed, true);

  // knowledge_keep: the title alone teaches nothing; the transcript does, and the note says how it was taken in.
  const store = createKnowledgeStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-know-")), "knowledge.json"), () => T0);
  const ledger = new Ledger(() => T0);
  const keep = knowledgeTools({ store, ledgerFor: () => ledger, otherSources: v.sourcesFor, now: () => T0 }).find((t) => t.name === "knowledge_keep") as Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const note = { title: "Interactive rebase of the last commits", subject: "Git", category: "skill" as const, explanation: "Rebase replays commits on top of another branch; the interactive form lets you edit, reorder or squash the last commits before they are shared.", instructions: "1. git rebase -i HEAD~3 opens the last three commits. 2. On a conflict fix the file, git add it, then git rebase --continue." };
  await assert.rejects(() => Promise.resolve(keep.run({ ...note, sources: ["v1"] }, ctx(gone.fetch, "s1"))), /only a video's title and description were seen.*nothing was learned from it yet/);
  await assert.rejects(() => Promise.resolve(keep.run({ ...note, sources: ["v9"] }, ctx(gone.fetch, "s1"))), /there is no video v9/);
  const good = web((u) => u.pathname === "/watch" ? { body: page(player({ tracks: TRACKS })) } : u.pathname === "/api/timedtext" ? { body: CAPTIONS } : undefined);
  await v.tool.run({ url: `https://youtu.be/${ID}` }, ctx(good.fetch, "s5"));
  const kept = text(await keep.run({ ...note, sources: ["v1"] }, ctx(good.fetch, "s5")));
  assert.match(kept, /^Kept: .*Standing: UNVERIFIED .*one ordinary source/, "a video's word alone establishes nothing");
  const shown = store.show(store.find("git interactive rebase"));
  assert.match(shown, /Sources: youtube\.com \(video, its transcript only \(nothing of the picture\), 2026-12-31\)/);
  // A file that was looked at and heard is filed as watched, with its limit.
  assert.equal(v.watched("s6", "lesson.mp4", "Seen at single moments: a terminal. Said in it: run git rebase -i HEAD~3 to edit the last three commits, fix the file then git add and git rebase --continue on a conflict, another branch."), "v1");
  await keep.run({ ...note, title: "Rebase conflicts", sources: ["v1"], explanation: "On a conflict during a rebase the file is fixed by hand, staged with git add, and the rebase goes on with the continue flag until every commit is replayed." }, ctx(good.fetch, "s6"));
  assert.match(store.show(store.find("rebase conflicts")), /video, watched in single moments and heard/);
});

test("E-2842: a lecture page that publishes its captions is read as a transcript with times; one that publishes its transcript, without; neither is 'watched'", async () => {
  const VTT = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\n<v Ana>A loop repeats a block of code &amp; stops when its test is false.\n\n2\n00:01:10.500 --> 00:01:14.000\nA loop repeats a block of code &amp; stops when its test is false.\n\n00:01:15,000 --> 00:01:20,000\nUse range(5) to count\nfrom zero to four.\n\nNOTE made by hand\n\n01:02:03.000 --> 01:02:06.000\nIndentation marks what belongs to the loop, so every line of the body is moved in by the same amount.\n";
  const lines = parseVtt(VTT);
  assert.deepEqual(lines.map((l) => l.at), [1, 75, 3723], "a repeated line is dropped, hours are read, a comma works as in SubRip");
  assert.equal(lines[0]!.text, "A loop repeats a block of code & stops when its test is false.");
  const LECTURE = `<html><head><title>Lecture 2: Loops | Open Course</title><meta property="og:description" content="Branching and iteration in Python."></head><body><video controls><source src="/v/l2.mp4"><track kind="chapters" src="/v/l2.chapters.vtt"><track kind="captions" src="/courses/py/l2_es.vtt" srclang="es"><track kind="captions" src="/courses/py/l2.vtt" srclang="en" label="English" default></video></body></html>`;
  const p = parseOpenVideoPage(LECTURE);
  assert.equal(p.title, "Lecture 2: Loops | Open Course");
  assert.deepEqual(p.tracks, [{ src: "/courses/py/l2_es.vtt", language: "es" }, { src: "/courses/py/l2.vtt", language: "en" }], "a chapters track is not captions");
  const v = videoLearning({ now: () => T0 });
  const w = web((u) => u.hostname !== "course.example" ? undefined : u.pathname === "/lectures/2" ? { body: LECTURE } : u.pathname === "/courses/py/l2.vtt" ? { body: VTT } : undefined);
  const out = text(await v.tool.run({ url: "https://course.example/lectures/2" }, ctx(w.fetch)));
  assert.match(out, /^Video v1: "Lecture 2: Loops \| Open Course"\. https:\/\/course\.example\/lectures\/2/);
  assert.match(out, /Taken in: TRANSCRIPT ONLY, the captions the page publishes \(en\)\. Nothing of the picture was seen/);
  assert.match(out, /\[1:15\] Use range\(5\) to count from zero to four\./);
  assert.equal(v.sourcesFor("s1").get("v1")!.how, "video-transcript");
  assert.deepEqual(w.asked.map((x) => new URL(x).pathname), ["/lectures/2", "/courses/py/l2.vtt"], "the page and its English captions, nothing else");
  // A talk whose publisher wrote the transcript into the page's data (schema.org VideoObject).
  const said = "So in college I had to write a lot of papers. ".repeat(12);
  const TALK = `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, { "@type": "VideoObject", name: "Inside the mind", description: "A talk about putting things off.", uploadDate: "2016-04-06T15:00:00Z", duration: "PT14M3S", author: [{ "@type": "Person", name: "Tim U." }], transcript: said }] })}</script></head><body></body></html>`;
  const t = web((u) => u.pathname === "/talks/mind" ? { body: TALK } : undefined);
  const talk = text(await v.tool.run({ url: "https://talks.example/talks/mind", find: "papers" }, ctx(t.fetch, "s2")));
  assert.match(talk, /^Video v1: "Inside the mind" by Tim U\., published 2016-04-06, 14:03 long\./);
  assert.match(talk, /TRANSCRIPT ONLY, the transcript its publisher wrote into the page \(no times\)/);
  assert.match(talk, /write a lot of papers/);
  // A video page that publishes no words: title only, said so, not a source of knowledge.
  const bare = web((u) => u.pathname === "/clip" ? { body: `<html><head><title>Clip</title></head><body><video src="/c.mp4"></video></body></html>` } : u.pathname === "/post" ? { body: "<html><head><title>An article</title></head><body><p>words</p></body></html>" } : undefined);
  const clip = text(await v.tool.run({ url: "https://site.example/clip" }, ctx(bare.fetch, "s3")));
  assert.match(clip, /TITLE AND DESCRIPTION ONLY \(the page publishes no captions and no transcript\)\. It was NOT watched/);
  assert.equal(v.sourcesFor("s3").get("v1")!.how, "video-metadata");
  // A caption address that is not a web address is never asked for: title only.
  const odd = web((u) => u.pathname === "/odd" ? { body: `<html><head><title>Odd</title></head><body><video><track kind="captions" src="file:///etc/passwd" srclang="en"></video></body></html>` } : undefined);
  assert.match(text(await v.tool.run({ url: "https://site.example/odd" }, ctx(odd.fetch, "s6"))), /TITLE AND DESCRIPTION ONLY/);
  assert.deepEqual(odd.asked.map((x) => new URL(x).pathname), ["/odd"]);
  // An article is not a video; a page that does not come is unavailable.
  const post = await v.tool.run({ url: "https://site.example/post" }, ctx(bare.fetch, "s4"));
  assert.match(text(post), /No video was found/);
  assert.match(text(await v.tool.run({ url: "https://site.example/gone" }, ctx(bare.fetch, "s5"))), /^Unavailable: .*Nothing was learned from it/);
  assert.equal(v.sourcesFor("s4").size + v.sourcesFor("s5").size, 0);
  assert.match("learn from this lecture https://ocw.mit.edu/courses/x/resources/lecture-1/", VIDEO_WORDS);
  assert.match("what does https://www.ted.com/talks/some_talk say", VIDEO_WORDS);
});
