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
import { defaultContactCard } from "../../src/public/contact-card.ts";

const projectId = "pho_prj_public", line = "+12025550199";

function setup(t: import("node:test").TestContext, turn: (account: string, text: string, signal: AbortSignal) => Promise<{ reply: string }>,
  accept: (phone: string, text?: string, linePhone?: string) => string | undefined = (phone, _text, linePhone) => linePhone !== line ? undefined : phone === "+12025550111" ? "acct_alice" : phone === "+12025550122" ? "acct_bob" : undefined,
  extra: { acceptsAttachments?: boolean; files?: Record<string, { name: string; type: string; bytes: Buffer }>;
    intercept?: (account: string, text: string, signal: AbortSignal) => Promise<{ handled: boolean; reply?: string }>;
    contactCard?: import("../../src/public/contact-card.ts").ContactCardOptions; failUploads?: number; failSendsAfter?: number;
    session?: (account: string, event: import("../../src/sessionlog/events.ts").EventInput) => void } = {}) {
  let failing = extra.failUploads ?? 0;
  const failSends = { count: 0 };
  let okSends = 0;
  const key = randomBytes(32);
  const dir = mkdtempSync(path.join(os.tmpdir(), "pub-imsg-"));
  const sent: { spaceId: string; content: { type: string; text?: string }; parentMessageId?: string }[] = [];
  const paths: string[] = [];
  const uploads: string[] = [];
  const uploaded: { type: string; text: string }[] = [];
  const typingSpaces: string[] = [];
  const readMarks: string[] = [];
  let n = 0;
  const request = async (resource: Request | string | URL) => {
    const req = new Request(resource);
    const url = new URL(req.url);
    paths.push(req.method + " " + url.pathname);
    const att = /\/attachments\/([\w-]+)(\/content)?$/.exec(url.pathname);
    const f = att ? extra.files?.[att[1]!] : undefined;
    if (att && f) return att[2] ? new Response(f.bytes, { headers: { "content-type": f.type } })
      : Response.json({ id: att[1], filename: f.name, contentType: f.type, sizeBytes: f.bytes.length });
    if (url.pathname.endsWith("/attachments")) {
      if (failing > 0) { failing--; return Response.json({ error: "boom" }, { status: 500 }); }
      uploads.push(req.method);
      uploaded.push({ type: req.headers.get("content-type") ?? "", text: await req.text() });
      return Response.json({ id: "pho_att_up" + ++n }, { status: 201 }); }
    if (url.pathname.endsWith("/messages")) {
      const body = await req.json() as typeof sent[number];
      if (body.content.type === "typing") { typingSpaces.push(body.spaceId); return new Response(null, { status: 204 }); }
      if (body.content.type === "message.read") { readMarks.push((body as { parentMessageId?: string }).parentMessageId ?? ""); return Response.json({ id: "pho_msg_rd" + readMarks.length, status: "dispatched" }, { status: 202 }); }
      if (extra.failSendsAfter !== undefined && okSends >= extra.failSendsAfter && failSends.count === 0) { failSends.count++; return Response.json({ error: "refused" }, { status: 400 }); }
      okSends++;
      sent.push(body);
      return Response.json({ id: "pho_msg_out" + sent.length, status: "dispatched" }, { status: 202 });
    }
    return Response.json({ id: "pho_msg_act" + ++n, status: "dispatched" }, { status: 202 });
  };
  const turns: { account: string; text: string; attachments?: { kind: string; mime: string; size: number }[]; quoted?: string[] }[] = [];
  const pub = createPublicIMessage({
    projectId, webhookSecrets: [`whsec_${key.toString("base64")}`], apiKey: "test-key", dbFile: path.join(dir, "imessage-os.sqlite"),
    accountFor: ({ phone, text, linePhone }) => accept(phone, text, linePhone),
    turn: (account, text, signal, input) => {
      turns.push({ account, text, ...(input?.attachments.length ? { attachments: input.attachments.map((a) => ({ kind: a.kind, mime: a.mime, size: a.bytes.length })) } : {}), ...(input?.quoted ? { quoted: input.quoted } : {}) });
      return turn(account, text, signal);
    },
    ...(extra.acceptsAttachments ? { acceptsAttachments: true } : {}),
    ...(extra.intercept ? { intercept: extra.intercept } : {}),
    ...(extra.contactCard ? { contactCard: extra.contactCard } : {}),
    ...(extra.session ? { session: extra.session } : {}),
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
  return { pub, ingest, sent, paths, turns, settle, uploads, uploaded, typingSpaces, readMarks, failSends };
}

test("several texts become one turn; the reply is plain text, tracked, and goes to that person's space only", async (t) => {
  const { pub, ingest, sent, turns, settle, paths, typingSpaces, readMarks } = setup(t, async () => ({ reply: "**Three stores** found: [list](https://example.com/a)" }));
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
  assert.deepEqual(readMarks, ["pho_msg_1", "pho_msg_2"], "each message marked read with a message.read receipt");
  assert.ok(typingSpaces.includes("pho_spc_111"), "typing while working");
  assert.ok(!paths.some((p) => /\/messages\/[\w-]+\/read$|\/typing$/.test(p)), "the removed routes are never called");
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

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)]);
const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypM4A "), randomBytes(200)]);

test("with attachments on, a photo with its caption and a voice note reach the turn as checked bytes", async (t) => {
  const { ingest, turns, settle, sent } = setup(t, async () => ({ reply: "Got them" }), undefined, {
    acceptsAttachments: true,
    files: { pho_att_p: { name: "shelf.png", type: "image/png", bytes: png }, pho_att_v: { name: "Audio.m4a", type: "audio/x-m4a", bytes: m4a } },
  });
  ingest("+12025550111", { type: "attachment", attachmentId: "pho_att_p" });
  ingest("+12025550111", { type: "text", text: "what is on this shelf" });
  ingest("+12025550111", { type: "voice", attachmentId: "pho_att_v" });
  await settle();
  assert.equal(turns.length, 1);
  assert.equal(turns[0]!.text, "what is on this shelf");
  assert.deepEqual(turns[0]!.attachments!.map((a) => a.kind), ["image", "audio"]);
  assert.equal(turns[0]!.attachments![0]!.mime, "image/png");
  assert.deepEqual(sent.map((s) => s.content.text), ["Got them"]);
});

test("with attachments on, a program is still refused and never reaches the turn", async (t) => {
  const exe = Buffer.concat([Buffer.from("MZ"), randomBytes(64)]);
  const { ingest, turns, settle, sent } = setup(t, async () => ({ reply: "x" }), undefined, { acceptsAttachments: true, files: { pho_att_x: { name: "cat.jpg", type: "image/jpeg", bytes: exe } } });
  ingest("+12025550111", { type: "attachment", attachmentId: "pho_att_x" });
  await settle();
  assert.equal(turns.length, 0);
  assert.match(sent[0]!.content.text!, /program/);
});

test("files a turn returns are uploaded and sent after the reply, at most three", async (t) => {
  const file = (i: number) => ({ name: `report${i}.csv`, mime: "text/csv", bytes: Buffer.from("a,b\n1,2\n") });
  const { ingest, settle, sent, uploads, pub } = setup(t, async () => ({ reply: "Here are the reports", files: [1, 2, 3, 4].map(file) }));
  ingest("+12025550111", { type: "text", text: "make reports" });
  await settle();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(uploads.length, 3);
  assert.deepEqual(sent.map((s) => s.content.type), ["text", "attachment", "attachment", "attachment"]);
  assert.deepEqual(pub.outbox.counts(), { dispatched: 4 });
});

test("deliver sends a reminder only to that account's own chat; an account with no chat gets nothing", async (t) => {
  const { ingest, settle, sent, pub } = setup(t, async () => ({ reply: "hi" }));
  ingest("+12025550111", { type: "text", text: "hello" });
  ingest("+12025550122", { type: "text", text: "hello" });
  await settle();
  assert.equal(await pub.deliver("acct_bob", "Reminder: call the supplier"), true);
  assert.equal(await pub.deliver("acct_nobody", "x"), false);
  const last = sent.at(-1)!;
  assert.equal(last.spaceId, "pho_spc_122");
  assert.equal(last.content.text, "Reminder: call the supplier");
  assert.equal(sent.length, 3);
});

test("an interceptor (device relay) answers instead of the assistant, and can take a plain stop first", async (t) => {
  const seen: string[] = [];
  const { ingest, turns, settle, sent } = setup(t, async () => ({ reply: "assistant" }), undefined, {
    intercept: async (account, text) => { seen.push(`${account}:${text}`); return text.startsWith("pc ") || text === "stop" ? { handled: true, reply: text === "stop" ? "Your PC is disconnected." : "Done on your PC." } : { handled: false }; },
  });
  ingest("+12025550111", { type: "text", text: "pc open the report" });
  await settle();
  ingest("+12025550111", { type: "text", text: "what time is it in Tokyo?" });
  await settle();
  ingest("+12025550111", { type: "text", text: "stop" });
  await settle();
  assert.deepEqual(seen, ["acct_alice:pc open the report", "acct_alice:what time is it in Tokyo?", "acct_alice:stop"]);
  assert.equal(turns.length, 1);
  assert.deepEqual(sent.map((x) => x.content.text), ["Done on your PC.", "assistant", "Your PC is disconnected."]);
});

test("a stop the interceptor does not handle is the line's own stop; an interceptor that throws still lets stop work", async (t) => {
  const { ingest, settle, sent } = setup(t, async () => ({ reply: "x" }), undefined, { intercept: async (_a, text) => { if (text === "stop") throw new Error("relay down"); return { handled: false }; } });
  ingest("+12025550111", { type: "text", text: "stop" });
  await settle();
  assert.deepEqual(sent.map((x) => x.content.text), ["Nothing is running. To disconnect IMPEX and delete your data here, text STOP in capitals."]);
});

test("an inline reply to one of IMPEX's messages reaches the turn with the earlier message quoted", async (t) => {
  const { ingest, turns, settle } = setup(t, async () => ({ reply: "Here is your chart, in blue." }));
  ingest("+12025550111", { type: "text", text: "make a chart" });
  await settle();
  ingest("+12025550111", { type: "text", text: "make it red" }, { parentMessageId: "pho_msg_out1" });
  await settle();
  assert.equal(turns.length, 2);
  // E-450: the quote travels apart from the person's words, so it can never count as something they said.
  assert.equal(turns[1]!.text, "make it red");
  assert.deepEqual(turns[1]!.quoted, ["[This message is an inline reply to IMPEX's earlier message: \"Here is your chart, in blue.\"]"]);
});

// ---- IMPEX contact card (a .vcf attachment, once per chat) ----
const card = { name: "IMPEX", url: "https://theimpex.duckdns.org", intro: "Tap the card to save IMPEX." };

test("with a contact card set, the first answer is followed by one sentence and IMPEX.vcf with the line's number; later answers send none", async (t) => {
  const { ingest, settle, sent, uploaded, turns } = setup(t, async () => ({ reply: "Hello! How can I help?" }), undefined, { contactCard: card });
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(sent.map((s) => s.content.type), ["text", "text", "attachment"]);
  assert.equal(sent[0]!.content.text, "Hello! How can I help?", "the answer comes first");
  assert.equal(sent[1]!.content.text, "Tap the card to save IMPEX.");
  assert.equal(uploaded.length, 1);
  assert.match(uploaded[0]!.text, /IMPEX\.vcf/);
  assert.match(uploaded[0]!.text, /text\/vcard/);
  assert.match(uploaded[0]!.text, /BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
  assert.match(uploaded[0]!.text, new RegExp("TEL;TYPE=CELL,VOICE,pref:" + line.replace("+", "\\+")));
  assert.doesNotMatch(uploaded[0]!.text, /2025550111/, "the person's own number is never on the card");
  ingest("+12025550111", { type: "text", text: "and again" });
  await settle();
  assert.equal(turns.length, 2);
  assert.equal(uploaded.length, 1, "no second card");
  assert.equal(sent.filter((s) => s.content.type === "attachment").length, 1);
});

test("a contact card with a poster sends the card first, then the poster picture, once", async (t) => {
  const poster = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100, 1)]);
  const { ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "Hi" }), undefined, { contactCard: { ...card, poster } });
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(sent.map((s) => s.content.type), ["text", "text", "attachment", "attachment"]);
  assert.equal(uploaded.length, 2);
  assert.match(uploaded[0]!.text, /IMPEX\.vcf/);
  assert.match(uploaded[1]!.text, /IMPEX-poster\.jpg/);
  assert.match(uploaded[1]!.text, /image\/jpeg/);
  ingest("+12025550111", { type: "text", text: "again" });
  await settle();
  assert.equal(uploaded.length, 2, "no second card or poster");
});

test("without a contact card option nothing is sent beyond the answer", async (t) => {
  const { ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "ok" }));
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(sent.map((s) => s.content.type), ["text"]);
  assert.equal(uploaded.length, 0);
});

test("introduce sends the card at once for a seat the caller just activated, and only once; each person gets their own card", async (t) => {
  const { pub, ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: card });
  const sender = { phone: "+12025550111", line: "pho_usr_line", linePhone: line, spaceId: "pho_spc_111" };
  // The route must exist for a later message from the same space; introduce makes it.
  assert.equal(await pub.introduce(sender, "acct_alice"), true);
  assert.equal(await pub.introduce(sender, "acct_alice"), false, "the second call sends nothing");
  assert.deepEqual(sent.map((s) => s.content.type), ["text", "attachment"]);
  assert.equal(sent[0]!.spaceId, "pho_spc_111");
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.equal(uploaded.length, 1, "the first answer after introduce does not send another card");
  assert.equal(sent.at(-1)!.content.type, "text");
  assert.equal(await pub.introduce({ ...sender, phone: "+12025550122", spaceId: "pho_spc_122" }, "acct_bob"), true);
  assert.equal(sent.filter((s) => s.spaceId === "pho_spc_122").length, 2);
});

test("a failed card upload is not lost: it is tried again after the next answer, never sent twice, and given up after three tries", async (t) => {
  const { ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: card, failUploads: 2 });
  const cards = () => sent.filter((s) => s.content.type === "attachment").length;
  ingest("+12025550111", { type: "text", text: "one" });
  await settle();
  assert.equal(cards(), 0, "the first upload failed; the answer itself still went out");
  assert.equal(sent.length, 1);
  ingest("+12025550111", { type: "text", text: "two" });
  await settle();
  assert.equal(cards(), 0, "the second upload failed too");
  ingest("+12025550111", { type: "text", text: "three" });
  await settle();
  assert.equal(cards(), 1, "the third try sent it");
  ingest("+12025550111", { type: "text", text: "four" });
  await settle();
  assert.equal(cards(), 1);
  assert.equal(uploaded.length, 1);
});

test("a card that keeps failing is dropped after three tries", async (t) => {
  const { ingest, settle, sent } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: card, failUploads: 99 });
  for (const word of ["a", "b", "c", "d", "e"]) { ingest("+12025550111", { type: "text", text: word }); await settle(); }
  assert.equal(sent.filter((s) => s.content.type === "attachment").length, 0);
  assert.equal(sent.length, 5, "only the five answers; the failing card never blocks or repeats text");
});

test("forget also removes the person's card record, so a new seat gets a new card", async (t) => {
  const { pub, ingest, settle, uploaded } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: card });
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.equal(uploaded.length, 1);
  assert.equal(pub.forget("acct_alice"), 1);
  ingest("+12025550111", { type: "text", text: "hi again" });
  await settle();
  assert.equal(uploaded.length, 2, "a returning person after forget is a new chat and gets the card once more");
});

// ---- the welcome sequence: a new person's first messages from IMPEX ----
const welcomeCard = defaultContactCard({ url: "https://theimpex.duckdns.org" });
const types = (sent: { content: { type: string } }[]) => sent.map((s) => s.content.type);

test("the first message a person gets is the welcome, then the poster, the card and the steps, all before the first answer, once", async (t) => {
  const { ingest, settle, sent, uploaded, turns } = setup(t, async () => ({ reply: "Hello! How can I help?" }), undefined, { contactCard: welcomeCard });
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(types(sent), ["text", "attachment", "attachment", "text", "text"]);
  assert.match(sent[0]!.content.text!, /Welcome to IMPEX/);
  assert.match(sent[0]!.content.text!, /Founded by Michael Haber/);
  assert.equal(uploaded.length, 2);
  assert.match(uploaded[0]!.text, /IMPEX-poster\.jpg/, "the poster is uploaded first");
  assert.match(uploaded[1]!.text, /IMPEX\.vcf/);
  assert.match(sent[3]!.content.text!, /Contact Photo & Poster/);
  assert.equal(sent[4]!.content.text, "Hello! How can I help?", "the answer comes after the welcome");
  assert.equal(turns.length, 1);
  assert.doesNotMatch(JSON.stringify(sent) + uploaded.map((u) => u.text).join(""), /2025550111/, "the person's own number is never in it");
  ingest("+12025550111", { type: "text", text: "again" });
  await settle();
  assert.equal(sent.length, 6, "only the second answer");
  assert.equal(uploaded.length, 2);
});

test("welcome via introduce is the same sequence, exactly once, and the first answer after it sends no second welcome", async (t) => {
  const { pub, ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: welcomeCard });
  const sender = { phone: "+12025550111", line: "pho_usr_line", linePhone: line, spaceId: "pho_spc_111" };
  assert.equal(await pub.introduce(sender, "acct_alice"), true);
  assert.equal(await pub.introduce(sender, "acct_alice"), false);
  assert.deepEqual(types(sent), ["text", "attachment", "attachment", "text"]);
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(types(sent), ["text", "attachment", "attachment", "text", "text"]);
  assert.equal(uploaded.length, 2);
});

test("an upload failure sends no part of the welcome; the retry sends the whole sequence once, in order", async (t) => {
  const { ingest, settle, sent, uploaded } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: welcomeCard, failUploads: 1 });
  ingest("+12025550111", { type: "text", text: "one" });
  await settle();
  assert.deepEqual(types(sent), ["text"], "only the answer: no half a welcome");
  ingest("+12025550111", { type: "text", text: "two" });
  await settle();
  assert.deepEqual(types(sent), ["text", "text", "attachment", "attachment", "text", "text"]);
  assert.match(sent[1]!.content.text!, /Welcome to IMPEX/);
  ingest("+12025550111", { type: "text", text: "three" });
  await settle();
  assert.equal(types(sent).length, 7);
  assert.equal(uploaded.length, 2);
});

test("a send that fails midway resumes at the bubble that failed: the welcome text is never sent twice", async (t) => {
  const { ingest, settle, sent, failSends } = setup(t, async () => ({ reply: "ok" }), undefined, { contactCard: welcomeCard, failSendsAfter: 2 });
  ingest("+12025550111", { type: "text", text: "one" });
  await settle();
  assert.ok(failSends.count > 0, "the third send was refused");
  const welcomes = () => sent.filter((s) => /Welcome to IMPEX/.test(s.content.text ?? "")).length;
  assert.equal(welcomes(), 1);
  ingest("+12025550111", { type: "text", text: "two" });
  await settle();
  assert.equal(welcomes(), 1, "still one welcome");
  assert.equal(sent.filter((s) => s.content.type === "attachment").length, 2, "poster and card each once");
  assert.equal(sent.filter((s) => /Contact Photo & Poster/.test(s.content.text ?? "")).length, 1, "the steps once");
});

test("without a contact card option there is no welcome (the owner's own line never uses this layer)", async (t) => {
  const { ingest, settle, sent } = setup(t, async () => ({ reply: "ok" }));
  ingest("+12025550111", { type: "text", text: "hi" });
  await settle();
  assert.deepEqual(types(sent), ["text"]);
});

// ADR-0185: the conversation review sees the line's turns as metadata only: lengths, timings, outcomes, never a message.
test("the session hook gets one in and one outcome per turn, with lengths and no text; a failing hook never stops a turn", async (t) => {
  const seen: Array<[string, Record<string, unknown>]> = [];
  let boom = false;
  const { ingest, settle, sent } = setup(t, async (_a, text) => { if (/explode/.test(text)) throw new Error("model down"); return { reply: "an answer" }; }, undefined,
    { session: (account, event) => { seen.push([account, event as Record<string, unknown>]); if (boom) throw new Error("hook broke"); } });
  ingest("+12025550111", { type: "text", text: "what is the capital of France" });
  await settle();
  ingest("+12025550111", { type: "text", text: "explode please" });
  await settle();
  boom = true;
  ingest("+12025550111", { type: "text", text: "and once more" });
  await settle();
  const kinds = seen.map(([, e]) => e.t);
  assert.deepEqual(kinds.slice(0, 4), ["in", "task", "in", "error"]);
  assert.ok(seen.every(([account]) => account === "acct_alice"), "keyed by the account, never the phone number");
  assert.equal(seen[0]![1].len, "what is the capital of France".length);
  assert.equal(seen[1]![1].len, "an answer".length);
  assert.doesNotMatch(JSON.stringify(seen), /capital|France|explode|\+1202|model down/);
  assert.equal(sent.at(-1)!.content.text, "an answer", "the hook broke but the reply still went out");
});
