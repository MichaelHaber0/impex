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

test("E-356: a reply Photon took (202) that never reaches the phone is reported to the owner once, not resent", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  const sent: string[] = [];
  let looked: string = "dispatched";
  const delivery = createPhotonDelivery({
    outbox, submit: async (_c, _content, key) => { sent.push(key); return { status: "dispatched", id: "pho_msg_1" }; },
    uploadText: async () => "a", lookup: async () => ({ status: looked }), warn: () => {},
  });
  await delivery.sendText("chat", "Here is your answer");
  const notices: string[] = [];
  const notify = async (t: string) => { notices.push(t); };
  now += 9 * 60_000;
  assert.equal(await delivery.noticeUndelivered(notify), 0, "still inside the confirm window");
  now += 2 * 60_000; // 11 minutes, Photon still says dispatched
  assert.equal(await delivery.noticeUndelivered(notify), 1);
  assert.match(notices[0]!, /^iMessage delivery problem: one reply \("Here is your answer"\)/);
  assert.equal(await delivery.noticeUndelivered(notify), 0, "told once");
  assert.equal(await delivery.retryPending(), 0);
  assert.equal(sent.length, 1, "never resent");
});

test("E-356: a part Photon later reports failed is reported once; one it delivered meanwhile is not", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  let status = "failed";
  const delivery = createPhotonDelivery({
    outbox, submit: async () => ({ status: "dispatched", id: "pho_msg_1" }), uploadText: async () => "a", lookup: async () => ({ status }), warn: () => {},
  });
  await delivery.sendText("chat", "one");
  now += 11 * 60_000;
  const notices: string[] = [];
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 1);
  assert.equal(notices.length, 1);
  await delivery.sendText("chat", "two");
  status = "delivered";
  now += 11 * 60_000;
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 0);
  assert.equal(notices.length, 1);
  // A notice that itself gets stuck does not make another notice.
  await delivery.sendText("chat", notices[0]!);
  status = "dispatched";
  now += 11 * 60_000;
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 0);
});

test("E-356: a part Photon holds as 'accepted' (the live stuck case) is reported like a dispatched one", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  const delivery = createPhotonDelivery({
    outbox, submit: async () => ({ status: "accepted", id: "pho_msg_1" }), uploadText: async () => "a", lookup: async () => ({ status: "accepted" }), warn: () => {},
  });
  await delivery.sendText("chat", "hello");
  now += 11 * 60_000;
  const notices: string[] = [];
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 1);
  assert.equal(notices.length, 1);
});

test("E-356 (review of PR 126): a part that sat queued a long time and was handed to Photon just now is not reported before the confirm window", async () => {
  let now = 1_000_000;
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-undelivered-")), "p.sqlite"), () => now);
  let down = true;
  const delivery = createPhotonDelivery({
    outbox, submit: async () => { if (down) throw new Error("outage"); return { status: "dispatched", id: "pho_msg_1" }; },
    uploadText: async () => "a", lookup: async () => ({ status: "dispatched" }), warn: () => {},
  });
  await delivery.sendText("chat", "late reply"); // unknown: the outage
  now += 20 * 60_000;
  down = false;
  assert.equal(await delivery.retryPending(), 1); // handed over now, 20 minutes after it was written
  const notices: string[] = [];
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 0, "handed over this minute: inside the confirm window");
  now += 11 * 60_000;
  assert.equal(await delivery.noticeUndelivered(async (t) => { notices.push(t); }), 1);
});
