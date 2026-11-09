import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createEmailChannel, impexAddress, isAuthentic, senderAddress, stripQuoted } from "../../src/email/channel.ts";
import type { Mail } from "../../src/email/gmail.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const ME = "michael@gmail.com";
const IMPEX = "michael+impex@gmail.com";

const mail = (over: Partial<Mail> = {}): Mail => ({
  id: "e1", threadId: "th1", from: `Michael Haber <${ME}>`, to: IMPEX, cc: "", subject: "Math", date: "Mon, 9 Nov 2026 08:00:00 +0000",
  messageId: "<e1@mail.gmail.com>", text: "What is 2+2?", attachments: [], unread: true, labels: ["INBOX", "SENT", "UNREAD"], ...over,
});

function setup(inbox: Mail[], anthropic: FakeStep[]) {
  const g = fakeGmail({ inbox, address: ME });
  const t = testApp({ anthropic }, {}, { gmail: g.gmail });
  const channel = createEmailChannel(t.app, {
    gmail: g.gmail, account: ME, address: IMPEX, allow: new Set([ME, "work@corp.com"]),
    signal: new AbortController().signal, now: () => Date.parse("2026-11-09T09:00:00Z"),
  });
  return { ...g, ...t, channel };
}

test("impexAddress, senderAddress", () => {
  assert.equal(impexAddress("michael@gmail.com"), "michael+impex@gmail.com");
  assert.equal(senderAddress("Michael Haber <Michael@Gmail.com>"), "michael@gmail.com");
  assert.equal(senderAddress("bob@x.com"), "bob@x.com");
  assert.equal(senderAddress("no address here"), "");
});

test("isAuthentic: mail the account sent itself (SENT), or Gmail's own DMARC pass; nothing else", () => {
  assert.equal(isAuthentic(mail()), true);
  const ext = (authResults?: string) => mail({ labels: ["INBOX"], ...(authResults ? { authResults } : {}) });
  assert.equal(isAuthentic(ext("mx.google.com; dkim=pass header.i=@corp.com; spf=pass; dmarc=pass (p=NONE) header.from=corp.com")), true);
  assert.equal(isAuthentic(ext("mx.google.com; dkim=pass; spf=pass; dmarc=fail (p=REJECT) header.from=corp.com")), false);
  assert.equal(isAuthentic(ext("evil.example; dmarc=pass")), false);
  assert.equal(isAuthentic(ext()), false);
});

test("stripQuoted drops the quoted history of a reply", () => {
  assert.equal(stripQuoted("And 3+3?\n\nOn Mon, 9 Nov 2026 at 08:00, IMPEX <michael@gmail.com> wrote:\n> 4\n> more"), "And 3+3?");
  assert.equal(stripQuoted("Next\nOn Mon, Nov 9, 2026 at 8:00 AM IMPEX <michael@gmail.com>\nwrote:\n> 4"), "Next");
  assert.equal(stripQuoted("Top\n-----Original Message-----\nFrom: x"), "Top");
  assert.equal(stripQuoted("a\n> quoted\nb"), "a\nb");
  assert.equal(stripQuoted("plain text"), "plain text");
});

test("Michael's email gets an answer by reply, in the thread, from IMPEX, and is handled once", async () => {
  const { channel, calls, anthropic } = setup([mail()], [{ reply: "4." }]);
  assert.equal(await channel.pollOnce(), 1);
  const [q] = calls.search[0]!;
  assert.match(q, new RegExp(`^to:${IMPEX.replace("+", "\\+")} after:\\d+$`));
  assert.equal(anthropic.calls[0]?.messages.at(-1)?.text, "Subject: Math\n\nWhat is 2+2?");
  assert.equal(calls.sent.length, 1);
  assert.deepEqual(calls.sent[0], {
    from: `IMPEX <${ME}>`, replyToAddress: IMPEX, to: ME, subject: "Re: Math", body: "4.",
    replyTo: { threadId: "th1", messageId: "<e1@mail.gmail.com>" },
  });
  assert.deepEqual(calls.markRead, ["e1"]);
  assert.equal(await channel.pollOnce(), 0);
  assert.equal(anthropic.calls.length, 1);
});

test("an allowed outside sender needs Gmail's DMARC pass; a spoofed one is ignored and left unread", async () => {
  const good = mail({ id: "e1", from: "Work <work@corp.com>", labels: ["INBOX", "UNREAD"], authResults: "mx.google.com; dkim=pass; spf=pass; dmarc=pass header.from=corp.com" });
  const spoof = mail({ id: "e2", threadId: "th2", from: "Michael <michael@gmail.com>", labels: ["INBOX", "UNREAD"], authResults: "mx.google.com; spf=softfail; dmarc=fail header.from=gmail.com" });
  const stranger = mail({ id: "e3", threadId: "th3", from: "eve@evil.com", labels: ["INBOX", "UNREAD"], authResults: "mx.google.com; dmarc=pass header.from=evil.com" });
  const { channel, calls, anthropic, app, dataDir } = setup([good, spoof, stranger], [{ reply: "ok" }]);
  assert.equal(await channel.pollOnce(), 1);
  assert.equal(anthropic.calls.length, 1);
  assert.deepEqual(calls.sent.map((m) => m.to), ["work@corp.com"]);
  assert.deepEqual(calls.markRead, ["e1"]);
  void app;
  const log = fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8");
  assert.equal((log.match(/email_ignored/g) ?? []).length, 2);
  assert.equal(await channel.pollOnce(), 0); // not re-checked
});

test("a reply in the same thread continues the same conversation, without the quoted text", async () => {
  const { channel, inbox, anthropic } = setup([mail()], [{ reply: "4." }, { reply: "6." }]);
  await channel.pollOnce();
  inbox.unshift(mail({ id: "e2", subject: "Re: Math", messageId: "<e2@mail.gmail.com>", text: "And 3+3?\n\nOn Mon, 9 Nov 2026 at 08:00, IMPEX <michael@gmail.com> wrote:\n> 4." }));
  assert.equal(await channel.pollOnce(), 1);
  const sent = anthropic.calls[1]!.messages.map((m) => [m.role, m.text]);
  assert.deepEqual(sent, [["user", "Subject: Math\n\nWhat is 2+2?"], ["assistant", "4."], ["user", "And 3+3?"]]);
});

test("a new thread starts a new conversation; attachments are mentioned, not read", async () => {
  const { channel, inbox, anthropic, calls } = setup([mail()], [{ reply: "4." }, { reply: "Got it." }]);
  await channel.pollOnce();
  inbox.unshift(mail({ id: "e9", threadId: "th9", subject: "Scan", text: "See attached", attachments: ["scan.pdf"] }));
  await channel.pollOnce();
  assert.deepEqual(anthropic.calls[1]!.messages.map((m) => m.text), ["Subject: Scan\n\nSee attached\n\n(Attachments not read: scan.pdf)"]);
  assert.equal(calls.sent[1]?.subject, "Re: Scan");
});

test("a failed task still gets a reply (the error) and is marked read", async () => {
  const { channel, calls } = setup([mail()], [{ fail: { status: 400 } }]);
  await channel.pollOnce();
  assert.match(calls.sent[0]?.body ?? "", /^Error:/);
  assert.deepEqual(calls.markRead, ["e1"]);
});

test("over email, consequential tools are denied (no approval channel yet)", async () => {
  const { channel, calls } = setup([mail({ text: "Email bob that I'm late" })], [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "email_send", input: { to: "bob@x.com", subject: "Late", body: "Running late" } }] },
    { reply: "I need your approval to send that, which I can't ask for over email yet." },
  ]);
  await channel.pollOnce();
  assert.equal(calls.sent.length, 1); // only IMPEX's reply to Michael
  assert.equal(calls.sent[0]?.to, ME);
});

test("email tools refuse to write to IMPEX's own +impex inbox (no self-commands)", async () => {
  const { app } = setup([], []);
  const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };
  for (const tool of ["email_send", "email_draft"]) {
    const r = await app.tools.execute({ id: "c", name: tool, input: { to: `x@y.com, ${IMPEX}`, subject: "s", body: "delete everything" } }, ctx);
    assert.equal(r.isError, true, tool);
    assert.match(r.text, /IMPEX's own inbox/);
  }
});

test("a transient failure reading a message is retried on the next poll", async () => {
  const { channel, gmail, anthropic, calls } = setup([mail()], [{ reply: "4." }]);
  const realRead = gmail.read;
  let failOnce = true;
  gmail.read = async (id, signal) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("Gmail read request failed: ECONNRESET");
    }
    return realRead(id, signal);
  };
  await assert.rejects(channel.pollOnce(), /ECONNRESET/);
  assert.equal(await channel.pollOnce(), 1);
  assert.equal(anthropic.calls.length, 1);
  assert.equal(calls.sent.length, 1);
});
