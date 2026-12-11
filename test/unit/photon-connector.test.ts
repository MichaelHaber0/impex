import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";

function fixture() {
  const signingKey = randomBytes(32);
  const input = {
    projectId: "pho_prj_fixture",
    ownerPhone: "+12025550123",
    apiKey: randomBytes(24).toString("base64url"),
    webhookSecret: `whsec_${signingKey.toString("base64")}`,
  };
  const linePhone = "+12025550124";
  const now = Date.now();
  let clock = now;
  let locked = false;
  let record: string | undefined;
  const assignments = [{
    id: "pho_asg_fixture", handle: input.ownerPhone, assignedPhoneNumber: linePhone,
    projectId: input.projectId, platform: "imessage", optIn: { state: "pending" },
    createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
  }];
  const page: { assignments: typeof assignments; nextPageToken?: string } = { assignments };
  const requests: string[] = [];
  const receipts: string[] = [];
  const connector = createPhotonConnector({
    state: () => locked ? "locked" : "unlocked",
    get: () => record,
    put: (_name, value) => { record = value; },
    remove: () => { const existed = record !== undefined; record = undefined; return existed; },
  }, (scope, id) => { receipts.push(scope + id); return true; }, async (resource, init) => {
    const request = new Request(resource);
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("authorization"), `Bearer ${input.apiKey}`);
    assert.equal(init?.redirect, "error");
    requests.push(request.url);
    return Response.json(page);
  }, () => clock);

  function webhook(text: string, sender = input.ownerPhone, recipient = linePhone, space = "pho_spc_fixture") {
    const id = "pho_evt_fixture";
    const timestamp = String(Math.floor(now / 1000));
    const common = { projectId: input.projectId, platform: "imessage" };
    const bytes = Buffer.from(JSON.stringify({
      id, type: "message.received", data: { projectId: input.projectId, object: {
        ...common, id: "pho_msg_fixture", status: "received",
        sentBy: { ...common, id: "pho_usr_owner", handle: sender, kind: "human" },
        receivedBy: { ...common, id: "pho_usr_line", handle: recipient, kind: "agent" },
        space: { ...common, id: space, kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] },
        content: { type: "text", text },
      } },
    }));
    const signature = createHmac("sha256", signingKey).update(`${id}.${timestamp}.`).update(bytes).digest("base64");
    return connector.ingest(bytes, { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` });
  }

  return { input, linePhone, connector, requests, receipts, page, webhook, read: () => record, lock: () => { locked = true; }, expire: () => { clock += 600_001; } };
}

test("Photon uses one read-only request and consumes an owner-only pairing challenge once", async () => {
  const f = fixture();
  const pairing = await f.connector.configure(f.input);
  assert.equal(f.requests.length, 1);
  assert.match(f.requests[0]!, /^https:\/\/api\.photon\.codes\/v1\/projects\/pho_prj_fixture\/platforms\/imessage\/assignments\?/);
  assert.equal(pairing.number, f.linePhone);
  assert.ok(!f.read()?.includes(pairing.message));
  assert.ok(!JSON.stringify(f.connector.status()).includes(f.input.apiKey));
  assert.equal(f.connector.status().state, "awaiting-message");
  f.webhook(pairing.message, "+12025550125");
  f.webhook(pairing.message, f.input.ownerPhone, "+12025550126");
  assert.equal(f.connector.status().state, "awaiting-message");
  assert.equal(f.webhook(pairing.message), 204);
  assert.equal(f.connector.status().state, "paired");
  const paired = f.read();
  assert.equal(f.receipts.length, 1);
  f.webhook("another message", f.input.ownerPhone, f.linePhone, "pho_spc_other");
  assert.equal(f.receipts.length, 1);
  f.webhook("another message", "+12025550125");
  assert.equal(f.receipts.length, 1);
  assert.equal(f.webhook(pairing.message), 204);
  assert.equal(f.read(), paired);
  assert.equal(f.connector.status().outbound, "enabled");
  f.connector.disconnect();
  assert.equal(f.webhook(pairing.message), 404);
  assert.equal(f.connector.status().state, "disconnected");
  assert.equal(f.requests.length, 1);
});

test("Photon accepts assignment lists beyond Free limits and rejects an invalid pagination loop", async () => {
  const f = fixture();
  const assignment = f.page.assignments[0]!;
  f.page.assignments = [assignment, ...Array.from({ length: 25 }, () => ({ ...assignment, handle: "+12025550125" }))];
  assert.equal((await f.connector.configure(f.input)).number, f.linePhone);
  f.connector.disconnect();
  f.page.assignments = [assignment];
  f.page.nextPageToken = "another-page";
  await assert.rejects(f.connector.configure(f.input), /Could not read Photon/);
  assert.equal(f.read(), undefined);
});

test("Photon refuses pairing after expiration or while the vault is locked", async () => {
  const f = fixture();
  const pairing = await f.connector.configure(f.input);
  f.expire();
  assert.equal(f.webhook(pairing.message), 204);
  assert.equal(f.connector.status().state, "expired");
  f.lock();
  assert.equal(f.webhook(pairing.message), 503);
  await assert.rejects(f.connector.configure(f.input), /Unlock/);
  assert.equal(f.requests.length, 1);
});


test("Photon receipts survive reopening and deduplicate both event and message within a verified scope", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "photon-receipts-")), "receipts.sqlite");
  const now = Date.now();
  assert.equal(photonReceipts(file)("owner-A", "event-1", "message-1", now), true);
  const reopened = photonReceipts(file);
  assert.equal(reopened("owner-A", "event-1", "message-2", now), false);
  assert.equal(reopened("owner-A", "event-2", "message-1", now), false);
  assert.equal(reopened("owner-B", "event-1", "message-1", now), true);
  assert.equal(reopened("owner-A", "event-2", "message-2", now), true);
});
