// What the phone sees and says (ADR-0457): put into the call's page before its own scripts run. The page's "camera" is the finished
// picture that film.js makes in a window of our own; the page's "microphone" is IMPEX's voice; and what the phone sends as sound goes to Dive
// as if it were said into the microphone here. This page itself may film nothing: no camera, no microphone, no screen (call.cjs).
/* global STAGE */
"use strict";
(() => {
  if (window.top !== window) return;
  const { size, fps } = STAGE; // set by call.cjs
  const devices = navigator.mediaDevices, Peer = window.RTCPeerConnection;
  const SCREEN = { kind: "videoinput", deviceId: "impex-screen", groupId: "impex", label: "IMPEX screen" }, VOICE = { kind: "audioinput", deviceId: "impex-voice", groupId: "impex", label: "IMPEX voice" };

  // ---------- the picture ----------
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d", { alpha: false });
  canvas.width = canvas.height = size;
  let drawnAt = 0;
  async function draw(jpeg) {
    try { const b = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" })); g.drawImage(b, 0, 0, size, size); b.close(); drawnAt = performance.now(); } catch { /* the next one */ }
    window.impexCall.send({ t: "drawn" });
  }
  /** No new picture: the last one does not stand there as if it were now. */
  function still() { if (performance.now() - drawnAt > 2000) { g.fillStyle = "#000"; g.fillRect(0, 0, size, size); } }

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
    began ??= setInterval(still, 1000);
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

  // ---------- what comes from IMPEX ----------
  function on(m) {
    switch (m.t) {
      case "voice": speak(m.d); break;
      case "hush": hush(); break;
      case "frame": void draw(m.d); break;
    }
  }
  const door = setInterval(() => { if (!window.impexCall) return; clearInterval(door); window.impexCall.on(on); window.impexCall.send({ t: "up" }); }, 20);
})();
