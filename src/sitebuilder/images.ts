// Free pictures for a site at $0 (E-736, ADR-0272): `site_image` finds a freely licensed photograph on Wikimedia Commons
// through its keyless public API, keeps only licences that allow reuse on a business site (CC0, public domain, CC BY,
// CC BY-SA; never NC, ND or anything unknown), downloads a thumbnail of a bounded size from upload.wikimedia.org only,
// checks that the bytes really are a JPEG, PNG or WebP picture, saves it under assets/img/ and records who made it, the
// licence and the source in assets/img/credits.json. site_build then renders a credits page and a footer link for every
// credited picture the spec uses. Every such picture is STOCK: it shows something like what the owner sells, never the
// owner's own premises, products or people, and the credits and the check say so.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Tool, ToolContext } from "../tools/registry.ts";
import type { TenantWorkspaces, Workspace } from "../workspace/store.ts";
import { cleanRelative } from "../workspace/paths.ts";
import { placeholderIn } from "./spec.ts";

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
/** The only hosts site_image talks to; redirects are re-checked against the same list. */
export const IMAGE_HOSTS = new Set(["commons.wikimedia.org", "upload.wikimedia.org"]);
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

/** What is wrong with the credits of a site folder: a credit or picture that is not what site_image saved. Empty = all sealed and unchanged. */
export function sealProblems(ws: Pick<Workspace, "exists" | "read" | "progress">, dir: string): string[] {
  const credits = parseCredits(ws.exists(`${dir}/${CREDITS_FILE}`) ? ws.read(`${dir}/${CREDITS_FILE}`).toString("utf8") : undefined);
  const sealed = new Map<string, string>();
  for (const e of ws.progress()) { const m = e.by === "tool" ? new RegExp(`^${SEAL} (.+) ([0-9a-f]{32})$`).exec(e.evidence ?? "") : null; if (m) sealed.set(m[1]!, m[2]!); }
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

/** Read assets/img/credits.json of a site folder; an unreadable file is treated as no credits. */
export function parseCredits(text: string | undefined): Credit[] {
  if (!text) return [];
  try {
    const j = JSON.parse(text) as Partial<CreditsFile>;
    return Array.isArray(j.pictures) ? j.pictures.filter((p): p is Credit => !!p && typeof p.file === "string" && typeof p.source === "string" && typeof p.licence === "string") : [];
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

/** Plain text from a Commons metadata value (HTML), bounded. */
export function plainText(html: string | undefined, max = 200): string {
  const t = (html ?? "").replace(/<[^>]*>/g, " ").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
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

/** One https request to an allowed host, redirects followed by hand and each re-checked, no credentials, body capped. */
export async function fetchAllowed(fetchFn: typeof globalThis.fetch, url: string, o: { maxBytes: number; accept: string; signal?: AbortSignal | undefined }): Promise<{ body: Buffer; type: string; url: string }> {
  let at = url;
  for (let hop = 0; hop <= 3; hop++) {
    let u: URL;
    try { u = new URL(at); } catch { throw new ImageSourceError(`Not an address: ${at.slice(0, 80)}`); }
    if (u.protocol !== "https:" || !IMAGE_HOSTS.has(u.hostname) || u.username || u.password || (u.port && u.port !== "443")) throw new ImageSourceError(`Refused to contact ${u.protocol}//${u.host}: site_image talks only to https://commons.wikimedia.org and https://upload.wikimedia.org.`);
    const res = await fetchFn(u.href, { method: "GET", redirect: "manual", credentials: "omit", headers: { "user-agent": USER_AGENT, accept: o.accept }, ...(o.signal ? { signal: o.signal } : {}) });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new ImageSourceError(`${u.hostname} answered HTTP ${res.status} without a location.`);
      at = new URL(loc, u).href;
      continue;
    }
    if (!res.ok) { const text = await res.text().catch(() => ""); throw new ImageSourceError(`${u.hostname} answered HTTP ${res.status}: ${plainText(text, 200)}`); }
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

interface CommonsPage { title?: string; index?: number; imageinfo?: Array<{ thumburl?: string; thumbwidth?: number; thumbheight?: number; url?: string; descriptionurl?: string; mime?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: unknown } | undefined> }> }

export function searchUrl(query: string, width: number): string {
  const p = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "12",
    prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: String(width),
    iiextmetadatafilter: "LicenseShortName|License|LicenseUrl|Artist|Credit|AttributionRequired|UsageTerms|NonFree|ObjectName",
  });
  return `${COMMONS_API}?${p.toString()}`;
}

/** The candidates of a search answer, best first, each with its licence or the reason it was left out. */
export function candidates(api: unknown): Array<{ title: string; thumb: string; width: number; height: number; mime: string; source: string; licence?: Licence; licenceName: string; licenceUrl: string; author: string; attributionRequired: boolean; refused?: string }> {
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
    const base = { title: title || "Untitled", thumb: ii.thumburl ?? ii.url ?? "", width: ii.thumbwidth ?? ii.width ?? 0, height: ii.thumbheight ?? ii.height ?? 0, mime: ii.mime ?? "", source, licenceName: plainText(v("LicenseShortName"), 60) || ("licence" in lic ? lic.licence : ""), licenceUrl, author, attributionRequired: !/^false$/i.test(v("AttributionRequired") ?? "true") };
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

export interface SiteImageInput { workspace: string; dir: string; query: string; alt: string; name?: string | undefined; width?: number | undefined }

export function siteImageTool(o: { mine: TenantWorkspaces; group: string; now?: () => Date }): Tool<SiteImageInput> {
  const now = o.now ?? (() => new Date());
  return {
    name: "site_image",
    description: "Find a freely licensed photograph for a site on Wikimedia Commons (no key, $0) and save it into the site folder: only CC0, public domain, CC BY and CC BY-SA pictures are taken; the author, licence and source go into assets/img/credits.json and site_build adds a credits page. Give a search phrase and the alt text (what the picture shows). The result is STOCK: never present it as the owner's own premises, products or people. Answers with the path, size and licence to use in the spec's image fields.",
    risk: "reversible",
    group: o.group,
    untrustedOutput: true, // titles and author names come from Commons
    timeoutMs: 120_000,
    serviceFor: () => "wikimedia-commons",
    input: z.object({
      workspace: z.string().regex(/^w-[a-z0-9]{12}$/),
      dir: z.string().min(1).max(100).default("site").describe("The site's folder in the workspace (default site)."),
      query: z.string().trim().min(3).max(100).describe("What to search for, in English works best: \"sourdough bread loaf\", \"bicycle repair workshop\"."),
      alt: z.string().trim().min(8).max(200).describe("The alt text: what the picture will show the visitor, in the site's language. Required."),
      name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe("File name without extension (default from the query)."),
      width: z.number().int().min(480).max(1600).optional().describe("Width to fetch in pixels (default 1200)."),
    }).strict(),
    async run(i, ctx: ToolContext): Promise<string> {
      const ws: Workspace | undefined = o.mine.get(i.workspace);
      if (!ws) throw new Error(`No workspace ${i.workspace} here.`);
      const dir = cleanRelative(i.dir);
      if (GENERIC_ALT.test(i.alt) || placeholderIn(i.alt)) throw new Error(`The alt text "${i.alt}" does not say what the picture shows. Describe it, e.g. "A sourdough loaf on a wooden board".`);
      const width = i.width ?? 1200;
      const apiRes = await fetchAllowed(ctx.fetch, searchUrl(i.query, width), { maxBytes: MAX_API_BYTES, accept: "application/json", signal: ctx.signal });
      let api: unknown;
      try { api = JSON.parse(apiRes.body.toString("utf8")); } catch { throw new ImageSourceError(`Wikimedia Commons did not answer with JSON: ${plainText(apiRes.body.toString("utf8"), 160)}`); }
      const err = (api as { error?: { info?: string } }).error;
      if (err) throw new ImageSourceError(`Wikimedia Commons refused the search: ${plainText(err.info, 200)}`);
      const list = candidates(api);
      const tried: string[] = [];
      for (const c of list) {
        if (c.refused) { tried.push(`${c.title}: ${c.refused}`); continue; }
        if (c.width < 320) { tried.push(`${c.title}: only ${c.width}px wide`); continue; }
        let got: { body: Buffer; type: string };
        try { got = await fetchAllowed(ctx.fetch, c.thumb, { maxBytes: MAX_IMAGE_BYTES, accept: "image/jpeg,image/png,image/webp", signal: ctx.signal }); }
        catch (e) { if (ctx.signal.aborted) throw e; tried.push(`${c.title}: ${(e as Error).message.slice(0, 100)}`); continue; }
        const kind = sniffImage(got.body);
        if (!kind || !/^image\/(?:jpeg|png|webp)\b/.test(got.type) || !got.type.startsWith(kind.mime)) { tried.push(`${c.title}: the file is not the JPEG, PNG or WebP picture it claims to be`); continue; }
        if (got.body.length > HEAVY_IMAGE_BYTES) { tried.push(`${c.title}: ${Math.round(got.body.length / 1024)} KB, too heavy for a page`); continue; }
        if (kind.width < 320 || kind.height < 120 || kind.width > 8000 || kind.height > 8000) { tried.push(`${c.title}: ${kind.width}x${kind.height} is not a usable size`); continue; }
        // Save: a free name under assets/img, the picture, and its credit.
        const credits = parseCredits(ws.exists(`${dir}/${CREDITS_FILE}`) ? ws.read(`${dir}/${CREDITS_FILE}`).toString("utf8") : undefined);
        const stem = i.name ?? slugify(i.query);
        let file = `assets/img/${stem}.${kind.ext}`;
        for (let n = 2; ws.exists(`${dir}/${file}`) || credits.some((x) => x.file === file); n++) file = `assets/img/${stem}-${n}.${kind.ext}`;
        const needsCredit = c.licence === "CC BY" || c.licence === "CC BY-SA";
        const credit: Credit = {
          file, title: c.title, author: c.author || "unknown", licence: c.licence!, licenceName: c.licenceName, licenceUrl: c.licenceUrl, source: c.source,
          attributionRequired: needsCredit, attribution: `"${c.title}" by ${c.author || "unknown"}, ${c.licenceName}${c.licenceUrl ? ` (${c.licenceUrl})` : ""}, via Wikimedia Commons (${c.source})`,
          stock: true, origin: "Wikimedia Commons", alt: i.alt, width: kind.width, height: kind.height, bytes: got.body.length, query: i.query, fetchedAt: now().toISOString(),
        };
        ws.write(`${dir}/${file}`, got.body);
        ws.write(`${dir}/${CREDITS_FILE}`, JSON.stringify({ note: CREDITS_NOTE, pictures: [...credits, credit] } satisfies CreditsFile, null, 2));
        ws.markUntrusted([`${dir}/${file}`, `${dir}/${CREDITS_FILE}`]);
        ws.record("completed", `Saved a stock picture ${dir}/${file} from Wikimedia Commons`, { evidence: `${kind.width}x${kind.height}, ${got.body.length} bytes, ${c.licenceName}, ${c.source}`.slice(0, 300), by: "tool" });
        ws.record("verified", `Sealed the credit of ${dir}/${file}`, { evidence: sealEvidence(dir, credit, got.body), by: "tool" });
        return [
          `Saved ${dir}/${file} (${kind.width}x${kind.height}, ${Math.round(got.body.length / 1024)} KB, ${kind.mime}) in workspace ${ws.id}.`,
          `Use it in the spec as { "src": "${file}", "alt": ${JSON.stringify(i.alt)}, "width": ${kind.width}, "height": ${kind.height} }.`,
          `Licence: ${c.licenceName} (${c.licence}). Author: ${c.author || "unknown"}. Source: ${c.source}.${needsCredit ? " The licence requires credit: site_build adds a credits page and a footer link for it; keep them." : ""}`,
          `This is a STOCK picture from Wikimedia Commons, not a photograph of the owner's business, place, products or people: never caption or describe it as theirs, and never use it for a team member. It is recorded as stock in ${dir}/${CREDITS_FILE}, and site_check lists it as stock.`,
          ...(tried.length ? [`Skipped first: ${tried.slice(0, 4).join("; ")}.`] : []),
        ].join("\n");
      }
      throw new ImageSourceError(list.length ? `No usable freely licensed picture for "${i.query}" among ${list.length} result(s): ${tried.slice(0, 6).join("; ")}. Try other words, or leave the picture out.` : `Wikimedia Commons found no picture for "${i.query}". Try other words (English often finds more), or leave the picture out.`);
    },
  };
}
