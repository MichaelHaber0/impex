// The picture of a call with the owner's phone (ADR-0457), made in a window of our own: the screen, a close-up of the place where IMPEX works,
// and its words. It leaves this window only when it is finished, so the page of the call never gets the screen itself, and nothing newer than
// the moment up to which IMPEX knows that no passwords could be seen.
"use strict";
(() => {
  const FPS = 12, KEPT = 10; // pictures that wait for their word
  /** A picture is shown this long after it was made, and only when IMPEX said meanwhile that no passwords could be seen until then. */
  const LATE_MS = 500, SURE_MS = 100;
  /** After a cover the film itself may still bring an older picture for a moment. */
  const STALE_MS = 1000;
  /** Without a word for so long nobody knows. */
  const SILENT_MS = 1500;
  let size = 720;
  const canvas = new OffscreenCanvas(size, size), film = document.createElement("video");
  const g = canvas.getContext("2d", { alpha: false });
  film.muted = true;
  let filming = 0;
  let covered = true, toldAt = -Infinity, until = 0, openAt = Infinity; // until IMPEX says that no passwords can be seen
  const eye = new OffscreenCanvas(1, 1).getContext("2d");
  let ring = [], spare = []; // { c, g, t }
  const empty = () => { spare.push(...ring); ring = []; };
  let to = { x: 500, y: 500 }, at = { ...to }; // where it works, in thousandths of the screen
  let said = "", heard = "", state = "", note = "", saidDone = true;
  async function watch(next) {
    const mine = ++filming;
    empty();
    for (const t of film.srcObject?.getTracks() ?? []) t.stop();
    film.srcObject = null;
    if (!next) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: next.source, maxWidth: next.w, maxHeight: next.h, maxFrameRate: FPS } } });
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
  /** The screen as it is now, with the close-up of the place where IMPEX works. */
  function take() {
    const vw = film.videoWidth, vh = film.videoHeight;
    if (!vw || !vh) return;
    const p = ring.length >= KEPT ? ring.shift() : spare.pop() ?? (() => { const c = new OffscreenCanvas(size, size); return { c, g: c.getContext("2d", { alpha: false }) }; })(), to_ = p.g, u = size / 720;
    p.t = Date.now();
    to_.fillStyle = "#000";
    to_.fillRect(0, 0, size, size);
    const k = Math.min(size / vw, (size * 0.6) / vh), w = vw * k, h = vh * k, left = (size - w) / 2, top = h + 4 * u;
    at.x += (to.x - at.x) * 0.25; at.y += (to.y - at.y) * 0.25;
    to_.imageSmoothingQuality = "high";
    to_.drawImage(film, left, 0, w, h);
    // The close-up: the screen's own pixels, or twice the size when the screen is small.
    const room = size - top, zoom = Math.max(1, size / 960), cw = Math.min(vw, size / zoom), ch = Math.min(vh, room / zoom);
    const x = Math.min(vw - cw, Math.max(0, (at.x / 1000) * vw - cw / 2)), y = Math.min(vh - ch, Math.max(0, (at.y / 1000) * vh - ch / 2));
    to_.drawImage(film, x, y, cw, ch, (size - cw * zoom) / 2, top, cw * zoom, ch * zoom);
    to_.strokeStyle = "#ffff00";
    to_.lineWidth = 2 * u;
    to_.strokeRect(left + x * k, y * k, cw * k, ch * k);
    ring.push(p);
  }
  function paint() {
    const u = size / 720, dark = covered || performance.now() - toldAt > SILENT_MS;
    if (film.videoWidth) eye.drawImage(film, 0, 0, 1, 1); // a film that nobody looks at stands still: the first look after a while gets an old picture
    if (dark) { empty(); openAt = Infinity; } else if (Date.now() >= openAt) take();
    const shown = dark ? undefined : ring.findLast((p) => p.t <= Math.min(until - SURE_MS, Date.now() - LATE_MS));
    g.fillStyle = "#000";
    g.fillRect(0, 0, size, size);
    if (shown) g.drawImage(shown.c, 0, 0);
    // The words, over the close-up.
    const words = note || said || (dark && filming ? "I don't show the screen while passwords could be seen on it." : ""), mine = !words && heard ? `“${heard}”` : "";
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

  let busy = false;
  async function out() {
    if (busy) return;
    busy = true;
    try { paint(); window.impexCall.send({ t: "frame", d: await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer() }); } finally { busy = false; }
  }
  window.impexCall.on((m) => {
    switch (m.t) {
      case "size": size = canvas.width = canvas.height = m.size; ring = []; spare = []; setInterval(() => void out(), 1000 / FPS); break;
      case "source": void watch(m.source); break;
      case "cover":
        if (!m.on && (covered || performance.now() - toldAt > SILENT_MS)) openAt = m.until + STALE_MS;
        covered = m.on !== false || !Number.isFinite(m.until);
        until = m.until;
        toldAt = performance.now();
        break;
      case "at": to = { x: m.x, y: m.y }; break;
      case "state": state = m.state; break;
      case "heard": heard = m.text; said = note = ""; saidDone = true; break;
      case "said": if (saidDone && m.text) { said = ""; saidDone = false; } said += m.text; if (m.done) saidDone = true; if (said) note = ""; break;
      case "note": note = m.text; break;
    }
  });
  window.impexCall.send({ t: "up" });
})();
