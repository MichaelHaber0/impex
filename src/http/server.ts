// Local HTTP API onto the same engine as the CLI. Foundation for messaging interfaces
// (WhatsApp/email webhooks call this; they never duplicate the agent's logic). READ.md §8.
//   GET  /health                         -> { ok, providers }
//   POST /v1/messages {text, session?}   -> { session, reply }    (Authorization: Bearer <token>)
// Binds to 127.0.0.1. No approval channel: consequential actions are denied.
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import type { App } from "../app.ts";
import { ModelError } from "../orchestrator.ts";

export interface HttpServer {
  port: number;
  close(): Promise<void>;
}

const MAX_BODY = 64 * 1024;
const body = z.object({ text: z.string().min(1).max(20_000), session: z.string().regex(/^[\w-]+$/).optional() }).strict();

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.pause(); // stop reading; the 413 is still sent
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function startHttpServer(app: App, opts: { token: string; port: number; host?: string }): Promise<HttpServer> {
  if (opts.token.length < 24) throw new Error("IMPEX_API_TOKEN must be at least 24 characters.");
  const locks = new Map<string, Promise<unknown>>(); // one request at a time per session

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, providers: app.providers });
      if (url.pathname !== "/v1/messages") return send(res, 404, { error: "Not found." });
      if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), opts.token)) return send(res, 401, { error: "Unauthorized." });

      let parsed: z.infer<typeof body>;
      try {
        const p = body.safeParse(JSON.parse(await readBody(req)));
        if (!p.success) return send(res, 400, { error: p.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
        parsed = p.data;
      } catch (e) {
        if (e instanceof Error && e.message === "too large") return send(res, 413, { error: `Body larger than ${MAX_BODY} bytes.` });
        return send(res, 400, { error: "Body must be JSON: {\"text\": \"...\", \"session\"?: \"...\"}." });
      }

      const fresh = parsed.session ? undefined : app.orchestrator.createSession();
      if (parsed.session && !app.sessions.load(parsed.session)) return send(res, 404, { error: `Unknown session ${parsed.session}.` });
      const sessionId = parsed.session ?? fresh!.id;

      const ac = new AbortController();
      res.on("close", () => !res.writableEnded && ac.abort()); // client went away: stop working
      const previous = locks.get(sessionId) ?? Promise.resolve();
      // Load the session only once it is our turn, so we build on the previous request's result.
      const run = previous.catch(() => {}).then(() => {
        const session = fresh ?? app.sessions.load(sessionId) ?? { id: sessionId, messages: [] };
        return app.orchestrator.handle(session, parsed.text, { signal: ac.signal });
      });
      locks.set(sessionId, run);
      try {
        const reply = await run;
        send(res, 200, { session: sessionId, reply });
      } finally {
        if (locks.get(sessionId) === run) locks.delete(sessionId);
      }
    } catch (e) {
      if (e instanceof ModelError) {
        const status = e.kind === "BUDGET" ? 429 : e.kind === "CANCELLED" ? 499 : 502;
        return send(res, status, { error: e.message, kind: e.kind, attempts: e.attempts });
      }
      app.logger.error("http_error", { detail: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) send(res, 500, { error: "Internal error." });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  app.logger.info("http_started", { port });
  return {
    port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
