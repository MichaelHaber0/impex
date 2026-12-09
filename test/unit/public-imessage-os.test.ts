// Mocked: Photon's API is a stub fetch and the public turn is a stub function; no network, no phone, no model.
// Checks the public iMessage line (ADR-0145 addendum): only senders the caller accepts are answered, several texts
// become one turn, replies are plain text and tracked, messages are marked read, stop cancels, files get a note.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPublicIMessage } from "../../src/public/imessage-os.ts";

const projectId = "pho_prj_public", line = "+12025550199";

function setup(t: import("node:test").TestContext, turn: (account: string, text: string, signal: AbortSignal) => Promise<{ reply: string }>,
  accept: (phone: string, text?: string, linePhone?: string) => string | undefined = (phone, _text, linePhone) => linePhone !== line ? undefined : phone === "+12025550111" ? "acct_alice" : phone === "+12025550122" ? "acct_bob" : undefined) {
  const key = randomBytes(32);
  const dir = mkdtempSync(path.join(os.tmpdir(), "pub-imsg-"));
  const sent: { spaceId: string; content: { type: string; text?: string }; parentMessageId?: string }[] = [];
  const paths: string[] = [];
  let n = 0;
  const request = async (resource: Request | string | URL) => {
    const req = new Request(resource);
    const url = new URL(req.url);
    paths.push(req.method + " " + url.pathname);
    if (url.pathname.endsWith("/messages")) {
      sent.push(await req.json() as typeof sent[number]);
      return Response.json({ id: "pho_msg_out" + sent.length, status: "dispatched" }, { status: 202 });
    }
    return Response.json({ id: "pho_msg_act" + ++n, status: "dispatched" }, { status: 202 });
  };
  const turns: { account: string; text: string }[] = [];
  const pub = createPublicIMessage({
    projectId, webhookSecrets: [`whsec_${key.toString("base64")}`], apiKey: "test-key", dbFile: path.join(dir, "imessage-os.sqlite"),
    accountFor: ({ phone, text, linePhone }) => accept(phone, text, linePhone),
    turn: (account, text, signal) => { turns.push({ account, text }); return turn(account, text, signal); },
    request: request as typeof fetch,
  });
  t.after(() => pub.close());
  let seq = 0;
  const ingest = (phone: string, content: Record<string, unknown>, extra: Record<string, unknown> = {}, sign = true) => {
    const id = `pho_evt_${++seq}`;
    const common = { projectId, platform: "imessage" };
    const user = "pho_usr_" + phone.slice(-3);
    const body = Buffer.from(JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${seq}`, status: "received",
      sentBy: { ...common, id: user, handle: phone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: line, kind: "agent" },
      space: { ...common, id: "pho_spc_" + phone.slice(-3), kind: "direct", participantIds: [user, "pho_usr_line"] },
      content, ...extra,
    } } }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", sign ? key : randomBytes(32)).update(`${id}.${timestamp}.`).update(body).digest("base64");
    return { status: pub.ingest(body, { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature }), messageId: `pho_msg_${seq}` };
  };
  const settle = async () => { await pub.kick(); await pub.idle(); await new Promise((r) => setTimeout(r, 30)); };
  return { pub, ingest, sent, paths, turns, settle };
}

test("several texts become one turn; the reply is plain text, tracked, and goes to that person's space only", async (t) => {
  const { pub, ingest, sent, turns, settle, paths } = setup(t, async () => ({ reply: "**Three stores** found: [list](https://example.com/a)" }));
  ingest("+12025550111", { type: "text", text: "Find stores" });
  ingest("+12025550111", { type: "text", text: "in Boston" });
  await settle();
  assert.deepEqual(turns, [{ account: "acct_alice", text: "Find stores\nin Boston" }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.spaceId, "pho_spc_111");
  assert.doesNotMatch(sent[0]!.content.text!, /\*\*|\]\(/);
  assert.match(sent[0]!.content.text!, /https:\/\/example\.com\/a/);
  assert.equal(sent[0]!.parentMessageId, undefined, "no quote when the answer follows the newest message");
  assert.deepEqual(pub.outbox.counts(), { dispatched: 1 });
  assert.ok(paths.some((p) => /\/messages\/pho_msg_1\/read$/.test(p)), "marked read");
  assert.ok(paths.some((p) => /\/spaces\/pho_spc_111\/typing$/.test(p)), "typing while working");
});

test("an unknown number and an unsigned event get nothing", async (t) => {
  const { ingest, sent, turns, settle, paths } = setup(t, async () => ({ reply: "x" }));
  assert.equal(ingest("+12025550999", { type: "text", text: "hello?" }).status, 204);
  assert.equal(ingest("+12025550111", { type: "text", text: "hi" }, {}, false).status, 400);
  await settle();
  assert.equal(turns.length, 0);
  assert.equal(sent.length, 0);
  assert.equal(paths.length, 0, "not even a read mark");
});

test("two people on the same line never see each other's turns", async (t) => {
  const { ingest, sent, turns, settle } = setup(t, async (account) => ({ reply: "for " + account }));
  ingest("+12025550111", { type: "text", text: "mine" });
  ingest("+12025550122", { type: "text", text: "yours" });
  await settle();
  assert.deepEqual(turns.map((x) => x.account).sort(), ["acct_alice", "acct_bob"]);
  const bySpace = Object.fromEntries(sent.map((s) => [s.spaceId, s.content.text]));
  assert.deepEqual(bySpace, { pho_spc_111: "for acct_alice", pho_spc_122: "for acct_bob" });
});

test("stop cancels a running turn and nothing from it is sent", async (t) => {
  let cancelled = false;
  const { ingest, sent, settle, pub } = setup(t, (_a, _t, signal) => new Promise((resolve) => {
    signal.addEventListener("abort", () => { cancelled = true; resolve({ reply: "late answer" }); });
  }));
  ingest("+12025550111", { type: "text", text: "research everything" });
  await pub.kick(); pub.idle(); // hand over without waiting for the turn
  await new Promise((r) => setTimeout(r, 20));
  ingest("+12025550111", { type: "text", text: "stop" });
  await settle();
  assert.ok(cancelled);
  assert.deepEqual(sent.map((s) => s.content.text), ["Stopped."]);
});

test("a photo gets a plain note instead of a turn; a read receipt for a reply is recorded", async (t) => {
  const { ingest, sent, turns, settle, pub } = setup(t, async () => ({ reply: "ok" }));
  const photo = ingest("+12025550111", { type: "attachment", attachmentId: "pho_att_1" });
  await settle();
  assert.equal(turns.length, 0);
  assert.match(sent[0]!.content.text!, /only read text/);
  assert.equal(sent[0]!.parentMessageId, photo.messageId);
  ingest("+12025550111", { type: "message.read" }, { parentMessageId: "pho_msg_out1" });
  await settle();
  assert.deepEqual(pub.outbox.counts(), { read: 1 });
});

test("the start phrase is passed to the caller, who decides the account", async (t) => {
  const seen: (string | undefined)[] = [];
  const { ingest, turns, settle } = setup(t, async () => ({ reply: "Welcome" }), (phone, text) => { seen.push(text); return text?.startsWith("Start IMPEX") ? "acct_new" : undefined; });
  ingest("+12025550133", { type: "text", text: "Start IMPEX abc123" });
  await settle();
  assert.deepEqual(seen, ["Start IMPEX abc123"]);
  assert.equal(turns[0]?.account, "acct_new");
});

test("forget removes an account's route and messages; later texts get nothing", async (t) => {
  let active = true;
  const { ingest, sent, turns, settle, pub } = setup(t, async () => ({ reply: "hi" }), (phone) => active && phone === "+12025550111" ? "acct_alice" : undefined);
  ingest("+12025550111", { type: "text", text: "hello" });
  await settle();
  assert.equal(sent.length, 1);
  active = false;
  assert.equal(pub.forget("acct_alice"), 1);
  assert.deepEqual(pub.outbox.counts(), {});
  ingest("+12025550111", { type: "text", text: "again" });
  await settle();
  assert.equal(turns.length, 1);
  assert.equal(sent.length, 1);
});
