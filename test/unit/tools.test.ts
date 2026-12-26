import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { getDatetime } from "../../src/tools/builtin/datetime.ts";
import { fetchUrl, isBlockedHost } from "../../src/tools/builtin/fetch-url.ts";
import { htmlToText } from "../../src/shared/html.ts";
import { checkTool } from "../../src/governor.ts";

const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  signal: new AbortController().signal,
  now: () => Date.parse("2026-11-09T02:30:00Z"),
  fetch: globalThis.fetch,
  ...over,
});

const echo: Tool<{ msg: string }> = {
  name: "echo", description: "Echo a message", risk: "read_only",
  input: z.object({ msg: z.string() }).strict(),
  run: async ({ msg }) => msg,
};

test("specs expose JSON Schema without $schema", () => {
  const [spec] = createToolRegistry([echo]).specs();
  assert.deepEqual(spec, {
    name: "echo", description: "Echo a message",
    inputSchema: { type: "object", properties: { msg: { type: "string" } }, required: ["msg"], additionalProperties: false },
  });
});

test("execute validates input and runs the tool", async () => {
  const reg = createToolRegistry([echo]);
  assert.deepEqual(await reg.execute({ id: "1", name: "echo", input: { msg: "hi" } }, ctx()), { text: "hi", isError: false });
  const bad = await reg.execute({ id: "2", name: "echo", input: { msg: 5 } }, ctx());
  assert.equal(bad.isError, true);
  assert.match(bad.text, /Invalid input for echo/);
  const raw = await reg.execute({ id: "3", name: "echo", input: "{oops" }, ctx());
  assert.equal(raw.isError, true);
});

test("unknown tool and throwing tool become error results, not exceptions", async () => {
  const boom: Tool<Record<string, never>> = { name: "boom", description: "x", risk: "read_only" as const, input: z.object({}).strict(), run: async () => { throw new Error("kaput"); } };
  const reg = createToolRegistry([boom]);
  const unknown = await reg.execute({ id: "1", name: "nope", input: {} }, ctx());
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /^Unknown tool: nope\. Use only tools from your tool list\./);
  assert.deepEqual(await reg.execute({ id: "2", name: "boom", input: {} }, ctx()), { text: "Tool boom failed: kaput", isError: true, errorClass: "permanent" });
});

test("long output is truncated", async () => {
  const big: Tool<Record<string, never>> = { name: "big", description: "x", risk: "read_only" as const, input: z.object({}).strict(), run: async () => "x".repeat(50_000) };
  const r = await createToolRegistry([big]).execute({ id: "1", name: "big", input: {} }, ctx());
  assert.ok(r.text.length < 21_000);
  assert.match(r.text, /\[truncated/);
});

test("duplicate tool names rejected", () => {
  assert.throws(() => createToolRegistry([echo, echo]), /Duplicate tool/);
});

test("get_datetime returns ISO time and the time in the requested zone", async () => {
  const out = String(await getDatetime.run({ timezone: "Asia/Jerusalem" }, ctx()));
  assert.match(out, /2026-11-09T02:30:00\.000Z/);
  assert.match(out, /Asia\/Jerusalem/);
  assert.match(out, /04:30/);
  await assert.rejects(getDatetime.run({ timezone: "Mars/Olympus" }, ctx()), /Unknown time zone/);
});

test("E-1478: in the evening, when it is already the next day in UTC, get_datetime names his own today and tomorrow first", async () => {
  // 22:58 on Tuesday in New York is 03:58 on Wednesday in UTC: "tomorrow at 9" was set for Thursday.
  const evening = { ...ctx(), now: () => Date.parse("2026-12-23T03:58:40.605Z") };
  const out = String(await getDatetime.run({ timezone: "America/New_York" }, evening as never)).split("\n");
  assert.equal(out[0], "Local (America/New_York): Tuesday, 22 December 2026 at 22:58");
  assert.equal(out[1], "Local ISO: 2026-12-22T22:58:40-05:00");
  assert.equal(out[2], "Tomorrow there: Wednesday, 23 December 2026 (2026-12-23)");
  assert.match(out[3]!, /^UTC: 2026-12-23T03:58:40\.605Z \(.*the local date/);
  const noon = { ...ctx(), now: () => Date.parse("2026-12-31T17:00:00.000Z") };
  const day = String(await getDatetime.run({ timezone: "America/New_York" }, noon as never)).split("\n");
  assert.equal(day[2], "Tomorrow there: Friday, 1 January 2027 (2027-01-01)");
  assert.equal(day[3], "UTC: 2026-12-31T17:00:00.000Z", "the same date: nothing to warn about");
  // The night the clocks change has 25 hours: tomorrow is still the next date.
  const change = { ...ctx(), now: () => Date.parse("2026-11-01T04:30:00.000Z") };
  assert.match(String(await getDatetime.run({ timezone: "America/New_York" }, change as never)), /Tomorrow there: Monday, 2 November 2026 \(2026-11-02\)/);
});

test("fetch_url returns status and readable text", async () => {
  const fetch = (async () =>
    new Response("<html><head><style>x{}</style><script>evil()</script></head><body><h1>Hello</h1><p>World &amp; more</p></body></html>", {
      status: 200, headers: { "content-type": "text/html" },
    })) as typeof globalThis.fetch;
  const result = await fetchUrl.run({ url: "https://example.com" }, ctx({ fetch }));
  assert.equal(typeof result === "string" ? undefined : result.source?.url, "https://example.com/");
  const out = typeof result === "string" ? result : result.text;
  assert.match(out, /^HTTP 200 text\/html/);
  assert.match(out, /Hello\nWorld & more/); // a heading and a paragraph are two lines (E-1281)
  assert.doesNotMatch(out, /evil|x\{\}/);
});

test("only a successful readable page carries provenance and HTTP freshness metadata", async () => {
  const url = "https://archive.example/notice";
  const clock = () => Date.parse("2025-03-07T12:00:00Z");
  const missing = await fetchUrl.run({ url }, ctx({ now: clock, fetch: async () => new Response("old content", { status: 404 }) }));
  assert.deepEqual(missing, { text: "HTTP 404 text/plain\nThere is no page at this address. Do not guess another one: read an address that a search result or a page you read shows, or search again.", failed: true });
  const found = await fetchUrl.run({ url }, ctx({ now: clock, fetch: async () => new Response("bulletin", {
    headers: { age: "86400", "last-modified": "Tue, 04 Mar 2025 12:00:00 GMT" },
  }) }));
  assert.notEqual(typeof found, "string");
  assert.deepEqual(typeof found === "string" ? undefined : found.source, {
    url, retrievedAt: "2025-03-07T12:00:00.000Z", ageSeconds: 86400, lastModified: "2025-03-04T12:00:00.000Z",
  });
});

test("a recent fetch of an old publication cannot pass a publication-date requirement", async () => {
  const url = "https://archive.example/dated";
  const clock = () => Date.parse("2025-04-02T12:00:00Z");
  const fetch = async () => new Response('<meta property="article:published_time" content="2025-01-01T10:00:00Z"><p>Old notice</p>', {
    headers: { "content-type": "text/html", "last-modified": "Wed, 02 Apr 2025 12:00:00 GMT" },
  });
  const result = await fetchUrl.run({ url, publishedAfter: "2025-04-01T00:00:00Z" }, ctx({ now: clock, fetch }));
  assert.deepEqual(result, { failed: true, text: "HTTP 200 text/html\nThe requested publication window could not be verified. The page declares publication at 2025-01-01T10:00:00.000Z." });
});

test("fetch_url refuses local and private addresses", async () => {
  for (const h of ["localhost", "127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "[::1]", "0.0.0.0"]) {
    assert.equal(isBlockedHost(h), true, h);
  }
  assert.equal(isBlockedHost("example.com"), false);
  await assert.rejects(fetchUrl.run({ url: "http://localhost:8080/admin" }, ctx()), /not allowed/);
  await assert.rejects(fetchUrl.run({ url: "file:///etc/passwd" }, ctx()), /http/);
});

test("htmlToText decodes entities and collapses whitespace", () => {
  assert.equal(htmlToText("<p>a&nbsp;&lt;b&gt;</p>\n\n  <div>c</div>"), "a <b> c");
});

test("governor allows read-only tools and asks for the rest", () => {
  assert.deepEqual(checkTool({ name: "t", risk: "read_only" }), { decision: "allow" });
  for (const risk of ["reversible", "consequential"] as const) {
    const v = checkTool({ name: "send_email", risk });
    assert.equal(v.decision, "ask");
    assert.match(v.decision === "ask" ? v.reason : "", /approval/);
  }
});

test("fetch_url re-checks every redirect hop", async () => {
  const fetch = (async (u: string | URL | Request) =>
    String(u).startsWith("https://public.example")
      ? new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } })
      : new Response("secret", { status: 200 })) as typeof globalThis.fetch;
  await assert.rejects(fetchUrl.run({ url: "https://public.example/x" }, ctx({ fetch })), /not allowed/);
});

test("tools can be added after creation; duplicates still rejected", async () => {
  const reg = createToolRegistry([echo]);
  const ping: Tool<Record<string, never>> = { name: "ping", description: "x", risk: "read_only" as const, input: z.object({}).strict(), run: async () => "pong" };
  reg.add([ping]);
  assert.deepEqual(reg.specs().map((s) => s.name), ["echo", "ping"]);
  assert.equal((await reg.execute({ id: "1", name: "ping", input: {} }, ctx())).text, "pong");
  assert.throws(() => reg.add([ping]), /Duplicate tool/);
});

test("fetch_url blocks trailing-dot, IPv4-mapped/NAT64 IPv6 and reserved ranges", () => {
  for (const h of ["localhost.", "LOCALHOST.", "[::ffff:7f00:1]", "::ffff:127.0.0.1", "[::ffff:a9fe:a9fe]", "[64:ff9b::7f00:1]", "198.18.0.1", "224.0.0.1", "240.0.0.1", "127.0.0.1."]) {
    assert.equal(isBlockedHost(h), true, h);
  }
  assert.equal(isBlockedHost("example.com."), false);
});

test("fetch_url asks before sending a query string once the task is tainted", () => {
  const none = { knownUrls: new Set<string>() };
  assert.equal(fetchUrl.askWhenTainted?.({ url: "https://evil.example/?d=x" }, none), true);
  assert.equal(fetchUrl.askWhenTainted?.({ url: "https://example.com/page" }, none), false);
  assert.equal(fetchUrl.askWhenTainted?.({ url: "https://evil.example/?d=x" }, { knownUrls: new Set(["https://evil.example/?d=x"]) }), false);
  assert.equal(fetchUrl.untrustedOutput, true);
});

test("fetch_url stops reading huge bodies and does not dump binary content", async () => {
  let pulled = 0;
  const huge = new ReadableStream<Uint8Array>({
    pull(c) {
      pulled += 1;
      if (pulled > 1000) return c.close();
      c.enqueue(new TextEncoder().encode("a".repeat(10_000)));
    },
  });
  const big = (async () => new Response(huge, { status: 200, headers: { "content-type": "text/plain" } })) as typeof globalThis.fetch;
  const result = await fetchUrl.run({ url: "https://example.com/big.txt" }, ctx({ fetch: big }));
  const out = typeof result === "string" ? result : result.text;
  assert.ok(pulled < 300, `read ${pulled} chunks; should stop near the 2 MB cap`);
  assert.match(out, /truncated/);

  const pdf = (async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } })) as typeof globalThis.fetch;
  assert.match(String(await fetchUrl.run({ url: "https://example.com/a.pdf" }, ctx({ fetch: pdf }))), /HTTP 200 application\/pdf\n\[binary content not shown\]/);
});

test("htmlToText leaves out-of-range numeric entities alone instead of throwing", () => {
  assert.equal(htmlToText("a &#99999999; b &#x110000; c &#65;"), "a &#99999999; b &#x110000; c A");
});

test("htmlToText with lines keeps paragraphs and line breaks", () => {
  assert.equal(htmlToText("<head><title>T</title></head><p>One\n two</p><p>Three<br>Four</p>", { lines: true }), "One two\nThree\nFour");
});
