// Bugs from Grok's notes on GitHub (E-2235). Mocked: models. The server and the files are real, in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { formatError, processLine } from "../../src/cli/commands.ts";
import { hereNote, pathsIn } from "../../src/cli/here.ts";
import { STATIC_PAGES, startHttpServer } from "../../src/http/server.ts";
import { ModelError } from "../../src/models/errors.ts";
import { inWorkspace } from "../../src/tools/builtin/data.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "t".repeat(32), HEADERS = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("GitHub 236: Stop ends the answer that runs and what waits behind it, and his words stay in the conversation", async (t) => {
  const slow = { delayMs: 20_000, then: { reply: "never seen" } };
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Hello." }, slow, slow, slow], groq: [slow, slow, slow] });
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const post = (route: string, body: object) => fetch(`http://127.0.0.1:${srv.port}${route}`, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
  const { session } = await (await post("/v1/messages", { text: "hello" })).json() as { session: string };
  const said = ["Write about mountains.", "Write about rivers.", "Write about lakes."].map((text) => post("/v1/messages", { session, text, stream: true }).then((r) => r.text()));
  await wait(400);
  const asked = gemini.calls.length + groq.calls.length;
  assert.deepEqual(await (await post("/v1/stop", { session })).json(), { stopped: true, processes: 0 });
  const t0 = Date.now(), ends = await Promise.all(said);
  assert.ok(Date.now() - t0 < 5_000, "at once");
  for (const e of ends) assert.match(e, /"kind":"CANCELLED"/);
  assert.equal(gemini.calls.length + groq.calls.length, asked, "no model was asked for the ones that waited");
  const now = await (await fetch(`http://127.0.0.1:${srv.port}/v1/sessions/${session}`, { headers: HEADERS })).json() as { busy: boolean; messages: Array<{ role: string; text: string }> };
  assert.equal(now.busy, false);
  assert.deepEqual(now.messages.filter((m) => m.role === "user").map((m) => m.text), ["hello", "Write about mountains.", "Write about rivers.", "Write about lakes."]);
  assert.deepEqual(await (await post("/v1/stop", { session })).json(), { stopped: false, processes: 0 });
});

test("GitHub 294: what he said no to is not put to him again in the same task, by the model or by IMPEX's own check", async () => {
  const add = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "a", name: "place_order", input: { text: "three boxes" } }] };
  const run = async (steps: object[], answers: boolean[]) => {
    const ran: unknown[] = [];
    const tool: Tool<any> = { name: "place_order", description: "Order goods.", risk: "consequential", input: z.object({ text: z.string() }).strict(), run: async (i: unknown) => { ran.push(i); return "Ordered."; } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const { app, gemini } = testApp({ gemini: steps as never, groq: [] }, {}, { extraTools: [tool] });
    let asked = 0;
    await app.orchestrator.handle(app.orchestrator.createSession(), "Order three boxes.", { approve: async () => answers[asked++] ?? false });
    return { asked, calls: gemini.calls, ran: ran.length };
  };
  const stop = { reply: "Michael declined the order. Should I order something else instead?" };
  const once = await run([add, stop, add, { reply: "Okay." }, { reply: "Okay." }], [false, true]);
  assert.equal(once.asked, 1);
  assert.equal(once.ran, 0);
  assert.equal(once.calls.length, 2, "the answer stands: it was not sent back");
  const again = await run([add, add, stop, { reply: "Okay." }], [false, true]);
  assert.equal(again.asked, 1, "the same call opens no second question");
  assert.equal(again.ran, 0);
  const yes = await run([add, { reply: "Ordered three boxes." }, { reply: "Ordered three boxes." }], [true]);
  assert.equal(yes.ran, 1);
});

test("GitHub 219: no page of the window has a script the server's own rules would block, and each script it names is there", () => {
  const web = path.join(import.meta.dirname, "..", "..", "src", "http", "web");
  for (const [route, { file, type }] of Object.entries(STATIC_PAGES)) {
    if (!type.startsWith("text/html")) continue;
    const html = fs.readFileSync(path.join(web, file), "utf8");
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>|<[a-z][^>]*\son[a-z]+\s*=|href="javascript:/i, `${route} (${file})`);
    for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"?]+)/g)) assert.ok(src! in STATIC_PAGES && fs.existsSync(path.join(web, STATIC_PAGES[src!]!.file)), `${route}: ${src}`);
  }
});

test("GitHub 230: a short question is not called a conversation that is too long, because the only model left takes little", () => {
  const long = { provider: "gemini", model: "m", outcome: "failed", errorKind: "TOO_LARGE", detail: "413 too large" } as const;
  const rests = { provider: "groq", model: "n", outcome: "skipped", detail: "resting for 23 minutes" } as const;
  const said = (attempts: object[], fresh = false) => formatError(new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed.", { attempts } as never), false, fresh);
  assert.match(said([long, { ...long, provider: "groq" }]), /use \/clear/);
  assert.doesNotMatch(said([long, rests]), /too long - use/);
  assert.doesNotMatch(said([long], true), /too long - use/, "one question from the command line has no conversation to clear");
});

test("GitHub 224: a file under a /workspace this machine really has is that file; a made-up /workspace is IMPEX's own folder", (t) => {
  const ws = path.join(path.parse(process.cwd()).root, "srv", "impex", "workspace"), real = path.join("/workspace", "shop");
  const exists = fs.existsSync;
  t.mock.method(fs, "existsSync", (p: fs.PathLike) => p === real || exists(p));
  assert.equal(inWorkspace(ws, "/workspace/shop/sales.csv"), path.resolve("/workspace/shop/sales.csv"));
  assert.equal(inWorkspace(ws, "/workspace/shop/out/new.csv"), path.resolve("/workspace/shop/out/new.csv"), "also one still to be written");
  assert.equal(inWorkspace(ws, "/workspace/quotes/acme.docx"), path.join(ws, "quotes", "acme.docx"));
  assert.equal(inWorkspace(ws, "workspace/shop/sales.csv"), path.join(ws, "shop", "sales.csv"), "without the first slash it is always IMPEX's");
  assert.equal(inWorkspace(ws, "/workspace"), ws);
});

test("GitHub 229: the terminal says where a file really is, and the model is told which files he names are there", async () => {
  const input = { workspace: "", path: "qa-work/todo.txt", content: "Water plants\nBook flight\n" }, said = { reply: "Created qa-work/todo.txt." };
  const steps = [{ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "a", name: "workspace_write", input }] }, said, said, said];
  const { app, gemini, groq } = testApp({ gemini: steps, groq: steps });
  const ws = app.workspaces.create({ title: "Notes" });
  input.workspace = ws.id;
  const out: string[] = [];
  await processLine(app, { session: app.orchestrator.createSession() }, "Create a file qa-work/todo.txt containing two lines: 'Water plants' and 'Book flight'.", { out: (s) => out.push(s), err: (s) => out.push(s) }, undefined, async () => true);
  const file = path.join(ws.filesDir, "qa-work", "todo.txt");
  assert.ok(fs.existsSync(file));
  assert.ok(out.some((l) => l.includes(file)), out.join("\n"));
  assert.match(JSON.stringify([...gemini.calls, ...groq.calls][0]!.system), /Not there now: qa-work\/todo\.txt/);
});

test("GitHub 229: paths in his words", (t) => {
  assert.deepEqual(pathsIn("Dedupe ./qa-work/groceries.csv, then mail bob@x.com about https://a.com/b.csv and /etc/hosts."), ["./qa-work/groceries.csv"]);
  assert.deepEqual(pathsIn("What is 3.5 times 2? He/she said and/or."), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-here-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "list.csv"), "a\n");
  assert.match(hereNote("total list.csv", dir)!, new RegExp(`list\\.csv = .*list\\.csv`));
  assert.match(hereNote("total ./other/list.csv", dir)!, /Not there now: \.\/other\/list\.csv.*never make up/);
  assert.equal(hereNote("What is node.js?", dir), undefined);
  assert.equal(hereNote("Good morning", dir), undefined);
  const t0 = performance.now();
  pathsIn("./a".repeat(20_000)); pathsIn("a.b ".repeat(20_000)); pathsIn(".".repeat(60_000));
  assert.ok(performance.now() - t0 < 500);
});

test("the server says what is wrong with a request instead of answering it (GitHub 220, 223, 245, 256, 257, 263, 274, 316)", async (t) => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Hello." }, { reply: "Four." }], groq: [] });
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const at = `http://127.0.0.1:${srv.port}`;
  const post = async (route: string, body: unknown, headers: Record<string, string> = HEADERS) => {
    const r = await fetch(at + route, { method: "POST", headers, body: typeof body === "string" || Buffer.isBuffer(body) ? body as string : JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  };
  const { session } = JSON.parse((await post("/v1/messages", { text: "hello" })).text) as { session: string };
  const asked = () => gemini.calls.length + groq.calls.length;
  const before = asked();
  for (const text of ["   ", "\n\t", "\u200b", "\u2060\ufeff"]) assert.equal((await post("/v1/messages", { text })).status, 400, JSON.stringify(text));
  assert.equal((await post("/v1/messages", Buffer.from([0x7b, 0x22, 0x74, 0x65, 0x78, 0x74, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]))).status, 400, "bytes that are no UTF-8");
  for (const b of ["{bad", "", "[]", "null", {}, { session: 5 }]) assert.equal((await post("/v1/stop", b)).status, 400, `stop ${JSON.stringify(b)}`);
  assert.equal((await post("/v1/stop", { session: "a".repeat(5_000) })).status, 413);
  assert.equal((await post("/v1/stop", { session })).status, 200);
  for (const action of [["delete"], ["archive"], ["rename"], { x: "delete" }, "destroy", undefined]) assert.equal((await post(`/v1/sessions/${session}`, { action, title: "x" })).status, 400, `action ${JSON.stringify(action)}`);
  for (const title of [12345, { a: 1 }, ["x"], true, "\u200b\u200b", " ", undefined]) assert.equal((await post(`/v1/sessions/${session}`, { action: "rename", title })).status, 400, `title ${JSON.stringify(title)}`);
  assert.equal((await post(`/v1/sessions/${session}`, { action: "delete", pad: "x".repeat(5_000) })).status, 413);
  assert.equal((await post(`/v1/sessions/${session}`, { action: "rename", title: "Greeting" })).status, 200);
  assert.equal((await post("/v1/settings", { pad: "x".repeat(200_000) })).status, 413);
  assert.equal((await post("/v1/prompts", "{bad")).status, 400);
  assert.equal((await post("/v1/react", { session: "does-not-exist", emoji: "👍" })).status, 404);
  for (const emoji of [{ a: 1 }, "   ", ""]) assert.equal((await post("/v1/react", { session, emoji })).status, 400);
  assert.equal((await post("/v1/react", { session, emoji: "👍", snippet: "hi" })).status, 200);
  for (const text of [{ a: 1 }, ["a"], 42, " "]) assert.equal((await post("/v1/steer", { session, text })).status, 400);
  assert.equal((await post("/v1/ask?new=1", '{"text":""}', { authorization: HEADERS.authorization })).status, 400);
  assert.equal(asked(), before, "no model was asked for any of these");
  assert.equal((await post("/v1/ask?new=1", '{"text":"two and two"}', { authorization: HEADERS.authorization })).status, 200);
  assert.match(JSON.stringify([...gemini.calls, ...groq.calls].at(-1)!.messages), /"two and two"/);

  for (const scheme of ["bearer", "BEARER", "Bearer"]) assert.equal((await fetch(`${at}/v1/overview`, { headers: { authorization: `${scheme} ${TOKEN}` } })).status, 200, scheme);
  assert.equal((await fetch(`${at}/v1/overview`, { headers: { authorization: `bearer ${TOKEN}x` } })).status, 401);
  const [full, head] = [await fetch(`${at}/app.js`), await fetch(`${at}/app.js`, { method: "HEAD" })];
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String((await full.arrayBuffer()).byteLength));
});

test("a damaged conversation harms no other one and is called damaged (GitHub 222, 322, 325)", async (t) => {
  const { app } = testApp({ gemini: [], groq: [] });
  const dir = path.join(app.config.dataDir, "sessions");
  const put = (id: string, text: string) => fs.writeFileSync(path.join(dir, `${id}.json`), text);
  const user = { role: "user", text: "the green boat" };
  put("good", JSON.stringify({ id: "good", title: "Good", updatedAt: "2026-12-26T00:00:00Z", messages: [user, { role: "assistant", text: "", toolCalls: [] }, { role: "tool", text: "42" }, { role: "assistant", text: "Nice." }] }));
  put("odd", JSON.stringify({ id: "odd", title: "Odd", updatedAt: "2026-12-26T00:00:00Z", messages: [user, null, 5, { role: "user" }, { role: "assistant", text: 7 }, { role: "assistant", text: "fine" }] }));
  put("cut", '{"id":"cut","messages":[{"role":"us');
  put("empty", "");
  put("shape", '{"id":"shape","messages":{}}');
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const get = async (route: string) => { const r = await fetch(`http://127.0.0.1:${srv.port}${route}`, { headers: HEADERS }); return { status: r.status, body: await r.json() as any }; };
  assert.deepEqual((await get("/v1/sessions/odd")).body.messages.map((m: { text: string }) => m.text), ["the green boat", "fine"]);
  assert.deepEqual((await get("/v1/sessions?q=zzz-none")).body, { sessions: [] });
  assert.deepEqual((await get("/v1/sessions?q=green")).body.sessions.map((s: { id: string }) => s.id).sort(), ["good", "odd"]);
  for (const s of (await get("/v1/sessions")).body.sessions as Array<{ id: string; messages: number }>) assert.equal(s.messages, (await get(`/v1/sessions/${s.id}`)).body.messages.length, s.id);
  for (const id of ["cut", "empty", "shape"]) {
    const r = await get(`/v1/sessions/${id}`);
    assert.equal(r.status, 422, id);
    assert.match(r.body.error, /damaged/);
    const said = await fetch(`http://127.0.0.1:${srv.port}/v1/messages`, { method: "POST", headers: HEADERS, body: JSON.stringify({ text: "and then?", session: id }) });
    assert.equal(said.status, 422);
    assert.ok(fs.existsSync(path.join(dir, `${id}.json`)), "left as it is");
  }
  assert.equal((await get("/v1/sessions/never")).status, 404);
  const log = fs.readFileSync(path.join(app.config.dataDir, "log.jsonl"), "utf8");
  assert.equal(log.match(/session_damaged/g)?.length, 4, "each one told once");
});
