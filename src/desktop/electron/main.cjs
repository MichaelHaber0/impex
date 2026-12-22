// IMPEX for PC (2026-11-26): the desktop app. One native window with IMPEX's app in it, an icon in the taskbar
// tray, and updates that arrive by themselves. It replaces the Edge "--app" window.
//   - It starts IMPEX (node src/cli/app.ts, no window of its own) when IMPEX is not running, then shows the app. While this
//     app runs, in the tray too, an IMPEX that did not start or that ended is started again (keeper.cjs, ADR-0381).
//   - Closing the window hides it to the tray: IMPEX keeps working and messaging. "Quit" in the tray ends the app.
//   - Updates: IMPEX's code lives in this checkout, and IMPEX, Claude or Michael change it. The app watches it:
//       a change to the app's pages (src/http/web)      -> the window reloads (when Michael is not typing in it)
//       a change to this desktop app (src/desktop)      -> the desktop app restarts itself
//       new code for IMPEX itself (a new commit in src) -> only when asked ("Check for updates"), or with IMPEX_AUTO_RESTART=on,
//                                                           when it restarts into it once the PC has been idle a while
//     "Check for updates" in the tray does all three now.
"use strict";
const { app, BrowserWindow, Menu, Tray, nativeTheme, shell, session, powerMonitor, Notification, nativeImage } = require("electron");
const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createKeeper, openOutput, lastWords } = require("./keeper.cjs");

const ROOT = path.resolve(__dirname, "../../..");
const WEB = path.join(ROOT, "src", "http", "web");
const SELF = __dirname;
const ICON = path.join(SELF, "icon.png");
const WINDOW_BACKGROUND = "#151515";
const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : undefined; };

const APP_ID = "IMPEX.Desktop";
app.setAppUserModelId(APP_ID);
app.setName("IMPEX");
nativeTheme.themeSource = "dark"; // a dark title bar to match the app

// ---------- settings from IMPEX's .env (the token stays on this PC; it goes after "#" and is never sent) ----------
function env() {
  const out = {};
  try {
    let text = fs.readFileSync(path.join(ROOT, ".env"));
    text = text[0] === 0xff && text[1] === 0xfe ? text.toString("utf16le") : text.toString("utf8");
    for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch { /* no .env: IMPEX will say what is missing */ }
  return out;
}
const E = env();
const PORT = Number(E.IMPEX_API_PORT) || 7700;
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = (E.IMPEX_API_TOKEN || "").trim();
const NODE = arg("node") || process.env.IMPEX_NODE || "node";
const DATA = path.resolve(ROOT, (process.env.IMPEX_DATA_DIR || E.IMPEX_DATA_DIR || "data").trim());
const OUTPUT = path.join(DATA, "window-start.log"); // what IMPEX prints when this app started it

// ---------- one app ----------
if (!app.requestSingleInstanceLock()) { app.quit(); return; }
let win = null;
let tray = null;
let quitting = false;
let startupWake = false;
let opening = false;

// Opened again (the icon, the pet, the wake word): bring the window forward with the newest version of the app.
app.on("second-instance", (_e, argv) => {
  const wake = argv.includes("--wake");
  showWindow(wake);
  if (!wake && win && !win.isDestroyed() && win.webContents.getURL().startsWith(BASE)) win.webContents.reloadIgnoringCache();
});

async function healthy() {
  try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
}

/** Start IMPEX. It runs on by itself when this app quits. */
function startImpex() {
  const out = openOutput(OUTPUT);
  try {
    const child = spawn(NODE, [path.join(ROOT, "src", "cli", "app.ts")], {
      cwd: ROOT, detached: true, stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, IMPEX_NO_WINDOW: "1" },
    });
    child.unref();
    return child;
  } finally {
    if (typeof out === "number") fs.closeSync(out); // the child has its own
  }
}

/** IMPEX is restarting itself: its helper writes a line at every step, and its longest silence is one wait of 90 s. */
function restarting() {
  try { return Date.now() - fs.statSync(path.join(DATA, "relaunch-last.log")).mtimeMs < 120_000; } catch { return false; }
}

const TEXT = { starting: "Starting…", down: "IMPEX stopped. It is started again…", failed: "IMPEX did not start. Trying again by itself…" };
let waitingFor = "";

/** What the keeper found: open the app once IMPEX answers, and say on the waiting page what is going on until then. */
function showState({ state, why }) {
  if (quitting || !win || win.isDestroyed() || opening) return;
  if (win.webContents.getURL().startsWith(BASE)) return; // the app is open, and says itself when it has lost IMPEX
  if (state === "up") {
    opening = true;
    waitingFor = "";
    load(startupWake).finally(() => { opening = false; });
    startupWake = false;
    return;
  }
  const text = why ? `${TEXT.failed}\n${why}` : TEXT[state];
  if (text === waitingFor) return;
  waitingFor = text;
  win.loadURL(waitingPage(text)).catch(() => {}); // cut off by the next page
}

const keeper = createKeeper({ healthy, start: startImpex, restarting, why: () => lastWords(OUTPUT), show: showState });

const appUrl = (wake) => `${BASE}/#token=${encodeURIComponent(TOKEN)}${wake ? "&wake=1" : ""}`;

/** The first line large enough to read, the rest (why) small; `text` is not trusted as HTML. */
function waitingPage(text) {
  const [first, ...rest] = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]).split("\n");
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:${WINDOW_BACKGROUND};color:#f3f1ef;font:15px system-ui;display:grid;place-items:center}div{text-align:center;max-width:34em;padding:0 1.5em}b{display:block;font-size:20px;margin-bottom:6px;color:#e25507}p{margin:.9em 0 0;font-size:13px;opacity:.75;line-height:1.45;overflow-wrap:anywhere}</style><div><b>IMPEX</b>${first}${rest.length ? `<p>${rest.join("<br>")}</p>` : ""}</div>`);
}

function createWindow(wake) {
  win = new BrowserWindow({
    width: 1180, height: 820, minWidth: 380, minHeight: 500,
    title: "IMPEX", icon: ICON, backgroundColor: WINDOW_BACKGROUND, autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true, backgroundThrottling: false },
  });
  if (process.platform === "win32") {
    win.setAppDetails({
      appId: APP_ID,
      appIconPath: path.join(SELF, "shortcut.ico"),
      relaunchCommand: [process.execPath, SELF, '--node=' + NODE].map((part) => '"' + part + '"').join(" "),
      relaunchDisplayName: "IMPEX",
    });
  }
  win.removeMenu();
  win.once("ready-to-show", () => { if (!process.argv.includes("--hidden")) win.show(); });
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  // The app opens sign-in pages, links and its own console: IMPEX's own pages in an app window, the rest in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(BASE)) return { action: "allow", overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, backgroundColor: WINDOW_BACKGROUND } };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(BASE) && !url.startsWith("data:")) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  // A page that failed to load (IMPEX restarting): try again shortly.
  win.webContents.on("did-fail-load", (_e, code, _d, url) => { if (code !== -3 && url.startsWith(BASE)) setTimeout(() => void load(false), 2000); });
  win.webContents.on("before-input-event", () => { lastKey = Date.now(); });
  startupWake ||= wake;
  waitingFor = "";
  showState({ state: "starting" });
  void keeper.now();
}

async function load(wake) { if (win && !win.isDestroyed()) await win.loadURL(appUrl(wake)).catch(() => {}); }

function showWindow(wake) {
  if (!win || win.isDestroyed()) return createWindow(wake);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (!win.webContents.getURL().startsWith(BASE)) startupWake ||= wake;
  else if (wake) void load(true); // the wake word: open listening
  void keeper.now(); // when IMPEX is gone, the click brings it back at once
}

// ---------- updates ----------
let lastKey = 0;
let reloadWaiting = false;
let relaunchWaiting = false;
let publishedWeb;
let phoneUpdate;
const quiet = () => !win || win.isDestroyed() || !win.isVisible() || !win.isFocused() || Date.now() - lastKey > 45_000;

function applyWaiting() {
  if (quitting) return;
  if (relaunchWaiting && quiet()) {
    const visible = win && !win.isDestroyed() && win.isVisible();
    quitting = true;
    app.relaunch({ args: process.argv.slice(1).filter((a) => a !== "--hidden").concat(visible ? [] : ["--hidden"]) });
    app.exit(0);
    return;
  }
  if (reloadWaiting && quiet() && win && !win.isDestroyed()) { reloadWaiting = false; win.webContents.reloadIgnoringCache(); }
}

function watch(dir, onChange) {
  let t = null;
  try {
    fs.watch(dir, { recursive: true }, (_ev, file) => {
      if (!file || /(^|[\\/])\.|~$|\.tmp$/.test(String(file))) return;
      clearTimeout(t);
      t = setTimeout(onChange, 1500); // a save is often several writes
    });
  } catch { /* no watching: "Check for updates" still works */ }
}

function autoRestartOn() { return /^(on|1|true|yes)$/i.test(String(process.env.IMPEX_AUTO_RESTART || env().IMPEX_AUTO_RESTART || "").trim()); }

function head() { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, windowsHide: true }).toString().trim(); } catch { return ""; } }
let runningHead = head(); // the code IMPEX was started on (or last restarted into)

async function restartImpexIfNew(force) {
  const now = head();
  if (!now || now === runningHead) return false;
  const srcChanged = (() => { try { return execFileSync("git", ["diff", "--name-only", runningHead, now, "--", "src"], { cwd: ROOT, windowsHide: true }).toString().split("\n").some((f) => f && !f.startsWith("src/http/web/") && !f.startsWith("src/desktop/")); } catch { return true; } })();
  if (!srcChanged) { runningHead = now; return false; }
  if (!force && powerMonitor.getSystemIdleTime() < 600) return false; // only while Michael is away from the PC
  try {
    await fetch(`${BASE}/v1/restart`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(5000) });
    runningHead = now;
    return true;
  } catch { return false; }
}

function publishPhoneUpdate(force = false) {
  if (!(process.env.IMPEX_WEB_PUBLISH_URL || env().IMPEX_WEB_PUBLISH_URL)) return;
  if (phoneUpdate) return phoneUpdate;
  phoneUpdate = (async () => {
    const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
    if (!health.ok) throw new Error("Could not check the desktop web version.");
    const { web } = await health.json();
    if (!web) throw new Error("The desktop did not report its web version.");
    if (!force && web === publishedWeb) return;
    await new Promise((resolve, reject) => {
      execFile(NODE, [path.join(ROOT, "src", "cli", "publish-web.ts")], { cwd: ROOT, windowsHide: true, timeout: 55_000 }, (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || "The phone update did not finish."));
        else resolve();
      });
    });
    publishedWeb = web;
  })().catch((error) => {
    publishedWeb = undefined;
    throw error;
  }).finally(() => { phoneUpdate = null; });
  return phoneUpdate;
}

function publishPhoneInBackground() {
  publishPhoneUpdate()?.catch((error) => console.warn(`IMPEX phone update: ${error.message}`));
}

async function checkForUpdates(byHand) {
  reloadWaiting = true;
  const restarted = await restartImpexIfNew(byHand);
  if (byHand) {
    lastKey = 0;
    applyWaiting();
    let body = restarted ? "Updated: IMPEX restarted into its newest code." : "IMPEX is up to date.";
    const update = publishPhoneUpdate(true);
    if (update) {
      try { await update; body += " The iPhone web app is up to date."; }
      catch { body += " The iPhone update will retry automatically."; }
    }
    if (Notification.isSupported()) new Notification({ title: "IMPEX", body, icon: ICON }).show();
  }
}

// ---------- tray ----------
function makeTray() {
  tray = new Tray(nativeImage.createFromPath(ICON));
  tray.setToolTip("IMPEX");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open IMPEX", click: () => showWindow(false) },
    { label: "Check for updates", click: () => checkForUpdates(true) },
    { label: "Restart IMPEX", click: () => fetch(`${BASE}/v1/restart`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: "{}" }).catch(() => {}) },
    { type: "separator" },
    { label: "Start with Windows", type: "checkbox", checked: app.getLoginItemSettings({ args: loginArgs() }).openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, path: process.execPath, args: loginArgs() }) },
    { type: "separator" },
    { label: "Quit the app (IMPEX keeps running)", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", () => showWindow(false));
}
const loginArgs = () => [SELF, `--node=${NODE}`, "--hidden"];

app.whenReady().then(() => {
  // The microphone, notifications and the clipboard for IMPEX's own pages only.
  session.defaultSession.setPermissionRequestHandler((wc, perm, ok) => ok(wc.getURL().startsWith(BASE) && ["media", "notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin) => String(origin || "").startsWith(BASE) && ["media", "notifications", "clipboard-sanitized-write", "clipboard-read"].includes(perm));
  makeTray();
  createWindow(process.argv.includes("--wake"));
  watch(WEB, () => { reloadWaiting = true; applyWaiting(); publishPhoneInBackground(); });
  watch(SELF, () => { relaunchWaiting = true; applyWaiting(); });
  // IMPEX no longer restarts itself on every new commit: with several people and sessions committing in this checkout it
  // restarted again and again, in the middle of work. "Check for updates" in the tray still restarts it on demand;
  // IMPEX_AUTO_RESTART=on in .env brings the old behaviour back.
  setInterval(() => { applyWaiting(); if (autoRestartOn()) restartImpexIfNew(false); publishPhoneInBackground(); }, 30_000);
  if (win) { win.on("blur", applyWaiting); win.on("hide", applyWaiting); }
});
app.on("window-all-closed", (e) => e.preventDefault()); // the tray keeps the app
app.on("before-quit", () => { quitting = true; keeper.stop(); });
