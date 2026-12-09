import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Photon } from "@photon-ai/api";
import type { App } from "../app.ts";
import { createChatHub, type Attachments } from "../chat/hub.ts";
import type { ImagePart } from "../models/types.ts";
import type { createPhotonConnector } from "./connector.ts";
import { readArtifact } from "../tools/builtin/artifacts.ts";
import { ackPhotonWork, claimPhotonWork, takeInterruptedPhotonWork } from "./receipts.ts";
import { assertPhotonSendBody, photonCapabilityBrief, photonRequestAllowed } from "./capabilities.ts";
import { createPhotonOutbox, type OutboundContent, type SubmitResult } from "./outbox.ts";
import { createPhotonDelivery } from "./delivery.ts";
import { createAggregator } from "./aggregate.ts";
import { inspectAttachment } from "./attachments.ts";

const MAX_FILE = 10 * 1024 * 1024;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const mediaTypes: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
  ".pdf": "application/pdf", ".m4a": "audio/mp4", ".caf": "audio/x-caf",
};

/** Photon takes a bare media type for an upload: "text/csv; charset=utf-8" was refused live (2026-12-07). */
export function photonMediaType(contentType: string): string {
  const bare = contentType.split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/.test(bare) ? bare : "application/octet-stream";
}

export function startPhotonChannel(app: App, connector: ReturnType<typeof createPhotonConnector>, receiptFile: string, request = globalThis.fetch) {
  const stop = new AbortController();
  function route(chat: string) {
    const destination = connector.destination(chat);
    if (!destination || stop.signal.aborted) throw new Error("The Photon conversation is disconnected.");
    const { projectId, spaceId, lineId, apiKey } = destination;
    const client = new Photon({
      baseUrl: "https://api.photon.codes",
      headers: { Authorization: `Bearer ${apiKey}`, "Photon-Version": "2026-07-01" },
      retry: false,
      timeoutMs: 20_000,
      fetch: async (resource, init) => {
        const req = new Request(resource, init);
        if (new URL(req.url).origin !== "https://api.photon.codes" || connector.destination(chat)?.apiKey !== apiKey) {
          throw new Error("The Photon destination changed.");
        }
        // The capability gate (ADR-0145): only the messaging routes IMPEX uses; nothing billable or account-changing.
        if (!photonRequestAllowed(req.method, req.url)) throw Object.assign(new Error("This Photon request is not allowed."), { refused: true });
        const response = await request(req, { redirect: "error", signal: AbortSignal.any([req.signal, stop.signal]) });
        if (!response.ok || !response.body || !new URL(req.url).pathname.endsWith("/content")) return response;
        let size = 0;
        return new Response(response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(bytes, controller) {
            size += bytes.byteLength;
            if (size > MAX_FILE) throw new Error("The Photon attachment is too large.");
            controller.enqueue(bytes);
          },
        })), { status: response.status, headers: response.headers });
      },
    });
    return { api: client.projects, id: projectId, spaceId, senderId: lineId };
  }

  // One Photon send with the outbound ledger's key; the ledger decides retries and records the state (ADR-0145).
  async function submit(chat: string, content: OutboundContent, idempotencyKey: string): Promise<SubmitResult> {
    const { api, id, spaceId, senderId } = route(chat);
    const body = { spaceId, senderId, content };
    try { assertPhotonSendBody(body); } catch (e) { throw Object.assign(e as Error, { refused: true }); }
    const response = await api.sendMessage({ path: { id }, headers: { idempotencyKey }, body });
    const failure = (response as { failure?: { code?: unknown } }).failure;
    return { status: String(response.status), ...(typeof response.id === "string" ? { id: response.id } : {}),
      ...(typeof failure?.code === "string" ? { failureCode: failure.code } : {}) };
  }

  async function uploadBytes(chat: string, bytes: Buffer, filename: string, contentType: string): Promise<string> {
    if (bytes.length > MAX_FILE) throw new Error("The file is too large for iMessage.");
    const { api, id } = route(chat);
    const attachment = await api.uploadAttachment({
      path: { id }, headers: { idempotencyKey: randomUUID() },
      body: new File([new Uint8Array(bytes)], filename, { type: photonMediaType(contentType) }),
    });
    return attachment.id;
  }

  const outbox = createPhotonOutbox(receiptFile);
  const delivery = createPhotonDelivery({
    outbox,
    submit,
    uploadText: (chat, name, text) => uploadBytes(chat, Buffer.from(text, "utf8"), name, "text/plain"),
    async lookup(chat, messageId) {
      const { api, id } = route(chat);
      const message = await api.getMessage({ path: { id, messageId } });
      if (!message) return { status: "unknown" };
      const failure = (message as { failure?: { code?: unknown } }).failure;
      return { status: String(message.status), ...(typeof failure?.code === "string" ? { failureCode: failure.code } : {}) };
    },
    warn: (event, data) => app.logger.warn(event, data ?? {}),
  });

  async function upload(chat: string, bytes: Buffer, filename: string, contentType: string) {
    const attachmentId = await uploadBytes(chat, bytes, filename, contentType);
    const type = /\.(?:m4a|caf)$/i.test(filename) ? "voice" : "attachment";
    if (await delivery.sendAttachment(chat, type, attachmentId) === "unknown") app.logger.warn("photon_send_unknown");
  }

  const hub = createChatHub(app, {
    name: "photon", signal: stop.signal, maxLength: 3000,
    mapFile: path.join(app.config.dataDir, "photon-chats.json"),
    // Kept on disk until answered (B-10): a restart resumes what never started and reports what was running.
    queueFile: path.join(app.config.dataDir, "photon-queue.json"),
    taskInstructions: photonCapabilityBrief(),
    sendOne: async (chat: string, text) => { await delivery.sendText(chat, text); },
    sendText: async (chat: string, text) => { await delivery.sendText(chat, text); },
    async sendFile(chat, file) {
      const resolved = await fs.realpath(file);
      const relative = path.relative(app.config.dataDir, resolved);
      if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative) &&
          !relative.startsWith("screenshots" + path.sep) && !relative.startsWith("workspaces" + path.sep))) {
        throw new Error("IMPEX private state cannot be attached.");
      }
      if (/(?:^|[\\/])(?:\.env(?:[.\\/]|$)|\.ssh[\\/]|\.aws[\\/]|\.git[\\/]|impex\.mcp\.json$)|(?:secret|credential|password|token|private[-_]?key)/i.test(resolved)) {
        throw new Error("IMPEX cannot attach a credential file.");
      }
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > MAX_FILE) throw new Error("The file is too large for iMessage.");
      const ext = path.extname(resolved).toLowerCase();
      await upload(chat, await fs.readFile(resolved), path.basename(resolved), mediaTypes[ext] ?? "application/octet-stream");
    },
    async sendArtifact(chat, artifactId) {
      const artifact = readArtifact(app.config.dataDir, artifactId);
      if (!artifact) throw new Error("The requested owner artifact is unavailable.");
      await upload(chat, artifact.bytes, artifact.name, artifact.contentType);
    },
    async typing(chat) {
      const { api, id, spaceId, senderId } = route(chat);
      try { await api.setSpaceTyping({ path: { id, spaceId }, body: { senderId, typing: true } }); } catch { /* Optional indicator. */ }
    },
  });
  let leave: (() => void) | undefined;
  let activeChat: string | undefined;
  const refreshNotifier = () => {
    const current = connector.currentChat();
    if (activeChat && activeChat !== current) hub.onMessage(activeChat, "/stop");
    activeChat = current;
    if (!current) {
      leave?.();
      leave = undefined;
      return;
    }
    leave ??= app.notifier.addChannel({
      name: "photon", kind: "push", priority: 5,
      async send(text, { title }) {
        const chat = connector.currentChat();
        if (!chat) throw new Error("No paired Photon owner.");
        await delivery.sendText(chat, title ? title + "\n\n" + text : text);
      },
      async ask(req) {
        const chat = connector.currentChat();
        return chat ? hub.askApproval(chat, req, stop.signal) : false;
      },
    });
  };
  // Messages claimed from the inbox and held by the aggregator; acknowledged once the hub has kept them.
  const held = new Map<string, number[]>();
  const aggregator = createAggregator({
    deliver(chat, text, attachments) {
      // Runs from a timer too: an error here must never take the process down.
      try {
        const ids = held.get(chat) ?? [];
        held.delete(chat);
        if (text === "/stop") outbox.cancelQueued(chat); // reply parts not yet handed to Photon are dropped too
        if (connector.currentChat() === chat && !stop.signal.aborted) {
          if (text.trim() || attachments) hub.onMessage(chat, text, attachments);
        } else app.logger.warn("photon_message_dropped_unpaired");
        ackPhotonWork(receiptFile, ids);
      } catch { app.logger.warn("photon_handover_failed"); }
    },
  });
  const checked = new Set<string>();
  let draining = false;
  let ticks = 0;
  let retrying = false;
  async function drain() {
    if (draining || stop.signal.aborted) return;
    draining = true;
    try {
      refreshNotifier();
      for (let count = 0; count < 20 && !stop.signal.aborted; count++) {
        const chat = connector.currentChat();
        if (!chat) break;
        if (!checked.has(chat)) {
          // Picked up by a run that stopped before handing them over: told once, never run (they may have started).
          checked.add(chat);
          const lost = takeInterruptedPhotonWork(receiptFile, chat);
          if (lost.length) {
            void hub.send(chat, `I restarted while picking up ${lost.length === 1 ? "a message" : lost.length + " messages"} from you, so I did not act on ${lost.length === 1 ? "it" : "them"}. Send ${lost.length === 1 ? "it" : "them"} again if you still want ${lost.length === 1 ? "it" : "them"}.`).catch(() => {});
          }
        }
        const claimed = claimPhotonWork(receiptFile, chat);
        if (!claimed) break;
        const { id: rowId, work } = claimed;
        let text = "";
        let attachments: Attachments | undefined;
        try {
          const { api, id } = route(chat);
          void api.markMessageRead({ path: { id, messageId: work.messageId }, headers: { idempotencyKey: randomUUID() } }).catch(() => {});
          if (work.content.type === "text") text = work.content.text;
          else {
            const attachmentId = work.content.attachmentId;
            const info = await api.getAttachment({ path: { id, attachmentId } });
            if (info.sizeBytes > MAX_FILE) throw new Error("Attachment too large.");
            const file = await api.downloadAttachment({ path: { id, attachmentId } });
            const bytes = Buffer.from(await file.arrayBuffer());
            if (work.content.type === "voice") {
              const transcript = await app.voice.transcribe(bytes, file.type || info.contentType, stop.signal);
              if (!transcript) throw new Error("Voice transcription unavailable.");
              // Transcription is quoted as data so a misheard slash command cannot run directly.
              text = "I sent this voice note. Its transcription is: " + transcript;
            } else {
              // Untrusted: typed by its bytes, programs and unsafe archives refused, never run (ADR-0145).
              const inspected = inspectAttachment(bytes, info.filename ?? "attachment", info.contentType);
              if (!inspected.ok) {
                await hub.send(chat, inspected.reason ?? "I could not use that file.").catch(() => {});
                ackPhotonWork(receiptFile, [rowId]);
                continue;
              }
              const inbox = path.join(app.config.dataDir, "photon-files");
              await fs.mkdir(inbox, { recursive: true });
              const saved = path.join(inbox, randomUUID() + "-" + inspected.name);
              await fs.writeFile(saved, bytes, { mode: 0o600 });
              const images: ImagePart[] = imageTypes.has(inspected.mediaType) && bytes.length <= 5 * 1024 * 1024
                ? [{ mediaType: inspected.mediaType as ImagePart["mediaType"], data: bytes.toString("base64") }] : [];
              attachments = { files: [saved], images };
            }
          }
        } catch {
          await hub.send(chat, "I could not process that attachment. You can send it again or describe it in text.").catch(() => {});
          ackPhotonWork(receiptFile, [rowId]);
          continue;
        }
        held.set(chat, [...(held.get(chat) ?? []), rowId]);
        aggregator.push(chat, text, attachments, hub.asking(chat) ? "asking" : hub.busy(chat) ? "busy" : "idle");
      }
    } catch { app.logger.warn("photon_inbox_unavailable"); }
    finally { draining = false; }
    // Every 30 s, apart from intake so slow sends never hold up new messages: resend replies whose outcome was
    // unknown (same key) and ask Photon about accepted ones.
    if (++ticks % 15 === 0 && !retrying) {
      retrying = true;
      void (async () => {
        try { await delivery.retryPending(60_000); await delivery.confirmRecent(); }
        catch { app.logger.warn("photon_retry_unavailable"); }
        finally { retrying = false; }
      })();
    }
  }
  const timer = setInterval(() => void drain(), 2000);
  timer.unref();
  return {
    kick: drain,
    /** Hands over anything the aggregator still holds, then waits for the hub (tests, shutdown). */
    async idle() { aggregator.flushAll(); await hub.idle(); },
    outbox,
    close() { clearInterval(timer); aggregator.flushAll(); stop.abort(); leave?.(); },
  };
}
