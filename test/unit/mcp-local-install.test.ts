import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useInternalBrowser } from "../../src/browser/internal.ts";
import { packageName, preferLocalInstall } from "../../src/mcp/local-install.ts";

function home(pkgs: Record<string, unknown>): string {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tools-"));
  for (const [name, pkg] of Object.entries(pkgs)) {
    const dir = path.join(h, "impex-tools", "node_modules", ...name.split("/"));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
    fs.writeFileSync(path.join(dir, "cli.js"), "");
  }
  return h;
}

test("package names: scope, version and tag are understood; anything else is not a package", () => {
  assert.equal(packageName("@playwright/mcp@latest"), "@playwright/mcp");
  assert.equal(packageName("@playwright/mcp"), "@playwright/mcp");
  assert.equal(packageName("some-server@1.2.3"), "some-server");
  for (const bad of ["./local.js", "../x", "/abs/path", "https://x.test/p.tgz", "a b"]) assert.equal(packageName(bad), undefined, bad);
});

test("an npx server runs from its copy in ~/impex-tools: no registry download, the server's own arguments kept", () => {
  const h = home({ "@playwright/mcp": { bin: { "mcp-server-playwright": "cli.js" } } });
  const cfg = { command: "npx", args: ["-y", "@playwright/mcp@latest", "--browser", "chrome", "--caps", "vision,pdf"], allowedTools: ["browser_navigate"] };
  const out = preferLocalInstall(cfg, { home: h, node: "/usr/bin/node" });
  const cli = path.join(h, "impex-tools", "node_modules", "@playwright", "mcp", "cli.js");
  assert.equal(out.command, "/usr/bin/node");
  assert.deepEqual(out.args, [cli, "--browser", "chrome", "--caps", "vision,pdf"]);
  assert.deepEqual(out.allowedTools, ["browser_navigate"]);
  // The browser server is still pointed at IMPEX's own Chrome afterwards.
  assert.deepEqual(useInternalBrowser(out, "http://127.0.0.1:9333").args, [cli, "--caps", "vision,pdf", "--cdp-endpoint", "http://127.0.0.1:9333"]);
  // Windows spelling of npx too.
  assert.equal(preferLocalInstall({ command: "npx.cmd", args: ["@playwright/mcp"] }, { home: h, node: "node" }).command, "node");
});

test("a scoped package with multiple bins uses its package-named entry point", () => {
  const name = "@example/tool";
  const h = home({ [name]: { bin: { helper: "helper.js", tool: "cli.js" } } });
  const dir = path.join(h, "impex-tools", "node_modules", "@example", "tool");
  fs.writeFileSync(path.join(dir, "helper.js"), "");
  const cfg = { command: "npx", args: ["--yes", name, "--mode", "stdio"] };
  const out = preferLocalInstall(cfg, { home: h, node: process.execPath });
  assert.equal(out.command, process.execPath);
  assert.deepEqual(out.args, [path.join(dir, "cli.js"), "--mode", "stdio"]);
});

test("without a usable local copy the configuration is used exactly as written", () => {
  const empty = home({});
  const cfg = { command: "npx", args: ["-y", "@playwright/mcp@latest"] };
  assert.equal(preferLocalInstall(cfg, { home: empty }), cfg, "nothing installed");
  const h = home({ "two-bins": { bin: { a: "cli.js", b: "cli.js" } }, escapes: { bin: "../../../../etc/passwd" }, "no-bin": {} });
  for (const name of ["two-bins", "escapes", "no-bin"]) {
    const c = { command: "npx", args: ["-y", name] };
    assert.equal(preferLocalInstall(c, { home: h }), c, name);
  }
  const notNpx = { command: "node", args: ["server.js"] };
  assert.equal(preferLocalInstall(notNpx, { home: h }), notNpx);
  const flagFirst = { command: "npx", args: ["--package", "x", "y"] };
  assert.equal(preferLocalInstall(flagFirst, { home: h }), flagFirst, "npx options it does not know are left to npx");
});
