// A picture as pencil strokes (ADR-0444): IMPEX Dive draws with the mouse, so a likeness has to become lines somebody could draw. Short
// strokes follow the shapes, as a hand follows hair or a cheek, and lie closer the darker a place is, until there is as much pencil
// as the picture has shadow. Plain sums on grey values: no model is asked, and the same picture always gives the same strokes.

/** x, y, x, y, ... in points from the upper left corner of the canvas. */
export type Stroke = number[];
export interface Grey { w: number; h: number; /** 0 black to 255 white, row by row. */ d: Uint8Array }

/** At about ten milliseconds each this is two minutes. */
export const MAX_STROKES = 12_000;
/** The most points the grey picture has: on a larger canvas the strokes grow with it. */
const MOST = 420_000;
/** Points of one stroke. */
const LONGEST = 34, SHORTEST = 4;
/** As dark as a place gets: some paper always shines through. */
const DARKEST = 0.8;

/** How large the grey picture for a canvas of this size has to be. */
export function gridFor(w: number, h: number): { w: number; h: number } {
  const k = Math.max(1, Math.sqrt((w * h) / MOST));
  return { w: Math.max(8, Math.round(w / k)), h: Math.max(8, Math.round(h / k)) };
}

/** The mean over a square around each point, three times: as good as a soft lens, at any width for the same work. */
function soften(src: Float32Array, w: number, h: number, r: number): Float32Array {
  let from = src;
  const turn = (a: Float32Array, n: number, m: number) => { // along each row of n, and the result lies on its side
    const out = new Float32Array(a.length);
    for (let y = 0; y < m; y++) {
      const at = (x: number) => a[y * n + Math.min(n - 1, Math.max(0, x))]!;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += at(x);
      for (let x = 0; x < n; x++) { out[x * m + y] = sum / (2 * r + 1); sum += at(x + r + 1) - at(x - r); }
    }
    return out;
  };
  for (let i = 0; i < 3; i++) from = turn(turn(from, w, h), h, w);
  return from;
}

/** 0 white to 1 black, stretched over what the picture uses, with a paper-white background where the picture has a plain one. */
function darkness(g: Grey): Float32Array {
  const { w, h } = g, count = new Uint32Array(256);
  for (const v of g.d) count[v]!++;
  const share = (part: number) => { let n = 0; for (let v = 0; v < 256; v++) { n += count[v]!; if (n >= part * g.d.length) return v; } return 255; };
  const high = share(0.97), low = Math.min(high - 24, share(0.01));
  const dark = Float32Array.from(g.d, (v) => Math.min(1, Math.max(0, (high - v) / (high - low))));
  // From the rim inwards as long as nothing changes quickly: that is the wall behind, and nobody draws it.
  const calm = soften(dark, w, h, 1), wall = new Float32Array(w * h), seen = new Uint8Array(w * h), next: number[] = [];
  const add = (i: number) => { if (!seen[i] && calm[i]! < 0.7) { seen[i] = 1; next.push(i); } };
  for (let x = 0; x < w; x++) add(x);
  for (let y = 0; y < h * 0.6; y++) { add(y * w); add(y * w + w - 1); }
  while (next.length) {
    const i = next.pop()!, x = i % w;
    wall[i] = 1;
    for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (n >= 0 && n < wall.length && Math.abs(calm[n]! - calm[i]!) < 0.0055) add(n);
  }
  const off = soften(wall, w, h, 3);
  return dark.map((v, i) => v * (1 - off[i]!));
}

/** The way the shapes run at each point: along the edges, not across them. */
function flow(tone: Float32Array, w: number, h: number): Float32Array {
  const xx = new Float32Array(w * h), xy = new Float32Array(w * h), yy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, gx = tone[i + 1]! - tone[i - 1]!, gy = tone[i + w]! - tone[i - w]!;
    xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy;
  }
  const [a, b, c] = [xx, xy, yy].map((t) => soften(t, w, h, 3)) as [Float32Array, Float32Array, Float32Array];
  // Where nothing runs anywhere: down to the left, as a right hand hatches.
  return a.map((v, i) => { const e = 0.00002; return 0.5 * Math.atan2(2 * (b[i]! + e), v - c[i]!) + Math.PI / 2; });
}

/** The same line with as few corners as it needs. */
export function simpler(line: Stroke, off: number): Stroke {
  const last = line.length / 2 - 1;
  if (last < 2) return line;
  const keep = new Uint8Array(last + 1);
  keep[0] = keep[last] = 1;
  for (const work: Array<[number, number]> = [[0, last]]; work.length;) {
    const [a, b] = work.pop()!, ax = line[a * 2]!, ay = line[a * 2 + 1]!, bx = line[b * 2]! - ax, by = line[b * 2 + 1]! - ay, long = Math.hypot(bx, by);
    let far = off, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = line[i * 2]! - ax, py = line[i * 2 + 1]! - ay, d = long ? Math.abs(px * by - py * bx) / long : Math.hypot(px, py);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; work.push([a, at], [at, b]); }
  }
  return line.filter((_, i) => keep[i >> 1]);
}

/** The strokes for a canvas of `w` by `h` points: the darkest places first, so the drawing can be recognized early. */
export function sketch(picture: Grey, w: number, h: number): Stroke[] {
  const pw = picture.w, ph = picture.h, raw = darkness(picture);
  // A drawing lives from its details: what is darker than its surroundings gets darker still.
  const near = soften(raw, pw, ph, 1), wide = soften(raw, pw, ph, 6);
  const tone = raw.map((v, i) => Math.min(1, Math.max(0, v + (near[i]! - wide[i]!) * 1.2)) ** 1.15 * DARKEST);
  const way = flow(soften(raw, pw, ph, 1), pw, ph);
  const left = tone.slice(); // how much pencil is still missing
  const take = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy, far = Math.max(Math.abs(dx), Math.abs(dy));
      if (nx >= 0 && ny >= 0 && nx < pw && ny < ph) left[ny * pw + nx]! -= far === 0 ? 0.2 : far === 1 ? 0.06 : 0.02;
    }
  };
  const missing = (x: number, y: number) => {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < pw && ny < ph) { sum += left[ny * pw + nx]!; n++; } }
    return sum / n;
  };
  const kx = (w - 1) / (pw - 1), ky = (h - 1) / (ph - 1), out: Stroke[] = [];
  let seed = 1;
  const chance = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const order = Uint32Array.from({ length: pw * ph }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(chance() * (i + 1)), v = order[i]!; order[i] = order[j]!; order[j] = v; }
  for (const from of [0.55, 0.4, 0.28, 0.19, 0.12, 0.07]) {
    for (const i of order) {
      if (tone[i]! < from || out.length >= MAX_STROKES) continue;
      const x0 = i % pw, y0 = Math.floor(i / pw);
      if (missing(x0, y0) < from) continue;
      const half = (dir: number): number[] => {
        const line: number[] = [];
        let x = x0, y = y0, a = way[i]! + (dir < 0 ? Math.PI : 0);
        for (let n = 0; n < LONGEST / 2; n++) {
          let b = way[Math.round(y) * pw + Math.round(x)]!;
          if (Math.cos(b - a) < 0) b += Math.PI;
          if (Math.cos(b - a) < 0.5) break; // a sharp corner is two strokes
          a = b;
          x += Math.cos(a); y += Math.sin(a);
          const px = Math.round(x) + 0, py = Math.round(y) + 0; // no minus zero
          if (px < 0 || py < 0 || px >= pw || py >= ph || missing(px, py) < from * 0.55) break;
          line.push(px, py);
        }
        return line;
      };
      const back = half(-1), ahead = half(1), line: number[] = [];
      for (let k = back.length - 2; k >= 0; k -= 2) line.push(back[k]!, back[k + 1]!);
      line.push(x0, y0, ...ahead);
      if (line.length / 2 < SHORTEST) continue;
      for (let k = 0; k < line.length; k += 2) take(line[k]!, line[k + 1]!);
      out.push(simpler(line.map((v, k) => Math.round(v * (k % 2 ? ky : kx))), 0.7));
    }
  }
  return out;
}

/** Where strokes should have left something, on a grid over the canvas: 1 yes, 0 no. */
export function inked(strokes: readonly Stroke[], w: number, h: number, cols: number, rows: number): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const mark = (x: number, y: number) => { out[Math.min(rows - 1, Math.max(0, Math.floor((y / h) * rows))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x / w) * cols)))] = 1; };
  for (const s of strokes) for (let i = 0; i + 3 < s.length || i === 0; i += 2) {
    const x = s[i]!, y = s[i + 1]!, tx = s[i + 2] ?? x, ty = s[i + 3] ?? y, n = Math.max(1, Math.ceil(Math.max(Math.abs(tx - x), Math.abs(ty - y))));
    for (let k = 0; k <= n; k++) mark(x + ((tx - x) * k) / n, y + ((ty - y) * k) / n);
  }
  return out;
}

/** The share of the strokes that can be seen on the canvas, 0 to 1: what changed there, against where they went. */
export function arrived(before: Grey, after: Grey, wanted: Uint8Array): number {
  let should = 0, did = 0;
  for (let i = 0; i < wanted.length; i++) if (wanted[i]) { should++; if (Math.abs(before.d[i]! - after.d[i]!) >= 6) did++; }
  return should ? did / should : 0;
}

/** Whether anything but the strokes changed: a page, a box or a button that came there. Spots right beside a stroke do not count. */
export function disturbed(before: Grey, after: Grey, drawn: Uint8Array): boolean {
  const { w, h } = before;
  let free = 0, other = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let near = false;
    for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1) && !near; b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) if (drawn[b * w + a]) { near = true; break; }
    if (near) continue;
    free++;
    if (Math.abs(before.d[y * w + x]! - after.d[y * w + x]!) >= 6) other++;
  }
  return other > Math.max(12, free * 0.005);
}

/** How thick the lines came out, in points: what got dark there against lines of one point. For the first few strokes, before they lie on each other. */
export function thickness(before: Grey, after: Grey, strokes: readonly Stroke[], w: number, h: number): number {
  const fine = inked(strokes, w, h, w, h).reduce((n, v) => n + v, 0), cell = (w / before.w) * (h / before.h);
  let dark = 0;
  for (let i = 0; i < before.d.length; i++) dark += Math.max(0, before.d[i]! - after.d[i]!) / Math.max(1, before.d[i]!);
  return fine ? (dark * cell) / fine : 0;
}
