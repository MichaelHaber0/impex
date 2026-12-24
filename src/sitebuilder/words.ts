// Words a model sends with HTML tags, character references or Markdown in them (E-1986): the builder escapes every text, so live a
// visitor read "<h2>Our story</h2><p>We roast". Tags are read as what they mean, in the builder's own form ("## ", "- ", **bold**,
// [label](address)), and a field shown as it is loses its marks. Reading the result again changes nothing: a description is read at every
// build. Words about tags stay ("The <h1> tag"); the check names a page that shows markup as text.
import { decode, INLINE, parseHtml, type El } from "./html.ts";
import { tagsIn } from "./markup.ts";
import { safeHref } from "./spec.ts";

/** What the renderer makes of marks in a text, and what a field without marks loses. Applied to escaped text by render.ts. */
export const LINK = /\[([^\]]{1,120})\]\(([^)\s]{1,300})\)/g, BOLD = /\*\*([^*]{1,200})\*\*/g, STRONG = /(?<![\w_])__([^_\s][^_]{0,200})__(?![\w_])/g, ITALIC = /(?<![*\w])\*([^*\s][^*]{0,200})\*(?!\w)/g;

const words = (s: string): Set<string> => new Set(s.split(" "));
/** Tags that can stand in a text section as it is built. */
const PROSE = words("a abbr address article aside b bdi bdo big blockquote br center cite code dd dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i ins kbd li main mark nobr ol p pre q s samp section small span strike del strong sub sup time tt u ul var wbr");
const MORE = words("audio button caption details embed fieldset form iframe img input label legend nav object option picture select source summary svg table tbody td textarea tfoot th thead tr video");
/** Never words of the page. Struck words are not what is meant to be read. */
const GONE = words("script style template noscript head title del s strike");
const KNOWN = new Set([...PROSE, ...MORE, ...GONE]);
/** Tags with nothing to close; the last two say something only by their attributes. */
const ALONE = words("br hr img input");
/** A class on one of these is a layout, not a word. */
const FRAME = words("div section article aside ul ol li a figure");

/** Whether a text is written with tags: one that is opened and closed, a line break, a comment, or a block it starts with. "The <h1> tag" is not. */
function tagged(s: string): boolean {
  if (!/<[a-z/!]/i.test(s)) return false;
  const comment = s.indexOf("<!--");
  if ((comment >= 0 && s.indexOf("-->", comment + 4) >= 0) || /^\s*<(?:p|h[1-6]|ul|ol|li|div|section|article)(?:\s[^<>]*)?>(?=\S)/i.test(s)) return true;
  const closed = new Map<string, number>(); // where each tag is closed for the last time
  for (const m of s.matchAll(/<\/([a-z][a-z0-9]*)\s*>/gi)) closed.set(m[1]!.toLowerCase(), m.index);
  for (const t of tagsIn(s)) if (!t.cut && KNOWN.has(t.name) && ((closed.get(t.name) ?? -1) >= t.to || (ALONE.has(t.name) && (t.name.length === 2 || t.attrs.length > 0)))) return true;
  return false;
}
/** Character references as the signs they stand for, also when written twice ("&amp;amp;"). */
function signs(s: string): string {
  let t = s;
  for (let i = 0; i < 4 && /&[#\w]+;/.test(t); i++) { const next = decode(t); if (next === t) break; t = next; }
  return t;
}
/** The text without the marks of Markdown. */
function unmarked(s: string): string {
  let t = s.replace(/^\s*#{1,6}\s+(?=\S)/, "");
  for (let i = 0, before = ""; i < 8 && t !== before; i++) { before = t; t = t.replace(LINK, "$1").replace(BOLD, "$1").replace(STRONG, "$1").replace(ITALIC, "$1").replace(/`([^`]{1,200})`/g, "$1"); }
  return t;
}

const isBlock = (e: El): boolean => !INLINE.has(e.tag) || e.tag === "br";
const holdsBlock = (e: El): boolean => e.children.some((c) => typeof c !== "string" && (isBlock(c) || holdsBlock(c)));

interface Block { lead: string; text: string }
/** The blocks of markup, each a line in the builder's own form. `marks`: bold, italics and links are kept as marks. */
function blocks(html: string, marks: boolean): Block[] {
  const out: Block[] = [];
  let line = "";
  const end = (lead: string): void => { const text = line.trim(); if (text) out.push({ lead, text: lead ? text.replace(/\s+/g, " ") : text }); line = ""; };
  const add = (inner: string, mark: string, close = mark): void => {
    const t = inner.trim();
    line += marks && t && t.length <= 200 && !/[*\n]/.test(t) ? `${/^\s/.test(inner) ? " " : ""}${mark}${t}${close}${/\s$/.test(inner) ? " " : ""}` : inner;
  };
  const inside = (e: El, lead: string): string => { const before = line; line = ""; walk(e, lead, false); const got = line; line = before; return got; };
  const walk = (e: El, lead: string, top: boolean): void => {
    let n = 0;
    for (const c of e.children) {
      if (typeof c === "string") { line += top ? c : c.replace(/\s+/g, " "); continue; }
      if (GONE.has(c.tag)) continue;
      if (c.tag === "br") { if (lead) line += " "; else end(""); continue; }
      if (c.tag === "td" || c.tag === "th") { walk(c, lead, false); line += " "; continue; }
      if (!isBlock(c) && !holdsBlock(c)) {
        const got = inside(c, lead), href = c.attrs.href?.trim() ?? "";
        if (c.tag === "b" || c.tag === "strong") add(got, "**");
        else if ((c.tag === "i" || c.tag === "em") && !/\w$/.test(line)) add(got, "*");
        else if (c.tag === "a" && marks && href && href.length <= 200 && !/[\s()]/.test(href) && safeHref(href) && got.trim().length <= 80 && !/[[\]]/.test(got)) add(got, "[", `](${href})`);
        else line += got;
        continue;
      }
      if (!isBlock(c)) { walk(c, lead, top); continue; }
      end(lead);
      const own = /^h[1-6]$/.test(c.tag) ? "## " : c.tag === "li" ? (e.tag === "ol" ? `${++n}. ` : "- ") : /^(?:p|div|section|article)$/.test(c.tag) && e.tag === "li" ? lead : "";
      walk(c, own, false);
      end(own);
    }
  };
  walk(parseHtml(html).root, "", true);
  end("");
  return out;
}
/** Words about tags keep the sign for "<" as a reference: read again, the tags would be taken for markup. */
const kept = (t: string): string => (tagged(t) ? t.replace(/<(?=[a-z/!])/gi, "&lt;") : t);
function read(s: string, from: (html: string) => string): string {
  if (!tagged(s)) { const t = signs(s); return tagged(t) ? s : t; }
  return kept(signs(from(s))).trim();
}
/** Marks the renderer would not take for marks (one inside another) are worse than none. */
function inForm(html: string, one: (b: Block) => string): string {
  const joined = (list: Block[]): string => list.reduce((all, b, i) => `${all}${i === 0 ? "" : /^(?:- |\d+\. )/.test(b.lead) && list[i - 1]!.lead.slice(-2) === b.lead.slice(-2) ? "\n" : "\n\n"}${one(b)}`, "");
  const t = joined(blocks(html, true));
  return /[*]/.test(unmarked(t).replace(/^[*] /gm, "")) && !html.includes("*") ? joined(blocks(html, false)) : t;
}

/** For a field that is shown as it is: a title, a name, a label, a price. `joint` stands between its lines. */
export const plainWords = (s: string, joint = " "): string => {
  const t = unmarked(read(s, (html) => blocks(html, false).map((b) => b.text).join(joint)));
  return t.trim() ? t : s;
};
/** For a text with bold, italics, links, paragraphs and lists: what a card, a question or a quote says. */
export const richWords = (s: string): string => read(s, (html) => inForm(html, (b) => (b.lead === "## " ? (/\*/.test(b.text) || b.text.length > 200 ? b.text : `**${b.text}**`) : `${b.lead}${b.text}`)));
/** For the body of a text section, which has sub-headings, too. */
export const proseWords = (s: string): string => read(s, (html) => inForm(html, (b) => `${b.lead}${b.text}`));
/** The entries of a list of texts: one that holds several lines of markup is several. */
export const lineWords = (s: string): string[] => (tagged(s) ? richWords(s).split(/\n+/).map((l) => l.replace(/^(?:- |\d+\. )/, "")).filter((l) => l.trim()) : [richWords(s)]);

/** Whether a text's markup is more than words: a table, a form, a picture, or boxes with classes. It is a section of its own markup. */
export function moreThanWords(s: string): boolean {
  if (!tagged(s)) return false;
  for (const t of tagsIn(s)) if (!t.close && !t.cut && ((MORE.has(t.name) && t.name !== "caption") || (FRAME.has(t.name) && t.attrs.some((a) => a.name === "class")))) return true;
  return false;
}

/** The markup a visitor reads as text, or nothing: tags in pairs, a character reference, bold or a link of Markdown, and "## " where a line starts. */
export function markupShown(text: string, starts = true): string | undefined {
  if (tagged(text)) { const at = Math.max(0, text.search(/<[a-z/!]/i)); return text.slice(at, at + 80); }
  for (const m of text.matchAll(/&(?:#x?[0-9a-f]+|[a-z]+\d*);/gi)) if (decode(m[0]) !== m[0]) return text.slice(Math.max(0, m.index - 20), m.index + 40).trim();
  return (/\*\*[^*\s][^*]{0,200}\*\*|\[[^\]]{1,120}\]\((?:https?:|mailto:|tel:|#|[\w./-]+\.html)[^)\s]{0,300}\)/.exec(text) ?? (starts ? /^\s*#{2,6}\s+\S.{0,60}/.exec(text) : null))?.[0].trim().slice(0, 80);
}
