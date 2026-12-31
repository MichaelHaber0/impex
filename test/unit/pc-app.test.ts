// The downloadable Windows app (ADR-0412): what a copy that belongs to somebody else says and holds. The installer and its updates run on a
// real Windows in .github/workflows/pc-app.yml (scripts/check-pc-app.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appFiles, REAL, runtimePackages, secretsIn } from "../../scripts/build-pc-app.ts";
import { identityNow, manifestFor } from "../../scripts/build-store-app.ts";
import { checkHealth } from "../../src/automations/health.ts";
import { guardEngineFolder } from "../../src/tools/engine-folder.ts";
import { loadConfig } from "../../src/config/index.ts";
import { STATIC_PAGES } from "../../src/http/server.ts";
import type { ModelRequest } from "../../src/models/types.ts";
import { AUTONOMY_PROMPT, systemPromptFor } from "../../src/orchestrator.ts";
import { findChores } from "../../src/setup/chores.ts";
import { homeOf, installedAt, isCopy } from "../../src/setup/installed.ts";
import { cleanName, namedTools, ownerNameFor, nameOwner, pageFor } from "../../src/shared/owner-name.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");

test("the package holds IMPEX's code only, and no key", () => {
  const files = appFiles(tracked);
  assert.ok(files.includes("src/cli/app.ts") && files.includes("package.json") && files.includes("impex.mcp.json"));
  assert.deepEqual(files.filter((f) => !/^(?:src\/|package\.json$|impex\.mcp\.json$|LICENSE$|THIRD-PARTY-NOTICES\.md$)/.test(f) || /(?:^|\/)\.env|^src\/desktop\/.*\.cs$|^src\/.*\.(?:sqlite|jsonl|pem|key)$/.test(f)), []);
  assert.deepEqual(secretsIn(files.filter((f) => /\.(?:[cm]?[jt]s|json|html|css|md)$/.test(f)).map((name) => ({ name, text: fs.readFileSync(path.join(ROOT, name), "utf8") }))), []);
  assert.ok(!files.includes("src/business-os/saunders.ts"), "the owner's business");
  assert.ok(files.includes("src/dive/windows/Hands.cs"), "IMPEX Dive builds its mouse and keyboard from this file while it runs (E-2113)");
  for (const f of files.filter((n) => n.endsWith(".ts"))) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), "utf8"), /^import [^;]*saunders\.ts"/m, f);
  assert.deepEqual(secretsIn([{ name: "a.ts", text: `const k = "gsk_${"a".repeat(48)}"` }]), ["Groq key in a.ts"]);
});

test("the package brings the open licence and names every part made by others (ADR-0461)", () => {
  const files = appFiles(tracked);
  const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
  assert.ok(files.includes("LICENSE") && files.includes("THIRD-PARTY-NOTICES.md"));
  assert.match(read("LICENSE"), /^\s+GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/);
  assert.equal(JSON.parse(read("package.json")).license, "AGPL-3.0-or-later");
  const rows = read("THIRD-PARTY-NOTICES.md").split("\n").filter((l) => l.startsWith("|"));
  const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { license?: string; dev?: boolean; optional?: boolean }> };
  for (const where of runtimePackages(lock)) {
    const name = where.split("node_modules/").at(-1)!, licence = lock.packages[where]!.license ?? "none";
    assert.match(licence, /^(?:MIT|Apache-2\.0|BSD-[23]-Clause|ISC)$/, `${name}: may it be part of an AGPL program? Look it up, then add it here and to the notices`);
    assert.ok(rows.some((l) => l.includes(`\`${name}\``) && l.endsWith(`| ${licence} |`)), `${name} (${licence}) is missing in THIRD-PARTY-NOTICES.md`);
  }
});

test("the packages IMPEX needs to run come along, those for its development do not", () => {
  const packages = runtimePackages(JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")));
  for (const p of ["zod", "groq-sdk", "@anthropic-ai/sdk", "@photon-ai/api"]) assert.ok(packages.includes(`node_modules/${p}`), p);
  assert.ok(!packages.includes("node_modules/typescript") && !packages.includes("node_modules/electron"));
});

test("only the release workflow on main can sign, and the site links the file it publishes", () => {
  const workflow = REAL.workflow.match(/\/(\.github\/workflows\/[\w-]+\.yml)@refs\/heads\/main$/)?.[1];
  assert.ok(workflow && tracked.concat(".github/workflows/pc-app.yml").includes(workflow) && fs.existsSync(path.join(ROOT, workflow)));
  assert.ok(fs.readFileSync(path.join(ROOT, "src/public/web/messages-landing.html"), "utf8").includes(`href="${REAL.feed}/IMPEX-Setup.exe"`));
});

test("in somebody else's copy the instructions name that person", () => {
  for (const text of [systemPromptFor(true), systemPromptFor(false, true), ...Object.values(AUTONOMY_PROMPT)]) {
    assert.doesNotMatch(nameOwner(text, "Anna"), /Michael|Haber/);
    assert.equal(nameOwner(text, undefined), text);
  }
  assert.match(nameOwner(systemPromptFor(true), "Anna"), /personal AI agent of Anna/);
  assert.equal(loadConfig({ IMPEX_OWNER_NAME: " Anna <b> " }).ownerName, "Anna b");
  assert.equal(loadConfig({}).ownerName, undefined);
  assert.equal(cleanName("<>!"), undefined);
  for (const raw of ["-", "'", "", undefined]) {
    assert.equal(ownerNameFor(raw, true), "friend", "a downloaded copy is never the owner's");
    assert.equal(ownerNameFor(raw, false), undefined);
  }
  assert.equal(nameOwner("for Saunders (saunders)", "Anna"), "for Acme (acme)");
  for (const his of ["Michael", "Michael Haber"]) assert.equal(loadConfig({ IMPEX_OWNER_NAME: his }).ownerName, undefined, "his name in his own copy: paid help and his business stay");
  assert.equal(ownerNameFor("Michael", true), "Michael", "a downloaded copy of another Michael is not the owner's");
  for (const name of ["Michael Jones", "Anna Michael", "Michael"]) assert.equal(nameOwner(nameOwner("Ask Michael or Michael Haber.", name), name), `Ask ${name} or ${name}.`, "some texts come here twice");
});

test("tool descriptions too, but never what the user wrote", () => {
  const tool = { name: "t", description: "Sends Michael a note", inputSchema: { type: "object", properties: { a: { type: "string", description: "Michael's words" } } } };
  const req = { system: "s", messages: [{ role: "user", text: "Text my friend Michael" }], maxTokens: 1, sessionId: "x", tools: [tool], compact: { tools: [tool] } } as unknown as ModelRequest;
  const got = namedTools("Anna O'Neil")(req);
  assert.equal(got.tools![0]!.description, "Sends Anna O'Neil a note");
  assert.match(JSON.stringify(got.tools![0]!.inputSchema), /Anna O'Neil's words/);
  assert.equal(got.compact!.tools![0], got.tools![0], "one object for one tool: the prompt cache stays");
  assert.deepEqual(got.messages, req.messages);
  assert.equal(namedTools(undefined)(req), req);
});

test("the pages greet that person and name no server of the owner; the scripts still run", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pages-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const { file, type } of Object.values(STATIC_PAGES)) {
    if (!/html|javascript/.test(type)) continue;
    const text = fs.readFileSync(path.join(ROOT, "src/http/web", file), "utf8");
    const page = pageFor(text, "Anna O'Neil");
    assert.doesNotMatch(page, /Michael|duckdns|[Ss]aunders/, file);
    assert.equal(pageFor(text, undefined), text);
    if (!type.includes("javascript")) continue;
    const script = path.join(dir, file.replace(/\.js$/, ".mjs"));
    fs.writeFileSync(script, page);
    assert.doesNotThrow(() => execFileSync(process.execPath, ["--check", script], { stdio: "pipe" }), file);
  }
});

test("an installed app is known by its mark and its launcher; a checkout is none", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "impex-installed-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = path.join(home, "app");
  fs.mkdirSync(app);
  // As on Windows, on whatever system this runs: a Mac and Linux have a link there (mac-app.test.ts, linux-app.test.ts).
  assert.equal(installedAt(app, "win32"), null);
  fs.writeFileSync(path.join(app, "pc-app.json"), '{"version":"1.0.4"}');
  assert.equal(installedAt(app, "win32"), null, "a copied folder without the launcher");
  fs.writeFileSync(path.join(home, "IMPEX.exe"), "");
  assert.deepEqual(installedAt(app, "win32"), { version: "1.0.4", launcher: path.join(home, "IMPEX.exe") });
  assert.equal(installedAt(ROOT), null);
  assert.ok(isCopy(app) && !isCopy(ROOT));
});

test("the app from the Microsoft Store: code that nobody can write into, and a folder of the person's own", async (t) => {
  const there = fs.mkdtempSync(path.join(os.tmpdir(), "impex-store-"));
  t.after(() => fs.rmSync(there, { recursive: true, force: true }));
  const app = path.join(there, "app"), env = { LOCALAPPDATA: path.join(there, "Local") };
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(there, "IMPEX.exe"), "");
  fs.writeFileSync(path.join(app, "pc-app.json"), '{"version":"1.0.4"}');
  assert.equal(homeOf(app, env), app, "the one from the website keeps them beside its code");
  fs.writeFileSync(path.join(app, "pc-app.json"), '{"version":"1.0.4","store":true}');
  const home = path.join(there, "Local", "IMPEX-Store");
  assert.equal(homeOf(app, env), home, "not Local\\IMPEX: IMPEX for iMessage lives there and deletes it when it goes");
  const before = process.env.LOCALAPPDATA;
  t.after(() => { if (before === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = before; });
  process.env.LOCALAPPDATA = env.LOCALAPPDATA;
  // It works in that folder, so a goal's "git add ." without a folder would take the settings and the data (E-373).
  const shell = guardEngineFolder({ name: "shell", run: async () => "ok" } as never, { selfRoot: app, unattended: () => "goal", goalRun: "goal", processCwd: () => home });
  await assert.rejects(async () => shell.run({ command: "git init && git add ." } as never, {} as never), /Not run/);
  assert.equal(await shell.run({ command: "git add .", cwd: path.join(home, "workspace", "a") } as never, {} as never), "ok");
  // What the browser tools leave there is tidied there.
  const old = path.join(home, ".playwright-mcp", "page-2026-12-01T00-00-00-000Z.yml");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, "x");
  fs.utimesSync(old, 0, 0);
  checkHealth({ dataDir: path.join(home, "data"), root: app, now: Date.now(), where: "Your PC" });
  assert.ok(!fs.existsSync(old));
  assert.deepEqual(installedAt(app, "win32", env), { version: "1.0.4", launcher: path.join(there, "Local", "Microsoft", "WindowsApps", "impex.exe"), store: true });
  assert.equal(homeOf(ROOT, env), ROOT, "a checkout");
  assert.ok(!appFiles(tracked.concat("src/desktop/store/AppxManifest.xml", "src/desktop/store/assets/a.png")).some((f) => f.startsWith("src/desktop/store/")));
});

test("Windows' settings start the app from the Store: no shortcut is offered that would outlive it", () => {
  const ask = (startsByWindows: boolean) => findChores({ dataDir: os.tmpdir(), platform: "win32", env: { APPDATA: "C:\\a" }, exists: () => false, switchedOff: () => false, startsByWindows }).map((c) => c.id);
  assert.ok(ask(false).includes("autostart") && !ask(true).includes("autostart"));
});

test("the Store's manifest names the app as deploy/store.json does", () => {
  const xml = manifestFor({ identity: "1Name.IMPEX", publisher: "CN=A", publisherName: "Tom & Co", name: "IMPEX" }, "1.0.7");
  assert.match(xml, /<Identity Name="1Name\.IMPEX" Publisher="CN=A" Version="1\.0\.7\.0"/);
  assert.match(xml, /<PublisherDisplayName>Tom &#38; Co</);
  assert.doesNotMatch(xml, /\{\w+\}|<!--/);
  assert.throws(() => manifestFor(identityNow(), "0.1.2"), /version/);
  assert.throws(() => manifestFor({ ...identityNow(), publisher: "" }, "1.0.0"), /publisher/);
  for (const [, file] of xml.matchAll(/Assets\\(\w+)\.png/g)) assert.ok(fs.existsSync(path.join(ROOT, "src/desktop/store/assets", `${file}.scale-100.png`)), file);
});
