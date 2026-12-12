import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { createObserver } from "../../src/observer/observer.ts";
import { buildPairing } from "../../src/observer/pairing.ts";
import { observerTools } from "../../src/observer/tools.ts";
import { fakeImap } from "./observer-fake-imap.ts";

const TOKEN = "canvas-token-1234567890abcdef";
const PASSPHRASE = "a long private fixture passphrase";
const signal = new AbortController().signal;
const json = (data: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

/** A Canvas school in a function: records every request so a test can prove what was sent where. */
function fakeCanvas(o: { evilNext?: boolean } = {}) {
  const calls: Array<{ url: string; method: string; auth: string | null }> = [];
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const auth = new Headers(init.headers).get("authorization");
    calls.push({ url: url.href, method: init.method ?? "GET", auth });
    assert.equal(init.redirect, "error");
    if (url.hostname === "cal.test") return new Response(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "DTSTART:20261214T150000Z", "SUMMARY:Exam", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), { status: 200 });
    if (url.hostname !== "school.instructure.com") return new Response("unexpected host", { status: 599 });
    if (auth !== `Bearer ${TOKEN}`) return json({ errors: [{ message: "Invalid access token." }] }, {}, 401);
    if (url.pathname === "/api/v1/users/self/profile") return json({ id: 1, name: "Sam Student" });
    if (url.pathname === "/api/v1/courses" && url.searchParams.get("page") !== "2") {
      return json([{ id: 7, name: `Biology (token ${TOKEN})`, course_code: "BIO101", enrollments: [{ computed_current_score: 93.4, computed_current_grade: "A" }] }, { id: 8, name: "History" }],
        { link: o.evilNext ? `<https://evil.example/api/v1/courses?page=2>; rel="next"` : `<https://school.instructure.com/api/v1/courses?page=2>; rel="next"` });
    }
    if (url.pathname === "/api/v1/courses") return json([{ id: 9, name: "Math", course_code: "MTH" }]);
    if (url.pathname === "/api/v1/users/self/todo") return json([{ context_name: "Biology", type: "submitting", assignment: { name: "Lab report", due_at: "2026-12-15T23:59:00Z", points_possible: 20 } }]);
    if (url.pathname === "/api/v1/courses/7/assignments") return json([{ name: "Lab report", due_at: "2026-12-15T23:59:00Z", points_possible: 20, submission: { workflow_state: "unsubmitted" } }]);
    return json({ errors: [{ message: "The specified resource does not exist." }] }, {}, 404);
  }) as typeof fetch;
  return { calls, fetchFn };
}

function setup(o: { fetch?: typeof fetch; base?: string | undefined; unlocked?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-observer-"));
  const vault = createSecretVault(path.join(dir, "vault.json"));
  if (o.unlocked !== false) vault.create(PASSPHRASE);
  let now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const observer = createObserver({
    vault, file: path.join(dir, "observers.json"), hooksDir: path.join(dir, "hooks"), now: () => now,
    baseUrl: () => ("base" in o ? o.base : "https://impex.example"), ...(o.fetch ? { fetch: o.fetch } : {}),
  });
  return { dir, vault, observer, tick: (ms: number) => void (now += ms) };
}

const connectCanvas = (s: ReturnType<typeof setup>) => s.observer.submit({ id: s.observer.pair({ kind: "api", preset: "canvas" }).id, host: "school.instructure.com", token: TOKEN, passphrase: PASSPHRASE });

test("Canvas: one setup link, a token entered on the page, kept in the vault and nowhere else", async () => {
  const canvas = fakeCanvas();
  const s = setup({ fetch: canvas.fetchFn });
  const link = s.observer.pair({ kind: "api", preset: "canvas" });
  assert.match(link.url, /^https:\/\/impex\.example\/connect\/observe\?id=[\w-]{32}$/);
  assert.ok(link.qr.startsWith("<svg"));
  assert.ok(!link.qr.includes(link.url), "the link is in the picture's modules, not its text");
  const info = s.observer.inspect(link.id)!;
  assert.equal(info.fields.preset, "canvas");
  assert.equal(info.presets.find((p) => p.id === "canvas")!.hostLabel?.startsWith("Your school"), true);

  const done = await s.observer.submit({ id: link.id, host: "https://School.Instructure.com/", token: `Bearer ${TOKEN}`, passphrase: PASSPHRASE });
  assert.match(done.message, /Canvas \(Instructure\) \(school\.instructure\.com\) is connected as an observer/);
  assert.equal(done.source.verified, true);
  assert.equal(done.source.id, "canvas");
  assert.equal(s.vault.get("observer.canvas"), TOKEN);
  const file = fs.readFileSync(path.join(s.dir, "observers.json"), "utf8");
  assert.ok(!file.includes(TOKEN), "the token is not in the observers file");
  assert.ok(!fs.readFileSync(path.join(s.dir, "vault.json"), "utf8").includes(TOKEN), "the vault file is encrypted");
  assert.equal(s.observer.inspect(link.id), undefined, "the link works once");
  assert.deepEqual(canvas.calls.map((c) => [c.method, new URL(c.url).pathname]), [["GET", "/api/v1/users/self/profile"]]);
});

test("a rejected token saves nothing; an unreachable service saves nothing", async () => {
  const s = setup({ fetch: fakeCanvas().fetchFn });
  await assert.rejects(s.observer.submit({ id: s.observer.pair().id, preset: "canvas", host: "school.instructure.com", token: "wrong-token-123456", passphrase: PASSPHRASE }), (e: Error) => /rejected the token \(HTTP 401\)\. Nothing was saved/.test(e.message) && !e.message.includes("wrong-token-123456"));
  assert.deepEqual(s.observer.list(), []);
  assert.equal(s.vault.list().length, 0);
  const down = setup({ fetch: (async () => { throw new Error("getaddrinfo ENOTFOUND school.instructure.com"); }) as typeof fetch });
  await assert.rejects(down.observer.submit({ id: down.observer.pair().id, preset: "canvas", host: "school.instructure.com", token: TOKEN, passphrase: PASSPHRASE }), /could not be reached.*Nothing was saved/);
  await assert.rejects(down.observer.submit({ id: down.observer.pair().id, preset: "canvas", host: "not a host", token: TOKEN, passphrase: PASSPHRASE }), /Enter Your school's Canvas address/);
  await assert.rejects(down.observer.submit({ id: down.observer.pair().id, preset: "nope", token: TOKEN, passphrase: PASSPHRASE }), /not an observer preset/);
});

test("reading a view follows the service's own next pages, shows short text and never the token", async () => {
  const canvas = fakeCanvas();
  const s = setup({ fetch: canvas.fetchFn });
  await connectCanvas(s);
  canvas.calls.length = 0;
  const text = await s.observer.read("canvas", { source: "canvas", view: "courses", pages: 2 }, signal);
  assert.match(text, /1\. id: 7 \| name: Biology \(token \[REDACTED\]\) \| course_code: BIO101 \| computed_current_score: 93.4 \| computed_current_grade: A/);
  assert.match(text, /3\. id: 9 \| name: Math/);
  assert.ok(!text.includes(TOKEN));
  assert.equal(canvas.calls.length, 2);
  assert.ok(canvas.calls.every((c) => c.method === "GET" && c.auth === `Bearer ${TOKEN}` && new URL(c.url).hostname === "school.instructure.com"));
  const assignments = await s.observer.read("canvas", { source: "canvas", view: "assignments", args: { course_id: "7" } }, signal);
  assert.match(assignments, /name: Lab report \| due_at: 2026-12-15T23:59:00Z \| points_possible: 20 \| workflow_state: unsubmitted/);
  assert.equal(s.observer.list()[0]!.verified, true);
});

test("a next-page link to another host is not followed and the token never leaves the school", async () => {
  const canvas = fakeCanvas({ evilNext: true });
  const s = setup({ fetch: canvas.fetchFn });
  await connectCanvas(s);
  canvas.calls.length = 0;
  await s.observer.read("canvas", { source: "canvas", view: "courses", pages: 3 }, signal);
  assert.equal(canvas.calls.length, 1);
  assert.ok(canvas.calls.every((c) => new URL(c.url).hostname === "school.instructure.com"));
});

test("a path cannot leave the service, an unknown view is named, and a locked vault is explained", async () => {
  const canvas = fakeCanvas();
  const s = setup({ fetch: canvas.fetchFn });
  await connectCanvas(s);
  canvas.calls.length = 0;
  for (const path of ["/../../x", "//evil.example/x", "https://evil.example/x", "/ok?x=1", "/a b"]) {
    await assert.rejects(s.observer.read("canvas", { source: "canvas", path }, signal), /base address|path under/i, path);
  }
  await assert.rejects(s.observer.read("canvas", { source: "canvas", view: "nonsense" }, signal), /no view "nonsense"\. Views: courses, todo/);
  await assert.rejects(s.observer.read("canvas", { source: "canvas" }, signal), /Name a view/);
  await assert.rejects(s.observer.read("canvas", { source: "canvas", view: "assignments" }, signal), /needs the argument "course_id"/);
  await assert.rejects(s.observer.read("missing", { source: "missing" }, signal), /No observer called "missing"\. Connected: canvas/);
  assert.equal(canvas.calls.length, 0, "nothing was sent for any refused request");
  assert.match(await s.observer.read("canvas", { source: "canvas", path: "/courses/7/assignments" }, signal), /Lab report/);
  s.vault.lock();
  await assert.rejects(s.observer.read("canvas", { source: "canvas", view: "courses" }, signal), /Unlock the IMPEX vault/);
  assert.equal(s.observer.list()[0]!.needsVault, true);
  assert.equal(s.observer.list()[0]!.lastError, undefined, "a locked vault is not a service problem");
});

test("a QR payload fills the details: a private calendar feed is kept whole in the vault, shown without its key", async () => {
  const canvas = fakeCanvas();
  const s = setup({ fetch: canvas.fetchFn });
  const feedUrl = "https://cal.test/feeds/user_12345/calendar.ics?verifier=PRIVATEKEY";
  const done = await s.observer.submit({ id: s.observer.pair().id, payload: buildPairing({ kind: "feed", url: feedUrl, name: "school-cal" }), passphrase: PASSPHRASE });
  assert.equal(done.source.id, "school-cal");
  assert.equal(s.vault.get("observer.school-cal"), feedUrl);
  assert.ok(!fs.readFileSync(path.join(s.dir, "observers.json"), "utf8").includes("PRIVATEKEY"));
  assert.ok(!JSON.stringify(s.observer.list()).includes("PRIVATEKEY"));
  const text = await s.observer.read("school-cal", { source: "school-cal", from: "2026-12-13T00:00:00Z" }, signal);
  assert.match(text, /at 2026-12-14T15:00:00Z: Exam/);
  assert.ok(canvas.calls.every((c) => c.method === "GET"));
  // The setup page's own link is not a connection code.
  await assert.rejects(s.observer.submit({ id: s.observer.pair().id, payload: `https://impex.example/connect/observe?id=${"A".repeat(32)}`, passphrase: PASSPHRASE }), /own link/);
  // Typed values win over the scanned ones.
  const typed = await s.observer.submit({ id: s.observer.pair().id, payload: buildPairing({ kind: "feed", url: feedUrl, name: "from-code" }), name: "typed", passphrase: PASSPHRASE });
  assert.equal(typed.source.id, "typed");
});

test("a mailbox connects and reads through the read-only IMAP client", async (t) => {
  const imap = await fakeImap();
  t.after(imap.close);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-observer-"));
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create(PASSPHRASE);
  const observer = createObserver({ vault, file: path.join(dir, "o.json"), hooksDir: path.join(dir, "h"), now: Date.now, baseUrl: () => "https://impex.example", imapConnect: imap.connect });
  const done = await observer.submit({ id: observer.pair({ kind: "imap" }).id, imapServer: "imap.school.test", imapUser: "me@school.test", imapPassword: "app-pass-SECRET-9", passphrase: PASSPHRASE });
  assert.equal(done.source.kind, "imap");
  assert.equal(vault.get(`observer.${done.source.id}`), "app-pass-SECRET-9");
  assert.ok(!fs.readFileSync(path.join(dir, "o.json"), "utf8").includes("SECRET-9"));
  const list = await observer.read(done.source.id, { source: done.source.id, limit: 2 }, signal);
  assert.match(list, /2 of 3 matching, newest first \(read-only: nothing was marked as read\)/);
  assert.match(list, /uid 13 \(unread\) .* from Teacher <t@school\.test>: Quiz moved/);
  assert.match(await observer.read(done.source.id, { source: done.source.id, uid: 13 }, signal), /Message 13:\nHello class, the quiz is on Friday\./);
  assert.ok(!imap.received.some((l) => /\b(STORE|SELECT|EXPUNGE|COPY|MOVE|DELETE|APPEND)\b/.test(l)));
});

test("a webhook accepts events only with its secret, caps what it keeps and rate-limits", async () => {
  const s = setup();
  const done = await s.observer.submit({ id: s.observer.pair({ kind: "webhook" }).id, name: "orders" });
  assert.equal(s.vault.list().length, 0, "a webhook holds no vault secret and needs no unlock");
  const m = /\/hook\/observer\/(orders)\/([\w-]+)$/.exec(done.hookUrl!)!;
  assert.ok(done.hookUrl!.startsWith("https://impex.example/hook/observer/orders/"));
  const body = Buffer.from('{"event":"paid","amount":12}');
  assert.equal(s.observer.ingest("orders", "wrong-secret-0123456789", body, "application/json"), "unknown");
  assert.equal(s.observer.ingest("nothing", m[2]!, body, "application/json"), "unknown");
  assert.equal(s.observer.ingest("orders", m[2]!, body, "application/json"), "ok");
  assert.equal(s.observer.ingest("orders", m[2]!, Buffer.alloc(100_000, "x"), "text/plain"), "ok");
  const text = await s.observer.read("orders", { source: "orders" }, signal);
  assert.match(text, /\(text\/plain\) x+/);
  assert.match(text, /\(application\/json\) \{"event":"paid","amount":12\}/);
  assert.ok(fs.statSync(path.join(s.dir, "hooks", "orders.jsonl")).size < 20_000, "a body is cut to 16 KB");
  for (let i = 0; i < 70; i++) s.observer.ingest("orders", m[2]!, body, "application/json");
  assert.equal(s.observer.ingest("orders", m[2]!, body, "application/json"), "limited");
  s.tick(61_000);
  assert.equal(s.observer.ingest("orders", m[2]!, body, "application/json"), "ok");
  assert.ok(!JSON.stringify(s.observer.list()).includes(m[2]!), "the secret is shown once and never listed");
});

test("setup links expire, cannot carry a secret and are limited in number", async () => {
  const s = setup({ fetch: fakeCanvas().fetchFn });
  assert.throws(() => s.observer.pair({ token: "abc" }), /Never put a token/);
  assert.throws(() => s.observer.pair({ imapPassword: "abc" }), /Never put a token/);
  const link = s.observer.pair();
  s.tick(16 * 60_000);
  assert.equal(s.observer.inspect(link.id), undefined);
  await assert.rejects(s.observer.submit({ id: link.id, feedless: 1 } as never), /./);
  await assert.rejects(s.observer.submit({ id: link.id, preset: "canvas", host: "school.instructure.com", token: TOKEN, passphrase: PASSPHRASE }), /expired/);
  for (let i = 0; i < 64; i++) s.observer.pair();
  assert.throws(() => s.observer.pair(), /Too many setup links/);
  assert.throws(() => setup({ base: undefined }).observer.pair(), /Start the IMPEX web app/);
  assert.throws(() => setup({ base: "http://impex.example" }).observer.pair(), /HTTPS IMPEX address or a local/);
  assert.doesNotThrow(() => setup({ base: "http://127.0.0.1:8123" }).observer.pair());
});

test("removing a source deletes its credential and its events; a generic API source takes any header", async () => {
  const seen: Array<{ url: string; key: string | null }> = [];
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => { seen.push({ url: String(input), key: new Headers(init.headers).get("x-api-key") }); return json({ ok: true, items: [{ title: "A" }] }); }) as typeof fetch;
  const s = setup({ fetch: fetchFn });
  const made = await s.observer.submit({ id: s.observer.pair().id, kind: "api", preset: "generic", url: "https://api.example.test/v2/", header: "X-API-Key", token: "generic-key-0123456789", passphrase: PASSPHRASE });
  assert.equal(made.source.id, "api-example-test");
  assert.equal(seen[0]!.key, "generic-key-0123456789");
  assert.equal(await s.observer.read(made.source.id, { source: made.source.id, path: "/things", query: { q: "x" } }, signal), '{"ok":true,"items":[{"title":"A"}]}');
  assert.equal(seen[1]!.url, "https://api.example.test/v2/things?q=x");
  await assert.rejects(s.observer.submit({ id: s.observer.pair().id, kind: "api", preset: "generic", url: "https://api.example.test/v2/?key=1", token: "x1234567", passphrase: PASSPHRASE }), /without a query string/);
  await assert.rejects(s.observer.submit({ id: s.observer.pair().id, kind: "api", preset: "generic", url: "http://api.example.test/v2", token: "x1234567", passphrase: PASSPHRASE }), /without a query string|https/);
  await assert.rejects(s.observer.submit({ id: s.observer.pair().id, kind: "api", preset: "generic", url: "https://api.example.test/v2", header: "Host", token: "x1234567", passphrase: PASSPHRASE }), /cannot carry a credential/);
  assert.equal(s.observer.remove("api-example-test"), true);
  assert.equal(s.vault.get("observer.api-example-test"), undefined);
  assert.equal(s.observer.remove("api-example-test"), false);
  assert.deepEqual(s.observer.list(), []);
});

test("the tools: connect makes a link, read is read-only and private, nothing in the group can write", async () => {
  const canvas = fakeCanvas();
  const s = setup({ fetch: canvas.fetchFn });
  const tools = observerTools(s.observer, { canSetup: () => true });
  assert.deepEqual(tools.map((t) => t.name).sort(), ["observe_connect", "observe_read", "observe_remove", "observe_sources"]);
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(byName.observe_read!.risk, "read_only");
  assert.equal(byName.observe_read!.untrustedOutput, true);
  assert.equal(byName.observe_read!.privateOutput, true);
  assert.equal(byName.observe_read!.noReplay, undefined);
  assert.equal(byName.observe_remove!.risk, "reversible");
  assert.ok(tools.every((t) => t.group === "observe"));
  const ctx = { signal, now: Date.now, fetch: globalThis.fetch };
  const out = await byName.observe_connect!.run({ service: "my school's canvas", host: "school.instructure.com" }, ctx) as { text: string; urls: string[] };
  assert.match(out.urls[0]!, /^https:\/\/impex\.example\/connect\/observe\?id=/);
  assert.match(out.text, /Where to make the token: https:\/\/community\.canvaslms\.com/);
  assert.ok(!out.text.includes("canvas-token"));
  assert.match(await byName.observe_sources!.run({}, ctx) as string, /Nothing is connected in watch-only mode yet/);
  await connectCanvas(s);
  assert.match(await byName.observe_sources!.run({}, ctx) as string, /canvas \(api\): Canvas.*Working.* Views: courses \(/);
  assert.match(await byName.observe_read!.run({ source: "canvas", view: "todo" }, ctx) as string, /context_name: Biology \| name: Lab report/);
  assert.equal(byName.observe_read!.input.safeParse({ source: "canvas", method: "POST" }).success, false, "no method field exists to be filled");
  assert.equal(await byName.observe_remove!.run({ source: "canvas" }, ctx), "Disconnected canvas.");
  await assert.rejects(byName.observe_remove!.run({ source: "canvas" }, ctx), /No observer/);
  await assert.rejects(observerTools(s.observer, { canSetup: () => false })[0]!.run({}, ctx), /Start the IMPEX web app/);
});
