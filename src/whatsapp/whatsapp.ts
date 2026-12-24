// WhatsApp interface over Meta's WhatsApp Cloud API (READ.md §8, ADR-0013). No dependency.
// - Inbound: Meta POSTs webhooks to a public HTTPS URL (a tunnel to this local server). Every POST must carry
//   a valid X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the app secret); anything else is rejected.
// - Only allowlisted sender numbers (wa_id) for our own phone number id are served; strangers are logged and ignored.
// - Conversation handling (sessions, queue, /new, yes/no approvals) is shared with Telegram (src/chat/hub.ts).
// - The historical transport requires explicit injection and has no live default.
import { readStart } from "../shared/read-start.ts";
import http from "node:http";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { App } from "../app.ts";
import { createChatHub, splitMessage } from "../chat/hub.ts";
import { holdForwarded, inboxFor } from "../chat/forwarded.ts";
import type { ApprovalRequest } from "../orchestrator.ts";

export interface WhatsAppApi {
  sendText(to: string, text: string): Promise<void>;
  /** Download a picture, voice note or file Michael sent (by its media id). */
  getMedia?(id: string): Promise<{ data: Buffer; mime: string }>;
  /** Send a picture or document from this computer. */
  sendFile?(to: string, file: string, caption?: string): Promise<void>;
  /** A voice call (ADR-0053): pre_accept / accept with IMPEX's SDP answer, reject or terminate. */
  callAction?(callId: string, action: "pre_accept" | "accept" | "reject" | "terminate", sdp?: string): Promise<void>;
}

export function createWhatsAppApi(o: { token: string; phoneNumberId: string; version: string; fetch?: typeof globalThis.fetch }): WhatsAppApi {
  const fetchFn = o.fetch ?? (() => Promise.reject(new Error("Legacy WhatsApp has no verified zero-cost transport.")));
  const scrub = (s: string) => s.split(o.token).join("[REDACTED]");
  const graph = `https://graph.facebook.com/${o.version}`;
  const auth = { authorization: `Bearer ${o.token}` };
  const check = async (res: Response, what: string) => {
    if (res.ok) return;
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(scrub(`WhatsApp ${what} failed: HTTP ${res.status}${data.error?.message ? ` ${data.error.message}` : ""}`));
  };
  return {
    async getMedia(id) {
      const meta = await fetchFn(`${graph}/${encodeURIComponent(id)}`, { headers: auth });
      await check(meta, "media lookup");
      const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
      if (!info.url) throw new Error("WhatsApp gave no address for that file.");
      if ((info.file_size ?? 0) > 25 * 1024 * 1024) throw new Error("That file is larger than 25 MB.");
      const res = await fetchFn(info.url, { headers: auth });
      await check(res, "media download");
      return { data: Buffer.from(await res.arrayBuffer()), mime: info.mime_type ?? "application/octet-stream" };
    },
    async sendFile(to, file, caption) {
      const { data, more } = readStart(file, 100 * 1024 * 1024); // WhatsApp's own limit for a document
      if (more) throw new Error("That file is larger than 100 MB.");
      const image = /\.(png|jpe?g)$/i.test(file) && data.length < 5 * 1024 * 1024;
      const mime = image ? (/\.png$/i.test(file) ? "image/png" : "image/jpeg") : "application/octet-stream";
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mime);
      form.append("file", new Blob([new Uint8Array(data)], { type: mime }), path.basename(file));
      const up = await fetchFn(`${graph}/${encodeURIComponent(o.phoneNumberId)}/media`, { method: "POST", headers: auth, body: form });
      await check(up, "upload");
      const { id } = (await up.json()) as { id: string };
      const media = { id, ...(caption ? { caption: caption.slice(0, 1000) } : {}), ...(image ? {} : { filename: path.basename(file) }) };
      const res = await fetchFn(`${graph}/${encodeURIComponent(o.phoneNumberId)}/messages`, {
        method: "POST", headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: image ? "image" : "document", [image ? "image" : "document"]: media }),
      });
      await check(res, "file send");
    },
    async callAction(callId, action, sdp) {
      const res = await fetchFn(`${graph}/${encodeURIComponent(o.phoneNumberId)}/calls`, {
        method: "POST", headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", call_id: callId, action, ...(sdp ? { session: { sdp_type: "answer", sdp } } : {}) }),
      });
      await check(res, `call ${action}`);
    },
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
  /** Where received files and held forwarded messages are saved (default `workspace/inbox`). */
  inboxDir?: string;
}

export interface WhatsAppServer {
  port: number;
  /** Message a number (best effort: outside Meta's 24-hour window free-form messages are refused and logged). */
  send(to: string, text: string): Promise<void>;
  /** Send and throw when WhatsApp refuses (for the notifier, which must know). */
  sendStrict(to: string, text: string): Promise<void>;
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

interface WaMedia { id?: string; mime_type?: string; caption?: string; filename?: string }
interface WaMessage { from?: string; id?: string; type?: string; text?: { body?: string }; context?: { forwarded?: boolean; frequently_forwarded?: boolean }; image?: WaMedia; document?: WaMedia; audio?: WaMedia; video?: WaMedia }
interface WaCall { id?: string; from?: string; event?: string; direction?: string; session?: { sdp?: string; sdp_type?: string } }
interface WaPayload { entry?: Array<{ changes?: Array<{ value?: { metadata?: { phone_number_id?: string }; messages?: WaMessage[]; calls?: WaCall[] } }> }> }

export async function startWhatsApp(app: App, opts: WhatsAppOptions): Promise<WhatsAppServer> {
  const hub = createChatHub<string>(app, {
    ...(app.sessionLog ? { sessionLog: app.sessionLog } : {}),
    name: "whatsapp", signal: opts.signal, mapFile: path.join(app.config.dataDir, "whatsapp.json"), queueFile: path.join(app.config.dataDir, "whatsapp-queue.json"),
    sendOne: (to, text) => opts.api.sendText(to, text),
    ...(app.pcControl ? { control: (text: string) => app.pcControl!.command(text) } : {}),
    ...(opts.api.sendFile ? { sendFile: (to: string, file: string, caption?: string) => opts.api.sendFile!(to, file, caption) } : {}),
  });
  const inbox = opts.inboxDir ?? path.join(path.resolve("workspace"), "inbox");
  /** Forwarded by Michael: the words are someone else's (E-456). */
  const forwarded = (m: WaMessage): boolean => m.context?.forwarded === true || m.context?.frequently_forwarded === true;
  /** A voice note becomes text; a photo is shown to the model; any other file is saved to workspace/inbox. */
  async function received(from: string, m: WaMessage): Promise<void> {
    const media = m.image ?? m.document ?? m.audio ?? m.video;
    try {
      const { data, mime } = await opts.api.getMedia!(media!.id!);
      if (m.type === "audio") {
        if (!app.voice.canTranscribe()) return void (await hub.send(from, "I cannot listen to voice notes in this setup. Please type it."));
        const text = await app.voice.transcribe(data, mime.split(";")[0]!, opts.signal);
        if (!text) return void (await hub.send(from, "I could not make out any words in that recording."));
        if (forwarded(m)) { const held = holdForwarded(inbox, app.safeword.clean(text)); return hub.onMessage(from, held.text, held.attachments); }
        return hub.onMessage(from, text);
      }
      const fsm = await import("node:fs");
      const folder = inboxFor(inbox, forwarded(m));
      fsm.mkdirSync(folder, { recursive: true });
      const ext = mime.split("/")[1]?.split(";")[0]?.replace("jpeg", "jpg") ?? "bin";
      const saved = path.join(folder, `${Date.now().toString(36)}-${(media!.filename ?? `file.${ext}`).replace(/[^\w.\- ]/g, "_")}`);
      fsm.writeFileSync(saved, data);
      const image = /^image\/(png|jpeg|webp)$/.test(mime) && data.length < 5 * 1024 * 1024 ? { mediaType: mime as "image/png" | "image/jpeg" | "image/webp", data: data.toString("base64") } : undefined;
      const held = forwarded(m) && media!.caption?.trim() ? holdForwarded(inbox, app.safeword.clean(media!.caption.trim())) : undefined;
      hub.onMessage(from, held?.text ?? media!.caption?.trim() ?? "", { ...(image ? { images: [image] } : {}), files: [saved, ...(held?.attachments.files ?? [])] });
    } catch (e) {
      app.logger.warn("whatsapp_media_failed", { detail: e instanceof Error ? e.message : String(e) });
      await hub.send(from, "I could not get that file. Please try again.");
    }
  }
  // Voice calls (ADR-0053): the call agent (data/kokoro/callagent.py) answers live; Michael's number only.
  const callPort = Number(process.env.IMPEX_CALL_PORT) || 7792;
  const fsx = await import("node:fs");
  const callPy = path.join(app.config.dataDir, "kokoro", "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const callScript = path.join(app.config.dataDir, "kokoro", "callagent.py");
  // IMPEX_WHATSAPP_CALLS=off keeps the call agent (about 60 MB) from starting, e.g. while the number is banned.
  if (opts.api.callAction && process.env.IMPEX_WHATSAPP_CALLS !== "off" && fsx.existsSync(callPy) && fsx.existsSync(callScript) && process.env.NODE_ENV !== "test") {
    const { spawn } = await import("node:child_process");
    const agent = spawn(callPy, [callScript], { stdio: "ignore", env: { ...process.env, IMPEX_CALL_PORT: String(callPort) } });
    agent.on("error", (e) => app.logger.warn("call_agent_failed", { detail: e.message }));
    opts.signal.addEventListener("abort", () => agent.kill(), { once: true });
  }
  const answered = new Set<string>();
  async function onCall(c: WaCall): Promise<void> {
    if (!c.id || !opts.api.callAction) return;
    try {
      if (c.event === "connect" && c.direction === "USER_INITIATED") {
        if (answered.has(c.id)) return;
        answered.add(c.id);
        if (!c.from || !opts.allowed.has(c.from)) {
          app.logger.warn("whatsapp_call_stranger", {});
          return void (await opts.api.callAction(c.id, "reject"));
        }
        const res = await fetch(`http://127.0.0.1:${callPort}/offer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call_id: c.id, sdp: c.session?.sdp ?? "" }), signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`call agent answered HTTP ${res.status}`);
        const { sdp } = (await res.json()) as { sdp: string };
        await opts.api.callAction(c.id, "pre_accept", sdp);
        await opts.api.callAction(c.id, "accept", sdp);
        app.logger.info("whatsapp_call_answered", {});
      } else if (c.event === "terminate") {
        answered.delete(c.id);
        await fetch(`http://127.0.0.1:${callPort}/hangup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ call_id: c.id }) }).catch(() => {});
        app.logger.info("whatsapp_call_ended", {});
      }
    } catch (e) {
      app.logger.warn("whatsapp_call_failed", { detail: e instanceof Error ? e.message : String(e) });
      await opts.api.callAction(c.id, "terminate").catch(() => {});
    }
  }
  const seen = new Set<string>(); // Meta redelivers webhooks; handle each message id once

  function handle(payload: WaPayload): void {
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (value?.metadata?.phone_number_id !== opts.phoneNumberId) continue; // another number on the same app
        for (const c of value.calls ?? []) void onCall(c);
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
            if ((m.image ?? m.document ?? m.audio ?? m.video)?.id && opts.api.getMedia) void received(m.from, m);
            else void hub.send(m.from, "I can't open that kind of message. Send text, a voice note, a photo or a file.");
            continue;
          }
          if (forwarded(m)) {
            app.logger.info("whatsapp_forwarded_held", {});
            const held = holdForwarded(inbox, app.safeword.clean(text));
            hub.onMessage(m.from, held.text, held.attachments);
          } else hub.onMessage(m.from, text);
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
      } catch {
        app.logger.warn("whatsapp_bad_payload", {});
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
    sendStrict: async (to, text) => { for (const part of splitMessage(text, 4096)) await opts.api.sendText(to, part); },
    askApproval: (to, req) => hub.askApproval(to, req),
    idle: () => hub.idle(),
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await hub.idle();
    },
  };
}
