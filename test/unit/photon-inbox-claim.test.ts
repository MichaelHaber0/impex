// Offline: a real SQLite file, no Photon. The inbound inbox hands a message over at most once and loses none silently.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ackPhotonWork, claimPhotonWork, photonReceipts, takeInterruptedPhotonWork } from "../../src/photon/receipts.ts";

const work = (chat: string, n: number) => ({ chat, messageId: "m" + n, content: { type: "text" as const, text: "hello " + n } });

test("claim, ack: each message is handed over once, in order, per chat", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-inbox-")), "p.sqlite");
  const record = photonReceipts(file);
  assert.equal(claimPhotonWork(file, "a"), undefined, "no table yet is not an error");
  for (const n of [1, 2]) assert.equal(record("s", "e" + n, "m" + n, 1, work("a", n)), true);
  assert.equal(record("s", "e1", "m1", 2, work("a", 1)), false, "a redelivered event is not queued twice");
  record("s", "e3", "m3", 1, work("b", 3));
  const first = claimPhotonWork(file, "a")!;
  assert.equal(first.work.messageId, "m1");
  assert.equal(claimPhotonWork(file, "a")!.work.messageId, "m2", "a claimed row is not claimed again");
  assert.equal(claimPhotonWork(file, "a"), undefined);
  ackPhotonWork(file, [first.id]);
  assert.equal(claimPhotonWork(file, "b")!.work.messageId, "m3");
});

test("a message claimed by a run that died is reported once and never run again", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "photon-inbox-")), "p.sqlite");
  const record = photonReceipts(file);
  record("s", "e1", "m1", 1, work("a", 1));
  record("s", "e2", "m2", 1, work("a", 2));
  claimPhotonWork(file, "a"); // process stops before the hub kept it
  assert.deepEqual(takeInterruptedPhotonWork(file, "a").map((w) => w.messageId), ["m1"]);
  assert.deepEqual(takeInterruptedPhotonWork(file, "a"), []);
  assert.equal(claimPhotonWork(file, "a")!.work.messageId, "m2", "unclaimed work is untouched");
});
