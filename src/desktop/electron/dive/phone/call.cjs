// The window of one call with the owner's phone (ADR-0457): Apple's FaceTime page, or a direct line to the page on the phone. Nobody sees it on
// the computer; film.js makes the picture in a second one, and stage.js puts it and the sound into the page. It ends when the phone is gone, was never let in, or Dive closes.
"use strict";
const { BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { look, next } = require("./facetime.cjs");
const { isFileIn } = require("../places.cjs");
const { isFaceTime } = require("./proof.cjs");

const STAGE = fs.readFileSync(path.join(__dirname, "stage.js"), "utf8");
const APPLE = "https://facetime.apple.com";
const ICE = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }]; // they only say how this computer looks from outside
const LET_IN_MS = 5 * 60_000, OPEN_MS = 60_000, LOST_MS = 45_000;
const ALONE_MS = 3 * 60_000; // muted and in another app a phone may send nothing for a while

/**
 * `how`: "facetime" (with `link`) or "page" (with `offer`, an SDP). `on`: { t: "up" } when it takes what Dive says, { t: "sound", d } and { t: "text", text } of
 * the phone, { t: "at", at } while it goes on, { t: "answer", sdp } for the page, { t: "end", why } once. `page`: a stand-in for Apple's, for the check (scripts/check-phone.ts).
 */
function createCall({ how, link, offer, on, page = APPLE }) {
  const facetime = how === "facetime";
  if (facetime && !isFaceTime(link)) throw new Error("not a FaceTime link");
  const SIZE = facetime ? 720 : 1080;
  let over = false, at = "", joined = false, timer;
  const began = Date.now();
  let lineAt = Date.now(), line = "", flowAt = 0;

  const own = session.fromPartition(`impex-call-${began}`); // in memory only: nothing of a call is kept
  const ours = (url) => (facetime ? new URL(url || "about:blank").origin === page : isFileIn(__dirname, url));
  own.setPermissionRequestHandler((_wc, _perm, ok) => ok(false)); // the page gets a finished picture: no screen, no camera, no microphone
  own.setPermissionCheckHandler((wc, perm) => perm === "media" && ours(wc?.getURL()));
  if (facetime) own.setUserAgent(own.getUserAgent().replace(/ (?:Electron|impex[\w-]*)\/\S+/gi, ""), "en-US,en"); // its labels in English
  else own.webRequest.onBeforeRequest((d, go) => go({ cancel: !(isFileIn(__dirname, d.url) || /^(?:blob|data|devtools):/.test(d.url)) }));

  const w = new BrowserWindow({
    show: false, width: 1000, height: 800, useContentSize: true, skipTaskbar: true, focusable: false, title: "IMPEX on your iPhone",
    webPreferences: { session: own, preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false, autoplayPolicy: "no-user-gesture-required" },
  });
  const wc = w.webContents;
  const dark = session.fromPartition(`impex-film-${began}`), isFilm = (url) => isFileIn(__dirname, url);
  // The film of the screen asks as "media" without a kind (Electron 33) or as "display-capture" (Electron 45, E-2985); "media" with "video" or
  // "audio" is the real camera and microphone, which nobody here gets.
  dark.setPermissionRequestHandler((from, perm, ok, d) => ok((perm === "display-capture" || (perm === "media" && !d.mediaTypes?.length)) && d.isMainFrame && isFilm(from.getURL())));
  dark.webRequest.onBeforeRequest((d, go) => go({ cancel: !(isFileIn(__dirname, d.url) || /^(?:blob|data|devtools):/.test(d.url)) }));
  const film = new BrowserWindow({
    show: false, width: 200, height: 200, skipTaskbar: true, focusable: false, title: "IMPEX on your iPhone",
    webPreferences: { session: dark, preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false, autoplayPolicy: "no-user-gesture-required" },
  });
  film.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  film.webContents.on("will-navigate", (event) => event.preventDefault());
  film.webContents.on("render-process-gone", () => end("The picture of the call stopped."));
  film.on("closed", () => end("closed"));
  let shownAt = 0; // when the page got a picture that it has not drawn yet
  film.webContents.on("ipc-message", (_e, channel, m) => {
    if (channel !== "dive-call" || !m || over || !isFilm(film.webContents.getURL())) return;
    if (m.t === "up") { film.webContents.send("dive-call", { t: "size", size: SIZE }); on({ t: "up" }); }
    if (m.t === "frame" && m.d instanceof ArrayBuffer && Date.now() - shownAt > 1000) { shownAt = Date.now(); toPage({ t: "frame", d: m.d }); }
  });
  wc.setAudioMuted(true); // what the phone says is not played in the room
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const e of ["will-navigate", "will-redirect"]) wc.on(e, (event, url) => { if (!ours(url)) event.preventDefault(); });
  wc.on("render-process-gone", () => end("The window of the call stopped."));
  w.on("closed", () => end("closed"));
  wc.on("ipc-message", (_e, channel, m) => { if (channel === "dive-call" && m && typeof m === "object" && !over && ours(wc.getURL())) heard(m); });

  function end(why, bad = false) {
    if (over) return;
    over = true;
    clearInterval(timer);
    for (const each of [w, film]) if (!each.isDestroyed()) each.destroy();
    on({ t: "end", why, bad });
  }
  function reached(what) {
    if (what === at) return;
    at = what;
    if (what === "joined") { joined = true; flowAt = Date.now(); }
    on({ t: "at", at });
  }
  function heard(m) {
    switch (m.t) {
      case "sound": if (joined && m.d instanceof ArrayBuffer) on({ t: "sound", d: Buffer.from(m.d) }); break;
      case "drawn": shownAt = 0; break;
      case "flow": flowAt = Date.now(); break;
      case "line":
        line = String(m.state); lineAt = Date.now();
        if (!facetime && line === "connected") reached("joined");
        if (!facetime && line === "closed") end("The phone hung up.");
        break;
      // Only from the page of our own: Apple's page has no words to say for the owner.
      case "ready": if (!facetime) toPage({ t: "offer", sdp: offer, ice: ICE }); break;
      case "answer": if (!facetime) { reached("waiting"); on({ t: "answer", sdp: String(m.sdp) }); } break;
      case "text": if (!facetime && joined) on({ t: "text", text: String(m.text) }); break;
      case "failed": if (!facetime) end(`The line to your phone failed: ${m.why}`); break;
    }
  }
  const toPage = (m) => { if (!over && !w.isDestroyed()) wc.send("dive-call", m); };
  /** Only the voice goes to the page; the words and the place on the screen are part of the picture. */
  const send = (m) => { if (m.t === "voice" || m.t === "hush") toPage(m); else if (!over && !film.isDestroyed()) film.webContents.send("dive-call", m); };

  let looking = false, clicked = 0, world;
  const ask = (method, params) => wc.debugger.sendCommand(method, params);
  /** Reads the page from beside its own scripts. */
  async function seen() {
    try {
      world ??= (await ask("Page.createIsolatedWorld", { frameId: (await ask("Page.getFrameTree")).frameTree.frame.id, worldName: "impex" })).executionContextId;
      return (await ask("Runtime.evaluate", { expression: `(${look})()`, contextId: world, returnByValue: true })).result.value;
    } catch { world = undefined; } // another page has come
  }
  async function step() {
    const t = Date.now();
    if (!joined && t - began > (at === "waiting" ? LET_IN_MS : OPEN_MS) + (at === "waiting" ? OPEN_MS : 0)) return end(at === "waiting" ? (facetime ? "Nobody let me into the FaceTime call." : "The phone could not reach this PC directly. FaceTime works on every network.") : "The call could not be opened.");
    if (!facetime) { if (joined && line !== "connected" && t - lineAt > LOST_MS) end("The line to the phone was lost."); return; }
    if (looking) return;
    looking = true;
    try {
      const page_ = await seen();
      if (over || !page_) return;
      const n = next(page_);
      if (n.at === "failed") return end(n.why, n.bad);
      if (joined && (n.at === "ready" || n.at === "opening")) return end("The call is over.");
      if (joined && line && line !== "connected" && t - lineAt > LOST_MS) return end("The line to FaceTime was lost.");
      if (joined && t - flowAt > ALONE_MS) return end("You left the call.");
      reached(n.at);
      if (t - clicked < 1500) return; // the page needs a moment for the last one
      if (!n.click && !n.type) return;
      clicked = t;
      await press(n.click ?? n.type);
      if (n.type) await ask("Input.insertText", { text: "IMPEX" });
    } catch { /* between two pages */ } finally { looking = false; }
  }
  // Over the debugger, one after the other: Electron 33's insertText into a page that has no focus yet brought it down in more than half of the calls.
  async function press({ x, y }) {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await ask("Input.dispatchMouseEvent", { type, x, y, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
  }

  void (async () => {
    try {
      await film.loadFile(path.join(__dirname, "film.html"));
      await w.loadURL("about:blank");
      wc.debugger.attach("1.3"); // the one way to be there before the page's own scripts
      await wc.debugger.sendCommand("Page.enable");
      await wc.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
      await wc.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: STAGE.replace("/* global STAGE */", `const STAGE = ${JSON.stringify({ size: SIZE, fps: 12 })};`) });
      timer = setInterval(() => void step(), 700);
      if (facetime) await w.loadURL(link.replace(APPLE, page)); else await w.loadFile(path.join(__dirname, "line.html"));
    } catch (e) { if (!over) end(facetime ? "Apple's FaceTime page could not be opened." : `The call could not be opened: ${e.message}`); }
  })();
  return { send, end: () => end("closed"), window: w };
}

module.exports = { createCall };
