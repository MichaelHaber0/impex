// Words a model sends with HTML tags, character references or Markdown in them (E-1986): the builder escapes every text, so live a
// visitor read "<h2>Our story</h2><p>We roast". Tags are read as what they mean, in the builder's own form (markdown.ts: "## ", "- ",
// **bold**, [label](address)), and a field shown as it is loses its marks. A figure keeps what it says: "£4<sup>99</sup>" is £4.99
// (E-2053). Reading the result again changes nothing: a description is read at every build. Words about tags stay ("The <h1> tag");
// the check names a page that shows markup as text.
import { decode, INLINE, parseHtml, type El } from "./html.ts";
import { address, aside, CODE, esc, unmark } from "./markdown.ts";
import { tagsIn } from "./markup.ts";

const words = (s: string): Set<string> => new Set(s.split(" "));
/** Tags that can stand in a text section as it is built. */
const PROSE = words("a abbr address article aside b bdi bdo big blockquote br center cite code dd del dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i ins kbd li main mark nobr ol p pre q s samp section small span strike strong sub sup time tt u ul var wbr");
const MORE = words("audio button caption details embed fieldset form iframe img input label legend nav object option picture select source summary svg table tbody td textarea tfoot th thead tr video");
/** Never words of the page. */
const GONE = words("script style template noscript head title");
const KNOWN = new Set([...PROSE, ...MORE, ...GONE]);
const STRUCK = words("del s strike");
/** Tags with nothing to close; the last two say something only by their attributes. */
const ALONE = words("br hr img input");
/** A class on one of these is a layout, not a word. */
const FRAME = words("div section article aside ul ol li a figure");
/** Written with tags from the start on. */
const STARTS = /^\s*<(?:p|h[1-6]|ul|ol|li|div|section|article)(?:\s[^<>]*)?>(?=\S)/i;

/** What stands in a sample of code (`<b>`) is no markup. */
const codeless = (s: string): string => s.replace(CODE, (m) => " ".repeat(m.length));
/** Where each tag is closed for the last time. */
function closings(s: string): Map<string, number> {
  const closed = new Map<string, number>();
  for (const m of s.matchAll(/<\/([a-z][\w:.-]*)\s*>/gi)) closed.set(m[1]!.toLowerCase(), m.index);
  return closed;
}
/** What a frame shows, as an address that opens on its own: a player's and Google's map's answer with an error outside a frame. */
function openly(src: string): URL | undefined {
  let u: URL;
  try { u = new URL(src.startsWith("//") ? `https:${src}` : src); } catch { return undefined; }
  if (!/^https?:$/.test(u.protocol)) return undefined;
  const host = u.hostname.replace(/^www\./, ""), last = encodeURIComponent(u.pathname.split("/").filter(Boolean).at(-1) ?? "");
  if (/^youtube(?:-nocookie)?\.com$/.test(host) && u.pathname.startsWith("/embed/")) return new URL(last === "videoseries" ? `https://www.youtube.com/playlist?list=${encodeURIComponent(u.searchParams.get("list") ?? "")}` : `https://www.youtube.com/watch?v=${last}`);
  if (host === "player.vimeo.com") return new URL(`https://vimeo.com/${last}`);
  if (!/(?:^|\.)google\.[a-z.]{2,7}$/.test(host) || !u.pathname.startsWith("/maps")) return u;
  const pb = u.searchParams.get("pb") ?? "", at = /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/.exec(pb);
  const place = u.searchParams.get("q") ?? u.searchParams.get("destination") ?? /!1m2!1s[^!]*!2s([^!]+)/.exec(pb)?.[1] ?? (at ? `${at[2]},${at[1]}` : undefined);
  return place ? new URL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))}`) : undefined;
}
/** Frames of other sites as links (E-2061): they would load from there before a visitor asked for it, and the policy blocks them. */
export function framesAsLinks(html: string, name = ""): { html: string; links: string[] } {
  if (!/<iframe\b/i.test(html)) return { html, links: [] };
  const links: string[] = [];
  let out = "", from = 0;
  for (const t of tagsIn(html)) {
    if (t.name !== "iframe" || t.cut) continue;
    const attr = (n: string): string => signs(t.attrs.find((a) => a.name === n)?.value ?? "").trim(), to = openly(attr("src"));
    if (!to) continue;
    const host = to.hostname.replace(/^www\./, ""), label = (attr("title") || (name.trim() ? `${name.trim()} (${host})` : host)).slice(0, 100), end = /^[^<]*<\/iframe\s*>/i.exec(html.slice(t.to, t.to + 2_000));
    out += `${html.slice(from, t.from)}<p><a href="${esc(to.href)}">${esc(label)}</a></p>`;
    from = t.to + (end?.[0].length ?? 0);
    links.push(`"${label}" to ${to.href}`);
  }
  return { html: out + html.slice(from), links };
}
/** Whether a text is written with tags: one that is opened and closed, a line break, a comment, or a block it starts with. "The <h1> tag" is not. */
function tagged(text: string): boolean {
  if (!/<[a-z/!]/i.test(text)) return false;
  const s = codeless(text), comment = s.indexOf("<!--");
  if ((comment >= 0 && s.indexOf("-->", comment + 4) >= 0) || STARTS.test(s)) return true;
  const closed = closings(s);
  for (const t of tagsIn(s)) {
    if (t.cut || !KNOWN.has(t.name)) continue;
    if ((closed.get(t.name) ?? -1) >= t.to) return true;
    if (ALONE.has(t.name) && (t.name.length === 2 ? !/^[\s-]*(?:tags?|elements?)\b/i.test(s.slice(t.to, t.to + 20)) : t.attrs.length > 0)) return true;
  }
  return false;
}
/** Character references as the signs they stand for, also when written twice ("&amp;amp;"). */
function signs(s: string): string {
  let t = s;
  for (let i = 0; i < 4 && /&[#\w]+;/.test(t); i++) { const next = decode(t); if (next === t) break; t = next; }
  return t;
}
/** What stands in angle brackets and is no tag is words: an address ("Jane <jane@northfield.test>"), a type ("List<String>"). */
function brackets(html: string): string {
  const closed = closings(html);
  return html.replace(/<((?:https?:\/\/|mailto:)[^\s<>]{1,300}|[^\s<>@"'=/]{1,100}@[^\s<>@"'=]{1,200})>/gi, "$1")
    .replace(/<([a-z][\w:.-]*)([^<>]{0,300})>/gi, (m, name: string, rest: string, at: number) => (KNOWN.has(name.toLowerCase()) || /=|\/\s*$/.test(rest) || (closed.get(name.toLowerCase()) ?? -1) > at ? m : `&lt;${m.slice(1)}`));
}

const isBlock = (e: El): boolean => !INLINE.has(e.tag) || e.tag === "br";
const holdsBlock = (e: El): boolean => e.children.some((c) => typeof c !== "string" && (isBlock(c) || holdsBlock(c)));

const RAISED = "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b\u207b\u207c\u207d\u207e\u207f", LOWERED = "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208b\u208c\u208d\u208e\u2099";
/** Raised and lowered figures beside others would become part of them: "10<sup>9</sup>" is no 109. */
function shifted(tag: string, got: string, before: string): string {
  const t = got.trim();
  if (tag === "sup" && /^\d\d$/.test(t) && /[£$€¥]\s?\d{1,6}$/.test(before)) return `.${t}`;
  if (tag === "sup" && /^tm$/i.test(t)) return "\u2122";
  return /^[\d+\u2212=()n-]+$/.test(t) && /\d|^n$/.test(t) ? [...t].map((c) => [...(tag === "sup" ? RAISED : LOWERED)]["0123456789+-\u2212=()n".indexOf(c)]).join("") : got;
}

interface Block { lead: string; text: string }
/** The blocks of markup, each a line in the builder's own form. Struck words and code always keep their marks, links and bold where they can stand. */
function blocks(html: string, links: boolean, bold = links): Block[] {
  const out: Block[] = [];
  let line = "";
  const end = (lead: string): void => { const text = line.trim(); if (text) out.push({ lead, text: lead ? text.replace(/\s+/g, " ") : text }); line = ""; };
  const add = (inner: string, mark: string, close = mark, most = 160, not = /\n/): void => {
    const t = inner.trim();
    line += t && t.length <= most && !t.includes("\n") && !not.test(t) ? `${/^\s/.test(inner) ? " " : ""}${mark}${t}${close}${/\s$/.test(inner) ? " " : ""}` : inner;
  };
  const inside = (e: El, lead: string): string => { const before = line; line = ""; walk(e, lead, false); const got = line; line = before; return got; };
  const words = (c: El, lead: string): void => {
    const got = inside(c, lead), to = c.tag === "a" && links ? address(c.attrs.href ?? "") : undefined;
    if (STRUCK.has(c.tag)) add(got, "~~", "~~", 300, /~/);
    else if (c.tag === "code") add(got, "`", "`", 200, /`/);
    else if (c.tag === "sup" || c.tag === "sub") line += shifted(c.tag, got, line);
    else if (c.tag === "q") add(got, "\u201c", "\u201d", 5000);
    else if (bold && (c.tag === "b" || c.tag === "strong")) add(got, "**", "**", 600, /\*\*/);
    else if (bold && (c.tag === "i" || c.tag === "em")) got.includes("*") ? add(got, "_", "_", 300, /_/) : /\w$/.test(line) ? (line += got) : add(got, "*", "*", 300);
    else if (to && to.length <= 400 && /^(?:[^()]|\([^()]{0,100}\))*$/.test(to)) add(got, "[", `](${to})`, 160, /[[\]]/);
    else line += got;
  };
  const walk = (e: El, lead: string, top: boolean): void => {
    const from = Number(e.attrs.start ?? 1);
    let n = e.tag === "ol" && Number.isInteger(from) ? from - 1 : 0;
    for (const c of e.children) {
      if (typeof c === "string") { line += top ? c : c.replace(/\s+/g, " "); continue; }
      if (GONE.has(c.tag)) continue;
      if (c.tag === "br") { if (lead) line += " "; else end(""); continue; }
      if (c.tag === "td" || c.tag === "th") { walk(c, lead, false); line += " "; continue; }
      if (!isBlock(c) && !holdsBlock(c)) { words(c, lead); continue; }
      if (!isBlock(c)) { walk(c, lead, top); continue; }
      end(lead);
      if (c.tag === "li") n = /^\d{1,3}$/.test(c.attrs.value ?? "") ? Number(c.attrs.value) : n + 1;
      const own = /^h[1-6]$/.test(c.tag) ? "## " : c.tag === "li" ? (e.tag === "ol" ? `${n}. ` : "- ") : c.tag === "blockquote" ? "> " : /^(?:p|div|section|article)$/.test(c.tag) && (e.tag === "li" || e.tag === "blockquote") ? lead : "";
      walk(c, own, false);
      end(own);
    }
  };
  walk(parseHtml(brackets(html)).root, "", true);
  end("");
  return out;
}
/** Words about tags ("Write &lt;b&gt;x&lt;/b&gt;") are a sample of code: read again, and on a page, they would be taken for markup. */
function kept(t: string): string {
  if (!tagged(t)) return t;
  const all = [...t.matchAll(/<\/?[a-z][^<>]{0,300}>/gi)], from = all[0]?.index ?? 0, last = all.at(-1), to = last ? last.index + last[0].length : 0, code = t.slice(from, to);
  const sample = `${t.slice(0, from)}\`${code}\`${t.slice(to)}`;
  return code && code.length <= 200 && !/[`\n\u0001]/.test(code) && !tagged(sample) ? sample : t.replace(/<(?=[a-z/!])/gi, "&lt;");
}
function read(s: string, from: (html: string) => string): string {
  const { hold, back } = aside(), t = s.replace(/[\u0001\u0002]/g, "").replace(CODE, (_m, code: string) => hold(`\`${signs(code)}\``));
  if (tagged(t)) return back(kept(signs(from(t)))).trim();
  const plain = signs(t);
  // Markup whose signs were written as references ("&lt;p&gt;We roast&lt;/p&gt;") is markup all the same.
  return plain !== t && STARTS.test(plain) && tagged(plain) ? back(kept(signs(from(plain)))).trim() : back(kept(plain));
}
/** Stars the renderer would not take for marks ("<b>a</b><b>b</b>") are worse than none; the links stay. */
function inForm(html: string, one: (b: Block) => string): string {
  const joined = (list: Block[]): string => list.reduce((all, b, i) => `${all}${i === 0 ? "" : /^(?:[->] |\d+\. )/.test(b.lead) && list[i - 1]!.lead.slice(-2) === b.lead.slice(-2) ? "\n" : "\n\n"}${one(b)}`, "");
  const t = joined(blocks(html, true));
  return /[*]/.test(unmark(t).replace(/^[*] /gm, "")) && !html.includes("*") ? joined(blocks(html, true, false)) : t;
}

/** For a field that is shown as it is: a title, a name, a label, a price. `joint` stands between its lines. */
export const plainWords = (s: string, joint = " "): string => {
  const t = unmark(read(s, (html) => blocks(html, false).map((b) => b.text).join(joint)));
  return t.trim() ? t : s;
};
/** For a text with bold, italics, links, paragraphs and lists: what a card, a question or a quote says. */
export const richWords = (s: string): string => read(s, (html) => inForm(html, (b) => (b.lead === "## " ? (/\*/.test(b.text) || b.text.length > 600 ? b.text : `**${b.text}**`) : `${b.lead === "> " ? "" : b.lead}${b.text}`)));
/** For the body of a text section, which has sub-headings, too. */
export const proseWords = (s: string): string => read(s, (html) => inForm(html, (b) => `${b.lead === "> " && !/^[^\s\d=>]/.test(b.text) ? "" : b.lead}${b.text}`));
/** The entries of a list of texts: one that holds several lines of markup is several. */
export const lineWords = (s: string): string[] => (tagged(s) ? richWords(s).split(/\n+/).map((l) => l.replace(/^(?:- |\d+\. )/, "")).filter((l) => l.trim()) : [richWords(s)]);

/** Whether a text's markup is more than words: a table, a form, a picture, or boxes with classes. It is a section of its own markup. */
export function moreThanWords(s: string): boolean {
  if (!tagged(s)) return false;
  for (const t of tagsIn(codeless(s))) if (!t.close && !t.cut && ((MORE.has(t.name) && t.name !== "caption") || (FRAME.has(t.name) && t.attrs.some((a) => a.name === "class")))) return true;
  return false;
}

/** The markup a visitor reads as text, or nothing: tags in pairs, a character reference, bold, a link or a table of Markdown, and "## " or a fence where a line starts. */
export function markupShown(text: string, starts = true): string | undefined {
  if (tagged(text)) { const at = Math.max(0, text.search(/<[a-z/!]/i)); return text.slice(at, at + 80); }
  for (const m of text.matchAll(/&(?:#x?[0-9a-f]+|[a-z]+\d*);/gi)) if (decode(m[0]) !== m[0]) return text.slice(Math.max(0, m.index - 20), m.index + 40).trim();
  return (/\*\*[^*\s](?:[^*\n]|\*(?!\*)){0,600}?\*\*|\[[^\]\n]{1,160}\]\(\s{0,3}(?:https?:|mailto:|tel:|#|[\w./-]+\.html)[^)\n]{0,400}\)|\|\s*:?-{2,}:?\s*\|/.exec(text) ?? (starts ? /^\s*(?:#{2,6}\s+\S.{0,60}|`{3}.{0,60})/.exec(text) : null))?.[0].trim().slice(0, 80);
}
