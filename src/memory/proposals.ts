// Skill proposals (ADR-0019): drafts written by reflection, waiting for Michael to accept or discard.
// Nothing here reaches the prompt. Stored in data/skill-proposals.json.
import fs from "node:fs";
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { SkillDraft } from "../brain/reflect.ts";
import { checkSkillText } from "./skill-check.ts";

export interface Proposal extends SkillDraft {
  id: string;
  createdAt: string;
  /** What Michael asked in the task it came from (clipped). */
  from: string;
  /** "lesson" (ADR-0021): `description` is the situation and `steps` the advice. Default: a skill. */
  kind?: "skill" | "lesson";
  /** From a task that held private business data (E-93): an accepted lesson keeps the mark. */
  private?: true;
}

export interface ProposalStore {
  list(): Proposal[];
  add(draft: SkillDraft, from: string, kind?: "skill" | "lesson", isPrivate?: boolean): Proposal | undefined;
  /** Remove and return it. */
  take(id: string): Proposal | undefined;
}

const MAX = 20;

export function createProposalStore(file: string, now: () => number = Date.now, warn?: (detail: string) => void): ProposalStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Written whole and renamed into place (it was written in place: a kill mid-write cut it in half); a damaged file is
  // kept aside and the last good copy restored (S-09, src/shared/json-store.ts).
  const disk = jsonFile<{ version?: number; proposals: Proposal[] }>(file, {
    holds: "skill proposals", indent: 2, now, ...(warn ? { warn } : {}),
    parse: (data) => {
      const d = objectOf(data);
      return { proposals: Array.isArray(d.proposals) ? (d.proposals as Proposal[]) : [] };
    },
    empty: () => ({ proposals: [] }),
  });
  let items: Proposal[] = disk.read().proposals;
  const persist = () => disk.write({ version: 1, proposals: items });
  let n = 0;
  return {
    list: () => [...items],
    add(draft, from, kind, isPrivate) {
      if (items.some((p) => p.name === draft.name)) return undefined; // already waiting
      // A draft written after reading outside text must not carry a credential or a claim of permission to Michael's yes (ADR-0213).
      if (kind !== "lesson" && checkSkillText(draft).length) return undefined;
      const p: Proposal = { ...draft, id: `${now().toString(36)}-${(n++).toString(36)}`, createdAt: new Date(now()).toISOString(), from: from.slice(0, 200), ...(kind === "lesson" ? { kind } : {}), ...(isPrivate ? { private: true as const } : {}) };
      items.push(p);
      items = items.slice(-MAX);
      persist();
      return p;
    },
    take(id) {
      const p = items.find((x) => x.id === id);
      if (!p) return undefined;
      items = items.filter((x) => x.id !== id);
      persist();
      return p;
    },
  };
}
