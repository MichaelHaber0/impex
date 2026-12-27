// Drawings a model wrote (ADR-0400, E-1857), before a converter turns them into a picture here. Only shapes, text, colours and
// effects may stand in one: nothing that names a file, an address or another document. Small slips of a free model (a tag that was not
// closed, a value without quotes, the spelling of React) are put right; what cannot be read is refused with the place, so that it can
// be written again. Every piece is read once from left to right, so a long broken drawing costs no time.
import { svgPng } from "./convert.ts";

/** The drawing is well written but uses what no picture here may hold: a browser may still show it. */
export class Unsuited extends Error {}

/** Elements that hold nothing to see: one that was not closed ends where it stands. */
const ALONE = new Set("path rect circle ellipse line polyline polygon stop use feGaussianBlur feOffset feMergeNode feColorMatrix feFlood feComposite feBlend feDropShadow feTurbulence feDisplacementMap feMorphology feFuncA feFuncR feFuncG feFuncB feDistantLight fePointLight feSpotLight animate animateTransform animateMotion set".split(" "));
const AROUND = new Set("svg g defs text tspan textPath linearGradient radialGradient clipPath mask pattern symbol marker title desc style filter feMerge feComponentTransfer feSpecularLighting feDiffuseLighting".split(" "));
const SEEN = /<(?:path|rect|circle|ellipse|line|polyline|polygon|text|use)\b/;
/** React writes strokeWidth; SVG's own names with a capital (viewBox, textLength) stay. */
const REACT = /^(?:(?:stroke|fill|font|letter|word|dominant|alignment|stop|flood)[A-Z]|textAnchor$|textDecoration$)/;
const plain = (s: string) => s.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});)/g, "&amp;");
const place = (text: string, at: number) => `"${text.slice(at, at + 60).replace(/\s+/g, " ")}"`;

/** What a value may not point at: anything outside this drawing. */
function own(value: string): string {
  if (/@import|\bexpression\s*\(/i.test(value)) throw new Unsuited("A drawing here cannot use @import: write the style into it.");
  for (const m of value.matchAll(/url\(\s*(?:&quot;|&apos;|["'])?\s*(?!#)([^)]{0,60})/gi)) throw new Unsuited(`A drawing here cannot use "${m[1]}": only url(#name) of something in the same drawing.`);
  return value;
}

/** The drawing written right, or an error that says what to change. The outer <svg> may be left out. */
export function checkedSvg(svg: string): string {
  const text = svg.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufeff\ufffe\uffff]/g, ""), out: string[] = [], open: string[] = [];
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:[^<>"']|"[^"<]*"|'[^'<]*')*)>/y, part = /([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?|\S/g, next = /\s*<(\/?)([\w:-]+)/y;
  let at = 0;
  while (at < text.length) {
    let from = text.indexOf("<", at);
    if (from < 0) from = text.length;
    if (from > at) { if (open.length) out.push(plain(text.slice(at, from)).replace(/>/g, "&gt;")); at = from; continue; }
    const skipTo = (end: string, what: string) => { const to = text.indexOf(end, at + 2); if (to < 0) throw new Error(`The ${what} at ${place(text, at)} has no end.`); at = to + end.length; };
    if (text.startsWith("<!--", at)) { skipTo("-->", "note"); continue; }
    if (text.startsWith("<?", at)) { skipTo("?>", "first line"); continue; }
    if (text.startsWith("<!", at)) {
      const from = at;
      skipTo(">", "line");
      if (!/^<!DOCTYPE[^[]*>$/i.test(text.slice(from, at))) throw new Unsuited("A drawing here cannot use DOCTYPE with ENTITY or CDATA. Leave them out.");
      continue;
    }
    tag.lastIndex = at;
    const m = tag.exec(text);
    if (!m) throw new Error(`The drawing cannot be read at ${place(text, at)}: a tag is not finished there.`);
    const [whole, end, name, rest] = m as unknown as [string, string, string, string], alone = ALONE.has(name);
    if (!alone && !AROUND.has(name)) throw new Unsuited(`A drawing here cannot use <${name}>. Use shapes, paths, text, gradients and filters.`);
    at += whole.length;
    if (end) {
      if (alone) continue; // it was closed where it stands
      const last = open.pop();
      if (last !== name) throw new Error(`<${last ?? name}> is not closed before </${name}>.`);
      out.push(`</${name}>`);
      continue;
    }
    let attributes = "", closed = /\/\s*$/.test(rest);
    for (const p of rest.matchAll(part)) {
      const value = p[2] ?? p[3] ?? p[4]?.replace(/\/$/, "");
      if (value === undefined || !/^[A-Za-z_][\w:.-]*$/.test(p[1]!)) continue;
      const key = p[1]!.replace(/^xlink:/, "");
      if (/^(?:on|xmlns|xml:)/i.test(key)) continue;
      if (key === "href" && !/^\s*#/.test(value)) throw new Unsuited(`A drawing here cannot use "${value.slice(0, 60)}": only #name of something in the same drawing.`);
      attributes += ` ${REACT.test(key) ? key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) : key}="${plain(own(value)).replace(/"/g, "&quot;")}"`;
    }
    if (name === "style" && !closed) {
      const to = text.indexOf("</style>", at);
      if (to < 0) throw new Error("<style> is not closed.");
      out.push(`<style>${plain(own(text.slice(at, to))).replace(/</g, "&lt;")}</style>`);
      at = to + 8;
      continue;
    }
    if (alone && !closed) {
      next.lastIndex = at;
      const n = next.exec(text);
      if (n?.[1] && n[2] === name) at = next.lastIndex + (text[next.lastIndex] === ">" ? 1 : 0);
      closed = true;
    }
    out.push(`<${name}${attributes}${closed ? "/" : ""}>`);
    if (!closed) open.push(name);
    if (open.length > 200) throw new Error("The drawing is nested too deeply.");
  }
  if (open.length) throw new Error(`<${open.at(-1)}> is not closed.`);
  const all = out.join("");
  if (!SEEN.test(all)) throw new Error("There is no shape in the drawing. Write SVG elements such as <circle cx=\"50\" cy=\"50\" r=\"20\" fill=\"red\"/>.");
  return all;
}

/** One moment of a moving picture, or a whole drawing, on white and in the size it is to have. */
export const framed = (checked: string, width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif"><rect width="${width}" height="${height}" fill="#fff"/>${checked}</svg>`;

/** The drawing as large as a phone shows it: its longer side has `longest` points. */
export function pictureOf(svg: string, longest = 1024): string {
  const checked = checkedSvg(svg), root = /^<svg([^>]*)>/.exec(checked);
  const of = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(root?.[1] ?? "")?.[1];
  const box = (of("viewBox") ?? "").trim().split(/[\s,]+/).map(Number), length = (name: string) => { const v = of(name) ?? ""; return v.includes("%") ? NaN : parseFloat(v); };
  const seen = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
  const w = seen ? box[2]! : length("width") || 100, h = seen ? box[3]! : length("height") || 100, most = Math.max(w, h);
  const side = (n: number) => Math.max(64, Math.round((n / most) * longest)), width = side(w), height = side(h);
  const inside = root ? checked.slice(root[0].length, -"</svg>".length) : checked;
  return framed(`<svg width="${width}" height="${height}" viewBox="${seen ? box.join(" ") : `0 0 ${w} ${h}`}">${inside}</svg>`, width, height);
}

/** Said with an SVG file that went out alone. */
export const ONLY_SVG = "It goes as an SVG file only, no picture of it could be made here: say that it opens in a browser.";

/** The picture that goes out with an SVG file, because a chat shows no SVG. Undefined: it is made for a browser, or none can be made now. */
export async function pictureFor(svg: string, png: (svg: string) => Promise<Buffer | undefined> = svgPng): Promise<Buffer | undefined> {
  let drawn: string;
  try { drawn = pictureOf(svg); } catch (e) { if (e instanceof Unsuited) return undefined; throw e; }
  return png(drawn);
}
