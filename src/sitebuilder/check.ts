// The quality engine (ADR-0246): everything that decides whether a built site or app is good enough to hand over.
// 1. static checks on the files (no browser);  2. a real headless browser opens every page at four widths (and once in
// dark mode), measures overflow, contrast, pictures, targets, text size, overlap, load speed and layout shift, walks the
// keyboard, and takes screenshots;  3. functional flows click through the real thing. Findings carry a severity and a fix; the gate passes only with no blocker and no major finding, and only
// "browser" verification may be called tested. Nothing here is a taste score: every number is a stated rule or a count.
import fs from "node:fs";
import path from "node:path";
import { contrast } from "./colors.ts";
import { AFTER_SENDING, checkStatic, scanSite, type SiteFiles } from "./check-static.ts";
import { Findings, categoryScores, count, lineOf, passes, sortFindings, type Finding } from "./findings.ts";
import type { FlowResult, Flow } from "./flows.ts";
import { covers, exercisesForm, fillsOn, misnames, runFlow, UNPROVEN } from "./flows.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser, viewportLabel, type Visit, type Viewport } from "./runner.ts";
import { startPreview, type Preview } from "./serve.ts";
import { axAudit, axFindings, SCREEN_READER_DISCLAIMER } from "./a11y.ts";
import { notesIn } from "./hand-edits.ts";
import { CrawlStopped, crawlSite, type CrawlSummary } from "./crawl.ts";

export interface CheckOptions {
  root: string;
  kind?: string | undefined;
  viewports?: Viewport[] | undefined;
  /** Root-relative pages to open (default: every page, up to maxPages). */
  pages?: string[] | undefined;
  flows?: Flow[] | undefined;
  /** Flows of earlier checks of this site that this call leaves out (E-1399): run again, unless a given flow that passes covers them. */
  earlier?: Remembered[] | undefined;
  /** Serious findings of the last check in a browser on these same files: they count when no browser works now (E-2200). */
  browserFaults?: Finding[] | undefined;
  /** The owner's own words, where they are known: a flow left out is not settled while they ask for what it needs and no page has it (E-1399). */
  said?: string | undefined;
  /** A digest of the files that are checked, kept in the report: a package is made of exactly these. */
  digest?: string | undefined;
  /** The page part of an earlier complete check of exactly these files (same kind): only the file checks and the flows run (E-1390). */
  measured?: Measured | undefined;
  /** Findings the caller already knows (a feature an earlier build had and this one lost, E-881). */
  known?: Finding[] | undefined;
  /** Where screenshots and the report go (default: nowhere on disk). */
  reportDir?: string | undefined;
  /** Single-page app: unknown paths answer index.html. */
  spa?: boolean | undefined;
  /** false = static checks only. */
  browser?: boolean | undefined;
  maxPages?: number | undefined;
  /** The folder of the site in its workspace, recorded in the report so a package cannot use another folder's report. */
  dir?: string | undefined;
  /** An already running preview (the same folder); otherwise one is started and stopped. */
  preview?: Preview | undefined;
  chrome?: string | undefined;
  /** The task's stop: the browser is closed at once and the report says stopped (E-741). */
  signal?: AbortSignal | undefined;
  /** Where report files go instead of reportDir (the workspace: counted toward its quota). false: refused, not saved. */
  saveFile?: ((name: string, data: Buffer | string) => boolean) | undefined;
  /** Screenshot bytes one check may save (default 24 MB). */
  maxShotBytes?: number | undefined;
  /** The automatic crawl (E-739); default on. A check without it is not complete. */
  crawl?: boolean | { maxPages?: number; maxClicksPerPage?: number; budgetMs?: number } | undefined;
  /** The accessibility-tree check (E-739); default on. A check without it is not complete. */
  a11yTree?: boolean | undefined;
}

/** A flow kept for the next check of the same site. `passed`: it has passed at least once. */
export interface Remembered { flow: Flow; passed: boolean }

/** A flow as it was run: given by the caller, kept from an earlier check (E-1399), or made by the check from a form's own names (E-1400). */
interface Played { flow: Flow; result: FlowResult; from?: "earlier" | "check"; passed?: boolean; /** Its failure was the flow's own, and another test shows what it was meant to show. */ settled?: true }

/** What a complete check measured in the browser apart from the flows. Good only for the very same files. */
export interface Measured {
  findings: Finding[]; pages: PageResult[]; look: SiteReport["look"]; screenshots: SiteReport["screenshots"];
  crawl?: CrawlSummary | undefined; axPages: string[]; readouts: string[]; at: number;
}

export interface PageResult {
  file: string;
  status: number;
  /** Per viewport label: counts of findings of that visit. */
  load?: { mobileLcpMs?: number | undefined; cls?: number | undefined; bytes: number; requests: number } | undefined;
}

export interface SiteReport {
  /** No blocker and no major finding. */
  ok: boolean;
  /** "browser": opened in a real browser. "static": files read only, nothing was rendered. */
  verification: "browser" | "static";
  /** ok, and no sample content left, and the checks above were done in a browser. */
  publishReady: boolean;
  counts: ReturnType<typeof count>;
  scores: ReturnType<typeof categoryScores>;
  findings: Finding[];
  pages: PageResult[];
  viewports: string[];
  flows: Array<{ name: string; viewport: string; ok: boolean; steps: FlowResult["steps"]; errors: string[]; /** Left out of this call and run again, or made by the check itself. */ from?: "earlier" | "check" }>;
  /** The flows to run again at the next check; not written into the report. */
  remember?: Remembered[] | undefined;
  screenshots: Array<{ page: string; viewport: string; file: string; kind: "viewport" | "full" | "flow" }>;
  /** The folder checked, as the caller named it. */
  dir?: string | undefined;
  /** The digest of the files checked, as the caller made it. */
  digest?: string | undefined;
  /** Every page at every one of the four widths in a real browser, the accessibility tree of every page and an unlimited
   * automatic crawl, not stopped: the only kind of check a package or "tested" may rest on. */
  complete: boolean;
  /** Why no browser could open the site although this check wanted one: none here, or it did not start. Checking again helps nobody (E-2200). */
  noBrowser?: string | undefined;
  /** What the last check in a browser found wrong with these same files: it stays true when no browser works later (E-2200). */
  browserFaults?: Finding[] | undefined;
  notes: string[];
  /** Pictures for the model to look at (main page at the narrowest and the widest viewport). */
  look: Array<{ label: string; png: Buffer }>;
  durationMs: number;
  /** For a later check of the same files; only after a complete check whose pages had no blocker and no major finding. */
  measured?: Measured | undefined;
  /** The task was stopped during the check: the result is partial and never a pass. */
  stopped?: boolean | undefined;
  /** The automatic crawl: what it covered and what its bounds left out. */
  crawl?: CrawlSummary | undefined;
  /** The pages whose accessibility tree was read. */
  a11yTree?: { pages: string[]; ran: boolean; /** The first page read out as a screen reader announces it (a simulation from the tree). */ readout?: string[]; readoutPage?: string } | undefined;
  screenshotsLeftOut?: number | undefined;
}

const slug = (s: string) => s.replace(/\.html?$/i, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "index";

/** What the browser itself reported. Its own rule about a blocked form names the wrong place to look, so that one says where the switch is. */
function browserError(e: string, fix: string): Omit<Finding, "page" | "viewport"> {
  const form = /Sending form data to '([^']{1,300})' violates/i.exec(e)?.[1];
  if (form) return { id: "form-blocked", severity: "major", category: "functional", message: `The site's own _headers file (form-action) does not let a form send to ${form}: on the published site the visitor's browser stops the message.`, fix: `Put the address in contact.formEndpoint and run site_build, or add ${URL.canParse(form) && /^https?:/i.test(form) ? new URL(form).origin : `${form.split(":")[0]}:`} to form-action in _headers.` };
  if (/Content Security Policy|violates the following/i.test(e)) return { id: "csp-blocks", severity: "major", category: "security", message: `The browser blocked something the page uses: ${e.slice(0, 200)}`, fix: "Remove inline style attributes and inline scripts: move them to files (assets/custom.css, assets/main.js)." };
  return { id: "console-error", severity: "major", category: "functional", message: e.slice(0, 220), fix };
}

/** A request to the preview that ended without any answer (a missing file answers 404, a policy says "blocked"): a busy computer
 * loses one now and then, and that is no fault of the site. The page is opened again; what never comes stays a finding (E-2172). */
async function visitSettled(visit: () => Promise<Visit>, halt: () => void): Promise<Visit> {
  let v = await visit();
  for (const pause of [250, 1_000]) {
    if (!v.capture.failed.some((f) => f.url.startsWith("/") && !/^HTTP \d|BLOCKED/.test(f.why))) break;
    await new Promise((r) => setTimeout(r, pause));
    halt();
    v = await visit();
  }
  return v;
}

/** Audit numbers of one visit become findings. */
/** What to write (E-2064). The grey of a hint in a field is mostly the browser's own: no style of the site names it. */
export function contrastFix(c: { sel: string; bg: string; min: number }, dark: boolean): string {
  const colour = ["#595959", "#b3b3b3", "#000000", "#ffffff"].find((x, i) => (i < 2 ? c.sel.endsWith("::placeholder") : true) && contrast(x, c.bg) >= c.min) ?? "#000000";
  if (c.sel.endsWith("::placeholder")) { const rule = `input::placeholder, textarea::placeholder { color: ${colour}; opacity: 1; }`; return `In the site's css: ${dark ? `@media (prefers-color-scheme: dark) { ${rule} }` : rule}. Without such a rule the browser takes a grey of its own.`; }
  return `Change the text's colour or the background: on this background ${colour} passes (the design tokens var(--text) and var(--muted) pass on the page's own)${dark ? ". This is the dark look: the colours in @media (prefers-color-scheme: dark)" : ""}.`;
}
export function visitFindings(v: Visit, page: string, vp: Viewport, out: Findings, o: { dark?: boolean; isHome?: boolean; notes?: number } = {}): void {
  const label = `${viewportLabel(vp)}${o.dark ? " dark" : ""}`;
  const add = (f: Omit<Finding, "page" | "viewport">) => out.add({ ...f, page, viewport: label });
  if (v.error && !v.audit) { add({ id: "page-load", severity: "blocker", category: "functional", message: v.error, fix: "Fix the error so the page loads (check the file exists and the preview server is serving it)." }); return; }
  if (v.error) add({ id: "page-incomplete", severity: "major", category: "functional", message: `The page did not finish loading or could not be fully measured: ${v.error.slice(0, 160)}`, fix: "Find the request that never completes (a missing file, a stuck script) and fix it." });
  if (v.status >= 400) add({ id: "page-status", severity: "blocker", category: "functional", message: `The page answered HTTP ${v.status}.`, fix: "Make the page exist at that address." });
  const a = v.audit;
  if (!a) return;
  if (!o.dark) {
    for (const e of v.capture.errors.slice(0, 6)) add(browserError(e, "Open the page, read the error and fix its cause."));
    for (const f of v.capture.failed.slice(0, 6)) add({ id: "request-failed", severity: /script|stylesheet|document|xhr|fetch/i.test(f.type) ? "major" : "major", category: "functional", message: `${f.why} for ${f.url} (${f.type || "request"}).`, where: f.url, fix: "Add the missing file, correct the address, or remove the reference." });
    // The test browser opens only the site itself: what it left out is untested, and said once (E-1401). A stylesheet or a font
    // changes how the page looks and can be copied, so without it nothing here was measured as a visitor sees it.
    const looks = v.capture.fenced.filter((f) => /^(?:Stylesheet|Font)$/.test(f.type));
    const content = v.capture.external.filter((h) => v.capture.fenced.some((f) => /^(?:Script|XHR|Fetch|EventSource|WebSocket)$/.test(f.type) && f.url.startsWith(h)));
    const rest = v.capture.external.filter((h) => !content.includes(h) && !looks.some((f) => f.url.startsWith(h)));
    const only = "This check opens only the site itself";
    if (looks.length) add({ id: "external-request", severity: "major", category: "security", message: `The page takes its look from another site (${looks.slice(0, 3).map((f) => f.url).join(", ")}). ${only}, so the page was measured without it.`, fix: "Copy the file into the site folder and link that, or use the fonts and styles the design already has: the page then also loads faster and tells no third party who visited." });
    if (content.length) add({ id: "external-content", severity: "minor", category: "functional", where: content.slice(0, 4).join(", "), message: `The page needs a script or data from other sites (${content.slice(0, 4).join(", ")}). ${only}, so what a visitor then sees or can do was not tested.`, fix: "Keep scripts and data in the site folder where that is possible. What must come from elsewhere (a booking or payment box, live data) may stay: say that it was not tested, and try it once the site is published." });
    if (rest.length) add({ id: "external-request", severity: "minor", category: "security", message: `The page loads something from other sites: ${rest.slice(0, 4).join(", ")}. ${only}, so that part was not tested.`, fix: "Keep pictures in the site folder. What cannot be copied (a map, a video) may stay: say that it was not tested." });
    if (v.boxes?.length) add({ id: "box-on-load", severity: "minor", category: "functional", message: `The page opens a message box as soon as it is opened: "${v.boxes[0]!.slice(0, 120)}". A visitor must click it away before reading anything.`, fix: "Show it on the page instead (a banner, a section), or take it out." });
    if (a.text < 40 && a.images.total === 0) add({ id: "page-blank", severity: "blocker", category: "content", message: "The page shows no text and no picture.", fix: "Find out why it renders empty (a script error, a missing file) and fix it." });
  }
  if (o.notes && a.notes < o.notes) add({ id: "notice-hidden", severity: "major", category: "content", message: `${o.notes - a.notes} of the ${o.notes} notes on this page that say what is not real yet (sample content, a form that is not connected) are hidden from a visitor.`, fix: "Take out what hides them (assets/custom.css, assets/main.js). They go by themselves once the site's description has the owner's real content and address." });
  const ov = a.overflow;
  if (ov.page) add({ id: "overflow-x", severity: "major", category: "layout", message: `The page scrolls sideways: its content is ${ov.scrollW}px wide in a ${ov.vw}px window.`, where: ov.offenders.slice(0, 3).map((x: any) => `${x.sel} (${x.left}..${x.right}px "${x.text}")`).join("; "), fix: "Let the wide elements shrink (max-width:100%, flex-wrap, grid with minmax(min(100%,16rem),1fr), overflow-wrap:anywhere for long words); never use fixed pixel widths wider than the screen." }); // eslint-disable-line @typescript-eslint/no-explicit-any
  else if (ov.offenders.length) add({ id: "content-cut-off", severity: "major", category: "layout", message: `Content runs past the edge of a ${ov.vw}px window but is hidden, so visitors cannot read it.`, where: ov.offenders.slice(0, 3).map((x: any) => `${x.sel} "${x.text}"`).join("; "), fix: "Remove overflow-x:hidden as a cover-up and make those elements fit." }); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const c of a.contrast.fails.slice(0, 5)) add({ id: "contrast", severity: "major", category: "a11y", message: `Text "${c.text}" has contrast ${c.ratio}:1 (needs ${c.min}:1): ${c.fg} on ${c.bg}, ${c.size}px.`, where: c.sel, fix: contrastFix(c, Boolean(o.dark)) });
  if (a.contrast.unknown > 0) add({ id: "contrast-unverified", severity: "minor", category: "a11y", message: `${a.contrast.unknown} text elements sit on gradients or pictures and could not be measured.`, fix: "Put text on a solid colour, or check it by eye." });
  const told = (where: string) => out.list.some((f) => f.id === "img-broken-rendered" && f.page === page && f.where === where);
  for (const b of a.images.broken) if (!o.dark || !told(b.sel)) add({ id: "img-broken-rendered", severity: "major", category: "content", ...(/^(?:https?:)?\/\//i.test(b.src) ? { message: `The picture ${b.src} is on another site, which this check does not open: nobody has seen whether it exists.`, fix: "Save the picture into the site folder (site_image finds free ones), or leave it out." } : { message: `The picture ${b.src} did not load.`, fix: "Add the file or fix the path." }), where: b.sel });
  if (!o.dark) {
    for (const b of a.images.blurry.slice(0, 2)) add({ id: "img-blurry", severity: "minor", category: "visual", message: `A picture is shown at ${b.shown}px but is only ${b.natural}px wide: it will look soft.`, where: b.sel, fix: "Use a larger source image (about twice the shown width)." });
    for (const b of a.images.distorted.slice(0, 2)) add({ id: "img-distorted", severity: "minor", category: "visual", message: `A picture is stretched (${b.natural} shown as ${b.shown}).`, where: b.sel, fix: "Use object-fit: cover (or contain) instead of stretching." });
    if (a.targets.smallCount) add({ id: "target-small", severity: "major", category: "a11y", message: `${a.targets.smallCount} clickable control(s) are smaller than 24x24px: ${a.targets.small.slice(0, 3).map((t: any) => `"${t.text}" ${t.w}x${t.h}`).join(", ")}.`, where: a.targets.small[0]?.sel, fix: "Give links, buttons and fields at least 44px of height (padding or min-height)." }); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (a.targets.tightCount) add({ id: "target-tight", severity: "minor", category: "a11y", message: `${a.targets.tightCount} control(s) are smaller than a fingertip (44px): ${a.targets.tight.slice(0, 3).map((t: any) => `"${t.text}" ${t.w}x${t.h}`).join(", ")}.`, where: a.targets.tight[0]?.sel, fix: "Use min-height: 44px (and enough width) on touch screens." }); // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const t of a.tiny.slice(0, 2)) add({ id: "text-tiny", severity: "minor", category: "visual", message: `Text "${t.text}" is ${t.size}px: hard to read.`, where: t.sel, fix: "Use at least 14px (0.875rem) for text people need to read." });
    if (a.headings.h1 && a.headings.h2 && a.headings.h1 < a.headings.h2) add({ id: "hierarchy-inverted", severity: "minor", category: "visual", message: `The main heading (${Math.round(a.headings.h1)}px) is smaller than the section headings (${Math.round(a.headings.h2)}px).`, fix: "Make the h1 the largest text on the page." });
    else if (a.headings.h1 && a.headings.h1 < a.headings.body * 1.6) add({ id: "hierarchy-weak", severity: "minor", category: "visual", message: `The main heading (${Math.round(a.headings.h1)}px) is barely larger than body text (${Math.round(a.headings.body)}px).`, fix: "Use a clear scale: the h1 at least 1.8 times body size." });
    if (o.isHome && !a.ctaAny) add({ id: "no-cta", severity: "minor", category: "visual", message: "The home page has no visible call-to-action button.", fix: "Give the page one clear primary action (Book, Buy, Contact, Start)." });
    else if (o.isHome && !a.ctaAboveFold) add({ id: "cta-below-fold", severity: "minor", category: "visual", message: "The main action is not visible without scrolling.", fix: "Move the primary button into the first screen." });
    if (a.gaps.biggest.h > 520) add({ id: "empty-band", severity: "minor", category: "visual", message: `An empty band ${a.gaps.biggest.h}px tall at ${a.gaps.biggest.at}px down the page: it reads as something missing.`, fix: "Reduce the section padding or add the missing content." });
    for (const x of a.overlaps.slice(0, 2)) add({ id: "text-overlap", severity: "major", category: "layout", message: `Text overlaps other text: "${x.at}".`, where: `${x.a} / ${x.b}`, fix: "Remove absolute positioning or negative margins that stack them, and let the layout flow." });
    for (const x of a.clipped.slice(0, 2)) add({ id: "text-clipped", severity: "major", category: "layout", message: `Text is cut off by its own box: "${x.text}".`, where: x.sel, fix: "Let the box grow (remove fixed heights and overflow:hidden) or shorten the text." });
    if (vp.name === "desktop") {
      const k = a.consistency;
      if (k.sizes > 11) add({ id: "too-many-sizes", severity: "minor", category: "visual", message: `${k.sizes} different text sizes: the page has no consistent type scale.`, fix: "Use 5 to 8 sizes from one scale (the design tokens)." });
      if (k.families > 3) add({ id: "too-many-fonts", severity: "minor", category: "visual", message: `${k.families} different fonts.`, fix: "Use at most two font families." });
      if (k.colors > 14) add({ id: "too-many-colors", severity: "minor", category: "visual", message: `${k.colors} different text colours.`, fix: "Keep to the palette: text, muted, brand, on-brand." });
    }
    if (v.throttled) {
      const slow = slowLcp(v.throttled.lcp, v.capture.bytes ?? 0);
      if (slow && v.throttled.unfinished) slow.message = slow.message.replace(/the main content appear(?:s|ed) after ([\d.]+s)/, "the page was still loading after $1");
      if (slow) add({ id: "slow-lcp", category: "performance", ...slow });
      else if (v.throttled.lcp > 2500) add({ id: "slow-lcp", severity: "minor", category: "performance", message: `On emulated Slow 4G the main content appears after ${(v.throttled.lcp / 1000).toFixed(1)}s (good: under 2.5s).`, fix: "Compress the largest picture and defer scripts." });
    }
    const cls = Math.max(v.throttled?.cls ?? 0, a.perf.cls);
    if (cls > 0.25) add({ id: "layout-shift", severity: "major", category: "performance", message: `The page jumps while loading (layout shift ${cls.toFixed(2)}, good: under 0.1).`, fix: "Give pictures width and height, reserve space for late content, avoid inserting content above what is already shown." });
    else if (cls > 0.1) add({ id: "layout-shift", severity: "minor", category: "performance", message: `Some layout shift while loading (${cls.toFixed(2)}, good: under 0.1).`, fix: "Give pictures width and height attributes." });
    if (v.capture.bytes > 1_800_000) add({ id: "page-weight", severity: "minor", category: "performance", message: `The page transfers ${(v.capture.bytes / 1e6).toFixed(1)} MB.`, fix: "Compress pictures and remove unused files; aim under 1 MB for a first view." });
  }
}

/** Run every check and build the report. */
export async function checkSite(o: CheckOptions): Promise<SiteReport> {
  const t0 = Date.now();
  const root = path.resolve(o.root);
  const findings = new Findings();
  const notes: string[] = [];
  const site: SiteFiles = scanSite(root);
  const staticInfo = checkStatic(site, findings, { kind: o.kind });
  for (const f of o.known ?? []) findings.add(f);
  const staticIds = new Map<string, Set<string>>();
  for (const f of findings.list) if (f.page) { const set = staticIds.get(f.page) ?? new Set<string>(); set.add(f.id); staticIds.set(f.page, set); }
  const onPages = new Findings(); // what the page visits and the crawl find, apart from the files and the flows
  const viewports = o.viewports?.length ? o.viewports : DEFAULT_VIEWPORTS;
  const allPages = site.pages.filter((p) => !/^404\.html?$/i.test(p));
  const pages = (o.pages?.length ? o.pages : allPages.slice(0, o.maxPages ?? 20));
  if (!o.pages?.length && allPages.length > pages.length) findings.add({ id: "pages-not-opened", severity: "major", category: "completeness", message: `${allPages.length - pages.length} of ${allPages.length} pages were not opened (the limit is ${pages.length}).`, fix: "Check the rest with pages: [...]." });
  const shots: SiteReport["screenshots"] = [];
  const look: SiteReport["look"] = [];
  const results: PageResult[] = [];
  const played: Played[] = [];
  let remember: Remembered[] = [...(o.flows ?? []).map((flow) => ({ flow, passed: false })), ...(o.earlier ?? [])];
  let verification: SiteReport["verification"] = "static";
  let stopped = Boolean(o.signal?.aborted);
  let crawl: CrawlSummary | undefined;
  let pagesDone = false;
  const axPages: string[] = [];
  const readouts: string[] = [];
  const reportDir = o.reportDir ? path.resolve(o.reportDir) : undefined;
  if (reportDir && !o.saveFile) fs.mkdirSync(reportDir, { recursive: true });
  // Every file of the report goes through saveFile when the caller gives one (the workspace, which counts it toward its
  // quota, E-741); screenshots stop at maxShotBytes in any case, and the report says how many were left out.
  const writeOut = (name: string, data: Buffer | string): boolean => {
    if (o.saveFile) return o.saveFile(name, data);
    if (!reportDir) return false;
    fs.writeFileSync(path.join(reportDir, name), data); return true;
  };
  const maxShotBytes = o.maxShotBytes ?? 24_000_000;
  let shotBytes = 0, shotsLeftOut = 0;
  const save = (name: string, png: Buffer | undefined, page: string, viewport: string, kind: "viewport" | "full" | "flow") => {
    if (!png || (!reportDir && !o.saveFile)) return;
    const file = `${name}.png`;
    if (shotBytes + png.length > maxShotBytes || !writeOut(file, png)) { shotsLeftOut++; return; }
    shotBytes += png.length;
    shots.push({ page, viewport, file, kind });
  };
  const halt = () => { if (o.signal?.aborted) { stopped = true; throw new CheckStopped(); } };

  const wantBrowser = o.browser !== false && pages.length > 0 && !stopped;
  const avail = SiteBrowser.available();
  let noBrowser: string | undefined, started = false;
  if (wantBrowser && !avail.ok && !o.chrome) { notes.push(avail.reason); noBrowser = "none is installed"; }
  if (wantBrowser && (avail.ok || o.chrome)) {
    const preview = o.preview ?? await startPreview(root, { ...(o.spa ? { spa: true } : {}) });
    let browser: SiteBrowser | undefined;
    // A stopped task ends the browser at once: whatever call is waiting on it fails, and the loop below notices the stop.
    const onAbort = () => { stopped = true; browser?.kill(); };
    o.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      browser = await SiteBrowser.launch({ ...(o.chrome ? { chrome: o.chrome } : {}), ports: [preview.port] });
      halt();
      const page = await browser.newPage();
      started = true; // from here on a failure may be the site's own: it is never "no browser" (E-2200)
      // A small unmeasured load first: what a just-started browser needs before its first request goes out (20 s and more on a
      // busy Windows computer, E-1393) must not count as the site's speed on a phone.
      const ready = await page.navigate(`${preview.url}/robots.txt`);
      if (!ready.status) throw new Error(ready.error ?? "The browser could not open the preview.");
      verification = "browser";
      const was = o.measured;
      if (was) {
        for (const f of was.findings) onPages.add(f);
        results.push(...was.pages); look.push(...was.look); shots.push(...was.screenshots); axPages.push(...was.axPages); readouts.push(...was.readouts); crawl = was.crawl;
        notes.push(`The files are the same as at the last complete check (${Math.max(1, Math.round((t0 - was.at) / 60_000))} min ago), so its page measurements and crawl stand; the flows and the file checks ran again.`);
      }
      for (const file of was ? [] : pages) {
        halt();
        const url = `${preview.url}/${file === "index.html" ? "" : file}`;
        const pr: PageResult = { file, status: 0 };
        const isHome = file === "index.html", noted = o.spa || site.files.has("assets/app.js") ? 0 : notesIn(fs.readFileSync(path.join(root, ...file.split("/")), "utf8"));
        for (const vp of viewports) {
          halt();
          const first = vp === viewports[0];
          const v = await visitSettled(() => page.visit(url, vp, { throttle: vp.mobile && first, shots: { viewport: true, full: vp.name === "mobile" || vp.name === "desktop" } }), halt);
          pr.status ||= v.status;
          visitFindings(v, file, vp, onPages, { isHome, notes: noted });
          save(`${slug(file)}-${vp.name}-${vp.width}`, v.shot, file, viewportLabel(vp), "viewport");
          save(`${slug(file)}-${vp.name}-${vp.width}-full`, v.fullShot, file, viewportLabel(vp), "full");
          if (isHome && v.shot && (vp === viewports[0] || vp === viewports[viewports.length - 1] || vp.name === "desktop")) look.push({ label: `${file} at ${viewportLabel(vp)}`, png: v.shot });
          if (first) pr.load = { mobileLcpMs: v.throttled?.lcp, cls: v.throttled?.cls ?? v.audit?.perf?.cls, bytes: v.capture.bytes, requests: v.capture.requests };
          if (v.error && !v.audit) break;
        }
        halt();
        // dark mode, desktop: text contrast and a picture
        const dk = viewports.find((x) => x.name === "desktop") ?? viewports[viewports.length - 1]!;
        const dv = await visitSettled(() => page.visit(url, dk, { dark: true, shots: { viewport: isHome } }), halt);
        visitFindings(dv, file, dk, onPages, { dark: true });
        if (isHome) save(`${slug(file)}-dark-${dk.width}`, dv.shot, file, `${viewportLabel(dk)} dark`, "viewport");
        halt();
        // keyboard, and the accessibility tree (E-739) on the same light desktop load
        try {
          await page.emulate(dk);
          const nav = await page.navigate(url);
          if (!nav.error) {
            if (o.a11yTree !== false) {
              try { const ax = await axAudit(page); axFindings(ax, file, onPages, { already: staticIds.get(file), viewport: viewportLabel(dk), isApp: site.files.has("assets/app.js") }); axPages.push(file); if (!readouts.length || file === "index.html") { readouts.length = 0; readouts.push(file, ...ax.readout); } }
              catch (e) { if (o.signal?.aborted) throw e; notes.push(`The accessibility tree of ${file} could not be read: ${(e as Error).message.slice(0, 120)}`); }
            }
            const walk = await page.focusWalk(30);
            const bad = walk.steps.filter((s) => !s.visibleIndicator);
            if (bad.length) onPages.add({ id: "focus-invisible", severity: "major", category: "a11y", page: file, viewport: viewportLabel(dk), message: `${bad.length} of ${walk.steps.length} controls show nothing when reached by keyboard (${bad.slice(0, 3).map((s) => `"${s.name || s.sel}"`).join(", ")}): a keyboard user cannot tell where they are.`, where: bad[0]!.sel, fix: "Do not remove the outline: use :focus-visible { outline: 3px solid var(--focus); outline-offset: 3px }." });
            if (walk.trapped) onPages.add({ id: "keyboard-trap", severity: "blocker", category: "a11y", page: file, viewport: viewportLabel(dk), message: "The keyboard focus gets stuck: Tab does not move on.", fix: "Find the element that keeps focus (a modal or script) and let focus leave it." });
            if (walk.controls > 0 && walk.steps.length === 0) onPages.add({ id: "focus-none", severity: "major", category: "a11y", page: file, message: "Tab never reaches any control.", fix: "Check tabindex and that controls are real links and buttons." });
          }
        } catch (e) { if (o.signal?.aborted) throw e; notes.push(`Keyboard walk on ${file} did not run: ${(e as Error).message.slice(0, 120)}`); }
        results.push(pr);
      }
      page.close();
      // Each flow in its own private browser context: no cookie or storage from the page visits or another flow (E-741).
      const play = async (flow: Flow, more: Pick<Played, "from" | "passed"> = {}): Promise<Played> => {
        let result: FlowResult, lost = 0;
        // As with a page (E-2172): what went wrong beside a lost request is tried again, from the start in a new private context (E-2204).
        for (let tries = 1; ; tries++) {
          halt();
          const fp = await browser!.newPage({ isolated: true });
          try { result = await runFlow(fp, preview.url, flow, viewports); lost = fp.lost; } finally { await fp.closeAndWait().catch(() => {}); }
          if (tries === 3 || !lost || (result.ok && !result.errors.length)) break;
          await new Promise((r) => setTimeout(r, tries * 500));
        }
        const x: Played = { flow, result, ...more };
        played.push(x);
        save(`flow-${slug(result.name)}-failed`, result.failShot, "flow", result.viewport, "flow");
        return x;
      };
      for (const flow of o.flows ?? []) await play(flow);
      const covered = (e: Remembered) => played.some((x) => !x.from && x.result.ok && covers(x.flow, e.flow));
      const again = (o.earlier ?? []).filter((e) => !covered(e));
      for (const e of again) await play(e.flow, { from: "earlier", passed: e.passed });
      // A form no flow has sent is filled in and sent by the check itself, with the form's own names (E-1400): the model guessed
      // those names again and again, at a full check each time, and then left the test out.
      for (const pg of new Set([...staticInfo.forms, ...staticInfo.readyForms])) {
        const own = staticInfo.flowFor.get(pg);
        if (own && !sentPages(played, site.pages).has(pg) && !failedOn(played, pg)) await play(ownFlow(own), { from: "check" });
      }
      remember = flowFindings(findings, played, staticInfo, site.pages, o.said);
      // The automatic crawl (E-739): every reachable page, every safe control, at the mobile and the desktop width.
      if (o.crawl !== false && !was) {
        halt();
        const c = typeof o.crawl === "object" ? o.crawl : {};
        const widths = viewports.filter((v) => v.name === "mobile" || v.name === "desktop");
        try {
          crawl = await crawlSite(() => browser!.newPage({ isolated: true }), { base: preview.url, seeds: o.pages?.length ? pages : allPages, viewports: widths.length ? widths : [viewports[0]!], maxPages: c.maxPages ?? Math.max(30, allPages.length), maxClicksPerPage: c.maxClicksPerPage, budgetMs: c.budgetMs, signal: o.signal }, onPages);
          if (crawl.limited.length) onPages.add({ id: "crawl-limited", severity: "minor", category: "completeness", message: `The automatic crawl did not cover everything: ${crawl.limited.slice(0, 3).join("; ")}.`, fix: "Check the rest with flows, or split the site; a check with a limited crawl is not complete." });
        } catch (e) {
          if (e instanceof CrawlStopped || o.signal?.aborted) throw new CheckStopped();
          notes.push(`The automatic crawl stopped: ${(e as Error).message.slice(0, 160)}.`);
        }
      }
      pagesDone = !notes.length; // a note here is a part that did not run
    } catch (e) {
      if (e instanceof CheckStopped || o.signal?.aborted) {
        stopped = true;
        notes.push("Stopped: the task was stopped while the check ran, so the browser was closed and the result is partial.");
      } else {
        notes.push(`The browser checks stopped: ${(e as Error).message.slice(0, 200)}. Only the checks that need no browser ran${verification === "browser" ? " completely; the browser part is partial" : ""}.`);
        findings.add({ id: "browser-failed", severity: "info", category: "tooling", message: `The browser could not complete: ${(e as Error).message.slice(0, 160)}.`, fix: "Run the check again; if it repeats, report it." });
        if (!started) noBrowser = (e as Error).message.slice(0, 160).replace(/\.$/, "");
        verification = "static";
      }
    } finally {
      o.signal?.removeEventListener("abort", onAbort);
      await browser?.close().catch(() => {});
      if (!o.preview) await preview.close().catch(() => {});
    }
  } else if (wantBrowser) {
    notes.push("Not opened in a browser: layout at each width, rendered contrast, console errors, keyboard focus and clicking through were NOT tested.");
  } else if (stopped) notes.push("Stopped before the browser started: only the file checks ran.");
  if (verification === "static" && o.flows?.length && !stopped) findings.add({ id: "flows-not-run", severity: noBrowser ? "info" : "major", category: "functional", message: `The functional flows did not run: ${noBrowser ? `no browser works here (${noBrowser})` : started ? "the browser stopped during the check" : "this check read the files only"}.`, fix: noBrowser ? "Nothing to fix in the site: say in your answer that nobody clicked through it." : started ? "Run the check again." : "Run the check without staticOnly." });
  if (noBrowser) for (const f of o.browserFaults ?? []) findings.add(f);
  if (shotsLeftOut) notes.push(`${shotsLeftOut} screenshot(s) were not saved (the workspace's space or the ${Math.round(maxShotBytes / 1e6)} MB screenshot limit); the checks themselves ran.`);
  if (verification === "browser" && o.a11yTree !== false) notes.push(SCREEN_READER_DISCLAIMER);

  formFindings(findings, staticInfo, o.flows ?? [], verification === "browser" ? played : undefined, site.pages, site.files.has("assets/app.js"));
  for (const f of onPages.list) findings.add(f);
  const list = sortFindings(findings.list);
  const counts = count(list);
  const ok = passes(list) && !stopped;
  const fullWidths = !o.pages?.length && viewports.length >= DEFAULT_VIEWPORTS.length;
  const crawlDone = Boolean(crawl?.ran && crawl.limited.length === 0);
  const axDone = allPages.every((p) => axPages.includes(p));
  const complete = !stopped && verification === "browser" && fullWidths && allPages.every((p) => pages.includes(p)) && crawlDone && axDone;
  const report: SiteReport = {
    ok, verification, dir: o.dir, ...(o.digest !== undefined ? { digest: o.digest } : {}), complete, ...(noBrowser && fullWidths ? { noBrowser } : {}), ...(verification === "static" && o.browserFaults?.length ? { browserFaults: o.browserFaults } : {}), publishReady: ok && !notReady({ verification, complete, findings: list }), counts, scores: categoryScores(list), findings: list, pages: results.length ? results : pages.map((file) => ({ file, status: 0 })),
    viewports: viewports.map(viewportLabel), screenshots: shots,
    flows: played.filter((x) => !x.settled).map(({ result: f, from }) => ({ name: f.name, viewport: f.viewport, ok: f.ok, steps: f.steps, errors: f.errors, ...(from ? { from } : {}) })), notes, look, durationMs: Date.now() - t0,
    ...(remember.length ? { remember } : {}), ...(stopped ? { stopped: true } : {}), ...(crawl ? { crawl } : {}), a11yTree: { pages: axPages, ran: axDone && axPages.length > 0, ...(readouts.length > 1 ? { readout: readouts.slice(1), readoutPage: readouts[0]! } : {}) }, ...(shotsLeftOut ? { screenshotsLeftOut: shotsLeftOut } : {}),
  };
  // Only a clean page part is kept: a slow or broken page must be measured again, not remembered.
  if (complete && o.measured) report.measured = o.measured;
  else if (complete && pagesDone && passes(onPages.list)) report.measured = { findings: [...onPages.list], pages: results, look, screenshots: shots.filter((s) => s.kind !== "flow"), crawl, axPages, readouts, at: t0 };
  if (reportDir || o.saveFile) { writeOut("site-report.json", JSON.stringify({ ...report, look: undefined, measured: undefined, remember: undefined }, null, 2)); writeOut("site-report.md", reportMarkdown(report)); }
  return report;
}

/** The page file behind an address of the preview. An app answers every address with its one page. */
function fileOf(address: string, pages: string[]): string {
  let at = address.replace(/^\/+/, "");
  try { at = decodeURIComponent(at); } catch { /* as it is */ }
  if (at === "" || at.endsWith("/")) at += "index.html";
  return [at, `${at}.html`, `${at}/index.html`].find((f) => pages.includes(f)) ?? "index.html";
}
/** The pages whose form a flow really sent. */
const sentPages = (played: Played[], pages: string[]): Set<string> => new Set(played.flatMap((x) => x.result.sent.map((a) => fileOf(a, pages))));
/** A flow that failed on its way through the form of that page, and not for a mistake of its own. */
const failedOn = (played: Played[], pg: string): boolean => played.some((x) => x.from !== "check" && !x.result.ok && !x.result.fault && exercisesForm(x.flow, pg));
/** The ready-made flow of a form as the check runs it itself: without the words a script would answer with, which it cannot know. */
function ownFlow(ready: string): Flow {
  const f = JSON.parse(ready) as Flow, last = f.steps.at(-1);
  return last?.do === "expect" && last.text === AFTER_SENDING ? { ...f, steps: f.steps.slice(0, -1) } : f;
}

/** What a visitor may do on a site, by the words for it. */
const FEATURES = ["carts?|baskets?|check-?out", "search(?:es|ing|able)?", "filter(?:s|ed|ing)?", "calculat\\w+|estimat(?:e|es|or)", "book(?:ing|ings)?|reserv\\w+|appointments?", "order(?:s|ing)?", "buy|purchase|pay(?:ment|ments)?",
  "log[ -]?in|sign[ -]?in|accounts?|regist(?:er|ration)", "newsletters?|subscri\\w+|mailing list", "chat", "quiz(?:zes)?|polls?|surveys?|vot(?:e|es|ing)", "donat\\w+", "wish-?lists?|favou?rites?", "downloads?", "uploads?", "calendar|timetable",
  "countdown|timer", "convert(?:er|or|s)?", "game|score"].map((w) => new RegExp(`\\b(?:${w})\\b`, "i"));
/** What a flow looked for, in the owner's own word for it, when they ask for it and no page of the site speaks of it. */
function askedAndAbsent(step: Flow["steps"][number] | undefined, said: string | undefined, pages: ReadonlyArray<{ file: string; title: string; text: string }>): string | undefined {
  if (!step || !said) return undefined;
  const looked = step.do === "goto" ? step.path : step.do === "select" ? `${step.target} ${step.option}` : "target" in step ? step.target : "";
  const wanted = FEATURES.filter((f) => f.test(looked) && !pages.some((p) => f.test(p.file) || f.test(p.title) || f.test(p.text)));
  return wanted.map((f) => f.exec(said)?.[0]).find(Boolean);
}

/**
 * What the flows say about the site, and which of them the next check runs again. A flow that failed only because it looks for
 * something under a wrong name says nothing against a site whose form the check has sent by itself (E-1400). A flow left out of
 * this call keeps its say (E-1399): one that worked before must still work, one that never did is not settled by leaving it
 * out. It goes only when a flow of the same name or a passing one with the same steps takes its place.
 */
function flowFindings(out: Findings, played: Played[], info: ReturnType<typeof checkStatic>, pages: string[], said: string | undefined): Remembered[] {
  const sent = sentPages(played, pages), keep: Remembered[] = [], forms = [...info.forms, ...info.readyForms].filter((pg) => sent.has(pg));
  /** The names of that page's form: those of its ready-made flow, else of the flow that sent it. */
  const namesOn = (pg: string): Flow | undefined => { const own = info.flowFor.get(pg); return own ? JSON.parse(own) as Flow : played.find((y) => y.result.sent.some((a) => fileOf(a, pages) === pg))?.flow; };
  const misnamed = (x: Played): boolean => forms.some((pg) => { const own = namesOn(pg); return own !== undefined && misnames(x.flow, x.result, own, `${pg} ${info.pages.find((p) => p.file === pg)?.title ?? ""}`); });
  for (const x of played) {
    const { flow, result: r } = x, bad = r.steps.find((s) => !s.ok), at = { category: "functional" as const, page: `flow: ${r.name}`, viewport: r.viewport };
    if (!r.ok && x.from !== "check") {
      const step = `Step ${bad?.index} (${bad?.do}) failed: ${bad?.detail}`;
      const lacks = askedAndAbsent(flow.steps[(bad?.index ?? 0) - 1], said, info.pages);
      // The site is shown to work where this flow only had a name, a width or the last words wrong.
      const works = (r.fault === "words" && forms.some((pg) => fillsOn(flow, pg))) || (r.fault === "missing" && !lacks && misnamed(x))
        ? "The form itself works: it was filled in with its own names and sent."
        : r.fault === "hidden" && played.some((y) => y.result.ok && covers(y.flow, flow, true)) ? "The same steps work at the width where the page shows that control." : undefined;
      if (works) {
        if (x.from === "earlier" && !x.passed) { x.settled = true; continue; } // nothing to say, nothing to run again
        out.add({ id: "flow-wrong", severity: "minor", ...at, message: `${step} ${works}`, fix: "Nothing to repair on the site for this. Correct the flow if you send it again." });
      } else if (x.from !== "earlier") {
        out.add({ id: "flow-failed", severity: "major", ...at, message: step, fix: r.fault === "missing" ? "The site does not have this, or has it under another name. If the request asks for it, build it. If the page has it under one of the names above, use that name. If nobody asked for it, leave the flow out." : "Fix the behaviour so a visitor can do this, or correct the flow if it is wrong. Leaving it out does not settle it." });
      } else if (x.passed) {
        out.add({ id: "flow-failed", severity: "major", ...at, message: `This worked at an earlier check and does not any more. ${step}`, fix: `Put back what is gone or broken. If the site was changed on purpose, send a flow named "${r.name}" again with the steps a visitor takes now.` });
      } else if (r.fault === "missing" && lacks) {
        out.add({ id: "flow-failed", severity: "major", ...at, message: `This one leaves out a flow of an earlier check, but the owner's request speaks of "${lacks}", and no page of the site does. ${step}`, fix: `The site is not finished: build it and test it. If the request means something else, send a flow named "${r.name}" again that tests what it does mean.` });
      } else if (r.fault === "missing") {
        out.add({ id: "flow-left-out", severity: "minor", ...at, message: `A flow of an earlier check that this one leaves out needs something the site does not have. ${step}`, fix: "If the request asks for it, the site is not finished: build it and test it. Otherwise there is nothing to do." });
      } else {
        out.add({ id: "flow-failed", severity: "major", ...at, message: `This flow failed at an earlier check, was left out of this one, and still fails. ${step}`, fix: `Fix the behaviour so a visitor can do this. If the flow is wrong, send it again under the same name ("${r.name}") with the right steps: leaving it out does not settle it.` });
      }
    }
    if (x.from !== "check") keep.push({ flow, passed: r.ok || Boolean(x.passed) });
    for (const e of r.errors.slice(0, 3)) out.add({ ...browserError(e, "Open the page, repeat the steps and fix the error."), page: `flow: ${r.name}` });
  }
  return keep;
}

/**
 * Which forms were tested (E-1394). In a browser a form counts only when a flow filled it in, it was really sent and the flow
 * then looked at the result; how the flow is written proves nothing. Without a browser the flows are only read.
 */
function formFindings(out: Findings, info: ReturnType<typeof checkStatic>, flows: Flow[], played: Played[] | undefined, pages: string[], isApp: boolean): void {
  const sent = sentPages(played ?? [], pages);
  // A flow that failed on its way has its own finding: say once what is wrong, not twice.
  const untested = (list: string[]) => list.filter((pg) => (played ? !sent.has(pg) && !failedOn(played, pg) : !flows.some((f) => exercisesForm(f, pg))));
  // The ready-made flow; `words` = what the page showed when the check sent the form, in place of its last step.
  const ready = (pg: string, words?: string) => {
    const f = info.flowFor.get(pg);
    if (!f) return "";
    const flow = JSON.parse(f) as Flow;
    if (words) flow.steps.splice(-1, 1, { do: "expect", text: words });
    return ` A flow with this form's own names, to pass in flows: ${JSON.stringify(flow).slice(0, 1800)}`;
  };
  const unsent = new Map<string, FlowResult["unsent"][number] & { flow: string; own: boolean }>();
  for (const x of played ?? []) for (const u of x.result.unsent) { const pg = fileOf(u.page, pages); if (!unsent.has(pg)) unsent.set(pg, { flow: x.result.name, own: x.from === "check", ...u }); }
  const open = untested([...info.forms, ...info.readyForms]);
  const stuck = open.filter((pg) => unsent.has(pg)), left = (list: string[]) => list.filter((pg) => open.includes(pg) && !stuck.includes(pg));
  for (const pg of new Set(stuck)) {
    const u = unsent.get(pg)!, who = u.own ? "The check filled it in and sent it by itself" : `the flow "${u.flow}" filled it in`;
    if (u.unproven) out.add({ id: "form-not-proven", severity: "major", category: "functional", page: pg, message: `Not proven that the form works. ${who[0]!.toUpperCase()}${who.slice(1)}: ${u.why}, and no step of a flow says whether that is right.`, fix: `${UNPROVEN} Do not expect words that were on the page before.${ready(pg, u.shows)}` });
    else out.add({ id: "form-not-sent", severity: "major", category: "functional", page: pg, message: `${u.own ? "The check" : `The flow "${u.flow}"`} filled in the form, but the form was never sent: ${u.why}.`, fix: "If a field is missing in the flow, fill it in. If a script stops the form, make it send the message or say something on the page. End the flow with { do: \"expect\", sent: true } or the words that then appear." });
  }
  const carriedOff = new Set((played ?? []).flatMap((x) => x.result.sent.filter((a) => !x.result.answered.includes(a)).map((a) => fileOf(a, pages))));
  const answered = [...new Set([...info.forms, ...info.readyForms])].filter((pg) => sent.has(pg) && !carriedOff.has(pg));
  // An app keeps what is typed on the page itself, and its flow has seen it there: no message goes anywhere.
  if (answered.length && !isApp) out.add({ id: "form-delivery-unknown", severity: "info", category: "functional", message: `The form on ${answered.slice(0, 4).join(", ")} is handled by a script on the page: the flow saw the answer it expected, but whether the message is stored or reaches anyone was not tested.`, fix: "Send one real message and look where it arrives." });
  // Why the check could not test a form by itself: where it got stuck.
  const tried = (list: string[]) => list.flatMap((pg) => (played ?? []).filter((x) => x.from === "check" && !x.result.ok && fillsOn(x.flow, pg)).map((x) => { const s = x.result.steps.find((y) => !y.ok); return ` The check tried it by itself on ${pg} and got stuck at step ${s?.index} (${s?.do}): ${s?.detail}`; })).slice(0, 2).join("");
  const formsLeft = left(info.forms), readyLeft = left(info.readyForms);
  if (formsLeft.length) out.add({ id: "form-not-exercised", severity: "major", category: "functional", message: `${formsLeft.length === 1 ? "A form" : `${formsLeft.length} pages hold a form`} (${formsLeft.slice(0, 4).join(", ")}) and no flow types into it, submits it and expects a result, so it was never tested.${tried(formsLeft)}`, fix: "Pass flows to site_check that type into each field, submit, and expect the thank-you or error text. Do not drop a flow because it fails: fix the form." + formsLeft.slice(0, 2).map((pg) => ready(pg)).join("") });
  if (readyLeft.length) out.add({ id: "form-not-exercised", severity: "minor", category: "functional", message: `The contact form on ${readyLeft.slice(0, 4).join(", ")} was not filled in by a flow (its markup is generated and its action is checked, but nothing typed into it).${tried(readyLeft)}`, fix: "Add a flow that types into each field and submits." });
}

class CheckStopped extends Error { constructor() { super("The check was stopped."); } }

/** The other sites whose scripts or data the pages need, which no check has seen (E-1401); "" for none. */
export const fromElsewhere = (findings: ReadonlyArray<Pick<Finding, "id" | "where">> | undefined): string =>
  [...new Set((findings ?? []).filter((f) => f.id === "external-content").flatMap((f) => (f.where ?? "").split(", ")).filter(Boolean))].slice(0, 6).join(", ");

/** Why a site is not ready to publish although nothing on it is broken; "" when it is. */
export function notReady(r: { verification?: string | undefined; complete?: boolean | undefined; findings?: Array<Pick<Finding, "id" | "where">> | undefined }): string {
  const has = (id: string) => (r.findings ?? []).some((f) => f.id === id), elsewhere = fromElsewhere(r.findings);
  return [
    r.verification !== "browser" ? "it was not tested in a browser" : r.complete ? "" : "only a part of it was tested",
    elsewhere ? `what the pages load from other sites (${elsewhere}) was not tested` : "",
    has("sample-content") ? "sample content is still on the pages" : "",
    has("facts-unconfirmed") ? "some facts on it are not in the owner's words" : "",
    has("contrast-unverified") ? "the contrast of some text could not be measured" : "",
  ].filter(Boolean).join("; ");
}

/**
 * What a passed check leaves to do; "" when it did not pass whole. The owner's part is something to say, not to do: told to "replace
 * each sample section with the owner's real information", a free model wrote an invented founding year over the notices (live 2026-12-24).
 */
export function afterPass(r: { ok: boolean; noBrowser?: string | undefined; verification?: string | undefined; complete?: boolean | undefined; findings?: Array<Pick<Finding, "id"> & { severity?: string }> | undefined }): string {
  if (r.ok && r.noBrowser) return `No browser works on this computer now (${r.noBrowser}), so checking or building again changes nothing about that. Next, once the site has everything the request asks for: site_package, workspace_deliver, then your answer. Say there that the pages were not opened in a browser and what that leaves open.`;
  if (!r.ok || r.verification !== "browser" || !r.complete) return "";
  const theirs = /^(?:sample-content|facts-unconfirmed)$/, owner = (r.findings ?? []).some((f) => theirs.test(f.id)), small = (r.findings ?? []).some((f) => f.severity === "minor" && !theirs.test(f.id));
  return `${small ? "The minor remarks below fail nothing and need no work. " : ""}${owner ? "Only the owner can settle what is not real yet: leave the notices where they are, make nothing up, and say in your answer what they have to send. " : ""}Next, once the site has everything the request asks for: site_package, workspace_deliver, then your answer.`;
}

export function reportMarkdown(r: SiteReport): string {
  const L: string[] = [];
  L.push(`# Site test report`, "");
  if (r.stopped) L.push("**STOPPED: the task was stopped during the check. This result is partial and is not a pass.**", "");
  L.push(`**Result: ${r.ok ? "PASS" : "FAIL"}** (${r.counts.blocker} blocker, ${r.counts.major} major, ${r.counts.minor} minor, ${r.counts.info} info). ${r.publishReady ? "Publish-ready." : "Not publish-ready" + (notReady(r) ? ` (${notReady(r)})` : "") + "."}`);
  L.push(`Verification: ${r.verification === "browser" ? `real headless Chrome, ${r.viewports.join(", ")}, plus dark mode and a keyboard walk` : "files read only: nothing was opened in a browser"}. Took ${(r.durationMs / 1000).toFixed(1)}s.`, "");
  L.push(`Scores (100 minus the weight of findings: blocker 30, major 10, minor 3; counts, not taste): ${Object.entries(r.scores).map(([k, v]) => `${k} ${v}`).join(", ")}.`, "");
  if (r.pages.length) { L.push("## Pages", "", "| Page | Status | Mobile LCP (Slow 4G) | Layout shift | Transfer |", "|-|-|-|-|-|"); for (const p of r.pages) L.push(`| ${p.file} | ${p.status || "n/a"} | ${p.load?.mobileLcpMs !== undefined ? `${(p.load.mobileLcpMs / 1000).toFixed(1)}s` : "n/a"} | ${p.load?.cls ?? "n/a"} | ${p.load ? `${Math.round(p.load.bytes / 1024)} KB, ${p.load.requests} requests` : "n/a"} |`); L.push(""); }
  for (const sev of ["blocker", "major", "minor", "info"] as const) {
    const items = r.findings.filter((f) => f.severity === sev);
    if (!items.length) continue;
    L.push(`## ${sev[0]!.toUpperCase()}${sev.slice(1)} (${items.length})`, "", ...items.map((f) => `- ${lineOf(f)}`), "");
  }
  if (r.flows.length) { L.push("## Functional flows", ""); for (const f of r.flows) { L.push(`- **${f.name}** (${f.viewport}${f.from ? `, ${f.from === "check" ? "made by the check itself" : "from an earlier check"}` : ""}): ${f.ok ? "passed" : "FAILED"}`); for (const s of f.steps) L.push(`  - ${s.ok ? "ok" : "FAILED"} ${s.index}. ${s.do}: ${s.detail}`); } L.push(""); }
  if (r.crawl) {
    const c = r.crawl;
    L.push("## Automatic crawl", "", `Opened ${c.pages.length} page(s) at ${c.viewports.join(" and ")} by following the site's own links, checked ${c.linksChecked} same-origin link(s) (${c.deadLinks} dead), and clicked ${c.clicks} visible control(s) (${c.deadButtons} dead button(s), ${c.jsErrors} click(s) that threw an error) in ${(c.durationMs / 1000).toFixed(0)}s. Not clicked on purpose: form submit buttons, links to other sites, downloads and links that open new windows. A click counts as working when it changes something; whether it is the right change is what the flows test.`, ...(c.limited.length ? ["", `Limited: ${c.limited.join("; ")}.`] : []), "");
  } else if (r.verification === "browser") L.push("## Automatic crawl", "", "Not run.", "");
  if (r.a11yTree) L.push("## Accessibility tree (automated)", "", `${r.a11yTree.pages.length ? `Read the browser's accessibility tree of ${r.a11yTree.pages.join(", ")} at the desktop width: accessible names, headings, landmarks, text alternatives, field labels, focusable elements hidden from the tree, tab order against reading order (a heuristic), skip link.` : "Not read."}`, "", `**${SCREEN_READER_DISCLAIMER}**`, "");
  if (r.a11yTree?.readout?.length) L.push("## Screen-reader style readout", "", `${r.a11yTree.readoutPage}, in reading order, as a screen reader would announce it (first ${Math.min(60, r.a11yTree.readout.length)} lines). Read it: does the page make sense without seeing it?`, "", "```", ...r.a11yTree.readout.slice(0, 60), "```", "", `**${SCREEN_READER_DISCLAIMER}**`, "");
  if (r.screenshots.length) { L.push("## Screenshots", "", ...r.screenshots.map((s) => `- ${s.file}: ${s.page}, ${s.viewport}${s.kind === "full" ? ", full page" : ""}`), ""); }
  L.push("## What this does not prove", "", "- Taste: it measures stated rules (overflow, contrast, size, overlap, speed, keyboard), not whether the design is beautiful. Look at the screenshots.", "- Screen readers: no NVDA, JAWS, VoiceOver or TalkBack pass was made and no person listened to the pages; the accessibility-tree check is automated and finds only part of real problems. This is not a WCAG conformance claim.", "- Real devices and real networks were not used; speed is emulated Slow 4G with a 4x slower processor on this computer.", "- Content truth: facts, prices and claims on the pages are the owner's to confirm.", ...r.notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}

/**
 * The finding for a slow throttled load, or none. A page that transfers little cannot honestly take over 4 s on Slow 4G: the
 * figure then measures a busy checking machine (a loaded CI runner took 4 to 9 s for a 20 KB page), so it is only a minor note.
 */
export function slowLcp(lcpMs: number, bytes: number): { severity: "major" | "minor"; message: string; fix: string } | undefined {
  if (lcpMs <= 4000) return undefined;
  if (bytes > 0 && bytes < 200_000) return { severity: "minor", message: `On emulated Slow 4G with a 4x slower processor the main content appeared after ${(lcpMs / 1000).toFixed(1)}s, but the page is only ${Math.round(bytes / 1024)} KB: this is most likely a busy checking machine, not the site. Measure again.`, fix: "Run the check again when the computer is idle; shrink pictures and scripts only if it stays slow." };
  return { severity: "major", message: `On emulated Slow 4G with a 4x slower processor the main content appears after ${(lcpMs / 1000).toFixed(1)}s (good: under 2.5s).`, fix: "Shrink the first screen's pictures (WebP, right size), avoid render-blocking files, remove unused scripts." };
}
