// HTML → plain text for web pages (one line) and email (paragraphs kept). No dependency, no DOM:
// good enough for reading, not a sanitizer — the result is still untrusted text.
import { mayAct } from "./acting-links.ts";

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", copy: "©", reg: "®",
  hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", shy: "",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (all, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all; // out of range: leave as is
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}


/** Small letters for finding tags, every one at its old place: "İ" is the only letter whose small form is longer. */
export const lowerInPlace = (html: string) => html.replaceAll("İ", "I").toLowerCase();

/**
 * Every `<name ...>...</name>` element of `names`, cut out in one forward pass (E-970, E-1280): a lazy regex rescans the
 * rest of the page for each opening tag that is never closed, which froze IMPEX for minutes on a crafted page or mail.
 * An element that is never closed stays where it is, so it cannot hide the text after it.
 */
export function cutElements(html: string, names: readonly string[]): { kept: string; removed: string[] } {
  const lower = lowerInPlace(html);
  const open = new RegExp(`<(${names.join("|")})(?![\\w:-])`, "gi");
  const unclosed = new Set<string>(); // no closing tag of this name is left, so none is looked for again
  const removed: string[] = [];
  const kept: string[] = [];
  let at = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const name = m[1]!.toLowerCase();
    if (unclosed.has(name)) continue;
    const close = lower.indexOf(`</${name}`, open.lastIndex);
    const end = close < 0 ? -1 : lower.indexOf(">", close);
    if (end < 0) { unclosed.add(name); continue; }
    kept.push(html.slice(at, m.index), " ");
    removed.push(html.slice(m.index, end + 1));
    at = open.lastIndex = end + 1;
  }
  kept.push(html.slice(at));
  return { kept: kept.join(""), removed };
}

/** Comments cut out in one forward pass; one that is never closed stays, as an unclosed element does. */
function cutComments(html: string): string {
  const kept: string[] = [];
  let at = 0;
  for (let i = html.indexOf("<!--"); i >= 0; i = html.indexOf("<!--", at)) {
    const end = html.indexOf("-->", i + 4);
    if (end < 0) break;
    kept.push(html.slice(at, i), " ");
    at = end + 3;
  }
  kept.push(html.slice(at));
  return kept.join("");
}

// A `<template>` is markup for the page's own scripts, never shown (E-1461), unless the page delivers a part of itself in it.
const NEVER_TEXT = ["script", "style", "noscript", "svg", "template(?![^<>]*\\sshadowroot)"] as const;
// Tags are matched up to the next "<" at most: `[^>]*` would run to the end of the page for every "<" of an unclosed one.
const INLINE = /<\/?(?:b|i|em|strong|span|a|u|small|code|mark|sup|sub|abbr|wbr|font)\b[^<>]*>/gi;

/**
 * `lines: true` keeps line and paragraph breaks (email); otherwise all whitespace collapses. `page: true` is `lines` with a
 * table's cells set apart, so a row reads "v26 | May 05, 2026 | LTS". Linear in the size of the text (E-1280).
 */
export function htmlToText(html: string, opts: { lines?: boolean; page?: boolean } = {}): string {
  const lines = opts.lines || opts.page;
  let s = cutElements(html, NEVER_TEXT).kept;
  if (lines) s = cutElements(s, ["head"]).kept; // the head is never text
  s = cutComments(s).replace(INLINE, ""); // inline: no gap
  if (!lines) return decodeEntities(s.replace(/<[^<>]+>/g, " ")).replace(/\s+/g, " ").trim();
  s = s.replace(/\s+/g, (w) => (w.includes("\n") ? " " : w)); // source line breaks are not text breaks in HTML
  if (opts.page) s = s.replace(/<\/t[dh]\s*>\s*(?=<t[dh]\b)/gi, " | ").replace(/<\/(?:section|article|main|header|aside|nav|footer|dt|dd|pre|option|figcaption|form|button)\s*>/gi, "\n");
  s = s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|ul|ol)\s*>/gi, "\n")
    .replace(/<[^<>]+>/g, " ");
  return decodeEntities(s)
    .split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PageLink { text: string; url: string }
const MAX_LINKS = 12;
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

/** Where the page's own text points to read on: absolute addresses, at most a dozen, those that share words with the title first. */
function linksOf(html: string, base: string, title: string): PageLink[] {
  const own = new URL(base);
  own.hash = "";
  const found = new Map<string, PageLink & { score: number }>();
  const about = words(title);
  const lower = lowerInPlace(html);
  const open = /<a\b([^<>]*)>/gi;
  for (let m = open.exec(html); m && found.size < 400; m = open.exec(html)) {
    const close = lower.indexOf("</a", open.lastIndex);
    if (close < 0) break;
    const inner = html.slice(open.lastIndex, Math.min(close, open.lastIndex + 2_000));
    open.lastIndex = close;
    const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i.exec(m[1]!);
    const raw = decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim();
    if (!raw || raw.startsWith("#")) continue;
    let url: URL;
    try { url = new URL(raw, base); } catch { continue; }
    url.hash = ""; // names a place on the page; it is not part of what is fetched
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.href === own.href || url.href.length > 200) continue;
    const text = htmlToText(inner).slice(0, 80).trim();
    if (text.length < 2 || found.has(url.href) || mayAct(text, url, own)) continue;
    found.set(url.href, { text, url: url.href, score: [...words(text)].filter((w) => about.has(w)).length });
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, MAX_LINKS).map(({ text, url }) => ({ text, url }));
}

const LINK_ON = "\u0001", LINK_OFF = "\u0002"; // no page has these characters in its text
const MENU_LINES = 5; // so many short lines in a row that are nothing but links are a menu, not part of the text

/**
 * The text of a part of a page, with its runs of link-only lines (a list of 60 languages, a sidebar, a share bar) moved behind
 * it (E-1461): read in the page's order they used up the few thousand characters a model is shown before the article began.
 */
function textThenMenus(html: string): { text: string; menus: string } {
  const marked = html.replace(/[\u0001\u0002]/g, "").replace(/<a\b[^<>]*>/gi, LINK_ON).replace(/<\/a\s*>/gi, LINK_OFF);
  const text: string[] = [], menus: string[] = [];
  let run: string[] = [], inLink = false;
  const endRun = () => {
    (run.filter(Boolean).length >= MENU_LINES ? menus : text).push(...run);
    run = [];
  };
  for (const line of htmlToText(marked, { page: true }).split("\n")) {
    let beside = "";
    for (const part of line.split(/([\u0001\u0002])/)) {
      if (part === LINK_ON || part === LINK_OFF) inLink = part === LINK_ON;
      else if (!inLink) beside += part;
    }
    const plain = line.replace(/[\u0001\u0002]/g, "").trim();
    // A long link is a sentence, and a row of a table belongs under its heading.
    if (plain.length <= 80 && !plain.includes(" | ") && !/[\p{L}\p{N}]/u.test(beside)) { run.push(plain); continue; }
    endRun();
    text.push(plain);
  }
  endRun();
  const join = (l: string[]) => l.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: join(text), menus: join(menus) };
}

/** What the page itself calls its main part, and what stands before and after it. */
function mainPart(html: string): { main: string; rest: string } | undefined {
  const open = /<main(?![\w:-])/i.exec(html);
  const close = open ? lowerInPlace(html).lastIndexOf("</main") : -1;
  return open && close > open.index ? { main: html.slice(open.index, close), rest: `${html.slice(0, open.index)}\n${html.slice(close)}` } : undefined;
}

/**
 * A web page as a reader needs it (E-1281, E-1461): its title and own text first, rows of a table on their own lines, then its lists of
 * links, what stands around the main part, its menus and its footer (a phone number is often only there), and the addresses
 * its text links to. Nothing shown on the page is left out. Free models were shown the text without the addresses, so they
 * guessed the next page's and collected 404s. Links are the page's words: untrusted, like the text.
 */
export function pageView(html: string, base: string): { text: string; links: PageLink[] } {
  const clean = cutElements(cutComments(html), NEVER_TEXT).kept;
  const head = cutElements(clean, ["title"]);
  const title = head.removed[0] ? htmlToText(head.removed[0]) : "";
  const { kept, removed } = cutElements(cutElements(head.kept, ["head"]).kept, ["nav", "footer", "select"]);
  const part = mainPart(kept);
  let own = textThenMenus(part?.main ?? kept);
  let rest = "";
  if (part && own.text.length >= 200) rest = htmlToText(part.rest, { page: true });
  else if (part) own = textThenMenus(kept); // an empty shell: the page has its text elsewhere
  const around = removed.map((r) => htmlToText(r));
  return {
    text: [title && !own.text.startsWith(title) ? title : "", own.text, own.menus, rest, ...around].filter(Boolean).join("\n").trim(),
    links: linksOf(part ? `${part.main}${part.rest}` : kept, base, title),
  };
}
