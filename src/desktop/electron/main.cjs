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
const { app, BrowserWindow, Menu, Tray, nativeTheme, shell, session, powerMonitor, Notification, nativeImage, net } = require("electron");
const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createAddress, createSettings } = require("./address.cjs");
const { watchFolder } = require("./changes.cjs");
const { createComfort } = require("./comfort.cjs");
const { installedAt, homeOf, NEWER } = require("./installed.cjs");
const { createKeeper, createOutput, helperAtWork, nodeProgram } = require("./keeper.cjs");
const { createDive } = require("./dive/dive.cjs");
const { createPhone } = require("./dive/phone/phone.cjs");
const { createT3Code } = require("./t3code/t3code.cjs");

const ROOT = path.resolve(__dirname, "../../..");
const HOME = homeOf(ROOT); // the person's settings, data and work
const WEB = path.join(ROOT, "src", "http", "web");
const SELF = __dirname;
const ICON = path.join(SELF, "icon.png");
const WINDOW_BACKGROUND = "#151515";
const arg = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : undefined; };

delete process.env.IMPEX_STARTED_BY; // opened by a program of IMPEX: the IMPEX this app starts is still his (ADR-0408)
const handedKey = process.env.IMPEX_WINDOW_KEY; // from the IMPEX that opened this app: its requests show it (address.cjs)
delete process.env.IMPEX_WINDOW_KEY; // no program this app starts finds it, but IMPEX

const INSTALLED = installedAt(ROOT); // the downloaded app (ADR-0412): its launcher starts and updates it
// The Mac app (ADR-0445) or the Linux app (ADR-0500) this window belongs to (src/desktop/mac/main.cjs): it is its own launcher.
const LINUX = process.platform === "linux";
const MAC = process.platform === "darwin" ? globalThis.impexMac : LINUX ? globalThis.impexLinux : undefined;
const STORE = Boolean(INSTALLED?.store); // from the Microsoft Store (ADR-0460): Windows knows the app by itself, and the Store updates it
const APP_ID = INSTALLED ? "IMPEX.App" : "IMPEX.Desktop";
if (process.platform !== "darwin" && !STORE) app.setAppUserModelId(APP_ID);
app.setName("IMPEX");
if (INSTALLED) app.setPath("userData", STORE ? path.join(HOME, "window") : path.join(app.getPath("appData"), "IMPEX-App")); // beside a checkout on the same PC it is an app of its own
nativeTheme.themeSource = "dark"; // a dark title bar to match the app

// ---------- IMPEX's settings, read each time (the token stays on this PC; it goes after "#" and is never sent) ----------
const setting = createSettings(path.join(HOME, ".env"));
const address = createAddress({ setting, key: handedKey });
const NODE = MAC?.node || arg("node") || process.env.IMPEX_NODE || "node";
const output = createOutput(path.join(app.getPath("userData"), "impex-output.log")); // what IMPEX prints when this app started it

// ---------- one app ----------
// `--key`: IMPEX only gives the open window its key; without an open window there is nothing to do.
if (!app.requestSingleInstanceLock(handedKey ? { key: handedKey } : {}) || process.argv.includes("--key")) { app.quit(); return; }
let win = null;
let tray = null;
let quitting = false;
let startupWake = false;
let opening = false; // the app's page is being loaded
let dead = false; // it could not be loaded: what is on the screen is an error page
let said = { state: "starting" }; // what the keeper said last
let waitingFor = ""; // what the waiting page says

// Opened again (the icon, the pet, the wake word): bring the window forward with the newest version of the app.
app.on("second-instance", (_e, argv, _folder, data) => {
  address.take(data?.key);
  if (argv.includes("--end")) return app.quit();
  if (argv.includes("--dive")) dive.open();
  else if (!argv.includes("--key")) openAgain(argv.includes("--wake"));
});
function openAgain(wake) {
  showWindow(wake);
  if (!wake && win && !win.isDestroyed() && atImpex(win.webContents.getURL())) win.webContents.reloadIgnoringCache();
}
const atImpex = (url) => address.owns(url);
// A right click, the window's place and text size (ADR-0528).
const comfort = createComfort({ electron: require("electron"), file: path.join(app.getPath("userData"), "window-place.json"), own: atImpex });

/** Start IMPEX. It runs on by itself when this app quits. */
function startImpex() {
  const out = output.open();
  try {
    const child = spawn(nodeProgram(NODE), [path.join(ROOT, "src", "cli", "app.ts")], {
      cwd: HOME, detached: true, stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, ...address.fresh(), IMPEX_NO_WINDOW: "1" },
    });
    child.unref();
    return child;
  } finally {
    if (typeof out === "number") fs.closeSync(out); // the child has its own
  }
}

/** Read from .env each time: it can move while this app runs. */
const dataDir = () => path.resolve(HOME, setting("IMPEX_DATA_DIR") || "data");
/** IMPEX is restarting itself. */
const restarting = () => helperAtWork(path.join(dataDir(), "relaunch-last.log"));

const TEXT = {
  starting: "Starting…",
  slow: "Still starting. This takes longer than usual…",
  failed: "IMPEX did not start. Trying again by itself…",
  down: "IMPEX stopped. It is started again…",
};
/** The app's page is open: it says itself when it has lost IMPEX, and what Michael typed in it stays. */
const appOpen = () => !dead && atImpex(win.webContents.getURL());

/** What the keeper found: open the app once IMPEX answers, and say on the waiting page what is going on until then. */
function showState(state) {
  said = state;
  if (state.state === "up" && !quitting) dive.up();
  if (quitting || !win || win.isDestroyed() || opening) return;
  if (appOpen()) {
    if (said.state === "up") void address.signedOut().then((out) => { if (out && !opening && appOpen()) openApp(true); }); // IMPEX has a new sign-in code
    return;
  }
  if (said.state === "up") return openApp();
  const text = said.why ? `${TEXT[said.state]}\n${said.why}` : TEXT[said.state];
  if (text === waitingFor) return;
  waitingFor = text;
  dead = false;
  win.loadURL(waitingPage(text)).catch(() => {}); // cut off by the next page
}

/** `again`: the page is open and has to sign in again. */
function openApp(again = false) {
  opening = true;
  dead = false;
  waitingFor = "";
  load(startupWake).then(() => { if (again && !win.isDestroyed()) win.webContents.reloadIgnoringCache(); }) // a new code after "#" alone does not load the page again
    .finally(() => { opening = false; });
  startupWake = false;
}

let notice = null; // kept, or a click on it does nothing once it is swept away
function notify(title, body, clicked = () => openAgain(false)) {
  if (quitting || !Notification.isSupported()) return;
  notice = new Notification({ title, body, icon: ICON });
  notice.on("click", clicked);
  notice.show();
}
const tellOwner = (why) => notify("IMPEX does not answer", `${why.split("\n")[0] || "It stops or does not start."} IMPEX keeps trying by itself.`);

// IMPEX Dive (ADR-0393): talks with the user about their screen and works on it, from anywhere, with its own keys.
const dive = createDive({ address, dataDir, tell: notify, closed: () => phone.end(), setUpPhone: () => phone.open() });
const phone = createPhone({ dataDir, dive: dive.phone, tell: notify }); // the same, seen and heard on the owner's iPhone (ADR-0457)
const DIVE_LINK = "impex://dive"; // the button in the app's page

// T3 Code (ADR-0491): the coding agents a person is signed in to, in a window of this app. Fetched on the first use, stopped when unused.
const t3code = createT3Code({ electron: { BrowserWindow, session, shell, net }, userData: app.getPath("userData"), icon: ICON, background: WINDOW_BACKGROUND, tell: notify });
const T3CODE_LINK = "impex://t3code"; // the button in the app's page

const keeper = createKeeper({ healthy: address.healthy, start: startImpex, restarting, why: output.lastWords, runs: output.runs, show: showState, tell: tellOwner });

/** The first line large enough to read, the rest (why) small; `text` is not trusted as HTML. */
function waitingPage(text) {
  const [first, ...rest] = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]).split("\n");
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:${WINDOW_BACKGROUND};color:#f3f1ef;font:15px system-ui;display:grid;place-items:center}div{text-align:center;max-width:34em;padding:0 1.5em}b{display:block;font-size:20px;margin-bottom:6px;color:#e25507}p{margin:.9em 0 0;font-size:13px;opacity:.75;line-height:1.45;overflow-wrap:anywhere}</style><div><b>IMPEX</b>${first}${rest.length ? `<p>${rest.join("<br>")}</p>` : ""}</div>`);
}

/** Without its window: asked for, or a Mac opened it as its user signed in. */
const startsHidden = () => process.argv.includes("--hidden") || (Boolean(MAC) && app.getLoginItemSettings().wasOpenedAtLogin);

function createWindow(wake) {
  const { maximized, ...at } = comfort.place(); // where it was closed, as large as it was
  win = new BrowserWindow({
    ...at, minWidth: 380, minHeight: 500,
    title: "IMPEX", icon: ICON, backgroundColor: WINDOW_BACKGROUND, autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: true, backgroundThrottling: false },
  });
  if (process.platform === "win32" && !STORE) {
    win.setAppDetails({
      appId: APP_ID,
      appIconPath: path.join(SELF, "shortcut.ico"),
      relaunchCommand: (INSTALLED ? [INSTALLED.launcher] : [process.execPath, SELF, '--node=' + NODE]).map((part) => '"' + part + '"').join(" "),
      relaunchDisplayName: "IMPEX",
    });
  }
  // A Linux desktop may show no tray icons (GNOME without an extension): what only the tray could do is in the window's menu there too.
  if (LINUX && INSTALLED) win.setMenu(Menu.buildFromTemplate([{ label: "IMPEX", submenu: [
    { label: "Open Dive", click: () => dive.open() },
    { label: "Check for updates", click: () => checkForUpdates(true) },
    { label: "Open when I sign in", type: "checkbox", checked: fs.existsSync(AUTOSTART), click: (i) => { try { signIn(i.checked); } catch (error) { notify("IMPEX", `That could not be set: ${error.message}`); } } },
    { type: "separator" },
    { label: "Quit IMPEX", accelerator: "Ctrl+Q", click: () => handOver("--end") },
  ] }]));
  else if (process.platform !== "darwin") win.removeMenu(); // a Mac has one menu for the app, with copy and paste in it
  // Maximizing shows a window: one that starts hidden is made large when it is first opened.
  win.once("ready-to-show", () => { if (startsHidden()) { if (maximized) win.once("show", () => win.maximize()); } else { if (maximized) win.maximize(); win.show(); } });
  comfort.remember(win);
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on("session-end", () => { quitting = true; keeper.stop(); }); // Windows is shutting down: IMPEX is not started again on the way
  // The app's page could not be loaded (IMPEX is gone or restarting): the waiting page says so, and the keeper goes on.
  win.webContents.on("did-fail-load", (_e, code, _d, url, mainFrame) => {
    if (code === -3 || !mainFrame || !atImpex(url)) return;
    dead = true;
    opening = false;
    showState(said.state === "up" ? { state: "down" } : said);
    setTimeout(() => void keeper.now(), 2000);
  });
  win.webContents.on("before-input-event", () => { lastKey = Date.now(); });
  startupWake ||= wake;
  waitingFor = "";
  opening = dead = false;
  showState({ state: "starting" });
  void keeper.now();
}

async function load(wake) { if (win && !win.isDestroyed()) await win.loadURL(address.page(wake)).catch(() => {}); }

function showWindow(wake) {
  if (!win || win.isDestroyed()) return createWindow(wake);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (!atImpex(win.webContents.getURL())) startupWake ||= wake;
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
  if (relaunchWaiting && quiet() && !dive.isOpen() && !t3code.inUse()) {
    t3code.quit();
    const visible = win && !win.isDestroyed() && win.isVisible();
    quitting = true;
    Object.assign(process.env, address.given()); // the app that starts now goes on with the key IMPEX knows
    app.relaunch({ args: process.argv.slice(1).filter((a) => a !== "--hidden" && a !== "--dive").concat(visible ? [] : ["--hidden"]) });
    app.exit(0);
    return;
  }
  if (reloadWaiting && quiet() && win && !win.isDestroyed()) { reloadWaiting = false; win.webContents.reloadIgnoringCache(); }
}

function watch(dir, onChange) { try { watchFolder(dir, onChange); } catch { /* no watching: "Check for updates" still works */ } }

function autoRestartOn() { return /^(on|1|true|yes)$/i.test(setting("IMPEX_AUTO_RESTART")); }

function head() { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, windowsHide: true }).toString().trim(); } catch { return ""; } }
let runningHead = head(); // the code IMPEX was started on (or last restarted into)

/** Asks IMPEX to restart. "" when it does, else why not. */
async function restartImpex() {
  try {
    const answer = await address.ask("/v1/restart", { method: "POST", body: "{}" });
    return answer.ok ? "" : (await answer.json().catch(() => ({}))).error || `IMPEX answered with error ${answer.status}.`;
  } catch { return "IMPEX does not answer."; }
}

/** "Restart IMPEX" in the tray. It works without IMPEX's help too: one that hangs, or that may not restart itself (E-1725). "": it does. */
async function restartByHand() {
  const why = await restartImpex();
  return !why || restarting() || (await keeper.again()) ? "" : why;
}

/** Restarts IMPEX when there is new code for it. "": there is none, or not now; "restarted"; else why it did not. */
async function restartImpexIfNew(force) {
  const now = head();
  if (!now || now === runningHead) return "";
  const srcChanged = (() => { try { return execFileSync("git", ["diff", "--name-only", runningHead, now, "--", "src"], { cwd: ROOT, windowsHide: true }).toString().split("\n").some((f) => f && !f.startsWith("src/http/web/") && !f.startsWith("src/desktop/")); } catch { return true; } })();
  if (!srcChanged) { runningHead = now; return ""; }
  if (!force && powerMonitor.getSystemIdleTime() < 600) return ""; // only while Michael is away from the PC
  const why = await (force ? restartByHand() : restartImpex());
  if (why) return why;
  runningHead = now;
  return "restarted";
}

function publishPhoneUpdate(force = false) {
  if (!setting("IMPEX_WEB_PUBLISH_URL")) return;
  if (phoneUpdate) return phoneUpdate;
  phoneUpdate = (async () => {
    const health = await fetch(`${address.base()}/health`, { signal: AbortSignal.timeout(5000) });
    if (!health.ok) throw new Error("Could not check the desktop web version.");
    const { web } = await health.json();
    if (!web) throw new Error("The desktop did not report its web version.");
    if (!force && web === publishedWeb) return;
    await new Promise((resolve, reject) => {
      execFile(nodeProgram(NODE), [path.join(ROOT, "src", "cli", "publish-web.ts")], { cwd: ROOT, windowsHide: true, timeout: 55_000 }, (error, _stdout, stderr) => {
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

/** Leaves IMPEX to its launcher: `--after` brings the newest version and opens it, `--end` ends IMPEX as well. */
function handOver(...args) {
  if (MAC) { // the app is its own launcher: it ends IMPEX as it quits, and its next start brings the newest version
    if (!args.includes("--end")) app.relaunch({ args: process.argv.slice(1).filter((a) => a.startsWith("--") && a !== "--hidden") });
    quitting = true;
    return app.quit();
  }
  // The Store app's own launcher, not its address outside the package: a person can switch that off in Windows' settings.
  const file = STORE ? path.join(ROOT, "..", "IMPEX.exe") : INSTALLED.launcher;
  const child = spawn(file, args, { detached: true, stdio: "ignore", cwd: path.dirname(file) });
  child.once("error", (error) => notify("IMPEX is still running", `Its launcher did not start: ${error.message}`)); // the window stays: without it nothing could end IMPEX
  child.once("spawn", () => { quitting = true; app.quit(); });
  child.unref();
}
const update = () => handOver("--after", String(process.pid));

let offered = false; // once while the window runs: the next start brings the update anyway
/** The installed app: is there a newer release? Its launcher knows, and checks where it comes from. */
function lookForRelease(byHand) {
  if (STORE) return byHand && shell.openExternal("ms-windows-store://downloadsandupdates");
  const ask = MAC ? (_file, _args, _o, done) => void MAC.look().then((yes) => done(yes ? { code: NEWER } : null), done) : execFile;
  ask(INSTALLED.launcher, ["--check", "--quiet"], { timeout: 60_000 }, (error) => {
    if (error?.code === NEWER) {
      if (byHand) return update();
      if (!offered) notify("A new version of IMPEX is ready", "Click here to update now, or it comes the next time you start IMPEX.", update);
      offered = true;
    } else if (byHand) notify("IMPEX", error ? "Could not look for a new version. Check the internet connection." : "IMPEX is up to date.");
  });
}

async function checkForUpdates(byHand) {
  if (INSTALLED) return lookForRelease(byHand);
  reloadWaiting = true;
  const restart = await restartImpexIfNew(byHand);
  if (byHand) {
    lastKey = 0;
    applyWaiting();
    let body = restart === "restarted" ? "Updated: IMPEX restarted into its newest code." : restart ? `There is new code, but IMPEX did not restart into it: ${restart}` : "IMPEX is up to date.";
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
  const icon = nativeImage.createFromPath(ICON);
  tray = new Tray(LINUX ? icon.resize({ width: 24, height: 24 }) : MAC ? icon.resize({ width: 18, height: 18 }) : icon);
  tray.setToolTip("IMPEX");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open IMPEX", click: () => showWindow(false) },
    { label: "Open Dive", click: () => dive.open() },
    { label: "Use Dive from my iPhone", click: () => phone.open() },
    t3code.menu(),
    { label: "Check for updates", click: () => checkForUpdates(true) },
    { label: "Restart IMPEX", click: () => void restartByHand().then((why) => { if (why) notify("IMPEX did not restart", why); }) },
    { type: "separator" },
    STORE ? { label: "Start with Windows…", click: () => shell.openExternal("ms-settings:startupapps") }
      : LINUX ? { label: "Open when I sign in", type: "checkbox", enabled: Boolean(INSTALLED), checked: fs.existsSync(AUTOSTART), click: (i) => { try { signIn(i.checked); } catch (error) { notify("IMPEX", `That could not be set: ${error.message}`); } } }
        : { label: MAC ? "Open when I sign in" : "Start with Windows", type: "checkbox", checked: app.getLoginItemSettings(atLogin()).openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, ...atLogin() }) },
    ...(STORE ? [{ label: "Report a problem or an answer", click: () => shell.openExternal("https://github.com/MichaelHaber0/impex/issues/new") }] : []),
    { type: "separator" },
    INSTALLED ? { label: "Quit IMPEX", click: () => handOver("--end") } : { label: "Quit the app (IMPEX keeps running)", click: () => { quitting = true; app.quit(); } },
  ]));
  if (process.platform !== "darwin") tray.on("click", () => showWindow(false)); // there a click opens the menu
}
// A Linux desktop opens at sign-in what has a file in this folder; Electron's own switch does nothing there.
const AUTOSTART = path.join(app.getPath("home"), ".config", "autostart", "impex.desktop");
function signIn(on) {
  if (!on) return void fs.rmSync(AUTOSTART, { force: true });
  if (!INSTALLED || /[\n"\\`$]/.test(INSTALLED.launcher)) throw new Error("this IMPEX was not installed");
  fs.mkdirSync(path.dirname(AUTOSTART), { recursive: true });
  fs.writeFileSync(AUTOSTART, `[Desktop Entry]\nType=Application\nName=IMPEX\nExec="${INSTALLED.launcher}" --hidden\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`, { mode: 0o644 });
}
// Electron writes the arguments as they are: without quotes a folder with a space ("C:\\Users\\John Smith") ended the start at sign-in (GitHub 262).
const atLogin = () => (process.platform === "darwin" ? {} : INSTALLED ? { path: INSTALLED.launcher, args: ["--hidden"] } : { path: process.execPath, args: [`"${SELF}"`, `"--node=${NODE}"`, "--hidden"] });

// The app opens sign-in pages, links and its own console: IMPEX's own pages in an app window, the rest in the browser. In every window,
// also in one that such a page opened (E-1766).
app.on("web-contents-created", (_e, page) => {
  if (t3code.mine(page)) return t3code.guard(page); // T3 Code's pages stay at T3 Code's own address
  comfort.serve(page);
  page.setWindowOpenHandler(({ url }) => {
    if (comfort.zoomLink(page, url)) return { action: "deny" }; // the text size buttons in Settings
    if (url === DIVE_LINK && atImpex(page.getURL())) { dive.toggle(); return { action: "deny" }; }
    if (url === T3CODE_LINK && atImpex(page.getURL())) { t3code.open(); return { action: "deny" }; }
    if (atImpex(url)) return { action: "allow", overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, backgroundColor: WINDOW_BACKGROUND } };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  page.on("will-navigate", (e, url) => { if (!atImpex(url) && !url.startsWith("data:")) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
});

/** From IMPEX's own page to IMPEX. A site it published, a page in a frame and a page from elsewhere have another origin: they get no key. */
const fromOwnPage = ({ url, frame }) => { try { return atImpex(url) && Boolean(frame) && !frame.parent && atImpex(frame.origin); } catch { return false; } }; // the frame may be gone by now

app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeSendHeaders((d, go) => go({ requestHeaders: fromOwnPage(d) ? { ...d.requestHeaders, ...address.proof() } : d.requestHeaders }));
  session.defaultSession.webRequest.onHeadersReceived((d, go) => {
    if (fromOwnPage(d)) address.answered(Object.entries(d.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === "x-impex-window")?.[1]);
    go({});
  });
  // The microphone, notifications and the clipboard for IMPEX's own pages only.
  session.defaultSession.setPermissionRequestHandler((wc, perm, ok) => ok(atImpex(wc.getURL()) && ["media", "notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin) => atImpex(origin) && ["media", "notifications", "clipboard-sanitized-write", "clipboard-read"].includes(perm));
  makeTray();
  createWindow(process.argv.includes("--wake"));
  if (MAC) app.on("activate", () => showWindow(false)); // its icon in the Dock
  dive.start();
  phone.start();
  if (process.argv.includes("--dive")) dive.open();
  // A right click on IMPEX in the taskbar.
  if (process.platform === "win32") app.setUserTasks([{ ...(STORE ? { program: INSTALLED.launcher, arguments: "--dive" } : { program: process.execPath, arguments: `"${SELF}" --node="${NODE}" --dive` }), iconPath: path.join(SELF, "shortcut.ico"), iconIndex: 0, title: "Open Dive", description: "Talk to IMPEX about your screen" }]);
  watch(WEB, () => { reloadWaiting = true; applyWaiting(); publishPhoneInBackground(); });
  watch(SELF, () => { relaunchWaiting = true; applyWaiting(); });
  // IMPEX no longer restarts itself on every new commit: with several people and sessions committing in this checkout it
  // restarted again and again, in the middle of work. "Check for updates" in the tray still restarts it on demand;
  // IMPEX_AUTO_RESTART=on in .env brings the old behaviour back.
  setInterval(() => { applyWaiting(); if (autoRestartOn()) restartImpexIfNew(false); publishPhoneInBackground(); }, 30_000);
  if (INSTALLED) setInterval(() => lookForRelease(false), 6 * 3_600_000);
  if (win) { win.on("blur", applyWaiting); win.on("hide", applyWaiting); }
});
app.on("window-all-closed", (e) => e.preventDefault()); // the tray keeps the app
app.on("before-quit", () => { quitting = true; keeper.stop(); t3code.quit(); });
