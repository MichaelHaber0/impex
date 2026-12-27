// The server's egress proxy (ADR-0083, public web reads 2026-12-02) and fetch_url going through it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { egressProxy, fetchPublic } from "../../src/tools/builtin/fetch-url.ts";

// Installed alone in /usr/local/libexec as CommonJS: load it the same way, from a folder without package.json.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-egress-"));
fs.copyFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex-egress-proxy.js"), path.join(dir, "impex-egress-proxy.js"));
const proxy = createRequire(path.join(dir, "x.js"))("./impex-egress-proxy.js") as {
  decide(host: string, port: number, policy: unknown, lookup: (h: string) => Promise<{ address: string }[]>): Promise<{ address?: string; deny?: string; fail?: string }>;
  policyFrom(env: Record<string, string>): unknown;
  privateIp(ip: string): boolean;
};

const resolves = (table: Record<string, string[]>) => async (h: string) => {
  const a = table[h];
  if (!a) throw new Error("ENOTFOUND");
  return a.map((address) => ({ address }));
};
const dnsTable = resolves({
  "api.groq.com": ["104.18.1.1"], "example.com": ["93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"],
  "inside.example": ["10.0.0.5"], "mixed.example": ["93.184.215.14", "127.0.0.1"], "mapped.example": ["::ffff:192.168.1.1"],
  "api.twilio.com": ["3.3.3.3"],
});

test("allowlist only (as before): named hosts pass, everything else is refused", async () => {
  const policy = proxy.policyFrom({ IMPEX_EGRESS_ALLOW: "api.groq.com" });
  assert.deepEqual(await proxy.decide("api.groq.com", 443, policy, dnsTable), { address: "104.18.1.1" });
  assert.match((await proxy.decide("example.com", 443, policy, dnsTable)).deny!, /example\.com:443/);
});

test("public web reads: any public host on 443; private, mixed, mapped, odd names, other ports and paid APIs refused", async () => {
  const policy = proxy.policyFrom({ IMPEX_EGRESS_ALLOW: "api.groq.com", IMPEX_EGRESS_PUBLIC: "1", IMPEX_EGRESS_DENY: "twilio.com,api.anthropic.com" });
  assert.deepEqual(await proxy.decide("Example.COM.", 443, policy, dnsTable), { address: "93.184.215.14" });
  assert.deepEqual(await proxy.decide("api.groq.com", 443, policy, dnsTable), { address: "104.18.1.1" });
  for (const host of ["inside.example", "mixed.example", "mapped.example"]) assert.match((await proxy.decide(host, 443, policy, dnsTable)).deny!, /resolves private/, host);
  assert.match((await proxy.decide("example.com", 80, policy, dnsTable)).deny!, /:80/);
  assert.match((await proxy.decide("api.twilio.com", 443, policy, dnsTable)).deny!, /paid or blocked/, "a subdomain of a refused host");
  assert.match((await proxy.decide("api.anthropic.com", 443, policy, dnsTable)).deny!, /paid or blocked/, "refused before any lookup");
  for (const host of ["localhost", "8.8.8.8", "a_b.com"]) assert.ok((await proxy.decide(host, 443, policy, dnsTable)).deny, host);
  assert.ok((await proxy.decide("nowhere.example", 443, policy, dnsTable)).fail);
});

test("private addresses: IPv4 ranges and IPv6 forms", () => {
  for (const ip of ["10.1.2.3", "127.0.0.1", "0.0.0.0", "169.254.169.254", "172.16.0.1", "192.168.0.1", "100.64.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "2001:db8::1", "64:ff9b::a00:1", "not-an-ip"]) {
    assert.equal(proxy.privateIp(ip), true, ip);
  }
  for (const ip of ["93.184.215.14", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(proxy.privateIp(ip), false, ip);
});

test("fetch_url uses the egress proxy when the process runs behind one, and only for https", async () => {
  assert.equal(egressProxy({ HTTPS_PROXY: "http://127.0.0.1:3128" }), undefined, "only with NODE_USE_ENV_PROXY=1, as the server sets");
  let saw = "";
  const fake = net.createServer((c) => c.once("data", (d) => { saw = d.toString().split("\r\n")[0]!; c.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }));
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const env = { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: `http://127.0.0.1:${(fake.address() as net.AddressInfo).port}` };
  try {
    await assert.rejects(fetchPublic(new URL("https://example.com/page"), AbortSignal.timeout(5000), undefined, env), /403|tunnel/i);
    assert.equal(saw, "CONNECT example.com:443 HTTP/1.1", "the proxy, not this process, resolves and checks the name");
    await assert.rejects(fetchPublic(new URL("http://example.com/page"), AbortSignal.timeout(5000), undefined, env), /Only https pages.*https:\/\/example\.com\/page/);
    await assert.rejects(fetchPublic(new URL("https://127.0.0.1/"), AbortSignal.timeout(5000), undefined, env), /allowed destination/, "private hosts are refused before the proxy");
  } finally {
    fake.close();
  }
});

test("E-2039: a proxy that refuses a page and then breaks the connection costs that page, not the whole program", async () => {
  // Node left the connection open with nobody listening: its end was an error that ended the process, and until then it was one more open connection.
  for (const breaks of [false, true]) {
    let there: net.Socket | undefined;
    const closed = Promise.withResolvers<string>();
    const fake = net.createServer((c) => {
      there = c.on("error", () => {}).on("close", () => closed.resolve("closed"));
      c.once("data", () => { c.write("HTTP/1.1 403 Forbidden\r\n\r\n"); if (breaks) setTimeout(() => c.resetAndDestroy(), 30); });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    const env = { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: `http://127.0.0.1:${(fake.address() as net.AddressInfo).port}` };
    try {
      await assert.rejects(fetchPublic(new URL("https://example.com/page"), AbortSignal.timeout(5000), undefined, env), /403/);
      assert.equal(await Promise.race([closed.promise, new Promise((r) => setTimeout(r, 3000, "still open"))]), "closed");
      await new Promise((r) => setTimeout(r, 60)); // an error nobody hears comes a moment later
    } finally {
      there?.destroy();
      fake.close();
    }
  }
});

test("the workspace browser's proxy hands a name it cannot resolve to the upstream proxy, which decides", async () => {
  const { startEgressProxy } = await import("../../src/workspace/egress.ts");
  let saw = "";
  const upstream = net.createServer((c) => c.once("data", (d) => { saw = d.toString().split("\r\n")[0]!; c.write("HTTP/1.1 200 Connection Established\r\n\r\n"); c.end(); }));
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const noDns = async () => { throw new Error("EAI_AGAIN"); };
  const p = await startEgressProxy({}, { upstream: `http://127.0.0.1:${(upstream.address() as net.AddressInfo).port}`, lookup: noDns });
  const alone = await startEgressProxy({}, { lookup: noDns });
  const connect = (port: number, target: string) => new Promise<string>((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    s.once("data", (d) => { resolve(d.toString().split("\r\n")[0]!); s.destroy(); });
  });
  try {
    assert.match(await connect(p.port, "example.com:443"), / 200 /);
    assert.equal(saw, "CONNECT example.com:443 HTTP/1.1");
    assert.match(await connect(p.port, "example.com:22"), / 403 /, "its own port rules still hold");
    assert.match(await connect(alone.port, "example.com:443"), / 403 /, "without an upstream an unresolvable name is refused as before");
  } finally {
    await p.close(); await alone.close(); upstream.close();
  }
});

test("the fence's own proxy unit lets fenced processes reach package registries only", async () => {
  const unit = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex-egress-fence.service"), "utf8");
  const env: Record<string, string> = {};
  for (const m of unit.matchAll(/^Environment=(\w+)=(.*)$/gm)) env[m[1]!] = m[2]!;
  const policy = proxy.policyFrom(env);
  const lookup = async () => [{ address: "93.184.215.14" }];
  for (const host of ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org"]) assert.ok((await proxy.decide(host, 443, policy, lookup)).address, host);
  for (const host of ["ntfy.sh", "api.telegram.org", "example.com", "api.groq.com", "api.anthropic.com"]) assert.ok((await proxy.decide(host, 443, policy, lookup)).deny, host);
  // The relay serves both proxies; the fence's runs on 3129 for its own socket.
  const relay = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex-egress-fence-relay.service"), "utf8");
  assert.match(relay, /IMPEX_RELAY_PORT=3129 IMPEX_RELAY_SOCKET=\/run\/impex-egress-fence\.sock/);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex.service.d", "97-fence-egress.conf"), "utf8"), /IMPEX_FENCE_PROXY=http:\/\/127\.0\.0\.1:3129/);
});

test("the server's own way out reaches Claude, whose spending has its own stop (ADR-0401); every other paid service stays refused by name", async () => {
  const unit = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex-egress.service"), "utf8");
  const env: Record<string, string> = {};
  for (const m of unit.matchAll(/^Environment=(\w+)=(.*)$/gm)) env[m[1]!] = m[2]!;
  const lookup = async () => [{ address: "93.184.215.14" }];
  for (const policy of [proxy.policyFrom(env), proxy.policyFrom({ ...env, IMPEX_EGRESS_PUBLIC: "0" })]) assert.ok((await proxy.decide("api.anthropic.com", 443, policy, lookup)).address, "named, so it also holds with the open web switched off");
  for (const host of ["api.openai.com", "api.twilio.com", "api.elevenlabs.io", "api.stripe.com", "api.paypal.com", "api-m.paypal.com", "api.x.ai", "api.deepseek.com", "api.together.xyz", "api.fireworks.ai"]) assert.match((await proxy.decide(host, 443, proxy.policyFrom(env), lookup)).deny ?? "allowed", /paid or blocked/, host);
});
