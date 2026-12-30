// T3 Code inside IMPEX (ADR-0491): the window. T3 Code (github.com/pingdotgg/t3code, by T3 Tools Inc., MIT) runs the coding agents a
// person is signed in to (Codex, Claude Code, OpenCode and others) in one place. IMPEX is not affiliated with it and changes nothing of it:
// it fetches T3 Code's own release (release.cjs), runs its server as long as it is needed (server.cjs) and shows its page in a window of this
// app. That is the saving next to T3 Code's own desktop app: no second Electron with its own main, graphics and helper programs.
//   - The window is closed, not hidden: its page's memory goes back to the computer at once.
//   - Its pages live in a store of their own ("persist:t3code"): they never see IMPEX's key or cookies, and IMPEX's pages never theirs.
//   - Only the server's own address may be shown in it; every other link opens in the person's browser.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { RELEASE, install, installed } = require("./release.cjs");
const { createServer, createIdle, IDLE_MS, LOOK_MS } = require("./server.cjs");

const PARTITION = "persist:t3code";
const ALLOWED = ["notifications", "clipboard-sanitized-write", "clipboard-read", "media", "fullscreen"];

/** A page of this app while T3 Code is fetched or started; `text` is not trusted as HTML. */
function waitingPage(text, background) {
  const safe = `${text}`.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>T3 Code in IMPEX</title><style>html,body{height:100%;margin:0;background:${background};color:#f3f1ef;font:15px system-ui;display:grid;place-items:center}div{text-align:center;max-width:34em;padding:0 1.5em}b{display:block;font-size:20px;margin-bottom:6px;color:#e25507}p{margin:.9em 0 0;font-size:13px;opacity:.75;line-height:1.45}</style><div><b>T3 Code</b><span id="say">${safe}</span><p>T3 Code is made by T3 Tools Inc. IMPEX downloads and opens it unchanged and is not affiliated with it.</p></div>`);
}

const megabytes = (bytes) => Math.round(bytes / 1_048_576);

function createT3Code({ electron, userData, icon, background = "#151515", tell = () => {}, platform = process.platform, arch = process.arch, release = RELEASE, every = setInterval, idleMs = IDLE_MS, lookMs = LOOK_MS }) {
  const { BrowserWindow, session, shell, net } = electron;
  const fetch = net?.fetch ? (url, how) => net.fetch(url, how) : globalThis.fetch; // Chromium's: it goes through the proxy this computer is set to
  const home = path.join(userData, "t3code"); // beside the window's own profile: not in IMPEX's data, which is backed up every day
  const choices = path.join(home, "impex.json");
  let win = null;
  let fetching = null;
  let pages = null;

  const readKeep = () => { try { return JSON.parse(fs.readFileSync(choices, "utf8")).keep === true; } catch { return false; } };
  let keep = readKeep();
  function setKeep(on) {
    keep = Boolean(on);
    try { fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(choices, JSON.stringify({ keep })); } catch { /* it holds until the app ends */ }
  }

  const isOpen = () => Boolean(win && !win.isDestroyed());
  const say = (text) => { if (isOpen()) void win.loadURL(waitingPage(text, background)).catch(() => {}); };
  /** The same page, new words: a download says how far it is without loading the page again. */
  const sayOn = (text) => { if (isOpen()) void win.webContents.executeJavaScript(`document.getElementById("say").textContent=${JSON.stringify(text)}`).catch(() => {}); };

  /** One download at a time, whoever asks. */
  function program() {
    const ready = installed(home, platform, release);
    if (ready) return Promise.resolve(ready);
    fetching ??= (async () => {
      let shown = -1;
      say(`Getting T3 Code ${release.version}. This happens once…`);
      return await install({
        home, platform, arch, release, fetch,
        progress: (got, all) => {
          const percent = Math.floor((got * 100) / all);
          if (percent !== shown) { shown = percent; sayOn(`Getting T3 Code ${release.version}: ${percent}% of ${megabytes(all)} MB. This happens once…`); }
        },
      });
    })().finally(() => { fetching = null; });
    return fetching;
  }

  const server = createServer({ exe: program, home, platform });
  const idle = createIdle({ server, open: isOpen, keep: () => keep, idleMs });
  every(() => { if (server.running()) void idle.look().catch(() => {}); }, lookMs).unref?.();

  /** T3 Code's pages have a store of their own. Only the server's own address gets the microphone, notifications and the clipboard there. */
  function store() {
    if (pages) return pages;
    pages = session.fromPartition(PARTITION);
    const own = (url) => { try { return Boolean(server.origin()) && new URL(url).origin === server.origin(); } catch { return false; } };
    pages.setPermissionRequestHandler((wc, perm, ok) => ok(own(wc.getURL()) && ALLOWED.includes(perm)));
    pages.setPermissionCheckHandler((_wc, perm, origin) => own(origin) && ALLOWED.includes(perm));
    return pages;
  }
  const ownAddress = (url) => { try { return Boolean(server.origin()) && new URL(url).origin === server.origin(); } catch { return false; } };

  /** Is this one of T3 Code's pages? main.cjs asks for every page that is made, before its own rules. */
  const mine = (page) => Boolean(pages) && page.session === pages;
  /** Such a page stays at the server's address; any other link goes to the person's browser. */
  function guard(page) {
    const outside = (url) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };
    page.setWindowOpenHandler(({ url }) => {
      if (ownAddress(url)) return { action: "allow", overrideBrowserWindowOptions: { icon, autoHideMenuBar: true, backgroundColor: background, webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true } } };
      outside(url);
      return { action: "deny" };
    });
    page.on("will-navigate", (e, url) => { if (!ownAddress(url)) { e.preventDefault(); outside(url); } }); // the waiting page is loaded by this app itself, which asks nobody
  }

  async function show() {
    try {
      await program();
      if (!isOpen()) return;
      const fresh = !server.running();
      if (fresh) say("Starting T3 Code…");
      const { pairing } = await server.start();
      const address = pairing || await server.pair();
      if (isOpen()) await win.loadURL(address).catch(() => {});
    } catch (error) {
      say(`${error.message} Close this window and open T3 Code again to retry.`);
    }
  }

  function open() {
    if (isOpen()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    win = new BrowserWindow({
      width: 1280, height: 860, minWidth: 480, minHeight: 500,
      title: "T3 Code in IMPEX", icon, backgroundColor: background, autoHideMenuBar: true,
      webPreferences: { session: store(), contextIsolation: true, sandbox: true, spellcheck: false },
    });
    if (platform !== "darwin") win.removeMenu();
    win.on("closed", () => { win = null; });
    void win.loadURL(waitingPage("Starting T3 Code…", background)).catch(() => {}).then(show);
  }

  /** "Stop T3 Code now": its window, its server and every coding agent of it. */
  async function stop() {
    if (isOpen()) win.destroy();
    const worked = server.running();
    await server.stop();
    if (worked) tell("T3 Code", "T3 Code is stopped. It uses no memory until you open it again.");
  }

  const menu = () => ({
    label: "T3 Code",
    submenu: [
      { label: "Open T3 Code", click: () => open() },
      { label: "Keep running in the background", type: "checkbox", checked: keep, click: (item) => setKeep(item.checked) },
      { label: "Stop T3 Code now", click: () => void stop() },
    ],
  });

  return {
    open, stop, menu, mine, guard, isOpen,
    /** The app may not restart itself under an open T3 Code or a coding agent at work. */
    inUse: () => isOpen() || Boolean(fetching) || idle.working(),
    /** The app ends: so does the server. */
    quit: () => server.end(),
    home, server,
  };
}

module.exports = { createT3Code, waitingPage, PARTITION };
