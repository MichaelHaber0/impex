// The pane over the watched screen (ADR-0393): arrows, circles, boxes and short notes, and IMPEX's pointer. It cannot be clicked.
"use strict";
const NS = "http://www.w3.org/2000/svg";
const COLORS = { yellow: "#ffff00", red: "#ff4d4d", green: "#37e05b", blue: "#4da3ff", orange: "#ff9d2e", pink: "#ff7ad9", white: "#ffffff", black: "#111111" };
const marks = document.getElementById("marks"), hand = document.getElementById("hand");
let textColor = "yellow", speed = "balanced", clearTimer, handTimer, at = null, glide = 0;

const px = (v, all) => (v / 1000) * all;
function el(name, attributes, into) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
  into.append(e);
  return e;
}
function line(d, color, into) {
  el("path", { d, class: "under" }, into);
  el("path", { d, class: "line", stroke: color, pathLength: 1 }, into);
}
/** A note on a dark ground, whole on the screen, broken into lines a person can read at a glance. */
function note(text, x, y, color, into) {
  const g = el("g", {}, into);
  const box = el("rect", { class: "label", rx: 9 }, g);
  const t = el("text", { fill: color === COLORS.black ? "#fff" : color }, g);
  const lines = [];
  for (const word of String(text).split(/\s+/)) { if (lines.length && (lines.at(-1) + word).length < 46) lines[lines.length - 1] += ` ${word}`; else lines.push(word); }
  lines.slice(0, 12).forEach((words, i) => { el("tspan", { x: 0, y: i * 23 }, t).textContent = words; });
  const b = t.getBBox(), w = b.width + 24, h = b.height + 16;
  const left = Math.min(innerWidth - w - 8, Math.max(8, x)), up = Math.min(innerHeight - h - 8, Math.max(8, y));
  g.setAttribute("transform", `translate(${left} ${up})`);
  t.setAttribute("transform", `translate(12 ${8 - b.y})`);
  box.setAttribute("width", w);
  box.setAttribute("height", h);
}

function draw(list, seconds) {
  clearTimeout(clearTimer);
  marks.replaceChildren();
  for (const m of list) {
    const g = el("g", {}, marks), color = COLORS[m.color ?? textColor] ?? COLORS.yellow;
    const x = px(m.x, innerWidth), y = px(m.y, innerHeight), X = px(m.to_x ?? m.x, innerWidth), Y = px(m.to_y ?? m.y, innerHeight);
    if (m.kind === "arrow" || m.kind === "line") {
      line(`M${x} ${y}L${X} ${Y}`, color, g);
      if (m.kind === "arrow") { const a = Math.atan2(Y - y, X - x), s = 20; line(`M${X - s * Math.cos(a - .5)} ${Y - s * Math.sin(a - .5)}L${X} ${Y}L${X - s * Math.cos(a + .5)} ${Y - s * Math.sin(a + .5)}`, color, g); }
      if (m.text) note(m.text, x < X ? x - 12 : x + 12, y < Y ? y - 48 : y + 12, color, g); // at the tail, away from what it points to
    } else if (m.kind === "circle") {
      const r = Math.max(14, px(m.size ?? 50, innerWidth) / 2);
      line(`M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0`, color, g);
      if (m.text) note(m.text, x + r + 10, y - 18, color, g);
    } else if (m.kind === "box") {
      line(`M${x} ${y}H${X}V${Y}H${x}Z`, color, g);
      if (m.text) note(m.text, Math.min(x, X), Math.min(y, Y) - 48, color, g);
    } else note(m.text ?? "", x, y, color, g);
  }
  clearTimer = setTimeout(clear, seconds * 1000);
}
function clear() {
  clearTimeout(clearTimer);
  for (const g of marks.children) g.classList.add("out");
  clearTimer = setTimeout(() => marks.replaceChildren(), 400);
}

/** The same soft way as the real pointer takes (Hands.cs, Glide), a little ahead of it. */
function point(m) {
  const to = { x: px(m.x, innerWidth), y: px(m.y, innerHeight) }, from = at ?? { x: px(m.from.x, innerWidth), y: px(m.from.y, innerHeight) };
  const slow = speed === "deliberate" ? [420, .35] : speed === "fast" ? [40, .03] : [180, .16];
  const ms = (slow[0] + Math.min(1600, Math.hypot(to.x - from.x, to.y - from.y)) * slow[1]) * .85;
  hand.hidden = false;
  hand.classList.remove("gone", "press");
  cancelAnimationFrame(glide);
  const start = performance.now();
  (function step(now) {
    const t = Math.min(1, Math.max(0, now - start) / ms), k = t * t * (3 - 2 * t);
    at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
    hand.style.transform = `translate(${at.x}px, ${at.y}px)`;
    if (t < 1) glide = requestAnimationFrame(step); else if (/click|drag/.test(m.do)) hand.classList.add("press");
  })(start);
  clearTimeout(handTimer);
  handTimer = setTimeout(() => { hand.classList.add("gone"); at = null; }, ms + 2500);
}

window.dive.on((m) => {
  if (m.t === "draw") { if (m.marks.length) draw(m.marks, m.seconds); else clear(); }
  else if (m.t === "clear") clear();
  else if (m.t === "pointer") point(m);
  else if (m.t === "hidden") { clearTimeout(clearTimer); clearTimeout(handTimer); cancelAnimationFrame(glide); marks.replaceChildren(); hand.hidden = true; at = null; } // nothing old when it comes back
  else if (m.t === "settings") { textColor = m.settings.textColor; speed = m.settings.mouseSpeed; }
});
