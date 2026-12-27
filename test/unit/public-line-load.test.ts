// What broke on the public iMessage line when many people used it at once (ADR-0305, E-1160..E-1169; found by
// scripts/load-imessage.ts). Mocked: Photon is a stub fetch, the models and the turn are stub functions; no network, no phone.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ProviderFailure } from "../../src/models/errors.ts";
import { createPhotonDelivery } from "../../src/photon/delivery.ts";
import { createPhotonOutbox } from "../../src/photon/outbox.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPublicIMessage, type PublicIMessageOptions } from "../../src/public/imessage-os.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { photonMessage } from "./photon-kit.ts";

const projectId = "pho_prj_public", line = "+12025550199";
const alice = "+12025550111", bob = "+12025550122";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 6000) {
  for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) assert.fail("not in time: " + what); await sleep(10); }
}

interface Sent { to: string; text: string; replyTo?: string; at: number }
type Setup = Partial<Pick<PublicIMessageOptions, "turn" | "inboundLimits" | "maxTurns" | "now">> & {
  dir?: string;
  /** Answers one send (its Idempotency-Key is `key`) instead of the stub (an error status), or undefined to let it through. */
  send?: (text: string, n: number, key: string) => Response | undefined;
  /** What Photon says about a message it is asked about; absent: still "dispatched". */
  state?: () => Record<string, unknown>;
  /** The bytes of an attachment; its size as Photon names it is in the id: pho_att_x_<bytes>. */
  content?: (id: string) => Promise<Response>;
};

const secret = randomBytes(32);
let seq = 0;
function event(phone: string, content: Record<string, unknown>, extra: Record<string, unknown> = {}, id = ++seq) {
  const common = { projectId, platform: "imessage" }, user = "pho_usr_" + phone.slice(-4), eventId = `pho_evt_${id}`;
  const body = Buffer.from(JSON.stringify({ id: eventId, type: "message.received", data: { projectId, object: {
    ...common, id: `pho_msg_in${id}`, status: "received",
    sentBy: { ...common, id: user, handle: phone, kind: "human" },
    receivedBy: { ...common, id: "pho_usr_line", handle: line, kind: "agent" },
    space: { ...common, id: "pho_spc_" + phone.slice(-4), kind: "direct", participantIds: [user, "pho_usr_line"] },
    content, ...extra,
  } } }));
  const timestamp = String(Math.floor(Date.now() / 1000));
  return { body, headers: { "webhook-id": eventId, "webhook-timestamp": timestamp, "webhook-signature": "v1," + createHmac("sha256", secret).update(`${eventId}.${timestamp}.`).update(body).digest("base64") } };
}

/** One run of the line. `close` is what a kill leaves behind, as far as the database goes: nothing is settled on the way out. */
function open(t: TestContext, o: Setup = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "pub-load-"));
  const sent: Sent[] = [];
  const downloads: string[] = [];
  let sends = 0;
  const request = (async (resource: Request | string | URL) => {
    const req = new Request(resource), path = new URL(req.url).pathname;
    const file = /\/attachments\/(pho_att_\w+?_(\d+))(\/content)?$/.exec(path);
    if (file && !file[3]) return Response.json({ id: file[1], filename: "note.mp3", contentType: "audio/mpeg", sizeBytes: Number(file[2]) });
    if (file) { downloads.push(file[1]!); return o.content ? o.content(file[1]!) : new Response(Buffer.from("ID3aaaaaaaaaaaaaaaa")); }
    if (path.endsWith("/messages")) {
      const body = await req.json() as { spaceId: string; content: { type: string; text?: string }; parentMessageId?: string };
      if (body.content.type !== "text") return Response.json({ id: "pho_msg_x", status: "dispatched" }, { status: 202 });
      const instead = o.send?.(body.content.text!, ++sends, req.headers.get("idempotency-key") ?? "");
      if (instead) return instead;
      sent.push({ to: body.spaceId.slice(-4), text: body.content.text!, at: Date.now(), ...(body.parentMessageId ? { replyTo: body.parentMessageId } : {}) });
      return Response.json({ id: `pho_msg_out${sent.length}`, status: "dispatched" }, { status: 202 });
    }
    const asked = req.method === "GET" ? /\/messages\/(\w+)$/.exec(path)?.[1] : undefined;
    if (asked) return Response.json(photonMessage(asked, o.state?.() ?? {}));
    return Response.json({ id: "pho_msg_x", status: "dispatched" }, { status: 202 });
  }) as typeof fetch;
  const pub = createPublicIMessage({
    projectId, webhookSecrets: [`whsec_${secret.toString("base64")}`], apiKey: "test-key", dbFile: join(dir, "imessage-os.sqlite"), key: secret,
    accountFor: ({ phone }) => phone.startsWith("+1202555") ? "acct_" + phone.slice(-4) : undefined,
    turn: async (_a, text) => ({ reply: `re: ${text}` }), acceptsAttachments: true, request,
    ...(o.turn ? { turn: o.turn } : {}), ...(o.inboundLimits ? { inboundLimits: o.inboundLimits } : {}), ...(o.maxTurns ? { maxTurns: o.maxTurns } : {}), ...(o.now ? { now: o.now } : {}),
  });
  let closed = false;
  const close = () => { if (!closed) { closed = true; pub.close(); } };
  t.after(() => { close(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows: a file still open */ } });
  const say = (phone: string, text: string, extra?: Record<string, unknown>, id?: number) => { const e = event(phone, { type: "text", text }, extra, id); return pub.ingest(e.body, e.headers); };
  const send = (phone: string, content: Record<string, unknown>, extra?: Record<string, unknown>) => { const e = event(phone, content, extra); return pub.ingest(e.body, e.headers); };
  const settle = async () => { await pub.kick(); await pub.idle(); await sleep(20); };
  const texts = (phone: string) => sent.filter((s) => s.to === phone.slice(-4)).map((s) => s.text);
  return { pub, dir, sent, downloads, say, send, settle, close, texts };
}

// ---- E-1161: what counts against the caps ----

test("E-1161: read receipts and repeated deliveries do not use up the line's cap", async (t) => {
  const s = open(t, { inboundLimits: { perSenderPerMinute: 3, linePerMinute: 4 } });
  s.say(alice, "one.");
  await s.settle();
  const again = seq;
  for (let i = 0; i < 10; i++) { s.send(alice, { type: "message.read" }, { parentMessageId: "pho_msg_out1" }); s.say(alice, "one.", {}, again); }
  seq = again + 100;
  s.say(alice, "two."); s.say(bob, "three.");
  await s.settle();
  assert.deepEqual(s.texts(alice), ["re: one.", "re: two."]);
  assert.deepEqual(s.texts(bob), ["re: three."]);
  assert.equal(s.pub.outbox.counts().read, 1, "the receipt itself still counts as read");
});

test("E-1161: strangers cannot use up the line of the people on it", async (t) => {
  const s = open(t, { inboundLimits: { linePerMinute: 5 } });
  s.say(alice, "first.");
  await s.settle();
  for (let i = 0; i < 40; i++) s.say(`+1303555${1000 + i}`, "hi");
  s.say(alice, "second.");
  await s.settle();
  assert.deepEqual(s.texts(alice), ["re: first.", "re: second."]);
});

test("a read receipt counts only for the chat the reply was sent to", async (t) => {
  const s = open(t);
  s.say(alice, "hello."); s.say(bob, "hello.");
  await s.settle();
  s.send(bob, { type: "message.read" }, { parentMessageId: "pho_msg_out" + (s.sent.findIndex((m) => m.to === "0111") + 1) });
  await s.settle();
  assert.equal(s.pub.outbox.counts().read, undefined);
});

// ---- E-1162: one person's slow file ----

test("E-1162: a slow download holds up only the person who sent the file, and stop ends it at once", async (t) => {
  let finish!: () => void;
  const slow = new Promise<void>((r) => { finish = r; });
  const s = open(t, { content: async () => { await slow; return new Response(Buffer.from("ID3aaaaaaaaaaaaaaaa")); } });
  s.send(alice, { type: "voice", attachmentId: "pho_att_slow_2000" });
  s.say(bob, "am I waiting for Alice?");
  await until("Bob's answer", () => s.texts(bob).length > 0);
  s.say(alice, "stop");
  await until("the stop", () => s.texts(alice).includes("Stopped."), 1500);
  s.say(alice, "something else.");
  finish();
  await until("the next answer", () => s.texts(alice).length > 1);
  assert.deepEqual(s.texts(alice), ["Stopped.", "re: something else."]);
});

// ---- E-1163: files in memory ----

test("E-1163: large files are taken one after another, not all into memory at once; everyone is answered", async (t) => {
  const release: (() => void)[] = [];
  const s = open(t, { turn: async (_a, _t, _s, input) => { await new Promise<void>((r) => release.push(r)); return { reply: `heard ${input!.attachments.length}` }; } });
  const people = ["+12025550131", "+12025550132", "+12025550133"];
  for (const p of people) s.send(p, { type: "voice", attachmentId: `pho_att_${p.slice(-4)}_9000000` });
  await until("the first turn", () => release.length > 0);
  await sleep(100);
  assert.equal(s.downloads.length, 1, "the second 9 MB file waits until the first is out of memory");
  for (let done = 0; done < people.length; done++) { await until("turn " + done, () => release.length > done, 8000); release[done]!(); }
  await until("all answers", () => s.sent.length === 3);
  assert.deepEqual(people.map((p) => s.texts(p)), [["heard 1"], ["heard 1"], ["heard 1"]]);
});

test("E-1163: a file that ended the process three times is given up instead of ending it forever", async (t) => {
  let run = open(t, { content: () => new Promise<never>(() => {}) });
  run.send(alice, { type: "voice", attachmentId: "pho_att_bad_9000000" });
  for (let i = 0; i < 3; i++) {
    void run.pub.kick();
    await until("download " + i, () => run.downloads.length > 0);
    run.close();
    run = open(t, { dir: run.dir, content: () => new Promise<never>(() => {}) });
  }
  void run.pub.kick();
  await until("the note", () => run.sent.length > 0);
  assert.match(run.texts(alice)[0]!, /could not read that file/);
  assert.equal(run.downloads.length, 0);
});

// ---- E-1164: what a killed run leaves behind ----

test("E-1164: after a kill, the person whose turn was running is told once, and waiting messages are answered", async (t) => {
  let begun = 0;
  const one = open(t, { turn: () => { begun++; return new Promise<never>(() => {}); } });
  one.say(alice, "research everything.");
  await until("the turn", () => begun === 1);
  one.say(alice, "and one more thing."); // during the turn
  one.say(bob, "are you there?"); // read, but its turn has not begun
  one.close();
  const two = open(t, { dir: one.dir });
  await two.settle();
  assert.equal(two.texts(alice).filter((x) => /I restarted while working/.test(x)).length, 1, JSON.stringify(two.sent));
  assert.ok(two.texts(alice).includes("re: and one more thing."), "sent during the turn: not started, so it runs now");
  assert.ok(!two.texts(alice).some((x) => /re: research/.test(x)), "a started turn is never run again");
  assert.deepEqual(two.texts(bob), ["re: are you there?"]);
  two.close();
  const three = open(t, { dir: one.dir });
  await three.settle();
  assert.equal(three.sent.length, 0, "nothing is told or answered twice");
});

test("E-1164: a reply that was written but not sent when the run ended goes out in the next run, once", async (t) => {
  let tried = false;
  const one = open(t, { send: () => { tried = true; one.close(); return Response.json({}, { status: 500 }); } });
  one.say(alice, "what is 2+2?");
  await until("the send", () => tried);
  const two = open(t, { dir: one.dir });
  await until("the reply", () => two.sent.length > 0);
  await two.settle();
  assert.deepEqual(two.texts(alice), ["re: what is 2+2?"]);
});

// ---- E-1165: nobody is met with silence ----

test("E-1165: a message sent during a turn is answered next, once and in order", async (t) => {
  let release!: () => void;
  const s = open(t, { turn: async (_a, text) => { if (text === "first.") await new Promise<void>((r) => { release = r; }); return { reply: `re: ${text}` }; } });
  s.say(alice, "first.");
  await until("the turn", () => release !== undefined);
  s.say(alice, "second."); s.say(alice, "third.");
  await sleep(50);
  release();
  await until("both answers", () => s.texts(alice).length === 2);
  assert.deepEqual(s.texts(alice), ["re: first.", "re: second.\nthird."]);
});

test("E-1165: a turn that fails says so", async (t) => {
  const s = open(t, { turn: async () => { throw new Error("model down"); } });
  s.say(alice, "hello.");
  await s.settle();
  assert.equal(s.sent.length, 1);
  assert.match(s.texts(alice)[0]!, /couldn't answer that/);
});

// ---- E-1167: turns at once ----

test("E-1167: only so many turns run at once; the others wait their turn and are answered", async (t) => {
  let now = 0, most = 0;
  const s = open(t, { maxTurns: 3, turn: async (_a, text) => { most = Math.max(most, ++now); await sleep(30); now--; return { reply: `re: ${text}` }; } });
  const people = Array.from({ length: 12 }, (_, i) => `+1202555${2000 + i}`);
  for (const p of people) s.say(p, "hello.");
  await s.settle();
  assert.equal(most, 3);
  assert.ok(people.every((p) => s.texts(p).join() === "re: hello."), JSON.stringify(s.sent));
});

test("E-1167: a stop reaches someone who is still waiting for a place", async (t) => {
  let release!: () => void;
  const asked: string[] = [];
  const s = open(t, { maxTurns: 1, turn: async (_a, text) => { asked.push(text); await new Promise<void>((r) => { release = r; }); return { reply: "done" }; } });
  s.say(alice, "long work.");
  await until("Alice's turn", () => asked.length === 1);
  s.say(bob, "me too.");
  await sleep(1400); // read and waiting for a place
  s.say(bob, "stop");
  await until("the stop", () => s.texts(bob).includes("Stopped."));
  release();
  await until("Alice's answer", () => s.texts(alice).length === 1);
  await sleep(50);
  assert.deepEqual(asked, ["long work."]);
});

// ---- E-1168: sending ----

test("E-1168: a reply Photon failed to take once goes out within seconds and before the next one", async (t) => {
  const s = open(t, { send: (_t, n) => n === 1 ? Response.json({ error: "busy" }, { status: 500 }) : undefined });
  s.say(alice, "first.");
  await until("the first try", () => s.pub.outbox.counts().unknown === 1);
  void s.pub.deliver("acct_0111", "a reminder"); // written after the reply, so it must arrive after it
  await until("both", () => s.sent.length === 2, 4000);
  assert.deepEqual(s.texts(alice), ["re: first.", "a reminder"]);
});

test("E-1168: a part that stays stuck stops holding back the later ones after a while, and other chats never wait for it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ordered-"));
  const db = new DatabaseSync(join(dir, "o.sqlite"));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  let clock = 1_000_000;
  const outbox = createPhotonOutbox(db, () => clock, { maxAttempts: 20 });
  const sent: string[] = [];
  const delivery = createPhotonDelivery({
    outbox, uploadText: async () => "x", warn: () => {}, ordered: { retryMs: [30_000], holdMs: 60_000 },
    submit: async (_chat, content) => { const { text } = content as { text: string }; if (text === "stuck") throw new Error("no answer"); sent.push(text); return { status: "dispatched", id: "m" + sent.length }; },
  });
  assert.deepEqual(await delivery.sendText("a", "stuck"), ["unknown"]);
  assert.deepEqual(await delivery.sendText("a", "later"), ["queued"], "not sent ahead of the one before it");
  assert.deepEqual(await delivery.sendText("b", "elsewhere"), ["dispatched"]);
  clock += 61_000;
  await delivery.retryPending();
  assert.deepEqual(sent, ["elsewhere", "later"]);
  assert.equal(outbox.pending("a").length, 1, "still tried again later");
});

test("E-1168: an outage longer than five tries does not lose the reply", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ordered-"));
  const db = new DatabaseSync(join(dir, "o.sqlite"));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  let clock = 1_000_000, down = true;
  const outbox = createPhotonOutbox(db, () => clock, { maxAttempts: 20 });
  const delivery = createPhotonDelivery({ outbox, uploadText: async () => "x", warn: () => {}, ordered: { retryMs: [20_000, 300_000] }, submit: async () => { if (down) throw new Error("down"); return { status: "dispatched", id: "m" }; } });
  await delivery.sendText("a", "hello");
  for (let i = 0; i < 9; i++) { clock += 301_000; await delivery.retryPending(); }
  down = false;
  clock += 301_000;
  await delivery.retryPending();
  assert.deepEqual(outbox.counts(), { dispatched: 1 });
});

// ---- Deleting an account ----

test("forgetting an account leaves none of its words in the database's files", async (t) => {
  const s = open(t, { turn: async () => ({ reply: "the secret reply zebra" }) });
  s.say(alice, "my secret question giraffe.");
  await s.settle();
  s.pub.forget("acct_0111");
  for (const f of ["imessage-os.sqlite", "imessage-os.sqlite-wal"].map((n) => join(s.dir, n)).filter((f) => existsSync(f))) assert.doesNotMatch(readFileSync(f, "latin1"), /zebra|giraffe/, f);
});

// ---- E-1160: free models that are only busy ----

function people(t: TestContext, n: number, complete: () => Promise<string>, requestsPerDay = 1000) {
  const dir = mkdtempSync(join(tmpdir(), "impex-busy-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "fake", model: "a", tier: "efficient", price: { input: 0, output: 0 }, context: 64_000, tools: true }],
    providers: () => ({ complete: async () => ({ text: await complete(), toolCalls: [], model: "m", stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null }) }) as never,
  });
  t.after(() => { platform.api.close(); accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  const who = Array.from({ length: n }, (_, i) => {
    const id = accounts.createPasswordAccount(`p${i}@example.test`, "hash", Date.now())!;
    platform.store.provision(id, Date.now());
    return { id, conversation: platform.store.tenant(id).createConversation("c", Date.now()).id };
  });
  return { platform, who };
}

test("E-1160: when every place at the provider is taken, a message waits for one and is answered; the refusals cost nothing", async (t) => {
  let at = 0;
  const s = people(t, 5, async () => {
    if (at >= 2) throw new ProviderFailure("model broker: busy", { status: 429, retryAfterMs: 200 }); // the broker takes a few calls at once
    at++;
    try { await sleep(60); return "an answer"; } finally { at--; }
  }, 6); // 90% of the provider's day is used: five answers fit, a call that was turned away must not count
  const replies = await Promise.all(s.who.map((p) => s.platform.chat.turn(p.id, p.conversation, "hello", { patienceMs: 15_000 })));
  assert.deepEqual(replies.map((r) => r.reply), Array(5).fill("an answer"));
});

test("ADR-0415: a listed provider the broker has no key for yet costs one short question every ten minutes, no waiting and no allowance", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "impex-nokey-")), accounts = new Accounts(":memory:", randomBytes(32)), asked: string[] = [];
  let connected = false, later = 0;
  const free = { price: { input: 0, output: 0 }, context: 64_000, tools: true };
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => Date.now() + later,
    policies: ["nokey", "other"].map((provider) => ({ provider, endUsers: "allowed" as const, trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } })),
    // Nothing of its allowance is used, so it would come first every time: both of its models rest together.
    candidates: [{ provider: "nokey", model: "a", tier: "strong", ...free }, { provider: "nokey", model: "b", tier: "efficient", ...free }, { provider: "other", model: "c", tier: "efficient", ...free }],
    providers: (p: string) => ({ complete: async () => {
      asked.push(p);
      if (p === "nokey" && !connected) throw new ProviderFailure("model broker: not-connected", { status: 503 });
      return { text: `from ${p}`, toolCalls: [], model: "m", stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  t.after(() => { platform.api.close(); accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  const id = accounts.createPasswordAccount("p@example.test", "hash", Date.now())!;
  platform.store.provision(id, Date.now());
  const conversation = platform.store.tenant(id).createConversation("c", Date.now()).id;
  const began = Date.now();
  for (let i = 0; i < 4; i++) assert.equal((await platform.chat.turn(id, conversation, "hello")).reply, "from other");
  assert.ok(Date.now() - began < 3_000);
  assert.deepEqual(asked, ["nokey", "other", "other", "other", "other"]);
  assert.equal(accounts.used("pool:nokey:requests", 86_400_000, Date.now()), 0);
  connected = true;
  later = 11 * 60_000;
  assert.equal((await platform.chat.turn(id, conversation, "hello")).reply, "from nokey", "used by itself once the key is there");
});

test("E-1160: without patience (the web app) a full provider still answers at once that no model is free; a stop ends the wait", async (t) => {
  const s = people(t, 2, async () => { throw new ProviderFailure("model broker: busy", { status: 429, retryAfterMs: 2000 }); });
  const [a, b] = s.who as [typeof s.who[0], typeof s.who[0]];
  const began = Date.now();
  assert.equal((await s.platform.chat.turn(a.id, a.conversation, "hello")).limited, "no-free-model");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  assert.equal((await s.platform.chat.turn(b.id, b.conversation, "hello", { patienceMs: 60_000, signal: stop.signal })).limited, "cancelled");
  assert.ok(Date.now() - began < 1500, "neither waited for the models");
});

// ---- E-1305: what became of a text Photon took ----

test("E-1305: the line writes down why Photon could not confirm a text, and still takes a confirmation that comes later", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = Date.now();
  let state: Record<string, unknown> = { status: "accepted", acceptance: { code: "delivery_confirmation_timed_out", message: "No confirmation came in time." } };
  const s = open(t, { now: () => clock, state: () => state });
  s.say(alice, "one.");
  await s.settle();
  assert.deepEqual(s.pub.outbox.counts(), { dispatched: 1 });
  t.mock.timers.tick(30_000);
  await until("Photon's answer", () => s.pub.outbox.counts().accepted === 1);
  assert.equal(s.pub.outbox.unconfirmed()[0]!.failure, "delivery_confirmation_timed_out");
  state = { status: "delivered" };
  clock += 60 * 60_000;
  t.mock.timers.tick(30_000);
  await until("the late confirmation", () => s.pub.outbox.counts().delivered === 1);
});

test("E-1305: when Photon does not know whether it sent an answer, the same request is made again, not given up", async (t) => {
  const keys: string[] = [];
  const failure = { type: "https://docs.photon.codes/problems/message-submission-unknown", title: "Submission unknown", status: 504, code: "MESSAGE_SUBMISSION_UNKNOWN", detail: "x" };
  const s = open(t, { send: (_text, n, key) => { keys.push(key); return Response.json(photonMessage("pho_msg_first", n === 1 ? { status: "failed", failure } : {}), { status: 202 }); } });
  s.say(alice, "one.");
  await until("a second try", () => keys.length === 2);
  await s.settle();
  assert.deepEqual(s.pub.outbox.counts(), { dispatched: 1 });
  assert.equal(keys[0], keys[1], "the same key: Photon gives the first message back and sends nothing twice");
});
