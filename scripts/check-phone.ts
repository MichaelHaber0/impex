// Dive from the owner's iPhone, once through in real windows (ADR-0457): the PC's side in the real Electron, IMPEX's Dive with a model that
// is played here, the server's meeting point with its real HTTP, a page that stands in for Apple's FaceTime page, and a headless Chrome with a
// virtual passkey as the iPhone. No network outside this computer. Not proven by it: Apple's page after "let in", a real iPhone, Safari.
//   xvfb-run -a -s "-screen 0 1280x800x24" node scripts/check-phone.ts [--shots <folder>]        (Windows: node scripts/check-phone.ts)
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import type { Brain, BrainEvents } from "../src/dive/brain.ts";
import { createDive, diveRoutes } from "../src/dive/dive.ts";
import { createDiveStore } from "../src/dive/store.ts";
import { createPcRelay } from "../src/phone/relay.ts";

const require_ = createRequire(import.meta.url), ROOT = path.join(import.meta.dirname, "..");
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1]! : undefined;
const data = fs.mkdtempSync(path.join(os.tmpdir(), "impex-check-phone-"));
const LINK = `https://facetime.apple.com/join#v=1&p=AbCdEfGhIjKlMnOp&k=${"a_-9".repeat(11)}`;

// ---------- IMPEX ----------
let secret = "", stuck = false, heard: Buffer[] = [];
const told: string[] = [];
let ev: BrainEvents | undefined;
const store = createDiveStore(data);
store.change({ mode: "live" });
const quiet = { info() {}, warn: (e: string, d: unknown) => console.log("  log:", e, d), error() {}, debug() {}, redact: (s: string) => s };
const dive = createDive({
  store, logger: quiet as never, autonomy: () => "full", halted: () => undefined, noLive: () => undefined, noHands: "not in this check", hears: true, hands: () => "not in this check",
  eyes: () => ({ guard() {}, secret: () => (stuck ? new Promise<string>(() => {}) : Promise.resolve(secret)), close() {} }),
  live: (_s, _t, events) => { ev = events; setTimeout(() => events.ready(), 20); return { kind: "live", hear: (b) => void heard.push(b), micOff() {}, see() {}, tell: (t) => void told.push(t), close() {} } satisfies Brain; },
});
const send = (res: http.ServerResponse, status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const read = async (req: http.IncomingMessage) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return JSON.parse(Buffer.concat(parts).toString() || "{}"); };
const impex = http.createServer((req, res) => void diveRoutes(dive, req, res, new URL(req.url!, "http://x").pathname, { send, json: async (schema) => { const r = schema.safeParse(await read(req)); if (!r.success) send(res, 400, { error: r.error.message }); return r.data; } }));

// ---------- the server, and what stands in for Apple ----------
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY); INSERT INTO accounts VALUES ('me')");
const wires = { offer: [] as unknown[], answer: [] as unknown[] };
let letIn = false;
const APPLE = `<!doctype html><meta charset=utf-8><body style="background:#222;color:#fff"><div id=a><input id="name-entry" aria-label="Name"><button id=c>Continue</button></div><script src="/ft.js"></script>`;
const APPLE_JS = `const b=document.body;c.onclick=()=>{if(!document.getElementById("name-entry").value)return;window.named=document.getElementById("name-entry").value;b.innerHTML='<ui-button id=j style="display:inline-block;padding:9px">Join</ui-button>';j.onclick=join};
async function join(){b.innerHTML='<p>Waiting to be let in…</p><button>Leave</button>';while(!(await(await fetch("/ft/in")).json()))await new Promise(r=>setTimeout(r,200));
const s=await navigator.mediaDevices.getUserMedia({video:{height:{ideal:720},facingMode:"user"},audio:true}),p=new RTCPeerConnection();for(const t of s.getTracks())p.addTrack(t,s);
await p.setLocalDescription(await p.createOffer());await new Promise(r=>{p.onicegatheringstatechange=()=>p.iceGatheringState==="complete"&&r();setTimeout(r,2000)});await fetch("/ft/offer",{method:"POST",body:JSON.stringify({sdp:p.localDescription.sdp,name:window.named})});
let a;while(!(a=await(await fetch("/ft/answer")).json()))await new Promise(r=>setTimeout(r,100));await p.setRemoteDescription({type:"answer",sdp:a.sdp});b.innerHTML='<button>Leave</button>'}`;
const jobs: Array<{ n: number; code: string }> = [], waiting = new Map<number, (a: { v?: unknown; e?: string }) => void>();
let seq = 0;
let relay: ReturnType<typeof createPcRelay>;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, origin);
  if (await relay.http(req, res, url, "127.0.0.1")) return;
  if (url.pathname === "/join") return void res.writeHead(200, { "content-type": "text/html", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'" }).end(APPLE);
  if (url.pathname === "/ft.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(APPLE_JS);
  if (url.pathname === "/ft/in") return send(res, 200, letIn);
  if (url.pathname === "/caller") return void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>caller</title>");
  if (url.pathname === "/app/next") { for (let i = 0; i < 200 && !jobs.length; i++) await sleep(10); return send(res, 200, jobs.shift() ?? null); }
  if (url.pathname === "/app/answer") { const a = await read(req); waiting.get(a.n)?.(a); return send(res, 200, {}); }
  const wire = url.pathname === "/ft/offer" ? wires.offer : url.pathname === "/ft/answer" ? wires.answer : undefined;
  if (!wire) return send(res, 404, {});
  if (req.method === "POST") { wire.push(await read(req)); return send(res, 200, {}); }
  return send(res, 200, wire.shift() ?? null);
});
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));
const origin = `http://localhost:${await listen(server)}`, inside = `http://127.0.0.1:${await listen(impex)}`;
const words: string[] = [];
relay = createPcRelay({ db, origin, pollMs: 2000, say: (_who, text) => void words.push(text) });

// ---------- the desktop app ----------
const MAIN = `
const { app, BrowserWindow } = require("electron");
const D = ${JSON.stringify(path.join(ROOT, "src/desktop/electron/dive"))};
const q = require(D + "/phone/qr.cjs"), real = q.qr; q.qr = (t) => { globalThis.code = t; return real(t); };
const c = require(D + "/phone/call.cjs"), calls = c.createCall; c.createCall = (o) => calls({ ...o, on: (m) => { if (["at", "end"].includes(m.t)) console.log("  call: " + (m.at || m.why)); o.on(m); } });
const { createDive } = require(D + "/dive.cjs"), { createPhone } = require(D + "/phone/phone.cjs");
const tell = (a) => console.log("  told: " + a), dataDir = () => ${JSON.stringify(data)};
globalThis.BrowserWindow = BrowserWindow;
globalThis.dive = createDive({ address: { ask: (r, i) => fetch(${JSON.stringify(inside)} + r, i) }, dataDir, tell, closed: () => phone.end(), setUpPhone: () => phone.open() });
globalThis.phone = createPhone({ dataDir, dive: dive.phone, tell, origin: ${JSON.stringify(origin)}, faceTime: ${JSON.stringify(origin)} });
globalThis.all = () => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL().replace(/^.*\\//, "").replace(/#.*/, ""));
app.on("window-all-closed", () => {});
app.whenReady().then(() => { const w = globalThis.wall = new BrowserWindow({ x: 0, y: 0, width: 1280, height: 800, frame: false }); w.loadURL("data:text/html,<body style='margin:0;background:%23c00000'>"); dive.start(); phone.start(); console.log("READY"); });
// Over HTTP: on Windows a program with windows gets nothing from its standard input.
(async () => { for (;;) try { const job = await (await fetch(${JSON.stringify(origin)} + "/app/next")).json(); if (!job) continue; const { n, code } = job; void (async () => { let a; try { a = { v: await (0, eval)("(async () => {" + code + "})()") }; } catch (e) { a = { e: String(e.stack) }; } await fetch(${JSON.stringify(origin)} + "/app/answer", { method: "POST", body: JSON.stringify({ n, ...a }) }); })(); } catch { await new Promise((r) => setTimeout(r, 200)); } })();
`;
fs.writeFileSync(path.join(data, "main.cjs"), MAIN);
const child = spawn(require_("electron") as unknown as string, [path.join(data, "main.cjs"), "--no-sandbox", "--use-fake-device-for-media-stream", `--user-data-dir=${path.join(data, "profile")}`], { stdio: ["ignore", "pipe", "pipe"] });
let rest = "", up = false;
child.stdout.on("data", (d) => { rest += d; for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) { const l = rest.slice(0, i); rest = rest.slice(i + 1); if (l === "READY") up = true; else if (l.trim()) console.log(l); } });
child.stderr.on("data", (d) => { if (process.argv.includes("--loud")) process.stderr.write(d); });
const ask = async (code: string): Promise<any> => { const n = ++seq, a = await new Promise<{ v?: unknown; e?: string }>((r) => { waiting.set(n, r); jobs.push({ n, code }); setTimeout(() => r({ e: `no answer from the app to: ${code.slice(0, 80)}` }), 20_000).unref(); }); if (a.e) throw new Error(a.e); return a.v; };

// ---------- the checks ----------
let bad = 0;
setTimeout(() => { console.log("FAIL it hangs"); child.kill(); process.exit(1); }, 5 * 60_000).unref();
const until = async <T>(what: string, seconds: number, is: () => T | Promise<T>): Promise<T> => { for (const end = Date.now() + seconds * 1000; ;) { const v = await is(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${seconds} s for: ${what}`); await sleep(100); } };
const step = async (name: string, run: () => Promise<string | void>) => {
  if (bad) return;
  try { console.log(`ok   ${name}${((s) => (s ? `: ${s}` : ""))(await run())}`); } catch (e) {
    bad++;
    console.log(`FAIL ${name}: ${(e as Error).message}`);
    for (const w of await ask(`return Promise.all(BrowserWindow.getAllWindows().map(async (w) => [w.webContents.getURL().slice(-60), await w.webContents.executeJavaScript("document.body.innerText.slice(0, 300)").catch(String)]))`)) console.log("  window", w);
    if (caller) console.log("  caller", await caller.evaluate("window.p && [p.connectionState, p.iceConnectionState, film.videoWidth, film.readyState, film.videoWidth ? look() : 0]").catch(String), await ask(`const w = BrowserWindow.getAllWindows().find((w) => /\\/join/.test(w.webContents.getURL())); return w && (await w.webContents.capturePage()).getSize()`));
    console.log("  phone", phone?.url(), await phone?.textContent("#says").catch(() => ""));
  }
};
/** The same for sound with small gaps, as a line has them: the middle one of its quarter seconds. */
const steady = (pcm: Buffer, rate: number, hz: number) => { const n = Math.floor(rate / 4) * 2, all = Array.from({ length: Math.floor(pcm.length / n) }, (_, i) => tone(pcm.subarray(i * n, (i + 1) * n), rate, hz)).sort((a, b) => a - b); return all[all.length >> 1] ?? 0; };
/** How strong one tone is among all of the sound: 1 = nothing else. */
function tone(pcm: Buffer, rate: number, hz: number): number {
  let re = 0, im = 0, all = 0;
  const n = pcm.length >> 1;
  for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2) / 32768; re += v * Math.cos((2 * Math.PI * hz * i) / rate); im += v * Math.sin((2 * Math.PI * hz * i) / rate); all += v * v; }
  return all ? (2 * (re * re + im * im)) / (n * all) : 0;
}
const sine = (hz: number, seconds: number) => { const b = Buffer.alloc(Math.round(24000 * seconds) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / 24000) * 12000), i * 2); return b; };
/** Dive speaks only to somebody who asked. */
const speaks = (seconds: number) => { relay.text("me", "what is on my screen?"); setTimeout(() => { ev!.said("A red wall.", false); ev!.voice(sine(1000, seconds)); ev!.said("", true); }, 600); };
let chrome: any, phone: any, caller: any;
/** What a page of the phone sees: the colour in the upper picture, and how loud one tone is in what it hears. */
const watch = `window.look = () => { const c = document.createElement("canvas"); c.width = c.height = 100; const g = c.getContext("2d"); g.drawImage(window.film, 0, 0, 100, 100); return [...g.getImageData(50, 20, 1, 1).data].slice(0, 3); };
window.loud = (hz) => { const a = new Float32Array(window.ear.frequencyBinCount); window.ear.getFloatFrequencyData(a); const at = Math.round(hz / (window.ear.context.sampleRate / window.ear.fftSize)); return Math.max(...a.slice(at - 2, at + 3)); };
window.listen = (stream) => { const x = new AudioContext(); window.ear = x.createAnalyser(); window.ear.fftSize = 4096; x.createMediaStreamSource(stream).connect(window.ear); };`;
const red = (c: number[]) => c[0]! > 120 && c[1]! < 60 && c[2]! < 60;
const calls = () => ask(`return all().filter((u) => /^join|^line/.test(u)).length`);

try {
  await until("Electron", 40, () => up);
  const { chromium } = ((): any => { for (const from of [ROOT, "/opt/node22/lib/node_modules"]) for (const name of ["playwright", "playwright-core"]) try { return createRequire(`${from}/`)(name); } catch { /* the next one */ } throw new Error("Playwright is not here: npm install --no-save playwright-core"); })();
  chrome = await chromium.launch({ ...(process.platform === "win32" ? { channel: "chrome" } : {}), args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  const iphone = await chrome.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await iphone.addInitScript("location.protocol && Object.defineProperty(window, 'left', { value: [], writable: true })");
  phone = await iphone.newPage();
  const cdp = await iphone.newCDPSession(phone);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const shot = async (page: any, name: string) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const says = () => phone.textContent("#says") as Promise<string>;
  await phone.route("https://facetime.apple.com/**", (r: any) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>FaceTime opens</title>" }));

  await step("the PC shows a code, the phone makes a passkey and gets the words for the chat", async () => {
    await ask("phone.open()");
    const url = await until("the code", 20, () => ask("return globalThis.code"));
    if (shots) { await sleep(500); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, "pc-code.png"), Buffer.from(await ask(`const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("setup.html")); return (await w.webContents.capturePage()).toPNG().toString("base64")`), "base64")); }
    await phone.goto(url);
    await phone.click("#connect");
    await until("the words", 10, () => phone.isVisible("#words"));
    await shot(phone, "phone-code");
    const words = await phone.textContent("#words");
    if (!/connected/.test(relay.text("me", words).reply ?? "")) throw new Error(`the chat was not tied by "${words}"`);
    await until("the PC says that all is set", 5, () => ask(`return BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("setup.html")).webContents.executeJavaScript('!document.getElementById("done").hidden')`));
    await ask(`BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("setup.html")).close()`);
    return words;
  });

  await step("without Face ID nothing opens", async () => {
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
    await phone.goto("about:blank");
    await phone.goto(/https?:\S+/.exec(relay.text("me", `FaceTime me ${LINK}`).reply!)![0]);
    await until("the button", 10, () => phone.isVisible("#facetime"));
    await shot(phone, "phone-start");
    await phone.click("#facetime");
    await until("the refusal", 20, async () => /did not say yes/i.test(await says()));
    if (await calls()) throw new Error("a call began");
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  });

  await step("with Face ID the PC joins the call as IMPEX and waits to be let in", async () => {
    await sleep(500);
    await phone.click("#facetime");
    await until("the phone goes to FaceTime", 15, () => phone.url().startsWith("https://facetime.apple.com/join"));
    await until("the PC at the door", 20, () => ask(`const w = BrowserWindow.getAllWindows().find((w) => /\\/join/.test(w.webContents.getURL())); return w && w.webContents.executeJavaScript('/Waiting to be let in/.test(document.body.innerText)')`));
    if (await ask(`return BrowserWindow.getAllWindows().some((w) => /\\/join/.test(w.webContents.getURL()) && w.isVisible())`)) throw new Error("the call's window can be seen");
    if (!await ask("return dive.isOpen()")) throw new Error("Dive did not open");
  });

  // Without a window manager Linux paints the glass pane black over everything.
  const noGlass = () => process.platform === "linux" ? until("the pane", 5, () => ask(`const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("glass.html")); w?.hide(); return Boolean(w)`)) : undefined;
  await sleep(500);
  await noGlass()?.catch(() => {});
  caller = await (await chrome.newContext()).newPage();
  await step("let in, the phone sees the screen of the PC", async () => {
    await caller.goto(`${origin}/caller`);
    await caller.evaluate(watch);
    letIn = true;
    const offer = await until("the call", 15, () => wires.offer.shift() as { sdp: string; name: string } | undefined);
    if (offer!.name !== "IMPEX") throw new Error(`it came as "${offer!.name}"`);
    const sdp = await caller.evaluate(`(async (sdp) => {
      const p = window.p = new RTCPeerConnection(), x = window.x = new AudioContext(), o = window.o = x.createOscillator(), to = x.createMediaStreamDestination(); o.frequency.value = 440; const v = window.v = x.createGain(); v.gain.value = 0; o.connect(v).connect(to); o.start();
      window.film = document.createElement("video"); film.muted = true; document.body.append(film);
      p.ontrack = ({ track }) => { if (track.kind === "video") { film.srcObject = new MediaStream([track]); film.play(); } else { const s = new MediaStream([track]), a = new Audio(); a.srcObject = s; a.muted = true; a.play(); listen(s); } };
      await p.setRemoteDescription({ type: "offer", sdp }); p.addTrack(to.stream.getAudioTracks()[0], to.stream);
      await p.setLocalDescription(await p.createAnswer()); await new Promise((r) => { p.onicegatheringstatechange = () => p.iceGatheringState === "complete" && r(); setTimeout(r, 2000); }); return p.localDescription.sdp; })(${JSON.stringify(offer!.sdp)})`);
    wires.answer.push({ sdp });
    let c: number[] | false = [];
    try { c = await until("the red screen", 12, async () => { const c = await caller.evaluate("film.videoWidth ? look() : [0,0,0]"); return red(c) && c; }); await sleep(1500); } finally { if (shots) fs.writeFileSync(path.join(shots, "facetime-picture.png"), Buffer.from((await caller.evaluate(`(() => { const c = document.createElement("canvas"); c.width = film.videoWidth; c.height = film.videoHeight; c.getContext("2d").drawImage(film, 0, 0); return c.toDataURL().split(",")[1]; })()`)), "base64")); }
    return `${await caller.evaluate("film.videoWidth + ' x ' + film.videoHeight")}, colour ${c}`;
  });

  await step("the page of the call gets neither the camera nor the microphone of this room, nor the screen itself", async () => {
    const got = await ask(`return BrowserWindow.getAllWindows().find((w) => /\\/join/.test(w.webContents.getURL())).webContents.executeJavaScript('(async () => { const out = []; for (const want of [{ audio: true }, { video: true }, { video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: "screen:0:0" } } }]) { try { await MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices, want); out.push("got it"); } catch (e) { out.push(e.name); } } return out.join(); })()')`);
    if (/got it/.test(got)) throw new Error(got);
    return got;
  });

  await step("what is said in the call reaches Dive, and nothing of this room does", async () => {
    heard = [];
    await sleep(2000);
    const before = steady(Buffer.concat(heard), 16000, 440);
    await caller.evaluate("v.gain.value = 0.5");
    await sleep(1500);
    heard = [];
    await sleep(2500);
    const all = Buffer.concat(heard), t = steady(all, 16000, 440), seconds = all.length / 32000;
    await caller.evaluate("v.gain.value = 0");
    if (t < 0.5 || seconds < 1.8 || seconds > 3.2) throw new Error(`tone ${t.toFixed(2)} in ${seconds.toFixed(1)} s`);
    if (before > 0.2) throw new Error("the tone was there before");
    return `tone ${t.toFixed(2)}, ${seconds.toFixed(1)} s of sound in 2.5 s`;
  });

  await step("Dive's voice is heard in the call and is not played in the room", async () => {
    const before = await caller.evaluate("loud(1000)");
    speaks(4);
    const now = await until("the voice", 5, async () => { const l = await caller.evaluate("loud(1000)"); return l > before + 25 && l; });
    if (await ask(`return BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("bar.html")).webContents.isCurrentlyAudible()`)) throw new Error("the bar plays it too");
    return `${Math.round(before)} dB before, ${Math.round(now)} dB then`;
  });

  await step("a text during the call goes to Dive; \"stop\" stops it", async () => {
    const r = relay.text("me", "open the calculator please");
    if (!r.handled || r.reply) throw new Error(JSON.stringify(r));
    await until("the words", 5, () => told.some((t) => t.startsWith("open the calculator please")));
    if (!relay.stop("me")) throw new Error("stop went elsewhere");
    await until("Dive stopped", 5, () => ask(`return BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("bar.html")).webContents.executeJavaScript('document.body.dataset.state === "stopped"')`));
  });

  await step("while passwords can be seen on the PC the phone sees nothing of the screen", async () => {
    // The wall turns green in the moment the window with passwords is there, and red again in the moment it is gone: green is never to be seen.
    const wall = (colour: string) => ask(`await wall.webContents.executeJavaScript('document.body.style.background = "${colour}"')`);
    await caller.evaluate("window.green = []; window.looks = 0; window.eye = setInterval(() => { const c = look(); looks++; if (c[1] > 70) green.push(Math.round(performance.now()) + ':' + c); }, 15)");
    for (let i = 0; i < 3; i++) {
      secret = "KeePass";
      await wall("#00c000");
      await until("the dark picture", 5, async () => !red(await caller.evaluate("look()")));
      await sleep(700);
      await wall("#c00000");
      secret = "";
      await until("the screen again", 5, async () => red(await caller.evaluate("look()")));
    }
    const [green, looks] = await caller.evaluate("clearInterval(eye), [green, looks]");
    if (green.length) throw new Error(`they could be seen in ${green.length} of ${looks} looks: ${green.slice(0, 6).join(" ")}`);
    return `never seen in ${looks} looks`;
  });

  await step("when nobody answers any more whether passwords can be seen, the picture goes dark", async () => {
    stuck = true;
    const began = Date.now();
    await until("the dark picture", 5, async () => !red(await caller.evaluate("look()")));
    const took = Date.now() - began;
    stuck = false;
    await until("the screen again", 5, async () => red(await caller.evaluate("look()")));
    if (took > 2000) throw new Error(`after ${took} ms`);
    return `after ${took} ms`;
  });

  await step("the call ends: Dive closes with it, and texts are normal texts again", async () => {
    await ask(`BrowserWindow.getAllWindows().find((w) => /\\/join/.test(w.webContents.getURL())).webContents.executeJavaScript('document.body.innerHTML = "<ui-button>Join</ui-button>"')`);
    await until("everything is closed", 10, async () => !await calls() && !await ask("return dive.isOpen()"));
    await until("the chat is free", 5, () => !relay.text("me", "what's the weather").handled);
    if (words.length !== 2 || !/on your phone now/.test(words[0]!) || !/is over/.test(words[1]!)) throw new Error(words.join(" / "));
  });

  await step("the next time the link is known, and \"Show it here\" shows and hears the same", async () => {
    await phone.goto("about:blank");
    await phone.goto(/https?:\S+/.exec(relay.text("me", "facetime me").reply!)![0]);
    await until("the buttons", 10, () => phone.isVisible("#here"));
    if (await phone.isVisible("#new")) throw new Error("it asks for a link again");
    await phone.click("#here");
    await until("Dive", 15, () => ask("return dive.isOpen()"));
    await sleep(500);
    await noGlass();
    await until("the line", 30, async () => { const s = await says(); if (/directly|failed|did not/.test(s)) throw new Error(s); return phone.isVisible("#live"); });
    await phone.evaluate(`${watch} window.film = document.getElementById("screen"); listen(film.srcObject);`);
    await until("the red screen", 15, async () => red(await phone.evaluate("film.videoWidth ? look() : [0,0,0]")));
    await sleep(1000);
    await shot(phone, "phone-here");
    await phone.fill("#text", "open Notepad");
    await phone.click("#tell button");
    await until("the words", 5, () => told.some((t) => t.startsWith("open Notepad")));
    const before = await phone.evaluate("loud(1000)");
    speaks(3);
    await until("the voice", 5, async () => (await phone.evaluate("loud(1000)")) > before + 25);
    heard = [];
    await phone.click("#mic");
    await until("the microphone", 5, () => Buffer.concat(heard).some((b) => b > 8));
    return phone.evaluate("film.videoWidth + ' x ' + film.videoHeight");
  });

  await step("End on the phone ends it at the PC", async () => {
    await phone.click("#end");
    await until("everything is closed", 10, async () => !await calls() && !await ask("return dive.isOpen()"));
  });

  await step("a phone that was forgotten at the PC gets in no more", async () => {
    await phone.goto("about:blank");
    const link = /https?:\S+/.exec(relay.text("me", "facetime me").reply!)![0];
    await phone.goto(link);
    await until("the buttons", 10, () => phone.isVisible("#here"));
    await ask("phone.open()");
    await until("the window", 10, () => ask(`return all().includes("setup.html")`));
    await sleep(500);
    await ask(`BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("setup.html")).webContents.executeJavaScript('document.getElementById("forget").click()')`);
    await sleep(500);
    await phone.click("#facetime");
    await until("the refusal", 25, async () => (await phone.isVisible("#again")) || /not connected|does not answer/.test(await says()));
    if (await calls()) throw new Error("a call began");
    if (!/Connect it once/.test(relay.text("me", "facetime me").reply!)) throw new Error("the chat is still tied");
    return says();
  });
} catch (e) { bad++; console.log(`FAIL ${(e as Error).stack}`); }
await chrome?.close().catch(() => {});
child.kill();
relay.close();
for (const s of [server, impex]) { s.closeAllConnections(); s.close(); }
await sleep(500);
fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
console.log(bad ? "NOT all right." : "All right.");
process.exit(bad ? 1 : 0);
