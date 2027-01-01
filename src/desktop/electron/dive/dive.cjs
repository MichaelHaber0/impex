// IMPEX Dive in the desktop app (ADR-0393): a small bar over everything that listens, shows what IMPEX says and has the Stop button,
// and a glass pane over the watched screen for its drawings. This file has the windows, the shortcut and the screens; bar.js has the
// microphone and the pictures; IMPEX itself (src/dive/) thinks and moves the mouse. Nothing that is seen or heard is written down here.
"use strict";
const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, powerMonitor, powerSaveBlocker, screen, session, shell, systemPreferences } = require("electron");
const { randomBytes } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { createLink, waiting } = require("./link.cjs");
const { createKeyStep } = require("./key.cjs");
const { barAt, covers, inTime, isFileIn, movedTo, shortcutIn, writeCode } = require("./places.cjs");

const FONT = path.join(__dirname, "..", "..", "..", "http", "web", "font.woff2");
/** Windows can leave a window out of a picture since build 19041; before that it would paint the whole pane black. */
const LEAVES_OUT = process.platform !== "win32" || Number(os.release().split(".")[2]) >= 19041;
/** What Dive's own pages may have: the microphone ("media") and the film of the screen. */
const SEES = ["media", "display-capture"];
/** How long a picture waits for the list of the windows: on a desktop that has not said one yet, and on one that has. */
const LIST_WAIT_MS = 400, SLOW_LIST_MS = 5_000;
const MAC = process.platform === "darwin", SYSTEM = MAC ? "macOS" : "Windows"; // on a Mac: ADR-0463
const MIC_SETTINGS = { win32: "ms-settings:privacy-microphone", darwin: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone" };
/** The switches a Mac wants before anything sees the screen or uses the mouse. */
const ALLOW = { control: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility", screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture" };

/** `address`: how to ask IMPEX; `dataDir()`: its data folder; `tell`: a notification. `closed()`: it closed while the phone showed it. */
function createDive({ address, dataDir, tell, closed = () => {}, setUpPhone }) {
  let bar = null, glass = null, link = null;
  let shown = null; // the display that is watched
  let top = false, moved, wayTimer = null;
  let size = { w: 520, h: 64 };
  let settings = { keepFocus: "automatic" };
  let typedLast = false; // the last wish was typed, so the text box gets the keyboard back
  let live = false;
  let shortcut = "", held = false; // the keys, and whether Windows gave them to this window
  let hidden = false, hideKeys = "", hideHeld = false; // the bar is out of sight, Dive goes on; the keys for that, taken only while it is open
  let retry = null;
  let silentSince = 0, talkingSince = 0; // no answer from IMPEX, or a session with it
  let ready = false; // the bar's page listens
  let job = null; // the long job that runs, for an IMPEX that is started again in the middle of it
  let set = null; // jobs for later and what is waited for, for the same IMPEX (ADR-0540)
  let awake = -1; // while it runs, Windows neither sleeps nor locks by itself
  let phone = null; // tells the owner's phone what goes on, while it shows this screen (ADR-0457)
  const code = randomBytes(32).toString("hex");
  const askImpex = (route, init) => address.ask(route, { ...init, headers: { "x-impex-window": code } });

  // ---------- the two windows ----------
  function partition() {
    const own = session.fromPartition("impex-dive"); // in memory only
    const ours = (url) => isFileIn(__dirname, url);
    // The film of the screen is asked for as "media" by Electron 33 and as "display-capture" by the 45 that every download carries (E-2985).
    own.setPermissionRequestHandler((wc, perm, ok) => ok(ours(wc.getURL()) && SEES.includes(perm)));
    own.setPermissionCheckHandler((wc, perm) => ours(wc?.getURL()) && SEES.includes(perm));
    own.webRequest.onBeforeRequest((d, go) => go({ cancel: !(ours(d.url) || isFileIn(FONT, d.url) || /^(?:blob|data|devtools):/.test(d.url)) })); // these pages have no business on the net
    return own;
  }
  let own = null;
  function windowOf(page, more) {
    own ??= partition();
    const w = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      hasShadow: false, backgroundColor: "#00000000", title: "IMPEX Dive", ...more,
      webPreferences: { session: own, preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false },
    });
    w.setAlwaysOnTop(true, "screen-saver");
    // What IMPEX draws is not in the pictures it looks at. Electron 33 loses this when a hidden window is shown, so it is said each time.
    const unseen = () => { if (LEAVES_OUT) w.setContentProtection(true); };
    unseen();
    w.on("show", unseen);
    if (MAC) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }); else w.removeMenu();
    void w.loadFile(path.join(__dirname, page));
    return w;
  }
  const alive = (w) => Boolean(w && !w.isDestroyed());
  const toBar = (m) => { if (alive(bar)) bar.webContents.send("dive", m); };
  const toGlass = (m) => { if (alive(glass)) glass.webContents.send("dive", m); };

  function place() {
    if (!alive(bar) || !shown) return;
    bar.setBounds(barAt(shown.workArea, size, { top, moved: top ? undefined : moved }));
    if (alive(glass)) glass.setBounds(shown.bounds);
  }

  const displays = () => { const first = screen.getPrimaryDisplay().id; return screen.getAllDisplays().sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)); };
  /** Real pixels, which is what the hands count in; on a Mac they count in points. */
  function pixels(d) {
    if (MAC) return { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height };
    if (process.platform === "win32") { const r = screen.dipToScreenRect(null, d.bounds); return { x: r.x, y: r.y, w: r.width, h: r.height }; }
    const k = d.scaleFactor;
    return { x: Math.round(d.bounds.x * k), y: Math.round(d.bounds.y * k), w: Math.round(d.bounds.width * k), h: Math.round(d.bounds.height * k) };
  }

  // ---------- eyes ----------
  /** Tells the bar which screen to watch; `look`: a picture is wanted as soon as it can. */
  async function watchScreen(look) {
    clearInterval(listTimer);
    lists = [];
    if (phone) void showPhone();
    if (!live || settings.watch === false) return toBar({ t: "watch" });
    if (LISTS) { await listedNow(); clearInterval(listTimer); listTimer = setInterval(() => void listedNow(), 700); }
    try {
      toBar({ t: "watch", ...await sourceOf(shown), ...(look === undefined ? {} : { look }) });
    } catch { toBar({ t: "watch-failed", ...(mayLook() ? {} : { quiet: true }) }); }
  }
  /** Asking for the screens makes macOS ask the user, the first time; until they allowed it the helper says what is missing. */
  const mayLook = () => !MAC || systemPreferences.getMediaAccessStatus("screen") === "granted";
  async function sourceOf(display) {
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[Math.max(0, displays().findIndex((d) => d.id === display.id))] ?? sources[0];
    if (!source) throw new Error("no screen to watch");
    if (!mayLook()) throw new Error("not allowed yet");
    const p = pixels(display), k = MAC ? display.scaleFactor : 1; // as sharp as the screen is
    return { source: source.id, w: Math.round(p.w * k), h: Math.round(p.h * k) };
  }
  /** The phone gets the screen by its own film, also when no picture goes to Google. */
  async function showPhone() {
    const to = phone;
    try { const source = await sourceOf(shown); if (phone === to) to?.({ t: "source", source }); } catch { to?.({ t: "note", text: "This PC gives no picture of its screen." }); }
  }
  // Before a picture goes to Google IMPEX makes sure that no window with passwords could be seen in it. On Windows and on a Mac its helper watches the
  // screen; elsewhere it gets the titles of all windows, as they were before and after. A Wayland desktop asks the user each time a program
  // wants that list, so there is none, and IMPEX sends no picture.
  const LISTS = process.platform !== "win32" && !MAC && !(process.platform === "linux" && (process.env.XDG_SESSION_TYPE === "wayland" || Boolean(process.env.WAYLAND_DISPLAY)));
  let lists = [], listTimer = null;
  async function listWindows() {
    let names = [];
    try { names = (await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } })).map((s) => s.name.slice(0, 1000)); } catch { /* none */ }
    lists = names.length ? [...lists, { at: Date.now(), names }].slice(-40) : []; // the bar itself is one, so an empty list says that this computer gives none
  }
  // The list as it is now, if the desktop says it in time (a real one takes 10 ms). A desktop that keeps none (no window manager does it)
  // answers Electron 45 only after three seconds, 33 at once: no picture waits for that (E-2985). A picture whose list is late goes
  // without any, and IMPEX then counts the windows as unknown and does not look at it. So a busy desktop that does keep one is waited for.
  const listedNow = inTime(listWindows, () => (lists.length ? SLOW_LIST_MS : LIST_WAIT_MS));
  async function picture(m) {
    const to = link;
    const listed = LISTS && await listedNow();
    // Every list since a moment before it was taken: a sheet of the last seconds shows more than what is there now.
    const since = m.from - 2100, seen = listed && lists.length > 1 && lists[0].at <= m.from ? lists.filter((l) => l.at >= since).flatMap((l) => l.names) : [];
    to?.send({ t: "frame", d: Buffer.from(m.d).toString("base64"), at: m.at, ...(m.all ? { all: true } : {}), ...(m.sheet ? { sheet: true } : {}), ...(m.look === undefined ? {} : { look: m.look }), ...(LISTS && seen.length ? { windows: [...new Set(seen)].slice(0, 1000) } : {}) });
  }
  /** One picture of all screens, side by side as they stand and with their numbers; the bar puts it together. Then the sharp one of the watched screen. */
  let together = null;
  async function overview() {
    if (!live) return;
    const all = displays(), at = Date.now(); // before the pictures are taken: nothing seen in them is newer than what the helper is asked about
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1280, height: 1280 } });
      const pics = all.map((d, i) => { const s = sources.find((x) => x.display_id === String(d.id)) ?? (sources.length === all.length ? sources[i] : undefined); return { n: i + 1, x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height, here: d.id === shown.id, ...(s && !s.thumbnail.isEmpty() ? { d: s.thumbnail.toJPEG(80) } : {}) }; });
      if (!live || pics.filter((p) => p.d).length < 2) return;
      await new Promise((resolve) => { const t = setTimeout(resolve, 1500); together = () => { clearTimeout(t); resolve(); }; toBar({ t: "overview", pics, at }); });
    } catch { /* the sharp picture comes all the same */ }
  }
  const shapes = () => displays().map(pixels);
  function goTo(display, look) {
    shown = display;
    place();
    link?.send({ t: "screen", screen: pixels(display), all: shapes(), n: displays().findIndex((d) => d.id === display.id) + 1 });
    void watchScreen(look);
  }

  function works(on) {
    job = on;
    stayAwake();
  }
  function stayAwake() {
    const on = Boolean(job || (link && set));
    if (on && awake < 0) awake = powerSaveBlocker.start("prevent-display-sleep");
    if (!on && awake >= 0) { powerSaveBlocker.stop(awake); awake = -1; }
  }

  // ---------- IMPEX ----------
  function connect() {
    clearTimeout(retry);
    const before = link;
    link = null;
    before?.close(); // never two sessions for one bar
    const mine = createLink({
      ask: askImpex,
      on: (m) => { if (link === mine) heard(m); },
      ended(why, said) {
        if (link !== mine) return;
        link = null;
        live = false;
        toBar({ t: "watch" });
        toGlass({ t: "clear" });
        phone?.({ t: "cover", on: true }); // nobody says now whether passwords can be seen
        if (talkingSince && Date.now() - talkingSince > 30_000) silentSince = 0; // one that breaks at once again and again is not up
        talkingSince = 0;
        if (said) over(why);
        else tryAgain(connect, why);
      },
    });
    link = mine;
    void mine.open({ screen: pixels(shown), screens: displays().length, all: shapes(), own: [process.pid] });
  }

  /** It is the user's turn. On the phone too. */
  function over(text) { works(null); toBar({ t: "ended", text }); phone?.({ t: "state", state: "stopped" }); phone?.({ t: "note", text }); }

  /** IMPEX is starting, restarting or was updated: a while of trying, then it is the user's turn. */
  function tryAgain(what, why) {
    if (!alive(bar)) return;
    silentSince ||= Date.now();
    const text = waiting(Date.now() - silentSince);
    if (!text) return over(why);
    toBar({ t: "offline", text, job: Boolean(job) });
    phone?.({ t: "note", text });
    retry = setTimeout(what, 2000);
  }

  async function begin() {
    let status;
    let refused = "";
    writeCode(dataDir(), code);
    try { const a = await askImpex("/v1/dive"); if (a.ok) status = await a.json(); else if (a.status === 403) refused = (await a.json()).error; } catch { /* not up yet */ }
    if (!alive(bar)) return;
    if (refused) return over(refused);
    if (!status) return tryAgain(begin, "IMPEX does not answer.");
    use(status.settings);
    toBar({ t: "status", status: { ...status, keys: keys() } });
    if (!status.settings.mode) return void phone?.({ t: "note", text: "Dive has to be set up once at the PC: choose there who looks at the screen." }); // the first time: the user chooses who looks at the screen, before anything is sent
    connect();
  }

  function use(next) {
    const looked = settings.watch !== false;
    settings = next;
    if (looked !== (next.watch !== false)) void watchScreen();
    if (next.hideKeys && (next.hideKeys !== hideKeys || !hideHeld)) takeHide(next.hideKeys);
    if (next.shortcut !== shortcut) register(next.shortcut);
    toGlass({ t: "settings", settings: next });
    clearInterval(mouseTimer);
    if (next.preview) mouseTimer = setInterval(() => { if (alive(bar) && !hidden) toBar({ t: "mouse", ...share(screen.getCursorScreenPoint()) }); }, 200);
  }
  let mouseTimer; // for "What Dive sees"

  const FOR_PHONE = ["voice", "hush", "state", "heard", "said", "note", "pointer", "review", "reviewed", "cover"];
  function heard(m) {
    if (phone && FOR_PHONE.includes(m.t)) phone(m);
    // During a call the owner is not in this room: neither its loudspeaker nor its microphone is used.
    if (phone && m.t === "voice") return;
    switch (m.t) {
      case "cover": return;
      case "happened": if (m.click) follow(); break;
      case "open": talkingSince = Date.now(); use(m.settings); if (phone) link.send({ t: "phone", on: true }); if (hidden) link.send({ t: "hidden", on: true }); if (job) link.send({ ...job, t: "resume" }); if (set) link.send({ ...set, t: "set" }); break;
      case "job": return works(m.words ? m : null);
      case "jobs": {
        const later = m.later.filter((p) => !p.missed).map((p) => ({ at: p.at, words: p.words }));
        set = later.length || m.watch ? { later, ...(m.watch ? { watch: m.watch } : {}) } : null;
        stayAwake();
        break;
      }
      case "alert": tell(m.title, m.text); break;
      case "settings": use(m.settings); break;
      case "mode": live = m.mode === "live"; void watchScreen(); break;
      case "allowed": // macOS tells a program that runs already only sometimes
        if (mayLook()) void watchScreen(); else toBar({ t: "note", text: "IMPEX may see your screen now. macOS lets it begin after a restart: quit IMPEX in the menu bar, open it and open me again." });
        break;
      case "look": {
        const other = m.screen ? displays()[m.screen - 1] : undefined;
        if (other && other.id !== shown.id) return goTo(other, m.look); // the picture comes from the new screen
        if (m.all && displays().length > 1) return void overview().then(() => toBar(m));
        break;
      }
      case "pointer": case "draw": return hidden ? undefined : toGlass({ ...m, from: share(screen.getCursorScreenPoint()) });
      case "way": return makeWay(m);
      case "acted": if (!m.taken) acted(); break; // they have the keyboard: the rest of what they type must not land here
      case "hush": toGlass({ t: "clear" }); break;
    }
    if (phone && m.t === "alert") m = { ...m, quiet: true };
    toBar(phone && m.settings ? { ...m, settings: { ...m.settings, mic: false } } : m);
  }

  // ---------- on the owner's phone ----------
  /** From now on `to` hears what goes on, and this screen's microphone and loudspeaker rest. */
  function showOn(to) {
    phone = to;
    if (!alive(bar)) open(); else if (link) link.send({ t: "phone", on: true }); else { clearTimeout(retry); silentSince = 0; void begin(); }
    toBar({ t: "mic", on: false });
    void showPhone();
  }
  function hide() {
    if (!phone) return;
    phone = null;
    link?.send({ t: "phone", on: false });
    toBar({ t: "mic", on: Boolean(link && settings.mic) });
  }
  /** Written on the phone. A yes in it lets nothing go that waits for a click here (src/dive/session.ts). */
  function text(words) {
    typedLast = false;
    if (link) link.send({ t: "text", text: words, from: "phone" }); else { clearTimeout(retry); silentSince = 0; void begin(); phone?.({ t: "note", text: "Dive is starting again. Say that once more in a moment." }); }
  }
  const sound = (bytes) => link?.send({ t: "audio", d: bytes.toString("base64") });
  const share = (p) => ({ x: ((p.x - shown.bounds.x) / shown.bounds.width) * 1000, y: ((p.y - shown.bounds.y) / shown.bounds.height) * 1000 });

  /** The hands are about to press where the bar is: it goes to the other end of the screen, and back a little after the job. */
  function makeWay(m) {
    const p = { x: shown.bounds.x + (m.x / 1000) * shown.bounds.width, y: shown.bounds.y + (m.y / 1000) * shown.bounds.height };
    if (!alive(bar) || hidden || !covers(bar.getBounds(), p)) return;
    const keep = moved;
    top = p.y > shown.bounds.y + shown.bounds.height / 2;
    moved = undefined;
    place();
    clearTimeout(wayTimer);
    wayTimer = setTimeout(function back() { if (busy) { wayTimer = setTimeout(back, 1500); return; } top = false; moved = keep; place(); }, 4000);
  }
  let busy = false;
  function acted() {
    if (settings.keepFocus === "off" || !alive(bar) || hidden) return;
    if (settings.keepFocus === "on" || typedLast) { take_(bar); toBar({ t: "focus" }); }
  }
  /** The keyboard to this window; on a Mac the program has to come forward too. */
  function take_(w) { if (MAC) app.focus({ steal: true }); w.focus(); }

  /** The user works on another screen now, and IMPEX does nothing there: it looks where they are. */
  function follow() {
    if (busy || !live) return;
    const now = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (now.id !== shown.id) goTo(now);
  }

  // ---------- out of sight (ADR-0472) ----------
  const nice = (keys) => keys.replaceAll("Control", "Ctrl").replaceAll("Super", MAC ? "Command" : "Windows").replaceAll("+", " + ");
  /** Hidden, nothing of Dive is on the screen, whatever happens, until the user brings it back: no bar, no drawing, no pointer, no sign. The rest
   *  goes on: the pictures, the microphone, the work, Esc twice. A question waits for as long as they can't see it (session.ts). */
  function tuck(on) {
    if (!alive(bar) || hidden === on || (on && !ready)) return;
    if (on && !hideHeld) { toBar({ t: "note", text: `Another program uses ${nice(hideKeys)}. Choose other keys to bring me back first, in the settings.` }); return; }
    hidden = on;
    toBar({ t: "hidden", on });
    link?.send({ t: "hidden", on });
    if (on) { toGlass({ t: "hidden" }); bar.hide(); glass.hide(); } else { glass.showInactive(); bar.showInactive(); place(); }
  }
  function takeHide(wanted) {
    if (hideHeld) globalShortcut.unregister(hideKeys);
    hideKeys = wanted;
    try { hideHeld = alive(bar) && wanted !== shortcut && globalShortcut.register(wanted, () => { const back = hidden; tuck(!hidden); if (back) { take_(bar); toBar({ t: "focus" }); } }); } catch { hideHeld = false; }
    if (!hideHeld) tuck(false); // no key would bring it back
  }

  // ---------- open, close, shortcut ----------
  function open() {
    if (alive(bar)) { tuck(false); if (!bar.isVisible()) bar.show(); take_(bar); toBar({ t: "focus" }); return; }
    shown = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    top = false;
    ready = busy = typedLast = false;
    glass = windowOf("glass.html", { ...shown.bounds, focusable: false, enableLargerThanScreen: true });
    glass.setIgnoreMouseEvents(true);
    bar = windowOf("bar.html", { ...barAt(shown.workArea, size, { moved }), width: size.w, height: size.h });
    const b = bar;
    // Windows says "moved" only when the user let go of the bar, not when it is placed from here.
    if (process.platform !== "linux") b.on("moved", () => { moved = movedTo(shown.workArea, b.getBounds()); const now = screen.getDisplayMatching(b.getBounds()); if (now.id !== shown.id) goTo(now); });
    b.on("closed", () => { if (bar === b) close(); });
    b.webContents.on("render-process-gone", close);
  }
  function close() {
    set = null;
    works(null);
    clearInterval(mouseTimer);
    if (hideHeld) globalShortcut.unregister(hideKeys);
    hideHeld = hidden = false;
    clearTimeout(retry);
    clearTimeout(wayTimer);
    clearInterval(listTimer);
    link?.close();
    link = null;
    live = false;
    const calling = phone;
    phone = null;
    const old = [bar, glass];
    bar = glass = null;
    for (const w of old) if (alive(w)) w.destroy();
    if (calling) closed(); // the call ends with it
  }
  const isOpen = () => alive(bar);
  const toggle = () => (isOpen() && !hidden ? close() : open());

  function register(wanted) {
    if (held) globalShortcut.unregister(shortcut);
    shortcut = wanted;
    held = take();
    const words = wanted.replaceAll("Control", "Ctrl").replaceAll("Super", MAC ? "Command" : "Windows");
    if (!held) tell("Dive's keys are taken", `Another program uses ${words}. Open Dive from the ${MAC ? "menu bar" : "tray"} and choose other keys in its settings.`);
    toBar({ t: "keys", ...keys() });
    void report();
  }
  function take() { try { return globalShortcut.register(shortcut, toggle); } catch { return false; } } // not a key here
  const keys = () => ({ shortcut, ok: held });

  /** IMPEX answers: it hears whether the keys work, for its status page and its log. Keys that were taken are asked for again. */
  function up() {
    if (shortcut && !held && (held = take())) toBar({ t: "keys", ...keys() });
    void report();
  }
  let reporting = false, newer = false; // newer: it changed while the last word was on its way
  async function report() {
    if (!shortcut) return;
    if (reporting) { newer = true; return; }
    reporting = true;
    newer = false;
    try {
      const send = () => askImpex("/v1/dive/keys", { method: "POST", body: JSON.stringify(keys()) });
      if ((await send()).status === 403) { writeCode(dataDir(), code); await send(); } // it does not know this window yet
    } catch { /* not up: it is told when it is */ } finally { reporting = false; }
    if (newer) void report();
  }

  // ---------- what the bar says ----------
  const fromBar = (e) => alive(bar) && e.sender === bar.webContents;
  ipcMain.on("dive", (e, m) => {
    if (!m || typeof m !== "object" || !fromBar(e)) return;
    switch (m.t) {
      case "ready": if (!ready) { ready = true; place(); bar.show(); take_(bar); glass.showInactive(); silentSince = 0; void begin(); } break;
      case "size": size = { w: Math.ceil(m.w), h: Math.ceil(m.h) }; place(); break;
      case "sound": if (!phone) link?.send({ t: "audio", d: Buffer.from(m.d).toString("base64") }); break;
      case "picture": void picture(m).then(() => { if (m.all) { together?.(); together = null; } }); break;
      case "text": typedLast = true; if (link) link.send({ t: "text", text: m.text }); break;
      case "spoken": typedLast = false; break;
      case "busy": busy = Boolean(m.on); break;
      case "mic": if (phone) { if (m.on) toBar({ t: "mic", on: false }); } else link?.send(m); break;
      case "stop": works(null); link?.send(m); break;
      case "review": case "typing": case "pause": case "jobs": link?.send(m); break;
      case "settings": change(m.change); break;
      case "forget": void ask("/v1/dive/forget", {}); break;
      case "key-page": void keyStep.page(); break;
      case "key": void keyStep.use(m.key); break;
      case "again": clearTimeout(retry); silentSince = 0; void begin(); break;
      case "mic-settings": if (MIC_SETTINGS[process.platform]) void shell.openExternal(MIC_SETTINGS[process.platform]); break;
      case "allow": if (MAC && Object.hasOwn(ALLOW, m.what)) void shell.openExternal(ALLOW[m.what]); break;
      case "phone": setUpPhone?.(); break;
      case "close": close(); break;
      case "hide": tuck(true); break;
      case "scrolled": link?.send({ t: "scrolled", dir: m.dir }); break;
      case "watch-again": if (mayLook()) void watchScreen(); else toBar({ t: "watch-failed", quiet: true }); break; // asking for the screens would open macOS' question again
    }
  });
  async function ask(route, body) {
    try {
      const a = await askImpex(route, { method: "POST", body: JSON.stringify(body) });
      const answer = await a.json();
      if (!a.ok) return toBar({ t: "note", text: answer.error ?? "That did not work." });
      use(answer.settings);
      toBar({ t: "status", status: { ...answer, keys: keys() } });
      return answer;
    } catch { toBar({ t: "note", text: "IMPEX does not answer." }); }
  }
  /** Live's one step for a new user: their own free key (key.cjs). Afterwards the bar learns that Live can be chosen. */
  const keyStep = createKeyStep({
    ask: askImpex, open: (url) => shell.openExternal(url), say: (m) => toBar({ t: "key-said", ...m }),
    known: async () => { const a = await askImpex("/v1/dive"); if (!a.ok || !alive(bar)) return; const status = await a.json(); use(status.settings); toBar({ t: "status", status: { ...status, keys: keys() } }); },
  });
  /** Over the open session, so it counts at once; before there is one, to the store. */
  function change(part) {
    if (link) return link.send({ t: "settings", change: part });
    void ask("/v1/dive/settings", part).then((a) => { if (part.mode && a && !link && alive(bar)) connect(); }); // another colour does not switch the microphone on
  }

  // ---------- the screens change while it is open ----------
  function start() {
    register(shortcutIn(dataDir()));
    const again = () => {
      if (!isOpen()) return;
      const still = screen.getAllDisplays().find((d) => d.id === shown.id) ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      goTo(still);
    };
    for (const e of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(e, again);
    for (const e of ["resume", "unlock-screen"]) powerMonitor.on(e, again); // the film can stand still after that without a word
    app.on("will-quit", () => { globalShortcut.unregisterAll(); });
    app.on("before-quit", close);
  }
  return { start, up, open, close, toggle, isOpen, shortcut: () => shortcut, phone: { isOpen, close, show: showOn, hide, text, sound } };
}

module.exports = { createDive };
