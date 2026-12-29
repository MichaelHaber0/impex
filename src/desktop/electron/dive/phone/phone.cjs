// Dive from the owner's iPhone (ADR-0457). Once: the phone scans the code on this screen and makes a passkey. Then, each time: "FaceTime me"
// in the chat with IMPEX, one look for Face ID, and this computer joins the FaceTime call with its screen as the picture. What is said in
// the call and what is texted during it goes to Dive. Only the passkey starts anything; paying still needs the click at this computer.
"use strict";
const { BrowserWindow, powerSaveBlocker } = require("electron");
const path = require("node:path");
const { createCall } = require("./call.cjs");
const { createKept, createProof, isFaceTime } = require("./proof.cjs");
const { qr } = require("./qr.cjs");
const { createRelay } = require("./relay.cjs");
const { isFileIn } = require("../places.cjs");

const ORIGIN = "https://theimpex.duckdns.org";
const ID = /^[\w-]{16,60}$/;

/** `dive`: { isOpen, close, show(port), hide(), text(words), sound(bytes) }. `tell`: a notification. */
function createPhone({ dataDir, dive, tell, origin = ORIGIN, faceTime }) {
  let kept, proof, relay;
  let setup = null; // the window with the code
  let talk = null; // the call that goes on: { page, call, opened, joined, last }
  let tied = false, up = false;
  let texted = null; // { link, until }: a FaceTime link from the owner's own chat, for the next call
  const fresh = () => (texted && texted.until > Date.now() ? texted.link : undefined);

  function ready() {
    if (kept) return;
    kept = createKept(path.join(dataDir(), "dive-phone.json"));
    proof = createProof({ kept, origin });
    relay = createRelay({ origin, kept, on: heard, state(s) { up = s.up; tied = s.tied; toSetup({ t: "server", up, tied, phones: kept.get().phones.length }); } });
  }
  /** With the app: only a computer that knows a phone waits for one. */
  function start() { ready(); if (kept.get().phones.length) relay.start(); }

  // ---------- what comes from outside ----------
  function heard(item) {
    if (!item || typeof item !== "object") return;
    if (item.t === "text" && talk && typeof item.text === "string") return dive.text(item.text.slice(0, 8000));
    if (item.t === "tied") { tied = true; return toSetup({ t: "tied" }); }
    if (item.t === "link" && isFaceTime(item.link)) { texted = { link: item.link, until: Date.now() + 10 * 60_000 }; return; }
    if (item.t === "untied") { tied = false; texted = null; end("The chat was disconnected from this PC."); return toSetup({ t: "server", up, tied, phones: kept.get().phones.length }); }
    if (item.t === "page" && ID.test(item.page) && item.data && typeof item.data === "object") void fromPage(item.page, item.data);
  }
  async function fromPage(page, d) {
    const say = (m) => relay.send(page, m);
    switch (d.t) {
      case "hello": return say({ t: "ask", c: proof.ask(page), known: kept.get().phones.map((p) => p.id), link: Boolean(fresh() ?? kept.get().link), sent: Boolean(fresh()) });
      case "pair": {
        const why = proof.pair(d);
        if (why) { toSetup({ t: "note", text: why }); return say({ t: "no", why }); }
        tell("Your iPhone is connected", "It can show this PC's screen with your Face ID. If that was not you, open \"Use Dive from my iPhone\" in the tray and forget all phones.");
        try { const code = await relay.code(); toSetup({ t: "paired", code }); return say({ t: "paired", code }); } catch { return say({ t: "no", why: "Connected, but the code for the chat could not be made. Scan again in a minute." }); }
      }
      case "wish": {
        const { wish, why } = proof.check(page, d);
        return wish ? begin(page, wish) : say({ t: "no", why });
      }
      case "bye": if (talk?.page === page) end("You hung up."); return;
    }
  }

  // ---------- the call ----------
  function begin(page, wish) {
    const no = (why) => void relay.send(page, { t: "no", why });
    const own = wish.how === "page";
    if (own ? typeof wish.offer !== "string" : wish.link !== undefined && !isFaceTime(wish.link)) return no("That is not a FaceTime link.");
    const link = own ? undefined : wish.link ?? fresh() ?? kept.get().link;
    if (!own && !link) return no("I need a FaceTime link of yours once.");
    end("Another call took its place.");
    if (!own && link !== kept.get().link) {
      if (kept.get().link) tell("Another FaceTime link", "From now on IMPEX shows this PC in the call of that link. If that was not you, open \"Use Dive from my iPhone\" in the tray and forget all phones.");
      kept.set({ link });
    }
    if (!own) texted = null;
    const mine = talk = { page, opened: !dive.isOpen(), joined: false, texts: false, awake: powerSaveBlocker.start("prevent-display-sleep"), last: {}, call: null };
    const why = dive.show((m) => { if (talk === mine) toCall(m); });
    if (why) { end(why); return; }
    void relay.live(true).then((on) => { mine.texts = on; if (talk === mine && mine.joined) hello(); });
    try { mine.call = createCall({ how: own ? "page" : "facetime", link, offer: wish.offer, page: faceTime, on: (m) => { if (talk === mine) fromCall(m); } }); } catch (e) { return end(`The call could not be opened: ${e.message}`); }
    void relay.send(page, { t: "started", how: own ? "page" : "facetime", ...(link ? { link } : {}) });
  }
  const hello = () => toCall({ t: "note", text: talk.texts ? "I'm here. Talk to me, or text me in our chat." : "I'm here. Talk to me. To text me too, first text \"FaceTime me\" in our chat." });
  function fromCall(m) {
    switch (m.t) {
      case "up": for (const last of Object.values(talk.last)) talk.call.send(last); break;
      case "sound": dive.sound(m.d); break;
      case "text": dive.text(m.text); break;
      case "answer": void relay.send(talk.page, m); break;
      case "at":
        if (m.at === "joined" && !talk.joined) { talk.joined = true; hello(); }
        void relay.send(talk.page, m);
        break;
      case "end": if (m.bad) kept.set({ link: undefined }); end(m.why); break;
    }
  }
  /** What Dive says, for the picture and the voice of the call. What is still true for a page that comes up later is kept. */
  function toCall(m) {
    if (m.t === "review") m = { t: "note", text: m.hold ? `Waiting for your click at the PC: ${m.what}` : `${m.what}? I go on in ${m.seconds} seconds. Say or text "no" to stop me.` };
    else if (m.t === "reviewed") m = { t: "note", text: "" };
    else if (m.t === "pointer") m = { t: "at", x: m.x, y: m.y };
    if (["source", "cover", "state", "note"].includes(m.t)) talk.last[m.t] = m;
    talk.call?.send(m);
  }
  function end(why) {
    const old = talk;
    if (!old) return;
    talk = null;
    old.call?.end();
    powerSaveBlocker.stop(old.awake);
    void relay.live(false);
    void relay.send(old.page, { t: "end", why });
    dive.hide();
    if (old.opened) dive.close(); // or the microphone in this room came on with nobody there
  }

  // ---------- the window with the code ----------
  const toSetup = (m) => { if (setup && !setup.isDestroyed()) setup.webContents.send("dive-call", m); };
  function open() {
    ready();
    if (setup && !setup.isDestroyed()) { setup.show(); setup.focus(); return; }
    const w = setup = new BrowserWindow({
      width: 460, height: 640, resizable: false, minimizable: false, maximizable: false, title: "Use Dive from my iPhone", backgroundColor: "#060606", autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false, partition: "impex-phone" },
    });
    if (process.platform !== "darwin") w.removeMenu(); // a Mac has one menu for the app
    w.setContentProtection(true); // the code opens this computer: it is not for a picture of the screen
    w.webContents.on("ipc-message", (_e, channel, m) => {
      if (channel !== "dive-call" || !isFileIn(__dirname, w.webContents.getURL())) return;
      if (m?.t === "ready" || m?.t === "again") void code();
      if (m?.t === "forget") forget();
    });
    w.on("closed", () => { proof.stopPairing(); if (setup === w) setup = null; if (!kept.get().phones.length) relay.stop(); });
    void w.loadFile(path.join(__dirname, "setup.html"));
  }
  async function code() {
    relay.start();
    toSetup({ t: "server", up, tied, phones: kept.get().phones.length });
    if (!await relay.ready(15_000)) return toSetup({ t: "note", text: "IMPEX's server does not answer. Check the internet and try again." });
    const url = `${origin}/call/pc#pair=${kept.get().pc.id}.${proof.startPairing()}`;
    toSetup({ t: "qr", rows: qr(url).map((r) => r.map((on) => (on ? "1" : "0")).join("")) });
  }
  function forget() {
    end("This phone was disconnected at the PC.");
    kept.set({ phones: [], link: undefined });
    void relay.leave().finally(() => { relay.stop(); if (setup) void code(); });
  }
  return { start, open, end: () => end("Dive was closed at the PC."), onCall: () => talk !== null };
}

module.exports = { createPhone };
