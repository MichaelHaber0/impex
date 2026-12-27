// IMPEX's own browser (ADR-0063): address bar, finding Chrome, its command line, the Playwright hand-over, and the
// server showing the PC's browser while the PC is on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromeArgs, findChrome, preferRemote, toUrl, useInternalBrowser, type BrowserAction, type InternalBrowser } from "../../src/browser/internal.ts";

test("address bar: web addresses open, anything else is a Google search, and only web pages", () => {
  assert.equal(toUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(toUrl("example.com"), "https://example.com");
  assert.equal(toUrl("news.ycombinator.com/item?id=1"), "https://news.ycombinator.com/item?id=1");
  assert.equal(toUrl("localhost:7700"), "https://localhost:7700");
  assert.equal(toUrl("weather in new york"), "https://www.google.com/search?q=weather%20in%20new%20york");
  assert.equal(toUrl("node.js"), "https://www.google.com/search?q=node.js"); // ".js" is not a web address ending
  assert.equal(toUrl("file:///etc/passwd"), "https://www.google.com/search?q=file%3A%2F%2F%2Fetc%2Fpasswd");
  assert.equal(toUrl("javascript:alert(1)"), "https://www.google.com/search?q=javascript%3Aalert(1)");
});

test("finding Chrome: the override, then Chrome, then Edge on Windows; Playwright's headless shell on a server", () => {
  const win = { PROGRAMFILES: "C:\\Program Files", "PROGRAMFILES(X86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\M\\AppData\\Local" };
  const has = (...paths: string[]) => (p: string) => paths.includes(p);
  assert.equal(findChrome({ platform: "win32", env: win, exists: has("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe") }), "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
  assert.equal(findChrome({ platform: "win32", env: win, exists: has("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe") }), "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
  assert.equal(findChrome({ platform: "win32", env: { ...win, IMPEX_BROWSER_PATH: "D:\\c.exe" }, exists: has("D:\\c.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe") }), "D:\\c.exe");
  const shell = "/home/u/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
  const full = "/home/u/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome";
  const dirs = () => ["chromium-1255", "chromium_headless_shell-1200", "chromium_headless_shell-1255", "ffmpeg-1013"];
  assert.equal(findChrome({ platform: "linux", env: {}, home: "/home/u", list: dirs, exists: has(shell, full) }), shell);
  assert.equal(findChrome({ platform: "linux", env: {}, home: "/home/u", list: dirs, exists: has(full) }), full);
  assert.equal(findChrome({ platform: "linux", env: {}, home: "/home/u", list: () => [], exists: () => false }), undefined);
});

test("Chrome's command line: debugging on localhost only, its own profile, off-screen with a screen and headless without", () => {
  const pc = chromeArgs({ port: 9333, profile: "C:\\impex\\data\\browser-profile", platform: "win32" });
  assert.ok(pc.includes("--remote-debugging-port=9333"));
  assert.ok(pc.includes("--remote-debugging-address=127.0.0.1"));
  assert.ok(pc.includes("--user-data-dir=C:\\impex\\data\\browser-profile"));
  assert.ok(!pc.some((a) => a.startsWith("--headless")), "an ordinary Chrome on the PC (Google answers it normally)");
  assert.ok(pc.some((a) => a.startsWith("--window-position=-")), "its window sits off-screen");
  assert.equal(pc.at(-1), "https://www.google.com/");
  const server = chromeArgs({ port: 9333, profile: "/srv/p", platform: "linux", headless: true });
  assert.ok(server.includes("--headless=new"));
  assert.ok(server.includes("--no-sandbox"));
  assert.equal(server.at(-1), "about:blank", "the 1 GB server starts Chrome blank and light");
  assert.ok(server.includes("--renderer-process-limit=2"));
});

test("Playwright's browser server is pointed at IMPEX's own Chrome instead of starting one", () => {
  const cfg = { command: "npx", args: ["-y", "@playwright/mcp@latest", "--browser", "chrome", "--user-data-dir", "./data/browser-profile"], allowedTools: ["browser_navigate"] };
  const out = useInternalBrowser(cfg, "http://127.0.0.1:9333");
  assert.deepEqual(out.args, ["-y", "@playwright/mcp@latest", "--cdp-endpoint", "http://127.0.0.1:9333"]);
  assert.deepEqual(out.allowedTools, ["browser_navigate"]);
  const other = { command: "node", args: ["server.js"] };
  assert.equal(useInternalBrowser(other, "http://127.0.0.1:9333"), other, "other servers are left alone");
  // A local copy on Windows: the program path is written with backslashes (~\impex-tools\node_modules\@playwright\mcp\cli.js).
  const win = { command: "node", args: ["C:\\Users\\me\\impex-tools\\node_modules\\@playwright\\mcp\\cli.js", "--browser", "chrome"] };
  assert.deepEqual(useInternalBrowser(win, "http://127.0.0.1:9333").args, [win.args[0], "--cdp-endpoint", "http://127.0.0.1:9333"]);
  const already = { command: "npx", args: ["@playwright/mcp", "--cdp-endpoint", "http://x"] };
  assert.equal(useInternalBrowser(already, "http://127.0.0.1:9333"), already);
});

function fakeLocal(log: string[]): InternalBrowser {
  return {
    endpoint: "http://127.0.0.1:9333",
    ensure: async () => {},
    frame: async () => ({ jpeg: Buffer.from("local"), url: "https://local/", title: "Local", width: 800, height: 600 }),
    act: async (a: BrowserAction) => void log.push("local:" + a.do),
    close: () => {},
  };
}

test("on the server the panel shows the PC's browser while the PC is on, and its own when the PC is off", async () => {
  const log: string[] = [];
  let pcOn = true;
  let t = 0;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (!pcOn) throw new TypeError("fetch failed");
    assert.equal((init?.headers as Record<string, string>).authorization, "Bearer tok");
    if (url.endsWith("/v1/browser/frame")) {
      return new Response(Buffer.from("pc"), { status: 200, headers: { "x-url": encodeURIComponent("https://www.google.com/search?q=a b"), "x-title": "A", "x-size": "1280x720" } });
    }
    log.push("pc:" + JSON.parse(String(init?.body)).do);
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  const b = preferRemote(fakeLocal(log), { base: "http://127.0.0.1:17700", token: "tok", fetch: fetchFn, now: () => t });
  const f = await b.frame();
  assert.equal(f.where, "pc");
  assert.equal(f.url, "https://www.google.com/search?q=a b");
  assert.equal(f.width, 1280);
  await b.act({ do: "back" });
  assert.deepEqual(log, ["pc:back"]);

  pcOn = false;
  const g = await b.frame();
  assert.equal(g.where, "server");
  assert.equal(g.jpeg.toString(), "local");
  await b.act({ do: "reload" });
  assert.deepEqual(log, ["pc:back", "local:reload"]);

  pcOn = true;
  t += 10_000;
  assert.equal((await b.frame()).where, "server", "the PC is asked again only after a pause");
  t += 25_000;
  assert.equal((await b.frame()).where, "pc");
  assert.equal(b.endpoint, "http://127.0.0.1:9333", "IMPEX's own tools keep using this machine's Chrome");
});

test("browser screenshots reach the model as pictures; every tool of the browser server is offered", async () => {
  const { mcpTools } = await import("../../src/mcp/tools.ts");
  const conn = {
    name: "browser",
    listTools: async () => [
      { name: "browser_take_screenshot", inputSchema: { type: "object", properties: {} } },
      { name: "browser_mouse_click_xy", inputSchema: { type: "object", properties: {} } },
      { name: "browser_evaluate", inputSchema: { type: "object", properties: {} } },
    ],
    callTool: async (name: string) => name === "browser_take_screenshot"
      ? { text: "Screenshot of the page\n[picture attached]", isError: false, images: [{ mediaType: "image/png", data: "iVBORw0KGgo=" }, { mediaType: "image/x-odd", data: "AAAA" }] }
      : { text: "done", isError: false },
    close: () => {},
  };
  const tools = await mcpTools("browser", conn, { readOnlyTools: ["browser_take_screenshot"] });
  assert.deepEqual(tools.map((t) => t.name), ["browser__browser_take_screenshot", "browser__browser_mouse_click_xy", "browser__browser_evaluate"]);
  assert.equal(tools[0]!.risk, "read_only");
  const ctx = { signal: new AbortController().signal } as Parameters<typeof tools[0]["run"]>[1];
  const shot = await tools[0]!.run({}, ctx);
  assert.equal(typeof shot, "object");
  assert.deepEqual((shot as { images: unknown[] }).images, [{ mediaType: "image/png", data: "iVBORw0KGgo=" }], "only picture kinds models take");
  assert.equal(await tools[1]!.run({}, ctx), "done");
});

test("the shipped browser config loads (a bad one silently left IMPEX without a browser)", async () => {
  const { loadMcpConfig } = await import("../../src/mcp/config.ts");
  for (const f of ["impex.mcp.json", "impex.mcp.example.json"]) {
    const s = loadMcpConfig(f, {});
    const b = s.browser as { args?: string[]; allowedTools?: string[] };
    assert.ok(b, f);
    assert.ok(b.args?.includes("--caps"), `${f}: vision and pdf`);
    assert.equal(b.allowedTools, undefined, `${f}: every browser tool`);
  }
});

// ---------------------------------------------------------------- whose Chrome is on the port (E-2235, GitHub 227)
test("a Chrome is IMPEX's own only by its profile folder", async () => {
  const { usesProfile } = await import("../../src/browser/internal.ts");
  assert.equal(usesProfile("chrome --remote-debugging-port=9333 --user-data-dir=/srv/impex/data/browser-profile --no-first-run about:blank", "/srv/impex/data/browser-profile", "linux"), true);
  assert.equal(usesProfile("chrome --user-data-dir=/srv/impex/data/browser-profile about:blank", "/srv/impex/data/browser-profile", "linux"), true);
  assert.equal(usesProfile("chrome --user-data-dir=/srv/impex/data/browser-profile-old --x", "/srv/impex/data/browser-profile", "linux"), false);
  assert.equal(usesProfile("chrome --remote-debugging-port=9333", "/srv/impex/data/browser-profile", "linux"), false);
  const win = "C:\\Users\\A B\\impex\\data\\browser-profile";
  assert.equal(usesProfile(`"C:\\Program Files\\chrome.exe" "--user-data-dir=c:\\users\\a b\\impex\\data\\browser-profile" --no-first-run`, win, "win32"), true);
  assert.equal(usesProfile(`"C:\\Program Files\\chrome.exe" --user-data-dir="C:\\Temp\\dev" --no-first-run`, win, "win32"), false);
});

/** Programs on ports: what answers there, and with which command line. */
async function onPorts(world: Map<number, string | undefined>) {
  const { createInternalBrowser } = await import("../../src/browser/internal.ts");
  const { EventEmitter } = await import("node:events");
  const started: number[] = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-browser-")), profile = path.join(dir, "browser-profile");
  const ws = (p: number) => `ws://127.0.0.1:${p}/devtools/browser/${world.get(p)}`;
  const browser = createInternalBrowser({
    dataDir: dir,
    fetch: (async (url: string) => {
      const p = Number(new URL(url).port);
      if (!world.has(p)) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
      return world.get(p) === undefined ? new Response("hello", { status: 404 }) : Response.json({ webSocketDebuggerUrl: ws(p) });
    }) as unknown as typeof fetch,
    commandLine: async (u) => [...world].find(([p]) => ws(p) === u)![1]!,
    start: (p) => { started.push(p); world.set(p, `chrome --user-data-dir=${profile} --started`); return Object.assign(new EventEmitter(), { kill: () => true }) as never; },
  });
  return { browser, started, profile };
}

test("another Chrome on IMPEX's port is left alone: IMPEX starts its own on the next one", async () => {
  const world = new Map<number, string | undefined>([[9333, "chrome --user-data-dir=/home/dev/profile --x"], [9334, undefined]]);
  const { browser, started } = await onPorts(world);
  await browser.ensure();
  assert.deepEqual(started, [9335], "9333 is a foreign Chrome, 9334 another program");
  assert.equal(browser.endpoint, "http://127.0.0.1:9335", "and IMPEX's tools are pointed at its own");
  await browser.ensure();
  assert.deepEqual(started, [9335], "started once");
});

test("IMPEX's own Chrome from before a restart is used again, also on another port", async () => {
  const world = new Map<number, string | undefined>();
  const { browser, started, profile } = await onPorts(world);
  world.set(9334, `chrome --user-data-dir=${profile} --x`);
  await browser.ensure();
  assert.deepEqual(started, []);
  assert.equal(browser.endpoint, "http://127.0.0.1:9334");
});

test("with every port taken IMPEX says so and drives nobody's browser", async () => {
  const { browser, started } = await onPorts(new Map([9333, 9334, 9335, 9336].map((p) => [p, "chrome --user-data-dir=/x --y"])));
  await assert.rejects(browser.ensure(), /other programs are using ports 9333 to 9336/);
  assert.deepEqual(started, []);
});

test("IMPEX's own Chrome that was too slow to say whose it is: the second one ends at once, and the first is used", async () => {
  const { createInternalBrowser } = await import("../../src/browser/internal.ts");
  const { EventEmitter } = await import("node:events");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-browser-")), ws = "ws://127.0.0.1:9333/devtools/browser/a", started: number[] = [];
  let asked = 0;
  const browser = createInternalBrowser({
    dataDir: dir,
    fetch: (async (url: string) => {
      if (new URL(url).port !== "9333") throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
      return Response.json({ webSocketDebuggerUrl: ws });
    }) as unknown as typeof fetch,
    commandLine: async () => { if (++asked <= 2) throw new Error("The browser took too long (SystemInfo.getInfo)."); return `chrome --user-data-dir=${path.join(dir, "browser-profile")} --x`; },
    // What Chrome does with a folder that is in use: it hands over to the Chrome that runs there, and ends.
    start: (p) => { started.push(p); const run = Object.assign(new EventEmitter(), { kill: () => true }); setTimeout(() => run.emit("exit", 0), 20); return run as never; },
  });
  const t0 = Date.now();
  await browser.ensure();
  assert.equal(browser.endpoint, "http://127.0.0.1:9333");
  assert.deepEqual(started, [9334]);
  assert.ok(Date.now() - t0 < 5_000);
});

// E-2205, GitHub's Windows run 2026-12-27: Chrome took longer to start than IMPEX waited. IMPEX gave up and left it running; it kept the
// profile folder, and every browser call of that session failed with "Browser is already in use for data/browser-profile".
async function slowStart(chrome: Array<"hangs" | "answers" | "ends" | "answers late">, over: { kill?: boolean; onLook?: () => void; startMs?: number } = {}) {
  const { createInternalBrowser } = await import("../../src/browser/internal.ts");
  const { EventEmitter } = await import("node:events");
  const events: string[] = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-browser-"));
  const runs: InstanceType<typeof EventEmitter>[] = [];
  let up = false, n = 0;
  const browser = createInternalBrowser({
    dataDir: dir, startMs: over.startMs ?? 600,
    fetch: (async () => { over.onLook?.(); if (!up) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); return Response.json({ webSocketDebuggerUrl: "ws://127.0.0.1:9333/devtools/browser/a" }); }) as unknown as typeof fetch,
    commandLine: async () => `chrome --user-data-dir=${path.join(dir, "browser-profile")}`,
    start: () => {
      const id = ++n, how = chrome[id - 1]!, run = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, kill: () => { events.push(`end ${id}`); if (over.kill !== false) setTimeout(() => { events.push(`gone ${id}`); run.emit("exit", null); }, 100); return true; } });
      events.push(`start ${id}`);
      runs.push(run);
      if (how === "answers") up = true;
      if (how === "answers late") setTimeout(() => { up = true; }, 350);
      if (how === "ends") setTimeout(() => run.emit("exit", 21), 20);
      return run as never;
    },
  });
  return { browser, events, runs };
}

test("E-2205: a Chrome IMPEX started that never answers is ended, and once it is gone a second one is started", async () => {
  const { browser, events } = await slowStart(["hangs", "answers"]);
  await browser.ensure();
  assert.deepEqual(events, ["start 1", "end 1", "gone 1", "start 2"]);
  await browser.ensure();
  assert.equal(events.length, 4, "the second one is kept");
});

test("E-2205: when the second does not answer either, none is left on the profile folder", async () => {
  const { browser, events } = await slowStart(["hangs", "hangs"]);
  await assert.rejects(browser.ensure(), /did not start/);
  assert.deepEqual(events, ["start 1", "end 1", "gone 1", "start 2", "end 2", "gone 2"]);
});

test("E-2205: a Chrome that hands over to one IMPEX did not start: nothing is ended and nothing started again", async () => {
  const { browser, events } = await slowStart(["ends"]);
  await assert.rejects(browser.ensure(), /did not start/);
  assert.deepEqual(events, ["start 1"]);
});

test("E-2205: a Chrome that is slow but answers in time is kept", async () => {
  const { browser, events } = await slowStart(["answers late"], { startMs: 5_000 });
  await browser.ensure();
  assert.deepEqual(events, ["start 1"]);
});

test("E-2205: a Chrome that cannot be ended gets no second one beside it, and the next call tries to end it again", async () => {
  const { browser, events, runs } = await slowStart(["hangs", "answers"], { kill: false });
  await assert.rejects(browser.ensure(), /did not start/);
  assert.deepEqual(events, ["start 1", "end 1", "end 1"]);
  await assert.rejects(browser.ensure(), /did not start/);
  assert.deepEqual(events, ["start 1", "end 1", "end 1", "end 1", "end 1"]);
  assert.equal(runs[0]!.listenerCount("exit"), 1, "each try takes its listener away again");
});

test("E-2205: IMPEX closing while Chrome starts: no further start, and the wait ends at once", async () => {
  const { browser, events } = await slowStart(["hangs", "answers"], { startMs: 6_000 });
  const work = assert.rejects(browser.ensure(), /did not start/), t0 = Date.now();
  setTimeout(() => browser.close(), 50);
  await work;
  assert.ok(Date.now() - t0 < 3_000, `${Date.now() - t0} ms`);
  assert.deepEqual(events.filter((e) => e.startsWith("start")), ["start 1"]);
});

test("E-2205: IMPEX closing before Chrome was started: none is started", async () => {
  let looks = 0;
  const made = await slowStart(["answers"], { onLook: () => { if (++looks === 3) made.browser.close(); } });
  await assert.rejects(made.browser.ensure(), /did not start/);
  assert.deepEqual(made.events, []);
});

test("E-2205: a real program that ignores a friendly stop (Windows has none) is gone before the next start", async () => {
  const { createInternalBrowser } = await import("../../src/browser/internal.ts");
  const { spawn } = await import("node:child_process");
  const pids: number[] = [], alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } }, seen: boolean[] = [];
  const browser = createInternalBrowser({
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "impex-browser-")), startMs: 700,
    fetch: (async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); }) as unknown as typeof fetch,
    start: () => { seen.push(pids.some(alive)); const c = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" }); pids.push(c.pid!); return c; },
  });
  await assert.rejects(browser.ensure(), /did not start/);
  assert.deepEqual([seen, pids.map(alive)], [[false, false], [false, false]]);
});

test("on a Mac the browser has no window: macOS would bring one from outside the screen back in front (E-2401)", () => {
  const args = chromeArgs({ port: 1, profile: "/p", platform: "darwin" });
  assert.ok(args.includes("--headless=new") && !args.some((a) => a.startsWith("--window-position")));
  assert.ok(!chromeArgs({ port: 1, profile: "C:\\p", platform: "win32" }).includes("--headless=new"));
});
