// Where the desktop window finds IMPEX and how it signs in (E-1718). It read both once, as it opened: after a change in .env it said for
// good that IMPEX did not start, on the old port, or showed a sign-in form although the new code stood in .env. Real module, real files,
// real little servers in place of IMPEX. With the real window: scripts/window-check.ts.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { LOADED_FROM_FILES, loadEnvFile } from "../../src/config/env-file.ts";
import { windowEnv } from "../../src/desktop/launch.ts";

interface Address {
  base(): string; owns(url: string): boolean; healthy(): Promise<boolean>; page(wake?: boolean): string; signedOut(): Promise<boolean>;
  ask(route: string, o?: { method?: string; body?: string; ms?: number }): Promise<Response>;
}
interface Module {
  createSettings(file: string, environment?: Record<string, string | undefined>): (name: string) => string;
  createAddress(o: { setting: (name: string) => string }): Address;
}
const load = createRequire(import.meta.url);
const { createSettings, createAddress } = load("../../src/desktop/electron/address.cjs") as Module;

const envFile = (text: string | Buffer = "") => { const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-address-")), ".env"); fs.writeFileSync(file, text); return file; };

/** Something in place of IMPEX: it answers /health, and the rest only to `code`. */
async function impex(t: TestContext, code: string) {
  const asked: string[] = [];
  const now = { code };
  const server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    res.statusCode = req.url === "/health" || req.headers.authorization === `Bearer ${now.code}` ? 200 : 401;
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const stop = () => { server.close(); server.closeAllConnections(); };
  t.after(stop);
  return { port: (server.address() as net.AddressInfo).port, asked, now, stop };
}

test("the window reads IMPEX's settings as IMPEX does: what it was started with first, then .env as it is now", () => {
  const file = envFile('IMPEX_API_PORT=7800 # mine\nIMPEX_API_TOKEN="a b"\n');
  const setting = createSettings(file, { IMPEX_DATA_DIR: "C:\\data " });
  assert.deepEqual([setting("IMPEX_API_PORT"), setting("IMPEX_API_TOKEN"), setting("IMPEX_DATA_DIR"), setting("IMPEX_NOTHING")], ["7800", "a b", "C:\\data", ""]);
  fs.writeFileSync(file, Buffer.from("\ufeffIMPEX_API_PORT=7801\r\nIMPEX_DATA_DIR=other\r\n", "utf16le"));
  assert.deepEqual([setting("IMPEX_API_PORT"), setting("IMPEX_API_TOKEN"), setting("IMPEX_DATA_DIR")], ["7801", "", "C:\\data"], "changed since, and saved as Windows' editors do");
  fs.writeFileSync(file, Buffer.from("\ufeffIMPEX_API_PORT=7802\n", "utf16le").swap16());
  assert.equal(setting("IMPEX_API_PORT"), "7802");
  fs.writeFileSync(file, "\ufeffIMPEX_API_PORT=7803\n");
  assert.equal(setting("IMPEX_API_PORT"), "7803");
  fs.rmSync(file);
  assert.equal(setting("IMPEX_API_PORT"), "", "no .env any more");
  fs.writeFileSync(file, "IMPEX_API_PORT=7804\n");
  assert.equal(setting("IMPEX_API_PORT"), "7804");
  fs.rmSync(file);
  fs.mkdirSync(file); // it is there and cannot be read, as while an editor saves it
  assert.equal(setting("IMPEX_API_PORT"), "7804", "what it said before");
});

test("E-1744: the window reads every setting as IMPEX does, without the parser of the older Node inside Electron", () => {
  // Node 20.18, in Electron 33, takes a line without "=" for the beginning of the next name, and ends the whole program at a quoted value
  // in a last line without a line end. `npm run check:window` has such a file; here that parser is one that breaks.
  const util = load("node:util") as { parseEnv(text: string): Record<string, string> };
  const own = util.parseEnv, place = load.resolve("../../src/desktop/electron/address.cjs"), kept = load.cache[place];
  util.parseEnv = () => { throw new Error("the window is gone"); };
  delete load.cache[place];
  const older = load(place) as Module;
  util.parseEnv = own;
  load.cache[place] = kept;
  const names = ["IMPEX_API_PORT", "IMPEX_API_TOKEN", "IMPEX_DATA_DIR"];
  for (const text of [
    "a note to myself\nIMPEX_API_PORT=7711\nIMPEX_API_TOKEN=abc\n",
    "# mine\r\nremember to change this\r\nIMPEX_API_PORT=7711\r\nIMPEX_API_TOKEN='a b'\r\n",
    "\tIMPEX_API_PORT = 7711\n\t\tIMPEX_API_TOKEN =  abc \n",
    'NOTE="first line\nIMPEX_API_PORT=1\nlast line"\nIMPEX_API_PORT=7711 # the port\nIMPEX_API_TOKEN="a#b" # mine\n',
    "NOTE=\"never closed\nIMPEX_API_PORT=7711\nIMPEX_API_TOKEN=abc\n",
    "export IMPEX_API_PORT=1\nexport IMPEX_API_PORT=7711\nwords\nIMPEX_API_TOKEN=\nIMPEX_DATA_DIR=`C:\\it's here`",
  ]) {
    const file = envFile(text), setting = older.createSettings(file, {}), impex: Record<string, string | undefined> = {};
    loadEnvFile(file, impex);
    assert.equal(impex.IMPEX_API_PORT, "7711");
    assert.deepEqual(names.map(setting), names.map((n) => impex[n] ?? ""), JSON.stringify(text));
  }
});

test("E-1718: IMPEX is found at the port .env names now, once it is there; until then where it was", async (t) => {
  const [before, after] = [await impex(t, "one"), await impex(t, "one")];
  const file = envFile(`IMPEX_API_PORT=${before.port}\nIMPEX_API_TOKEN=one\n`);
  const address = createAddress({ setting: createSettings(file, {}) });
  assert.equal(await address.healthy(), true);
  assert.equal(address.base(), `http://127.0.0.1:${before.port}`);
  fs.writeFileSync(file, `IMPEX_API_PORT=${after.port}\nIMPEX_API_TOKEN=one\n`);
  assert.equal(await address.healthy(), true);
  assert.equal(address.base(), `http://127.0.0.1:${before.port}`, "the running IMPEX has not read it yet: the page that is open goes on");
  before.stop();
  assert.equal(await address.healthy(), true);
  assert.equal(address.base(), `http://127.0.0.1:${after.port}`);
  assert.equal(address.page(true), `http://127.0.0.1:${after.port}/#token=one&wake=1`);
  after.stop();
  assert.equal(await address.healthy(), false);
  assert.equal(createAddress({ setting: () => "" }).base(), "http://127.0.0.1:7700", "no port named: the one IMPEX takes by itself");
});

test("E-1718: a page is signed in with the code of now; it is opened again only once IMPEX takes the new one", async (t) => {
  const it = await impex(t, "one");
  const file = envFile(`IMPEX_API_PORT=${it.port}\nIMPEX_API_TOKEN=one\n`);
  const address = createAddress({ setting: createSettings(file, {}) });
  assert.match(address.page(), /#token=one$/);
  assert.equal(await address.signedOut(), false);
  assert.deepEqual(it.asked, [], "nothing changed: nothing is asked");
  fs.writeFileSync(file, `IMPEX_API_PORT=${it.port}\nIMPEX_API_TOKEN=two & more\n`);
  assert.equal(await address.signedOut(), false, "IMPEX has not been started again since: the page still works");
  assert.equal((await address.ask("/v1/restart", { method: "POST", body: "{}" })).status, 200, "and the tray can ask for that restart, with the code IMPEX still has");
  it.now.code = "two & more";
  assert.equal(await address.signedOut(), true);
  assert.match(address.page(), /#token=two%20%26%20more$/);
  assert.equal(await address.signedOut(), false);
  fs.writeFileSync(file, `IMPEX_API_PORT=${it.port}\n`);
  assert.equal(await address.signedOut(), false, "the line is gone: IMPEX makes a new code when it starts");
  it.now.code = "three";
  assert.equal((await address.ask("/v1/restart", { method: "POST" })).status, 401);
});

test("E-1725: a question to an IMPEX that hangs ends after a while instead of never", async (t) => {
  const hangs = net.createServer(() => {});
  await new Promise<void>((r) => hangs.listen(0, "127.0.0.1", () => r()));
  t.after(() => hangs.close());
  const address = createAddress({ setting: (name) => (name === "IMPEX_API_PORT" ? String((hangs.address() as net.AddressInfo).port) : "x") });
  await assert.rejects(address.ask("/v1/restart", { method: "POST", ms: 200 }), /time/i);
});

test("E-1740: a link that only begins like IMPEX's address is not one of its pages: that window gets the microphone and the clipboard", () => {
  let port = "7700";
  const address = createAddress({ setting: (name) => (name === "IMPEX_API_PORT" ? port : "") });
  for (const own of ["http://127.0.0.1:7700", "http://127.0.0.1:7700/", "http://127.0.0.1:7700/?open=browser#token=x"]) assert.equal(address.owns(own), true, own);
  // Before the "@" stands a user name and a password: the page comes from the host behind it. Tried in the real window.
  for (const other of ["http://127.0.0.1:7700@evil.example/", "http://127.0.0.1:7700.evil.example/", "http://127.0.0.1:77001/", "https://127.0.0.1:7700/", "data:text/html,x", "", "nonsense"]) assert.equal(address.owns(other), false, other);
  port = "80"; // left out of an address, so it has to be left out on both sides
  assert.equal(createAddress({ setting: () => port }).owns("http://127.0.0.1/"), true);
  port = "77001";
  assert.equal(createAddress({ setting: () => port }).base(), "http://127.0.0.1:7700", "no port at all: IMPEX refuses to start with it and says so");
});

test("E-1728: the window that IMPEX opens does not get the settings IMPEX read from .env: it would start IMPEX with the old ones for good", () => {
  const [had, electron] = [process.env.IMPEX_API_PORT, process.env.ELECTRON_RUN_AS_NODE];
  try {
    process.env.IMPEX_API_PORT = "7805";
    process.env.ELECTRON_RUN_AS_NODE = "1";
    assert.equal(windowEnv().IMPEX_API_PORT, "7805", "given from outside: IMPEX will get it too");
    assert.equal(windowEnv().ELECTRON_RUN_AS_NODE, undefined, "it starts as an app, not as node");
    LOADED_FROM_FILES.add("IMPEX_API_PORT");
    assert.equal(windowEnv().IMPEX_API_PORT, undefined);
    assert.equal(Object.entries(windowEnv()).find(([name]) => name.toUpperCase() === "PATH")?.[1], process.env.PATH); // Windows writes it "Path"
  } finally {
    LOADED_FROM_FILES.delete("IMPEX_API_PORT");
    if (had === undefined) delete process.env.IMPEX_API_PORT; else process.env.IMPEX_API_PORT = had;
    if (electron === undefined) delete process.env.ELECTRON_RUN_AS_NODE; else process.env.ELECTRON_RUN_AS_NODE = electron;
  }
});
