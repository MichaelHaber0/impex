// Where on the screen IMPEX Dive may draw, and lines the model gives itself (ADR-0444, part two).
import type { Rect } from "./actions.ts";
import { type Grey, type Stroke } from "./sketch.ts";

/** One value of the grid stands for so many points. */
export const COARSE = 4;
const EDGE = 8, SMALLEST = 120, LARGEST = 900;

/**
 * The empty paper around a place, in real pixels: as far as it is one colour on every side. A button, a tool bar, a text or a drawing ends it, so
 * nothing else is ever drawn on. Undefined: there is no empty paper.
 */
export function paper(g: Grey, window: Rect, at: { x: number; y: number }): Rect | undefined {
  const cx = Math.floor(((at.x - window.x) / window.w) * g.w), cy = Math.floor(((at.y - window.y) / window.h) * g.h);
  if (cx < 1 || cy < 1 || cx >= g.w - 1 || cy >= g.h - 1) return undefined;
  const tone = g.d[cy * g.w + cx]!, same = (x: number, y: number) => Math.abs(g.d[y * g.w + x]! - tone) <= 3;
  let l = cx, r = cx, t = cy, b = cy;
  const column = (x: number) => { for (let y = t; y <= b; y++) if (!same(x, y)) return false; return true; };
  const row = (y: number) => { for (let x = l; x <= r; x++) if (!same(x, y)) return false; return true; };
  for (let grew = true; grew;) {
    grew = false;
    if (l > 0 && column(l - 1)) { l--; grew = true; }
    if (r < g.w - 1 && column(r + 1)) { r++; grew = true; }
    if (t > 0 && row(t - 1)) { t--; grew = true; }
    if (b < g.h - 1 && row(b + 1)) { b++; grew = true; }
  }
  const kx = window.w / g.w, ky = window.h / g.h;
  const out = { x: Math.ceil(window.x + l * kx) + EDGE, y: Math.ceil(window.y + t * ky) + EDGE, w: Math.floor((r - l + 1) * kx) - 2 * EDGE, h: Math.floor((b - t + 1) * ky) - 2 * EDGE };
  return out.w >= SMALLEST && out.h >= SMALLEST ? out : undefined;
}

/** What both have in common. */
export function overlap(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w >= SMALLEST && h >= SMALLEST ? { x, y, w, h } : undefined;
}

/** A sheet in the middle of the paper, not too long and not too large. */
export function sheet(p: Rect): Rect {
  const shape = Math.min(4 / 3, Math.max(3 / 4, p.w / p.h));
  const w = Math.floor(Math.min(p.w, p.h * shape, LARGEST)), h = Math.floor(Math.min(p.h, w / shape));
  return { x: p.x + Math.floor((p.w - w) / 2), y: p.y + Math.floor((p.h - h) / 2), w, h };
}

const MOST_LINES = 400, MOST_POINTS = 4000;
/** Too short to be a line: with the button down it is a click. In real pixels. */
export const isPress = (s: Stroke): boolean => {
  let far = 0;
  for (let i = 2; i + 1 < s.length; i += 2) far = Math.max(far, Math.abs(s[i]! - s[0]!), Math.abs(s[i + 1]! - s[1]!));
  return far < 6;
};
/** Where the lines begin and end, one place for every 40 points. */
export function ends(strokes: readonly Stroke[]): Array<{ x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (const s of strokes) for (const [x, y] of [[s[0]!, s[1]!], [s.at(-2)!, s.at(-1)!]] as const) out.set(`${Math.floor(x / 40)} ${Math.floor(y / 40)}`, { x, y });
  return [...out.values()];
}

/** "100,200 150,220 200,200; 300,300 400,300" as lines, on the scale of 0 to 1000. */
export function readLines(text: string): Stroke[] {
  const lines = text.split(/[;\n]+/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const points = l.split(/\s+/).map((p) => /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(p));
    if (points.length < 2 || points.some((p) => !p)) throw new Error("Write lines as x,y x,y x,y; the next line after a semicolon; each number from 0 to 1000.");
    return points.flatMap((p) => [p![1], p![2]].map((n) => Math.min(1000, Math.max(0, Number(n)))));
  });
  if (!lines.length || lines.length > MOST_LINES || lines.reduce((n, l) => n + l.length / 2, 0) > MOST_POINTS) throw new Error(`Give 1 to ${MOST_LINES} lines.`);
  return lines;
}
