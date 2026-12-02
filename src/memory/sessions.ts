// Working memory that survives restarts: each conversation is saved as data/sessions/<id>.json.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import type { ChatMessage } from "../models/types.ts";

export interface StoredSession {
  id: string;
  messages: ChatMessage[];
}

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: string;
  messages: number;
}

export interface SessionStore {
  save(session: StoredSession): void;
  load(id: string): StoredSession | undefined;
  find(idPrefix: string): SessionSummary | undefined;
  list(limit: number): SessionSummary[];
}

const TITLE_LEN = 60;
const safeId = (id: string) => /^[\w-]+$/.test(id);

export function createSessionStore(dir: string, now: () => number = Date.now): SessionStore {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id: string) => path.join(dir, `${id}.json`);

  function read(f: string): (StoredSession & { title: string; updatedAt: string }) | undefined {
    try {
      const data = JSON.parse(fs.readFileSync(f, "utf8"));
      return data && typeof data.id === "string" && Array.isArray(data.messages) ? data : undefined;
    } catch {
      return undefined;
    }
  }

  function all(): SessionSummary[] {
    return fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .flatMap((n) => {
        const s = read(path.join(dir, n));
        return s ? [{ id: s.id, title: s.title, updatedAt: s.updatedAt, messages: s.messages.length }] : [];
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  return {
    save(session) {
      if (session.messages.length === 0 || !safeId(session.id)) return;
      const firstUser = session.messages.find((m) => m.role === "user" && !m.internal)?.text ?? "";
      const previousTitle = session.messages[0]?.internal ? read(file(session.id))?.title : undefined;
      const record = {
        id: session.id,
        title: previousTitle || firstUser.replace(/\s+/g, " ").trim().slice(0, TITLE_LEN),
        updatedAt: new Date(now()).toISOString(),
        messages: session.messages,
      };
      const tmp = `${file(session.id)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(record), "utf8");
      renameRetry(tmp, file(session.id));
    },

    load(id) {
      if (!safeId(id)) return undefined;
      const s = read(file(id));
      return s ? { id: s.id, messages: s.messages } : undefined;
    },

    find(prefix) {
      const hits = all().filter((s) => s.id.startsWith(prefix));
      return hits.length === 1 ? hits[0] : undefined;
    },

    list: (limit) => all().slice(0, limit),
  };
}
