// Connect the atom and its chat bubble to the desktop pet window.
"use strict";
const $ = (id) => document.getElementById(id);
const petEl = $("pet");
const bubble = $("bubble");
const log = $("log");
const q = $("q");

let waiting = 0; // id of the question in flight
let closeTimer = null;

window.pet.on("state", ({ state, hard }) => {
  petEl.className = state;
  petEl.classList.toggle("hard", Boolean(hard));
});

// ---------- the mouse: only the pet and the bubble catch it ----------
let over = false;
function setOver(v) { if (v !== over) { over = v; window.pet.send("hit", v); } }
let press = null; // { x, y, dragging }
window.addEventListener("mousemove", (e) => {
  if (press && !press.dragging && (e.buttons & 1) && Math.hypot(e.screenX - press.x, e.screenY - press.y) > 5) {
    press.dragging = true;
    window.pet.send("drag-start", { ox: press.cx, oy: press.cy });
  }
  if (press) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setOver(Boolean(el && el.closest(".hit")));
});
document.addEventListener("mouseleave", () => { if (!press) setOver(false); });
petEl.addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  press = { x: e.screenX, y: e.screenY, cx: e.clientX, cy: e.clientY, dragging: false };
  e.preventDefault();
});
window.addEventListener("mouseup", (e) => {
  if (e.button !== 0 || !press) return;
  const p = press;
  press = null;
  if (p.dragging) window.pet.send("drag-end");
  else window.pet.send("click");
});
window.addEventListener("blur", () => {
  if (press?.dragging) window.pet.send("drag-end");
  press = null;
});
petEl.addEventListener("contextmenu", (e) => { e.preventDefault(); window.pet.send("menu"); });
bubble.addEventListener("contextmenu", (e) => { if (e.target !== q) e.preventDefault(); });

// ---------- the bubble ----------
function scheduleClose(ms) {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => { if (!waiting && !bubble.matches(":hover") && document.activeElement !== q) closeBubble(); else scheduleClose(15_000); }, ms);
}
function openBubble() {
  bubble.classList.add("open");
  setTimeout(() => q.focus(), 60);
  scheduleClose(45_000);
}
function closeBubble() {
  if (!bubble.classList.contains("open")) return;
  bubble.classList.remove("open");
  clearTimeout(closeTimer);
  q.blur();
  window.pet.send("bubble-closed");
  setTimeout(() => {
    if (!bubble.classList.contains("open")) setOver(false);
  }, 250);
}
window.pet.on("bubble", ({ open }) => (open ? openBubble() : closeBubble()));

function add(cls, text) {
  const p = document.createElement("p");
  if (cls) p.className = cls;
  p.textContent = text;
  log.append(p);
  while (log.children.length > 12) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
  return p;
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = q.value.trim();
  if (!text || waiting) return;
  q.value = "";
  log.querySelector(".hello")?.remove();
  add("me", text);
  const dots = add("dots", "");
  dots.innerHTML = "<span></span><span></span><span></span>";
  waiting = Date.now();
  window.pet.send("ask", text);
  clearTimeout(closeTimer);
});
window.pet.on("answer", ({ text }) => {
  log.querySelector(".dots")?.remove();
  const clean = String(text).replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();
  add(/^Sorry, that didn't work/.test(clean) ? "err" : "", clean.length > 900 ? `${clean.slice(0, 900)}… (the rest is in the chat)` : clean);
  waiting = 0;
  window.pet.send("answered");
  scheduleClose(60_000);
});
$("chat").addEventListener("click", () => { window.pet.send("open-chat"); closeBubble(); });
$("close").addEventListener("click", () => closeBubble());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeBubble(); });
bubble.addEventListener("mouseenter", () => clearTimeout(closeTimer));
bubble.addEventListener("mouseleave", () => { if (bubble.classList.contains("open") && !waiting) scheduleClose(20_000); });
