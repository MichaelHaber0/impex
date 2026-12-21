// Host allow-list for the window and the local API (E-449, ADR-0284). DNS rebinding: a page on evil.example re-points
// its own name at 127.0.0.1, and the browser then lets that page talk to IMPEX as "evil.example". The token is never
// in that page's reach, but the sign-in page, the OAuth callback and every unauthenticated answer are. A request whose
// Host is a name that is not this machine's or one the owner configured is answered 421 before any route runs.
// Allowed: IP addresses (rebinding needs a name), localhost and *.localhost, this computer's own name (and .local),
// the hosts of IMPEX_PUBLIC_URL, IMPEX_SITES_URL and IMPEX_WEB_PUBLISH_URL, *.trycloudflare.com while IMPEX's own quick
// tunnel is on, and the names in IMPEX_HTTP_HOSTS ("*" turns the check off).
import { isIP } from "node:net";

export interface HostList {
  /** Lower-case host names without a port. */
  names: ReadonlySet<string>;
  any: boolean;
  tunnel: boolean;
}

/** The host part of a Host header or URL host, lower-case, without port or IPv6 brackets. */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(1, h.indexOf("]") > 0 ? h.indexOf("]") : undefined);
  const colon = h.lastIndexOf(":");
  return (colon > 0 && /^\d+$/.test(h.slice(colon + 1)) ? h.slice(0, colon) : h).replace(/\.$/, "");
}

export function allowedHosts(o: { configured: readonly string[]; tunnel: boolean; machine: string }): HostList {
  const names = new Set<string>(["localhost"]);
  let any = false;
  for (const raw of o.configured) {
    const v = raw.trim();
    if (!v) continue;
    if (v === "*") { any = true; continue; }
    let host = v;
    try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) host = new URL(v).host; } catch { continue; }
    names.add(hostName(host));
  }
  const machine = o.machine.trim().toLowerCase();
  if (machine) { names.add(machine); names.add(`${machine}.local`); }
  return { names, any, tunnel: o.tunnel };
}

export function hostAllowed(header: string | undefined, list: HostList): boolean {
  if (list.any) return true;
  if (!header) return false;
  const h = hostName(header);
  if (!h) return false;
  if (isIP(h)) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (list.tunnel && /^[a-z0-9-]+\.trycloudflare\.com$/.test(h)) return true;
  return list.names.has(h);
}
