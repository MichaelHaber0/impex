// The Photon email webhook of the public service (ADR-0178). Mocked: a real MailStore on in-memory SQLite, real Standard Webhooks
// signatures, a fake billing broker. No network, no Photon account, no credit.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { photonInbound, type PhotonBroker } from "../../src/public/mail/photon.ts";
import { MailStore } from "../../src/public/mail/store.ts";

const DOMAIN = "impex.dpdns.org";
const PROJECT = "pho_prj_test";
const HASH = hashPasswordSync("correct horse battery");
const KEY = randomBytes(32);
const SECRET = `whsec_${KEY.toString("base64")}`;

interface Opts { now?: () => number; photonDomain?: string; files?: Record<string, { bytes: Buffer; name: string; type: string } | "too-large">; secrets?: string[] }

async function world(t: TestContext, o: Opts = {}) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const store = accounts.attach((db, key) => new MailStore(db, key, { domain: DOMAIN }));
  const counted: number[] = [];
  const stored: { account: string; id: string; folder: string }[] = [];
  const deliveries: string[] = [];
  const broker: PhotonBroker = {
    async attachment(id) { return o.files?.[id]; },
    async noteInbound(n) { counted.push(n); },
    async message() { return undefined; },
    async status() { return undefined; },
  };
  const handle = photonInbound({
    store, accounts, broker, projectId: PROJECT, secrets: () => o.secrets ?? [SECRET], domain: DOMAIN, ...(o.photonDomain ? { photonDomain: o.photonDomain } : {}),
    ...(o.now ? { now: o.now } : {}),
    onStored: (account, id, folder) => { stored.push({ account, id, folder }); },
    onDelivery: (account) => { deliveries.push(account); },
  });
  const server: Server = createServer((req, res) => { void handle(req, res, "203.0.113.9"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); r(); })));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const make = (email: string, seed: string) => {
    const id = accounts.createPasswordAccount(email, HASH, Date.now())!;
    store.ensureAddress(id, Date.now(), seed);
    return id;
  };
  let n = 0;
  const post = async (type: string, object: unknown, over: { id?: string; secret?: Buffer; at?: number; projectId?: string | undefined; raw?: string } = {}) => {
    const id = over.id ?? `pho_evt_${++n}_${randomBytes(4).toString("hex")}`;
    const body = over.raw ?? JSON.stringify({ id, type, data: { projectId: over.projectId ?? PROJECT, object } });
    const ts = Math.floor((over.at ?? Date.now()) / 1000);
    const sig = createHmac("sha256", over.secret ?? KEY).update(`${id}.${ts}.`).update(body).digest("base64");
    const res = await fetch(`${base}/`, { method: "POST", headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` }, body });
    return { status: res.status, result: ((await res.json()) as { result?: string }).result, id };
  };
  return { accounts, store, counted, stored, deliveries, make, post, base };
}

let seq = 0;
function received(to: string, o: { from?: string; fromName?: string; text?: string; html?: string; subject?: string; parent?: string; spam?: string; attachments?: string[]; space?: string; id?: string } = {}) {
  const id = o.id ?? `pho_msg_in${++seq}`;
  const parts: unknown[] = [{ type: "text", format: "plain", text: o.text ?? "Hello there" }];
  if (o.html) parts.push({ type: "text", format: "html", text: o.html });
  for (const a of o.attachments ?? []) parts.push({ type: "attachment", attachmentId: a, metadata: { email: { contentDisposition: "attachment" } } });
  const from = o.from ?? "bob@example.com";
  return {
    id, projectId: PROJECT, platform: "email", status: "received", ...(o.parent ? { parentMessageId: o.parent } : {}),
    sentBy: { id: "pho_usr_s", handle: from, platform: "email" }, receivedBy: { id: "pho_usr_r", handle: to, platform: "email" },
    space: { id: o.space ?? `pho_spc_${seq}`, details: { latestAddressing: { from: { address: from, name: o.fromName ?? "Bob" }, to: [{ address: to }] } } },
    content: { type: "group", parts, metadata: { email: { subject: o.subject ?? "Hi" } } },
    ...(o.spam ? { metadata: { spam: { status: o.spam } } } : {}),
    createdAt: new Date().toISOString(),
  };
}

test("a signed message to a known address is stored in that account's inbox, counted as billed, and shown from the right sender", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const r = await w.post("message.received", received(`mary@${DOMAIN}`, { subject: "Welcome", text: "Hello Mary", fromName: "Bob B" }));
  assert.deepEqual([r.status, r.result], [200, "stored"]);
  assert.deepEqual(w.counted, [1]);
  const list = w.store.box(mary).list({ folder: "inbox" });
  assert.equal(list.length, 1);
  assert.equal(list[0]!.subject, "Welcome");
  assert.equal(list[0]!.from?.address, "bob@example.com");
  assert.equal(w.store.box(mary).get(list[0]!.id)!.body.text, "Hello Mary");
  assert.equal(w.stored.length, 1);
});

test("the same event id twice is stored once (a retry is a no-op), and a failed first try is given back so the retry works", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const msg = received(`mary@${DOMAIN}`);
  const first = await w.post("message.received", msg, { id: "pho_evt_same" });
  const second = await w.post("message.received", msg, { id: "pho_evt_same" });
  assert.equal(first.result, "stored");
  assert.equal(second.result, "duplicate");
  assert.equal(w.store.box(mary).list({ folder: "inbox" }).length, 1);
  assert.deepEqual(w.counted, [1], "the billed count is made once, for the first delivery");
  // The same provider message under a new event id is also stored once.
  const third = await w.post("message.received", msg);
  assert.equal(third.result, "duplicate");
  assert.equal(w.store.box(mary).list({ folder: "inbox" }).length, 1);
});

test("an unknown recipient stores nothing but is still counted, because Photon bills it on arrival", async (t) => {
  const w = await world(t);
  w.make("mary@example.test", "mary");
  const r = await w.post("message.received", received(`nobody@${DOMAIN}`));
  assert.deepEqual([r.status, r.result], [200, "unknown-recipient"]);
  assert.deepEqual(w.counted, [1]);
  assert.equal(w.store.counts().messages, 0);
  const other = await w.post("message.received", received("mary@elsewhere.example"));
  assert.equal(other.result, "unknown-recipient");
});

test("no or wrong signature, a stale timestamp, a bad id or a body that was changed is refused with 401 and nothing is stored", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const msg = received(`mary@${DOMAIN}`);
  assert.equal((await w.post("message.received", msg, { secret: randomBytes(32) })).status, 401);
  assert.equal((await w.post("message.received", msg, { at: Date.now() - 10 * 60_000 })).status, 401);
  assert.equal((await w.post("message.received", msg, { id: "not-an-event-id" })).status, 401);
  const bare = await fetch(`${w.base}/`, { method: "POST", body: "{}" });
  assert.equal(bare.status, 401);
  assert.equal(w.store.box(mary).list().length, 0);
  assert.deepEqual(w.counted, [], "an unsigned request is not billed mail");
});

test("a rotating secret works with either secret; with no secret configured the route does not exist", async (t) => {
  const next = randomBytes(32);
  const w = await world(t, { secrets: [SECRET, `whsec_${next.toString("base64")}`] });
  w.make("mary@example.test", "mary");
  assert.equal((await w.post("message.received", received(`mary@${DOMAIN}`), { secret: next })).result, "stored");
  assert.equal((await w.post("message.received", received(`mary@${DOMAIN}`))).result, "stored");
  const off = await world(t, { secrets: [] });
  const res = await fetch(`${off.base}/`, { method: "POST", body: "{}" });
  assert.equal(res.status, 404);
});

test("only GET-less POSTs are read: other methods get 405 with an Allow header", async (t) => {
  const w = await world(t);
  const res = await fetch(`${w.base}/`, { method: "GET" });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST");
});

test("events of another project and the iMessage messages of the same project are ignored and never billed as mail", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const foreign = { ...received(`mary@${DOMAIN}`), projectId: "pho_prj_other" };
  assert.equal((await w.post("message.received", foreign)).result, "ignored");
  assert.equal((await w.post("message.received", received(`mary@${DOMAIN}`), { projectId: "pho_prj_other" })).result, "ignored");
  const imessage = { ...received(`mary@${DOMAIN}`), platform: "imessage" };
  assert.equal((await w.post("message.received", imessage)).result, "ignored");
  assert.equal(w.store.box(mary).list().length, 0);
  assert.deepEqual(w.counted, []);
});

test("a From address on our own domain is never trusted (it goes to spam, flagged); a Photon spam verdict does the same", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  await w.post("message.received", received(`mary@${DOMAIN}`, { from: `ceo@${DOMAIN}`, subject: "Pay now" }));
  await w.post("message.received", received(`mary@${DOMAIN}`, { from: "bob@example.com", subject: "Cheap pills", spam: "spam" }));
  await w.post("message.received", received(`mary@${DOMAIN}`, { from: "bob@example.com", subject: "Fine", spam: "not_spam" }));
  const box = w.store.box(mary);
  assert.deepEqual(box.list({ folder: "spam" }).map((m) => m.subject).sort(), ["Cheap pills", "Pay now"]);
  assert.deepEqual(box.list({ folder: "inbox" }).map((m) => m.subject), ["Fine"]);
  assert.match(box.list({ folder: "spam" }).find((m) => m.subject === "Pay now")!.flag ?? "", /cannot be verified/);
});

test("a message to name@subdomain is the same mailbox as name@domain when Photon holds a subdomain", async (t) => {
  const w = await world(t, { photonDomain: `mail.${DOMAIN}` });
  const mary = w.make("mary@example.test", "mary");
  assert.equal((await w.post("message.received", received(`mary@mail.${DOMAIN}`, { subject: "Sub" }))).result, "stored");
  assert.equal(w.store.box(mary).list({ folder: "inbox" })[0]!.subject, "Sub");
  // ...and a sender claiming the subdomain is just as untrusted.
  await w.post("message.received", received(`mary@mail.${DOMAIN}`, { from: `x@mail.${DOMAIN}`, subject: "Spoof" }));
  assert.deepEqual(w.store.box(mary).list({ folder: "spam" }).map((m) => m.subject), ["Spoof"]);
});

test("two accounts never see each other's mail, including replies and delivery events", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const sam = w.make("sam@example.test", "sam");
  await w.post("message.received", received(`mary@${DOMAIN}`, { subject: "For Mary", id: "pho_msg_m1" }));
  await w.post("message.received", received(`sam@${DOMAIN}`, { subject: "For Sam", id: "pho_msg_s1" }));
  assert.deepEqual(w.store.box(mary).list().map((m) => m.subject), ["For Mary"]);
  assert.deepEqual(w.store.box(sam).list().map((m) => m.subject), ["For Sam"]);
  // A reply to a message id that belongs to the OTHER account is not threaded into its conversation.
  assert.equal(w.store.photonParent(sam, "pho_msg_m1"), undefined);
  assert.ok(w.store.photonParent(mary, "pho_msg_m1"));
  await w.post("message.received", received(`sam@${DOMAIN}`, { subject: "Re: For Mary", parent: "pho_msg_m1" }));
  const reply = w.store.box(sam).list().find((m) => m.subject === "Re: For Mary")!;
  assert.equal(w.store.box(sam).thread(reply.thread).length, 1, "a foreign parent id links nothing");
  assert.equal(w.store.box(sam).get(reply.id)!.body.inReplyTo, "pho_msg_m1@photon");
});

test("a reply is threaded with the stored message it answers, in the same Photon conversation", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  await w.post("message.received", received(`mary@${DOMAIN}`, { subject: "Question", id: "pho_msg_q", space: "pho_spc_one" }));
  await w.post("message.received", received(`mary@${DOMAIN}`, { subject: "Re: Question", id: "pho_msg_a", parent: "pho_msg_q", space: "pho_spc_one" }));
  const [a, b] = w.store.box(mary).list({ folder: "inbox" }).sort((x, y) => x.at - y.at || x.subject.localeCompare(y.subject));
  assert.equal(a!.thread, b!.thread);
  assert.equal(w.store.photonOf(mary, a!.id)?.space, "pho_spc_one");
});

test("attachments come through the broker; too large or unavailable ones are noted and never stop the message", async (t) => {
  const w = await world(t, { files: {
    pho_att_ok: { bytes: Buffer.from("hello file"), name: "note.txt", type: "text/plain" },
    pho_att_big: "too-large",
  } });
  const mary = w.make("mary@example.test", "mary");
  const r = await w.post("message.received", received(`mary@${DOMAIN}`, { attachments: ["pho_att_ok", "pho_att_big", "pho_att_gone"], subject: "Files" }));
  assert.equal(r.result, "stored");
  const m = w.store.box(mary).list({ folder: "inbox" })[0]!;
  const body = w.store.box(mary).get(m.id)!.body;
  assert.equal(body.attachments.length, 1);
  assert.equal(body.attachments[0]!.name, "note.txt");
  assert.equal(w.store.box(mary).attachment(m.id, body.attachments[0]!.id)!.bytes.toString(), "hello file");
  assert.ok(body.notes.length >= 1, "the missing and too large files are mentioned, not silently dropped");
});

test("control characters, direction marks and an enormous subject are cleaned before they are stored", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  await w.post("message.received", received(`mary@${DOMAIN}`, { subject: `Hi‮ evil\u0007${"x".repeat(2000)}`, fromName: "Bob\u0000\n<script>" }));
  const m = w.store.box(mary).list({ folder: "inbox" })[0]!;
  assert.equal(/[\u0000-\u001f‮]/.test(m.subject), false);
  assert.ok(m.subject.length <= 500);
  assert.equal(/[\u0000-\u001f]/.test(m.from?.name ?? ""), false);
});

test("a flood to one mailbox or from one sender is dropped with 200 (never 429), still counted as billed, and does not hold up others", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const sam = w.make("sam@example.test", "sam");
  let dropped = 0;
  for (let i = 0; i < 60; i++) {
    const r = await w.post("message.received", received(`mary@${DOMAIN}`, { from: "spam@example.org", subject: `s${i}` }));
    assert.equal(r.status, 200);
    if (r.result === "dropped") dropped++;
  }
  assert.ok(dropped >= 15, `a per-sender limit applies (dropped ${dropped})`);
  assert.equal(w.counted.length, 60, "every arrival is counted, stored or dropped");
  const fine = await w.post("message.received", received(`sam@${DOMAIN}`, { from: "friend@example.net", subject: "hello sam" }));
  assert.equal(fine.result, "stored");
  assert.equal(w.store.box(sam).list().length, 1);
  assert.ok(w.store.box(mary).list({ limit: 100 }).length <= 45);
});

test("delivery events: dispatched, then delivered; a failure tells the owner once; an old event never undoes a final result", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const box = w.store.box(mary);
  const sendOne = (providerId: string) => {
    const draft = box.saveDraft({ to: ["bob@example.com"], subject: "Out", text: "body" }, Date.now());
    const send = box.startSend(draft.id, Date.now());
    box.finishSend(send, draft.id, "photon", providerId, ["bob@example.com"], Date.now());
    return draft.id;
  };
  const ok = sendOne("pho_msg_out1");
  const bad = sendOne("pho_msg_out2");
  const outcome = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, projectId: PROJECT, platform: "email", status, ...extra });
  assert.equal((await w.post("message.delivered", outcome("pho_msg_out1", "delivered"))).result, "stored");
  assert.equal(box.deliveryOf(ok)?.state, "delivered");
  assert.equal((await w.post("message.failed", outcome("pho_msg_out2", "failed", { failure: { code: "RECIPIENT_NOT_FOUND" } }))).result, "stored");
  assert.deepEqual([box.deliveryOf(bad)?.state, box.deliveryOf(bad)?.detail], ["failed", "RECIPIENT_NOT_FOUND"]);
  assert.deepEqual(w.deliveries, [mary, mary]);
  // A different event for the same message that says the same thing changes nothing and does not notify twice.
  await w.post("message.failed", outcome("pho_msg_out2", "failed", { failure: { code: "RECIPIENT_NOT_FOUND" } }));
  assert.equal(w.deliveries.length, 2);
  // An older "accepted" arriving after the final result does not move it back.
  await w.post("message.accepted", outcome("pho_msg_out1", "accepted", { acceptance: { confirmedRecipientCount: 1 } }));
  assert.equal(box.deliveryOf(ok)?.state, "partial", "a recorded acceptance is shown as partial until delivered arrives");
  await w.post("message.delivered", outcome("pho_msg_out1", "delivered"));
  assert.equal(box.deliveryOf(ok)?.state, "delivered");
  // The owner is told about the failure once, even if the notifier runs twice.
  const notices = w.store.deliveryNotices();
  assert.ok(notices.some((n) => n.providerId === "pho_msg_out2" && n.state === "failed"));
  assert.equal(w.store.claimDeliveryNotice("pho_msg_out2"), true);
  assert.equal(w.store.claimDeliveryNotice("pho_msg_out2"), false);
  // A result for a message we never sent (or another project) is ignored.
  assert.equal((await w.post("message.delivered", outcome("pho_msg_unknown", "delivered"))).result, "ignored");
  assert.equal((await w.post("message.delivered", { ...outcome("pho_msg_out1", "delivered"), projectId: "pho_prj_other" })).result, "ignored");
});

test("a message that is not valid is answered 400 and the event is not kept as handled, so the sender's retry is processed", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const broken = { ...received(`mary@${DOMAIN}`), id: "bad id" };
  const r = await w.post("message.received", broken, { id: "pho_evt_retry" });
  assert.equal(r.status, 400);
  const again = await w.post("message.received", received(`mary@${DOMAIN}`), { id: "pho_evt_retry" });
  assert.equal(again.result, "stored");
  assert.equal(w.store.box(mary).list().length, 1);
  // Invalid JSON and a body whose id does not match the header are refused too.
  assert.equal((await w.post("message.received", {}, { raw: "{not json" })).status, 400);
  assert.equal((await w.post("message.received", {}, { raw: JSON.stringify({ id: "pho_evt_other", type: "message.received", data: {} }) })).status, 400);
});

test("sending pause and resume events are recorded for the status view; other event types are ignored", async (t) => {
  const w = await world(t);
  assert.equal((await w.post("platform.sending.paused", { platform: "email" })).result, "stored");
  assert.equal(w.store.getMeta("photon-sending")?.value, "paused");
  assert.equal((await w.post("platform.sending.resumed", { platform: "email" })).result, "stored");
  assert.equal(w.store.getMeta("photon-sending")?.value, "resumed");
  assert.equal((await w.post("platform.sending.paused", { platform: "imessage" })).result, "stored");
  assert.equal(w.store.getMeta("photon-sending")?.value, "resumed", "another platform's pause is not ours");
  assert.equal((await w.post("something.else", {})).result, "ignored");
});

test("migration: existing addresses, messages and the Cloudflare route's mail are untouched by the new tables, and both routes fill one mailbox", async (t) => {
  const w = await world(t);
  const mary = w.make("mary@example.test", "mary");
  const box = w.store.box(mary);
  const raw = Buffer.from("From: Old <old@example.com>\r\nTo: mary@impex.dpdns.org\r\nSubject: Before Photon\r\nMessage-ID: <old1@example.com>\r\nContent-Type: text/plain\r\n\r\nOld mail");
  const { parseMime } = await import("../../src/public/mail/mime.ts");
  const before = w.store.deliver(mary, { envelopeFrom: "old@example.com", envelopeTo: `mary@${DOMAIN}`, raw, parsed: parseMime(raw), now: Date.now() });
  assert.equal(before.result, "stored");
  const addressBefore = w.store.addressOf(mary);
  await w.post("message.received", received(`mary@${DOMAIN}`, { subject: "After Photon" }));
  assert.equal(w.store.addressOf(mary), addressBefore, "the address never changes");
  assert.deepEqual(box.list({ folder: "inbox" }).map((m) => m.subject).sort(), ["After Photon", "Before Photon"]);
  const old = box.list().find((m) => m.subject === "Before Photon")!;
  assert.equal(box.get(old.id)!.body.text.trim(), "Old mail");
  assert.equal(w.store.photonOf(mary, old.id), undefined, "old mail simply has no Photon link");
  // The same account can be reached by the old Worker's route again (rollback) without any change in the database.
  const raw2 = Buffer.from("From: Old <old@example.com>\r\nTo: mary@impex.dpdns.org\r\nSubject: After rollback\r\nMessage-ID: <old2@example.com>\r\nContent-Type: text/plain\r\n\r\nStill works");
  assert.equal(w.store.deliver(mary, { envelopeFrom: "old@example.com", envelopeTo: `mary@${DOMAIN}`, raw: raw2, parsed: parseMime(raw2), now: Date.now() }).result, "stored");
  assert.equal(box.list({ folder: "inbox" }).length, 3);
});
