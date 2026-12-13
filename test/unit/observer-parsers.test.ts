import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFeed, parseIcs, plain, renderItems, selectItems } from "../../src/observer/feeds.ts";
import { buildPairing, parsePairing } from "../../src/observer/pairing.ts";
import { PRESETS, expandView, findPreset, isHostname, nextLink, presetByWords, summarizeRows } from "../../src/observer/presets.ts";

const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0",
  "BEGIN:VEVENT", "UID:1", "DTSTART:20261214T150000Z", "DTEND:20261214T160000Z", "SUMMARY:Biology lab\\, room 4", "LOCATION:Science building", "DESCRIPTION:Bring goggles\\nand a long",
  " er line", "END:VEVENT",
  "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261201", "SUMMARY:Long past event", "END:VEVENT",
  "BEGIN:VTODO", "DUE:20261215T235900Z", "SUMMARY:Essay draft", "STATUS:NEEDS-ACTION", "END:VTODO",
  "END:VCALENDAR",
].join("\r\n");

test("an iCalendar feed is read: unfolded lines, escapes, events and tasks, upcoming first", () => {
  const items = parseIcs(ICS);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], { kind: "event", title: "Biology lab, room 4", when: "2026-12-14T15:00:00Z", end: "2026-12-14T16:00:00Z", where: "Science building", text: "Bring goggles and a longer line" });
  const upcoming = selectItems(items, { from: "2026-12-13T00:00:00Z", limit: 10 });
  assert.deepEqual(upcoming.map((i) => i.title), ["Biology lab, room 4", "Essay draft"]);
  assert.match(renderItems(upcoming), /at 2026-12-14T15:00:00Z to 2026-12-14T16:00:00Z: Biology lab, room 4 \(Science building\)/);
  assert.match(renderItems(upcoming), /due 2026-12-15T23:59:00Z: Essay draft \[needs-action\]/);
});

test("RSS and Atom feeds are read and their markup is removed", () => {
  const rss = `<?xml version="1.0"?><rss><channel><item><title><![CDATA[Hello &amp; welcome]]></title><link>https://x.test/1</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Body &lt;b&gt;text&lt;/b&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/p&gt;</description></item></channel></rss>`;
  const [a] = parseFeed(rss);
  assert.equal(a!.title, "Hello & welcome");
  assert.equal(a!.when, "2026-12-14T10:00:00.000Z");
  assert.equal(a!.text, "Body text");
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Entry</title><link href="https://x.test/e?a=1&amp;b=2"/><updated>2026-12-13T08:00:00Z</updated><summary>Sum</summary></entry></feed>`;
  assert.deepEqual(parseFeed(atom), [{ kind: "article", title: "Entry", when: "2026-12-13T08:00:00.000Z", link: "https://x.test/e?a=1&b=2", text: "Sum" }]);
  assert.throws(() => parseFeed("<html>not a feed</html>"), /did not return an RSS, Atom or iCalendar/);
  assert.equal(plain("a  &lt;b&gt;  c", 100), "a c");
  assert.equal(plain("x".repeat(50), 10).length, 10);
});

test("a pairing code carries named fields and nothing else", () => {
  const code = buildPairing({ kind: "api", preset: "canvas", host: "school.instructure.com", token: "abc 123/+=" });
  assert.match(code, /^impex-observe:\/\/connect\?/);
  assert.deepEqual(parsePairing(code), { fields: { kind: "api", preset: "canvas", host: "school.instructure.com", token: "abc 123/+=" } });
  assert.deepEqual(parsePairing("impex-observe://connect?k=imap&s=imap.example.com&a=me%40example.com&w=pw"), { fields: { kind: "imap", imapServer: "imap.example.com", imapUser: "me@example.com", imapPassword: "pw" } });
  const id = "A".repeat(32);
  assert.deepEqual(parsePairing(`https://impex.example/connect/observe?id=${id}`), { link: { id, origin: "https://impex.example" } });
  for (const bad of ["", "hello", "javascript:alert(1)", "impex-observe://connect?x=1", "impex-observe://connect?k=api&k=feed", "impex-observe://connect?k=nonsense", "https://impex.example/other?id=" + id, "https://impex.example/connect/observe?id=short", "x".repeat(13_000)]) {
    assert.throws(() => parsePairing(bad), /pairing|empty|QR|field|valid/i, bad.slice(0, 40));
  }
  // An error never repeats the secret the code held.
  try { parsePairing("impex-observe://connect?t=SECRET-TOKEN-VALUE&zz=1"); assert.fail("should refuse"); } catch (e) { assert.ok(!String((e as Error).message).includes("SECRET-TOKEN-VALUE")); }
});

test("presets: every view names real fields, args are plain values, rows become short text", () => {
  assert.ok(PRESETS.length >= 6);
  for (const p of PRESETS) {
    assert.ok(p.probe.startsWith("/"), p.id);
    assert.doesNotThrow(() => new URL(p.base(p.hostLabel ? "school.example.com" : undefined)), p.id);
    assert.ok(p.base(p.hostLabel ? "school.example.com" : undefined).startsWith("https://"), p.id);
    for (const v of p.views) {
      assert.ok(v.pick.length > 0 && v.path.startsWith("/"), `${p.id}/${v.id}`);
      assert.doesNotMatch(v.path, /[?#]/, `${p.id}/${v.id}: the query goes in query, not in the path`);
    }
  }
  const canvas = findPreset("canvas")!;
  const view = canvas.views.find((v) => v.id === "assignments")!;
  assert.deepEqual(expandView(view, { course_id: "123" }, 0).path, "/courses/123/assignments");
  assert.throws(() => expandView(view, {}, 0), /needs the argument "course_id"/);
  assert.throws(() => expandView(view, { course_id: "1/../../x" }, 0), /needs the argument/);
  assert.throws(() => expandView(view, { course_id: "1?x=y" }, 0), /needs the argument/);
  assert.equal(expandView(canvas.views.find((v) => v.id === "announcements")!, { course_id: "9" }, 0).query["context_codes[]"], "course_9");
  const cal = findPreset("microsoft")!.views.find((v) => v.id === "calendar")!;
  const q = expandView(cal, {}, Date.UTC(2026, 11, 14)).query;
  assert.equal(q.startDateTime, "2026-12-14T00:00:00.000Z");
  assert.equal(q.endDateTime, "2026-12-28T00:00:00.000Z");

  const rows = [
    { name: "Biology 101", course_code: "BIO101", enrollments: [{ computed_current_score: 93.4, computed_current_grade: "A" }] },
    { name: "<b>History</b>", course_code: null, enrollments: [] },
  ];
  const text = summarizeRows(rows, canvas.views[0]!);
  assert.match(text, /1\. name: Biology 101 \| course_code: BIO101 \| computed_current_score: 93.4 \| computed_current_grade: A/);
  assert.match(text, /2\. name: History/);
  assert.equal(summarizeRows({ value: [{ subject: "Hi" }] }, { pick: ["subject"] }), "1. subject: Hi");
  assert.equal(summarizeRows({ results: [{ content: "Do it" }] }, { pick: ["content"], rows: "results" }), "1. content: Do it");
  assert.equal(summarizeRows([], { pick: ["a"] }), "Nothing there.");
  assert.match(summarizeRows(Array.from({ length: 45 }, (_, i) => ({ a: i })), { pick: ["a"] }), /\+5 more not shown/);
});

test("preset lookup by words, hostnames and Link headers", () => {
  assert.equal(presetByWords("my school's Canvas")?.id, "canvas");
  assert.equal(presetByWords("outlook")?.id, "microsoft");
  assert.equal(presetByWords("something unknown"), undefined);
  assert.ok(isHostname("school.instructure.com") && !isHostname("localhost") && !isHostname("a/b.com") && !isHostname("x.com/path"));
  assert.equal(nextLink('<https://s.test/api/v1/courses?page=2>; rel="next", <https://s.test/api/v1/courses?page=1>; rel="first"'), "https://s.test/api/v1/courses?page=2");
  assert.equal(nextLink('<https://s.test/x?page=1>; rel="first"'), undefined);
  assert.equal(nextLink(null), undefined);
});
