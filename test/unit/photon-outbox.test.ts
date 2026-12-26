// Mocked: Photon is a stub `submit` function; no network. Checks the iMessage outbound ledger's delivery states,
// idempotent retries and that no reply is ever sent twice or called delivered without Photon saying so.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { classifySendError, createPhotonOutbox, MAX_ATTEMPTS, outboxKey, REPLAY_WINDOW_MS, type Submit } from "../../src/photon/outbox.ts";

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "photon-outbox-"));
  let clock = 1_000_000;
  const outbox = createPhotonOutbox(path.join(dir, "photon.sqlite"), () => clock);
  return { outbox, file: path.join(dir, "photon.sqlite"), tick: (ms: number) => { clock += ms; }, now: () => clock };
}
const text = (t: string) => ({ type: "text", format: "plain", text: t }) as const;

test("keys are stable, Photon-valid and differ per origin, part and content", () => {
  const a = outboxKey("in:pho_msg_1", 0, text("hi"));
  assert.equal(a, outboxKey("in:pho_msg_1", 0, text("hi")));
  assert.match(a, /^[\x21-\x7e]{1,255}$/);
  assert.notEqual(a, outboxKey("in:pho_msg_1", 1, text("hi")));
  assert.notEqual(a, outboxKey("in:pho_msg_2", 0, text("hi")));
  assert.notEqual(a, outboxKey("in:pho_msg_1", 0, text("ho")));
});

test("one row per reply part; a settled part is never sent again", async () => {
  const { outbox } = setup();
  const calls: string[] = [];
  const submit: Submit = async (_c, key) => { calls.push(key); return { status: "dispatched", id: "pho_msg_out" }; };
  const row = outbox.enqueue("chat", "in:1", 0, text("hello"));
  assert.equal(outbox.enqueue("chat", "in:1", 0, text("hello")).key, row.key, "same part, same row");
  assert.equal(await outbox.deliver(row.key, submit), "dispatched");
  assert.equal(await outbox.deliver(row.key, submit), "dispatched");
  assert.deepEqual(calls, [row.key]);
  const saved = outbox.get(row.key)!;
  assert.equal(saved.providerId, "pho_msg_out");
  assert.equal(saved.content, undefined, "the text is dropped once Photon has it");
});

test("dispatched is not delivered; only Photon's own delivered state is recorded as delivered, and never undone", async () => {
  const { outbox } = setup();
  const row = outbox.enqueue("chat", "in:1", 0, text("x"));
  await outbox.deliver(row.key, async () => ({ status: "accepted", id: "m1" }));
  assert.equal(outbox.get(row.key)!.state, "accepted");
  assert.equal(outbox.unconfirmed().length, 1);
  outbox.mark(row.key, "delivered");
  outbox.mark(row.key, "accepted"); // a late, older status
  outbox.mark(row.key, "failed");
  assert.equal(outbox.get(row.key)!.state, "delivered");
  assert.equal(outbox.unconfirmed().length, 0);
});

test("an unknown outcome is resent with the SAME key, so Photon can return the first send instead of a second message", async () => {
  const { outbox } = setup();
  const keys: string[] = [];
  let n = 0;
  const submit: Submit = async (_c, key) => {
    keys.push(key);
    if (++n === 1) throw Object.assign(new Error("timeout"), { name: "TransportError" });
    if (n === 2) return { status: "failed", failureCode: "message_submission_unknown" };
    return { status: "dispatched", id: "m1" };
  };
  const row = outbox.enqueue("chat", "in:1", 0, text("x"));
  assert.equal(await outbox.deliver(row.key, submit), "unknown");
  assert.equal(outbox.retryable().length, 1);
  assert.equal(await outbox.deliver(row.key, submit), "unknown");
  assert.equal(await outbox.deliver(row.key, submit), "dispatched");
  assert.deepEqual(new Set(keys), new Set([row.key]));
  assert.equal(outbox.retryable().length, 0);
});

test("a crash after handing the part to Photon leaves it retryable with the same key, not re-run", async () => {
  const { outbox, file, now } = setup();
  const row = outbox.enqueue("chat", "in:1", 0, text("x"));
  outbox.mark(row.key, "submitted", { attempt: true }); // process died here
  const reopened = createPhotonOutbox(file, now);
  const retry = reopened.retryable();
  assert.deepEqual(retry.map((r) => r.key), [row.key]);
  assert.deepEqual(retry[0]!.content, text("x"));
});

test("refusals are failed (no retry); rate limits, conflicts and server errors are unknown (same-key retry)", async () => {
  for (const status of [400, 401, 402, 403, 404, 413, 422]) assert.equal(classifySendError({ status }), "failed", String(status));
  for (const status of [408, 409, 429, 500, 502, 503]) assert.equal(classifySendError({ status }), "unknown", String(status));
  assert.equal(classifySendError(new Error("socket hang up")), "unknown");
  assert.equal(classifySendError({ status: 202 }), "unknown", "an undecodable success is not proof of anything");
  const { outbox } = setup();
  const row = outbox.enqueue("chat", "in:1", 0, text("x"));
  assert.equal(await outbox.deliver(row.key, async () => { throw Object.assign(new Error("no"), { status: 422 }); }), "failed");
  assert.equal(outbox.get(row.key)!.failure, "http_422");
  assert.equal(outbox.retryable().length, 0);
});

test("resending stops after the attempt cap or the replay window; the part stays unknown and is never resent", async () => {
  const { outbox, tick } = setup();
  let calls = 0;
  const fail: Submit = async () => { calls++; throw new Error("down"); };
  const a = outbox.enqueue("chat", "in:1", 0, text("a"));
  for (let i = 0; i < MAX_ATTEMPTS + 3; i++) await outbox.deliver(a.key, fail);
  assert.equal(calls, MAX_ATTEMPTS);
  assert.equal(outbox.get(a.key)!.state, "unknown");
  const b = outbox.enqueue("chat", "in:2", 0, text("b"));
  tick(REPLAY_WINDOW_MS + 1);
  assert.equal(await outbox.deliver(b.key, fail), "unknown");
  assert.equal(calls, MAX_ATTEMPTS, "nothing sent once Photon may no longer replay the key");
  assert.equal(outbox.retryable().length, 0);
});

test("/stop cancels parts not yet handed to Photon and leaves submitted ones alone", async () => {
  const { outbox } = setup();
  const sent = outbox.enqueue("chat", "in:1", 0, text("a"));
  await outbox.deliver(sent.key, async () => ({ status: "dispatched", id: "m" }));
  const waiting = outbox.enqueue("chat", "in:1", 1, text("b"));
  const other = outbox.enqueue("other", "in:9", 0, text("c"));
  assert.equal(outbox.cancelQueued("chat"), 1);
  assert.equal(outbox.get(waiting.key)!.state, "cancelled");
  assert.equal(await outbox.deliver(waiting.key, async () => { throw new Error("must not send"); }), "cancelled");
  assert.equal(outbox.get(sent.key)!.state, "dispatched");
  assert.equal(outbox.get(other.key)!.state, "queued", "another conversation is untouched");
  assert.deepEqual(outbox.counts(), { cancelled: 1, dispatched: 1, queued: 1 });
});

test("what was sent stays readable by Photon's message id after the content is dropped, so an inline reply can be understood", async () => {
  const { outbox } = setup();
  const a = outbox.enqueue("c", "r1", 0, text("Here is the **chart** you asked for.\n\nMore below."));
  const b = outbox.enqueue("c", "r2", 0, { type: "attachment", attachmentId: "pho_att_1" }, "chart.png");
  const v = outbox.enqueue("c", "r3", 0, { type: "voice", attachmentId: "pho_att_2" });
  for (const [row, id] of [[a, "pho_msg_a"], [b, "pho_msg_b"], [v, "pho_msg_v"]] as const) await outbox.deliver(row.key, async () => ({ status: "delivered", id }));
  assert.equal(outbox.get(a.key)?.content, undefined, "content itself is dropped once settled");
  assert.equal(outbox.previewOf("c", "pho_msg_a"), "Here is the **chart** you asked for. More below.");
  assert.deepEqual(outbox.quoteOf("c", "pho_msg_a"), { said: "Here is the **chart** you asked for. More below.", at: outbox.get(a.key)!.createdAt });
  assert.equal(outbox.previewOf("c", "pho_msg_b"), "[the file chart.png IMPEX sent]");
  assert.equal(outbox.previewOf("c", "pho_msg_v"), "[a voice note IMPEX sent]");
  assert.equal(outbox.previewOf("other", "pho_msg_a"), undefined, "never across chats");
  assert.equal(outbox.previewOf("c", "pho_msg_unknown"), undefined);
});

test("an outbox file made before previews existed gets the column on first use", () => {
  const { file } = setup();
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE photon_outbox (key TEXT PRIMARY KEY, chat TEXT NOT NULL, origin TEXT NOT NULL, part INTEGER NOT NULL, content TEXT, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, provider_id TEXT, failure TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
  db.close();
  const old = createPhotonOutbox(file, () => 5);
  old.enqueue("c", "r", 0, text("hi"));
  assert.deepEqual(old.counts(), { queued: 1 });
});
