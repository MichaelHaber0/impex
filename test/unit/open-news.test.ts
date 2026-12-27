// The news without a search engine (E-1854): top stories and the week's events from Wikipedia's pages, a topic also from Hacker News.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsOf, NEWS_CREDIT, NewsDesk, newsText, topStories } from "../../src/tools/builtin/open-news.ts";

const signal = new AbortController().signal, NOW = Date.parse("2026-12-24T15:00:00Z");
const li = (text: string, ...links: [string, string][]) => `<li>${text} ${links.map(([name, url]) => `<a rel="mw:ExtLink nofollow" href="${url}" class="external text">(${name})</a>`).join(" ")}</li>`;
const day = (date: string, body: string) => `<div role="region" class="current-events-main vevent"><div class="current-events-heading"><span class="summary">x<span class="bday dtstart published updated itvstart">${date}</span></span>
<ul class="current-events-navbar editlink noprint"><li><a href="https://en.wikipedia.org/w/index.php?action=edit&amp;title=x" class="external text">edit</a></li></ul></div><div class="current-events-content description">${body}</div></div>`;
const WEEK = `<html><style>.current-events-main{x}</style>${day("2026-12-24", `<p><b>Law and crime</b></p><ul><li><a href="https://en.wikipedia.org/wiki/T">The Test trial</a><ul>${li('A court in <a href="https://en.wikipedia.org/wiki/L">Lisbon</a> sentences &quot;Ann&quot; &amp; two others.', ["Example Times", "https://news.example.com/a?x=1&amp;y=2"], ["Other", "https://other.example/b"])}</ul></li>${li("A mayor resigns.", ["M", "https://m.example/1"])}</ul>`)}
${day("2026-12-23", `<p><b>Armed conflicts and attacks</b></p><ul>${Array.from({ length: 20 }, (_, i) => li(`Attack number ${i}.`, ["W", `https://w.example/${i}`])).join("")}</ul><p><b>Business and economy</b></p><ul>${li("Acme and Israeli maker Bolt merge.", ["Money", "https://money.example/acme"])}</ul><p><b>Sports</b></p><ul>${li("Team Ada wins the cup.", ["S", "https://s.example/cup"])}</ul>`)}
${day("2026-12-19", `<p><b>Disasters and accidents</b></p><ul>${li("An earthquake shakes Testland.", ["Q", "https://q.example/quake"])}</ul>`)}</html>`;
const TOP = `<div class="mw-parser-output"><style>.a ul{b}</style><div role="figure">Pictured</div><ul id="mwBA"><li><!--Dec 22-->The actor <b><a href="https://en.wikipedia.org/wiki/Ada_Example" title="x">Ada Example</a></b> <i>(pictured)</i> dies at the age&nbsp;of 96.</li>
<li><!--Dec 17--><b><a href="https://en.wikipedia.org/wiki/Mine">A mine explosion</a></b> in Testland leaves 50 dead.</li></ul><div class="itn-footer"><b>Ongoing</b><ul><li><a href="https://en.wikipedia.org/wiki/W">A war</a></li></ul></div></div>`;
const HITS = { hits: [{ title: "Acme opens a new lab", url: "https://tech.example/lab", created_at: "2026-12-22T10:00:00Z", points: 90 }, { title: "Acmeology for beginners", url: "https://tech.example/no", created_at: "2026-12-22T10:00:00Z", points: 50 }, { title: "Ask: is Acme any good?", url: null, created_at: "2026-12-21T10:00:00Z", points: 12, objectID: "77" }] };

function world(over: (url: string) => Response | undefined = () => undefined) {
  const asked: string[] = [], agents = new Set<string>();
  let now = NOW;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    asked.push(u); agents.add(new Headers(init?.headers).get("user-agent") ?? "");
    const r = over(u);
    if (r) return r;
    if (u.includes("algolia")) return Response.json(HITS);
    return new Response(u.includes("In_the_news") ? TOP : WEEK, { headers: { "content-type": "text/html" } });
  }) as typeof fetch;
  return { asked, agents, desk: new NewsDesk({ fetch: fetchFn, now: () => now, site: () => "https://impex.example" }), later: (ms: number) => { now += ms; } };
}

test("the week's page is read into events: day, field, words and the newspapers behind them", () => {
  const all = eventsOf(WEEK);
  assert.deepEqual(all[0], { day: "2026-12-24", field: "Law and crime", text: 'The Test trial: A court in Lisbon sentences "Ann" & two others. (Example Times) (Other)', url: "https://news.example.com/a?x=1&y=2" });
  assert.equal(all[1]!.text, "A mayor resigns. (M)", "it stands beside the trial, not under it");
  assert.equal(all.length, 2 + 22 + 1, "the edit links and the headings above an event are no events");
  assert.deepEqual(topStories(TOP), [
    { day: "Dec 22", field: "", text: "The actor Ada Example dies at the age of 96.", url: "https://en.wikipedia.org/wiki/Ada_Example" },
    { day: "Dec 17", field: "", text: "A mine explosion in Testland leaves 50 dead.", url: "https://en.wikipedia.org/wiki/Mine" },
  ]);
});

test("today's news: the top stories, then the last two days with every field in turn, and who to thank", async () => {
  const w = world(), r = await newsText(w.desk, {}, signal);
  assert.match(r.text, /Top stories[^]*Ada Example dies[^]*2026-12-24[^]*The Test trial/);
  assert.match(r.text, /Acme and Israeli maker Bolt merge/);
  assert.match(r.text, /Team Ada wins the cup/, "twenty attacks do not push out the other fields");
  assert.doesNotMatch(r.text, /earthquake/, "five days ago is not today's news");
  assert.ok(r.text.includes(NEWS_CREDIT));
  assert.ok(r.text.length < 6_000, `${r.text.length} characters`);
  assert.ok(r.urls.includes("https://news.example.com/a?x=1&y=2") && r.urls.includes("https://en.wikipedia.org/wiki/Ada_Example"));
  assert.equal(w.asked.length, 2, "two pages, and no question to the tech search without a topic");
  assert.deepEqual([...w.agents], ["IMPEX/1.0 (+https://impex.example; personal assistant)"]);
});

test("a topic: the whole week, and what tech readers link to; only whole words count", async () => {
  const w = world(), quake = await newsText(w.desk, { topic: "earthquakes" }, signal);
  assert.match(quake.text, /An earthquake shakes Testland[^]*q\.example/);
  const acme = await newsText(w.desk, { topic: "news about Acme" }, signal);
  assert.match(acme.text, /Acme and Israeli maker Bolt merge[^]*Acme opens a new lab[^]*tech\.example\/lab/);
  assert.match(acme.text, /news\.ycombinator\.com\/item\?id=77/, "a question there has no page of its own");
  assert.doesNotMatch(acme.text, /Acmeology/);
  assert.match((await newsText(w.desk, { topic: "Israel" }, signal)).text, /Israeli maker Bolt/, "a word may go on");
  assert.match((await newsText(w.desk, { topic: "zebra stripes" }, signal)).text, /Nothing about “zebra stripes”[^]*web_search/);
});

test("one question to each page in half an hour for everybody; an old copy serves when the page refuses", async () => {
  let refuse = false;
  const w = world((u) => (refuse && !u.includes("algolia") ? new Response("slow down", { status: 429 }) : undefined));
  await Promise.all([newsText(w.desk, {}, signal), newsText(w.desk, {}, signal)]);
  await newsText(w.desk, { topic: "earthquake" }, signal);
  assert.equal(w.asked.filter((u) => u.includes("wikipedia")).length, 2);
  refuse = true; w.later(31 * 60_000);
  assert.match((await newsText(w.desk, {}, signal)).text, /The Test trial/);
  const asked = w.asked.length;
  await newsText(w.desk, {}, signal);
  assert.equal(w.asked.length, asked, "a refused page is left alone for a while");
  const none = world((u) => (u.includes("wikipedia") ? new Response("", { status: 429 }) : undefined));
  await assert.rejects(newsText(none.desk, {}, signal), /refused \(HTTP 429\)[^]*web_search/);
  assert.match((await newsText(none.desk, { topic: "acme" }, signal)).text, /Acme opens a new lab/, "one source is enough for a topic");
});

test("a page made to be slow, broken or huge is read fast and hurts nobody", () => {
  for (const bad of ["<li>".repeat(200_000), `class="current-events-main"${"<p><b>".repeat(100_000)}`, `class="current-events-main ${"<li><a href=".repeat(60_000)}`, "", "<html>a new design</html>"]) {
    const t = Date.now();
    assert.deepEqual([...eventsOf(bad), ...topStories(bad)].filter((e) => e.url && !e.url.startsWith("http")), []);
    assert.ok(Date.now() - t < 700, `${Date.now() - t} ms`);
  }
});
