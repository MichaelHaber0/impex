// Mocked: Photon's API is a stub fetch and the model is FakeProvider; no network, no phone. Checks the wired iMessage
// channel (ADR-0145): several texts become one request, plain stop cancels, programs are refused, the capability brief
// reaches the model, replies are tracked in the outbound ledger, and a message claimed by a dead run is reported once.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import { startPhotonChannel } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { claimPhotonWork, photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";

function setup(t: import("node:test").TestContext, replies: string[], files: Record<string, { name: string; type: string; bytes: Buffer }> = {}) {
  const { app, dataDir, groq } = testApp({ groq: replies.map((reply) => ({ reply })) }, { IMPEX_MODEL_ORDER: "groq" });
  const file = path.join(dataDir, "photon.sqlite");
  const key = randomBytes(32);
  const marker = "Connect IMPEX " + randomBytes(24).toString("hex");
  const projectId = "pho_prj_local", ownerPhone = "+12025550123", linePhone = "+12025550124";
  app.vault.create(randomBytes(32).toString("hex"));
  app.vault.put("photon.imessage", JSON.stringify({
    projectId, ownerPhone, linePhone, apiKey: randomBytes(32).toString("hex"), webhookSecret: `whsec_${key.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(marker).digest("hex"), expiresAt: Date.now() + 60_000 },
  }));
  const connector = createPhotonConnector(app.vault, photonReceipts(file));
  const sent: { content: { type: string; text?: string } }[] = [];
  const paths: string[] = [];
  let n = 0;
  const fetchStub = async (resource: Request | string | URL) => {
    const request = new Request(resource);
    const url = new URL(request.url);
    paths.push(request.method + " " + url.pathname);
    const att = /\/attachments\/([\w-]+)(\/content)?$/.exec(url.pathname);
    if (att && files[att[1]!]) {
      const f = files[att[1]!]!;
      return att[2] ? new Response(f.bytes, { headers: { "content-type": f.type } })
        : Response.json({ id: att[1], filename: f.name, contentType: f.type, sizeBytes: f.bytes.length });
    }
    if (url.pathname.endsWith("/messages")) sent.push(await request.json() as { content: { type: string; text?: string } });
    return Response.json({ id: "pho_msg_out" + ++n, status: "dispatched" }, { status: 202 });
  };
  const channel = startPhotonChannel(app, connector, file, fetchStub as typeof fetch);
  t.after(() => { channel.close(); app.close(); });
  let seq = 0;
  const ingest = (content: Record<string, unknown>) => {
    const id = `pho_evt_${++seq}`;
    const common = { projectId, platform: "imessage" };
    const body = Buffer.from(JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${seq}`, status: "received",
      sentBy: { ...common, id: "pho_usr_owner", handle: ownerPhone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: linePhone, kind: "agent" },
      space: { ...common, id: "pho_spc_owner", kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] },
      content,
    } } }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    assert.equal(connector.ingest(body, { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature }), 204);
  };
  ingest({ type: "text", text: marker });
  return { app, channel, connector, groq, ingest, sent, paths, file };
}

test("four short texts become one task and one tracked plain-text reply; the model is told what iMessage can do", async (t) => {
  const { channel, ingest, sent, groq } = setup(t, ["**Found 3 stores** with emails."]);
  for (const text of ["Find stores", "In New York", "That sell bedding", "Get their emails too"]) ingest({ type: "text", text });
  await channel.kick();
  await channel.idle();
  assert.equal(groq.calls.length, 1, "one task, not four");
  const prompt = JSON.stringify(groq.calls[0]);
  assert.match(prompt, /Find stores\\nIn New York\\nThat sell bedding\\nGet their emails too/);
  assert.match(prompt, /This chat is iMessage/);
  assert.deepEqual(sent.map((s) => s.content.text), ["Found 3 stores with emails."]);
  assert.deepEqual(channel.outbox.counts(), { dispatched: 1 });
});

test("a program sent as a photo is refused without saving it or running a task", async (t) => {
  const exe = Buffer.concat([Buffer.from("MZ"), randomBytes(64)]);
  const { channel, ingest, sent, groq } = setup(t, [], { pho_att_1: { name: "cute.jpg", type: "image/jpeg", bytes: exe } });
  ingest({ type: "attachment", attachmentId: "pho_att_1" });
  await channel.kick();
  await channel.idle();
  assert.equal(groq.calls.length, 0);
  assert.match(sent[0]!.content.text!, /program/);
});

test("plain 'stop' reaches the hub as /stop and the held request is never run", async (t) => {
  const { channel, ingest, sent, groq } = setup(t, []);
  ingest({ type: "text", text: "email everyone on my list" });
  ingest({ type: "text", text: "stop" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50)); // the hub's notice is sent without being awaited
  assert.equal(groq.calls.length, 0);
  assert.deepEqual(sent.map((s) => s.content.text), ["Nothing is running."]);
});

test("a message claimed by a run that died is reported once and not run", async (t) => {
  const { channel, ingest, sent, groq, file, connector } = setup(t, []);
  ingest({ type: "text", text: "pay the invoice" });
  claimPhotonWork(file, connector.currentChat()!); // claimed by a previous process that stopped
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(groq.calls.length, 0);
  assert.match(sent[0]!.content.text!, /restarted while picking up a message/);
});

test("every Photon request the channel makes passes the capability gate", async (t) => {
  const { channel, ingest, paths } = setup(t, ["ok"]);
  ingest({ type: "text", text: "hi." });
  await channel.kick();
  await channel.idle();
  assert.ok(paths.length >= 2);
  for (const p of paths) assert.match(p, /^(POST \/v1\/projects\/pho_prj_local\/(messages|messages\/[\w-]+\/read|spaces\/[\w-]+\/typing|attachments)|GET \/v1\/projects\/pho_prj_local\/(messages|attachments)\/[\w/-]+)$/, p);
});
