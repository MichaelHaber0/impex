// The live call page (ADR-0320). The microphone is cut into sentences here (vad.js, shared with the public call page); each goes to
// /call/turn, and what IMPEX says arrives on an event stream, so an answer that takes a while is spoken when it is ready and he can
// keep talking meanwhile. Talking over IMPEX stops it. The link's key is used only when he taps Start: Messages may load the page
// for a preview, and that must not use the link up. Text goes in with textContent only.
import { bestVoice, encodeWav, FRAME, RATE, Resampler, rms, splitSentences, Vad } from "/call/vad.js";

const $ = (id) => document.getElementById(id);
const key = location.hash.slice(1);
if (key) history.replaceState(null, "", "/call"); // out of the address bar and the history

let ctx, stream, source, node, sink, vad, resampler, events, beat, wake;
let on = false, muted = false, state = "ready", pending = new Float32Array(0);
let level = 0, shown = 0;
let epoch = 0, playing = null, queue = [], speaking = false, serverVoice = false, lastId = 0, answered = 0, sending = 0, barge = false;

const LABEL = { ready: "Ready when you are", connecting: "Connecting…", listening: "Listening", hearing: "Listening", thinking: "Thinking…", speaking: "Talking. Interrupt any time.", muted: "You're muted", offline: "Reconnecting…", over: "Call ended" };
function set(s, text) { state = s; document.body.dataset.state = s; $("state").textContent = text ?? LABEL[s]; }
const rest = () => { if (on && !speaking && state !== "offline") set(muted ? "muted" : sending ? "thinking" : "listening"); };
function line(who, text) {
  const p = document.createElement("p"), b = document.createElement("b");
  b.textContent = who; if (who === "IMPEX") p.className = "impex";
  p.append(b, document.createTextNode(text)); $("log").append(p); $("log").scrollTop = $("log").scrollHeight;
}
const post = (path, body, headers = {}) => fetch(path, { method: "POST", credentials: "same-origin", headers, body });

// ---- Speaking: one queue, sentence by sentence, the next one fetched while this one plays.
async function serverAudio(text) {
  if (!serverVoice) return null;
  try {
    const res = await post("/call/speak", JSON.stringify({ text }), { "content-type": "application/json" });
    if (!res.ok) throw 0;
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch { serverVoice = false; return null; } // one voice for the rest of the call: the phone's own
}
const playAudio = (audio) => new Promise((done) => {
  const s = ctx.createBufferSource(), meter = ctx.createAnalyser(), data = new Float32Array(512);
  s.buffer = audio; s.connect(meter); meter.connect(ctx.destination);
  const tick = setInterval(() => { meter.getFloatTimeDomainData(data); level = Math.max(level, rms(data) * 1.4); }, 50);
  const finish = () => { clearInterval(tick); done(); };
  playing = () => { try { s.stop(); } catch { /* not started */ } finish(); };
  s.onended = finish; s.start();
});
const playDevice = (text) => new Promise((done) => {
  const synth = window.speechSynthesis;
  if (!synth) return done();
  const u = new SpeechSynthesisUtterance(text), v = bestVoice(synth.getVoices());
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-US";
  u.rate = 1.03;
  const tick = setInterval(() => { level = Math.max(level, .05 + Math.random() * .09); }, 90);
  // Some browsers never report the end (no voice installed): go on after the time the words should take.
  const guard = setTimeout(() => finish(), 2500 + text.length * 90);
  const finish = () => { clearInterval(tick); clearTimeout(guard); done(); };
  u.onend = u.onerror = finish;
  playing = () => { synth.cancel(); finish(); };
  synth.speak(u);
});
async function speakAll() {
  if (speaking) return;
  speaking = true;
  while (on && queue.length) {
    const mine = epoch, item = queue.shift();
    set("speaking");
    const pieces = splitSentences(item.text, 110, 190);
    let next = serverAudio(pieces[0] ?? "");
    for (let i = 0; i < pieces.length && mine === epoch && on; i++) {
      const audio = await next;
      if (mine !== epoch || !on) break;
      next = i + 1 < pieces.length ? serverAudio(pieces[i + 1]) : null;
      await (audio ? playAudio(audio) : playDevice(pieces[i]));
    }
    if (item.id && on) void post(`/call/heard?id=${item.id}`).catch(() => {});
  }
  speaking = false; playing = null;
  rest();
}
/** He talks: stop now, and forget what was still to be said (it was on screen, and it is about the old subject). */
function hush() { epoch++; const last = queue.at(-1); queue = []; playing?.(); playing = null; if (last?.id) void post(`/call/heard?id=${last.id}`).catch(() => {}); }

function connect() {
  events?.close();
  events = new EventSource("/call/events");
  events.onopen = () => { if (state === "offline") { set("listening"); rest(); } };
  events.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.id <= lastId) return;
    lastId = e.id;
    if (e.type === "end") return finish(e.text);
    line(e.type === "you" ? "You" : "IMPEX", e.text);
    if (e.type === "you") return;
    answered++; queue.push(e); void speakAll();
  };
  events.onerror = () => {
    if (!on) return;
    set("offline");
    if (events.readyState === EventSource.CLOSED) setTimeout(async () => { // refused, not dropped: is the call still there?
      if (!on) return;
      const res = await post("/call/heard?id=0").catch(() => undefined);
      if (res?.status === 401) finish("The call dropped. Anything you missed is in your messages."); else if (on) connect();
    }, 1500);
  };
}

// ---- Listening
async function send(samples, talkedOver) {
  sending++; rest();
  const body = encodeWav(samples);
  try {
    let res;
    for (let tries = 0; ; tries++) {
      try { res = await post(`/call/turn${talkedOver ? "?barge=1" : ""}`, body, { "content-type": "audio/wav" }); break; }
      catch (e) { // the request may have arrived, so only a request that never left (offline) is sent again
        if (navigator.onLine !== false || tries >= 5 || !on) throw e;
        set("offline"); await new Promise((r) => setTimeout(r, 1500));
      }
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) return finish(data.error);
    if (!res.ok) { line("IMPEX", data.error ?? "That didn't go through. Say it again?"); queue.push({ text: data.error ?? "That didn't go through. Say it again?" }); void speakAll(); }
    // Thinking lasts until IMPEX says something, for a request; a cough or a control word goes straight back to listening.
    if (res.ok && (data.outcome === "task" || data.outcome === "added")) { if (!speaking && on) { const n = answered; await new Promise((r) => { const t = setInterval(() => { if (answered > n || !on || state === "hearing") { clearInterval(t); r(); } }, 150); }); } }
  } catch { if (on) { line("IMPEX", "The connection dropped while you were talking. Say that again?"); } }
  finally { sending--; rest(); }
}
function onSamples(block) {
  if (!on) return;
  if (!muted) level = Math.max(level, speaking ? 0 : rms(block) * 2.2);
  const mono = resampler.push(block), all = new Float32Array(pending.length + mono.length);
  all.set(pending); all.set(mono, pending.length);
  let at = 0;
  for (; at + FRAME <= all.length; at += FRAME) {
    if (muted) continue;
    for (const ev of vad.push(all.subarray(at, at + FRAME), speaking)) {
      if (ev.type === "start") { barge = ev.barge; if (speaking) hush(); if (state !== "offline") set("hearing"); }
      else if (ev.type === "discard") rest();
      else void send(ev.samples, barge);
    }
  }
  pending = all.slice(at);
}
async function openMic() {
  stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  source?.disconnect();
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  source = ctx.createMediaStreamSource(stream); source.connect(node);
  // Headphones pulled out or a phone call took the microphone: take it again.
  stream.getAudioTracks()[0].onended = () => { if (on) openMic().catch(() => set("problem", "I lost the microphone. End the call and start again.")); };
}

async function start() {
  if (on) return;
  $("start").disabled = true; set("connecting");
  try {
    // Sound and speech must be started by this tap, before anything is waited for (iPhone).
    try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch { /* older Safari */ }
    ctx = new AudioContext();
    const resumed = ctx.resume();
    if (window.speechSynthesis) { const warm = new SpeechSynthesisUtterance(" "); warm.volume = 0; speechSynthesis.speak(warm); }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the microphone here. Open the link in Safari.");
    await resumed;
    await ctx.audioWorklet.addModule("/call/worklet.js");
    node = new AudioWorkletNode(ctx, "impex-tap");
    sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
    resampler = new Resampler(ctx.sampleRate, RATE); vad = new Vad(); pending = new Float32Array(0);
    try { await openMic(); } catch { throw new Error("I need the microphone. Allow it for this page, then tap Start again."); }
    // The link is used up only now, when everything on this side works.
    const res = await post("/call/open", JSON.stringify({ key }), { "content-type": "application/json" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "I couldn't start the call. Try again.");
    serverVoice = data.voice; on = true;
    node.port.onmessage = (e) => onSamples(e.data);
    connect();
    beat = setInterval(() => void post("/call/heard?id=0").then((r) => { if (r.status === 401) finish("The call dropped. Anything you missed is in your messages."); }).catch(() => {}), 15_000);
    wake = await navigator.wakeLock?.request("screen").catch(() => undefined);
    $("before").hidden = true; $("during").hidden = false; $("words").hidden = false; $("note").hidden = true;
    $("mute").focus({ preventScroll: true });
    line("IMPEX", "Hey, it's IMPEX. What do you need?");
    queue.push({ text: "Hey, it's IMPEX. What do you need?" }); void speakAll();
  } catch (e) { release(); $("start").disabled = false; set("problem", e.message); }
}
function release() {
  on = false; clearInterval(beat); events?.close();
  epoch++; queue = []; playing?.(); playing = null; window.speechSynthesis?.cancel();
  stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  void ctx?.close().catch(() => {}); void wake?.release?.().catch?.(() => {});
  ctx = stream = source = node = sink = wake = undefined;
}
function finish(why) {
  if (!on) return;
  release();
  $("during").hidden = true; $("note").hidden = false;
  $("note").textContent = why || "If I'm still working on something, I'll text you when it's done. To talk again, text me \"call me\".";
  set("over");
}

$("start").addEventListener("click", () => void start());
$("end").addEventListener("click", () => { void fetch("/call/end", { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {}); finish(); });
$("mute").addEventListener("click", () => {
  muted = !muted; vad?.reset();
  stream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
  $("mute").setAttribute("aria-pressed", String(muted)); $("mute").textContent = muted ? "Unmute" : "Mute"; rest();
});
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || !on) return;
  await ctx?.resume().catch(() => {}); // iPhone pauses audio while another app or call has it
  wake = await navigator.wakeLock?.request("screen").catch(() => undefined);
  if (stream?.getAudioTracks().some((t) => t.readyState === "ended")) openMic().catch(() => {});
});
window.addEventListener("pagehide", (e) => { if (on && !e.persisted) void fetch("/call/end", { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {}); });

// ---- The waveform: one quiet line that moves with whoever is talking.
const canvas = $("wave"), pen = canvas.getContext("2d"), still = matchMedia("(prefers-reduced-motion: reduce)");
function draw(t) {
  requestAnimationFrame(draw);
  if (document.hidden) return;
  shown += (Math.min(1, level * 5) - shown) * .2; level *= .86;
  const w = canvas.width, h = canvas.height, bars = 41, step = w / bars;
  pen.clearRect(0, 0, w, h);
  pen.fillStyle = muted || !on ? "#4a4446" : state === "speaking" ? "#e85a65" : "#f3f1ef";
  for (let i = 0; i < bars; i++) {
    const far = 1 - Math.abs(i - (bars - 1) / 2) / (bars / 2);
    const sway = still.matches ? .8 : .55 + .45 * Math.sin(t / 170 + i * .75);
    const tall = 6 + (h - 20) * shown * far * sway;
    pen.beginPath(); pen.roundRect(i * step + step * .3, (h - tall) / 2, step * .4, tall, step * .2); pen.fill();
  }
}
requestAnimationFrame(draw);
if (!key) void post("/call/heard?id=0").then((r) => { if (r.status === 401) { $("start").disabled = true; set("problem", "Text me \"call me\" and I'll send you a fresh link."); } }).catch(() => {});
