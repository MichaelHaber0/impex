// A QR code of a short address (ISO/IEC 18004): bytes, error correction M, versions 1 to 10 (up to 213 characters). Nothing else needs one
// in the desktop window, so it is these lines and not a package.
"use strict";
// For M: [codewords for correction in each block, [blocks, data codewords in each], ...]
const M = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function correction(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= times(g, EXP[i]); }); gen = next; }
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) gen.forEach((g, j) => { rest[i + j] ^= times(g, f); }); }
  return rest.slice(data.length);
}
/** The remainder of `v` shifted by the length of `poly`, joined to it. */
function withCheck(v, poly, bits) { let r = v << bits; for (let i = 31 - Math.clz32(r); i >= bits; i = r ? 31 - Math.clz32(r) : -1) r ^= poly << (i - bits); return (v << bits) | r; }

/** Rows of booleans, true for dark, without the empty border. */
function qr(text) {
  const bytes = [...Buffer.from(text, "utf8")];
  const v = M.findIndex((m, i) => m && m.slice(1).reduce((s, [n, d]) => s + n * d, 0) * 8 >= 4 + (i < 10 ? 8 : 16) + bytes.length * 8);
  if (v < 1) throw new Error("too long for a QR code here");
  const [ec, ...groups] = M[v], room = groups.reduce((s, [n, d]) => s + n * d, 0);
  const bits = [];
  const add = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  add(4, 4); add(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) add(b, 8);
  add(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
  const blocks = [];
  let at = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) { const part = data.slice(at, at += d); blocks.push({ part, check: correction(part, ec) }); }
  const all = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.part.length)); i++) for (const b of blocks) if (i < b.part.length) all.push(b.part[i]);
  for (let i = 0; i < ec; i++) for (const b of blocks) all.push(b.check[i]);

  const size = 17 + 4 * v, m = Array.from({ length: size }, () => new Array(size).fill(undefined)); // undefined: free for data
  const set = (r, c, on) => { if (r >= 0 && c >= 0 && r < size && c < size) m[r][c] = Boolean(on); };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
    const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
    set(r0 + r, c0 + c, ring === 3 || ring <= 1);
  }
  for (let i = 8; i < size - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  for (const r0 of ALIGN[v]) for (const c0 of ALIGN[v]) {
    if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  const format = (to, mask) => {
    const f = withCheck(mask, 0x537, 10) ^ 0x5412; // M is 00
    for (let i = 0; i < 15; i++) {
      const on = Boolean((f >> i) & 1);
      if (i < 6) to[i][8] = on; else if (i < 8) to[i + 1][8] = on; else to[size - 15 + i][8] = on;
      if (i < 8) to[8][size - 1 - i] = on; else if (i < 9) to[8][7] = on; else to[8][14 - i] = on;
    }
    to[size - 8][8] = true;
  };
  format(m, 0); // holds the places
  if (v >= 7) { const f = withCheck(v, 0x1f25, 12); for (let i = 0; i < 18; i++) { const on = Boolean((f >> i) & 1), a = Math.floor(i / 3), b = size - 11 + (i % 3); m[a][b] = on; m[b][a] = on; } }

  const free = [];
  for (let c = size - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c--;
    for (let i = 0; i < size; i++) { const r = up ? size - 1 - i : i; for (const x of [c, c - 1]) if (m[r][x] === undefined) free.push([r, x]); }
  }
  const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];
  let best;
  MASKS.forEach((mask, n) => {
    const t = m.map((row) => [...row]);
    free.forEach(([r, c], i) => { t[r][c] = Boolean(((all[i >> 3] ?? 0) >> (7 - (i & 7))) & 1) !== (mask(r, c) === 0); });
    format(t, n);
    const p = penalty(t);
    if (!best || p < best.p) best = { p, t };
  });
  return best.t;
}
function penalty(t) {
  const n = t.length;
  let p = 0, dark = 0;
  for (const line of [...t, ...t.map((_, c) => t.map((row) => row[c]))]) {
    for (let i = 0, run = 1; i < n; i++, run++) if (i + 1 === n || line[i + 1] !== line[i]) { if (run >= 5) p += run - 2; run = 0; }
    const s = line.map((x) => (x ? 1 : 0)).join("");
    for (let i = 0; i + 11 <= n; i++) if (s.startsWith("10111010000", i) || s.startsWith("00001011101", i)) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { if (t[r][c]) dark++; if (r + 1 < n && c + 1 < n && t[r][c] === t[r][c + 1] && t[r][c] === t[r + 1][c] && t[r][c] === t[r + 1][c + 1]) p += 3; }
  return p + 10 * Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5);
}

module.exports = { qr };
