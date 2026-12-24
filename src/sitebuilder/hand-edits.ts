// A page the site builder wrote is changed in the site's description, not by hand (E-1975, E-1978). The next build writes it anew,
// so a change by hand never lasts; and one model, whose site had just passed its check, took twelve minutes over 31 of them and left a
// site that no longer said that its form reaches nobody and that its story is an example (live run 3, 2026-12-24). Such an edit now
// changes nothing and is answered with the way to make the change, and the places where its words stand. Which place is meant is
// never guessed: a call made ready for it changed another text than the one edited. What the description has no place for (the head
// of a page, a server file) is edited, with the word that the next build undoes it.
import { createHash } from "node:crypto";
import path from "node:path";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { cleanRelative } from "../workspace/paths.ts";
import type { Workspace } from "../workspace/store.ts";
import { siteDigest } from "./check-static.ts";
import { plainText } from "./images.ts";
import { pageFile } from "./spec.ts";

export const digest = (content: string | Buffer): string => createHash("sha256").update(content).digest("hex").slice(0, 16);

// ---------------------------------------------------------------- what a build wrote
/** What a page says about itself until the owner has given the real facts, as render.ts writes it. */
const NOTES: ReadonlyArray<[RegExp, string]> = [
  [/<strong>Sample content\.<\/strong>|\bdata-impex-sample\b/g, "that its content is an example"],
  [/<strong>This form is not connected yet:<\/strong> nothing sent here reaches anybody/g, "that its form reaches nobody yet"],
];
/** Without its comments: a note in one is read by nobody. */
function uncommented(html: string): string {
  const out: string[] = [];
  let at = 0;
  for (let from = html.indexOf("<!--"); from >= 0; from = html.indexOf("<!--", at)) {
    out.push(html.slice(at, from));
    const end = html.indexOf("-->", from);
    if (end < 0) return out.join("");
    at = end + 3;
  }
  return [...out, html.slice(at)].join("");
}
/** How many notes a page has that say so; one in a comment is none. */
export const notesIn = (html: string): number => uncommented(html).match(/<strong>(?:Sample content\.|This form is not connected yet:)<\/strong>/g)?.length ?? 0;
const notesOn = (html: string): number[] => { const seen = uncommented(html); return NOTES.map(([re]) => seen.match(re)?.length ?? 0); };

interface Manifest { files: string[]; sums: Record<string, string>; notes: Record<string, number[]> }
/** The record a build leaves of what it wrote. */
export const manifestOf = (files: ReadonlyMap<string, string>): Manifest => ({
  files: [...files.keys()], sums: Object.fromEntries([...files].map(([rel, content]) => [rel, digest(content)])),
  notes: Object.fromEntries([...files].filter(([rel]) => rel.endsWith(".html")).map(([rel, content]) => [rel, notesOn(content)] as const).filter(([, n]) => n.some(Boolean))),
});
const record = (ws: Workspace, file: string): Record<string, unknown> | undefined => { try { const v = JSON.parse(ws.read(file).toString("utf8")) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : undefined; } catch { return undefined; } };
/** What the last build of a site wrote; empty for a site it did not write. */
export function lastBuild(ws: Workspace, dir: string): Manifest {
  const m = record(ws, `${dir}/.site/manifest.json`);
  return { files: Array.isArray(m?.files) ? m.files as string[] : [], sums: (m?.sums ?? {}) as Manifest["sums"], notes: (m?.notes ?? {}) as Manifest["notes"] };
}
/** The generated files that are not what the last build wrote: changed since, by whatever way, or gone. */
export function changedSince(ws: Workspace, dir: string): string[] {
  const { files, sums } = lastBuild(ws, dir);
  return files.filter((rel) => sums[rel] !== undefined && (!ws.exists(`${dir}/${rel}`) || digest(ws.read(`${dir}/${rel}`)) !== sums[rel]));
}
/** The pages whose words the last build did not write: changed by hand since, or never its own. */
export function handWritten(ws: Workspace, dir: string): string[] {
  const { files } = lastBuild(ws, dir), changed = new Set(changedSince(ws, dir));
  return ws.list(dir).map((f) => f.path.slice(dir.length + 1)).filter((rel) => /^[^.][^/]*(?:\/[^.][^/]*)*\.html?$/i.test(rel) && (changed.has(rel) || !files.includes(rel)));
}
/** Pages that say less about what is not real than the build wrote on them, with what is missing. */
export function notesTakenOff(ws: Workspace, dir: string): string[] {
  return Object.entries(lastBuild(ws, dir).notes).flatMap(([rel, had]) => {
    if (!ws.exists(`${dir}/${rel}`)) return []; // a page that is gone: its links say so
    const now = notesOn(ws.read(`${dir}/${rel}`).toString("utf8")), gone = NOTES.flatMap(([, what], i) => (now[i]! < (had[i] ?? 0) ? [what] : []));
    return gone.length ? [`${rel} (${gone.join(" and ")})`] : [];
  });
}

// ---------------------------------------------------------------- where a change belongs
/** The words a description uses for itself: no text of a page. */
const UNSEEN = /^design\.|(?:^|\.)(?:type|id|slug|kind|lang|src|href|icon|source|sourceUrl|baseUrl|formEndpoint)$/;
/** Every text of a description with its place, written as `fix` takes it: "pages.0.sections.1.items.0.price". */
function* texts(v: unknown, at = ""): Generator<[string, string]> {
  if (typeof v === "string") { if (!UNSEEN.test(at)) yield [at, v]; }
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) yield* texts(x, at ? `${at}.${k}` : k);
}
const words = (html: string): string => plainText(html, 200_000);
/** Markup with its texts as they read: "We&#39;re" is "We're", and a line break between two tags is none. */
const legible = (html: string): string => html.split(/(<[^<>]{0,4000}>)/).map((p, i) => (i % 2 ? p : words(p))).join("");
/** The texts of some markup, with what its pictures and fields are described by. */
function textsOf(html: string): string[] {
  const whole = html.slice(0, 4000).replace(/^[^<>]*>/, "").replace(/<[^<>]*$/, "");
  return [...whole.split(/<[^<>]*>/), ...[...whole.matchAll(/\s(?:alt|placeholder)="([^"]*)"/g)].map((m) => m[1]!)].map(words).filter((t) => t.length > 1);
}

/**
 * Where in the description the words stand that an edit was to change, each with its text. What is not on the page as it was sent is
 * looked for only as the whole of one text of this page: a model that looked for a headline "Home" was given the menu's word.
 */
function places(spec: Record<string, unknown>, part: string, onPage: boolean, find: string, replace: string): string[] {
  const kept = new Set(textsOf(replace)), wanted = textsOf(find).filter((t) => !kept.has(t)), own: string[] = [], rest: string[] = [];
  for (const [at, text] of texts(spec)) {
    const mine = at.startsWith(part), markup = at.endsWith(".html"), reads = words(text);
    // What the header, the menu and the footer show stands outside this page's part.
    if (!mine && (!onPage || (at.startsWith("pages.") && !/^pages\.\d+\.title$/.test(at)))) continue;
    if ((markup && text.includes(find)) || wanted.some((w) => (onPage ? reads.includes(w) : reads === w))) (mine ? own : rest).push(`${at} ("${reads.length > 80 ? `${reads.slice(0, 79)}…` : reads}")`);
  }
  return [...own, ...rest];
}

/** Words of the notes: an edit that takes one of them off is told why it stays. */
const NOTE_WORDS = /data-impex-sample|Sample content\.|is an example: its name|are examples\.|Replace (?:this|them) with (?:the )?real|not connected yet|nothing sent here reaches/g;

interface Edit { workspace?: string | undefined; path?: string | undefined; find?: string | undefined; replace?: string | undefined }
/** What to say of an edit in a file site_build wrote, and whether it is made; nothing for a file that is the model's own. */
function word(i: Edit, workspace: (id: string) => Workspace | undefined): { say: string; made: boolean } | undefined {
  const ws = i.workspace ? workspace(i.workspace) : undefined;
  if (!ws || !i.path) return undefined;
  let file: string;
  try { file = cleanRelative(i.path.replace(/^(?:\.\/)?w-[a-z0-9]{12}\//, "")); } catch { return undefined; }
  // The innermost: one site can stand in a folder of another.
  const parts = file.split("/"), dir = parts.map((_, n) => parts.slice(0, n).join("/")).findLast((d) => d && ws.exists(`${d}/.site/manifest.json`));
  if (!dir) return undefined;
  const rel = file.slice(dir.length + 1), own = rel.startsWith(".site/");
  const spec = record(ws, `${dir}/.site/spec.json`);
  if (!spec || (!own && !lastBuild(ws, dir).files.includes(rel))) return undefined;
  const find = i.find ?? "", replace = i.replace ?? "", now = ws.exists(file) ? ws.read(file).toString("utf8") : "", body = Math.max(0, now.search(/<body\b/i));
  const pages = Array.isArray(spec.pages) ? spec.pages as Array<{ slug?: unknown; sections?: unknown }> : [], page = pages.findIndex((p) => typeof p?.slug === "string" && pageFile(p.slug) === rel);
  const app = spec.kind === "app" && rel === "index.html", part = page >= 0 ? `pages.${page}.` : app ? "views." : "";
  const sections = page >= 0 && Array.isArray(pages[page]!.sections) ? (pages[page]!.sections as Array<{ type?: unknown }>).slice(0, 12).map((x, n) => `${n} ${String(x?.type ?? "")}`) : [];
  const undone = "its next build writes it anew without what is changed by hand";
  const change = `Change the site's description: site_build with ${JSON.stringify({ workspace: ws.id, dir, fix: [{ at: "<place>", old: "<words there now>", value: "<new words>" }] })}, one entry for each place, all in one call.`;
  const general = `${page >= 0 ? `This page is pages.${page}, its sections are ${sections.join(", ")}. ` : ""}${app ? "The markup of the first view is views.0.html" : `Markup of your own goes into an html section${page >= 0 ? ` (pages.${page}.sections.+ adds one)` : ""}`}, styles go into ${dir}/assets/custom.css.`;
  // Only what stands in the head alone: the name of the business is in its title and in its text, and "all" would change both.
  const head = find !== "" && now.includes(find) && now.lastIndexOf(find) + find.length <= body;
  if (!own && (!rel.endsWith(".html") || head)) return { made: true, say: `site_build wrote this file, and ${undone}. ${change} ${general}` };
  const no = `${file} was not changed: site_build writes this ${own ? "record" : "page"}`;
  // A model that goes on improving a site that has passed never delivers it.
  const report = record(ws, "reports/site/site-report.json"), passed = report?.ok === true && report.complete === true && report.verification === "browser" && report.dir === dir && typeof report.digest === "string" && report.digest === siteDigest(path.join(ws.filesDir, ...dir.split("/")));
  const next = passed ? " The site as it stands has passed its check: change it only for something the owner asked for. Else go on: site_package, workspace_deliver, then your answer." : "";
  if (find && find === replace) return { made: false, say: `${no}, and find and replace are the same: there is nothing to change.${next}` };
  if (!own && (find.match(NOTE_WORDS)?.length ?? 0) > (replace.match(NOTE_WORDS)?.length ?? 0)) {
    return { made: false, say: `${no}, and the note that says what is not real stays until the owner has given the real information (a form is connected by contact.email or contact.formEndpoint with their own address). Leave it, and say in your answer what they have to send.${next}` };
  }
  const at = part && find ? places(spec, part, legible(now.slice(body)).includes(legible(find)), find, replace) : [];
  return { made: false, say: `${no}, and ${undone}.${next} ${change} ${at.length ? `The words stand at ${at.slice(0, 6).join(", ")}${at.length > 6 ? ` and ${at.length - 6} more` : ""}. ` : ""}${general}` };
}

/** The workspace's edit and write tools for a workspace that may hold a built site. Every other tool comes back as it is. */
export function inItsDescription<T>(tool: Tool<T>, workspace: (id: string) => Workspace | undefined): Tool<T> {
  if (tool.name !== "workspace_edit" && tool.name !== "workspace_write") return tool;
  const run = tool.run.bind(tool);
  return { ...tool, async run(i, ctx): Promise<string | ToolOutput> {
    const more = word(i as Edit, workspace);
    if (more && !more.made) return { text: more.say, failed: true };
    const out = await run(i, ctx);
    if (!more) return out;
    return typeof out === "string" ? `${out}\n${more.say}` : { ...out, text: `${out.text}\n${more.say}` };
  } };
}
