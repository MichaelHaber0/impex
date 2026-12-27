import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRawMessage, createGmailClient, extractText, type GmailPart } from "../../src/email/gmail.ts";

const CREDS = { clientId: "cid.apps.googleusercontent.com", clientSecret: "GOCSPX-SECRET", refreshToken: "1//REFRESH-SECRET" };
const b64url = (s: string | Uint8Array) => Buffer.from(s).toString("base64url");

interface Call { url: URL; method: string; headers: Record<string, string>; body: string }

function stub(handler: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const c: Call = {
      url: new URL(String(input)), method: init.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: typeof init.body === "string" ? init.body : init.body ? String(init.body) : "",
    };
    calls.push(c);
    const r = handler(c);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { fetch, calls, api: () => calls.filter((c) => c.url.host === "gmail.googleapis.com") };
}

const tokenOk = (c: Call, n = { i: 0 }) => c.url.host === "oauth2.googleapis.com" ? { json: { access_token: `ya29.ACCESS${++n.i}`, expires_in: 3600, token_type: "Bearer" } } : undefined;

test("access token comes from the refresh token, is cached, and is refreshed after expiry", async () => {
  let t = 1_000_000;
  const n = { i: 0 };
  const s = stub((c) => tokenOk(c, n) ?? { json: { messages: [] } });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch, now: () => t });
  await gmail.search("from:bob", 5);
  await gmail.search("from:bob", 5);
  const tokenCalls = s.calls.filter((c) => c.url.host === "oauth2.googleapis.com");
  assert.equal(tokenCalls.length, 1);
  assert.equal(tokenCalls[0]!.method, "POST");
  const form = new URLSearchParams(tokenCalls[0]!.body);
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("refresh_token"), CREDS.refreshToken);
  assert.equal(form.get("client_id"), CREDS.clientId);
  assert.equal(form.get("client_secret"), CREDS.clientSecret);
  assert.equal(s.api()[0]!.headers.authorization, "Bearer ya29.ACCESS1");
  t += 3600_000;
  await gmail.search("from:bob", 5);
  assert.equal(s.calls.filter((c) => c.url.host === "oauth2.googleapis.com").length, 2);
  assert.equal(s.api().at(-1)!.headers.authorization, "Bearer ya29.ACCESS2");
});

test("a 401 from Gmail refreshes the token once and retries", async () => {
  const n = { i: 0 };
  let first = true;
  const s = stub((c) => {
    const tok = tokenOk(c, n);
    if (tok) return tok;
    if (first) { first = false; return { status: 401, json: { error: { message: "Invalid Credentials" } } }; }
    return { json: { messages: [] } };
  });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  assert.deepEqual(await gmail.search("x", 5), []);
  assert.equal(s.api().length, 2);
  assert.equal(s.api()[1]!.headers.authorization, "Bearer ya29.ACCESS2");
});

test("a rejected refresh token gives a setup hint and never echoes secrets", async () => {
  const s = stub(() => ({ status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } }));
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  await assert.rejects(gmail.search("x", 5), (e: Error) => {
    assert.match(e.message, /invalid_grant/);
    assert.match(e.message, /npm run gmail:auth/);
    assert.doesNotMatch(e.message, /SECRET/);
    return true;
  });
});

test("Gmail API errors name the operation and status", async () => {
  const s = stub((c) => tokenOk(c) ?? { status: 403, json: { error: { message: "Gmail API has not been used in project 1" } } });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  await assert.rejects(gmail.read("abc"), /Gmail read failed: HTTP 403 Gmail API has not been used/);
});

test("search lists ids, then fetches From/Subject/Date for each", async () => {
  const s = stub((c) => {
    const tok = tokenOk(c);
    if (tok) return tok;
    if (c.url.pathname.endsWith("/messages")) return { json: { messages: [{ id: "m1", threadId: "t1" }, { id: "m2", threadId: "t2" }] } };
    const id = c.url.pathname.split("/").at(-1);
    return { json: {
      id, threadId: id === "m1" ? "t1" : "t2", snippet: `snippet ${id}`, labelIds: id === "m1" ? ["INBOX", "UNREAD"] : ["INBOX"],
      payload: { headers: [{ name: "From", value: `Bob <bob@x.com>` }, { name: "Subject", value: `Hello ${id}` }, { name: "Date", value: "Mon, 9 Nov 2026 08:00:00 +0000" }] },
    } };
  });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  const r = await gmail.search("from:bob newer_than:7d", 2);
  const list = s.api()[0]!;
  assert.equal(list.url.pathname, "/gmail/v1/users/me/messages");
  assert.equal(list.url.searchParams.get("q"), "from:bob newer_than:7d");
  assert.equal(list.url.searchParams.get("maxResults"), "2");
  const meta = s.api()[1]!;
  assert.equal(meta.url.searchParams.get("format"), "metadata");
  assert.deepEqual(meta.url.searchParams.getAll("metadataHeaders"), ["From", "Subject", "Date"]);
  assert.deepEqual(r[0], { id: "m1", threadId: "t1", from: "Bob <bob@x.com>", subject: "Hello m1", date: "Mon, 9 Nov 2026 08:00:00 +0000", snippet: "snippet m1", unread: true });
  assert.equal(r[1]?.unread, false);
});

const plainAndHtml: GmailPart = {
  mimeType: "multipart/mixed",
  parts: [
    { mimeType: "multipart/alternative", parts: [
      { mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { size: 12, data: b64url("Hi Michael,\nשלום") } },
      { mimeType: "text/html", body: { size: 20, data: b64url("<p>Hi <b>Michael</b></p>") } },
    ] },
    { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 1000, attachmentId: "att1" } },
  ],
};

test("extractText prefers text/plain and lists attachments", () => {
  assert.deepEqual(extractText(plainAndHtml), { text: "Hi Michael,\nשלום", attachments: ["invoice.pdf"], files: [{ name: "invoice.pdf", type: "application/pdf", size: 1000, attachmentId: "att1" }] });
});

test("extractText reduces HTML-only mail to text and honors the charset", () => {
  const html: GmailPart = { mimeType: "text/html", body: { size: 1, data: b64url("<html><head><style>p{color:red}</style></head><body><p>Price:&nbsp;5&euro; &amp; more</p><br>Line 2<script>evil()</script></body></html>") } };
  const t = extractText(html).text;
  assert.match(t, /Price: 5€ & more/);
  assert.match(t, /Line 2/);
  assert.doesNotMatch(t, /color|evil/);
  const latin1: GmailPart = { mimeType: "text/plain", headers: [{ name: "Content-Type", value: 'text/plain; charset="ISO-8859-1"' }], body: { size: 4, data: b64url(Uint8Array.from([0x63, 0x61, 0x66, 0xe9])) } };
  assert.equal(extractText(latin1).text, "café");
  const unknown: GmailPart = { mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=x-made-up" }], body: { size: 2, data: b64url("ok") } };
  assert.equal(extractText(unknown).text, "ok");
});

test("read returns headers, text and attachment names", async () => {
  const s = stub((c) => tokenOk(c) ?? { json: {
    id: "m1", threadId: "t1", labelIds: ["UNREAD"],
    payload: { ...plainAndHtml, headers: [
      { name: "From", value: "Bob <bob@x.com>" }, { name: "To", value: "michael@gmail.com" }, { name: "Subject", value: "Invoice" },
      { name: "Date", value: "Mon, 9 Nov 2026 08:00:00 +0000" }, { name: "Message-ID", value: "<abc@x.com>" },
      { name: "Authentication-Results", value: "mx.google.com; dkim=pass header.i=@x.com; spf=pass smtp.mailfrom=bob@x.com" },
    ] },
  } });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  const m = await gmail.read("m1");
  assert.equal(s.api()[0]!.url.searchParams.get("format"), "full");
  assert.equal(m.subject, "Invoice");
  assert.equal(m.messageId, "<abc@x.com>");
  assert.equal(m.text, "Hi Michael,\nשלום");
  assert.deepEqual(m.attachments, ["invoice.pdf"]);
  assert.match(m.authResults ?? "", /dkim=pass/);
  assert.equal(m.unread, true);
});

test("buildRawMessage: UTF-8 base64 body, encoded subject, reply headers", () => {
  const raw = buildRawMessage({ to: "bob@x.com", subject: "Grüße", body: "Hallo\nשלום", replyTo: { threadId: "t1", messageId: "<abc@x.com>", references: "<r0@x.com>" } });
  const [head, body] = raw.split("\r\n\r\n");
  assert.match(head!, /^To: bob@x\.com$/m);
  assert.match(head!, /^Subject: =\?UTF-8\?B\?R3LDvMOfZQ==\?=$/m);
  assert.match(head!, /^MIME-Version: 1\.0$/m);
  assert.match(head!, /^Content-Type: text\/plain; charset=UTF-8$/m);
  assert.match(head!, /^Content-Transfer-Encoding: base64$/m);
  assert.match(head!, /^In-Reply-To: <abc@x\.com>$/m);
  assert.match(head!, /^References: <r0@x\.com> <abc@x\.com>$/m);
  assert.equal(Buffer.from(body!.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hallo\r\nשלום"); // canonical CRLF text
  const long = buildRawMessage({ to: "a@b.co", subject: "ä".repeat(60), body: "x" });
  const subjectLines = long.split("\r\n\r\n")[0]!.split("\r\n").filter((l) => l.startsWith("Subject:") || l.startsWith(" "));
  assert.ok(subjectLines.length > 1 && subjectLines.every((l) => l.length <= 78), "long subjects fold into short encoded words");
  assert.match(buildRawMessage({ to: "Zoë <z@x.com>", subject: "s", body: "x" }), /^To: =\?UTF-8\?B\?Wm/m);
  const bogusRef = buildRawMessage({ to: "a@b.co", subject: "s", body: "x", replyTo: { threadId: "t", messageId: "no brackets", references: "<ok@x> junk" } });
  assert.doesNotMatch(bogusRef, /In-Reply-To/);
  assert.match(bogusRef, /^References: <ok@x>$/m);
  assert.match(buildRawMessage({ to: "a@b.co", subject: "Plain", body: "x" }), /^Subject: Plain$/m);
});

test("buildRawMessage rejects header injection and bad addresses", () => {
  assert.throws(() => buildRawMessage({ to: "bob@x.com", subject: "hi\r\nBcc: eve@evil.com", body: "x" }), /line break/);
  assert.throws(() => buildRawMessage({ to: "bob@x.com\nBcc: eve@evil.com", subject: "hi", body: "x" }), /line break/);
  assert.throws(() => buildRawMessage({ to: "not an address", subject: "hi", body: "x" }), /address/);
  assert.throws(() => buildRawMessage({ to: "bob@x.com", cc: "ok@x.com, nope", subject: "hi", body: "x" }), /address/);
  assert.match(buildRawMessage({ to: "Bob <bob@x.com>, amy@y.org", subject: "hi", body: "x" }), /^To: Bob <bob@x\.com>, amy@y\.org$/m);
});

test("send posts the raw message (base64url) with the thread id; drafts and markRead hit their endpoints", async () => {
  const s = stub((c) => tokenOk(c) ?? { json: c.url.pathname.endsWith("/send") ? { id: "s1", threadId: "t1" } : c.url.pathname.endsWith("/drafts") ? { id: "d1" } : {} });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  const mail = { to: "bob@x.com", subject: "Re: hi", body: "yes", replyTo: { threadId: "t1", messageId: "<abc@x.com>" } };
  assert.deepEqual(await gmail.send(mail), { id: "s1", threadId: "t1" });
  const sent = s.api()[0]!;
  assert.equal(sent.method, "POST");
  assert.equal(sent.url.pathname, "/gmail/v1/users/me/messages/send");
  assert.equal(sent.headers["content-type"], "application/json");
  const body = JSON.parse(sent.body) as { raw: string; threadId: string };
  assert.equal(body.threadId, "t1");
  assert.equal(Buffer.from(body.raw, "base64url").toString("utf8"), buildRawMessage(mail));
  assert.deepEqual(await gmail.createDraft(mail), { id: "d1" });
  const draft = JSON.parse(s.api()[1]!.body) as { message: { raw: string; threadId: string } };
  assert.equal(draft.message.threadId, "t1");
  await gmail.markRead("m9");
  const mod = s.api()[2]!;
  assert.equal(mod.url.pathname, "/gmail/v1/users/me/messages/m9/modify");
  assert.deepEqual(JSON.parse(mod.body), { removeLabelIds: ["UNREAD"] });
});

test("message ids are path-escaped", async () => {
  const s = stub((c) => tokenOk(c) ?? { json: {} });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  await gmail.markRead("../../drafts");
  assert.equal(s.api()[0]!.url.pathname, "/gmail/v1/users/me/messages/..%2F..%2Fdrafts/modify");
});

test("a 200 without a provider receipt cannot confirm a Gmail write", async () => {
  const s = stub((request) => tokenOk(request) ?? { json: {} });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  const mail = { to: "recipient@example.test", subject: "Fixture", body: "Fictional message" };
  await assert.rejects(gmail.send(mail), /send outcome is unconfirmed/);
  await assert.rejects(gmail.createDraft(mail), /draft outcome is unconfirmed/);
  assert.equal(s.api().length, 2);
});

test("read keeps labels and only the topmost Authentication-Results (a sender can add fake ones below)", async () => {
  const s = stub((c) => tokenOk(c) ?? { json: {
    id: "m1", threadId: "t1", labelIds: ["INBOX", "SENT"],
    payload: { mimeType: "text/plain", body: { data: b64url("hi") }, headers: [
      { name: "Authentication-Results", value: "mx.google.com; dkim=fail; spf=fail; dmarc=fail (p=REJECT) header.from=bank.com" },
      { name: "Authentication-Results", value: "mx.google.com; dkim=pass; spf=pass; dmarc=pass header.from=bank.com" },
    ] },
  } });
  const m = await createGmailClient(CREDS, { fetch: s.fetch }).read("m1");
  assert.match(m.authResults ?? "", /dmarc=fail/);
  assert.deepEqual(m.labels, ["INBOX", "SENT"]);
});

test("buildRawMessage adds From and Reply-To when given", () => {
  const raw = buildRawMessage({ from: "IMPEX <michael@gmail.com>", replyToAddress: "michael+impex@gmail.com", to: "michael@gmail.com", subject: "Re: x", body: "y" });
  assert.match(raw, /^From: IMPEX <michael@gmail\.com>$/m);
  assert.match(raw, /^Reply-To: michael\+impex@gmail\.com$/m);
  assert.throws(() => buildRawMessage({ from: "x\r\nBcc: e@v.il", to: "a@b.co", subject: "s", body: "b" }), /line break/);
});

test("listIds makes one call per page (ids only) and follows page tokens up to the cap", async () => {
  const s = stub((c) => {
    const tok = tokenOk(c);
    if (tok) return tok;
    const page = c.url.searchParams.get("pageToken");
    return page === null
      ? { json: { messages: [{ id: "a" }, { id: "b" }], nextPageToken: "p2" } }
      : { json: { messages: [{ id: "c" }, { id: "d" }] } };
  });
  const gmail = createGmailClient(CREDS, { fetch: s.fetch });
  assert.deepEqual(await gmail.listIds("to:x", 3), ["a", "b", "c"]);
  assert.equal(s.api().length, 2);
  assert.equal(s.api()[0]!.url.searchParams.get("q"), "to:x");
  assert.equal(s.api()[1]!.url.searchParams.get("pageToken"), "p2");
  const empty = stub((c) => tokenOk(c) ?? { json: {} });
  assert.deepEqual(await createGmailClient(CREDS, { fetch: empty.fetch }).listIds("to:x", 10), []);
});

test("address lists keep a comma inside a quoted display name", () => {
  const raw = buildRawMessage({ to: '"Doe, John" <john@x.com>, amy@y.org', subject: "s", body: "b" });
  assert.match(raw, /^To: "Doe, John" <john@x\.com>, amy@y\.org$/m);
  assert.throws(() => buildRawMessage({ to: '"Doe, John" <john@x.com>, nope', subject: "s", body: "b" }), /address/);
  assert.match(buildRawMessage({ to: "Plain Name <p@x.com>", subject: "s", body: "b" }), /^To: Plain Name <p@x\.com>$/m);
});
