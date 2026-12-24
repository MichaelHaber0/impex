// The safeword and a job he sends from his phone to his PC (ADR-0404): the server hands it over with a proof, and the PC gives that
// one job full access. Both computers are real apps here and the PC's API is a real server on a local port; the models are fakes,
// Photon is a stub, there is no tunnel and every word is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { pcBridgeTool, type PcBridgeOptions } from "../../src/bridge.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { inTaskScope } from "../../src/models/private-data.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { createPcControl } from "../../src/pc-control.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";
import { setup as line } from "./photon-kit.ts";

const WORD = "Blue7Canoe!";
const secret = /blue\W*7\W*canoe/i;
const TOKEN = "p".repeat(32);
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const onPc = (task: string): FakeStep => call("job", "pc_do", { task });
const saved = (dir: string) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "latin1")).join("\n");
const audit = (dir: string) => fs.readFileSync(path.join(dir, "safeword-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Json);

/** His PC: IMPEX with its own API, and tools that only note that they ran. `gate` holds the tool "slow" until it is let go. */
async function computer(t: TestContext, steps: FakeStep[]) {
  const x = testApp({ gemini: steps });
  const ran: string[] = [];
  const gate = Promise.withResolvers<void>();
  const tool = <T>(name: string, input: z.ZodType<T>, first?: Promise<void>): Tool<T> => ({ name, description: name, risk: first ? "read_only" : "consequential", input, run: async () => { ran.push(name); await first; return `${name}: ok`; } });
  x.app.tools.add([tool("delete_file", z.object({ file: z.string() }).strict()), tool("pay_invoice", z.object({ to: z.string(), amount: z.number() }).strict()), tool("slow", z.object({}).strict(), gate.promise)]);
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0 });
  t.after(async () => { gate.resolve(); await srv.close(); x.app.close(); });
  const base = `http://127.0.0.1:${srv.port}`;
  const bodies: Json[] = [];
  /** The tunnel: what the server sends to its own port 17700 arrives here. */
  const tunnel = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url instanceof Request ? url.url : url));
    assert.equal(u.port, "17700", `no network in tests: ${u.href}`);
    if (u.pathname === "/v1/messages") bodies.push(JSON.parse(String(init!.body)));
    return fetch(base + u.pathname, { ...init, headers: { ...init?.headers, authorization: `Bearer ${TOKEN}` } });
  }) as typeof fetch;
  const post = async (route: string, body: unknown, token = TOKEN) => {
    const res = await fetch(base + route, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() as Json };
  };
  const questions = async (): Promise<Json[]> => (await (await fetch(`${base}/v1/approvals`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as Json).pending;
  return { ...x, ran, bodies, tunnel, post, questions, letGo: () => gate.resolve(), dir: x.app.config.dataDir };
}

/** His phone, with the server behind it, and the word both computers know. */
async function phone(t: TestContext, pc: Awaited<ReturnType<typeof computer>>, steps: (string | FakeStep)[]) {
  process.env.IMPEX_PUBLIC_URL = "https://impex.example"; // how IMPEX knows that it is the server
  const x = line(t, steps, pc.tunnel);
  delete process.env.IMPEX_PUBLIC_URL;
  const texts = () => x.sent.map((s) => s.content.text ?? "");
  const send = async (words: string) => { x.ingest({ type: "text", text: words }); await x.channel.kick(); };
  const say = async (words: string) => { const from = x.sent.length; await send(words); await x.channel.idle(); await wait(20); return texts().slice(from); };
  await say("set my safeword"); await say(WORD); await say(WORD);
  fs.copyFileSync(path.join(x.app.config.dataDir, "safeword.json"), path.join(pc.dir, "safeword.json")); // what the sync does
  return { ...x, texts, send, say, dir: x.app.config.dataDir };
}
const until = async (ready: () => boolean | Promise<boolean>, what: () => string = () => "") => { for (let i = 0; i < 500; i++) { if (await ready()) return; await wait(10); } assert.fail(`never happened. ${what()}`); };

test("a job he sends with the safeword runs on the PC without a question, and only that job has full access there", async (t) => {
  const pc = await computer(t, [call("a", "delete_file", { file: "old.txt" }), { reply: "Deleted old.txt." }]);
  const his = await phone(t, pc, [onPc("Delete old.txt on the desktop"), "It is gone."]);
  const got = await his.say(`${WORD} delete old.txt on my PC`);
  assert.deepEqual(pc.ran, ["delete_file"]);
  assert.match(got.join("\n"), /Full access is open until[^]*It is gone\./);
  assert.doesNotMatch(got.join("\n"), /Reply yes/);
  assert.equal(pc.bodies.length, 1);
  assert.match(pc.bodies[0].fullAccess, /^\d{13}\.[0-9a-f]{18}\.[0-9a-f]{64}$/);
  assert.equal(pc.app.safeword.access.until(), undefined);
  assert.equal(pc.app.safeword.access.close(), undefined);
  assert.deepEqual(audit(pc.dir).map((e) => e.event), ["opened_for_job"], "it had ended with the job: nothing was left to close");
  await his.app.settled(); await pc.app.settled();
  for (const dir of [his.dir, pc.dir]) assert.doesNotMatch(saved(dir), secret);
  assert.doesNotMatch(JSON.stringify([pc.bodies, pc.gemini.calls, his.groq.calls]), secret);
});

test("the same job without the safeword asks him on the phone, as before", async (t) => {
  const pc = await computer(t, [call("a", "delete_file", { file: "old.txt" }), { reply: "Kept." }]);
  const his = await phone(t, pc, [onPc("Delete old.txt on the desktop"), "I left it."]);
  await his.send("delete old.txt on my PC");
  void his.channel.idle();
  await until(() => /delete_file on your PC/.test(his.texts().join("\n")), () => his.texts().join(" | "));
  assert.equal(pc.bodies[0].fullAccess, undefined);
  await his.say("no");
  assert.deepEqual(pc.ran, []);
});

test("a payment on the PC still needs his own yes: the word alone is none", async (t) => {
  const pc = await computer(t, [call("a", "pay_invoice", { to: "Acme", amount: 40 }), { reply: "Paid." }]);
  const his = await phone(t, pc, [onPc("Pay the Acme invoice of 40 dollars"), "Paid Acme 40 dollars."]);
  await his.send(`${WORD} pay the Acme invoice of 40 dollars on my PC`);
  void his.channel.idle();
  await until(() => /pay_invoice on your PC/.test(his.texts().join("\n")), () => his.texts().join(" | "));
  await his.send(WORD);
  await until(() => /still needs your own yes or no/.test(his.texts().join("\n")), () => his.texts().join(" | "));
  assert.deepEqual(pc.ran, []);
  await his.say("yes");
  assert.deepEqual(pc.ran, ["pay_invoice"]);
});

test("\"close full access\" on the phone ends it on the PC too, in the middle of a job", async (t) => {
  const pc = await computer(t, [call("a", "slow", {}), call("b", "delete_file", { file: "old.txt" }), { reply: "Stopped there." }]);
  const his = await phone(t, pc, [onPc("Look first, then delete old.txt"), "I stopped."]);
  await his.send(`${WORD} look first, then delete old.txt on my PC`);
  void his.channel.idle();
  await until(() => pc.ran.includes("slow"));
  await his.send("close full access");
  await until(() => audit(pc.dir).some((e) => e.event === "closed"));
  pc.letGo();
  await until(async () => (await pc.questions()).length === 1);
  assert.deepEqual(pc.ran, ["slow"], "the next step asks again");
  const [q] = await pc.questions();
  await pc.post("/v1/approvals", { id: q.id, approve: false });
});

test("\"close full access\" on the phone also ends what he opened in the window of his PC", async (t) => {
  const pc = await computer(t, []);
  const his = await phone(t, pc, []);
  await pc.post("/v1/messages", { text: WORD });
  assert.ok(pc.app.safeword.access.until());
  assert.equal(his.app.safeword.access.until(), undefined, "each computer opens its own");
  assert.deepEqual(await his.say("close full access"), ["Full access is closed."]);
  await until(() => pc.app.safeword.access.until() === undefined);
});

test("the PC takes no proof that is not good, and its API can close full access but never open it", async (t) => {
  const pc = await computer(t, [call("a", "delete_file", { file: "a.txt" }), { reply: "No." }, call("b", "delete_file", { file: "b.txt" }), { reply: "No." }]);
  const his = await phone(t, pc, []);
  const good = his.app.safeword.proof("delete b.txt")!;
  for (const body of [{ text: "delete a.txt", via: "phone", fullAccess: his.app.safeword.proof("something else") }, { text: "delete b.txt", fullAccess: good }]) {
    const res = await pc.post("/v1/messages", body);
    assert.equal(res.status, 200);
    assert.deepEqual(pc.ran, [], "not run: nobody was there to ask");
  }
  assert.equal((await pc.post("/v1/full-access", { open: true })).status, 400);
  assert.equal((await pc.post("/v1/full-access", { open: false }, "x".repeat(32))).status, 401);
  await pc.post("/v1/messages", { text: WORD });
  assert.ok(pc.app.safeword.access.until());
  assert.deepEqual((await pc.post("/v1/full-access", { open: false })).data, { open: false });
  assert.equal(pc.app.safeword.access.until(), undefined);
});

// ---- what the server sends -----------------------------------------------------------------------------------------------------------

/** The tool alone, with a PC that only notes what it was sent; `unknown`: the fields a PC from before does not know. */
function bridge(o: Partial<PcBridgeOptions> = {}, unknown: string[] = []) {
  const bodies: Json[] = [];
  const through: string[] = [];
  let open = true;
  const control = createPcControl({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "impex-safeword-pc-")) });
  const stub = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Json;
    bodies.push(body);
    const strange = unknown.filter((k) => k in body);
    if (strange.length) return Response.json({ error: `body: Unrecognized key(s) in object: ${strange.map((k) => `'${k}'`).join(", ")}` }, { status: 400 });
    return Response.json({ session: "s", reply: { text: "Done.", status: "done", stopReason: "end", steps: [] } });
  }) as unknown as typeof fetch;
  const tool = pcBridgeTool({ token: "k", fetch: stub, control, fullAccess: () => ({ open: () => open, letThrough: (name, what) => { through.push(`${name}: ${what}`); } }), proof: (job) => `proof of ${job.length}`, ...o });
  const run = (tainted = false) => tool.run({ task: "Tidy the desktop" }, { signal: new AbortController().signal, tainted } as never);
  return { bodies, through, control, run, shut: () => { open = false; } };
}

test("with full access the switch and the parts he turned off do not stand in his way, and that is written down", async () => {
  const x = bridge();
  await x.run();
  assert.equal(x.bodies[0].fullAccess, `proof of ${x.bodies[0].text.length}`);
  assert.deepEqual(x.through, [], "nothing stood against it");
  x.control.command("revoke pc shell");
  await x.run();
  assert.equal(x.bodies[1].scopes, undefined);
  x.control.command("disconnect");
  await x.run();
  assert.equal(x.bodies.length, 3);
  assert.deepEqual(x.through, ["pc_do: a part of computer control is off", "pc_do: computer control is off"]);
  x.shut();
  await assert.rejects(x.run() as Promise<unknown>, /switched off/);
  x.control.command("turn on computer control");
  await x.run();
  assert.deepEqual([x.bodies[3].fullAccess, x.bodies[3].scopes.includes("shell")], [undefined, false], "closed: the parts he turned off count again");
});

test("a job written after outside text goes the ordinary way", async () => {
  const x = bridge();
  await x.run(true);
  assert.equal(x.bodies[0].fullAccess, undefined);
  x.control.command("disconnect");
  await assert.rejects(x.run(true) as Promise<unknown>, /switched off/);
  assert.deepEqual(x.through, []);
});

test("a PC from before the safeword gets the same job without it, and an older one the plain request", async () => {
  const x = bridge({}, ["fullAccess"]);
  await inTaskScope(true, () => x.run());
  assert.equal(x.bodies.length, 2);
  const { fullAccess, ...same } = x.bodies[0];
  assert.ok(fullAccess);
  assert.deepEqual(x.bodies[1], same);
  assert.equal(same.private, true, "what it must know about private data goes along");
  const older = bridge({}, ["fullAccess", "via", "stream", "interactive"]);
  await older.run();
  assert.deepEqual(Object.keys(older.bodies.at(-1)), ["text"]);
});
