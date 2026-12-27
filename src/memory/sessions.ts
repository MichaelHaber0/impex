// Working memory that survives restarts: each conversation is saved as data/sessions/<id>.json.
// Conversations are threads (ADR-0095): a name Michael gives one, an archived mark and where a fork came from are kept
// in data/sessions/_threads.json, beside the conversations, so saving a conversation never has to read it back first.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import { jsonFile, objectOf, writeFileAtomic } from "../shared/json-store.ts";
import { readOwn } from "../shared/own-files.ts";
import { hasInk } from "../shared/ink.ts";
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
  archived?: boolean;
  /** The conversation this one was forked from. */
  parent?: string;
  /** Search only: the matching words, with a little around them. */
  snippet?: string;
}

/** `key`: its file in data/sessions/deleted/, since the same conversation can be deleted twice. */
export interface DeletedSession { key: string; id: string; title: string; deletedAt: string; messages: number }

export interface SessionStore {
  save(session: StoredSession): void;
  load(id: string): StoredSession | undefined;
  /** Its file is there and cannot be read as a conversation (GitHub 325). */
  damaged(id: string): boolean;
  find(idPrefix: string): SessionSummary | undefined;
  /** Newest first; archived conversations only when asked for (and then only they). */
  list(limit: number, o?: { archived?: boolean }): SessionSummary[];
  /** Title and what Michael and IMPEX said (never tool output), archived ones included. */
  search(query: string, limit: number): SessionSummary[];
  rename(id: string, title: string): boolean;
  archive(id: string, archived: boolean): boolean;
  /** Moves the conversation to data/sessions/deleted/: out of IMPEX, never destroyed. */
  remove(id: string): boolean;
  /** The deleted ones, newest deletion first (GitHub 301). A file that is no conversation is left out. */
  deleted(limit: number): DeletedSession[];
  /** Brings a deleted one back under its old id and name, never over a conversation that is there. */
  restore(key: string): { id: string; title: string } | "unknown" | "damaged" | "taken";
  /** A copy under `newId` that goes its own way from here. */
  fork(id: string, newId: string): SessionSummary | undefined;
  /** Names a conversation IMPEX started for separate work, under the one it came from (ADR-0095). */
  link(id: string, o: { title?: string; parent?: string }): boolean;
}

/** What he and IMPEX said: no tool traffic, none of IMPEX's notes to itself. The list counts these, the chat shows them (GitHub 222). */
export const shownInChat = (m: ChatMessage): boolean => m.role !== "tool" && !m.internal && m.text.trim() !== "";

/** The conversation as he sees it. An answer IMPEX sent back to its model and got again word for word is one answer (GitHub 306). */
export function shownMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const shown = messages.filter(shownInChat);
  return shown.filter((m, i) => !(m.role === "assistant" && shown[i + 1]?.role === "assistant" && shown[i + 1]!.text === m.text));
}

const TITLE_LEN = 60;
const META = "_threads.json";
const safeId = (id: string) => /^[\w-]+$/.test(id);

interface ThreadMeta { title?: string; archived?: boolean; parent?: string }

export function createSessionStore(dir: string, now: () => number = Date.now, warn?: (detail: string) => void): SessionStore {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id: string) => path.join(dir, `${id}.json`);
  const metaFile = path.join(dir, META);

  function read(f: string): (StoredSession & { title: string; updatedAt: string }) | undefined {
    let text: string;
    try { text = readOwn(f).toString("utf8"); } catch { return undefined; } // not there, or not readable this time
    try {
      const data = JSON.parse(text);
      if (data && typeof data.id === "string" && Array.isArray(data.messages)) return { ...data, messages: data.messages.filter((m: unknown) => sound(m) || broken(f, "an entry that is no message is left out")) };
    } catch { /* no JSON */ }
    broken(f, "it cannot be read as a conversation and is left as it is");
    return undefined;
  }
  // One entry that is no message made the search of every conversation fail (GitHub 322).
  const ROLES = new Set(["user", "assistant", "tool"]);
  const sound = (m: unknown) => typeof m === "object" && m !== null && ROLES.has((m as ChatMessage).role) && typeof (m as ChatMessage).text === "string";
  const told = new Set<string>();
  function broken(f: string, what: string): false {
    if (!told.has(f)) { told.add(f); warn?.(`${path.basename(f)}: ${what}`); }
    return false;
  }

  // Names, archive marks and forks: a damaged file is kept aside and the last good copy restored (S-09).
  const threads = jsonFile<Record<string, ThreadMeta>>(metaFile, {
    holds: "conversation names and archive marks", now, ...(warn ? { warn } : {}),
    parse: (data) => objectOf(data) as Record<string, ThreadMeta>, empty: () => ({}),
  });
  function readMeta(): Record<string, ThreadMeta> {
    try {
      return threads.read();
    } catch {
      return {}; // could not be read this time: the conversations still list, without their names
    }
  }
  function patchMeta(id: string, patch: ThreadMeta | undefined): void {
    const m = threads.read(); // throws when it cannot be read this time, rather than save over every other name
    if (patch === undefined) delete m[id];
    else {
      const next = { ...m[id], ...patch };
      for (const k of Object.keys(next) as Array<keyof ThreadMeta>) if (next[k] === undefined || next[k] === false) delete next[k];
      if (Object.keys(next).length) m[id] = next;
      else delete m[id];
    }
    threads.write(m);
  }

  const named = (meta: ThreadMeta | undefined): Partial<SessionSummary> => ({ ...(meta?.title ? { title: meta.title } : {}), ...(meta?.archived ? { archived: true } : {}), ...(meta?.parent ? { parent: meta.parent } : {}) });
  function summary(s: StoredSession & { title: string; updatedAt: string }, meta: ThreadMeta | undefined): SessionSummary {
    return { id: s.id, title: s.title, updatedAt: s.updatedAt, messages: shownMessages(s.messages).length, ...named(meta) };
  }

  function each(): Array<StoredSession & { title: string; updatedAt: string }> {
    return fs
      .readdirSync(dir)
      .filter((n) => n.endsWith(".json") && n !== META)
      .flatMap((n) => {
        const s = read(path.join(dir, n));
        return s ? [s] : [];
      })
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  // One row per conversation, kept while its file is unchanged (E-1676): a list is asked for on every message, and reading
  // every conversation ever held for it took longer with each one. A file that could not be read is tried again next time.
  const rows = new Map<string, { file: string; row: SessionSummary }>();
  function all(): SessionSummary[] {
    const meta = readMeta(), names = new Set(fs.readdirSync(dir).filter((n) => n.endsWith(".json") && n !== META));
    for (const n of rows.keys()) if (!names.has(n)) rows.delete(n);
    for (const n of names) {
      const st = fs.statSync(path.join(dir, n), { throwIfNoEntry: false });
      const state = st && `${st.mtimeMs}:${st.size}:${st.ino}`;
      if (state && rows.get(n)?.file === state) continue;
      const s = state ? read(path.join(dir, n)) : undefined;
      if (s) rows.set(n, { file: state!, row: summary(s, undefined) }); else rows.delete(n);
    }
    return [...rows.values()].map(({ row }) => ({ ...row, ...named(meta[row.id]) })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  const exists = (id: string) => safeId(id) && fs.existsSync(file(id));
  const bin = path.join(dir, "deleted");
  /** Of the conversation in that file, or undefined: named as `remove` names it, or by the id alone when the account's sync put it there. */
  function binned(key: string) {
    const s = safeId(key) ? read(path.join(bin, `${key}.json`)) : undefined;
    return s && safeId(s.id) && (key === s.id || (key.startsWith(`${s.id}-`) && /^\d+$/.test(key.slice(s.id.length + 1)))) ? s : undefined;
  }
  const nameOf = (s: { title: string }, meta: ThreadMeta | undefined) => meta?.title || s.title || "Untitled";

  return {
    save(session) {
      if (session.messages.length === 0 || !safeId(session.id)) return;
      const firstUser = session.messages.find((m) => m.role === "user" && !m.internal)?.text ?? "";
      const previousTitle = session.messages[0]?.internal ? read(file(session.id))?.title : undefined;
      const clean = firstUser.replace(/\s+/g, " ").trim();
      // A cut title ends in a word fragment ("what ar"), so mark the cut instead of pretending it is the whole title.
      const title = clean.length > TITLE_LEN ? clean.slice(0, TITLE_LEN - 1).trimEnd() + "…" : clean;
      const record = {
        id: session.id,
        title: previousTitle || title,
        updatedAt: new Date(now()).toISOString(),
        messages: session.messages,
      };
      // Flushed and renamed into place (S-09). No backup copy: one per conversation would double the folder.
      writeFileAtomic(file(session.id), JSON.stringify(record), 0o600);
    },

    load(id) {
      if (!safeId(id)) return undefined;
      const s = read(file(id));
      return s ? { id: s.id, messages: s.messages } : undefined;
    },

    damaged: (id) => exists(id) && read(file(id)) === undefined,

    find(prefix) {
      const hits = all().filter((s) => s.id.startsWith(prefix));
      return hits.length === 1 ? hits[0] : undefined;
    },

    list: (limit, o = {}) => all().filter((s) => Boolean(s.archived) === Boolean(o.archived)).slice(0, limit),

    search(query, limit) {
      const q = query.replace(/\s+/g, " ").trim().toLowerCase();
      if (!q) return [];
      const meta = readMeta();
      const hits: SessionSummary[] = [];
      for (const s of each()) {
        const row = summary(s, meta[s.id]);
        if (row.title.toLowerCase().includes(q)) {
          hits.push(row);
        } else {
          for (const m of s.messages) {
            if (!shownInChat(m)) continue;
            const text = m.text.replace(/\s+/g, " ");
            const at = text.toLowerCase().indexOf(q);
            if (at < 0) continue;
            hits.push({ ...row, snippet: `${at > 40 ? "…" : ""}${text.slice(Math.max(0, at - 40), at + q.length + 80).trim()}` });
            break;
          }
        }
        if (hits.length >= limit) break;
      }
      return hits;
    },

    rename(id, title) {
      const t = title.replace(/\s+/g, " ").trim().slice(0, 100);
      if (!hasInk(t) || !exists(id)) return false;
      patchMeta(id, { title: t });
      return true;
    },

    archive(id, archived) {
      if (!exists(id)) return false;
      patchMeta(id, { archived });
      return true;
    },

    remove(id) {
      if (!exists(id)) return false;
      const key = `${id}-${now()}`, { title, parent } = readMeta()[id] ?? {};
      fs.mkdirSync(bin, { recursive: true });
      renameRetry(file(id), path.join(bin, `${key}.json`));
      patchMeta(id, undefined);
      if (title || parent) patchMeta(key, { ...(title ? { title } : {}), ...(parent ? { parent } : {}) }); // the name he gave it, should he want it back
      return true;
    },

    deleted(limit) {
      let names: string[];
      try { names = fs.readdirSync(bin).filter((n) => n.endsWith(".json")); } catch { return []; }
      const at = (n: string) => Number(/-(\d{12,14})\.json$/.exec(n)?.[1]) || fs.statSync(path.join(bin, n), { throwIfNoEntry: false })?.mtimeMs || 0;
      const meta = readMeta(), out: DeletedSession[] = [];
      for (const { n, t } of names.map((n) => ({ n, t: at(n) })).sort((a, b) => b.t - a.t)) {
        if (out.length >= limit) break;
        const key = n.slice(0, -5), s = binned(key);
        if (s) out.push({ key, id: s.id, title: nameOf(s, meta[key]), deletedAt: new Date(t).toISOString(), messages: shownMessages(s.messages).length });
      }
      return out;
    },

    restore(key) {
      const from = path.join(bin, `${key}.json`);
      if (!safeId(key) || !fs.existsSync(from)) return "unknown";
      const s = binned(key);
      if (!s) return "damaged";
      if (exists(s.id)) return "taken";
      // Written as IMPEX's own file and not moved: its guard puts aside what others lay into this folder.
      writeFileAtomic(file(s.id), readOwn(from).toString("utf8"), 0o600);
      fs.rmSync(from, { force: true });
      const { title, parent } = readMeta()[key] ?? {};
      if (title || parent) { patchMeta(s.id, { ...(title ? { title } : {}), ...(parent ? { parent } : {}) }); patchMeta(key, undefined); }
      return { id: s.id, title: title ?? (s.title || "Untitled") };
    },

    fork(id, newId) {
      if (!exists(id) || !safeId(newId) || exists(newId)) return undefined;
      const s = read(file(id));
      if (!s) return undefined;
      const title = (readMeta()[id]?.title || s.title || "Conversation").slice(0, 90);
      this.save({ id: newId, messages: s.messages.map((m) => ({ ...m })) });
      patchMeta(newId, { title: `${title} (fork)`, parent: id });
      return all().find((x) => x.id === newId);
    },

    link(id, o) {
      if (!exists(id) || (o.parent !== undefined && !safeId(o.parent))) return false;
      const title = o.title?.replace(/\s+/g, " ").trim().slice(0, 100);
      patchMeta(id, { ...(title ? { title } : {}), ...(o.parent ? { parent: o.parent } : {}) });
      return true;
    },
  };
}
