// IMPEX for Mac (ADR-0445) and for Linux (ADR-0500): what is inside IMPEX.app, and on Linux inside /opt/IMPEX or the unpacked folder. It fetches the newest IMPEX into ~/Library/IMPEX, looks for a newer one at every start,
// sees that it runs, else goes back, and then becomes IMPEX's window (src/desktop/electron/main.cjs of the version that is installed).
// The app itself never changes: macOS would ask for a permission, and on Linux it belongs to the system, so everything that is renewed lies
// outside it (on Linux in ~/.local/share/IMPEX).
//   --hidden             opens without its window
//   --check              ends with 10 when there is a newer release, 0 when not
//   --end                ends IMPEX and its window
//   --quiet [--name X]   installs without questions
"use strict";
const { app, BrowserWindow, dialog, net } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const { createServer } = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { createUpdates, newer, Stopped, TooOld } = require("./updates.cjs");
const { NotFromImpex } = require("./attestation.cjs");
const { createSettings } = require("./address.cjs");

const LINUX = process.platform === "linux";
const HOME = LINUX ? path.join(os.homedir(), ".local", "share", "IMPEX") : path.join(os.homedir(), "Library", "IMPEX"); // no space in it: commands IMPEX writes name its folders
const NEWER = 10;
/** What IMPEX ends with when the reason lies outside its code (src/shared/stopping.ts): older code would not help. */
const TURNED_AWAY = 69;
const START_MS = 5 * 60_000;
const has = (name) => process.argv.includes(name);
const after = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = has("--quiet");

const files = createUpdates({ home: HOME, kind: LINUX ? "linux" : "mac", trust: require("./trust.json"), fetch: (url, o) => net.fetch(url, o) }); // Chromium's network: it knows this computer's proxy
const NODE = path.join(files.app, "runtime", "bin", "node");
const PLACES = `${path.dirname(NODE)}:${process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin"}:/opt/homebrew/bin:/usr/local/bin`; // an app started by its icon knows only the system's own

app.setName("IMPEX");
app.setPath("userData", path.join(app.getPath("appData"), "IMPEX-App"));

function log(line) {
  try {
    const file = path.join(HOME, "launcher.log");
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    if (fs.existsSync(file) && fs.statSync(file).size > 256 * 1024) fs.rmSync(file);
    fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch { /* a full disk does not stop a start */ }
}

// ---------- IMPEX's own processes: those that run the Node of this installation ----------
function ours() {
  const nodes = [NODE, path.join(HOME, "old", "runtime", "bin", "node")].filter((f) => fs.existsSync(f));
  if (!nodes.length) return [];
  if (LINUX) return oursByProc(nodes);
  let said = "";
  try { said = execFileSync("/usr/sbin/lsof", ["-t", "-w", "--", ...nodes], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 }); } catch (e) { said = String(e.stdout ?? ""); } // it ends with 1 when it found none
  return said.split(/\s+/).map(Number).filter((n) => n > 1 && n !== process.pid);
}
/** On Linux the system itself says which program each process runs; one whose file an update has moved away says so with " (deleted)". */
function oursByProc(nodes) {
  // The system names the file itself; a home folder reached through a link (Fedora Silverblue: /home is /var/home) would never be the same words.
  nodes = [...new Set(nodes.flatMap((n) => { try { return [n, fs.realpathSync(n)]; } catch { return [n]; } }))];
  const out = [];
  for (const name of fs.readdirSync("/proc")) {
    const pid = Number(name);
    if (!(pid > 1) || pid === process.pid) continue;
    try { if (nodes.includes(fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, ""))) out.push(pid); } catch { /* another person's, or gone */ }
  }
  return out;
}
/** Until none is left: IMPEX starts helpers. First asked, then ended. */
function endImpex() {
  for (let i = 0; i < 40; i++) {
    const all = ours();
    if (!all.length) return;
    for (const pid of all) try { process.kill(pid, i < 10 ? "SIGTERM" : "SIGKILL"); } catch { /* gone */ }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  throw new Error("IMPEX could not be ended.");
}

// ---------- what is on the screen meanwhile ----------
const page = (body) => `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
html,body{height:100%;margin:0;background:#151515;color:#f3f1ef;font:14px system-ui;-webkit-user-select:none;cursor:default}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box;text-align:center;-webkit-app-region:drag}
img{width:76px}b{font-size:19px}p{margin:0;opacity:.8;line-height:1.45}progress{width:240px}form{display:contents}label{opacity:.8}
input,button{-webkit-app-region:no-drag;font:inherit;border-radius:8px;border:1px solid #444;background:#222;color:inherit;padding:7px 12px}
input{display:block;margin-top:6px;width:240px;box-sizing:border-box}button.main{background:#e25507;border-color:#e25507;color:#fff}div{display:flex;gap:10px}</style>
<img src="data:image/png;base64,${fs.readFileSync(path.join(__dirname, "icon.png")).toString("base64")}" alt="">${body}`)}`;
const plain = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** A small window; `said` gets the address a button in it leads to (impex:...). */
function smallWindow(body, said, height = 270) {
  const w = new BrowserWindow({ width: 420, height, resizable: false, maximizable: false, fullscreenable: false, title: "IMPEX", titleBarStyle: "hidden", backgroundColor: "#151515", show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  w.webContents.on("will-navigate", (e, url) => { e.preventDefault(); if (url.startsWith("impex:")) said(new URL(url)); });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.once("ready-to-show", () => w.show());
  w.loadURL(page(body)).catch(() => {});
  return w;
}

/** How far it is. Without a window when nobody is to be bothered. */
function stage(title, wayOut) {
  let stopped = false, busy = false, w = null;
  const show = (code) => { if (w && !w.isDestroyed()) w.webContents.executeJavaScript(code).catch(() => {}); };
  if (!has("--hidden") && !quiet) {
    w = smallWindow(`<b id="t">${plain(title)}</b><progress id="p" max="100"></progress><div><button id="s" onclick="location='impex:stop'">${plain(wayOut)}</button></div>`, () => { stopped = !busy; });
    w.on("close", (e) => { e.preventDefault(); stopped = !busy; });
  }
  let last = -1;
  return {
    stopped: () => stopped,
    say: (text) => show(`t.textContent=${JSON.stringify(text)}`),
    at: (n) => { if (n !== last) show(`p.value=${last = n}`); },
    /** From here on it cannot be stopped. */
    busy(text) { busy = true; show(`t.textContent=${JSON.stringify(text)};p.removeAttribute("value");s.hidden=true`); },
    close() { if (w && !w.isDestroyed()) w.destroy(); },
  };
}

/** Who will use it: their name, or undefined when they went away. */
function welcome() {
  let known = "";
  try { known = LINUX ? (os.userInfo().username && fs.readFileSync("/etc/passwd", "utf8").split("\n").find((l) => l.startsWith(`${os.userInfo().username}:`))?.split(":")[4]?.split(",")[0] || "") : execFileSync("/usr/bin/id", ["-F"], { encoding: "utf8" }).trim(); } catch { /* they type it */ }
  return new Promise((done) => {
    const w = smallWindow(`<b>Welcome to IMPEX</b><p>It is free, and it keeps itself up to date.<br>Getting it takes a few minutes the first time.</p>
<form action="impex:install"><label>What should IMPEX call you?<input name="name" maxlength="60" value="${plain(known)}" autofocus></label>
<div><button type="button" onclick="location='impex:cancel'">Cancel</button><button class="main">Install</button></div></form>`, (url) => { done(url.pathname === "install" ? url.searchParams.get("name") ?? "" : undefined); w.destroy(); }, 380);
    w.on("closed", () => done(undefined));
  });
}

// ---------- install ----------
const free = (port) => new Promise((r) => { const s = createServer(); s.once("error", () => r(false)); s.listen(port, "127.0.0.1", () => s.close(() => r(true))); });

/** The first settings; IMPEX adds its own at its first start (src/setup/first-run.ts). Settings that are there stay. */
async function firstSettings(name) {
  const env = path.join(files.app, ".env");
  if (fs.existsSync(env)) return;
  const clean = name.replace(/[^\p{L}\p{M} '-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  const lines = ["# Made when IMPEX was installed. Keys do not go here: add them in IMPEX, under Models.", `IMPEX_OWNER_NAME="${/\p{L}/u.test(clean) ? clean : "friend"}"`];
  if (LINUX) lines.push("IMPEX_PC_CONTROL=on"); // a person's own computer, as IMPEX's first start says by itself on Windows and on a Mac (src/setup/first-run.ts)
  for (const port of [7700, ...Array.from({ length: 40 }, (_, i) => 7720 + i)]) if (await free(port)) { if (port !== 7700) lines.push(`IMPEX_API_PORT=${port}`); break; }
  fs.writeFileSync(env, `${lines.join("\n")}\n`, { mode: 0o600 });
}

async function install() {
  const name = quiet ? after("--name") ?? os.userInfo().username : await welcome();
  if (name === undefined) return false;
  const ui = stage("Getting IMPEX…", "Cancel");
  try {
    endImpex();
    files.takeBack();
    const r = await files.newest(30_000);
    await files.fetch(r, ui.at, ui.stopped);
    ui.busy("Installing IMPEX…");
    files.apply(r);
    await firstSettings(name);
    files.keep(r);
    log(`installed ${r.version}`);
  } finally { ui.close(); }
  return true;
}

// ---------- update ----------
const key = randomBytes(32).toString("base64url"); // what this window and the IMPEX it starts share (address.cjs, ADR-0408)

/** Starts the new version and waits until it answers. "" when it does, else why it is taken back. */
async function tryIt() {
  const health = `http://127.0.0.1:${Number(createSettings(path.join(files.app, ".env"), {})("IMPEX_API_PORT")) || 7700}/health`;
  const answers = async () => { try { return (await fetch(health, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
  if (await answers()) return ""; // another IMPEX has this port: no fault of the new version
  const out = fs.openSync(path.join(HOME, "first-start.log"), "w", 0o600);
  let ended;
  const p = spawn(NODE, [path.join(files.app, "src", "cli", "app.ts")], { cwd: files.app, detached: true, stdio: ["ignore", out, out], env: { ...process.env, IMPEX_NO_WINDOW: "1", IMPEX_WINDOW_KEY: key } });
  fs.closeSync(out);
  p.once("error", (e) => { ended = e.message; });
  p.once("exit", (code) => { ended = code ?? "a signal"; });
  p.unref();
  for (let t = Date.now(), n = 0; Date.now() - t < START_MS; await wait(1000)) {
    if (ended !== undefined) return ended === TURNED_AWAY ? "" : `it ended with ${ended}`;
    n = (await answers()) ? n + 1 : 0;
    if (n >= 5) return ""; // five seconds in a row
  }
  return `it did not answer for ${START_MS / 60_000} minutes`;
}

/** Never stands in the way of a start: whatever goes wrong here, the version that is there is opened. */
async function update() {
  const ui = stage("Starting IMPEX…", "Start without updating");
  try {
    const now = files.state();
    const r = await files.newest(8000);
    if (ui.stopped() || (now && (!newer(r.version, now.version) || r.version === now.bad))) return;
    ui.say("Getting the newest IMPEX…");
    await files.fetch(r, ui.at, ui.stopped);
    ui.busy("Updating IMPEX…");
    endImpex();
    files.apply(r);
    const why = await tryIt();
    if (!why) { files.keep(r); log(`updated to ${r.version}`); return; }
    log(`${r.version} did not start: ${why}`);
    ui.busy("The update did not start. Going back…");
    endImpex();
    files.takeBack(r.version);
  } catch (e) {
    log(e instanceof Stopped ? "started without updating" : `no update: ${e.message}`);
    if (files.unfinished()) { endImpex(); files.takeBack(); }
    if (e instanceof TooOld && !has("--hidden") && !quiet) dialog.showErrorBox("IMPEX", e.message);
  } finally { ui.close(); }
}

/** Is there a newer version? For `--check` and the menu's "Check for updates". */
async function look() {
  const now = files.state(), r = await files.newest(15_000);
  return Boolean(now) && newer(r.version, now.version) && r.version !== now.bad;
}

// ---------- start ----------
/** Run from the disk image or the Downloads folder, macOS shows the app from a place that changes: it goes to Applications first. True: it starts again from there. */
function toApplications() {
  if (LINUX || quiet || !app.isPackaged || app.isInApplicationsFolder()) return false;
  const yes = dialog.showMessageBoxSync({ type: "question", message: "Put IMPEX into your Applications folder?", detail: "It opens from there from now on.", buttons: ["Put it there", "Not now"], defaultId: 0, cancelId: 1 }) === 0;
  try { return yes && app.moveToApplicationsFolder({ conflictHandler: () => true }); } catch (e) { log(`not moved: ${e.message}`); return false; }
}

/** Where IMPEX itself finds this app (src/desktop/electron/installed.cjs). */
function noteApp() {
  const link = path.join(HOME, "IMPEX");
  try { fs.rmSync(link, { force: true }); fs.symlinkSync(process.execPath, link); } catch (e) { log(`no link to the app: ${e.message}`); }
  if (LINUX) noteMenu();
}

/** Unpacked from the archive, nothing has told the desktop about IMPEX: its entry in the menu of programs, for this person. The package for
 *  Debian and Ubuntu brings one for everybody, and then this one is not needed. */
function noteMenu() {
  try {
    const entry = path.join(os.homedir(), ".local", "share", "applications", "impex.desktop");
    if (fs.existsSync("/usr/share/applications/impex.desktop")) return void fs.rmSync(entry, { force: true });
    if (/[\n"\\`$]/.test(process.execPath)) return; // a folder name such a file cannot hold
    const text = `[Desktop Entry]\nType=Application\nName=IMPEX\nComment=Your free AI assistant\nExec="${process.execPath}"\nIcon=${path.join(__dirname, "icon.png")}\nTerminal=false\nCategories=Utility;Office;\n`;
    if (fs.existsSync(entry) && fs.readFileSync(entry, "utf8") === text) return;
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, text, { mode: 0o644 });
  } catch (e) { log(`no entry in the menu: ${e.message}`); }
}

async function open() {
  if (!files.state() && toApplications()) return;
  if (files.unfinished()) { endImpex(); if (files.takeBack()) log("an update was cut off; the old version is back"); }
  if (files.state()) { noteApp(); await update(); } // before it too: the new version is tried in there, and the app may have been moved
  else if (!(await install())) return app.exit(1);
  noteApp();
  process.env.PATH = PLACES;
  process.env.IMPEX_WINDOW_KEY = key;
  globalThis[LINUX ? "impexLinux" : "impexMac"] = { node: NODE, look };
  app.on("will-quit", () => { try { endImpex(); } catch (e) { log(e.message); } }); // on a Mac "Quit" means all of it
  app.off("window-all-closed", stay);
  app.off("second-instance", again);
  require(path.join(files.app, "src", "desktop", "electron", "main.cjs"));
}

const stay = () => {}; // between two windows of the start the app goes on
const again = (_e, argv) => { if (argv.includes("--end")) app.quit(); else BrowserWindow.getAllWindows()[0]?.focus(); };
app.on("window-all-closed", stay);
app.on("second-instance", again);

for (const name of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "IMPEX_STARTED_BY"]) delete process.env[name];
const handed = process.env.IMPEX_WINDOW_KEY; // an IMPEX gives its key to the open window
delete process.env.IMPEX_WINDOW_KEY;

function plainly(e) {
  log(`failed: ${e.stack}`);
  if (!quiet) dialog.showErrorBox("IMPEX", e instanceof Stopped ? "Stopped. Open IMPEX again whenever you like."
    : e instanceof NotFromImpex ? `The download could not be proven to come from IMPEX, so it was not used (${e.message}).\n\nIf this stays, download IMPEX again from its website.`
      : `IMPEX could not be opened. Check the internet connection and open it again.\n\n${e.message}`);
  app.exit(1);
}

if (has("--check")) app.whenReady().then(look).then((yes) => app.exit(yes ? NEWER : 0), () => app.exit(1));
else if (!app.requestSingleInstanceLock(handed ? { key: handed } : {})) app.quit(); // the open one brings its window forward, takes the key, or ends
else if (has("--key")) app.quit();
else if (has("--end")) { try { endImpex(); app.exit(0); } catch { app.exit(1); } }
else app.whenReady().then(open).catch(plainly);
