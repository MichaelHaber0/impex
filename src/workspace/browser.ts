// A private headless browser per workspace (ADR-0093): its own Chrome profile inside the workspace folder (never
// Michael's profile, never another tenant's, never readable by the sandboxed code), started on first use, closed when
// idle, at most N alive. All its traffic goes through the egress proxy (no local, private or metadata addresses).
// Pages are read as a compact snapshot of visible text and controls with refs; the refs live in an isolated JavaScript
// world the page cannot touch, clicks are real mouse events at the element's centre after checking nothing covers it.
// A human-only guard refuses typing into password, one-time-code and card fields and touching robot checks.
// A workspace's browser has one page, so its calls go one after the other (`alone`); one that a killed IMPEX left running is
// closed before a new one starts (`endLeftover`).
// Where IMPEX has no Chrome (its server), the browser runs on IMPEX's own computer (`far`, ADR-0469). All the rest is the same: its line comes
// out on a port of this machine. That computer has a wall of its own in place of the proxy, and files go to and from it.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fencedPlan } from "../shell/fence.ts";
import { childEnv } from "../tools/builtin/pc.ts";
import { Cdp, findChrome } from "../browser/internal.ts";
import { startEgressProxy, type EgressPolicy, type EgressProxy } from "./egress.ts";
import { RunLimiter } from "./sandbox.ts";
import { freeName, type FarProcess, type OwnComputer } from "../computer/own.ts";
import type { Workspace } from "./store.ts";

export interface BrowserOptions {
  chrome?: string;
  maxLive?: number;
  idleMs?: number;
  policy?: EgressPolicy;
  upstreamProxy?: string;
  headless?: boolean;
  /** IMPEX's own computer, for when there is no Chrome here. */
  far?: OwnComputer;
}

interface Live {
  ws: Workspace;
  proc: ChildProcess | FarProcess;
  /** It runs on IMPEX's own computer; files for it and from it lie in this folder there. */
  far?: { computer: OwnComputer; files: string };
  port: number;
  page: Cdp;
  pageId: string;
  browser: Cdp;
  world?: number;
  /** The address of the newest snapshot. */
  at?: string;
  /** What the page calls its controls, by ref, and what has the focus: from the newest snapshot, or from the page's answer right before a press. */
  controls: Map<string, Named>;
  focus?: Named | undefined;
  /** What the page on show has asked for and not got yet: when it asked, by request. The page itself (`main`), its scripts and its data; not pictures. */
  asked: Map<string, { at: number; main: boolean }>;
  /** How the page on show was asked for: GET, or POST with a form (E-2000). Not known after a step back, and in a tab that a page opened. */
  how?: string | undefined;
  lastUsed: number;
  downloads: Map<string, { name: string; bytes: number; done: boolean; failed?: boolean }>;
  /** Message boxes the page opened since the last answer, and what was answered (E-1411). */
  boxes: string[];
}

/** What a press on a control does, as far as its names say: all of them count, since what it shows and what it is called can differ (E-1997). */
export interface Named {
  /** All its names in one line. "": it has none, or lies in a frame, which cannot be read. */
  own: string;
  /** A field: the buttons that Enter presses there. */
  enter?: string[];
  /** ... and what stands in it is what IMPEX typed, nothing of the page's. */
  his?: boolean;
  /** A list, or a group of radio buttons: the words of each choice, and the value behind them. */
  options?: Array<[words: string, value: string]>;
}
/** `controls`: by ref, from the page itself and not from `text`, where the page can write what it likes (E-1759). `cut`: the page goes on. */
export interface Snapshot { url: string; title: string; text: string; refs: number; controls: Record<string, Named>; focus?: Named | null; cut?: boolean }
/** Called right before a press with what the page says today; throws when that is not what was judged. */
export type Sure = (now: Named | undefined) => void;

/** The choice of a list that is meant: by its words or its value, else the first whose words hold it. */
export const optionOf = (options: NonNullable<Named["options"]>, want: string): [words: string, value: string] | undefined => {
  const w = want.trim().toLowerCase();
  return w ? options.find(([words, value]) => words.toLowerCase() === w || value.toLowerCase() === w) ?? options.find(([words]) => words.toLowerCase().includes(w)) : undefined;
};

const HUMAN_ONLY_FIELD = /pass(word|code|phrase)|\bpin\b|one[- ]?time|otp|2fa|two[- ]factor|verification code|security code|auth(entication)? code|card ?number|\bcvv\b|\bcvc\b|\bcc-?(number|csc|exp)\b|social security|\bssn\b/i;
const ROBOT_CHECK = /recaptcha|hcaptcha|turnstile|captcha|arkose|funcaptcha|i'?m not a robot|verify you are human|are you a robot/i;

// Runs in the isolated world, once for each address. A page may hold back what stands further down until somebody scrolls to it (E-1950: of one
// product page 39% was read, and "it does not say so" was wrong). So it is scrolled through as a person would do it and put back where it stood;
// what came out is remembered, as many pages hide it again on the way up. What nobody can bring out by scrolling stays unread.
const REVEAL_JS = String.raw`(async () => {
  const here = location.href.split('#')[0];
  if (globalThis.__impexWalked === here || !document.body) return false;
  globalThis.__impexWalked = here;
  const shown = globalThis.__impexShown = globalThis.__impexShown || new WeakSet();
  const faint = (el) => { const s = getComputedStyle(el); return Number(s.opacity) <= 0.05 || s.visibility !== 'visible'; };
  const faded = new Set([...document.body.querySelectorAll('*')].filter(faint));
  const held = () => { // characters below the first screen that are not on show yet
    let count = 0;
    for (const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); w.nextNode();) {
      const p = w.currentNode.parentElement, size = w.currentNode.textContent.trim().length;
      if (!size || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) continue;
      let by = p; while (by && !(faded.has(by) && !shown.has(by))) by = by.parentElement;
      const r = by && p.getBoundingClientRect();
      if (r && r.width >= 1 && r.height >= 1 && r.top + scrollY > innerHeight) count += size;
    }
    return count;
  };
  let left = held();
  if (left < 200) return false;
  const nap = (ms) => new Promise((go) => setTimeout(go, ms)), to = (top) => scrollTo({ top, behavior: 'instant' });
  const look = () => { for (const el of faded) if (!shown.has(el) && !faint(el)) shown.add(el); };
  const from = scrollY, end = document.documentElement.scrollHeight, step = Math.max(innerHeight * 0.8, end / 50);
  for (let y = step; y < end; y += step) { to(y); await nap(60); look(); }
  for (let t = 0, still = 0; t < 20 && still < 5; t++) { await nap(100); look(); const now = held(); still = now < left ? 0 : still + 1; left = now; }
  to(from); await nap(100);
  return true;
})()`;

// Runs in the isolated world. Keeps refs -> elements in a Map the page cannot reach. A line of the page is a line of the text: the links
// and bold words of a sentence stand in it, and its links follow with their refs (E-1758: "Square has . Our software is , ...").
const SNAPSHOT_JS = String.raw`(() => {
  // Read through the browser's own ways in: a form with a field called "children" (a hotel's) has that field in this place (E-1997).
  const get = (proto, key) => { const g = Object.getOwnPropertyDescriptor(proto, key).get; return (el) => g.call(el); }, via = (proto, key) => (el, ...a) => proto[key].apply(el, a);
  const tagOf = get(Element.prototype, 'tagName'), nodes = get(Node.prototype, 'childNodes'), parts = get(Element.prototype, 'children'), above = get(Node.prototype, 'parentElement'), inText = get(HTMLElement.prototype, 'innerText');
  const attr = via(Element.prototype, 'getAttribute'), is = via(Element.prototype, 'matches'), box = via(Element.prototype, 'getBoundingClientRect'), within = via(Element.prototype, 'querySelectorAll'), all = via(Document.prototype, 'querySelectorAll');
  const body = () => get(Document.prototype, 'body')(document), closest = via(Element.prototype, 'closest'), allText = get(Node.prototype, 'textContent');
  const before = globalThis.__impex, refs = new Map(); globalThis.__impex = refs; refs.last = before && before.last;
  const lines = []; let n = 0, size = 0, long = 600, controls = {}; const MAX = 14000;
  const push = (s) => { if (size < MAX) { lines.push(s); size += s.length + 1; } };
  const say = (s) => push(s.replace(/\[(e\d+)\]/g, '($1)')); // only a control has a ref, whatever the page's own words look like
  const came = (el) => !!globalThis.__impexShown && globalThis.__impexShown.has(el); // was on show when the page was scrolled through
  const seen = (el) => getComputedStyle(el).visibility === 'visible' || came(el);
  // What came out on the way and hides again, or stands in a closed <details>, has no innerText, although its sentences are read.
  const text = (el) => (el instanceof HTMLElement && inText(el)) || (came(el) || closest(el, 'details:not([open])') ? allText(el) : '') || '';
  // On show. A wrapper that has no box of its own (display: contents, or all in it floats or is fixed, like a cookie bar) or is itself
  // not to be seen hides nothing unless it clips: what stands in it decides (E-1793: whole pages were "no text").
  const visible = (el) => {
    const s = getComputedStyle(el), r = box(el), wide = r.width >= 1, high = r.height >= 1;
    if (s.display === 'none' || s.contentVisibility === 'hidden' || (Number(s.opacity) <= 0.05 && !came(el))) return false;
    if (wide && high && seen(el)) return true;
    return nodes(el).length > 0 && !interactive(el) && !/^(?:IFRAME|TABLE|H[1-6])$/.test(tagOf(el)) && (wide || s.overflowX === 'visible') && (high || s.overflowY === 'visible');
  };
  const cut = (s, max) => { const t = (s || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max) + '…' : t; };
  const clean = (s) => cut(s, 160);
  const spoken = (s) => /[\p{L}\p{N}]/u.test(s), letters = (s) => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const interactive = (el) => is(el, 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[contenteditable=""],[contenteditable=true]');
  const field = (el) => is(el, 'input:not([type=button],[type=submit],[type=reset],[type=image]),select,textarea,[contenteditable=""],[contenteditable=true]');
  // Every name of a control, the one a screen reader says first. A long one is a card to press: behind its first words only those that destroy count.
  const names = (el) => {
    const tag = tagOf(el), whole = /^(?:INPUT|TEXTAREA|SELECT)$/.test(tag) ? '' : text(el).replace(/\s+/g, ' ').trim();
    const told = (attr(el, 'aria-labelledby') || '').split(/\s+/).map((id) => { const x = id && Document.prototype.getElementById.call(document, id); return x ? x.textContent : ''; });
    const push = tag === 'INPUT' && /^(?:button|submit|reset)$/.test(el.type) ? el.value || { submit: 'Submit', reset: 'Reset' }[el.type] : '';
    const inside = [...within(el, '[aria-label],[alt],[title],title')].slice(0, 40).flatMap((x) => [attr(x, 'aria-label'), attr(x, 'alt'), attr(x, 'title'), tagOf(x) === 'title' ? x.textContent : '']);
    const found = [attr(el, 'aria-label'), ...told, ...(el.labels instanceof NodeList ? [...el.labels].map(text) : []), push, attr(el, 'placeholder'), whole, attr(el, 'title'), attr(el, 'alt'), ...inside, ...(whole.slice(200).match(/\b(?:delete|remove|erase|wipe|deactivate)\b/gi) || [])];
    const plain = (list, most) => [...new Set(list.map((s) => cut((s || '').replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, ''), most)).filter(Boolean))]; // "Dele\u00adte" shows as Delete
    const list = plain(found, 200);
    return list.length ? list : plain([attr(el, 'name'), attr(el, 'id')], 160);
  };
  const joined = (el) => names(el).join(' · ');
  // What Enter in this field presses: the button that sends its form. Without one a script may listen for the key, for the buttons beside it.
  const forms = new Map(), boxes = new Map(), once = (map, key, find) => { if (!map.has(key)) map.set(key, find()); return map.get(key); };
  const sends = (el) => {
    const form = 'form' in el ? el.form : closest(el, 'form');
    const own = !form ? [] : once(forms, form, () => {
      const buttons = [...get(HTMLFormElement.prototype, 'elements')(form), ...[...all(document, 'input[type=image]')].filter((b) => b.form === form)].filter((b) => /^(?:BUTTON|INPUT)$/.test(tagOf(b)) && /^(?:submit|image)$/.test(b.type)).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
      return [...new Set([buttons[0], buttons.find((b) => !b.disabled)])].filter(Boolean).map(joined);
    });
    if (own.length) return own;
    for (let at = above(el), end = body(); at && at !== end; at = above(at)) {
      const beside = once(boxes, at, () => [...within(at, 'button,input[type=submit],input[type=image],input[type=button],[role=button]')].filter(visible).map(joined));
      if (beside.length) return beside;
    }
    return [];
  };
  const focus = () => {
    let el = get(Document.prototype, 'activeElement')(document);
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el && el !== body() && el !== document.documentElement ? el : undefined;
  };
  const held = (el) => letters(/^(?:INPUT|TEXTAREA)$/.test(tagOf(el)) ? el.value : text(el));
  const named = (el, group) => {
    const tag = tagOf(el), radio = group && tag === 'INPUT' && el.type === 'radio';
    const choices = tag === 'SELECT' ? [...el.options].slice(0, 5000).map((o) => [o.text.trim(), o.value]) : radio ? [...all(document, 'input[type=radio]')].filter((r) => r.name === el.name && r.form === el.form).slice(0, 200).map((r) => [joined(r), r.value]) : undefined;
    return { own: /^(?:IFRAME|FRAME|OBJECT|EMBED)$/.test(tag) ? '' : joined(el), ...(field(el) ? { enter: sends(el) } : {}), ...(refs.last && refs.last.el === el && refs.last.text === held(el) ? { his: true } : {}), ...(choices ? { options: choices } : {}) };
  };
  // Asked again right before a press: a script may have changed the page since. Without a ref: what has the focus.
  refs.who = (id) => { forms.clear(); boxes.clear(); const el = id ? refs.get(id) : focus(); return el && el.isConnected ? named(el, true) : null; };
  refs.typed = (words) => { const el = focus(); refs.last = el && letters(words) ? { el, text: letters(words) } : undefined; };
  const ref = (el, kind, title) => {
    const id = 'e' + (++n), its = named(el), name = title === undefined ? clean(names(el)[0]) : title, shows = title === undefined && !field(el) ? clean(text(el)) : '';
    refs.set(id, el); controls[id] = its;
    return '[' + id + '] ' + kind + ' ' + JSON.stringify(name) + (spoken(shows) && !name.toLowerCase().includes(shows.toLowerCase()) ? ' (shows ' + JSON.stringify(shows) + ')' : '');
  };
  const nothing = (el) => /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(tagOf(el));
  const INLINE = /^(?:A|ABBR|B|BDI|BDO|BR|CITE|CODE|DATA|DEL|DFN|EM|FONT|I|IMG|INS|KBD|MARK|PICTURE|Q|S|SAMP|SMALL|SPAN|STRIKE|STRONG|SUB|SUP|TIME|TT|U|VAR|WBR)$/;
  const inline = (el) => nothing(el) || tagOf(el) === 'svg' || (INLINE.test(tagOf(el)) && /^(?:inline|contents)/.test(getComputedStyle(el).display) && [...parts(el)].every(inline));
  const control = (el) => {
    const tag = el.tagName, t = tag === 'INPUT' && el.hasAttribute('type') ? el.type : '';
    if (tag === 'A') push(ref(el, 'link') + ' -> ' + cut(el.getAttribute('href'), 300));
    else if (tag === 'INPUT' && (t === 'checkbox' || t === 'radio')) push(ref(el, t) + (el.checked ? ' (checked)' : ''));
    else if (tag === 'INPUT' || tag === 'TEXTAREA') push(ref(el, tag === 'TEXTAREA' ? 'textarea' : 'input' + (t ? '[' + t + ']' : '')) + (t === 'password' ? (el.value ? ' (filled)' : '') : el.value && field(el) ? ' value=' + JSON.stringify(String(el.value).slice(0, 120)) : ''));
    else if (tag === 'SELECT') push(ref(el, 'select') + ' options=' + JSON.stringify([...el.options].slice(0, 30).map((o) => (o.selected ? '*' : '') + clean(o.text))));
    else push(ref(el, 'button'));
  };
  const controlsIn = (el) => { if (interactive(el)) control(el); else for (const c of parts(el)) if (!nothing(c) && visible(c)) controlsIn(c); };
  const words = (el) => tagOf(el) !== 'svg' && !interactive(el) && [...nodes(el)].some((c) => (c.nodeType === 3 ? spoken(c.textContent) : c.nodeType === 1 && !nothing(c) && words(c)));
  const one = (el) => {
    if (tagOf(el) === 'IFRAME') push(ref(el, 'frame', clean(el.title || el.getAttribute('src') || '')) + (/^https?:/.test(el.src) ? ' -> ' + cut(el.src, 300) : ''));
    else if (interactive(el)) control(el);
    else if (/^H[1-6]$/.test(tagOf(el))) { say('#'.repeat(Number(tagOf(el)[1])) + ' ' + clean(text(el))); controlsIn(el); }
    else if (tagOf(el) === 'TABLE') table(el);
    else walk(el);
  };
  // Data: one line of rows, then the controls in them, as after a sentence (E-1794). A table that lays out the page is read as the page.
  const table = (el) => {
    const rows = [...el.rows], shown = rows.slice(0, 30), before = n;
    if (el.querySelector('table') || rows.some((r) => [...r.cells].some((c) => text(c).length > 1000))) return walk(el);
    say('table: ' + shown.map((r) => [...r.cells].map((c) => clean(text(c))).join(' | ')).join(' / ') + (rows.length > shown.length ? ' / … ' + (rows.length - shown.length) + ' more rows: web_read with what=tables gives them' : ''));
    for (const r of shown) { if (n - before >= 40) { push('… more controls in this table: web_read with what=links gives its links'); break; } controlsIn(r); }
  };
  const walk = (node) => {
    let line = '', parts = [], said = false; const own = seen(node); // what stands in one line of the page so far
    const end = () => {
      if (line.trim() && (said || !parts.length)) { say(cut(line, long)); parts.forEach(controlsIn); } else parts.forEach(one);
      line = ''; parts = []; said = false;
    };
    for (const c of nodes(node)) {
      if (size >= MAX) return;
      if (c.nodeType === 3) { if (own) { line += c.textContent; said = said || spoken(c.textContent); } continue; }
      if (c.nodeType !== 1 || nothing(c)) continue;
      if (tagOf(c) === 'BR') { line += ' '; continue; }
      if (!visible(c)) continue;
      if (!inline(c)) { end(); one(c); continue; }
      const shown = text(c);
      line += getComputedStyle(c).display === 'inline' ? shown : ' ' + shown + ' '; // a badge or a button-like word stands apart
      parts.push(c); said = said || words(c);
    }
    end();
  };
  const read = (max) => { long = max; lines.length = n = size = 0; controls = {}; refs.clear(); walk(body() || document.documentElement); };
  read(600);
  if (size >= MAX) read(160); // a long page: more of its lines, and its controls, in place of whole paragraphs
  return { url: location.href, title: get(Document.prototype, 'title')(document), text: lines.join('\n'), refs: n, controls, focus: refs.who(''), ...(size >= MAX ? { cut: true } : {}) };
})()`;

/**
 * Runs `js` with the whole page laid out. Where a page tells the browser to lay out only what is near the screen ("content-visibility: auto"),
 * the rest has no text for `innerText`: headings came empty, links without a name (E-1951). Set back in the same turn, so nothing is drawn.
 */
const laidOut = (js: string): string => `(() => {
  const far = [...Document.prototype.querySelectorAll.call(document, '*')].filter((el) => el.style && getComputedStyle(el).contentVisibility === 'auto')
    .map((el) => [el, el.style.getPropertyValue('content-visibility'), el.style.getPropertyPriority('content-visibility')]);
  for (const [el] of far) el.style.setProperty('content-visibility', 'visible', 'important');
  try { return ${js}; } finally { for (const [el, was, how] of far) el.style.setProperty('content-visibility', was, how); }
})()`;

/** Is it loaded, and how much text does it show; a picture or a file has none to wait for. */
const STANDS_JS = "({ state: document.readyState, size: document.body && /html/.test(document.contentType) ? document.body.innerText.trim().length : 1 })";

export class BrowserError extends Error {}

/** Chrome writes the port it listens on and its own address there into the profile. */
const PORT_FILE = "DevToolsActivePort";
/** Beside the profile: the page opened last, for when the browser was closed in between. */
const LAST_PAGE = "browser.json";
const missing = (file: string) => !fs.lstatSync(file, { throwIfNoEntry: false });

export class WorkspaceBrowsers {
  private live = new Map<string, Live>();
  private proxy?: Promise<EgressProxy>;
  private readonly o: Required<Pick<BrowserOptions, "maxLive" | "idleMs">> & BrowserOptions;
  private timer?: NodeJS.Timeout;
  private readonly turns: RunLimiter;
  private readonly busy = new Set<string>();

  constructor(o: BrowserOptions = {}) {
    const headlessServer = process.platform === "linux" && !process.env.DISPLAY;
    this.o = { maxLive: headlessServer ? 1 : 2, idleMs: 5 * 60_000, ...o };
    this.turns = new RunLimiter({ global: this.o.maxLive, perTenant: 1, waitMs: 5 * 60_000, what: "browser" });
  }

  /**
   * One piece of work (open a page and read it, click and read what came) in a workspace's browser, after those before it. The read-only
   * calls of a turn run side by side: three pages opened at once on its one page broke off each other's loading, and the first calls
   * started two browsers (E-1574). A browser at work is never closed to make room for another workspace's.
   */
  async alone<T>(ws: Workspace, f: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const done = await this.turns.acquire(ws.dir, signal).catch((e: Error) => { throw new BrowserError(e.message); });
    this.busy.add(ws.dir);
    try { return await f(); } finally { this.busy.delete(ws.dir); done(); }
  }

  private far(): OwnComputer | undefined { return !(this.o.chrome ?? findChrome()) && this.o.far?.on() ? this.o.far : undefined; }

  status(): { state: "available" | "unavailable"; reason: string } {
    const chrome = this.o.chrome ?? findChrome();
    if (this.far()) return { state: "available", reason: `Chromium on IMPEX's own computer in the cloud, at most ${this.o.maxLive} at once.` };
    return chrome
      ? { state: "available", reason: `Headless Chrome per workspace (${path.basename(chrome)}), at most ${this.o.maxLive} at once, behind a proxy that blocks local and private addresses.` }
      : { state: "unavailable", reason: "No Chrome, Edge or Chromium was found on this computer (IMPEX_BROWSER_PATH can point at one)." };
  }

  liveCount(): number { return this.live.size; }
  refused(): EgressProxy["refused"] { return []; }

  private egress(): Promise<EgressProxy> {
    this.proxy ??= startEgressProxy(this.o.policy ?? {}, { ...(this.o.upstreamProxy ? { upstream: this.o.upstreamProxy } : {}) });
    return this.proxy;
  }

  async blocked(): Promise<EgressProxy["refused"]> { return this.proxy ? (await this.proxy).refused : []; }

  /** The workspace's browser, started if needed. */
  async open(ws: Workspace): Promise<Live> {
    const have = this.live.get(ws.dir);
    if (have && !have.page.closed && have.proc.exitCode === null) { have.lastUsed = Date.now(); return have; }
    if (have) await this.close(ws);
    while (this.live.size >= this.o.maxLive) {
      const all = [...this.live.values()].sort((a, b) => a.lastUsed - b.lastUsed);
      await this.close((all.find((l) => !this.busy.has(l.ws.dir)) ?? all[0]!).ws);
    }
    const far = this.far();
    if (far) {
      const { port, proc, files } = await far.browser(ws.id).catch((e: Error) => { throw new BrowserError(e.message); });
      try { return await this.connect(ws, proc, port, { computer: far, files }); } catch (e) { proc.kill(); throw e; }
    }
    const chrome = this.o.chrome ?? findChrome();
    if (!chrome) throw new BrowserError(this.status().reason);
    const proxy = await this.egress();
    const profile = path.join(ws.dir, "browser-profile");
    fs.mkdirSync(profile, { recursive: true });
    await this.endLeftover(ws.dir);
    const args = [
      this.o.headless === false ? "--window-position=-2400,-2400" : "--headless=new",
      "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`,
      `--proxy-server=${proxy.url}`, "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking",
      "--disable-component-update", "--disable-default-apps", "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,IsolateOrigins,site-per-process",
      "--renderer-process-limit=2", "--js-flags=--max-old-space-size=256", "--window-size=1280,900", "--mute-audio", "--password-store=basic",
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] : []),
      "about:blank",
    ];
    const plan = fencedPlan(chrome, args, { write: [profile] });
    const proc = spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true, detached: false, env: childEnv() }); // no IMPEX keys in Chrome
    proc.on("error", () => {});
    try { return await this.connect(ws, proc, await this.portOf(proc, profile)); } catch (e) { try { proc.kill("SIGKILL"); } catch { /* it ended */ } throw e; } // never one that nobody closes
  }

  private portOf(proc: ChildProcess, profile: string): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const until = Date.now() + 20_000;
      const tick = () => {
        try {
          const first = fs.readFileSync(path.join(profile, PORT_FILE), "utf8").split(/\r?\n/)[0];
          if (first && Number(first) > 0) return resolve(Number(first));
        } catch { /* not yet */ }
        if (proc.exitCode !== null) return reject(new BrowserError("The browser exited while starting."));
        if (Date.now() > until) return reject(new BrowserError("The browser did not start within 20 seconds."));
        setTimeout(tick, 100);
      };
      tick();
    });
  }

  private async connect(ws: Workspace, proc: Live["proc"], port: number, far?: Live["far"]): Promise<Live> {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() as { webSocketDebuggerUrl: string };
    const browser = await Cdp.open(version.webSocketDebuggerUrl);
    const downloads = new Map<string, { name: string; bytes: number; done: boolean; failed?: boolean }>();
    const dlDir = path.join(ws.filesDir, "downloads");
    fs.mkdirSync(dlDir, { recursive: true });
    await browser.send("Browser.setDownloadBehavior", far ? { behavior: "allowAndName", downloadPath: far.files, eventsEnabled: true } : { behavior: "allow", downloadPath: dlDir, eventsEnabled: true });
    const page = await this.firstPage(port);
    const live: Live = { ws, proc, ...(far ? { far } : {}), port, page: page.cdp, pageId: page.id, browser, controls: new Map(), asked: new Map(), lastUsed: Date.now(), downloads, boxes: [] };
    this.listenDownloads(live);
    await this.watchBoxes(live);
    await this.prepare(live);
    this.live.set(ws.dir, live);
    this.timer ??= setInterval(() => void this.closeIdle(), 30_000);
    this.timer.unref();
    return live;
  }

  /**
   * A killed IMPEX leaves its browsers running, and Chrome starts no second one on a profile in use: until the computer was restarted, no
   * page opened in that workspace any more (E-1575). One nobody is connected to is closed; one another IMPEX works with is left alone.
   * A lock that stays belongs to a browser that was cut off itself (with its container or under an earlier computer name): it goes too.
   */
  private async endLeftover(dir: string): Promise<void> {
    const profile = path.join(dir, "browser-profile"), file = path.join(profile, PORT_FILE);
    let port = "", at = "";
    try { [port = "", at = ""] = fs.readFileSync(file, "utf8").split(/\r?\n/); } catch { /* it was never started here */ }
    const left = /^\d+$/.test(port) && at.startsWith("/devtools/browser/") ? await Cdp.open(`ws://127.0.0.1:${port}${at}`, 3000).catch(() => undefined) : undefined;
    if (left) {
      const { targetInfos } = await left.send("Target.getTargets", {}, 3000).catch(() => ({ targetInfos: [] })) as { targetInfos: Array<{ type: string; attached: boolean }> };
      if (targetInfos.some((t) => t.type === "page" && t.attached)) { left.close(); throw new BrowserError("Another IMPEX on this computer is using this workspace's browser. Use another workspace, or try again when it is done."); }
      await left.send("Browser.close", {}, 3000).catch(() => {}); // it may be gone before it answers
      left.close();
      const locks = ["SingletonLock", "lockfile"].map((n) => path.join(profile, n)); // Chrome takes its lock away as it ends (Linux and macOS, Windows)
      for (const until = Date.now() + 5000; Date.now() < until && !locks.every(missing); ) await new Promise((r) => setTimeout(r, 50));
    }
    for (const n of [PORT_FILE, "SingletonLock", "SingletonCookie", "SingletonSocket"]) fs.rmSync(path.join(profile, n), { force: true });
  }

  /** At the start of IMPEX: what a killed one left running is closed at once, not when its workspace is next used (E-1575). */
  async closeLeftovers(root: string): Promise<void> {
    let names: string[] = [];
    try { names = fs.readdirSync(root); } catch { return; }
    for (const dir of names.map((n) => path.join(root, n))) {
      if (this.live.has(dir) || missing(path.join(dir, "browser-profile", PORT_FILE))) continue;
      const done = await this.turns.acquire(dir).catch(() => undefined);
      try { if (done && !this.live.has(dir)) await this.endLeftover(dir); } catch { /* in use, or not ours to delete */ } finally { done?.(); }
    }
  }

  private async firstPage(port: number): Promise<{ id: string; cdp: Cdp }> {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ id: string; type: string; webSocketDebuggerUrl?: string }>;
    const p = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!p) throw new BrowserError("The browser has no page.");
    return { id: p.id, cdp: await Cdp.open(p.webSocketDebuggerUrl!) };
  }

  /**
   * A box a page opens stops it, and every command with it, until somebody answers (E-1411), and one that is open before
   * anybody looks at its tab cannot be answered any more: every tab is watched before its first line runs, also one that a page
   * opens itself. An alert has only its OK button, and leaving a page is what the model just asked for. A question gets No: a
   * Yes could delete or buy something.
   */
  private async watchBoxes(l: Live): Promise<void> {
    const tabs = new Map<string, string>(), quietly = (method: string, params: Record<string, unknown>, session: string) => void l.browser.send(method, params, 15_000, session).catch(() => { /* the tab or its box is gone */ });
    l.browser.on((method, p, session) => {
      if (method === "Target.attachedToTarget") {
        tabs.set(String(p.sessionId), String(p.targetInfo?.targetId));
        quietly("Page.enable", {}, String(p.sessionId));
        quietly("Runtime.runIfWaitingForDebugger", {}, String(p.sessionId));
      }
      if (method === "Target.detachedFromTarget") tabs.delete(String(p.sessionId));
      if (method !== "Page.javascriptDialogOpening" || !session) return;
      const asks = p.type === "confirm" || p.type === "prompt", tab = tabs.get(session) ?? "";
      if (l.boxes.length < 10) l.boxes.push(`${String(p.type)} ${JSON.stringify(String(p.message ?? "").slice(0, 300))}${asks ? " (answered No)" : ""}${tab === l.pageId ? "" : ` in tab ${tab.slice(0, 8)}`}`);
      quietly("Page.handleJavaScriptDialog", { accept: !asks }, session);
    });
    await l.browser.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }, { exclude: true }] });
  }

  private async prepare(l: Live): Promise<void> {
    const asked = l.asked = new Map<string, { at: number; main: boolean }>(); // a tab's own
    l.how = undefined;
    l.page.on((method, p) => {
      if (method === "Network.requestWillBeSent") {
        const main = p.type === "Document" && p.frameId === l.pageId;
        if (main) l.how = p.request?.method;
        if (main || /^(?:Script|Fetch|XHR)$/.test(p.type)) asked.set(p.requestId, { at: Date.now(), main });
      } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") asked.delete(p.requestId);
    });
    await l.page.send("Page.enable");
    await l.page.send("Network.enable");
    await l.page.send("Network.setBypassServiceWorker", { bypass: true });
  }

  private listenDownloads(l: Live): void {
    // Cdp in internal.ts resolves replies only; events are read off the socket here.
    const ws = (l.browser as unknown as { ws: WebSocket }).ws;
    ws.addEventListener("message", (e) => {
      let m: { method?: string; params?: Record<string, unknown> };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.method === "Browser.downloadWillBegin") {
        l.downloads.set(String(m.params!.guid), { name: String(m.params!.suggestedFilename ?? "download"), bytes: 0, done: false });
      } else if (m.method === "Browser.downloadProgress") {
        const d = l.downloads.get(String(m.params!.guid));
        if (!d) return;
        d.bytes = Number(m.params!.receivedBytes ?? 0);
        const room = l.ws.quotas.workspaceBytes - l.ws.usage().bytes;
        if (d.bytes > room && !d.done) {
          d.failed = true; d.done = true;
          void l.browser.send("Browser.cancelDownload", { guid: m.params!.guid }).catch(() => {});
        }
        if (m.params!.state === "completed" && l.far && !d.done) return void this.bring(l, l.far, String(m.params!.guid), d, room);
        if (m.params!.state === "completed") { d.done = true; l.ws.markUntrusted([`downloads/${d.name}`]); }
        if (m.params!.state === "canceled") { d.done = true; d.failed = true; }
      }
    });
  }

  /** What a browser on IMPEX's own computer saved there under its number comes here under its name. */
  private async bring(l: Live, far: NonNullable<Live["far"]>, guid: string, d: { name: string; done: boolean; failed?: boolean }, room: number): Promise<void> {
    try {
      const file = freeName(path.join(l.ws.filesDir, "downloads"), d.name);
      await far.computer.fetchTo(`${far.files}/${guid}`, file, room);
      d.name = path.basename(file);
      l.ws.markUntrusted([`downloads/${d.name}`]);
    } catch { d.failed = true; }
    d.done = true;
  }

  async close(ws: Workspace): Promise<void> {
    const l = this.live.get(ws.dir);
    if (!l) return;
    this.live.delete(ws.dir);
    try { await l.browser.send("Browser.close", {}, 3000); } catch { /* already gone */ }
    l.page.close(); l.browser.close();
    if (l.proc.exitCode === null) {
      await new Promise<void>((r) => { const t = setTimeout(() => { try { l.proc.kill("SIGKILL"); } catch { /* */ } r(); }, 3000); l.proc.once("exit", () => { clearTimeout(t); r(); }); if (l.far) l.proc.kill(); });
    }
    try { fs.rmSync(path.join(ws.dir, "browser-profile", PORT_FILE), { force: true }); } catch { /* the workspace is gone */ }
  }

  async closeIdle(): Promise<void> {
    for (const l of [...this.live.values()]) if (Date.now() - l.lastUsed > this.o.idleMs && !this.busy.has(l.ws.dir)) await this.close(l.ws);
  }

  /** The ones on IMPEX's own computer: he took it away, so nothing goes on over the lines that are still open. */
  async closeFar(): Promise<void> { for (const l of [...this.live.values()]) if (l.far) await this.close(l.ws); }

  async closeAll(): Promise<void> {
    for (const l of [...this.live.values()]) await this.close(l.ws);
    if (this.timer) { clearInterval(this.timer); delete this.timer; }
    if (this.proxy) { const p = await this.proxy; delete this.proxy; await p.close(); }
  }

  // ------------------------------------------------------------------ page operations
  private async evaluate<T>(l: Live, expression: string, world = true): Promise<T> {
    const params: Record<string, unknown> = { expression, returnByValue: true, awaitPromise: true };
    if (world) {
      if (l.world === undefined) throw new BrowserError("Take a snapshot of the page first.");
      params.contextId = l.world;
    }
    const r = await l.page.send("Runtime.evaluate", params);
    if (r.exceptionDetails) {
      const msg = String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "");
      if (/Cannot find context|context.*destroyed/i.test(msg)) throw new BrowserError("The page changed since the last snapshot; take a new one.");
      throw new BrowserError(msg.split("\n")[0]!.slice(0, 300));
    }
    return r.result.value as T;
  }

  /**
   * Waits until the page is there and stands still (E-1793). "Loaded" is not enough: a page may hide itself for a second while it compares two
   * versions of itself, and an application writes its text after that, often with data it has to fetch first. So it is read when it shows
   * something, its text has not changed for half a second, and no script or data is on its way; at most four seconds after it was loaded.
   */
  private async settle(l: Live, ms = 10_000): Promise<void> {
    const until = Date.now() + ms;
    let size = -1, since = 0, loaded = 0;
    while (Date.now() < until && !l.page.closed) {
      await new Promise((r) => setTimeout(r, 100));
      const now = await this.evaluate<{ state: string; size: number }>(l, STANDS_JS, false).catch(() => undefined); // not while it changes to another page
      const at = Date.now(), asked = [...l.asked.values()];
      if (now?.state !== "complete" || asked.some((a) => a.main)) { loaded = 0; continue; }
      loaded ||= at;
      if (now.size !== size || asked.some((a) => at - a.at < 3000)) { size = now.size; since = at; } // one that takes longer is a line kept open
      if (at - loaded >= 4000 || (size !== 0 && at - since >= 500)) return;
    }
  }

  async snapshot(ws: Workspace): Promise<Snapshot> {
    const l = await this.open(ws);
    const world = async () => {
      const tree = await l.page.send("Page.getFrameTree");
      l.world = (await l.page.send("Page.createIsolatedWorld", { frameId: tree.frameTree.frame.id, worldName: "impex", grantUniveralAccess: false })).executionContextId;
    };
    await world();
    // What it asked for on the way down is waited for; one that went to another page meanwhile is read as it is there.
    if (await this.evaluate<boolean>(l, REVEAL_JS).catch(() => true)) { await this.settle(l, 3000); await world(); }
    const snap = await this.evaluate<Snapshot>(l, laidOut(SNAPSHOT_JS));
    l.controls = new Map(Object.entries(snap.controls));
    l.focus = snap.focus ?? undefined;
    l.at = snap.url;
    l.lastUsed = Date.now();
    return snap;
  }

  /** The address on show, as the newest snapshot had it; nothing when the browser was closed since (idle, for another workspace's, with IMPEX). */
  showing(ws: Workspace): string | undefined {
    const l = this.live.get(ws.dir);
    return l && !l.page.closed && l.proc.exitCode === null ? l.at : undefined;
  }

  /** The page opened last by its address, to open again after the browser was closed. None once an action led elsewhere: that is not repeated. */
  lastPage(ws: Workspace): string | undefined {
    try { return (JSON.parse(fs.readFileSync(path.join(ws.dir, LAST_PAGE), "utf8")) as { page?: string }).page; } catch { return undefined; }
  }
  noteLastPage(ws: Workspace, page?: string): void {
    if (page !== this.lastPage(ws)) try { fs.writeFileSync(path.join(ws.dir, LAST_PAGE), JSON.stringify({ page }), { mode: 0o600 }); } catch { /* the workspace is gone */ }
  }

  /** What the page calls a control in the newest snapshot (for the governor's risky-control check); without a ref, what has the focus. */
  named(ws: Workspace, ref?: string): Named | undefined {
    const l = this.live.get(ws.dir);
    return ref === undefined ? l?.focus : l?.controls.get(ref);
  }
  labelOf(ws: Workspace, ref: string): string | undefined { return this.named(ws, ref)?.own; }

  /** Asks the page once more, right before a press: its scripts may call the thing something else by now. What it says is what counts from here on (E-1997). */
  private async today(l: Live, ref: string | undefined, sure?: Sure, key = false): Promise<Named | undefined> {
    const now = await this.evaluate<Named | null>(l, laidOut(`globalThis.__impex.who(${JSON.stringify(key ? "" : ref ?? "")})`)) ?? undefined; // a key goes to what has the focus
    if (key) l.focus = now;
    if (ref && now) l.controls.set(ref, now);
    sure?.(now);
    return now;
  }

  async navigate(ws: Workspace, to: string): Promise<{ ok: boolean; detail: string }> {
    const l = await this.open(ws);
    let url: URL;
    if (to === "back" || to === "forward") {
      const h = await l.page.send("Page.getNavigationHistory");
      const entry = h.entries[h.currentIndex + (to === "back" ? -1 : 1)];
      if (!entry) return { ok: false, detail: `There is no page to go ${to} to.` };
      l.how = undefined;
      await l.page.send("Page.navigateToHistoryEntry", { entryId: entry.id });
      await this.settle(l);
      this.noteLastPage(ws);
      return { ok: true, detail: `Went ${to}.` };
    }
    if (to === "reload") {
      if (l.how !== "GET") return { ok: false, detail: "Not loaded again: this page may be the answer to a form that was sent, and that could send the form a second time. Read it as it is with web_read, or open its address." };
      await l.page.send("Page.reload");
      await this.settle(l);
      return { ok: true, detail: "Reloaded." };
    }
    try { url = new URL(to); } catch { return { ok: false, detail: "Give a full web address starting with https://." }; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, detail: "Only http and https pages open in the workspace browser." };
    if (url.username || url.password) return { ok: false, detail: "Addresses with a user name or password are not opened." };
    const before = (await this.blocked()).length;
    let r = await l.page.send("Page.navigate", { url: url.href }, 30_000);
    // Chrome could not reach IMPEX's own proxy, which runs in this process: nothing went out, so once more is safe (E-2328).
    if (r.errorText === "net::ERR_PROXY_CONNECTION_FAILED") {
      await new Promise((ok) => setTimeout(ok, 500));
      r = await l.page.send("Page.navigate", { url: url.href }, 30_000);
    }
    await this.settle(l);
    const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
    const refused = (await this.blocked()).slice(before).filter((b) => b.host === url.hostname.replace(/^\[|\]$/g, "").toLowerCase() && b.port === port);
    if (refused.length) return { ok: false, detail: `Blocked: ${url.hostname} (${refused[0]!.why}).` };
    const near = l.far && /^(?:localhost|127\.[\d.]+|\[::1\])$/i.test(url.hostname) ? " This browser runs on IMPEX's own computer in the cloud: there, this address is a server started on it with computer_run." : "";
    if (r.errorText) return { ok: false, detail: `The page did not load: ${r.errorText}.${near}` };
    this.noteLastPage(ws, url.href);
    return { ok: true, detail: `Opened ${url.href}.` };
  }

  private async element(l: Live, ref: string): Promise<{ tag: string; type: string; text: string; human: boolean; robot: boolean }> {
    if (!/^e\d+$/.test(ref)) throw new BrowserError("Use a ref from the snapshot, like e12.");
    return await this.evaluate(l, `(() => { const el = globalThis.__impex && globalThis.__impex.get(${JSON.stringify(ref)}); if (!el || !el.isConnected) throw new Error('No element ${ref} on the page now; take a new snapshot.');
      const lab = [el.getAttribute('aria-label'), el.labels && el.labels[0] && el.labels[0].innerText, el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.getAttribute('autocomplete'), el.innerText, el.title].filter(Boolean).join(' ');
      const frame = el.tagName === 'IFRAME' ? (el.src + ' ' + el.title) : '';
      const around = el.closest('[class*=captcha],[id*=captcha],[class*=recaptcha],[class*=turnstile]') ? 'captcha' : '';
      return { tag: el.tagName, type: (el.getAttribute('type') || '').toLowerCase(), text: lab.slice(0, 300), human: el.type === 'password' || /one-time-code|cc-/.test(el.getAttribute('autocomplete') || ''), robot: !!around || ${ROBOT_CHECK}.test(frame + ' ' + lab) };
    })()`);
  }

  private humanOnly(info: { type: string; text: string; human: boolean; robot: boolean }, typing: boolean): string | undefined {
    if (info.robot) return "This is a robot check (CAPTCHA). IMPEX never solves or clicks those: Michael does that step himself.";
    if (typing && (info.human || info.type === "password" || HUMAN_ONLY_FIELD.test(info.text))) return "This field takes a password, a one-time code or card details. IMPEX never types those: Michael enters them himself.";
    return undefined;
  }

  async click(ws: Workspace, ref: string, sure?: Sure): Promise<string> {
    const l = await this.open(ws);
    const info = await this.element(l, ref);
    const stop = this.humanOnly(info, false);
    if (stop) throw new BrowserError(stop);
    const at = await this.evaluate<{ x: number; y: number; covered: boolean }>(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(ref)}); el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, covered: !!hit && hit !== el && !el.contains(hit) && !hit.contains(el) }; })()`);
    if (at.covered) throw new BrowserError("Something on the page covers that control (an overlay or pop-up); take a new snapshot and close it first.");
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await l.page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
      if (type === "mouseMoved") await this.today(l, ref, sure); // the mouse over it can change it too
    }
    await this.settle(l);
    return `Clicked ${ref} (${info.text.slice(0, 60) || info.tag.toLowerCase()}).`;
  }

  async type(ws: Workspace, ref: string, text: string, o: { submit?: boolean; clear?: boolean; sure?: Sure } = {}): Promise<string> {
    const l = await this.open(ws);
    const info = await this.element(l, ref);
    const stop = this.humanOnly(info, true);
    if (stop) throw new BrowserError(stop);
    await this.evaluate(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(ref)}); el.scrollIntoView({ block: 'center' }); el.focus(); if (${o.clear !== false} && 'value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
    await l.page.send("Input.insertText", { text });
    await this.evaluate(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(ref)}); el.dispatchEvent(new Event('change', { bubbles: true })); globalThis.__impex.typed(${JSON.stringify(text)}); return true; })()`);
    if (o.submit) await this.press(ws, "Enter", { ...(o.sure ? { sure: o.sure } : {}) });
    return `Typed ${text.length} characters into ${ref}${o.submit ? " and pressed Enter" : ""}.`;
  }

  async select(ws: Workspace, ref: string, value: string, sure?: Sure): Promise<string> {
    const l = await this.open(ws);
    await this.element(l, ref);
    const options = (await this.today(l, ref, sure))?.options, chosen = options && optionOf(options, value);
    if (!chosen) throw new BrowserError(options ? `No option ${JSON.stringify(value)} in ${ref}. It offers: ${options.slice(0, 40).map(([words]) => words).join(" | ")}` : `${ref} is not a list to choose from.`);
    await this.evaluate(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(ref)}); el.selectedIndex = ${options!.indexOf(chosen)}; for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true })); return true; })()`);
    return `Chose "${chosen[0]}" in ${ref}.`;
  }

  async check(ws: Workspace, ref: string, on: boolean, sure?: Sure): Promise<string> {
    const l = await this.open(ws);
    const info = await this.element(l, ref);
    const stop = this.humanOnly(info, false);
    if (stop) throw new BrowserError(stop);
    const state = await this.evaluate<boolean>(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(ref)}); return !!el.checked; })()`);
    if (state !== on) return this.click(ws, ref, sure);
    return `${ref} is already ${on ? "checked" : "unchecked"}.`;
  }

  /** With a ref the cursor goes there first; else the key goes to what has the focus. */
  async press(ws: Workspace, key: string, o: { ref?: string; sure?: Sure } = {}): Promise<string> {
    const l = await this.open(ws);
    const keys: Record<string, { code: string; vk: number; text?: string }> = { Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 }, ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowUp: { code: "ArrowUp", vk: 38 }, PageDown: { code: "PageDown", vk: 34 }, PageUp: { code: "PageUp", vk: 33 }, Backspace: { code: "Backspace", vk: 8 } };
    const k = keys[key];
    if (!k) throw new BrowserError(`Keys: ${Object.keys(keys).join(", ")}.`);
    if (o.ref) {
      const stop = this.humanOnly(await this.element(l, o.ref), false);
      if (stop) throw new BrowserError(stop);
      await this.evaluate(l, `(() => { const el = globalThis.__impex.get(${JSON.stringify(o.ref)}); el.scrollIntoView({ block: 'center' }); el.focus(); return true; })()`);
    }
    if (o.sure) await this.today(l, o.ref, o.sure, true);
    await l.page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) });
    await l.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.vk });
    await this.settle(l);
    return `Pressed ${key}.`;
  }

  async scroll(ws: Workspace, dy: number): Promise<string> {
    const l = await this.open(ws);
    await this.evaluate(l, `window.scrollBy(0, ${Math.max(-20000, Math.min(20000, Math.round(dy)))})`, false);
    return `Scrolled ${dy > 0 ? "down" : "up"}.`;
  }

  async upload(ws: Workspace, ref: string, rel: string): Promise<string> {
    const l = await this.open(ws);
    const file = ws.resolve(rel);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new BrowserError(`No file ${rel} in this workspace.`);
    if (l.world === undefined) throw new BrowserError("Take a snapshot first.");
    const r = await l.page.send("Runtime.evaluate", { expression: `globalThis.__impex.get(${JSON.stringify(ref)})`, contextId: l.world });
    if (!r.result?.objectId) throw new BrowserError(`No element ${ref}; take a new snapshot.`);
    await l.page.send("DOM.enable");
    await l.page.send("DOM.setFileInputFiles", { files: [l.far ? await l.far.computer.sendFrom(file, `${l.far.files}/${path.basename(file)}`) : file], objectId: r.result.objectId });
    return `Attached ${rel} to ${ref}.`;
  }

  async extract(ws: Workspace, what: "text" | "links" | "tables"): Promise<unknown> {
    const l = await this.open(ws);
    if (l.world === undefined) await this.snapshot(ws);
    if (what === "text") return await this.evaluate<string>(l, laidOut("(document.body ? document.body.innerText : '').slice(0, 40000)"));
    if (what === "links") return await this.evaluate(l, laidOut("[...document.querySelectorAll('a[href]')].slice(0, 500).map((a) => ({ text: (a.innerText || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 160), href: a.href }))"));
    return await this.evaluate(l, laidOut("[...document.querySelectorAll('table')].slice(0, 20).map((t) => [...t.rows].slice(0, 1000).map((r) => [...r.cells].map((c) => c.innerText.replace(/\\s+/g, ' ').trim().slice(0, 500))))"));
  }

  async screenshot(ws: Workspace): Promise<Buffer> {
    const l = await this.open(ws);
    const r = await l.page.send("Page.captureScreenshot", { format: "png" }, 30_000);
    return Buffer.from(r.data as string, "base64");
  }

  async tabs(ws: Workspace, action: "list" | "new" | "switch" | "close", o: { tab?: string; url?: string } = {}): Promise<string> {
    const l = await this.open(ws);
    const list = async () => ((await (await fetch(`http://127.0.0.1:${l.port}/json/list`)).json()) as Array<{ id: string; type: string; url: string; title: string; webSocketDebuggerUrl?: string }>).filter((t) => t.type === "page");
    if (action === "new") {
      const t = await (await fetch(`http://127.0.0.1:${l.port}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
      l.page.close();
      l.page = await Cdp.open(t.webSocketDebuggerUrl);
      l.pageId = t.id; delete l.world;
      await this.prepare(l);
      if (o.url) return (await this.navigate(ws, o.url)).detail;
      return `Opened a new tab (${t.id.slice(0, 8)}).`;
    }
    const tabs = await list();
    if (action === "list") return tabs.map((t) => `${t.id === l.pageId ? "* " : "  "}${t.id.slice(0, 8)} ${t.title.slice(0, 60)} ${t.url.slice(0, 120)}`).join("\n");
    const t = tabs.find((x) => x.id.startsWith(o.tab ?? "~"));
    if (!t) throw new BrowserError("No such tab; list them first.");
    if (action === "close") {
      if (tabs.length === 1) throw new BrowserError("That is the only tab.");
      await fetch(`http://127.0.0.1:${l.port}/json/close/${t.id}`);
      if (t.id === l.pageId) return this.tabs(ws, "switch", { tab: tabs.find((x) => x.id !== t.id)!.id });
      return `Closed ${t.id.slice(0, 8)}.`;
    }
    l.page.close();
    l.page = await Cdp.open(t.webSocketDebuggerUrl!);
    l.pageId = t.id; delete l.world;
    await this.prepare(l);
    await fetch(`http://127.0.0.1:${l.port}/json/activate/${t.id}`);
    return `Switched to ${t.id.slice(0, 8)} (${t.title.slice(0, 60)}).`;
  }

  /** The boxes the page opened since this was asked last: page text, so untrusted. */
  boxes(ws: Workspace): string[] { return this.live.get(ws.dir)?.boxes.splice(0) ?? []; }

  downloads(ws: Workspace): Array<{ name: string; bytes: number; done: boolean; failed?: boolean }> {
    return [...(this.live.get(ws.dir)?.downloads.values() ?? [])];
  }
}
