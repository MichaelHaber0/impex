// The safeword in the IMPEX window (ADR-0404), through the real server on a local port. Models are fakes, Photon is a stub and
// every word here is made up. The page itself is checked in safeword-page.test.ts.
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";
import { photonMessage } from "./photon-kit.ts";

const WORD = "Blue7Canoe!";
const secret = /blue\W*7\W*canoe/i;
const TOKEN = "t".repeat(32);
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const saved = (dir: string) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "latin1")).join("\n");

async function server(t: TestContext, gemini: FakeStep[] = [], env: Record<string, string> = {}) {
  const x = testApp({ gemini }, env);
  const ran: string[] = [];
  const tool = <T>(name: string, input: z.ZodType<T>): Tool<T> => ({ name, description: name, risk: "consequential", input, run: async () => { ran.push(name); return `${name}: ok`; } });
  x.app.tools.add([tool("delete_file", z.object({ file: z.string() }).strict()), tool("pay_invoice", z.object({ to: z.string(), amount: z.number() }).strict())]);
  const who = createWho({ given: false });
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who });
  t.after(async () => { await srv.close(); x.app.close(); });
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...who.own }; // the page in IMPEX's own window
  const post = async (route: string, body: unknown): Promise<{ status: number; data: Json }> => {
    const res = await fetch(base + route, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const get = async (route: string): Promise<Json> => (await fetch(base + route, { headers })).json();
  /** What he types in a new conversation or in `session`, and IMPEX's whole answer. */
  const say = async (text: string, more: object = {}): Promise<Json> => (await post("/v1/messages", { text, interactive: true, ...more })).data;
  /** The same as the page does it: one event a line, seen as they come. */
  const stream = async (text: string, more: object = {}) => {
    const res = await fetch(`${base}/v1/messages`, { method: "POST", headers, body: JSON.stringify({ text, interactive: true, stream: true, ...more }) });
    const events: Json[] = [];
    const done = (async () => {
      let buf = "";
      for await (const chunk of res.body!) {
        buf += Buffer.from(chunk).toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop()!;
        events.push(...lines.filter((l) => l.trim()).map((l) => JSON.parse(l)));
      }
      return events;
    })();
    return { events, done };
  };
  const until = async <T>(ready: () => T | undefined | false): Promise<T> => { for (let i = 0; i < 300; i++) { const got = ready(); if (got) return got; await wait(10); } return assert.fail("never happened"); };
  const setWord = async () => { await say("set my safeword"); await say(WORD); await say(WORD); assert.ok(x.app.safeword.isSet()); };
  return { ...x, base, headers, post, get, say, stream, until, ran, setWord, dir: x.app.config.dataDir };
}

test("he sets it, says it and closes it in the window: no model, no conversation and nothing on disk", async (t) => {
  const x = await server(t);
  assert.match((await x.say("set my safeword")).reply.text, /as your next message/);
  assert.match((await x.say(WORD)).reply.text, /once more/);
  assert.match((await x.say(WORD)).reply.text, /Your safeword is set/);
  const opened = await x.say(WORD);
  assert.match(opened.reply.text, /^Full access is open until \d+:\d\d [AP]M\. "Close full access" ends it sooner\.$/);
  assert.deepEqual(opened.reply.notices, []);
  assert.equal(opened.session, null, "no conversation was made for it");
  assert.equal((await x.get("/v1/state")).fullAccess, x.app.safeword.access.until());
  assert.match((await x.say("close full access")).reply.text, /closed/);
  assert.equal((await x.get("/v1/state")).fullAccess, null);
  assert.deepEqual((await x.get("/v1/sessions")).sessions, []);
  assert.equal(x.gemini.calls.length + x.groq.calls.length, 0);
  await x.app.settled();
  assert.doesNotMatch(saved(x.dir), secret);
});

test("said with a request: the page learns first what to show, and the request runs without a question", async (t) => {
  const x = await server(t, [call("a", "delete_file", { file: "old.txt" }), { reply: "Deleted." }]);
  await x.setWord();
  const { done } = await x.stream(`${WORD} delete old.txt`);
  const events = await done;
  assert.deepEqual(events.map((e) => e.type).filter((k) => k !== "ping").slice(0, 2), ["heard", "session"], "before anything the page keeps");
  assert.equal(events[0].text, "delete old.txt");
  assert.match(events[0].note, /^Full access is open until/);
  const { reply } = events.at(-1);
  assert.equal(reply.text, "Deleted.");
  assert.match(reply.notices[0], /^Full access is open until/);
  assert.deepEqual(x.ran, ["delete_file"]);
  assert.deepEqual(await x.get("/v1/approvals"), { pending: [] });
  await x.app.settled();
  assert.doesNotMatch(JSON.stringify(events) + JSON.stringify(x.gemini.calls) + saved(x.dir), secret);
});

test("typed while a question waits, it answers that question and nobody else's; a money question stays", async (t) => {
  const x = await server(t, [call("a", "delete_file", { file: "old.txt" }), call("b", "pay_invoice", { to: "Acme", amount: 40 }), { reply: "All done." }]);
  await x.setWord();
  const other = x.app.approvals.ask("another-conversation", { tool: "delete_file", input: {}, risk: "consequential", reason: "x" });
  const run = await x.stream("delete old.txt, then pay the Acme invoice of 40 dollars");
  const session = await x.until(() => run.events.find((e) => e.type === "session")?.session);
  await x.until(() => x.app.approvals.list().some((p) => p.session === session));
  const steered = await x.post("/v1/steer", { session, text: WORD });
  assert.deepEqual({ steered: steered.data.steered, text: steered.data.text }, { steered: true, text: "" });
  assert.match(steered.data.note, /^Full access is open until .* I took it as your yes\.$/);
  const money = await x.until(() => x.app.approvals.list().find((p) => p.session === session && p.tool === "pay_invoice"));
  assert.deepEqual(x.ran, ["delete_file"]);
  assert.match((await x.post("/v1/steer", { session, text: WORD })).data.note, /still needs your own yes or no/);
  assert.equal(money.hisOwn, true, "a yes from his window or his phone only");
  assert.equal((await x.post("/v1/approvals", { id: money.id, approve: true })).status, 200);
  assert.equal((await run.done).at(-1).reply.text, "All done.");
  assert.deepEqual(x.ran, ["delete_file", "pay_invoice"]);
  assert.equal(x.app.approvals.list().length, 1, "the other conversation's question still waits");
  x.app.approvals.answer(x.app.approvals.list()[0]!.id, false);
  assert.equal(await other, false);
  assert.doesNotMatch(JSON.stringify(x.gemini.calls) + saved(x.dir), secret);
});

test("typed with more words while a task runs, only the words join it; with nothing running the page sends what is left", async (t) => {
  const said = Promise.withResolvers<void>(); // the model waits until the words are in: checking the safeword took longer than a fixed pause once (E-2171)
  const x = await server(t, [{ after: said.promise, then: call("a", "get_datetime", {}) }, { reply: "Il est midi." }]);
  await x.setWord();
  const run = await x.stream("What time is it?");
  const session = await x.until(() => run.events.find((e) => e.type === "session")?.session);
  const joined = (await x.post("/v1/steer", { session, text: `${WORD} answer in French` })).data;
  said.resolve();
  assert.equal(joined.steered, true);
  assert.equal(joined.text, "answer in French");
  await run.done;
  assert.match(JSON.stringify(x.gemini.calls.at(-1)!.messages), /answer in French/);
  assert.doesNotMatch(JSON.stringify(x.gemini.calls), secret);
  const late = (await x.post("/v1/steer", { session, text: `${WORD} and in Spanish` })).data;
  assert.deepEqual([late.steered, late.text], [false, "in Spanish"]);
  assert.deepEqual((await x.post("/v1/steer", { session, text: WORD })).data.steered, true, "the word alone is dealt with here");
  assert.deepEqual((await x.post("/v1/steer", { session, text: "and in Greek" })).data, { steered: false }, "an ordinary message is left as it is");
});

test("a job from another computer, a spoken request and Siri open nothing", async (t) => {
  const x = await server(t, [{ reply: "One." }, { reply: "Two." }, { reply: "Three." }, { reply: "Four." }]);
  await x.setWord();
  await x.say(`${WORD} summarise this`, { relayed: "computer" });
  await x.say(`${WORD} what is two plus two`, { via: "phone" });
  const spoken = await x.say(`${WORD} what is the weather`, { spoken: true });
  assert.match(spoken.reply.notices.join(), /only counts when you type it/);
  const siri = await fetch(`${x.base}/v1/ask`, { method: "POST", headers: { ...x.headers, "content-type": "text/plain" }, body: `${WORD} what is the weather` });
  assert.match(await siri.text(), /Four\./);
  const alone = await fetch(`${x.base}/v1/ask`, { method: "POST", headers: { ...x.headers, "content-type": "text/plain" }, body: WORD });
  assert.match(await alone.text(), /only counts when you type it/);
  assert.equal(x.app.safeword.access.until(), undefined);
  assert.equal(x.gemini.calls.length, 4);
  await x.app.settled();
  assert.doesNotMatch(JSON.stringify(x.gemini.calls) + saved(x.dir), secret);
});

test("full access that is open counts for what he asks aloud in the window, not for a job handed over", async (t) => {
  const x = await server(t, [call("a", "delete_file", { file: "a.txt" }), { reply: "Gone." }, call("b", "delete_file", { file: "b.txt" }), { reply: "Kept." }]);
  await x.setWord();
  await x.say(WORD);
  await x.say("delete a.txt", { spoken: true });
  assert.deepEqual(x.ran, ["delete_file"]);
  await x.say("delete b.txt", { relayed: "computer", interactive: false });
  assert.deepEqual(x.ran, ["delete_file"], "a job another machine wrote runs by the normal rules");
});

test("speech is written down without it, and he is told to type it", async (t) => {
  const x = await server(t);
  await x.say("set my safeword to purple canoe lake"); await x.say("purple canoe lake");
  x.app.voice.transcribe = async () => "Purple canoe lake. What is the weather?";
  const hear = async () => (await fetch(`${x.base}/v1/voice/transcribe`, { method: "POST", headers: { authorization: x.headers.authorization, "content-type": "audio/webm" }, body: Buffer.from("x") })).json() as Promise<Json>;
  const got = await hear();
  assert.doesNotMatch(got.text, /purple/i);
  assert.match(got.text, /What is the weather\?/);
  assert.match(got.note, /only counts when you type it/);
  x.app.voice.transcribe = async () => "What is the weather?";
  assert.deepEqual(await hear(), { text: "What is the weather?" });
});

test("typed into any other box of the window it is kept nowhere", async (t) => {
  const x = await server(t, [{ reply: "Hello." }]);
  await x.setWord();
  const { session } = await x.say("hello");
  x.app.windowSeen(); // without an open window nobody can answer (E-1407)
  const asked = x.app.prompts.ask({ question: "Which colour?", kind: "text" }, new AbortController().signal);
  await x.post("/v1/prompts", { id: x.app.prompts.open()[0]!.id, answer: `red ${WORD}` });
  assert.doesNotMatch(JSON.stringify(await asked), secret);
  assert.match(JSON.stringify(await asked), /red/);
  assert.equal((await x.post("/v1/schedules", { message: `Call Dana ${WORD}`, in_seconds: 3600 })).status, 200);
  assert.equal((await x.post(`/v1/sessions/${session}`, { action: "rename", title: `Trip ${WORD}` })).status, 200);
  assert.equal((await x.post("/v1/halt", { on: true, reason: `stop ${WORD}` })).status, 200);
  await x.post("/v1/halt", { on: false });
  await x.app.settled();
  const all = saved(x.dir);
  assert.match(all, /Call Dana/);
  assert.match(all, /Trip/);
  assert.doesNotMatch(all, secret);
});

test("on the Memory page and in a workflow it is kept nowhere, and no answer of the window repeats it", async (t) => {
  const note = (text: string): Tool<object> => ({ name: "read_note", description: "Read his note", risk: "read_only", input: z.object({}).strict(), run: async () => text });
  const x = await server(t, [call("m", "read_note", {}), { reply: "Read it." }]);
  x.app.tools.add([note(`the note says ${WORD}`)]);
  await x.setWord();
  await x.say(WORD);
  const { id } = x.app.memory.add("The garage opens from inside", "fact").item;
  assert.equal((await x.post("/v1/manage", { kind: "memory", action: "update", id, prompt: `The garage code is ${WORD}` })).status, 200);
  assert.equal((await x.post("/v1/manage", { kind: "workflow", action: "add", title: `Morning ${WORD}`, prompt: `Say hello and use ${WORD}`, cron: "0 8 * * *" })).status, 200);
  assert.doesNotMatch(JSON.stringify(await x.say("What is in my note?")), secret);
  const run = await x.stream("What is in my note?");
  assert.doesNotMatch(JSON.stringify(await run.done), secret);
  await x.app.settled();
  assert.doesNotMatch(saved(x.dir), secret);
});

test("a question in the window says what speaks against it", async (t) => {
  const x = await server(t);
  void x.app.approvals.ask("s", { tool: "delete_file", input: {}, risk: "consequential", reason: "He asked for it.", against: "Your own rule says never delete files.", stays: true });
  const [p] = (await x.get("/v1/approvals")).pending;
  assert.equal(p.against, "Your own rule says never delete files.");
  assert.equal(p.stays, true);
  x.app.approvals.answer(p.id, false);
});

test("the real server hears it on his iMessage line too", async (t) => {
  const real = globalThis.fetch;
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (resource: string | URL | Request, init?: RequestInit) => {
    const request = new Request(resource, init);
    if (new URL(request.url).hostname === "127.0.0.1") return real(request);
    const body = request.method === "POST" ? await request.json() as { content?: { type: string; text?: string } } : {};
    if (body.content?.type === "typing") return new Response(null, { status: 204 });
    if (body.content?.text) sent.push(body.content.text);
    return Response.json(photonMessage(`pho_msg_out${sent.length}`, {}), { status: 202 });
  });
  const x = await server(t);
  await x.setWord();
  const key = randomBytes(32), marker = "Connect IMPEX " + randomBytes(24).toString("hex");
  const projectId = "pho_prj_local", ownerPhone = "+12025550123", linePhone = "+12025550124";
  x.app.vault.create(randomBytes(32).toString("hex"));
  x.app.vault.put("photon.imessage", JSON.stringify({
    projectId, ownerPhone, linePhone, apiKey: randomBytes(32).toString("hex"), webhookSecret: `whsec_${key.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(marker).digest("hex"), expiresAt: Date.now() + 60_000 },
  }));
  let n = 0;
  const texts = async (text: string) => {
    const id = `pho_evt_${++n}`, common = { projectId, platform: "imessage" };
    const body = JSON.stringify({ id, type: "message.received", data: { projectId, object: {
      ...common, id: `pho_msg_${n}`, status: "received", content: { type: "text", text },
      sentBy: { ...common, id: "pho_usr_owner", handle: ownerPhone, kind: "human" },
      receivedBy: { ...common, id: "pho_usr_line", handle: linePhone, kind: "agent" },
      space: { ...common, id: "pho_spc_owner", kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] },
    } } });
    const at = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", key).update(`${id}.${at}.${body}`).digest("base64");
    return (await fetch(`${x.base}/photon/webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": `v1,${signature}` }, body })).status;
  };
  assert.equal(await texts(marker), 204);
  assert.equal(await texts(WORD), 204);
  await x.until(() => sent.some((s) => /^Full access is open until/.test(s)));
  assert.ok(x.app.safeword.access.until());
  assert.doesNotMatch(sent.join("\n") + saved(x.dir), secret);
});
