// What is printed beside the boxes of a form (ADR-0452). Many forms call their fields "f1_07": only the words on the paper next to a box say
// what belongs in it. They come from pdftotext (poppler); where that is missing the fields are listed without them.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONVERT_LIMITS, inTurn, runOnFile } from "../shared/convert.ts";

export interface Box { page: number; /** From the page's top left, in points. */ x0: number; y0: number; x1: number; y1: number; tick: boolean }
interface Printed extends Box { text: string }
const DOTS = /^[._\s…]+$/;
const PAGES = 40, MOST_WORDS = 60_000;

const plain = (s: string) => s.replace(/&(?:#(\d+)|lt|gt|quot|apos|amp);/g, (all, code?: string) => (code ? String.fromCodePoint(Math.min(0x10ffff, Number(code))) : ({ "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" })[all]!));

export function wordsOf(html: string): Printed[] {
  const out: Printed[] = [];
  let page = 0;
  for (const m of html.matchAll(/<page\b|<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">([^<]*)<\/word>/g)) {
    if (m[1] === undefined) { page++; continue; }
    if (out.length >= MOST_WORDS) break;
    out.push({ page, x0: +m[1], y0: +m[2]!, x1: +m[3]!, y1: +m[4]!, text: plain(m[5]!), tick: false });
  }
  return out;
}

/** The words that belong to a box: behind a tick box; for a line to write on those in front of it, or else those right above it. */
export function besides(box: Box, words: readonly Printed[], boxes: readonly Box[]): string {
  const here = words.filter((w) => w.page === box.page), middle = (box.y0 + box.y1) / 2;
  const row = here.filter((w) => w.y0 < Math.max(box.y1, middle + 5) && w.y1 > Math.min(box.y0, middle - 5) && Math.abs((w.y0 + w.y1) / 2 - middle) < Math.max(7, (box.y1 - box.y0) / 2));
  const others = boxes.filter((b) => b !== box && b.page === box.page && b.y0 < middle && b.y1 > middle);
  const joined = (list: readonly Printed[]) => list.map((w) => w.text).filter((t) => !DOTS.test(t)).join(" ").replace(/\s+/g, " ").trim();
  /** Words that follow each other without a wide gap, starting at the box. Dots that lead to a line are no gap. */
  const run = (list: readonly Printed[], from: number, way: 1 | -1, gap: number) => {
    const out: Printed[] = [];
    let at = from;
    for (const w of list) {
      const far = way > 0 ? w.x0 - at : at - w.x1;
      if (far > (out.length ? 16 : gap)) break;
      if (far < -4) continue;
      if (way > 0) out.push(w); else out.unshift(w);
      at = way > 0 ? w.x1 : w.x0;
    }
    return joined(out);
  };
  const right = () => { const end = Math.min(Infinity, ...others.filter((b) => b.x0 >= box.x1 - 1).map((b) => b.x0)); return run(row.filter((w) => w.x0 >= box.x1 - 3 && w.x0 < end).sort((a, b) => a.x0 - b.x0), box.x1, 1, 25); };
  const left = () => { const end = Math.max(-Infinity, ...others.filter((b) => b.x1 <= box.x0 + 1).map((b) => b.x1)); return run(row.filter((w) => w.x1 <= box.x0 + 3 && w.x1 > end).sort((a, b) => b.x1 - a.x1), box.x0, -1, 60); };
  /** The line right above, from where the box begins. */
  const above = () => {
    const over = here.filter((w) => w.y1 <= box.y0 + 5 && w.y1 > box.y0 - 20 && w.x0 >= box.x0 - 12 && w.x0 < Math.max(box.x1, box.x0 + 90)), low = Math.max(...over.map((w) => w.y1));
    return joined(over.filter((w) => w.y1 > low - 4).sort((a, b) => a.x0 - b.x0));
  };
  const inside = () => joined(row.filter((w) => w.x0 < box.x1 && w.x1 > box.x0));
  const says = (t: string) => /[\p{L}\p{N}]/u.test(t), end = (t: string) => (t.length > 90 ? `…${t.slice(-90)}` : t);
  if (box.tick) return ([right(), left(), above()].find(says) ?? "").slice(0, 140);
  const both = [above().slice(0, 90), end(left())].filter(says); // "3(a) $" names a line, the words above it say more, or the other way round
  return (both.length ? both : [inside(), right()].filter(says).slice(0, 1)).join(" / ").slice(0, 190);
}

export const printedWords = (bytes: Buffer, run: typeof spawn = spawn): Promise<Printed[] | undefined> => inTurn(async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-form-"));
  try {
    const src = join(dir, "in.pdf"), dst = join(dir, "out.html");
    writeFileSync(src, bytes, { mode: 0o600 });
    return await runOnFile("pdftotext", ["-bbox", "-q", "-l", String(PAGES), src, dst], CONVERT_LIMITS.pdf, run) === 0 ? wordsOf(readFileSync(dst).subarray(0, 8 * 1024 * 1024).toString("utf8")) : undefined;
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
});
