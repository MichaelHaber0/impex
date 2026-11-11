// Local HTTP API onto the same engine as the CLI. Foundation for messaging interfaces
// (WhatsApp/email webhooks call this; they never duplicate the agent's logic). READ.md §8.
//   GET  /health                         -> { ok, providers }
//   POST /v1/messages {text, session?}   -> { session, reply }    (Authorization: Bearer <token>)
//   GET  /                               -> the chat window (ui.html, ADR-0018); it holds no secrets
//   GET  /v1/approvals                   -> { pending: [{ id, session, tool, risk, reason, input }] }
//   POST /v1/approvals {id, approve, remember?} -> { ok }   remember: yes to this tool for the rest of that task
// Binds to 127.0.0.1. Without `interactive: true` there is no approval channel: consequential actions are denied.
import http from "node:http";
import fs from "node:fs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import type { App } from "../app.ts";
import { ModelError, type ApprovalRequest } from "../orchestrator.ts";

export interface HttpServer {
  port: number;
  close(): Promise<void>;
}

const MAX_BODY = 64 * 1024;
const body = z.object({ text: z.string().min(1).max(20_000), session: z.string().regex(/^[\w-]+$/).optional(), interactive: z.boolean().optional() }).strict();
const answer = z.object({ id: z.string().min(1).max(100), approve: z.boolean(), remember: z.boolean().optional() }).strict();
const APPROVAL_TIMEOUT_MS = 10 * 60_000;

interface Pending {
  id: string;
  session: string;
  tool: string;
  risk: string;
  reason: string;
  input: unknown;
  done(approve: boolean, remember?: boolean): void;
}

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

export async function startHttpServer(app: App, opts: { token: string; port: number; host?: string; approvalTimeoutMs?: number }): Promise<HttpServer> {
  if (opts.token.length < 24) throw new Error("IMPEX_API_TOKEN must be at least 24 characters.");
  const locks = new Map<string, Promise<unknown>>(); // one request at a time per session
  const page = fs.readFileSync(new URL("./ui.html", import.meta.url), "utf8");
  const pending = new Map<string, Pending>();
  /** Asks in the chat window. No answer in time, or the request ending, declines. */
  function approver(session: string, signal: AbortSignal): (req: ApprovalRequest) => Promise<boolean> {
    const always = new Set<string>(); // tools Michael said "yes, always" to, for this one task
    return (req) => {
      if (always.has(req.tool)) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const id = randomUUID();
        const done = (approve: boolean, remember = false) => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          if (approve && remember) always.add(req.tool);
          resolve(approve);
        };
        const timer = setTimeout(() => done(false), opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS);
        signal.addEventListener("abort", () => done(false), { once: true });
        pending.set(id, { id, session, tool: req.tool, risk: req.risk, reason: req.reason, input: req.input, done });
      });
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, providers: app.providers });
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
        });
        return void res.end(page);
      }
      const approvals = url.pathname === "/v1/approvals";
      if (url.pathname !== "/v1/messages" && !approvals) return send(res, 404, { error: "Not found." });
      if (req.method !== "POST" && !(approvals && req.method === "GET")) return send(res, 405, { error: "Use POST." });

      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), opts.token)) return send(res, 401, { error: "Unauthorized." });

      if (approvals && req.method === "GET") {
        return send(res, 200, { pending: [...pending.values()].map(({ done: _done, ...p }) => p) });
      }
      if (approvals) {
        let a: z.infer<typeof answer>;
        try {
          a = answer.parse(JSON.parse(await readBody(req)));
        } catch {
          return send(res, 400, { error: 'Body must be JSON: {"id": "...", "approve": true|false, "remember"?: true}.' });
        }
        const p = pending.get(a.id);
        if (!p) return send(res, 404, { error: "No such pending approval (already answered or timed out)." });
        p.done(a.approve, a.remember);
        return send(res, 200, { ok: true });
      }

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
        return app.orchestrator.handle(session, parsed.text, { signal: ac.signal, ...(parsed.interactive ? { approve: approver(sessionId, ac.signal) } : {}) });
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
