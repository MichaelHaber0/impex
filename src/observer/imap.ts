// A read-only IMAP reader (ADR-0186): mail is observed, never changed. Three layers keep it that way:
//  1. the mailbox is opened with EXAMINE, which the server itself treats as read-only;
//  2. every command passes an allow-list (CAPABILITY, LOGIN, EXAMINE, UID SEARCH, UID FETCH, NOOP, LOGOUT) before it is sent,
//     so STORE, COPY, APPEND, DELETE, EXPUNGE, MOVE and SELECT cannot be written by any caller;
//  3. a FETCH may only name BODY.PEEK[...] parts: BODY[...] and RFC822 would set the \Seen flag.
// One connection per call (TLS on 993 by default), closed with LOGOUT. The password is cut out of every error.
import tls from "node:tls";
import type { Duplex } from "node:stream";
import { isBlockedHost } from "../tools/builtin/fetch-url.ts";
import { scrubSecret } from "./guard.ts";
import { plain } from "./feeds.ts";

export interface ImapAccount { server: string; port: number; user: string; password: string }
export type ImapConnect = (host: string, port: number, signal: AbortSignal) => Promise<Duplex>;

const Q = String.raw`"(?:[^"\\\r\n]|\\.)*"`;
export const IMAP_ALLOWED = new RegExp(String.raw`^(?:CAPABILITY|LOGIN ${Q} ${Q}|EXAMINE ${Q}|UID SEARCH [^\r\n]*|UID FETCH \d+(?:,\d+)* \([^\r\n]*\)|NOOP|LOGOUT)$`);

/** Throws unless this command text is one an observer may send. Exported so the tests can attack it. */
export function assertReadOnlyImap(command: string): void {
  if (/[\r\n]/.test(command) || !IMAP_ALLOWED.test(command)) {
    throw new Error(`Refused: "${command.split(" ").slice(0, 2).join(" ")}" is not a read-only IMAP command.`);
  }
  if (command.startsWith("UID FETCH") && /\bBODY\[|\bRFC822(?!\.SIZE)\b/i.test(command.replace(/BODY\.PEEK\[/gi, "PEEK["))) {
    throw new Error("Refused: FETCH must use BODY.PEEK so reading never marks mail as seen.");
  }
}

const quote = (s: string): string => {
  if (/[\r\n\0]/.test(s)) throw new Error("A line break or NUL cannot be part of an IMAP value.");
  return `"${s.replace(/[\\"]/g, "\\$&")}"`;
};

const defaultConnect: ImapConnect = (host, port, signal) => new Promise((resolve, reject) => {
  if (isBlockedHost(host)) return reject(new Error("The mail server must be a public address."));
  const socket = tls.connect({ host, port, servername: host }, () => resolve(socket));
  socket.once("error", reject);
  signal.addEventListener("abort", () => socket.destroy(new Error("The mail server did not answer in time.")), { once: true });
});

export interface MailHeader { uid: number; from: string; subject: string; date: string; seen: boolean }

/** An encoded-word ("=?utf-8?B?...?=") in a header, decoded. */
export function decodeWords(s: string): string {
  // Whitespace between two encoded words is not part of the text; whitespace after the last one is.
  return s.replace(/(\?=)\s+(?==\?)/g, "$1").replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (_, charset: string, enc: string, text: string) => {
    try {
      const bytes = enc.toLowerCase() === "b" ? Buffer.from(text, "base64") : Buffer.from(text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
      return new TextDecoder(/^utf-?8$/i.test(charset) ? "utf-8" : "latin1").decode(bytes);
    } catch { return text; }
  });
}

/** Split a raw tagged response into its FETCH items, honouring {n} literals. */
function fetchItems(raw: Buffer): Array<{ head: string; literal?: Buffer }> {
  const items: Array<{ head: string; literal?: Buffer }> = [];
  let at = 0;
  while (at < raw.length) {
    const eol = raw.indexOf("\r\n", at);
    if (eol < 0) break;
    const line = raw.subarray(at, eol).toString("latin1");
    at = eol + 2;
    if (!/^\* \d+ FETCH/i.test(line)) continue;
    const lit = /\{(\d+)\}$/.exec(line);
    if (lit) {
      const n = Number(lit[1]);
      items.push({ head: line, literal: raw.subarray(at, at + n) });
      at += n;
      const end = raw.indexOf("\r\n", at);
      at = end < 0 ? raw.length : end + 2;
    } else items.push({ head: line });
  }
  return items;
}

/** A header value as one short line of text: no control characters, an address's <angle brackets> kept. */
const clean = (s: string, max: number): string => { const t = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

export function parseHeaders(raw: Buffer): MailHeader[] {
  const out: MailHeader[] = [];
  for (const { head, literal } of fetchItems(raw)) {
    const uid = /\bUID (\d+)/i.exec(head)?.[1];
    if (!uid || !literal) continue;
    const flags = /\bFLAGS \(([^)]*)\)/i.exec(head)?.[1] ?? "";
    const text = literal.toString("utf8").replace(/\r?\n[ \t]+/g, " ");
    const field = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, "im").exec(text)?.[1]?.trim() ?? "";
    out.push({ uid: Number(uid), from: clean(decodeWords(field("From")), 120), subject: clean(decodeWords(field("Subject")), 200), date: clean(field("Date"), 40), seen: /\\Seen/i.test(flags) });
  }
  return out;
}

export function parseBody(raw: Buffer): string {
  const item = fetchItems(raw).find((i) => i.literal);
  if (!item?.literal) return "";
  let text = item.literal.toString("utf8");
  // A body that is quoted-printable or base64 is readable only after decoding; the part headers say which.
  if (/content-transfer-encoding:\s*base64/i.test(text)) {
    const [, , body = ""] = /^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(text) ?? [];
    const b64 = body.replace(/--[\w'()+,./:=?-]+/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
    if (b64.length >= 8) text = Buffer.from(b64, "base64").toString("utf8");
  } else {
    text = text.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
  return plain(text.replace(/^Content-[^\n]*$/gim, " ").replace(/^--[\w'()+,./:=?-]+$/gm, " "), 1500);
}

/** Position just after the tagged completion line of `tag`, or -1 while the response is incomplete. Literals are skipped. */
function completeAt(buf: Buffer, tag: string): number {
  let at = 0;
  while (at < buf.length) {
    const eol = buf.indexOf("\r\n", at);
    if (eol < 0) return -1;
    const line = buf.subarray(at, eol).toString("latin1");
    if (line.startsWith(`${tag} `)) return eol + 2;
    const lit = /\{(\d+)\}$/.exec(line);
    at = eol + 2 + (lit ? Number(lit[1]) : 0);
    if (lit && at > buf.length) return -1;
  }
  return -1;
}

export interface ImapSession {
  /** Opens the mailbox read-only. */
  examine(mailbox: string): Promise<void>;
  search(criteria: string): Promise<number[]>;
  headers(uids: number[]): Promise<MailHeader[]>;
  body(uid: number, maxBytes: number): Promise<string>;
}

export async function withImap<T>(account: ImapAccount, signal: AbortSignal, work: (s: ImapSession) => Promise<T>, connect: ImapConnect = defaultConnect): Promise<T> {
  const guard = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  const socket = await connect(account.server, account.port, guard);
  let buf: Buffer = Buffer.alloc(0);
  let wake: (() => void) | undefined;
  let failure: Error | undefined;
  socket.on("data", (d: Buffer) => { buf = Buffer.concat([buf, d]); wake?.(); });
  socket.on("error", (e) => { failure = e; wake?.(); });
  socket.on("close", () => { failure ??= new Error("The mail server closed the connection."); wake?.(); });
  guard.addEventListener("abort", () => socket.destroy(), { once: true });
  const waitFor = async (done: () => number): Promise<Buffer> => {
    for (;;) {
      const end = done();
      if (end >= 0) { const out = buf.subarray(0, end); buf = buf.subarray(end); return out; }
      if (failure) throw failure;
      if (guard.aborted) throw new Error("The mail server did not answer in time.");
      await new Promise<void>((r) => { wake = r; });
    }
  };
  let n = 0;
  const run = async (command: string): Promise<Buffer> => {
    assertReadOnlyImap(command);
    const tag = `o${++n}`;
    socket.write(`${tag} ${command}\r\n`);
    const raw = await waitFor(() => completeAt(buf, tag));
    const last = raw.toString("latin1").trimEnd().split("\r\n").at(-1) ?? "";
    if (!new RegExp(`^${tag} OK`, "i").test(last)) throw new Error(scrubSecret(`The mail server refused ${command.split(" ")[0]}: ${last.replace(`${tag} `, "").slice(0, 160)}`, account.password));
    return raw;
  };
  try {
    await waitFor(() => { const i = buf.indexOf("\r\n"); return i < 0 ? -1 : i + 2; }); // the greeting
    await run(`LOGIN ${quote(account.user)} ${quote(account.password)}`);
    return await work({
      async examine(mailbox) { await run(`EXAMINE ${quote(mailbox)}`); },
      async search(criteria) {
        const raw = (await run(`UID SEARCH ${criteria}`)).toString("latin1");
        return (/^\* SEARCH ?(.*)$/m.exec(raw)?.[1] ?? "").split(/\s+/).filter(Boolean).map(Number).filter(Number.isInteger);
      },
      async headers(uids) {
        if (!uids.length) return [];
        return parseHeaders(await run(`UID FETCH ${uids.join(",")} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`));
      },
      async body(uid, maxBytes) {
        return parseBody(await run(`UID FETCH ${uid} (UID BODY.PEEK[TEXT]<0.${Math.max(200, Math.min(maxBytes, 20_000))}>)`));
      },
    });
  } catch (e) {
    throw new Error(scrubSecret(e instanceof Error ? e.message : String(e), account.password));
  } finally {
    // LOGOUT is flushed before the socket closes; a server that never hangs up is cut off after two seconds.
    try { socket.end(`o${++n} LOGOUT\r\n`); } catch { /* already closed */ }
    setTimeout(() => socket.destroy(), 2000).unref();
  }
}

const DAYS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The SEARCH criteria for a mail question: only what the tool offers, every value quoted. */
export function imapCriteria(o: { unread?: boolean; from?: string; subject?: string; since?: string }): string {
  const parts: string[] = [];
  if (o.unread) parts.push("UNSEEN");
  if (o.from) parts.push(`FROM ${quote(o.from.slice(0, 100))}`);
  if (o.subject) parts.push(`SUBJECT ${quote(o.subject.slice(0, 100))}`);
  if (o.since) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.since);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error('Give "since" as YYYY-MM-DD.');
    parts.push(`SINCE ${Number(m[3])}-${DAYS[Number(m[2]) - 1]}-${m[1]}`);
  }
  return parts.length ? parts.join(" ") : "ALL";
}
