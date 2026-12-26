// A paired iMessage line for tests: Photon's API is a stub fetch, the model is FakeProvider; no network and no phone.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import path from "node:path";
import { startPhotonChannel, type PhotonChannelOptions } from "../../src/photon/channel.ts";
import { createPhotonConnector } from "../../src/photon/connector.ts";
import { photonReceipts } from "../../src/photon/receipts.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

/** Photon's answer about one message in the full shape of its 2026-07-01 API, with the state a test gives it. */
export function photonMessage(id: string, state: Record<string, unknown>) {
  const at = new Date().toISOString();
  const common = { platform: "imessage", projectId: "pho_prj_local", metadata: {} };
  return {
    ...common, id, createdAt: at, updatedAt: at, deletedAt: null, content: { type: "text", format: "plain", text: "x" },
    sentBy: { ...common, id: "pho_usr_line", kind: "agent", handle: "+12025550124", details: { type: "shared" } },
    space: { ...common, id: "pho_spc_owner", kind: "direct", details: {}, participantIds: ["pho_usr_owner", "pho_usr_line"] },
    timestamps: { dispatchedAt: at }, status: "dispatched", ...state,
  };
}

export function setup(t: import("node:test").TestContext, replies: (string | FakeStep)[], pcFetch: typeof fetch, files: Record<string, { name: string; type: string; bytes: Buffer }> = {}, env: Record<string, string> = {}, options: PhotonChannelOptions = {}, onSent: (text: string) => void = () => {}) {
  process.env.IMPEX_PC_TOKEN = "pc-test-token";
  t.after(() => { delete process.env.IMPEX_PC_TOKEN; });
  const { app, dataDir, groq } = testApp({ groq: replies.map((reply) => typeof reply === "string" ? { reply } : reply) }, { IMPEX_MODEL_ORDER: "groq", ...env }, { fetch: pcFetch });
  const file = path.join(dataDir, "photon.sqlite");
  const key = randomBytes(32);
  const marker = "Connect IMPEX " + randomBytes(24).toString("hex");
  const projectId = "pho_prj_local", ownerPhone = "+12025550123", linePhone = "+12025550124";
  app.vault.create(randomBytes(32).toString("hex"));
  app.vault.put("photon.imessage", JSON.stringify({
    projectId, ownerPhone, linePhone, apiKey: randomBytes(32).toString("hex"), webhookSecret: `whsec_${key.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(marker).digest("hex"), expiresAt: Date.now() + 60_000 },
  }));
  const connector = createPhotonConnector(app.vault, photonReceipts(file), undefined, undefined, (text) => app.safeword.hear(text, "imessage"));
  const sent: { content: { type: string; text?: string } }[] = [];
  const paths: string[] = [];
  const typingBodies: { content: { type: string; active?: boolean } }[] = [];
  // What Photon knows of the messages IMPEX sent ("pho_msg_out1" is the first one); a test sets it. Unset: "dispatched".
  const states: Record<string, Record<string, unknown>> = {};
  // Photon refuses to take a message back (as it does after two minutes) until a test sets `works`; then it is gone at once.
  // `forgets`: Photon then says that it has no such message, instead of showing it with `deletedAt`.
  const unsend = { works: false, forgets: false };
  const byKey = new Map<string, string>(); // like Photon: a repeated Idempotency-Key gives the first message back, nothing is sent again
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
      const key = request.headers.get("idempotency-key") ?? "";
      let id = byKey.get(key);
      if (!id) {
        sent.push(body);
        byKey.set(key, id = "pho_msg_out" + sent.length);
        if (body.content.text) onSent(body.content.text);
      }
      return Response.json(photonMessage(id, states[id] ?? {}), { status: 202 });
    }
    const removed = request.method === "DELETE" ? /\/messages\/([\w-]+)$/.exec(url.pathname)?.[1] : undefined;
    if (removed) {
      if (!unsend.works) return Response.json({ type: "https://docs.photon.codes/problems/message-not-deletable", title: "Message not deletable", status: 409, code: "MESSAGE_NOT_DELETABLE", detail: "x" }, { status: 409 });
      states[removed] = { ...states[removed], deletedAt: new Date().toISOString() };
      return new Response(null, { status: 202 });
    }
    const asked = request.method === "GET" ? /\/messages\/([\w-]+)$/.exec(url.pathname)?.[1] : undefined;
    if (asked && unsend.forgets && states[asked]?.deletedAt) return new Response(JSON.stringify({ type: "https://photon.codes/docs/problems/message-not-found", title: "Message Not Found", status: 404, code: "MESSAGE_NOT_FOUND" }), { status: 404, headers: { "content-type": "application/problem+json" } });
    if (asked) return Response.json(photonMessage(asked, states[asked] ?? {}));
    return Response.json({ id: "pho_msg_act" + ++n, status: "dispatched" }, { status: 202 });
  };
  const start = () => startPhotonChannel(app, connector, file, fetchStub as typeof fetch, { encodeVoice: async (wav) => Buffer.concat([Buffer.from("m4a:"), wav]), ...options });
  const channel = start();
  let running = channel;
  t.after(() => { running.close(); app.close(); });
  /** Waits until the line has done all it began. */
  const idle = () => running.idle();
  /** The line stops, with all it had begun, and starts anew on the same files, like after a restart of IMPEX. */
  const restart = async () => { running.close(); await idle(); running = start(); };
  let seq = 0;
  /** `again`: Photon sends the last event a second time. */
  const ingest = (content: Record<string, unknown>, extra: Record<string, unknown> = {}, again = false) => {
    const id = `pho_evt_${again ? seq : ++seq}`;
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
  return { app, channel, connector, groq, ingest, sent, paths, file, typingBodies, states, unsend, idle, restart };
}
