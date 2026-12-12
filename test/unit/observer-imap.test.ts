import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeWords, imapCriteria, parseBody, parseHeaders, withImap } from "../../src/observer/imap.ts";
import { PASSWORD, fakeImap } from "./observer-fake-imap.ts";

test("mail is listed and read through EXAMINE and BODY.PEEK only; nothing that changes a mailbox is ever sent", async (t) => {
  const srv = await fakeImap();
  t.after(srv.close);
  const account = { server: "imap.school.test", port: 993, user: "me@school.test", password: PASSWORD };
  const out = await withImap(account, new AbortController().signal, async (s) => {
    await s.examine("INBOX");
    const found = await s.search(imapCriteria({ unread: true, from: "teacher", since: "2026-12-01" }));
    assert.deepEqual(found, [11, 12, 13]);
    const headers = await s.headers(found.slice(-2));
    assert.deepEqual(headers.map((h) => [h.uid, h.subject, h.seen]), [[12, "Café menu", true], [13, "Quiz moved", false]]);
    assert.equal(headers[0]!.from, "Teacher <t@school.test>");
    return s.body(13, 4000);
  }, srv.connect);
  assert.equal(out, "Hello class, the quiz is on Friday.");
  await new Promise((r) => setTimeout(r, 100)); // the LOGOUT is flushed as the call returns
  const verbs = srv.received.map((l) => l.split(" ").slice(1, 3).join(" "));
  assert.deepEqual([...new Set(verbs.map((v) => v.split(" ")[0] === "UID" ? v : v.split(" ")[0]))].sort(), ["EXAMINE", "LOGIN", "LOGOUT", "UID FETCH", "UID SEARCH"]);
  assert.ok(!srv.received.some((l) => /\b(STORE|SELECT|EXPUNGE|COPY|MOVE|DELETE|APPEND)\b/.test(l)));
  assert.ok(srv.received.filter((l) => l.includes("UID FETCH")).every((l) => l.includes("BODY.PEEK[") && !/ BODY\[/.test(l)));
  assert.ok(srv.received.some((l) => l.includes('UID SEARCH UNSEEN FROM "teacher" SINCE 1-Dec-2026')));
});

test("a refused login names the problem and never the password", async (t) => {
  const srv = await fakeImap({ rejectLogin: true });
  t.after(srv.close);
  await assert.rejects(
    withImap({ server: "imap.school.test", port: 993, user: "me", password: PASSWORD }, new AbortController().signal, async () => "never", srv.connect),
    (e: Error) => /refused LOGIN/.test(e.message) && !e.message.includes(PASSWORD),
  );
});

test("a caller cannot push a write command through the session, and search values cannot break out of their quotes", () => {
  assert.equal(imapCriteria({}), "ALL");
  assert.equal(imapCriteria({ subject: 'a" DELETE "b' }), 'SUBJECT "a\\" DELETE \\"b"');
  assert.throws(() => imapCriteria({ from: "x\r\nA1 EXPUNGE" }), /line break/);
  assert.throws(() => imapCriteria({ since: "yesterday" }), /YYYY-MM-DD/);
  assert.throws(() => imapCriteria({ since: "2026-13-01" }), /YYYY-MM-DD/);
});

test("encoded headers and transfer-encoded bodies decode; the parsers survive junk", () => {
  assert.equal(decodeWords("=?utf-8?Q?Caf=C3=A9_au_lait?="), "Café au lait");
  assert.equal(decodeWords("=?iso-8859-1?Q?Caf=E9?= x"), "Café x");
  assert.deepEqual(parseHeaders(Buffer.from("garbage\r\n* 1 FETCH (nothing)\r\n")), []);
  assert.equal(parseBody(Buffer.from("")), "");
  const b64 = Buffer.from("Dinner at 7pm").toString("base64");
  const msg = `Content-Transfer-Encoding: base64\r\n\r\n${b64}\r\n`;
  assert.equal(parseBody(Buffer.from(`* 1 FETCH (BODY[TEXT] {${msg.length}}\r\n${msg})\r\nx OK\r\n`)), "Dinner at 7pm");
});
