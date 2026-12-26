// The public iMessage line in git (ADR-0283, E-213): Start IMPEX on the landing page, pairing by the one-time phrase,
// the split of webhook events between the seat module (imessage.ts) and the conversation layer (imessage-os.ts),
// STOP releasing the seat and deleting the account, and the web worker leaving the line's jobs alone.
// Mocked: Photon is a stub fetch, the model is a stub adapter, HTTP runs on loopback. Not compared with the server's
// running pilot (its folder could not be read): parity is unverified.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { createIMessageLine } from "../../src/public/imessage-line.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";

const projectId = "pho_prj_publicline", lineNumber = "+12025550199", origin = "https://public.example";
const me = "+12025550111", friend = "+12025550122";

async function setup(t: TestContext, o: { mode?: "operator" | "public"; capacity?: number; testHandles?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "impex-line-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) { asked.push(req); return { text: `echo: ${req.messages.at(-1)!.text.split("\n").at(-1)}`, toolCalls: [], model: "m", stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null }; } }) as never,
  });
  const key = randomBytes(32);
  const sent: { spaceId: string; text?: string; type: string }[] = [];
  const photonCalls: string[] = [];
  let assignments = 0;
  const request = (async (resource: Request | string | URL, init?: RequestInit) => {
    const req = resource instanceof Request ? resource : new Request(resource, init);
    const url = new URL(req.url);
    photonCalls.push(`${req.method} ${url.pathname.replace(/pho_[\w-]+/g, "*")}`);
    if (url.pathname.endsWith("/platforms/imessage/assignments") && req.method === "POST") {
      const body = await req.json() as { handle: string };
      return Response.json({ id: `pho_asg_${++assignments}`, projectId, platform: "imessage", handle: body.handle, assignedPhoneNumber: lineNumber }, { status: 201 });
    }
    if (/\/assignments\/pho_asg_\d+$/.test(url.pathname) && req.method === "DELETE") {
      return Response.json({ id: url.pathname.split("/").at(-1), projectId, platform: "imessage", handle: me, assignedPhoneNumber: lineNumber, releasedAt: new Date().toISOString() });
    }
    if (url.pathname.endsWith("/messages")) {
      const body = await req.json() as { spaceId: string; content: { type: string; text?: string } };
      if (body.content.type !== "typing") sent.push({ spaceId: body.spaceId, type: body.content.type, ...(body.content.text ? { text: body.content.text } : {}) });
      return Response.json({ id: `pho_msg_out${sent.length}`, status: "dispatched" }, { status: 202 });
    }
    if (url.pathname.endsWith("/attachments")) return Response.json({ id: "pho_att_up" }, { status: 201 });
    return Response.json({ id: "pho_msg_x", status: "dispatched" }, { status: 202 });
  }) as typeof fetch;
  const line = createIMessageLine({
    mode: o.mode ?? "operator", projectId, apiKey: "test-key-0123456789abcdef", webhookSecret: `whsec_${key.toString("base64")}`,
    ...(o.capacity ? { capacity: o.capacity } : {}), testHandles: o.testHandles ?? [me, friend],
    accounts, platform, dbFile: join(dir, "imessage-os.sqlite"), cardUrl: origin, request,
    layer: { contactCard: { name: "IMPEX", url: origin, intro: "Tap the card to save IMPEX." } },
  });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true, imessage: line.imessage, imessageOs: line.imessageOs });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const start = async (phone: string, ip = "203.0.113.4") => {
    const res = await fetch(`${base}/api/imessage/start`, { method: "POST", headers: { origin, "content-type": "application/json", "x-impex-client-ip": ip }, body: JSON.stringify({ phone }) });
    return { status: res.status, body: await res.json() as { line?: string; phrase?: string; url?: string; error?: string } };
  };
  let seq = 0;
  const text = async (phone: string, content: Record<string, unknown>, extra: Record<string, unknown> = {}, again = false) => {
    if (!again) seq++; // again: Photon delivers the last event once more
    const id = `pho_evt_${seq}`;
    const common = { projectId, platform: "imessage" };
    const user = "pho_usr_" + phone.slice(-4);
    const body = JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${seq}`, status: "received",
      sentBy: { ...common, id: user, handle: phone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: lineNumber, kind: "agent" },
      space: { ...common, id: "pho_spc_" + phone.slice(-4), kind: "direct", participantIds: [user, "pho_usr_line"] },
      content, ...extra,
    } } });
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = "v1," + createHmac("sha256", key).update(`${id}.${ts}.`).update(body).digest("base64");
    const res = await fetch(`${base}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-impex-client-ip": "198.51.100.1" }, body });
    return res.status;
  };
  const settle = async () => {
    for (let i = 0; i < 6; i++) { await line.imessage.kick(); await line.imessageOs.kick(); await line.imessageOs.idle(); await new Promise((r) => setTimeout(r, 15)); }
  };
  return { line, platform, accounts, start, text, settle, sent, photonCalls, asked, base };
}

test("operator mode: only the operator's test phones may start; others get a plain refusal", async (t) => {
  const s = await setup(t, { testHandles: [me] });
  const refused = await s.start(friend);
  assert.equal(refused.status, 403);
  assert.equal(s.photonCalls.length, 0, "no seat is asked of Photon for a phone that may not start");
  const ok = await s.start(me);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.line, lineNumber);
  assert.match(ok.body.phrase!, /^Start IMPEX \S{20,}$/);
  assert.equal(ok.body.url, `sms:${lineNumber}&body=${encodeURIComponent(ok.body.phrase!)}`);
  assert.deepEqual(s.line.imessage.counts().pending, 1);
  const status = await fetch(`${s.base}/api/imessage/status`);
  assert.deepEqual(await status.json(), { mode: "operator" });
});

test("the phrase pairs the phone, the welcome goes out, and later texts are answered by the public assistant", async (t) => {
  const s = await setup(t);
  const { body } = await s.start(me);
  assert.equal(await s.text(me, { type: "text", text: "hello before pairing" }), 204);
  await s.settle();
  assert.equal(s.asked.length, 0, "an unpaired phone gets no model turn");
  assert.equal(await s.text(me, { type: "text", text: body.phrase }), 204);
  await s.settle();
  assert.equal(s.line.imessage.counts().active, 1);
  assert.ok(s.sent.some((m) => /connected to IMPEX/.test(m.text ?? "")), JSON.stringify(s.sent));
  assert.equal(await s.text(me, { type: "text", text: "what is 2+2?" }), 204);
  await s.settle();
  assert.ok(s.sent.some((m) => m.text === "echo: what is 2+2?"), JSON.stringify(s.sent));
  // The phrase with its one-time code never reached a model, and nobody else's phone is answered.
  assert.ok(!s.asked.some((r) => r.messages.some((m) => /Start IMPEX\s*\S/.test(m.text))));
  assert.equal(s.asked.length, 1);
  const before = s.sent.length;
  assert.equal(await s.text(friend, { type: "text", text: "hi" }), 204);
  await s.settle();
  assert.equal(s.sent.length, before);
});

test("E-1166: the start phrase delivered twice is not answered as a request the second time", async (t) => {
  const s = await setup(t);
  const { body } = await s.start(me);
  await s.text(me, { type: "text", text: body.phrase });
  await s.settle();
  const before = s.sent.length;
  assert.equal(await s.text(me, { type: "text", text: body.phrase }, {}, true), 204);
  await s.settle();
  assert.equal(s.asked.length, 0, "the phrase never reaches a model");
  assert.equal(s.sent.length, before);
});

test("a second start for the same number while its phrase is valid is refused (nobody can replace the owner's phrase)", async (t) => {
  const s = await setup(t);
  assert.equal((await s.start(me)).status, 200);
  const again = await s.start(me, "203.0.113.99");
  assert.equal(again.status, 409);
  assert.equal(again.body.phrase, undefined);
});

test("seats are capped: a full line refuses new numbers", async (t) => {
  const s = await setup(t, { capacity: 1 });
  assert.equal((await s.start(me)).status, 200);
  assert.equal((await s.start(friend)).status, 503);
});

test("STOP disconnects: the reply goes out, the seat is released at Photon, the account and the line's rows are deleted", async (t) => {
  const s = await setup(t);
  const { body } = await s.start(me);
  await s.text(me, { type: "text", text: body.phrase });
  await s.settle();
  await s.text(me, { type: "text", text: "remember my locker is 12" });
  await s.settle();
  const account = s.line.imessage.accountFor({ phone: me, line: "pho_usr_line", linePhone: lineNumber, spaceId: "pho_spc_" + me.slice(-4) });
  assert.ok(account);
  assert.equal(await s.text(me, { type: "text", text: "STOP" }), 204);
  await s.settle();
  assert.ok(s.sent.some((m) => /disconnected/.test(m.text ?? "")));
  assert.ok(s.photonCalls.includes("DELETE /v1/projects/*/platforms/imessage/assignments/*"), s.photonCalls.join("\n"));
  assert.equal(s.accounts.account(account!), undefined, "the channel account is gone");
  assert.deepEqual(s.line.imessageOs.outbox.counts(), {}, "the conversation layer forgot the account");
  const c = s.line.imessage.counts();
  assert.equal(c.active + c.pending + c.releasing + c.stopping, 0);
});

test("the web worker never runs the line's jobs (they answer through the line's own outbox)", async (t) => {
  const s = await setup(t);
  const id = s.accounts.createChannelAccount();
  s.platform.store.provision(id, Date.now());
  const conversation = s.platform.store.tenant(id).conversations({ limit: 1 })[0]!.id;
  const job = s.platform.jobs.enqueue(id, "imessage", { conversation, text: "x" });
  await s.platform.api.work();
  assert.equal(s.platform.jobs.status(id, job), "queued");
});
