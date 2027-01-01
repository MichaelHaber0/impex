// The desktop window's comforts (ADR-0528, E-2943..E-2945): the parts that decide, without Electron.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

type Line = { label?: string; act?: string; role?: string; enabled?: boolean; separator?: boolean; word?: string; url?: string; text?: string };
const { createComfort, fitPlace, zoomAfter, zoomKey, menuLines, ZOOM_LINK, DEFAULT } = createRequire(import.meta.url)("../../src/desktop/electron/comfort.cjs") as {
  createComfort: (o: Record<string, unknown>) => { remember: (win: unknown) => void };
  fitPlace: (saved: unknown, screens: unknown) => { x?: number; y?: number; width: number; height: number; maximized?: boolean };
  zoomAfter: (level: number, way: string) => number;
  zoomKey: (input: Record<string, unknown>, mac: boolean) => string | undefined;
  menuLines: (p: Record<string, unknown>) => Line[];
  ZOOM_LINK: RegExp;
  DEFAULT: { width: number; height: number };
};
const ONE = [{ x: 0, y: 0, width: 1920, height: 1040 }];

test("E-2943: the window opens where it was closed, as large as it was", () => {
  assert.deepEqual(fitPlace({ x: 300, y: 120, width: 1400, height: 900, maximized: false }, ONE), { x: 300, y: 120, width: 1400, height: 900, maximized: false });
  assert.deepEqual(fitPlace({ x: 300, y: 120, width: 1400, height: 900, maximized: true }, ONE), { x: 300, y: 120, width: 1400, height: 900, maximized: true });
});

test("E-2943: the first start, a damaged file and nonsense give the usual size and let Windows choose the place", () => {
  for (const saved of [undefined, null, "x", {}, { width: "wide", height: 3 }, { x: 1, y: 1, width: Infinity, height: 800 }, { x: 0, y: 0, width: 1e9, height: 800 }]) assert.deepEqual(fitPlace(saved, ONE), DEFAULT);
});

test("E-2943: a place no screen shows any more keeps the size and loses the place", () => {
  // It stood on a second monitor to the right that is unplugged now.
  assert.deepEqual(fitPlace({ x: 2300, y: 200, width: 1200, height: 800 }, ONE), { width: 1200, height: 800, maximized: false });
  // Its title bar above the screen, or below what can be reached.
  assert.equal(fitPlace({ x: 100, y: -400, width: 1200, height: 800 }, ONE).x, undefined);
  assert.equal(fitPlace({ x: 100, y: 1030, width: 1200, height: 800 }, ONE).x, undefined);
  // Only a sliver of it on the screen.
  assert.equal(fitPlace({ x: -1150, y: 100, width: 1200, height: 800 }, ONE).x, undefined);
  // With the second monitor there, it is used.
  assert.equal(fitPlace({ x: 2300, y: 200, width: 1200, height: 800 }, [...ONE, { x: 1920, y: 0, width: 1920, height: 1040 }]).x, 2300);
  // Partly off the left edge but within reach: kept (people park windows half off the screen).
  assert.equal(fitPlace({ x: -300, y: 100, width: 1200, height: 800 }, ONE).x, -300);
});

test("E-2943: never smaller than the window may be, never larger than the screen it is on", () => {
  assert.deepEqual(fitPlace({ x: 10, y: 10, width: 50, height: 50 }, ONE), { x: 10, y: 10, width: 380, height: 500, maximized: false });
  assert.deepEqual(fitPlace({ x: 10, y: 10, width: 3000, height: 2000 }, [{ x: 0, y: 0, width: 1366, height: 728 }]), { x: 10, y: 10, width: 1366, height: 728, maximized: false });
  // No screens to ask (before the app is ready): the size only.
  assert.deepEqual(fitPlace({ x: 10, y: 10, width: 900, height: 700 }, undefined), { width: 900, height: 700, maximized: false });
});

test("E-2944: Ctrl with plus, minus and 0 changes the text size; other keys and other modifiers do not", () => {
  const key = (key: string, more: Record<string, unknown> = {}) => zoomKey({ type: "keyDown", key, control: true, ...more }, false);
  assert.equal(key("="), "in");
  assert.equal(key("+", { shift: true }), "in");
  assert.equal(key("-"), "out");
  assert.equal(key("0"), "reset");
  assert.equal(key("k"), undefined);
  assert.equal(key("=", { alt: true }), undefined, "AltGr on a German keyboard is Ctrl+Alt: that is typing, not zoom");
  assert.equal(zoomKey({ type: "keyUp", key: "=", control: true }, false), undefined);
  assert.equal(zoomKey({ type: "keyDown", key: "=" }, false), undefined);
  assert.equal(zoomKey({ type: "keyDown", key: "=", meta: true }, true), "in", "Cmd on a Mac");
  assert.equal(zoomKey({ type: "keyDown", key: "=", control: true }, true), undefined);
});

test("E-2944: the text size moves in half steps between its ends, and 0 puts it back", () => {
  assert.equal(zoomAfter(0, "in"), 0.5);
  assert.equal(zoomAfter(0.5, "out"), 0);
  assert.equal(zoomAfter(4.5, "in"), 4.5);
  assert.equal(zoomAfter(-3, "out"), -3);
  assert.equal(zoomAfter(2.5, "reset"), 0);
  assert.equal(zoomAfter(NaN, "in"), 0.5);
  assert.ok(ZOOM_LINK.test("impex://zoom/in") && ZOOM_LINK.test("impex://zoom/reset"));
  assert.ok(!ZOOM_LINK.test("impex://zoom/in?x=1") && !ZOOM_LINK.test("https://example.com/impex://zoom/in"));
});

test("E-2945: a right click on picked text of an answer offers Copy; on nothing, no menu", () => {
  assert.deepEqual(menuLines({ selectionText: "the plan", isEditable: false }), [{ label: "Copy", role: "copy" }]);
  assert.deepEqual(menuLines({ selectionText: "  ", isEditable: false }), []);
  assert.deepEqual(menuLines({}), []);
});

test("E-2945: in the message box: cut, copy, paste, select all, and what the spelling suggests first", () => {
  const lines = menuLines({ isEditable: true, selectionText: "recieve", misspelledWord: "recieve", dictionarySuggestions: ["receive", "relieve"], editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true } });
  assert.deepEqual(lines.map((l) => (l.separator ? "-" : l.label)), ["receive", "relieve", 'Add "recieve" to the dictionary', "-", "Cut", "Copy", "Paste", "-", "Select all"]);
  assert.deepEqual(lines[0], { label: "receive", act: "spell", word: "receive" });
  // An empty box with something on the clipboard: only Paste and Select all can be pressed.
  const empty = menuLines({ isEditable: true, selectionText: "", editFlags: { canPaste: true, canSelectAll: true } });
  assert.deepEqual(empty.filter((l) => !l.separator).map((l) => [l.label, l.enabled]), [["Cut", false], ["Copy", false], ["Paste", true], ["Select all", true]]);
});

test("E-2945: a link offers its address and the browser, and only for a web address", () => {
  const lines = menuLines({ linkURL: "https://example.com/a", selectionText: "" });
  assert.deepEqual(lines, [{ label: "Open link in your browser", act: "open", url: "https://example.com/a" }, { label: "Copy link address", act: "copy", text: "https://example.com/a" }]);
  assert.deepEqual(menuLines({ linkURL: "file:///C:/Windows/System32/calc.exe" }), []);
  assert.deepEqual(menuLines({ linkURL: "javascript:alert(1)" }), []);
  assert.deepEqual(menuLines({ mediaType: "image", hasImageContents: true }), [{ label: "Copy picture", act: "picture" }]);
});

test("a large window whose screen is gone opens no larger than the screen there is", () => {
  const laptop = [{ x: 0, y: 0, width: 1366, height: 728 }];
  assert.deepEqual(fitPlace({ x: 2300, y: 100, width: 2400, height: 1400 }, laptop), { width: 1366, height: 728, maximized: false });
  assert.deepEqual(fitPlace({ width: 99_000, height: 99_000 }, laptop), { width: 1366, height: 728, maximized: false });
});

test("started hidden and never opened, the saved place stays as it was", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-place-")), "window-place.json"), saved = JSON.stringify({ x: 5, y: 5, width: 900, height: 700, maximized: true });
  fs.writeFileSync(file, saved);
  const win = Object.assign(new EventEmitter(), { isVisible: () => false, isDestroyed: () => false, isMinimized: () => false, isFullScreen: () => false, isMaximized: () => false, getBounds: () => ({ x: 9, y: 9, width: 900, height: 700 }) });
  createComfort({ electron: {}, file, own: () => true }).remember(win);
  win.emit("close");
  assert.equal(fs.readFileSync(file, "utf8"), saved);
  win.emit("show");
  win.emit("close");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).x, 9);
});
