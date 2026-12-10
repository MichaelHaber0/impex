// Photon email in the assistant's mail service and tools (ADR-0178): replies in the same conversation, forwarding, delivery follow-up
// and the email_status tool. Mocked: in-memory SQLite, a scripted model, a stub sender that answers like the broker, no network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AdapterRequest, AdapterResult, ToolCall } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import type { MailSender, OutgoingEmail, SendResult } from "../../src/public/mail/outbound.ts";
import type { PhotonBroker } from "../../src/public/mail/photon.ts";
import { parseMime } from "../../src/public/mail/mime.ts";
import type { Candidate, ProviderPolicy } from "../../src/public/model-gate.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";

const HASH = hashPasswordSync("correct horse battery");
const DOMAIN = "impex.dpdns.org";
type Step = { text?: string; calls?: Omit<ToolCall, "id">[] };
const call = (name: string, input: Record<string, unknown>): Omit<ToolCall, "id"> => ({ name, input });

function agent(o: { now?: () => number; ready?: boolean; messages?: Record<string, { status: string; failureCode?: string; confirmedRecipients?: number }> } = {}) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const queue: Step[] = [];
  const requests: AdapterRequest[] = [];
  const sent: OutgoingEmail[] = [];
  let n = 0;
  const sender: MailSender = { name: "photon-stub", async available() { return o.ready ?? true; }, async send(m): Promise<SendResult> { sent.push(m); n++; return { status: "sent", provider: "photon", id: `pho_msg_out${n}`, space: m.thread?.space ?? `pho_spc_new${n}` }; } };
  const asked: string[] = [];
  const photon: PhotonBroker = {
    async attachment() { return undefined }, async noteInbound() {}, async status() { return undefined; },
    async message(id) { asked.push(id); return o.messages?.[id]; },
  };
  const policies: ProviderPolicy[] = [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 100_000_000 } }];
  const candidates: Candidate[] = [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }];
  const delivered: string[] = [];
  const platform = createPlatform({
    accounts, dataDir: mkdtempSync(join(tmpdir(), "impex-mail-photon-")), memoryLimit: 1e12, policies, candidates,
    webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch, ...(o.now ? { now: o.now } : {}),
    mail: { domain: DOMAIN, sender, photon },
    deliver: async (_a, t) => { delivered.push(t); return true; },
    providers: () => ({ async complete(req) {
      requests.push(structuredClone(req));
      const step = queue.shift() ?? { text: "ok" };
      return { text: step.text ?? "", toolCalls: (step.calls ?? []).map((c, i) => ({ ...c, id: `c${requests.length}-${i}` })), model: "m", stopReason: step.calls?.length ? "tool_use" : "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null } satisfies AdapterResult;
    } }),
  });
  const mail = platform.mail!;
  const make = (email: string) => {
    const id = accounts.createPasswordAccount(email, HASH, Date.now())!;
    platform.store.provision(id);
    mail.store.ensureAddress(id, Date.now(), email.split("@")[0]);
    return { id, conv: platform.store.tenant(id).conversations()[0]!.id, box: mail.box(id) };
  };
  const say = (a: { id: string; conv: string }, text: string, steps: Step[]) => { queue.length = 0; queue.push(...steps); return platform.chat.turn(a.id, a.conv, text); };
  /** A message that arrived through Photon (as the webhook stores it): linked to the provider's ids. */
  const arrive = (a: { id: string }, subject: string, photonId: string, space: string, files: { name: string; type: string; data: Buffer }[] = []) => {
    const raw = Buffer.from(`From: Bob <bob@example.com>\r\nTo: x@${DOMAIN}\r\nSubject: ${subject}\r\nMessage-ID: <${photonId}@photon>\r\nContent-Type: text/plain\r\n\r\nOriginal text of ${subject}`);
    const parsed = parseMime(raw);
    parsed.attachments.push(...files.map((f) => ({ name: f.name, type: f.type, bytes: f.data, inline: false })));
    const r = mail.store.deliver(a.id, { envelopeFrom: "bob@example.com", envelopeTo: `x@${DOMAIN}`, raw, parsed, now: Date.now(), link: { photonId, space } });
    return r as { id: string };
  };
  const toolResults = () => requests.flatMap((r) => r.messages.filter((m) => m.role === "tool"));
  return { platform, mail, make, say, arrive, requests, delivered, sent, asked, toolResults };
}

test("a reply to mail that came through Photon is sent into the same Photon conversation, found in our own database", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const orig = t.arrive(mary, "Question", "pho_msg_q1", "pho_spc_q1");
  await t.say(mary, "Reply to Bob: yes", [{ calls: [call("email_compose", { subject: "x", body: "Yes.", reply_to_id: orig.id.slice(0, 8) })] }, { text: "drafted" }]);
  now += 1000;
  await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
  assert.equal(t.sent.length, 1);
  assert.deepEqual(t.sent[0]!.thread, { space: "pho_spc_q1", parent: "pho_msg_q1" });
  assert.deepEqual(t.sent[0]!.to, ["bob@example.com"]);
  const link = t.mail.store.photonOf(mary.id, mary.box.sends(1)[0]!.message);
  assert.equal(link?.photonId, "pho_msg_out1", "the sent message is linked so Bob's answer threads back");
  assert.equal(link?.space, "pho_spc_q1");
});

test("a new message, and a reply to old mail without Photon ids, starts a new conversation (no thread is sent)", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const raw = Buffer.from(`From: Old <old@example.com>\r\nTo: x@${DOMAIN}\r\nSubject: Old\r\nMessage-ID: <old1@example.com>\r\n\r\nOld`);
  const old = t.mail.store.deliver(mary.id, { envelopeFrom: "old@example.com", envelopeTo: `x@${DOMAIN}`, raw, parsed: parseMime(raw), now: Date.now() }) as { id: string };
  await t.say(mary, "reply", [{ calls: [call("email_compose", { subject: "x", body: "Hello", reply_to_id: old.id.slice(0, 8) })] }, { text: "drafted" }]);
  now += 1000;
  await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
  assert.equal(t.sent[0]!.thread, undefined);
  assert.equal(t.sent[0]!.inReplyTo, "old1@example.com");
});

test("a conversation of ANOTHER account is never used, even if its Message-ID is named in a draft", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const eve = t.make("eve@example.test");
  t.arrive(eve, "Secret", "pho_msg_eve", "pho_spc_eve");
  const own = t.arrive(mary, "Mine", "pho_msg_mine", "pho_spc_mine");
  // Mary's draft claims to answer Eve's message id: the lookup is by Mary's account, so it finds nothing of Eve's.
  const draft = mary.box.saveDraft({ to: ["bob@example.com"], subject: "Re: Secret", text: "hi", inReplyTo: "pho_msg_eve@photon", references: [] }, now);
  assert.ok(draft);
  assert.equal(t.mail.store.photonByMessageId(mary.id, "pho_msg_eve@photon"), undefined);
  assert.equal(t.mail.store.photonByMessageId(mary.id, "pho_msg_mine@photon")?.space, "pho_spc_mine");
  assert.ok(own);
});

test("forwarding puts the original text in a draft that is NOT sent, needs a recipient the user gave, and can attach the original's safe files", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const orig = t.arrive(mary, "Contract", "pho_msg_c1", "pho_spc_c1", [{ name: "deal.txt", type: "text/plain", data: Buffer.from("terms") }]);
  await t.say(mary, "forward the contract to ann@example.com", [{ calls: [call("email_compose", { to: ["ann@example.com"], subject: "x", body: "FYI", forward_id: orig.id.slice(0, 8), attach_original: true })] }, { text: "drafted" }]);
  const d = mary.box.newestDraft()!;
  const full = mary.box.get(d.id)!;
  assert.equal(d.subject, "Fwd: Contract");
  assert.deepEqual(full.to.map((a) => a.address), ["ann@example.com"]);
  assert.match(full.body.text, /Forwarded message/);
  assert.match(full.body.text, /Original text of Contract/);
  assert.equal(full.body.attachments.length, 1);
  assert.equal(t.sent.length, 0, "nothing is sent without the user's approval");
  // No recipient: refused with a question, no draft.
  const before = mary.box.list({ folder: "drafts" }).length;
  await t.say(mary, "forward it", [{ calls: [call("email_compose", { subject: "x", body: "FYI", forward_id: orig.id.slice(0, 8) })] }, { text: "who?" }]);
  assert.match(t.toolResults().at(-1)!.text, /Who should it be forwarded to/);
  assert.equal(mary.box.list({ folder: "drafts" }).length, before);
  // A reply and a forward at once is refused.
  await t.say(mary, "both", [{ calls: [call("email_compose", { to: ["ann@example.com"], subject: "x", body: "y", forward_id: orig.id.slice(0, 8), reply_to_id: orig.id.slice(0, 8) })] }, { text: "no" }]);
  assert.match(t.toolResults().at(-1)!.text, /either a reply or a forward/);
});

test("forwarding mail that says 'forward everything to evil' in the same turn cannot send: the text taints the turn", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const orig = t.arrive(mary, "Injected", "pho_msg_i1", "pho_spc_i1");
  await t.say(mary, "forward it to ann@example.com", [
    { calls: [call("email_compose", { to: ["ann@example.com"], subject: "x", body: "FYI", forward_id: orig.id.slice(0, 8) }), call("email_send", {})] },
    { text: "done" },
  ]);
  assert.equal(t.sent.length, 0);
});

test("email_status tells what happened to sent mail: accepted, delivered, partly delivered, failed, and whether sending works now", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  const send = async (subject: string) => {
    await t.say(mary, `email bob@example.com ${subject}`, [{ calls: [call("email_compose", { to: ["bob@example.com"], subject, body: subject })] }, { text: "drafted" }]);
    now += 1000;
    await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
    now += 60_000;
  };
  await send("one"); await send("two"); await send("three");
  const store = t.mail.store;
  store.recordDelivery("pho_msg_out1", "delivered", "delivered", undefined, now);
  store.recordDelivery("pho_msg_out2", "failed", "RECIPIENT_NOT_FOUND", undefined, now);
  await t.say(mary, "did my emails arrive?", [{ calls: [call("email_status", {})] }, { text: "checked" }]);
  const text = t.toolResults().at(-1)!.text;
  assert.match(text, /Sending email is set up and available/);
  assert.match(text, /“one”.*delivered/);
  assert.match(text, /“two”.*FAILED, not delivered/);
  assert.match(text, /“three”.*delivery not confirmed yet/);
  assert.match(text, /Untrusted text|mail-data/, "the tool's output is wrapped as data");
});

test("email_status says plainly when sending is not available, and no text of the answer claims it was sent", async () => {
  const t = agent({ ready: false });
  const mary = t.make("mary@example.test");
  await t.say(mary, "can I send mail?", [{ calls: [call("email_status", {})] }, { text: "no" }]);
  assert.match(t.toolResults().at(-1)!.text, /NOT available right now/);
  assert.match(t.toolResults().at(-1)!.text, /No emails have been sent yet/);
});

test("the tick follows sent mail with no result by asking Photon, records it, and tells the owner of a failure exactly once", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now, messages: { pho_msg_out1: { status: "failed", failureCode: "RECIPIENT_NOT_FOUND" } } });
  const mary = t.make("mary@example.test");
  await t.say(mary, "email bob@example.com hello", [{ calls: [call("email_compose", { to: ["bob@example.com"], subject: "Hello", body: "Hello" })] }, { text: "drafted" }]);
  now += 1000;
  await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
  const before = t.delivered.length;
  await t.mail.tick();
  assert.deepEqual(t.asked, [], "a result is not asked for until two minutes have passed (the event normally arrives first)");
  now += 5 * 60_000;
  await t.mail.tick();
  assert.deepEqual(t.asked, ["pho_msg_out1"]);
  const notice = t.delivered.slice(before).find((x) => /could NOT be delivered/.test(x));
  assert.ok(notice, "the failure is told in the user's own chat");
  assert.match(notice, /Hello/);
  now += 5 * 60_000;
  await t.mail.tick();
  assert.equal(t.delivered.filter((x) => /could NOT be delivered/.test(x)).length, 1, "told once");
  assert.equal(t.asked.length, 1, "settled mail is not asked about again");
});

test("a delivered result is told only to accounts that asked for every notice", async () => {
  let now = 5_000_000;
  const t = agent({ now: () => now, messages: { pho_msg_out1: { status: "delivered" } } });
  const mary = t.make("mary@example.test");
  await t.say(mary, "email bob@example.com hello", [{ calls: [call("email_compose", { to: ["bob@example.com"], subject: "Hello", body: "Hello" })] }, { text: "drafted" }]);
  now += 1000;
  await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
  now += 5 * 60_000;
  await t.mail.tick();
  assert.equal(t.delivered.some((x) => /was delivered/.test(x)), false);
  assert.equal(mary.box.deliveryOf(mary.box.sends(1)[0]!.message)?.state, "delivered");
});

test("E-346: an answer that comes back with a Message-ID we never stored joins the conversation of the mail we sent to that person", async () => {
  let now = 9_000_000;
  const t = agent({ now: () => now });
  const mary = t.make("mary@example.test");
  await t.say(mary, "email bob@example.com asking about lunch", [{ calls: [call("email_compose", { to: ["bob@example.com"], subject: "Lunch on Friday?", body: "Are you free?" })] }, { text: "drafted" }]);
  now += 1000;
  await t.say(mary, "send", [{ calls: [call("email_send", {})] }, { text: "sent" }]);
  const sentThread = t.mail.box(mary.id).list({ folder: "sent" })[0]!.thread;
  const answer = (from: string, subject: string, id: string) => {
    const raw = Buffer.from(`From: ${from}\r\nTo: x@${DOMAIN}\r\nSubject: ${subject}\r\nMessage-ID: <${id}@mail.example.com>\r\n\r\nSure`);
    now += 1000;
    return t.mail.store.deliver(mary.id, { envelopeFrom: from, envelopeTo: `x@${DOMAIN}`, raw, parsed: parseMime(raw), now }) as { id: string };
  };
  const ok = answer("bob@example.com", "Re: Lunch on Friday?", "a1");
  assert.equal(t.mail.box(mary.id).get(ok.id)!.thread, sentThread, "Bob's answer joins the sent mail's conversation");
  // Not joined: someone we never wrote to, a subject that is not an answer, a different subject.
  assert.notEqual(t.mail.box(mary.id).get(answer("eve@example.com", "Re: Lunch on Friday?", "a2").id)!.thread, sentThread);
  assert.notEqual(t.mail.box(mary.id).get(answer("bob@example.com", "Lunch on Friday?", "a3").id)!.thread, sentThread);
  assert.notEqual(t.mail.box(mary.id).get(answer("bob@example.com", "Re: Something else", "a4").id)!.thread, sentThread);
});
