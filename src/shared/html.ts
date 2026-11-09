// HTML → plain text for web pages (one line) and email (paragraphs kept). No dependency, no DOM:
// good enough for reading, not a sanitizer — the result is still untrusted text.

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

/** `lines: true` keeps line and paragraph breaks (email); otherwise all whitespace collapses (web pages). */
export function htmlToText(html: string, opts: { lines?: boolean } = {}): string {
  let s = html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(opts.lines ? /<head\b[\s\S]*?<\/head\s*>/gi : /$^/, " ") // email: the head is never text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(?:b|i|em|strong|span|a|u|small|code|mark|sup|sub|abbr|wbr|font)\b[^>]*>/gi, ""); // inline: no gap
  if (!opts.lines) return decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  s = s
    .replace(/\s*\n\s*/g, " ") // source line breaks are not text breaks in HTML
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|ul|ol)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(s)
    .split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
