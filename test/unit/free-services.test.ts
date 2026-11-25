import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloudflarePagesTool } from "../../src/http/sites.ts";
import { driveTools } from "../../src/tools/builtin/extras.ts";

const ctx = { signal: new AbortController().signal } as never;

test("Drive vault backup uploads only the encrypted vault and keeps one private backup file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-drive-backup-"));
  const backupFile = path.join(dir, "vault.json");
  fs.writeFileSync(backupFile, JSON.stringify({ version: 1, salt: "salt", nonce: "nonce", tag: "tag", ciphertext: "Y2lwaGVydGV4dA==" }));
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const fetch = (async (url: URL | string, init?: RequestInit) => {
    const body = init?.body instanceof Buffer ? init.body.toString("utf8") : String(init?.body ?? "");
    requests.push({ url: String(url), method: init?.method ?? "GET", body });
    if (String(url).includes("/files?pageSize")) return Response.json({ files: [] });
    return Response.json({ id: "private-id", name: "IMPEX encrypted vault backup.json" });
  }) as typeof globalThis.fetch;
  const tool = driveTools(async () => "test-token", { backupFile, fetch }).find((t) => t.name === "drive_vault_backup")!;
  const message = String(await tool.run({}, ctx));
  assert.equal(tool.risk, "consequential");
  assert.match(message, /encrypted IMPEX vault is backed up in your private Google Drive/);
  assert.equal(requests.length, 2);
  assert.equal(requests[1]!.method, "POST");
  assert.match(requests[1]!.body, /IMPEX encrypted vault backup\.json/);
  assert.match(requests[1]!.body, /Y2lwaGVydGV4dA==/);
  assert.doesNotMatch(requests[1]!.body, /plaintext api key/);
});

test("Drive vault backup refuses a non-vault file before making a request", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-drive-invalid-"));
  const file = path.join(dir, "vault.json");
  fs.writeFileSync(file, JSON.stringify({ password: "do-not-upload" }));
  let calls = 0;
  const fetch = (async () => { calls++; return new Response("", { status: 500 }); }) as typeof globalThis.fetch;
  const tool = driveTools(async () => "test-token", { backupFile: file, fetch }).find((t) => t.name === "drive_vault_backup")!;
  await assert.rejects(tool.run({}, ctx), /does not match IMPEX's encrypted format/);
  assert.equal(calls, 0);
});

test("Cloudflare Pages tool creates a free project once and deploys workspace-only assets", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pages-"));
  const workspace = path.join(dir, "workspace"), site = path.join(workspace, "demo");
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, "index.html"), "<h1>Hi</h1>");
  fs.writeFileSync(path.join(site, "style.css"), "body{color:navy}");
  const calls: string[][] = [];
  const tool = cloudflarePagesTool({ workspace, run: async (args) => {
    calls.push(args);
    return { code: 0, stdout: args.includes("list") ? "[]" : "ok", stderr: "" };
  } });
  assert.equal(tool.risk, "consequential");
  const result = String(await tool.run({ name: "impex-demo", folder: "demo" }, ctx));
  assert.match(result, /https:\/\/impex-demo\.pages\.dev/);
  assert.deepEqual(calls.map((x) => x.slice(0, x[0] === "whoami" ? 1 : 3)), [["whoami"], ["pages", "project", "list"], ["pages", "project", "create"], ["pages", "deploy", fs.realpathSync(site)]]);
  assert.ok(calls.at(-1)!.includes("--project-name"));
  assert.ok(calls.at(-1)!.includes(fs.realpathSync(site)));
});

test("Cloudflare Pages rejects files with secrets and folders outside workspace", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pages-safe-"));
  const workspace = path.join(dir, "workspace"), site = path.join(workspace, "demo");
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, "index.html"), "ok");
  fs.writeFileSync(path.join(site, ".env"), "SECRET=private");
  let calls = 0;
  const tool = cloudflarePagesTool({ workspace, run: async () => { calls++; return { code: 0, stdout: "", stderr: "" }; } });
  await assert.rejects(tool.run({ name: "impex-demo", folder: "demo" }, ctx), /contains a \.env or key file/);
  await assert.rejects(tool.run({ name: "impex-demo", folder: ".." }, ctx), /inside IMPEX's workspace/);
  assert.equal(calls, 0);
});
