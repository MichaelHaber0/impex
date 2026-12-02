// Allowlist CONNECT proxy for the isolated IMPEX service (ADR-0083). Port 443 to named hosts only.
const net = require("node:net");
const dns = require("node:dns").promises;
const ALLOW = new Set((process.env.IMPEX_EGRESS_ALLOW || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
const privateIp = (ip) => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|fe80:|fc|fd)/i.test(ip);
const log = (...a) => console.log(new Date().toISOString(), ...a);
const server = net.createServer((client) => {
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
    const m = /^CONNECT ([A-Za-z0-9.-]+):(\d+) HTTP\/1\.[01]$/.exec(first);
    const deny = (why) => { log("deny", why); client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); };
    if (!m) return deny("not-connect");
    const host = m[1].toLowerCase(); const port = Number(m[2]);
    if (port !== 443 || !ALLOW.has(host)) return deny(`${host}:${port}`);
    let addrs;
    try { addrs = await dns.lookup(host, { all: true }); } catch { client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return; }
    const ok = addrs.filter((a) => !privateIp(a.address));
    if (!ok.length) return deny(`${host} resolves private`);
    const up = net.connect({ host: ok[0].address, port: 443 });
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
server.listen({ fd: 3 }, () => log("egress proxy ready", [...ALLOW].length, "hosts"));
