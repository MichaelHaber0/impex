// E-357: the web chat can say whether the owner's iMessage line works and what his last text was. Temp files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLineView } from "../../src/photon/line-view.ts";
import { createPhotonOutbox, type SubmitResult } from "../../src/photon/outbox.ts";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { dashboardTools } from "../../src/tools/builtin/dashboard.ts";
import { testApp } from "./helpers.ts";

function setup(state = "paired", sessionMessages: Array<Record<string, unknown>> = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-line-"));
  const receiptFile = path.join(dir, "r.sqlite");
  const mapFile = path.join(dir, "chats.json");
  fs.writeFileSync(mapFile, JSON.stringify({ chats: { abc: "s1" } }));
  let t = Date.parse("2026-12-11T10:00:00Z");
  const now = () => t;
  const outbox = createPhotonOutbox(receiptFile, now);
  const view = createLineView({
    status: () => ({ state }), outbox, receiptFile, mapFile, now,
    sessions: { load: (id) => (id === "s1" ? { messages: sessionMessages as never } : undefined) },
  });
  return { view, outbox, receiptFile, advance: (ms: number) => { t += ms; }, now };
}

test("not paired: says so and nothing else (no ledger is read)", () => {
  assert.match(setup("disconnected").view.describe(), /not set up/);
  assert.match(setup("expired").view.describe(), /connect text again/);
  assert.match(setup("vault-locked").view.describe(), /vault is locked/);
});

test("paired with no traffic: says nothing came in and nothing was sent", () => {
  const { view } = setup();
  const text = view.describe();
  assert.match(text, /connected and paired/);
  assert.match(text, /No text from you has arrived/);
  assert.match(text, /has not sent anything/);
});

test("paired with traffic: last inbound time, last reply state, counts, and his last texts (oldest first, no IMPEX reply text)", () => {
  const { view, outbox, receiptFile, advance, now } = setup("paired", [
    { role: "user", text: "first", at: "2026-12-11T09:00:00Z" },
    { role: "assistant", text: "SECRET REPLY BODY" },
    { role: "user", text: "what is on my calendar", at: "2026-12-11T09:50:00Z" },
    { role: "user", text: "internal nudge", internal: true },
  ]);
  photonReceipts(receiptFile)("scope", "evt1", "msg1", now());
  advance(4 * 60_000);
  assert.ok(photonReceipts(receiptFile)("scope", "evt2", "msg2", now(), { chat: "chat", messageId: "msg2", content: { type: "message.read" } }));
  assert.ok(!photonReceipts(receiptFile)("scope", "evt2", "msg2", now(), { chat: "chat", messageId: "msg2", content: { type: "message.read" } }), "a read mark counts once, too");
  advance(60_000);
  const row = outbox.enqueue("chat", "origin", 0, { type: "text", format: "plain", text: "hello" });
  assert.ok(row);
  const text = view.describe();
  assert.match(text, /Last text from you arrived 5 min ago/);
  assert.match(text, /last reply part: queued/);
  assert.match(text, /queued 1/);
  assert.match(text, /first\n.*what is on my calendar/s);
  assert.equal(text.includes("SECRET REPLY BODY"), false);
  assert.equal(text.includes("internal nudge"), false);
  assert.equal(text.includes("hello"), false);
});

test("E-1305: a text without a confirmation is called that, not lost, and the reasons are named", async () => {
  const { view, outbox, advance } = setup();
  const send = async (says: SubmitResult) => {
    advance(60_000);
    return outbox.deliver(outbox.enqueue("chat", "o" + says.id, 0, { type: "text", format: "plain", text: "hello" }).key, async () => says);
  };
  await send({ status: "delivered", id: "m1" });
  assert.doesNotMatch(view.describe(), /confirm/, "nothing to explain when everything arrived");
  await send({ status: "failed", id: "m2", failureCode: "recipient_unreachable" });
  await send({ status: "accepted", id: "m3", acceptanceCode: "delivery_confirmation_timed_out" });
  await send({ status: "accepted", id: "m4", acceptanceCode: "delivery_confirmation_timed_out" });
  await send({ status: "dispatched", id: "m5" });
  const text = view.describe();
  assert.match(text, /IMPEX's last reply part: dispatched \(Photon has it, no confirmation from the phone yet\), just now\./);
  assert.match(text, /by state: accepted 2, delivered 1, dispatched 1, failed 1\./);
  assert.match(text, /Dispatched and accepted mean that Photon has the text but no confirmation came: it may have arrived or be lost\./);
  assert.match(text, /Reasons noted for those that did not end as delivered: delivery confirmation timed out 2, recipient unreachable 1\./);
});

test("E-1305: the ops view counts only a text known to have failed as never arrived", async () => {
  const { view, outbox, advance } = setup();
  const send = (origin: string, submit: () => Promise<SubmitResult>) => outbox.deliver(outbox.enqueue("chat", origin, 0, { type: "text", format: "plain", text: "hello" }).key, submit);
  await send("a", async () => ({ status: "failed", id: "m1" }));
  await send("b", async () => { throw new Error("no answer"); });
  advance(60_000);
  assert.deepEqual(view.summary(), { state: "connected and paired with your phone", replies: { failed: 1, unknown: 1 }, neverDelivered: 1 });
});

test("a conversation that holds private business data is not quoted", () => {
  const { view } = setup("paired", [{ role: "user", text: "about customer Acme" }, { role: "tool", text: "x", privateData: true }]);
  assert.equal(view.describe().includes("Acme"), false);
});

test("the tool: honest when the line does not run here, and it reads the view when it does", async () => {
  const { app } = testApp({});
  const tool = dashboardTools(app).find((t) => t.name === "imessage_status")!;
  assert.equal(tool.risk, "read_only");
  assert.match(String(await tool.run({}, undefined as never)), /not running on this machine/);
  app.imessage = { describe: () => "iMessage line: connected", summary: () => ({ state: "connected", replies: {}, neverDelivered: 0 }) };
  assert.equal(await tool.run({}, undefined as never), "iMessage line: connected");
});
