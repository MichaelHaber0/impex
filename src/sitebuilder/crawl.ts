// The automatic crawl (E-739, ADR-0271): after the model's own flows, the check walks the site by itself in the real
// browser at the mobile and the desktop width. It opens every page of the site reachable through links, checks every
// same-origin link it finds (a 404 on the preview is a dead link), and clicks every visible control that is safe to click:
// buttons, summaries, tabs, menu items and links within the page. It does not submit forms, follow links to other sites,
// start downloads or open new windows. A click that throws a JavaScript error is a finding; a button whose click changes
// nothing at all (no navigation, no change to the page, no focus move, no dialog or message box, no aria-expanded or similar change, no
// scroll) and that has no click handler of its own is a dead button. It is bounded (pages, clicks per page, wall clock)
// and stops when the task is stopped. What it cannot know: whether a change was the RIGHT change; that is the flows' job.
import type { Finding } from "./findings.ts";
import { Findings } from "./findings.ts";
import type { PageSession, Viewport } from "./runner.ts";
import { viewportLabel } from "./runner.ts";

export interface CrawlOptions {
  /** The preview's origin, e.g. http://127.0.0.1:5173 */
  base: string;
  /** Root-relative pages to start from (the site's pages); more are found through links. */
  seeds: string[];
  viewports: Viewport[];
  maxPages?: number | undefined;
  maxClicksPerPage?: number | undefined;
  /** Wall-clock cap for the whole crawl, ms. */
  budgetMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface CrawlSummary {
  ran: boolean;
  viewports: string[];
  /** Pages opened (each once per width). */
  pages: string[];
  clicks: number;
  linksChecked: number;
  deadLinks: number;
  deadButtons: number;
  jsErrors: number;
  /** What the bounds left out; empty when the crawl covered everything it found. */
  limited: string[];
  durationMs: number;
}

export class CrawlStopped extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// In the page: mark every clickable thing and every link. Returns the candidates to click and the links to check.
const COLLECT = String.raw`(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false; if (r.bottom + scrollY <= 0 || r.right + scrollX <= 0) return false; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || (n === e && Number(s.opacity) === 0)) return false; } return true; };
  const nameOf = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || (e.querySelector('img[alt]') || {}).alt || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const selOf = (e) => { const parts = []; for (let n = e; n && n.nodeType === 1 && parts.length < 4; n = n.parentElement) { let s = n.tagName.toLowerCase(); if (n.id) { parts.unshift(s + '#' + n.id); break; } const c = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean)[0]; if (c) s += '.' + c; parts.unshift(s); } return parts.join(' > '); };
  const doc = location.href.split('#')[0];
  for (const e of document.querySelectorAll('[data-impex-crawl]')) e.removeAttribute('data-impex-crawl');
  const out = [], links = [], skipped = { external: 0, download: 0, submit: 0, newWindow: 0, disabled: 0 };
  const all = Array.from(document.querySelectorAll('a[href],area[href],button,summary,input[type=button],input[type=submit],input[type=reset],input[type=image],[role=button],[role=tab],[role=menuitem],[role=switch],[role=link]'));
  let i = 0;
  for (const e of all) {
    const tag = e.tagName.toLowerCase();
    if (tag === 'a' || tag === 'area') {
      const raw = e.getAttribute('href') || '';
      let u; try { u = new URL(raw, location.href); } catch (x) { continue; }
      if (!/^https?:$/.test(u.protocol) || u.origin !== location.origin) { skipped.external++; continue; }
      if (e.hasAttribute('download')) { skipped.download++; links.push({ url: u.href.split('#')[0], text: nameOf(e), file: true }); continue; }
      const target = (e.getAttribute('target') || '').toLowerCase();
      const sameDoc = u.href.split('#')[0] === doc;
      if (!sameDoc) {
        links.push({ url: u.href.split('#')[0], text: nameOf(e), file: !/(?:\/|\.html?)$/i.test(u.pathname) && /\.[a-z0-9]{1,6}$/i.test(u.pathname) });
        continue;
      }
      if (target && target !== '_self') { skipped.newWindow++; continue; }
      if (u.hash && /^#\//.test(u.hash)) links.push({ url: doc + u.hash, text: nameOf(e), route: true });
      if (!vis(e)) continue;
      e.setAttribute('data-impex-crawl', String(i));
      out.push({ i: i++, kind: 'link', name: nameOf(e), sel: selOf(e) });
      continue;
    }
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') { skipped.disabled++; continue; }
    const type = (e.getAttribute('type') || '').toLowerCase();
    if ((tag === 'button' || tag === 'input') && e.form && (e.type === 'submit' || e.type === 'image' || e.type === 'reset')) { skipped.submit++; continue; }
    if (tag === 'input' && (type === 'submit' || type === 'image' || type === 'reset')) { skipped.submit++; continue; }
    if (tag === 'summary' && !(e.parentElement && e.parentElement.tagName === 'DETAILS')) continue;
    if (!vis(e)) continue;
    e.setAttribute('data-impex-crawl', String(i));
    out.push({ i: i++, kind: tag === 'summary' ? 'summary' : 'button', name: nameOf(e), sel: selOf(e) });
  }
  return { candidates: out, links, skipped };
})()`;

// In the page: get candidate i ready to click and remember the state before the click.
const PREPARE = (i: number) => String.raw`(() => {
  const e = document.querySelector('[data-impex-crawl="${i}"]');
  if (!e) return null;
  const r0 = e.getBoundingClientRect(); if (r0.width < 4 || r0.height < 4) return null;
  for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return null; }
  e.scrollIntoView({ block: 'center', inline: 'center' });
  const r = e.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
  const hit = document.elementFromPoint(x, y);
  const covered = !(hit && (hit === e || e.contains(hit)));
  const state = () => ({
    url: location.href.replace(/#$/, ''), title: document.title, sx: Math.round(scrollX), sy: Math.round(scrollY),
    aria: Array.from(document.querySelectorAll('[aria-expanded],[aria-pressed],[aria-selected],[aria-checked],[aria-hidden],[hidden],details,dialog')).map((n) => [n.getAttribute('aria-expanded'), n.getAttribute('aria-pressed'), n.getAttribute('aria-selected'), n.getAttribute('aria-checked'), n.getAttribute('aria-hidden'), n.hidden, n.open].join(',')).join('|'),
    dialogs: document.querySelectorAll('dialog[open],[aria-modal="true"]').length,
  });
  const c = { el: e, before: state(), active: document.activeElement, mut: 0, state };
  c.obs = new MutationObserver((list) => { for (const m of list) if (!(m.type === 'attributes' && m.attributeName === 'data-impex-crawl')) c.mut++; });
  c.obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__impexCrawl = c;
  return { x, y, covered };
})()`;

// In the page, after the click: what changed. null when the document itself was replaced (a navigation).
const OBSERVE = String.raw`(() => {
  const c = window.__impexCrawl;
  if (!c) return null;
  c.obs.disconnect(); window.__impexCrawl = undefined;
  const now = c.state();
  const a = document.activeElement;
  return {
    navigated: now.url !== c.before.url, title: now.title !== c.before.title, scrolled: Math.abs(now.sx - c.before.sx) > 2 || Math.abs(now.sy - c.before.sy) > 2,
    mutations: c.mut, aria: now.aria !== c.before.aria, dialogs: now.dialogs !== c.before.dialogs,
    focus: a !== c.active && a !== c.el && !(c.el.contains && c.el.contains(a)) && a !== document.body,
  };
})()`;

const CLICK_TYPES = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "auxclick"]);

/** Click listeners on the element itself, and on its ancestors, document or window (delegation). */
async function listenersOf(p: PageSession, i: number): Promise<{ own: number; delegated: number } | undefined> {
  try {
    const r = await p.cdp.send("Runtime.evaluate", { expression: `(() => { const e = document.querySelector('[data-impex-crawl="${i}"]'); if (!e) return null; const out = []; for (let n = e; n; n = n.parentNode) out.push(n); out.push(window); return out; })()`, returnByValue: false }, 5000);
    const arr = r.result?.objectId as string | undefined;
    if (!arr) return undefined;
    const props = await p.cdp.send("Runtime.getProperties", { objectId: arr, ownProperties: true }, 5000);
    let own = 0, delegated = 0;
    for (const prop of (props.result ?? []) as Array<{ name: string; value?: { objectId?: string } }>) {
      if (!/^\d+$/.test(prop.name) || !prop.value?.objectId) continue;
      const l = await p.cdp.send("DOMDebugger.getEventListeners", { objectId: prop.value.objectId, depth: 0 }, 5000);
      const n = ((l.listeners ?? []) as Array<{ type: string }>).filter((x) => CLICK_TYPES.has(x.type)).length;
      if (prop.name === "0") own += n; else delegated += n;
    }
    return { own, delegated };
  } catch { return undefined; }
}

async function click(p: PageSession, x: number, y: number): Promise<void> {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
}

interface Collected { candidates: Array<{ i: number; kind: "link" | "button" | "summary"; name: string; sel: string }>; links: Array<{ url: string; text: string; file?: boolean; route?: boolean }>; skipped: Record<string, number> }

/**
 * Crawl the site. `open` gives a fresh, isolated page for each width (no storage from earlier visits). Findings go to
 * `out`; the summary says what was covered and what the bounds left out. Throws CrawlStopped when the signal fires.
 */
export async function crawlSite(open: () => Promise<PageSession>, o: CrawlOptions, out: Findings): Promise<CrawlSummary> {
  const t0 = Date.now();
  const maxPages = o.maxPages ?? 30, maxClicks = o.maxClicksPerPage ?? 30, budget = o.budgetMs ?? 180_000;
  const sum: CrawlSummary = { ran: true, viewports: [], pages: [], clicks: 0, linksChecked: 0, deadLinks: 0, deadButtons: 0, jsErrors: 0, limited: [], durationMs: 0 };
  const origin = new URL(o.base).origin;
  const rel = (u: string) => { try { const x = new URL(u); return (x.pathname.replace(/^\//, "") || "index.html") + x.search + x.hash; } catch { return u; } };
  const linkStatus = new Map<string, number>();
  const pagesSeen = new Set<string>();
  const stop = () => { if (o.signal?.aborted) throw new CrawlStopped("The crawl was stopped."); };
  const overTime = () => Date.now() - t0 > budget;
  const add = (f: Finding) => out.add(f);
  let timeUp = false;

  for (const vp of o.viewports) {
    stop();
    if (timeUp) break;
    const label = viewportLabel(vp);
    sum.viewports.push(label);
    const p = await open();
    try {
      await p.emulate(vp);
      const queue: string[] = o.seeds.map((s) => `${origin}/${s === "index.html" ? "" : s}`);
      const queued = new Set(queue.map((u) => u.replace(/\/$/, "/index.html")));
      let opened = 0;
      while (queue.length) {
        stop();
        if (overTime()) { timeUp = true; sum.limited.push(`the time limit (${Math.round(budget / 1000)} s) ended the crawl at ${label}`); break; }
        const url = queue.shift()!;
        if (opened >= maxPages) { sum.limited.push(`${queue.length + 1} page(s) at ${label} not crawled (limit ${maxPages})`); break; }
        opened++;
        const [doc, hash = ""] = url.split("#");
        const nav = await p.navigate(doc!);
        if (nav.error && !nav.status) { add({ id: "crawl-page-failed", severity: "major", category: "functional", page: rel(url), viewport: label, message: `The crawl could not open the page: ${nav.error.slice(0, 160)}`, fix: "Make the page load." }); continue; }
        if (hash) { await p.evaluate(`(location.hash = ${JSON.stringify("#" + hash)}, true)`).catch(() => {}); await sleep(250); }
        const page = rel(url);
        if (!pagesSeen.has(page)) { pagesSeen.add(page); sum.pages.push(page); }
        let found: Collected;
        try { found = await p.evaluate<Collected>(COLLECT); } catch (e) { add({ id: "crawl-page-failed", severity: "minor", category: "tooling", page, viewport: label, message: `The crawl could not read the page: ${(e as Error).message.slice(0, 120)}`, fix: "Run the check again." }); continue; }
        // Links: every same-origin address once (status), and pages to visit.
        for (const l of found.links) {
          const key = l.url;
          if (l.route) { if (!queued.has(key)) { queued.add(key); queue.push(key); } continue; }
          if (!linkStatus.has(key)) {
            stop();
            // No answer at all is not "no page" (that is a 404): a busy computer loses a request now and then, so it is asked again (E-2048).
            const ask = () => p.evaluate<number>(`fetch(${JSON.stringify(key)}, { cache: "no-store", credentials: "omit" }).then((r) => r.status).catch(() => 0)`, 15_000).catch(() => 0);
            let status = await ask();
            for (const pause of [250, 1_000]) { if (status) break; await sleep(pause); stop(); status = await ask(); }
            linkStatus.set(key, status);
            sum.linksChecked++;
            if (status >= 400 || status === 0) { sum.deadLinks++; add({ id: "dead-link", severity: "major", category: "functional", page, message: `The link "${l.text || rel(key)}" goes to ${rel(key)}, which answers ${status ? `HTTP ${status}` : "nothing"} on the preview.`, where: rel(key), fix: "Point the link at a page that exists, or add the page." }); }
          }
          const status = linkStatus.get(key)!;
          if (!l.file && status > 0 && status < 400) { const k = key.replace(/\/$/, "/index.html"); if (!queued.has(k)) { queued.add(k); queue.push(key); } }
        }
        // Clicks.
        const list = found.candidates;
        if (list.length > maxClicks) sum.limited.push(`${list.length - maxClicks} control(s) on ${page} at ${label} not clicked (limit ${maxClicks})`);
        let needsReload = false;
        for (const c of list.slice(0, maxClicks)) {
          stop();
          if (overTime()) { timeUp = true; sum.limited.push(`the time limit (${Math.round(budget / 1000)} s) ended the crawl at ${label}`); break; }
          if (needsReload) {
            const again = await p.navigate(doc!);
            if (again.error && !again.status) break;
            if (hash) { await p.evaluate(`(location.hash = ${JSON.stringify("#" + hash)}, true)`).catch(() => {}); await sleep(250); }
            await p.evaluate(COLLECT).catch(() => undefined);
            needsReload = false;
          }
          const prep = await p.evaluate<{ x: number; y: number; covered: boolean } | null>(PREPARE(c.i)).catch(() => null);
          if (!prep) continue; // hidden or gone after an earlier click
          if (prep.covered) continue; // something lies on top: the layout checks and flows speak to that
          const errorsBefore = p.capture.errors.length, boxesBefore = p.boxes.length;
          sum.clicks++;
          await click(p, prep.x, prep.y);
          await sleep(220);
          let seen: { navigated: boolean; title: boolean; scrolled: boolean; mutations: number; aria: boolean; dialogs: boolean; focus: boolean } | null = null;
          try { seen = await p.evaluate(OBSERVE, 5000); } catch { seen = null; }
          const name = c.name || c.sel;
          const newErrors = p.capture.errors.slice(errorsBefore);
          if (newErrors.length) {
            sum.jsErrors++;
            add({ id: "crawl-js-error", severity: "major", category: "functional", page, viewport: label, message: `Clicking "${name}" throws: ${newErrors[0]!.slice(0, 180)}`, where: c.sel, fix: "Open the page, click it with the console open and fix the error." });
          }
          if (!seen) { needsReload = true; await sleep(300); continue; } // the document changed: a navigation
          if (seen.navigated) {
            const now = await p.evaluate<string>("location.href").catch(() => "");
            if (now.split("#")[0] !== doc) needsReload = true;
            else if (now !== url && /#\//.test(now)) { const k = now; if (!queued.has(k)) { queued.add(k); queue.push(k); } needsReload = true; }
            continue;
          }
          const changed = seen.mutations > 0 || seen.scrolled || seen.focus || seen.aria || seen.dialogs || seen.title || p.boxes.length > boxesBefore;
          if (changed || c.kind === "link") continue;
          // A button wired by the platform itself (a popover or command invoker) needs no click handler.
          const native = await p.evaluate<boolean>(`(() => { const e = document.querySelector('[data-impex-crawl="${c.i}"]'); return Boolean(e && (e.hasAttribute('popovertarget') || e.hasAttribute('commandfor') || e.hasAttribute('form'))); })()`).catch(() => false);
          if (native) continue;
          const ls = await listenersOf(p, c.i);
          if (ls && ls.own === 0 && ls.delegated === 0) {
            sum.deadButtons++;
            add({ id: "dead-button", severity: "major", category: "functional", page, viewport: label, message: `The ${c.kind === "summary" ? "summary" : "button"} "${name}" does nothing when clicked: no navigation, no change on the page, no focus move, no dialog, and no click handler.`, where: c.sel, fix: "Wire it up (addEventListener in assets/main.js, or App.on), make it a link to where it should go, or remove it." });
          } else if (ls && ls.own === 0) {
            add({ id: "button-no-response", severity: "minor", category: "functional", page, viewport: label, message: `Clicking "${name}" changed nothing visible; it has no click handler of its own, only one further up the page (delegation), which may not cover it.`, where: c.sel, fix: "Check that the page's script handles this control; if it should do something, make it show a result (a change, a message)." });
          }
        }
        if (timeUp) break;
      }
    } finally { await p.closeAndWait().catch(() => {}); }
  }
  sum.durationMs = Date.now() - t0;
  return sum;
}
