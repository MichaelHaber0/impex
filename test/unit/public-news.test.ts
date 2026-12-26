// "What's in the news" on the public number, without a search engine (E-1854, ADR-0400). Mocked: the two news sources and the
// models; the accounts, the gate, the guards against leaks and the credit line are the real ones.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { newsTool } from "../../src/public/news.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { WebTurn } from "../../src/public/web.ts";
import { NEWS_CREDIT, NewsDesk } from "../../src/tools/builtin/open-news.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const ctx = { signal: new AbortController().signal } as ToolContext;
const TOP = `<div class="itn-img"></div><ul><li><!--Dec 22-->The actor <b><a href="https://en.wikipedia.org/wiki/Ada_Example">Ada Example</a></b> dies at 96.</li></ul><div class="itn-footer"></div>`;
const WEEK = `<div class="current-events-main vevent"><span class="bday dtstart x">2026-12-24</span><div class="current-events-content description"><p><b>Law and crime</b></p><ul><li>A court in Lisbon sentences two. <a href="https://news.example.com/a" class="external text">(Example Times)</a></li></ul></div></div>`;
const world = (asked: string[]): typeof fetch => (async (u: string | URL | Request) => {
  const url = new URL(String(u)); asked.push(url.href);
  if (url.hostname === "hn.algolia.com") return Response.json({ hits: [{ title: "Acme opens a new lab", url: "https://tech.example/lab", created_at: "2026-12-22T10:00:00Z" }] });
  return new Response(url.pathname.endsWith("In_the_news") ? TOP : WEEK);
}) as typeof fetch;

test("news is text from outside: marked, it closes the turn, only its links may be opened, and its source is thanked", async () => {
  const asked: string[] = [], web = new WebTurn("whats in the news", "my doctor is Willowbrook"), t = newsTool({ desk: new NewsDesk({ fetch: world(asked) }), web });
  const said = String(await t.run({}, ctx));
  assert.match(said, /^<web-data id="\w+" source="Wikipedia current events">/); assert.match(said, /The actor Ada Example dies at 96[^]*A court in Lisbon sentences two\. \(Example Times\) https:\/\/news\.example\.com\/a/);
  assert.equal(web.tainted, true); assert.ok(web.vouched.has("https://news.example.com/a"));
  assert.equal(web.credited("A court in Lisbon sentenced two."), `A court in Lisbon sentenced two.\n\n${NEWS_CREDIT}`);
  await assert.rejects(async () => t.run({ topic: "Willowbrook" }, ctx), /saved notes/);
  assert.ok(!asked.some((u) => u.includes("Willowbrook")), "nothing of the notes left");
  const tech = new WebTurn("news about acme", ""), only = newsTool({ desk: new NewsDesk({ fetch: world([]) }), web: tech });
  assert.match(String(await only.run({ topic: "acme" }, ctx)), /Acme opens a new lab https:\/\/tech\.example\/lab/);
  assert.equal(tech.credited("Acme opened a lab."), "Acme opened a lab.", "nothing of Wikipedia's was shown");
});

test("a question about the news brings the tool, also in other languages; everything else goes without it", () => {
  const offered = (t: string) => offerTools(["web_search", "news"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), t).some((s) => s.name === "news");
  const yes = ["whats in the news today", "any news about nvidia this week", "top headlines", "what's going on in the world", "whats happening in israel right now", "latest on the election", "text me the news every morning at 8", "breaking news?", "current events for my class", "did anything big happen today", "catch me up on ukraine", "what did i miss this week in the world",
    "qué hay en las noticias hoy", "quoi de neuf dans l'actualité", "was gibt es neues in den nachrichten", "notizie di oggi", "מה בחדשות היום"];
  const no = ["whats 17 percent of 80", "write a newsletter for my store", "remind me to call the bank", "whats happening at 5", "when does target close today", "make a qr code", "250 usd to euros", "tell me a joke", "is my order late", "translate this to french"];
  assert.deepEqual(yes.filter((t) => !offered(t)), []); assert.deepEqual(no.filter(offered), []);
});

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (n: number) => Step) {
  const dir = mkdtempSync(join(tmpdir(), "impex-news-")), accounts = new Accounts(":memory:", randomBytes(32)), asked: AdapterRequest[] = [], urls: string[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, webFetch: world(urls),
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) {
      const n = asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest), r = script(n);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${n}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: undefined };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!; p.store.provision(account);
  const conversation = p.store.tenant(account).createConversation("c").id;
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  return { p, asked, urls, account, conversation };
}

test("\"whats in the news today\" is answered from today's events, with the credit; a job of every morning may read them too", async (t) => {
  const w = platform(t, (n) => n % 2 ? { tools: [["news", {}]] } : { text: "A court in Lisbon sentenced two people (Example Times)." });
  assert.equal((await w.p.chat.turn(w.account, w.conversation, "whats in the news today")).reply, `A court in Lisbon sentenced two people (Example Times).\n\n${NEWS_CREDIT}`);
  assert.equal(w.urls.length, 2); assert.ok(w.urls.every((u) => u.startsWith("https://en.wikipedia.org/wiki/")));
  assert.ok(w.asked[0]!.tools!.some((s) => s.name === "news"));
});

test("the privacy page says where a news topic goes", () => {
  const page = readFileSync(new URL("../../src/public/web/privacy.html", import.meta.url), "utf8");
  for (const named of [/Portal:Current_events/, /hn\.algolia\.com/]) assert.match(page, named);
});
