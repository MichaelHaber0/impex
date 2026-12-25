// Markup a model writes for one section of a page or one view of an app (E-1403): sent as a whole document, with a tag that never
// ends or a closing tag too many, it broke the page around it. It is read the way a browser reads it and put back as the part of a
// page it is; markup without a fault stays as it was, letter for letter. Also where the forms in it send to (E-1413).

import { CLOSES } from "./html.ts";

interface Attr { name: string; /** undefined: written without "=". */ value: string | undefined; from: number; to: number; /** Where a quoted value starts, and its quote. */ inner?: number; quote?: string }
export interface Tag { name: string; close: boolean; self: boolean; attrs: Attr[]; from: number; to: number; /** The text ends before the tag does. */ cut: boolean }

const BLANK = "\t\n\f\r ";
const LETTER = /[a-z]/i;

/** The tag at `from`, its name starting at `i`, by the rules every browser follows. */
function tagAt(html: string, from: number, i: number, close: boolean): Tag {
  const end = html.length, until = (stop: string) => { while (i < end && !stop.includes(html[i]!)) i++; }, blanks = () => { while (i < end && BLANK.includes(html[i]!)) i++; };
  const start = i;
  until(`${BLANK}/>`);
  const tag: Tag = { name: html.slice(start, i).toLowerCase(), close, self: false, attrs: [], from, to: end, cut: true };
  while (i < end) {
    blanks();
    if (html[i] === ">") { tag.to = i + 1; tag.cut = false; break; }
    if (html[i] === "/") { i++; tag.self = html[i] === ">"; continue; }
    if (i >= end) break;
    const at = i++;
    until(`${BLANK}/>=`);
    const attr: Attr = { name: html.slice(at, i).toLowerCase(), value: undefined, from: at, to: i };
    tag.attrs.push(attr);
    blanks();
    if (html[i] !== "=") continue;
    i++;
    blanks();
    const quote = html[i];
    if (quote === '"' || quote === "'") {
      const shut = html.indexOf(quote, i + 1);
      attr.inner = i + 1;
      attr.quote = quote;
      attr.value = html.slice(i + 1, shut < 0 ? end : shut);
      i = shut < 0 ? end : shut + 1;
    } else { const v = i; until(`${BLANK}>`); attr.value = html.slice(v, i); }
    attr.to = i;
  }
  return tag;
}

/** Elements whose content is text up to their own closing tag. */
const RAW = new Set(["script", "style", "textarea", "title", "iframe", "noembed", "noframes", "xmp"]);
const COMMENT = /<!--(?:-?>|[^]*?--!?>)/y;
/** Where the comment at `i` ends; -1 when it never does. */
function commentEnd(html: string, i: number): number { COMMENT.lastIndex = i; const m = COMMENT.exec(html); return m ? i + m[0].length : -1; }
/** The next tag of this name from `i` on. */
function next(html: string, name: string, close: boolean, i: number): number {
  const re = new RegExp(`<${close ? "/" : ""}${name}(?=[\\t\\n\\f\\r />])`, "gi");
  re.lastIndex = i;
  return re.exec(html)?.index ?? -1;
}

/** Every opening tag, as a browser finds them. */
export function* tagsIn(html: string): Generator<Tag> {
  for (let i = html.indexOf("<"); i >= 0; i = html.indexOf("<", i)) {
    const c = html[i + 1] ?? "", close = c === "/";
    if (html.startsWith("<!--", i)) { i = commentEnd(html, i); if (i < 0) return; continue; }
    if (!LETTER.test(close ? (html[i + 2] ?? "") : c)) { i++; continue; }
    const tag = tagAt(html, i, i + (close ? 2 : 1), close);
    if (!close) yield tag;
    i = tag.to;
    if (!close && RAW.has(tag.name)) { const end = next(html, tag.name, true, i); if (end < 0) return; i = end; }
  }
}

/** What a browser reads as text in one place and as markup in another: with scripts on or off, inside a drawing or outside. */
const EITHER = /<(?:noscript|noembed|noframes|xmp|plaintext|iframe)\b|<!\[CDATA\[/i;
/** Every attribute a browser could find. Where it is not certain what is markup, everything that looks like an attribute counts. */
export function attributesIn(html: string): Array<Pick<Attr, "name" | "value">> {
  if (!EITHER.test(html) && !(/<(?:svg|math)\b/i.test(html) && /<(?:textarea|title|style|script)\b/i.test(html))) return [...tagsIn(html)].flatMap((t) => t.attrs);
  const out: Array<Pick<Attr, "name" | "value">> = [], re = /(?<![^\s"'<>/=])([^\s"'<>/=]{1,100})(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]*)))?/g;
  for (let m: RegExpExecArray | null; (m = re.exec(html)); re.lastIndex = m.index + m[1]!.length) out.push({ name: m[1]!.toLowerCase(), value: m[2] ?? m[3] ?? m[4] });
  return out;
}

/** `post`: sent as a message, not as part of the address it opens. `hosted`: the markup says that its host takes the form by itself (Netlify). */
export interface FormTarget { to: string; post: boolean; hosted: boolean }
/** Where the forms in the markup send what is typed into them; "" for nowhere. A search box or a dialog's button sends nothing. */
export function formTargets(html: string): FormTarget[] {
  const out: FormTarget[] = [], plain = (v: string | undefined) => (v ?? "").replace(/&amp;/gi, "&").trim();
  let form: FormTarget & { typed: number; search: number } | undefined;
  const done = () => { if (form && !(form.typed === 1 && form.search === 1)) out.push({ to: form.to, post: form.post, hosted: form.hosted }); form = undefined; };
  for (const t of tagsIn(html)) {
    const get = (name: string) => t.attrs.find((a) => a.name === name)?.value, type = plain(get("type")).toLowerCase();
    if (t.name === "form") { done(); const to = plain(get("action")); if (!/^search$/i.test(plain(get("role"))) && !/^dialog$/i.test(plain(get("method")))) form = { to: to === "#" ? "" : to, post: /^post$/i.test(plain(get("method"))), hosted: t.attrs.some((a) => a.name === "data-netlify" || a.name === "netlify"), typed: 0, search: 0 }; }
    if (form && (t.name === "textarea" || t.name === "select" || (t.name === "input" && !/^(?:hidden|submit|button|reset|image)$/.test(type)))) { form.typed++; if (type === "search") form.search++; }
    const other = plain(get("formaction"));
    if (other) out.push({ to: other, post: /^post$/i.test(plain(get("formmethod"))) || form?.post === true, hosted: form?.hosted === true });
  }
  done();
  return out;
}

// ------------------------------------------------------------------ putting it right

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Belong to a document, not to a part of one; plaintext and xmp end at no tag, or show the tags in them. */
const DOCUMENT = new Set(["html", "head", "body", "meta", "link", "base", "title", "plaintext", "xmp"]);
/** Elements a browser ends by itself. */
const ENDS_ITSELF = new Set(["li", "p", "dt", "dd", "option", "optgroup", "tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "caption", "rt", "rp"]);
/** Of those, the ones that only the closing tag of a block or a list ends: not "</a>", "</label>" or "</title>". */
const BY_BLOCK = new Set(["li", "p", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "caption"]);
const BLOCK = new Set("address article aside blockquote body button center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup html li main menu nav object ol p pre search section select summary table caption colgroup tbody td template tfoot th thead tr ul".split(" "));
/** A closing tag in one of these cannot end what stands around it, unless it is one of their own. */
const WALL = new Set(["td", "th", "caption", "template", "object", "foreignobject"]);
const TABLE = new Set(["table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption"]);
/** These end a drawing that was left open; a browser knows only some of them. */
const NOT_DRAWN = new Set("address article aside b big blockquote br button center code dd details div dl dt em embed fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr i img input label li main menu nav nobr ol p pre ruby s section select small span strong strike sub summary sup table textarea tt u ul var".split(" "));
/** Parts of a drawing or a formula that hold ordinary markup. */
const TEXT_IN_DRAWING = /^(?:foreignobject|desc|title|mi|mo|mn|ms|mtext|annotation-xml)$/;
/** A value that is a word or an address: with a ">" in it, its closing quote is missing. */
const PLAIN = /^(?:href|src|class|id|for|name|type|action|method|role|rel|target)$/;
const HEADING = /^h[1-6]$/;

export interface Tidied { html: string; /** What was changed, in words. Empty: nothing a visitor would see. */ notes: string[] }

/** The markup as a part of a page: everything it opens is closed in it, and it closes nothing around it. */
export function tidyMarkup(html: string): Tidied {
  const out: string[] = [], open: Array<{ name: string; end: string; drawn: boolean }> = [];
  const left = new Set<string>(), added: string[] = [], stray: string[] = [], never = new Set<string>();
  let i = 0, styles = 0, quotes = 0, unfinished = "";
  const drawn = () => open.at(-1)?.drawn ?? false;
  /** Ends everything above `level`, with the closing tags that are missing before the one of `by`. */
  const end = (level: number, by = "div") => {
    const tags: string[] = [];
    for (const e of open.splice(level)) if (!ENDS_ITSELF.has(e.name) || (BY_BLOCK.has(e.name) && !BLOCK.has(by))) { tags.push(e.end); added.push(e.name); by = e.name; }
    out.push(tags.reverse().join(""));
  };
  // How many closing tags of a name are left over when "<div/>" counts as an empty element: then the "/" was a slip.
  let spare: Map<string, number> | undefined;
  const slip = (name: string): boolean => {
    if (!spare) { spare = new Map(); for (const t of html.matchAll(/<(\/?)([a-z][a-z0-9-]{0,30})\b(?:"[^"]*"|'[^']*'|[^'"<>])*>/gi)) spare.set(t[2]!.toLowerCase(), (spare.get(t[2]!.toLowerCase()) ?? 0) + (t[1] ? 1 : t[0].endsWith("/>") ? 0 : -1)); }
    const n = spare.get(name) ?? 0;
    if (n > 0) spare.set(name, n - 1);
    return n > 0;
  };
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    out.push(html.slice(i, lt < 0 ? html.length : lt));
    if (lt < 0) break;
    i = lt;
    const c = html[i + 1] ?? "";
    if (html.startsWith("<!--", i)) {
      const to = commentEnd(html, i);
      if (to < 0) { unfinished = "comment"; break; }
      out.push(html.slice(i, to));
      i = to;
      continue;
    }
    if (c === "!" || c === "?" || (c === "/" && !/^\s{0,9}[a-z]/i.test(html.slice(i + 2, i + 12)))) { // a doctype, or what a browser takes for a comment
      const cdata = drawn() && html.startsWith("<![CDATA[", i), to = html.indexOf(cdata ? "]]>" : ">", i);
      if (to < 0) { unfinished = "tag"; break; }
      if (cdata) out.push(html.slice(i, to + 3)); else if (/^<!doctype/i.test(html.slice(i, i + 9))) left.add("doctype");
      i = to + (cdata ? 3 : 1);
      continue;
    }
    if (c === "/") {
      const gap = /^\s*/.exec(html.slice(i + 2, i + 12))![0].length, tag = tagAt(html, i, i + 2 + gap, true);
      if (tag.cut) { unfinished = "tag"; break; }
      i = tag.to;
      if (DOCUMENT.has(tag.name) && !open.some((e) => e.name === tag.name)) { left.add(tag.name); continue; }
      let at = open.length - 1;
      while (at >= 0 && !(open[at]!.name === tag.name || (HEADING.test(tag.name) && HEADING.test(open[at]!.name)))) at = WALL.has(open[at]!.name) && !TABLE.has(tag.name) ? -1 : at - 1;
      if (at < 0) { stray.push(tag.name); continue; }
      const e = open[at]!;
      end(at + 1, tag.name);
      open.length = at;
      out.push(gap || e.end !== `</${tag.name}>` ? e.end : html.slice(tag.from, tag.to));
      continue;
    }
    if (!LETTER.test(c)) { out.push("&lt;"); i++; continue; }
    const tag = tagAt(html, i, i + 1, false);
    let text = html.slice(tag.from, tag.to);
    const lost = tag.attrs.find((a) => a.inner !== undefined && ((tag.cut && html[a.to - 1] !== a.quote) || (PLAIN.test(a.name) && a.value!.includes(">")))), shut = lost ? html.indexOf(">", lost.inner) : -1;
    if (shut >= 0) { // <a href="contact.html>Contact</a>: a browser takes everything up to the next quote for the address
      quotes++;
      html = `${html.slice(0, shut)}${lost!.quote}${html.slice(shut)}`;
      continue;
    }
    if (tag.cut) { unfinished = "tag"; break; }
    for (const a of [...tag.attrs].reverse()) {
      if (a.name !== "style" && !a.name.startsWith("data-impex-")) continue;
      if (a.name === "style") styles++;
      text = text.slice(0, a.from - tag.from).trimEnd() + text.slice(a.to - tag.from);
    }
    i = tag.to;
    if (drawn() && NOT_DRAWN.has(tag.name)) { let at = open.length; while (at > 0 && open[at - 1]!.drawn) at--; end(at); }
    const drawing = drawn() || tag.name === "svg" || tag.name === "math";
    if (DOCUMENT.has(tag.name) && !(drawing && tag.name === "title") && !tag.attrs.some((a) => a.name === "itemprop")) {
      left.add(tag.name);
      if (tag.name === "title") { const to = next(html, "title", true, i); if (to >= 0) i = tagAt(html, to, to + 2, true).to; }
      continue;
    }
    if (!drawing) {
      if (RAW.has(tag.name)) {
        // Without its closing tag a browser takes the rest of the page for its text.
        const to = never.has(tag.name) ? -1 : next(html, tag.name, true, i), again = to < 0 ? -1 : next(html, tag.name, false, i);
        if (to < 0) never.add(tag.name);
        if (to < 0 || (again >= 0 && again < to)) { out.push(text.replace(/\s*\/>$/, ">"), `</${tag.name}>`); if (!tag.self) added.push(tag.name); continue; }
        const after = tagAt(html, to, to + 2, true).to;
        out.push(text, html.slice(i, after));
        i = after;
        continue;
      }
      if (VOID.has(tag.name)) { out.push(text); continue; }
      if (tag.self) { text = text.replace(/\s*\/>$/, ">"); if (!slip(tag.name)) { out.push(text, `</${tag.name}>`); continue; } }
    } else if (tag.self) { out.push(text); continue; }
    // A page has one main element, its own.
    const name = tag.name === "main" && !drawing ? "div" : tag.name;
    if (name !== tag.name) { left.add("main"); text = `<${name}${text.slice(1 + tag.name.length)}`; }
    out.push(text);
    for (const ends = CLOSES[tag.name] ?? []; ends.includes(open.at(-1)?.name ?? "");) open.pop();
    open.push({ name: tag.name, end: `</${name}>`, drawn: drawing && !TEXT_IN_DRAWING.test(tag.name) });
  }
  end(0);
  const names = (all: Iterable<string>) => [...new Set(all)].sort().slice(0, 12).join(", ");
  return {
    html: out.join(""),
    notes: [
      ...(left.size ? [`it is a part of the page and not a document of its own: left out ${names(left)}`] : []),
      ...(stray.length ? [`${stray.length} closing tag${stray.length > 1 ? "s" : ""} without an opening one left out (${names(stray)})`] : []),
      ...(added.length ? [`missing closing tag${added.length > 1 ? "s" : ""} added (${names(added)})`] : []),
      ...(quotes ? ["a missing quote added"] : []),
      ...(unfinished ? [`left out from the unfinished ${unfinished} on: "${html.slice(i, i + 40).replace(/\s+/g, " ")}"`] : []),
      ...(styles ? [`${styles} style attribute${styles > 1 ? "s" : ""} taken out (the site's security policy blocks inline styles; use classes and assets/custom.css)`] : []),
    ],
  };
}
