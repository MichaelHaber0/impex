// The folder a terminal stands in (E-2235, GitHub 229). He writes "./qa-work/groceries.csv" and means the file in that folder;
// IMPEX's file tools start from its own workspace. A file he names that is there is given to the model with its full path, one
// that is not there is said to be missing (a free model made up a groceries.csv of its own and worked on that), and after the
// answer the terminal says where the files really are.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord } from "../orchestrator.ts";

const MOST = 8;
/** Relative paths in his words: with a folder in it, or a file name with an ending. No address, no full path. */
export function pathsIn(text: string): string[] {
  const found = new Set<string>();
  for (const raw of text.slice(0, 20_000).split(/[\s"'`,;()<>[\]{}]+/)) {
    const w = raw.replace(/[.:!?]+$/, "");
    if (w.length < 3 || w.length > 300 || /^[a-z][a-z0-9+.-]*:|^www\.|^[\\/~]|@/i.test(w)) continue;
    if (/^\.{1,2}[\\/]./.test(w) || /\.[a-z][a-z0-9]{0,4}$/i.test(w)) found.add(w);
  }
  return [...found].slice(0, MOST);
}

/** What the model is told of the files he names, or undefined when he names none that this folder can tell of. */
export function hereNote(text: string, cwd = process.cwd()): string | undefined {
  const there: string[] = [], missing: string[] = [];
  for (const p of pathsIn(text)) {
    const at = path.resolve(cwd, p);
    let file = false;
    try { file = fs.statSync(at).isFile(); } catch { /* not there */ }
    if (file) there.push(`${p} = ${at}`);
    // "node.js" alone is no missing file, and "example.com/report.pdf" is a web page.
    else if (/[\\/]/.test(p) && !/^(?:[\w-]+\.)+[a-z]{2,}[\\/]/i.test(p)) missing.push(p);
  }
  if (!there.length && !missing.length) return undefined;
  return [`He writes in a terminal that stands in the folder ${cwd}.`,
    there.length ? `Files he names that are there (use the full path): ${there.join("; ")}.` : "",
    missing.length ? `Not there now: ${missing.join("; ")}. If he wants one of these read or changed, tell him it is not there; never make up its contents.` : ""].filter(Boolean).join(" ");
}

const WRITES = new Set(["workspace_write", "workspace_make", "workspace_edit"]);
/** Where the files of this task really are. `workspaces` is the folder that holds the workspaces. */
export function whereFilesAre(steps: readonly StepRecord[], workspaces: string): string[] {
  const files = new Set<string>();
  for (const s of steps) {
    if (!s.ok || !WRITES.has(s.tool)) continue;
    const i = (s.input ?? {}) as { workspace?: unknown; path?: unknown };
    if (typeof i.workspace !== "string" || typeof i.path !== "string") continue;
    const root = path.join(workspaces, i.workspace.trim(), "files"), at = path.resolve(root, i.path.trim().replace(/^[\\/]+/, ""));
    if (at.startsWith(root + path.sep) && fs.existsSync(at)) files.add(at);
  }
  return [...files];
}

/** The lines under the answer: at most eight files, then how many more. */
export function filesFooter(files: readonly string[]): string[] {
  if (!files.length) return [];
  return ["Files, in IMPEX's own folder:", ...files.slice(0, MOST).map((f) => `  ${f}`), ...(files.length > MOST ? [`  and ${files.length - MOST} more beside them`] : [])];
}
