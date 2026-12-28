// What moved between two small grey pictures of the screen (ADR-0472): how much, and whether a part of it was scrolled. Runs up to ten
// times a second in the bar's page, so it is a few thousand numbers and no more. No page or Electron in here: the tests run it as it is.
"use strict";
const MOTION = { W: 48, H: 216 }; // narrow and high: scrolling goes up and down
const NOISE = 14, FURTHEST = 60, STRIPS = 6;

/** Red, green, blue and alpha of a W by H picture as light only. */
function greyOf(rgba) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (rgba[i] * 3 + rgba[i + 1] * 6 + rgba[i + 2]) / 10;
  return out;
}

/** `share`: the part of the picture that changed, 0 to 1. `scrolled`: "down" when what is there went up, as after a turn of the wheel towards the user.
 *  `even`: it fits nearly as well the other way, as lines at even distances do. */
function motion(before, now, { W, H } = MOTION) {
  let n = 0;
  for (let i = 0; i < now.length; i++) if (Math.abs(now[i] - before[i]) > NOISE) n++;
  const share = n / now.length;
  if (share < 0.02) return { share };
  const wide = W / STRIPS, votes = new Map();
  let even = false;
  for (let s = 0; s < STRIPS; s++) {
    const from = s * wide;
    let top = H, end = -1;
    for (let y = 0; y < H; y++) for (let x = from; x < from + wide; x++) if (Math.abs(now[y * W + x] - before[y * W + x]) > NOISE) { if (y < top) top = y; end = y; break; }
    if (end - top < 24) continue; // too little to say
    const off = (by) => {
      let sum = 0, count = 0;
      for (let y = Math.max(top, top - by); y <= Math.min(end, end - by); y++) for (let x = from; x < from + wide; x++) { sum += Math.abs(now[y * W + x] - before[(y + by) * W + x]); count++; }
      return count ? sum / count : Infinity;
    };
    const still = off(0);
    let best = still, by = 0;
    const each = { 1: still, [-1]: still }; // the best fit in either direction
    for (let d = 1; d <= Math.min(FURTHEST, (end - top) * 0.7); d++) for (const way of [d, -d]) { const v = off(way); each[Math.sign(way)] = Math.min(each[Math.sign(way)], v); if (v < best) { best = v; by = way; } }
    // Only a clear fit: most of the difference is gone once the strip is moved.
    if (by && best < still * 0.4) { if (each[-Math.sign(by)] < still * 0.55) even = true; votes.set(Math.sign(by), (votes.get(Math.sign(by)) ?? 0) + 1); }
  }
  const down = votes.get(1) ?? 0, up = votes.get(-1) ?? 0;
  return { share, ...(even ? { even } : {}), ...(down > up ? { scrolled: "down" } : up > down ? { scrolled: "up" } : {}) };
}

/** Which way it goes, told from what was seen before (`way`: dir, at, other). Undefined: not sure yet. What fits both ways goes on as before;
 *  another way than just now counts when it is seen twice in a row. */
function direction(way, m, at) {
  if (!m.scrolled) return undefined;
  const lately = way.dir && at - way.at < 10_000;
  const dir = m.even && lately ? way.dir : m.scrolled;
  way.other = dir === way.dir ? 0 : (way.other ?? 0) + 1;
  if (dir !== way.dir && way.other < 2 && lately) return undefined;
  Object.assign(way, { dir, at, other: 0 });
  return dir;
}

if (typeof module !== "undefined") module.exports = { MOTION, greyOf, motion, direction };
