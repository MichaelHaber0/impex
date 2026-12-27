// IMPEX's own browser (ADR-0063, 2026-11-19): one Chrome that runs inside IMPEX with no window of its own. Michael
// sees it live and uses it in the app's Browser panel (Google is the start page), and IMPEX's browser tools
// (Playwright MCP) drive the very same Chrome over its debugging port, so he can watch IMPEX browse and take over.
// It talks to Chrome over the DevTools protocol with Node's own WebSocket: nothing to install.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { browserNeeds, fencedPlan } from "../shell/fence.ts";
import { childEnv } from "../tools/builtin/pc.ts";

export const HOME_PAGE = "https://www.google.com/";

export type BrowserAction =
  | { do: "go"; to: string }
  | { do: "click"; x: number; y: number }
  | { do: "type"; text: string }
  | { do: "key"; key: string }
  | { do: "scroll"; dy: number }
  | { do: "back" }
  | { do: "forward" }
  | { do: "reload" }
  | { do: "size"; width: number; height: number; dpr?: number | undefined };

export interface BrowserFrame { jpeg: Buffer; url: string; title: string; width: number; height: number; /** Whose browser: the PC's (seen from the server) or this machine's. */ where?: "pc" | "server" }

export interface InternalBrowser {
  /** http://127.0.0.1:<port>, for Playwright's --cdp-endpoint. Settled once `ensure` has run. */
  readonly endpoint: string;
  /** Start Chrome if it is not running. */
  ensure(): Promise<void>;
  /** What the current tab shows right now. */
  frame(): Promise<BrowserFrame>;
  act(a: BrowserAction): Promise<void>;
  /** An HTML page printed to PDF in a tab of its own (ADR-0073), which is closed afterwards. */
  printPdf?(html: string): Promise<Buffer>;
  close(): void;
}

/** What Michael typed in the address bar: a web address, or else a Google search. Only web pages open. */
export function toUrl(input: string): string {
  const t = input.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^about:blank$/i.test(t)) return t;
  // A name with a dot is a web address, unless it ends like a file ("node.js", "notes.txt": those are searches).
  if (!/\s/.test(t) && !/\.(js|ts|py|md|txt|json|exe|pdf|docx?|xlsx?|jpe?g|png|gif|zip|csv)$/i.test(t) && /^(localhost|[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,})(:\d+)?([/?#]\S*)?$/u.test(t)) return "https://" + t;
  return "https://www.google.com/search?q=" + encodeURIComponent(t);
}

/** Chrome (or Edge) on Windows/macOS/Linux, or the Chromium Playwright downloaded; IMPEX_BROWSER_PATH wins. */
export function findChrome(o: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean; list?: (dir: string) => string[]; home?: string } = {}): string | undefined {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const exists = o.exists ?? fs.existsSync;
  const list = o.list ?? ((d: string) => { try { return fs.readdirSync(d); } catch { return []; } });
  const home = o.home ?? os.homedir();
  if (env.IMPEX_BROWSER_PATH && exists(env.IMPEX_BROWSER_PATH)) return env.IMPEX_BROWSER_PATH;
  const found: string[] = [];
  if (platform === "win32") {
    for (const base of [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean) as string[]) {
      found.push(path.win32.join(base, "Google", "Chrome", "Application", "chrome.exe"));
    }
    for (const base of [env["PROGRAMFILES(X86)"], env.PROGRAMFILES].filter(Boolean) as string[]) {
      found.push(path.win32.join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
    }
  } else if (platform === "darwin") {
    found.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  } else {
    found.push("/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser");
    // Playwright's own downloads: the light headless shell first (a server has no screen anyway).
    const pw = path.posix.join(home, ".cache", "ms-playwright");
    const newest = (prefix: string) => list(pw).filter((d) => d.startsWith(prefix)).sort((a, b) => Number(b.split("-").pop()) - Number(a.split("-").pop()));
    for (const d of newest("chromium_headless_shell-")) found.push(path.posix.join(pw, d, "chrome-headless-shell-linux64", "chrome-headless-shell"), path.posix.join(pw, d, "chrome-linux", "headless_shell"));
    for (const d of newest("chromium-")) found.push(path.posix.join(pw, d, "chrome-linux64", "chrome"), path.posix.join(pw, d, "chrome-linux", "chrome"));
  }
  return found.find((p) => exists(p));
}

/**
 * Chrome's command line: its own profile (the one IMPEX's browser always used), debugging on localhost only.
 * Where there is a screen it is an ordinary Chrome whose window sits off-screen (Google answers it like any
 * browser; a headless one is sent to Google's robot check). A server has no screen, so there it is headless. On a Mac too: macOS
 * moves a window that is off the screen back onto it, in front of what the person does (E-2401).
 */
export function chromeArgs(o: { port: number; profile: string; platform?: NodeJS.Platform; headless?: boolean }): string[] {
  const platform = o.platform ?? process.platform;
  const headless = o.headless ?? (platform === "darwin" || (platform === "linux" && !process.env.DISPLAY));
  const args = [
    ...(headless
      ? ["--headless=new"]
      : ["--window-position=-2400,-2400", "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"]),
    `--remote-debugging-port=${o.port}`,
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${o.profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--window-size=1280,800",
  ];
  if (platform === "linux") args.push("--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu");
  // The server has 1 GB: a headless Chrome starts on a blank page (Google loads when the Browser panel opens) and keeps
  // its page processes few and light.
  if (headless) args.push("--renderer-process-limit=2", "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-features=Translate,BackForwardCache,MediaRouter", "--js-flags=--max-old-space-size=256");
  args.push(headless ? "about:blank" : HOME_PAGE);
  return args;
}

/** Whether a Chrome with this command line runs on this profile folder. */
export function usesProfile(commandLine: string, profile: string, platform: NodeJS.Platform = process.platform): boolean {
  const said = /--user-data-dir=(.+?)(?=\s+--|\s+(?:about|https?):|\s*$)/.exec(commandLine.replaceAll('"', ""))?.[1];
  if (!said) return false;
  const same = (p: string) => {
    let real = p;
    try { real = fs.realpathSync.native(p); } catch { /* not there: as written */ }
    return platform === "win32" ? path.win32.normalize(real).toLowerCase() : path.posix.normalize(real);
  };
  return same(said) === same(profile);
}

/** Point the Playwright MCP server at this browser instead of letting it start a Chrome of its own. */
export function useInternalBrowser<T extends { command?: string; args?: string[] }>(cfg: T, endpoint: string): T {
  const args = cfg.args;
  if (!args || !args.some((a) => a.replaceAll("\\", "/").includes("@playwright/mcp")) || args.includes("--cdp-endpoint") || args.includes("--extension")) return cfg;
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (["--browser", "--user-data-dir", "--executable-path"].includes(a)) { i++; continue; } // value follows
    if (/^--(browser|user-data-dir|executable-path)=/.test(a) || a === "--headless" || a === "--isolated") continue;
    out.push(a);
  }
  return { ...cfg, args: [...out, "--cdp-endpoint", endpoint] };
}

// ---------------------------------------------------------------- the DevTools protocol, minimal
export class Cdp {
  private next = 0;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  closed = false;
  private ws: WebSocket;
  private listeners = new Set<(method: string, params: any, session?: string) => void>();
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (e) => {
      let m: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string }; sessionId?: string };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.method) for (const l of this.listeners) { try { l(m.method, m.params, m.sessionId); } catch { /* a listener must not break the socket */ } }
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined;
      if (!w) return;
      this.waiting.delete(m.id!);
      if (m.error) w.reject(new Error(m.error.message ?? "browser error"));
      else w.resolve(m.result);
    });
    const gone = () => {
      this.closed = true;
      for (const w of this.waiting.values()) w.reject(new Error("The browser tab closed."));
      this.waiting.clear();
    };
    ws.addEventListener("close", gone);
    ws.addEventListener("error", gone);
  }
  static open(url: string, timeoutMs = 8000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const t = setTimeout(() => { try { ws.close(); } catch { /* */ } reject(new Error("The browser did not answer.")); }, timeoutMs);
      ws.addEventListener("open", () => { clearTimeout(t); resolve(new Cdp(ws)); }, { once: true });
      ws.addEventListener("error", () => { clearTimeout(t); reject(new Error("Could not reach the browser.")); }, { once: true });
    });
  }
  /** `sessionId`: the tab a browser connection speaks to (`Target.attachedToTarget`); without it, the connection's own. */
  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000, sessionId?: string): Promise<any> {
    if (this.closed) return Promise.reject(new Error("The browser tab closed."));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(id); reject(new Error(`The browser took too long (${method}).`)); }, timeoutMs);
      this.waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  /** Listen to the protocol's events (Network.*, Runtime.*, Page.*). Returns the function that stops listening. */
  on(fn: (method: string, params: any, session?: string) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  close(): void { this.closed = true; try { this.ws.close(); } catch { /* already */ } }
}

interface Target { id: string; type: string; url: string; title: string; webSocketDebuggerUrl?: string }

const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" }, Backspace: { code: "Backspace", vk: 8 }, Tab: { code: "Tab", vk: 9 },
  Escape: { code: "Escape", vk: 27 }, Delete: { code: "Delete", vk: 46 }, ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowLeft: { code: "ArrowLeft", vk: 37 }, ArrowRight: { code: "ArrowRight", vk: 39 },
  PageUp: { code: "PageUp", vk: 33 }, PageDown: { code: "PageDown", vk: 34 }, Home: { code: "Home", vk: 36 }, End: { code: "End", vk: 35 },
};

export function createInternalBrowser(o: {
  dataDir: string;
  port?: number;
  logger?: { info(event: string, detail?: Record<string, unknown>): void; warn(event: string, detail?: Record<string, unknown>): void };
  fetch?: typeof fetch;
  /** The command line of the browser behind this DevTools address (tests). */
  commandLine?: (ws: string) => Promise<string>;
  /** Start Chrome on this port (tests). */
  start?: (port: number) => ChildProcess;
  /** How long a started Chrome may take to answer (tests). */
  startMs?: number;
}): InternalBrowser {
  const first = o.port ?? 9333;
  // The first is the usual one; the next are used when another program already sits on it (E-2235).
  const ports = [first, first + 1, first + 2, first + 3];
  let port = first;
  const at = (p = port) => `http://127.0.0.1:${p}`;
  const profile = path.resolve(o.dataDir, "browser-profile");
  const get = o.fetch ?? fetch;
  let child: ChildProcess | undefined;
  let starting: Promise<void> | undefined;
  let stuck: ChildProcess | undefined; // the one started here that could not be ended: no other is started while it runs
  let stops = 0; // `close` calls: a start that is under way starts no second Chrome after one
  const conns = new Map<string, Cdp>();
  // The Browser panel's size: the page is laid out for it (and again on each tab it shows). Undefined: Chrome's own.
  let view: { width: number; height: number; dpr: number } | undefined;
  let viewOn: string | undefined;
  const fit = (cdp: Cdp) => view
    ? cdp.send("Emulation.setDeviceMetricsOverride", { width: view.width, height: view.height, deviceScaleFactor: view.dpr, mobile: view.width < 600 })
    : cdp.send("Emulation.clearDeviceMetricsOverride");

  const commandLine = o.commandLine ?? (async (ws: string) => {
    const cdp = await Cdp.open(ws, 3000);
    try { return String((await cdp.send("SystemInfo.getInfo", {}, 10_000)).commandLine ?? ""); } finally { cdp.close(); } // it asks the graphics card first
  });
  /** The DevTools address of the running Chrome known to be IMPEX's own (it is new on every start of a Chrome). */
  let mine: string | undefined;
  const version = async (p: number): Promise<{ ws: string } | "free" | "taken"> => {
    let res: Response;
    try { res = await get(at(p) + "/json/version", { signal: AbortSignal.timeout(1500) }); } catch (e) {
      const code = (e as { cause?: { code?: string } }).cause?.code;
      return code === undefined && !(e instanceof DOMException) || code === "ECONNREFUSED" ? "free" : "taken";
    }
    if (!res.ok) return "taken";
    const v = await res.json().catch(() => undefined) as { webSocketDebuggerUrl?: string } | undefined;
    return v?.webSocketDebuggerUrl ? { ws: v.webSocketDebuggerUrl } : "taken";
  };
  /**
   * Whose program is on this port. Another Chrome there (a developer's, a test's) has its own tabs and sign-ins: IMPEX
   * once drove whatever answered (GitHub 227). Only a Chrome with IMPEX's own profile folder is its own.
   */
  const look = async (p: number): Promise<"own" | "free" | "taken"> => {
    const v = await version(p);
    if (typeof v === "string") return v;
    if (v.ws === mine) return "own";
    try {
      if (!usesProfile(await commandLine(v.ws), profile)) return "taken";
    } catch { return "taken"; }
    mine = v.ws;
    return "own";
  };
  const use = (p: number) => {
    if (p === port) return;
    port = p;
    for (const c of conns.values()) c.close();
    conns.clear();
    viewOn = undefined;
  };
  const pages = async (): Promise<Target[]> => {
    const res = await get(at() + "/json/list", { signal: AbortSignal.timeout(4000) });
    return ((await res.json()) as Target[]).filter((t) => t.type === "page" && !t.url.startsWith("devtools://"));
  };

  function launch(p: number): ChildProcess {
    const exe = findChrome();
    if (!exe) throw new Error("IMPEX's browser needs Chrome, Edge or Chromium on this computer (or IMPEX_BROWSER_PATH).");
    fs.mkdirSync(profile, { recursive: true });
    const plan = fencedPlan(exe, chromeArgs({ port: p, profile }), browserNeeds([profile], { bind: [[p, p]] }));
    // childEnv: Chrome runs pages (with --no-sandbox on Linux) and never needs IMPEX's keys or tokens.
    return spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true, env: childEnv() });
  }

  const patience = o.startMs ?? 30_000;
  /** A Chrome that did not answer in time and is left running keeps the profile folder: every later browser call of the session
   * then fails with "Browser is already in use" (E-2205). Back once it is gone, so that the next one finds the folder free; false: it still runs. */
  async function end(run: ChildProcess): Promise<boolean> {
    const within = (ms: number) => new Promise<boolean>((r) => {
      const gone = () => { clearTimeout(t); r(true); }, t = setTimeout(() => { run.off("exit", gone); r(false); }, ms);
      run.once("exit", gone);
    });
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      const ended = within(Math.min(3_000, patience));
      try { run.kill(signal); } catch { /* gone */ }
      if (await ended) return true;
    }
    stuck = run;
    o.logger?.warn("browser_not_ended", { pid: run.pid });
    return false;
  }

  async function ensure(): Promise<void> {
    if (starting) return starting;
    const stopped = stops;
    if (await look(port) === "own") return;
    if (starting) return starting;
    const failed = () => new Error("IMPEX's browser did not start (another Chrome may be using its profile).");
    starting = (async () => {
      const seen = [];
      for (const p of ports) {
        const who = await look(p);
        if (who === "own") return use(p);
        seen.push({ p, who });
      }
      const free = seen.find((s) => s.who === "free")?.p;
      if (free === undefined) throw new Error(`IMPEX's browser did not start: other programs are using ports ${ports[0]} to ${ports.at(-1)}.`);
      if (free !== first) o.logger?.warn("browser_port_taken", { port: first, using: free });
      use(free);
      if (stuck && stuck === child && !(await end(stuck))) throw failed();
      for (let tries = 1; tries <= 2 && stops === stopped; tries++) {
        const run = child = (o.start ?? launch)(free), t0 = Date.now();
        run.on("error", (e) => { if (child === run && run.pid === undefined) child = undefined; o.logger?.warn("browser_failed", { detail: e.message }); }); // no pid: it never ran, there is nothing to end
        run.on("exit", (code) => { if (child === run) child = undefined; o.logger?.info("browser_exited", { code }); });
        while (stops === stopped && Date.now() - t0 < (child === run ? patience : patience / 2)) {
          const v = await version(free);
          if (typeof v === "object" && child === run) { mine = v.ws; o.logger?.info("browser_started", { port: free }); return; }
          // It ended by itself, as Chrome does when another one runs on its folder: that is IMPEX's own, which was only slow to say so.
          if (child !== run && stops === stopped) for (const p of ports) if (p !== free && await look(p) === "own") return use(p);
          await new Promise((r) => setTimeout(r, 250));
        }
        // Only the one started here is ended, never the one it handed over to.
        if (child !== run) break;
        o.logger?.warn("browser_start_slow", { ms: Date.now() - t0, tries });
        if (!(await end(run))) break;
      }
      throw failed();
    })().finally(() => { starting = undefined; });
    return starting;
  }

  /** The tab to show: the active one. Chrome lists tabs most recently activated first, so this follows IMPEX (and
   *  Michael) from tab to tab: a tab IMPEX opens or switches to is the one on show. */
  async function tab(): Promise<{ cdp: Cdp; target: Target }> {
    await ensure();
    let list = await pages();
    if (!list.length) {
      await get(at() + "/json/new?" + HOME_PAGE, { method: "PUT", signal: AbortSignal.timeout(4000) });
      list = await pages();
    }
    const pick = list[0];
    if (!pick || !pick.webSocketDebuggerUrl) throw new Error("The browser has no open tab.");
    for (const [id, c] of conns) if (c.closed || !list.some((t) => t.id === id)) { c.close(); conns.delete(id); }
    let cdp = conns.get(pick.id);
    if (!cdp) { cdp = await Cdp.open(pick.webSocketDebuggerUrl); conns.set(pick.id, cdp); }
    if (view && viewOn !== pick.id) { await fit(cdp).catch(() => {}); viewOn = pick.id; }
    return { cdp, target: pick };
  }

  /** The page as the picture shows it, scrollbar included (so a click lands where it was seen). */
  async function size(cdp: Cdp): Promise<{ width: number; height: number }> {
    // Laid out for the panel: the picture is exactly the panel's size (even when a desktop site is zoomed out to fit a phone).
    if (view) return { width: view.width, height: view.height };
    const r = await cdp.send("Runtime.evaluate", { expression: "[innerWidth, innerHeight]", returnByValue: true }).catch(() => undefined);
    const wh = r?.result?.value;
    if (Array.isArray(wh) && wh[0] > 0 && wh[1] > 0) return { width: Math.round(wh[0]), height: Math.round(wh[1]) };
    const m = await cdp.send("Page.getLayoutMetrics");
    const v = m.cssVisualViewport ?? m.layoutViewport ?? { clientWidth: 1280, clientHeight: 800 };
    return { width: Math.round(v.clientWidth), height: Math.round(v.clientHeight) };
  }

  async function key(cdp: Cdp, name: string): Promise<void> {
    const k = KEYS[name];
    if (!k) throw new Error(`Unknown key: ${name}`);
    await cdp.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", key: name, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: k.code, windowsVirtualKeyCode: k.vk });
  }

  return {
    get endpoint() { return at(); },
    ensure,
    async frame() {
      const { cdp, target } = await tab();
      const { width, height } = await size(cdp);
      const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
      return { jpeg: Buffer.from(shot.data as string, "base64"), url: target.url, title: target.title, width, height };
    },
    async act(a) {
      const { cdp } = await tab();
      switch (a.do) {
        case "go": await cdp.send("Page.navigate", { url: toUrl(a.to) }); return;
        case "reload": await cdp.send("Page.reload"); return;
        case "size":
          view = a.width && a.height ? { width: a.width, height: a.height, dpr: a.dpr ?? 1 } : undefined;
          viewOn = undefined;
          await fit(cdp);
          if (view) viewOn = (await pages())[0]?.id;
          return;
        case "back":
        case "forward": {
          const h = await cdp.send("Page.getNavigationHistory");
          const entry = h.entries[h.currentIndex + (a.do === "back" ? -1 : 1)];
          if (entry) await cdp.send("Page.navigateToHistoryEntry", { entryId: entry.id });
          return;
        }
        case "click": {
          const { width, height } = await size(cdp);
          const x = Math.max(0, Math.min(1, a.x)) * width;
          const y = Math.max(0, Math.min(1, a.y)) * height;
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
          await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
          return;
        }
        case "type": await cdp.send("Input.insertText", { text: a.text }); return;
        case "key": await key(cdp, a.key); return;
        case "scroll": {
          const { width, height } = await size(cdp);
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: width / 2, y: height / 2, deltaX: 0, deltaY: a.dy });
          return;
        }
      }
    },
    async printPdf(html) {
      await ensure();
      const res = await get(at() + "/json/new?about:blank", { method: "PUT", signal: AbortSignal.timeout(5000) });
      const t = (await res.json()) as Target;
      const cdp = await Cdp.open(t.webSocketDebuggerUrl!);
      try {
        await cdp.send("Page.enable");
        const { frameId } = await cdp.send("Page.getFrameTree").then((r: { frameTree: { frame: { id: string } } }) => ({ frameId: r.frameTree.frame.id }));
        await cdp.send("Page.setDocumentContent", { frameId, html });
        await new Promise((r) => setTimeout(r, 400)); // fonts and pictures
        const pdf = await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, marginTop: 0.6, marginBottom: 0.6, marginLeft: 0.6, marginRight: 0.6 }, 60_000);
        return Buffer.from(pdf.data as string, "base64");
      } finally {
        cdp.close();
        await get(at() + "/json/close/" + t.id, { signal: AbortSignal.timeout(3000) }).catch(() => {});
      }
    },
    close() {
      stops++;
      for (const c of conns.values()) c.close();
      conns.clear();
      if (child) { try { child.kill(); } catch { /* gone */ } child = undefined; }
    },
  };
}

/**
 * On the server: the Browser panel shows the PC's Chrome through the bridge while the PC is on (an ordinary
 * browser at home, with Michael's sign-ins), and the server's own one while it is off. IMPEX's tools on the
 * server keep using the server's own (endpoint).
 */
export function preferRemote(local: InternalBrowser, o: { base: string; token: string; fetch?: typeof fetch; now?: () => number }): InternalBrowser {
  const get = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  let downUntil = 0;
  const auth = { authorization: `Bearer ${o.token}` };
  const remote = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (now() < downUntil) return undefined;
    try { return await fn(); } catch { downUntil = now() + 30_000; return undefined; } // the PC is off: ask again in a while
  };
  return {
    get endpoint() { return local.endpoint; },
    ensure: () => local.ensure(),
    async frame() {
      const f = await remote(async () => {
        const res = await get(`${o.base}/v1/browser/frame`, { headers: auth, signal: AbortSignal.timeout(6000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const [w, h] = (res.headers.get("x-size") ?? "1280x800").split("x").map(Number);
        return { jpeg: Buffer.from(await res.arrayBuffer()), url: decodeURIComponent(res.headers.get("x-url") ?? ""), title: decodeURIComponent(res.headers.get("x-title") ?? ""), width: w || 1280, height: h || 800, where: "pc" as const };
      });
      return f ?? { ...(await local.frame()), where: "server" as const };
    },
    async act(a) {
      const done = await remote(async () => {
        const res = await get(`${o.base}/v1/browser`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(a), signal: AbortSignal.timeout(15_000) });
        if (!res.ok && res.status !== 502) throw new Error(`HTTP ${res.status}`); // 502: the PC tried and its page said no
        return true;
      });
      if (!done) await local.act(a);
    },
    ...(local.printPdf ? { printPdf: (html: string) => local.printPdf!(html) } : {}),
    close: () => local.close(),
  };
}
