// The acceptance gate of a background goal (benchmark finding G-01/G-05/G-07, docs/evals/game-benchmark).
// A model that wrote itself an acceptance checklist and then said "GOAL: done" with every box unticked, or that was told
// to carry out a specification file and never turned it into checks, ended the goal `done` after one session. A goal
// is not done while a checklist the goal itself wrote has an open box, and a goal that points at a specification file
// must have turned it into a checklist first. Deterministic: it reads files, never the model's answer.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord } from "../brain/agent.ts";
import { exercisesProgram } from "../brain/code-modes.ts";
import { writesSource } from "../brain/evidence.ts";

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

/**
 * Text or Markdown files that a goal's successful write-like steps created or changed (paths as the model wrote them). A file in
 * a project workspace is not one of them: its name means nothing outside that workspace ("README.md" was read from IMPEX's own
 * folder), and `discoverDocs` finds it there (E-1436).
 */
export function writtenDocs(steps: ReadonlyArray<{ tool: string; input: unknown; ok: boolean }>): string[] {
  const out: string[] = [];
  for (const s of steps) {
    if (!s.ok || !WRITES.test(s.tool) || typeof s.input !== "object" || s.input === null) continue;
    const i = s.input as Record<string, unknown>;
    if (typeof i.workspace === "string") continue;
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

/**
 * The specification files a goal was given: those its objective uses as one, except what the goal wrote itself. "A guide people
 * can follow, saved as guide.md" made the finished guide its own specification, and "done" was refused for want of a checklist
 * of it (E-1435). `wrote`: the paths of the goal's own writing steps.
 */
export function briefFiles(objective: string, wrote: readonly string[], exists: (p: string) => boolean): string[] {
  const own = new Set(wrote.map((p) => baseName(p)));
  return specFiles(objective, (p) => !own.has(baseName(p)) && exists(p));
}
const baseName = (p: string): string => p.split(/[\\/]/).at(-1)!.toLowerCase();

export interface Verdict { ok: boolean; reason?: string; /** When ok: the checklist files (as named) the verdict rests on. */ checklists?: string[] }

export interface GateInput {
  objective: string;
  /** Docs the goal wrote (see `writtenDocs`), as the model named them. */
  docs: readonly string[];
  /** The specification files the goal was given (`briefFiles`); without it, every file its objective uses as one that is there now. */
  specs?: readonly string[];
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
  const specs = g.specs ?? specFiles(g.objective, g.exists);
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
  return { ok: true, checklists: [...new Set(items.map((i) => i.file))] };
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

/** A project workspace as the gate needs it: its id, the folder of its files, and its own way to write one. */
export interface GateWorkspace { id: string; filesDir: string; write: (rel: string, text: string) => unknown }

/** The workspace a file is in, with its path there: what the tools (and the audit) call it, and how it is changed. */
export function inWorkspaceOf(file: string, workspaces: readonly GateWorkspace[]): { ws: GateWorkspace; rel: string } | undefined {
  for (const ws of workspaces) {
    const rel = path.relative(ws.filesDir, file);
    if (path.isAbsolute(file) && rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return { ws, rel: rel.split(path.sep).join("/") };
  }
  return undefined;
}

/** The real-file readers for `acceptanceVerdict`: a relative path is tried against each folder in `roots`. */
export function diskReaders(roots: readonly string[]): Pick<GateInput, "read" | "exists"> & { locate: (p: string) => string | undefined } {
  const find = (p: string): string | undefined => {
    const cands = path.isAbsolute(p) ? [p] : roots.map((r) => path.resolve(r, p));
    return cands.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } });
  };
  return {
    locate: find,
    exists: (p) => find(p) !== undefined,
    read: (p) => { const f = find(p); if (!f) return undefined; try { return fs.readFileSync(f, "utf8").slice(0, 200_000); } catch { return undefined; } },
  };
}

/** Audits that may block one goal's "done" (a lasting disagreement is then reported, not looped on). */
export const MAX_AUDITS = 2;

/**
 * The independent audit of a goal that says it is done (run 3: eight ticked boxes for settings, fullscreen, pause menu, music
 * and lighting that were nowhere in the source). A fresh session with no memory of the work, whose only job is to refute the
 * ticks with tool evidence. Its verdict can only reopen items, never grant "done", so a wrong or lazy auditor costs one session.
 */
export function auditPrompt(title: string, files: readonly string[]): string {
  return [
    `Independent audit of "${title}". You did not do this work and you are not here to be kind to it.`,
    "These acceptance checklists claim every ticked item is done and verified:",
    ...files.map((f) => `- ${f}`),
    "Read them, find the project they describe, and try to REFUTE each ticked item with a tool: search the source for the feature, read the code that should implement it, run the program or its tests. An item you cannot prove from a tool result you got just now counts as failed; a claim about a feature that is not in the source is failed; a test that only parses or imports does not prove behaviour.",
    "Reply with one line per failed item, exactly: FAIL: <the item's text, copied> - <what you found>. Then one last line: AUDIT: <failed> failed of <checked>. Do not fix anything and do not tick or edit any file.",
  ].join("\n");
}

const norm = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** What an audit that was cut off is told when it goes on (E-1562): its conversation above holds what it already proved. */
export const AUDIT_GOES_ON = [
  "This audit was cut off (IMPEX stopped, or no model was available) and goes on now. Everything above already happened and still counts: no work was done on the goal since. Go on with the ticked items you have not settled yet.",
  "Reply as you were asked: one line per failed item, exactly: FAIL: <the item's text, copied> - <what you found>. Then one last line: AUDIT: <failed> failed of <checked>.",
].join("\n");

/** The FAIL lines of an audit reply: the item text each names. */
export function parseAudit(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^[ \t>*_-]*FAIL:\s*(.+?)(?:\s+[-–—]\s+.*)?$/gim)) if (m[1]!.trim()) out.push(m[1]!.trim());
  return out;
}

/** Untick the ticked items an audit named (matched on the start of their normalized text, either way round). */
export function reopen(text: string, failed: readonly string[]): { text: string; reopened: number } {
  const keys = failed.map((f) => norm(f).slice(0, 40)).filter(Boolean);
  let reopened = 0;
  const lines = text.split(/\r?\n/).map((line) => {
    const m = ITEM.exec(line);
    if (!m || m[1] === " ") return line;
    const t = norm(m[2]!);
    if (!keys.some((k) => t.startsWith(k) || k.startsWith(t.slice(0, 40)))) return line;
    reopened++;
    return line.replace(/\[[xX]\]/, "[ ]");
  });
  return { text: lines.join(text.includes("\r\n") ? "\r\n" : "\n"), reopened };
}

// ---------------------------------------------------------------- the program was run, not only started (E-374, ADR-0285)

/** `unexercised`: the goal wrote program source and nothing since showed the program working; `exercised`: something did. */
export type ProgramState = "unexercised" | "exercised";

/** The goal's program state after one work session's steps, carried across sessions on the goal. */
export function programState(prev: ProgramState | undefined, steps: readonly StepRecord[]): ProgramState | undefined {
  let state = prev;
  for (const s of steps) {
    if (writesSource(s)) state = "unexercised";
    else if (state === "unexercised" && exercisesProgram(s)) state = "exercised";
  }
  return state;
}

/** Times a goal's "done" is refused for a program never exercised before the goal ends as blocked instead. */
export const MAX_PROGRAM_REFUSALS = 2;

export const PROGRAM_UNEXERCISED =
  "The program was changed and never run in a way that shows it works since: starting it (Start-Process, start, a background run) " +
  "or seeing its process alive is not a check. Run its tests, or run the program itself in the foreground to its end and read its exit code " +
  "and output. For a window or game, add a test or a headless self-test mode (for pygame: SDL_VIDEODRIVER=dummy and a scripted few frames " +
  "past the first screen) and run that. Then say \"GOAL: done\" again.";
