// Handing the files of a project to their owner (ADR-0093): checked, stored as a private download, and copied to the outputs
// folder, from where a chat channel attaches them. `workspace_deliver` hands over the file the model names; a goal that has
// finished hands over what it made and its answer does not carry (E-1424): both live runs ended in "Goal finished" with the
// name of a folder inside IMPEX, which is nothing a person can open.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { filesIn } from "../shared/reply-files.ts";
import { MAX_BINARY_ARTIFACT, readArtifact, storeArtifact } from "../tools/builtin/artifacts.ts";
import { noteWritten } from "../tools/builtin/trust.ts";
import { extOf, makeZip, MIME, readZip, validateFile } from "./artifacts.ts";
import type { Workspace } from "./store.ts";

export interface HandOver {
  dataDir: string;
  /** Where delivered files are also copied so a chat channel can attach them. Owner only. */
  outputsDir?: string | undefined;
  tenant: string;
}
export interface Handed { name: string; link: string; detail: string; bytes: number; saved?: string }

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
export const sizeOf = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** One file, handed over: a download only this tenant can fetch, and the copy a chat channel sends. */
export function deliverFile(o: HandOver, ws: Workspace, file: string, bytes: Buffer, detail: string, outside = ws.isUntrusted(file)): Handed {
  const name = path.posix.basename(file).replace(/[^a-z0-9._-]/gi, "-").replace(/^[^a-z0-9]+/i, "").slice(0, 80) || "file";
  const stored = storeArtifact(o.dataDir, { name, bytes, contentType: MIME[extOf(name)] ?? "application/octet-stream", tenant: o.tenant, workspace: ws.id, validation: detail });
  let saved = "";
  if (o.outputsDir) {
    const dir = path.join(o.outputsDir, `${slug(ws.meta.title)}-${ws.id.slice(2, 8)}`);
    fs.mkdirSync(dir, { recursive: true });
    saved = path.join(dir, name);
    fs.writeFileSync(saved, bytes);
    noteWritten(saved, outside); // the copy outside the project keeps the mark (E-1518)
  }
  ws.record("verified", `Delivered ${file}`, { evidence: `${detail}; sha256 ${stored.meta.sha256.slice(0, 12)}; ${bytes.length} bytes` });
  return { name, link: stored.path, detail, bytes: bytes.length, ...(saved ? { saved } : {}) };
}

const PROJECT = String.raw`(?<![\\/\w-])w-[a-z0-9]{12}(?![\w-])`;
const CALLED = String.raw`(?:(?:the |this )?(?:project |sandbox )?(?:workspace|project)(?: copy| id)?:? )?(["'\x60]?)`; // "workspace `"
/**
 * What he is told, without IMPEX's own number of a project (E-1953): "Final state (workspace `w-s7tgiqkkrovj` / `invoicing`)" means nothing
 * to him, and no page takes it. The folder that is named with it stays, and so does a path on his computer that runs through it.
 */
export function withoutProjectIds(text: string): string {
  const only = new RegExp(`^${CALLED}${PROJECT}\\1$`, "i");
  const plain = (m: string) => (/^["'`]?[A-Z]/.test(m) ? "The project" : "the project");
  return text
    .replace(new RegExp(`${PROJECT}/(?=[\\w.])`, "g"), "") // `w-…/notes/a.md` is notes/a.md
    .replace(new RegExp(`${CALLED}${PROJECT}\\1\\s*/\\s*(?=["'\x60\\w])`, "gi"), "") // workspace `w-…` / `folder`
    .replace(new RegExp(`^[ \\t]*(?:[-*+][ \\t]+)?${CALLED}${PROJECT}\\1[ \\t]*(?:\\n|$)`, "gim"), "") // a line that says nothing else
    .replace(/ ?\(([^()\n]*)\)/g, (all, inside: string) => {
      const parts = inside.split(/,\s+/), kept = parts.filter((p) => !only.test(p.trim()));
      return kept.length === parts.length ? all : kept.length ? `${all.startsWith(" ") ? " " : ""}(${kept.join(", ")})` : "";
    })
    .replace(new RegExp(`${CALLED}${PROJECT}\\1`, "gi"), plain);
}

/** Never handed over by itself: hidden and scratch folders, installed packages. */
export const SCRATCH = /(?:^|\/)(?:\.[^/]+|node_modules|te?mp)(?:\/|$)/i;
/** What a person opens as it is; a page or a program needs the files around it. */
const OPENS_ALONE = /\.(?:md|txt|pdf|docx?|xlsx?|pptx?|csv|png|jpe?g|gif|webp|svg|ics|mp3|m4a|wav|mp4)$/i;
const MAX_ALONE = 3;
const MAX_PACKED_FILES = 2000;
const MAX_PACKED_BYTES = 64 * 1024 * 1024;

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const topOf = (file: string) => (file.includes("/") ? file.slice(0, file.indexOf("/")) : "");
const named = (text: string, word: string) => new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(text);

/** The contents an answer already hands over: its download links and the files it points at, and what is inside a zip. */
function carriedBy(o: HandOver, answer: string): Set<string> {
  const out = new Set<string>();
  const add = (name: string, bytes: Buffer) => {
    out.add(sha(bytes));
    if (extOf(name) === "zip") try { for (const [, b] of readZip(bytes)) out.add(sha(b)); } catch { /* not one of ours */ }
  };
  for (const m of answer.matchAll(/\/v1\/artifacts\/([a-f0-9-]{36})/g)) {
    const a = readArtifact(o.dataDir, m[1]!, o.tenant);
    if (a) add(a.name, a.bytes);
  }
  for (const f of filesIn(answer)) try { add(f, fs.readFileSync(f)); } catch { /* gone or a folder */ }
  return out;
}

/** The list of requirements a goal kept for itself, by its name and its boxes (E-1955). When he asked for a checklist, or the answer names the file, it is part of the result. */
const OWN_LIST = /(?:^|[-_. ])(?:acceptance|checklist|criteria)/i;
const BOXES = /^\s*[-*+]\s+\[[ xX]\]\s/m;
const ownList = (ws: Workspace, f: string, asked: string, answer: string): boolean =>
  OWN_LIST.test(path.posix.basename(f)) && /\.(?:md|txt)$/i.test(f) && !/check ?list|criteria/i.test(asked) && !named(`${asked}\n${answer}`, path.posix.basename(f)) && BOXES.test(ws.read(f).toString("utf8"));

/**
 * What the goal made in this project: the folders it changed something in, whole (a site with two changed pages is still one
 * site), and the loose files it changed. When the request names one of the folders, that folder is the result and the rest
 * around it is working material, but for the files that the request or the answer names too: "notes/<tool>.md for each, data.csv and
 * report.md" (E-1763). Read from the disk, so what a program of the goal wrote is there too.
 */
function madeIn(ws: Workspace, goal: { objective: string; since: number }, answer: string): string[] {
  const all = ws.list().map((f) => f.path).filter((f) => !SCRATCH.test(f));
  const changed = new Set(all.filter((f) => { try { return fs.statSync(path.join(ws.filesDir, f)).mtimeMs >= goal.since - 2_000; } catch { return false; } }));
  const folders = new Set([...changed].map(topOf).filter(Boolean));
  const asked = [...folders].filter((d) => named(goal.objective, d));
  const whole = asked.length ? new Set(asked) : folders;
  return all.filter((f) => (topOf(f) ? whole.has(topOf(f)) : changed.has(f) && (!asked.length || named(goal.objective, f) || named(answer, f))) && !ownList(ws, f, goal.objective, answer));
}

/**
 * What a goal made and its answer does not hand over, handed over now: the line that says so (`lead`), and the copies to attach.
 * Also for a goal that ended without being finished (E-1571).
 */
export function handOver(o: HandOver, projects: readonly Workspace[], goal: { title: string; objective: string; since: number }, answer: string, lead = "Files"): { note: string; files: string[] } {
  const carried = carriedBy(o, answer);
  const links: string[] = [], files: string[] = [], tooLarge: string[] = [];
  const give = (h: Handed, what: string) => { links.push(`[${h.name}](${h.link}) (${what})`); if (h.saved) files.push(h.saved); };
  for (const ws of projects) {
    const made = madeIn(ws, goal, answer);
    const sizes = new Map(ws.list().map((f) => [f.path, f.bytes]));
    const total = made.reduce((n, f) => n + (sizes.get(f) ?? 0), 0);
    if (made.length > MAX_PACKED_FILES || total > MAX_PACKED_BYTES) { tooLarge.push(`"${ws.meta.title}" (${made.length} files, ${sizeOf(total)})`); continue; }
    const contents = made.map((f): [string, Buffer] => [f, ws.read(f)]);
    const left = contents.filter(([, b]) => !carried.has(sha(b)));
    if (!left.length) continue;
    const names = new Set(left.map(([f]) => path.posix.basename(f).toLowerCase()));
    if (left.length === 1 || (left.length <= MAX_ALONE && names.size === left.length && left.every(([f]) => OPENS_ALONE.test(f)))) {
      if (left.some(([, b]) => b.length > MAX_BINARY_ARTIFACT)) { tooLarge.push(`"${ws.meta.title}" (${sizeOf(total)})`); continue; }
      for (const [f, bytes] of left) {
        const check = validateFile(f, bytes);
        give(deliverFile(o, ws, f, bytes, check.detail), `${sizeOf(bytes.length)}${check.ok ? "" : `, but it failed its check: ${check.detail}`}`);
      }
      continue;
    }
    const tops = new Set(contents.map(([f]) => topOf(f)));
    const zip = makeZip(contents);
    if (zip.length > MAX_BINARY_ARTIFACT) { tooLarge.push(`"${ws.meta.title}" (${made.length} files, ${sizeOf(zip.length)})`); continue; }
    give(deliverFile(o, ws, `${tops.size === 1 && [...tops][0] ? [...tops][0] : slug(goal.title)}.zip`, zip, `zip of ${contents.length} files`, contents.some(([f]) => ws.isUntrusted(f))), `${contents.length} files, ${sizeOf(zip.length)}`);
  }
  const note = [
    links.length ? `${lead}: ${links.join(", ")}.` : "",
    tooLarge.length ? `Too large to attach: the files of ${tooLarge.join(", ")}. They are in the project on the computer where I work.` : "",
  ].filter(Boolean).join("\n");
  return { note, files };
}
