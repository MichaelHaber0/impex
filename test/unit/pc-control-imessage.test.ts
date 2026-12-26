// Mocked: Photon's API and the PC behind the bridge are stub fetches and the model is FakeProvider; no network, no phone,
// no PC. The owner's iMessage line drives his PC (ADR-0181): a screenshot comes back as an attachment, "disconnect"
// switches it off before any model sees it, and a job after that never reaches the PC.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { setup } from "./photon-kit.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";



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
  assert.deepEqual(pc.calls.filter((c) => c !== "GET /v1/approvals"), ["GET /health", "POST /v1/messages", "POST /v1/pc/file"]);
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
