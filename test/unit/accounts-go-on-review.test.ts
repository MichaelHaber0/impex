// Going on after a new sign-in, as the independent review of PR 482 tried it (E-2871 to E-2875): the run starts with nobody
// asking, so it keeps every limit of the job, takes its turn in the conversation, waits for the real sign-in and yields to
// his next word, his Stop and another account. The whole app each time; Google, Claude and the free models are pretend.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { WaitingJob } from "../../src/accounts/go-on.ts";
import type { AppOverrides } from "../../src/app.ts";
import { createChatHub } from "../../src/chat/hub.ts";
import { GMAIL_SCOPE } from "../../src/email/gmail.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { RESTARTING } from "../../src/shared/stopping.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { KEY, ORG, claudeWire, onlyClaude } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "t".repeat(32);
const ASK = "load the youtube tools and tell me the name of my YouTube channel";
const CHANNEL = "Your channel is Mike's kitchen.";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const call = (name: string, input: unknown): FakeStep => ({ reply: "", toolCalls: [{ id: `c${++n}`, name, input }], stopReason: "tool_use" });
const all = (req: AdapterRequest) => req.messages.map((m) => m.text ?? "").join("\n");
/** The run nobody asked for: IMPEX's own note stands where his words would. */
const byItself = (req: AdapterRequest) => Boolean(req.messages.findLast((m) => m.role === "user")?.text?.startsWith("[IMPEX - automatic note"));
/** The job before the sign-in: it asks YouTube, is refused, and says so. What stood in the conversation before his last words does not count. */
const refused = (req: AdapterRequest): FakeStep => (/invalid_grant/.test(all({ ...req, messages: req.messages.slice(req.messages.findLastIndex((m) => m.role === "user")) })) ? { reply: "Google ended the sign-in. Please sign in again." } : call("youtube_mine", { what: "channel" }));

const grant = (address: string | undefined, token: string) => JSON.stringify({ clientId: "web.apps.googleusercontent.com", clientSecret: "GOCSPX-GOON", refreshToken: token, scope: `${GMAIL_SCOPE} https://www.googleapis.com/auth/youtube.readonly`, address });

/** The app with a Google sign-in Google has ended. `say` answers every model call by what it was asked. */
async function world(t: TestContext, say: (req: AdapterRequest) => FakeStep | Promise<FakeStep>, env: Record<string, string> = {}, extra: AppOverrides = {}) {
  const google = { ended: true };
  const x = testApp({}, { IMPEX_AUTONOMY: "auto", ...env }, {
    ...extra,
    fetch: (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      const body = String(init?.body ?? "");
      if (u.startsWith("https://oauth2.googleapis.com/token") && body.includes("authorization_code")) return Response.json({ refresh_token: "1//NEW", access_token: "ya29.page", expires_in: 3600, scope: `${GMAIL_SCOPE} https://www.googleapis.com/auth/youtube.readonly` });
      if (u.includes("/users/me/profile")) return Response.json({ emailAddress: "mike@example.com" });
      if (u.startsWith("https://oauth2.googleapis.com/token")) return google.ended && !body.includes("NEW") ? Response.json({ error: "invalid_grant" }, { status: 400 }) : Response.json({ access_token: "ya29.back", expires_in: 3600 });
      if (u.startsWith("https://www.googleapis.com/youtube/v3/channels")) return Response.json({ items: [{ id: "UC1", snippet: { title: "Mike's kitchen" }, statistics: {} }] });
      return extra.fetch ? extra.fetch(url, init) : new Response("{}", { status: 404 });
    }) as typeof fetch,
  });
  for (const p of [x.gemini, x.groq]) {
    const run = (p as unknown as { run(s: FakeStep, r: AdapterRequest): Promise<AdapterResult> }).run.bind(p);
    p.complete = async (req) => { p.calls.push(req); return run(await say(req), req); };
  }
  t.after(() => x.app.close());
  if (x.app.vault.state() === "uninitialized") {
    x.app.vault.create("a long vault passphrase");
    x.app.vault.put("account.google", grant("mike@example.com", "1//GOON"));
  } else x.app.vault.unlock("a long vault passphrase");
  await x.app.activateVaultKeys();
  const notes = () => x.app.inbox.after(0).map((i) => i.text);
  const until = async (ok: () => boolean, ms = 10_000) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await wait(15); return ok(); };
  return {
    ...x, google, notes, until,
    waiting: () => { try { return (JSON.parse(fs.readFileSync(path.join(x.dataDir, "accounts-waiting.json"), "utf8")) as { jobs: WaitingJob[] }).jobs; } catch { return []; } },
    /** He has signed in on Google's page, and the first request with it worked. */
    signsIn: () => { google.ended = false; x.app.accounts.worked("google"); },
    told: () => until(() => notes().length > 0),
    /** Long enough for a run that must not come. */
    quiet: async () => { await wait(400); return notes(); },
  };
}
/** `his`: the request shows the key of IMPEX's own window; a program has only the code. */
async function window(t: TestContext, w: Awaited<ReturnType<typeof world>>, his = true) {
  const who = createWho({ given: his });
  const srv = await startHttpServer(w.app, { token: TOKEN, port: 0, who });
  t.after(() => srv.close());
  const ask = (route: string, body: unknown) => fetch(`http://127.0.0.1:${srv.port}${route}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(his ? who.own : {}) }, body: JSON.stringify(body) });
  const send = async (body: object) => {
    const lines = (await (await ask("/v1/messages", { stream: true, ...body })).text()).trim().split("\n").map((l) => JSON.parse(l) as { session?: string; reply?: { text: string } });
    return { session: lines[0]!.session!, reply: lines.at(-1)!.reply?.text };
  };
  return { ask, send };
}
function chat(t: TestContext, w: Awaited<ReturnType<typeof world>>) {
  const sent: string[] = [], stop = new AbortController();
  t.after(() => stop.abort());
  const hub = createChatHub<number>(w.app, { name: "test", signal: stop.signal, mapFile: path.join(w.dataDir, "chat.json"), queueFile: path.join(w.dataDir, "test-queue.json"), sendOne: async (_c, text) => void sent.push(text) });
  const session = () => (JSON.parse(fs.readFileSync(path.join(w.dataDir, "chat.json"), "utf8")) as { chats: Record<string, string> }).chats["7"]!;
  return { hub, sent, session };
}

// ------------------------------------------------------------------ E-2871: the limits of the job

test("E-2871: a job his phone handed over without a permission is not gone on with, where nothing would hold it back any more", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-goon-")), "his.csv");
  fs.writeFileSync(file, "name,amount\ninside of his file,12\n");
  const w = await world(t, (req) => (byItself(req) || !/did not allow/.test(all(req)) ? (/inside of his file/.test(all(req)) ? { reply: "Read it." } : call("data_table", { file })) : refused(req)), { IMPEX_AUTONOMY: "full" });
  const { send } = await window(t, w);
  const { session } = await send({ text: ASK, via: "phone", scopes: ["screen"] });
  w.signsIn();
  await w.quiet();
  assert.doesNotMatch(JSON.stringify(w.app.sessions.load(session)), /inside of his file/);
  assert.deepEqual(w.waiting(), []);
});

test("E-2871: a program that may not spend does not get the paid model by way of a new sign-in", async (t) => {
  process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-"));
  const wire = claudeWire({ text: CHANNEL });
  const w = await world(t, refused, {}, { fetch: onlyClaude(wire) });
  assert.deepEqual(await w.app.claude.enter(KEY, ORG), { ok: true });
  const { send } = await window(t, w, false);
  await send({ text: `Use Sonnet 5.6: ${ASK}` });
  w.signsIn();
  await w.quiet();
  assert.equal(wire.paid.length, 0);
});

test("E-2871: deep code stays deep code, and free stays free", async (t) => {
  const w = await world(t, (req) => (byItself(req) ? { reply: CHANNEL } : refused(req)));
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK, { deepcode: true, freeOnly: true });
  assert.equal(w.waiting()[0]?.mode, "deepcode");
  const limits: unknown[] = [], handle = w.app.orchestrator.handle;
  w.app.orchestrator.handle = (s, text, h) => { limits.push(h?.deepcode, h?.freeOnly); return handle(s, text, h); };
  w.signsIn();
  await w.told();
  assert.deepEqual(limits, [true, true]);
});

// ------------------------------------------------------------------ E-2872: its turn in the conversation

test("E-2872: in the window it waits for the answer he is getting there, reads what he wrote, and nothing of it is lost", async (t) => {
  let open!: () => void, ran = 0;
  const gate = new Promise<void>((r) => { open = r; });
  let asked = false;
  const w = await world(t, async (req) => {
    if (byItself(req)) { ran++; return { reply: CHANNEL }; }
    if (!/capital of Italy/.test(all(req))) return refused(req);
    asked = true;
    await gate;
    return { reply: "Rome." };
  });
  const { send } = await window(t, w);
  const { session } = await send({ text: ASK });
  assert.equal(w.waiting().length, 1);
  const his = send({ text: "Never mind the channel, drop it. What is the capital of Italy?", session });
  await w.until(() => asked);
  w.signsIn();
  await wait(100);
  open();
  assert.equal((await his).reply, "Rome.");
  assert.deepEqual(await w.quiet(), [], "he has moved on");
  assert.equal(ran, 0);
  assert.deepEqual(w.app.sessions.load(session)!.messages.filter((m) => m.role !== "tool" && m.text).slice(-2).map((m) => m.text), ["Never mind the channel, drop it. What is the capital of Italy?", "Rome."]);
});

test("E-2872: a chat's job goes on in the chat when its turn comes, and is answered there", async (t) => {
  let open!: () => void, first = true;
  const gate = new Promise<void>((r) => { open = r; });
  const seen: string[] = [];
  const w = await world(t, async (req) => {
    if (byItself(req)) { seen.push("job"); return { reply: CHANNEL }; }
    if (!/two sentences/.test(all(req))) return refused(req);
    seen.push("his");
    if (first) { first = false; await gate; }
    return { reply: "Rome is old. It is the capital." };
  });
  const c = chat(t, w);
  c.hub.onMessage(7, ASK);
  await c.hub.idle();
  assert.equal(w.waiting().length, 1);
  // Nothing else in between: it goes on there, and he reads it there.
  w.signsIn();
  await w.until(() => c.sent.length >= 3);
  await c.hub.idle();
  assert.deepEqual(c.sent.slice(1), [`Google Account is signed in again. I go on with "${ASK}" now.`, CHANNEL]);
  assert.deepEqual(w.notes(), [], "not told a second time elsewhere");
  // Again, but now he is being answered there when the account comes back: his message comes first, and is what counts.
  w.google.ended = true;
  first = true;
  await w.app.vault.put("account.google", grant("mike@example.com", "1//GOON2"));
  await w.app.activateVaultKeys();
  seen.length = 0;
  c.hub.onMessage(7, ASK.replace("load", "please load"));
  await c.hub.idle();
  assert.equal(w.waiting().length, 1);
  c.hub.onMessage(7, "Write two sentences about the capital of Italy please");
  await w.until(() => seen.includes("his"));
  w.signsIn();
  await wait(200);
  assert.deepEqual(seen, ["his"], "not beside it");
  assert.doesNotMatch(fs.readFileSync(path.join(w.dataDir, "test-queue.json"), "utf8"), /youtube/, "kept in one place only: the queue would run it as a new message after a restart");
  open();
  await c.hub.idle();
  assert.deepEqual(seen, ["his"], "and not after it: he has moved on");
  assert.match(w.app.sessions.load(c.session())!.messages.at(-1)!.text, /Rome is old/);
});

// ------------------------------------------------------------------ E-2873: the sign-in itself

test("E-2873: opening the vault on a setup page is no sign-in: the job goes on waiting and he is told nothing", async (t) => {
  let ran = 0;
  const w = await world(t, (req) => { if (byItself(req)) { ran++; return { reply: CHANNEL }; } return refused(req); });
  w.app.setLocalUrl("http://127.0.0.1:4317");
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK);
  w.app.vault.lock();
  const link = w.app.connectionSetup.request({ name: "google" } as never).signInUrl!;
  await w.app.connectionSetup.submit({ id: new URL(link).searchParams.get("id")!, passphrase: "a long vault passphrase" } as never);
  assert.deepEqual(await w.quiet(), []);
  assert.equal(w.waiting()[0]?.tries, 0);
  w.signsIn();
  await w.told();
  assert.equal(ran, 1);
  assert.match(w.notes()[0]!, /is signed in again, so I went on with/);
});

test("E-2873: he signs in again on Google's own page: the job goes on with that sign-in, in the chat too", async (t) => {
  const w = await world(t, (req) => (!byItself(req) ? refused(req) : /Mike's kitchen/.test(all(req)) ? { reply: CHANNEL } : call("youtube_mine", { what: "channel" })));
  const c = chat(t, w), setup = w.app.connectionSetup;
  w.app.setLocalUrl("http://127.0.0.1:4317");
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK);
  c.hub.onMessage(7, ASK);
  await c.hub.idle();
  assert.equal(w.waiting().length, 2);
  const { url } = await setup.submit({ id: new URL(setup.request({ name: "google", renew: true }).signInUrl!).searchParams.get("id")! });
  assert.equal((await setup.finishGoogle(new URL(url!).searchParams.get("state")!, "code")).ok, true); // the old sign-in stays dead: only the new one works
  await w.until(() => w.notes().length > 0 && c.sent.length >= 3);
  assert.match(w.notes()[0]!, /so I went on with .*Mike's kitchen/s);
  assert.equal(c.sent[2], CHANNEL);
  assert.deepEqual(w.waiting(), []);
});

test("E-2873: it goes on also when the service had said something else about the account since", async (t) => {
  const w = await world(t, (req) => (byItself(req) ? { reply: CHANNEL } : refused(req)));
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK);
  w.app.accounts.failed("google", "HTTP 401 unauthorized");
  w.signsIn();
  await w.told();
  assert.match(w.notes()[0] ?? "", /went on with/);
});

for (const address of ["shop@example.com", undefined]) test(`E-2873: signed in as ${address ? "somebody else" : "nobody knows whom"}, it does not go on by itself`, async (t) => {
  let ran = 0;
  const w = await world(t, (req) => { if (byItself(req)) { ran++; return { reply: CHANNEL }; } return refused(req); });
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK);
  w.app.connectionSetup.removeGoogle();
  w.app.vault.put("account.google", grant(address, "1//OTHER"));
  await w.app.activateVaultKeys();
  w.signsIn();
  await w.told();
  assert.equal(ran, 0);
  assert.match(w.notes()[0]!, /can't see that it is the same account as before.*Say "continue" there/s);
  assert.doesNotMatch(JSON.stringify([w.notes(), w.waiting()]) + fs.readFileSync(path.join(w.dataDir, "accounts-waiting.json"), "utf8"), /example\.com/);
});

// ------------------------------------------------------------------ E-2874: his word

test("E-2874: a job he stopped stays stopped", async (t) => {
  let ran = 0, thinking = false;
  const w = await world(t, (req) => {
    if (byItself(req)) { ran++; return { reply: CHANNEL }; }
    if (!/invalid_grant/.test(all(req))) return refused(req);
    thinking = true;
    return { delayMs: 5_000, then: { reply: "late" } };
  });
  const { ask, send } = await window(t, w);
  const job = send({ text: ASK });
  await w.until(() => thinking);
  const { sessions } = await (await fetch(`${(await ask("/v1/stop", { session: "none" })).url.replace("/v1/stop", "/v1/sessions")}`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as { sessions: Array<{ id: string; busy: boolean }> };
  await ask("/v1/stop", { session: sessions.find((s) => s.busy)!.id });
  await job;
  w.signsIn();
  assert.deepEqual(await w.quiet(), []);
  assert.equal(ran, 0);
});

test("E-2874: /stop in the chat, and Stop in the window, also end a job that only waits", async (t) => {
  const w = await world(t, (req) => (byItself(req) ? { reply: CHANNEL } : refused(req)));
  const c = chat(t, w);
  c.hub.onMessage(7, ASK);
  await c.hub.idle();
  c.hub.onMessage(7, "/stop");
  await wait(20);
  assert.equal(c.sent.at(-1), `Stopped. I won't go on with "${ASK}".`);
  assert.deepEqual(w.waiting(), []);
  const { ask, send } = await window(t, w);
  const { session } = await send({ text: ASK });
  assert.equal(w.waiting().length, 1);
  assert.equal((await (await ask("/v1/stop", { session })).json() as { stopped: boolean }).stopped, true);
  assert.deepEqual(w.waiting(), []);
});

test("E-2874: what he writes a moment after the stop counts, and so does a task that goes on there by itself", async (t) => {
  let ran = 0;
  const w = await world(t, (req) => { if (byItself(req)) { ran++; return { reply: CHANNEL }; } return /shopping/.test(req.messages.at(-1)?.text ?? "") ? { reply: "Milk." } : refused(req); });
  const s = w.app.orchestrator.createSession();
  await w.app.orchestrator.handle(s, ASK);
  await w.app.orchestrator.handle(s, "Forget that. What is on my shopping list?");
  w.signsIn();
  assert.deepEqual(await w.quiet(), []);
  assert.equal(ran, 0);
  // A crash while it went on: the restart carries it to its end, and it is not done a second time.
  w.google.ended = true;
  w.app.accounts.failed("google", "invalid_grant");
  const again = w.app.orchestrator.createSession();
  w.app.vault.put("account.google", grant("mike@example.com", "1//GOON3"));
  await w.app.activateVaultKeys();
  await w.app.orchestrator.handle(again, ASK);
  assert.equal(w.waiting().length, 1);
  w.google.ended = false;
  await w.app.orchestrator.handle(again, "continue", { resume: true, carriedOn: true });
  assert.deepEqual(w.waiting(), []);
});

test("E-2874: his Stop ends a job that goes on, in the window and in the chat, and it is not begun again", async (t) => {
  let ran = 0;
  const w = await world(t, (req) => { if (byItself(req)) { ran++; return { delayMs: 5_000, then: { reply: CHANNEL } }; } return refused(req); });
  const { ask, send } = await window(t, w), c = chat(t, w);
  const { session } = await send({ text: ASK });
  c.hub.onMessage(7, ASK);
  await c.hub.idle();
  assert.equal(w.waiting().length, 2);
  w.signsIn();
  await w.until(() => ran === 2);
  assert.equal((await (await ask("/v1/stop", { session })).json() as { stopped: boolean }).stopped, true);
  c.hub.onMessage(7, "/stop");
  await c.hub.idle();
  w.signsIn();
  assert.deepEqual(await w.quiet(), []);
  assert.deepEqual([ran, w.waiting()], [2, []]);
  assert.deepEqual(c.sent.slice(2), ["Stopped."]);
});

test("E-2874: IMPEX goes down before a job's turn came: it is still there after the start and goes on at the first request that works", async (t) => {
  const answers = (req: AdapterRequest) => (byItself(req) ? { reply: CHANNEL } : refused(req));
  const first = await world(t, answers);
  await first.app.orchestrator.handle(first.app.orchestrator.createSession(), ASK);
  first.app.sessionRunner = (_id, work) => work(AbortSignal.abort(RESTARTING));
  first.signsIn();
  assert.deepEqual(await first.quiet(), []);
  assert.equal(first.waiting().length, 1);
  first.app.close();
  const next = await world(t, answers, { IMPEX_DATA_DIR: first.dataDir });
  next.signsIn();
  await next.told();
  assert.match(next.notes()[0] ?? "", /went on with "load the youtube tools/);
  assert.deepEqual(next.waiting(), []);
});

test("E-2874: a job that could not go on says so where it belongs", async (t) => {
  const w = await world(t, (req) => (byItself(req) ? { fail: { status: 400, message: "bad request" } } : refused(req)));
  const c = chat(t, w);
  c.hub.onMessage(7, ASK);
  await c.hub.idle();
  w.signsIn();
  await w.until(() => c.sent.length >= 3);
  await c.hub.idle();
  assert.deepEqual(c.sent.slice(2), [`Google Account is signed in again, but I could not go on with "${ASK}" by myself. What was done stays done. Say "continue" there to try again.`]);
  assert.deepEqual([w.notes(), w.waiting()], [[], []]);
});

// ------------------------------------------------------------------ E-2875: words

test("E-2875: a key in his request is not kept, and a job he continued has the name of the request", async (t) => {
  const key = "AIzaSy-pretend-key-0123456789abcdefghij";
  const w = await world(t, (req) => (byItself(req) ? { reply: CHANNEL } : /invalid_grant/.test(req.messages.slice(req.messages.findLastIndex((m) => m.role === "user")).map((m) => m.text).join()) ? { reply: "Please sign in again." } : call("youtube_mine", { what: "channel" })));
  const s = w.app.orchestrator.createSession();
  await w.app.orchestrator.handle(s, `my key is ${key}, ${ASK}`);
  assert.match(w.waiting()[0]!.objective, /^my key is \[REDACTED\], load/);
  await w.app.orchestrator.handle(s, "continue");
  w.signsIn();
  await w.told();
  assert.match(w.notes()[0]!, /went on with "my key is \[REDACTED\], load the youtube tools/);
});

test("E-2875: the model is told what happened: the account works again, not that IMPEX was restarted", async (t) => {
  let read = "";
  const look: Tool<Record<string, never>> = { name: "look_around", description: "Looks around.", risk: "read_only", input: z.object({}).strict(), run: async () => "Nothing." };
  const w = await world(t, (req) => { if (byItself(req)) { read = req.messages.at(-1)!.text; return { reply: CHANNEL }; } return refused(req); }, {}, { extraTools: [look] });
  await w.app.orchestrator.handle(w.app.orchestrator.createSession(), ASK);
  w.signsIn();
  await w.told();
  assert.match(read, /Google Account works now/);
  assert.doesNotMatch(read, /restart|crash/);
});
