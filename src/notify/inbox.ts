// The desktop inbox (ADR-0020): everything IMPEX says on its own initiative (scheduled results, goal reports,
// notify_michael) is kept here, so the chat window can show it whether or not a phone channel is set up.
// Stored in data/inbox.json; ids only ever grow, so a window asks for "everything after the last one I showed".
import fs from "node:fs";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import path from "node:path";

export type InboxKind = "message" | "result" | "alert";

export interface InboxItem {
  id: number;
  ts: string;
  kind: InboxKind;
  title?: string;
  text: string;
  /** A plain scheduled reminder that was just delivered. */
  reminder?: true;
  reminderDone?: true;
  /** The conversation this came from, so Michael can open it and reply. */
  session?: string;
  /** Made with his private business data (E-1498): read aloud only where that may go, and an answer to it stays private. */
  private?: true;
}

export interface Inbox {
  add(item: Omit<InboxItem, "id" | "ts" | "reminderDone">): InboxItem;
  markReminderDone(id: number): boolean;
  /** Items with an id greater than `id`, oldest first. */
  after(id: number, limit?: number): InboxItem[];
  latestId(): number;
}

const KEEP = 200;
const MAX_TEXT = 20_000;

export function createInbox(file: string, now: () => number = Date.now, warn?: (detail: string) => void): Inbox {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Missing: start empty. Damaged: kept aside and the last good copy restored (S-09, src/shared/json-store.ts).
  const disk = jsonFile<{ last: number; items: InboxItem[] }>(file, {
    holds: "messages", now, ...(warn ? { warn } : {}),
    parse: (raw) => {
      const data = objectOf(raw);
      const items = Array.isArray(data.items) ? (data.items as InboxItem[]).filter((i) => i && typeof i.id === "number" && typeof i.text === "string") : [];
      return { items, last: Math.max(Number(data.last) || 0, ...items.map((i) => i.id)) };
    },
    empty: () => ({ last: 0, items: [] }),
  });
  let { items, last } = disk.read();
  const persist = () => disk.write({ last, items });
  return {
    add({ kind, text, title, session, reminder, private: isPrivate }) {
      const item: InboxItem = {
        id: ++last, ts: new Date(now()).toISOString(), kind, text: text.slice(0, MAX_TEXT),
        ...(title ? { title: title.slice(0, 200) } : {}),
        ...(session ? { session } : {}),
        ...(reminder ? { reminder } : {}),
        ...(isPrivate ? { private: true as const } : {}),
      };
      items.push(item);
      items = items.slice(-KEEP);
      persist();
      return item;
    },
    markReminderDone(id) {
      const index = items.findIndex((item) => item.id === id);
      const item = items[index];
      if (!item) return false;
      if (item.reminderDone) return true;
      items[index] = { ...item, reminderDone: true };
      try {
        persist();
      } catch (error) {
        items[index] = item;
        throw error;
      }
      return true;
    },
    after: (id, limit = 50) => items.filter((i) => i.id > id).slice(-limit),
    latestId: () => last,
  };
}
