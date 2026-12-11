import { test } from "node:test";
import assert from "node:assert/strict";
import { candidates, cleanLocal, parseAddress, usableLocal } from "../../src/public/mail/address.ts";
import { decodeWords, parseAddressList, parseMime } from "../../src/public/mail/mime.ts";
import { safeHref, sanitizeHtml } from "../../src/public/mail/sanitize.ts";
import { inspect } from "../../src/public/mail/attach.ts";

const crlf = (s: string) => Buffer.from(s.replace(/\n/g, "\r\n"), "utf8");

test("addresses: clean names, reserved names, plus tags, one plain address only", () => {
  assert.equal(cleanLocal("José.García+news"), "jose.garcia");
  assert.equal(cleanLocal("..__x"), "x");
  assert.equal(usableLocal("admin"), false);
  assert.equal(usableLocal("ab"), false);
  assert.equal(usableLocal("mary.smith"), true);
  assert.deepEqual(parseAddress("Mary.Smith+tag@IMPEX.dpdns.org"), { local: "mary.smith", domain: "impex.dpdns.org" });
  for (const bad of ["a@b.com, c@d.com", "Name <a@b.com>", "a@b@c.com", "a b@c.com", "a@localhost", "<a@b.com>", "a@b.com\nBcc: x@y.com", ""]) assert.equal(parseAddress(bad), undefined, bad);
  const seq = [...(function* () { let n = 0; for (const c of candidates("admin", () => String(++n))) { yield c; if (n > 2) return; } })()];
  assert.ok(seq.every((c) => usableLocal(c)) && !seq.includes("admin"));
});

test("mime: headers, encoded words, address lists", () => {
  assert.equal(decodeWords("=?UTF-8?B?w4RwZmVs?= =?utf-8?Q?_und_Birnen?="), "Äpfel und Birnen");
  const list = parseAddressList('"Doe, Jane" <JANE@Example.com>, bob@x.org, Evil <a@b.c>, (comment) <ok@ok.io>');
  assert.deepEqual(list.map((a) => a.address), ["jane@example.com", "bob@x.org", "ok@ok.io"]);
  assert.equal(list[0]!.name, "Doe, Jane");
});

test("mime: multipart/alternative with quoted-printable, attachment with base64, threading headers", () => {
  const raw = crlf(`From: =?utf-8?Q?Jos=C3=A9?= <jose@example.com>
To: Mary <mary.smith@impex.dpdns.org>
Subject: =?utf-8?B?SGVsbG8g8J+Ygg==?=
Message-ID: <abc123@example.com>
In-Reply-To: <prev@example.com>
References: <root@example.com> <prev@example.com>
Date: Tue, 08 Dec 2026 10:00:00 +0000
Content-Type: multipart/mixed; boundary="MIX"

--MIX
Content-Type: multipart/alternative; boundary="ALT"

--ALT
Content-Type: text/plain; charset=utf-8
Content-Transfer-Encoding: quoted-printable

Caf=C3=A9 =
time
--ALT
Content-Type: text/html; charset=utf-8

<p>Caf&eacute; <b>time</b></p>
--ALT--
--MIX
Content-Type: text/plain; name="notes.txt"
Content-Disposition: attachment; filename*=UTF-8''n%C3%B6tes.txt
Content-Transfer-Encoding: base64

aGVsbG8gd29ybGQ=
--MIX--
`);
  const m = parseMime(raw);
  assert.equal(m.from?.address, "jose@example.com");
  assert.equal(m.from?.name, "José");
  assert.equal(m.subject, "Hello 😂");
  assert.equal(m.messageId, "abc123@example.com");
  assert.equal(m.inReplyTo, "prev@example.com");
  assert.deepEqual(m.references, ["root@example.com", "prev@example.com"]);
  assert.equal(m.text.trim(), "Café time");
  assert.match(m.html, /<b>time<\/b>/);
  assert.equal(m.attachments.length, 1);
  assert.equal(m.attachments[0]!.name, "nötes.txt");
  assert.equal(m.attachments[0]!.bytes.toString(), "hello world");
  assert.equal(m.truncated, false);
});

test("mime: hostile structure stays bounded and never throws", () => {
  const deep = (n: number): string => n === 0 ? "Content-Type: text/plain\n\nx" : `Content-Type: multipart/mixed; boundary="b${n}"\n\n--b${n}\n${deep(n - 1)}\n--b${n}--`;
  const m = parseMime(crlf(`Subject: x\n${deep(30)}`));
  assert.equal(m.truncated, true);
  const many = parseMime(crlf(`Content-Type: multipart/mixed; boundary="B"\n\n${Array.from({ length: 200 }, () => `--B\nContent-Type: text/plain\n\nhi\n`).join("")}--B--`));
  assert.equal(many.truncated, true);
  assert.ok(many.problems.includes("too-many-parts"));
  const junk = parseMime(Buffer.from([0, 1, 2, 255, 254, 10, 10, 61, 61, 61]));
  assert.equal(junk.attachments.length, 0);
  const big = parseMime(crlf(`Subject: s\nContent-Type: text/plain\n\n${"a".repeat(500_000)}`));
  assert.equal(big.text.length, 200_000);
  assert.equal(big.truncated, true);
  const headerBomb = parseMime(Buffer.from(`Subject: ${"x".repeat(200_000)}\n\nbody`));
  assert.ok(headerBomb.problems.includes("header-too-large"));
});

test("sanitize: scripts, handlers, styles, images, frames and bad links never survive", () => {
  const dirty = `<p onclick="x()">Hi <script>alert(1)</script><b>there</b></p><img src="https://t.example/pixel.gif" onerror=alert(1)>
<a href="javascript:alert(1)">bad</a><a href=" jav&#x09;ascript:alert(2)">bad2</a><a href="https://ok.example/p?a=1&b=2">good</a>
<iframe src="https://evil"></iframe><style>body{display:none}</style><svg><script>1</script></svg><form action="/x"><input></form>
<a href="data:text/html;base64,AAAA">d</a><div style="background:url(x)">styled</div><!-- c --><unknown>kept text</unknown> 1 < 2`;
  const clean = sanitizeHtml(dirty);
  assert.doesNotMatch(clean, /<script|onclick|onerror|javascript:|style=|<style|iframe|<img|<svg|<form|<input|data:|url\(/i);
  assert.match(clean, /<b>there<\/b>/);
  assert.match(clean, /href="https:\/\/ok\.example\/p\?a=1&amp;b=2" rel="noopener noreferrer nofollow" target="_blank"/);
  assert.match(clean, /kept text/);
  assert.match(clean, /1 &lt; 2/);
  assert.equal(safeHref("ftp://x"), undefined);
  assert.equal(safeHref("//evil.example"), undefined);
  assert.equal(safeHref("mailto:a@b.co"), "mailto:a@b.co");
  // Unclosed and nested junk is closed, never left open.
  assert.match(sanitizeHtml("<b><i>x"), /<b><i>x<\/i><\/b>/);
});

test("attachments: sniffed by bytes, not by name; executables and mismatches quarantined", () => {
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(20)]);
  const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(60)]);
  assert.equal(inspect("p.png", "image/png", png).quarantine, undefined);
  assert.equal(inspect("p.png", "image/png", png).kind, "image");
  assert.equal(inspect("invoice.pdf", "application/pdf", exe).quarantine, "executable-content");
  assert.equal(inspect("run.exe", "application/octet-stream", Buffer.from("x")).quarantine, "dangerous-type");
  assert.equal(inspect("invoice.pdf.js", "text/plain", Buffer.from("alert(1)")).quarantine, "dangerous-type");
  assert.equal(inspect("page.html", "text/html", Buffer.from("<script>")).quarantine, "dangerous-type");
  assert.equal(inspect("photo.jpg", "image/jpeg", Buffer.from("%PDF-1.4 ...")).quarantine, "type-mismatch");
  assert.equal(inspect("note.txt", "text/plain", Buffer.from("hello\n")).readable, true);
  assert.equal(inspect("note.txt", "text/plain", Buffer.from([0, 1, 2, 3])).quarantine, "type-mismatch");
  assert.equal(inspect("doc‮fdp.exe", "application/pdf", Buffer.from("x")).quarantine, "disguised-name");
  assert.equal(inspect("run.sh", "text/plain", Buffer.from("#!/bin/sh\n")).quarantine, "script-content");
  assert.equal(inspect("../../etc/passwd", "text/plain", Buffer.from("root")).name, "passwd");
  const zip = Buffer.concat([Buffer.from("504b0304", "hex"), Buffer.alloc(30)]);
  assert.equal(inspect("report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", zip).quarantine, undefined);
  assert.equal(inspect("report.docx", "x", zip).readable, false);
  assert.equal(inspect("bundle.zip", "application/zip", zip).readable, false);
});
