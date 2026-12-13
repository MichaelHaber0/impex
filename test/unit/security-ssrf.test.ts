// E-430 (2026-12-13 security audit): every fetcher whose address the model or a watch chooses must check the address the
// socket connects to and every redirect hop, not only the first literal host name. download_file, read_feed and the
// watch triggers (web, feed, uptime) checked the literal name once, so "metadata.attacker.example" (an A record for
// 169.254.169.254) or a public page that answers 302 to http://127.0.0.1/ reached the private network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { LookupAddress } from "node:dns";
import { fetchPublic, fetchPublicFollowing } from "../../src/tools/builtin/fetch-url.ts";
import { githubTools } from "../../src/tools/builtin/github.ts";
import { worldTools } from "../../src/tools/builtin/world.ts";
import { checkTrigger, type Trigger } from "../../src/scheduler/triggers.ts";

const ctxWith = (fetch: typeof globalThis.fetch) => ({ signal: new AbortController().signal, now: Date.now, fetch });
const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } });

/** A local server that records whether anything reached it. */
async function listener() {
  const seen: string[] = [];
  const server = http.createServer((req, res) => { seen.push(req.url ?? ""); res.end("secret"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { seen, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}
// A resolver that answers every name with the address given (what a hostile DNS record does).
const resolvesTo = (address: string) => ((_host: string, _o: unknown, cb: (e: Error | null, a: LookupAddress[]) => void) => cb(null, [{ address, family: address.includes(":") ? 6 : 4 }])) as never;

test("E-430: a public name that resolves to this computer is refused at connect time", async () => {
  const l = await listener();
  try {
    await assert.rejects(fetchPublic(new URL(`http://rebind.example:${l.port}/`), AbortSignal.timeout(3000), undefined, {}, resolvesTo("127.0.0.1")), /disallowed address/);
    await assert.rejects(fetchPublicFollowing(new URL(`http://rebind.example:${l.port}/`), { fetch: globalThis.fetch, signal: AbortSignal.timeout(3000), resolve: resolvesTo("169.254.169.254") }), /disallowed address/);
    assert.deepEqual(l.seen, [], "nothing reached the local server");
  } finally { await l.close(); }
});

test("E-430: a redirect to a private address is refused at every hop", async () => {
  const calls: string[] = [];
  const stub = (async (input: URL | string, init?: RequestInit) => {
    calls.push(String(input));
    assert.equal(init?.redirect, "manual", "redirects are followed by hand so each hop is checked");
    return calls.length === 1 ? redirectTo("http://169.254.169.254/latest/meta-data/") : new Response("iam-credentials");
  }) as typeof globalThis.fetch;
  await assert.rejects(fetchPublicFollowing(new URL("https://feeds.example/rss"), { fetch: stub, signal: AbortSignal.timeout(3000) }), /not allowed/);
  assert.deepEqual(calls, ["https://feeds.example/rss"]);
});

test("E-430: read_feed refuses a feed that redirects to the local network", async () => {
  const read = worldTools().find((t) => t.name === "read_feed")!;
  const calls: string[] = [];
  const stub = (async (input: URL | string) => { calls.push(String(input)); return redirectTo("http://127.0.0.1:8080/admin"); }) as typeof globalThis.fetch;
  await assert.rejects(read.run({ url: "https://blog.example/feed" }, ctxWith(stub)), /not allowed/);
  assert.equal(calls.length, 1);
});

test("E-430: download_file refuses a redirect to the local network and saves nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dl-"));
  const download = githubTools({ reposDir: path.join(dir, "repos"), downloadsDir: path.join(dir, "downloads") }).find((t) => t.name === "download_file")!;
  const stub = (async () => redirectTo("http://169.254.169.254/latest/meta-data/")) as typeof globalThis.fetch;
  await assert.rejects(download.run({ url: "https://files.example/a.zip" }, ctxWith(stub)), /local or private|not allowed/);
  assert.equal(fs.existsSync(path.join(dir, "downloads")) ? fs.readdirSync(path.join(dir, "downloads")).length : 0, 0);
});

test("E-430: a watched page cannot redirect the watch into the local network", async () => {
  const stub = (async (input: URL | string) => (String(input).startsWith("https://news.example") ? redirectTo("http://10.0.0.1/status") : new Response("internal"))) as typeof globalThis.fetch;
  const trigger = { kind: "web", url: "https://news.example/" } as Trigger;
  await assert.rejects(checkTrigger(trigger, { ready: false } as never, { fetch: stub }), /not allowed/);
});
