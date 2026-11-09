// WhatsApp interface over Meta's WhatsApp Cloud API (READ.md §8, ADR-0013). No dependency.
// - Inbound: Meta POSTs webhooks to a public HTTPS URL (a tunnel to this local server). Every POST must carry
//   a valid X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the app secret); anything else is rejected.
// - Only allowlisted sender numbers (wa_id) for our own phone number id are served; strangers are logged and ignored.
// - Conversation handling (sessions, queue, /new, yes/no approvals) is shared with Telegram (src/chat/hub.ts).
// - Outbound: Graph API /{phone-number-id}/messages with the access token.
import http from "node:http";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { App } from "../app.ts";
import { createChatHub } from "../chat/hub.ts";
import type { ApprovalRequest } from "../orchestrator.ts";

export interface WhatsAppApi {
  sendText(to: string, text: string): Promise<void>;
}

export function createWhatsAppApi(o: { token: string; phoneNumberId: string; version: string; fetch?: typeof globalThis.fetch }): WhatsAppApi {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const scrub = (s: string) => s.split(o.token).join("[REDACTED]");
  return {
    async sendText(to, text) {
      let res: Response;
      try {
        res = await fetchFn(`https://graph.facebook.com/${o.version}/${encodeURIComponent(o.phoneNumberId)}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body: text } }),
        });
      } catch (e) {
        throw new Error(scrub(`WhatsApp send request failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } };
      const err = data.error;
      throw new Error(scrub(`WhatsApp send failed: HTTP ${res.status}${err?.code ? ` (#${err.code})` : ""}${err?.message ? ` ${err.message}` : ""}`));
    },
  };
}

export interface WhatsAppOptions {
  api: WhatsAppApi;
  appSecret: string;
  verifyToken: string;
  phoneNumberId: string;
  allowed: ReadonlySet<string>; // sender numbers, digits only (wa_id)
  port: number;
  host?: string;
  signal: AbortSignal;
}

export interface WhatsAppServer {
  port: number;
  /** Message a number (best effort: outside Meta's 24-hour window free-form messages are refused and logged). */
  send(to: string, text: string): Promise<void>;
  /** Ask "Reply yes or no" in that chat. */
  askApproval(to: string, req: ApprovalRequest): Promise<boolean>;
  /** Resolves when every conversation's queue is done. */
  idle(): Promise<void>;
  close(): Promise<void>;
}

const MAX_BODY = 1024 * 1024;
const PATH = "/whatsapp/webhook";
const MAX_SEEN = 1000;

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

interface WaMessage { from?: string; id?: string; type?: string; text?: { body?: string } }
interface WaPayload { entry?: Array<{ changes?: Array<{ value?: { metadata?: { phone_number_id?: string }; messages?: WaMessage[] } }> }> }

export async function startWhatsApp(app: App, opts: WhatsAppOptions): Promise<WhatsAppServer> {
  const hub = createChatHub<string>(app, {
    name: "whatsapp", signal: opts.signal, mapFile: path.join(app.config.dataDir, "whatsapp.json"),
    sendOne: (to, text) => opts.api.sendText(to, text),
  });
  const seen = new Set<string>(); // Meta redelivers webhooks; handle each message id once

  function handle(payload: WaPayload): void {
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (value?.metadata?.phone_number_id !== opts.phoneNumberId) continue; // another number on the same app
        for (const m of value.messages ?? []) {
          if (!m.id || !m.from || seen.has(m.id)) continue;
          seen.add(m.id);
          if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value as string);
          if (!opts.allowed.has(m.from)) {
            app.logger.warn("whatsapp_stranger", { type: m.type });
            continue;
          }
          const text = m.type === "text" ? m.text?.body?.trim() : undefined;
          if (!text) {
            void hub.send(m.from, "I can only read text messages for now.");
            continue;
          }
          hub.onMessage(m.from, text);
        }
      }
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const reply = (status: number, body = "") => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      res.end(body);
    };
    if (url.pathname !== PATH) return reply(404);
    if (req.method === "GET") {
      // Meta's one-time subscription check.
      const ok = url.searchParams.get("hub.mode") === "subscribe" && sameText(url.searchParams.get("hub.verify_token") ?? "", opts.verifyToken);
      return ok ? reply(200, url.searchParams.get("hub.challenge") ?? "") : reply(403);
    }
    if (req.method !== "POST") return reply(405);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reply(413);
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (size > MAX_BODY) return;
      const raw = Buffer.concat(chunks);
      const given = String(req.headers["x-hub-signature-256"] ?? "");
      const expected = `sha256=${createHmac("sha256", opts.appSecret).update(raw).digest("hex")}`;
      if (!sameText(given, expected)) {
        app.logger.warn("whatsapp_bad_signature", {});
        return reply(401);
      }
      reply(200); // acknowledge first: Meta retries slow webhooks
      try {
        handle(JSON.parse(raw.toString("utf8")) as WaPayload);
      } catch (e) {
        app.logger.warn("whatsapp_bad_payload", { detail: e instanceof Error ? e.message : String(e) });
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  return {
    port: (server.address() as AddressInfo).port,
    send: (to, text) => hub.send(to, text),
    askApproval: (to, req) => hub.askApproval(to, req),
    idle: () => hub.idle(),
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await hub.idle();
    },
  };
}
