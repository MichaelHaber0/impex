// The owner's flashcards (ADR-0437): data/flashcards.json, one box for all his channels.
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { jsonFile } from "../shared/json-store.ts";
import { localZone } from "../shared/local-time.ts";
import { storeArtifact } from "../tools/builtin/artifacts.ts";
import { toCsv } from "../tools/builtin/data.ts";
import type { Tool } from "../tools/registry.ts";
import type { Records } from "../undo/changes.ts";
import { asking, noCards, readCards, type Card, type Cards } from "./cards.ts";
import { studyTools } from "./tools.ts";

export const STUDY_GROUP = "study", STUDY_DESCRIPTION = "flashcards, quiz";

export function createCards(file: string, warn?: (detail: string) => void) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disk = jsonFile<Cards>(file, { holds: "flashcards", indent: 1, mode: 0o600, ...(warn ? { warn } : {}), parse: readCards, empty: noCards });
  // Read anew for every call: what another IMPEX process wrote meanwhile stays.
  const load = (): Cards => structuredClone(disk.read()), save = (b: Cards) => disk.write(b);
  /** Every card by its id, for "undo that" (ADR-0418). When it comes back is the quiz's doing, no change of his. */
  const bare = (x: unknown) => { const { front, back, deck, suspended } = x as Card; return { front, back, deck, suspended }; };
  const undo: Records = {
    all: () => new Map<string, unknown>(load().cards.map((c) => [c.id, c])),
    put(key, value) { const b = load(), at = b.cards.findIndex((c) => c.id === key), v = structuredClone(value) as Card | undefined; save({ ...b, cards: v === undefined ? b.cards.filter((c) => c.id !== key) : at < 0 ? [...b.cards, v] : b.cards.with(at, v) }); },
    same: (a, b) => isDeepStrictEqual(bare(a), bare(b)),
    words: (a, b) => { const c = (b ?? a) as Card; return `The card ${c.foreign ? "" : `"${c.front.replace(/\s+/g, " ").slice(0, 80)}" `}in ${c.deck} was ${a === undefined ? "added" : b === undefined ? "deleted" : "changed"}`; },
  };
  return { load, save, undo, cards: (): Card[] => disk.read().cards, asking: (now: number): boolean => { try { return asking(disk.read(), now); } catch { return false; } } };
}
export type CardStore = ReturnType<typeof createCards>;

export function ownerStudyTools(store: CardStore, o: { dataDir: string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  return studyTools({
    load: store.load, save: store.save, dayZone: () => localZone(), said: (ctx) => ctx.said ?? "", tainted: (ctx) => ctx.tainted === true,
    marks: (text) => keptPrivate(text), shows: (cs) => showsKept(...cs), wrap: (text) => ({ text, outside: true }),
    file(name, table) {
      const { path: at } = storeArtifact(o.dataDir, { name, bytes: Buffer.from(toCsv(table)), contentType: "text/csv", tenant: "owner" });
      return { text: `[${name}](${at}) with ${table.rows.length} card${table.rows.length === 1 ? "" : "s"}. It opens in Excel, Numbers and Google Sheets.`, artifact: { name, path: at } };
    },
  }).map((t) => ({ ...t, group: STUDY_GROUP }));
}
