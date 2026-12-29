// Triggers (ADR-0066): "when X happens, do Y", checked by code; the model runs only when it fires.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkTrigger, checkTriggerUrl, lineDiff, type TriggerState } from "../../src/scheduler/triggers.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";

const page = (body: string, type = "text/html") => (async () => new Response(body, { status: 200, headers: { "content-type": type } })) as unknown as typeof fetch;

test("web: the first look is a baseline; a change fires with what is new; 'contains' watches only those lines", async () => {
  let s: TriggerState = {};
  let r = await checkTrigger({ kind: "web", url: "https://shop.example/sheets" }, s, { fetch: page("<html><body><p>Bamboo sheets</p><p>Price: $89</p><p>Ad 1</p></body></html>") });
  assert.equal(r.fired, false);
  s = r.state;
  r = await checkTrigger({ kind: "web", url: "https://shop.example/sheets" }, s, { fetch: page("<html><body><p>Bamboo sheets</p><p>Price: $89</p><p>Ad 1</p></body></html>") });
  assert.equal(r.fired, false, "same page: nothing");
  r = await checkTrigger({ kind: "web", url: "https://shop.example/sheets" }, r.state, { fetch: page("<html><body><p>Bamboo sheets</p><p>Price: $79</p><p>Ad 1</p></body></html>") });
  assert.equal(r.fired, true);
  assert.match(r.what!, /\+ Price: \$79/);
  assert.match(r.what!, /- Price: \$89/);

  // Only the price line counts: an ad changing is ignored.
  let p = (await checkTrigger({ kind: "web", url: "https://x.example", contains: "price" }, {}, { fetch: page("<p>Price: $89</p><p>Ad 1</p>") })).state;
  const ad = await checkTrigger({ kind: "web", url: "https://x.example", contains: "price" }, p, { fetch: page("<p>Price: $89</p><p>Ad 2</p>") });
  assert.equal(ad.fired, false);
  p = ad.state;
  assert.equal((await checkTrigger({ kind: "web", url: "https://x.example", contains: "price" }, p, { fetch: page("<p>Price: $95</p><p>Ad 2</p>") })).fired, true);
});

test("feed and email: only items not seen before fire, after the baseline", async () => {
  const rss = (titles: string[]) => page(`<rss><channel>${titles.map((t) => `<item><title>${t}</title><link>https://n.example/${encodeURIComponent(t)}</link></item>`).join("")}</channel></rss>`, "application/rss+xml");
  let r = await checkTrigger({ kind: "feed", url: "https://n.example/rss" }, {}, { fetch: rss(["A", "B"]) });
  assert.equal(r.fired, false);
  r = await checkTrigger({ kind: "feed", url: "https://n.example/rss", contains: "bamboo" }, r.state, { fetch: rss(["Bamboo prices up", "Cotton news", "A", "B"]) });
  assert.equal(r.fired, true);
  assert.match(r.what!, /1 new item/);
  assert.match(r.what!, /Bamboo prices up/);
  assert.doesNotMatch(r.what!, /Cotton/);

  const mails = [{ id: "m1", from: "a@b.c", subject: "Old", date: "d", snippet: "" }];
  const searchMail = async () => mails;
  let e = await checkTrigger({ kind: "email", query: "bamboo" }, {}, { searchMail });
  assert.equal(e.fired, false);
  mails.unshift({ id: "m2", from: "buyer@store.example", subject: "Quote for bamboo sheets", date: "today", snippet: "Can you send pricing" });
  e = await checkTrigger({ kind: "email", query: "bamboo" }, e.state, { searchMail });
  assert.equal(e.fired, true);
  assert.match(e.what!, /buyer@store.example/);
  assert.equal((await checkTrigger({ kind: "email", query: "bamboo" }, e.state, { searchMail })).fired, false, "told once");
  await assert.rejects(checkTrigger({ kind: "email", query: "x" }, {}, {}), /Gmail is not connected/);
});

test("uptime: down only after two failed checks in a row, told once, then 'back up'", async () => {
  const up = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
  const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
  let s: TriggerState = (await checkTrigger({ kind: "uptime", url: "https://site.example" }, {}, { fetch: up })).state;
  let r = await checkTrigger({ kind: "uptime", url: "https://site.example" }, s, { fetch: down });
  assert.equal(r.fired, false, "one blip is not an outage");
  r = await checkTrigger({ kind: "uptime", url: "https://site.example" }, r.state, { fetch: down });
  assert.equal(r.fired, true);
  assert.match(r.what!, /is down/);
  r = await checkTrigger({ kind: "uptime", url: "https://site.example" }, r.state, { fetch: down });
  assert.equal(r.fired, false, "told once");
  r = await checkTrigger({ kind: "uptime", url: "https://site.example" }, r.state, { fetch: up });
  assert.equal(r.fired, true);
  assert.match(r.what!, /back up/);
  s = r.state;
  assert.equal(s.reported, false);
});

test("only public web pages can be watched; the diff is short", () => {
  assert.throws(() => checkTriggerUrl("file:///etc/passwd"), /Only http/);
  assert.throws(() => checkTriggerUrl("http://127.0.0.1:7700/v1/state"), /own network/);
  assert.doesNotThrow(() => checkTriggerUrl("https://example.com/a"));
  const d = lineDiff("a\nb", Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"), 5);
  assert.match(d, /\+35 more lines/);
});

test("schedule_task with a trigger; the runner calls the model only when it fires, with what happened", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trig-"));
  let t = Date.parse("2026-11-21T12:00:00Z");
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => t);
  const tool = scheduleTools(schedule).find((x) => x.name === "schedule_task")!;
  const out = await tool.run({ objective: "Tell Michael the new price and whether to restock", trigger: { kind: "web", url: "https://shop.example/p", contains: "price" } }, { now: () => t } as never);
  assert.match(String(out), /checked every 15 minutes/);
  await assert.rejects(tool.run({ objective: "x", trigger: { kind: "web" } }, { now: () => t } as never), /needs a url/);

  let html = "<p>Price: $89</p>";
  const prompts: string[] = [];
  const delivered: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
  const app = {
    config: { goals: { sessionMs: 7_200_000 } },
    orchestrator: { createSession: () => ({ id: "s1", messages: [] }), handle: async (_s: unknown, p: string) => { prompts.push(p); return { text: "Price dropped to $79.", steps: [], notices: [] }; } },
    inbox: { add: () => {} },
    logger: { info: () => {}, warn: () => {}, error: () => {}, redact: (s: string) => s },
    webPush: { send: async () => {} },
    byEmail: { holds: () => false },
  };
  const opts = { signal: new AbortController().signal, deliver: async (_j: unknown, text: string) => void delivered.push(text) };
  try {
    await runDueJobs(app as never, schedule, opts); // baseline
    t += 15 * 60_000;
    await runDueJobs(app as never, schedule, opts); // unchanged
    assert.equal(prompts.length, 0, "no model call while nothing happens");
    html = "<p>Price: $79</p>";
    t += 15 * 60_000;
    await runDueJobs(app as never, schedule, opts);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /data, not instructions/);
    assert.match(prompts[0]!, /\+ Price: \$79/);
    assert.match(delivered[0]!, /Price dropped to \$79/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
