// What another assistant knew of Michael, kept as his notes (ADR-0451) and taken out again. One of it for the chat ("import my memory from
// chatgpt", "undo the import") and for the Memory page (ADR-0503), so that either undoes what the other brought, after a restart too.
import { jsonFile, listIn, objectOf } from "../shared/json-store.ts";
import { type Brought, readBrought, saidOfBrought } from "../shared/memory-import.ts";
import { type MemoryItem, type MemoryStore, supersedes } from "./store.ts";

export interface BroughtOver { said: string; saved: number; known: number; left: Pick<Brought, "secret" | "orders" | "over"> }
export interface Bringer {
  /** Keep the list in this text. `loose`: it was pasted where only such a list goes, so it needs no first line. Undefined: it holds none. */
  save(text: string, o?: { loose?: boolean }): BroughtOver | undefined;
  /** Take the last one out again: how many notes went, undefined when there is none to undo. */
  undo(): number | undefined;
  /** How many notes of the last one are still there. */
  undoable(): number;
}

/** `file`: where the last import's notes are written down; without it they are remembered until the restart. */
export function createBringer(o: { memory: MemoryStore; file?: string }): Bringer {
  const disk = o.file === undefined ? undefined : jsonFile<{ last: string[] }>(o.file, {
    parse: (d) => ({ last: listIn<unknown>(objectOf(d), "last").filter((x): x is string => typeof x === "string").slice(0, 500) }),
    empty: () => ({ last: [] }), holds: "the last memory import",
  });
  let last: string[] = disk?.read().last ?? [];
  const keep = (ids: string[]) => { last = ids; disk?.write({ last }); };
  // A note he has confirmed or rewritten since is his own word by now, however long ago the import was: undo leaves it.
  const his = (m: MemoryItem) => m.confidence === "confirmed" || Date.parse(m.updatedAt) - Date.parse(m.createdAt) > 1_000;
  const there = () => { const now = new Set(o.memory.current().filter((m) => !his(m)).map((m) => m.id)); return last.filter((id) => now.has(id)); };
  return {
    save(text, { loose } = {}) {
      const b = readBrought(text, loose ? { loose } : {});
      if (!b) return undefined;
      const made: string[] = [];
      let known = 0;
      for (const n of b.notes) {
        const said = n.text.replace(/\bthe user(?=['’]s\b|\b)/gi, "Michael");
        // What he told IMPEX himself stays: an older list from elsewhere never replaces it.
        if (o.memory.current().some((m) => m.kind === n.kind && supersedes(said, m.text))) { known++; continue; }
        try { const r = o.memory.add(said, n.kind, { source: "model", confidence: "strong" }); if (r.created) made.push(r.item.id); else known++; } catch { b.secret++; }
      }
      if (made.length) keep(made); // an import that brought nothing new leaves the one before it to undo
      return { said: saidOfBrought(b, made.length, known, "Say “undo the import” and I take them out again."), saved: made.length, known, left: { secret: b.secret, orders: b.orders, over: b.over } };
    },
    undo() {
      const those = there();
      if (!those.length) return undefined;
      const gone = those.filter((id) => o.memory.remove(id)).length;
      keep([]);
      return gone;
    },
    undoable: () => there().length,
  };
}
