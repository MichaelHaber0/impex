import { spawn } from "node:child_process";
// Telegram interface: IMPEX on your phone, on the same engine as the CLI (READ.md §8).
// - Only allowlisted chat ids are served; strangers are told their chat id (for setup) and nothing else.
// - One conversation per chat, persisted (data/telegram.json maps chat -> session); /new starts over.
// - Consequential actions ask in the chat: reply "yes" to approve, anything else declines.
// - Long polling over the Bot API with fetch: no dependency, no public webhook needed.
// Conversation handling is shared with WhatsApp (src/chat/hub.ts).
import path from "node:path";
import type { App } from "../app.ts";
import { createChatHub, splitMessage } from "../chat/hub.ts";
import { runDueJobs } from "../scheduler/runner.ts";
import { pause } from "../shared/sleep.ts";

export { splitMessage };

export interface TgUpdate {
  update_id: number;
  message?: {
    message_id: number; chat: { id: number; type?: string }; from?: { id: number }; text?: string;
    /** A voice note or an audio file: transcribed when speech-to-text is available (ADR-0022). */
    voice?: { file_id: string; duration?: number; mime_type?: string };
    audio?: { file_id: string; duration?: number; mime_type?: string };
    caption?: string;
    photo?: Array<{ file_id: string; width: number; height: number; file_size?: number }>;
    document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
    video?: { file_id: string; file_name?: string; mime_type?: string };
  };
}

export interface TelegramApi {
  getUpdates(offset: number, timeoutSec: number, signal: AbortSignal): Promise<TgUpdate[]>;
  sendMessage(chatId: number, text: string): Promise<void>;
  /** Download a file Michael sent (a voice note). */
  getFile?(fileId: string, signal?: AbortSignal): Promise<{ data: Buffer; path: string }>;
  /** Send a voice note (OGG/Opus). */
  sendVoice?(chatId: number, ogg: Buffer): Promise<void>;
  /** Send a picture or document from this computer. */
  sendFile?(chatId: number, file: string, caption?: string): Promise<void>;
  /** Show "typing..." for a few seconds. */
  typing?(chatId: number): Promise<void>;
  /** The command menu shown next to the message box. */
  setCommands?(): Promise<void>;
}

export function createTelegramApi(token: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): TelegramApi {
  const scrub = (s: string) => s.split(token).join("[REDACTED]");
  async function call<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      throw new Error(scrub(`Telegram ${method} request failed: ${e instanceof Error ? e.message : String(e)}`));
    }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!data.ok) throw new Error(scrub(`Telegram ${method} failed: ${data.description ?? `HTTP ${res.status}`}`));
    return data.result as T;
  }
  return {
    getUpdates: (offset, timeoutSec, signal) => call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message"] }, signal),
    sendMessage: async (chatId, text) => {
      await call("sendMessage", { chat_id: chatId, text });
    },
    async sendVoice(chatId, ogg) {
      const form = new FormData();
      form.append("chat_id", String(chatId));
      form.append("voice", new Blob([new Uint8Array(ogg)], { type: "audio/ogg" }), "impex.ogg");
      let res: Response;
      try {
        res = await fetchFn(`https://api.telegram.org/bot${token}/sendVoice`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        throw new Error(scrub(`Telegram sendVoice request failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!data.ok) throw new Error(scrub(`Telegram sendVoice failed: ${data.description ?? `HTTP ${res.status}`}`));
    },
    async sendFile(chatId, file, caption) {
      const fsm = await import("node:fs");
      const data = fsm.readFileSync(file);
      const photo = /\.(png|jpe?g|webp)$/i.test(file) && data.length < 10 * 1024 * 1024;
      const form = new FormData();
      form.append("chat_id", String(chatId));
      if (caption) form.append("caption", caption.slice(0, 1000));
      form.append(photo ? "photo" : "document", new Blob([new Uint8Array(data)]), path.basename(file));
      let res: Response;
      try {
        res = await fetchFn(`https://api.telegram.org/bot${token}/${photo ? "sendPhoto" : "sendDocument"}`, { method: "POST", body: form, signal: AbortSignal.timeout(120_000) });
      } catch (e) {
        throw new Error(scrub(`Telegram file send failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!out.ok) throw new Error(scrub(`Telegram file send failed: ${out.description ?? `HTTP ${res.status}`}`));
    },
    typing: async (chatId) => {
      await call("sendChatAction", { chat_id: chatId, action: "typing" });
    },
    setCommands: async () => {
      await call("setMyCommands", { commands: [
        { command: "new", description: "Start a fresh conversation" },
        { command: "chats", description: "Recent conversations" },
        { command: "automations", description: "What IMPEX runs on a schedule" },
        { command: "list", description: "Your lists (to-do, groceries...)" },
        { command: "today", description: "Michael's day at a glance" },
        { command: "stop", description: "Stop what IMPEX is doing" },
        { command: "restart", description: "Restart IMPEX" },
        { command: "help", description: "What IMPEX can do here" },
      ] });
    },
    async getFile(fileId, signal) {
      const info = await call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId }, signal);
      if (!info.file_path) throw new Error("Telegram getFile returned no path.");
      if ((info.file_size ?? 0) > 20 * 1024 * 1024) throw new Error("That file is larger than 20 MB.");
      let res: Response;
      try {
        res = await fetchFn(`https://api.telegram.org/file/bot${token}/${info.file_path}`, signal ? { signal } : {});
      } catch (e) {
        throw new Error(scrub(`Telegram file download failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (!res.ok) throw new Error(`Telegram file download failed: HTTP ${res.status}`);
      return { data: Buffer.from(await res.arrayBuffer()), path: info.file_path };
    },
  };
}

export interface BotOptions {
  api: TelegramApi;
  allowedChats: ReadonlySet<number>;
  signal: AbortSignal;
  pollTimeoutSec?: number;
  /** How often to check for due scheduled tasks (default 30 s). */
  scheduleEveryMs?: number;
}

const FATAL = /unauthorized|not found|\b401\b|\b404\b/i; // bad token: retrying won't help

export async function runTelegramBot(app: App, opts: BotOptions): Promise<void> {
  const logErr = (event: string, e: unknown) => app.logger.error(event, { detail: e instanceof Error ? e.message : String(e) });
  const spokenChats = new Set<number>();
  const voiceTalk = new Map<number, number>(); // chat -> when Michael last spoke
  const summaryTimer = setInterval(() => {
    for (const [chat, at] of voiceTalk) {
      if (Date.now() - at < 180_000) continue;
      voiceTalk.delete(chat);
      hub.onMessage(chat, "Michael has finished talking with you by voice notes. Write him a short summary of that voice conversation: what he asked, what you did and the results, decisions, anything still open, and every link or address that came up.");
    }
  }, 30_000);
  summaryTimer.unref();
  opts.signal.addEventListener("abort", () => clearInterval(summaryTimer), { once: true });
  /** Speak a reply and send it as a voice note: the speech engine gives WAV, ffmpeg makes it OGG/Opus. */
  async function speakTo(chat: number, text: string): Promise<void> {
    const plain = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "the link").replace(/[*_#`>|]/g, "").slice(0, 900);
    const { audio } = await app.voice.speak(plain, opts.signal);
    await opts.api.sendVoice!(chat, await toOgg(audio));
  }
  const hub = createChatHub<number>(app, {
    name: "telegram", signal: opts.signal, mapFile: path.join(app.config.dataDir, "telegram.json"),
    sendOne: async (chat, text) => {
      // Michael spoke: the answer is spoken back as a voice note only; text only if speaking fails (ADR-0040).
      if (spokenChats.delete(chat) && opts.api.sendVoice && app.voice.speechEngine()) {
        try {
          await speakTo(chat, text);
          return;
        } catch (e) {
          logErr("telegram_voice_reply_failed", e);
        }
      }
      await opts.api.sendMessage(chat, text);
    },
    ...(opts.api.sendFile ? { sendFile: (chat: number, file: string, caption?: string) => opts.api.sendFile!(chat, file, caption) } : {}),
    ...(opts.api.typing ? { typing: (chat: number) => opts.api.typing!(chat) } : {}),
  });
  void opts.api.setCommands?.().catch((e) => logErr("telegram_commands_failed", e));
  const inbox = path.join(path.resolve("workspace"), "inbox");
  /** A photo is shown to the model; any other file is saved to workspace/inbox and its path handed to IMPEX. */
  async function received(chat: number, m: NonNullable<TgUpdate["message"]>): Promise<void> {
    try {
      const fsm = await import("node:fs");
      const photo = m.photo?.length ? m.photo[m.photo.length - 1]! : undefined;
      const doc = m.document ?? m.video;
      const fileId = photo?.file_id ?? doc!.file_id;
      const file = await opts.api.getFile!(fileId, opts.signal);
      const mime = photo ? "image/jpeg" : (doc?.mime_type ?? "");
      fsm.mkdirSync(inbox, { recursive: true });
      const name = (doc && "file_name" in doc && doc.file_name ? doc.file_name : path.basename(file.path)).replace(/[^\w.\- ]/g, "_");
      const saved = path.join(inbox, `${Date.now().toString(36)}-${name}`);
      fsm.writeFileSync(saved, file.data);
      const image = /^image\/(png|jpeg|webp|gif)$/.test(mime) && file.data.length < 5 * 1024 * 1024
        ? { mediaType: mime as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: file.data.toString("base64") } : undefined;
      hub.onMessage(chat, m.caption?.trim() ?? "", { ...(image ? { images: [image] } : {}), files: [saved] });
    } catch (e) {
      logErr("telegram_file_failed", e);
      await send(chat, `I could not get that file: ${app.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
    }
  }
  const send = hub.send;
  const strangersTold = new Set<number>();

  // Scheduled tasks: checked between polls; results go to the job's chat or the first allowed chat.
  const defaultChat = [...opts.allowedChats].find((c) => c > 0) ?? [...opts.allowedChats][0];
  // Michael's own chat is also how IMPEX reaches him unasked, and where background work asks for approval (ADR-0020).
  const leave = defaultChat === undefined ? undefined : app.notifier.addChannel({
    name: "telegram", priority: 10, kind: "push",
    send: async (text, { title }) => {
      for (const part of splitMessage(title ? `${title}\n\n${text}` : text)) await opts.api.sendMessage(defaultChat, part);
    },
    ask: (req) => hub.askApproval(defaultChat, req),
  });

  /** A voice note becomes the text Michael spoke; he is shown what was heard, so a mishearing is visible. */
  async function heard(chat: number, fileId: string, mime: string | undefined): Promise<void> {
    try {
      const file = await opts.api.getFile!(fileId, opts.signal);
      const type = mime ?? (file.path.endsWith(".oga") || file.path.endsWith(".ogg") ? "audio/ogg" : "audio/mpeg");
      const text = await app.voice.transcribe(file.data, type, opts.signal);
      if (!text) return void (await send(chat, "I could not make out any words in that recording."));
      if (!(opts.api.sendVoice && app.voice.speechEngine())) await send(chat, `Heard: ${text}`);
      spokenChats.add(chat);
      voiceTalk.set(chat, Date.now());
      hub.onMessage(chat, text);
    } catch (e) {
      logErr("telegram_voice_failed", e);
      await send(chat, `I could not listen to that: ${app.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
    }
  }
  let lastScheduleCheck = 0;
  let scheduleRun: Promise<unknown> | undefined;
  function checkSchedule(): void {
    if (scheduleRun || defaultChat === undefined || Date.now() - lastScheduleCheck < (opts.scheduleEveryMs ?? 30_000)) return;
    lastScheduleCheck = Date.now();
    scheduleRun = runDueJobs(app, app.schedule, {
      signal: opts.signal,
      deliver: (job, text) => send(job.chatId ?? defaultChat, text),
      approve: (job, req) => hub.askApproval(job.chatId ?? defaultChat, req),
    })
      .catch((e) => logErr("schedule_run_failed", e))
      .finally(() => (scheduleRun = undefined));
  }

  let offset = 0;
  while (!opts.signal.aborted) {
    checkSchedule();
    let updates: TgUpdate[];
    try {
      updates = await opts.api.getUpdates(offset, opts.pollTimeoutSec ?? 30, opts.signal);
    } catch (e) {
      if (opts.signal.aborted) break;
      const msg = e instanceof Error ? e.message : String(e);
      if (FATAL.test(msg)) throw new Error(`${msg} (check TELEGRAM_BOT_TOKEN)`);
      app.logger.warn("telegram_poll_failed", { detail: msg });
      await pause(5_000, opts.signal);
      continue;
    }
    for (const u of updates) {
      offset = Math.max(offset, u.update_id + 1);
      const m = u.message;
      if (!m) continue;
      const chat = m.chat.id;
      // Both the chat and the sender must be allowed (a group id alone would trust every member).
      const allowed = opts.allowedChats.has(chat) && m.from !== undefined && opts.allowedChats.has(m.from.id);
      if (!allowed) {
        if (!strangersTold.has(chat)) {
          strangersTold.add(chat);
          app.logger.warn("telegram_stranger", { chat });
          void send(chat, `This IMPEX bot is private. Your chat id is ${chat}; the owner can add it to IMPEX_TELEGRAM_CHAT_IDS.`);
        }
        continue;
      }
      const text = m.text?.trim();
      if (!text) {
        const sound = m.voice ?? m.audio;
        if (sound && opts.api.getFile && app.voice.canTranscribe()) void heard(chat, sound.file_id, sound.mime_type);
        else if ((m.photo?.length || m.document || m.video) && opts.api.getFile) void received(chat, m);
        else void send(chat, sound ? "I cannot listen to voice messages in this setup (speech-to-text needs GROQ_API_KEY). Please type it." : "I can't open that kind of message. Send text, a voice note, a photo or a file.");
        continue;
      }
      hub.onMessage(chat, text);
    }
  }
  await hub.idle();
  await scheduleRun;
  leave?.();
}

function toOgg(audio: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-loglevel", "error", "-i", "pipe:0", "-c:a", "libopus", "-b:a", "32k", "-f", "ogg", "pipe:1"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    ff.stdout.on("data", (c: Buffer) => out.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 && out.length ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exit ${code}`))));
    ff.stdin.end(audio);
  });
}
