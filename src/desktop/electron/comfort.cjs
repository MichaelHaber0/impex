// The window's comforts (ADR-0528, 2026-12-31): what every desktop program has and this window did not.
//   - a right click: copy, paste, the spelling's suggestions, a link's address. The app's own page has no menu bar on
//     Windows and Linux, so without this the mouse alone could not copy an answer;
//   - its place: the window opens where it was closed, as large as it was, on a screen that is still there;
//   - text size: Ctrl + plus, minus and 0 (Chromium keeps the size per address by itself), also from the page's Settings.
// The parts that decide are plain functions: test/unit/window-comfort.test.ts runs them without Electron.
"use strict";
const fs = require("node:fs");

const MIN_WIDTH = 380, MIN_HEIGHT = 500;
const DEFAULT = { width: 1180, height: 820 };
const ZOOM_STEP = 0.5, ZOOM_MIN = -3, ZOOM_MAX = 4.5; // Chromium's levels: each whole step is 20 % larger
const ZOOM_LINK = /^impex:\/\/zoom\/(in|out|reset)$/;

/**
 * Where the window opens. `saved` is what was written at the last close, `screens` the work areas there are now.
 * A place that no screen shows any more (a second monitor unplugged, another resolution) is not used: the window
 * would open where nobody can reach it.
 */
function fitPlace(saved, screens) {
  const n = (v) => Number.isFinite(v) && Math.abs(v) < 100_000;
  if (!saved || typeof saved !== "object" || !n(saved.width) || !n(saved.height)) return { ...DEFAULT };
  const width = Math.max(MIN_WIDTH, Math.round(saved.width)), height = Math.max(MIN_HEIGHT, Math.round(saved.height));
  const maximized = saved.maximized === true;
  if (!Array.isArray(screens)) return { width, height, maximized };
  const x = Math.round(saved.x), y = Math.round(saved.y);
  if (n(saved.x) && n(saved.y)) for (const s of screens) {
    if (!s || !n(s.x) || !n(s.y) || !n(s.width) || !n(s.height)) continue;
    // Enough of the title bar on this screen to take hold of: 120 px of its width, and its top edge.
    const shownWidth = Math.min(x + width, s.x + s.width) - Math.max(x, s.x);
    if (shownWidth >= 120 && y >= s.y - 8 && y <= s.y + s.height - 60) {
      return { x, y, width: Math.min(width, Math.max(MIN_WIDTH, s.width)), height: Math.min(height, Math.max(MIN_HEIGHT, s.height)), maximized };
    }
  }
  // Size only. It may come from a larger screen than there is now, and the title bar must stay within reach.
  const s = screens.find((s) => s && n(s.width) && n(s.height));
  return s ? { width: Math.min(width, Math.max(MIN_WIDTH, s.width)), height: Math.min(height, Math.max(MIN_HEIGHT, s.height)), maximized } : { width, height, maximized };
}

/** The next text size. */
function zoomAfter(level, way) {
  if (way === "reset") return 0;
  const now = Number.isFinite(level) ? level : 0;
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round((now + (way === "in" ? ZOOM_STEP : -ZOOM_STEP)) * 2) / 2));
}

/** Which way a key press changes the text size, or undefined: Ctrl (Cmd on a Mac) with plus, minus or 0, and nothing else held. */
function zoomKey(input, mac) {
  if (!input || input.type !== "keyDown" || input.alt) return undefined;
  if (mac ? !input.meta || input.control : !input.control || input.meta) return undefined;
  if (input.key === "+" || input.key === "=") return "in";
  if (input.key === "-" || input.key === "_") return "out";
  if (input.key === "0") return "reset";
  return undefined;
}

/**
 * The lines of the right-click menu for what is under the mouse, as plain objects: `{ label, act }`, `{ label, role }`
 * or `{ separator: true }`. Empty when there is nothing to offer (then no menu opens).
 */
function menuLines(p) {
  const lines = [], flags = p.editFlags ?? {};
  const rule = () => { if (lines.length && !lines.at(-1).separator) lines.push({ separator: true }); };
  if (p.isEditable && p.misspelledWord) {
    for (const word of (p.dictionarySuggestions ?? []).slice(0, 5)) lines.push({ label: word, act: "spell", word });
    if (!(p.dictionarySuggestions ?? []).length) lines.push({ label: "No spelling suggestions", enabled: false });
    lines.push({ label: `Add "${String(p.misspelledWord).slice(0, 40)}" to the dictionary`, act: "learn", word: p.misspelledWord });
    rule();
  }
  const link = typeof p.linkURL === "string" && /^https?:\/\//i.test(p.linkURL) ? p.linkURL : "";
  if (link) {
    lines.push({ label: "Open link in your browser", act: "open", url: link }, { label: "Copy link address", act: "copy", text: link });
    rule();
  }
  if (p.mediaType === "image" && p.hasImageContents) { lines.push({ label: "Copy picture", act: "picture" }); rule(); }
  const picked = typeof p.selectionText === "string" && p.selectionText.trim() !== "";
  if (p.isEditable) {
    lines.push({ label: "Cut", role: "cut", enabled: Boolean(flags.canCut) && picked }, { label: "Copy", role: "copy", enabled: Boolean(flags.canCopy) && picked },
      { label: "Paste", role: "paste", enabled: Boolean(flags.canPaste) }, { separator: true }, { label: "Select all", role: "selectAll", enabled: flags.canSelectAll !== false });
  } else if (picked) {
    lines.push({ label: "Copy", role: "copy" });
  }
  while (lines.length && lines.at(-1).separator) lines.pop();
  return lines.some((l) => !l.separator && l.enabled !== false) ? lines : [];
}

/**
 * `file`: where the window's place is kept. `own(url)`: whether a page is IMPEX's own (only those get a say in the text size).
 */
function createComfort({ electron, file, own, mac = process.platform === "darwin" }) {
  const { Menu, clipboard, shell } = electron; // `screen` is asked for only once the app is ready
  let timer = null;

  function place() {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* the first start, or a file cut short: the usual size */ }
    let screens = [];
    try { screens = electron.screen.getAllDisplays().map((d) => d.workArea); } catch { /* before the app is ready there are none to ask */ }
    return fitPlace(saved, screens);
  }

  /** Writes the window's place when it moved, at most once a second, and at its close. */
  function remember(win) {
    // Started hidden at sign-in and never opened: it is not large yet, and what was saved still holds.
    let seen = win.isVisible();
    if (!seen) win.once("show", () => { seen = true; });
    const write = () => {
      timer = null;
      if (!seen || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
      // Maximized: the place it goes back to when taken out of it, so the next start can do the same.
      const b = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
      try { fs.writeFileSync(file, JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() })); } catch { /* a full disk: the next move */ }
    };
    const soon = () => { if (!timer) timer = setTimeout(write, 1000); };
    for (const e of ["resize", "move", "maximize", "unmaximize"]) win.on(e, soon);
    win.on("close", () => { clearTimeout(timer); write(); });
    win.on("hide", () => { clearTimeout(timer); write(); });
  }

  function zoom(page, way) {
    if (page.isDestroyed()) return;
    page.setZoomLevel(zoomAfter(page.getZoomLevel(), way));
  }

  /** The page's own buttons ask with a link the window never opens. True when `url` was such a link. */
  function zoomLink(page, url) {
    const m = ZOOM_LINK.exec(url);
    if (!m) return false;
    if (own(page.getURL())) zoom(page, m[1]);
    return true;
  }

  /** For every page of the app: the right click, and the keys for text size. */
  function serve(page) {
    page.on("context-menu", (_e, p) => {
      if (!own(page.getURL())) return; // Dive's bar and T3 Code are windows of their own
      const lines = menuLines(p);
      if (!lines.length) return;
      const act = (l) => () => {
        if (page.isDestroyed()) return;
        if (l.act === "spell") page.replaceMisspelling(l.word);
        else if (l.act === "learn") page.session.addWordToSpellCheckerDictionary(l.word);
        else if (l.act === "open") void shell.openExternal(l.url);
        else if (l.act === "copy") clipboard.writeText(l.text);
        else if (l.act === "picture") page.copyImageAt(p.x, p.y);
      };
      Menu.buildFromTemplate(lines.map((l) => (l.separator ? { type: "separator" } : l.role ? { label: l.label, role: l.role, enabled: l.enabled !== false } : { label: l.label, enabled: l.enabled !== false, click: act(l) }))).popup();
    });
    page.on("before-input-event", (e, input) => {
      const way = zoomKey(input, mac);
      if (!way || !own(page.getURL())) return;
      e.preventDefault();
      zoom(page, way);
    });
  }

  return { place, remember, serve, zoom, zoomLink };
}

module.exports = { createComfort, fitPlace, zoomAfter, zoomKey, menuLines, ZOOM_LINK, DEFAULT };
