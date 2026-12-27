// E-93 (ADR-0373): the ways private business data could still reach a model that may train on it, after S-02 marked mail,
// contacts and Business OS records: signed-in services, his webmail in the browser, files a private task wrote, his own words
// marked confidential, his rules, lessons, and a model endpoint of his own. All mocked (FakeProvider, stub fetch, temp files).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { pcBridgeTool } from "../../src/bridge.ts";
import { CATALOG } from "../../src/connections/catalog.ts";
import { API_CATALOG } from "../../src/connections/apis.ts";
import { createConnections } from "../../src/connections/manager.ts";
import { privateFinding } from "../../src/cli/doctor.ts";
import { loadConfig } from "../../src/config/index.ts";
import { loadMcpConfig } from "../../src/mcp/config.ts";
import { mcpTools } from "../../src/mcp/tools.ts";
import { createExperience } from "../../src/memory/experience.ts";
import { createInsightStore } from "../../src/memory/insights.ts";
import { inTaskScope, keepSitePrivate, privatePage, saysPrivate, taskHoldsPrivate } from "../../src/models/private-data.ts";
import { keepPrivateFilesIn, noteFiles, readsPrivateFile } from "../../src/models/private-files.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { hideContacts } from "../../src/shared/hide-contacts.ts";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-private-"));
const call = (id: string, name: string, input: unknown = {}): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const MAIL = "From: Dana Ruiz. Invoice 4411 for $4,000 is overdue.";
const mailbox: Tool<Record<string, never>> = {
  name: "mailbox_read", description: "Read Michael's newest email.", risk: "read_only", untrustedOutput: true, privateOutput: true,
  input: z.object({}).strict(), run: async () => MAIL,
};
/** More answers for a fake model, once the test knows an id. */
const more = (p: FakeProvider, ...steps: FakeStep[]) => (p as unknown as { steps: FakeStep[] }).steps.push(...steps);
const sent = (p: { calls: Array<{ messages: Array<{ text: string }>; system: string }> }) => p.calls.map((c) => `${c.system}\n${c.messages.map((m) => m.text).join("\n")}`).join("\n");

function app(t: TestContext, gemini: FakeStep[], groq: FakeStep[], env: Record<string, string> = {}, tools: Tool<any>[] = [mailbox]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const a = testApp({ gemini, groq }, env, { extraTools: tools });
  t.after(() => a.app.close());
  return { ...a, ask: async (text: string, session = a.app.orchestrator.createSession()) => ({ r: await a.app.orchestrator.handle(session, text), session }) };
}

// ---- services he is signed in to -------------------------------------------------------------------------------------

test("E-93: every known service is sorted: money, customers, messages, documents and databases are private; design, code and hosting are not", () => {
  const open = (list: ReadonlyArray<{ id: string; notPrivate?: true; open?: boolean }>) => new Set(list.filter((c) => c.notPrivate || c.open).map((c) => c.id));
  const mcp = open(CATALOG), api = open(API_CATALOG);
  for (const id of ["notion", "slack", "stripe", "brevo", "intercom", "hubspot", "attio", "close", "fireflies", "granola", "paypal", "mercury", "box", "supabase", "neon", "posthog", "linear", "todoist", "wix"]) assert.ok(!mcp.has(id), id);
  for (const id of ["higgsfield", "canva", "github", "context7", "vercel", "figma", "exa", "ahrefs"]) assert.ok(mcp.has(id), id);
  for (const id of ["stripe", "airtable", "hubspot", "square", "wise", "lemonsqueezy", "shippo", "typeform", "calendly", "klaviyo", "discord", "netlify"]) assert.ok(!api.has(id), id);
  for (const id of ["figma", "gitlab", "vercel", "cloudflare", "render", "bitly"]) assert.ok(api.has(id), id);
});

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
/** One hosted MCP server that wants a key, whatever its address, and any API that answers a key. */
const service = (async (input: string | URL, init: RequestInit = {}) => {
  if (init.method === "DELETE") return new Response(null, { status: 204 });
  const body = typeof init.body === "string" ? init.body : "";
  if (!body.includes("jsonrpc")) return json({ ok: true, url: String(input) });
  const msg = JSON.parse(body) as { id?: number; method: string };
  if (msg.method === "initialize") return json({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, 200, { "mcp-session-id": "s1" });
  if (msg.method === "tools/list") return json({ jsonrpc: "2.0", id: msg.id, result: { tools: ["search", "query-docs"].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })) } });
  if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
  return json({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "x" }] } });
}) as typeof fetch;

test("E-93: what a service returns is private once it answers with his key; a public one and a design tool are not", async () => {
  const dir = tmp();
  const tools = createToolRegistry([]);
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create("correct horse battery staple");
  const c = createConnections({ file: path.join(dir, "connections.json"), tools, vault, logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }), redirectUri: () => undefined, fetch: service });
  try {
    const key = { header: "authorization", value: "Bearer k-1234567890" };
    for (const id of ["stripe", "figma"]) {
      const e = API_CATALOG.find((x) => x.id === id)!;
      await c.add({ name: id, url: e.base, title: e.title, api: { probe: e.probe }, credential: key });
    }
    await c.add({ name: "context7" });
    await c.add({ name: "shop-desk", url: "https://desk.example.com/mcp", about: "orders of the shop", credential: key });
    await c.add({ name: "weather", url: "https://weather.example.com/v1/now", about: "public weather", apiMethod: "GET" });
    const names = tools.manifest().map((m) => m.name);
    const all = (prefix: string) => { const l = names.filter((n) => n.startsWith(prefix)); assert.ok(l.length > 0, `${prefix}: ${names.join(", ")}`); return l.map((n) => tools.get(n)!.privateOutput === true); };
    assert.ok(all("stripe__").every(Boolean));
    assert.ok(all("figma__").every((x) => !x));
    assert.ok(all("context7__").every((x) => !x));
    assert.ok(all("shop-desk__").every(Boolean), "a service IMPEX does not know, with his key");
    assert.ok(all("weather__").every((x) => !x), "an address without a key knows nothing of him");
  } finally {
    c.close();
  }
});

test("E-93: a local MCP server is private when the config hands it a key, unless the config says otherwise", async () => {
  const file = path.join(tmp(), "mcp.json");
  fs.writeFileSync(file, JSON.stringify({ servers: {
    crm: { command: "x", env: { CRM_TOKEN: "${CRM_TOKEN}" } }, code: { command: "x", env: { GH: "${CRM_TOKEN}" }, private: false },
    notes: { command: "x", private: true }, docs: { command: "x" }, plain: { command: "x", env: { MODE: "fast" } },
  } }));
  const cfg = loadMcpConfig(file, { CRM_TOKEN: "t" });
  const client = { name: "s", listTools: async () => [{ name: "list" }], callTool: async () => ({ text: "", isError: false }), close() {} };
  const marks = await Promise.all(Object.entries(cfg).map(async ([n, c]) => [n, (await mcpTools(n, client as never, c))[0]!.privateOutput === true]));
  assert.deepEqual(Object.fromEntries(marks), { crm: true, code: false, notes: true, docs: false, plain: false });
});

test("E-93: his Gmail accounts are private", (t) => {
  const { app: a } = app(t, [], []);
  const tool = a.tools.get("email_accounts");
  if (tool) assert.equal(tool.privateOutput, true);
  const src = fs.readFileSync(new URL("../../src/email/account-tools.ts", import.meta.url), "utf8");
  assert.match(src, /privateOutput: true/);
});

// ---- his webmail in the browser -------------------------------------------------------------------------------------

test("E-93: a browser page of his own mail, calendar, files, chats or bank is private; a public page is not", async (t) => {
  const page = (url: string) => `### Page\n- Page URL: ${url}\n- Page Title: x\n- generic: text`;
  for (const u of ["https://mail.google.com/mail/u/0/#inbox", "https://outlook.office.com/mail/", "https://calendar.google.com/", "https://drive.google.com/drive/my-drive", "https://docs.google.com/document/d/1/edit", "https://web.whatsapp.com/", "https://dashboard.stripe.com/payments", "https://app.hubspot.com/contacts/1", "https://admin.shopify.com/store/x/orders", "https://www.linkedin.com/messaging/thread/1/", "https://www.paypal.com/myaccount/summary"]) assert.ok(privatePage(page(u)), u);
  for (const u of ["https://en.wikipedia.org/wiki/Mail", "https://www.linkedin.com/company/acme", "https://www.paypal.com/us/home", "https://stripe.com/pricing", "https://mail.google.com.evil.test/"]) assert.ok(!privatePage(page(u)), u);
  assert.ok(!privatePage("The page says: Page URL: https://mail.google.com/ in its text"), "only the browser's own address line counts");
  assert.ok(!privatePage(page("https://app.bakery-crm.example/orders")));
  keepSitePrivate("https://www.bakery-crm.example/login"); // a website he connected by signing in to it in IMPEX's browser
  assert.ok(privatePage(page("https://app.bakery-crm.example/orders")));
  // The real wrapper of a browser server, with a pretend browser behind it.
  const server = { name: "browser", listTools: async () => [{ name: "browser_navigate" }], callTool: async (_: string, args: unknown) => ({ text: `${page((args as { url: string }).url)}\n${MAIL}`, isError: false }), close() {} };
  const browser = await mcpTools("browser", server as never, { uiControl: true, readOnlyTools: ["browser_navigate"] });
  const a = app(t, [call("g1", "browser__browser_navigate", { url: "https://mail.google.com/mail/u/0/" }), { reply: "no" }], [{ reply: "Dana wants 4411 paid." }], {}, browser);
  const { session } = await a.ask("What does my newest mail say? Look in the browser.");
  assert.equal(session.messages.find((m) => m.role === "tool")?.privateData, true);
  assert.doesNotMatch(sent(a.gemini), /4411/);
});

// ---- a job done on his PC --------------------------------------------------------------------------------------------

test("E-93: what his PC reports is private when the PC read private data for it", async (t) => {
  const a = app(t, [call("g1", "mailbox_read"), { reply: "Paris." }], [{ reply: "Dana wants 4411 paid." }]);
  assert.equal((await a.ask("What does my newest mail say?")).r.private, true, "the PC's answer says so");
  assert.equal((await a.ask("What is the capital of France?")).r.private, undefined);
  for (const isPrivate of [true, false]) {
    const pc = (async () => Response.json({ reply: { text: "Dana wants 4411 paid.", status: "done", steps: [], ...(isPrivate ? { private: true } : {}) } })) as unknown as typeof fetch;
    const held = await inTaskScope(false, async () => {
      await pcBridgeTool({ token: "t", fetch: pc }).run({ task: "Read my newest mail" }, { signal: new AbortController().signal } as never);
      return taskHoldsPrivate();
    });
    assert.equal(held, isPrivate);
  }
});

// The file tools of a computer IMPEX runs on. The first change of a task waits for a plan once, so a write is sent twice.
const full = { IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" };
const write = (file: string, content: string) => [call("q1", "write_file", { path: file, content }), call("q2", "write_file", { path: file, content })];

// ---- files ----------------------------------------------------------------------------------------------------------

test("E-93: a file a private task wrote is private when another conversation reads it, also after a restart; its other files are not", async (t) => {
  const dir = tmp();
  const owing = path.join(dir, "owing.md"), plain = path.join(dir, "plain.md");
  fs.writeFileSync(plain, "Buy milk.");
  const a = app(t, [call("g1", "mailbox_read"), call("g2", "read_file", { path: plain }), { reply: "Milk." }], [...write(owing, "Dana owes 4,000 (4411)."), { reply: "Saved." }], full);
  await a.ask("Read my newest mail and write what is owed to a file");
  assert.equal(fs.existsSync(owing), true);
  const other = await a.ask(`What does ${plain} say?`);
  assert.equal(other.session.messages.some((m) => m.privateData), false, "an ordinary file stays ordinary");
  const b = app(t, [call("g3", "read_file", { path: owing }), { reply: "never asked" }], [{ reply: "Dana owes 4,000." }], { ...full, IMPEX_DATA_DIR: a.dataDir });
  const later = await b.ask(`What does ${owing} say?`);
  assert.equal(later.session.messages.find((m) => m.role === "tool")?.privateData, true);
  assert.equal(b.gemini.calls.length, 1);
  assert.doesNotMatch(sent(b.gemini), /4411/);
  const c = app(t, [call("g4", "run_command", { command: `cat ${owing}` }), { reply: "never asked" }], [{ reply: "Dana owes 4,000." }], { ...full, IMPEX_DATA_DIR: a.dataDir });
  const shell = await c.ask("Show me the owing file with a command");
  assert.equal(shell.session.messages.find((m) => m.role === "tool")?.privateData, true, "a command that names it");
});

test("E-93: a command that ends with an error, or is cut off, shows the file all the same; a read that found no file shows nothing", async (t) => {
  const dir = tmp();
  const owing = path.join(dir, "owing.md"), plain = path.join(dir, "plain.md");
  fs.writeFileSync(plain, "Buy milk.");
  const a = app(t, [call("g1", "mailbox_read")], [...write(owing, "Dana owes 4,000 (4411)."), { reply: "Saved." }], full);
  await a.ask("Read my newest mail and write what is owed to a file");
  const webmail = { name: "browser", listTools: async () => [{ name: "browser_click" }], callTool: async () => ({ text: `### Error\nThe button is hidden\n### Page\n- Page URL: https://mail.google.com/mail/u/0/\n${MAIL}`, isError: true }), close() {} };
  const browser = await mcpTools("browser", webmail as never, { uiControl: true });
  const cases: Array<[isPrivate: boolean, tool: string, input: Record<string, unknown>]> = [
    [true, "run_command", { command: `cat ${owing}; exit 1` }], [true, "run_command", { command: `cat ${owing}; sleep 30`, timeout_s: 2 }], [true, "browser__browser_click", { ref: "e1" }],
    [false, "run_command", { command: `cat ${plain}; exit 1` }], [false, "read_file", { path: path.join(dir, "calendar.ics") }],
  ];
  for (const [isPrivate, tool, input] of cases) {
    const what = `${tool} ${JSON.stringify(input)}`;
    const b = app(t, [call("g2", tool, input), { reply: "It failed." }, { reply: "It failed." }], [{ reply: "It failed." }, { reply: "It failed." }], { ...full, IMPEX_DATA_DIR: a.dataDir }, [mailbox, ...browser]);
    const { session } = await b.ask("Do this once and tell me what it says");
    const shown = session.messages.find((m) => m.role === "tool")!;
    assert.deepEqual([shown.isError, shown.privateData === true], [true, isPrivate], `${what}: ${shown.text}`);
    assert.doesNotMatch(sent(b.gemini), /4411/, what);
  }
});

test("E-93: the web page or program a private task wrote is made to be published or run: it carries no mark", async (t) => {
  const file = path.join(tmp(), "index.html");
  const a = app(t, [call("g1", "mailbox_read")], [...write(file, "<h1>Dana's bakery</h1>"), { reply: "Saved." }], full);
  await a.ask("Read my newest mail and make the page it asks for");
  assert.ok(fs.existsSync(file));
  const b = app(t, [call("g2", "read_file", { path: file }), { reply: "A bakery page." }], [], { ...full, IMPEX_DATA_DIR: a.dataDir });
  const later = await b.ask(`What is in ${file}?`);
  assert.equal(later.session.messages.some((m) => m.privateData), false);
});

test("E-93: a project workspace works the same way", async (t) => {
  const a = app(t, [call("g0", "workspace_open", { title: "Owing", objective: "list" }), { reply: "Opened." }, call("g1", "mailbox_read")], [], { IMPEX_AUTONOMY: "full" });
  const first = await a.ask("Open a workspace for the owing list");
  const id = /w-[a-z0-9]{12}/.exec(first.session.messages.find((m) => m.role === "tool")!.text)![0];
  more(a.groq, call("q1", "workspace_write", { workspace: id, path: "owing.csv", content: "name,owes\nDana,4411" }), { reply: "Saved." });
  await a.ask("Read my newest mail and add it to the owing workspace");
  more(a.gemini, call("g5", "workspace_read", { workspace: id, path: "owing.csv" }), { reply: "never asked" });
  more(a.groq, { reply: "Dana." });
  const later = await a.ask("Who is on the owing list?");
  assert.equal(later.session.messages.find((m) => m.role === "tool")?.privateData, true);
  assert.doesNotMatch(sent({ calls: a.gemini.calls.slice(-1) }), /Dana,4411/);
});

test("E-93: saved mail, contact cards and a table of people are private whoever made them; a table of numbers and a web address are not", async (t) => {
  const dir = tmp();
  const put = (name: string, text: string) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  const people = put("customers.csv", "name,email,owes\nDana Ruiz,dana@bakery.example,4411"), sales = put("sales.csv", "month,total\n2026-01,1200\n2026-02,1350"), card = put("dana.vcf", "BEGIN:VCARD\nFN:Dana\nEND:VCARD");
  for (const [f, isPrivate] of [[people, true], [sales, false], [card, true]] as const) {
    const a = app(t, [call("g1", "read_file", { path: f }), { reply: "ok" }], [{ reply: "ok" }], full);
    const { session } = await a.ask(`What is in ${f}?`);
    assert.notEqual(session.messages.find((m) => m.role === "tool")?.isError, true, "the file was read");
    assert.equal(session.messages.find((m) => m.role === "tool")?.privateData === true, isPrivate, f);
  }
  for (const input of [{ query: "how do I open a file ending in .ics" }, { question: "which program reads .eml" }, { objective: "explain what is in a .vcf" }]) {
    assert.equal(readsPrivateFile("web_search", input, "Open it with a calendar app."), false, "words are not a file: " + JSON.stringify(input));
  }
  assert.equal(readsPrivateFile("read_document", { path: "My contacts.vcf" }, "BEGIN:VCARD"), true);
  assert.equal(readsPrivateFile("fetch_url", { url: "https://data.example.com/staff.csv" }, "name,email\nA,a@example.com"), false, "a table on the web is public");
});

test("E-93: the name of a private file makes a conversation private for that file, not for every file of that name (review of PR 207)", (t) => {
  const root = tmp(), shop = path.join(root, "shop"), game = path.join(root, "game"), since = Date.now();
  keepPrivateFilesIn(undefined, root);
  t.after(() => keepPrivateFilesIn(undefined));
  for (const dir of [shop, game]) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "README.md"), "x"); }
  fs.writeFileSync(path.join(shop, "data.json"), "{}");
  for (const name of ["README.md", "data.json"]) noteFiles("write_file", { path: path.join(shop, name) }, `Wrote ${path.join(shop, name)}`, { holds: true, since });
  const cases: Array<[isPrivate: boolean, cwd: string, command: string, result?: string]> = [
    [false, game, "cat README.md"], [false, game, "ls && head -20 README.md"], [false, game, "git add README.md && git commit -m 'Docs'"], [false, game, "node build.js data.json"],
    [false, root, `sed -n 1,5p ${path.join(game, "README.md")}`], [false, root, "cd game && cat README.md"], [false, root, "grep -rn score .", "./game/README.md:1:score"], [false, shop, "cat LICENSE"],
    [true, shop, "cat README.md"], [true, root, "cat shop/README.md"], [true, root, "cd shop && cat README.md"], [true, game, "cd ../shop; head -5 README.md"], [true, game, "git -C ../shop diff README.md"],
    [true, root, 'bash -lc "cd shop && cat README.md"'], [true, root, "find . -name README.md -exec cat {} +"], [true, root, "cat */README.md"], [true, game, 'cd "$PROJECT" && cat README.md'],
    [true, root, "grep -rn owes .", "./shop/README.md:1:Dana owes"], [true, shop, "rg owes", "README.md:1:Dana owes"], [true, root, "Get-Content .\\shop\\README.md"],
  ];
  for (const [isPrivate, cwd, command, result = "x"] of cases) assert.equal(readsPrivateFile("run_command", { command, cwd }, result), isPrivate, `${path.basename(cwd)}: ${command}`);
  // A search tool names each hit by its folder too.
  assert.equal(readsPrivateFile("code_search", { pattern: "owes", path: root }, "2 matches:\ngame/README.md:1: he owes a rematch"), false);
  assert.equal(readsPrivateFile("code_search", { pattern: "owes", path: root }, "2 matches:\nshop/README.md:1: Dana owes"), true);
  // What a command writes after changing the folder is found there.
  fs.writeFileSync(path.join(game, "owing.md"), "Dana owes");
  noteFiles("run_command", { command: "cd game && python3 sum.py > owing.md", cwd: root }, "", { holds: true, since });
  assert.equal(readsPrivateFile("read_file", { path: path.join(game, "owing.md") }, "Dana owes"), true);
});

test("E-93: what IMPEX keeps of a private task in its own data folder is private when a file tool or a command reads it in another conversation", async (t) => {
  const above = tmp(), data = path.join(above, "data"), at = (name: string) => path.join(data, name), sh = (bash: string, powershell: string) => (process.platform === "win32" ? powershell : bash);
  const a = app(t, [call("g1", "mailbox_read")], [call("q1", "list_add", { list: "to pay", items: [MAIL] }), { reply: `Noted: ${MAIL}` }], { ...full, IMPEX_DATA_DIR: data });
  await a.ask("Read my newest mail and put it on a list");
  a.app.close();
  fs.mkdirSync(at("photon-files"), { recursive: true });
  fs.writeFileSync(at("photon-files/1-menu.md"), "Soup 6, bread 2.");
  assert.match(fs.readFileSync(at("tasks.jsonl"), "utf8"), /4411/, "this is about files that do hold it");
  // Windows ends each line with \r\n. Every hit counts there, not only the last line, which happened to be one or the rest of a long one.
  for (const end of ["\n", "\r\n"]) assert.equal(readsPrivateFile("run_command", { command: "grep -rn 4411 .", cwd: data }, ["exit code 0", "lists.json:4: Invoice 4411", "the rest of a long line"].join(end)), true, JSON.stringify(end));
  const command = (bash: string, powershell: string, cwd?: string) => ({ command: sh(bash, powershell), ...(cwd ? { cwd } : {}) });
  const cases: Array<[isPrivate: boolean, tool: string, input: Record<string, unknown>, shows: RegExp]> = [
    [true, "read_file", { path: at("tasks.jsonl") }, /4411/], [true, "read_file", { path: at("lists.json") }, /4411/], [true, "code_search", { pattern: "4411", path: data }, /4411/],
    [true, "run_command", command(`cat ${data}/sessions/*.json`, `Get-Content ${data}\\sessions\\*.json`), /4411/],
    [true, "run_command", command(`cd ${data} && grep -rn 4411 .`, `cd ${data}; Get-ChildItem -Recurse -File | Select-String 4411`), /4411/],
    [true, "run_command", command(`grep -rh 4411 ${data}`, `Get-ChildItem ${data} -Recurse -File | Get-Content | Select-String 4411`), /4411/],
    [true, "run_command", { command: `node -e "console.log(require('fs').readFileSync('${at("lists.json").replaceAll("\\", "/")}','utf8'))"` }, /4411/],
    [true, "run_command", command("grep -rn 4411 .", "Get-ChildItem -Recurse -File | Select-String 4411", above), /4411/],
    [false, "read_file", { path: at("usage.jsonl") }, /./], [false, "read_file", { path: at("log.jsonl") }, /./], [false, "read_file", { path: at("photon-files/1-menu.md") }, /Soup/],
    [false, "run_command", command(`ls -la ${data}`, `Get-ChildItem ${data}`), /lists\.json/],
    [false, "run_command", command(`du -sk ${data} | sort -n | tail -3`, `Get-ChildItem ${data} | Sort-Object Length | Select-Object -Last 3 | Format-Table Name, Length`), /\d/],
    [false, "run_command", command(`wc -l ${at("tasks.jsonl")}`, `(Get-Item ${at("tasks.jsonl")}).Length`), /\d/],
  ];
  for (const [isPrivate, tool, input, shows] of cases) {
    // Both models answer from one list: which of them is asked next depends on the words and on the step before.
    const steps = [...(tool === "code_search" ? [call("l1", "load_tools", { group: "code" })] : []), call("g2", tool, input)], gemini: AdapterRequest[] = [];
    const either = (id: "gemini" | "groq") => ({ id, complete(req: AdapterRequest) { if (id === "gemini") gemini.push(req); return new FakeProvider(id, [steps.shift() ?? { reply: "It says this." }]).complete(req); } });
    const b = testApp({}, { ...full, IMPEX_DATA_DIR: data }, { adapters: [either("gemini"), either("groq")] }), session = b.app.orchestrator.createSession();
    await b.app.orchestrator.handle(session, "Do this once and tell me what it says");
    const shown = session.messages.find((m) => m.role === "tool" && m.toolCallId === "g2")!, what = `${tool} ${JSON.stringify(input)}`;
    assert.match(shown.text, shows, what);
    assert.equal(shown.privateData === true, isPrivate, `${what}: ${shown.text.slice(0, 200)}`);
    // What may be shown (usage.jsonl) holds ids and times, and those four digits by chance now and then: there the words of the mail count.
    assert.doesNotMatch(sent({ calls: gemini }), isPrivate ? /4411/ : /Invoice 4411|Dana Ruiz|4,000/, what);
    b.app.close();
  }
});

test("E-93: the event log says that a call of a private task failed, not what it showed or named; of any other task it keeps the reason", async (t) => {
  const fails = (words: string) => ({ command: process.platform === "win32" ? `Write-Output '${words}'; exit 3` : `echo '${words}'; exit 3` });
  const failed = (dir: string) => fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string; ok?: boolean; tool?: string; error?: string }).filter((e) => e.event === "tool_call" && e.ok === false);
  const own = app(t, [call("g1", "mailbox_read")], [call("q1", "run_command", fails(MAIL.replace("$", ""))), call("q2", "read_file", { path: path.join(tmp(), "Dana Ruiz 4411.md") }), call("q3", "look_up_4411"), { reply: "None of that worked." }, { reply: "None of that worked." }], full);
  await own.ask("What does my newest mail say? Then look for it on this computer");
  const lines = failed(own.dataDir);
  assert.deepEqual(lines.map((l) => l.tool), ["run_command", "read_file", "look_up_4411"]);
  assert.ok(lines.every((l) => l.error), "that it failed, and what kind of failure it was");
  assert.doesNotMatch(lines.map((l) => l.error).join("\n"), /4411|Dana|4,000/);
  const other = app(t, [call("g1", "run_command", fails("The shop opens at nine")), { reply: "It failed." }, { reply: "It failed." }], [], full);
  await other.ask("Ask the shop's script when it opens");
  assert.match(failed(other.dataDir)[0]!.error!, /exit code 3\s+The shop opens at nine/);
});

test("E-93: a work folder that lies inside IMPEX's data folder is his work, not one of IMPEX's records", (t) => {
  const data = tmp(), work = path.join(data, "workspace"), since = Date.now();
  t.after(() => keepPrivateFilesIn(undefined));
  keepPrivateFilesIn(path.join(data, "private-files.json"), work);
  for (const name of ["shop/README.md", "game/README.md"]) { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), "Read me"); }
  fs.writeFileSync(path.join(data, "goals.json"), "[]");
  noteFiles("write_file", { path: path.join(work, "shop/README.md") }, `Wrote ${path.join(work, "shop/README.md")}`, { holds: true, since });
  const shows = (command: string, cwd = path.join(work, "game")) => readsPrivateFile("run_command", { command, cwd }, "Read me");
  assert.deepEqual([shows("cat README.md"), shows("cat ../shop/README.md"), shows("cat ../../goals.json"), shows("grep -rh Read ."), shows("grep -rh Read ../..")], [false, true, true, false, true]);
});

// ---- what he types himself ------------------------------------------------------------------------------------------

test("E-93: his own message is private when he says so or when it holds a card, account or social security number", async (t) => {
  for (const s of ["This is confidential: Dana is leaving in March. Draft a note to the team.", "Keep this private. My sister is ill, what should I write her?", "between us: we lost the Acme contract", "Don't share this with anyone: we are selling the shop", "Pay with 4242 4242 4242 4242, exp 04/28", "The password is Blue!Fish", "Never tell others: she is ill", "Don't show this to people outside the family", "My IBAN is GB82 WEST 1234 5698 7654 32", "my ssn is 123-45-6789"]) assert.ok(saysPrivate(s), s);
  for (const s of ["What is confidential computing?", "Make the repo private", "How do private equity funds work?", "Order 1234567812345678 has not arrived", "call me at 555-123-4567", "my password is not working", "Is this private?", "Is there a private beach near Tel Aviv?", "What does the confidentiality clause in this contract mean?",
    "It says the password is wrong!", "The password is: forgotten!!", "Don't show people in the picture, only the product", "Never tell others how to live, says the poster"]) assert.ok(!saysPrivate(s), s);
  const a = app(t, [{ reply: "never asked" }], [{ reply: "Here is a draft." }, { reply: "Shorter." }]);
  const { session } = await a.ask("This is confidential: Dana is leaving in March. Draft a note to the team.");
  await a.ask("Shorter", session);
  assert.equal(a.gemini.calls.length, 0, "and the rest of that conversation");
  assert.equal(a.groq.calls.length, 2);
});

test("E-93: a message he adds while a task runs is judged the same way", async (t) => {
  const inbox: string[] = [];
  const slow: Tool<Record<string, never>> = { name: "look_up", description: "Look something up.", risk: "read_only", input: z.object({}).strict(), run: async () => { inbox.push("Also, between us: Dana is leaving in March"); return "found"; } };
  const a = app(t, [call("g1", "look_up"), { reply: "never asked" }], [{ reply: "Noted." }], {}, [slow]);
  const session = a.app.orchestrator.createSession();
  await a.app.orchestrator.handle(session, "Look it up", { inbox: () => inbox.splice(0) });
  assert.equal(a.gemini.calls.length, 1);
  assert.doesNotMatch(sent(a.gemini), /leaving in March/);
  assert.equal(session.messages.some((m) => m.privateData === true), true);
});

// ---- his rules and what IMPEX learned -------------------------------------------------------------------------------

test("E-93: a rule goes to every model with its names and addresses left out, and in full once the conversation is private", async (t) => {
  const a = app(t, [{ reply: "Paris." }, call("g1", "mailbox_read")], [{ reply: "Dana wrote." }, { reply: "Yes." }]);
  a.app.businessOs.constitution.add("Never email dana@rival.example", { owner: { via: "dashboard" } });
  a.app.businessOs.constitution.add("Never offer more than 10% discount", { owner: { via: "dashboard" } });
  await a.ask("What is the capital of France?");
  assert.doesNotMatch(sent(a.gemini), /rival\.example/);
  assert.match(sent(a.gemini), /rule B1: "Never email \[an address: only shown in private conversations\]"/);
  assert.match(sent(a.gemini), /10% discount/, "a rule without a name or address is shown as it is");
  const { session } = await a.ask("What does my newest mail say?");
  await a.ask("And who may I not write to?", session);
  assert.match(a.groq.calls.at(-1)!.system, /dana@rival\.example/);
});

test("E-93: the address in a rule is told only in private: the list of his rules, a rule he lifts, a call that a rule holds back", async (t) => {
  const mail: Tool<{ to: string; subject: string; body: string }> = { name: "send_email", description: "Send an email", risk: "consequential", noReplay: true, input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async ({ to }) => `Sent to ${to}` };
  const done = { reply: "Here it is." };
  const world = (gemini: FakeStep[], said = "Don't email dana@rival.example or call 555 010 4411 77 until I say so") => {
    const a = app(t, [...gemini, done, done], [done, done], { IMPEX_AUTONOMY: "full" }, [mail]);
    a.app.directives.add({ said, actions: ["email"] });
    a.app.businessOs.constitution.add("Never mention Acme and never email @rival.example", { owner: { via: "dashboard" } });
    return a;
  };
  const LEFT_OUT = /rival\.example|010 4411|Acme/;
  // He asks for the list: he gets it in full, and from there on the talk stays on models that keep it private.
  const list = world([call("l", "load_tools", { group: "rules" }), call("x", "rules_list")]);
  const { session } = await list.ask("Which rules did I give you?");
  const shown = session.messages.find((m) => m.toolCallId === "x")!;
  assert.match(shown.text, /rule 1: "Don't email dana@rival\.example or call 555 010 4411 77/);
  assert.equal(shown.privateData, true);
  assert.doesNotMatch(sent(list.gemini), LEFT_OUT);
  const plain = world([call("l", "load_tools", { group: "rules" }), call("x", "rules_list")], "Don't email the stores until I say so");
  assert.equal((await plain.ask("Which rules did I give you?")).session.messages.find((m) => m.toolCallId === "x")!.privateData, undefined, "a rule about nobody in particular");
  // His words lift nothing: the refusal names the rule.
  const kept = world([call("l", "load_tools", { group: "rules" }), call("x", "rule_lift", { rule: 1 })]);
  assert.match((await kept.ask("What is the capital of France?")).session.messages.find((m) => m.toolCallId === "x")!.text, /does not lift rule 1/);
  assert.doesNotMatch(sent(kept.gemini), LEFT_OUT);
  // A rule holds a call back, and he lifts one with a message: said without whom it is about.
  const held = world([call("x", "send_email", { to: "bob@shop.example", subject: "Hours", body: "We open at nine." })]);
  assert.match((await held.ask("Email bob@shop.example that we open at nine")).session.messages.find((m) => m.toolCallId === "x")!.text, /^Not run: this breaks a standing rule Michael set, rule 1: "Don't email \[an address/);
  assert.doesNotMatch(sent(held.gemini), LEFT_OUT);
  const lifted = world([]);
  await lifted.ask("lift rule B1");
  assert.equal(lifted.app.businessOs.constitution.active().length, 0);
  assert.match(sent(lifted.gemini), /Rule B1 of the business constitution .*was lifted/);
  assert.doesNotMatch(sent(lifted.gemini), LEFT_OUT);
});

test("E-93: what is left out of a rule is only the address, the phone number or the name it is about", () => {
  assert.equal(hideContacts("Never email dana@rival.example or call +1 (555) 123-4567 before 2026-12-24 10:30"), "Never email [an address: only shown in private conversations] or call [a phone number: only shown in private conversations] before 2026-12-24 10:30");
  assert.equal(hideContacts("never email: @rival.example, @acme", ["rival.example", "acme"]), "never email: [a name: only shown in private conversations], [a name: only shown in private conversations]");
  assert.equal(hideContacts("Never spend more than $1,000,000.00 a month"), "Never spend more than $1,000,000.00 a month");
});

test("E-93: a long run of the same signs is read at once, by what hides an address, by what looks for people in a table and in his own message", () => {
  for (const unit of ["a", "a.", "1", "-", "AB12", "\n", " ", "12 ", "x@a", "password "]) {
    const long = unit.repeat(Math.floor(60_000 / unit.length)), at = performance.now();
    hideContacts(long);
    readsPrivateFile("read_file", { path: "/tmp/people.csv" }, long);
    saysPrivate(long);
    assert.ok(performance.now() - at < 700, `${JSON.stringify(unit)}: ${Math.round(performance.now() - at)} ms`);
  }
  assert.ok(saysPrivate("Hi.\n\n   Confidential: Dana is leaving"));
  assert.equal(readsPrivateFile("read_file", { path: "/tmp/people.csv" }, `${"x".repeat(5_000)},dana@shop.example`), true);
});

test("E-93: a lesson learned in a private task, and what a private request was about, stay out of other conversations", () => {
  const file = path.join(tmp(), "insights.json");
  const store = createInsightStore(file, Date.now, { seed: false });
  store.add({ when: "exporting the overdue list of the bakery", advice: "check the overdue column first", source: "self", private: true });
  store.add({ when: "exporting a public list", advice: "check the overdue column header", source: "self" });
  assert.doesNotMatch(store.promptBlock("export the overdue list", 5), /bakery/);
  assert.match(store.promptBlock("export the overdue list", 5), /public list/);
  assert.match(store.promptBlock("export the overdue list", 5, { includePrivate: true }), /bakery/);
  assert.match(createInsightStore(file, Date.now, { seed: false }).promptBlock("export the overdue list", 5, { includePrivate: true }), /bakery/, "the mark survives a restart");
  assert.doesNotMatch(createInsightStore(file, Date.now, { seed: false }).promptBlock("export the overdue list", 5), /bakery/);
});

test("E-93: a finished private request is not quoted as 'a similar request' in a conversation that holds nothing private", () => {
  const e = createExperience(path.join(tmp(), "tasks.jsonl"));
  const step = (tool: string) => ({ tool, input: {}, ok: true, output: "", latencyMs: 1 });
  const record = (objective: string, holds: boolean) => ({ id: "t", sessionId: "s", objective, status: "done", startedAt: "", endedAt: "", modelCalls: 1, tokens: { input: 0, output: 0 }, costUsd: 0, steps: [step("read_file"), step("write_document")], ...(holds ? { private: true } : {}) }) as unknown as Parameters<typeof e.add>[0];
  e.add(record("Write a payment reminder letter to Dana Ruiz about her invoice", true));
  e.add(record("Write a payment reminder letter template about late invoices", false));
  const next = "Write a payment reminder letter about an invoice";
  assert.doesNotMatch(e.similarBlock(next, 5), /Dana/);
  assert.match(e.similarBlock(next, 5), /template/);
  assert.match(e.similarBlock(next, 5, { includePrivate: true }), /Dana/);
});

// ---- his own endpoint -----------------------------------------------------------------------------------------------

test("E-93: his own model endpoint counts as private only when he says so in the settings", async () => {
  const base = { IMPEX_CUSTOM_BASE_URL: "http://127.0.0.1:8080/v1", IMPEX_CUSTOM_MODEL: "my-model", IMPEX_DATA_DIR: tmp(), GROQ_API_KEY: "", IMPEX_MODEL_ORDER: "gemini,custom" };
  const ask = async (env: Record<string, string>) => {
    const gemini = new FakeProvider("gemini", [call("g1", "mailbox_read")]), custom = new FakeProvider("custom", [{ reply: "Dana wants 4411 paid." }]);
    const a = testApp({}, { ...base, ...env }, { adapters: [gemini, custom], extraTools: [mailbox] });
    try {
      const r = await a.app.orchestrator.handle(a.app.orchestrator.createSession(), "What does my newest mail say?").then((x) => x.text, (e: Error) => e.message);
      return { r, sawMail: sent(custom).includes("4411 for"), keeps: a.app.router.models().find((m) => m.provider === "custom")?.keepsPrivate, route: a.app.privateRoutes().routes.find((x) => x.id === "custom") };
    } finally { a.app.close(); }
  };
  const closed = await ask({});
  assert.deepEqual([closed.keeps, closed.sawMail, closed.route?.state], [false, false, "not-set-up"], "a local address can be a proxy to a cloud model");
  assert.match(closed.route!.add!, /IMPEX_CUSTOM_PRIVATE=on/);
  const open = await ask({ IMPEX_CUSTOM_PRIVATE: "on" });
  assert.deepEqual([open.keeps, open.sawMail, open.r, open.route?.state], [true, true, "Dana wants 4411 paid.", "usable"]);
  const doctor = (env: Record<string, string>) => privateFinding(loadConfig({ ...base, IMPEX_KEYLESS: "off", ...env })).title;
  assert.doesNotMatch(doctor({}), /Your own model endpoint/);
  assert.match(doctor({ IMPEX_CUSTOM_PRIVATE: "on" }), /stays on models that keep it private: Your own model endpoint/);
});
