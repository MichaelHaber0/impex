// A local preview server for a site folder (ADR-0246): static files on 127.0.0.1 only, GET and HEAD only, nothing outside
// the folder (no "..", no symlink out, no dot files), the host's own `_headers` applied so the preview answers exactly
// as the real host will (a content security policy that blocks an inline style shows up as a console error in the check).
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".mp4": "video/mp4", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".pdf": "application/pdf", ".webmanifest": "application/manifest+json", ".map": "application/json",
};

export interface Preview {
  readonly port: number;
  readonly url: string;
  readonly root: string;
  /** Requests answered since start: path and status, newest last (a bounded log for the report). */
  readonly log: Array<{ path: string; status: number }>;
  close(): Promise<void>;
}

/** The headers of the `/*` block of a Cloudflare/Netlify-style `_headers` file. */
export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let on = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) { on = line.trim() === "/*"; continue; }
    if (!on) continue;
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase(), value = line.slice(i + 1).trim();
    // Only a valid header name and a Latin-1 value: anything else would make Node throw when the response is written.
    if (/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(name) && /^[\x20-\x7e\x80-\xff]*$/.test(value)) out[name] = value;
  }
  return out;
}

export interface PreviewOptions { port?: number; /** Answer unknown paths with index.html (a single-page app). */ spa?: boolean; maxLog?: number }

export function startPreview(rootDir: string, o: PreviewOptions = {}): Promise<Preview> {
  const root = fs.realpathSync(path.resolve(rootDir));
  const log: Preview["log"] = [];
  let headers: Record<string, string> = {};
  try { headers = parseHeaders(fs.readFileSync(path.join(root, "_headers"), "utf8")); } catch { /* no headers file */ }

  const resolve = (urlPath: string): string | undefined => {
    let rel: string;
    try { rel = decodeURIComponent(urlPath.split("?")[0]!.split("#")[0]!); } catch { return undefined; }
    if (rel.includes("\0") || rel.split(/[\\/]/).some((seg) => seg.startsWith(".") && seg !== "")) return undefined;
    const tries = rel.endsWith("/") ? [rel + "index.html"] : [rel, rel + ".html", rel + "/index.html"];
    for (const t of tries) {
      const full = path.resolve(root, "." + path.posix.normalize("/" + t));
      if (full !== root && !full.startsWith(root + path.sep)) return undefined;
      try {
        const real = fs.realpathSync(full);
        if (real !== root && !real.startsWith(root + path.sep)) return undefined; // a symlink out
        if (fs.statSync(real).isFile()) return real;
      } catch { /* try the next form */ }
    }
    return undefined;
  };

  const server = http.createServer((req, res) => { try { handle(req, res); } catch { try { if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" }); res.end("Server error"); } catch { /* gone */ } } });
  const handle = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    const note = (status: number) => { log.push({ path: (req.url ?? "").slice(0, 200), status }); if (log.length > (o.maxLog ?? 2000)) log.shift(); };
    const send = (status: number, type: string, body: Buffer | string, extra: Record<string, string> = {}) => {
      note(status);
      try { res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers, ...extra }); } catch { res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...extra }); }
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") { send(405, "text/plain", "Method not allowed", { allow: "GET, HEAD" }); return; }
    const file = resolve(req.url ?? "/");
    if (file) {
      try { send(200, MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream", fs.readFileSync(file)); } catch { send(500, "text/plain", "Could not read the file"); }
      return;
    }
    if (o.spa && !path.extname((req.url ?? "").split("?")[0]!)) {
      const index = resolve("/");
      if (index) { send(200, MIME[".html"]!, fs.readFileSync(index)); return; }
    }
    const notFound = resolve("/404.html");
    send(404, MIME[".html"]!, notFound ? fs.readFileSync(notFound) : "<!doctype html><title>Not found</title><h1>Not found</h1>");
  };

  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(o.port ?? 0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      ok({
        port, url: `http://127.0.0.1:${port}`, root, log,
        close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}
