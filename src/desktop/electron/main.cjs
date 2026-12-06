// IMPEX for PC: a native window and tray icon for the running application.
// Opening the app starts IMPEX if needed. Closing the window hides it to the tray.
// File changes can publish the phone's web app, but only the operator restarts IMPEX.
"use strict";
const { app, BrowserWindow, Menu, Tray, nativeTheme, shell, session, Notification, nativeImage } = require("electron");
const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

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

// ---------- one app ----------
if (!app.requestSingleInstanceLock()) { app.quit(); return; }
let win = null;
let tray = null;
let quitting = false;
let startupInProgress = false;
let startupChild = null;
let startupRetry;
let startupWake = false;

// Opened again (the icon, the pet, the wake word): bring the window forward with the newest version of the app.
app.on("second-instance", (_e, argv) => {
  const wake = argv.includes("--wake");
  showWindow(wake);
});

async function healthy() {
  try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
}

/** Start IMPEX when it is not running. It runs on by itself; this app only shows it. */
async function ensureImpex() {
  if (await healthy()) return true;
  if (!startupChild) {
    const child = spawn(NODE, [path.join(ROOT, "src", "cli", "app.ts")], {
      cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true, env: { ...process.env, IMPEX_NO_WINDOW: "1" },
    });
    startupChild = child;
    const clearChild = () => { if (startupChild === child) startupChild = null; };
    child.once("error", clearChild);
    child.once("exit", clearChild);
    child.unref();
  }
  for (let i = 0; i < 120; i++) {
    if (await healthy()) return true;
    if (!startupChild) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function openWhenReady(wake) {
  startupWake ||= wake;
  if (startupInProgress || quitting) return;
  startupInProgress = true;
  clearTimeout(startupRetry);
  startupRetry = undefined;
  const window = win;
  try {
    await window.loadURL(waitingPage("Starting…"));
    if (await ensureImpex()) {
      if (!quitting && window === win && !window.isDestroyed()) load(startupWake);
      startupWake = false;
      return;
    }
  } catch (error) {
    console.warn(`IMPEX startup: ${error.message}`);
  } finally {
    startupInProgress = false;
  }
  if (quitting || window !== win || window.isDestroyed()) return;
  void window.loadURL(waitingPage("IMPEX hasn’t connected yet. Reopen IMPEX to retry startup.")).catch(() => {});

  // A slow startup or an independently restarted backend can still become ready.
  const reconnect = async () => {
    const retry = startupRetry;
    if (quitting || window !== win || window.isDestroyed() || startupInProgress) return;
    const ready = await healthy();
    if (quitting || window !== win || window.isDestroyed() || retry !== startupRetry) return;
    if (ready) {
      startupRetry = undefined;
      load(startupWake);
      startupWake = false;
    } else {
      startupRetry = setTimeout(reconnect, 2000);
    }
  };
  startupRetry = setTimeout(reconnect, 2000);
}

const appUrl = (wake) => `${BASE}/#token=${encodeURIComponent(TOKEN)}${wake ? "&wake=1" : ""}`;

function waitingPage(text) {
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:${WINDOW_BACKGROUND};color:#f3f1ef;font:15px system-ui;display:grid;place-items:center}div{text-align:center}b{display:block;font-size:20px;margin-bottom:6px;color:#e25507}</style><div><b>IMPEX</b>${text}</div>`);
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
  win.webContents.on("did-fail-load", (_e, code, _d, url) => { if (code !== -3 && url.startsWith(BASE)) setTimeout(() => load(false), 2000); });
  void openWhenReady(wake);
}

function load(wake) { if (win && !win.isDestroyed()) void win.loadURL(appUrl(wake)).catch(() => {}); }

function showWindow(wake) {
  if (!win || win.isDestroyed()) return createWindow(wake);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (!win.webContents.getURL().startsWith(BASE)) void openWhenReady(wake);
  else if (wake) load(true); // the wake word: open listening
}

// ---------- updates ----------
let publishedWeb;
let phoneUpdate;

function watch(dir, onChange) {
  let t = null;
  try {
    fs.watch(dir, { recursive: true }, (_ev, file) => {
      if (!file || /(^|[\\/])\.|~$|\.tmp$/.test(String(file))) return;
      clearTimeout(t);
      t = setTimeout(onChange, 1500); // a save is often several writes
    });
  } catch { /* the periodic check can still publish phone updates */ }
}

function head() { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, windowsHide: true }).toString().trim(); } catch { return ""; } }
let runningHead = head();

function backendUpdateAvailable() {
  const now = head();
  if (!now || now === runningHead) return false;
  try {
    const files = execFileSync("git", ["diff", "--name-only", runningHead, now, "--", "src"], { cwd: ROOT, windowsHide: true }).toString().split("\n");
    return files.some((file) => file && !file.startsWith("src/http/web/") && !file.startsWith("src/desktop/"));
  } catch {
    return true;
  }
}

async function requestImpexRestart() {
  const revision = head();
  const res = await fetch(`${BASE}/v1/restart`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(5000),
  });
  if (res.ok) runningHead = revision;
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

async function checkForUpdates() {
  const pending = backendUpdateAvailable();
  if (win && !win.isDestroyed() && win.webContents.getURL().startsWith(BASE)) win.webContents.reloadIgnoringCache();
  let body = pending ? 'New IMPEX code is available. Choose "Restart IMPEX" when ready.' : "No new IMPEX backend code.";
  const update = publishPhoneUpdate(true);
  if (update) {
    try { await update; body += " The iPhone web app is up to date."; }
    catch { body += " The iPhone update will retry automatically."; }
  }
  if (Notification.isSupported()) new Notification({ title: "IMPEX", body, icon: ICON }).show();
}

// ---------- tray ----------
function makeTray() {
  tray = new Tray(nativeImage.createFromPath(ICON));
  tray.setToolTip("IMPEX");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open IMPEX", click: () => showWindow(false) },
    { label: "Check for updates", click: () => checkForUpdates() },
    { label: "Restart IMPEX", click: () => requestImpexRestart().catch(() => {}) },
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
  watch(WEB, publishPhoneInBackground);
  setInterval(publishPhoneInBackground, 30_000);
});
app.on("window-all-closed", (e) => e.preventDefault()); // the tray keeps the app
app.on("before-quit", () => { quitting = true; });
