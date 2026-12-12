import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ObserverRefusal, observerGet, scrubSecret } from "../../src/observer/guard.ts";
import { assertReadOnlyImap, IMAP_ALLOWED } from "../../src/observer/imap.ts";

const signal = new AbortController().signal;
const stub = (reply: (url: string, init: RequestInit) => Response) => {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; redirect?: string }> = [];
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), method: init.method ?? "GET", headers: init.headers as Record<string, string>, ...(init.redirect ? { redirect: init.redirect } : {}) });
    return reply(String(input), init);
  }) as typeof fetch;
  return { calls, fetchFn };
};

test("an observer request is a GET with redirects refused, whatever the caller does", async () => {
  const s = stub(() => new Response('{"ok":true}', { status: 200 }));
  const r = await observerGet({ url: new URL("https://school.example/api/v1/users/self"), headers: { authorization: "Bearer tok-123456" }, secret: "tok-123456", signal, fetch: s.fetchFn });
  assert.equal(r.status, 200);
  assert.equal(s.calls[0]!.method, "GET");
  assert.equal(s.calls[0]!.redirect, "error");
  assert.equal(observerGet.length, 1); // one options object: there is no method parameter to pass
});

test("http, URL passwords and local addresses are refused before any request", async () => {
  const s = stub(() => new Response("x"));
  for (const bad of ["http://school.example/api", "https://user:pw@school.example/api", "https://school.example/api#frag"]) {
    await assert.rejects(observerGet({ url: new URL(bad), signal, fetch: s.fetchFn }), ObserverRefusal);
  }
  assert.equal(s.calls.length, 0);
  // The real network path (no stub) refuses private destinations through the shared public-fetch guard.
  await assert.rejects(observerGet({ url: new URL("https://127.0.0.1/api"), signal }), /disallowed destination|did not answer/);
  await assert.rejects(observerGet({ url: new URL("https://localhost/api"), signal }), /did not answer/);
});

test("a redirect is an error and the token is never sent on", async () => {
  const s = stub(() => new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }));
  await assert.rejects(observerGet({ url: new URL("https://school.example/api"), headers: { authorization: "Bearer tok-123456" }, signal, fetch: s.fetchFn }), /never follows a redirect/);
  assert.equal(s.calls.length, 1);
});

test("the secret is cut out of answers and errors", async () => {
  const echo = stub(() => new Response('{"you":"tok-123456","also":"tok%2F12%3D"}', { status: 200 }));
  const ok = await observerGet({ url: new URL("https://a.example/x"), secret: "Bearer tok-123456", signal, fetch: echo.fetchFn });
  assert.ok(!ok.text.includes("tok-123456"));
  const bad = stub(() => new Response("invalid token tok-123456", { status: 401 }));
  await assert.rejects(observerGet({ url: new URL("https://a.example/x"), secret: "tok-123456", signal, fetch: bad.fetchFn }), (e: Error) => /HTTP 401/.test(e.message) && !e.message.includes("tok-123456"));
  const boom = (async () => { throw new Error("connect failed for https://a.example/?key=tok-123456"); }) as typeof fetch;
  await assert.rejects(observerGet({ url: new URL("https://a.example/x"), secret: "tok-123456", signal, fetch: boom }), (e: Error) => !e.message.includes("tok-123456"));
  assert.equal(scrubSecret("a/b c", "a/b c"), "[REDACTED]");
  assert.equal(scrubSecret("nothing", undefined), "nothing");
});

test("no source file in the observer folder can make a request that is not a read", () => {
  const dir = path.join(import.meta.dirname, "..", "..", "src", "observer");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(dir, file), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(text, /["'`](?:POST|PUT|PATCH|DELETE)["'`]/, `${file} names a write verb`);
    assert.doesNotMatch(text, /method\s*:\s*(?!\s)(?!"GET")/, `${file} sets a request method other than GET`);
    assert.doesNotMatch(text, /\.(?:request|post|patch)\(/, `${file} calls a write helper`);
    if (file !== "guard.ts" && file !== "imap.ts") assert.doesNotMatch(text, /\bfetch(?:Public)?\(|node:https?|node:net|node:tls/, `${file} talks to the network itself instead of through guard.ts`);
  }
});

test("the IMAP allow-list refuses every command that could change a mailbox", () => {
  const ok = ['CAPABILITY', 'LOGIN "me@x.test" "p\\"w"', 'EXAMINE "INBOX"', "UID SEARCH UNSEEN", 'UID SEARCH FROM "delete me"', "UID FETCH 4,5 (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])", "LOGOUT", "NOOP"];
  for (const c of ok) assert.doesNotThrow(() => assertReadOnlyImap(c), c);
  const bad = [
    'SELECT "INBOX"', "UID STORE 1 +FLAGS (\\Deleted)", "STORE 1 +FLAGS (\\Seen)", "EXPUNGE", "UID EXPUNGE 1", 'DELETE "INBOX"', 'CREATE "x"', 'RENAME "a" "b"',
    'COPY 1 "Trash"', 'UID COPY 1 "Trash"', "UID MOVE 1 Trash", 'APPEND "INBOX" {1}', "IDLE",
    "UID FETCH 1 (BODY[TEXT])", "UID FETCH 1 (RFC822)", "UID FETCH 1 (BODY.PEEK[TEXT] BODY[1])", "UID FETCH 1 (RFC822.TEXT)",
    "UID SEARCH ALL\r\nA2 DELETE INBOX", 'LOGIN "a" "b"\r\nx EXPUNGE', "NOOP\nSTORE 1 FLAGS (\\Deleted)", "uid store 1 flags (\\deleted)",
  ];
  for (const c of bad) assert.throws(() => assertReadOnlyImap(c), /Refused/, JSON.stringify(c));
  assert.ok(IMAP_ALLOWED.test("NOOP"));
});
