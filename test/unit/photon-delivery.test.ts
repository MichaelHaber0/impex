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
