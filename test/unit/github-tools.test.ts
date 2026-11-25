// The whole internet and any repo (ADR-0076): read GitHub projects without cloning, download any public file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { githubTools } from "../../src/tools/builtin/github.ts";

function tools(fetchFn: typeof fetch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-gh-"));
  const t = Object.fromEntries(githubTools({ reposDir: path.join(dir, "repos") }).map((x) => [x.name, x]));
  const ctx = { signal: new AbortController().signal, fetch: fetchFn } as never;
  return { dir, t, ctx };
}

test("github_read: the file list, then one file, without cloning", async () => {
  const fetchFn = (async (u: URL | string) => {
    const url = String(u);
    if (url.includes("/git/trees/HEAD")) return Response.json({ tree: [{ path: "README.md", type: "blob", size: 2048 }, { path: "src", type: "tree" }, { path: "src/agent.py", type: "blob", size: 300 }] });
    if (url === "https://api.github.com/repos/acme/tool/contents/src/agent.py?ref=HEAD") return new Response("def run():\n    return 42\n");
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  const { t, ctx } = tools(fetchFn);
  const list = String(await t.github_read!.run({ repo: "https://github.com/acme/tool" }, ctx));
  assert.match(list, /^acme\/tool: 2 files\nREADME.md \(2 KB\)\nsrc\/agent.py \(300 B\)/);
  assert.match(String(await t.github_read!.run({ repo: "acme/tool", path: "/src/agent.py" }, ctx)), /return 42/);
  await assert.rejects(t.github_read!.run({ repo: "acme/tool", path: "missing.ts" }, ctx), /List the files first/);
});

test("github_read uses a vault-supplied token for private repository contents", async () => {
  const token = "ghp_test-only-never-return-this";
  let authorization: string | null = null;
  const fetchFn = (async (_u: URL | string, init?: RequestInit) => {
    authorization = new Headers(init?.headers).get("authorization");
    return new Response("private source");
  }) as unknown as typeof fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-gh-private-"));
  const t = Object.fromEntries(githubTools({ reposDir: path.join(dir, "repos"), getToken: () => token }).map((x) => [x.name, x]));
  const ctx = { signal: new AbortController().signal, fetch: fetchFn } as never;
  const output = String(await t.github_read!.run({ repo: "owner/private", path: "src/main.ts" }, ctx));
  assert.equal(authorization, `Bearer ${token}`);
  assert.match(output, /private source/);
  assert.equal(output.includes(token), false);
});

test("download_file: follows redirects, saves with a safe name, never twice under one name, refuses private addresses", async () => {
  const fetchFn = (async (u: URL | string) => {
    const url = String(u);
    if (url === "https://example.com/latest") return new Response(null, { status: 302, headers: { location: "https://cdn.example.com/files/report%20v2.pdf" } });
    if (url.startsWith("https://cdn.example.com/")) return new Response(Buffer.from("%PDF-1.7 test"), { headers: { "content-type": "application/pdf" } });
    if (url === "https://example.com/sneaky") return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:7700/v1/state" } });
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
  const { dir, t, ctx } = tools(fetchFn);
  const out = String(await t.download_file!.run({ url: "https://example.com/latest" }, ctx));
  assert.match(out, /report v2\.pdf \(\d+ KB, application\/pdf, sha256 [0-9a-f]{64}\)\. It was not run\./);
  assert.equal(fs.readFileSync(path.join(dir, "downloads", "report v2.pdf"), "utf8"), "%PDF-1.7 test");
  await t.download_file!.run({ url: "https://example.com/latest" }, ctx);
  assert.ok(fs.existsSync(path.join(dir, "downloads", "report v2 (2).pdf")), "never overwrites");
  await assert.rejects(t.download_file!.run({ url: "https://example.com/sneaky" }, ctx), /local or private address/);
  await assert.rejects(t.download_file!.run({ url: "http://192.168.1.1/x" }, ctx), /local or private address/);
  await assert.rejects(t.download_file!.run({ url: "https://example.com/gone" }, ctx), /HTTP 404/);
});
