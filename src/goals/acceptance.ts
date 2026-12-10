// The acceptance gate of a background goal (benchmark finding G-01/G-05/G-07, docs/evals/game-benchmark).
// A model that wrote itself an acceptance checklist and then said "GOAL: done" with every box unticked, or that was told
// to carry out a specification file and never turned it into checks, ended the goal `done` after one session. A goal
// is not done while a checklist the goal itself wrote has an open box, and a goal that points at a specification file
// must have turned it into a checklist first. Deterministic: it reads files, never the model's answer.
import fs from "node:fs";
import path from "node:path";

export interface ChecklistItem { text: string; done: boolean; file: string; /** Nearest heading above it. */ section: string }

const ITEM = /^\s*[-*+]\s+\[([ xX])\]\s+(.+?)\s*$/;
const DOC = /\.(md|markdown|txt)$/i;
const WRITES = /(write|edit|create|append|overwrite|replace|save|patch)/i;
/** The words in front of a path that make it the specification of the work ("read BRIEF.md", "follow the spec in ..."). */
const SPEC_LEAD = /\b(read|follow|implement|carry out|per|according to|spec(?:ification)?|brief|requirements?|assignment|instructions?)\b[^\n]{0,80}$/i;
const MAX_DOCS = 40;

/** A "Future work" or "Ideas" list is not acceptance: only checklists under an acceptance-like heading, or in an acceptance-named file. */
const ACCEPTANCE = /accept|criteria|checklist|requirement|definition of done|verif|release|deliver|ship|must/i;
const isAcceptance = (i: ChecklistItem): boolean => ACCEPTANCE.test(i.section) || /accept|checklist|criteria/i.test(path.basename(i.file));

export function checklistItems(text: string, file: string): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) { section = h[1]!; continue; }
    const m = ITEM.exec(line);
    if (m) out.push({ text: m[2]!, done: m[1] !== " ", file, section });
  }
  return out;
}

/** Text or Markdown files that a goal's successful write-like steps created or changed (paths as the model wrote them). */
export function writtenDocs(steps: ReadonlyArray<{ tool: string; input: unknown; ok: boolean }>): string[] {
  const out: string[] = [];
  for (const s of steps) {
    if (!s.ok || !WRITES.test(s.tool) || typeof s.input !== "object" || s.input === null) continue;
    const i = s.input as Record<string, unknown>;
    const p = [i.path, i.file_path, i.filename, i.file].find((v): v is string => typeof v === "string");
    if (p && DOC.test(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

export const mergeDocs = (known: readonly string[] | undefined, added: readonly string[]): string[] =>
  [...new Set([...(known ?? []), ...added])].slice(-MAX_DOCS);

const SKIP_DIRS = new Set(["node_modules", ".git", "venv", ".venv", "__pycache__", "dist", "build", "site-packages", ".idea"]);

/**
 * Text and Markdown files under `roots` changed since `sinceMs`, whatever tool wrote them: a model that writes its
 * checklist with a shell command (`Set-Content`, `echo >`) leaves no write-tool step to find it by (run 3: five refusals
 * for "no checklist" while a ticked one sat in docs/). Bounded: depth 5, 400 files, skips build and package folders.
 */
export function discoverDocs(roots: readonly string[], sinceMs: number): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 5 || out.length >= 400) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, depth + 1); continue; }
      if (!e.isFile() || !DOC.test(e.name)) continue;
      try { if (fs.statSync(full).mtimeMs >= sinceMs) out.push(full); } catch { /* vanished */ }
    }
  };
  for (const r of roots) walk(r, 0);
  return out;
}

/** Paths in the objective that are used as the specification of the work and exist on disk. */
export function specFiles(objective: string, exists: (p: string) => boolean): string[] {
  const out: string[] = [];
  for (const m of objective.matchAll(/[\w./\\:~-]+\.(?:md|markdown|txt)\b/gi)) {
    const before = objective.slice(Math.max(0, m.index! - 90), m.index!);
    if (SPEC_LEAD.test(before) && exists(m[0]) && !out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

export interface Verdict { ok: boolean; reason?: string }

export interface GateInput {
  objective: string;
  /** Docs the goal wrote (see `writtenDocs`), as the model named them. */
  docs: readonly string[];
  read: (p: string) => string | undefined;
  exists: (p: string) => boolean;
}

export function acceptanceVerdict(g: GateInput): Verdict {
  const items: ChecklistItem[] = [];
  for (const f of g.docs) {
    const text = g.read(f);
    if (text !== undefined) items.push(...checklistItems(text, f).filter(isAcceptance));
  }
  // The same file named two ways (relative and absolute) must not count twice.
  const seen = new Set<string>();
  for (let i = items.length - 1; i >= 0; i--) { const k = path.basename(items[i]!.file) + "|" + items[i]!.text; if (seen.has(k)) items.splice(i, 1); else seen.add(k); }
  const open = items.filter((i) => !i.done);
  if (open.length) {
    const shown = open.slice(0, 6).map((i) => `"${i.text.slice(0, 90)}" (${path.basename(i.file)})`).join("; ");
    return { ok: false, reason: `${open.length} of ${items.length} acceptance items in the checklists you wrote are still unticked: ${shown}${open.length > 6 ? "; ..." : ""}. Build or verify each one with a tool and tick it in the file; tick nothing you did not check.` };
  }
  const specs = specFiles(g.objective, g.exists);
  if (specs.length && !items.length) {
    return { ok: false, reason: `The goal points at ${specs.join(", ")} as its specification, but you never turned it into an acceptance checklist. Write one (a file in the project with one "- [ ]" line per requirement), then build and verify each item with a tool and tick it.` };
  }
  // A checklist of process steps ("project set up", "exe built") that leaves out most of what the specification asks for
  // is not the specification (run 2: 7 items for a brief of about 35 requirements, all ticked).
  for (const s of specs) {
    const units = specUnits(g.read(s) ?? "");
    if (units >= 6 && items.length < Math.ceil(units * COVERAGE)) {
      return { ok: false, reason: `Your acceptance checklist has ${items.length} items but ${s} lists about ${units} separate requirements. Give every requirement of ${s} its own "- [ ]" line (features, quality, packaging, delivery), in its own words, then verify each with a tool.` };
    }
  }
  return { ok: true };
}

/** A checklist must have at least this share of the specification's requirement count. */
const COVERAGE = 0.6;

/**
 * Separate requirements a specification lists: every bullet or numbered line, and every `;`-separated clause of a prose
 * list (a line with two or more semicolons). Counting only; what they say is the model's to copy.
 */
export function specUnits(text: string): number {
  let n = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line)) n++;
    else if ((line.match(/;/g)?.length ?? 0) >= 2) n += line.split(";").filter((c) => c.trim().length > 3).length;
  }
  return n;
}

/** The real-file readers for `acceptanceVerdict`: a relative path is tried against each folder in `roots`. */
export function diskReaders(roots: readonly string[]): Pick<GateInput, "read" | "exists"> {
  const find = (p: string): string | undefined => {
    const cands = path.isAbsolute(p) ? [p] : roots.map((r) => path.resolve(r, p));
    return cands.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } });
  };
  return {
    exists: (p) => find(p) !== undefined,
    read: (p) => { const f = find(p); if (!f) return undefined; try { return fs.readFileSync(f, "utf8").slice(0, 200_000); } catch { return undefined; } },
  };
}
