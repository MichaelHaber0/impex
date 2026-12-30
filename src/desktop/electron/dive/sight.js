// "What Dive sees" (ADR-0484): the film the model's pictures are taken from, with the controls the program in front names, the place Dive aims at,
// the mouse and the time of the picture. Drawn on this computer only.
"use strict";
const SIGHT_MS = 200;
const FOUND = { window: "found by the window's own list", words: "found by reading the words on the screen", picture: "only seen in the picture, not found by name" };
/** Why the picture is not the screen as it is now; nothing when it is. */
function sightTrouble(s) {
  if (s.eye === "off") return "Dive does not look: the eye is off.";
  if (s.eye === "none") return "Dive looks at no pictures now.";
  if (s.eye === "hidden") return "Covered: passwords can be seen on the screen.";
  if (s.eye === "lost" || !s.ready) return "No picture of the screen right now. Dive keeps trying.";
  return "";
}
/** Boxes belong to the screen they were read from: after the picture moved they are drawn faintly until they are read again. */
const sightOld = (readAt, movedAt) => movedAt > readAt;
function createSight({ $, film, state, now = Date.now }) {
  const canvas = $("seen"), pen = canvas.getContext("2d", { alpha: false });
  let boxes = [], readAt = 0, movedAt = 0, aim, mouse, frames = 0, seenAt;
  const clock = (at) => { const d = new Date(at); return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 1 }); };
  function draw() {
    const s = state();
    if ($("sight").hidden === s.on) $("sight").hidden = !s.on;
    if (!s.on) return;
    const trouble = sightTrouble(s);
    const W = 984, H = film.videoWidth ? Math.round(W * film.videoHeight / film.videoWidth) : 554;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    pen.globalAlpha = 1;
    pen.fillStyle = "#000"; pen.fillRect(0, 0, W, H);
    $("seen-when").dataset.bad = String(Boolean(trouble));
    if (trouble) { $("seen-when").textContent = `${trouble}${seenAt ? ` Last picture: ${clock(seenAt)}` : ""}`; return; }
    if (s.shownAt !== seenAt) { frames++; seenAt = s.shownAt; }
    pen.drawImage(film, 0, 0, W, H);
    const X = (v) => v / 1000 * W, Y = (v) => v / 1000 * H, old = sightOld(readAt, movedAt);
    pen.globalAlpha = old ? .25 : 1;
    pen.font = "15px sans-serif";
    for (const b of boxes) {
      pen.lineWidth = b.set ? 4 : 2;
      pen.strokeStyle = !b.on ? "#888" : b.set ? "#35e06f" : /^(?:RadioButton|CheckBox)$/.test(b.type) ? "#ffb02e" : "#4aa8ff";
      pen.strokeRect(X(b.x), Y(b.y), X(b.w), Y(b.h));
    }
    pen.globalAlpha = 1;
    if (aim && now() - aim.at < 6000) {
      pen.strokeStyle = pen.fillStyle = "#ff3b6b"; pen.lineWidth = 4;
      if (aim.box) pen.strokeRect(X(aim.box.x), Y(aim.box.y), X(aim.box.w), Y(aim.box.h));
      pen.beginPath(); pen.arc(X(aim.x), Y(aim.y), 7, 0, 7); pen.fill();
    }
    if (mouse) { pen.strokeStyle = "#fff"; pen.lineWidth = 3; pen.beginPath(); pen.moveTo(X(mouse.x) - 12, Y(mouse.y)); pen.lineTo(X(mouse.x) + 12, Y(mouse.y)); pen.moveTo(X(mouse.x), Y(mouse.y) - 12); pen.lineTo(X(mouse.x), Y(mouse.y) + 12); pen.stroke(); }
    const n = boxes.length;
    $("seen-when").textContent = `Picture ${frames}, on the screen since ${clock(seenAt)}. ${s.sentAt ? `Last one to Google ${clock(s.sentAt)}. ` : ""}${n ? `${n} control${n === 1 ? "" : "s"}${old ? ", being read again" : ""}` : "The program in front names no controls"}`;
  }
  setInterval(draw, SIGHT_MS);
  return {
    forget() { boxes = []; aim = undefined; frames = 0; seenAt = undefined; },
    moved(share) { if (share >= 0.01) movedAt = now(); },
    hear(m) {
      if (m.t === "sight") { boxes = m.boxes; readAt = m.at; }
      else if (m.t === "aim") { aim = { ...m, at: now() }; $("seen-aim").textContent = `Aims at "${m.name}" (${FOUND[m.by]})`; $("seen-did").textContent = ""; }
      else if (m.t === "did") $("seen-did").textContent = m.text;
      else mouse = m.x >= 0 && m.x <= 1000 && m.y >= 0 && m.y <= 1000 ? m : undefined;
    },
  };
}
if (typeof module !== "undefined") module.exports = { sightTrouble, sightOld, createSight };
