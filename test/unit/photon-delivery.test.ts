// Mocked: Photon send, upload and lookup are stubs; no network. A reply is rendered, tracked, retried with the same
// key after an unknown outcome, and only marked delivered when Photon says so.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPhotonDelivery } from "../../src/photon/delivery.ts";
import { createPhotonOutbox, type OutboundContent } from "../../src/photon/outbox.ts";

function setup(script: (n: number) => Promise<{ status: string; id?: string }>) {
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-delivery-")), "p.sqlite"));
  const sent: { chat: string; content: OutboundContent; key: string }[] = [];
  const uploads: string[] = [];
  const warnings: string[] = [];
  let n = 0;
  const delivery = createPhotonDelivery({
    outbox,
    submit: async (chat, content, key) => { sent.push({ chat, content, key }); return script(++n); },
    uploadText: async (_chat, name, text) => { uploads.push(name + ":" + text.length); return "pho_att_1"; },
    lookup: async () => ({ status: "delivered" }),
    warn: (e) => warnings.push(e),
  });
  return { outbox, delivery, sent, uploads, warnings };
}

test("a Markdown reply goes out as plain text, tracked, and is confirmed delivered only by Photon's lookup", async () => {
  const { delivery, sent, outbox } = setup(async () => ({ status: "accepted", id: "pho_msg_9" }));
  assert.deepEqual(await delivery.sendText("chat", "**Done.** See `report.pdf`."), ["accepted"]);
  assert.deepEqual(sent.map((s) => s.content), [{ type: "text", format: "plain", text: "Done. See report.pdf." }]);
  assert.deepEqual(outbox.counts(), { accepted: 1 });
  assert.equal(await delivery.confirmRecent(), 1);
  assert.deepEqual(outbox.counts(), { delivered: 1 });
});

test("an unknown outcome is retried later with the same key; the task is not involved", async () => {
  const { delivery, sent, warnings, outbox } = setup(async (n) => { if (n === 1) throw new Error("timeout"); return { status: "dispatched", id: "m" }; });
  assert.deepEqual(await delivery.sendText("chat", "hello"), ["unknown"]);
  assert.deepEqual(warnings, ["photon_send_unknown"]);
  assert.equal(await delivery.retryPending(), 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.key, sent[1]!.key);
  assert.equal(await delivery.retryPending(), 0, "nothing left to resend");
  assert.deepEqual(outbox.counts(), { dispatched: 1 });
});

test("a refused part throws so the hub can log it; a very long reply becomes a message plus a file", async () => {
  const refused = setup(async () => { throw Object.assign(new Error("bad"), { status: 422 }); });
  await assert.rejects(refused.delivery.sendText("chat", "hi"), /did not accept/);
  const long = setup(async () => ({ status: "dispatched", id: "m" }));
  const text = Array.from({ length: 300 }, (_, i) => `Line ${i} of a long research report.`).join("\n\n");
  assert.deepEqual(await long.delivery.sendText("chat", text), ["dispatched", "dispatched"]);
  assert.equal(long.sent.length, 2);
  assert.match((long.sent[0]!.content as { text: string }).text, /attached file/);
  assert.deepEqual(long.sent[1]!.content, { type: "attachment", attachmentId: "pho_att_1" });
  assert.equal(long.uploads.length, 1);
});

test("stop during a multi-part reply cancels the parts not yet sent (independent review, PR 95)", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { delivery, sent, outbox } = setup(async (n) => { if (n === 1) await gate; return { status: "accepted", id: "m" + n }; });
  const text = ["one ", "two ", "six "].map((w) => w.repeat(600).trim()).join("\n\n");
  const sending = delivery.sendText("chat", text);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(outbox.cancelQueued("chat"), 2);
  release();
  assert.deepEqual(await sending, ["accepted", "cancelled", "cancelled"]);
  assert.equal(sent.length, 1);
});

test("a send refused by IMPEX's own gate is failed, not retried as unknown", async () => {
  const { delivery, outbox } = setup(async () => { throw Object.assign(new Error("not allowed"), { refused: true }); });
  await assert.rejects(delivery.sendText("chat", "hi"), /did not accept/);
  assert.equal(outbox.retryable().length, 0);
});

test("if the full-reply file cannot be uploaded, the whole reply goes as text instead of promising a file", async () => {
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-delivery-")), "p.sqlite"));
  const sent: OutboundContent[] = [];
  const warnings: string[] = [];
  const delivery = createPhotonDelivery({
    outbox, warn: (e) => warnings.push(e),
    submit: async (_chat, content) => { sent.push(content); return { status: "dispatched", id: "m" }; },
    uploadText: async () => { throw new Error("upload down"); },
  });
  const text = Array.from({ length: 300 }, (_, i) => `Line ${i} of a long research report.`).join("\n\n");
  await delivery.sendText("chat", text);
  assert.deepEqual(warnings, ["photon_upload_failed"]);
  assert.ok(sent.length > 3);
  assert.ok(sent.every((c) => c.type === "text" && !/attached file/.test(c.text)));
});

const HOUR = 60 * 60_000;
const none = { failed: 0, unconfirmed: 0 };
/** Photon's answer about a text when it does not know itself whether it went out. */
const LOST = { status: "failed", failureCode: "message_submission_unknown" };

test("E-356: a reply Photon took (202) and then lost track of is reported to the owner once, not resent", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  const sent: string[] = [];
  const delivery = createPhotonDelivery({
    outbox, submit: async (_c, _content, key) => { sent.push(key); return { status: "dispatched", id: "pho_msg_" + sent.length }; },
    uploadText: async () => "a", lookup: async (_c, id) => (id === "pho_msg_1" ? LOST : { status: "delivered" }), warn: () => {},
  });
  await delivery.sendText("chat", "Here is your answer");
  now += 60_000;
  await delivery.sendText("chat", "A later one"); // it arrives, so the line works and the first one may be lost
  await delivery.confirmRecent();
  const notices: string[] = [];
  const notify = async (n: { text: string }) => { notices.push(n.text); };
  now += HOUR - 2 * 60_000;
  assert.deepEqual(await delivery.noticeUndelivered(notify), none, "a late confirmation is still likely");
  now += 2 * 60_000; // over an hour, and Photon still does not know
  assert.deepEqual(await delivery.noticeUndelivered(notify), { failed: 0, unconfirmed: 1 });
  assert.match(notices[0]!, /^I don't know if this text reached you:\n- .*: "Here is your answer"\n/);
  now += 48 * HOUR;
  assert.deepEqual(await delivery.noticeUndelivered(notify), none, "told once");
  assert.equal(await delivery.retryPending(), 0);
  assert.equal(sent.length, 2, "never resent");
});

test("E-356: a part Photon later reports failed is reported once; one it delivered meanwhile is not", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  const says: string[] = [];
  let n = 0;
  const delivery = createPhotonDelivery({
    outbox, submit: async () => ({ status: "dispatched", id: String(n++) }), uploadText: async () => "a", lookup: async (_c, id) => ({ status: says[Number(id)] ?? "dispatched" }), warn: () => {},
  });
  const notices: { title: string; text: string }[] = [];
  const round = async () => { await delivery.confirmRecent(); return delivery.noticeUndelivered(async (x) => { notices.push(x); }); };
  says[0] = "failed";
  await delivery.sendText("chat", "one");
  now += 60_000;
  assert.deepEqual(await round(), { failed: 1, unconfirmed: 0 });
  now += 2 * HOUR;
  assert.deepEqual(await round(), none, "told once");
  says[1] = "delivered";
  await delivery.sendText("chat", "two");
  now += 48 * HOUR;
  assert.deepEqual(await round(), none);
  assert.equal(notices.length, 1);
  // A notice that itself gets stuck does not make another notice, sent as the notifier's channel sends it: the title first.
  await delivery.sendText("chat", notices[0]!.title + "\n\n" + notices[0]!.text);
  says[3] = "delivered";
  now += 60_000;
  await delivery.sendText("chat", "three");
  now += 48 * HOUR;
  assert.deepEqual(await round(), none);
  assert.deepEqual(outbox.counts(), { delivered: 2, dispatched: 1, failed: 1 });
});

test("E-1638: a part Photon holds as 'accepted' (the live case) is neither reported nor sent again when a later one arrived", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  let status = "accepted";
  const delivery = createPhotonDelivery({
    outbox, submit: async () => ({ status, id: "pho_msg_" + status }), uploadText: async () => "a", lookup: async (_c, id) => ({ status: id.slice(8) }), warn: () => {},
  });
  await delivery.sendText("chat", "hello");
  status = "delivered";
  now += 60_000;
  await delivery.sendText("chat", "later");
  now += HOUR;
  const notices: string[] = [];
  assert.deepEqual(await delivery.noticeUndelivered(async (n) => { notices.push(n.text); }), none);
  assert.deepEqual(notices, []);
  assert.equal(await delivery.retryPending(), 0);
  assert.deepEqual(outbox.counts(), { accepted: 1, delivered: 1 }, "and it is not called delivered");
});

test("E-356 (review of PR 126): a part that sat queued a long time and was handed to Photon just now is not reported before the confirm window", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  let down = true, status = "dispatched";
  const delivery = createPhotonDelivery({
    outbox, submit: async () => { if (down) throw new Error("outage"); return { status, id: "pho_msg_" + status }; },
    uploadText: async () => "a", lookup: async (_c, id) => (id === "pho_msg_dispatched" ? LOST : { status: id.slice(8) }), warn: () => {},
  });
  await delivery.sendText("chat", "late reply"); // unknown: the outage
  now += 20 * 60_000;
  down = false;
  assert.equal(await delivery.retryPending(), 1); // handed over now, 20 minutes after it was written
  await delivery.confirmRecent();
  status = "delivered";
  await delivery.sendText("chat", "later");
  const notices: string[] = [];
  now += 50 * 60_000;
  assert.deepEqual(await delivery.noticeUndelivered(async (n) => { notices.push(n.text); }), none, "written 70 minutes ago, handed over 50 minutes ago: inside the confirm window");
  now += 11 * 60_000;
  assert.deepEqual(await delivery.noticeUndelivered(async (n) => { notices.push(n.text); }), { failed: 0, unconfirmed: 1 });
});
