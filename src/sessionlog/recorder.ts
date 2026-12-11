// Writes the record of each conversation (ADR-0185). One file per conversation in <dir>/open/, a JSON line per event;
// a conversation is over when it has been quiet for `idleMs`, when the person starts a new one (/new), or when IMPEX
// restarted and found it left open. A finished conversation goes to `onClose` (the analyzer) and then to <dir>/closed/.
//
// Privacy: a conversation is named by a keyed hash of its chat id (the key is a random file in <dir>, never the chat id
// or a phone number); only a `level: "owner"` conversation keeps text, redacted and with other people's emails and
// numbers masked; anyone else's keeps lengths, tool names and outcomes. Never throws: a failing disk must not stop a chat.
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EventSchema, type EventInput, type Level, type SessionEvent } from "./events.ts";

export interface ConversationRef {
  channel: string;
  chat: string | number;
  level: Level;
}

export interface ClosedConversation {
  id: string;
  channel: string;
  who: string;
  level: Level;
  startedAt: string;
  endedAt: string;
  reason: string;
  events: SessionEvent[];
}

export interface RecorderOptions {
  dir: string;
  /** Quiet time after which a conversation is over. */
  idleMs: number;
  now?: () => number;
  /** Called with a finished conversation (analysis and delivery). Its failure is reported, never thrown. */
  onClose?: (conversation: ClosedConversation) => void | Promise<void>;
  warn?: (event: string, data?: Record<string, unknown>) => void;
}

export interface SessionRecorder {
  event(ref: ConversationRef, event: EventInput): void;
  /** The conversation is over (the person started a new one): analyzed now. */
  close(ref: Pick<ConversationRef, "channel" | "chat">, reason: string): Promise<void>;
  /**
   * Closes every conversation quiet for `idleMs`, including files a stopped process left in <dir>/open (reason
   * "restart"; a file touched within `idleMs` may belong to a process still running and is left); removes old files.
   * Returns how many were closed.
   */
  sweep(): Promise<number>;
  /** Sweeps now and then every minute (the timer is unref'd). Called by the long-running chat interfaces. */
  start(everyMs?: number): void;
  /** Stops the sweep timer. Open conversations stay on disk and are closed by the next sweep. */
  stop(): void;
}

const MAX_EVENTS = 2000;
export const KEEP_CLOSED_DAYS = 30;

export function createSessionRecorder(o: RecorderOptions): SessionRecorder {
  const now = o.now ?? Date.now;
  const warn = o.warn ?? (() => {});
  const openDir = path.join(o.dir, "open");
  const closedDir = path.join(o.dir, "closed");
  const saltFile = path.join(o.dir, "salt");
  const open = new Map<string, { id: string; file: string; ref: ConversationRef; who: string; lastAt: number; count: number; startedAt: string }>();
  let salt: Buffer | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  function key(): Buffer {
    if (salt) return salt;
    try { salt = Buffer.from(fs.readFileSync(saltFile, "utf8").trim(), "hex"); } catch { /* make one below */ }
    if (!salt || salt.length < 16) {
      salt = randomBytes(32);
      fs.mkdirSync(o.dir, { recursive: true });
      fs.writeFileSync(saltFile, salt.toString("hex"), { mode: 0o600 });
    }
    return salt;
  }
  const whoOf = (channel: string, chat: string | number) => createHmac("sha256", key()).update(`${channel}:${chat}`).digest("hex").slice(0, 12);
  const mapKey = (channel: string, chat: string | number) => `${channel}\u0000${chat}`;
  const stamp = (t: number) => new Date(t).toISOString();

  function append(file: string, event: SessionEvent): void {
    fs.appendFileSync(file, JSON.stringify(event) + "\n", { mode: 0o600 });
  }

  function begin(ref: ConversationRef) {
    const who = whoOf(ref.channel, ref.chat);
    const startedAt = stamp(now());
    const id = `${ref.channel}-${who}-${startedAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
    fs.mkdirSync(openDir, { recursive: true, mode: 0o700 });
    const file = path.join(openDir, `${id}.jsonl`);
    const conv = { id, file, ref, who, lastAt: now(), count: 0, startedAt };
    append(file, { t: "start", at: startedAt, id, channel: ref.channel, who, level: ref.level });
    open.set(mapKey(ref.channel, ref.chat), conv);
    return conv;
  }

  function read(file: string): SessionEvent[] {
    const events: SessionEvent[] = [];
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { return events; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const parsed = EventSchema.safeParse(JSON.parse(line));
        if (parsed.success) events.push(parsed.data);
      } catch { /* a line cut off by a crash: skipped */ }
    }
    return events;
  }

  async function finish(file: string, reason: string): Promise<void> {
    const events = read(file);
    const start = events.find((e) => e.t === "start");
    if (!start?.id || !start.channel || !start.who || !start.level) {
      fs.rmSync(file, { force: true }); // not one of ours, or empty
      return;
    }
    const last = events[events.length - 1]!;
    const conversation: ClosedConversation = { id: start.id, channel: start.channel, who: start.who, level: start.level, startedAt: start.at, endedAt: last.at, reason, events };
    try {
      await o.onClose?.(conversation);
    } catch (e) {
      warn("session_review_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
    try {
      fs.mkdirSync(closedDir, { recursive: true, mode: 0o700 });
      fs.renameSync(file, path.join(closedDir, path.basename(file)));
    } catch (e) {
      warn("session_close_move_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }

  const recorder: SessionRecorder = {
    event(ref, event) {
      try {
        const k = mapKey(ref.channel, ref.chat);
        let conv = open.get(k);
        if (!conv) conv = begin(ref);
        if (conv.count >= MAX_EVENTS) return;
        const at = now();
        conv.lastAt = at;
        conv.count++;
        // A metadata conversation never keeps text, whatever the caller passed.
        const { text: _drop, ...bare } = event;
        const kept: EventInput = conv.ref.level === "owner" ? event : bare;
        const parsed = EventSchema.safeParse({ ...kept, at: stamp(at) });
        if (!parsed.success) { warn("session_event_invalid", { detail: parsed.error.issues[0]?.path.join(".") }); return; }
        append(conv.file, parsed.data);
        if (conv.count === MAX_EVENTS) append(conv.file, { t: "truncated", at: stamp(at) });
      } catch (e) {
        warn("session_record_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      }
    },
    async close(ref, reason) {
      const k = mapKey(ref.channel, ref.chat);
      const conv = open.get(k);
      if (!conv) return;
      open.delete(k);
      await finish(conv.file, reason);
    },
    async sweep() {
      let closed = 0;
      for (const [k, conv] of [...open]) {
        if (now() - conv.lastAt < o.idleMs) continue;
        open.delete(k);
        await finish(conv.file, "idle");
        closed++;
      }
      const tracked = new Set([...open.values()].map((c) => c.file));
      try {
        for (const name of fs.existsSync(openDir) ? fs.readdirSync(openDir) : []) {
          const file = path.join(openDir, name);
          if (tracked.has(file) || !name.endsWith(".jsonl") || now() - fs.statSync(file).mtimeMs < o.idleMs) continue;
          await finish(file, "restart");
          closed++;
        }
      } catch (e) { warn("session_sweep_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
      try {
        const cutoff = now() - KEEP_CLOSED_DAYS * 86_400_000;
        for (const name of fs.existsSync(closedDir) ? fs.readdirSync(closedDir) : []) {
          const file = path.join(closedDir, name);
          if (fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true });
        }
      } catch { /* old files stay until the next sweep */ }
      return closed;
    },
    start(everyMs = 60_000) {
      if (timer) return;
      void recorder.sweep().catch((e) => warn("session_sweep_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
      timer = setInterval(() => void recorder.sweep().catch((e) => warn("session_sweep_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" })), everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
  return recorder;
}
