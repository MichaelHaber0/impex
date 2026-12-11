// The call page of the web app (ADR-0176): talk to IMPEX and hear it answer. The microphone is cut into
// utterances in this page (call-vad.js); one utterance at a time goes to /api/call/turn as a WAV, and the reply is
// spoken sentence by sentence, with the server's voice when it has one and the device's own voice otherwise. Talking
// while IMPEX speaks stops it (barge-in). No audio is stored here or on the server. Text goes in with textContent only.
import { bestVoice, encodeWav, FRAME, RATE, Resampler, splitSentences, Vad } from "/call-vad.js";

const $ = (id) => document.getElementById(id);
const CONSENT = "impex-call-consent";

export function initCall({ api, conversation, onEnd }) {
  let ctx, stream, node, sink, vad, resampler, pending = new Float32Array(0);
  let state = "off"; // off | listening | hearing | thinking | speaking
  let inflight = null; // AbortController of the turn being answered
  let epoch = 0;       // bumps whenever speech must stop
  let current = null;  // what is playing: { stop() }
  let serverVoice = false, serverOff = false, deviceVoice;
  const log = $("call-log");

  const setState = (s, text) => { state = s; $("call-state").textContent = text ?? ({ off: "Call is off.", listening: "Listening…", hearing: "Listening…", thinking: "Thinking…", speaking: "Speaking… (talk to interrupt)" })[s]; $("call-state").dataset.state = s; };
  const line = (who, text, cls) => { const d = document.createElement("div"); d.className = `turn ${cls}`; const b = document.createElement("strong"); b.textContent = who; d.append(b, document.createTextNode(text)); log.append(d); log.scrollTop = log.scrollHeight; };

  async function load() {
    const c = await api("/api/call/config");
    serverVoice = c.serverVoice; serverOff = false;
    $("call-notice").textContent = c.notice;
    $("call-unavailable").hidden = c.listen;
    $("call-start").disabled = !c.listen;
    return c;
  }

  function devicePick() {
    const voices = window.speechSynthesis?.getVoices?.() ?? [];
    deviceVoice = bestVoice(voices);
    return deviceVoice;
  }
  /** Which voice speaks: "device" (a good one found), "server", or the device default. */
  function chooseVoice() {
    const pref = $("call-voice").value;
    if (pref === "device") return "device";
    if (pref === "server") return serverVoice && !serverOff ? "server" : "device";
    if (devicePick()) return "device";
    return serverVoice && !serverOff ? "server" : "device";
  }

  function stopSpeaking() {
    epoch++;
    window.speechSynthesis?.cancel?.();
    try { current?.stop(); } catch { /* already finished */ }
    current = null;
  }

  /** The server's voice for one sentence as decoded audio, or null when it has none (then the device's voice speaks). */
  async function fetchServer(text, priv) {
    if (serverOff) return null;
    try {
      const res = await fetch("/api/call/speak", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ text, ...(priv ? { private: true } : {}) }) });
      if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("audio/")) { serverOff = true; return null; }
      return await ctx.decodeAudioData(await res.arrayBuffer());
    } catch { serverOff = true; return null; }
  }
  function playBuffer(audio) {
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = audio; src.connect(ctx.destination);
      current = { stop: () => { try { src.stop(); } catch { /* not started */ } resolve(); } };
      src.onended = resolve; src.start();
    });
  }
  function playDevice(text, my) {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      const v = deviceVoice ?? devicePick();
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-US";
      u.rate = 1.05; u.onend = u.onerror = () => resolve();
      // Some browsers never fire "end" (no voice installed): move on after the time the words should take.
      const guard = setTimeout(resolve, 2500 + text.length * 90);
      const done = u.onend;
      u.onend = u.onerror = () => { clearTimeout(guard); done(); };
      current = { stop: () => { clearTimeout(guard); window.speechSynthesis.cancel(); resolve(); } };
      if (my === epoch) window.speechSynthesis.speak(u); else resolve();
    });
  }

  async function speak(reply, priv) {
    const my = ++epoch;
    setState("speaking");
    const pieces = splitSentences(reply);
    const server = chooseVoice() === "server";
    // The server's voice for the next sentence is fetched while the current one plays, so there is no gap between them.
    let next = server ? fetchServer(pieces[0], priv) : null;
    for (let i = 0; i < pieces.length; i++) {
      if (my !== epoch) return;
      const audio = server ? await next : null;
      next = server && i + 1 < pieces.length && my === epoch ? fetchServer(pieces[i + 1], priv) : null;
      if (my !== epoch) return;
      if (audio) await playBuffer(audio); else await playDevice(pieces[i], my);
    }
    if (my === epoch && state === "speaking") setState("listening");
  }

  async function sendUtterance(samples) {
    const conv = conversation();
    if (!conv) return setState("listening");
    const priv = $("call-private").checked;
    setState("thinking");
    inflight = new AbortController();
    const mine = inflight;
    try {
      const res = await fetch(`/api/call/turn?c=${encodeURIComponent(conv)}&p=${priv ? 1 : 0}`, { method: "POST", headers: { "content-type": "audio/wav" }, credentials: "same-origin", body: encodeWav(samples), signal: mine.signal });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error("Sign in again to keep calling.");
      if (!res.ok) throw new Error(data.error || "That didn't go through.");
      if (!data.heard) { if (data.note) line("IMPEX", data.note, "assistant"); return setState("listening"); }
      line("You", data.heard, "user");
      if (!data.reply) return setState("listening");
      line("IMPEX", data.reply, "assistant");
      $("call-timing").textContent = `heard in ${data.listenMs ?? "?"} ms, answered in ${data.thinkMs ?? "?"} ms`;
      await speak(data.reply, priv);
    } catch (e) {
      if (e.name === "AbortError") return;
      line("IMPEX", e.message, "assistant");
      if (state !== "off") setState("listening");
    } finally { if (inflight === mine) inflight = null; }
  }

  function onSamples(block) {
    const mono = resampler.push(block);
    const all = new Float32Array(pending.length + mono.length);
    all.set(pending); all.set(mono, pending.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) {
      if ($("call-mute").checked) continue;
      for (const ev of vad.push(all.subarray(at, at + FRAME), state === "speaking")) {
        if (ev.type === "start") {
          if (ev.barge) { stopSpeaking(); }
          inflight?.abort();
          setState("hearing");
        } else if (ev.type === "discard") {
          if (state === "hearing") setState("listening");
        } else if (ev.type === "end") sendUtterance(ev.samples);
      }
    }
    pending = all.slice(at);
  }

  async function start() {
    if (state !== "off") return;
    if (!$("call-consent").checked && !localStorage.getItem(CONSENT)) return $("status").textContent = "Please tick the box to say you understand how the call works.";
    localStorage.setItem(CONSENT, "1");
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch { return $("status").textContent = "I couldn't use the microphone. Allow it for this site in your browser and try again."; }
    ctx = new AudioContext();
    await ctx.resume();
    await ctx.audioWorklet.addModule("/call-worklet.js");
    node = new AudioWorkletNode(ctx, "impex-tap");
    sink = ctx.createGain(); sink.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node); node.connect(sink); sink.connect(ctx.destination);
    resampler = new Resampler(ctx.sampleRate, RATE); vad = new Vad(); pending = new Float32Array(0);
    node.port.onmessage = (e) => onSamples(e.data);
    $("call-start").hidden = true; $("call-end").hidden = false; $("call-settings").hidden = true;
    setState("listening");
    line("IMPEX", "Hi, I'm listening. Go ahead.", "assistant");
    await speak("Hi, I'm listening. Go ahead.", $("call-private").checked);
  }

  async function end() {
    stopSpeaking(); inflight?.abort(); inflight = null;
    try { node?.disconnect(); sink?.disconnect(); } catch { /* already gone */ }
    stream?.getTracks().forEach((t) => t.stop());
    await ctx?.close().catch(() => {});
    ctx = stream = node = sink = undefined;
    $("call-start").hidden = false; $("call-end").hidden = true; $("call-settings").hidden = false;
    setState("off");
    onEnd?.();
  }

  $("call-start").addEventListener("click", () => start().catch((e) => { $("status").textContent = e.message; end(); }));
  $("call-end").addEventListener("click", () => end());
  $("call-interrupt").addEventListener("click", () => { stopSpeaking(); inflight?.abort(); if (state !== "off") setState("listening"); });
  window.addEventListener("pagehide", () => { if (state !== "off") end(); });
  window.speechSynthesis?.addEventListener?.("voiceschanged", devicePick);
  return { load, end, active: () => state !== "off" };
}
