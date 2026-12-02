// Egress CONNECT proxy for the isolated IMPEX service (ADR-0083). Port 443 only, never to a private address.
// IMPEX_EGRESS_ALLOW: hosts always allowed (model providers, Telegram, Gmail, ...).
// IMPEX_EGRESS_PUBLIC=1: also any other host whose every address is public, so IMPEX can search and read the web
//   with the PC off (owner's choice, 2026-12-02). IMPEX_EGRESS_DENY: hosts (and their subdomains) always refused,
//   whatever else says: the paid APIs, so the $0 rule holds at the network too.
// CommonJS on purpose: installed alone in /usr/local/libexec, run by `node` without a package.json.
const net = require("node:net");
const dns = require("node:dns").promises;

const list = (s) => new Set((s || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));

/** Loopback, private, link-local, CGNAT, benchmark, multicast, reserved, and IPv6 forms of them. */
function privateIp(ip) {
  const a = String(ip).toLowerCase();
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 0 || x === 10 || x === 127 || x >= 224 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31)
      || (x === 192 && (y === 168 || y === 0)) || (x === 100 && y >= 64 && y <= 127) || (x === 198 && (y === 18 || y === 19));
  }
  if (a.includes(":")) return !/^[23][0-9a-f]{3}:/.test(a) || a.startsWith("2001:db8:") || a.startsWith("2002:") || a.startsWith("64:ff9b:");
  return true; // not an address: refuse
}

const within = (host, set) => [...set].some((d) => host === d || host.endsWith(`.${d}`));

/**
 * What to do with `CONNECT host:port`: { address } to connect to, or { deny } with the reason.
 * Every address the name resolves to must be public, and the socket goes to an address checked here, so a second
 * resolution cannot point it inward.
 */
async function decide(host, port, policy, lookup = (h) => dns.lookup(h, { all: true })) {
  host = String(host).toLowerCase().replace(/\.+$/, "");
  if (port !== 443) return { deny: `${host}:${port}` };
  // Names only: a bare address would step around the refused-names list.
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes(".") || /^[\d.]+$/.test(host)) return { deny: `${host}: not a public name` };
  if (within(host, policy.deny)) return { deny: `${host}: refused (paid or blocked service)` };
  if (!policy.allow.has(host) && !policy.publicWeb) return { deny: `${host}:${port}` };
  let addrs;
  try { addrs = await lookup(host); } catch { return { fail: `${host}: does not resolve` }; }
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) return { deny: `${host} resolves private` };
  return { address: addrs[0].address };
}

function policyFrom(env) {
  return { allow: list(env.IMPEX_EGRESS_ALLOW), deny: list(env.IMPEX_EGRESS_DENY), publicWeb: env.IMPEX_EGRESS_PUBLIC === "1" };
}

function serve(policy, log) {
  return net.createServer((client) => {
    client.on("error", () => client.destroy());
    client.setTimeout(30000);
    let buf = Buffer.alloc(0);
    const onData = async (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) { if (buf.length > 8192) client.destroy(); return; }
      client.removeListener("data", onData); client.pause();
      const first = buf.subarray(0, buf.indexOf("\r\n")).toString("latin1");
      const rest = buf.subarray(end + 4);
      const deny = (why) => { log("deny", why); client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); };
      const m = /^CONNECT ([A-Za-z0-9.-]+):(\d+) HTTP\/1\.[01]$/.exec(first);
      if (!m) return deny("not-connect");
      const host = m[1].toLowerCase();
      const d = await decide(host, Number(m[2]), policy);
      if (d.deny) return deny(d.deny);
      if (d.fail) { log("fail", d.fail); client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return; }
      const up = net.connect({ host: d.address, port: 443 });
      up.setTimeout(30000);
      up.on("error", () => { if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); });
      up.on("connect", () => {
        up.setTimeout(0); client.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length) up.write(rest);
        client.pipe(up); up.pipe(client); client.resume();
        log("allow", host);
      });
      up.on("close", () => client.destroy()); client.on("close", () => up.destroy());
    };
    client.on("data", onData);
  });
}

module.exports = { decide, policyFrom, privateIp, serve };

if (require.main === module) {
  const log = (...a) => console.log(new Date().toISOString(), ...a);
  const policy = policyFrom(process.env);
  serve(policy, log).listen({ fd: 3 }, () => log("egress proxy ready", policy.allow.size, "hosts", policy.publicWeb ? "+ public web" : "", policy.deny.size, "refused"));
}
