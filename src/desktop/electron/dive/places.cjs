// Where the Dive bar goes and which keys open it (ADR-0393). No Electron in here, so the tests run it as it is.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const DEFAULT_SHORTCUT = "Control+Shift+Space";
const SHORTCUT = /^(?:(?:Control|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/;

/** The shortcut is needed before IMPEX is up, so it is read from its file. */
function shortcutIn(dataDir) {
  try {
    const { settings } = JSON.parse(fs.readFileSync(path.join(dataDir, "dive.json"), "utf8"));
    return SHORTCUT.test(settings?.shortcut) ? settings.shortcut : DEFAULT_SHORTCUT;
  } catch { return DEFAULT_SHORTCUT; }
}

/**
 * How IMPEX knows that it is this window, on this computer, that asks: the code is in IMPEX's data folder and goes along with each request.
 * The access key does not say so: IMPEX on the server has it too, and its tunnel looks like this computer.
 */
function writeCode(dataDir, code) {
  try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(path.join(dataDir, "dive.key"), code, { mode: 0o600 }); } catch { /* IMPEX refuses, and says so */ }
}

/**
 * Is this the address of the file, or of something in the folder? Compared as places on the disk: a browser and Node write the same
 * address in different ways (`~` or `%7E`, `c:` or `C:`), and Windows has folders such as `MICHAE~1`.
 */
function isFileIn(place, url) {
  try {
    if (!/^file:\/\/\//i.test(url)) return false;
    const rest = path.relative(place, fileURLToPath(url));
    return !/^\.\.(?:[\\/]|$)/.test(rest) && !path.isAbsolute(rest);
  } catch { return false; }
}

const GAP = 24;
/** The bar stands at the bottom in the middle, or at the top, or where the user dragged it; always whole on the screen. */
function barAt(area, size, { top = false, moved } = {}) {
  const inside = (v, from, room, own) => Math.round(Math.min(from + Math.max(0, room - own), Math.max(from, v)));
  const w = Math.min(size.w, area.width), h = Math.min(size.h, area.height);
  const x = moved ? area.x + moved.cx * area.width - w / 2 : area.x + (area.width - w) / 2;
  // It grows upwards from the bottom and downwards from the top, so the text box stays under the user's hand.
  const y = moved ? (moved.fromTop ? area.y + moved.gap : area.y + area.height - moved.gap - h) : top ? area.y + GAP : area.y + area.height - GAP - h;
  return { x: inside(x, area.x, area.width, w), y: inside(y, area.y, area.height, h), width: w, height: h };
}

/** Where the user left the bar, as shares of the screen, so it fits another screen or size. */
function movedTo(area, b) {
  const fromTop = b.y + b.height / 2 < area.y + area.height / 2;
  return { cx: (b.x + b.width / 2 - area.x) / area.width, fromTop, gap: Math.max(0, fromTop ? b.y - area.y : area.y + area.height - (b.y + b.height)) };
}

/** Does the bar cover the place (in the same points) the hands are about to press? A little room around it counts too. */
const covers = (b, p, room = 12) => p.x >= b.x - room && p.x <= b.x + b.width + room && p.y >= b.y - room && p.y <= b.y + b.height + room;

/**
 * A question that is asked once at a time, and whether an answer to it came within `ms()`. For the list of the windows: a real desktop
 * says it in 10 ms, one that keeps none lets Electron 45 wait three seconds, and a new question every 700 ms would pile up behind it
 * (E-2985). A question that was open already does not count: it may have looked before the window with the passwords was there. Then
 * one more is asked as soon as the open one is answered, for everybody who waits.
 */
function inTime(ask, ms) {
  let asking = null, next = null;
  const begin = () => (asking = Promise.resolve().then(ask).catch(() => {}).finally(() => { asking = null; }));
  return () => new Promise((resolve) => {
    const own = asking ? (next ??= asking.then(() => { next = null; return begin(); })) : begin();
    const late = setTimeout(() => resolve(false), ms());
    void own.then(() => { clearTimeout(late); resolve(true); });
  });
}

module.exports = { DEFAULT_SHORTCUT, SHORTCUT, shortcutIn, writeCode, isFileIn, barAt, movedTo, covers, inTime };
