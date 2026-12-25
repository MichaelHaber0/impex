// The checks that need no browser (ADR-0246): structure, accessibility, links, files, content and security hygiene read
// straight from the site folder. They run everywhere, including the server with no Chrome. What only a browser can see
// (layout at a width, rendered contrast, console errors, a clicked flow) is in check-browser.ts and flows.ts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { byTag, closest, describe, INLINE, linesOf, parseHtml, textOf, type Doc, type El } from "./html.ts";
import { Findings, type Finding } from "./findings.ts";
import { KIND_BY_ID } from "./kinds.ts";
import { CREDITS_FILE, parseCredits } from "./images.ts";
import type { FormTarget } from "./markup.ts";
import { wantsAnswer } from "./own-form.ts";
import { exampleEndpoint, nobodysEmail, scriptUrl } from "./spec.ts";
import { unfinished } from "./unfinished.ts";
import { markupShown } from "./words.ts";

export interface SiteFiles {
  root: string;
  /** Every file under root (posix paths) and its size. */
  files: Map<string, number>;
  /** HTML pages (posix paths, root-relative). */
  pages: string[];
  /** The scan stopped at its file limit: files past it were neither checked nor would be packaged (E-741). */
  truncated: boolean;
  /** Folders and dot files left out (reports, node_modules, .site, .git, other dot names): neither checked nor packaged. */
  skipped: string[];
}

/** Never part of a site: tooling and IMPEX's own bookkeeping. site_package ships exactly what scanSite lists (E-741). */
const SKIP_DIRS = new Set(["node_modules", ".git", "reports", ".site"]);
export const MAX_SITE_FILES = 3000;

export function scanSite(root: string, o: { maxFiles?: number } = {}): SiteFiles {
  const files = new Map<string, number>();
  const skipped: string[] = [];
  const max = o.maxFiles ?? MAX_SITE_FILES;
  let truncated = false;
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (truncated) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (rel === "dist" && e.name.endsWith(".zip")) continue; // what site_package made of a site in the workspace itself
      if (SKIP_DIRS.has(e.name) || (e.name.startsWith(".") && e.name !== "_headers")) { if (r !== ".site" && skipped.length < 20) skipped.push(e.isDirectory() ? `${r}/` : r); continue; }
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile()) {
        if (files.size >= max) { truncated = true; return; }
        try { files.set(r, fs.statSync(path.join(dir, e.name)).size); } catch { /* vanished */ }
      }
    }
  };
  walk(root, "");
  const pages = [...files.keys()].filter((f) => /\.html?$/i.test(f)).sort((a, b) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b)));
  return { root, files, pages, truncated, skipped };
}

/** One digest of everything a check opens and a package holds: every file's name and content. None when the site has more files than are read. */
export function siteDigest(root: string): string | undefined {
  const site = scanSite(root);
  if (site.truncated) return undefined;
  const h = createHash("sha256");
  try { for (const rel of site.files.keys()) h.update(`${rel}\0`).update(createHash("sha256").update(fs.readFileSync(path.join(root, ...rel.split("/")))).digest()); } catch { return undefined; }
  return h.digest("hex");
}

const isExternal = (u: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(u);

/** Resolve a link found on `page` to a root-relative file path, or undefined for a link we do not follow. */
const MESSAGE_WAY = "Use the address the owner set up at a form service, or the owner's email (contact.email). With neither, leave both out: site_build then makes a form that says it is not connected yet.";

export function resolveLocal(page: string, link: string): { file: string; hash: string } | undefined {
  if (!link || isExternal(link)) return undefined;
  const [p, hash = ""] = link.split("#");
  const clean = (p ?? "").split("?")[0]!;
  const base = clean === "" ? page : clean.startsWith("/") ? clean.slice(1) : path.posix.join(path.posix.dirname(page), clean);
  const file = path.posix.normalize(base);
  return { file: file === "." || file === "" ? "index.html" : file.endsWith("/") ? path.posix.join(file, "index.html") : file, hash };
}

type Holds = { has(file: string): boolean };
/** The file an address on the site opens, also by its short form ("/about"). */
const opens = (file: string, files: Holds): string | undefined => [file, `${file}.html`, path.posix.join(file, "index.html")].find((f) => files.has(f));
/**
 * Whether something on the site itself takes what a form sends to one of its own addresses (E-1979): a page takes what a form puts
 * into its address, and a host such as Netlify, named in the markup, takes a message. No program does, on a static site. Undefined
 * for an address that is not on the site. The build and the check both ask here.
 */
export function siteTakes(page: string, form: FormTarget, files: Holds): boolean | undefined {
  const r = !form.to || form.to === "#" || /^[a-z][a-z\d+.-]*:/i.test(form.to) ? undefined : resolveLocal(page, form.to);
  return r && (form.hosted || (!form.post && opens(r.file, files) !== undefined));
}

const nameOf = (el: El): string => {
  const aria = el.attrs["aria-label"]?.trim();
  if (aria) return aria;
  const t = textOf(el);
  if (t) return t;
  const alt = byAll(el).find((c) => c.tag === "img" && c.attrs.alt?.trim());
  if (alt) return alt.attrs.alt!;
  return el.attrs.title?.trim() ?? "";
};
/** Words that name what stands beside or below them: "Item name" is a label there, no stand-in (E-2062). */
const ASKS = new Set(["label", "legend", "th", "dt"]);
const NOT_TEXT = new Set(["iframe", "video", "audio", "canvas", "object", "embed", "table", "address", "dl", "time", "input", "select", "textarea"]);
/** A note of the builder's own on what is not real yet: no content of the page. */
const BUILDERS_NOTE = /^(?:Sample content\.|This form is not connected yet:)/;
const classed = (el: El, name: string): boolean => (el.attrs.class ?? "").split(/\s+/).includes(name);
/**
 * What a page itself says: the text of its main part, without the frame it shares with the others (E-1981: a page of three names
 * passed on the words of its footer). Undefined where few words are no fault: the page is a form, a map, a video, a table, an
 * address, a way to call or write, several pictures or one with its caption, an index of other pages, or it holds what a visitor came
 * for: a price, or who somebody is.
 */
export function ownText(doc: Doc): string | undefined {
  const main = doc.all.find((e) => e.tag === "main" || e.attrs.role === "main"), top = main ?? doc.all.find((e) => e.tag === "body");
  if (!top) return "";
  const parts: string[] = [];
  let pictures = 0, links = 0, enough = false;
  const read = (el: El): void => {
    for (const c of el.children) {
      if (typeof c === "string") { parts.push(c); continue; }
      if (/^(?:script|style|noscript|template)$/.test(c.tag) || c.attrs.hidden !== undefined || c.attrs["aria-hidden"] === "true" || (!main && /^(?:header|nav|footer|aside)$/.test(c.tag)) || (c.tag === "p" && BUILDERS_NOTE.test(textOf(c)))) continue;
      if (c.tag === "img") pictures++;
      if (c.tag === "a" && c.attrs.href && !classed(c, "btn")) links++;
      if ((NOT_TEXT.has(c.tag) && (c.attrs.type ?? "").toLowerCase() !== "hidden") || (c.tag === "a" && /^(?:mailto|tel|sms):/i.test(c.attrs.href ?? "")) || classed(c, "price") || (c.tag === "figcaption" && textOf(c).length > 11 && el.children.some((x) => typeof x !== "string" && /^(?:img|picture|a)$/.test(x.tag))) || (classed(c, "person") && c.children.some((x) => typeof x !== "string" && x.tag === "p"))) enough = true;
      parts.push(" "); read(c); parts.push(" ");
    }
  };
  read(top);
  const says = parts.join("").replace(/\s+/g, " ").trim();
  return enough || pictures > 1 || links > 2 || /\p{Sc}\s?\d|\d\s?\p{Sc}/u.test(says) ? undefined : says;
}
/** How much a text says, counted in Latin letters: a character of Chinese, Japanese or Korean says about three, and a figure ("7 to 16") is a fact (E-2056). */
const weight = (t: string): number => t.length + 2 * (t.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0) + 9 * (t.match(/\d+(?:[.:,]\d+)*/g)?.length ?? 0);
/**
 * What such a page says when a visitor learns nothing from it: fewer than 120 characters. Real pages of five built sites had 450 and
 * more, the empty ones 50 and 115. The front page may be a line and a button.
 */
function thinText(rel: string, doc: Doc): string | undefined {
  const says = ownText(doc);
  return says !== undefined && weight(says) < (rel === "index.html" ? 60 : 120) ? says : undefined;
}
/** The pages that say too little, of those a visitor finds (not the one for a wrong address, or a word of thanks). */
export function thinPages(files: ReadonlyMap<string, string>): string[] {
  return [...files].filter(([rel, html]) => /\.html?$/i.test(rel) && !/<meta name="robots" content="[^"]*noindex/i.test(html) && thinText(rel, parseHtml(html)) !== undefined).map(([rel]) => rel);
}
function byAll(el: El): El[] { const out: El[] = []; for (const c of el.children) if (typeof c !== "string") { out.push(c, ...byAll(c)); } return out; }

const HEADING = /^h([1-6])$/;
const NON_LABELED = new Set(["hidden", "submit", "button", "reset", "image"]);

export interface StaticOptions { kind?: string | undefined; readFile?: (rel: string) => string | undefined }

/** What a form field is called on its page. */
function fieldName(doc: Doc, e: El): string {
  const l = doc.all.find((x) => x.tag === "label" && e.attrs.id !== undefined && x.attrs.for === e.attrs.id) ?? closest(e, "label");
  return ((l ? labelText(l) : "") || e.attrs["aria-label"] || e.attrs.placeholder || e.attrs.name || e.attrs.id || "").replace(/\s+/g, " ").trim().slice(0, 100);
}
/**
 * A flow that fills in and sends a page's form, written with the names the form really has, as JSON to copy (E-1299). What the
 * page says after sending is not known from its markup, so that one word is left to whoever built it. A form that goes to the mail
 * program or to another site's form service shows nothing here: its flow ends by checking that it was really sent (E-1394).
 */
function formFlow(doc: Doc, form: El, page: string): string | undefined {
  const inside = doc.all.filter((e) => closest(e, "form") === form);
  const steps: object[] = [{ do: "goto", path: `/${page}` }];
  for (const e of inside) {
    const target = fieldName(doc, e);
    if (!target) continue;
    const type = (e.attrs.type ?? "text").toLowerCase();
    if (e.tag === "textarea") steps.push({ do: "type", target, text: "A test message" });
    else if (e.tag === "select") {
      const o = doc.all.filter((x) => x.tag === "option" && closest(x, "select") === e).find((x) => x.attrs.value !== "" && x.attrs.disabled === undefined && textOf(x));
      if (o) steps.push({ do: "select", target, option: textOf(o).slice(0, 200) });
    } else if (e.tag === "input") {
      if (/^(?:checkbox|radio)$/.test(type)) { if (e.attrs.required !== undefined) steps.push({ do: "check", target }); }
      else if (Object.hasOwn(PICK, type)) { if (e.attrs.required !== undefined) steps.push({ do: "type", target, text: within(PICK[type]!, e) }); }
      else if (/^(?:text|search|email|tel|url|number|password)$/.test(type)) steps.push({ do: "type", target, text: type === "email" || /e-?mail/i.test(target) ? "test@example.com" : type === "tel" ? "555 010 0199" : type === "url" ? "https://example.com" : type === "number" ? (e.attrs.min || "1") : "Test".padEnd(Math.min(200, Number(e.attrs.minlength) || 0), "x") });
    }
  }
  const send = inside.find((e) => (e.tag === "button" && (e.attrs.type ?? "submit") === "submit") || (e.tag === "input" && e.attrs.type === "submit"));
  const name = send ? (send.attrs["aria-label"] || textOf(send) || send.attrs.value || "").trim() : "";
  if (steps.length < 2 || !name) return undefined;
  steps.push({ do: "click", target: name.slice(0, 200) });
  const away = /^mailto:/i.test(form.attrs.action ?? "") || /^(?:https?:)?\/\//i.test(form.attrs.action ?? "");
  steps.push(away ? { do: "expect", sent: true } : { do: "expect", text: AFTER_SENDING });
  return JSON.stringify({ name: `form on ${page}`.slice(0, 60), steps });
}
/** What goes into a required field that has a picker, kept inside its own min and max. */
const PICK: Record<string, string> = { date: "2030-01-15", time: "12:00", "datetime-local": "2030-01-15T12:00", month: "2030-01", week: "2030-W03" };
const within = (v: string, e: El): string => (e.attrs.min && v < e.attrs.min ? e.attrs.min : e.attrs.max && v > e.attrs.max ? e.attrs.max : v);
/** The first text a visitor reads that is markup: tags, "&amp;", **bold** (E-1986). Not in code samples and fields. */
function spokenMarkup(el: El): { el: El; text: string } | undefined {
  for (const c of el.children) {
    if (typeof c === "string") { const text = markupShown(c, c === el.children[0] && !INLINE.has(el.tag)); if (text) return { el, text }; }
    else if (!/^(?:script|style|noscript|template|title|head|code|pre|kbd|samp|textarea)$/.test(c.tag)) { const hit = spokenMarkup(c); if (hit) return hit; }
  }
  return undefined;
}

/** The words of a label without the text of a field it wraps. */
const labelText = (l: El): string => l.children.map((c) => (typeof c === "string" ? c : /^(?:select|textarea|input|button)$/.test(c.tag) ? "" : ` ${labelText(c)} `)).join("").replace(/\s+/g, " ").trim();
export const AFTER_SENDING = "PUT HERE the words the page shows after sending";

export function checkStatic(site: SiteFiles, out: Findings, o: StaticOptions = {}): { pages: Array<{ file: string; title: string; text: string; ids: Set<string>; sample: boolean }>; forms: string[]; readyForms: string[]; flowFor: Map<string, string> } {
  const read = o.readFile ?? ((rel: string) => { try { return fs.readFileSync(path.join(site.root, rel), "utf8"); } catch { return undefined; } });
  const add = (f: Finding) => out.add(f);
  const docs = new Map<string, Doc>();
  // An app (assets/app.js, the hash router) shows its views by #/name and handles its forms with JavaScript, which site_check's flows test.
  const isApp = site.files.has("assets/app.js");
  /** The site's own script may answer a form before the browser opens its address. */
  const ownSubmit = site.pages.length > 0 && [...site.files.keys()].some((f) => /\.m?js$/i.test(f) && /submit/i.test(read(f) ?? ""));
  const info: Array<{ file: string; title: string; text: string; ids: Set<string>; sample: boolean }> = [];
  /** Pages that hold a form a visitor fills in (a search box is not one): a flow must exercise it (E-883). */
  const formPages = new Set<string>();
  const flowFor = new Map<string, string>(); // page -> a flow for its main form, with the form's own names (E-1299)
  const mostFields = new Map<string, number>();
  const readyForms = new Set<string>(); // the contact section's own form: its markup is generated and its action is checked above

  if (site.truncated) add({ id: "too-many-files", severity: "major", category: "completeness", message: `The site folder has more than ${site.files.size} files: the check stopped there, so the rest was not checked and would not be packaged.`, fix: "Remove files the site does not use (build output, sources, archives), or check the built folder only." });
  if (site.skipped.length) add({ id: "files-left-out", severity: "info", category: "completeness", message: `Left out of the check and of the package: ${site.skipped.join(", ")}.`, fix: "Nothing to do if they are not part of the site; a folder the site needs must not be named reports or node_modules or start with a dot." });
  if (!site.pages.length) {
    add({ id: "no-pages", severity: "blocker", category: "content", message: "The folder has no HTML page.", fix: "Build the site (site_build) or write index.html here." });
    return { pages: [], forms: [], readyForms: [], flowFor: new Map() };
  }
  if (!site.files.has("index.html")) add({ id: "no-index", severity: "blocker", category: "content", message: "There is no index.html: a visitor at the site's address would see nothing.", fix: "Add index.html (the home page)." });

  for (const page of site.pages) {
    const src = read(page);
    if (src === undefined) continue;
    const doc = parseHtml(src);
    docs.set(page, doc);
    const ids = new Set(doc.all.filter((e) => e.attrs.id).map((e) => e.attrs.id!));
    const html = doc.all.find((e) => e.tag === "html");
    const title = doc.all.find((e) => e.tag === "title");
    const titleText = title ? textOf({ ...title, children: title.children }, new Set()).trim() : "";
    const body = doc.all.find((e) => e.tag === "body");
    const visible = body ? textOf(body) : "";
    info.push({ file: page, title: titleText, text: visible, ids, sample: /Sample content\./.test(src) });
    const here = (f: Omit<Finding, "page">): void => add({ ...f, page });
    const noindex = doc.all.some((e) => e.tag === "meta" && e.attrs.name === "robots" && /noindex/i.test(e.attrs.content ?? ""));

    // --- document
    if (!doc.hasDoctype) here({ id: "doctype", severity: "minor", category: "content", message: "No <!doctype html>: browsers fall back to quirks mode (layout differs).", fix: "Start the file with <!doctype html>." });
    if (!html?.attrs.lang) here({ id: "lang", severity: "major", category: "a11y", message: "The <html> element has no lang attribute: screen readers pick the wrong voice and translation tools guess.", fix: 'Add lang="en" (or the page language) to <html>.' });
    if (!doc.all.some((e) => e.tag === "meta" && (e.attrs.charset !== undefined || /charset/i.test(e.attrs["http-equiv"] ?? "")))) here({ id: "charset", severity: "major", category: "content", message: "No character set declared: accented letters and symbols can show as garbage.", fix: 'Add <meta charset="utf-8"> first in <head>.' });
    if (!titleText) here({ id: "title", severity: "major", category: "seo", message: "The page has no <title>.", fix: "Add a <title> of 30 to 60 characters that names the page and the site." });
    else if (titleText.length > 70 || titleText.length < 10) here({ id: "title-length", severity: "minor", category: "seo", message: `The title is ${titleText.length} characters (search results cut at about 60).`, fix: "Use 30 to 60 characters." });
    const desc = doc.all.find((e) => e.tag === "meta" && e.attrs.name === "description");
    if (!noindex) {
      if (!desc?.attrs.content?.trim()) here({ id: "meta-description", severity: "minor", category: "seo", message: "No meta description: search results show a random snippet.", fix: 'Add <meta name="description" content="..."> of 70 to 160 characters.' });
      else if (desc.attrs.content.length > 175) here({ id: "meta-description-length", severity: "minor", category: "seo", message: `The meta description is ${desc.attrs.content.length} characters (cut at about 160).`, fix: "Shorten it." });
    }
    const vp = doc.all.find((e) => e.tag === "meta" && e.attrs.name === "viewport");
    if (!vp) here({ id: "viewport", severity: "major", category: "layout", message: "No viewport meta tag: a phone shows the desktop layout shrunk to a tiny size.", fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' });
    else {
      if (!/width\s*=\s*device-width/i.test(vp.attrs.content ?? "")) here({ id: "viewport-width", severity: "major", category: "layout", message: "The viewport tag does not say width=device-width.", fix: 'Use content="width=device-width, initial-scale=1".' });
      if (/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(vp.attrs.content ?? "")) here({ id: "zoom-blocked", severity: "major", category: "a11y", message: "The viewport tag blocks pinch zoom: people with low vision cannot enlarge the page.", fix: "Remove user-scalable=no and maximum-scale." });
    }
    if (!doc.all.some((e) => e.tag === "link" && /\bicon\b/i.test(e.attrs.rel ?? ""))) here({ id: "favicon", severity: "minor", category: "content", message: "No favicon link: browsers request /favicon.ico and show a blank icon.", fix: 'Add <link rel="icon" href="favicon.svg">.' });

    // --- landmarks and headings
    if (!doc.all.some((e) => e.tag === "main" || e.attrs.role === "main")) here({ id: "landmark-main", severity: "major", category: "a11y", message: "No <main> landmark: keyboard and screen-reader users cannot jump to the content.", fix: "Wrap the page's main content in <main>." });
    for (const lm of ["header", "nav", "footer"]) if (!noindex && !doc.all.some((e) => e.tag === lm)) here({ id: `landmark-${lm}`, severity: "minor", category: "a11y", message: `No <${lm}> landmark.`, fix: `Use <${lm}> for that part of the page.` });
    const heads = doc.all.filter((e) => HEADING.test(e.tag) && e.attrs.hidden === undefined);
    const h1 = heads.filter((e) => e.tag === "h1");
    if (h1.length === 0) here({ id: "h1-missing", severity: "major", category: "a11y", message: "The page has no <h1>.", fix: "Give the page one <h1> that says what it is." });
    else if (h1.length > 1) here({ id: "h1-many", severity: "minor", category: "a11y", message: `${h1.length} <h1> elements.`, fix: "Keep one <h1> per page; use <h2> for sections." });
    let prev = 0;
    for (const h of heads) { const n = Number(HEADING.exec(h.tag)![1]); if (prev && n > prev + 1) here({ id: "heading-skip", severity: "minor", category: "a11y", message: `Heading level jumps from h${prev} to h${n}.`, where: describe(h), fix: "Do not skip levels; restyle with CSS instead." }); prev = n; if (!textOf(h)) here({ id: "heading-empty", severity: "minor", category: "a11y", message: "An empty heading.", where: describe(h), fix: "Remove it or give it text." }); }
    const says = noindex || isApp ? undefined : thinText(page, doc);
    if (says !== undefined) here({ id: "page-thin", severity: "major", category: "content", message: `Besides its menu and footer the page says only "${says}": a visitor learns nothing from it.`, fix: "Say there what a visitor came for: what each thing is and costs, the story, how it works. What you make up for it is an example (sample: true on its section)." });
    // Contact details the spec declared sample are marked by the builder; the page already says "Sample content" (E-899).
    const raw = body && spokenMarkup(body);
    if (raw) here({ id: "markup-shown", severity: "major", category: "content", message: `The visitor reads markup as text: "${raw.text}".`, where: describe(raw.el), fix: "Write the words without tags and signs: a text of the description takes \"## \", \"- \", **bold** and [label](page.html), an html section takes real tags. Code that is meant to be read goes inside <code> or <pre>." });
    const words = unfinished(body ? linesOf(body) : visible), ph = (body ? unfinished(linesOf(body, ASKS)) : words).find((w) => w.kind !== "open"), open = words.find((w) => w.kind === "open");
    if (ph) here({ id: "placeholder-text", severity: "major", category: "content", message: `The page shows ${ph.what} ("${ph.words.slice(0, 80)}").`, fix: "Replace it with the real text, or remove the section." });
    if (open) here({ id: "unfinished-text", severity: "minor", category: "content", message: `The page shows ${open.what} ("${open.words.slice(0, 80)}").`, fix: "Finish it or remove the part." });

    // --- images
    for (const im of byTag(doc, "img")) {
      const where = describe(im);
      if (im.attrs.alt === undefined) here({ id: "img-alt", severity: "major", category: "a11y", message: "A picture has no alt attribute.", where, fix: 'Say what it shows (alt="..."), or alt="" if it is only decoration.' });
      else if (/\.(?:jpe?g|png|gif|webp|svg|avif)\b|^(?:image|img|photo|picture|screenshot)\b[\s\d_-]*$/i.test(im.attrs.alt.trim())) here({ id: "img-alt-filename", severity: "minor", category: "a11y", message: `The alt text "${im.attrs.alt.slice(0, 40)}" is a file name or a generic word.`, where, fix: "Describe what the picture shows." });
      if (im.attrs.width === undefined || im.attrs.height === undefined) here({ id: "img-size", severity: "minor", category: "performance", message: "A picture has no width and height attributes: the page jumps when it loads (layout shift).", where, fix: "Add the picture's real width and height attributes." });
      const src = im.attrs.src;
      if (!src) { here({ id: "img-src", severity: "major", category: "content", message: "A picture has no src.", where, fix: "Give it a src or remove it." }); continue; }
      if (src.startsWith("data:")) continue;
      if (isExternal(src)) { here({ id: "external-resource", severity: "minor", category: "security", message: `A picture loads from another site (${new URL(src.startsWith("//") ? `https:${src}` : src, "https://x").host}).`, where, fix: "Save the picture into the site folder: it then works offline, loads faster and tells no third party who visited." }); continue; }
      const r = resolveLocal(page, src);
      if (r && !site.files.has(r.file)) here({ id: "img-broken", severity: "major", category: "content", message: `The picture ${src} does not exist.`, where, fix: "Add the file, correct the path, or remove the picture." });
      else if (r && (site.files.get(r.file) ?? 0) > 400_000 && !/\.svg$/i.test(r.file)) here({ id: "img-heavy", severity: "minor", category: "performance", message: `The picture ${src} is ${Math.round((site.files.get(r.file) ?? 0) / 1024)} KB.`, where, fix: "Resize it to the size it is shown at and compress it (WebP or AVIF, under about 200 KB)." });
    }

    // --- addresses that run code on other elements (a form action, a frame, a formaction), however they are written (E-741)
    for (const el of doc.all) {
      if (el.tag === "a") continue;
      const bad = ["href", "src", "action", "formaction", "xlink:href", "poster", "data"].find((k) => el.attrs[k] !== undefined && scriptUrl(el.attrs[k]!));
      if (bad) here({ id: "link-javascript", severity: "major", category: "security", message: `A javascript: address in ${el.tag} ${bad} (blocked by a strict content security policy).`, where: describe(el), fix: "Use a real address, or code in a script file." });
    }
    // --- links
    const seenLinks = new Set<string>();
    for (const a of byTag(doc, "a")) {
      const where = describe(a);
      const h = a.attrs.href;
      if (h === undefined) { if (!a.attrs.name && !a.attrs.id) here({ id: "link-no-href", severity: "minor", category: "a11y", message: "A link without an href is not keyboard focusable.", where, fix: "Give it an href, or use a <button>." }); continue; }
      if (!nameOf(a)) here({ id: "link-name", severity: "major", category: "a11y", message: "A link has no text or label: a screen reader says only 'link'.", where, fix: "Add visible text or aria-label." });
      else if (/^(?:click here|here|read more|more|link)$/i.test(nameOf(a).trim()) && !a.attrs["aria-label"]) here({ id: "link-vague", severity: "minor", category: "a11y", message: `The link text "${nameOf(a)}" does not say where it goes.`, where, fix: "Say what is on the other side (for example 'Read the delivery terms')." });
      if (scriptUrl(h)) { here({ id: "link-javascript", severity: "major", category: "security", message: "A javascript: link (blocked by a strict content security policy).", where, fix: "Use a real address or a <button>." }); continue; }
      if (h === "#" || h === "") { here({ id: "link-dead", severity: "minor", category: "functional", message: 'A link goes nowhere (href="#").', where, fix: "Point it at a real page or section, or make it a button." }); continue; }
      if (/^http:\/\//i.test(h)) here({ id: "link-insecure", severity: "minor", category: "security", message: `A link uses http:// (${h.slice(0, 50)}).`, where, fix: "Use https://." });
      if (a.attrs.target === "_blank" && !/noopener|noreferrer/i.test(a.attrs.rel ?? "")) here({ id: "link-noopener", severity: "minor", category: "security", message: 'A link opens a new tab without rel="noopener".', where, fix: 'Add rel="noopener".' });
      if (isExternal(h) || /^(?:mailto|tel|sms):/i.test(h)) continue;
      const r = resolveLocal(page, h);
      if (!r || seenLinks.has(h)) continue;
      seenLinks.add(h);
      const target = opens(r.file, site.files);
      if (!target) { here({ id: "link-broken", severity: "blocker", category: "functional", message: `The link ${h} goes to a page that does not exist.`, where, fix: "Create that page or correct the link." }); continue; }
      if (r.hash && isApp && r.hash.startsWith("/")) {
        const view = r.hash.slice(1).split("?")[0];
        const targetDoc = docs.get("index.html") ?? parseHtml(read("index.html") ?? ""); // the router lives in index.html
        if (view && !targetDoc.all.some((e) => e.attrs["data-view"] === view)) here({ id: "anchor-broken", severity: "major", category: "functional", message: `The link ${h} opens the view "${view}", which the app does not have.`, where, fix: "Add the view to the spec or correct the link." });
      } else if (r.hash) {
        const targetDoc = docs.get(target) ?? (/\.html?$/i.test(target) ? parseHtml(read(target) ?? "") : undefined);
        if (targetDoc && !targetDoc.all.some((e) => e.attrs.id === r.hash || (e.tag === "a" && e.attrs.name === r.hash))) here({ id: "anchor-broken", severity: "major", category: "functional", message: `The link ${h} points at #${r.hash}, which is not on ${target}.`, where, fix: "Add the id to the section or correct the link." });
      }
    }

    // --- forms and controls
    for (const el of byTag(doc, "input", "select", "textarea")) {
      if (el.tag === "input" && NON_LABELED.has((el.attrs.type ?? "text").toLowerCase())) continue;
      const labelled = el.attrs["aria-label"]?.trim() || el.attrs["aria-labelledby"] || el.attrs.title?.trim() || closest(el, "label") || (el.attrs.id && doc.all.some((l) => l.tag === "label" && l.attrs.for === el.attrs.id));
      if (!labelled) here({ id: "field-label", severity: "major", category: "a11y", message: `A ${el.tag} field has no label${el.attrs.placeholder ? " (a placeholder is not a label: it disappears when typing)" : ""}.`, where: describe(el), fix: 'Add <label for="id">Name</label> next to it.' });
      if (el.tag === "input" && /^(?:email|tel|url|password|text)$/i.test(el.attrs.type ?? "text") && !el.attrs.autocomplete && /name|email|phone|tel|address|city|zip|postal/i.test(`${el.attrs.name ?? ""} ${el.attrs.id ?? ""}`)) here({ id: "field-autocomplete", severity: "info", category: "a11y", message: "A personal-data field has no autocomplete attribute.", where: describe(el), fix: 'Add autocomplete="name", "email", "tel", ... (WCAG 1.3.5).' });
    }
    for (const b of byTag(doc, "button")) if (!nameOf(b)) here({ id: "button-name", severity: "major", category: "a11y", message: "A button has no text or label.", where: describe(b), fix: "Add text or aria-label." });
    for (const f of byTag(doc, "form")) {
      // A search box is not a form to fill in: role=search, or a form whose only field is a search input (a real form with one extra search input is still a form).
      const fields = byAll(f).filter((c) => (c.tag === "input" && !/^(?:hidden|submit|button|reset|image)$/i.test(c.attrs.type ?? "")) || c.tag === "textarea" || c.tag === "select");
      const isSearch = f.attrs.role === "search" || (fields.length === 1 && fields[0]!.tag === "input" && (fields[0]!.attrs.type ?? "").toLowerCase() === "search");
      // One without a field (the button that closes a dialog) has nothing to fill in: the crawl presses its button (E-1404).
      if (!isSearch && fields.length) (f.attrs["data-impex-form"] === "contact" ? readyForms : formPages).add(page);
      // The page's main form is the one with the most fields, not a newsletter box above it.
      if (!isSearch && fields.length > (mostFields.get(page) ?? 0)) { const flow = formFlow(doc, f, page); if (flow) { flowFor.set(page, flow); mostFields.set(page, fields.length); } }
      const action = f.attrs.action;
      if ((action === undefined || action === "" || action === "#") && !isApp && f.attrs.method?.toLowerCase() !== "dialog") {
        const asks = wantsAnswer(fields.map((e) => ({ type: e.tag === "input" ? (e.attrs.type ?? "").toLowerCase() : e.tag, label: fieldName(doc, e) })));
        // What only the page itself answers (a calculator) needs its own script, and the flow through it shows whether it does (E-1988).
        if (asks || !ownSubmit) here({ id: "form-action", severity: "major", category: "functional", message: `A form has no action: submitting it only reloads the page. ${asks ? "A static site cannot receive a message by itself." : "Nothing on the site answers it."}`, where: describe(f), fix: asks
          ? "Build it with site_build as a contact section with fields: [{ label, type, required?, options? }] in place of your own markup. That form has its labels and its colours, says by itself that it is not connected yet, and goes to contact.email once the owner gave it. Do not make up an address: action is only for a form service or an email address that the owner named."
          : "Answer it on the page: a submit listener in assets/main.js that calls preventDefault() and writes the result into an element with role=\"status\"." });
      }
      // Where the message goes (E-1413): a made-up address loses it, and a real-looking one is only as good as its owner says.
      const mail = /^mailto:([^?]*)/i.exec(action ?? "")?.[1], posts = /^https?:/i.test(action ?? "");
      let marked = false;
      for (let e: El | null = f; e; e = e.parent) if (e.attrs["data-impex-sample"] !== undefined) marked = true;
      // An address on the site itself: a model wrote /api/wholesale into its form (E-1979).
      const target = { to: (action ?? "").trim(), post: f.attrs.method?.trim().toLowerCase() === "post", hosted: f.attrs["data-netlify"] !== undefined || f.attrs.netlify !== undefined }, lost = !isApp && siteTakes(page, target, site.files) === false;
      // The page is there and takes what a search box puts into its address, not what it posts (E-2060).
      if (lost && isSearch && siteTakes(page, { ...target, post: false }, site.files)) here({ id: "search-method", severity: ownSubmit ? "minor" : "major", category: "functional", message: `A search box sends to ${target.to.slice(0, 120)} with method="post", which a page of a static site does not take: ${ownSubmit ? "unless the site's own script answers first (this check does not try it), " : ""}whoever presses Enter sees an error page.`, where: describe(f), fix: 'Write method="get" there, or leave the method out: the page then opens with what is searched in its address.' });
      else if (lost && isSearch) here({ id: "search-no-page", severity: ownSubmit ? "minor" : "major", category: "functional", message: `A search box opens ${action!.trim().slice(0, 120)}, a page this site does not have: ${ownSubmit ? "unless the site's own script answers first (this check does not try it), " : ""}whoever presses Enter sees an error page.`, where: describe(f), fix: `Let it open the page with what is searched, for example action="${site.pages.find((p) => p !== "index.html" && !/^(?:404|credits)\.html?$/i.test(p)) ?? "index.html"}", and show only what fits in assets/main.js; or take the search box out.` });
      else if (lost) here({ id: "form-made-up-address", severity: "major", category: "functional", message: `A form sends to ${action!.slice(0, 120)}, an address on this site itself, where no program takes a message: nothing sent there reaches anybody.`, where: describe(f), fix: MESSAGE_WAY });
      if (!marked && (mail !== undefined ? nobodysEmail(mail) : posts && exampleEndpoint(action!))) here({ id: "form-made-up-address", severity: "major", category: "functional", message: `A form sends to ${action!.slice(0, 120)}, which looks made up: nothing sent there reaches anybody.`, where: describe(f), fix: MESSAGE_WAY });
      else if (posts) here({ id: "form-delivery-unknown", severity: "info", category: "functional", message: `A form sends to ${action!.slice(0, 120)}. This check stops the message before it leaves this computer, so nobody has seen one arrive.`, where: describe(f), fix: "Once the site is published, send one real message and look where it arrives." });
      if (!doc.all.some((e) => closest(e, "form") === f && ((e.tag === "button" && (e.attrs.type ?? "submit") === "submit") || (e.tag === "input" && /^(?:submit|image)$/i.test(e.attrs.type ?? ""))))) here({ id: "form-submit", severity: "minor", category: "functional", message: "A form has no submit button.", where: describe(f), fix: 'Add <button type="submit">.' });
    }
    for (const f of byTag(doc, "iframe")) if (!f.attrs.title) here({ id: "iframe-title", severity: "major", category: "a11y", message: "An <iframe> has no title.", where: describe(f), fix: "Add a title attribute that says what it holds." });
    for (const t of byTag(doc, "table")) if (!byAll(t).some((c) => c.tag === "th")) here({ id: "table-header", severity: "minor", category: "a11y", message: "A table has no header cells.", where: describe(t), fix: "Use <th> for the header row or column." });
    for (const e of doc.all) {
      if (e.attrs.tabindex && Number(e.attrs.tabindex) > 0) here({ id: "tabindex-positive", severity: "minor", category: "a11y", message: "A positive tabindex breaks the natural keyboard order.", where: describe(e), fix: 'Use tabindex="0" or remove it.' });
      if (["marquee", "blink", "font", "center"].includes(e.tag)) here({ id: "obsolete-tag", severity: "minor", category: "content", message: `The obsolete <${e.tag}> element.`, where: describe(e), fix: "Use CSS." });
    }
    const dup = new Map<string, number>();
    for (const e of doc.all) if (e.attrs.id) dup.set(e.attrs.id, (dup.get(e.attrs.id) ?? 0) + 1);
    for (const [id, n] of dup) if (n > 1) here({ id: "id-duplicate", severity: "major", category: "a11y", message: `The id "${id}" is used ${n} times: labels and links point at the wrong element.`, fix: "Make ids unique." });
    for (const e of doc.all) for (const attr of ["aria-labelledby", "aria-controls", "aria-describedby"]) for (const ref of (e.attrs[attr] ?? "").split(/\s+/).filter(Boolean)) if (!ids.has(ref)) here({ id: "aria-ref", severity: "minor", category: "a11y", message: `${attr}="${ref}" points at no element on the page.`, where: describe(e), fix: "Fix the id." });

    // --- files the page needs, third parties, inline code
    for (const l of byTag(doc, "link")) {
      const h = l.attrs.href;
      if (!h || /^data:/i.test(h) || !/stylesheet|icon|preload|manifest/i.test(l.attrs.rel ?? "")) continue; // data: is part of the page itself
      if (isExternal(h)) { here({ id: "external-resource", severity: "minor", category: "security", message: `A ${l.attrs.rel} loads from another site (${h.slice(0, 60)}): the visitor's address goes to a third party, and a strict security policy blocks it.`, where: describe(l), fix: "Copy the file into the site folder and link that." }); continue; }
      const r = resolveLocal(page, h);
      if (r && !site.files.has(r.file)) here({ id: "asset-missing", severity: "blocker", category: "functional", message: `The file ${h} does not exist (the page loads without it).`, where: describe(l), fix: "Add the file or correct the path." });
    }
    for (const s of byTag(doc, "script")) {
      const src = s.attrs.src;
      // A browser loads no module from a file on the disk: a finished, tested app did nothing when its owner opened it (E-2132).
      if (/^module$/i.test(s.attrs.type ?? "") && (src ? !isExternal(src) : /\b(?:from|import)\s*\(?\s*["'`]\.{0,2}\//.test(textOf(s, new Set())))) {
        const built = s.attrs.crossorigin !== undefined; // what a build tool writes: not to be rewritten by hand
        here({ id: "needs-server", severity: built ? "minor" : "major", category: "functional", message: "Its script is a module, and a browser loads no module from a file: opened by double-click, as people open what they are sent, the page does nothing. (This test uses a web server, where it works.)", where: describe(s),
          fix: built ? "Tell the owner that it must be put online or opened through a local web server." : "Use plain scripts: take import and export out of the files, load them in order with <script src=\"...\" defer></script>, and share what they need through one object (window.App = { ... }). A test in Node can still load such a file: globalThis.window = globalThis; await import(\"../site/app.js\")." });
      }
      if (src) {
        if (isExternal(src)) here({ id: "external-resource", severity: "minor", category: "security", message: `A script loads from another site (${src.slice(0, 60)}).`, where: describe(s), fix: "Download a pinned copy into the site folder, or drop it." });
        else { const r = resolveLocal(page, src); if (r && !site.files.has(r.file)) here({ id: "asset-missing", severity: "blocker", category: "functional", message: `The script ${src} does not exist.`, where: describe(s), fix: "Add the file or correct the path." }); }
      } else if (!/json/i.test(s.attrs.type ?? "") && textOf(s, new Set()).trim()) here({ id: "inline-script", severity: "minor", category: "security", message: "An inline <script> (a strict content security policy blocks it).", where: describe(s), fix: "Move it to a file under assets/ and load it with src." });
    }
    if (doc.all.some((e) => e.attrs.style !== undefined)) here({ id: "inline-style", severity: "minor", category: "security", message: `${doc.all.filter((e) => e.attrs.style !== undefined).length} element(s) carry a style attribute (a strict content security policy blocks them).`, fix: "Use classes in assets/custom.css." });
    if (doc.all.some((e) => Object.keys(e.attrs).some((k) => /^on[a-z]+$/.test(k)))) here({ id: "inline-handler", severity: "minor", category: "security", message: "Inline event handlers (onclick=...): blocked by a strict content security policy.", fix: "Attach them in a script file with addEventListener." });
    if (src.length > 150_000) here({ id: "html-heavy", severity: "minor", category: "performance", message: `The page's HTML is ${Math.round(src.length / 1024)} KB.`, fix: "Split it or remove repeated markup." });
  }

  // --- the site as a whole
  const total = [...site.files.values()].reduce((a, b) => a + b, 0);
  if (total > 15_000_000) add({ id: "site-heavy", severity: "minor", category: "performance", message: `The site folder is ${(total / 1e6).toFixed(1)} MB.`, fix: "Compress pictures and remove files the pages do not use." });
  if (!site.files.has("404.html")) add({ id: "no-404", severity: "minor", category: "content", message: "No 404.html: a wrong address shows the host's bare error page.", fix: "Add a 404.html that links home." });
  const real = info.filter((p) => !/^404\.html?$/i.test(p.file));
  const titles = new Map<string, string[]>();
  for (const p of real) if (p.title) titles.set(p.title, [...(titles.get(p.title) ?? []), p.file]);
  for (const [t, files] of titles) if (files.length > 1) add({ id: "title-duplicate", severity: "minor", category: "seo", message: `${files.length} pages share the title "${t.slice(0, 50)}" (${files.join(", ")}).`, fix: "Give each page its own title." });
  // Pages no other page links to.
  const linked = new Set<string>(["index.html"]);
  for (const [page, doc] of docs) for (const a of byTag(doc, "a")) { const r = a.attrs.href ? resolveLocal(page, a.attrs.href) : undefined; if (r) linked.add(r.file); }
  for (const p of real) if (!linked.has(p.file) && !linked.has(p.file.replace(/\.html$/, ""))) add({ id: "page-orphan", severity: "minor", category: "content", page: p.file, message: "No other page links here: visitors and search engines cannot find it.", fix: "Link it from the menu or the home page." });
  if (site.files.has("sitemap.xml") === false && real.length > 1 && docs.size) add({ id: "no-sitemap", severity: "info", category: "seo", message: "No sitemap.xml (needs the final address; add baseUrl in the spec once it is known).", fix: "Add baseUrl and rebuild, or write sitemap.xml." });
  if (!site.files.has("_headers")) add({ id: "no-security-headers", severity: "info", category: "security", message: "No _headers file: the host will not send a content security policy unless configured.", fix: "Rebuild with site_build, or add a _headers file." });

  // --- stock pictures (E-736): named as stock, and credited where the licence asks for it
  const credits = parseCredits(read(CREDITS_FILE));
  if (credits.length) {
    const shownOn = new Map<string, string[]>();
    const creditLinks = new Set<string>();
    for (const [page, doc] of docs) {
      for (const im of byTag(doc, "img")) { const r = im.attrs.src ? resolveLocal(page, im.attrs.src) : undefined; if (r) shownOn.set(r.file, [...(shownOn.get(r.file) ?? []), page]); }
      for (const a of byTag(doc, "a")) if (a.attrs.href) creditLinks.add(a.attrs.href);
    }
    for (const c of credits) {
      const on = [...new Set(shownOn.get(c.file) ?? [])];
      if (!on.length) continue;
      add({ id: "stock-picture", severity: "info", category: "content", page: on[0], where: c.file, message: `${c.file} is a STOCK picture from ${c.origin ?? "Wikimedia Commons"} (${c.licenceName || c.licence}, by ${c.author}), shown on ${on.join(", ")}: it is not a photograph of this business, its place, products or people.`, fix: "Never caption or describe it as the owner's own; replace it with the owner's real photographs when they have them." });
      if (c.attributionRequired && !creditLinks.has(c.source)) add({ id: "picture-credit-missing", severity: "major", category: "content", page: on[0], where: c.file, message: `${c.file} is used under ${c.licenceName || c.licence}, which requires credit, but no page links to its source with the author and licence.`, fix: "Rebuild with site_build (it adds credits.html and a footer link), or add the credit line from assets/img/credits.json to a page." });
    }
  }

  // --- completeness against what a visitor of that kind of site expects
  const kind = o.kind ? KIND_BY_ID.get(o.kind) : undefined;
  if (kind) {
    const all = real.map((p) => p.text).join(" \n ");
    for (const e of kind.expects) if (!e.words.test(all)) add({ id: "expected-missing", severity: "minor", category: "completeness", message: `A visitor of a ${kind.label} expects ${e.what}; none was found in the pages' text.`, fix: `Add ${e.what} (a real fact from the owner, or a section marked sample: true).` });
  }
  const samples = info.filter((p) => p.sample).map((p) => p.file);
  if (samples.length) add({ id: "sample-content", severity: "minor", category: "completeness", message: `Sample content is still on: ${samples.join(", ")}. The site is not publish-ready.`, fix: "Nothing for you to repair: only the owner has these facts. Leave the notices where they are, make nothing up, and say in your answer what the owner has to send." });
  // --- custom CSS that uses a colour token the design system does not define: its fixed fallback ignores dark mode (E-884, found live)
  const cssFiles = [...site.files.keys()].filter((f) => /\.css$/i.test(f));
  const sheets = cssFiles.map((f) => ({ f, css: (read(f) ?? "").replace(/\/\*[\s\S]*?\*\//g, "") }));
  const defined = new Set<string>();
  for (const { css } of sheets) { for (const m of css.matchAll(/(--[a-z0-9_-]+)\s*:/gi)) defined.add(m[1]!); for (const m of css.matchAll(/@property\s+(--[a-z0-9_-]+)/gi)) defined.add(m[1]!); } // custom property names are case-sensitive
  for (const { f, css } of sheets) {
    const bad = new Map<string, string>();
    // A colour that is not defined keeps its fixed fallback in dark mode. Found where the property is a colour one (colour, background,
    // fill, stroke, shadow, a border or outline colour) or the fallback is itself a colour; a radius, size or font name is not.
    const COLOUR_PROP = /(?:^|-)(?:color|background|fill|stroke|shadow|border|outline|caret|accent|stop|column-rule|text-decoration)(?:-|$)|^-webkit-text-fill-color$|^filter$|^--/i;
    const NOT_COLOUR_PROP = /(?:radius|width|style|spacing|collapse|image-slice|image-width|image-outset|image-repeat|size|position|origin|clip|attachment|repeat|blend-mode|offset|thickness|skip|line)$/i;
    const COLOUR_VALUE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(|\b(?:white|black|gray|grey|red|green|blue|yellow|orange|purple|pink|transparent|currentcolor)\b/i;
    for (const d of css.matchAll(/([-\w]+)\s*:\s*([^;{}]*)/g)) {
      const prop = d[1]!;
      const propIsColour = COLOUR_PROP.test(prop) && !NOT_COLOUR_PROP.test(prop);
      for (const v of d[2]!.matchAll(/var\(\s*(--[a-z0-9_-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/gi)) {
        const name = v[1]!, fb = (v[2] ?? "").trim();
        if (defined.has(name) || bad.has(name)) continue;
        if ((propIsColour && !/^--/.test(prop)) || COLOUR_VALUE.test(fb)) bad.set(name, fb);
      }
    }
    if (bad.size) add({ id: "undefined-token", severity: "major", category: "visual", where: f, message: `${f} uses ${[...bad].slice(0, 4).map(([n, fb]) => `var(${n}${fb ? `, ${fb}` : ""})`).join(", ")}, but ${bad.size === 1 ? "that name is" : "those names are"} not defined anywhere, so ${bad.size === 1 ? "its" : "their"} fixed fallback colour is used in light AND dark mode (text can vanish in dark mode).`, fix: `Use the design system's own names: --bg, --surface, --surface-2, --text, --heading, --muted, --border, --brand, --on-brand, --accent, --on-accent, --card, --primary, --on-primary (they change with the colour scheme).` });
  }
  return { pages: info, forms: [...formPages], readyForms: [...readyForms], flowFor };
}
