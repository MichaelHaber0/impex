// T3 Code inside IMPEX (ADR-0491), tried for real: the real Electron, T3 Code's real release from GitHub, its real server and page.
// No coding agent is signed in and no model is asked: what is looked at is the download, the window, what stays apart, and the memory.
//
//   <electron> scripts/check-t3code.cjs [--out=<file for the numbers>] [--no-compare]        on Linux: xvfb-run -a npx electron --no-sandbox scripts/check-t3code.cjs
//
// It downloads about 200 MB into a temporary folder and removes it at the end. .github/workflows/t3code.yml runs it on GitHub's Windows,
// Mac and Linux. Run by Electron itself: its main program is this file.
"use strict";
const { app, BrowserWindow, session, shell, net } = require("electron");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createT3Code, PARTITION } = require("../src/desktop/electron/t3code/t3code.cjs");
const { RELEASE, installed } = require("../src/desktop/electron/t3code/release.cjs");
const { processes, atWork, serverEnv, freePort } = require("../src/desktop/electron/t3code/server.cjs");

const WINDOWS = process.platform === "win32";
const argument = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-t3code-check-"));
app.setPath("userData", path.join(folder, "profile"));

const steps = [];
const numbers = { system: `${process.platform}-${process.arch}`, t3code: RELEASE.version };
function step(name, ok, detail = "") {
  steps.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
async function until(what, ms, every = 500) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const got = await what().catch(() => undefined);
    if (got) return got;
  }
  return undefined;
}

/** `[{ pid, ppid, kb, name }]`: what every program holds in memory (its working set). */
function memoryList() {
  const [file, args] = WINDOWS
    ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, [math]::Round($_.WorkingSetSize / 1024), $_.Name }"]]
    : ["ps", ["-axo", "pid=,ppid=,rss=,comm="]];
  return new Promise((resolve, reject) => execFile(file, args, { windowsHide: true, maxBuffer: 1 << 24 }, (error, out) => {
    if (error) return reject(error);
    resolve(out.split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], kb: +m[3], name: m[4].split(/[\\/]/).pop() })));
  }));
}
/** The megabytes of a program and everything below it. */
async function treeMB(root) {
  const list = await memoryList();
  const below = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const p of list) if (below.has(p.ppid) && !below.has(p.pid)) { below.add(p.pid); grew = true; } }
  return Math.round(list.filter((p) => below.has(p.pid)).reduce((sum, p) => sum + p.kb, 0) / 1024);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** This app's own programs, in megabytes, and how many pages it draws. */
const appMemory = () => { const m = app.getAppMetrics(); return { mb: Math.round(m.reduce((s, p) => s + p.memory.workingSetSize, 0) / 1024), pages: m.filter((p) => p.type === "Tab").length }; };

const t3Window = () => BrowserWindow.getAllWindows().find((w) => w.webContents.session === session.fromPartition(PARTITION));
const inPage = (code) => t3Window().webContents.executeJavaScript(code, true);

/**
 * The same download started without IMPEX's settings, for the comparison: as T3 Code's own command line starts it (`npx t3 serve`), or,
 * with `exe`, the server's program straight with Node's usual heap.
 */
async function ownWay(home, exe, small = false) {
  const port = await freePort(3790, 5);
  const env = { ...serverEnv(process.env, home) };
  if (!small) delete env.NODE_OPTIONS;
  const serve = ["serve", "--host", "127.0.0.1", "--port", String(port), "--no-browser", os.homedir()];
  const child = exe ? spawn(exe, serve, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    : spawn(WINDOWS ? "npx.cmd" : "npx", ["-y", `t3@${RELEASE.version}`, ...serve], { env, stdio: ["ignore", "pipe", "pipe"], shell: WINDOWS, windowsHide: true, detached: !WINDOWS });
  let said = "";
  child.stdout.on("data", (c) => { said += c; });
  child.stderr.on("data", (c) => { said += c; });
  try {
    if (!(await until(async () => /server is ready/.test(said), 180_000))) return undefined;
    await sleep(25_000);
    const mb = await treeMB(child.pid);
    if (!mb) console.log(`     (it ended: ${said.replace(/token=\S+|Token: \S+/g, "").trim().split("\n").slice(-3).join(" | ").slice(0, 400)})`);
    return mb;
  } finally {
    if (WINDOWS) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); else if (exe) child.kill("SIGTERM"); else try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ }
    await until(async () => child.exitCode !== null || child.signalCode, 15_000);
  }
}

async function main() {
  const opened = [];
  shell.openExternal = async (url) => { opened.push(url); };
  const t3 = createT3Code({ electron: { BrowserWindow, session, shell, net }, userData: app.getPath("userData"), icon: path.join(__dirname, "..", "src", "desktop", "electron", "icon.png"), idleMs: 6_000, lookMs: 2_000 });
  app.on("web-contents-created", (_e, page) => { if (t3.mine(page)) t3.guard(page); });
  // IMPEX's own window stands here already when T3 Code is opened: what Electron holds for any window is not T3 Code's.
  const impex = new BrowserWindow({ width: 800, height: 600, webPreferences: { sandbox: true } });
  await impex.loadURL("data:text/html,<title>IMPEX</title>IMPEX");
  await sleep(5_000);
  const before = appMemory();

  // ---- the first opening: download, start, sign in
  const t0 = Date.now();
  t3.open();
  const shown = await until(async () => t3.server.origin() && t3Window()?.webContents.getURL().startsWith(t3.server.origin()) && !/\/pair/.test(t3Window().webContents.getURL()) && (await inPage("document.body.innerText.length > 40")), 20 * 60_000, 1000);
  const waitingWords = shown ? "" : await inPage('document.getElementById("say")?.textContent ?? document.title').catch(() => "");
  step("the first opening downloads T3 Code, checks it, starts it and shows its page signed in", Boolean(shown), shown ? `${Math.round((Date.now() - t0) / 1000)} s with the download` : waitingWords);
  if (!shown) return;
  numbers.firstOpenSeconds = Math.round((Date.now() - t0) / 1000);
  const words = String(await inPage("document.body.innerText.slice(0, 300)")).replace(/\s+/g, " ");
  step("the page is T3 Code's own", /agent|thread|project/i.test(words), words.slice(0, 120));

  // ---- apart from IMPEX
  const origin = t3.server.origin();
  const own = await session.fromPartition(PARTITION).cookies.get({ url: origin });
  const inImpex = await session.defaultSession.cookies.get({ url: origin });
  step("its sign-in lives in T3 Code's own store, not in IMPEX's", own.length > 0 && inImpex.length === 0, `${own.length} there, ${inImpex.length} in IMPEX's`);
  await inPage('location.href = "https://example.com/elsewhere"; 0').catch(() => {});
  await sleep(1500);
  step("its window does not leave T3 Code's address; the link goes to the browser", t3Window().webContents.getURL().startsWith(origin) && opened.includes("https://example.com/elsewhere"), opened.join(" "));
  const listening = await fetch(`${origin}/`).then((r) => r.status, () => 0);
  step("the server listens on this computer only", listening === 200 && new URL(origin).hostname === "127.0.0.1", origin);

  // ---- memory while open and unused
  await sleep(20_000);
  const pid = t3.server.pid();
  const list = await processes();
  const foreign = atWork(list, pid).map((p) => p.name);
  step("with no agent at work, nothing but T3 Code itself runs below the server (or it would never be stopped)", foreign.length === 0, foreign.join(", "));
  numbers.serverMB = await treeMB(pid);
  const open = appMemory();
  numbers.windowMB = open.mb - before.mb;
  step("memory while open and unused", true, `server ${numbers.serverMB} MB, its window in IMPEX ${numbers.windowMB} MB`);

  // ---- closed: the page's memory comes back at once, the server's after the wait
  t3Window().close();
  const pageGone = await until(async () => appMemory().pages <= before.pages, 15_000);
  step("closing the window ends its page", Boolean(pageGone), `${appMemory().mb - before.mb} MB left of the window`);
  const stopped = await until(async () => !t3.server.running() && !alive(pid), 60_000);
  step("the unused server is stopped by itself after the wait (6 s here, 10 minutes in IMPEX)", Boolean(stopped));
  numbers.stoppedMB = stopped ? 0 : await treeMB(pid);

  // ---- again: no download, a fresh sign-in
  const t1 = Date.now();
  t3.open();
  const again = await until(async () => t3.server.origin() && t3Window()?.webContents.getURL().startsWith(t3.server.origin()) && !/\/pair/.test(t3Window().webContents.getURL()) && (await inPage("document.body.innerText.length > 40")), 120_000);
  numbers.reopenSeconds = Math.round((Date.now() - t1) / 1000);
  step("opened again it starts from the disk and is signed in", Boolean(again), `${numbers.reopenSeconds} s`);
  // a second window on a server that runs: signed in with a fresh one-time address
  const second = await t3.server.pair().then((url) => /^http:\/\/127\.0\.0\.1:\d+\/pair#token=/.test(url), () => false);
  step("a running server gives a fresh one-time address", second);
  await t3.stop();
  step("\"Stop T3 Code now\" ends window and server", !t3.isOpen() && !t3.server.running());

  // ---- next to T3 Code's own start
  if (!process.argv.includes("--no-compare")) {
    const plain = await ownWay(t3.home, installed(t3.home)).catch(() => undefined);
    if (plain) { numbers.usualHeapMB = plain; step("the server with Node's usual heap, no window connected", true, `${plain} MB`); }
    const small = await ownWay(t3.home, installed(t3.home), true).catch(() => undefined);
    if (small) { numbers.smallHeapMB = small; step("the server with IMPEX's small young heap, no window connected", true, `${small} MB`); }
    const usual = await ownWay(t3.home).catch(() => undefined); // last: its launcher can leave the server behind when it is ended
    if (usual) { numbers.ownStartMB = usual; step("`npx t3 serve` as T3 Code's README starts it, same version, for comparison, no window connected", true, `${usual} MB`); }
    else console.log("     (T3 Code's own start could not be measured here)");
  }
}

app.on("window-all-closed", (e) => e.preventDefault());
app.whenReady().then(main).catch((error) => step("the check itself", false, error.stack)).finally(async () => {
  const failed = steps.filter((s) => !s.ok).length;
  console.log(`\n${JSON.stringify(numbers)}`);
  console.log(`${steps.length - failed} of ${steps.length} steps passed`);
  const out = argument("out");
  if (out) fs.writeFileSync(out, JSON.stringify({ numbers, steps }, null, 2));
  await sleep(1500);
  try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* a file still held on Windows */ }
  app.exit(failed || steps.length < 3 ? 1 : 0);
});
