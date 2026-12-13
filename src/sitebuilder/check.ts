// The quality engine (ADR-0246): everything that decides whether a built site or app is good enough to hand over.
// 1. static checks on the files (no browser);  2. a real headless browser opens every page at four widths (and once in
// dark mode), measures overflow, contrast, pictures, targets, text size, overlap, load speed and layout shift, walks the
// keyboard, and takes screenshots;  3. functional flows click through the real thing;  4. Lighthouse when it is
// installed. Findings carry a severity and a fix; the gate passes only with no blocker and no major finding, and only
// "browser" verification may be called tested. Nothing here is a taste score: every number is a stated rule or a count.
import fs from "node:fs";
import path from "node:path";
import { checkStatic, scanSite, type SiteFiles } from "./check-static.ts";
import { Findings, categoryScores, count, lineOf, passes, sortFindings, type Finding } from "./findings.ts";
import type { FlowResult, Flow } from "./flows.ts";
import { runFlow } from "./flows.ts";
import { findLighthouse, runLighthouse, type LighthouseResult } from "./lighthouse.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser, viewportLabel, type Visit, type Viewport } from "./runner.ts";
import { startPreview, type Preview } from "./serve.ts";

export interface CheckOptions {
  root: string;
  kind?: string | undefined;
  viewports?: Viewport[] | undefined;
  /** Root-relative pages to open (default: every page, up to maxPages). */
  pages?: string[] | undefined;
  flows?: Flow[] | undefined;
  /** Where screenshots and the report go (default: nowhere on disk). */
  reportDir?: string | undefined;
  /** Single-page app: unknown paths answer index.html. */
  spa?: boolean | undefined;
  /** false = static checks only. */
  browser?: boolean | undefined;
  maxPages?: number | undefined;
  /** Also run Lighthouse if it is installed. */
  lighthouse?: boolean | undefined;
  /** An already running preview (the same folder); otherwise one is started and stopped. */
  preview?: Preview | undefined;
  chrome?: string | undefined;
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
  flows: Array<{ name: string; viewport: string; ok: boolean; steps: FlowResult["steps"]; errors: string[] }>;
  screenshots: Array<{ page: string; viewport: string; file: string; kind: "viewport" | "full" | "flow" }>;
  lighthouse?: LighthouseResult | { error: string } | { skipped: string } | undefined;
  notes: string[];
  /** Pictures for the model to look at (main page at the narrowest and the widest viewport). */
  look: Array<{ label: string; png: Buffer }>;
  durationMs: number;
}

const slug = (s: string) => s.replace(/\.html?$/i, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "index";

/** Audit numbers of one visit become findings. */
export function visitFindings(v: Visit, page: string, vp: Viewport, out: Findings, o: { dark?: boolean; isHome?: boolean } = {}): void {
  const label = `${viewportLabel(vp)}${o.dark ? " dark" : ""}`;
  const add = (f: Omit<Finding, "page" | "viewport">) => out.add({ ...f, page, viewport: label });
  if (v.error && !v.audit) { add({ id: "page-load", severity: "blocker", category: "functional", message: v.error, fix: "Fix the error so the page loads (check the file exists and the preview server is serving it)." }); return; }
  if (v.status >= 400) add({ id: "page-status", severity: "blocker", category: "functional", message: `The page answered HTTP ${v.status}.`, fix: "Make the page exist at that address." });
  const a = v.audit;
  if (!a) return;
  if (!o.dark) {
    for (const e of v.capture.errors.slice(0, 6)) {
      if (/Content Security Policy|violates the following/i.test(e)) add({ id: "csp-blocks", severity: "major", category: "security", message: `The browser blocked something the page uses: ${e.slice(0, 200)}`, fix: "Remove inline style attributes and inline scripts: move them to files (assets/custom.css, assets/main.js)." });
      else add({ id: "console-error", severity: "major", category: "functional", message: e.slice(0, 220), fix: "Open the page, read the error and fix its cause." });
    }
    for (const f of v.capture.failed.slice(0, 6)) add({ id: "request-failed", severity: /script|stylesheet|document|xhr|fetch/i.test(f.type) ? "major" : "major", category: "functional", message: `${f.why} for ${f.url} (${f.type || "request"}).`, where: f.url, fix: "Add the missing file, correct the address, or remove the reference." });
    if (v.capture.external.length) add({ id: "external-request", severity: "minor", category: "security", message: `The page tries to load from other sites: ${v.capture.external.slice(0, 4).join(", ")}. They were blocked in this check.`, fix: "Host the files yourself: the page then works offline, loads faster and tells no third party who visited." });
    if (a.text < 40 && a.images.total === 0) add({ id: "page-blank", severity: "blocker", category: "content", message: "The page shows no text and no picture.", fix: "Find out why it renders empty (a script error, a missing file) and fix it." });
  }
  const ov = a.overflow;
  if (ov.page) add({ id: "overflow-x", severity: "major", category: "layout", message: `The page scrolls sideways: its content is ${ov.scrollW}px wide in a ${ov.vw}px window.`, where: ov.offenders.slice(0, 3).map((x: any) => `${x.sel} (${x.left}..${x.right}px "${x.text}")`).join("; "), fix: "Let the wide elements shrink (max-width:100%, flex-wrap, grid with minmax(min(100%,16rem),1fr), overflow-wrap:anywhere for long words); never use fixed pixel widths wider than the screen." }); // eslint-disable-line @typescript-eslint/no-explicit-any
  else if (ov.offenders.length) add({ id: "content-cut-off", severity: "major", category: "layout", message: `Content runs past the edge of a ${ov.vw}px window but is hidden, so visitors cannot read it.`, where: ov.offenders.slice(0, 3).map((x: any) => `${x.sel} "${x.text}"`).join("; "), fix: "Remove overflow-x:hidden as a cover-up and make those elements fit." }); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const c of a.contrast.fails.slice(0, 5)) add({ id: "contrast", severity: "major", category: "a11y", message: `Text "${c.text}" has contrast ${c.ratio}:1 (needs ${c.min}:1): ${c.fg} on ${c.bg}, ${c.size}px.`, where: c.sel, fix: "Darken the text or lighten the background until it reaches the ratio (the design tokens var(--text) and var(--muted) already do)." });
  if (a.contrast.unknown > 0 && a.contrast.unknown > a.contrast.checked * 0.3) add({ id: "contrast-unverified", severity: "info", category: "a11y", message: `${a.contrast.unknown} text elements sit on gradients or pictures and could not be measured.`, fix: "Put text on a solid colour, or check it by eye." });
  for (const b of a.images.broken) add({ id: "img-broken-rendered", severity: "major", category: "content", message: `The picture ${b.src} did not load.`, where: b.sel, fix: "Add the file or fix the path." });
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
      if (v.throttled.lcp > 4000) add({ id: "slow-lcp", severity: "major", category: "performance", message: `On emulated Slow 4G with a 4x slower processor the main content appears after ${(v.throttled.lcp / 1000).toFixed(1)}s (good: under 2.5s).`, fix: "Shrink the first screen's pictures (WebP, right size), avoid render-blocking files, remove unused scripts." });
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
  const viewports = o.viewports?.length ? o.viewports : DEFAULT_VIEWPORTS;
  const pages = (o.pages?.length ? o.pages : site.pages.filter((p) => !/^404\.html?$/i.test(p)).slice(0, o.maxPages ?? 12));
  const shots: SiteReport["screenshots"] = [];
  const look: SiteReport["look"] = [];
  const results: PageResult[] = [];
  const flowResults: SiteReport["flows"] = [];
  let verification: SiteReport["verification"] = "static";
  let lighthouse: SiteReport["lighthouse"];
  const reportDir = o.reportDir ? path.resolve(o.reportDir) : undefined;
  if (reportDir) fs.mkdirSync(reportDir, { recursive: true });
  const save = (name: string, png: Buffer | undefined, page: string, viewport: string, kind: "viewport" | "full" | "flow") => {
    if (!png || !reportDir) return;
    const file = `${name}.png`; fs.writeFileSync(path.join(reportDir, file), png);
    shots.push({ page, viewport, file, kind });
  };

  const wantBrowser = o.browser !== false && pages.length > 0;
  const avail = SiteBrowser.available();
  if (wantBrowser && !avail.ok && !o.chrome) notes.push(avail.reason);
  if (wantBrowser && (avail.ok || o.chrome)) {
    const preview = o.preview ?? await startPreview(root, { ...(o.spa ? { spa: true } : {}) });
    let browser: SiteBrowser | undefined;
    try {
      browser = await SiteBrowser.launch({ ...(o.chrome ? { chrome: o.chrome } : {}), ports: [preview.port] });
      const page = await browser.newPage();
      verification = "browser";
      for (const file of pages) {
        const url = `${preview.url}/${file === "index.html" ? "" : file}`;
        const pr: PageResult = { file, status: 0 };
        const isHome = file === "index.html";
        for (const vp of viewports) {
          const first = vp === viewports[0];
          const v = await page.visit(url, vp, { throttle: vp.mobile && first, shots: { viewport: true, full: vp.name === "mobile" || vp.name === "desktop" } });
          pr.status ||= v.status;
          visitFindings(v, file, vp, findings, { isHome });
          save(`${slug(file)}-${vp.name}-${vp.width}`, v.shot, file, viewportLabel(vp), "viewport");
          save(`${slug(file)}-${vp.name}-${vp.width}-full`, v.fullShot, file, viewportLabel(vp), "full");
          if (isHome && v.shot && (vp === viewports[0] || vp === viewports[viewports.length - 1] || vp.name === "desktop")) look.push({ label: `${file} at ${viewportLabel(vp)}`, png: v.shot });
          if (first) pr.load = { mobileLcpMs: v.throttled?.lcp, cls: v.throttled?.cls ?? v.audit?.perf?.cls, bytes: v.capture.bytes, requests: v.capture.requests };
          if (v.error && !v.audit) break;
        }
        // dark mode, desktop: text contrast and a picture
        const dk = viewports.find((x) => x.name === "desktop") ?? viewports[viewports.length - 1]!;
        const dv = await page.visit(url, dk, { dark: true, shots: { viewport: isHome } });
        if (dv.audit && dv.audit.scheme === "dark" && dv.audit.contrast.fails.length === 0) { /* fine */ }
        visitFindings(dv, file, dk, findings, { dark: true });
        if (isHome) save(`${slug(file)}-dark-${dk.width}`, dv.shot, file, `${viewportLabel(dk)} dark`, "viewport");
        // keyboard
        try {
          await page.emulate(dk);
          const nav = await page.navigate(url);
          if (!nav.error) {
            const walk = await page.focusWalk(30);
            const bad = walk.steps.filter((s) => !s.visibleIndicator);
            if (bad.length) findings.add({ id: "focus-invisible", severity: "major", category: "a11y", page: file, viewport: viewportLabel(dk), message: `${bad.length} of ${walk.steps.length} controls show nothing when reached by keyboard (${bad.slice(0, 3).map((s) => `"${s.name || s.sel}"`).join(", ")}): a keyboard user cannot tell where they are.`, where: bad[0]!.sel, fix: "Do not remove the outline: use :focus-visible { outline: 3px solid var(--focus); outline-offset: 3px }." });
            if (walk.trapped) findings.add({ id: "keyboard-trap", severity: "blocker", category: "a11y", page: file, viewport: viewportLabel(dk), message: "The keyboard focus gets stuck: Tab does not move on.", fix: "Find the element that keeps focus (a modal or script) and let focus leave it." });
            if (walk.controls > 0 && walk.steps.length === 0) findings.add({ id: "focus-none", severity: "major", category: "a11y", page: file, message: "Tab never reaches any control.", fix: "Check tabindex and that controls are real links and buttons." });
          }
        } catch (e) { notes.push(`Keyboard walk on ${file} did not run: ${(e as Error).message.slice(0, 120)}`); }
        results.push(pr);
      }
      for (const flow of o.flows ?? []) {
        const r = await runFlow(page, preview.url, flow, viewports);
        flowResults.push({ name: r.name, viewport: r.viewport, ok: r.ok, steps: r.steps, errors: r.errors });
        save(`flow-${slug(r.name)}-failed`, r.failShot, "flow", r.viewport, "flow");
        if (!r.ok) { const bad = r.steps.find((s) => !s.ok); findings.add({ id: "flow-failed", severity: "major", category: "functional", page: `flow: ${r.name}`, viewport: r.viewport, message: `Step ${bad?.index} (${bad?.do}) failed: ${bad?.detail}`, fix: "Fix the behaviour so a visitor can do this, or correct the flow if it is wrong." }); }
        for (const e of r.errors.slice(0, 3)) findings.add({ id: "console-error", severity: "major", category: "functional", page: `flow: ${r.name}`, message: e.slice(0, 220), fix: "Open the page, repeat the steps and fix the error." });
      }
      page.close();
      // Lighthouse, only if installed
      if (o.lighthouse) {
        const bin = findLighthouse();
        if (!bin) lighthouse = { skipped: "Lighthouse is not installed here (npm i -g lighthouse puts it on the path). The numbers above are IMPEX's own measurements, not Lighthouse's." };
        else {
          lighthouse = await runLighthouse(bin, `${preview.url}/`, o.chrome ?? avail.chrome);
          if ("scores" in lighthouse) for (const [cat, sc] of Object.entries(lighthouse.scores)) if (sc < 90) findings.add({ id: `lighthouse-${cat}`, severity: sc < 70 ? "major" : "minor", category: cat === "seo" ? "seo" : cat === "performance" ? "performance" : "a11y", page: "index.html", message: `Lighthouse ${cat} score ${sc}/100. Failing: ${lighthouse.failed.slice(0, 4).map((f) => f.title).join("; ")}.`, fix: "Fix the listed audits." });
        }
      }
    } catch (e) {
      notes.push(`The browser checks stopped: ${(e as Error).message.slice(0, 200)}. Only the checks that need no browser ran${verification === "browser" ? " completely; the browser part is partial" : ""}.`);
      findings.add({ id: "browser-failed", severity: "info", category: "tooling", message: `The browser could not complete: ${(e as Error).message.slice(0, 160)}.`, fix: "Run the check again; if it repeats, report it." });
      verification = "static";
    } finally {
      await browser?.close().catch(() => {});
      if (!o.preview) await preview.close().catch(() => {});
    }
  } else if (wantBrowser) {
    notes.push("Not opened in a browser: layout at each width, rendered contrast, console errors, keyboard focus and clicking through were NOT tested.");
  }
  if (verification === "static" && o.flows?.length) findings.add({ id: "flows-not-run", severity: "major", category: "functional", message: "The functional flows could not run: no browser.", fix: "Run the check on a computer with Chrome or Edge." });

  const list = sortFindings(findings.list);
  const counts = count(list);
  const ok = passes(list);
  const sampleLeft = list.some((f) => f.id === "sample-content");
  const report: SiteReport = {
    ok, verification, publishReady: ok && verification === "browser" && !sampleLeft, counts, scores: categoryScores(list), findings: list, pages: results.length ? results : pages.map((file) => ({ file, status: 0 })),
    viewports: viewports.map(viewportLabel), flows: flowResults, screenshots: shots, lighthouse, notes, look, durationMs: Date.now() - t0,
  };
  void staticInfo;
  if (reportDir) { fs.writeFileSync(path.join(reportDir, "site-report.json"), JSON.stringify({ ...report, look: undefined }, null, 2)); fs.writeFileSync(path.join(reportDir, "site-report.md"), reportMarkdown(report)); }
  return report;
}

export function reportMarkdown(r: SiteReport): string {
  const L: string[] = [];
  L.push(`# Site test report`, "");
  L.push(`**Result: ${r.ok ? "PASS" : "FAIL"}** (${r.counts.blocker} blocker, ${r.counts.major} major, ${r.counts.minor} minor, ${r.counts.info} info). ${r.publishReady ? "Publish-ready." : "Not publish-ready" + (r.verification !== "browser" ? " (not tested in a browser)" : r.findings.some((f) => f.id === "sample-content") ? " (sample content is still on the pages)" : "") + "."}`);
  L.push(`Verification: ${r.verification === "browser" ? `real headless Chrome, ${r.viewports.join(", ")}, plus dark mode and a keyboard walk` : "files read only: nothing was opened in a browser"}. Took ${(r.durationMs / 1000).toFixed(1)}s.`, "");
  L.push(`Scores (100 minus the weight of findings: blocker 30, major 10, minor 3; counts, not taste): ${Object.entries(r.scores).map(([k, v]) => `${k} ${v}`).join(", ")}.`, "");
  if (r.pages.length) { L.push("## Pages", "", "| Page | Status | Mobile LCP (Slow 4G) | Layout shift | Transfer |", "|-|-|-|-|-|"); for (const p of r.pages) L.push(`| ${p.file} | ${p.status || "n/a"} | ${p.load?.mobileLcpMs !== undefined ? `${(p.load.mobileLcpMs / 1000).toFixed(1)}s` : "n/a"} | ${p.load?.cls ?? "n/a"} | ${p.load ? `${Math.round(p.load.bytes / 1024)} KB, ${p.load.requests} requests` : "n/a"} |`); L.push(""); }
  for (const sev of ["blocker", "major", "minor", "info"] as const) {
    const items = r.findings.filter((f) => f.severity === sev);
    if (!items.length) continue;
    L.push(`## ${sev[0]!.toUpperCase()}${sev.slice(1)} (${items.length})`, "", ...items.map((f) => `- ${lineOf(f)}`), "");
  }
  if (r.flows.length) { L.push("## Functional flows", ""); for (const f of r.flows) { L.push(`- **${f.name}** (${f.viewport}): ${f.ok ? "passed" : "FAILED"}`); for (const s of f.steps) L.push(`  - ${s.ok ? "ok" : "FAILED"} ${s.index}. ${s.do}: ${s.detail}`); } L.push(""); }
  if (r.lighthouse) { L.push("## Lighthouse", "", "scores" in r.lighthouse ? Object.entries(r.lighthouse.scores).map(([k, v]) => `${k} ${v}`).join(", ") : "error" in r.lighthouse ? r.lighthouse.error : r.lighthouse.skipped, ""); }
  if (r.screenshots.length) { L.push("## Screenshots", "", ...r.screenshots.map((s) => `- ${s.file}: ${s.page}, ${s.viewport}${s.kind === "full" ? ", full page" : ""}`), ""); }
  L.push("## What this does not prove", "", "- Taste: it measures stated rules (overflow, contrast, size, overlap, speed, keyboard), not whether the design is beautiful. Look at the screenshots.", "- Real devices, real networks and screen readers were not used; speed is emulated Slow 4G with a 4x slower processor on this computer.", "- Content truth: facts, prices and claims on the pages are the owner's to confirm.", ...r.notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}
