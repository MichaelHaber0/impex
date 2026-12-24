// Voice notes on the owner's line (ADR-0321, E-1220, E-1221). Mocked: Photon is a stub fetch, the voice engine and encoder are stubs.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { startPhotonChannel } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";

function setup(t: TestContext, replies: string[], engine: "elevenlabs" | null = "elevenlabs") {
  const { app, dataDir, groq } = testApp({ groq: replies.map((reply) => ({ reply })) }, { IMPEX_MODEL_ORDER: "groq" });
  const spoken: string[] = [];
  app.voice = { ...app.voice, speechEngine: () => engine ?? undefined, speak: async (text) => { spoken.push(text); return { audio: Buffer.from(text), mime: "audio/mpeg" }; } };
  const file = path.join(dataDir, "photon.sqlite"), secret = randomBytes(32), marker = "Connect IMPEX " + randomBytes(24).toString("hex");
  app.vault.create(randomBytes(32).toString("hex"));
  app.vault.put("photon.imessage", JSON.stringify({ projectId: "pho_prj_local", ownerPhone: "+12025550123", linePhone: "+12025550124", apiKey: randomBytes(32).toString("hex"), webhookSecret: `whsec_${secret.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(marker).digest("hex"), expiresAt: Date.now() + 60_000 } }));
  const connector = createPhotonConnector(app.vault, photonReceipts(file));
  const sent: { parentMessageId?: string; content: { type: string; text?: string } }[] = [];
  let n = 0;
  const channel = startPhotonChannel(app, connector, file, (async (resource: Request) => {
    const request = new Request(resource), url = new URL(request.url);
    if (url.pathname.endsWith("/attachments")) return Response.json({ id: "pho_att_up" + ++n }, { status: 201 });
    if (url.pathname.endsWith("/read")) return new Response(null, { status: 202 });
    const body = await request.json() as (typeof sent)[number];
    if (body.content.type !== "typing") sent.push(body);
    return Response.json({ id: "pho_msg_out" + ++n, status: "dispatched" }, { status: 202 });
  }) as typeof fetch, { encodeVoice: async (audio) => audio });
  t.after(() => { channel.close(); app.close(); });
  let seq = 0;
  const ingest = (text: string) => {
    const id = `pho_evt_${++seq}`, common = { projectId: "pho_prj_local", platform: "imessage" };
    const body = Buffer.from(JSON.stringify({ id, type: "message.received", data: { projectId: "pho_prj_local", object: { ...common, id: `pho_msg_${seq}`, status: "received",
      sentBy: { ...common, id: "pho_usr_owner", handle: "+12025550123", kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: "+12025550124", kind: "agent" },
      space: { ...common, id: "pho_spc_owner", kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] }, content: { type: "text", text } } } }));
    const at = String(Math.floor(Date.now() / 1000));
    assert.equal(connector.ingest(body, { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": "v1," + createHmac("sha256", secret).update(`${id}.${at}.`).update(body).digest("base64") }), 204);
  };
  ingest(marker);
  const say = async (text: string) => { ingest(text); await channel.kick(); await channel.idle(); await new Promise((r) => setTimeout(r, 20)); };
  return { app, groq, sent, spoken, say };
}

test("\"in a voice note\" is answered with one, and what must be tapped comes as text", async (t) => {
  const { sent, spoken, say, groq } = setup(t, ["Your order ships Friday.\n[text]\nhttps://track.example/1"]);
  await say("Explain my order status in a voice note");
  assert.deepEqual(spoken, ["Your order ships Friday."]);
  assert.deepEqual(sent.map((s) => s.content.type), ["voice", "text"]);
  assert.equal(sent[0]!.parentMessageId, undefined, "Photon refuses a voice note sent as a reply");
  assert.equal(sent[1]!.content.text, "https://track.example/1");
  assert.match(JSON.stringify(groq.calls[0]), /as a voice note: IMPEX's own voice reads/);
});

test("an answer that is only something to tap is a voice note that says where it is, not one that could not be made", async (t) => {
  const { sent, spoken, say } = setup(t, ["[text]\nhttps://track.example/1"]);
  await say("Send me the tracking link in a voice note");
  assert.deepEqual(spoken, ["I texted it to you."]);
  assert.deepEqual(sent.map((s) => [s.content.type, s.content.text]), [["voice", undefined], ["text", "https://track.example/1"]]);
});

test("\"from now on answer with your voice\" lasts until he asks for text again", async (t) => {
  const { sent, say, groq } = setup(t, ["Paris.", "Rome."]);
  await say("From now on, answer with your voice."); assert.match(sent.at(-1)!.content.text!, /voice notes from now on/);
  assert.equal(groq.calls.length, 0);
  await say("capital of France"); assert.equal(sent.at(-1)!.content.type, "voice");
  await say("text me instead"); assert.equal(sent.at(-1)!.content.text, "Okay, back to text.");
  await say("capital of Italy"); assert.deepEqual([sent.at(-1)!.content.type, sent.at(-1)!.content.text], ["text", "Rome."]);
});

test("no voice engine: the answer comes in writing and says why", async (t) => {
  const { sent, say } = setup(t, ["Two emails, none urgent."], null);
  await say("Send me a quick audio summary of my mail");
  assert.match(sent.at(-1)!.content.text!, /^\(I couldn't make a voice note.*\n\nTwo emails, none urgent\.$/s);
});

test("\"call me\" over iMessage without a public address says so and offers a voice note", async (t) => {
  const { sent, say, groq } = setup(t, []);
  await say("Can I call you?");
  assert.match(sent.at(-1)!.content.text!, /can't (?:take a live call|hear you)/); assert.equal(groq.calls.length, 0);
});
