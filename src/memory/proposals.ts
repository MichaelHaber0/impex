// Skill proposals (ADR-0019): drafts written by reflection, waiting for Michael to accept or discard.
// Nothing here reaches the prompt. Stored in data/skill-proposals.json.
import fs from "node:fs";
import path from "node:path";
import type { SkillDraft } from "../brain/reflect.ts";

export interface Proposal extends SkillDraft {
  id: string;
  createdAt: string;
  /** What Michael asked in the task it came from (clipped). */
  from: string;
  /** "lesson" (ADR-0021): `description` is the situation and `steps` the advice. Default: a skill. */
  kind?: "skill" | "lesson";
}

export interface ProposalStore {
  list(): Proposal[];
  add(draft: SkillDraft, from: string, kind?: "skill" | "lesson"): Proposal | undefined;
  /** Remove and return it. */
  take(id: string): Proposal | undefined;
}

const MAX = 20;

export function createProposalStore(file: string, now: () => number = Date.now): ProposalStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let items: Proposal[] = [];
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { proposals?: Proposal[] };
    if (Array.isArray(data.proposals)) items = data.proposals;
  } catch {
    // missing or unreadable: proposals are disposable, start empty
  }
  const persist = () => fs.writeFileSync(file, JSON.stringify({ version: 1, proposals: items }, null, 2), "utf8");
  let n = 0;
  return {
    list: () => [...items],
    add(draft, from, kind) {
      if (items.some((p) => p.name === draft.name)) return undefined; // already waiting
      const p: Proposal = { ...draft, id: `${now().toString(36)}-${(n++).toString(36)}`, createdAt: new Date(now()).toISOString(), from: from.slice(0, 200), ...(kind === "lesson" ? { kind } : {}) };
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
