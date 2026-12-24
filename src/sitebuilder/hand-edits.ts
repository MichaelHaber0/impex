// A page the site builder wrote is changed in the site's description, not by hand (E-1975, E-1978). The next build writes it anew,
// so a change by hand never lasts; and one model, whose site had just passed its check, took twelve minutes over 31 of them and left a
// site that no longer said that its form reaches nobody and that its story is an example (live run 3, 2026-12-24). Such an edit now
// changes nothing and is answered with the call that makes the change. What the description has no place for (the head of a page,
// a server file) is edited, with the word that the next build undoes it.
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
const notesOn = (html: string): number[] => NOTES.map(([re]) => html.match(re)?.length ?? 0);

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
const times = (text: string, part: string): number => (part ? text.split(part).length - 1 : 0);
/** Markup with its texts as they read: "We&#39;re" is "We're", and a line break between two tags is none. */
const legible = (html: string): string => html.split(/(<[^<>]{0,4000}>)/).map((p, i) => (i % 2 ? p : words(p))).join("");

/** The words two pieces of markup show or describe (a picture's alt text, a field's hint) and differ in; undefined when the markup itself differs. */
function differences(find: string, replace: string): Array<[string, string]> | undefined {
  const read = (html: string) => {
    const shape: string[] = [], values: string[] = [];
    // A place for the text before and after every tag, so that a text which is taken out leaves the shape as it is.
    let text = "";
    const close = () => { shape.push("text"); values.push(text); text = ""; };
    for (const [part] of html.matchAll(/<[^<>]{0,4000}>|[^<]+|</g)) {
      if (part.length > 1 && part[0] === "<") { close(); shape.push(part.replace(/\s(alt|placeholder)="([^"]*)"/g, (_m, name: string, v: string) => { values.push(v); return ` ${name}=`; })); } else text += part;
    }
    close();
    return { shape: shape.join("\n"), values };
  };
  const a = read(find), b = read(replace);
  if (a.shape !== b.shape) return undefined;
  return a.values.map((v, i): [string, string] => [words(v), words(b.values[i]!)]).filter(([x, y]) => x !== y);
}

interface Change { at: string; old?: string; value?: string }
/**
 * The corrections that make an edit in the description, or the places that could be meant. `seen`: how often the page holds what was to be
 * replaced. What is not on the page as it was sent counts only as the whole of one text of the page's `own` part of the description: a
 * model that looked for a headline "Home" was given the menu's word.
 */
function corrections(spec: Record<string, unknown>, part: string, seen: number, find: string, replace: string): { fix?: Change[]; places?: string[] } {
  const all = [...texts(spec)], own = all.filter(([at]) => at.startsWith(part));
  // Markup of the site's own stands in the description letter by letter.
  const markup = own.filter(([at, t]) => at.endsWith(".html") && t.includes(find));
  if (markup.length) return markup.length === 1 && times(markup[0]![1], find) === 1 ? { fix: [{ at: markup[0]![0], old: find, value: replace }] } : { places: markup.map(([at]) => at) };
  const changed = differences(find, replace), fix: Change[] = [];
  if (!changed?.length) return {};
  // What the header, the menu and the footer show stands outside this page's sections.
  const rest = seen ? all.filter(([at]) => !at.startsWith("pages.") || /^pages\.\d+\.title$/.test(at)) : [];
  for (const [old, value] of changed) {
    if (!old) return {};
    const within = (list: Array<[string, string]>) => { const plain = list.filter(([at]) => !at.endsWith(".html")), whole = plain.filter(([, t]) => words(t) === old); return whole.length || seen !== 1 ? whole : plain.filter(([, t]) => t.includes(old)); };
    const mine = within(own), hits = mine.length ? mine : within(rest);
    if (hits.length !== 1 || seen > 1 || times(hits[0]![1], old) > 1) return hits.length ? { places: hits.map(([at]) => at) } : {};
    const [at, text] = hits[0]!;
    fix.push(words(text) === old ? (value ? { at, value } : { at }) : { at, old, value });
  }
  return { fix };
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
  const parts = file.split("/"), dir = parts.map((_, n) => parts.slice(0, n).join("/")).find((d) => d && ws.exists(`${d}/.site/manifest.json`));
  if (!dir) return undefined;
  const rel = file.slice(dir.length + 1), own = rel.startsWith(".site/");
  const spec = record(ws, `${dir}/.site/spec.json`);
  if (!spec || (!own && !lastBuild(ws, dir).files.includes(rel))) return undefined;
  const page = Array.isArray(spec.pages) ? (spec.pages as Array<{ slug?: unknown }>).findIndex((p) => typeof p?.slug === "string" && pageFile(p.slug) === rel) : -1;
  const app = spec.kind === "app" && rel === "index.html", part = page >= 0 ? `pages.${page}.sections.` : app ? "views." : "";
  const now = ws.exists(file) ? ws.read(file).toString("utf8") : "", at = i.find ? now.indexOf(i.find) : -1, body = Math.max(0, now.search(/<body\b/i));
  const undone = "its next build writes it anew without what is changed by hand";
  const general = `Change the site's description: site_build with fix alone, one { at, value } for each place${page >= 0 ? ` (this page is pages.${page})` : ""}, as many as you like in one call. ${app ? "The markup of the first view is views.0.html" : `Markup of your own goes into an html section${page >= 0 ? ` (pages.${page}.sections.+ adds one)` : ""}`}, styles go into ${dir}/assets/custom.css.`;
  if (!own && (!rel.endsWith(".html") || (at >= 0 && at < body))) return { made: true, say: `site_build wrote this file, and ${undone}. ${general}` };
  const no = `${file} was not changed: site_build writes this ${own ? "record" : "page"}`, find = i.find ?? "", replace = i.replace ?? "";
  // A model that goes on improving a site that has passed never delivers it.
  const report = record(ws, "reports/site/site-report.json"), passed = report?.ok === true && report.complete === true && report.verification === "browser" && report.dir === dir && typeof report.digest === "string" && report.digest === siteDigest(path.join(ws.filesDir, ...dir.split("/")));
  const next = passed ? " The site as it stands has passed its check: change it only for something the owner asked for. Else go on: site_package, workspace_deliver, then your answer." : "";
  if (find && find === replace) return { made: false, say: `${no}, and find and replace are the same: there is nothing to change.${next}` };
  if (!own && (find.match(NOTE_WORDS)?.length ?? 0) > (replace.match(NOTE_WORDS)?.length ?? 0)) {
    return { made: false, say: `${no}, and the note that says what is not real stays until the owner has given the real information (a form is connected by contact.email or contact.formEndpoint with their own address). Leave it, and say in your answer what they have to send.${next}` };
  }
  const { fix, places } = part && find ? corrections(spec, part, times(legible(now.slice(body)), legible(find)), find, replace) : {};
  if (fix) return { made: false, say: `${no}, and ${undone}.${next} Make the change in the site's description; one call takes as many places as you like. Call site_build with this input: ${JSON.stringify({ workspace: ws.id, dir, fix })}` };
  return { made: false, say: `${no}, and ${undone}.${next} ${places ? `The text stands at ${places.slice(0, 6).join(", ")}${places.length > 1 ? ": name the one you mean" : ""}. ` : ""}${general}` };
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
