// HTML from an email, reduced to a fixed allow-list (ADR-0171). Anything not listed is dropped (tags, attributes,
// styles, scripts, forms, frames, images and every other remote load), links keep only http, https and mailto and get
// rel/target attributes of our own. The result is safe to show; the assistant reads plain text (`htmlToText`).
import { htmlToText } from "../../shared/html.ts";

const ALLOWED = new Set("p br div span b strong i em u s strike ul ol li blockquote pre code h1 h2 h3 h4 h5 h6 table thead tbody tfoot tr td th a hr sub sup small".split(" "));
/** Their whole content goes too (text inside a script or a style is not for reading). */
const DROP_WITH_CONTENT = new Set("script style iframe frame frameset object embed applet svg math form noscript template head title textarea select option button link meta base audio video canvas map".split(" "));
const VOID = new Set(["br", "hr"]);
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", tab: "\t", newline: "\n", nbsp: " " };

function decodeAttr(value: string): string {
  return value.replace(/&(#\d+|#x[\da-f]+|[a-z]+);?/gi, (all, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return NAMED[code.toLowerCase()] ?? all;
  });
}

/** A link target we keep: absolute http(s) or mailto after entity decoding and removal of the characters browsers ignore. */
export function safeHref(raw: string): string | undefined {
  const href = decodeAttr(raw).replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060\ufeff]/g, "");
  if (href.length > 2000 || !/^(?:https?:\/\/[^/?#]|mailto:[^/?#])/i.test(href)) return undefined;
  return href;
}

const escapeText = (s: string) => s.replace(/&(?!#?\w{1,10};)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\?[\s\S]*?\?>|<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^>"'])*>|[^<]+|</g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function sanitizeHtml(html: string, max = 400_000): string {
  const out: string[] = [];
  const open: string[] = [];
  let skip: string | undefined;
  let skipDepth = 0;
  for (const m of html.slice(0, max * 2).matchAll(TOKEN)) {
    const tok = m[0];
    if (!tok.startsWith("<") || tok === "<") {
      if (!skip) out.push(tok === "<" ? "&lt;" : escapeText(tok));
      continue;
    }
    if (tok.startsWith("<!") || tok.startsWith("<?")) continue;
    const closing = tok.startsWith("</");
    const name = /^<\/?([a-zA-Z][a-zA-Z0-9-]*)/.exec(tok)![1]!.toLowerCase();
    if (skip) {
      if (name === skip) { if (closing) { if (--skipDepth === 0) skip = undefined; } else if (!tok.endsWith("/>")) skipDepth++; }
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !tok.endsWith("/>")) { skip = name; skipDepth = 1; }
      continue;
    }
    if (!ALLOWED.has(name)) continue; // unknown tag (img, font, center, ...): its text stays, the tag goes
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at === -1) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    let attrs = "";
    if (name === "a") {
      let href: string | undefined;
      for (const a of tok.slice(tok.indexOf(name) + name.length).matchAll(ATTR)) {
        if (a[1]!.toLowerCase() === "href") href = safeHref(a[2] ?? a[3] ?? a[4] ?? "");
      }
      attrs = href ? ` href="${escapeAttr(href)}" rel="noopener noreferrer nofollow" target="_blank"` : "";
    } else if (name === "td" || name === "th") {
      for (const a of tok.slice(tok.indexOf(name) + name.length).matchAll(ATTR)) {
        const key = a[1]!.toLowerCase();
        const v = a[2] ?? a[3] ?? a[4] ?? "";
        if ((key === "colspan" || key === "rowspan") && /^\d{1,2}$/.test(v)) attrs += ` ${key}="${v}"`;
      }
    }
    out.push(`<${name}${attrs}>`);
    if (!VOID.has(name)) { open.push(name); if (open.length > 200) { open.length = 0; break; } }
  }
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join("").slice(0, max);
}

/** What the assistant and the search index read: paragraphs kept, nothing else. */
export function plainText(html: string): string { return htmlToText(html, { lines: true }); }
