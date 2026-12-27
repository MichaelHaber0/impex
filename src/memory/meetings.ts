// Notes of the owner's meetings (ADR-0439): data/meetings.json, one for all his channels.
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { dayAt } from "../shared/due.ts";
import { jsonFile, listIn } from "../shared/json-store.ts";
import { localZone } from "../shared/local-time.ts";
import { lastWith, meetingNoteTools, readNotes, type MeetingNote } from "../shared/meeting-notes.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { MEETINGS_GROUP } from "../tools/builtin/meeting-prep.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import type { Records } from "../undo/changes.ts";
import type { Contact, ContactStore } from "./contacts.ts";
import type { ListStore } from "./lists.ts";

const TODO = "to-do";
export function createMeetings(file: string, warn?: (detail: string) => void) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disk = jsonFile<{ meetings: MeetingNote[] }>(file, { holds: "meeting notes", indent: 1, mode: 0o600, ...(warn ? { warn } : {}), parse: (data) => ({ meetings: readNotes(listIn(data, "meetings")) }), empty: () => ({ meetings: [] }) });
  // Read anew for every call: what another IMPEX process wrote meanwhile stays.
  const read = (): MeetingNote[] => structuredClone(disk.read().meetings), write = (all: MeetingNote[]) => disk.write({ meetings: all });
  /** For "undo that" (ADR-0418). */
  const undo: Records = {
    all: () => new Map<string, unknown>(read().map((n) => [n.id, n] as const)),
    put(key, value) { const all = read().filter((n) => n.id !== key); write(value === undefined ? all : [...all, structuredClone(value) as MeetingNote]); },
    same: (a, b) => isDeepStrictEqual(a, b),
    words: (a, b) => `The notes of “${((b ?? a) as MeetingNote).title.slice(0, 100)}” were ${a === undefined ? "kept" : b === undefined ? "deleted" : "changed"}`,
  };
  return { read, write, undo };
}
export type MeetingStore = ReturnType<typeof createMeetings>;

/** An action that went on the list and does not stand open there any more was ticked off or dropped: it is not owed. */
const ticked = (lists: ListStore) => (text: string): boolean => !lists.items(TODO).some((i) => !i.done && i.text.toLowerCase() === text.trim().slice(0, 200).toLowerCase());
/** What the last notes with somebody say, for the brief before the next meeting. */
export const notesWith = (store: MeetingStore, lists: ListStore, c: Pick<Contact, "id" | "name">, now: number, owner = "Michael"): string[] => {
  const all = store.read(), lines = lastWith(all, { ref: c.id, name: c.name }, dayAt(now, localZone()), owner, ticked(lists));
  if (lines.length) showsKept(...all);
  return lines;
};

/** `listAdd`: his own tool for lists, with its rules for dates and for text from outside. */
export function ownerMeetingTools(store: MeetingStore, o: { contacts: ContactStore; lists: ListStore; listAdd: Tool<any>; /** Whose IMPEX it is, where it is not Michael's. */ owner?: string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const his = o.owner ?? "Michael";
  const t = meetingNoteTools({
    now: (ctx) => ctx.now?.() ?? Date.now(), zone: () => localZone(), read: store.read, write: store.write,
    sources: (ctx: ToolContext) => [...new Set([ctx.said ?? "", ...(currentTaskOrigin()?.said ?? [])])].map((text) => ({ text })).concat((ctx.read?.() ?? []).map((r) => ({ ...r, outside: true }))),
    said: (ctx) => ctx.said ?? "", tainted: (ctx) => ctx.tainted === true, his, me: [his, his.split(" ")[0]!, ...(o.owner ? [] : ["Michael Haber", "Mike"])],
    person(said) { const c = o.contacts.resolve(said); return c && { name: c.name, ref: c.id }; },
    asked(act, names, ctx) {
      const not = ctx.tainted ? names.find((n) => !heAsksTo(act, ctx.said, n)) : undefined;
      if (not !== undefined) throw new NotAttempted(`Nothing changed: this task read what others wrote, and ${his} did not ask for this about “${not}”.`);
    },
    todo: {
      async add(text, due, ctx) { const out = await o.listAdd.run(o.listAdd.input.parse({ list: TODO, items: [text.slice(0, 200)], ...(due ? { due } : {}) }), ctx); return typeof out === "string" ? out : out.text; },
      done: ticked(o.lists), tick(text) { o.lists.done(TODO, text); },
    },
    marks: (text) => keptPrivate(text), shows: (notes) => showsKept(...notes), wrap: (text) => ({ text, outside: true }),
  });
  return [t.save, { ...t.notes, riskFor: (i: { action?: string; item?: string }) => (i.action === "remove" && i.item === undefined ? "consequential" as const : i.action === "show" ? "read_only" as const : "reversible" as const) }].map((x) => ({ ...x, group: MEETINGS_GROUP }));
}
