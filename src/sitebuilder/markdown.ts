// The marks of a text (Markdown as models write it) and what a page makes of them, in one place: what is built in a text (render.ts)
// and what is taken off a field that is shown as it is (words.ts). A figure, a date and an address come out as they were written: a line
// that opens with "24." keeps its number, "+ 2 for oat milk" its plus, and an address its underscores (E-2053).
import { safeHref } from "./spec.ts";

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const unesc = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");

/** A sample of code: `HARBOUR10`. */
export const CODE = /`([^`\n]{1,200})`/g;
/** [label](address "a title"): blanks and one pair of brackets may stand in the address. */
const LINK = /\[([^[\]\n]{1,160})\]\(\s{0,3}((?:[^()\s]|\([^()\n]{0,100}\)|[^\S\n](?!&quot;|&#39;|["'\s)])){1,400}?)(?:[^\S\n]{1,3}(?:"[^"\n]{0,160}"|'[^'\n]{0,160}'|&quot;[^\n]{0,160}?&quot;|&#39;[^\n]{0,160}?&#39;))?\s{0,3}\)/g;
const ADDRESS = /https?:\/\/(?:[^\s<>"*~\u0001\u0002]|\*(?!\*)|~(?!~))+/g;
/** **bold** (single stars may stand in it), __bold__ (but __init__ is a name), *italic*, _italic_. */
const MARKS: ReadonlyArray<[RegExp, string]> = [
  [/(?<!\*)\*\*(?=[^\s*]|\*[^\s*])((?:[^*]|\*(?!\*)|\*(?=\*\*(?!\*))){1,600}?)(?<=\S)\*\*(?!\*)/g, "strong"],
  [/(?<![\w_])__(?![a-z]+__)([^_\s](?:[^_\n]|_(?!_)){0,300}?)(?<=\S)__(?![\w_])/g, "strong"],
  [/(?<![*\w])\*([^*\s](?:[^*\n]{0,300}?[^*\s])?)\*(?![*\w])/g, "em"],
  [/(?<![\w_])_([^_\s](?:[^_\n]{0,300}?[^_\s])?)_(?![\w_])/g, "em"],
];
const STRUCK = /~~(?=[^\s~])([^~\n]{1,300}?)(?<=\S)~~/g;

/** A link's address as it can stand on a page: "tel:+44 20 ..." and a map's "?q=12 Harbour Street" are written with blanks. */
export function address(raw: string): string | undefined {
  const h = raw.trim(), a = /^tel:/i.test(h) ? h.replace(/\s+/g, "") : h.replace(/\s+/g, "%20");
  return a && safeHref(a) ? a : undefined;
}
/** "[1](see the note below)" is no link. */
const noLink = (to: string): boolean => /\s/.test(to.trim()) && !/^(?:https?:|mailto:|tel:)|\.html\b/i.test(to.trim());

/** Parts nothing else may touch are taken out and put back at the end. */
export function aside(): { hold: (s: string) => string; back: (s: string) => string } {
  const held: string[] = [];
  const back = (s: string): string => s.replace(/\u0001(\d+)\u0002/g, (_m, i: string) => back(held[Number(i)] ?? ""));
  return { hold: (s) => `\u0001${held.push(s) - 1}\u0002`, back };
}
const bare = (s: string): string => s.replace(/[\u0001\u0002]/g, "");

/** Inline marks of already-escaped text as elements. Each is taken out whole, so no mark reaches over the border of another. */
function inline(escaped: string): string {
  const { hold, back } = aside();
  const marks = (s: string): string => {
    let t = s;
    for (const [mark, tag] of MARKS) t = t.replace(mark, (_m, inner: string) => {
      // "*all **of it***": the last star of three belongs to what was opened before.
      const over = tag === "strong" && inner.endsWith("*") && (inner.match(/\*/g)?.length ?? 0) % 2 === 1;
      return `${hold(`<${tag}>${marks(over ? inner.slice(0, -1) : inner)}</${tag}>`)}${over ? "*" : ""}`;
    });
    return t.replace(STRUCK, (_m, inner: string) => hold(`<s>${inner}</s>`));
  };
  return back(marks(bare(escaped)
    .replace(CODE, (_m, code: string) => hold(`<code>${code}</code>`))
    .replace(LINK, (m, label: string, to: string) => { const raw = unesc(to), a = address(raw); return noLink(raw) ? m : a === undefined ? label : hold(`<a href="${esc(a)}">${marks(label)}</a>`); })
    .replace(ADDRESS, (m) => hold(m))));
}
export const rich = (s: string): string => inline(esc(s));

/**
 * The text without its marks. Struck words go with what replaces them ("~~$20~~ $18"); where the sentence goes on about them they stay
 * ("Was ~~$25~~, now $19.99"), and where nothing else is said. A sample of code with a tag in it keeps its marks: without them it would
 * be read as markup.
 */
export function unmark(s: string): string {
  const { hold, back } = aside();
  let t = bare(s).replace(/^\s*#{1,6}\s+(?=\S)/, "").replace(CODE, (m, code: string) => hold(/<[a-z/!]/i.test(code) ? m : code));
  for (let i = 0, before = ""; i < 4 && t !== before; i++) { before = t; t = t.replace(LINK, (m, label: string, to: string) => (noLink(to) ? m : label)); }
  t = t.replace(ADDRESS, (m) => hold(m));
  for (let i = 0, before = ""; i < 8 && t !== before; i++) { before = t; for (const [mark] of MARKS) t = t.replace(mark, "$1"); }
  const left = t.replace(/~~(?=[^\s~])([^~\n]{1,300}?)(?<=\S)~~( ?)/g, (_m, x: string, gap: string, at: number, all: string) => {
    const before = all.slice(Math.max(0, at - 40), at), after = all.slice(at + x.length + 4 + gap.length);
    return /\p{L}\s*$/u.test(before) && (gap === "" ? /^(?:[,;:.!?)]|$)/ : /^$/).test(after) ? x + gap : /(?:^|\s)$/.test(before) ? "" : gap;
  });
  return back(left.trim() ? left : t.replace(STRUCK, "$1"));
}

/** The heading of a part of a section: one level below the section's title, or in its place where there is none (E-1970). It looks the same. */
export const small = (under: boolean, inner: string, attrs = ""): string => (under ? `<h3${attrs}>${inner}</h3>` : `<h2 class="h3"${attrs}>${inner}</h2>`);

const HEAD = /^\s{0,3}#{1,6}\s+(?=\S)/, SIGN = /^\s*([-*+\u2022])\s+(?=\S)/, NUMBER = /^\s*(\d{1,3})[.)]\s+(?=\S)/, QUOTE = /^\s{0,3}>\s?(?=[^\s\d=>])/;
/** A line that says nothing: empty, a rule, or the fence around a sample of code. */
const NOTHING = /^\s*(?:|-{3,}|\*{3,}|_{3,}|(?:`{3,}|~{3,})[\w-]*)$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/, ROW = /^\s*\|.*\|\s*$/;
const cells = (l: string): string[] => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** A body of paragraphs, lists, tables, quotes and "## " sub-headings (`under` a title or not). */
export function markdownLite(body: string, under = true): string {
  const lines = body.split("\n").map((l) => l.trimEnd()), out: string[] = [];
  const near = (from: number, step: 1 | -1): number => { let k = from + step; while (k >= 0 && k < lines.length && NOTHING.test(lines[k]!)) k += step; return k; };
  const sign = (k: number): string | undefined => { const l = lines[k] ?? ""; return NOTHING.test(l) ? undefined : SIGN.exec(l)?.[1]; };
  /** "+ £2 for oat milk" adds, "- 20% until Sunday" takes off, "* Contains nuts" is a note: signs of the words, unless there are several or a line leads to them. */
  const figure = (k: number): boolean => /^\s*[-+]\s+[\d£$€¥]/.test(lines[k] ?? "");
  const bullet = (k: number): boolean => {
    const s = sign(k);
    if (!s || (s === "+" && figure(k))) return false;
    return s === "\u2022" || (s === "-" && !figure(k)) || [near(k, 1), near(k, -1)].some((n) => sign(n) === s && !(s === "+" && figure(n))) || /:$/.test(lines[near(k, -1)] ?? "");
  };
  const number = (k: number): number | undefined => { const n = NUMBER.exec(lines[k] ?? "")?.[1]; return n === undefined ? undefined : Number(n); };
  // One line with a number is a list only when it is its first entry: "2. floor, left" is an address.
  const numbered = (k: number): boolean => { const n = number(k); return n !== undefined && (n === 1 || number(near(k, 1)) !== undefined || number(near(k, -1)) !== undefined); };
  const table = (k: number): boolean => { const l = lines[k] ?? "", next = lines[k + 1] ?? ""; return l.includes("|") && next.includes("|") && (RULE.test(next) || (ROW.test(l) && ROW.test(next))); };
  let i = 0;
  /** The entries of a list, with an empty line between them or not; an indented line goes on with its entry. */
  const entries = (is: (k: number) => boolean, mark: RegExp): Array<{ at: number; html: string }> => {
    const all: Array<{ at: number; html: string }> = [];
    while (i < lines.length && is(i)) {
      const at = i;
      let text = lines[i++]!.replace(mark, "");
      while (i < lines.length && /^\s{2,}\S/.test(lines[i]!) && !sign(i) && number(i) === undefined) text += ` ${lines[i++]!.trim()}`;
      all.push({ at, html: rich(text) });
      const next = near(i - 1, 1);
      if (next < lines.length && is(next)) i = next;
    }
    return all;
  };
  while (i < lines.length) {
    if (NOTHING.test(lines[i]!)) { i++; continue; }
    if (HEAD.test(lines[i]!)) { out.push(small(under, rich(lines[i++]!.replace(HEAD, "")))); continue; }
    if (table(i)) {
      const heads = cells(lines[i]!), rows: string[][] = [];
      for (i += RULE.test(lines[i + 1]!) ? 2 : 1; i < lines.length && lines[i]!.includes("|"); i++) rows.push(cells(lines[i]!));
      const cell = (row: string[], k: number): string => rich((k === heads.length - 1 ? row.slice(k).filter(Boolean).join(" ") : row[k]) ?? "");
      const name = heads.map(unmark).filter(Boolean).join(", ") || "Table";
      out.push(`<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(name)}"><table><thead><tr>${heads.map((h) => (h ? `<th scope="col">${rich(h)}</th>` : "<td></td>")).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${heads.map((_h, k) => `<td>${cell(r, k)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (QUOTE.test(lines[i]!)) {
      const said: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) said.push(lines[i++]!.replace(QUOTE, ""));
      out.push(`<blockquote><p>${rich(said.join(" "))}</p></blockquote>`);
      continue;
    }
    if (bullet(i)) { const s = sign(i); out.push(`<ul>${entries((k) => bullet(k) && sign(k) === s, SIGN).map((e) => `<li>${e.html}</li>`).join("")}</ul>`); continue; }
    if (numbered(i)) {
      const all = entries(numbered, NUMBER), first = number(all[0]!.at)!, same = all.every((e) => number(e.at) === first); // "1. 1. 1." counts up
      let next = first;
      out.push(`<ol${first === 1 ? "" : ` start="${first}"`}>${all.map((e) => { const n = same ? next : number(e.at)!, li = `<li${n === next ? "" : ` value="${n}"`}>${e.html}</li>`; next = n + 1; return li; }).join("")}</ol>`);
      continue;
    }
    const para: string[] = [];
    do para.push(lines[i++]!.trim()); while (i < lines.length && !NOTHING.test(lines[i]!) && !HEAD.test(lines[i]!) && !QUOTE.test(lines[i]!) && !table(i) && !bullet(i) && !numbered(i));
    out.push(`<p>${rich(para.join(" "))}</p>`);
  }
  return out.join("\n");
}
/** A text of a card, a question or a quote: a paragraph, or what several lines of it are. */
export function says(s: string, cls = ""): string {
  const all = markdownLite(s);
  if (!all) return `<p${cls}>${rich(s)}</p>`;
  return all.startsWith("<p>") && !all.includes("\n") ? `<p${cls}>${all.slice(3)}` : cls ? `<div${cls}>${all}</div>` : all;
}
