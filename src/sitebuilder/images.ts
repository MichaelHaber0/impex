// Free pictures for a site at $0 (E-736, ADR-0272): `site_image` finds a freely licensed photograph on Wikimedia Commons
// through its keyless public API, keeps only licences that allow reuse on a business site (CC0, public domain, CC BY,
// CC BY-SA; never NC, ND or anything unknown), downloads a thumbnail of a bounded size from Wikimedia's picture hosts only,
// checks that the bytes really are a JPEG, PNG or WebP picture, saves it under assets/img/ and records who made it, the
// licence and the source in assets/img/credits.json. site_build then renders a credits page and a footer link for every
// credited picture the spec uses. Every such picture is STOCK: it shows something like what the owner sells, never the
// owner's own premises, products or people, and the credits and the check say so.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Tool, ToolContext } from "../tools/registry.ts";
import type { Workspace } from "../workspace/store.ts";
import { cleanRelative } from "../workspace/paths.ts";
import { fewerWords, MAX_WORDS, phraseProblem, thingsNamed } from "./picture-words.ts";
import { placeholderIn } from "./unfinished.ts";

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
/**
 * The only hosts site_image talks to; redirects are re-checked against the same list. Wikimedia moved its scaled pictures from
 * upload to thumb.wikimedia.org in 2026 (phabricator T431719); without it every picture was refused (E-1297, found live).
 */
export const IMAGE_HOSTS = new Set(["commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"]);
const USER_AGENT = "IMPEX-SiteBuilder/1.0 (open-source site builder; keyless Commons API use)";
export const MAX_IMAGE_BYTES = 2_000_000;
/** The file check calls a picture over this "heavy" (img-heavy): such a download is refused and the next result tried. */
export const HEAVY_IMAGE_BYTES = 400_000;
const MAX_API_BYTES = 1_500_000;

export type Licence = "CC0" | "Public domain" | "CC BY" | "CC BY-SA";
export interface Credit {
  /** The picture's path inside the site folder, as a spec uses it (assets/img/name.jpg). */
  file: string;
  title: string;
  author: string;
  licence: Licence;
  /** The licence as Commons names it (CC BY-SA 4.0). */
  licenceName: string;
  licenceUrl: string;
  /** The file's page on Commons. */
  source: string;
  attributionRequired: boolean;
  /** The line to show next to or about the picture. */
  attribution: string;
  /** Always true: a picture from a free library, not a photograph of the business. */
  stock: true;
  origin: "Wikimedia Commons";
  alt: string;
  width: number;
  height: number;
  bytes: number;
  query: string;
  fetchedAt: string;
}
export interface CreditsFile { note: string; pictures: Credit[] }
export const CREDITS_FILE = "assets/img/credits.json";
export const CREDITS_NOTE = "Stock pictures from Wikimedia Commons under free licences. They are NOT photographs of this business, its premises, products or people. Keep the attribution for CC BY and CC BY-SA pictures (the credits page does).";

/**
 * The seal site_image puts on what it saved: a digest of the credit's own fields and of the picture's bytes, written to the
 * workspace's progress record (which only tools write), never to a file the model edits. site_check compares it again, so a
 * credit the model rewrote (a licence that drops the credit line), invented or moved to another picture is found.
 */
export function creditSeal(c: Credit, bytes: Buffer): string {
  const fields = [c.file, c.title, c.author, c.licence, c.licenceName, c.licenceUrl, c.source, String(c.attributionRequired), String(c.stock), c.origin, c.alt];
  return createHash("sha256").update(JSON.stringify(fields)).update(createHash("sha256").update(bytes).digest()).digest("hex").slice(0, 32);
}
const SEAL = "picture-seal";

export const creditsOf = (ws: Pick<Workspace, "exists" | "read">, dir: string): Credit[] => parseCredits(ws.exists(`${dir}/${CREDITS_FILE}`) ? ws.read(`${dir}/${CREDITS_FILE}`).toString("utf8") : undefined);
function sealsOf(ws: Pick<Workspace, "progress">): Map<string, string> {
  const sealed = new Map<string, string>();
  for (const e of ws.progress()) { const m = e.by === "tool" ? new RegExp(`^${SEAL} (.+) ([0-9a-f]{32})$`).exec(e.evidence ?? "") : null; if (m) sealed.set(m[1]!, m[2]!); }
  return sealed;
}
/** The credits site_image never wrote: the model fetched a picture another way and wrote its licence by hand (E-1295). */
export function handWrittenCredits(ws: Pick<Workspace, "exists" | "read" | "progress">, dir: string): string[] {
  const sealed = sealsOf(ws);
  return creditsOf(ws, dir).filter((c) => !sealed.has(`${dir}/${c.file}`)).map((c) => c.file);
}

/** What is wrong with the credits of a site folder: a credit or picture that is not what site_image saved. Empty = all sealed and unchanged. */
export function sealProblems(ws: Pick<Workspace, "exists" | "read" | "progress">, dir: string): string[] {
  const credits = creditsOf(ws, dir);
  const sealed = sealsOf(ws);
  const out: string[] = [];
  const credited = new Set(credits.map((c) => `${dir}/${c.file}`));
  for (const [file] of sealed) {
    if (file.startsWith(`${dir}/`) && !credited.has(file) && ws.exists(file)) out.push(`${file.slice(dir.length + 1)}: the picture is still there but its credit was removed`);
  }
  for (const c of credits) {
    const want = sealed.get(`${dir}/${c.file}`);
    if (!want) { out.push(`${c.file}: a credit that site_image did not save (written by hand?)`); continue; }
    let bytes: Buffer;
    try { bytes = ws.read(`${dir}/${c.file}`); } catch { out.push(`${c.file}: the picture is gone`); continue; }
    if (creditSeal(c, bytes) !== want) out.push(`${c.file}: the credit or the picture is not what site_image saved`);
  }
  return out;
}
export const sealEvidence = (dir: string, c: Credit, bytes: Buffer): string => `${SEAL} ${dir}/${c.file} ${creditSeal(c, bytes)}`;

/** Write a picture with its credit, marked as outside text and sealed. */
function savePicture(ws: Workspace, dir: string, credit: Credit, bytes: Buffer): void {
  const file = `${dir}/${credit.file}`, credits = `${dir}/${CREDITS_FILE}`;
  ws.write(file, bytes);
  ws.write(credits, JSON.stringify({ note: CREDITS_NOTE, pictures: [...creditsOf(ws, dir), credit] } satisfies CreditsFile, null, 2));
  ws.markUntrusted([file, credits]);
  ws.record("completed", `Saved a stock picture ${file} from Wikimedia Commons`, { evidence: `${credit.width}x${credit.height}, ${bytes.length} bytes, ${credit.licenceName}, ${credit.source}`.slice(0, 300), by: "tool" });
  ws.record("verified", `Sealed the credit of ${file}`, { evidence: sealEvidence(dir, credit, bytes), by: "tool" });
}
/**
 * What a folder filled before its site was known (E-1405) can give that site, each file with the credit of a picture. A picture
 * whose credit is not what site_image wrote stays where it is: its licence is not known (E-1295).
 */
export function readyFor(from: Workspace, dir: string): Map<string, Credit | undefined> {
  const sealed = sealsOf(from), credits = new Map(creditsOf(from, dir).map((c) => [c.file, c]));
  return new Map(from.list(dir).map((f) => f.path.slice(dir.length + 1)).filter((rel) => {
    const c = credits.get(rel);
    return rel !== CREDITS_FILE && (!c || sealed.get(`${dir}/${rel}`) === creditSeal(c, from.read(`${dir}/${rel}`)));
  }).map((rel) => [rel, credits.get(rel)]));
}
export function takeAlong(from: Workspace, to: Workspace, dir: string): void {
  for (const [rel, credit] of readyFor(from, dir)) {
    const file = `${dir}/${rel}`;
    if (to.exists(file)) continue;
    if (credit) { savePicture(to, dir, credit, from.read(file)); continue; }
    to.write(file, from.read(file));
    if (from.isUntrusted(file)) to.markUntrusted([file]);
  }
}

/** Read assets/img/credits.json of a site folder; an unreadable file is treated as no credits. */
export function parseCredits(text: string | undefined): Credit[] {
  if (!text) return [];
  try {
    const j = JSON.parse(text) as Partial<CreditsFile>;
    return Array.isArray(j.pictures) ? j.pictures.filter((p): p is Credit => !!p && typeof p.file === "string" && typeof p.source === "string" && typeof p.licence === "string").map((p) => {
      // A credit written by hand may lack fields the credits page prints: the build must not crash on it (E-1295).
      const say = (k: "title" | "author" | "licenceName" | "licenceUrl" | "attribution" | "alt", other: string) => (typeof p[k] === "string" ? {} : { [k]: other });
      return { ...p, ...say("title", "Untitled"), ...say("author", "unknown"), ...say("licenceName", p.licence), ...say("licenceUrl", ""), ...say("attribution", ""), ...say("alt", "") };
    }) : [];
  } catch { return []; }
}

/** Commons' licence fields to one of the four licences a business site may use, or why not. */
export function classifyLicence(meta: { License?: string | undefined; LicenseShortName?: string | undefined; NonFree?: string | undefined }): { licence: Licence } | { refused: string } {
  const code = (meta.License ?? "").trim().toLowerCase();
  const short = (meta.LicenseShortName ?? "").trim();
  if (!code && !short) return { refused: "no licence information" };
  if (/^true$/i.test(meta.NonFree ?? "")) return { refused: "marked non-free" };
  const both = `${code} ${short.toLowerCase()}`;
  if (/(?:^|[\s-])(?:nc|nd)(?:[\s-]|$)|noncommercial|non-commercial|noderiv|no deriv/.test(both)) return { refused: `${short || code} does not allow commercial use or changes` };
  if (/^cc0\b|^cc-zero/.test(code) || /^cc0\b/i.test(short)) return { licence: "CC0" };
  if (/^pd(?:$|-)/.test(code) || /^public domain\b/i.test(short)) return { licence: "Public domain" };
  if (/^cc-by-sa(?:-\d|$)/.test(code) || /^cc by-sa \d/i.test(short)) return { licence: "CC BY-SA" };
  if (/^cc-by(?:-\d|$)/.test(code) || /^cc by \d/i.test(short)) return { licence: "CC BY" };
  return { refused: `unknown licence "${short || code}"` };
}

/** Plain text from some HTML (a Commons metadata value, a page's text), bounded. */
export function plainText(html: string | undefined, max = 200): string {
  const t = (html ?? "").replace(/<[^<>]*>/g, " ").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " "; }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[e.toLowerCase()] ?? " ";
  }).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** The kind and real size of a picture from its first bytes (JPEG, PNG, WebP), or undefined when it is none of them. */
export function sniffImage(b: Buffer): { ext: "jpg" | "png" | "webp"; mime: string; width: number; height: number } | undefined {
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.subarray(12, 16).toString("latin1") === "IHDR") {
    return { ext: "png", mime: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { ext: "jpg", mime: "image/jpeg", height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      if (marker === 0xd9 || marker === 0xda) break;
      i += 2 + len;
    }
    return undefined;
  }
  if (b.length >= 30 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") {
    const kind = b.subarray(12, 16).toString("latin1");
    if (kind === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { ext: "webp", mime: "image/webp", width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L" && b[20] === 0x2f) { const v = b.readUInt32LE(21); return { ext: "webp", mime: "image/webp", width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    if (kind === "VP8X") return { ext: "webp", mime: "image/webp", width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  }
  return undefined;
}

export class ImageSourceError extends Error {}
/** Turned away for now (429, 503), with how long the server asked to wait (0 = it did not say). */
class ImageSourceBusy extends ImageSourceError { retryAfterMs = 0; }

/** One https request to an allowed host, redirects followed by hand and each re-checked, no credentials, body capped. */
export async function fetchAllowed(fetchFn: typeof globalThis.fetch, url: string, o: { maxBytes: number; accept: string; signal?: AbortSignal | undefined }): Promise<{ body: Buffer; type: string; url: string }> {
  let at = url;
  for (let hop = 0; hop <= 3; hop++) {
    let u: URL;
    try { u = new URL(at); } catch { throw new ImageSourceError(`Not an address: ${at.slice(0, 80)}`); }
    if (u.protocol !== "https:" || !IMAGE_HOSTS.has(u.hostname) || u.username || u.password || (u.port && u.port !== "443")) throw new ImageSourceError(`Refused to contact ${u.protocol}//${u.host}: site_image talks only to ${[...IMAGE_HOSTS].map((h) => `https://${h}`).join(", ")}.`);
    const res = await fetchFn(u.href, { method: "GET", redirect: "manual", credentials: "omit", headers: { "user-agent": USER_AGENT, accept: o.accept }, ...(o.signal ? { signal: o.signal } : {}) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new ImageSourceError(`${u.hostname} answered HTTP ${res.status} without a location.`);
      at = new URL(loc, u).href;
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const said = `${u.hostname} answered HTTP ${res.status}: ${plainText(text, 200)}`;
      if (res.status !== 429 && res.status !== 503) throw new ImageSourceError(said);
      const busy = new ImageSourceBusy(said);
      busy.retryAfterMs = Math.max(0, Number(res.headers.get("retry-after")) || 0) * 1000;
      throw busy;
    }
    const declared = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > o.maxBytes) throw new ImageSourceError(`${u.hostname} would send ${declared} bytes, over the ${o.maxBytes}-byte limit.`);
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > o.maxBytes) { await reader.cancel().catch(() => {}); throw new ImageSourceError(`${u.hostname} sent more than ${o.maxBytes} bytes.`); }
        chunks.push(Buffer.from(value));
      }
    }
    return { body: Buffer.concat(chunks), type: (res.headers.get("content-type") ?? "").toLowerCase(), url: u.href };
  }
  throw new ImageSourceError("Too many redirects.");
}

/** The waits between tries of a search Commons turned away (live 2026-12-22: 3 of 5 searches in a row, the next one fine). */
const SEARCH_WAITS = [3_000, 6_000, 12_000];
/** The longest one search waits in all, inside the tool's own two minutes. */
const MAX_SEARCH_WAIT = 70_000;
const NO_PICTURE = "A site without this picture is complete: leave the image field out and go on. Do not fetch a picture another way and do not write assets/img/credits.json by hand: site_check fails a picture whose licence site_image did not record.";
const pauseFor = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason as Error);
  const stop = () => { clearTimeout(t); reject(signal!.reason as Error); };
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

/**
 * One search of Commons. "Search is currently too busy", HTTP 429 and 503 mean "not now", so they are waited for (the server's
 * own Retry-After when it names one that fits). Gave up at once before: live five of six pictures were lost that way, and the
 * model wrote the credits by hand (E-1295).
 */
async function searchCommons(fetchFn: typeof globalThis.fetch, query: string, width: number, o: { signal?: AbortSignal | undefined; pause: (ms: number, signal?: AbortSignal) => Promise<void>; waits: readonly number[] }): Promise<{ api: unknown; category?: string }> {
  const url = searchUrl(query, width);
  let waited = 0, categoryTried = false;
  for (let n = 0; ; n++) {
    let busy: string, asked = 0;
    try {
      const res = await fetchAllowed(fetchFn, url, { maxBytes: MAX_API_BYTES, accept: "application/json", signal: o.signal });
      let api: unknown;
      try { api = JSON.parse(res.body.toString("utf8")); } catch { throw new ImageSourceError(`Wikimedia Commons did not answer with JSON: ${plainText(res.body.toString("utf8"), 160)}`); }
      const err = (api as { error?: { code?: string; info?: string } } | null)?.error;
      if (!err) return { api };
      const said = `Wikimedia Commons refused the search: ${plainText(err.info, 200)}`;
      if (!/too[- ]busy|ratelimited|maxlag|readonly/i.test(`${err.code ?? ""} ${err.info ?? ""}`)) throw new ImageSourceError(said);
      busy = said;
      if (!categoryTried) {
        categoryTried = true;
        const found = await byCategory(fetchFn, query, width, o.signal);
        if (found) return found;
      }
    } catch (e) {
      if (!(e instanceof ImageSourceBusy)) throw e;
      busy = e.message; asked = e.retryAfterMs;
    }
    const wait = Math.max(o.waits[n] ?? 0, asked);
    if (n >= o.waits.length || waited + wait > MAX_SEARCH_WAIT) throw new ImageSourceError(`${busy} (rate limit, asked ${n + 1} time${n ? "s" : ""}). ${NO_PICTURE}`);
    waited += wait;
    await o.pause(wait, o.signal);
  }
}

const commonsQuery = (p: Record<string, string>): string => `${COMMONS_API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...p }).toString()}`;
/**
 * Without the search engine: the Commons category whose name starts with the words, and its pictures. Category names are kept
 * in the database and answer while the search says "too busy" for minutes (measured 2026-12-22). The words may lose one at
 * either end; the caller tells the model which category it was. Undefined: no such category, or nothing usable in it.
 */
async function byCategory(fetchFn: typeof globalThis.fetch, query: string, width: number, signal: AbortSignal | undefined): Promise<{ api: unknown; category: string } | undefined> {
  const get = async (p: Record<string, string>): Promise<{ query?: { prefixsearch?: Array<{ title?: string }>; pages?: CommonsPage[] } }> =>
    (JSON.parse((await fetchAllowed(fetchFn, commonsQuery(p), { maxBytes: MAX_API_BYTES, accept: "application/json", signal })).body.toString("utf8")) ?? {}) as never;
  const words = query.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  const phrases = [words, ...(words.length > 2 ? [words.slice(0, -1), words.slice(1)] : [])].map((w) => w.join(" "));
  try {
    for (const phrase of phrases) {
      const category = (await get({ list: "prefixsearch", pssearch: `Category:${phrase}`, psnamespace: "14", pslimit: "1" })).query?.prefixsearch?.[0]?.title;
      if (!category?.startsWith("Category:")) continue;
      const api = await get({ generator: "categorymembers", gcmtitle: category, gcmtype: "file", gcmlimit: "30", ...pictureInfo(width) });
      // The files come in the order of their names: those named after what was asked for go first.
      const named = (p: CommonsPage) => words.filter((w) => (p.title ?? "").toLowerCase().includes(w)).length;
      const pages = Array.isArray(api.query?.pages) ? api.query.pages.slice().sort((a, b) => named(b) - named(a)).map((p, index) => ({ ...p, index })) : [];
      if (candidates({ query: { pages } }).some((c) => !c.refused && c.width >= 320)) return { api: { query: { pages } }, category: category.slice("Category:".length) };
    }
  } catch (e) { if (signal?.aborted || !(e instanceof ImageSourceError || e instanceof SyntaxError)) throw e; }
  return undefined;
}

interface CommonsPage { title?: string; index?: number; imageinfo?: Array<{ thumburl?: string; thumbwidth?: number; thumbheight?: number; url?: string; descriptionurl?: string; mime?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: unknown } | undefined> }> }

/**
 * The widths asked for: two of the sizes Commons keeps ready. Any other is rounded up to the next one there (1600 came as 1920 px
 * and over the size limit: live run 1) and counts against a tighter rate limit (phabricator T402792).
 */
const SIZES = { page: 1280, small: 960 } as const;
/** Narrower than this a picture looks soft across a page. */
const WIDE_ENOUGH = 900;
/** The same picture in the smaller size, from an address like .../1280px-Name.jpg. */
const smaller = (thumb: string): string | undefined => {
  const m = /^(.+\/)(\d{2,5})px-([^/]+)$/.exec(thumb);
  return m && Number(m[2]) > SIZES.small ? `${m[1]}${SIZES.small}px-${m[3]}` : undefined;
};

const pictureInfo = (width: number) => ({
  prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: String(width),
  iiextmetadatafilter: "LicenseShortName|License|LicenseUrl|Artist|Credit|AttributionRequired|UsageTerms|NonFree|ObjectName|ImageDescription",
});
export function searchUrl(query: string, width: number): string {
  // Written one way: capitals and signs change nothing for the search, but could carry a code (E-1298).
  const words = query.toLowerCase().replace(/(?<=\p{L})-(?=\p{L})|[\s,&]+/gu, " ").replace(/ {2,}/g, " ").trim();
  return commonsQuery({ generator: "search", gsrsearch: `${words} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "12", ...pictureInfo(width) });
}

/** The candidates of a search answer, best first, each with its licence or the reason it was left out. */
export function candidates(api: unknown): Array<{ title: string; /** What its page says it shows. */ about: string; thumb: string; width: number; height: number; mime: string; source: string; licence?: Licence; licenceName: string; licenceUrl: string; author: string; attributionRequired: boolean; refused?: string }> {
  const pages = ((api as { query?: { pages?: CommonsPage[] | Record<string, CommonsPage> } })?.query?.pages) ?? [];
  const list = (Array.isArray(pages) ? pages : Object.values(pages)).slice().sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  const out: ReturnType<typeof candidates> = [];
  for (const p of list) {
    const ii = p.imageinfo?.[0];
    if (!ii) continue;
    const m = ii.extmetadata ?? {};
    const v = (k: string) => (typeof m[k]?.value === "string" ? m[k]!.value as string : m[k]?.value !== undefined ? String(m[k]!.value) : undefined);
    const title = plainText(v("ObjectName") || (p.title ?? "").replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, ""), 120);
    const lic = classifyLicence({ License: v("License"), LicenseShortName: v("LicenseShortName"), NonFree: v("NonFree") });
    const author = plainText(v("Artist"), 160) || plainText(v("Credit"), 160);
    let licenceUrl = (v("LicenseUrl") ?? "").trim();
    if (licenceUrl.startsWith("//")) licenceUrl = `https:${licenceUrl}`;
    if (licenceUrl.startsWith("http://")) licenceUrl = `https://${licenceUrl.slice(7)}`;
    if (!/^https:\/\/[^\s<>"']+$/.test(licenceUrl)) licenceUrl = "";
    const source = (ii.descriptionurl ?? "").startsWith("https://commons.wikimedia.org/") ? ii.descriptionurl! : "";
    const base = { title: title || "Untitled", about: plainText(v("ImageDescription"), 200), thumb: ii.thumburl ?? ii.url ?? "", width: ii.thumbwidth ?? ii.width ?? 0, height: ii.thumbheight ?? ii.height ?? 0, mime: ii.mime ?? "", source, licenceName: plainText(v("LicenseShortName"), 60) || ("licence" in lic ? lic.licence : ""), licenceUrl, author, attributionRequired: !/^false$/i.test(v("AttributionRequired") ?? "true") };
    if ("refused" in lic) { out.push({ ...base, refused: lic.refused }); continue; }
    const needsCredit = lic.licence === "CC BY" || lic.licence === "CC BY-SA";
    if (!/^image\/(?:jpeg|png|webp)$/.test(base.mime)) { out.push({ ...base, licence: lic.licence, refused: `a ${base.mime || "unknown"} file, not a JPEG, PNG or WebP photograph` }); continue; }
    if (!source) { out.push({ ...base, licence: lic.licence, refused: "no Commons page to credit" }); continue; }
    if (needsCredit && (!author || !licenceUrl)) { out.push({ ...base, licence: lic.licence, refused: "the licence needs an author and a licence link, and Commons gave none" }); continue; }
    out.push({ ...base, licence: lic.licence, attributionRequired: needsCredit || base.attributionRequired });
  }
  return out;
}

const GENERIC_ALT = /\.(?:jpe?g|png|gif|webp|svg|avif)\b|^(?:image|img|photo|picture|screenshot|stock photo|pic)\b[\s\d_-]*$/i;
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "picture";

export interface SiteImageInput { workspace?: string | undefined; dir: string; query: string; alt: string; name?: string | undefined; width?: number | undefined }

export function siteImageTool(o: { /** The workspace a call means (E-1405). */ at: (workspace: string | undefined, dir: string, sessionId: string | undefined) => Workspace; /** Whether a site this picture may end up in holds a file of that name. */ taken?: (file: string, ws: Workspace) => boolean; group: string; now?: () => Date; /** The words of his own request. */ said?: () => string; /** Waits between tries; a test passes one that returns at once. */ pause?: (ms: number, signal?: AbortSignal) => Promise<void> }): Tool<SiteImageInput> {
  const now = o.now ?? (() => new Date());
  // After a search that stayed busy to the end, the next ones ask once: a site with six pictures must not wait six times.
  let askOnceUntil = 0;
  return {
    name: "site_image",
    description: "Find a freely licensed photograph for a site on Wikimedia Commons (no key, $0) and save it into the site folder: only CC0, public domain, CC BY and CC BY-SA pictures are taken; the author, licence and source go into assets/img/credits.json and site_build adds a credits page. Give a search phrase and the alt text (what the picture shows). The result is STOCK: never present it as the owner's own premises, products or people. Answers with the path, size and licence to use in the spec's image fields.",
    risk: "reversible",
    group: o.group,
    untrustedOutput: true, // titles and author names come from Commons
    // The phrase is all that leaves (to Wikimedia only); alt text and names stay in the workspace (E-1298).
    carriesOutsideText: (i) => {
      const why = phraseProblem(i.query, o.said?.() ?? "");
      return why && `the search phrase "${i.query.slice(0, 80)}" may carry some of it: ${why}. Search again with 2 to ${MAX_WORDS} everyday English words for what the picture shows, such as "coffee beans wooden table", or with words of the request itself.`;
    },
    timeoutMs: 120_000,
    serviceFor: () => "wikimedia-commons",
    input: z.object({
      workspace: z.string().regex(/^w-[a-z0-9]{12}$/).optional().describe("The workspace id; leave out for the site this conversation builds."),
      dir: z.string().min(1).max(100).default("site").describe("The site's folder in the workspace (default site)."),
      query: z.string().trim().min(3).max(100).describe("What to search for, in English works best: \"sourdough bread loaf\", \"bicycle repair workshop\"."),
      alt: z.string().trim().min(8).max(200).describe("The alt text: what the picture will show the visitor, in the site's language. Required."),
      name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe("File name without extension (default from the query)."),
      width: z.number().int().min(480).max(1600).optional().describe("960 for a small place, 1280 (default) for a wide one."),
    }).strict(),
    async run(i, ctx: ToolContext): Promise<string> {
      const dir = cleanRelative(i.dir);
      const ws = o.at(i.workspace, dir, ctx.sessionId);
      if (GENERIC_ALT.test(i.alt) || placeholderIn(i.alt)) throw new Error(`The alt text "${i.alt}" does not say what the picture shows. Describe it, e.g. "A sourdough loaf on a wooden board".`);
      const width = (i.width ?? SIZES.page) <= 1000 ? SIZES.small : SIZES.page;
      const once = now().getTime() < askOnceUntil;
      let api: unknown, category: string | undefined;
      const asked: string[] = [];
      for (const words of [i.query, ...fewerWords(i.query)]) {
        try { ({ api, category } = await searchCommons(ctx.fetch, words, width, { signal: ctx.signal, pause: o.pause ?? pauseFor, waits: once ? [] : asked.length ? SEARCH_WAITS.slice(0, 1) : SEARCH_WAITS })); }
        catch (e) { if (!once && e instanceof ImageSourceError && e.message.includes("(rate limit")) askOnceUntil = now().getTime() + 120_000; throw e; }
        asked.push(words);
        if (category !== undefined || candidates(api).some((c) => !c.refused && c.width >= 320)) break;
      }
      // The best match first, one named after what was asked for before one that only mentions it (live: a general store for "coffee bag
      // beans"); one that would look soft across a page only when there is no other, the widest of them first.
      const found = candidates(api), narrow = (c: (typeof found)[number]) => !c.refused && c.width < WIDE_ENOUGH;
      const list = [...found.filter((c) => !narrow(c)).sort((a, b) => thingsNamed(b.title, i.query) - thingsNamed(a.title, i.query)), ...found.filter(narrow).sort((a, b) => b.width - a.width)];
      const tried: string[] = [];
      let turnedAway = 0;
      for (const c of list) {
        if (turnedAway >= 2) break; // the picture host says "not now": asking for the other results would only add to it
        if (c.refused) { tried.push(`${c.title}: ${c.refused}`); continue; }
        if (c.width < 320) { tried.push(`${c.title}: only ${c.width}px wide`); continue; }
        let got: { body: Buffer; type: string };
        const load = (url: string) => fetchAllowed(ctx.fetch, url, { maxBytes: MAX_IMAGE_BYTES, accept: "image/jpeg,image/png,image/webp", signal: ctx.signal });
        try {
          got = await load(c.thumb);
          const less = got.body.length > HEAVY_IMAGE_BYTES ? smaller(c.thumb) : undefined;
          if (less) { try { got = await load(less); } catch (e) { if (ctx.signal.aborted || e instanceof ImageSourceBusy) throw e; } } // not there: it stays too heavy
        }
        catch (e) { if (ctx.signal.aborted) throw e; if (e instanceof ImageSourceBusy) turnedAway++; tried.push(`${c.title}: ${(e as Error).message.slice(0, 100)}`); continue; }
        const kind = sniffImage(got.body);
        if (!kind || !/^image\/(?:jpeg|png|webp)\b/.test(got.type) || !got.type.startsWith(kind.mime)) { tried.push(`${c.title}: the file is not the JPEG, PNG or WebP picture it claims to be`); continue; }
        if (got.body.length > HEAVY_IMAGE_BYTES) { tried.push(`${c.title}: ${Math.round(got.body.length / 1024)} KB, too heavy for a page`); continue; }
        if (kind.width < 320 || kind.height < 120 || kind.width > 8000 || kind.height > 8000) { tried.push(`${c.title}: ${kind.width}x${kind.height} is not a usable size`); continue; }
        // Save: a free name under assets/img, the picture, and its credit.
        const credits = creditsOf(ws, dir);
        const stem = i.name ?? slugify(i.query);
        let file = `assets/img/${stem}.${kind.ext}`;
        for (let n = 2; ws.exists(`${dir}/${file}`) || credits.some((x) => x.file === file) || o.taken?.(`${dir}/${file}`, ws); n++) file = `assets/img/${stem}-${n}.${kind.ext}`;
        const needsCredit = c.licence === "CC BY" || c.licence === "CC BY-SA";
        const credit: Credit = {
          file, title: c.title, author: c.author || "unknown", licence: c.licence!, licenceName: c.licenceName, licenceUrl: c.licenceUrl, source: c.source,
          attributionRequired: needsCredit, attribution: `"${c.title}" by ${c.author || "unknown"}, ${c.licenceName}${c.licenceUrl ? ` (${c.licenceUrl})` : ""}, via Wikimedia Commons (${c.source})`,
          stock: true, origin: "Wikimedia Commons", alt: i.alt, width: kind.width, height: kind.height, bytes: got.body.length, query: i.query, fetchedAt: now().toISOString(),
        };
        savePicture(ws, dir, credit, got.body);
        return [
          `Saved ${dir}/${file} (${kind.width}x${kind.height}, ${Math.round(got.body.length / 1024)} KB, ${kind.mime}) in workspace ${ws.id}.`,
          `Use it in the spec as { "src": "${file}", "alt": ${JSON.stringify(i.alt)}, "width": ${kind.width}, "height": ${kind.height} }.`,
          ...(kind.width < 700 ? [`It is only ${kind.width} px wide: good in a card or beside text, not as the hero or across the page.`] : []),
          ...(category !== undefined ? [`Commons' search is busy, so this came from its category "${category}".`] : asked.length > 1 ? [`No usable picture has all of "${i.query}", so this is one for "${asked.at(-1)}".`] : []),
          `The picture is called "${c.title}"${c.about ? `; its page says: "${c.about}"` : ""}. If the alt text says anything else, write what the picture shows into the spec's alt, or leave the picture out.`,
          `Licence: ${c.licenceName} (${c.licence}). Author: ${c.author || "unknown"}. Source: ${c.source}.${needsCredit ? " The licence requires credit: site_build adds a credits page and a footer link for it; keep them." : ""}`,
          `This is a STOCK picture from Wikimedia Commons, not a photograph of the owner's business, place, products or people: never caption or describe it as theirs, and never use it for a team member. It is recorded as stock in ${dir}/${CREDITS_FILE}, and site_check lists it as stock.`,
          ...(tried.length ? [`Skipped first: ${tried.slice(0, 4).join("; ")}.`] : []),
        ].join("\n");
      }
      throw new ImageSourceError(list.length ? `No usable freely licensed picture for "${i.query}" among ${list.length} result(s): ${tried.slice(0, 6).join("; ")}. Try other words, or none: ${NO_PICTURE}` : `Wikimedia Commons found no picture for ${asked.map((w) => `"${w}"`).join(", ").replace(/, ("[^"]*")$/, " or $1")}. Try other words (English often finds more), or none: ${NO_PICTURE}`);
    },
  };
}
