// What the phone sees and says (ADR-0457): put into the call's page before its own scripts run. The page's "camera" is a picture made here of
// this computer's screen, with a close-up of the place where IMPEX works and its words; the page's "microphone" is IMPEX's voice; and
// what the phone sends as sound goes to Dive as if it were said into the microphone here. The real camera and microphone are never opened.
/* global STAGE */
"use strict";
(() => {
  if (window.top !== window) return;
  const { size, fps } = STAGE; // set by call.cjs
  const devices = navigator.mediaDevices, real = devices.getUserMedia.bind(devices), Peer = window.RTCPeerConnection;
  const SCREEN = { kind: "videoinput", deviceId: "impex-screen", groupId: "impex", label: "IMPEX screen" }, VOICE = { kind: "audioinput", deviceId: "impex-voice", groupId: "impex", label: "IMPEX voice" };

  // ---------- the picture ----------
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d", { alpha: false }), film = document.createElement("video");
  canvas.width = canvas.height = size;
  film.muted = true;
  let source, filming = 0;
  let covered = true; // until IMPEX says that no passwords can be seen
  let to = { x: 500, y: 500 }, at = { ...to }; // where it works, in thousandths of the screen
  let said = "", heard = "", state = "", note = "", saidDone = true;
  async function watch(next) {
    const mine = ++filming;
    source = next;
    for (const t of film.srcObject?.getTracks() ?? []) t.stop();
    film.srcObject = null;
    if (!next) return;
    try {
      const stream = await real({ audio: false, video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: next.source, maxWidth: next.w, maxHeight: next.h, maxFrameRate: fps } } });
      if (mine !== filming) { for (const t of stream.getTracks()) t.stop(); return; }
      film.srcObject = stream;
      await film.play();
    } catch { if (mine === filming) note = "This computer gave no picture of its screen."; }
  }
  const STATES = { connecting: "Connecting", listening: "Listening", thinking: "Thinking", working: "Working", paused: "Somebody is using the mouse", review: "Shall I?", stopped: "Stopped. What's next?" };
  const FONT = (px, bold) => `${bold ? "600 " : ""}${Math.round((px * size) / 720)}px "Segoe UI", system-ui, sans-serif`;
  function lines(text, width, most) {
    const out = [];
    let line = "";
    for (const w of text.split(/\s+/)) { const longer = line ? `${line} ${w}` : w; if (line && g.measureText(longer).width > width) { out.push(line); line = w; } else line = longer; }
    if (line) out.push(line);
    return out.length > most ? out.slice(-most) : out; // the newest words
  }
  function paint() {
    const u = size / 720, vw = film.videoWidth, vh = film.videoHeight;
    g.fillStyle = "#000";
    g.fillRect(0, 0, size, size);
    let top = 0;
    if (vw && vh && !covered) {
      const k = Math.min(size / vw, (size * 0.6) / vh), w = vw * k, h = vh * k, left = (size - w) / 2;
      at.x += (to.x - at.x) * 0.25; at.y += (to.y - at.y) * 0.25;
      g.imageSmoothingQuality = "high";
      g.drawImage(film, left, 0, w, h);
      top = h + 4 * u;
      // The close-up: the screen's own pixels, or twice the size when the screen is small.
      const room = size - top, zoom = Math.max(1, size / 960), cw = Math.min(vw, size / zoom), ch = Math.min(vh, room / zoom);
      const x = Math.min(vw - cw, Math.max(0, (at.x / 1000) * vw - cw / 2)), y = Math.min(vh - ch, Math.max(0, (at.y / 1000) * vh - ch / 2));
      g.drawImage(film, x, y, cw, ch, (size - cw * zoom) / 2, top, cw * zoom, ch * zoom);
      g.strokeStyle = "#ffff00";
      g.lineWidth = 2 * u;
      g.strokeRect(left + x * k, y * k, cw * k, ch * k);
    }
    // The words, over the close-up.
    const words = note || said || (covered && filming ? "I don't show the screen while passwords could be seen on it." : ""), mine = !words && heard ? `“${heard}”` : "";
    g.font = FONT(24);
    const text = words || mine ? lines((words || mine).slice(-600), size - 40 * u, 4) : [], lh = 31 * u, h = 40 * u + text.length * lh;
    g.fillStyle = "rgba(0,0,0,.78)";
    g.fillRect(0, size - h, size, h);
    g.fillStyle = { listening: "#37e05b", working: "#ffff00", thinking: "#ffff00", review: "#ff9d2e", stopped: "#ff4d4d" }[state] ?? "#999";
    g.beginPath(); g.arc(24 * u, size - h + 21 * u, 6 * u, 0, 7); g.fill();
    g.fillStyle = "#fff";
    g.font = FONT(18, true);
    g.fillText(STATES[state] ?? "IMPEX", 40 * u, size - h + 27 * u);
    g.fillStyle = note ? "#ff9d2e" : words ? "#ffff00" : "#ddd";
    g.font = FONT(24);
    text.forEach((l, i) => g.fillText(l, 20 * u, size - h + 58 * u + i * lh));
  }

  // ---------- IMPEX's voice, out ----------
  let audio, out, playAt = 0;
  const playing = new Set();
  function ears() {
    if (!audio) {
      audio = new AudioContext({ sampleRate: 48000 });
      out = audio.createMediaStreamDestination();
      const quiet = audio.createConstantSource(); // a line that never carries a sample can count as broken
      const none = audio.createGain();
      none.gain.value = 0;
      quiet.connect(none).connect(out);
      quiet.start();
    }
    void audio.resume();
    return out;
  }
  function speak(base64) {
    ears();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    if (!pcm.length) return;
    const b = audio.createBuffer(1, pcm.length, 24000), ch = b.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const s = audio.createBufferSource();
    s.buffer = b;
    s.connect(out);
    playAt = Math.max(playAt, audio.currentTime + 0.06);
    s.start(playAt);
    playAt += b.duration;
    playing.add(s);
    s.onended = () => playing.delete(s);
  }
  function hush() { for (const s of playing) s.stop(); playing.clear(); playAt = 0; }

  // ---------- the phone's sound, in ----------
  let hearing, into;
  function listen(track) {
    if (!hearing) {
      hearing = new AudioContext({ sampleRate: 16000 });
      into = hearing.createGain();
      // Not a worklet: Apple's page rightly lets no script be loaded that is not its own.
      const tap = hearing.createScriptProcessor(2048, 1, 1);
      tap.onaudioprocess = (e) => {
        const from = e.inputBuffer.getChannelData(0), pcm = new Int16Array(from.length);
        for (let i = 0; i < from.length; i++) pcm[i] = Math.max(-1, Math.min(1, from[i])) * 32767;
        window.impexCall?.send({ t: "sound", d: pcm.buffer });
      };
      into.connect(tap).connect(hearing.destination); // it writes nothing there
      window.impexTap = tap; // kept, or it is cleared away as unused
    }
    void hearing.resume();
    const stream = new MediaStream([track]), sink = new Audio();
    sink.srcObject = stream; // Chromium only lets the sound of a call flow into the graph when something plays it
    sink.muted = true;
    void sink.play().catch(() => {});
    const from = hearing.createMediaStreamSource(stream);
    from.connect(into);
    track.addEventListener("ended", () => { from.disconnect(); sink.srcObject = null; });
  }

  // ---------- what the page gets instead of a camera and a microphone ----------
  const named = (track, d) => { const own = track.getSettings.bind(track); track.getSettings = () => ({ ...own(), deviceId: d.deviceId, groupId: d.groupId }); Object.defineProperty(track, "label", { value: d.label }); return track; };
  let began;
  function camera() {
    if (!began) { began = setInterval(paint, 1000 / fps); void watch(source); paint(); }
    return named(canvas.captureStream(fps).getVideoTracks()[0], SCREEN);
  }
  const microphone = () => named(ears().stream.getAudioTracks()[0].clone(), VOICE);
  devices.enumerateDevices = async () => [SCREEN, VOICE].map((d) => ({ ...d, toJSON: () => d }));
  devices.getUserMedia = async (want) => new MediaStream([...(want?.video ? [camera()] : []), ...(want?.audio ? [microphone()] : [])]);
  const peers = new Set();
  window.RTCPeerConnection = class extends Peer {
    constructor(...a) {
      super(...a);
      peers.add(this);
      this.addEventListener("track", (e) => { if (e.track.kind === "audio") listen(e.track); });
      this.addEventListener("connectionstatechange", () => window.impexCall?.send({ t: "line", state: this.connectionState }));
    }
  };

  // Whether anything still comes from the phone: when the last one hangs up, the line to Apple itself stays.
  let had = 0;
  setInterval(async () => {
    let n = 0;
    for (const p of peers) if (p.connectionState === "closed") peers.delete(p); else for (const s of (await p.getStats().catch(() => [])).values()) if (s.type === "inbound-rtp") n += s.packetsReceived ?? 0;
    if (n > had) window.impexCall?.send({ t: "flow" });
    had = n;
  }, 5000);

  // ---------- what Dive says ----------
  function on(m) {
    switch (m.t) {
      case "voice": speak(m.d); break;
      case "hush": hush(); break;
      case "source": if (began) void watch(m.source); else source = m.source; break;
      case "cover": covered = m.on; break;
      case "at": to = { x: m.x, y: m.y }; break;
      case "state": state = m.state; break;
      case "heard": heard = m.text; said = note = ""; saidDone = true; break;
      case "said": if (saidDone && m.text) { said = ""; saidDone = false; } said += m.text; if (m.done) saidDone = true; if (said) note = ""; break;
      case "note": note = m.text; break;
    }
  }
  const door = setInterval(() => { if (!window.impexCall) return; clearInterval(door); window.impexCall.on(on); window.impexCall.send({ t: "up" }); }, 20);
})();
