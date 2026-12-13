// The workspace browser's only way out (ADR-0093): an HTTP/HTTPS proxy on 127.0.0.1 that Chrome is forced through
// (loopback included). It resolves every host itself and connects to the address it checked, so a page cannot reach
// the machine's own services, the local network or cloud metadata addresses (SSRF), not even by DNS rebinding or a
// WebSocket. With an upstream proxy (the server's egress allowlist, ADR-0083) public traffic is chained through it.
import dns from "node:dns";
import http from "node:http";
import net from "node:net";

export interface EgressPolicy {
  /** Loopback and private addresses are reachable (tests and a workspace's own local preview only). */
  allowLocal?: boolean;
  /** Local addresses are reachable only on these ports (a workspace's own preview server), everything else local stays blocked. */
  localPorts?: number[];
  /** When set, only these hosts (and their subdomains) are reachable. */
  allowHosts?: string[];
  /** Ports allowed for public hosts. */
  ports?: number[];
}

/** The eight 16-bit groups of an IPv6 address (with "::" and a trailing dotted IPv4 expanded), or undefined if malformed. */
function ipv6Groups(s: string): number[] | undefined {
  let text = s.replace(/%.*$/, "");
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    if ([a, b, c, d].some((n) => n > 255)) return undefined;
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const side = (x: string) => (x === "" ? [] : x.split(":"));
  const head = side(halves[0]!);
  const tail = halves.length === 2 ? side(halves[1]!) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const all = [...head, ...Array<string>(Math.max(fill, 0)).fill("0"), ...tail];
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return undefined;
  return all.map((g) => parseInt(g, 16));
}

const v4 = (ip: string) => ip.split(".").map(Number);
/** Addresses a page must never reach: loopback, private, carrier NAT, link-local (cloud metadata), multicast, reserved. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = v4(ip) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    // An IPv4 address inside IPv6 is judged as that IPv4 address, in every spelling (E-400): "::ffff:127.0.0.1" and the
    // hex form Node and DNS return, "::ffff:7f00:1", and the older "::7f00:1" and "::ffff:0:7f00:1" forms.
    const groups = ipv6Groups(s);
    if (groups) {
      const zeros = (from: number, to: number) => groups.slice(from, to).every((g) => g === 0);
      const embedded = zeros(0, 5) && groups[5] === 0xffff ? 6 : zeros(0, 4) && groups[4] === 0xffff && groups[5] === 0 ? 6 : zeros(0, 6) && (groups[6]! !== 0 || groups[7]! > 1) ? 6 : -1;
      if (embedded > 0) return isPrivateAddress(`${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`);
    }
    return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s) || s.startsWith("64:ff9b:") || s.startsWith("2001:db8");
  }
  return true;
}

export interface EgressProxy {
  readonly port: number;
  readonly url: string;
  /** Hosts refused since start, newest last (for honest status messages). */
  readonly refused: Array<{ host: string; port: number; why: string; at: number }>;
  close(): Promise<void>;
}

type Lookup = (host: string) => Promise<string[]>;
const defaultLookup: Lookup = async (host) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export async function startEgressProxy(policy: EgressPolicy = {}, o: { upstream?: string; lookup?: Lookup } = {}): Promise<EgressProxy> {
  const lookup = o.lookup ?? defaultLookup;
  const ports = policy.ports ?? [80, 443, 8080, 8443];
  const refused: EgressProxy["refused"] = [];
  const upstream = o.upstream ? new URL(o.upstream) : undefined;

  /**
   * The address to connect to, or why not. With an upstream proxy, a name this computer cannot resolve (the server's
   * loopback-only network) goes to the upstream by name: that proxy resolves it and refuses private addresses itself.
   */
  async function check(host: string, port: number): Promise<{ ip: string } | { upstreamByName: true } | { why: string }> {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (policy.allowHosts && !policy.allowHosts.some((a) => h === a || h.endsWith(`.${a}`))) return { why: "not on this workspace's host list" };
    let ips: string[];
    try { ips = net.isIP(h) ? [h] : await lookup(h); } catch {
      if (upstream && !net.isIP(h) && h.includes(".") && ports.includes(port)) return { upstreamByName: true };
      return { why: "the name does not resolve" };
    }
    if (!ips.length) return { why: "the name does not resolve" };
    const local = ips.some(isPrivateAddress);
    const localOk = policy.allowLocal || (policy.localPorts?.includes(port) && ips.every((ip) => ip === "127.0.0.1" || ip === "::1"));
    if (local && !localOk) return { why: "it is a local, private or metadata address" };
    if (!local && !ports.includes(port)) return { why: `port ${port} is not allowed` };
    return { ip: ips.find((ip) => localOk || !isPrivateAddress(ip))! };
  }
  const refuse = (host: string, port: number, why: string) => {
    refused.push({ host: host.replace(/^\[|\]$/g, "").toLowerCase(), port, why, at: Date.now() });
    if (refused.length > 200) refused.shift();
  };

  const server = http.createServer(async (req, res) => {
    let target: URL;
    try { target = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    if (target.protocol !== "http:") { res.writeHead(400).end(); return; }
    const port = Number(target.port) || 80;
    const c = await check(target.hostname, port);
    if ("why" in c) { refuse(target.hostname, port, c.why); res.writeHead(403, { "content-type": "text/plain" }).end(`Blocked by IMPEX: ${target.hostname} (${c.why}).`); return; }
    const viaUpstream = upstream && ("upstreamByName" in c || !isPrivateAddress(c.ip));
    const out = http.request({
      host: viaUpstream ? upstream!.hostname : (c as { ip: string }).ip, port: viaUpstream ? Number(upstream!.port) || 80 : port,
      method: req.method, path: viaUpstream ? target.href : `${target.pathname}${target.search}`,
      headers: { ...req.headers, host: target.host }, timeout: 30_000,
    }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    out.on("error", () => { if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); });
    out.on("timeout", () => out.destroy());
    req.pipe(out);
  });

  server.on("connect", async (req, client: net.Socket, head) => {
    client.on("error", () => {});
    const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(req.url ?? "");
    if (!m) { client.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
    const host = m[1]!, port = Number(m[2]);
    const c = await check(host, port);
    if ("why" in c) { refuse(host, port, c.why); client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\nBlocked by IMPEX: ${host} (${c.why}).`); return; }
    const viaUpstream = upstream && ("upstreamByName" in c || !isPrivateAddress(c.ip));
    const remote = net.connect(viaUpstream ? Number(upstream!.port) || 80 : port, viaUpstream ? upstream!.hostname : (c as { ip: string }).ip);
    remote.setTimeout(120_000, () => remote.destroy());
    remote.on("error", () => client.destroy());
    remote.once("connect", () => {
      if (viaUpstream) {
        remote.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
        remote.once("data", (d) => {
          if (!/^HTTP\/1\.[01] 200/.test(d.toString("latin1"))) { refuse(host, port, "the server's egress allowlist refused it"); client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); remote.destroy(); return; }
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) remote.write(head);
          remote.pipe(client); client.pipe(remote);
        });
      } else {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) remote.write(head);
        remote.pipe(client); client.pipe(remote);
      }
    });
    client.on("close", () => remote.destroy());
  });

  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port, url: `http://127.0.0.1:${port}`, refused,
    close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
