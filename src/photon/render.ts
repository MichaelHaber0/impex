// IMPEX's replies are written for screens that render Markdown. iMessage shows plain text, so asterisks, pound signs,
// tables and HTML would arrive as clutter. This turns a reply into readable plain text with the same meaning, and a
// reply too long for a few messages into a short message plus the full text as a file (ADR-0145).

import { atCopyBlocks, withoutDownloadLinks } from "../shared/reply-files.ts";

/**
 * Markdown and simple HTML to plain iMessage text. Code keeps its content; links keep their address, except a download: the file itself follows. Whoever writes to a model
 * can have it answer anything, so every pattern here ends after a bounded look ahead: "# a", 6,000 spaces and an "x" took
 * 30 seconds, and nobody else on the line got an answer meanwhile (E-1749).
 */
export function toPlainText(input: string): string {
  // Code, URLs and addresses are set aside first so no rule below can change them (a URL's "__x__" stays as it is).
  const kept: string[] = [];
  const keep = (value: string) => { kept.push(value); return `\u0000${kept.length - 1}\u0000`; };
  const TAGS = "a|b|i|u|s|em|strong|p|div|span|li|ul|ol|h[1-6]|code|pre|small|sup|sub|table|thead|tbody|tr|td|th|blockquote|br|hr|img|font|center|mark|del|ins";
  let text = withoutDownloadLinks(input.replaceAll("\u0000", "").replace(/\r\n?/g, "\n"))
    .replace(/```[^\n`]*\n([\s\S]*?)```/g, (_m, code: string) => keep(code.replace(/\n$/, "")))
    .replace(/`([^`\n]+)`/g, (_m, code: string) => keep(code))
    .replace(/<(https?:\/\/[^\s<>]+)>/gi, (_m, url: string) => keep(url))
    .replace(/<([^\s<>@]+@[^\s<>@]+\.[a-z]{2,})>/gi, (_m, mail: string) => keep(mail))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote)>/gi, "\n")
    .replace(/<a\s([^<>]*)>([^<\n]*(?:<(?!\/?a\b)[^<\n]*)*)<\/a>/gi, (all, attributes: string, label: string) => {
      const href = /(?:^|\s)href="([^"]+)"/i.exec(attributes)?.[1];
      return !href ? all : label && label !== href ? `${label}: ${keep(href)}` : keep(href);
    })
    .replace(new RegExp(`</?(?:${TAGS})(?:\\s[^<>]*)?/?>`, "gi"), "")
    .replace(/!\[([^[\]]*)\]\(([^)\s]{1,2000})(?:\s[^)]{0,500})?\)/g, (_m, alt: string, url: string) => alt ? `${alt}: ${keep(url)}` : keep(url))
    // A download of IMPEX's own window: no address a phone can open, and the file goes along as an attachment (E-1424).
    .replace(/\[([^[\]]+)\]\(\/v1\/artifacts\/[a-f0-9-]{36}\)/g, "$1")
    .replace(/\[([^[\]]+)\]\(([^)\s]{1,2000})(?:\s[^)]{0,500})?\)/g, (_m, label: string, url: string) => label === url ? keep(url) : `${label}: ${keep(url)}`)
    .replace(/\bhttps?:\/\/[^\s<>\u0000]+[^\s<>\u0000.,;:!?)]/gi, (url) => keep(url))
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&"); // last, so "&amp;lt;" stays "&lt;"

  const lines: string[] = [];
  for (const raw of text.split("\n")) {
    let line = raw;
    const row = line.trim();
    if (row.includes("|") && /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/.test(row)) continue; // table separator row
    if (/^\|.*\|$/.test(row)) line = row.slice(1, -1).split("|").map((c) => c.trim()).filter(Boolean).join(" · ");
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) { lines.push(""); continue; } // horizontal rule
    const heading = /^\s{0,3}#{1,6}(?=\s)/.exec(line)?.[0];
    if (heading) line = line.slice(heading.length).trim().replace(/(?<!#)#+$/, "").trimEnd();
    line = line
      .replace(/^(\s*)[-*+]\s+\[( |x|X)\]\s+/, (_m, sp: string, done: string) => `${sp}${done.trim() ? "☑" : "☐"} `)
      .replace(/^(\s*)[-*+]\s+/, "$1• ")
      .replace(/^\s{0,3}>(?:\s|$)/, "") // "> quote", not ">5 GB"
      .replace(/(^|[^\w*])(\*\*|__)(?=\S)(.{1,1000}?)(?<=\S)\2(?![\w*])/g, "$1$3")
      .replace(/(^|[\s(])([*_])(?=\S)(.{1,1000}?)(?<=\S)\2(?=[\s).,!?:;]|$)/g, "$1$3")
      .replace(/~~(.+?)~~/g, "$1");
    lines.push(line.trimEnd());
  }
  return lines.join("\n")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface RenderedReply {
  /** Text messages to send, in order. */
  messages: string[];
  /** The complete reply as a file, when it is too long for `maxMessages` messages. */
  file?: { name: string; text: string };
}

/** Splits on paragraph, then line, then sentence boundaries; never over `limit` characters. */
export function splitPlain(text: string, limit: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.search(/[.!?]\s[^.!?]*$/) + 1, window.lastIndexOf(" ")]
      .find((i) => i > limit / 2) ?? limit;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Plans how a reply goes out: up to `maxMessages` plain messages, or, for a longer reply, its opening as one message
 * and the complete text as a .txt attachment, so nothing is lost and the thread is not flooded.
 */
export function renderReply(reply: string, opts: { limit?: number; maxMessages?: number; fileName?: string } = {}): RenderedReply {
  const limit = opts.limit ?? 3000;
  const maxMessages = opts.maxMessages ?? 3;
  const pieces = atCopyBlocks(reply.replace(/\r\n?/g, "\n"));
  const copies = pieces.filter((p) => p.copy).length;
  const parts = pieces.flatMap((p) => splitPlain(p.copy ? p.text : toPlainText(p.text), limit));
  if (parts.length <= maxMessages + 2 * copies) return { messages: parts };
  const plain = toPlainText(reply);
  const opening = splitPlain(plain, Math.min(limit, 700))[0]!;
  return {
    messages: [`${opening}\n\nThe full reply is in the attached file.`],
    file: { name: opts.fileName ?? "IMPEX reply.txt", text: plain },
  };
}
