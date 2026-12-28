// The Dive bar (ADR-0393): the microphone, the pictures of the screen, what is said, the question before a step that cannot be taken
// back, and the settings. It talks only to dive.cjs in the same app; sound and pictures live here for a moment and are never stored.
"use strict";
const $ = (id) => document.getElementById(id);
const all = $("all"), pill = $("pill"), box = $("text");
const COLORS = { yellow: "#ffff00", red: "#ff4d4d", green: "#37e05b", blue: "#4da3ff", orange: "#ff9d2e", pink: "#ff7ad9", white: "#ffffff", black: "#111111" };
const send = (m) => window.dive.send(m);
const MAC = /Macintosh/.test(navigator.userAgent);

let state = "connecting", settings = {}, status = {}, open = false, hears = true, held = false; // held: a long job waits for IMPEX to come back

// ---------- what is going on ----------
const SAYS = {
  connecting: "Connecting…", thinking: "Thinking…", working: "Working…  Esc twice stops me", paused: "You have the mouse. I go on when you let go",
  review: "Shall I?", stopped: "Stopped. What's next?", off: "Press Enter to connect again",
};
function show(next) {
  state = next;
  document.body.dataset.state = next;
  box.placeholder = next === "listening" ? (micIsOn() ? "Listening. Talk or type" : "Type what you need") : SAYS[next] ?? "";
  $("stop").hidden = !["thinking", "working", "paused", "review"].includes(next) && !(held && next === "connecting");
  send({ t: "busy", on: ["thinking", "working", "paused", "review"].includes(next) });
}

let fade;
function words(id, text) {
  $(id).hidden = !text;
  if (text) $(id).textContent = text;
  $("words").hidden = ["heard", "said", "note"].every((x) => $(x).hidden);
  $("words").scrollTop = 1e6;
  clearTimeout(fade);
  if (!$("words").hidden) fade = setTimeout(() => { if (!$("words").matches(":hover")) for (const x of ["heard", "said", "note"]) words(x, ""); }, 25_000);
}
let answer = "", answered = true;
function said(m) {
  if (answered) { answer = ""; answered = false; }
  answer += m.text;
  if (m.done) answered = true;
  if (answer.trim()) words("said", answer.trim());
}
function note(text, button, press) {
  words("note", text);
  if (!button) return;
  const b = document.createElement("button");
  b.type = "button"; b.textContent = button; b.onclick = press;
  $("note").append(b);
}

// ---------- ears ----------
const TAP = `class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; this.sum = 0; }
  process(inputs) {
    const c = inputs[0]?.[0];
    if (c) for (let i = 0; i < c.length; i++) {
      const v = Math.max(-1, Math.min(1, c[i]));
      this.sum += v * v;
      this.buf[this.n++] = v * 32767;
      if (this.n === this.buf.length) { const out = this.buf.slice().buffer; this.port.postMessage({ out, loud: Math.sqrt(this.sum / this.n) }, [out]); this.n = 0; this.sum = 0; }
    }
    return true;
  }
}
registerProcessor("tap", Tap);`;
let ears = null, wantsMic = false;
let coming = 0, starts = 0; // the start that is under way: only one at a time, and none after it was switched off
const micIsOn = () => Boolean(ears);
async function micOn() {
  wantsMic = true;
  if (ears || coming || !hears) return micLooks();
  const mine = coming = ++starts;
  let stream, audio, tap;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (mine === coming) {
      audio = new AudioContext({ sampleRate: 16000 });
      const address = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
      await audio.audioWorklet.addModule(address);
      URL.revokeObjectURL(address);
      tap = new AudioWorkletNode(audio, "tap", { numberOfOutputs: 0 });
    }
  } catch (e) {
    letGo(stream, audio);
    if (mine !== coming) return;
    coming = 0;
    wantsMic = false;
    micLooks();
    return e.name === "NotFoundError" ? note("There is no microphone. Type to me instead.") : note("I'm not allowed to use the microphone. Type to me, or allow it.", "Open the microphone settings", () => send({ t: "mic-settings" }));
  }
  if (mine !== coming) return letGo(stream, audio); // switched off meanwhile
  coming = 0;
  tap.port.onmessage = ({ data }) => {
    if (open) send({ t: "sound", d: data.out });
    $("orb").style.setProperty("--loud", state === "listening" ? Math.min(1, data.loud * 7).toFixed(2) : "0");
  };
  audio.createMediaStreamSource(stream).connect(tap);
  stream.getTracks()[0].onended = () => { micOff(); note("The microphone is gone."); };
  ears = { stream, audio };
  send({ t: "mic", on: true });
  micLooks();
}
function letGo(stream, audio) {
  for (const t of stream?.getTracks() ?? []) t.stop();
  void audio?.close();
}
function micOff() {
  wantsMic = false;
  coming = 0;
  if (ears) { letGo(ears.stream, ears.audio); ears = null; send({ t: "mic", on: false }); }
  $("orb").style.setProperty("--loud", "0");
  micLooks();
}
function micLooks() { $("mic").setAttribute("aria-pressed", String(micIsOn())); $("mic").title = micIsOn() ? "Microphone is on" : "Microphone is off"; show(state); }
$("mic").onclick = () => { if (ears || wantsMic) micOff(); else void micOn(); send({ t: "settings", change: { mic: wantsMic } }); };

// ---------- voice ----------
let voice = null, playAt = 0, playing = new Set();
function speak(base64) {
  voice ??= new AudioContext({ sampleRate: 24000 });
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  if (!pcm.length) return;
  const b = voice.createBuffer(1, pcm.length, 24000), to = b.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) to[i] = pcm[i] / 32768;
  const s = voice.createBufferSource();
  s.buffer = b;
  s.connect(voice.destination);
  playAt = Math.max(playAt, voice.currentTime + .06);
  s.start(playAt);
  playAt += b.duration;
  playing.add(s);
  s.onended = () => playing.delete(s);
}
function hush() { for (const s of playing) s.stop(); playing.clear(); playAt = 0; }

// ---------- eyes ----------
const film = document.createElement("video"), canvas = document.createElement("canvas"), small = document.createElement("canvas");
film.muted = true;
small.width = 96; small.height = 54;
const pen = canvas.getContext("2d", { alpha: false }), smallPen = small.getContext("2d", { alpha: false, willReadFrequently: true });
let watching = 0, before = null, wanted = [];
let filmedAt, source; // when the last picture came onto the film; what is filmed
/** A screen that stands still gives no new pictures, so the time of the last one says from when on this is what the screen shows. */
function film_(mine) { film.requestVideoFrameCallback(() => { if (mine !== watching) return; filmedAt = Date.now(); film_(mine); }); }
async function watchScreen(m) {
  const mine = ++watching;
  for (const t of film.srcObject?.getTracks() ?? []) t.stop();
  film.srcObject = null;
  before = null;
  filmedAt = undefined;
  source = m.source ? m : undefined;
  if (m.look !== undefined) wanted.push(m.look);
  if (!m.source) { wanted = []; return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: m.source, maxWidth: m.w, maxHeight: m.h, maxFrameRate: 5 } } });
    if (mine !== watching) { for (const t of stream.getTracks()) t.stop(); return; }
    film.srcObject = stream;
    film_(mine);
    await film.play();
    const k = Math.min(1, 1600 / Math.max(film.videoWidth, film.videoHeight));
    canvas.width = Math.round(film.videoWidth * k);
    canvas.height = Math.round(film.videoHeight * k);
    for (const look of wanted.splice(0)) picture(look);
  } catch { if (mine === watching) note("I can't see the screen: this computer gave no picture of it."); }
}
/** Something a person would notice changed since the picture sent last: a few of 5,184 small squares. */
function changed() {
  smallPen.drawImage(film, 0, 0, small.width, small.height);
  const now = smallPen.getImageData(0, 0, small.width, small.height).data;
  let n = 0;
  if (before) for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i] - before[i]) + Math.abs(now[i + 1] - before[i + 1]) + Math.abs(now[i + 2] - before[i + 2]) > 36) n++;
  if (before && n < 3) return false;
  before = now;
  return true;
}
function picture(look) {
  if (!film.srcObject || !film.videoWidth || film.readyState < 2 || filmedAt === undefined) { if (look !== undefined && source) wanted.push(look); return; }
  if (look !== undefined) changed(); // what is sent now is what the next one is compared with
  const at = filmedAt; // read first: what is drawn is this picture or a newer one
  pen.drawImage(film, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(async (b) => { if (b && open) send({ t: "picture", d: await b.arrayBuffer(), at, ...(look === undefined ? {} : { look }) }); }, "image/jpeg", .74);
}
/** All screens in one picture, as they stand on the desk, each with its number: so IMPEX knows what is where. */
async function overview(m) {
  const left = Math.min(...m.pics.map((p) => p.x)), top = Math.min(...m.pics.map((p) => p.y));
  const wide = Math.max(...m.pics.map((p) => p.x + p.w)) - left, high = Math.max(...m.pics.map((p) => p.y + p.h)) - top;
  const sheet = document.createElement("canvas"), k = Math.min(1, 1920 / Math.max(wide, high)), on = sheet.getContext("2d", { alpha: false });
  sheet.width = Math.round(wide * k); sheet.height = Math.round(high * k);
  for (const p of m.pics) {
    const x = (p.x - left) * k, y = (p.y - top) * k;
    if (p.d) { const b = await createImageBitmap(new Blob([p.d], { type: "image/jpeg" })); on.drawImage(b, x, y, p.w * k, p.h * k); b.close(); }
    on.strokeStyle = "#ffd400"; on.lineWidth = 4; on.strokeRect(x + 2, y + 2, p.w * k - 4, p.h * k - 4);
    on.font = "bold 26px sans-serif"; on.textBaseline = "top";
    const says = `Screen ${p.n}${p.here ? " (you work here)" : ""}`, w = on.measureText(says).width + 20;
    on.fillStyle = "#ffd400"; on.fillRect(x, y, w, 36);
    on.fillStyle = "#000"; on.fillText(says, x + 10, y + 6);
  }
  sheet.toBlob(async (b) => { if (b && open) send({ t: "picture", d: await b.arrayBuffer(), at: m.at, all: true }); }, "image/jpeg", .74);
}
setInterval(() => {
  if (!open || !film.srcObject) return;
  if (wanted.length) for (const look of wanted.splice(0)) picture(look);
  else if (film.readyState >= 2 && filmedAt !== undefined && state !== "stopped" && changed()) picture();
}, 1000);

// ---------- the question before a step that cannot be taken back ----------
let asked = null, count;
function review(m) {
  asked = m;
  $("what").textContent = m.what;
  $("review").hidden = false;
  let left = m.seconds;
  const tick = () => { $("yes").textContent = m.hold ? "Go ahead" : `Go ahead (${left})`; };
  tick();
  clearInterval(count);
  if (!m.hold) count = setInterval(() => { left = Math.max(0, left - 1); tick(); }, 1000);
}
function reviewed(ok) {
  if (asked && ok !== undefined) send({ t: "review", id: asked.id, ok });
  asked = null;
  clearInterval(count);
  $("review").hidden = true;
}
$("yes").onclick = () => reviewed(true);
$("no").onclick = () => reviewed(false);

// ---------- settings ----------
const fields = [...document.querySelectorAll("[data-key]")];
const words_ = (keys) => keys.replaceAll("Control", "Ctrl").replaceAll("Super", MAC ? "Command" : "Windows").replaceAll("+", " + ");
for (const [name, color] of Object.entries(COLORS)) {
  const b = document.createElement("button");
  b.type = "button"; b.dataset.color = name; b.title = name; b.setAttribute("role", "radio"); b.setAttribute("aria-label", name); b.style.background = color;
  b.onclick = () => send({ t: "settings", change: { textColor: name } });
  $("colors").append(b);
}
function use(next) {
  settings = next;
  document.documentElement.style.setProperty("--said", next.textColor === "black" ? "#ffffff" : COLORS[next.textColor] ?? COLORS.yellow);
  for (const f of fields) { if (document.activeElement === f && f.tagName === "TEXTAREA") continue; const v = next[f.dataset.key]; if (f.type === "checkbox") f.checked = Boolean(v); else f.value = v ?? ""; }
  for (const b of $("colors").children) b.setAttribute("aria-checked", String(b.dataset.color === next.textColor));
  if (!choosing) $("keys").textContent = words_(next.shortcut);
}
for (const f of fields) f.onchange = () => send({ t: "settings", change: { [f.dataset.key]: f.type === "checkbox" ? f.checked : f.value } });
let choosing = false;
$("keys").onclick = () => { choosing = true; $("keys").textContent = "Press the new keys"; };
$("keys").onblur = () => { choosing = false; $("keys").textContent = words_(settings.shortcut ?? ""); };
$("keys").onkeydown = (e) => {
  if (!choosing) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") return $("keys").blur();
  const held = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  const key = /^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : /^F\d+$/.test(e.code) ? e.code : /^Arrow/.test(e.code) ? e.code.slice(5) : ["Space", "Tab", "Insert", "Home", "End", "PageUp", "PageDown"].includes(e.code) ? e.code : "";
  if (!key || !held.length) return;
  send({ t: "settings", change: { shortcut: [...held, key].join("+") } });
  $("keys").blur();
};
function gear(on) { $("settings").hidden = !on; $("gear").setAttribute("aria-expanded", String(on)); if (on) $("words").hidden = true; }
$("gear").onclick = () => gear($("settings").hidden);
$("phone").onclick = () => { gear(false); send({ t: "phone" }); };
$("forget").onclick = () => send({ t: "forget" });
$("live").onclick = () => choose("live");
$("private").onclick = () => choose("private");
function choose(mode) { $("choose").hidden = true; show("connecting"); send({ t: "settings", change: { mode } }); }
/** Another program can hold the keys: said here, because a notification is easily missed. */
function keysWork(keys) {
  status.keys = keys;
  $("keys-why").hidden = !keys || keys.ok;
  $("keys-why").textContent = keys && !keys.ok ? KEYS_TAKEN(keys) : "";
}
const KEYS_TAKEN = (keys) => `Another program uses ${words_(keys.shortcut)}, so they do not open me. Choose other keys in the settings.`;
function know(s) {
  status = s;
  hears = s.hears || s.settings.mode === "live";
  use(s.settings);
  $("live").disabled = !s.live;
  $("live-why").hidden = s.live;
  $("live-why").textContent = s.live ? "" : `Not possible yet: ${s.liveWhy}.`;
  keysWork(s.keys);
  const skills = s.skills ?? [];
  $("notes").hidden = !s.notes.length && !skills.length;
  $("notes").firstElementChild.textContent = [s.notes.length ? `I remember: ${s.notes.join("; ").slice(0, 240)}` : "", skills.length ? `I learned: ${skills.join("; ").slice(0, 240)}` : ""].filter(Boolean).join(". ");
  if (!s.settings.mode) { $("choose").hidden = false; box.placeholder = "Choose first who looks"; }
}

// ---------- the bar ----------
// While the user writes here nothing moves: a step would bring another window to the front, and the rest of their words would land there.
let writes = false, writeTimer;
function writing(on) {
  clearTimeout(writeTimer);
  if (on) writeTimer = setTimeout(() => writing(false), box.value ? 20_000 : 2000);
  if (on === writes) return;
  writes = on;
  send({ t: "typing", on });
}
box.addEventListener("keydown", (e) => { if (open && !["Enter", "Escape", "Tab"].includes(e.key)) writing(true); });
box.addEventListener("input", () => { if (open) writing(true); });
pill.onsubmit = (e) => {
  e.preventDefault();
  const text = box.value.trim();
  if (state === "off") { show("connecting"); send({ t: "again" }); return; }
  if (!open && held && /^\W*(?:please\W+)?(?:stop|cancel|never ?mind|forget it)\b/i.test(text)) { box.value = ""; return halt(); }
  if (!text || !open) return;
  box.value = "";
  answered = true;
  send({ t: "text", text }); // before the keyboard is free again: what they wrote may change the next step
  writing(false);
};
/** While IMPEX is away nothing would come of it there: the job is dropped here, so that it does not come back. */
function halt() {
  send({ t: "stop" });
  if (open || !held) return;
  held = false;
  show("connecting");
  note("Stopped. I won't go on with that job.");
}
$("stop").onclick = halt;
$("close").onclick = () => send({ t: "close" });
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (asked) reviewed(false);
  else if (!$("settings").hidden) gear(false);
  else if (!$("stop").hidden) halt();
});

window.dive.on((m) => {
  switch (m.t) {
    case "status": know(m.status); break;
    case "open":
      open = true;
      writes = false; // a new session knows nothing of it
      if (box.value) writing(true);
      use(m.settings);
      words("note", "");
      if (m.settings.mic && !ears) void micOn();
      if (!m.hands) note(`I can see and explain, but not click or type: ${m.why}.`);
      else if (status.keys && !status.keys.ok) note(KEYS_TAKEN(status.keys));
      break;
    case "mode": hears = m.mode === "live" || status.hears !== false; if (settings.mic && hears && !ears) void micOn(); if (!hears && ears) micOff(); break;
    case "state": if (m.state !== "connecting") held = false; show(m.state); break;
    case "heard": if (!m.typed) send({ t: "spoken" }); words("said", ""); answered = true; words("heard", m.text); break;
    case "said": said(m); break;
    case "voice": speak(m.d); break;
    case "hush": hush(); break;
    case "keys": keysWork(m); break;
    case "note": if (m.allow) note(m.text, "Open the switch", () => send({ t: "allow", what: m.allow })); else note(m.text); break;
    case "look": if (m.anew && source) void watchScreen({ ...source, look: m.look }); else picture(m.look); break;
    case "overview": void overview(m).catch(() => {}); break;
    case "watch": void watchScreen(m); break;
    case "review": review(m); break;
    case "reviewed": reviewed(); break;
    case "settings": use(m.settings); break;
    case "mic": if (m.on) void micOn(); else micOff(); break; // the owner's phone has the word, or gives it back
    case "focus": box.focus(); break;
    case "offline": open = false; held = Boolean(m.job); hush(); reviewed(); show("connecting"); words("note", m.text); break;
    case "ended": open = false; hush(); reviewed(); micOff(); show("off"); note(m.text); break;
  }
});

new ResizeObserver(() => { const r = all.getBoundingClientRect(); send({ t: "size", w: r.width, h: r.height }); }).observe(all);
document.body.dataset.state = "connecting";
box.focus();
send({ t: "ready" });
