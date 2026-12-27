// Bugs from Grok's notes on GitHub (E-2235). Mocked: models. The server and the files are real, in a temporary folder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { formatError, processLine } from "../../src/cli/commands.ts";
import { madeUpSources } from "../../src/brain/verifier.ts";
import { shownMessages } from "../../src/memory/sessions.ts";
import { explain } from "../../src/setup/friendly.ts";
import { unknownZone } from "../../src/shared/local-time.ts";
import { evaluate } from "../../src/tools/builtin/calculate.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { mergeDocs } from "../../src/cli/sync.ts";
import { discoverDocs } from "../../src/goals/acceptance.ts";
import { savedForm } from "../../src/memory/saved-form.ts";
import { createSkillStore, seedSkills } from "../../src/memory/skills.ts";
import { createMemoryStore } from "../../src/memory/store.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { createLogger, redactRecord } from "../../src/shared/logger.ts";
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
  // A web page without "https://" is no file that is missing: he was told it is not there instead of having it opened.
  for (const page of ["example.com/files/report.pdf", "github.com/nodejs/node/blob/main/README.md", "docs.python.org/3/library/re.html"]) assert.equal(hereNote(`summarise ${page}`, dir), undefined, page);
  fs.mkdirSync(path.join(dir, "notes.old"));
  fs.writeFileSync(path.join(dir, "notes.old", "plan.md"), "x");
  assert.match(hereNote("read notes.old/plan.md", dir)!, /are there.*notes\.old\/plan\.md = /, "a folder with a dot in its name is still a folder");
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

test("after a request that was too large the next one on the same connection is answered at once", async (t) => {
  const { app } = testApp({ gemini: [], groq: [] });
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 }), agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => { agent.destroy(); return srv.close(); });
  const ask = (method: string, route: string, body = "") => new Promise<{ status: number; socket: unknown }>((done, fail) => {
    const r = http.request({ port: srv.port, host: "127.0.0.1", agent, method, path: route, headers: { ...HEADERS, "content-length": Buffer.byteLength(body) } }, (res) => { const { socket } = res; res.resume().on("end", () => done({ status: res.statusCode!, socket })); });
    r.on("error", fail).end(body);
  });
  for (const size of [5_000, 300_000]) {
    const big = await ask("POST", "/v1/stop", JSON.stringify({ session: "a".repeat(size) })), t0 = Date.now(), next = await ask("GET", "/v1/sessions");
    assert.deepEqual([big.status, next.status], [413, 200]);
    if (size === 5_000) assert.equal(next.socket, big.socket);
    assert.ok(Date.now() - t0 < 2_000, `${Date.now() - t0} ms`); // it hung for 5 s and was cut off (Windows, 2026-12-27)
  }
});

test("GitHub 256: the pages arrive whole at an owner with another name too", async (t) => {
  const { app } = testApp({ gemini: [], groq: [] }, { IMPEX_OWNER_NAME: "Zo\u00eb" });
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => { testApp({ gemini: [], groq: [] }); return srv.close(); }); // the name holds for the whole program: back to his
  for (const [route, end] of [["/", /<\/html>\s*$/], ["/app.js", /appReady = "1";\s*$/], ["/console.js", /poll\(\);\s*$/]] as const) {
    const r = await fetch(`http://127.0.0.1:${srv.port}${route}`), page = await r.text();
    assert.match(page, end, `${route} is cut off: ...${JSON.stringify(page.slice(-30))}`);
  }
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

test("GitHub 247: a data file without its list is damage: the last good copy comes back and is never written over", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-shape-"));
  for (const bad of ['{"items":"oops","jobs":"oops"}', "{}", '{"items":{},"jobs":{}}']) {
    const warned: string[] = [], warn = (d: string) => void warned.push(d);
    const notes = path.join(dir, "memory.json"), jobs = path.join(dir, "schedule.json");
    const m = createMemoryStore(notes, Date.now, warn);
    m.add("Sam likes tea", "fact");
    m.add("The office is in Austin", "fact");
    fs.writeFileSync(notes, bad);
    const again = createMemoryStore(notes, Date.now, warn);
    assert.ok(again.list().some((x) => x.text === "Sam likes tea"), bad);
    again.add("The car is blue", "fact");
    assert.doesNotMatch(fs.readFileSync(`${notes}.bak`, "utf8"), /oops/);
    assert.ok(createMemoryStore(notes).list().length >= 2);

    fs.writeFileSync(`${jobs}.bak`, JSON.stringify({ jobs: [{ id: "j_1", objective: "water the plants", nextRunAt: "2030-01-01T00:00:00Z" }] }));
    fs.writeFileSync(jobs, bad);
    assert.deepEqual(createSchedule(jobs, Date.now, warn).list().map((j) => j.id), ["j_1"], bad);
    assert.equal(warned.length, 2, "and he is told");
    fs.rmSync(dir, { recursive: true });
    fs.mkdirSync(dir);
  }
  fs.rmSync(dir, { recursive: true });
});

test("GitHub 248: two processes that add notes at the same time lose none", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-two-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "memory.json"), store = new URL("../../src/memory/store.ts", import.meta.url).href;
  const one = (who: string) => new Promise<void>((resolve, reject) => {
    const code = `import { createMemoryStore } from ${JSON.stringify(store)}; const m = createMemoryStore(${JSON.stringify(file)});
      await new Promise((r) => setTimeout(r, 300)); for (let i = 0; i < 20; i++) { m.add("${who} number " + i + " is a colour", "fact"); await new Promise((r) => setTimeout(r, 5)); }`;
    spawn(process.execPath, ["--input-type=module-typescript", "-e", code], { stdio: "inherit" }).on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`exit ${c}`))));
  });
  await Promise.all([one("Alpha"), one("Beta")]);
  const kept = createMemoryStore(file).list().map((m) => m.text);
  assert.equal(kept.filter((x) => x.startsWith("Alpha")).length, 20);
  assert.equal(kept.filter((x) => x.startsWith("Beta")).length, 20);
});

test("GitHub 324: a built-in skill he deleted stays deleted, until he wants it back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-skill-")), file = path.join(dir, "skills.json");
  const start = () => { const s = createSkillStore(file); seedSkills(s); return s; };
  const first = start(), n = first.list().length, name = first.list().find((s) => s.origin === "builtin" && s.name !== "improve-yourself")!.name, kept = first.get(name)!;
  assert.equal(first.remove(name), true);
  assert.equal(start().get(name), undefined);
  assert.equal(start().list().length, n - 1);
  const other = mergeDocs(JSON.parse(fs.readFileSync(file, "utf8")), { version: 1, skills: [kept] }, "skills", "name"); // his other machine still has it
  fs.writeFileSync(file, JSON.stringify(other));
  assert.equal(start().get(name), undefined);
  start().putBack(kept);
  assert.equal(start().get(name)?.steps, kept.steps);
  fs.rmSync(dir, { recursive: true });
});

test("GitHub 285: a checklist written in the same moment as the goal counts as the goal's", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-doc-")), at = Date.now(), file = path.join(dir, "acceptance.md");
  fs.writeFileSync(file, "- [x] done\n");
  fs.utimesSync(file, new Date(at - 8), new Date(at - 8));
  assert.deepEqual(discoverDocs([dir], at), [file]);
  fs.utimesSync(file, new Date(at - 60_000), new Date(at - 60_000));
  assert.deepEqual(discoverDocs([dir], at), [], "one from before is not");
  fs.rmSync(dir, { recursive: true });
});

test("GitHub 246: a password he named is not kept where a model's thoughts repeat it", () => {
  const bare = "fake values (FakeWifi-QA-1122, ghp_FAKEtest1234567890)";
  const said = savedForm({ messages: [
    { role: "user" as const, text: "Remember that my wifi password is FakeWifi-QA-1122 and my GitHub token is ghp_FAKEtest1234567890." },
    { role: "assistant" as const, text: "I keep no passwords.", native: { provider: "groq" as const, content: { reasoning: bare, reasoning_details: [{ text: bare }] } } },
  ] }, (t) => redactRecord(t, []), (t) => t);
  assert.doesNotMatch(JSON.stringify(said), /FakeWifi|FAKEtest/);
  const plain = { messages: [{ role: "user" as const, text: "The password is required. Is the token bucket full? The year 2026 counts." }, { role: "assistant" as const, text: "The bucket is full in 2026; required." }] };
  assert.deepEqual(savedForm(plain, (t) => redactRecord(t, []), (t) => t), plain);

  // A ski pass, a gate pass and a bus pass are no secrets: the date stays in the rest of the talk, and in the times of its messages.
  const at = "2027-01-05T10:30:00.000Z", again = (user: string, reply: string) => savedForm({ messages: [{ role: "user" as const, text: user, at }, { role: "assistant" as const, text: reply, at }] }, (t) => redactRecord(t, []), (t) => t).messages[1]!;
  for (const [user, reply] of [
    ["My ski pass is 2027-01-05.", "The hotel is booked from 2027-01-05."], ["The gate pass: 12/28/2026.", "You fly on 12/28/2026."],
    ["Her visitor pass is 10:30-12:00.", "10:30-12:00 is taken."], ["The bus pass is $45/month.", "That is $45/month each."],
  ] as const) assert.deepEqual(again(user, reply), { role: "assistant", text: reply, at }, user);
  assert.equal(again("login: mike, pass: Tr0ub4dor&3", "I use Tr0ub4dor&3.").text, "I use [REDACTED].");
  assert.equal(again("My password is 2027-01-05", "Then 2027-01-05 it is.").at, at, "a message keeps its time");
});

test("GitHub 244, 339: a new conversation can be written to before its first answer, and a restart keeps what he wrote", async () => {
  const slow = { delayMs: 20_000, then: { reply: "never" } };
  const { app } = testApp({ gemini: [slow, slow], groq: [slow, slow] });
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  const post = (route: string, body: object) => fetch(`http://127.0.0.1:${srv.port}${route}`, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
  const first = await post("/v1/messages", { text: "Write a story about Mira.", stream: true, freeOnly: true });
  const reader = first.body!.getReader(), text = new TextDecoder();
  let seen = "";
  while (!seen.includes("\n")) seen += text.decode((await reader.read()).value);
  const session = (JSON.parse(seen.split("\n")[0]!) as { session: string }).session;
  const now = await (await fetch(`http://127.0.0.1:${srv.port}/v1/sessions/${session}`, { headers: HEADERS })).json() as { busy: boolean };
  assert.equal(now.busy, true);
  const second = await post("/v1/messages", { text: "What is her name?", session, stream: true, freeOnly: true });
  assert.equal(second.status, 200);
  await wait(300);
  await srv.close();
  for (;;) { const { value, done } = await reader.read(); if (done) break; seen += text.decode(value); }
  assert.match(seen, /Your message is kept in the conversation/);
  await second.text().catch(() => "");
  const kept = app.sessions.load(session)?.messages.filter((m) => m.role === "user" && !m.internal).map((m) => m.text);
  assert.ok(kept?.includes("Write a story about Mira."), JSON.stringify(kept));
});

test("GitHub 239: a source that nobody opened is looked up, or left out", async () => {
  const words = "Use web search to find the boiling point of water on Mount Everest and cite the source URL.";
  const made = { reply: "About 71 °C. Source: https://www.example.com/boiling-point-d_687.html" };
  const run = async (steps: object[]) => {
    const { app, gemini, groq } = testApp({ gemini: steps as never, groq: steps as never });
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), words, {});
    return { text: r.text, asked: [...gemini.calls, ...groq.calls] };
  };
  const stubborn = await run([made, made, made, made, made]);
  assert.doesNotMatch(stubborn.text, /example\.com/);
  assert.match(stubborn.text, /71 °C/, "the answer itself stays");
  assert.ok(stubborn.asked.some((c) => JSON.stringify(c.messages).includes("Search the web now")), "it was sent back to look it up");
  const honest = await run([made, { reply: "About 71 °C. I did not look this up." }, { reply: "About 71 °C. I did not look this up." }]);
  assert.equal(honest.text, "About 71 °C. I did not look this up.");

  const no: Array<[string, string, string[]]> = [
    ["Source: https://a.com/x", "Summarise https://a.com/x", ["Summarise https://a.com/x"]],
    ["Open https://nodejs.org and install it.", "How do I install Node?", []],
    ["Open http://localhost:8000 (source: http://localhost:8000/app.js).", "Build it", []],
    ["The source of the river is in Peru.", "Where does the Amazon start?", []],
  ];
  for (const [answer, asked, known] of no) assert.deepEqual(madeUpSources(answer, asked, known), [], answer);
  for (const [answer, asked] of [["Source: https://a.com/x.", "How high is it?"], ["It is 8,849 m, according to [this](https://a.com/x)", "How high?"], ["8,849 m (https://a.com)", "How high? With a source."]]) assert.equal(madeUpSources(answer!, asked!, []).length, 1, answer);
  const t0 = performance.now();
  for (const x of ["source ", "https://a", "according to ", "source: http"]) madeUpSources(x.repeat(4_000), x.repeat(4_000), []);
  assert.ok(performance.now() - t0 < 1_000, `${performance.now() - t0} ms`);
});

test("GitHub 239: an address that is no source stays in the answer, and is not looked up", async () => {
  const run = async (words: string, reply: string) => {
    const steps = Array.from({ length: 5 }, () => ({ reply }));
    const { app, gemini, groq } = testApp({ gemini: steps as never, groq: steps as never });
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), words, {});
    return { text: r.text, calls: gemini.calls.length + groq.calls.length };
  };
  for (const [words, reply] of [
    ["Is VLC free?", "Yes. VLC is open source and free. Get it at https://www.videolan.org/vlc/"],
    ["How do I compile git?", "Clone the source code: `git clone https://github.com/git/git`, then run make."],
    ["My website is haberbuilds.example. Write a short post about roof repair with a link to it.", "Need a new roof? We fix it in a day. https://haberbuilds.example"],
  ] as const) assert.deepEqual(await run(words, reply), { text: reply, calls: 1 });
  const both = await run("How high is Everest?", "It is 8,849 m high. QGIS (https://www.qgis.org) draws you a map of it. Source: https://made-up.example/everest");
  assert.match(both.text, /https:\/\/www\.qgis\.org/, "only what he was given as the source goes");
  assert.doesNotMatch(both.text, /made-up/);

  const none: Array<[string, string]> = [
    ["LibreOffice is a free, open-source office suite: https://www.libreoffice.org", "What can I use instead of Word?"],
    ["Download the source from https://github.com/nodejs/node and run ./configure.", "How do I build Node myself?"],
    ["Run `source ~/.nvm/nvm.sh` after `curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash`.", "How do I install nvm?"],
    ['```html\n<video><source src="https://example.com/movie.mp4" type="video/mp4"></video>\n```', "Show me how to put a video in a page"],
    ["```yaml\nsource: https://example.com/feed.xml\ninterval: 5m\n```", "Write me a sample config for the feed reader"],
    ["A second source of income could be selling on Etsy (https://www.etsy.com).", "Give me ideas to earn more"],
    ["The best sources for free photos are Unsplash (https://unsplash.com) and Pexels (https://www.pexels.com).", "Where do I find free photos?"],
    ["According to your notes, your website is https://haberbuilds.example.", "What is my website?"],
    ["1. Unsplash: https://unsplash.com\n2. Pexels: https://www.pexels.com", "Three free photo sites with links, please"],
    ["The best known are Google (https://www.google.com) and DuckDuckGo (https://duckduckgo.com).", "How does web search work?"],
    ["In APA: Smith, J. (2020). Title of the page. Name of the site. https://www.example.com/page", "How do I cite a web page?"],
  ];
  for (const [answer, asked] of none) assert.deepEqual(madeUpSources(answer, asked, [asked]), [], answer);
  const made: Array<[string, string, number]> = [
    ["Water boils at 71 °C there.\n\nSources:\n- https://a.example/x\n- [B](https://b.example/y)", "At what heat does water boil on Everest?", 2],
    ["**Source:** [NASA](https://www.nasa.gov/x)", "How old is the earth?", 1],
    ["It is 8,849 m high ([source](https://a.example/x)).", "How high?", 1],
    ["As stated on https://a.example/x, it is 5 km long.", "How long?", 1],
    ["The source for this is https://a.example/x", "How long?", 1],
    ["(Source: Wikipedia, https://en.wikipedia.org/wiki/X)", "How long?", 1],
    ["References:\n1. Smith, https://a.example/x\n2. Jones, https://b.example/y", "How long?", 2],
    ["1. Pancakes: https://recipes.example/pancakes-123\n2. Waffles: https://recipes.example/waffles-456", "Two recipes with links, please", 2],
    ["It opened in 1889 (https://a.example/tower).", "When did it open? Search the web.", 1],
  ];
  for (const [answer, asked, n] of made) assert.equal(madeUpSources(answer, asked, [asked]).length, n, answer);
  assert.deepEqual(madeUpSources("Source: https://a.example/xyz", "Read https://a.example/x", ["Read https://a.example/x"]), ["https://a.example/xyz"], "another page of the same site is not the one he named");
});

test("small notes: the calculator, the table tool, cut texts, a double answer (GitHub 228, 249, 265, 306)", async () => {
  const says = (e: string) => { try { return String(evaluate(e)); } catch (x) { return (x as Error).message; } };
  for (const e of ["1/0", "5 mod 0", "2+3/0", "0^-1"]) assert.match(says(e), /Division by zero/, e);
  assert.match(says("0/0"), /0 divided by 0/);
  assert.match(says("sqrt(-4)"), /square root of a negative/);
  for (const e of ["log(0)", "ln(-1)"]) assert.match(says(e), /numbers above 0/, e);
  for (const e of ["(-1)^0.5", "(-8)^(1/3)", "pow(-8, 1/3)"]) assert.match(says(e), /fractional power/, e);
  assert.match(says("10^400"), /too large/);
  assert.equal(says("7/2 + 10 mod 3 + sqrt(9)"), "7.5");

  const { app } = testApp({ gemini: [], groq: [] });
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch };
  assert.match((await app.tools.execute({ id: "a", name: "data_table", input: {} }, ctx)).text, /No table was given/);
  assert.match((await app.tools.execute({ id: "a", name: "data_table", input: { file: "a.csv", csv: "a\n1" } }, ctx)).text, /not both/);

  const long = (text: string) => ({ name: "long", description: "x", risk: "read_only" as const, input: z.object({}), run: async () => text });
  const cut = async (text: string) => (await createToolRegistry([long(text)]).execute({ id: "a", name: "long", input: {} }, ctx)).text;
  const own = await cut(`${"L".repeat(20_000)}\n[truncated: file is 50000000 bytes]`);
  assert.match(own, /L\n\[truncated: file is 50000000 bytes\]$/);
  assert.ok(own.length <= 20_000);
  const smile = await cut(`${"a".repeat(19_999)}😀${"b".repeat(50)}`);
  assert.ok(smile.isWellFormed());

  const twice = [{ role: "user" as const, text: "run it" }, { role: "assistant" as const, text: "finished" }, { role: "user" as const, text: "[IMPEX verifier]", internal: true }, { role: "assistant" as const, text: "finished" }];
  assert.deepEqual(shownMessages(twice).map((m) => m.text), ["run it", "finished"]);
  assert.equal(shownMessages([...twice, { role: "user", text: "again" }, { role: "assistant", text: "finished" }]).length, 4, "said again to a new question it is an answer");
});

test("a full disk, a file for a folder, an unknown time zone (GitHub 250, 255, 329, 330)", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-disk-")), said: string[] = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [], stderr: { write: (s: string) => said.push(s) } });
  const full = t.mock.method(fs, "appendFileSync", () => { throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); });
  log.info("one"); log.info("two");
  assert.deepEqual(said, ["IMPEX cannot write its log (the disk is full).\n"], "told once, and nothing is thrown");
  full.mock.restore();
  log.info("three");
  assert.match(fs.readFileSync(path.join(dir, "log.jsonl"), "utf8"), /"three"/);

  const afile = path.join(dir, "afile");
  fs.writeFileSync(afile, "x");
  for (const at of [afile, path.join(afile, "sub")]) {
    try { fs.mkdirSync(at, { recursive: true }); assert.fail("made"); } catch (e) { assert.match(explain(e).what, /needs a folder for its data.*file/); assert.match(explain(e).fix, /IMPEX_DATA_DIR/); }
  }
  assert.match(unknownZone({ IMPEX_TIMEZONE: "Mars/Olympus" })!, /"Mars\/Olympus", which is no time zone/);
  for (const z of ["America/Los_Angeles", "EST", "", undefined]) assert.equal(unknownZone({ ...(z === undefined ? {} : { IMPEX_TIMEZONE: z }) }), undefined, z);
});

test("GitHub 262: what Windows runs at sign-in keeps a folder with a space together", () => {
  const code = fs.readFileSync(path.join(import.meta.dirname, "../../src/desktop/electron/main.cjs"), "utf8");
  const line = /^const atLogin = .*$/m.exec(code)![0];
  const { args } = new Function("INSTALLED", "SELF", "NODE", "process", `${line} return atLogin();`)(undefined, "C:\\Users\\John Smith\\impex", "C:\\Program Files\\nodejs\\node.exe", { execPath: "electron.exe" }) as { args: string[] };
  const parsed = [...args.join(" ").matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]); // as Windows splits it: no quote stands inside
  assert.deepEqual(parsed, ["C:\\Users\\John Smith\\impex", "--node=C:\\Program Files\\nodejs\\node.exe", "--hidden"]);
});
