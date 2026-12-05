// The pieces the Business OS took over from the retired Saunders outreach engines (ADR-0108): the strict CSV reader,
// the business mailbox, the website check and the email finder. These tests came with them. Stubs only, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Mail } from "../../../src/email/gmail.ts";
import { readCsv } from "../../../src/business-os/csv.ts";
import { ProviderError, retryAfter } from "../../../src/business-os/errors.ts";
import { gmailThreadInbox, isReplyDay } from "../../../src/business-os/gmail-inbox.ts";
import { extractEmails, readBusinessPages, siteChecker, type PageGet } from "../../../src/business-os/site-check.ts";
import { NotSent, Unsendable } from "../../../src/business-os/support.ts";

test("CSV: quoted fields, escaped quotes, a BOM and line breaks inside quotes read; a broken file fails as a whole", () => {
  const rows = readCsv("﻿Date,Email,Ship To\r\n11/1/2026,buyer@shop.example,\"Address line\nOrlando, FL 32801\"\r\n11/2/2026,\"a \"\"quoted\"\" name\",x\n", ["Date", "Email"]);
  assert.deepEqual(rows, [
    { Date: "11/1/2026", Email: "buyer@shop.example", "Ship To": "Address line\nOrlando, FL 32801" },
    { Date: "11/2/2026", Email: 'a "quoted" name', "Ship To": "x" },
  ]);
  assert.throws(() => readCsv("Email,Name\n\"bad", ["Email"]), /Malformed CSV/);
  assert.throws(() => readCsv("Name\nA", ["Email"]), /headers/);
  assert.throws(() => readCsv("Email,Email\na,b", ["Email"]), /headers/, "a repeated column is refused");
  assert.throws(() => readCsv("Email,Name\na@b.example", ["Email"]), /column count at data row 1/);
});

test("CSV: a line of only spaces or tabs is a blank line, not a one-cell row that fails the import (OpenCode review of PR #64)", () => {
  const rows = readCsv("Email,Name\r\na@shop.example,Ann\r\n  \t \r\nb@shop.example,Bo\n   ", ["Email"]);
  assert.deepEqual(rows, [{ Email: "a@shop.example", Name: "Ann" }, { Email: "b@shop.example", Name: "Bo" }]);
  assert.throws(() => readCsv("Email,Name\r\na@shop.example\r\n", ["Email"]), /column count at data row 1/, "a short row with text still fails");
});

test("a provider's Retry-After is read in seconds or as a date, and a refusal carries it", () => {
  assert.equal(retryAfter(new Response("", { status: 429, headers: { "retry-after": "7" } })), 7000);
  assert.equal(retryAfter(new Response("", { status: 429 })), 0);
  const later = retryAfter(new Response("", { status: 429, headers: { "retry-after": new Date(Date.now() + 60_000).toUTCString() } }));
  assert.ok(later > 50_000 && later <= 60_000);
  const e = new ProviderError("Brevo", 429, 7000);
  assert.equal(e.message, "Brevo returned HTTP 429");
  assert.equal(e.retryAfterMs, 7000);
});

test("Gmail inbox pins the business's account, sender, label and thread before replying", async () => {
  const startAt = Date.parse("2026-11-27T15:00:00Z"); // a Friday
  const approved = "sales@shop.example";
  const valid: Mail = { id: "1", threadId: "thread", from: "Buyer <buyer@customer.example>", to: approved, cc: "",
    date: "", receivedAt: startAt, subject: "Wholesale case quote", authResults: "mx.google.com;\r\n dmarc=pass (p=none) header.from=customer.example",
    messageId: "<1@customer.example>", attachments: [], labels: ["Label_42"], unread: true, text: "Quote please" };
  let mailbox = approved;
  let latest = "1";
  let sent = 0;
  const requests: URL[] = [];
  const reader = async (id: string) => {
    if (id === "2") return { ...valid, id, authResults: "mx.google.com; dmarc=fail header.from=customer.example" };
    if (id === "3") return { ...valid, id, automated: true };
    return valid;
  };
  const box = gmailThreadInbox({
    async profile() { return { emailAddress: mailbox }; },
    async token() { return "fake-token"; }, read: reader,
    async send(mail) {
      sent++;
      assert.equal(mail.to, "buyer@customer.example");
      assert.equal(mail.replyTo?.threadId, "thread");
      assert.equal(mail.subject, "Re: Wholesale case quote");
      return { id: "sent", threadId: "thread" };
    },
  }, { address: approved, label: "Label_42", startAt }, async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    return url.pathname.endsWith("/messages") ? Response.json({ messages: [{ id: "1" }, { id: "2" }, { id: "3" }], nextPageToken: "next" }) :
      Response.json({ messages: [{ id: "1" }, ...(latest !== "1" ? [{ id: latest }] : [])] });
  }, () => startAt + 60_000);
  const page = await box.pull(undefined);
  assert.equal(requests[0]?.searchParams.get("labelIds"), "Label_42");
  assert.equal(JSON.parse(page.next!).token, "next");
  assert.deepEqual(page.records.map(({ id, authenticated }) => ({ id, authenticated })), [{ id: "1", authenticated: true }, { id: "2", authenticated: false }]);
  assert.equal(await box.reply(page.records[0]!, "Test"), "sent");
  latest = "a human replied";
  await assert.rejects(box.reply(page.records[0]!, "Test"), (e) => e instanceof Unsendable && /identify the Gmail thread/.test(e.message));
  mailbox = "other@example.com";
  await assert.rejects(box.pull(page.next), /business's mailbox/);
  assert.equal(sent, 1);
});

test("Gmail inbox holds customer replies on Saturday in the business's time zone, as NotSent, before anything goes out", async () => {
  const saturday = Date.parse("2026-11-28T15:00:00Z");
  assert.equal(isReplyDay(saturday), false);
  assert.equal(isReplyDay(Date.parse("2026-11-29T15:00:00Z")), true, "Sunday");
  assert.equal(isReplyDay(Date.parse("2026-11-28T03:00:00Z")), true, "still Friday evening in New York");
  assert.equal(isReplyDay(Date.parse("2026-11-28T03:00:00Z"), "Asia/Tokyo"), false, "already Saturday in Tokyo");
  const mail: Mail = { id: "1", threadId: "t", from: "buyer@customer.example", to: "sales@shop.example", cc: "", date: "", receivedAt: saturday,
    subject: "Q", authResults: "mx.google.com; dmarc=pass header.from=customer.example", messageId: "<1@x>", attachments: [], labels: ["INBOX"], unread: true, text: "Q" };
  let sent = 0;
  const box = gmailThreadInbox({
    async profile() { return { emailAddress: "sales@shop.example" }; }, async token() { return "t"; }, async read() { return mail; },
    async send() { sent++; return { id: "s", threadId: "t" }; },
  }, { address: "sales@shop.example", label: "INBOX", startAt: saturday }, async () => Response.json({ messages: [{ id: "1" }] }), () => saturday);
  await assert.rejects(box.reply({ id: "1", thread: "t", email: "buyer@customer.example", text: "Q", authenticated: true, receivedAt: saturday }, "Hello"), NotSent);
  assert.equal(sent, 0);
});

test("finding emails on a store's page: obfuscated ones too, junk dropped, the store's own domain first", () => {
  const html = `<a href="mailto:hello@gmail.com">x</a> info [at] cornerlinens.com <img src="logo@2x.png"> no-reply@cornerlinens.com u@sentry.io sales&#64;cornerlinens.com`;
  const got = extractEmails(html, "www.cornerlinens.com");
  assert.deepEqual(got.slice(0, 2).sort(), ["info@cornerlinens.com", "sales@cornerlinens.com"]);
  assert.ok(got.includes("hello@gmail.com"));
  assert.ok(!got.some((e) => /no-reply|png|sentry/.test(e)));
});

// First-party page fixtures with expected labels declared independently of the reader (from the retired eval:sales).
const pages = (html: string, contact?: string) => [{ url: new URL("https://sample.fixture.test/"), html },
  ...(contact ? [{ url: new URL("https://sample.fixture.test/contact"), html: contact }] : [])];
const first = "<title>Park Linen &amp; Supply</title><h1>Family-owned linens retailer</h1><p>Wholesale bed sheets and duvet sets</p>";
const details = '<p>101 Main Street Raleigh, NC 27601</p><a href="tel:+1-919-555-0101">Call our store</a><a href="mailto:owner@sample.fixture.test">Email us</a>';
const query = { category: "bedding" as const, market: "Raleigh, NC", term: "bedding retailer Raleigh" };

test("website check: a bedding store in the market with a first-party contact is a lead, and its kind is read from its pages", () => {
  const kinds = [
    pages(first, details),
    pages(first.replace("Wholesale bed sheets and duvet sets", "Our bedding shop carries queen, king and full sheet sets"), details),
    pages(first.replace("linens retailer", "mattress showroom").replace("Wholesale", "Shop"), details),
    pages(first.replace("linens retailer", "hospitality linen supplier"), details),
  ].map((p) => readBusinessPages(p, query));
  assert.deepEqual(kinds.map((k) => k?.category), ["bedding", "bedding", "mattress", "hospitality"]);
  const park = kinds[0]!;
  assert.equal(park.name, "Park Linen & Supply");
  assert.equal(park.website, "https://sample.fixture.test/");
  assert.equal(park.email, "owner@sample.fixture.test");
  assert.equal(park.phone, "9195550101");
  assert.equal(park.contactSource, "https://sample.fixture.test/contact");
  assert.match(park.bulkEvidence ?? "", /Wholesale/);
  assert.match(park.independenceEvidence ?? "", /Family-owned/);
});

test("website check: farm bedding, no bedding, another city, no contact or no full address is not a lead", () => {
  const rejected = [
    pages(first.replace("Wholesale bed sheets and duvet sets", "We sell seed, horse feed and farm bedding"), details),
    pages(first.replace("Wholesale bed sheets and duvet sets", "We sell office supplies"), details),
    pages(first, details.replace("Raleigh, NC 27601", "Columbus, OH 43004")),
    pages(first, "<p>Raleigh, NC 27601</p>"),
    pages(first, details.replace(/<a [\s\S]+$/, "").replace("Raleigh, NC 27601", "Raleigh, NC")),
  ];
  assert.deepEqual(rejected.map((p) => readBusinessPages(p, query)), [undefined, undefined, undefined, undefined, undefined]);
  // A contact address on another domain is still read: the retired engine's own scoring rejected it, the Business OS
  // only lists researched prospects for the owner and never mails them (leads.ts).
  const offSite = readBusinessPages(pages(first, details.replace("sample.fixture.test", "outside.fixture.test").replace(/<a href="tel:[^"]+">.*?<\/a>/, "")), query);
  assert.equal(offSite?.email, "owner@outside.fixture.test");
  assert.equal(offSite?.phone, undefined);
});

test("website check: only https store sites are read, robots.txt is obeyed, a redirect off the site ends it, a 429 is a refusal", async () => {
  const site = (routes: Record<string, { status: number; text?: string; location?: string }>): { get: PageGet; asked: string[] } => {
    const asked: string[] = [];
    return { asked, get: async (url) => { asked.push(url.pathname); const r = routes[url.pathname]; return r ? { text: r.text ?? "", status: r.status, ...(r.location ? { location: r.location } : {}) } : { text: "", status: 404 }; } };
  };
  const ok = site({ "/": { status: 200, text: first + '<a href="/contact">Contact</a>' }, "/contact": { status: 200, text: details } });
  const found = await siteChecker(ok.get)("https://parklinen.example.com/", query);
  assert.equal(found?.email, "owner@sample.fixture.test");
  assert.deepEqual(ok.asked, ["/robots.txt", "/", "/contact"]);
  for (const refused of ["http://parklinen.example.com/", "https://www.yelp.com/biz/park", "https://parklinen.test/", "https://parklinen.example.com:8443/", "https://user:pw@parklinen.example.com/"]) {
    assert.equal(await siteChecker(async () => { throw new Error("must not be read"); })(refused, query), undefined, refused);
  }
  const blocked = site({ "/robots.txt": { status: 200, text: "User-agent: *\nDisallow: /" }, "/": { status: 200, text: first } });
  assert.equal(await siteChecker(blocked.get)("https://parklinen.example.com/", query), undefined);
  assert.deepEqual(blocked.asked, ["/robots.txt"]);
  const away = site({ "/": { status: 301, location: "https://elsewhere.example.org/" } });
  assert.equal(await siteChecker(away.get)("https://parklinen.example.com/", query), undefined);
  const busy = site({ "/": { status: 429 } });
  await assert.rejects(siteChecker(busy.get)("https://parklinen.example.com/", query), (e) => e instanceof ProviderError && e.retryAfterMs === 60_000);
});
