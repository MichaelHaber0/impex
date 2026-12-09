// A small, defensive MIME reader for inbound mail (ADR-0171). No dependency, no I/O. It never trusts the message: depth,
// part count, header size and decoded size are all capped, an unreadable part becomes a "problem" note, never an
// exception for the caller, and nothing is executed or fetched. HTML is returned raw here; sanitize.ts makes it safe.

export interface Addr { address: string; name: string }
export interface ParsedAttachment { name: string; type: string; bytes: Buffer; inline: boolean; cid?: string }
export interface ParsedMail {
  /** Header values, unfolded and decoded, by lower-case name. */
  headers: Map<string, string[]>;
  from: Addr | undefined;
  to: Addr[];
  cc: Addr[];
  replyTo: Addr | undefined;
  subject: string;
  messageId: string | undefined;
  inReplyTo: string | undefined;
  references: string[];
  date: number | undefined;
  text: string;
  html: string;
  attachments: ParsedAttachment[];
  /** Something was cut off or skipped (size, depth, part count). */
  truncated: boolean;
  problems: string[];
}

export interface MimeLimits { maxDepth: number; maxParts: number; maxHeaderBytes: number; maxTextChars: number; maxHtmlChars: number; maxAttachmentBytes: number; maxAttachments: number }
export const DEFAULT_MIME_LIMITS: MimeLimits = { maxDepth: 6, maxParts: 60, maxHeaderBytes: 64 * 1024, maxTextChars: 200_000, maxHtmlChars: 400_000, maxAttachmentBytes: 10 * 1024 * 1024, maxAttachments: 20 };

const SEP = /\r?\n\r?\n/;

function splitHead(buf: Buffer, maxHeader: number): { head: string; body: Buffer; tooBig: boolean } {
  // Latin-1 keeps every byte as one char, so offsets in the string are offsets in the buffer.
  const window = buf.subarray(0, Math.min(buf.length, maxHeader + 4)).toString("latin1");
  const m = SEP.exec(window);
  if (!m) return { head: window.slice(0, maxHeader), body: Buffer.alloc(0), tooBig: buf.length > maxHeader };
  return { head: window.slice(0, m.index), body: buf.subarray(m.index + m[0].length), tooBig: false };
}

function unfold(head: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) { out[out.length - 1]![1] += ` ${line.trim()}`; continue; }
    const i = line.indexOf(":");
    if (i < 1 || /[\s\u0000-\u001f]/.test(line.slice(0, i))) continue;
    out.push([line.slice(0, i).toLowerCase(), line.slice(i + 1).trim()]);
  }
  return out;
}

function charsetDecode(bytes: Buffer, charset: string | undefined): string {
  const label = (charset ?? "utf-8").trim().replace(/^"|"$/g, "").toLowerCase();
  try { return new TextDecoder(label === "us-ascii" || label === "ascii" ? "windows-1252" : label, { fatal: false }).decode(bytes); }
  catch { return bytes.toString("utf8"); }
}

function qpDecode(text: string, header = false): Buffer {
  const s = (header ? text.replace(/_/g, " ") : text.replace(/=\r?\n/g, "")).replace(/[ \t]+(\r?\n)/g, "$1");
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 61 /* = */ && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else if (c < 256) out.push(c);
    else for (const b of Buffer.from(s[i]!, "utf8")) out.push(b);
  }
  return Buffer.from(out);
}

/** RFC 2047 encoded words in a header value (`=?utf-8?B?...?=`). */
export function decodeWords(value: string): string {
  const joined = value.replace(/(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?)/g, "$1");
  return joined.replace(/=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g, (_all, cs: string, enc: string, data: string) => {
    try {
      const bytes = enc.toLowerCase() === "b" ? Buffer.from(data, "base64") : qpDecode(data, true);
      return charsetDecode(bytes, cs.split("*")[0]);
    } catch { return data; }
  }).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

interface Typed { value: string; params: Record<string, string> }

function typed(header: string | undefined): Typed {
  const parts: string[] = [];
  let cur = "", quoted = false;
  for (const ch of header ?? "") {
    if (ch === '"') quoted = !quoted;
    if (ch === ";" && !quoted) { parts.push(cur); cur = ""; } else cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  const cont = new Map<string, string[]>();
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq < 1) continue;
    let key = p.slice(0, eq).trim().toLowerCase();
    let val = p.slice(eq + 1).trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1");
    const star = /^(.+?)\*(\d+)?(\*)?$/.exec(key);
    if (star) {
      key = star[1]!;
      if (star[3] || !star[2]) { // RFC 2231 extended value: charset'lang'%xx
        const m = /^([^']*)'[^']*'(.*)$/s.exec(val);
        if (m) val = charsetDecode(Buffer.from(m[2]!.replace(/%([0-9a-f]{2})/gi, (_a, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1"), m[1] || "utf-8");
      }
      if (star[2]) { cont.set(key, [...(cont.get(key) ?? []), `${star[2]}\u0000${val}`]); continue; }
    }
    params[key] = val;
  }
  for (const [key, list] of cont) {
    params[key] = list.sort((a, b) => Number(a.split("\u0000")[0]) - Number(b.split("\u0000")[0])).map((x) => x.split("\u0000")[1]).join("");
  }
  return { value: parts[0]!.trim().toLowerCase(), params };
}

function transferDecode(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "base64": return Buffer.from(body.toString("latin1").replace(/[^A-Za-z0-9+/=_-]/g, ""), "base64");
    case "quoted-printable": return qpDecode(body.toString("latin1"));
    default: return body;
  }
}

/** One address list (`a@b, "N, M" <c@d>`): addresses that are not plain are dropped. */
export function parseAddressList(value: string | undefined): Addr[] {
  if (!value) return [];
  const items: string[] = [];
  let cur = "", quoted = false, angle = 0, comment = 0;
  for (const ch of value) {
    if (ch === '"' && !comment) quoted = !quoted;
    else if (!quoted && ch === "(") comment++;
    else if (!quoted && ch === ")" && comment) comment--;
    else if (!quoted && !comment && ch === "<") angle++;
    else if (!quoted && !comment && ch === ">") angle = Math.max(0, angle - 1);
    if ((ch === "," || ch === ";") && !quoted && !angle && !comment) { items.push(cur); cur = ""; } else cur += ch;
  }
  items.push(cur);
  const out: Addr[] = [];
  for (const item of items.slice(0, 100)) {
    const angled = /<([^<>]*)>/.exec(item);
    const bare = angled ? angled[1]! : item.replace(/\([^)]*\)/g, "").replace(/"[^"]*"/g, "").trim();
    const address = bare.trim().replace(/^mailto:/i, "").toLowerCase();
    if (!/^[a-z0-9._%+'!#$&*/=?^`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(address)) continue;
    const name = angled ? decodeWords(item.slice(0, angled.index).trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1")).trim().slice(0, 120) : "";
    out.push({ address, name });
  }
  return out;
}

const angleIds = (v: string | undefined) => (v?.match(/<[^<>\s]{1,300}>/g) ?? []).map((s) => s.slice(1, -1));

function parseDate(v: string | undefined): number | undefined {
  const t = v ? Date.parse(v.replace(/\([^)]*\)/g, "")) : NaN;
  return Number.isFinite(t) ? t : undefined;
}

export function parseMime(raw: Buffer, limits: MimeLimits = DEFAULT_MIME_LIMITS): ParsedMail {
  const problems: string[] = [];
  const text: string[] = [];
  const html: string[] = [];
  const attachments: ParsedAttachment[] = [];
  let truncated = false;
  let parts = 0;
  let textChars = 0, htmlChars = 0;

  const top = splitHead(raw, limits.maxHeaderBytes);
  if (top.tooBig) { problems.push("header-too-large"); truncated = true; }
  const headers = new Map<string, string[]>();
  for (const [k, v] of unfold(top.head)) headers.set(k, [...(headers.get(k) ?? []), decodeWords(v)]);
  const raw1 = (name: string) => unfold(top.head).find(([k]) => k === name)?.[1];

  function walk(head: [string, string][], body: Buffer, depth: number) {
    if (++parts > limits.maxParts) { if (parts === limits.maxParts + 1) { problems.push("too-many-parts"); truncated = true; } return; }
    const get = (n: string) => head.find(([k]) => k === n)?.[1];
    const type = typed(get("content-type") ?? "text/plain");
    const disp = typed(get("content-disposition"));
    if (type.value.startsWith("multipart/")) {
      const boundary = type.params.boundary;
      if (!boundary || depth >= limits.maxDepth) { problems.push(boundary ? "too-deep" : "no-boundary"); truncated = true; return; }
      const bodyText = body.toString("latin1");
      const open = `--${boundary}`;
      const pieces: string[] = [];
      let from = bodyText.indexOf(open);
      while (from !== -1) {
        const lineEnd = bodyText.indexOf("\n", from);
        if (lineEnd === -1) break;
        const marker = bodyText.slice(from + open.length, lineEnd).trim();
        if (marker.startsWith("--")) break;
        let next = bodyText.indexOf(`\n${open}`, lineEnd);
        if (next === -1) next = bodyText.length;
        pieces.push(bodyText.slice(lineEnd + 1, next).replace(/\r$/, ""));
        from = next >= bodyText.length ? -1 : next + 1;
      }
      for (const piece of pieces) {
        const sub = splitHead(Buffer.from(piece, "latin1"), limits.maxHeaderBytes);
        walk(unfold(sub.head).map(([k, v]) => [k, v]), sub.body, depth + 1);
        if (parts > limits.maxParts) break;
      }
      return;
    }
    const decoded = transferDecode(body, get("content-transfer-encoding"));
    const filename = disp.params.filename ?? type.params.name;
    const attachmentLike = disp.value === "attachment" || Boolean(filename) || !/^text\/(plain|html)$/.test(type.value);
    if (!attachmentLike) {
      const str = charsetDecode(decoded, type.params.charset);
      if (type.value === "text/html") {
        const room = limits.maxHtmlChars - htmlChars;
        if (str.length > room) truncated = true;
        if (room > 0) { html.push(str.slice(0, room)); htmlChars += Math.min(str.length, room); }
      } else {
        const room = limits.maxTextChars - textChars;
        if (str.length > room) truncated = true;
        if (room > 0) { text.push(str.slice(0, room)); textChars += Math.min(str.length, room); }
      }
      return;
    }
    if (attachments.length >= limits.maxAttachments) { problems.push("too-many-attachments"); truncated = true; return; }
    if (decoded.length > limits.maxAttachmentBytes) { problems.push("attachment-too-large"); truncated = true; return; }
    const cid = get("content-id")?.match(/<([^<>]+)>/)?.[1];
    attachments.push({
      name: decodeWords(filename ?? "").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 150),
      type: type.value.slice(0, 100) || "application/octet-stream", bytes: decoded, inline: disp.value === "inline", ...(cid ? { cid } : {}),
    });
  }

  walk(unfold(top.head), top.body, 0);

  const from = parseAddressList(headers.get("from")?.[0])[0];
  const refs = angleIds(headers.get("references")?.join(" "));
  return {
    headers, from, to: parseAddressList(headers.get("to")?.join(",")), cc: parseAddressList(headers.get("cc")?.join(",")),
    replyTo: parseAddressList(headers.get("reply-to")?.[0])[0],
    subject: (headers.get("subject")?.[0] ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    messageId: angleIds(raw1("message-id"))[0], inReplyTo: angleIds(raw1("in-reply-to"))[0], references: refs.slice(-50),
    date: parseDate(headers.get("date")?.[0]),
    // multipart/alternative carries the same text twice: the plain part is the text; HTML only fills in when there is none.
    text: text.join("\n\n"), html: html.join("\n"),
    attachments, truncated, problems,
  };
}
