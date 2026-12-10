// Mocked: Photon's API and the PC behind the bridge are stub fetches and the model is FakeProvider; no network, no phone,
// no PC. The owner's iMessage line drives his PC (ADR-0181): a screenshot comes back as an attachment, "disconnect"
// switches it off before any model sees it, and a job after that never reaches the PC.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import { startPhotonChannel } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

function setup(t: import("node:test").TestContext, replies: (string | FakeStep)[], pcFetch: typeof fetch, files: Record<string, { name: string; type: string; bytes: Buffer }> = {}) {
  process.env.IMPEX_PC_TOKEN = "pc-test-token";
  t.after(() => { delete process.env.IMPEX_PC_TOKEN; });
  const { app, dataDir, groq } = testApp({ groq: replies.map((reply) => typeof reply === "string" ? { reply } : reply) }, { IMPEX_MODEL_ORDER: "groq" }, { fetch: pcFetch });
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
  const typingBodies: { content: { type: string; active?: boolean } }[] = [];
  const readBodies: { parentMessageId?: string; content: { type: string } }[] = [];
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
    if (url.pathname.endsWith("/attachments")) return Response.json({ id: "pho_att_up" + ++n }, { status: 201 });
    if (url.pathname.endsWith("/messages")) {
      const body = await request.json() as { content: { type: string; text?: string; active?: boolean } };
      if (body.content.type === "typing") { typingBodies.push(body); return new Response(null, { status: 204 }); }
      if (body.content.type === "message.read") { readBodies.push(body as typeof body & { parentMessageId?: string }); return Response.json({ id: "pho_msg_rd" + readBodies.length, status: "dispatched" }, { status: 202 }); }
      sent.push(body);
      return Response.json({ id: "pho_msg_out" + sent.length, status: "dispatched" }, { status: 202 });
    }
    return Response.json({ id: "pho_msg_act" + ++n, status: "dispatched" }, { status: 202 });
  };
  const channel = startPhotonChannel(app, connector, file, fetchStub as typeof fetch, { encodeVoice: async (wav) => Buffer.concat([Buffer.from("m4a:"), wav]) });
  t.after(() => { channel.close(); app.close(); });
  let seq = 0;
  const ingest = (content: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const id = `pho_evt_${++seq}`;
    const common = { projectId, platform: "imessage" };
    const body = Buffer.from(JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${seq}`, status: "received",
      sentBy: { ...common, id: "pho_usr_owner", handle: ownerPhone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: linePhone, kind: "agent" },
      space: { ...common, id: "pho_spc_owner", kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] },
      content, ...extra,
    } } }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    assert.equal(connector.ingest(body, { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature }), 204);
  };
  ingest({ type: "text", text: marker });
  return { app, channel, connector, groq, ingest, sent, paths, file, typingBodies, readBodies };
}


const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(32)]);
const SHOT = "C:\\Users\\Mikej\\OneDrive\\Desktop\\impex-core\\data\\screenshots\\screen-1.png";

function pcStub() {
  const calls: string[] = [];
  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url instanceof Request ? url.url : url));
    const key = `${init?.method ?? "GET"} ${u.pathname}`;
    calls.push(key);
    if (key === "POST /v1/messages") {
      const enc = new TextEncoder();
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(enc.encode(JSON.stringify({ type: "session", session: "pcs1" }) + "\n"));
        c.enqueue(enc.encode(JSON.stringify({ type: "reply", session: "pcs1", reply: { text: `Screenshot saved: ${SHOT}`, status: "done", stopReason: "end", steps: [{ tool: "screenshot", ok: true }] } }) + "\n"));
        c.close();
      } }), { headers: { "content-type": "application/x-ndjson" } });
    }
    if (key === "POST /v1/pc/file") return new Response(PNG);
    if (key === "GET /v1/approvals") return Response.json({ pending: [] });
    return new Response("?", { status: 404 });
  }) as typeof fetch;
  return { calls, fetch: fetchStub };
}
const pcJob = (task: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "pc_do", input: { task } }] });

test("'take a screenshot of my PC' from the owner's chat runs on the PC and the picture arrives as an attachment", async (t) => {
  const pc = pcStub();
  const { channel, ingest, sent, paths, app } = setup(t, [pcJob("Take a screenshot of the screen"), "Here is your screen."], pc.fetch);
  ingest({ type: "text", text: "take a screenshot of my PC." });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(pc.calls.filter((c) => c !== "GET /v1/approvals"), ["POST /v1/messages", "POST /v1/pc/file"]);
  assert.ok(paths.includes("POST /v1/projects/pho_prj_local/attachments"), "the picture was uploaded to iMessage");
  const types = sent.map((s) => s.content.type);
  assert.ok(types.includes("attachment"), "and sent as an attachment: " + types.join(","));
  assert.ok(sent.some((s) => s.content.text === "Here is your screen."));
  assert.ok(sent.some((s) => /control your PC from this chat/.test(s.content.text ?? "")), "the one-time notice came first");
  assert.equal(app.pcControl!.recent(1)[0]!.outcome, "done");
});

test("'disconnect' switches it off before any model sees it; a job after that never reaches the PC; only his own words turn it on", async (t) => {
  const pc = pcStub();
  const { channel, ingest, sent, groq, app } = setup(t, [pcJob("Take a screenshot of the screen"), "It is switched off, so I did nothing on the PC."], pc.fetch);
  ingest({ type: "text", text: "disconnect" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(groq.calls.length, 0, "no model call for the switch");
  assert.ok(sent.some((s) => /Computer control is off/.test(s.content.text ?? "")));
  ingest({ type: "text", text: "take a screenshot of my PC." });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(pc.calls, [], "nothing was sent to the PC");
  assert.equal(app.pcControl!.recent(2).map((r) => r.event + ":" + r.outcome).join(","), "control:off,refused:switched off");
  ingest({ type: "text", text: "is my pc connected" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(sent.some((s) => /Computer control from the phone: OFF/.test(s.content.text ?? "")));
  ingest({ type: "text", text: "turn on computer control" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(sent.some((s) => /Computer control from the phone is on/.test(s.content.text ?? "")));
});

test("/reset restarts IMPEX itself, answered before any model; it is the one slash command this adds", async (t) => {
  const pc = pcStub();
  const { channel, ingest, sent, groq, app } = setup(t, [], pc.fetch);
  let restarted = "";
  (app as { restart: (note: string) => Promise<string> | undefined }).restart = (note) => { restarted = note; return Promise.resolve("ok"); };
  ingest({ type: "text", text: "/reset" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(restarted, "Restarted from chat.");
  assert.equal(groq.calls.length, 0);
  assert.ok(sent.some((s) => /Restarting IMPEX/.test(s.content.text ?? "")));
});
