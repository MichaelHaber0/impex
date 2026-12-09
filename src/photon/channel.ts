import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Photon } from "@photon-ai/api";
import type { App } from "../app.ts";
import { createChatHub, splitMessage, type Attachments } from "../chat/hub.ts";
import type { ImagePart } from "../models/types.ts";
import type { createPhotonConnector } from "./connector.ts";
import { readArtifact } from "../tools/builtin/artifacts.ts";
import { takePhotonWork } from "./receipts.ts";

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

  async function send(chat: string, content: { type: "text"; text: string; format: "plain" } | { type: "attachment" | "voice"; attachmentId: string }) {
    const { api, id, spaceId, senderId } = route(chat);
    try {
      const response = await api.sendMessage({ path: { id }, headers: { idempotencyKey: randomUUID() }, body: { spaceId, senderId, content } });
      if (response.status === "failed") throw new Error("Photon rejected the message.");
    } catch {
      app.logger.warn("photon_send_unconfirmed");
      throw new Error("iMessage delivery could not be confirmed.");
    }
  }

  async function upload(chat: string, bytes: Buffer, filename: string, contentType: string) {
    if (bytes.length > MAX_FILE) throw new Error("The file is too large for iMessage.");
    const { api, id } = route(chat);
    const attachment = await api.uploadAttachment({
      path: { id }, headers: { idempotencyKey: randomUUID() },
      body: new File([new Uint8Array(bytes)], filename, { type: photonMediaType(contentType) }),
    });
    const type = /\.(?:m4a|caf)$/i.test(filename) ? "voice" : "attachment";
    await send(chat, { type, attachmentId: attachment.id });
  }

  const hub = createChatHub(app, {
    name: "photon", signal: stop.signal, maxLength: 3000,
    mapFile: path.join(app.config.dataDir, "photon-chats.json"),
    sendOne: (chat: string, text) => send(chat, { type: "text", format: "plain", text }),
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
        for (const part of splitMessage(title ? title + "\n\n" + text : text, 3000)) {
          await send(chat, { type: "text", format: "plain", text: part });
        }
      },
      async ask(req) {
        const chat = connector.currentChat();
        return chat ? hub.askApproval(chat, req, stop.signal) : false;
      },
    });
  };
  let draining = false;
  async function drain() {
    if (draining || stop.signal.aborted) return;
    draining = true;
    try {
      refreshNotifier();
      for (let count = 0; count < 20 && !stop.signal.aborted; count++) {
        const chat = connector.currentChat();
        if (!chat) break;
        const work = takePhotonWork(receiptFile, chat);
        if (!work) break;
        const { api, id } = route(chat);
        void api.markMessageRead({ path: { id, messageId: work.messageId }, headers: { idempotencyKey: randomUUID() } }).catch(() => {});
        try {
          let text = "";
          let attachments: Attachments | undefined;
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
              const inbox = path.join(app.config.dataDir, "photon-files");
              await fs.mkdir(inbox, { recursive: true });
              const name = path.basename(info.filename ?? "attachment").replace(/[^\w.-]/g, "_");
              const saved = path.join(inbox, randomUUID() + "-" + name);
              await fs.writeFile(saved, bytes, { mode: 0o600 });
              const images: ImagePart[] = imageTypes.has(info.contentType) && bytes.length <= 5 * 1024 * 1024
                ? [{ mediaType: info.contentType as ImagePart["mediaType"], data: bytes.toString("base64") }] : [];
              attachments = { files: [saved], images };
            }
          }
          if (connector.currentChat() === chat && !stop.signal.aborted) hub.onMessage(chat, text, attachments);
        } catch {
          await hub.send(chat, "I could not process that attachment. You can send it again or describe it in text.").catch(() => {});
        }
      }
    } catch { app.logger.warn("photon_inbox_unavailable"); }
    finally { draining = false; }
  }
  const timer = setInterval(() => void drain(), 2000);
  timer.unref();
  return { kick: drain, idle: () => hub.idle(), close() { clearInterval(timer); stop.abort(); leave?.(); } };
}
