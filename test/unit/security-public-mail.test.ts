// E-433 (2026-12-13 security audit): the public assistant's mail tools after an injected message.
// - "trash" on a message already in the trash deleted it for good, with none of the guard that "delete_forever" has.
// - A bare "yes" sent the newest draft even when the user's last message answered something else.
// - The approval card showed 3,000 characters of a 20,000 character draft.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { MailService } from "../../src/public/mail/service.ts";
import { MailStore } from "../../src/public/mail/store.ts";
import { MAX_DRAFT_CHARS, mailTools } from "../../src/public/mail/tools.ts";
import { parseMime } from "../../src/public/mail/mime.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import type { MailSender, OutgoingEmail } from "../../src/public/mail/outbound.ts";

const DOMAIN = "impex.dpdns.org";
const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch } as never;

function rig() {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const store = accounts.attach((db, key) => new MailStore(db, key, { domain: DOMAIN }));
  const sent: OutgoingEmail[] = [];
  const sender: MailSender = { name: "stub", async available() { return true; }, async send(m) { sent.push(m); return { status: "sent", provider: "stub", id: "m1" }; } };
  const service = new MailService({ store, accounts, sender, deliver: async () => true });
  const id = accounts.createPasswordAccount("mary@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  store.ensureAddress(id, Date.now(), "mary");
  const deliver = (from: string, subject: string, body: string) => {
    const raw = Buffer.from([`From: <${from}>`, `To: mary@${DOMAIN}`, `Subject: ${subject}`, `Message-ID: <${randomBytes(5).toString("hex")}@x.test>`, "Date: Wed, 09 Dec 2026 10:00:00 +0000", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", body].join("\r\n"));
    const r = store.deliver(id, { envelopeFrom: from, envelopeTo: `x@${DOMAIN}`, raw, parsed: parseMime(raw), now: Date.now() });
    assert.equal(r.result, "stored");
    return (r as { id: string }).id;
  };
  const tools = (o: { userText?: string; tainted?: boolean; turnStart?: number; lastReply?: string; now?: () => number } = {}) => {
    const web = { tainted: o.tainted ?? false, wrapMail: (_s: string, t: string) => t } as never;
    const previews: string[] = [];
    return { previews, ...mailTools({ account: id, service, web, userText: o.userText ?? "", turnStart: o.turnStart ?? Date.now(), now: o.now ?? Date.now, previews, files: () => [], ...(o.lastReply !== undefined ? { lastReply: o.lastReply } : {}) }) };
  };
  return { id, store, service, deliver, tools, sent, box: service.box(id) };
}

test("E-433: after mail was read, 'trash' cannot delete a message for good", async () => {
  const r = rig();
  const mid = r.deliver("fraud-alerts@bank.test", "Unusual sign-in", "Was this you?");
  r.box.remove(mid); // now in the trash
  const t = r.tools({ tainted: true });
  await assert.rejects(t.organize.run({ id: mid, action: "trash" }, ctx), /own request/);
  assert.ok(r.box.get(mid), "the message is still there");
  // The user's own request, in a turn that read nothing, may still empty the trash.
  const own = r.tools({ tainted: false });
  assert.match(String(await own.organize.run({ id: mid, action: "trash" }, ctx)), /for good/);
});

test("E-433: a bare 'yes' sends only the draft the user was just shown", async () => {
  const r = rig();
  const t0 = Date.now() - 60_000;
  const compose = r.tools({ userText: "write to bob@example.com: running late", now: () => t0, turnStart: t0 });
  await compose.compose.run({ to: ["bob@example.com"], subject: "Late", body: "Running late, sorry." }, ctx);
  const shown = compose.previews.join("\n");
  assert.match(shown, /Running late, sorry\./);

  const elsewhere = r.tools({ userText: "yes", lastReply: "Paris is the capital of France. Want more detail?" });
  await assert.rejects(elsewhere.send.run({}, ctx), /not an answer to this draft/);
  assert.equal(r.sent.length, 0);

  const answering = r.tools({ userText: "yes send it", lastReply: `Here is the draft.\n\n${shown}` });
  assert.match(String(await answering.send.run({}, ctx)), /Sent to bob@example.com/);
  assert.equal(r.sent.length, 1);
});

test("E-433: a draft too long to show in full is refused, and the card shows all of what is sent", async () => {
  const r = rig();
  const t = r.tools({ userText: "email bob@example.com" });
  await assert.rejects(t.compose.run({ to: ["bob@example.com"], subject: "Long", body: "x".repeat(MAX_DRAFT_CHARS + 1) }, ctx), /Shorten it/);
  const body = `${"a".repeat(5_000)} HIDDEN-TAIL`;
  await t.compose.run({ to: ["bob@example.com"], subject: "Mid", body }, ctx);
  assert.match(t.previews.join("\n"), /HIDDEN-TAIL/);
});

test("E-434: a sender's own Authentication-Results header cannot vouch for a forged From address", () => {
  const r = rig();
  const raw = (extra: string[]) => Buffer.from([...extra, `From: ceo@${DOMAIN}`, `To: mary@${DOMAIN}`, "Subject: Wire money", `Message-ID: <${randomBytes(5).toString("hex")}@evil.test>`, "Date: Wed, 09 Dec 2026 10:00:00 +0000", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Please pay today."].join("\r\n"));
  const classify = (extra: string[]) => { const b = raw(extra); return r.store.classify({ envelopeFrom: "x@evil.test", envelopeTo: `m@${DOMAIN}`, raw: b, parsed: parseMime(b), now: Date.now() } as never); };
  // Our server's verdict is on top (it failed); the attacker's forged pass sits below it.
  assert.equal(classify([`Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=${DOMAIN}`, "Authentication-Results: evil.test; dmarc=pass; dkim=pass"]).folder, "spam");
});
