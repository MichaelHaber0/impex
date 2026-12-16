// Mocked: Photon's API is a stub fetch and the model is FakeProvider; no network, no phone. Checks the wired iMessage
// channel (ADR-0145): several texts become one request, plain stop cancels, programs are refused, the capability brief
// reaches the model, replies are tracked in the outbound ledger, and a message claimed by a dead run is reported once.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startPhotonChannel, WELCOME_TEXT } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { claimPhotonWork, photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

function setup(t: import("node:test").TestContext, replies: (string | FakeStep)[], files: Record<string, { name: string; type: string; bytes: Buffer }> = {}, channelOptions: { welcome?: boolean } = {}) {
  const { app, dataDir, groq } = testApp({ groq: replies.map((reply) => typeof reply === "string" ? { reply } : reply) }, { IMPEX_MODEL_ORDER: "groq" });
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
  const channel = startPhotonChannel(app, connector, file, fetchStub as typeof fetch, { encodeVoice: async (wav) => Buffer.concat([Buffer.from("m4a:"), wav]), ...channelOptions });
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
  for (const p of paths) assert.match(p, /^(POST \/v1\/projects\/pho_prj_local\/(messages|attachments)|GET \/v1\/projects\/pho_prj_local\/(messages|attachments)\/[\w/-]+)$/, p);
});

test("read receipts: IMPEX marks the owner's message read once per message, and records when he read its reply", async (t) => {
  const { channel, ingest, paths, sent, typingBodies, readBodies } = setup(t, ["Done."]);
  ingest({ type: "text", text: "hi." });
  await channel.kick();
  await channel.idle();
  // Photon's current API (2026-12-09): a read receipt is a message with read content answering the person's message, and
  // typing is a message with typing content.
  assert.deepEqual(readBodies.map((b) => b.parentMessageId), ["pho_msg_2"]);
  assert.ok(!paths.some((p) => /\/messages\/[\w-]+\/read$|\/typing$/.test(p)), "the removed routes are never called");
  assert.deepEqual(typingBodies[0]?.content, { type: "typing", active: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(channel.outbox.counts(), { dispatched: 1 });
  ingest({ type: "message.read" }); // no parentMessageId: ignored safely
  await channel.kick();
  assert.deepEqual(channel.outbox.counts(), { dispatched: 1 });
  ingest({ type: "message.read" }, { parentMessageId: "pho_msg_out1" }); // his phone read IMPEX's reply
  await channel.kick();
  assert.deepEqual(channel.outbox.counts(), { read: 1 });
  assert.equal(sent.length, 1, "a read receipt is never answered");
});

test("an answer that comes after newer messages is a native reply to the message it answers; an in-order answer is plain", async (t) => {
  const { channel, ingest, sent } = setup(t, [{ delayMs: 400, then: { reply: "Four." } }, { reply: "Six." }]);
  ingest({ type: "text", text: "What is 2+2?" }); // pho_msg_2
  await channel.kick();
  await new Promise((r) => setTimeout(r, 1400)); // the short quiet window hands it to the hub; the model is still thinking
  ingest({ type: "text", text: "And 3+3?" }); // pho_msg_3, arrives while the first is running
  await channel.kick();
  await channel.idle();
  const reply = (text: string) => sent.find((s) => s.content.text === text) as { parentMessageId?: string } | undefined;
  assert.equal(reply("Four.")?.parentMessageId, "pho_msg_2", "answered after a newer message: native reply");
  assert.equal(reply("Six.")?.parentMessageId, undefined, "the newest question's answer needs no quote");
});

test("a voice note is answered with a voice note (M4A, voice content); text if speaking fails", async (t) => {
  const audio = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypM4A "), randomBytes(32)]);
  const { channel, ingest, sent, app, paths } = setup(t, ["It is sunny.", "Still sunny."], { pho_att_v: { name: "Audio.m4a", type: "audio/mp4", bytes: audio } });
  let speakOk = true;
  Object.assign(app, { voice: {
    ...app.voice,
    transcribe: async () => "what is the weather",
    speechEngine: () => "piper",
    speak: async (text: string) => { if (!speakOk) throw new Error("tts down"); return { audio: Buffer.from("RIFF" + text), mime: "audio/wav" }; },
  } });
  ingest({ type: "voice", attachmentId: "pho_att_v" });
  await channel.kick();
  await channel.idle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.content.type, "voice");
  assert.ok(paths.includes("POST /v1/projects/pho_prj_local/attachments"));
  speakOk = false;
  ingest({ type: "voice", attachmentId: "pho_att_v" }, {});
  await channel.kick();
  await channel.idle();
  assert.deepEqual(sent.at(-1)!.content, { type: "text", format: "plain", text: "Still sunny." });
});

test("an inline reply to one of IMPEX's messages tells the model which one (\"make it darker\")", async (t) => {
  const { channel, ingest, groq } = setup(t, ["Here is the plan: first the logo, then the site.", "Done: darker."]);
  ingest({ type: "text", text: "make me a plan." });
  await channel.kick();
  await channel.idle();
  ingest({ type: "text", text: "make it darker" }, { parentMessageId: "pho_msg_out1" });
  await channel.kick();
  await channel.idle();
  const second = JSON.stringify(groq.calls[1]);
  assert.match(second, /inline reply to IMPEX's earlier message/);
  assert.match(second, /Here is the plan: first the logo/);
  assert.match(second, /make it darker/);
});

test("a reply to a message IMPEX did not send adds nothing, and 'stop' as an inline reply still stops", async (t) => {
  const { channel, ingest, groq, sent } = setup(t, ["ok"]);
  ingest({ type: "text", text: "hello there." }, { parentMessageId: "pho_msg_stranger" });
  await channel.kick();
  await channel.idle();
  assert.doesNotMatch(JSON.stringify(groq.calls[0]), /inline reply/);
  ingest({ type: "text", text: "stop" }, { parentMessageId: "pho_msg_out1" });
  await channel.kick();
  await channel.idle();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(groq.calls.length, 1);
  assert.equal(sent.at(-1)?.content.text, "Nothing is running.");
});

test("'/background silver' from the owner sets the chat background without running a task", async (t) => {
  const { channel, ingest, sent, paths, groq } = setup(t, []);
  ingest({ type: "text", text: "/background silver" });
  await channel.kick();
  await channel.idle();
  assert.equal(groq.calls.length, 0, "no model call");
  assert.ok(paths.includes("PATCH /v1/projects/pho_prj_local/spaces/pho_spc_owner"), paths.join(", "));
  assert.match(sent[0]?.content.text ?? "", /^Background set/);
});

test("a finished background job's files arrive on the phone with its text, and a private-state file does not (ADR-0222)", async (t) => {
  const { app, channel, paths, sent } = setup(t, []);
  await channel.kick(); await channel.idle(); // pairs the owner
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-photon-job-"));
  const made = path.join(dir, "totals.csv");
  fs.writeFileSync(made, "a,b\n1,2\n");
  const result = await app.notifier.deliver("The totals sheet is ready.", { title: "Goal finished: Totals", files: [made] });
  assert.ok(result.delivered.includes("photon"));
  assert.ok(paths.includes("POST /v1/projects/pho_prj_local/attachments"), "the file was uploaded");
  assert.equal(sent[0]?.content.text, "Goal finished: Totals\n\nThe totals sheet is ready.");
  // A file inside IMPEX's own data folder is refused and said, never uploaded.
  const secret = path.join(app.config.dataDir, "state.csv");
  fs.writeFileSync(secret, "x");
  const uploadsBefore = paths.filter((p) => p.endsWith("/attachments")).length;
  await app.notifier.deliver("Another job.", { files: [secret] });
  assert.equal(paths.filter((p) => p.endsWith("/attachments")).length, uploadsBefore);
  assert.match(sent.at(-1)?.content.text ?? "", /could not attach it/);
});

test("E-625: a kind of message the line cannot read gets one honest note and never runs a task", async (t) => {
  const { channel, ingest, sent, groq } = setup(t, ["should not be used"]);
  await channel.kick(); await channel.idle();
  ingest({ type: "contact.card" });
  await channel.kick(); await channel.idle();
  assert.match(sent.at(-1)?.content.text ?? "", /I got something I cannot read here \(contact card\)\. On this line I can read text, voice notes, photos and files/);
  assert.equal(groq.calls.length, 0);
});

test("a newly paired owner gets one welcome text, once; a restart or an old pairing gets none (ADR-0225)", async (t) => {
  const { channel, sent } = setup(t, [], {}, { welcome: true });
  await channel.kick(); await channel.idle();
  await new Promise((r) => setTimeout(r, 100)); // the welcome is sent beside the intake, not inside it
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.content.text, WELCOME_TEXT);
  await channel.kick(); await channel.idle();
  assert.equal(sent.length, 1);
  const quiet = setup(t, []); // the default (tests, anything not started by the server) sends no welcome
  await quiet.channel.kick(); await quiet.channel.idle();
  assert.equal(quiet.sent.length, 0);
});
