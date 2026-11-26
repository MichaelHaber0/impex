// Electron, IMPEX's desktop pet: the main process. It owns the pet's little transparent window, moves it along the
// bottom of the screens (the top of the taskbar), and decides what the pet does next. The window ignores the
// mouse except over the pet itself and its speech bubble. IMPEX started this process and talks to it in JSON
// lines on stdin/stdout; when IMPEX goes away (stdin closes or its pid is gone) the pet goes too.
"use strict";
const { app, BrowserWindow, screen, ipcMain, Menu } = require("electron");
const path = require("node:path");

const W = 240; // window size in DIPs; the pet stands at the bottom centre, the bubble floats above it
const H = 250;
const FOOT = 6; // window bottom to the pet's feet
const WALK_SPEED = 52; // DIP per second
const TICK = 33; // ms per movement step while moving (about 30 fps); nothing ticks while the pet stands still

let win = null;
let x = 0, y = 0; // window top-left, DIP
let state = "idle"; // idle | walk | sit | sleep | drag | fall | happy | think | bye
let facing = 1;
let target = 0;
let moveTimer = null;
let brainTimer = null;
let lookTimer = null;
let vx = 0, vy = 0;
let drag = null; // { ox, oy, samples: [{x, y, t}] }
let bubbleOpen = false;
let stayPut = false;
let lastInteraction = Date.now();
let quitting = false;
let askSeq = 0;

app.disableHardwareAcceleration(); // a tiny window: the CPU draws it for less than a GPU process costs
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setAppUserModelId("IMPEX.Electron.Pet");

// ---------- talking to IMPEX ----------
// (A named pipe IMPEX opened: Electron's main process cannot read a piped stdin on Windows.)
const net = require("node:net");
let link = null;
const tell = (msg) => { try { link?.write(`${JSON.stringify(msg)}\n`); } catch { /* IMPEX is gone */ } };

let inbuf = "";
function onData(d) {
  inbuf += d.toString("utf8");
  let i;
  while ((i = inbuf.indexOf("\n")) >= 0) {
    const line = inbuf.slice(0, i).trim();
    inbuf = inbuf.slice(i + 1);
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.cmd === "quit") quit();
    else if (m.cmd === "show") comeHere();
    else if (m.cmd === "answer") send("answer", { id: m.id, text: String(m.text ?? "") });
  }
}
function connect(tries) {
  const s = net.connect(process.env.IMPEX_PET_PIPE);
  let up = false;
  s.on("connect", () => { up = true; link = s; });
  s.on("data", onData);
  s.on("error", () => {});
  // Once connected, a closed link means IMPEX stopped, restarted or crashed; before that, try again a little.
  s.on("close", () => (up || tries <= 0 ? quit() : setTimeout(() => connect(tries - 1), 300)));
}
if (process.env.IMPEX_PET_PIPE) connect(20);
const parent = Number(process.env.IMPEX_PET_PARENT);
if (parent > 0) {
  setInterval(() => { try { process.kill(parent, 0); } catch (e) { if (e.code !== "EPERM") quit(); } }, 5000).unref();
}

function quit() {
  if (quitting) return;
  quitting = true;
  app.quit();
  setTimeout(() => process.exit(0), 1500).unref();
}

// ---------- screens ----------
const displays = () => screen.getAllDisplays();
const centre = () => ({ x: x + W / 2, y: y + H - FOOT });
function displayAt(px, py) { return screen.getDisplayNearestPoint({ x: Math.round(px), y: Math.round(py) }); }
const floorOf = (d) => d.workArea.y + d.workArea.height; // the top of the taskbar, or the screen's bottom
const groundY = (d) => floorOf(d) - H + FOOT;
const clampX = (d, px) => Math.min(Math.max(px, d.workArea.x - W / 2 + 40), d.workArea.x + d.workArea.width - W / 2 - 40);

function place() {
  if (!win || win.isDestroyed()) return;
  // Always give the size too: moving between screens with different scaling otherwise grows the window.
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: W, height: H });
}

function send(channel, data) { if (win && !win.isDestroyed()) win.webContents.send(channel, data); }
function setState(s, extra = {}) {
  state = s;
  send("state", { state: s, facing, ...extra });
  updateLook();
}

// ---------- movement ----------
function startMoving() {
  if (moveTimer) return;
  let last = Date.now();
  moveTimer = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    step(dt);
  }, TICK);
}
function stopMoving() { if (moveTimer) clearInterval(moveTimer); moveTimer = null; }

function step(dt) {
  if (state === "walk") {
    const dir = Math.sign(target - x) || facing;
    x += dir * WALK_SPEED * dt;
    // Crossing onto another screen: stand on that screen's floor (a hop up, or a little drop).
    const d = displayAt(x + W / 2, y + H - FOOT - 2);
    const gy = groundY(d);
    if (gy > y + 2) { vy = 0; vx = dir * WALK_SPEED * 0.6; stopMoving(); setState("fall"); startMoving(); return; }
    if (gy < y) y = gy;
    if ((dir > 0 && x >= target) || (dir < 0 && x <= target)) { x = target; place(); stopMoving(); rest(); return; }
    place();
  } else if (state === "drag") {
    const p = screen.getCursorScreenPoint();
    x = p.x - drag.ox;
    y = p.y - drag.oy;
    const t = Date.now();
    drag.samples.push({ x, y, t });
    while (drag.samples.length > 6) drag.samples.shift();
    place();
  } else if (state === "fall") {
    const d = displayAt(x + W / 2, Math.max(y + H - FOOT, d0().workArea.y));
    const gy = groundY(d);
    vy = Math.min(vy + 2600 * dt, 2400);
    vx *= Math.pow(0.25, dt);
    x = clampX(d, x + vx * dt);
    y += vy * dt;
    if (y >= gy) {
      y = gy;
      place();
      stopMoving();
      const hard = vy > 900;
      vy = 0; vx = 0;
      setState("land", { hard });
      setTimeout(() => { if (state === "land") rest(); }, hard ? 650 : 420);
      return;
    }
    place();
  }
}
const d0 = () => screen.getPrimaryDisplay();

function walkTo(tx) {
  if (bubbleOpen) return;
  target = tx;
  facing = tx >= x ? 1 : -1;
  setState("walk");
  startMoving();
}

// ---------- what to do next ----------
function rest() {
  setState(Date.now() - lastInteraction > 4 * 60_000 && Math.random() < 0.5 ? "sleep" : "idle");
  think();
}

function think(delay) {
  clearTimeout(brainTimer);
  brainTimer = setTimeout(decide, delay ?? 3500 + Math.random() * 6500);
}

function decide() {
  if (!win || quitting) return;
  if (bubbleOpen || state === "drag" || state === "fall" || state === "bye" || state === "think") return think();
  const idleFor = Date.now() - lastInteraction;
  if (state === "sleep") {
    if (Math.random() < 0.12) { setState("idle", { yawn: true }); }
    return think(15_000 + Math.random() * 20_000);
  }
  if (idleFor > 5 * 60_000 && Math.random() < 0.35) { setState("sleep"); return think(30_000); }
  const r = Math.random();
  if (!stayPut && r < 0.45) {
    const here = displayAt(centre().x, centre().y - 2);
    let d = here;
    if (Math.random() < 0.12) {
      // Now and then, wander to the screen next door (if there is one along the same row).
      const side = displays().filter((o) => o.id !== here.id && Math.abs(floorOf(o) - floorOf(here)) < here.workArea.height);
      if (side.length) d = side[Math.floor(Math.random() * side.length)];
    }
    const span = Math.max(120, Math.min(d.workArea.width - 80, 900));
    let tx = d === here ? x + (Math.random() < 0.5 ? -1 : 1) * (120 + Math.random() * span * 0.6) : d.workArea.x + Math.random() * (d.workArea.width - W);
    tx = clampX(d, tx);
    if (Math.abs(tx - x) > 30) return walkTo(tx);
  }
  if (r < 0.65) setState("sit");
  else if (r < 0.8) setState("idle", { lookAround: true });
  else setState("idle");
  think();
}

// Eyes follow the mouse a little, four times a second, only while the pet is standing or sitting.
function updateLook() {
  const watching = ["idle", "sit"].includes(state) && !bubbleOpen;
  if (watching && !lookTimer) {
    let last = "";
    lookTimer = setInterval(() => {
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      const p = screen.getCursorScreenPoint();
      const cx = x + W / 2, cy = y + H - 70;
      const dx = Math.max(-1, Math.min(1, (p.x - cx) / 300));
      const dy = Math.max(-1, Math.min(1, (p.y - cy) / 300));
      const key = `${dx.toFixed(1)},${dy.toFixed(1)}`;
      if (key !== last) { last = key; send("look", { dx, dy }); }
    }, 250);
  } else if (!watching && lookTimer) {
    clearInterval(lookTimer);
    lookTimer = null;
  }
}

function comeHere() {
  // "Bring back electron" while it is already out: drop in near the mouse's screen so Michael sees it.
  const p = screen.getCursorScreenPoint();
  const d = displayAt(p.x, p.y);
  x = clampX(d, p.x - W / 2);
  y = d.workArea.y + 20;
  vy = 0; vx = 0;
  if (win && !win.isVisible()) win.showInactive();
  stopMoving();
  setState("fall");
  startMoving();
  lastInteraction = Date.now();
}

// ---------- the window ----------
function create() {
  const d = d0();
  x = d.workArea.x + d.workArea.width - W - 120;
  y = d.workArea.y + d.workArea.height - H - 260; // it drops in from a little above the taskbar
  win = new BrowserWindow({
    x, y, width: W, height: H,
    frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, focusable: true, show: false,
    backgroundColor: "#00000000", title: "Electron",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: true },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, "index.html"));
  win.once("ready-to-show", () => {
    win.showInactive();
    vy = 0;
    setState("fall");
    startMoving();
    think(4000);
    tell({ event: "ready" });
  });
  win.on("closed", () => { win = null; quit(); });
  // A screen was plugged in, removed or rescaled: land on a screen that still exists.
  const regroup = () => {
    const c = centre();
    const dd = displayAt(c.x, c.y);
    x = clampX(dd, x);
    if (state === "drag") return;
    stopMoving();
    vy = 0;
    if (y > groundY(dd)) y = groundY(dd);
    setState("fall");
    startMoving();
  };
  screen.on("display-removed", regroup);
  screen.on("display-added", regroup);
  screen.on("display-metrics-changed", regroup);
}

function showMenu() {
  const menu = Menu.buildFromTemplate([
    { label: "Talk to IMPEX…", click: () => openBubble() },
    { label: "Open IMPEX chat", click: () => tell({ event: "open" }) },
    { type: "separator" },
    { label: "Sit", click: () => { stopMoving(); setState("sit"); think(20_000); } },
    { label: "Take a nap", click: () => { stopMoving(); setState("sleep"); think(60_000); } },
    { label: "Go for a walk", click: () => { stayPut = false; const d = displayAt(centre().x, centre().y - 2); walkTo(clampX(d, d.workArea.x + Math.random() * (d.workArea.width - W))); } },
    { label: "Stay here", type: "checkbox", checked: stayPut, click: (item) => { stayPut = item.checked; } },
    { type: "separator" },
    { label: "Remove pet", click: () => remove() },
  ]);
  menu.popup({ window: win });
}

function openBubble() {
  stopMoving();
  if (state === "walk" || state === "sleep") setState("idle");
  bubbleOpen = true;
  send("bubble", { open: true });
  updateLook();
  win.focus();
}

function remove() {
  bubbleOpen = false;
  stopMoving();
  clearTimeout(brainTimer);
  setState("bye");
  tell({ event: "removed" });
  setTimeout(quit, 1300);
}

ipcMain.on("hit", (_e, over) => {
  if (!win || win.isDestroyed()) return;
  if (state === "drag") return; // keep the mouse while dragging
  win.setIgnoreMouseEvents(!over, { forward: true });
});
ipcMain.on("click", () => {
  lastInteraction = Date.now();
  if (state === "bye") return;
  if (bubbleOpen) { bubbleOpen = false; send("bubble", { open: false }); setState("idle"); think(); return; }
  stopMoving();
  setState("happy");
  setTimeout(() => { if (state === "happy") openBubble(); }, 520);
});
ipcMain.on("menu", () => { lastInteraction = Date.now(); if (state !== "bye") showMenu(); });
ipcMain.on("drag-start", (_e, p) => {
  if (state === "bye") return;
  lastInteraction = Date.now();
  bubbleOpen = false;
  send("bubble", { open: false });
  stopMoving();
  drag = { ox: p.ox, oy: p.oy, samples: [] };
  win.setIgnoreMouseEvents(false);
  setState("drag");
  startMoving();
});
ipcMain.on("drag-end", () => {
  if (state !== "drag") return;
  const s = drag?.samples ?? [];
  const a = s[0], b = s[s.length - 1];
  const dt = a && b ? (b.t - a.t) / 1000 : 0;
  vx = dt > 0 ? Math.max(-900, Math.min(900, (b.x - a.x) / dt)) : 0;
  vy = dt > 0 ? Math.max(-600, Math.min(400, (b.y - a.y) / dt)) : 0;
  drag = null;
  stopMoving();
  setState("fall");
  startMoving();
  think(5000);
});
ipcMain.on("bubble-closed", () => { bubbleOpen = false; if (state === "think") setState("idle"); think(); });
ipcMain.on("ask", (_e, text) => {
  lastInteraction = Date.now();
  const id = ++askSeq;
  setState("think");
  tell({ event: "ask", id, text: String(text).slice(0, 2000) });
});
ipcMain.on("answered", () => { if (state === "think") setState("happy"); setTimeout(() => { if (state === "happy") setState("idle"); }, 700); });
ipcMain.on("open-chat", () => tell({ event: "open" }));

app.whenReady().then(create);
app.on("window-all-closed", () => quit());
