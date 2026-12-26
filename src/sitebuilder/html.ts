// A small, forgiving HTML reader for the static checks (ADR-0246): enough of the language to find tags, attributes,
// text and line numbers in the pages IMPEX writes and in pages other tools wrote. No dependency; never executes anything.
export interface El { tag: string; attrs: Record<string, string>; children: Array<El | string>; parent: El | null; line: number }

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea", "title"]);
/** Deeper than this a browser puts an element beside the last one, not in it; everything that walks a page may count on it (E-2053). */
const DEEPEST = 512;
// An opening tag that ends another still open: <li> after <li>, and so on.
export const CLOSES: Record<string, string[]> = { li: ["li"], p: ["p"], option: ["option"], tr: ["tr", "td", "th"], td: ["td", "th"], th: ["td", "th"], dt: ["dt", "dd"], dd: ["dt", "dd"], thead: ["tbody"], tbody: ["thead", "tbody"] };

const ENT: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”",
  rarr: "→", larr: "←", uarr: "↑", darr: "↓", bull: "•", middot: "·", times: "×", divide: "÷", minus: "−", plusmn: "±", deg: "°", euro: "€", pound: "£", yen: "¥", cent: "¢", reg: "®", trade: "™",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", sbquo: "‚", bdquo: "„", frac12: "½", frac14: "¼", frac34: "¾", sup2: "²", sup3: "³", iexcl: "¡", iquest: "¿", check: "✓", star: "☆", starf: "★", hearts: "♥",
  szlig: "ß", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", oelig: "œ", OElig: "Œ", ensp: " ", emsp: " ", thinsp: " ", shy: "",
};
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327", ring: "\u030a" };
/** "eacute" and "Uuml": a letter and its accent. */
function accented(name: string): string | undefined {
  const m = /^([a-z])(acute|grave|circ|uml|tilde|cedil|ring)$/i.exec(name), letter = m && (m[1]! + ACCENTS[m[2]!.toLowerCase()]!).normalize("NFC");
  return letter && [...letter].length === 1 ? letter : undefined;
}
export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return (Object.hasOwn(ENT, e) ? ENT[e] : undefined) ?? accented(e) ?? (Object.hasOwn(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : undefined) ?? m;
  });
}

export interface Doc { root: El; all: El[]; hasDoctype: boolean }

export function parseHtml(src: string): Doc {
  const root: El = { tag: "#root", attrs: {}, children: [], parent: null, line: 1 };
  const all: El[] = [];
  const depth = new Map<El, number>([[root, 0]]);
  let cur = root;
  let i = 0, line = 1, last = 0;
  const lineAt = (to: number) => { for (; last < to; last++) if (src.charCodeAt(last) === 10) line++; return line; };
  const hasDoctype = /^\s*<!doctype html/i.test(src);
  const text = (s: string) => { if (s) cur.children.push(decode(s)); };
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { text(src.slice(i)); break; }
    if (lt > i) text(src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) { const e = src.indexOf("-->", i + 4); i = e < 0 ? src.length : e + 3; continue; }
    if (src[i + 1] === "!" || src[i + 1] === "?") { const e = src.indexOf(">", i); i = e < 0 ? src.length : e + 1; continue; }
    if (src[i + 1] === "/") {
      const m = /^<\/([a-zA-Z][\w:-]*)\s*>/.exec(src.slice(i, i + 80));
      if (!m) { i++; continue; }
      const tag = m[1]!.toLowerCase();
      for (let p: El | null = cur; p; p = p.parent) if (p.tag === tag) { cur = p.parent ?? root; break; }
      i += m[0].length; continue;
    }
    const open = /^<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/.exec(src.slice(i, i + 8000));
    if (!open) { text("<"); i++; continue; }
    const tag = open[1]!.toLowerCase();
    const attrs: Record<string, string> = {};
    const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let a: RegExpExecArray | null;
    while ((a = re.exec(open[2]!))) { const k = a[1]!.toLowerCase(); if (!(k in attrs)) attrs[k] = decode(a[2] ?? a[3] ?? a[4] ?? ""); }
    const closers = CLOSES[tag];
    if (closers && closers.includes(cur.tag)) cur = cur.parent ?? root;
    const el: El = { tag, attrs, children: [], parent: cur, line: lineAt(i) };
    cur.children.push(el); all.push(el);
    i += open[0].length;
    if (VOID.has(tag) || /\/\s*$/.test(open[2]!) && !RAW.has(tag)) continue;
    if (RAW.has(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, "i").exec(src.slice(i));
      const body = end ? src.slice(i, i + end.index) : src.slice(i);
      if (body) el.children.push(tag === "title" || tag === "textarea" ? decode(body) : body); // as a browser reads the two: only their entities
      i += end ? end.index + end[0].length : body.length;
      continue;
    }
    const at = depth.get(cur)! + 1;
    if (at < DEEPEST) { depth.set(el, at); cur = el; }
  }
  return { root, all, hasDoctype };
}

export const byTag = (d: Doc, ...tags: string[]): El[] => d.all.filter((e) => tags.includes(e.tag));

/** The visible text of an element: scripts, styles and hidden things left out. */
/** `dropSample`: leave out elements the builder marked data-impex-sample (declared example contact details, E-899). */
export function textOf(el: El, skip = new Set(["script", "style", "noscript", "template", "title", "head"]), dropSample = false): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") out += c;
    else if (!skip.has(c.tag) && c.attrs.hidden === undefined && c.attrs["aria-hidden"] !== "true") { if (!(dropSample && c.attrs["data-impex-sample"] !== undefined)) out += " " + textOf(c, skip, dropSample) + " "; }
  }
  return out.replace(/\s+/g, " ").trim();
}

export const INLINE = new Set("a abbr b bdi bdo big cite code data del dfn em font i ins kbd mark nobr q s samp small span strike strong sub sup time tt u var wbr".split(" "));
/** The visible text with a line for each block: a sentence stays whole, whatever is bold in it. Parts shown as samples are left out. */
export function linesOf(el: El, without?: ReadonlySet<string>): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") out += c.replace(/\s+/g, " ");
    else if (!/^(?:script|style|noscript|template|title|head)$/.test(c.tag) && c.attrs.hidden === undefined && c.attrs["aria-hidden"] !== "true" && c.attrs["data-impex-sample"] === undefined) out += without?.has(c.tag) ? "\n" : INLINE.has(c.tag) ? linesOf(c, without) : `\n${linesOf(c, without)}\n`;
  }
  return out;
}

export function closest(el: El, tag: string): El | null {
  for (let p: El | null = el.parent; p; p = p.parent) if (p.tag === tag) return p;
  return null;
}

/** A short description of where an element is, for a finding: the tag, its id or class, and the line. */
export function describe(el: El): string {
  const id = el.attrs.id ? `#${el.attrs.id}` : "";
  const cls = !id && el.attrs.class ? `.${el.attrs.class.split(/\s+/)[0]}` : "";
  return `<${el.tag}${id}${cls}> line ${el.line}`;
}
