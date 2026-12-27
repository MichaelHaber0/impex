// A headless Chrome for checking a site (ADR-0246): its own throwaway profile, no saved sign-ins, and a network that ends
// at the preview: a page under test cannot reach the internet, the local network or another program of this computer, and
// what it tries to fetch from elsewhere is recorded as "external", not loaded. Three fences: the page's requests are
// answered here (`Fetch.requestPaused`), names do not resolve, and everything but the preview's port goes to a proxy that
// does not exist (E-1401). Started on demand, closed when the check ends. IMPEX's keys are not in its environment.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cdp, findChrome } from "../browser/internal.ts";
import { browserNeeds, fencedPlan } from "../shell/fence.ts";
import { childEnv } from "../tools/builtin/pc.ts";
import { AUDIT, FOCUS_BASELINE, FOCUS_NOW, PERF_INIT } from "./audit-script.ts";

export interface Viewport { name: string; width: number; height: number; mobile: boolean }
export const DEFAULT_VIEWPORTS: Viewport[] = [
  { name: "mobile", width: 360, height: 740, mobile: true },
  { name: "tablet", width: 768, height: 1024, mobile: false },
  { name: "desktop", width: 1280, height: 800, mobile: false },
  { name: "wide", width: 1920, height: 1080, mobile: false },
];
export const viewportLabel = (v: Viewport): string => `${v.name} ${v.width}`;

export class SiteBrowserError extends Error {}

export interface Capture {
  /** Console errors, uncaught exceptions and browser-reported problems (security policy, mixed content), deduplicated. */
  errors: string[];
  warnings: string[];
  /** Requests that answered 4xx/5xx or failed on this computer. */
  failed: Array<{ url: string; why: string; type: string }>;
  /** Other sites the page tried to reach (not loaded). */
  external: string[];
  /** What this browser itself refused to load, because it is not part of the preview: untested, not an error of the page (E-1401). */
  fenced: Array<{ url: string; type: string }>;
  requests: number;
  bytes: number;
}

export interface FocusStep { /** The element itself, counted in the order it was first reached: two controls that look alike (same class and label) differ. */ id: number; sel: string; name: string; visibleIndicator: boolean; focusVisible: boolean; inView: boolean; tag: string; /** How many more Tab presses may stay on it: the day, month and year of a date field, the buttons of a video (E-1415). */ inner?: number; /** A control the count before the walk did not know. */ extra?: boolean }

export interface Visit {
  url: string;
  status: number;
  loadMs: number;
  capture: Capture;
  /** What the in-page audit measured; undefined when the page did not load. */
  audit?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Largest contentful paint and layout shift under emulated Slow 4G and a 4x slower CPU (mobile loads only). */
  throttled?: { lcp: number; cls: number; loadMs: number; /** The page was still loading when the time was up: `lcp` is that time. */ unfinished?: true } | undefined;
  shot?: Buffer;
  fullShot?: Buffer;
  /** What message boxes said that opened while the page loaded and was read (E-1399). */
  boxes?: string[];
  error?: string;
}

/** A message box the page opened (alert, confirm, prompt), as the browser reported it, and what was typed into it. */
export interface Box { kind: "alert" | "confirm" | "prompt"; text: string; typed?: string }

/** A form the page under test submitted, as the browser itself reported it. `prevented` is unset when the page was left at once. */
export interface Submission { page: string; prevented?: boolean }

/**
 * Tells the runner of every real form submission (E-1394). It runs before any script of the page and takes the reporting
 * function off the window, so the page can neither miss a submission nor claim one; an event made by a script is not one.
 */
const SUBMIT_BINDING = "__impexSubmitted";
const SUBMIT_WATCH = `(() => { const tell = window.${SUBMIT_BINDING}, later = window.setTimeout.bind(window), json = JSON.stringify; try { delete window.${SUBMIT_BINDING}; } catch (e) {} if (typeof tell !== 'function' || window.top !== window) return; let n = 0; window.addEventListener('submit', (e) => { if (!e.isTrusted) return; const id = ++n, page = location.pathname; tell(json({ id, page })); later(() => tell(json({ id, page, prevented: e.defaultPrevented })), 0); }, true); window.addEventListener('invalid', (e) => { if (e.isTrusted) tell(json({ refused: true })); }, true); })();`;

/**
 * A row of message boxes without end (`while (confirm("Again?"))`) would keep the check busy for ever: within one run of a
 * script the sixth question is answered with Cancel, and the twentieth box ends the script with an error (E-1399).
 */
const BOX_GUARD = `(() => { const later = window.setTimeout.bind(window); let n = 0; for (const kind of ['alert', 'confirm', 'prompt']) { const real = window[kind].bind(window); window[kind] = function (...a) { if (!n++) later(() => { n = 0; }, 0); if (n > 20) throw new Error('The page opens one message box after another without end (' + kind + ').'); return n > 5 && kind !== 'alert' ? (kind === 'confirm' ? false : null) : real(...a); }; } })()`;

/** How long a browser may take to send out the first request of a load, on top of the page's own time limit (E-1393). */
const BROWSER_START_MS = 60_000;
/** Port 1 of this computer, where no program listens. */
const NOBODY = "127.0.0.1:1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SiteBrowser {
  private proc: ChildProcess;
  private port: number;
  private browser: Cdp;
  private profile: string;
  private allow: number[];
  private constructor(proc: ChildProcess, port: number, browser: Cdp, profile: string, allow: number[]) { this.proc = proc; this.port = port; this.browser = browser; this.profile = profile; this.allow = allow; }

  static available(): { ok: boolean; chrome?: string; reason: string } {
    const chrome = findChrome();
    return chrome ? { ok: true, chrome, reason: `Chrome found (${path.basename(chrome)})` } : { ok: false, reason: "No Chrome, Edge or Chromium on this computer (set IMPEX_BROWSER_PATH to one), so only the checks that need no browser can run." };
  }

  static async launch(o: { chrome?: string; ports?: number[] } = {}): Promise<SiteBrowser> {
    const chrome = o.chrome ?? findChrome();
    if (!chrome) throw new SiteBrowserError(SiteBrowser.available().reason);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-site-check-"));
    const args = [
      "--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`,
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost",
      // A WebSocket, a worker, a prerendered page and WebRTC do not pass the page's request filter (E-1401): everything but the
      // preview goes to a proxy that does not exist, and nothing goes around it.
      `--proxy-server=${NOBODY}`, `--proxy-bypass-list=${["<-loopback>", ...(o.ports ?? []).flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`])].join(";")}`,
      "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", // the second is its name in older versions
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update",
      "--disable-default-apps", "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication", "--force-device-scale-factor=1",
      "--js-flags=--max-old-space-size=384", "--mute-audio", "--password-store=basic", "--hide-scrollbars",
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] : []),
      "about:blank",
    ];
    const plan = fencedPlan(chrome, args, browserNeeds([profile], o.ports?.length ? { ports: o.ports.map((p) => [p, p] as [number, number]) } : {}));
    // No proxy variable reaches Chrome (a proxy would resolve names the browser itself must not).
    const env = childEnv();
    for (const k of Object.keys(env)) if (/^(?:https?|all|no)_proxy$/i.test(k)) delete env[k];
    const proc = spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true, env });
    proc.on("error", () => {});
    try {
      const port = await new Promise<number>((resolve, reject) => {
        const until = Date.now() + 20_000;
        const tick = () => {
          try { const first = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]; if (first && Number(first) > 0) return resolve(Number(first)); } catch { /* not yet */ }
          if (proc.exitCode !== null) return reject(new SiteBrowserError("The browser exited while starting."));
          if (Date.now() > until) { proc.kill(); return reject(new SiteBrowserError("The browser did not start within 20 seconds.")); }
          setTimeout(tick, 100);
        };
        tick();
      });
      const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() as { webSocketDebuggerUrl: string };
      const browser = await Cdp.open(version.webSocketDebuggerUrl);
      // A page under test must not put files on this computer: every download is refused.
      await browser.send("Browser.setDownloadBehavior", { behavior: "deny" }, 5000);
      // A popup (window.open, a target=_blank link) is a tab outside the port fence: close any tab a page opened, at once.
      await browser.send("Target.setDiscoverTargets", { discover: true }, 5000);
      browser.on((method, p) => {
        const info = (p as { targetInfo?: { targetId?: string; openerId?: string; type?: string } } | undefined)?.targetInfo;
        if (method === "Target.targetCreated" && info?.targetId && info.type === "page" && info.openerId) {
          void browser.send("Target.closeTarget", { targetId: info.targetId }, 3000).catch(() => {});
        }
      });
      return new SiteBrowser(proc, port, browser, profile, o.ports ?? []);
    } catch (e) {
      try { proc.kill("SIGKILL"); } catch { /* gone */ }
      await dropProfile(profile);
      throw e;
    }
  }

  /**
   * A fresh tab with the collectors installed. `isolated`: in its own new browser context (like a private window), so it
   * shares no cookies, localStorage, sessionStorage, IndexedDB or cache with any earlier visit or flow (E-741); closing
   * the page throws the context and everything in it away. Downloads are refused there too.
   */
  async newPage(o: { isolated?: boolean } = {}): Promise<PageSession> {
    if (o.isolated) {
      const { browserContextId } = await this.browser.send("Target.createBrowserContext", { disposeOnDetach: true }, 10_000) as { browserContextId: string };
      try {
        await this.browser.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId }, 5000);
        const { targetId } = await this.browser.send("Target.createTarget", { url: "about:blank", browserContextId }, 10_000) as { targetId: string };
        const cdp = await Cdp.open(`ws://127.0.0.1:${this.port}/devtools/page/${targetId}`);
        const s = new PageSession(cdp, targetId, this.port, this.allow, async () => { await this.browser.send("Target.disposeBrowserContext", { browserContextId }, 5000).catch(() => {}); });
        await s.init();
        return s;
      } catch (e) {
        await this.browser.send("Target.disposeBrowserContext", { browserContextId }, 5000).catch(() => {});
        throw e;
      }
    }
    const t = await (await fetch(`http://127.0.0.1:${this.port}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
    const cdp = await Cdp.open(t.webSocketDebuggerUrl);
    const s = new PageSession(cdp, t.id, this.port, this.allow);
    await s.init();
    return s;
  }

  /** Ends the browser at once (a stopped task): every pending call on its pages fails, and close() still cleans up. */
  kill(): void {
    try { this.proc.kill("SIGKILL"); } catch { /* gone */ }
    this.browser.close();
  }

  async close(): Promise<void> {
    try { await this.browser.send("Browser.close", {}, 3000); } catch { /* already gone */ }
    this.browser.close();
    if (this.proc.exitCode === null && this.proc.signalCode === null) {
      await new Promise<void>((r) => { const t = setTimeout(() => { try { this.proc.kill("SIGKILL"); } catch { /* */ } r(); }, 3000); this.proc.once("exit", () => { clearTimeout(t); r(); }); });
    }
    await dropProfile(this.profile);
  }
}

/**
 * Removes a browser's throwaway profile. On Windows its helper processes hold files a moment after the browser itself has
 * ended (EPERM), so this tries for some seconds; a folder that still cannot go is left in the temp folder. A finished check
 * never fails over its cleaning up (E-1187).
 */
async function dropProfile(profile: string): Promise<void> {
  try { await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch { /* the system clears its temp folder */ }
}

export class PageSession {
  capture: Capture = emptyCapture();
  private origin = "";
  private inflight = new Set<string>();
  private loaded = false;
  private handedOver = 0; // when the browser first gave a request of this load to the network (E-1393)
  private mainStatus = 0;
  private mainUrl = "";
  private types = new Map<string, string>();
  private urls = new Map<string, string>();
  private refused = new Set<string>();
  // Navigations the page itself started (a clicked link, a submitted form) and how many of them have finished (E-1040).
  private mainFrame = "";
  private navAsked = 0;
  private navDone = 0;
  /** Forms the pages of this session submitted, oldest first (E-1394). */
  readonly submissions: Submission[] = [];
  private submitted = new Map<string, Submission>();
  /** How often the browser itself carried a form away or opened the mail program or another site: form.submit() and a written mail address tell no submit event. */
  wentOut = 0;
  /** How many requests scripts of the page made (fetch, XHR, beacon), also those the test did not let out. */
  scriptCalls = 0;
  /** How often the browser refused a field of a form (a required one left empty). */
  refusals = 0;
  /** Requests to the preview that ended without any answer, over every page of this session (a policy's "blocked" is an answer). */
  lost = 0;
  /** The message boxes the pages of this session opened, oldest first (E-1399). */
  readonly boxes: Box[] = [];

  readonly cdp: Cdp;
  private id: string;
  private port: number;
  private allow: number[];
  private dispose: (() => Promise<void>) | undefined;
  constructor(cdp: Cdp, id: string, port: number, allow: number[] = [], dispose?: () => Promise<void>) { this.cdp = cdp; this.id = id; this.port = port; this.allow = allow; this.dispose = dispose; }

  async init(): Promise<void> {
    const c = this.cdp;
    c.on((method, p) => this.onEvent(method, p));
    await c.send("Page.enable"); await c.send("Network.enable"); await c.send("Runtime.enable"); await c.send("Log.enable");
    this.mainFrame = String((await c.send("Page.getFrameTree") as { frameTree?: { frame?: { id?: string } } }).frameTree?.frame?.id ?? "");
    await c.send("Network.setBypassServiceWorker", { bypass: true });
    await c.send("Network.setCacheDisabled", { cacheDisabled: true });
    await c.send("Runtime.addBinding", { name: SUBMIT_BINDING });
    await c.send("Page.addScriptToEvaluateOnNewDocument", { source: SUBMIT_WATCH });
    await c.send("Page.addScriptToEvaluateOnNewDocument", { source: PERF_INIT });
    await c.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.open = function () { return null; };" });
    await c.send("Page.addScriptToEvaluateOnNewDocument", { source: BOX_GUARD });
    // Only the preview under test may be reached: another port on this computer (127.0.0.1 is not blocked by name rules) is refused.
    await c.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  }

  private onEvent(method: string, p: any): void { // eslint-disable-line @typescript-eslint/no-explicit-any
    const cap = this.capture;
    const addUnique = (list: string[], s: string) => { const t = s.replace(/\s+/g, " ").slice(0, 240); if (t && !list.includes(t) && list.length < 30) list.push(t); };
    switch (method) {
      case "Fetch.requestPaused": {
        this.handedOver ||= Date.now();
        let ok = false;
        try { const u = new URL(String(p.request?.url ?? "")); ok = /^(?:data|blob|about):$/.test(u.protocol) || (/^https?:$/.test(u.protocol) && /^(?:127\.0\.0\.1|localhost)$/.test(u.hostname) && this.allow.includes(Number(u.port || (u.protocol === "https:" ? 443 : 80)))); } catch { ok = false; }
        if (!ok) this.fence(String(p.request?.url ?? ""), String(p.resourceType ?? ""));
        void this.cdp.send(ok ? "Fetch.continueRequest" : "Fetch.failRequest", ok ? { requestId: p.requestId } : { requestId: p.requestId, errorReason: "AccessDenied" }).catch(() => {});
        break;
      }
      case "Runtime.bindingCalled": {
        if (p.name !== SUBMIT_BINDING) break;
        try {
          const m = JSON.parse(String(p.payload)) as { id: number; page: string; prevented?: boolean; refused?: boolean };
          if (m.refused) { this.refusals++; break; }
          const key = `${p.executionContextId}:${m.id}`, had = this.submitted.get(key);
          if (had) { if (m.prevented !== undefined) had.prevented = m.prevented; } else { const one: Submission = { page: m.page }; this.submitted.set(key, one); this.submissions.push(one); }
        } catch { /* not ours */ }
        break;
      }
      // A message box holds the whole tab until somebody answers it, and nobody did: the click that opened it never came back
      // and the check ended there (E-1399). It is answered with OK, as a visitor would, and what it said is kept.
      case "Page.javascriptDialogOpening": {
        const kind = String(p.type), typed = kind === "prompt" ? String(p.defaultPrompt || "Test") : undefined;
        if (kind !== "beforeunload" && this.boxes.length < 500) this.boxes.push({ kind: kind as Box["kind"], text: String(p.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300), ...(typed !== undefined ? { typed } : {}) });
        void this.cdp.send("Page.handleJavaScriptDialog", { accept: true, ...(typed !== undefined ? { promptText: typed } : {}) }).catch(() => {});
        break;
      }
      case "Page.loadEventFired": this.loaded = true; this.navDone = this.navAsked; break;
      // The page started a navigation of its own (a link, a form, a script): a later step must wait for it (E-1040).
      case "Page.frameRequestedNavigation":
        if (/^formSubmission/.test(String(p.reason)) || (p.frameId === this.mainFrame && !this.sameOrigin(String(p.url)))) this.wentOut++;
        if (p.frameId === this.mainFrame && (p.disposition ?? "currentTab") === "currentTab") this.navAsked++; break;
      case "Page.navigatedWithinDocument": case "Page.frameStoppedLoading": if (p.frameId === this.mainFrame) this.navDone = this.navAsked; break;
      case "Network.requestWillBeSent": {
        const url = String(p.request?.url ?? "");
        if (/^(?:Fetch|XHR|Ping)$/.test(String(p.type))) this.scriptCalls++;
        this.inflight.add(p.requestId); this.types.set(p.requestId, String(p.type ?? "")); this.urls.set(p.requestId, url);
        if (/^https?:/i.test(url)) { cap.requests++; try { const u = new URL(url); if (this.origin && u.origin !== this.origin) { if (!cap.external.includes(u.host) && cap.external.length < 20) cap.external.push(u.host); } } catch { /* odd url */ } }
        break;
      }
      case "Network.responseReceived": {
        const status = Number(p.response?.status ?? 0), url = String(p.response?.url ?? "");
        if (p.type === "Document" && !this.mainStatus && (url === this.mainUrl || p.response?.url === this.mainUrl)) this.mainStatus = status;
        if (status >= 400 && /^https?:/i.test(url) && this.sameOrigin(url) && cap.failed.length < 40) cap.failed.push({ url: this.rel(url), why: `HTTP ${status}`, type: String(p.type ?? "") });
        break;
      }
      case "Network.loadingFinished": this.inflight.delete(p.requestId); cap.bytes += Number(p.encodedDataLength ?? 0); break;
      case "Network.loadingFailed": {
        this.inflight.delete(p.requestId);
        const url = this.urls.get(p.requestId) ?? "";
        if (p.canceled || p.errorText === "net::ERR_ABORTED") break;
        if (this.refused.has(url) || (/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ERR_PROXY_CONNECTION_FAILED/.test(String(p.errorText)) && !this.sameOrigin(url))) break; // another site: recorded as external
        if (this.sameOrigin(url) && !/BLOCKED/.test(String(p.errorText))) this.lost++;
        if (/^https?:/i.test(url) && cap.failed.length < 40) cap.failed.push({ url: this.rel(url), why: String(p.errorText ?? "failed"), type: this.types.get(p.requestId) ?? "" });
        break;
      }
      case "Runtime.exceptionThrown": addUnique(cap.errors, `Uncaught: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "error"}`.split("\n")[0]!); break;
      case "Runtime.consoleAPICalled": {
        const text = (p.args ?? []).map((a: any) => a.value ?? a.description ?? "").join(" "); // eslint-disable-line @typescript-eslint/no-explicit-any
        if (p.type === "error") addUnique(cap.errors, `console.error: ${text}`);
        else if (p.type === "warning") addUnique(cap.warnings, `console.warn: ${text}`);
        break;
      }
      case "Log.entryAdded": {
        const e = p.entry ?? {}, live = /^WebSocket connection to '([^']{1,300})' failed: .*ERR_(?:PROXY_CONNECTION_FAILED|NAME_NOT_RESOLVED)/.exec(String(e.text))?.[1];
        if (live && URL.canParse(live)) { // this browser's fence, not an error of the page
          const { host } = new URL(live);
          if (!cap.external.includes(host) && cap.external.length < 20) cap.external.push(host);
          this.fence(live, "WebSocket");
          break;
        }
        if (e.level === "error") { if (!/Failed to load resource.*ERR_(?:NAME_NOT_RESOLVED|PROXY_CONNECTION_FAILED)/i.test(String(e.text)) && !(/Failed to load resource/i.test(String(e.text)) && this.refused.has(String(e.url)))) addUnique(cap.errors, `${e.source ?? "browser"}: ${e.text}${e.url ? ` (${this.rel(String(e.url))})` : ""}`); }
        else if (e.level === "warning") addUnique(cap.warnings, `${e.source ?? "browser"}: ${e.text}`);
        break;
      }
    }
  }

  /** Remember a request this browser refused: what Chrome then says about it is not the page's fault. */
  private fence(url: string, type: string): void {
    if (this.refused.size < 1000) this.refused.add(url);
    const f = { url: this.rel(url), type };
    if (this.capture.fenced.length < 40 && !this.capture.fenced.some((x) => x.url === f.url && x.type === f.type)) this.capture.fenced.push(f);
  }
  private sameOrigin(url: string): boolean { try { return new URL(url).origin === this.origin; } catch { return false; } }
  private rel(url: string): string { try { const u = new URL(url); return u.origin === this.origin ? u.pathname + u.search : u.host + u.pathname; } catch { return url.slice(0, 80); } }

  async evaluate<T>(expression: string, timeoutMs = 30_000): Promise<T> {
    const r = await this.cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (r.exceptionDetails) throw new SiteBrowserError(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script error").split("\n")[0]!.slice(0, 300));
    return r.result.value as T;
  }

  async emulate(vp: Viewport, o: { dark?: boolean } = {}): Promise<void> {
    await this.cdp.send("Emulation.setDeviceMetricsOverride", { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile, screenWidth: vp.width, screenHeight: vp.height });
    await this.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile });
    await this.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: o.dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  }

  /**
   * Open a page and wait until it has loaded and the network is quiet. The time limit is the page's: a browser that has just
   * started can hold its first request back for 20 s and more on Windows, before any server was asked (measured, E-1393), so
   * the limit counts from the moment the request leaves the browser, which itself gets `BROWSER_START_MS` for that.
   */
  async navigate(url: string, o: { timeoutMs?: number } = {}): Promise<{ status: number; loadMs: number; error?: string }> {
    this.capture = emptyCapture(); this.inflight.clear(); this.loaded = false; this.handedOver = 0; this.mainStatus = 0; this.mainUrl = url; this.types.clear(); this.urls.clear();
    this.origin = new URL(url).origin;
    const t0 = Date.now();
    const limit = o.timeoutMs ?? 20_000;
    // Page.navigate answers only when the server's answer begins, so it is not awaited: its own limit would end a slow browser
    // start early (E-1393). `loaded` counts only after it, else it could be the load event of the page that is being left.
    let nav: { errorText?: string } | undefined, broke: Error | undefined;
    this.cdp.send("Page.navigate", { url }, limit + BROWSER_START_MS + 5000).then((v) => { nav = v; }, (e: Error) => { broke = e; });
    const held = () => !this.handedOver && this.inflight.size > 0; // the browser knows the request and has not let it out yet
    const deadline = () => held() ? t0 + limit + BROWSER_START_MS : (this.handedOver || t0) + limit;
    // A browser that was killed (a stopped task) never finishes a load: end the wait at once instead of at the time limit (E-1041).
    while (!(nav && (this.loaded || nav.errorText)) && !broke && !this.cdp.closed && Date.now() < deadline()) await sleep(40);
    this.assertOpen();
    if (broke) throw broke;
    if (nav?.errorText) return { status: 0, loadMs: Date.now() - t0, error: `The page did not load: ${nav.errorText}` };
    const loadMs = Date.now() - (this.handedOver || t0);
    if (!nav && held()) return { status: 0, loadMs, error: "The browser on this computer never asked for the page (the computer is too busy, or the browser hangs): this says nothing about the site. Run the check again." };
    if (!nav || !this.loaded) {
      const waiting = [...this.inflight].map((id) => this.rel(this.urls.get(id) ?? "")).filter(Boolean).slice(0, 3);
      return { status: this.mainStatus, loadMs, error: `The page did not finish loading in time.${waiting.length ? ` Still waiting for: ${waiting.join(", ")}` : ""}` };
    }
    const until = deadline();
    // quiet network for a moment (late images, fetches)
    let quiet = 0;
    while (quiet < 300 && !this.cdp.closed && Date.now() < until) { await sleep(60); quiet = this.inflight.size === 0 ? quiet + 60 : 0; }
    this.assertOpen();
    return { status: this.mainStatus, loadMs };
  }

  private assertOpen(): void { if (this.cdp.closed) throw new SiteBrowserError("The browser tab closed."); }

  /** Reload the page and wait until it has loaded again (E-1040), keeping what was captured so far. */
  async reload(): Promise<void> {
    const mark = this.navAsked;
    this.navAsked++; // a reload is a navigation the page did not ask for: count it so settle waits for its load
    await this.cdp.send("Page.reload");
    if (!await this.settle(mark)) throw new SiteBrowserError("The page did not finish loading again in time.");
  }

  /** A mark to take before an action (a click, Enter): pass it to `settle` afterwards (E-1040). */
  navMark(): number { return this.navAsked; }

  /**
   * After an action: when the page started a navigation of its own since `mark` (a clicked link, a submitted form, a script),
   * wait until that page has loaded and its network is quiet, so the next step reads the finished page, not the half of it
   * that was there when the browser committed it. An action that opened nothing returns at once. false: the page did not
   * finish loading in time.
   */
  async settle(mark: number, o: { timeoutMs?: number } = {}): Promise<boolean> {
    if (this.navAsked === mark) return true;
    const until = Date.now() + (o.timeoutMs ?? 15_000);
    for (;;) {
      while (this.navDone < this.navAsked && !this.cdp.closed && Date.now() < until) await sleep(30);
      this.assertOpen();
      if (this.navDone < this.navAsked) return false;
      const asked = this.navAsked;
      let quiet = 0;
      const quietUntil = Math.min(until, Date.now() + 3000);
      while (quiet < 300 && !this.cdp.closed && Date.now() < quietUntil) { await sleep(60); quiet = this.inflight.size === 0 ? quiet + 60 : 0; }
      this.assertOpen();
      if (this.navAsked === asked) return true; // no script redirected it again
    }
  }

  /** A load under emulated Slow 4G and a 4x slower CPU: the figure a phone on a poor connection would see. */
  async throttledLoad(url: string): Promise<Visit["throttled"]> {
    try {
      await this.cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
      await this.cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      const r = await this.navigate(url, { timeoutMs: 30_000 });
      await sleep(400);
      const perf = await this.evaluate<{ lcp: number; cls: number }>("window.__impexPerf || { lcp: 0, cls: 0 }");
      if (r.error && !r.status) return undefined; // nothing came: the normal visit says so
      // A load that ran out of time is the slowest of all, not one without a figure (E-1396).
      // What was painted by then is not the main content: a heading shows at once above a picture that never came (E-1396).
      return { lcp: r.error ? Math.max(r.loadMs, Math.round(perf.lcp)) : Math.round(perf.lcp), cls: Math.round(perf.cls * 1000) / 1000, loadMs: r.loadMs, ...(r.error ? { unfinished: true as const } : {}) };
    } catch { return undefined; } finally {
      await this.cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
      await this.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
    }
  }

  async scrollThrough(): Promise<void> {
    await this.evaluate(`new Promise((done) => { let y = 0, n = 0; const step = () => { window.scrollTo(0, y); y += Math.max(200, innerHeight * 0.8); if (y > document.documentElement.scrollHeight + innerHeight || ++n > 40) { window.scrollTo(0, 0); setTimeout(done, 300); } else setTimeout(step, 90); }; step(); })`, 20_000).catch(() => {});
  }

  async screenshot(o: { full?: boolean; maxHeight?: number } = {}): Promise<Buffer> {
    const params: Record<string, unknown> = { format: "png" };
    if (o.full) {
      const m = await this.cdp.send("Page.getLayoutMetrics");
      const w = Math.ceil(m.cssContentSize?.width ?? m.contentSize.width), h = Math.min(Math.ceil(m.cssContentSize?.height ?? m.contentSize.height), o.maxHeight ?? 7000);
      Object.assign(params, { captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    }
    const r = await this.cdp.send("Page.captureScreenshot", params, 40_000);
    return Buffer.from(r.data as string, "base64");
  }

  /** Visit a page at a viewport and measure it. */
  async visit(url: string, vp: Viewport, o: { dark?: boolean; throttle?: boolean; shots?: { viewport?: boolean; full?: boolean } } = {}): Promise<Visit> {
    await this.emulate(vp, o.dark ? { dark: true } : {});
    let throttled: Visit["throttled"];
    if (o.throttle) throttled = await this.throttledLoad(url);
    const boxes = this.boxes.length;
    const nav = await this.navigate(url);
    const base: Visit = { url, status: nav.status, loadMs: nav.loadMs, capture: this.capture, throttled };
    if (nav.error && !nav.status) return { ...base, error: nav.error };
    await this.scrollThrough();
    await sleep(120);
    try { base.audit = await this.evaluate(AUDIT); } catch (e) { base.error = `The audit could not run: ${(e as Error).message}`; }
    if (o.shots?.viewport) base.shot = await this.screenshot().catch(() => undefined) as Buffer;
    if (o.shots?.full) base.fullShot = await this.screenshot({ full: true }).catch(() => undefined) as Buffer;
    if (this.boxes.length > boxes) base.boxes = this.boxes.slice(boxes).map((b) => b.text);
    if (nav.error) base.error = nav.error;
    return base;
  }

  /** Press Tab up to `n` times and note, for each control reached, whether it shows where the keyboard is. */
  async focusWalk(n = 25): Promise<{ controls: number; steps: FocusStep[]; trapped: boolean }> {
    const controls = await this.evaluate<number>(FOCUS_BASELINE);
    const steps: FocusStep[] = [];
    let last = 0, same = 0, trapped = false, known = controls;
    for (let i = 0, pressed = 0; i < Math.min(n, known + 1) && pressed < 120; i++, pressed++) {
      await this.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await sleep(40);
      const s = await this.evaluate<FocusStep | null>(FOCUS_NOW);
      if (!s) { last = 0; same = 0; continue; } // focus left the page (the browser's own controls): not a trap
      same = s.id === last ? same + 1 : 0; // the same element, not one that looks alike (E-886)
      last = s.id;
      if (same >= 2 + (s.inner ?? 0)) { trapped = true; break; }
      if (same && s.inner) { i--; continue; } // still inside the same control
      if (s.extra) known++;
      steps.push(s);
    }
    return { controls, steps, trapped };
  }

  close(): void {
    this.cdp.close();
    if (this.dispose) { void this.dispose(); return; }
    void fetch(`http://127.0.0.1:${this.port}/json/close/${this.id}`).catch(() => {});
  }

  /** Close the tab and, for an isolated page, wait until its browser context (and its storage) is gone. */
  async closeAndWait(): Promise<void> {
    this.cdp.close();
    if (this.dispose) await this.dispose();
    else await fetch(`http://127.0.0.1:${this.port}/json/close/${this.id}`).catch(() => {});
  }
}

function emptyCapture(): Capture { return { errors: [], warnings: [], failed: [], external: [], fenced: [], requests: 0, bytes: 0 }; }
