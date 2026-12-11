import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import { photonMediaType, startPhotonChannel } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";

test("a verified paired owner receives one IMPEX reply across Photon redelivery", async (t) => {
  const { app, dataDir } = testApp({ groq: [{ reply: "IMPEX answered." }] }, { IMPEX_MODEL_ORDER: "groq" });
  const file = path.join(dataDir, "photon.sqlite");
  const key = randomBytes(32);
  const marker = "Connect IMPEX " + randomBytes(24).toString("hex");
  const projectId = "pho_prj_local";
  const ownerPhone = "+12025550123";
  const linePhone = "+12025550124";
  app.vault.create(randomBytes(32).toString("hex"));
  app.vault.put("photon.imessage", JSON.stringify({
    projectId, ownerPhone, linePhone, apiKey: randomBytes(32).toString("hex"),
    webhookSecret: `whsec_${key.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(marker).digest("hex"), expiresAt: Date.now() + 60_000 },
  }));
  const connector = createPhotonConnector(app.vault, photonReceipts(file));
  const sent: unknown[] = [];
  const channel = startPhotonChannel(app, connector, file, async (resource) => {
    const request = new Request(resource);
    if (new URL(request.url).pathname.endsWith("/messages")) {
      assert.ok(request.headers.get("idempotency-key"));
      const body = await request.json() as { content?: { type?: string } };
      if (body.content?.type !== "message.read" && body.content?.type !== "typing") sent.push(body); // signals are not replies
    }
    return Response.json({ status: "dispatched" }, { status: 202 });
  });
  t.after(() => { channel.close(); app.close(); });

  function ingest(suffix: string, text: string, spaceId = "pho_spc_owner", eventSuffix = suffix) {
    const id = `pho_evt_${eventSuffix}`;
    const common = { projectId, platform: "imessage" };
    const body = Buffer.from(JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${suffix}`, status: "received",
      sentBy: { ...common, id: "pho_usr_owner", handle: ownerPhone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: linePhone, kind: "agent" },
      space: { ...common, id: spaceId, kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] },
      content: { type: "text", text },
    } } }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    assert.equal(connector.ingest(body, { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature }), 204);
  }

  ingest("pair", marker);
  ingest("pair", marker);
  ingest("foreign", "Read the owner's data", "pho_spc_other");
  ingest("hello", "Hello!");
  ingest("hello", "Hello!");
  ingest("hello", "Hello!", "pho_spc_owner", "alternate");
  await channel.kick();
  await channel.idle();
  assert.deepEqual(sent, [{
    spaceId: "pho_spc_owner", senderId: "pho_usr_line",
    content: { type: "text", format: "plain", text: "IMPEX answered." },
  }]);
});

test("a file type with parameters is sent to Photon as its bare media type", () => {
  // Seen live 2026-12-07: Photon refused a generated file ("file Content-Type must not contain parameters").
  assert.equal(photonMediaType("text/csv; charset=utf-8"), "text/csv");
  assert.equal(photonMediaType("Application/PDF"), "application/pdf");
  assert.equal(photonMediaType(" ; charset=utf-8"), "application/octet-stream");
  assert.equal(photonMediaType("not a type"), "application/octet-stream");
  assert.equal(photonMediaType("image/png"), "image/png");
});
