// Tries IMPEX's own computer (ADR-0469) for real, with IMPEX's own tools: a command, a file each way, an office program on its screen, and a web
// page in its browser. MODEL_HOST_KEY=... node scripts/probe-own-computer.ts --url https://1-2-3-4.sslip.io [--proxy]
// --proxy: all of it through a CONNECT proxy, as on the owner's server. Prints what came back; ends with 1 when something is not right.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: arg } = parseArgs({ options: { url: { type: "string" }, proxy: { type: "boolean" }, out: { type: "string" } } });
const key = process.env.MODEL_HOST_KEY?.trim() ?? "";
if (!arg.url || !key) throw new Error("MODEL_HOST_KEY and --url are needed");
let through = 0;
if (arg.proxy && !process.env.HTTPS_PROXY) {
  // Node reads the proxy at its start, so the work is done by a second one.
  const proxy = http.createServer().on("connect", (req, near, head) => {
    through++;
    const [host, port] = req.url!.split(":"), far = net.connect(Number(port), host, () => { near.write("HTTP/1.1 200 OK\r\n\r\n"); far.write(head); far.pipe(near).pipe(far); });
    far.on("error", () => near.destroy()); near.on("error", () => far.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const { spawn } = await import("node:child_process");
  const code = await new Promise((r) => spawn(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1", NO_PROXY: "", no_proxy: "", HTTPS_PROXY: `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}` } }).on("exit", r));
  console.log(`${through} connections went through the proxy`);
  process.exit(code === 0 && through > 3 ? 0 : 1);
}

const { OwnComputer } = await import("../src/computer/own.ts");
const { computerTools } = await import("../src/computer/tools.ts");
const { browserTools } = await import("../src/workspace/browser-tools.ts");
const { WorkspaceBrowsers } = await import("../src/workspace/browser.ts");
const { WorkspaceStore } = await import("../src/workspace/store.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-computer-")), workspace = path.join(dir, "workspace");
fs.mkdirSync(workspace);
const computer = new OwnComputer({ where: () => ({ url: arg.url!, key }) });
const browsers = new WorkspaceBrowsers({ chrome: "", far: computer });
const tools = [...computerTools({ computer, workspace, canSee: () => true }), ...browserTools({ store: new WorkspaceStore({ root: path.join(dir, "ws") }), tenant: "owner", browsers })];
const pictures: string[] = [];
async function use(name: string, input: Record<string, unknown>, want: RegExp): Promise<string> {
  const tool = tools.find((t) => t.name === name)!, start = Date.now();
  const r = await tool.run(tool.input.parse(input), { signal: AbortSignal.timeout(300_000), now: Date.now, fetch } as never);
  const text = typeof r === "string" ? r : r.text;
  if (typeof r !== "string" && r.images?.[0]) pictures.push(r.images[0].data);
  console.log(`\n== ${name} ${JSON.stringify(input).slice(0, 140)}  ${((Date.now() - start) / 1000).toFixed(1)} s\n${text.slice(0, 700)}`);
  assert.match(text, want);
  return text;
}

try {
  await use("computer_state", { action: "status" }, /Debian Linux/);
  fs.writeFileSync(path.join(workspace, "costs.csv"), "Item,Cost\nRent,1200\nPower,140\n");
  await use("computer_files", { action: "send", file: "costs.csv", path: "~/probe/costs.csv" }, /30 bytes/);
  await use("computer_run", { command: "soffice --headless --convert-to pdf costs.csv >/dev/null 2>&1; pdftotext costs.pdf - | tr '\\n' ' '", cwd: "~/probe", timeout_s: 180 }, /Rent[\s\S]*1200|1200[\s\S]*Rent/);
  await use("computer_files", { action: "bring", path: "~/probe/costs.pdf" }, /Brought/);
  assert.equal(fs.readFileSync(path.join(workspace, "downloads", "costs.pdf")).subarray(0, 4).toString(), "%PDF");
  await use("computer_screen", { action: "open", text: "mousepad" }, /Mousepad/);
  await use("computer_screen", { action: "type", text: "Hello from IMPEX on its own computer" }, /Hello from IMPEX/);
  const page = await use("web_go", { url: "https://example.com/" }, /Example Domain/);
  const link = /\[(e\d+)\] link/.exec(page)?.[1];
  assert.ok(link, "the page has a link to press");
  await use("web_act", { action: "click", ref: link }, /iana\.org/i);
  await use("web_read", { what: "screenshot" }, /Screenshot/);
  await use("computer_screen", { action: "look" }, /Chromium/i);
  await browsers.closeAll();
  await use("computer_run", { command: "pkill mousepad; rm -rf ~/probe; pgrep -c chromium || true" }, /^exit code 0\n0/);
  console.log("\nall of it works");
} finally {
  if (arg.out) { fs.mkdirSync(arg.out, { recursive: true }); pictures.forEach((p, i) => fs.writeFileSync(path.join(arg.out!, `${i + 1}.png`), Buffer.from(p, "base64"))); }
  await browsers.closeAll();
}
process.exit(0);
