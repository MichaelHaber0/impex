// Publishing websites (ADR-0071): served from data/sites, sandboxed, never anything outside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serveSite, siteFile, sitesTools } from "../../src/http/sites.ts";

const ctx = { signal: new AbortController().signal } as never;
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sites-"));
  const workspace = path.join(dir, "workspace"), sitesDir = path.join(dir, "data", "sites");
  fs.mkdirSync(path.join(workspace, "shop", "img"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "shop", "index.html"), "<h1>Saunders Wholesale</h1>");
  fs.writeFileSync(path.join(workspace, "shop", "style.css"), "h1{color:navy}");
  fs.writeFileSync(path.join(workspace, "shop", "img", "logo.svg"), "<svg/>");
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  fs.writeFileSync(path.join(dir, "data", "secret.txt"), "token");
  const tools = Object.fromEntries(sitesTools({ sitesDir, workspace, publicUrl: "https://theimpex.duckdns.org/" }).map((t) => [t.name, t]));
  return { dir, workspace, sitesDir, tools };
}
function fakeRes() {
  const r = { status: 0, headers: {} as Record<string, string>, body: "" };
  return { r, res: { writeHead: (s: number, h: Record<string, string>) => { r.status = s; r.headers = h; }, end: (b?: Buffer | string) => { r.body = b ? String(b) : ""; } } };
}

test("publish, serve with the sandbox, list, take offline", async () => {
  const { sitesDir, tools } = setup();
  assert.equal(String(await tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx)), "Published 3 files (0 KB): https://theimpex.duckdns.org/sites/saunders/");
  const { r, res } = fakeRes();
  assert.equal(serveSite(sitesDir, "/sites/saunders/", res), true);
  assert.equal(r.status, 200);
  assert.match(r.body, /Saunders Wholesale/);
  assert.match(r.headers["content-type"]!, /text\/html/);
  assert.match(r.headers["content-security-policy"]!, /^sandbox /);
  assert.doesNotMatch(r.headers["content-security-policy"]!, /allow-same-origin/, "a page can never reach the app's sign-in");
  const css = fakeRes();
  serveSite(sitesDir, "/sites/saunders/style.css", css.res);
  assert.match(css.r.headers["content-type"]!, /text\/css/);
  const bare = fakeRes();
  serveSite(sitesDir, "/sites/saunders", bare.res);
  assert.equal(bare.r.status, 301);
  assert.equal(bare.r.headers.location, "/sites/saunders/");
  assert.match(String(await tools.site_list!.run({}, ctx)), /- saunders: https:\/\/theimpex.duckdns.org\/sites\/saunders\//);
  await tools.site_unpublish!.run({ name: "saunders" }, ctx);
  assert.equal(siteFile(sitesDir, "/sites/saunders/"), undefined);
  assert.equal(tools.site_publish!.risk, "consequential", "going public asks first unless autonomy says otherwise");
});

test("nothing outside the sites folder is ever served", async () => {
  const { sitesDir, tools } = setup();
  await tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx);
  for (const bad of ["/sites/saunders/../../secret.txt", "/sites/saunders/%2e%2e/%2e%2e/secret.txt", "/sites/saunders/..%5c..%5csecret.txt", "/sites/../data/secret.txt", "/sites/Saunders/", "/sites/saunders/%00x", "/sites/saunders/missing.png"]) {
    assert.equal(siteFile(sitesDir, bad), undefined, bad);
  }
});

test("a site needs index.html, keys are never published, names are plain", async () => {
  const { workspace, tools } = setup();
  fs.mkdirSync(path.join(workspace, "empty"));
  await assert.rejects(tools.site_publish!.run({ name: "empty", folder: "empty" }, ctx), /No index.html/);
  fs.writeFileSync(path.join(workspace, "shop", "server.pem"), "key");
  await assert.rejects(tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx), /never published/);
  assert.throws(() => tools.site_publish!.input.parse({ name: "../x", folder: "shop" }));
});

test("a link inside a published site that leads outside it is not served (audit B-30)", async () => {
  const { sitesDir, tools } = setup();
  await tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "impex-outside-"));
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  fs.symlinkSync(outside, path.join(sitesDir, "saunders", "door"), "junction");
  assert.equal(siteFile(sitesDir, "/sites/saunders/door/secret.txt"), undefined);
  assert.ok(siteFile(sitesDir, "/sites/saunders/"), "the site itself is still served");
});

// E-437 (2026-12-13 security audit): a link inside the published folder was followed and its target went online.
test("E-437: a published folder with a link or a secret file in it is refused", { skip: process.platform === "win32" }, async () => {
  const { dir, workspace, tools } = setup();
  fs.symlinkSync(path.join(dir, "data", "secret.txt"), path.join(workspace, "shop", "notes.txt"));
  await assert.rejects(tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx), /is a link/);
  fs.rmSync(path.join(workspace, "shop", "notes.txt"));
  fs.writeFileSync(path.join(workspace, "shop", "credentials.json"), "{}");
  await assert.rejects(tools.site_publish!.run({ name: "saunders", folder: "shop" }, ctx), /key or .env files/);
});
