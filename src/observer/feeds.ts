// RSS, Atom and iCalendar readers for observer feeds (ADR-0186). No dependency: feeds are small, regular text. The text of
// a feed is written by others, so everything returned is plain text with markup removed, cut to a length, and the tool
// that returns it marks its output untrusted.

export interface FeedItem {
  kind: "article" | "event" | "task";
  title: string;
  /** ISO date or date-time as the feed gave it (events: start; tasks: due; articles: published). */
  when?: string;
  end?: string;
  link?: string;
  where?: string;
  text?: string;
  status?: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
export function plain(s: string, max = 400): string {
  const noCdata = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  // Entities are decoded first so that an escaped tag ("&lt;p&gt;") is removed like a real one.
  const text = decodeEntities(decodeEntities(noCdata)).replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function tag(block: string, name: string): string | undefined {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m?.[1];
}

export function parseXmlFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const b = m[1]!;
    const title = tag(b, "title"), link = tag(b, "link"), date = tag(b, "pubDate") ?? tag(b, "dc:date"), body = tag(b, "description") ?? tag(b, "content:encoded");
    items.push({ kind: "article", title: plain(title ?? "(no title)", 200), ...(date ? { when: isoOf(plain(date)) } : {}), ...(link ? { link: plain(link, 500) } : {}), ...(body ? { text: plain(body) } : {}) });
  }
  for (const m of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    const b = m[1]!;
    const title = tag(b, "title"), date = tag(b, "updated") ?? tag(b, "published"), body = tag(b, "summary") ?? tag(b, "content");
    const link = /<link\b[^>]*\bhref=["']([^"']+)["']/i.exec(b)?.[1];
    items.push({ kind: "article", title: plain(title ?? "(no title)", 200), ...(date ? { when: isoOf(plain(date)) } : {}), ...(link ? { link: decodeEntities(link) } : {}), ...(body ? { text: plain(body) } : {}) });
  }
  return items;
}

function isoOf(s: string): string {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : s;
}

/** An iCalendar date value ("20261214T090000Z", "20261214", with or without a TZID) as ISO text. Floating times stay floating. */
function icsDate(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(value.trim());
  if (!m) return value;
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ?? ""}`;
}

export function parseIcs(text: string): FeedItem[] {
  // Unfold: a line that starts with a space or tab continues the one before it.
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const items: FeedItem[] = [];
  let current: Record<string, string> | undefined;
  let type = "";
  for (const line of lines) {
    const begin = /^BEGIN:(VEVENT|VTODO)$/i.exec(line);
    if (begin) { current = {}; type = begin[1]!.toUpperCase(); continue; }
    if (/^END:(VEVENT|VTODO)$/i.test(line) && current) {
      const when = type === "VTODO" ? current.DUE ?? current.DTSTART : current.DTSTART;
      const e: FeedItem = { kind: type === "VTODO" ? "task" : "event", title: plain(unescapeIcs(current.SUMMARY ?? "(no title)"), 200) };
      if (when) e.when = icsDate(when);
      if (current.DTEND) e.end = icsDate(current.DTEND);
      if (current.LOCATION) e.where = plain(unescapeIcs(current.LOCATION), 200);
      if (current.URL) e.link = current.URL;
      if (current.DESCRIPTION) e.text = plain(unescapeIcs(current.DESCRIPTION));
      if (current.STATUS) e.status = current.STATUS.toLowerCase();
      items.push(e);
      current = undefined;
      continue;
    }
    if (!current) continue;
    const m = /^([A-Z-]+)(?:;[^:]*)?:(.*)$/i.exec(line);
    if (m) current[m[1]!.toUpperCase()] = m[2]!;
  }
  return items;
}
const unescapeIcs = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");

export function parseFeed(text: string): FeedItem[] {
  if (/BEGIN:VCALENDAR/i.test(text)) return parseIcs(text);
  if (/<(?:rss|feed|rdf:RDF)\b/i.test(text)) return parseXmlFeed(text);
  throw new Error("That address did not return an RSS, Atom or iCalendar feed.");
}

/** Events and tasks starting from `from` (an ISO instant) on, soonest first; articles newest first. Date-only values count as that day. */
export function selectItems(items: FeedItem[], o: { from?: string; limit: number }): FeedItem[] {
  const keyOf = (i: FeedItem) => (i.when ? Date.parse(i.when.length === 10 ? `${i.when}T23:59:59Z` : i.when.endsWith("Z") || /[+-]\d\d:\d\d$/.test(i.when) ? i.when : `${i.when}Z`) : NaN);
  const dated = items.filter((i) => i.kind !== "article");
  const articles = items.filter((i) => i.kind === "article").sort((a, b) => (Date.parse(b.when ?? "") || 0) - (Date.parse(a.when ?? "") || 0));
  const from = o.from ? Date.parse(o.from) : undefined;
  const upcoming = dated.filter((i) => from === undefined || !Number.isFinite(keyOf(i)) || keyOf(i) >= from).sort((a, b) => (keyOf(a) || Infinity) - (keyOf(b) || Infinity));
  return [...upcoming, ...articles].slice(0, o.limit);
}

export function renderItems(items: FeedItem[]): string {
  if (!items.length) return "Nothing in the feed matches.";
  return items.map((i) => {
    const head = i.kind === "article" ? `- ${i.when?.slice(0, 10) ?? "?"} ${i.title}` : `- ${i.kind === "task" ? "due" : "at"} ${i.when ?? "?"}${i.end ? ` to ${i.end}` : ""}: ${i.title}${i.status ? ` [${i.status}]` : ""}`;
    return `${head}${i.where ? ` (${i.where})` : ""}${i.link ? ` ${i.link}` : ""}${i.text ? `\n    ${i.text}` : ""}`;
  }).join("\n");
}
