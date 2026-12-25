import { readStart } from "../shared/read-start.ts";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Photon } from "@photon-ai/api";
import type { App } from "../app.ts";
import { createChatHub, type Attachments } from "../chat/hub.ts";
import type { ImagePart } from "../models/types.ts";
import type { createPhotonConnector } from "./connector.ts";
import { readArtifact } from "../tools/builtin/artifacts.ts";
import { ackPhotonWork, claimPhotonWork, lastPhotonReceivedAt, takeInterruptedPhotonWork, trustPhotonInbox } from "./receipts.ts";
import { assertPhotonSendBody, photonCapabilityBrief, photonRequestAllowed } from "./capabilities.ts";
import { createPhotonOutbox, photonResult, type OutboundContent, type SubmitResult } from "./outbox.ts";
import { createPhotonDelivery } from "./delivery.ts";
import { createAggregator } from "./aggregate.ts";
import { replyContextLine, VOICE_NOTE_PREFIX } from "../shared/bare-words.ts";
import { inspectAttachment } from "./attachments.ts";
import { BACKGROUND_HELP, parseBackgroundCommand } from "./background.ts";
import { createPhotonSignals } from "./signals.ts";
import { toPlainText } from "./render.ts";
import { createLineView } from "./line-view.ts";
import { createPhoneLink } from "../iphone/jobs.ts";
import { IPHONE_DESCRIPTION, IPHONE_GROUP, IPHONE_TOOLS, iphoneTools } from "../iphone/tools.ts";
import { RESTARTING } from "../shared/stopping.ts";
import { createVoiceMode } from "../call/voice-mode.ts";
import { splitCallReply, VOICE_NOTE_HINT } from "../call/words.ts";
import { speakWhole } from "../voice/speak-long.ts";
import { OPENED } from "../shared/approval.ts";
import { fencedPlan } from "../shell/fence.ts";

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

/** WAV (the speech engines' output) to an AAC .m4a voice note, through a temp file so the MP4 header is complete. */
export async function wavToM4a(wav: Buffer): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "impex-voice-"));
  try {
    const input = path.join(dir, "in.wav"), output = path.join(dir, "out.m4a");
    await fs.writeFile(input, wav);
    await new Promise<void>((resolve, reject) => {
      const plan = fencedPlan("ffmpeg", ["-loglevel", "error", "-y", "-i", input, "-c:a", "aac", "-b:a", "64k", output]); // both files lie in the temporary folder, where other programs write too
      const ff = spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true });
      ff.on("error", reject);
      ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
    });
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

/** A voice reply is spoken only when it is short enough to listen to and has no links or code to read. */
export function speakableReply(text: string, max = 600): string | undefined {
  const plain = toPlainText(text);
  if (plain.length > max || /https?:\/\/|```|\n\s*\n.*\n\s*\n/s.test(text)) return undefined;
  return plain;
}

/** The one text a newly paired owner gets (ADR-0225): what to say, in plain words, and nothing to configure. */
export const WELCOME_TEXT = [
  "You're connected. I'm IMPEX.",
  "Text me what you want done. Photos, files and voice notes work too.",
  "For long jobs I text you how it's going now and then and send the files when they're done.",
  "Plain words that always work: \"what's running\", \"status\", \"pause\", \"stop\", and \"emergency stop\" to halt everything.",
  "Don't want background texts at night? Say \"quiet hours 10pm to 7am\".",
].join("\n");

export interface PhotonChannelOptions {
  /** Send the welcome text once to a freshly paired owner (the server turns it on; tests leave it off). */
  welcome?: boolean;
  /** How long an iPhone job waits for the phone's answer (tests shorten it). */
  phoneWaitMs?: number;
  /** Encodes a voice reply as M4A (tests pass a stub; the default uses ffmpeg). */
  encodeVoice?: (wav: Buffer) => Promise<Buffer>;
}

export function startPhotonChannel(app: App, connector: ReturnType<typeof createPhotonConnector>, receiptFile: string, request = globalThis.fetch, options: PhotonChannelOptions = {}) {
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
    const signals = createPhotonSignals({ projectId, apiKey, request, signal: stop.signal, onError: (event, data) => app.logger.warn(event, data) });
    return { api: client.projects, id: projectId, spaceId, senderId: lineId, signals };
  }

  // One Photon send with the outbound ledger's key; the ledger decides retries and records the state (ADR-0145).
  async function submit(chat: string, content: OutboundContent, idempotencyKey: string): Promise<SubmitResult> {
    const { api, id, spaceId, senderId } = route(chat);
    const { replyTo, ...sent } = content;
    const body = { spaceId, senderId, content: sent, ...(replyTo ? { parentMessageId: replyTo } : {}) };
    try { assertPhotonSendBody(body); } catch (e) { throw Object.assign(e as Error, { refused: true }); }
    return photonResult(await api.sendMessage({ path: { id }, headers: { idempotencyKey }, body }));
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
  trustPhotonInbox(receiptFile);
  let wroteAt = lastPhotonReceivedAt(receiptFile); // when he last wrote; from the file, so it is known after a restart too
  const delivery = createPhotonDelivery({
    outbox,
    submit,
    uploadText: (chat, name, text) => uploadBytes(chat, Buffer.from(text, "utf8"), name, "text/plain"),
    async lookup(chat, messageId) {
      const { api, id } = route(chat);
      return photonResult(await api.getMessage({ path: { id, messageId } }));
    },
    takeBack: (chat, messageId) => route(chat).signals.takeBack(messageId),
    wroteAt: () => wroteAt, // this line has one chat
    warn: (event, data) => app.logger.warn(event, data ?? {}),
  });

  async function upload(chat: string, bytes: Buffer, filename: string, contentType: string) {
    const attachmentId = await uploadBytes(chat, bytes, filename, contentType);
    const type = /\.(?:m4a|caf)$/i.test(filename) ? "voice" : "attachment";
    if (await delivery.sendAttachment(chat, type, attachmentId, undefined, filename) === "unknown") app.logger.warn("photon_send_unknown");
  }

  const chatMap = path.join(app.config.dataDir, "photon-chats.json");
  app.imessage = createLineView({ status: () => connector.status(), outbox, receiptFile, mapFile: chatMap, sessions: app.sessions });
  // His iPhone, through the shortcuts this chat starts (ADR-0316): the tools exist only while the line is paired.
  const phone = createPhoneLink({
    file: path.join(app.config.dataDir, "iphone-shortcuts.json"),
    ...(options.phoneWaitMs !== undefined ? { waitMs: options.phoneWaitMs } : {}),
    async send(text) {
      const chat = connector.currentChat();
      if (!chat) throw new Error("No paired iMessage line, so nothing was sent.");
      await delivery.sendText(chat, text, { exact: true });
    },
  });
  let phoneTools = false;
  function offerPhone(on: boolean) {
    if (on === phoneTools) return;
    phoneTools = on;
    if (!on) return app.tools.remove(IPHONE_TOOLS);
    app.tools.add(iphoneTools({ link: phone, contact: app.contactNamed, confirmed: app.contactPhoneConfirmed }));
    app.tools.describeGroup(IPHONE_GROUP, IPHONE_DESCRIPTION);
  }
  // The one gate for any file IMPEX hands to the owner, whether it came with a reply or from a finished goal.
  async function sendOwnerFile(chat: string, file: string): Promise<void> {
    const resolved = await fs.realpath(file);
    // Both sides resolved the same way: a data folder reached through a link or a Windows short name (RUNNER~1) must still be private.
    const dataRoot = await fs.realpath(app.config.dataDir).catch(() => app.config.dataDir);
    const relative = path.relative(dataRoot, resolved);
    if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative) &&
        !relative.startsWith("screenshots" + path.sep) && !relative.startsWith("workspaces" + path.sep))) {
      throw new Error("IMPEX private state cannot be attached.");
    }
    if (/(?:^|[\\/])(?:\.env(?:[.\\/]|$)|\.ssh[\\/]|\.aws[\\/]|\.git[\\/]|impex\.mcp\.json$)|(?:secret|credential|password|token|private[-_]?key)/i.test(resolved)) {
      throw new Error("IMPEX cannot attach a credential file.");
    }
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error("The file is too large for iMessage.");
    const { data, more } = readStart(resolved, MAX_FILE);
    if (more) throw new Error("The file is too large for iMessage.");
    const ext = path.extname(resolved).toLowerCase();
    await upload(chat, data, path.basename(resolved), mediaTypes[ext] ?? "application/octet-stream");
  }
  // Requests to be answered out loud (ADR-0321), by request number; the standing wish is in its own file.
  const voiceMode = createVoiceMode(path.join(app.config.dataDir, "voice-replies.json"));
  const asVoiceNote = new Set<number>();
  const hub = createChatHub(app, {
    ...(app.sessionLog ? { sessionLog: app.sessionLog } : {}),
    name: "photon", signal: stop.signal, maxLength: 3000,
    mapFile: chatMap,
    // Kept on disk until answered (B-10): a restart resumes what never started and reports what was running.
    queueFile: path.join(app.config.dataDir, "photon-queue.json"),
    taskInstructions: (_chat: string, n?: number) => photonCapabilityBrief() + (n !== undefined && asVoiceNote.has(n) && app.voice.speechEngine() ? "\n\n" + VOICE_NOTE_HINT : ""),
    callInvite: () => app.calls.invite(),
    // The PC kill switch and its status, only from the owner's own chat (ADR-0181).
    ...(app.pcControl ? { control: (text: string) => app.pcControl!.command(text) } : {}),
    // His own line: full access counts for what he asks here (ADR-0404). The connector heard the word before anything was kept.
    fullAccess: () => app.safeword.access.forTask("imessage"),
    sendOne: async (chat: string, text) => { await delivery.sendText(chat, text); },
    sendText: (chat: string, text, answers) => sendReply(chat, text, answers),
    sendFile: (chat, file) => sendOwnerFile(chat, file),
    async sendArtifact(chat, artifactId) {
      const artifact = readArtifact(app.config.dataDir, artifactId);
      if (!artifact) throw new Error("The requested owner artifact is unavailable.");
      await upload(chat, artifact.bytes, artifact.name, artifact.contentType);
    },
    async typing(chat) {
      const { signals, spaceId, senderId } = route(chat);
      await signals.typing(spaceId, senderId); // optional indicator: a failure is only logged
    },
  });
  // Live calls (ADR-0320) belong to the paired chat and run through the same hub.
  const leaveCalls = app.calls.useLine({ chat: () => connector.currentChat(), attachCall: hub.attachCall, onSpoken: hub.onSpoken, sendText: (chat, text) => delivery.sendText(chat, text).then(() => {}) });
  let leave: (() => void) | undefined;
  let activeChat: string | undefined;
  const welcomeFile = path.join(app.config.dataDir, "photon-welcomed.json");
  // Only a pairing that just happened: a phone paired long ago is never welcomed again after an update or a restart.
  function welcomeOnce(chat: string) {
    const paired = connector.pairedAt();
    if (!options.welcome || !paired || Date.now() - paired > 15 * 60_000) return;
    try {
      if ((JSON.parse(fsSync.readFileSync(welcomeFile, "utf8")) as { chat?: string }).chat === chat) return;
    } catch { /* none yet */ }
    try { fsSync.writeFileSync(welcomeFile, JSON.stringify({ chat, at: new Date().toISOString() })); } catch { return; }
    void delivery.sendText(chat, WELCOME_TEXT).catch(() => app.logger.warn("photon_welcome_failed"));
  }
  const refreshNotifier = () => {
    const current = connector.currentChat();
    if (current) welcomeOnce(current);
    if (activeChat && activeChat !== current) hub.onMessage(activeChat, "/stop");
    activeChat = current;
    offerPhone(Boolean(current));
    if (!current) {
      leave?.();
      leave = undefined;
      return;
    }
    leave ??= app.notifier.addChannel({
      name: "photon", kind: "push", priority: 5,
      async send(text, { title, files, key }) {
        const chat = connector.currentChat();
        if (!chat) throw new Error("No paired Photon owner.");
        const states = await delivery.sendText(chat, title ? title + "\n\n" + text : text, key ? { origin: "notify:" + key } : {});
        // A finished goal or scheduled job hands over the files it made (ADR-0222); one that cannot go is said, not lost.
        for (const file of (files ?? []).slice(0, 5)) {
          try { await sendOwnerFile(chat, file); }
          catch { await delivery.sendText(chat, "I made " + path.basename(file) + " but could not attach it. It is on the computer where I work."); }
        }
        // What Photon said about it (ADR-0240): "accepted" is not "delivered", and the history keeps the difference.
        const last = states.at(-1);
        return { state: last === "read" ? "read" as const : last === "delivered" ? "delivered" as const : "accepted" as const };
      },
      async ask(req) {
        const chat = connector.currentChat();
        if (chat) return hub.askApproval(chat, req, stop.signal);
        req.unanswered = "silence";
        return false;
      },
    });
  };
  // Which Photon message each request answers (the hub knows requests by number), the newest message per chat, and
  // chats whose last request was spoken (answered by a voice note, like Telegram, ADR-0040).
  const answers = new Map<number, string>();
  const newest = new Map<string, string>();
  const spoken = new Set<string>();
  let requestSeq = 0;
  async function sendReply(chat: string, text: string, answer?: number): Promise<void> {
    const asked = answer !== undefined ? answers.get(answer) : undefined;
    // A native reply only when newer messages came in since: then it shows which one this answers. Otherwise plain
    // (Michael asked for no quote in front of answers, 2026-11-26).
    const replyTo = asked && asked !== newest.get(chat) ? asked : undefined;
    const wished = answer !== undefined && asVoiceNote.delete(answer);
    if (spoken.delete(chat) || wished) {
      const parts = splitCallReply(text);
      const words = app.voice.speechEngine() ? speakableReply(parts.say, wished ? 1500 : 600) : undefined;
      if (words) {
        try {
          const { audio } = await speakWhole(app.voice, words, stop.signal);
          const m4a = await (options.encodeVoice ?? wavToM4a)(audio);
          const attachmentId = await uploadBytes(chat, m4a, "IMPEX.m4a", "audio/mp4");
          // Photon refuses a voice note sent as a reply (docs, 2026-12-21; E-1220), so it never quotes his message.
          if (await delivery.sendAttachment(chat, "voice", attachmentId) !== "failed") {
            if (parts.text) await delivery.sendText(chat, parts.text);
            return;
          }
        } catch { app.logger.warn("photon_voice_reply_failed"); }
      }
      text = [parts.say, parts.text].filter(Boolean).join("\n\n");
      if (wished) text = `(I couldn't make a voice note of this one, so here it is in writing.)\n\n${text}`;
    }
    await delivery.sendText(chat, text, replyTo ? { replyTo } : {});
  }

  // Messages claimed from the inbox and held by the aggregator; acknowledged once the hub has kept them.
  const held = new Map<string, number[]>();
  const aggregator = createAggregator({
    deliver(chat, text, attachments, meta) {
      // Runs from a timer too: an error here must never take the process down.
      try {
        const ids = held.get(chat) ?? [];
        held.delete(chat);
        const said = text.replaceAll(VOICE_NOTE_PREFIX, ""); // his own words only
        // What he replied to inline goes beside his words, never in front of them (E-930).
        const quoted = text.startsWith("/") ? undefined : meta?.quoted;
        if (text === "/stop") outbox.cancelQueued(chat); // reply parts not yet handed to Photon are dropped too
        if (connector.currentChat() === chat && !stop.signal.aborted) {
          if (text.trim() || attachments) {
            const n = ++requestSeq;
            const last = meta?.messageIds.at(-1);
            if (last) { answers.set(n, last); if (answers.size > 500) answers.delete(answers.keys().next().value!); }
            const heard: ReturnType<typeof voiceMode.hear> = text.startsWith("/") ? { speak: false } : voiceMode.hear(said);
            if (heard.confirm) { void hub.send(chat, heard.confirm).catch(() => {}); ackPhotonWork(receiptFile, ids); return; }
            if (meta?.voice && heard.wish !== "never") spoken.add(chat); else if (!text.startsWith("/")) spoken.delete(chat);
            if (heard.speak) { asVoiceNote.add(n); if (asVoiceNote.size > 100) asVoiceNote.delete(asVoiceNote.values().next().value!); }
            hub.onMessage(chat, text, attachments, n, quoted);
          }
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
        const notice = app.pcControl?.takeNotice();
        if (notice) void hub.send(chat, notice).catch(() => {});
        const claimed = claimPhotonWork(receiptFile, chat, undefined, () => {
          app.logger.warn("photon_inbox_foreign", {});
          void hub.send(chat, "A message stood in my inbox that did not come from your phone. I did not act on it.").catch(() => {});
        });
        if (!claimed) break;
        const { id: rowId, work } = claimed;
        if (work.content.type === "message.read") {
          // The owner read one of IMPEX's messages (read receipts on): recorded, nothing to answer.
          if (work.parentMessageId) outbox.markRead(work.parentMessageId);
          ackPhotonWork(receiptFile, [rowId]);
          continue;
        }
        wroteAt = Date.now(); // not for a read mark: a text that got lost is not there for him to read
        if (work.content.type === "unsupported") {
          // A kind of message this line cannot read (E-625); the webhook already left signals (typing, reactions) out.
          ackPhotonWork(receiptFile, [rowId]);
          await hub.send(chat, "I got something I cannot read here (" + work.content.kind.replace(/[._-]+/g, " ") + "). On this line I can read text, voice notes, photos and files. Send what you need as one of those.").catch(() => {});
          continue;
        }
        if (work.safeword) {
          const answer = connector.safewordAnswer(work.messageId);
          // The word alone also answers the question that waits here, unless it is one that always needs his own yes.
          const asked = answer?.opened && app.safeword.access.until() ? hub.opened(chat, answer.at) : undefined;
          const line = !answer ? "I restarted just then, so full access is closed. Say it again if you still need it."
            : [answer.text, asked ? OPENED[asked] : ""].filter(Boolean).join(" ");
          await hub.send(chat, line).catch(() => {});
          if (work.content.type === "text" && !work.content.text) { ackPhotonWork(receiptFile, [rowId]); continue; }
        }
        // "/background silver": the owner's own exact command, handled here without a model call (ADR-0145 addendum).
        const backgroundAsk = work.content.type === "text" ? parseBackgroundCommand(work.content.text) : undefined;
        if (backgroundAsk) {
          ackPhotonWork(receiptFile, [rowId]);
          try {
            const { signals, spaceId, senderId } = route(chat);
            if (backgroundAsk === "help") await hub.send(chat, BACKGROUND_HELP);
            else {
              const ok = await signals.background(spaceId, senderId, backgroundAsk);
              await hub.send(chat, ok
                ? (backgroundAsk.type === "none" ? "Background cleared." : "Background set. It can take up to 30 seconds to show; reopen Messages if it does not.")
                : "Photon did not accept the background change, so nothing changed.");
            }
          } catch { /* the chat is disconnected: nothing to answer */ }
          continue;
        }
        // The answer of a shortcut on his iPhone (ADR-0316): it settles the waiting job and is never a request.
        if (work.content.type === "text" && phone.take(work.content.text)) {
          ackPhotonWork(receiptFile, [rowId]);
          continue;
        }
        newest.set(chat, work.messageId);
        let text = "";
        let attachments: Attachments | undefined;
        try {
          const { api, id, signals, spaceId, senderId } = route(chat);
          // The owner sees "Read" under his message. Keyed by the message, so a repeat never marks twice.
          void signals.markRead(spaceId, senderId, work.messageId);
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
              const words = app.safeword.clean(transcript);
              if (words !== transcript) await hub.send(chat, "I took your safeword out of that voice note. It only counts when you type it.").catch(() => {});
              if (!words.trim()) { ackPhotonWork(receiptFile, [rowId]); continue; }
              // Transcription is quoted as data so a misheard slash command cannot run directly.
              text = VOICE_NOTE_PREFIX + words;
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
        // An inline reply to one of IMPEX's own messages: the model is told which one (the sent note kept in the ledger).
        const quoted = work.parentMessageId ? outbox.quoteOf(chat, work.parentMessageId) : undefined;
        aggregator.push(chat, text, attachments, hub.asking(chat) ? "asking" : hub.busy(chat) ? "busy" : "idle",
          { messageId: work.messageId, voice: work.content.type === "voice", ...(quoted ? { quoted } : {}) });
      }
    } catch { app.logger.warn("photon_inbox_unavailable"); }
    finally { draining = false; }
    // Every 30 s, apart from intake so slow sends never hold up new messages: resend replies whose outcome was
    // unknown (same key), take back texts nobody confirmed, to send them once more, and ask Photon about accepted ones.
    if (++ticks % 15 === 0 && !retrying) {
      retrying = true;
      void (async () => {
        try {
          await delivery.retryPending(60_000); await delivery.takeBackLost(); await delivery.confirmRecent();
          const told = await delivery.noticeUndelivered(({ title, text, failed, elsewhere }) => app.notifier.notify(text, {
            title, category: failed ? "problem" : "delivery", deferrable: !failed, ...(elsewhere ? { skipChannels: ["photon"] } : {}),
          }), app.notifier.channels().some((name) => name !== "photon"));
          const owner = connector.currentChat();
          for (const outcome of ["failed", "unconfirmed"] as const) {
            if (told[outcome] && owner) app.sessionLog?.note({ channel: "photon", chat: owner, level: "owner" }, { t: "undelivered", count: told[outcome], outcome,
              detail: outcome === "failed" ? "Photon could not deliver a text" : "Photon never confirmed that a text arrived" });
          }
        }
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
    close() { leaveCalls(); clearInterval(timer); aggregator.flushAll(); stop.abort(RESTARTING); leave?.(); offerPhone(false); delete app.imessage; },
  };
}
