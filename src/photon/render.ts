// IMPEX's replies are written for screens that render Markdown. iMessage shows plain text, so asterisks, pound signs,
// tables and HTML would arrive as clutter. This turns a reply into readable plain text with the same meaning, and a
// reply too long for a few messages into a short message plus the full text as a file (ADR-0145).

/** Markdown and simple HTML to plain iMessage text. Code keeps its content; links keep their address. */
export function toPlainText(input: string): string {
  const fences: string[] = [];
  let text = input.replace(/\r\n?/g, "\n")
    // Fenced code: kept verbatim (protected from the rules below).
    .replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code: string) => { fences.push(code.replace(/\n$/, "")); return `\u0000${fences.length - 1}\u0000`; })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_m, href: string, label: string) => label && label !== href ? `${label}: ${href}` : href)
    .replace(/<[^>\n]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");

  const lines: string[] = [];
  for (const raw of text.split("\n")) {
    let line = raw;
    if (line.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) continue; // table separator row
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()).filter(Boolean).join(" · ");
    }
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) { lines.push(""); continue; } // horizontal rule
    line = line
      .replace(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/, "$1")
      .replace(/^(\s*)[-*+]\s+\[( |x|X)\]\s+/, (_m, sp: string, done: string) => `${sp}${done.trim() ? "☑" : "☐"} `)
      .replace(/^(\s*)[-*+]\s+/, "$1• ")
      .replace(/^\s{0,3}>\s?/, "")
      .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_m, alt: string, url: string) => alt ? `${alt}: ${url}` : url)
      .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_m, label: string, url: string) => label === url ? url : `${label}: ${url}`)
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(^|[\s(])([*_])(?=\S)(.+?)(?<=\S)\2(?=[\s).,!?:;]|$)/g, "$1$3")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/`([^`\n]+)`/g, "$1");
    lines.push(line.replace(/[ \t]+$/, ""));
  }
  text = lines.join("\n")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => fences[Number(i)] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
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
  const plain = toPlainText(reply);
  if (!plain) return { messages: [] };
  const parts = splitPlain(plain, limit);
  if (parts.length <= maxMessages) return { messages: parts };
  const opening = splitPlain(plain, Math.min(limit, 700))[0]!;
  return {
    messages: [`${opening}\n\nThe full reply is in the attached file.`],
    file: { name: opts.fileName ?? "IMPEX reply.txt", text: plain },
  };
}
