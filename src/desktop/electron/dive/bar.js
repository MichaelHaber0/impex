// The Dive bar (ADR-0393): the microphone, the pictures of the screen, what is said, the question before a step that cannot be taken
// back, and the settings. It talks only to dive.cjs in the same app; sound and pictures live here for a moment and are never stored.
"use strict";
const $ = (id) => document.getElementById(id);
const all = $("all"), pill = $("pill"), box = $("text");
const COLORS = { yellow: "#ffff00", red: "#ff4d4d", green: "#37e05b", blue: "#4da3ff", orange: "#ff9d2e", pink: "#ff7ad9", white: "#ffffff", black: "#111111" };
const send = (m) => window.dive.send(m);
const MAC = /Macintosh/.test(navigator.userAgent);

let state = "connecting", settings = {}, status = {}, open = false, hears = true, held = false, doing = ""; // held: a long job waits for IMPEX to come back

// ---------- what is going on ----------
const SAYS = {
  connecting: "Connecting…", thinking: "Thinking…", working: "Working…  Esc twice stops me", paused: "You have the mouse. I go on when you let go",
  review: "Shall I?", stopped: "Stopped. What's next?", off: "Press Enter to connect again",
};
function show(next) {
  state = next;
  document.body.dataset.state = next;
  box.placeholder = next === "listening" ? (micIsOn() ? "Listening. Talk or type" : "Type what you need") : next === "working" && doing ? `${doing}…  Esc twice stops me` : next === "paused" && doing ? doing : SAYS[next] ?? "";
  $("stop").hidden = !["thinking", "working", "paused", "review"].includes(next) && !(held && next === "connecting");
  $("list").hidden = !$("stop").hidden; // no room for both
  const rests = next === "paused" && Boolean(doing);
  $("pause").hidden = !(rests || ["thinking", "working"].includes(next));
  $("pause").dataset.rests = String(rests);
  $("pause").title = rests ? "Go on" : "Pause";
  $("pause").setAttribute("aria-label", $("pause").title);
  send({ t: "busy", on: ["thinking", "working", "paused", "review"].includes(next) });
}

let fade, away = false; // away: the bar is hidden, so what it says stays until somebody can read it
function words(id, text) {
  $(id).hidden = !text;
  if (text) $(id).textContent = text;
  $("words").hidden = ["heard", "said", "note"].every((x) => $(x).hidden);
  $("words").scrollTop = 1e6;
  clearTimeout(fade);
  if (!away && !$("words").hidden) fade = setTimeout(() => { if (!$("words").matches(":hover")) for (const x of ["heard", "said", "note"]) words(x, ""); }, 25_000);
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
const shape = document.createElement("canvas"), shapePen = shape.getContext("2d", { alpha: false, willReadFrequently: true });
shape.width = MOTION.W; shape.height = MOTION.H;
let watchedAt = 0, watching = 0, before = null, wanted = [];
let filmedAt, source; // when the last picture came onto the film; what is filmed
/** Looked at here up to ten times a second; Google's live model takes one picture a second, so what lies between goes along as small ones. */
const GLANCE_MS = 100, SEND_MS = 1000, SHEET_MS = 6000, MOMENT_MS = 350, MOMENTS = 6;
let gap = GLANCE_MS, glancedAt = 0, later, sender, sentAt = 0, unsent = false, last = null, movedAt = 0;
let moments = [], sheetAt = 0, happened = []; // happened: what IMPEX's helper and this page noticed, in words
let eye = "off", failures = 0, saidLost = false, again_;

/** A screen that stands still gives no new pictures, so the time of the last one says from when on this is what the screen shows. */
function film_(mine) { film.requestVideoFrameCallback(() => { if (mine !== watching) return; filmedAt = Date.now(); failures = 0; film_(mine); glance(); }); }
function forget() { moments = []; happened = []; last = null; sight.forget(); }
async function watchScreen(m) {
  const mine = ++watching;
  clearTimeout(again_);
  for (const t of film.srcObject?.getTracks() ?? []) { t.onended = null; t.stop(); }
  film.srcObject = null;
  before = null;
  unsent = false;
  filmedAt = undefined;
  forget();
  source = m.source ? m : undefined;
  if (m.look !== undefined) wanted.push(m.look);
  if (!m.source) { wanted = []; failures = 0; saidLost = false; return eyeIs(); }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: m.source, maxWidth: m.w, maxHeight: m.h, maxFrameRate: 10 } } });
    if (mine !== watching) { for (const t of stream.getTracks()) t.stop(); return; }
    film.srcObject = stream;
    watchedAt = Date.now();
    for (const t of stream.getTracks()) t.onended = () => { if (mine === watching) lostSight(); };
    film_(mine);
    await film.play();
    const k = Math.min(1, 1600 / Math.max(film.videoWidth, film.videoHeight));
    canvas.width = Math.round(film.videoWidth * k);
    canvas.height = Math.round(film.videoHeight * k);
    if (saidLost) words("note", "I can see the screen again.");
    saidLost = false;
    eyeIs();
    for (const look of wanted.splice(0)) picture(look);
  } catch { if (mine === watching) lostSight(); }
}
/** The picture of the screen ended or did not come: said at once, and tried again until it is back. */
function lostSight(quiet = false) { // quiet: macOS has not allowed it yet, and what is missing is said elsewhere
  watching++;
  film.srcObject = null;
  failures++;
  if (!saidLost && !quiet) saidLost = true, note("I can't see the screen right now: this computer gives no picture of it. I keep trying.");
  eyeIs();
  clearTimeout(again_);
  again_ = setTimeout(() => send({ t: "watch-again" }), Math.min(30_000, 2000 * 2 ** (failures - 1)));
}
/** Something a person would notice changed since the picture sent last: a few of 5,184 small squares. */
function changed(keep) {
  smallPen.drawImage(film, 0, 0, small.width, small.height);
  const now = smallPen.getImageData(0, 0, small.width, small.height).data;
  let n = 0;
  if (before) for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i] - before[i]) + Math.abs(now[i + 1] - before[i + 1]) + Math.abs(now[i + 2] - before[i + 2]) > 36) n++;
  if (keep) before = now;
  return !before || n >= 3;
}
const ready_ = () => Boolean(film.srcObject && film.videoWidth && film.readyState >= 2 && filmedAt !== undefined);
const way = {}; // which way the screen was scrolled last
/** A look at the newest picture, on this computer only. The slower the computer, the fewer. */
function glance() {
  clearTimeout(later);
  const wait = glancedAt + gap - Date.now();
  if (wait > 0) { later = setTimeout(glance, wait); return; }
  if (!open || !ready_() || state === "stopped") return;
  glancedAt = Date.now();
  const began = performance.now();
  if (changed(false)) unsent = true;
  shapePen.drawImage(film, 0, 0, MOTION.W, MOTION.H);
  const now = greyOf(shapePen.getImageData(0, 0, MOTION.W, MOTION.H).data), m = last ? motion(last, now) : { share: 0 };
  last = now;
  sight.moved(m.share);
  if (m.share >= 0.01) {
    movedAt = glancedAt;
    const dir = direction(way, m, glancedAt);
    if (dir) send({ t: "scrolled", dir });
    if (!moments.length || glancedAt - moments.at(-1).at >= MOMENT_MS) keepMoment();
  }
  gap = Math.min(1000, Math.max(GLANCE_MS, (performance.now() - began) * 12)); // at most a twelfth of one core
  pump();
}
/** The newest picture goes out as soon as one may; what changed meanwhile waits for the next second, and is never left out. */
function pump() {
  clearTimeout(sender);
  if (!open || !ready_() || state === "stopped") return;
  const wait = sentAt + SEND_MS - Date.now();
  const sheet = moments.length >= 3 && Date.now() - sheetAt > SHEET_MS && state === "listening"; // while IMPEX works each picture is for its next step
  if (!unsent && !sheet) return;
  if (wait > 0) { sender = setTimeout(pump, wait); return; }
  if (sheet && (!unsent || Date.now() - movedAt < 1500)) return course();
  if (!unsent) return;
  unsent = false;
  changed(true);
  picture();
}
function picture(look) {
  if (!ready_()) { if (look !== undefined && source) wanted.push(look); return; }
  if (look !== undefined) { changed(true); unsent = false; } // what is sent now is what the next one is compared with
  sentAt = Date.now();
  const from = Date.now(), at = filmedAt; // read first: what is drawn is this picture or a newer one
  pen.drawImage(film, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(async (b) => { if (b && open) send({ t: "picture", d: await b.arrayBuffer(), at, from, ...(look === undefined ? {} : { look }) }); }, "image/jpeg", .74);
}
/** A page glides on for a moment after it was scrolled: a picture of that shows each thing where it will not be when it is clicked. So one that
 *  was asked for is taken once the screen stands still, or after STILL_MS where it never does (a film, a game). */
const STILL_MS = 1200, RESTS_MS = 250;
function whenStill(look, since = Date.now()) {
  if (open && ready_() && Date.now() - movedAt < RESTS_MS && Date.now() - since < STILL_MS) return void setTimeout(whenStill, 60, look, since);
  picture(look);
}
const spare = [];
function keepMoment() {
  const c = spare.pop() ?? document.createElement("canvas"), h = Math.round(520 * film.videoHeight / film.videoWidth);
  if (c.width !== 520 || c.height !== h) { c.width = 520; c.height = h; }
  c.getContext("2d", { alpha: false }).drawImage(film, 0, 0, c.width, c.height);
  moments.push({ at: Date.now(), shown: filmedAt, c });
  while (moments.length > MOMENTS || (moments.length && Date.now() - moments[0].at > SHEET_MS)) spare.push(moments.shift().c);
}
/** The last seconds in one picture: small ones in their order, and below them what happened in words. So a course of events is seen, not only its end. */
function course() {
  const now = Date.now(), all_ = moments, h = all_[0].c.height, rows = Math.ceil(all_.length / 3), lines = happened.filter((e) => now - e.at < SHEET_MS + 2000).slice(-7);
  const sheet = document.createElement("canvas"), on = sheet.getContext("2d", { alpha: false });
  sheet.width = 3 * 520; sheet.height = 40 + rows * (h + 34) + lines.length * 26 + 8;
  on.fillStyle = "#000"; on.fillRect(0, 0, sheet.width, sheet.height);
  on.textBaseline = "top"; on.fillStyle = "#ffd400"; on.font = "bold 24px sans-serif";
  on.fillText("The last seconds, in order. Only to understand what happened, never to take places from.", 10, 8);
  all_.forEach((m, i) => {
    const x = (i % 3) * 520, y = 40 + Math.floor(i / 3) * (h + 34);
    on.fillStyle = "#ffd400"; on.font = "bold 20px sans-serif"; on.fillText(`${i + 1}: ${((now - m.at) / 1000).toFixed(1)} s ago`, x + 8, y + 6);
    on.drawImage(m.c, x, y + 32, 518, h);
  });
  on.fillStyle = "#fff"; on.font = "18px sans-serif";
  lines.forEach((e, i) => on.fillText(`${((now - e.at) / 1000).toFixed(1)} s ago: ${e.text}`, 10, 44 + rows * (h + 34) + i * 26));
  const at = all_[0].shown, from = all_[0].at;
  moments = []; spare.push(...all_.map((m) => m.c));
  sheetAt = sentAt = now;
  sheet.toBlob(async (b) => { if (b && open) send({ t: "picture", d: await b.arrayBuffer(), at, from, sheet: true }); }, "image/jpeg", .74);
  if (unsent) sender = setTimeout(pump, SEND_MS);
}
/** The sign that somebody looks: always true, also when it cannot be. */
const EYE = {
  live: "I see your screen live. Press to switch it off", slow: "I see your screen, but only every few seconds: Google's free minute is nearly used up. Press to switch it off",
  old: "The picture I get of your screen is old. I ask for a new one and don't go by this one",
  hidden: "I'm not looking: passwords can be seen, or I can't tell whether some can", lost: "I can't see the screen right now. I keep trying", off: "I don't see your screen. Press to let me see it",
  none: "Nobody looks at your screen: Private is chosen, or Google does not answer",
};
const sight = createSight({ $, film, state: () => ({ on: Boolean(settings.preview) && $("settings").hidden && !away, eye: $("eye").dataset.eye, ready: ready_(), shownAt: filmedAt, sentAt, stopped: state === "stopped" }) });
function eyeIs(next = eye) {
  eye = next;
  const is = !open ? "none" : settings.watch === false ? "off" : eye === "none" ? "none" : failures ? "lost" : eye;
  $("eye").dataset.eye = is;
  $("eye").title = EYE[is];
  $("eye").setAttribute("aria-label", EYE[is]);
  $("eye").setAttribute("aria-pressed", String(settings.watch !== false));
}
$("eye").onclick = () => send({ t: "settings", change: { watch: settings.watch === false } });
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
  sheet.toBlob(async (b) => { if (b && open) send({ t: "picture", d: await b.arrayBuffer(), at: m.at, from: m.at, all: true }); }, "image/jpeg", .74);
}
setInterval(() => {
  eyeIs();
  if (!open || !film.srcObject) return;
  if (film.srcObject.getVideoTracks()[0]?.readyState !== "live") return lostSight();
  if (filmedAt === undefined && Date.now() - watchedAt > 15_000) return lostSight(!failures); // a film without a first picture: begun anew
  if (wanted.length && ready_()) for (const look of wanted.splice(0)) picture(look);
  else glance(); // a last change that no newer picture followed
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
const KEYS = [{ id: "keys", key: "shortcut" }, { id: "hide-keys", key: "hideKeys" }];
let choosing; // which of them waits for new keys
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
  for (const k of KEYS) if (choosing !== k) $(k.id).textContent = words_(next[k.key] ?? "");
  $("hide").title = `Hide me. ${words_(next.hideKeys ?? "")} brings me back; until then nothing of me shows, and I keep working`;
  eyeIs();
}
for (const f of fields) f.onchange = () => send({ t: "settings", change: { [f.dataset.key]: f.type === "checkbox" ? f.checked : f.value } });
for (const k of KEYS) {
$(k.id).onclick = () => { choosing = k; $(k.id).textContent = "Press the new keys"; };
$(k.id).onblur = () => { choosing = undefined; $(k.id).textContent = words_(settings[k.key] ?? ""); };
$(k.id).onkeydown = (e) => {
  if (choosing !== k) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") return $(k.id).blur();
  const held = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  const key = /^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : /^F\d+$/.test(e.code) ? e.code : /^Arrow/.test(e.code) ? e.code.slice(5) : ["Space", "Tab", "Insert", "Home", "End", "PageUp", "PageDown"].includes(e.code) ? e.code : "";
  if (!key || !held.length) return;
  send({ t: "settings", change: { [k.key]: [...held, key].join("+") } });
  $(k.id).blur();
};
}
// ---------- jobs (ADR-0540) ----------
let lastWish = "";
function jobs(m) {
  const row = (name, more, ...buttons) => {
    const r = document.createElement("div"), s = document.createElement("span"), d = document.createElement("small");
    s.textContent = name; s.title = `${name} ${more}`.trim(); d.textContent = more ? `  ${more}` : ""; s.append(d); r.append(s);
    for (const [text, label, press] of buttons) { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.title = label; b.setAttribute("aria-label", `${label}: ${name}`); b.onclick = press; r.append(b); }
    return r;
  };
  const when = (p) => p.missed ? "missed" : new Date(p.at).toLocaleString([], { weekday: new Date(p.at).toDateString() === new Date().toDateString() ? undefined : "short", hour: "numeric", minute: "2-digit" });
  $("job-rows").replaceChildren(
    ...(m.watch ? [row(m.watch, "watching", ["✕", "Stop watching", () => send({ t: "jobs", unwatch: true })])] : []),
    ...m.later.map((p) => row(p.words, when(p), ["Start now", "Start now", () => { list(false); send({ t: "jobs", now: p.id }); }], ["✕", "Drop", () => send({ t: "jobs", drop: p.id })])),
    ...m.saved.map((j) => row(j.name, j.words, ["Run", "Run", () => { list(false); send({ t: "text", text: j.words }); }], ["✕", "Delete", () => send({ t: "jobs", forget: j.name })])),
  );
  $("list").dataset.waits = String(Boolean(m.watch || m.later.length));
}
function list(on) { $("jobs").hidden = !on; $("list").setAttribute("aria-expanded", String(on)); if (on) { gear(false); $("words").hidden = true; $("job-save").hidden = !lastWish; $("job-last").textContent = lastWish; $("job-last").title = lastWish; } }
$("list").onclick = () => list($("jobs").hidden);
$("job-save").onsubmit = (e) => { e.preventDefault(); const name = $("job-name").value.trim(); if (!name || !lastWish) return; send({ t: "jobs", save: { name, words: lastWish } }); $("job-name").value = ""; $("job-save").hidden = true; };
/** Two soft notes: something they waited for. */
function chime() {
  voice ??= new AudioContext({ sampleRate: 24000 });
  for (const [i, f] of [660, 880].entries()) { const o = voice.createOscillator(), g = voice.createGain(), at = voice.currentTime + i * 0.18; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.15, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.35); o.connect(g).connect(voice.destination); o.start(at); o.stop(at + 0.4); }
}
function gear(on) { if (on) list(false); $("settings").hidden = !on; $("gear").setAttribute("aria-expanded", String(on)); if (on) $("words").hidden = true; }
$("gear").onclick = () => gear($("settings").hidden);
$("phone").onclick = () => { gear(false); send({ t: "phone" }); };
$("forget").onclick = () => send({ t: "forget" });
$("live").onclick = () => choose("live");
$("private").onclick = () => choose("private");
$("key-page").onclick = () => send({ t: "key-page" });
function useKey() { const key = $("key").value.trim(); if (key) send({ t: "key", key }); }
$("key-use").onclick = useKey;
$("key").onkeydown = (e) => { if (e.key === "Enter") useKey(); };
$("live-set").onclick = () => { gear(false); $("choose").hidden = false; $("key").focus(); };
/** What became of the pasted key. The key itself leaves the field as soon as IMPEX has it. */
function keySaid(m) {
  $("key-said").hidden = false;
  $("key-said").textContent = `${m.text}.`.replace(/\.\.$/, ".");
  $("key-said").className = m.ok ? "good" : m.ok === false ? "bad" : "";
  $("key-use").disabled = m.ok === null;
  if (m.ok) $("key").value = "";
}
const modeNow = () => settings?.mode ?? status?.settings?.mode;
let works = ""; // the brain at work: "private" also while Live is chosen and cannot be had
/** Opened again from the settings while a mode works: the same choice only closes the card, the session goes on as it is. Live that is not at work (no key then) is asked for again. */
function choose(mode) { $("choose").hidden = true; if (modeNow() === mode && (mode === "live" ? works === "live" : !works || works === mode)) return; show("connecting"); send({ t: "settings", change: { mode } }); }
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
  $("key-box").hidden = s.live && $("key-said").className !== "good";
  $("key-box").classList.toggle("done", s.live);
  $("live-setup").hidden = s.live;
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
$("pause").onclick = () => send({ t: "pause", on: $("pause").dataset.rests !== "true" });
$("hide").onclick = () => send({ t: "hide" });
$("close").onclick = () => send({ t: "close" });
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (asked) reviewed(false);
  else if (!$("settings").hidden) gear(false);
  else if (!$("jobs").hidden) list(false);
  else if (!$("choose").hidden && modeNow()) $("choose").hidden = true; // opened from the settings: Escape closes it and stops nothing
  else if (!$("stop").hidden) halt();
});

window.dive.on((m) => {
  switch (m.t) {
    case "status": know(m.status); break;
    case "key-said": keySaid(m); break;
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
    case "sees": if (m.sees === "hidden") forget(); eyeIs(m.sees); break;
    case "happened": happened = [...happened, { at: m.at, text: m.text }].slice(-20); break;
    case "mode": works = m.mode; hears = m.mode === "live" || status.hears !== false; if (settings.mic && hears && !ears) void micOn(); if (!hears && ears) micOff(); break;
    case "state": if (m.state !== "connecting") held = false; show(m.state); break;
    case "sight": case "aim": case "did": case "mouse": sight.hear(m); break;
    case "doing": doing = m.text; if (state === "working" || state === "paused") show(state); break;
    case "jobs": jobs(m); break;
    case "alert": if (!m.quiet) chime(); break;
    case "heard": if (m.done && m.text.trim().split(/\s+/).length > 1) lastWish = m.text.trim(); if (!m.typed) send({ t: "spoken" }); words("said", ""); answered = true; words("heard", m.text); break;
    case "said": said(m); break;
    case "voice": speak(m.d); break;
    case "hush": hush(); break;
    case "keys": keysWork(m); break;
    case "note": if (m.allow) note(m.text, "Open the switch", () => send({ t: "allow", what: m.allow })); else note(m.text); break;
    case "look": if (m.anew && source) void watchScreen({ ...source, look: m.look }); else whenStill(m.look); break;
    case "overview": void overview(m).catch(() => {}); break;
    case "watch": void watchScreen(m); break;
    case "watch-failed": lostSight(m.quiet); break;
    case "review": review(m); break;
    case "reviewed": reviewed(); break;
    case "settings": use(m.settings); break;
    case "mic": if (m.on) void micOn(); else micOff(); break; // the owner's phone has the word, or gives it back
    case "hidden": away = m.on; words("note", $("note").hidden ? "" : $("note").textContent); break;
    case "focus": box.focus(); break;
    case "offline": open = false; eyeIs(); held = Boolean(m.job); hush(); reviewed(); show("connecting"); words("note", m.text); break;
    case "ended": open = false; eyeIs(); hush(); reviewed(); micOff(); show("off"); note(m.text); break;
  }
});

new ResizeObserver(() => { const r = all.getBoundingClientRect(); send({ t: "size", w: r.width, h: r.height }); }).observe(all);
document.body.dataset.state = "connecting";
box.focus();
send({ t: "ready" });
