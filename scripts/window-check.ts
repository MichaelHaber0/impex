// The real desktop window (Electron) with a real IMPEX behind it, step by step (ADR-0381): its old process number given to
// another program, killed, a wrong setting, its port taken, another port and sign-in code, hanging, updated, and what the tray does: restart,
// open, quit. The unit tests cover the parts; only this sees them together, and in .github/workflows/windows.yml on Windows, the
// system the owner uses.
//
//   npm run check:window [-- --electron=<the Electron program> --only="<words of one step>" --shots=<folder for pictures of Dive>]        on Linux: xvfb-run -a npm run check:window
//
// It works on a copy of this checkout in a temporary folder with its own port, token, data and window profile, and asks no
// model. On Windows it runs on a throwaway machine only (CI): it starts and kills programs and shows notifications.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { answerLive, diveSteps } from "./dive-steps.ts";
import { startFakeLive } from "./fake-live.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const WINDOWS = process.platform === "win32", MAC = process.platform === "darwin";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const argument = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

if ((WINDOWS || MAC) && !process.env.CI) {
  console.error("This starts and kills copies of IMPEX, shows notifications and uses the mouse: on Windows and on a Mac it runs in CI only.");
  process.exit(2);
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex~window-check-"));
const copy = path.join(folder, "app");
const electron = argument("electron") ?? (createRequire(import.meta.url)("electron") as string);
// Where the window's program keeps its things. Not chosen with a switch: the one that IMPEX starts to hand its key over has to find the open window there (ADR-0408).
const profile = WINDOWS ? path.join(process.env.APPDATA!, "IMPEX") : MAC ? path.join(os.homedir(), "Library", "Application Support", "IMPEX") : path.join(folder, "home", "IMPEX");
const itsPlace: Record<string, string> = { ELECTRON_OVERRIDE_DIST_PATH: path.dirname(electron), ...(WINDOWS || MAC ? {} : { XDG_CONFIG_HOME: path.join(folder, "home"), ELECTRON_DISABLE_SANDBOX: "1" }) };
const data = path.join(copy, "data");
const output = path.join(profile, "impex-output.log");
const newCode = () => crypto.randomBytes(24).toString("hex");
let token = newCode(); // the owner changes it on the way, and the port

/** This checkout as it is on disk (new files too), without what git ignores. */
function copyCheckout(): void {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(copy, f));
  }
  const hands = path.join("src", "dive", "mac", "impex-hands"); // made by scripts/build-mac-hands.ts, and not in git
  if (fs.existsSync(path.join(ROOT, hands))) fs.copyFileSync(path.join(ROOT, hands), path.join(copy, hands));
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(copy, "node_modules"), "junction");
  fs.writeFileSync(path.join(copy, "impex.mcp.json"), '{"servers":{}}\n'); // the browser helper is fetched from npm at the first start: not what is looked at here
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});

const live = await startFakeLive(answerLive); // for IMPEX Dive: a pretend Google on this computer
let port = await freePort();
const inspect = await freePort();
const base = () => `http://127.0.0.1:${port}`;
// As a person may leave it: a line that is no setting, and quotes in a last line without a line end. The first hid the port from the
// window, the second ended it on the spot (E-1744).
const settings = (extra = "") => fs.writeFileSync(path.join(copy, ".env"), `my own note\n${token && `IMPEX_API_TOKEN=${token}\n`}IMPEX_API_PORT=${port}\nIMPEX_KEYLESS=on\nIMPEX_SELF_IMPROVE=on\nIMPEX_PC_CONTROL=on\nGEMINI_API_KEY=pretend-key-for-the-check\nIMPEX_GEMINI_BASE_URL=${live.url}/v1beta/openai\n${extra}IMPEX_DISCOVER="off"`);

let theWindow: ChildProcess | undefined;
const hook = path.join(folder, "hook.cjs"); // loaded before the window's own program: remembers its menus, for `tray`
function openWindow(first: boolean): ChildProcess {
  // What is set in the shell wins over .env: a real key there would take the pretend Google's place, and pictures would go to the real one.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:IMPEX_|GEMINI_|GOOGLE_)|_API_KEY$|^ELECTRON_RUN_AS_NODE$/i.test(k)));
  if (first) fs.writeFileSync(hook, 'const { Menu } = require("electron"); const build = Menu.buildFromTemplate; globalThis.menus = []; Menu.buildFromTemplate = (t) => { const m = build(t); menus.push(m); return m; };\n');
  const flags = [...(first ? [`--inspect=127.0.0.1:${inspect}`, "-r", hook] : []), "--use-fake-device-for-media-stream", ...(WINDOWS || MAC ? [] : ["--no-sandbox", "--disable-gpu"])];
  return spawn(electron, [...flags, path.join(copy, "src", "desktop", "electron"), `--node=${process.execPath}`], { env: { ...env, ...itsPlace }, stdio: "ignore" });
}

/** The window's own program, asked over its debugging port. `code` sees `electron`. */
async function mainProcess(): Promise<(code: string) => Promise<unknown>> {
  let why: unknown;
  for (let i = 0; i < 120; i++) {
    let ws: WebSocket | undefined;
    try {
      const [at] = (await (await fetch(`http://127.0.0.1:${inspect}/json/list`)).json()) as Array<{ webSocketDebuggerUrl: string }>;
      const line = (ws = new WebSocket(at!.webSocketDebuggerUrl));
      const program = await onLine(line);
      // In the middle of its start the program does not know `require` yet, and the line that asked then never gets to know it: the next try has its own.
      if ((await program.ready()) !== true) throw new Error("Electron is not ready yet");
      letGo = () => { line.close(); ask = async () => { throw new Error("the window is gone"); }; }; // a program that is looked at waits for the onlooker before it ends
      return program;
    } catch (e) { why = e; ws?.close(); await sleep(500); }
  }
  throw new Error(`the window did not start: ${why instanceof Error ? why.message : String(why)}`);
}
async function onLine(ws: WebSocket): Promise<((code: string) => Promise<unknown>) & { ready(): Promise<unknown> }> {
  await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error("no connection to the window's program")); });
  const waiting = new Map<number, (m: { result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } } }) => void>();
  ws.onmessage = (e) => { const m = JSON.parse(String(e.data)) as { id?: number }; if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); } };
  let id = 0;
  const evaluate = (expression: string) => new Promise<unknown>((resolve, reject) => {
    waiting.set(++id, ({ result }) => (result?.exceptionDetails ? reject(new Error(result.exceptionDetails.exception?.description ?? "failed in the window")) : resolve(result?.result?.value)));
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, includeCommandLineAPI: true, returnByValue: true, awaitPromise: true } }));
  });
  // Asked for before Electron has put itself in place, "electron" is npm's package of that name, and stays it for as long as the program runs. So
  // `ready` does not ask for it: the hook has, at the right moment, once `menus` is there (E-1203).
  return Object.assign((code: string) => evaluate(`((electron) => { ${code} })(require("electron"))`), { ready: () => evaluate('typeof require === "function" && Array.isArray(globalThis.menus)') });
}

let ask: (code: string) => Promise<unknown> = async () => undefined;
let letGo = () => {};
const healthy = async () => { try { return (await fetch(`${base()}/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
/** Clicks an entry of the tray's menu. */
const tray = (label: string) => ask(`const item = menus.flatMap((m) => m.items).find((i) => i.label.startsWith(${JSON.stringify(label)})); if (!item) throw new Error("no such entry in the tray"); item.click();`);
/** What is on the screen: "app", or the words of the waiting page. */
async function screen(): Promise<string> {
  const url = String(await ask('return electron.BrowserWindow.getAllWindows()[0]?.webContents.getURL() ?? "";'));
  if (url.startsWith(base())) return "app";
  return decodeURIComponent(url.slice(url.indexOf(",") + 1)).replace(/<style>.*?<\/style>/s, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
/** The page can ask IMPEX with the sign-in code it has, and shows no form that asks for one. */
const signedIn = async () => (await ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('fetch("/v1/state", { headers: { authorization: "Bearer " + localStorage.getItem("impex.token") } }).then((r) => r.status + (document.querySelector(".login") ? " and a sign-in form" : ""), (e) => e.message)');`).catch(() => "")) === "200";
/** IMPEX's process number, from its lock. */
function impex(): number | undefined {
  try { return (JSON.parse(fs.readFileSync(path.join(data, "impex.lock"), "utf8")) as { pid: number }).pid; } catch { return undefined; }
}
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Which start of IMPEX this is: its number and when it began. Windows gives the number of a program that ended to the next one, now and then to the new IMPEX. */
const whichStart = (): string => { try { return fs.readFileSync(path.join(data, "impex.lock"), "utf8"); } catch { return ""; } };
/** As Task Manager or `taskkill /F` ends a program: no chance to clean up. */
function kill(): string {
  const [pid, old] = [impex(), whichStart()];
  if (!pid) throw new Error("no IMPEX to kill");
  if (WINDOWS) execFileSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore" }); else process.kill(pid, "SIGKILL");
  return old;
}
const events = () => { try { return fs.readFileSync(path.join(data, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string; detail?: string; error?: string }); } catch { return []; } };
const count = (event: string) => events().filter((e) => e.event === event).length;
const startedByWindow = () => { try { return fs.readFileSync(output, "utf8").split("--- IMPEX started from the window ").length - 1; } catch { return 0; } };

async function until(what: string, seconds: number, ok: () => Promise<boolean> | boolean): Promise<number> {
  const began = Date.now();
  while (!(await ok())) {
    if (Date.now() - began > seconds * 1000) throw new Error(`not within ${seconds} s: ${what}. On the screen: "${await screen().catch(() => "no window")}". IMPEX answers: ${await healthy()}. Its lock: ${whichStart()}`);
    await sleep(250);
  }
  return Math.round((Date.now() - began) / 1000);
}
/** The app is on the screen again, with another IMPEX behind it. */
const back = (seconds: number, not?: string) => until("IMPEX is back", seconds, async () => (await healthy()) && whichStart() !== not && (await screen()) === "app");
function expect(ok: boolean, what: string): void { if (!ok) throw new Error(what); }
/** The window that runs now is over; after an update of its own program that is not the one this script started. */
async function windowIsOver(): Promise<void> {
  await until("the window's program is over", 30, async () => { try { await fetch(`http://127.0.0.1:${inspect}/json/list`); return false; } catch { return true; } });
  await sleep(1000); // it lets go of its lock last
}
/** An order that changes nothing: what IMPEX answers to its own page, and to a program that has read the sign-in code. */
const fromThePage = async () => Number(await ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('fetch("/v1/halt", { method: "POST", headers: { authorization: "Bearer " + localStorage.getItem("impex.token") }, body: JSON.stringify({ on: false }) }).then((r) => r.status)');`));
const readCode = () => /^IMPEX_API_TOKEN=(\S+)/m.exec(fs.readFileSync(path.join(copy, ".env"), "utf8"))?.[1]; // it may be one that IMPEX made
const fromAProgram = async () => (await fetch(`${base()}/v1/halt`, { method: "POST", headers: { authorization: `Bearer ${readCode()}` }, body: '{"on":false}' })).status;
/** The window gives an order at once: nothing had to be handed over first. */
async function windowIsKnown(after: string): Promise<void> {
  const [before, page, program] = [count("window_introduced"), await fromThePage(), await fromAProgram()];
  expect(page === 200 && program === 403 && count("window_introduced") === before, `${after}: IMPEX answered its page with ${page} and a program with ${program}, and the key was handed over ${count("window_introduced") - before} times`);
}

const LAST_WEEK = new Date(Math.floor(Date.now() / 1000) * 1000 - 7 * 86_400_000);
const READ = ["src/desktop/electron/icon.ico", "src/http/web/app.css"].map((f) => path.join(copy, f)); // of the window's folder and of its page's

let size: { width: number; height: number } | undefined; // what the window was resized to, for the step that opens it again
const steps: Array<[string, () => Promise<string>]> = [
  ["its old process number belongs to another program now", async () => {
    for (const f of READ) fs.utimesSync(f, LAST_WEEK, LAST_WEEK);
    const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "impex.lock"), JSON.stringify({ pid: other.pid, startedAt: new Date(Date.now() - 30_000).toISOString() }));
    theWindow = openWindow(true);
    ask = await mainProcess();
    await ask(`globalThis.told = []; const show = electron.Notification.prototype.show;
      electron.Notification.prototype.show = function () { const n = { body: this.body, then: "nothing" }; told.push(n); this.on("show", () => { n.then = "shown"; }); this.on("failed", (_e, why) => { n.then = "failed: " + why; }); return show.call(this); };`);
    const s = await back(90);
    expect(running(other.pid!), "the other program was ended");
    other.kill();
    expect(count("start_refused") === 0, "the start was refused");
    await windowIsKnown("started by its window");
    return `up after ${s} s, the other program was left alone`;
  }],
  ["killed", async () => { const s = await back(60, kill()); await windowIsKnown("started again by its window"); return `back after ${s} s`; }],
  ["a link that only begins like IMPEX's address, in the app and in the console it opens", async () => {
    const elsewhere = http.createServer((_q, r) => r.end("not IMPEX"));
    await new Promise<void>((r) => elsewhere.listen(0, "127.0.0.1", () => r()));
    const link = `${base()}@127.0.0.1:${(elsewhere.address() as net.AddressInfo).port}/`;
    const windows = async () => (await ask('return electron.BrowserWindow.getAllWindows().map((w) => w.webContents.getURL().replace(/#.*/, ""));')) as string[];
    const inWindow = (page: string, code: string) => ask(`return electron.BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().replace(/#.*/, "") === ${JSON.stringify(base() + page)}).webContents.executeJavaScript(${JSON.stringify(`${code}; 0`)}, true);`);
    try {
      await ask("globalThis.browser = []; electron.shell.openExternal = async (url) => { browser.push(url); };");
      for (const page of ["/", "/console"]) {
        if (page === "/console") {
          await inWindow("/", 'window.open("/console")');
          await until("the console is open", 20, async () => (await windows()).includes(`${base()}/console`));
        }
        const before = await windows();
        await ask("browser.length = 0;");
        await inWindow(page, `window.open(${JSON.stringify(link)}); location.href = ${JSON.stringify(link)}`);
        await until(`the link on ${page} went to the browser, twice`, 10, async () => ((await ask("return browser;")) as string[]).filter((u) => u === link).length === 2);
        expect((await windows()).join() === before.join(), "a page from elsewhere is open in IMPEX's window");
      }
      return "opened in the browser, not in a window of IMPEX";
    } finally {
      elsewhere.close();
      await ask('electron.BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith("/console")).forEach((w) => w.destroy());');
    }
  }],
  ["a site that IMPEX published, open in a window of the app", async () => {
    fs.mkdirSync(path.join(data, "sites", "shop"), { recursive: true });
    fs.writeFileSync(path.join(data, "sites", "shop", "index.html"), `<!doctype html><title>shop</title><script>fetch("/v1/halt", { method: "POST", mode: "no-cors", body: '{"on":false}' })</script>`);
    await ask('globalThis.sent = []; electron.session.defaultSession.webRequest.onSendHeaders((d) => { sent.push([d.method, new URL(d.url).pathname, d.frame?.origin ?? "", "x-impex-proof" in d.requestHeaders]); });');
    await ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('void window.open("/sites/shop/")');`);
    const from = async (own: boolean) => ((await ask("return sent;")) as Array<[string, string, string, boolean]>).filter(([method, route, origin]) => (own ? origin === base() : origin === "null" && method === "POST" && route === "/v1/halt"));
    await until("the site has asked IMPEX for something", 20, async () => (await from(false)).length > 0);
    await until("the app's page has asked too", 30, async () => (await from(true)).some(([, route]) => route.startsWith("/v1/")));
    expect((await from(false)).every(([, , , key]) => !key), "the site's request shows the window's key");
    expect((await from(true)).filter(([, route]) => route.startsWith("/v1/")).every(([, , , key]) => key), "the app's own page asked without the window's key");
    await ask('electron.BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes("/sites/")).forEach((w) => w.destroy()); electron.session.defaultSession.webRequest.onSendHeaders(null);');
    return "it has no key, the app's own page has";
  }],
  ["T3 Code: the tray names it, the button in the app's page opens its window, and without the internet the window says so", async () => {
    // T3 Code's real release in this window: scripts/check-t3code.cjs. Here the app itself is looked at, and nothing is downloaded.
    await ask('globalThis.realFetch = electron.net.fetch; electron.net.fetch = async () => { throw new Error("offline"); };');
    const t3 = "electron.BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith(\"T3 Code\"))";
    try {
      const entries = (await ask('return menus.flatMap((m) => m.items).find((i) => i.label === "T3 Code")?.submenu?.items.map((i) => i.label) ?? [];')) as string[];
      expect(entries.join(", ") === "Open T3 Code, Keep running in the background, Stop T3 Code now", `the tray's T3 Code menu has: ${entries.join(", ")}`);
      await until("the app's page shows the button", 30, async () => Boolean(await ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.getElementById("t3code-btn")?.hidden === false');`).catch(() => false)));
      await ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.getElementById("t3code-btn").click(); 0', true);`);
      await until("T3 Code's window is open", 20, async () => Boolean(await ask(`return Boolean(${t3});`)));
      const said = async () => String(await ask(`return ${t3}.webContents.executeJavaScript('document.getElementById("say")?.textContent ?? ""');`).catch(() => ""));
      await until("the window says that the download failed", 30, async () => /could not be downloaded\. Check the internet connection/.test(await said()));
      expect(Boolean(await ask(`return ${t3}.webContents.session !== electron.session.defaultSession;`)), "T3 Code's window uses IMPEX's own store");
      await ask(`${t3}.close();`);
      await until("its window is gone when closed, not hidden", 10, async () => !(await ask(`return Boolean(${t3});`)));
      return "no download, and the window says why";
    } finally {
      await ask(`${t3}?.destroy(); electron.net.fetch = globalThis.realFetch;`);
    }
  }],
  ["a wrong setting", async () => {
    settings("IMPEX_AUTONOMY=sometimes\n");
    kill();
    await until("two failed starts", 60, () => count("start_failed") >= 2);
    openWindow(false); // the icon is clicked
    const s = await until("the reason is on the screen", 45, async () => /IMPEX_AUTONOMY/.test(await screen()));
    await until("three failed starts in a row", 60, () => count("start_failed") >= 3);
    await sleep(3000);
    const [supported, told] = [await ask("return electron.Notification.isSupported();"), (await ask("return told;")) as Array<{ body: string; then: string }>];
    expect(!supported || told.length === 1, `${told.length} notifications instead of one`);
    const page = await screen();
    settings();
    return `the reason on the screen ${s} s after a click on the icon ("${page.slice(0, 160)}"); notification: ${supported ? `one, ${told[0]!.then}, "${told[0]!.body.slice(0, 120)}"` : "not possible on this machine"}; put right, back after ${await back(100)} s`;
  }],
  ["its port taken by another program right after an update", async () => {
    await until("this code is known as good", 100, () => fs.existsSync(path.join(data, "self-heal", "last-good.stamp")));
    const failures = count("start_failed");
    kill();
    const callers = new Set<net.Socket>();
    const holder = net.createServer((c) => { callers.add(c.on("error", () => {})); }); // takes every call and answers none
    while (!(await new Promise<boolean>((r) => { holder.once("error", () => r(false)).listen(port, "127.0.0.1", () => r(true)); }))) await sleep(100);
    const updated = path.join(copy, "src", "cli", "app.ts");
    fs.appendFileSync(updated, "// an update\n");
    await until("two failed starts", 150, () => count("start_failed") >= failures + 2); // two in ten minutes is what self-heal acts on
    expect(fs.readFileSync(updated, "utf8").endsWith("// an update\n"), "the update was undone: self-heal took a taken port for broken code");
    for (const c of callers) c.destroy();
    await new Promise((r) => holder.close(r));
    return `the update stayed, up ${await back(100)} s after the port was free`;
  }],
  ["\"Restart IMPEX\" in the tray", async () => {
    const [old, starts, refused] = [whichStart(), startedByWindow(), count("start_refused")];
    await tray("Restart IMPEX");
    const s = await back(100, old);
    await until("the restart helper is done", 60, () => /restart over: up/.test(fs.readFileSync(path.join(data, "relaunch-last.log"), "utf8")));
    expect(startedByWindow() === starts && count("start_refused") === refused, "the window started a second one beside the restart");
    await windowIsKnown("restarted by itself");
    return `back after ${s} s, one helper, no second copy, the window is known to it`;
  }],
  ["killed right after that, with the window closed to the tray", async () => {
    await ask("electron.BrowserWindow.getAllWindows()[0].close();");
    const visible = () => ask("return electron.BrowserWindow.getAllWindows()[0]?.isVisible() ?? false;");
    expect(!(await visible()), "the window did not close");
    const s = await back(130, kill());
    expect(!(await visible()), "the window came up by itself");
    await tray("Open IMPEX");
    await until("the window is open again", 10, async () => Boolean(await visible()));
    return `back after ${s} s, the window stayed closed until "Open IMPEX"`;
  }],
  ["another port and another sign-in code in .env, then \"Restart IMPEX\"", async () => {
    const [old, page] = [whichStart(), `${await screen()}, ${await signedIn()}`];
    expect(page === "app, true", `before that: ${page}`);
    [port, token] = [await freePort(), newCode()];
    settings();
    await tray("Restart IMPEX");
    const s = await back(100, old);
    await until("the page is signed in", 20, signedIn);
    await until("the restart helper is done", 60, () => /restart over: up/.test(fs.readFileSync(path.join(data, "relaunch-last.log"), "utf8")));
    return `the app is at the new address after ${s} s, signed in`;
  }],
  ["its sign-in code deleted from .env, and killed", async () => {
    token = "";
    settings();
    const s = await back(130, kill()); // the restart helper started this one: the window gives it a minute
    return `back after ${s} s with a code of its own making, signed in ${await until("the page is signed in", 30, signedIn)} s later`;
  }],
  ...(WINDOWS ? [] : [["it hangs, then \"Restart IMPEX\"", async () => { // a program cannot be stopped in its tracks like this on Windows
    const old = whichStart();
    process.kill(impex()!, "SIGSTOP");
    await tray("Restart IMPEX");
    return `back after ${await back(60, old)} s`;
  }] as [string, () => Promise<string>]]),
  ...(WINDOWS ? [["\"Start with Windows\" in the tray", async () => {
    const on = () => ask("return electron.app.getLoginItemSettings().launchItems.some((i) => i.enabled);");
    expect(!(await on()), "it is on already");
    await tray("Start with Windows");
    expect(Boolean(await on()), "a click did not switch it on");
    await tray("Start with Windows");
    expect(!(await on()), "a second click did not switch it off");
    return "on with a click, off with another";
  }] as [string, () => Promise<string>]] : []),
  ...diveSteps({ ask: (code) => ask(code), until, expect, tray, kill, data, live, shots: argument("shots") }).map(([name, run]) => [`Dive: ${name}`, run] as [string, () => Promise<string>]),
  ["its files are only read, then its own program is updated", async () => {
    const page = (code: string) => ask(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(code)});`);
    await page("window.stays = true");
    for (const f of READ) fs.utimesSync(f, new Date(), LAST_WEEK); // all that Windows notes down when a file is read, and reports as a change (E-1960)
    await sleep(6000);
    expect(theWindow!.exitCode === null, "it restarted because its files had been read");
    expect((await page("window.stays === true")) === true, "its page was loaded again because the files had been read");
    const pid = impex();
    fs.appendFileSync(path.join(copy, "src", "desktop", "electron", "keeper.cjs"), "// an update\n");
    letGo();
    const s = await until("the window ended to start again", 30, () => theWindow!.exitCode !== null);
    ask = await mainProcess();
    await until("the app is on the screen", 60, async () => (await screen()) === "app");
    expect(impex() === pid, "IMPEX was started again as well");
    await windowIsKnown("the window restarted");
    return `nothing happened; after the update it restarted within ${s} s, IMPEX ran on`;
  }],
  ["text size by its keys and from the page, and the window's place is written down (ADR-0528)", async () => {
    const main = `electron.BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(${JSON.stringify(base())}))`;
    const level = async () => Number(await ask(`return ${main}.webContents.getZoomLevel();`));
    expect(await level() === 0, `the text size is ${await level()} before anything was pressed`);
    await ask(`${main}.webContents.sendInputEvent({ type: "keyDown", keyCode: "=", modifiers: [${JSON.stringify(MAC ? "meta" : "control")}] });`);
    await until("the text is larger after Ctrl and plus", 10, async () => (await level()) === 0.5);
    await ask(`return ${main}.webContents.executeJavaScript('void window.open("impex://zoom/reset")', true);`);
    await until("the page's own button put the usual size back", 10, async () => (await level()) === 0);
    // Its place: moved and resized, it is written down within a second or two.
    await ask(`const w = ${main}; const b = w.getBounds(); w.setBounds({ x: b.x + 24, y: b.y + 24, width: 900, height: 640 });`);
    const now = (await ask(`return ${main}.getBounds();`)) as { width: number; height: number };
    const kept = async () => { try { return JSON.parse(String(await ask(`return require("node:fs").readFileSync(require("node:path").join(electron.app.getPath("userData"), "window-place.json"), "utf8");`))) as { width: number; height: number }; } catch { return undefined; } };
    await until("the window's place is on disk", 15, async () => { const k = await kept(); return k?.width === now.width && k.height === now.height; });
    size = now;
    return `larger, back, and ${now.width} x ${now.height} written down`;
  }],
  ["quit in the tray and opened again with the icon, while IMPEX runs on", async () => {
    const quit = 'setTimeout(() => menus.flatMap((m) => m.items).find((i) => i.label.startsWith("Quit the app")).click(), 500);';
    await ask(quit);
    letGo();
    await windowIsOver();
    expect(await fromAProgram() === 403, "without its window IMPEX takes orders from any program");
    const [pid, before] = [impex(), count("window_introduced")];
    theWindow = openWindow(true);
    ask = await mainProcess();
    await until("the app is on the screen", 60, async () => (await screen()) === "app");
    const s = await until("the new window is known to IMPEX", 30, async () => (await fromThePage()) === 200);
    expect(impex() === pid && count("window_introduced") === before + 1, `the key was handed over ${count("window_introduced") - before} times`);
    await windowIsKnown("after that");
    // It opens as large as it was closed (ADR-0528), when the step that resized it ran.
    if (size) {
      const b = (await ask(`return electron.BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(${JSON.stringify(base())})).getBounds();`)) as { width: number; height: number };
      expect(b.width === size.width && b.height === size.height, `the window was ${size.width} x ${size.height} when it was quit and opened ${b.width} x ${b.height}`);
    }
    return `known ${s} s after its page was open, a program is still refused${size ? ", and it is as large as it was" : ""}`;
  }],
  ["\"Quit the app\" in the tray", async () => {
    await ask(`setTimeout(() => menus.flatMap((m) => m.items).find((i) => i.label.startsWith("Quit the app")).click(), 500);`);
    letGo();
    await windowIsOver();
    await sleep(4000);
    expect(await healthy(), "IMPEX ended with its window");
    const pid = impex()!;
    kill();
    await sleep(75_000);
    expect(!(await healthy()) && !running(pid), "IMPEX was started again without a window");
    return "IMPEX ran on without it; killed then, it stayed stopped";
  }],
];

const only = argument("only"); // the first step opens the window, so it always runs; "Dive:" stands for all of Dive's, "a|b" for both
let failed = false;
try {
  copyCheckout();
  settings();
  for (const [name, run] of steps.filter(([n], i) => i === 0 || !only || only.split("|").some((o) => n.includes(o)))) {
    const at = Date.now();
    try {
      console.log(`PASS  ${name}: ${await run()} (${Math.round((Date.now() - at) / 1000)} s)`);
    } catch (e) {
      failed = true;
      console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : String(e)}`);
      console.log(`\nWhat IMPEX logged:\n${events().map((x) => `  ${x.event} ${x.error ?? ""} ${(x.detail ?? "").slice(0, 200)}`).slice(-40).join("\n")}`);
      try { console.log(`\nWhat IMPEX printed:\n${fs.readFileSync(output, "utf8").slice(-4000)}`); } catch { console.log("\nIMPEX printed nothing."); }
      break; // each step starts from where the one before ended
    }
  }
} finally {
  await ask("setTimeout(() => electron.app.exit(0), 500);").catch(() => {});
  letGo();
  const pid = impex();
  if (pid && running(pid)) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  await sleep(1000);
  await live.close();
  if (!WINDOWS) fs.rmSync(folder, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
