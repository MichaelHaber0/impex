// E-1306: the public line's process ends by itself when it is asked to stop. While it does not, everybody who texts waits.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const skip = process.platform === "win32" && "Windows has no SIGTERM";
const freePort = () => new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => r(port)); }); });

/** Starts the real entry point, does `first`, asks it to stop, and says how it ended. */
async function stopped(first: (port: number) => Promise<() => void>, preload = "") {
  const dir = mkdtempSync(join(tmpdir(), "impex-stop-")), port = await freePort();
  const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, join(import.meta.dirname, "../../src/public/index.ts")], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, IMPEX_PUBLIC_PORT: String(port), IMPEX_PUBLIC_DB: join(dir, "accounts.sqlite"), IMPEX_PUBLIC_ORIGIN: "https://public.example", IMPEX_PUBLIC_ACCOUNT_KEY: randomBytes(32).toString("hex") },
  });
  let out = "", undo = () => {};
  const gone = new Promise<string>((r) => child.once("exit", (code, signal) => r(signal ?? String(code))));
  try {
    await new Promise<void>((r, no) => { for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; if (out.includes("listening on loopback")) r(); }); void gone.then(() => no(new Error(out))); });
    undo = await first(port);
    child.kill("SIGTERM");
    return await Promise.race([gone, new Promise<string>((r) => { setTimeout(() => r("still running after 5 s"), 5_000).unref(); })]);
  } finally { undo(); child.kill("SIGKILL"); await gone; rmSync(dir, { recursive: true, force: true }); }
}

test("a connection that was opened ahead and never used does not keep it running", { skip }, async () => {
  assert.equal(await stopped(async (port) => {
    const socket = connect(port, "127.0.0.1").on("error", () => {});
    await new Promise<void>((r) => socket.once("connect", () => r()));
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status > 0, true); // it has seen the connection before this one
    return () => socket.destroy();
  }), "0");
});

test("a request of its own that nobody answers does not keep it running", { skip }, async () => {
  assert.equal(await stopped(async () => () => {}, "setInterval(()=>{},1e6)"), "0");
});
