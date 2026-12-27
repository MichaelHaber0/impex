// A PDF written directly (E-1614): no Chrome and no dependency, so the server and the public line can make one too. US Letter,
// headings, styles, lists, tables, links that can be tapped, page numbers. It uses the fonts every reader brings along
// (Helvetica, Courier), so nothing is embedded; they hold the letters of Western European languages only: `pdfHolds` tells.
import { runs, type Block } from "./docs.ts";

/** Regular, bold, italic, code. */
export type PdfFont = "F1" | "F2" | "F3" | "F4";
const NAMES: Record<PdfFont, string> = { F1: "Helvetica", F2: "Helvetica-Bold", F3: "Helvetica-Oblique", F4: "Courier" };

// Adobe's metrics of the letters 32 to 255 (Windows-1252), in thousandths of the font size.
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,278,222,556,333,1000,556,556,333,1000,667,333,1000,278,611,278,278,222,222,333,333,350,556,1000,333,1000,500,333,944,278,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,278,278,556,500,1000,556,556,333,1000,667,333,1000,278,611,278,278,278,278,500,500,350,556,1000,333,1000,556,333,944,278,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

const HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"; // 128 to 159
/** Signs these fonts lack, in letters that mean the same. */
const SIGNS: Record<string, string> = { "‐": "-", "‑": "-", "−": "-", "→": "->", "←": "<-", "⇒": "=>", "≥": ">=", "≤": "<=", "≈": "~", "≠": "!=", "☐": "[ ]", "☑": "[x]", "′": "'", "″": '"' };
const LETTER = /[\p{L}\p{N}]/u;
/** A table cell that is only a tick or a cross says yes or no; next to words the sign adds nothing and is left out. */
const TICK = /^\s*(?:([✓✔✅])|[✗✘❌])\ufe0f?\s*$/u;

/** One byte for each letter; a letter the fonts lack is a "?", an emoji is left out. */
export function encode(text: string): string {
  let out = "";
  for (const c of text.normalize("NFC")) {
    const n = c.codePointAt(0)!, high = HIGH.indexOf(c);
    if ((n >= 32 && n < 127) || (n > 160 && n < 256)) out += c;
    else if (high >= 0) out += String.fromCharCode(128 + high);
    else if (/\s/.test(c)) out += " ";
    else out += SIGNS[c] ?? (LETTER.test(c) ? "?" : "");
  }
  return out;
}

/** Can a PDF from here show every letter of this text? */
export const pdfHolds = (text: string): boolean => [...text.normalize("NFC")].every((c) => !LETTER.test(c) || c.codePointAt(0)! < 256 || HIGH.includes(c));

/** How wide an encoded text is, in points. */
export const textWidth = (s: string, font: PdfFont, size: number): number => {
  const w = font === "F2" ? BOLD : REGULAR;
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += font === "F4" ? 600 : w[s.charCodeAt(i) - 32] ?? 556;
  return (sum * size) / 1000;
};

const LEFT = 72, WIDTH = 468, TOP = 720, BOTTOM = 72, LEAD = 1.35;
interface Placed { text: string; font: PdfFont; x: number; link?: string }

/** A text with its inline styles, set into lines of this width. A word longer than a line (an address) is broken. */
function wrap(text: string, size: number, width: number, bold = false): Placed[][] {
  const pieces: { text: string; font: PdfFont; space: boolean; line: boolean; link?: string }[] = [];
  let space = false, line = false; // before the next word: a space, a new line
  const tick = TICK.exec(text);
  for (const r of runs(tick ? (tick[1] ? "Yes" : "No") : text)) {
    const font: PdfFont = r.code ? "F4" : bold || r.bold ? "F2" : r.italic ? "F3" : "F1";
    for (const word of r.text.split(/(\s+)/)) {
      if (!word.trim()) { space ||= word !== ""; line ||= word.includes("\n"); continue; }
      const shown = encode(word), link = r.link ?? /^\(?(https?:\/\/.+?)[.,;:]*$/.exec(word)?.[1];
      if (shown) { pieces.push({ text: shown, font, space, line, ...(link ? { link } : {}) }); space = line = false; }
    }
  }
  const lines: Placed[][] = [[]];
  let x = 0;
  const put = (p: (typeof pieces)[number], part: string) => { lines.at(-1)!.push({ text: part, font: p.font, x, ...(p.link ? { link: p.link } : {}) }); x += textWidth(part, p.font, size); };
  const next = () => { lines.push([]); x = 0; };
  const fits = (w: number) => w <= width + 0.01; // a column is made as wide as its longest text, and a sum differs in its last digit by what is added first
  for (let i = 0; i < pieces.length;) {
    let j = i + 1;
    while (j < pieces.length && !pieces[j]!.space) j++; // "**bold**," is one word in two styles
    const word = pieces.slice(i, j), gap = x > 0 && word[0]!.space ? size * 0.278 : 0;
    i = j;
    if (word[0]!.line || (x > 0 && !fits(x + gap + word.reduce((n, p) => n + textWidth(p.text, p.font, size), 0)))) next(); else x += gap;
    for (const p of word) {
      let rest = p.text;
      while (rest.length > 1) {
        let n = 0; // the letters that still fit, counted from the left: the time grows with the word's length, not with its cube (E-1785)
        for (let w = x; n < rest.length && fits(w += textWidth(rest[n]!, p.font, size)); n++);
        if (n === rest.length) break;
        n = Math.max(1, n);
        put(p, rest.slice(0, n));
        rest = rest.slice(n);
        next();
      }
      put(p, rest);
    }
  }
  return lines;
}

const string = (s: string) => `(${s.replace(/[\\()]/g, "\\$&")})`;
const n2 = (n: number) => String(Math.round(n * 100) / 100);

export function toPdf(blocks: readonly Block[], title: string): Buffer {
  const pages: { ops: string[]; links: string[] }[] = [];
  let y = 0;
  const page = () => { pages.push({ ops: [], links: [] }); y = TOP; };
  const room = (h: number) => { if (y - h < BOTTOM) page(); };
  const draw = (line: Placed[], left: number, size: number, base = y) => {
    const { ops, links } = pages.at(-1)!;
    for (const p of line) {
      const x = LEFT + left + p.x, url = p.link && URL.parse(p.link)?.href;
      ops.push(`${url ? "0.11 0.31 0.85" : "0 0 0"} rg BT /${p.font} ${size} Tf ${n2(x)} ${n2(base)} Td ${string(p.text)} Tj ET`);
      if (url) links.push(`<< /Type /Annot /Subtype /Link /Rect [${[x, base - 2, x + textWidth(p.text, p.font, size), base + size].map(n2).join(" ")}] /Border [0 0 0] /A << /S /URI /URI ${string(url)} >> >>`);
    }
  };
  const text = (t: string, o: { size?: number; bold?: boolean; before?: number; left?: number; mark?: string; keep?: number } = {}) => {
    const size = o.size ?? 11, h = size * LEAD, left = o.left ?? 0;
    if (y < TOP) y -= o.before ?? 0;
    const lines = wrap(t, size, WIDTH - left, o.bold);
    room(o.keep === undefined ? h : Math.min(TOP - BOTTOM, lines.length * h + o.keep));
    lines.forEach((line, i) => {
      room(h);
      y -= h;
      if (!i && o.mark) draw([{ text: encode(o.mark), font: "F1", x: 0 }], left - 18, size);
      draw(line, left, size);
    });
  };
  const rule = (gray: number) => pages.at(-1)!.ops.push(`${gray} G 0.75 w ${LEFT} ${n2(y)} m ${LEFT + WIDTH} ${n2(y)} l S`);
  const pad = 5, sum = (w: readonly number[]) => w.reduce((a, b) => a + b, 0);
  /** How wide each column of a table is, and the size of its text. A word is cut only where even small letters leave no room for it. */
  const columns = (rows: string[][]): { size: number; width: number[] } => {
    const needs = Array.from({ length: Math.max(1, ...rows.map((r) => r.length)) }, (_, c) => {
      let line = 12, word = 0; // the longest of each, in letters of 10 points
      rows.forEach((r, i) => {
        for (const l of wrap(r[c] ?? "", 10, Infinity, i === 0)) {
          let from = 0, to = 0;
          for (const p of l) { if (p.x > to + 0.01) from = p.x; to = p.x + textWidth(p.text, p.font, 10); word = Math.max(word, to - from); }
          line = Math.max(line, to);
        }
      });
      return { line, word: Math.min(word, 110) }; // a web address may be cut
    });
    const least = (size: number) => needs.map((n) => (n.word * size) / 10 + 2 * pad), size = [10, 9, 8].find((s) => sum(least(s)) <= WIDTH) ?? 8;
    const most = needs.map((n) => (n.line * size) / 10 + 2 * pad), fair = WIDTH / needs.length, small = least(size);
    if (sum(most) <= WIDTH) return { size, width: most };
    // Narrow columns get what they need, as long as there is room; the others share the rest by how much stands in them.
    const eased = most.map((m, c) => (m <= fair ? m : small[c]!)), low = sum(eased) <= WIDTH ? eased : small;
    let none = 0, all = 1;
    for (let i = 0; i < 40; i++) { const share = (none + all) / 2; if (sum(most.map((m, c) => Math.max(low[c]!, m * share))) > WIDTH) all = share; else none = share; }
    const width = most.map((m, c) => Math.max(low[c]!, m * none)), over = Math.max(1, sum(width) / WIDTH);
    return { size, width: width.map((w) => w / over) };
  };
  const lay = (rows: string[][]) => {
    const { size, width } = columns(rows), high = size * LEAD;
    const laid = rows.map((r, i) => { const cells = width.map((w, c) => wrap(r[c] ?? "", size, Math.max(8, w - 2 * pad), i === 0)); const lines = Math.max(...cells.map((c) => c.length)); return { cells, lines, tall: lines * high + 6 }; });
    const [head, first] = laid, both = (head?.tall ?? 0) + (first?.tall ?? 0);
    return { size, high, left: width.map((_, c) => sum(width.slice(0, c)) + pad), wide: sum(width), rows: laid, start: both < TOP - BOTTOM ? both : head?.tall ?? 0 }; // the header is not left alone at the end of a page
  };
  const table = ({ size, high, ...t }: ReturnType<typeof lay>) => {
    if (y < TOP) y -= 6;
    t.rows.forEach(({ cells, lines, tall }, i) => {
      if (tall < TOP - BOTTOM) {
        room(i ? tall : t.start);
        if (!i) pages.at(-1)!.ops.push(`0.94 g ${LEFT} ${n2(y - tall)} ${n2(t.wide)} ${n2(tall)} re f`);
      }
      for (let k = 0; k < lines; k++) { room(high); y -= high; cells.forEach((c, n) => { if (c[k]) draw(c[k]!, t.left[n]!, size); }); }
      y -= 6;
      rule(0.85);
    });
  };

  page();
  const tables = new Map(blocks.flatMap((b): [Block, ReturnType<typeof lay>][] => (b.kind === "table" ? [[b, lay(b.rows)]] : [])));
  for (const [i, b] of blocks.entries()) {
    if (b.kind === "heading") text(b.text, { size: b.level === 1 ? 20 : b.level === 2 ? 14 : 12, bold: true, before: b.level === 1 ? 16 : 12, keep: Math.max(32, 6 + (tables.get(blocks[i + 1]!)?.start ?? 0)) });
    else if (b.kind === "para") text(b.text, { before: 7 });
    else if (b.kind === "list") b.items.forEach((it, i) => text(it, { left: 20, before: i ? 2 : 6, mark: b.ordered ? `${(b.start ?? 1) + i}.` : "•" }));
    else if (b.kind === "table") table(tables.get(b)!);
    else { room(16); y -= 12; rule(0.8); }
  }
  if (pages.length > 1) pages.forEach((p, i) => { const s = `${i + 1} / ${pages.length}`; p.ops.push(`0.45 g BT /F1 9 Tf ${n2(LEFT + (WIDTH - textWidth(s, "F1", 9)) / 2)} 44 Td ${string(s)} Tj ET`); });

  const objs: string[] = [];
  const add = (s: string) => objs.push(s);
  add(""); add(""); // the catalog and the list of pages, written once the pages are known
  const fonts = (Object.keys(NAMES) as PdfFont[]).map((f) => `/${f} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${NAMES[f]} /Encoding /WinAnsiEncoding >>`)} 0 R`).join(" ");
  const kids = pages.map((p) => {
    const content = p.ops.join("\n"), stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`), links = p.links.map((l) => `${add(l)} 0 R`);
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${fonts} >> >> /Contents ${stream} 0 R${links.length ? ` /Annots [${links.join(" ")}]` : ""} >>`);
  });
  const info = add(`<< /Title <${Buffer.from(`\ufeff${title}`, "utf16le").swap16().toString("hex")}> /Producer (IMPEX) >>`);
  objs[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; // every character is one byte, so lengths and places are counted in characters
  const at = objs.map((o, i) => { const here = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return here; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
