import { readStart } from "../shared/read-start.ts";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
// Telegram interface: IMPEX on your phone, on the same engine as the CLI (READ.md §8).
// - Only allowlisted chat ids are served; strangers are told their chat id (for setup) and nothing else.
// - One conversation per chat, persisted (data/telegram.json maps chat -> session); /new starts over.
// - Consequential actions ask in the chat: reply "yes" to approve, anything else declines.
// - Long polling over the Bot API with fetch: no dependency, no public webhook needed.
// Conversation handling is shared with WhatsApp (src/chat/hub.ts).
import path from "node:path";
import type { App } from "../app.ts";
import { createChatHub, splitMessage } from "../chat/hub.ts";
import { holdForwarded, inboxFor } from "../chat/forwarded.ts";
import { runDueJobs, reminderText } from "../scheduler/runner.ts";
import { pause } from "../shared/sleep.ts";
import { statusReport } from "../cli/commands.ts";
import { renderModels } from "../models/tools.ts";
import { redact } from "../shared/logger.ts";
import type { Quoted } from "../shared/quoted.ts";
import { speakWhole } from "../voice/speak-long.ts";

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
    /** Set on a message Michael forwarded: its words are someone else's (E-456). Bot API 7+ sends `forward_origin`; older fields still come. */
    forward_origin?: unknown; forward_from?: unknown; forward_from_chat?: unknown; forward_sender_name?: string; forward_date?: number; forward_signature?: string;
    /** The message this one is a reply to. */
    reply_to_message?: { message_id: number; from?: { id: number; is_bot?: boolean }; text?: string; caption?: string };
  };
  /** Someone changed their reaction to a message (needs "message_reaction" in allowed_updates). */
  message_reaction?: {
    chat: { id: number; type?: string }; message_id: number; user?: { id: number };
    old_reaction?: Array<{ type: string; emoji?: string }>;
    new_reaction?: Array<{ type: string; emoji?: string }>;
  };
}

export interface TelegramApi {
  getUpdates(offset: number, timeoutSec: number, signal: AbortSignal): Promise<TgUpdate[]>;
  /** Resolves to the sent message's id when the API gives one. */
  sendMessage(chatId: number, text: string): Promise<number | void>;
  /** React to a message with an emoji (Telegram accepts only its own set of reaction emoji). */
  setReaction?(chatId: number, messageId: number, emoji: string): Promise<void>;
  /** Delete an incoming private message before handling credentials from it. */
  deleteMessage?(chatId: number, messageId: number): Promise<void>;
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
  /** How many messages wait unread at Telegram. Asking does not disturb another copy's long poll (getUpdates would). */
  pendingUpdates?(signal?: AbortSignal): Promise<number>;
}

/** Asked of IMPEX itself when he has stopped talking: no words of his (src/memory/talk.ts leaves it out of what he said). */
export const AFTER_VOICE_NOTES = "Michael has finished talking with you by voice notes. Write him a short summary of that voice conversation: what he asked, what you did and the results, decisions, anything still open, and every link or address that came up.";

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
    getUpdates: (offset, timeoutSec, signal) => call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutSec, allowed_updates: ["message", "message_reaction"] }, signal),
    sendMessage: async (chatId, text) => {
      const sent = await call<{ message_id?: number } | undefined>("sendMessage", { chat_id: chatId, text });
      return sent?.message_id;
    },
    setReaction: async (chatId, messageId, emoji) => {
      await call("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji }] });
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
      const { data, more } = readStart(file, 50 * 1024 * 1024);
      if (more) throw new Error("That file is larger than 50 MB.");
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
    pendingUpdates: async (signal) => Number((await call<{ pending_update_count?: number }>("getWebhookInfo", {}, signal))?.pending_update_count) || 0,
    setCommands: async () => {
      await call("setMyCommands", { commands: [
        { command: "new", description: "Start a fresh conversation" },
        { command: "chats", description: "Recent conversations" },
        { command: "deleted", description: "Deleted conversations; /restore N brings one back" },
        { command: "history", description: "What IMPEX did today" },
        { command: "automations", description: "What IMPEX runs on a schedule" },
        { command: "status", description: "System, model and budget status" },
        { command: "screen", description: "A picture of IMPEX's browser right now" },
        { command: "browse", description: "Open a site or Google search in IMPEX's browser" },
        { command: "tools", description: "Available tools and capabilities" },
        { command: "models", description: "Models in the rotation" },
        { command: "goals", description: "Background goals" },
        { command: "connections", description: "Connected services" },
        { command: "settings", description: "Runtime settings" },
        { command: "autonomy", description: "Change IMPEX approval mode" },
        { command: "vault", description: "Lock or unlock private credentials" },
        { command: "secret", description: "Store or retrieve a vault secret" },
        { command: "key", description: "Activate a model provider API key" },
        { command: "answer", description: "Answer a question IMPEX is waiting on" },
        { command: "list", description: "Your lists (to-do, groceries...)" },
        { command: "today", description: "Michael's day at a glance" },
        { command: "stop", description: "Stop what IMPEX is doing" },
        { command: "restart", description: "Restart IMPEX" },
        { command: "help", description: "What IMPEX can do here" },
      ] });
    },
    deleteMessage: async (chatId, messageId) => { await call("deleteMessage", { chat_id: chatId, message_id: messageId }); },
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
  /** How often to check for due scheduled tasks (default 5 s, also while a poll is waiting). */
  scheduleEveryMs?: number;
  /** Wait after a poll failure (default 5 s) and after a Conflict from another bot copy (default 60 s). */
  retryMs?: number;
  conflictRetryMs?: number;
  /**
   * Which copy answers when two IMPEX copies hold the same bot (bug B-08: the PC and the server split Michael's
   * messages between them). `primary` (default) keeps polling. `standby` steps back at a Conflict and takes over
   * only when messages sit unread, which means the primary has stopped.
   */
  role?: TelegramRole;
  /** Standby: how often to look for unread messages (default 20 s) and how many looks in a row mean the primary is gone (default 3). */
  standbyProbeMs?: number;
  standbyProbes?: number;
  /** Where received files and held forwarded messages are saved (default `workspace/inbox`). */
  inboxDir?: string;
  /** Encodes a spoken reply as OGG/Opus (tests pass a stub; the default uses ffmpeg). */
  encodeVoice?: (audio: Buffer) => Promise<Buffer>;
}

/** About a minute of speech: more than that is read faster than it is heard. */
const SPOKEN_CHARS = 900;

/** A message Michael forwarded: Telegram marks it with a forward field, whichever Bot API version made it (E-456). */
export function isForwarded(m: NonNullable<TgUpdate["message"]>): boolean {
  return m.forward_origin !== undefined || m.forward_from !== undefined || m.forward_from_chat !== undefined
    || m.forward_sender_name !== undefined || m.forward_date !== undefined || m.forward_signature !== undefined;
}

export type TelegramRole = "primary" | "standby";

/**
 * The role of this copy: IMPEX_TELEGRAM_ROLE when set; otherwise the always-on server (it has IMPEX_PUBLIC_URL) is
 * the primary, and a PC that knows of a server (IMPEX_SYNC_HOST) stands by for it. A copy on its own is the primary.
 */
export function telegramRole(env: Record<string, string | undefined> = process.env): TelegramRole {
  const set = env.IMPEX_TELEGRAM_ROLE?.trim().toLowerCase();
  if (set === "primary" || set === "standby") return set;
  if (env.IMPEX_PUBLIC_URL?.trim()) return "primary";
  return env.IMPEX_SYNC_HOST?.trim() ? "standby" : "primary";
}

const FATAL = /unauthorized|not found|\b401\b|\b404\b/i; // bad token: retrying won't help
/** Another process polls with the same token (2026-11-25: two IMPEX copies split the chats between them). */
const CONFLICT = /Conflict: terminated by other getUpdates/i;

/** Telegram's instructions for the model: what this channel can do, stated as facts so it never invents limits or settings. */
export const TELEGRAM_INSTRUCTIONS =
  "This request came from Telegram and is running on the always-on server. You are talking to Michael in Telegram right now: your reply IS the Telegram message. " +
  "To send him a file or image, put its full path in your reply and it is attached. Never say you have no Telegram ability. " +
  "Never describe settings, commands or toggles you did not read in code or tool output. " +
  "Use server tools directly for server-capable work such as web/API requests, image generation and creating files. " +
  "The server has its own code, file, command and self-edit tools (code_search, read_code, edit_code, shell, git, read_file, run_command, self_info, self_check, self_restart; load their group first): use them for IMPEX's own code and the server's files, so this works with the PC off. " +
  "Use pc_do only if Michael explicitly needs a Windows desktop app, a file stored only on that PC, its screen or its signed-in browser. Never hand a server task to the PC. Attach created files in this Telegram chat. " +
  "To react to his message with an emoji, put [react:EMOJI] in your reply (e.g. [react:👍]); when he asks only for a reaction, the marker alone is the whole reply and no text is sent. " +
  "Michael said not to text him on Telegram on your own until he says so (2026-11-26): reminders and notify_michael messages go to the IMPEX app and phone notifications, not this chat; tell him that when he sets one. " +
  "Never start a reply by quoting or repeating his message.";

/** What a model is told of a message that showed him a value from the vault. */
const SECRET_SHOWN = "(a secret from his vault, shown to him alone: its value reaches no model)";

export async function runTelegramBot(app: App, opts: BotOptions): Promise<void> {
  const logErr = (event: string, e: unknown) => app.logger.error(event, { detail: e instanceof Error ? e.message : String(e) });
  const spokenChats = new Set<number>();
  const voiceTalk = new Map<number, number>(); // chat -> when Michael last spoke
  const summaryTimer = setInterval(() => {
    for (const [chat, at] of voiceTalk) {
      if (Date.now() - at < 180_000 || hub.busy(chat)) continue; // this text is IMPEX's own: never the answer to a question that waits (E-1410)
      voiceTalk.delete(chat);
      hub.onMessage(chat, AFTER_VOICE_NOTES);
    }
  }, 30_000);
  summaryTimer.unref();
  opts.signal.addEventListener("abort", () => clearInterval(summaryTimer), { once: true });
  /** Speak a reply and send it as a voice note: the speech engine gives WAV, ffmpeg makes it OGG/Opus. A long one also comes in writing (E-1482). */
  async function speakTo(chat: number, text: string): Promise<void> {
    const plain = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "the link").replace(/[*_#`>|]/g, "").trim();
    const long = plain.length > SPOKEN_CHARS;
    const { audio } = await speakWhole(app.voice, long ? `${plain.slice(0, SPOKEN_CHARS).replace(/\s+\S*$/, "")}... I wrote the rest down for you.` : plain, opts.signal);
    await opts.api.sendVoice!(chat, await (opts.encodeVoice ?? toOgg)(audio));
    if (long) await opts.api.sendMessage(chat, text);
  }
  // What "/secret get" shows is for his eyes: an inline reply or a reaction to it is told to IMPEX without the value (E-444).
  // The chats where one is being shown right now, and the messages that showed one: those are kept with the offset.
  const showingSecret = new Set<number>(), secretsShown = new Set<string>();
  const hub = createChatHub<number>(app, {
    ...(app.sessionLog ? { sessionLog: app.sessionLog } : {}),
    name: "telegram", signal: opts.signal, mapFile: path.join(app.config.dataDir, "telegram.json"),
    queueFile: path.join(app.config.dataDir, "telegram-queue.json"),
    taskInstructions: TELEGRAM_INSTRUCTIONS,
    ...(app.pcControl ? { control: (text: string) => app.pcControl!.command(text) } : {}),
    sendOne: async (chat, text) => {
      const at = Date.now(), fromVault = showingSecret.has(chat);
      const id = await (fromVault ? opts.api.sendMessage(chat, text) : sendText(chat, text)); // never read aloud
      if (typeof id !== "number") return;
      if (fromVault) secretsShown.add(`${chat}:${id}`);
      else remember(chat, id, text, at);
    },
    ...(opts.api.deleteMessage ? { unsend: (chat: number, messageId: number) => opts.api.deleteMessage!(chat, messageId) } : {}),
    ...(opts.api.setReaction ? { react: (chat: number, messageId: number, emoji: string) => opts.api.setReaction!(chat, messageId, emoji) } : {}),
    ...(opts.api.sendFile ? { sendFile: (chat: number, file: string, caption?: string) => opts.api.sendFile!(chat, file, caption) } : {}),
    ...(opts.api.typing ? { typing: (chat: number) => opts.api.typing!(chat) } : {}),
  });
  async function sendText(chat: number, text: string): Promise<number | void> {
    // Michael spoke: the answer is spoken back as a voice note only; text only if speaking fails (ADR-0040).
    if (spokenChats.delete(chat) && opts.api.sendVoice && app.voice.speechEngine()) {
      try {
        await speakTo(chat, text);
        return;
      } catch (e) {
        logErr("telegram_voice_reply_failed", e);
      }
    }
    return opts.api.sendMessage(chat, text);
  }
  // What IMPEX recently said, so a reaction to it can be told to IMPEX with the words it reacts to.
  const recentSent = new Map<string, { said: string; at: number }>();
  function remember(chat: number, id: number, text: string, at: number): void {
    recentSent.set(`${chat}:${id}`, { said: text.replace(/\s+/g, " ").slice(0, 160), at });
    if (recentSent.size > 200) recentSent.delete(recentSent.keys().next().value!);
  }
  /** Does this message show a value from the vault? One that the other copy of IMPEX sent is known by the value, while the vault is open. */
  function showsSecret(chat: number, id: number, text = ""): boolean {
    if (secretsShown.has(`${chat}:${id}`)) return true;
    const t = text.trim();
    if (!t || app.vault.state() !== "unlocked") return false;
    try {
      return app.vault.list().some((name) => {
        const value = app.vault.get(name)?.trim() ?? "";
        return value.length > 3 && (t.includes(value) || (t.length > 7 && value.includes(t))); // a long one comes in parts
      });
    } catch { return true; } // it locked itself in between
  }
  /** The IMPEX message this one is a reply to: one it remembers sending, or (after a restart) one from the bot in this private chat. */
  function pointsAt(m: NonNullable<TgUpdate["message"]>): Quoted[] | undefined {
    const to = m.reply_to_message;
    const known = to && recentSent.get(`${m.chat.id}:${to.message_id}`);
    const said = known !== undefined || (to?.from?.is_bot && m.chat.id === m.from?.id) ? (to?.text ?? to?.caption ?? known?.said) : undefined;
    if (!said) return undefined;
    return [showsSecret(m.chat.id, to!.message_id, said) ? { said: SECRET_SHOWN } : { said, ...(known ? { at: known.at } : {}) }];
  }
  void opts.api.setCommands?.().catch((e) => logErr("telegram_commands_failed", e));
  const inbox = opts.inboxDir ?? path.join(path.resolve("workspace"), "inbox");
  /** A photo is shown to the model; any other file is saved to workspace/inbox and its path handed to IMPEX. */
  async function received(chat: number, m: NonNullable<TgUpdate["message"]>): Promise<void> {
    try {
      const fsm = await import("node:fs");
      const photo = m.photo?.length ? m.photo[m.photo.length - 1]! : undefined;
      const doc = m.document ?? m.video;
      const fileId = photo?.file_id ?? doc!.file_id;
      const file = await opts.api.getFile!(fileId, opts.signal);
      const mime = photo ? "image/jpeg" : (doc?.mime_type ?? "");
      const folder = inboxFor(inbox, isForwarded(m));
      fsm.mkdirSync(folder, { recursive: true });
      const name = (doc && "file_name" in doc && doc.file_name ? doc.file_name : path.basename(file.path)).replace(/[^\w.\- ]/g, "_");
      const saved = path.join(folder, `${Date.now().toString(36)}-${name}`);
      fsm.writeFileSync(saved, file.data);
      const image = /^image\/(png|jpeg|webp|gif)$/.test(mime) && file.data.length < 5 * 1024 * 1024
        ? { mediaType: mime as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: file.data.toString("base64") } : undefined;
      // A forwarded file's caption is someone else's words: held in a file, never the request (E-456).
      const held = isForwarded(m) && m.caption?.trim() ? holdForwarded(inbox, app.safeword.clean(m.caption.trim())) : undefined;
      hub.onMessage(chat, held?.text ?? m.caption?.trim() ?? "", { ...(image ? { images: [image] } : {}), files: [saved, ...(held?.attachments.files ?? [])] }, m.message_id, pointsAt(m));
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

  const HELP = [
    "IMPEX uses the same agent and tools here as in the desktop app. Ask naturally; tool groups load on demand to keep model calls smaller.",
    "Send text, voice notes, photos or files. Actions that change things keep IMPEX's normal approval rules.",
    "/new · /chats · /switch N · /deleted · /restore N · /history · /stop · /reset",
    "/status · /tools · /models · /goals · /connections · /automations · /today · /list",
    "/screen (see IMPEX's browser) · /browse <site or search>",
    "/settings · /autonomy ask|auto|full confirm",
    "/vault create <long passphrase> · /vault unlock <passphrase> · /vault lock · /vault remember · /vault forget",
    "/secret set <name> <value> · /secret list · /secret get <name> · /secret delete <name>",
    "Unlock the vault first, then /key <provider> <api key> activates the provider and stores its key encrypted. Use /key pollinations <api key> for Telegram image generation.",
    "Credential commands are private-chat only and deleted before processing. Send /help for this list.",
  ].join("\n");

  async function privateCommand(chat: number, message: NonNullable<TgUpdate["message"]>, raw: string): Promise<boolean> {
    if (!/^\/(?:vault|secret|key)(?:@\w+)?(?:\s|$)/i.test(raw)) return false;
    if (message.chat.type !== "private") {
      await send(chat, "For security, credential commands work only in a private chat with IMPEX. Delete this message and resend it privately.");
      return true;
    }
    if (!opts.api.deleteMessage) {
      await send(chat, "Credential commands are disabled because the bot cannot delete the submitted message. Use the desktop app's Models or Connections setup.");
      return true;
    }
    try { await opts.api.deleteMessage(chat, message.message_id); }
    catch {
      await send(chat, "Telegram could not delete that message, so I ignored it. Try again in a private chat.");
      return true;
    }

    const line = raw.trimStart();
    const vault = /^\/vault(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(line);
    if (vault) {
      const args = (vault[1] ?? "").replace(/^[ \t]+/, "");
      const space = args.search(/\s/);
      const action = space < 0 ? args.toLowerCase() : args.slice(0, space).toLowerCase();
      const phrase = space < 0 ? "" : args.slice(space + 1).replace(/^[ \t]+/, "");
      try {
        if ((action === "create" || action === "unlock") && !app.config.vaultChatUnlock) await send(chat, "The passphrase is not taken in chats here (IMPEX_VAULT_CHAT_UNLOCK=off). Type it in the IMPEX window, under Settings, Vault.");
        else if (action === "create" && phrase) { const n = app.vault.create(phrase); await send(chat, `Encrypted vault created and unlocked (${n} secrets). Keep the passphrase safe; it cannot be recovered.`); }
        else if (action === "unlock" && phrase) { const n = app.vault.unlock(phrase); const active = await app.activateVaultKeys(); await send(chat, `Vault unlocked (${n} secrets); ${active} saved model provider${active === 1 ? "" : "s"} activated.`); }
        else if (action === "lock" && !phrase) { app.vault.lock(); await send(chat, "Vault locked."); }
        else if (action === "status" && !phrase) await send(chat, `Vault: ${app.vault.state()}${app.vault.remembered() ? ", remembered on this device" : ""}.`);
        else if (action === "remember" && !phrase) { app.vault.remember(); await send(chat, "This device will open the vault by itself after a restart: its key is sealed to this Windows account. Any program running as this user could read the vault, so use /vault forget on a PC you share. Other devices still need the passphrase once."); }
        else if (action === "forget" && !phrase) { app.vault.forget(); await send(chat, "This device no longer opens the vault by itself; it asks for the passphrase after a restart."); }
        else await send(chat, "Use /vault create <passphrase>, /vault unlock <passphrase>, /vault lock, /vault remember, /vault forget, or /vault status. Passphrases need at least 12 characters.");
      } catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }

    const key = /^\/key(?:@\w+)?\s+(\S+)\s+([\s\S]+)$/i.exec(line);
    if (/^\/key(?:@\w+)?(?:\s|$)/i.test(line)) {
      if (!key) { await send(chat, "Unlock the vault first, then use /key <provider> <api key>. The key is encrypted and never sent to the model."); return true; }
      try {
        const result = await app.addVaultKey(key[1]!.toLowerCase(), key[2]!.trim());
        await send(chat, result.ok ? `${key[1]} is enabled (${result.models.length} models). The key is encrypted in the vault and was not sent to the model.` : result.error);
      } catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }

    const secret = /^\/secret(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(line);
    if (!secret) return true;
    const args = secret[1] ?? "";
    if (/^\s*list\s*$/i.test(args)) {
      try { const names = app.vault.list(); await send(chat, names.length ? `Vault secrets:\n${names.map((n) => `• ${n}`).join("\n")}` : "The vault is empty."); }
      catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }
    const set = /^\s*set\s+(\S+)\s+([\s\S]+)$/i.exec(args);
    if (set) {
      try { app.vault.put(set[1]!, set[2]!); await send(chat, `Saved "${set[1]!.toLowerCase()}" in the encrypted vault.`); }
      catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }
    const get = /^\s*get\s+(\S+)\s*$/i.exec(args);
    if (get) {
      try {
        const value = app.vault.get(get[1]!);
        if (value !== undefined) showingSecret.add(chat);
        await send(chat, value ?? `No secret named "${get[1]}".`);
      } catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      finally { showingSecret.delete(chat); }
      return true;
    }
    const remove = /^\s*(?:delete|remove)\s+(\S+)\s*$/i.exec(args);
    if (remove) {
      try { await send(chat, app.vault.remove(remove[1]!) ? `Deleted "${remove[1]}".` : `No secret named "${remove[1]}".`); }
      catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }
    await send(chat, "Use /secret set <name> <value>, /secret list, /secret get <name>, or /secret delete <name>.");
    return true;
  }

  async function adminCommand(chat: number, text: string): Promise<boolean> {
    const cmd = text.trim().toLowerCase();
    if (cmd === "/start" || cmd === "/help") { await send(chat, HELP); return true; }
    if (cmd === "/status") { await send(chat, statusReport(app)); return true; }
    // IMPEX's own browser, seen from Telegram (the Browser panel's picture): /screen, or /browse <site or search>.
    const browse = /^\/(screen|browse)(?:@\w+)?(?:\s+([\s\S]+))?$/i.exec(text.trim());
    if (browse) {
      if (!opts.api.sendFile) { await send(chat, "This chat cannot receive pictures."); return true; }
      try {
        if (browse[1]!.toLowerCase() === "browse") {
          if (!browse[2]?.trim()) { await send(chat, "Use /browse <web address or search words>."); return true; }
          await app.browser.act({ do: "go", to: browse[2].trim() });
          await new Promise((r) => setTimeout(r, 2500)); // let the page draw
        }
        const frame = await app.browser.frame();
        const dir = path.join(path.resolve("workspace"), "telegram");
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `browser-${Date.now()}.jpg`);
        fs.writeFileSync(file, frame.jpeg);
        await opts.api.sendFile(chat, file, `${frame.title || "IMPEX's browser"}\n${frame.url}`.slice(0, 900));
      } catch (e) { await send(chat, `I could not show the browser: ${app.logger.redact(e instanceof Error ? e.message : String(e))}`); }
      return true;
    }
    if (cmd === "/tools") {
      const groups = app.tools.groups();
      const report = [`${app.tools.specs().length} tools are available. Relevant groups load on demand to save credits.`, ...groups.map((g) => `• ${g.name} (${g.tools.length}): ${g.description}`), "Ask for any capability in plain language, or mention its group name."];
      await send(chat, report.join("\n"));
      return true;
    }
    if (cmd === "/models") { await send(chat, renderModels(app.models(), app.modelProviders())); return true; }
    if (cmd === "/goals") {
      const goals = app.goals.list();
      await send(chat, goals.length ? goals.slice(0, 30).map((g) => `• ${g.title} — ${g.status}${g.needs ? `: needs ${g.needs}` : g.notes ? `: ${g.notes}` : ""}`).join("\n") : "No background goals.");
      return true;
    }
    if (cmd === "/connections") {
      const connections = app.connections.list();
      await send(chat, connections.length ? connections.map((c) => `• ${c.title} (${c.name}): ${c.status}${c.status === "connected" ? `, ${c.tools} tools` : c.error ? ` — ${c.error}` : ""}${c.signInUrl ? `\n  Sign in: ${c.signInUrl}` : ""}`).join("\n") : "No connections yet. Ask me to connect to a service by name.");
      return true;
    }
    if (cmd === "/settings") {
      const settings = app.settings.get();
      await send(chat, [
        `Autonomy: ${app.autonomy()} (default: ${app.config.autonomy})`,
        `Voice replies: ${settings.speakReplies === false ? "off" : "on"}; desktop notifications: ${settings.speakNotifications === true ? "spoken" : "quiet"}`,
        `Wake listening: ${settings.alwaysListen === true ? "on" : "off"}; wake words: ${(settings.wakeWords ?? ["impex"]).join(", ")}`,
        `Dictation auto-send: ${settings.dictationSend === true ? "on" : "off"}`,
        "Use /autonomy ask, /autonomy auto, or /autonomy full confirm.",
      ].join("\n"));
      return true;
    }
    const autonomy = /^\/autonomy(?:@\w+)?(?:\s+(ask|auto|full)(?:\s+(confirm))?)?$/i.exec(text.trim());
    if (autonomy) {
      const level = autonomy[1]?.toLowerCase();
      if (!level) { await send(chat, `Current autonomy: ${app.autonomy()}. Use /autonomy ask, /autonomy auto, or /autonomy full confirm.`); return true; }
      if (level === "full" && autonomy[2]?.toLowerCase() !== "confirm") {
        await send(chat, "Full autonomy disables approval prompts for consequential actions. To switch it on, send /autonomy full confirm.");
        return true;
      }
      try {
        app.settings.set({ autonomy: level });
        app.logger.warn("autonomy_changed", { level: app.autonomy() });
        await send(chat, `Autonomy set to ${app.autonomy()}.`);
      } catch (e) { await send(chat, app.logger.redact(e instanceof Error ? e.message : String(e))); }
      return true;
    }
    const answer = /^\/answer(?:@\w+)?\s+(p_[\da-f]+)\s+([\s\S]+)$/i.exec(text.trim());
    if (answer) {
      const accepted = app.prompts.answer(answer[1]!, answer[2]!);
      await send(chat, accepted ? "Sent your answer to the waiting task." : "That question has expired or was already answered.");
      return true;
    }
    return false;
  }

  /** A voice note becomes the text Michael spoke; he is shown what was heard, so a mishearing is visible. */
  async function heard(chat: number, fileId: string, mime: string | undefined, messageId?: number, forwarded = false, quoted?: Quoted[]): Promise<void> {
    try {
      const file = await opts.api.getFile!(fileId, opts.signal);
      const type = mime ?? (file.path.endsWith(".oga") || file.path.endsWith(".ogg") ? "audio/ogg" : "audio/mpeg");
      const text = await app.voice.transcribe(file.data, type, opts.signal);
      if (!text) return void (await send(chat, "I could not make out any words in that recording."));
      if (forwarded) { // someone else's voice note: what was said is held, not Michael's request (E-456)
        const held = holdForwarded(inbox, app.safeword.clean(text));
        return hub.onMessage(chat, held.text, held.attachments, messageId);
      }
      if (!(opts.api.sendVoice && app.voice.speechEngine())) await send(chat, `Heard: ${app.safeword.clean(text) || "your safeword"}`);
      spokenChats.add(chat);
      voiceTalk.set(chat, Date.now());
      hub.onMessage(chat, text, undefined, messageId, quoted);
    } catch (e) {
      logErr("telegram_voice_failed", e);
      await send(chat, `I could not listen to that: ${app.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
    }
  }
  let lastScheduleCheck = 0;
  let scheduleRun: Promise<unknown> | undefined;
  function checkSchedule(): void {
    if (scheduleRun || defaultChat === undefined || Date.now() - lastScheduleCheck < (opts.scheduleEveryMs ?? 5_000)) return;
    lastScheduleCheck = Date.now();
    scheduleRun = runDueJobs(app, app.schedule, {
      signal: opts.signal,
      covers: ["telegram"],
      // Scheduled results always go to the IMPEX app (inbox and phone notification, done by the runner). Reminders stay
      // there: "DONT TEXT ME ON TELEGRAM UNTIL I SAY SO" (Michael, 2026-11-26). A task set up from Telegram still
      // reports there. IMPEX_SCHEDULE_TO_TELEGRAM=on sends every result to Telegram too.
      deliver: async (job, text) => {
        if (!reminderText(job) && (job.chatId !== undefined || process.env.IMPEX_SCHEDULE_TO_TELEGRAM === "on")) await send(job.chatId ?? defaultChat, text);
      },
      approve: (job, req) => {
        req.context ??= `the scheduled task "${job.objective.replace(/\s+/g, " ").slice(0, 60)}"`;
        return hub.askApproval(job.chatId ?? defaultChat, req);
      },
    })
      .catch((e) => logErr("schedule_run_failed", e))
      .finally(() => (scheduleRun = undefined));
  }
  // A long poll waits up to 30 s, so the schedule also has its own clock: a reminder "in 25 seconds" is on time.
  const scheduleTimer = setInterval(checkSchedule, opts.scheduleEveryMs ?? 5_000);
  scheduleTimer.unref();
  opts.signal.addEventListener("abort", () => clearInterval(scheduleTimer), { once: true });
  let conflictTold = false;
  let conflicts = 0;
  const role: TelegramRole = opts.role ?? "primary";
  let standbyTold = false;
  /**
   * Another copy answers Telegram: stop polling (every poll of ours cuts its poll off) and watch for unread messages.
   * `atStart`: a standby copy begins here, without polling at all (F-6), and says nothing: no other copy was seen yet.
   */
  async function standBy(atStart = false): Promise<void> {
    app.logger.info("telegram_standby", atStart ? { atStart } : {});
    if (!standbyTold && !atStart) {
      standbyTold = true;
      void app.notifier.notify("Another IMPEX copy is answering Telegram with the same bot, so this copy has stopped listening there and stands by. It takes over by itself if that copy stops.", { title: "IMPEX", kind: "message" }).catch(() => {});
    }
    const need = opts.standbyProbes ?? 3;
    for (let unread = 0; !opts.signal.aborted;) {
      await pause(opts.standbyProbeMs ?? 20_000, opts.signal);
      if (opts.signal.aborted) return;
      try {
        unread = (await opts.api.pendingUpdates!(opts.signal)) > 0 ? unread + 1 : 0;
      } catch {
        continue; // offline: neither copy can know; look again
      }
      if (unread >= need) {
        app.logger.warn("telegram_takeover", { unreadLooks: unread });
        return;
      }
    }
  }

  const offsetFile = path.join(app.config.dataDir, "telegram-offset.json");
  let offset = 0;
  try {
    const saved = JSON.parse(fs.readFileSync(offsetFile, "utf8")) as { offset?: unknown; secretsShown?: unknown };
    if (Number.isSafeInteger(saved.offset) && (saved.offset as number) >= 0) offset = saved.offset as number;
    if (Array.isArray(saved.secretsShown)) for (const at of saved.secretsShown) if (typeof at === "string") secretsShown.add(at);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") app.logger.warn("telegram_offset_unreadable", { detail: e instanceof Error ? e.message : String(e) });
  }
  function saveOffset(next: number): void {
    const temp = `${offsetFile}.tmp`;
    try {
      fs.mkdirSync(app.config.dataDir, { recursive: true });
      fs.writeFileSync(temp, JSON.stringify({ offset: next, ...(secretsShown.size ? { secretsShown: [...secretsShown].slice(-100) } : {}) }) + "\n", { mode: 0o600 });
      renameRetry(temp, offsetFile);
    } catch (e) {
      try { fs.rmSync(temp, { force: true }); } catch { /* best effort cleanup */ }
      app.logger.warn("telegram_offset_save_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
  }

  async function handleUpdate(u: TgUpdate): Promise<void> {
    const r = u.message_reaction;
    if (r) {
      // Only Michael's own reactions in his allowed chats count; a removed reaction says nothing.
      if (!opts.allowedChats.has(r.chat.id) || r.user === undefined || !opts.allowedChats.has(r.user.id)) return;
      const before = new Set((r.old_reaction ?? []).map((x) => x.emoji));
      const added = (r.new_reaction ?? []).filter((x) => x.type === "emoji" && x.emoji && !before.has(x.emoji)).map((x) => x.emoji!);
      if (!added.length) return;
      const said = showsSecret(r.chat.id, r.message_id) ? SECRET_SHOWN : recentSent.get(`${r.chat.id}:${r.message_id}`)?.said;
      app.logger.info("telegram_reaction", { chat: r.chat.id, emoji: added.join("") });
      hub.noteReaction(r.chat.id, added.join(""), said);
      return;
    }
    const m = u.message;
    if (!m) return;
    const chat = m.chat.id;
    // Both the chat and the sender must be allowed (a group id alone would trust every member).
    const allowed = opts.allowedChats.has(chat) && m.from !== undefined && opts.allowedChats.has(m.from.id);
    if (!allowed) {
      if (!strangersTold.has(chat)) {
        strangersTold.add(chat);
        app.logger.warn("telegram_stranger", { chat });
        void send(chat, `This IMPEX bot is private. Your chat id is ${chat}; the owner can add it to IMPEX_TELEGRAM_CHAT_IDS.`);
      }
      return;
    }
    const text = m.text?.trim();
    // A forwarded message is someone else's words (E-456): never a command, an answer or the request. Held in a file.
    if (isForwarded(m)) {
      if (text) {
        app.logger.info("telegram_forwarded_held", { chat });
        const held = holdForwarded(inbox, app.safeword.clean(text));
        hub.onMessage(chat, held.text, held.attachments, m.message_id);
        return;
      }
      const sound = m.voice ?? m.audio;
      if (sound && opts.api.getFile && app.voice.canTranscribe()) return void heard(chat, sound.file_id, sound.mime_type, m.message_id, true);
    }
    if (text && await privateCommand(chat, m, m.text ?? text)) return;
    if (text && await adminCommand(chat, text)) return;
    // A pasted API key never reaches the model or the logs: the message is deleted and Michael is shown /key.
    if (text && redact(text, []) !== text) {
      let deleted = false;
      if (opts.api.deleteMessage) {
        try { await opts.api.deleteMessage(chat, m.message_id); deleted = true; } catch { /* reported below */ }
      }
      app.logger.warn("telegram_key_pasted", { chat, deleted });
      await send(chat, `That message contained what looks like an API key, so I did not read it${deleted ? " and deleted it from this chat" : " (please delete it yourself)"}. To store a key safely, unlock the vault with /vault and send /key <name> <key> in this private chat: it is encrypted and never shown to the AI model. If the key was shared anywhere else, replace it with a new one at the provider.`);
      return;
    }
    if (!text) {
      const sound = m.voice ?? m.audio;
      if (sound && opts.api.getFile && app.voice.canTranscribe()) void heard(chat, sound.file_id, sound.mime_type, m.message_id, false, pointsAt(m));
      else if ((m.photo?.length || m.document || m.video) && opts.api.getFile) void received(chat, m);
      else void send(chat, sound ? "I cannot listen to voice messages in this setup (speech-to-text needs GROQ_API_KEY). Please type it." : "I can't open that kind of message. Send text, a voice note, a photo or a file.");
      return;
    }
    hub.onMessage(chat, text, undefined, m.message_id, pointsAt(m));
  }

  // A standby copy starts by watching, not polling (F-6). Telegram lets the newest poll win, so a standby that polled at
  // start-up cut the primary off and could take a message the primary then received again: both answered it. Watching
  // the count of unread messages costs nothing while the primary answers, and the standby takes over only when
  // messages sit unread, as it does after stepping back.
  if (role === "standby" && opts.api.pendingUpdates) await standBy(true);
  while (!opts.signal.aborted) {
    checkSchedule();
    let updates: TgUpdate[];
    try {
      updates = await opts.api.getUpdates(offset, opts.pollTimeoutSec ?? 30, opts.signal);
    } catch (e) {
      if (opts.signal.aborted) break;
      const msg = e instanceof Error ? e.message : String(e);
      if (FATAL.test(msg)) throw new Error(`${msg} (check TELEGRAM_BOT_TOKEN)`);
      if (CONFLICT.test(msg)) {
        conflicts++;
        app.logger.warn("telegram_conflict", { detail: msg, role, conflicts });
        // The standby steps back for good after the second Conflict in a row (one alone can be its own stale poll).
        if (role === "standby" && opts.api.pendingUpdates && conflicts >= 2) {
          await standBy();
          conflicts = 0;
          continue;
        }
        // The primary keeps its place. Conflicts that go on mean the other copy is not stepping back: tell Michael once.
        if (role === "primary" && conflicts >= 3 && !conflictTold) {
          conflictTold = true;
          void app.notifier.notify(`Two IMPEX copies are polling Telegram with the same bot (pid ${process.pid} is one), so your messages are split between them. Stop the extra copy; restart IMPEX only with /reset or self_restart.`, { title: "IMPEX", kind: "alert" }).catch(() => {});
        }
        await pause(opts.conflictRetryMs ?? (role === "primary" && conflicts < 3 ? 3_000 : 60_000), opts.signal);
        continue;
      }
      app.logger.warn("telegram_poll_failed", { detail: msg });
      await pause(opts.retryMs ?? 5_000, opts.signal);
      continue;
    }
    conflicts = 0;
    // The standby confirms a batch at Telegram BEFORE it answers it (F-6). Telegram lets the newest poll win: when the
    // standby starts, its poll cuts the primary's off and can receive a message, which stays unconfirmed until our next
    // poll; if the primary polls first it gets the same message and both would answer. A confirming poll that succeeds
    // means nobody else can get these any more; one that fails (a Conflict: the primary is polling) leaves them to the
    // primary, so this copy drops them. Updates the confirming poll returns are not confirmed and come again.
    if (role === "standby" && updates.length) {
      const next = Math.max(offset, ...updates.map((u) => u.update_id + 1));
      try {
        await opts.api.getUpdates(next, 0, opts.signal);
      } catch (e) {
        if (opts.signal.aborted) break;
        const msg = e instanceof Error ? e.message : String(e);
        if (CONFLICT.test(msg)) conflicts++;
        app.logger.info("telegram_standby_left_batch", { count: updates.length, conflict: CONFLICT.test(msg) });
        continue;
      }
      offset = next;
      saveOffset(offset);
    }
    for (const u of updates) {
      await handleUpdate(u);
      offset = Math.max(offset, u.update_id + 1);
      saveOffset(offset);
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
