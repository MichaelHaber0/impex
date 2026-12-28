// What runs inside IMPEX's own computer (ADR-0469): starts the screen and its window manager, and does what IMPEX asks for:
// commands, files, a look at the screen, mouse and keys, and the browser's own line. The gateway on the machine around it asks for the
// password and hands on only what lies under /computer/; nothing else reaches this port. Plain Node (18 or newer), no packages.
//
// Nothing of a command, a file or a picture is ever written to the log.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const WIDTH = 1280, HEIGHT = 800;
const HOME = process.env.HOME ?? os.homedir();
const MAX_JSON = 1_000_000, MAX_FILE = 200_000_000, MAX_OUTPUT = 200_000;
/** The exit that asks the machine around it for a fresh computer (run.sh). */
export const FRESH = 86;

/**
 * A page in this computer's own browser can send requests to this port as well. A browser always says where such a request comes from, and
 * sends a header of its own making only after asking, which nobody here allows.
 * The name asked for is the door's own as well: a page whose name was turned to this address keeps its own name.
 */
const fromDoor = (req) => req.headers.host === `127.0.0.1:${req.socket.localPort}` && req.headers["x-impex-door"] === "1" && !req.headers.origin && !Object.keys(req.headers).some((h) => h.startsWith("sec-"));
const fail = (status, message) => Object.assign(new Error(message), { status });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
async function said(req) {
  const parts = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_JSON) throw fail(413, "request too large"); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); } catch { throw fail(400, "not JSON"); }
}
/** A small program's answer; its error text when it fails. */
const tool = (file, args, o = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 20_000, maxBuffer: 40_000_000, ...o }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().slice(0, 400))) : resolve(out)));
});
const place = (p) => {
  if (typeof p !== "string" || !p || p.includes("\0")) throw fail(400, "a path is missing");
  return path.resolve(HOME, p.replace(/^~(?=\/|$)/, HOME));
};

/** The start and the end of a long output: what a build says last matters most. */
function keeper() {
  let head = "", tail = "", cut = 0;
  const half = MAX_OUTPUT / 2;
  return {
    add(s) {
      const room = half - head.length;
      if (room > 0) { head += s.slice(0, room); s = s.slice(room); }
      tail += s;
      if (tail.length > half) { cut += tail.length - half; tail = tail.slice(-half); }
    },
    text: () => (cut ? `${head}\n[... ${cut} characters left out ...]\n${tail}` : head + tail),
  };
}

/** A command in bash, with everything it started ended at the time limit or when the asker goes. */
export function runCommand({ command, cwd, timeoutMs }, gone) {
  if (typeof command !== "string" || !command.trim()) throw fail(400, "a command is missing");
  const dir = place(cwd || HOME);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw fail(400, `no such folder: ${dir}`);
  const limit = Math.min(Math.max(Number(timeoutMs) || 60_000, 1_000), 1_800_000);
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], { cwd: dir, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const out = keeper(), err = keeper();
    let why, over = false;
    const end = (code) => {
      if (over) return;
      over = true; clearTimeout(timer); gone.removeEventListener("abort", left);
      child.stdout.destroy(); child.stderr.destroy();
      resolve({ code, stdout: out.text(), stderr: err.text(), ...(why ? { stopped: why } : {}) });
    };
    const kill = (reason) => {
      why ??= reason;
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* it ended */ }
      setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it ended */ } end(null); }, 2_000);
    };
    const timer = setTimeout(() => kill(`stopped after ${Math.round(limit / 1000)} s`), limit);
    const left = () => kill("cancelled");
    gone.addEventListener("abort", left, { once: true });
    child.stdout.setEncoding("utf8").on("data", out.add);
    child.stderr.setEncoding("utf8").on("data", err.add);
    child.on("error", (e) => { err.add(e.message); end(127); });
    // Something left running in the background keeps the pipes open: the command itself is over all the same.
    child.on("exit", (code) => { setTimeout(() => { if (!why) end(code); }, 300); });
    child.on("close", (code) => { if (!why) end(code); });
  });
}

// ---------------------------------------------------------------------------------------------------------------- the screen

/** The open windows, the one on top last. */
async function windows() {
  const ids = (await tool("xprop", ["-root", "_NET_CLIENT_LIST_STACKING"]).catch(() => "")).match(/0x[0-9a-f]+/gi) ?? [];
  const front = (await tool("xprop", ["-root", "_NET_ACTIVE_WINDOW"]).catch(() => "")).match(/0x[0-9a-f]+/i)?.[0];
  const all = await Promise.all(ids.map(async (id) => {
    try {
      const [about, where] = await Promise.all([tool("xprop", ["-id", id, "WM_CLASS", "_NET_WM_NAME", "WM_NAME", "WM_STATE"]), tool("xwininfo", ["-id", id])]);
      const n = (key) => Number(new RegExp(`${key}:\\s+(-?\\d+)`).exec(where)?.[1] ?? 0);
      const title = /_NET_WM_NAME\(UTF8_STRING\) = "(.*)"/.exec(about)?.[1] ?? /WM_NAME\(\w+\) = "(.*)"/.exec(about)?.[1] ?? "";
      return {
        id, title: title.slice(0, 200), program: (/WM_CLASS\(STRING\) = .*"([^"]*)"$/m.exec(about)?.[1] ?? "").toLowerCase(), front: Number(id) === Number(front),
        hidden: /window state: Iconic/.test(about) || !/Map State: IsViewable/.test(where),
        x: n("Absolute upper-left X"), y: n("Absolute upper-left Y"), w: n("Width"), h: n("Height"),
      };
    } catch { return undefined; } // closed meanwhile
  }));
  return all.filter(Boolean);
}
const at = (list, x, y) => list.filter((w) => !w.hidden && x >= w.x && y >= w.y && x < w.x + w.w && y < w.y + w.h).at(-1);

/** The words on a picture of the screen, line by line, with the middle of each line: for models that see no pictures, and to click by words. */
async function wordsOn(png) {
  const tsv = await tool("tesseract", [png, "-", "--psm", "11", "tsv"], { env: { ...process.env, OMP_THREAD_LIMIT: "1" }, timeout: 45_000 }).catch(() => "");
  const lines = new Map();
  for (const row of tsv.split("\n").slice(1)) {
    const [, , block, par, line, , left, top, width, height, sure, ...rest] = row.split("\t");
    const word = rest.join(" ").trim();
    if (!word || Number(sure) < 40) continue;
    const key = `${block}.${par}.${line}`, box = [Number(left), Number(top), Number(left) + Number(width), Number(top) + Number(height)];
    const had = lines.get(key);
    lines.set(key, had ? { text: `${had.text} ${word}`, box: [Math.min(had.box[0], box[0]), Math.min(had.box[1], box[1]), Math.max(had.box[2], box[2]), Math.max(had.box[3], box[3])] } : { text: word, box });
  }
  return [...lines.values()].slice(0, 300).map(({ text, box }) => ({ text, x: Math.round((box[0] + box[2]) / 2), y: Math.round((box[1] + box[3]) / 2) }));
}

async function look() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-")), png = path.join(dir, "s.png"), big = path.join(dir, "b.png");
  try {
    await tool("scrot", ["-p", png]); // -p: with the pointer
    await tool("convert", [png, "-resize", "200%", big]); // small screen letters are read far better twice as large
    const [list, words] = await Promise.all([windows(), wordsOn(big)]);
    return { width: WIDTH, height: HEIGHT, windows: list, words: words.map((w) => ({ text: w.text, x: Math.round(w.x / 2), y: Math.round(w.y / 2) })), png: fs.readFileSync(png).toString("base64") };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const PROGRAM_OF_WEB = /chrom|firefox/i, TERMINAL = /term$|terminal|konsole/i;
/** The browser has its own tools, which know what a button is called, and commands have theirs: hands on those windows would go around both. */
function offLimits(w) {
  if (w && PROGRAM_OF_WEB.test(w.program)) throw fail(409, "That is the browser. Use web_go, web_read and web_act for pages: they know what each control is called.");
  if (w && TERMINAL.test(w.program)) throw fail(409, "That is a terminal. Use computer_run for commands.");
}
const spot = (v, max, name) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0 || n >= max) throw fail(400, `${name} must lie between 0 and ${max - 1}`); return n; };

/** What stands in the menu of programs, without the browser and terminals: those have tools of their own. */
function programs() {
  const dir = "/usr/share/applications", all = new Set();
  for (const f of fs.readdirSync(dir)) {
    const text = f.endsWith(".desktop") ? fs.readFileSync(path.join(dir, f), "utf8") : "", name = path.basename(/^Exec=(\S+)/m.exec(text)?.[1] ?? "");
    if (name && !/^Terminal=true/m.test(text) && !PROGRAM_OF_WEB.test(name) && !TERMINAL.test(name) && !/^(?:sh|bash|dash|env|python[\d.]*|perl|node|sudo)$/.test(name)) all.add(name);
  }
  return [...all].sort();
}

async function act(i) {
  const point = () => [spot(i.x, WIDTH, "x"), spot(i.y, HEIGHT, "y")];
  const front = async () => { const w = (await windows()).find((x) => x.front); offLimits(w); if (!w) throw fail(409, "No window is in front: open a program first."); return w; };
  switch (i.action) {
    case "click": case "double_click": case "right_click": {
      const [x, y] = point();
      offLimits(at(await windows(), x, y));
      await tool("xdotool", ["mousemove", "--sync", String(x), String(y), "click", ...(i.action === "double_click" ? ["--repeat", "2", "--delay", "80"] : []), i.action === "right_click" ? "3" : "1"]);
      break;
    }
    case "drag": {
      const [x, y] = point(), list = await windows(), tx = spot(i.toX, WIDTH, "to_x"), ty = spot(i.toY, HEIGHT, "to_y");
      offLimits(at(list, x, y)); offLimits(at(list, tx, ty));
      await tool("xdotool", ["mousemove", "--sync", String(x), String(y), "mousedown", "1", "mousemove", "--sync", String(Math.round((x + tx) / 2)), String(Math.round((y + ty) / 2)), "mousemove", "--sync", String(tx), String(ty), "mouseup", "1"]);
      break;
    }
    case "scroll": {
      const [x, y] = point();
      offLimits(at(await windows(), x, y));
      await tool("xdotool", ["mousemove", "--sync", String(x), String(y), "click", "--repeat", "5", "--delay", "20", i.text === "up" ? "4" : "5"]);
      break;
    }
    case "type": {
      if (typeof i.text !== "string" || !i.text) throw fail(400, "text is missing");
      await front();
      await tool("xdotool", ["type", "--clearmodifiers", "--delay", "12", "--", i.text.slice(0, 5_000)], { timeout: 120_000 });
      break;
    }
    case "key": {
      if (!/^[A-Za-z0-9_]+(?:\+[A-Za-z0-9_]+)*$/.test(i.text ?? "")) throw fail(400, "a key looks like Return, Escape, ctrl+s or alt+F4");
      await front();
      await tool("xdotool", ["key", "--clearmodifiers", i.text]);
      break;
    }
    case "focus": case "close": {
      const want = String(i.text ?? "").toLowerCase();
      const w = want && (await windows()).findLast((x) => x.title.toLowerCase().includes(want) || x.program.includes(want));
      if (!w) throw fail(404, `no open window is called "${String(i.text ?? "").slice(0, 80)}"`);
      if (i.action === "focus") await tool("wmctrl", ["-i", "-a", w.id]); else await tool("wmctrl", ["-i", "-c", w.id]);
      break;
    }
    case "open": {
      const program = i.text?.trim(), file = i.file && place(i.file);
      if (!program && !file) throw fail(400, "a program or a file is missing");
      if (file && !fs.existsSync(file)) throw fail(404, `no such file: ${file}`);
      const known = programs();
      if (program && !known.includes(program)) throw fail(404, `"${program.slice(0, 80)}" is no program with a window here. There are: ${known.join(", ")}. For commands use computer_run, for web pages web_go.`);
      const before = new Set((await windows()).map((w) => w.id)), name = program ?? path.basename(file);
      const child = spawn(program ?? "xdg-open", file ? [file] : [], { cwd: HOME, detached: true, stdio: "ignore" });
      let ended;
      child.on("error", (e) => { ended = e.message; }).on("exit", (code) => { ended ??= code; });
      child.unref();
      // An office takes 10 seconds and more on this machine.
      for (let t = 0; t < 80; t++) {
        await nap(500);
        if ((await windows()).some((w) => !before.has(w.id) && !w.hidden)) return { ok: true };
        if (ended !== undefined && ended !== 0) throw fail(409, `"${name}" did not start (it ended with ${ended})`);
      }
      throw fail(409, `"${name}" opened no window within 40 seconds`);
    }
    default: throw fail(400, "no such action");
  }
  await nap(400);
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------- the browser

const browsers = new Map(); // by name: { port, proc, files, used, open }
const NAME = /^[a-z0-9-]{1,40}$/;

/** A Chromium of its own for each of IMPEX's workspaces, seen on the screen. Its line is handed out only through `tunnel`. */
async function startBrowser(name) {
  if (!NAME.test(name ?? "")) throw fail(400, "a browser needs a name");
  const had = browsers.get(name);
  if (had?.port) { had.used = Date.now(); return { files: had.files }; }
  // Two at most: each takes several hundred megabytes. One that somebody works with stays.
  while (browsers.size >= 2) {
    const old = [...browsers.entries()].filter(([, b]) => !b.open).sort(([, a], [, b]) => a.used - b.used)[0];
    if (!old) throw fail(503, "two browsers are at work here already; try again in a moment");
    await stopBrowser(old[0]);
  }
  const all = path.join(HOME, ".browsers"), dir = path.join(all, name), files = path.join(all, `${name}.files`), portFile = path.join(dir, "DevToolsActivePort");
  // What was brought and sent has been used; a workspace not seen for a month is forgotten.
  fs.rmSync(files, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(files, { recursive: true });
  fs.utimesSync(dir, new Date(), new Date());
  for (const n of fs.readdirSync(all)) if (Date.now() - fs.statSync(path.join(all, n)).mtimeMs > 30 * 86_400_000) fs.rmSync(path.join(all, n), { recursive: true, force: true });
  for (const f of ["DevToolsActivePort", "SingletonLock", "SingletonCookie", "SingletonSocket"]) fs.rmSync(path.join(dir, f), { force: true });
  // Chromium's own inner fence needs rights this computer is not given; the computer itself is the fence (ADR-0469).
  const proc = spawn("chromium", ["--no-sandbox", "--test-type", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update", "--disable-default-apps", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio", "--password-store=basic",
    "--renderer-process-limit=3", "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,IsolateOrigins,site-per-process", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", `--window-size=${WIDTH},${HEIGHT}`, "--window-position=0,0", "about:blank"], { stdio: "ignore", detached: true });
  let ended = false;
  const b = { port: 0, proc, files, used: Date.now(), open: 0 };
  browsers.set(name, b);
  const over = () => { ended = true; if (browsers.get(name) === b) browsers.delete(name); };
  proc.on("exit", over).on("error", over);
  for (let t = 0; t < 300 && !ended; t++) {
    const port = Number(fs.readFileSync(portFile, { encoding: "utf8", flag: "a+" }).split("\n")[0]);
    if (port > 0) { b.port = port; return { files }; }
    await nap(100);
  }
  await stopBrowser(name);
  throw fail(502, "the browser did not start");
}
async function stopBrowser(name) {
  const b = browsers.get(name);
  if (!b) return;
  browsers.delete(name);
  const over = new Promise((r) => (b.proc.exitCode === null && b.proc.signalCode === null ? b.proc.once("exit", r) : r()));
  try { process.kill(-b.proc.pid, "SIGTERM"); } catch { return; }
  await Promise.race([over, nap(4_000)]);
  try { process.kill(-b.proc.pid, "SIGKILL"); } catch { /* it ended */ }
}
/** The browser's own line (DevTools), for whoever came through the gateway. */
function tunnel(req, socket, head) {
  const name = /^\/computer\/browser\/([a-z0-9-]{1,40})$/.exec(req.url ?? "")?.[1], b = name && browsers.get(name);
  if (!b?.port || !fromDoor(req)) return void socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n", () => socket.destroy());
  const line = net.connect(b.port, "127.0.0.1", () => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: impex-line\r\n\r\n");
    if (head.length) line.write(head);
    line.pipe(socket).pipe(line);
  });
  b.open++; b.used = Date.now();
  let over = false;
  const done = () => { if (!over) { over = true; b.open--; b.used = Date.now(); } line.destroy(); socket.destroy(); };
  for (const s of [line, socket]) s.on("error", done).on("close", done);
}

// ---------------------------------------------------------------------------------------------------------------- files

function list(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).slice(0, 1_000).map((e) => {
    const s = fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false });
    return { name: e.name, folder: s?.isDirectory() ?? false, bytes: s?.isFile() ? s.size : 0 };
  });
}
async function putFile(req, file, limit = MAX_FILE) {
  if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) throw fail(409, `${file} is a folder`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Written beside it first: a line that breaks leaves the old file as it was.
  const part = `${file}.part-${process.pid}-${Date.now()}`;
  let size = 0;
  try {
    const out = fs.createWriteStream(part, { flags: "wx" });
    await new Promise((resolve, reject) => {
      out.on("error", reject).on("finish", resolve);
      req.on("data", (c) => { size += c.length; if (size > limit) reject(fail(413, `a file may have ${limit / 1e6} MB at most`)); else if (!out.write(c)) { req.pause(); out.once("drain", () => req.resume()); } });
      req.on("end", () => out.end()).on("error", reject).on("close", () => { if (!req.complete) reject(fail(400, "the file did not come whole")); });
    });
    fs.renameSync(part, file);
  } catch (e) { fs.rmSync(part, { force: true }); throw e; }
  return { path: file, bytes: size };
}
function getFile(res, file) {
  const s = fs.statSync(file, { throwIfNoEntry: false });
  if (!s) throw fail(404, `no such file: ${file}`);
  if (s.isDirectory()) return json(res, 200, { folder: file, entries: list(file) });
  if (!s.isFile()) throw fail(409, `${file} is no ordinary file`);
  if (s.size > MAX_FILE) throw fail(413, `${file} is larger than ${MAX_FILE / 1e6} MB`);
  res.writeHead(200, { "content-type": "application/octet-stream", "content-length": s.size });
  fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

async function status() {
  const s = fs.statfsSync(HOME), number = (f) => { try { return Number(fs.readFileSync(f, "utf8")) || undefined; } catch { return undefined; } };
  return {
    ok: true, system: "Debian Linux", cores: os.cpus().length, upSeconds: Math.round(process.uptime()),
    memoryMB: Math.round((number("/sys/fs/cgroup/memory.max") ?? os.totalmem()) / 1e6), memoryUsedMB: Math.round((number("/sys/fs/cgroup/memory.current") ?? os.totalmem() - os.freemem()) / 1e6),
    diskFreeGB: Math.round(s.bavail * s.bsize / 1e8) / 10, browsers: browsers.size, home: HOME, windows: (await windows()).map((w) => w.title || w.program),
  };
}

/** `fresh`: what happens when a fresh computer is asked for. */
export function createComputer({ fresh = () => process.exit(FRESH) } = {}) {
  const server = http.createServer(async (req, res) => {
    const gone = new AbortController();
    res.on("close", () => { if (!res.writableEnded) gone.abort(); });
    try {
      if (!fromDoor(req)) throw fail(403, "not from the door");
      const url = new URL(req.url ?? "/", "http://computer"), route = `${req.method} ${url.pathname}`;
      if (route === "GET /computer/status") return json(res, 200, await status());
      if (route === "POST /computer/run") return json(res, 200, await runCommand(await said(req), gone.signal));
      if (route === "POST /computer/look") return json(res, 200, await look());
      if (route === "POST /computer/act") return json(res, 200, await act(await said(req)));
      if (route === "POST /computer/browser") {
        const { name, close } = await said(req);
        if (!close) return json(res, 200, await startBrowser(name));
        await stopBrowser(name);
        return json(res, 200, { ok: true });
      }
      if (route === "GET /computer/file") return getFile(res, place(url.searchParams.get("path")));
      if (route === "PUT /computer/file") return json(res, 200, await putFile(req, place(url.searchParams.get("path"))));
      if (route === "POST /computer/fresh") { json(res, 200, { ok: true }); return void setTimeout(fresh, 300); }
      throw fail(404, "not offered here");
    } catch (e) {
      if (!res.headersSent) json(res, e.status ?? 500, { error: String(e?.message ?? e).slice(0, 500) }); else res.destroy();
    }
  });
  server.requestTimeout = 0;
  server.on("upgrade", tunnel);
  /** A browser nobody has worked with for ten minutes gives its memory back to the models beside it. */
  const idle = setInterval(() => { for (const [name, b] of browsers) if (!b.open && Date.now() - b.used > 600_000) void stopBrowser(name); }, 30_000);
  idle.unref();
  return { server, atRest: () => browsers.size === 0, close: async () => { clearInterval(idle); server.close(); for (const name of [...browsers.keys()]) await stopBrowser(name); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  fs.rmSync("/tmp/.X1-lock", { force: true }); // left by a computer that was cut off
  // Without its screen this computer is of no use: when a part ends, all of it ends, and the machine around it starts it again.
  const part = (file, args) => spawn(file, args, { stdio: "ignore" }).on("exit", () => process.exit(1)).on("error", () => process.exit(1));
  part("Xvfb", [":1", "-screen", "0", `${WIDTH}x${HEIGHT}x24`, "-nolisten", "tcp", "-ac"]);
  for (let t = 0; t < 100 && !fs.existsSync("/tmp/.X11-unix/X1"); t++) await nap(100);
  part("openbox", []);
  const { server, atRest } = createComputer();
  // The browser must stay up to date, and nobody else looks after this computer: once a day, when no browser is open.
  const mark = "/var/tmp/impex-updated";
  if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
  setInterval(() => {
    if (!atRest() || Date.now() - fs.statSync(mark).mtimeMs < 24 * 3_600_000) return;
    fs.writeFileSync(mark, "");
    spawn("sudo", ["sh", "-c", "apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get -yq -o Dpkg::Options::=--force-confold upgrade && apt-get clean"], { stdio: "ignore" }).on("error", () => undefined);
  }, 1_800_000);
  server.listen(8090, "0.0.0.0", () => console.log("IMPEX's own computer is up"));
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
}
