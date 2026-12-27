import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import type { LogLevel } from "../config/index.ts";

// Well-known API key and token shapes, so a key pasted into a chat never lands in a log or task record
// (2026-11-25: a Pollinations sk_ key Michael pasted was kept in data/tasks.jsonl).
export const KEY_PATTERNS = [
  /sk-ant-(?:[a-z]+\d*-[\w.~+/=-]{40,}|[\w-]+)/g, /gsk_\w+/g,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, // OpenAI and look-alikes
  /\bsk_[A-Za-z0-9]{20,}/g, // Pollinations and others
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /\bnvapi-[\w-]{20,}/g, /\bcsk-\w{20,}/g, /\bhf_[A-Za-z0-9]{30,}/g, /\bxkeysib-[\w-]{20,}/g,
  /\bAIza[\w-]{30,}/g, // Google
  /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{16,}/g, /\bgithub_pat_\w{16,}/g,
  /\bxox[abpr]-[\w-]{10,}/g, // Slack
  /\b\d{8,10}:AA[\w-]{30,}/g, // Telegram bot token
];
// "my password is Secret1!": a password said in plain words (audit B-11: one sat in data/tasks.jsonl). Only for what is
// written to disk, not for the Telegram key-paste check, because "the password is wrong" is a normal message. The value
// must hold a digit or symbol, so "password is required" stays readable.
const PASSWORD_WORDS = /\b(pass(?:word|wd|phrase)?|pwd)(\s*(?:is|are|was|=|:)\s*)(["']?)(?=[^\s"',;]*[\d!@#$%^&*_+=~-])[^\s"',;]{6,}\3/gi;
// "the API key is 9f8e...": a credential named in words, followed by a long token (the shapes above miss unknown issuers).
const NAMED_TOKEN = /\b(?:api[ _-]?key|access[ _-]?key|secret(?:[ _-]?key)?|client[ _-]?secret|token|bearer)\b\s*(?:is|was|=|:)?\s*\\?["']?([A-Za-z0-9_\-./+=]{16,})/gi; // \" too: a call's arguments are JSON text
// For memory only: a password named as one. Not "pass" alone: a boarding pass, a ski pass or a gate pass is not a
// secret (review 2026-12-02).
const MEMORY_PASSWORD = /\b(?:password|passwd|passphrase|pwd)\s*(?:is|are|was|=|:)\s*["']?(?=[^\s"',;]*[\d!@#$%^&*_+=~-])[^\s"',;]{6,}/i;
/** A value that looks generated, not written: mixed case and digits, or a long run with no word separators. */
const looksRandom = (v: string) => (/[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v)) || (/\d/.test(v) && /^[A-Za-z0-9+/=]{24,}$/.test(v));
/**
 * The text holds a credential: a key of a known shape, a password said in words, or a generated-looking token named
 * as a key or secret. Such text never goes into general memory (ADR-0094): memory is sent with prompts and synced to
 * the server. "The secret: project-2026-codename-phoenix" is a code name, not a credential.
 */
export function containsCredential(text: string): boolean {
  if (KEY_PATTERNS.some((p) => text.match(p) !== null) || MEMORY_PASSWORD.test(text) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) return true;
  for (const m of text.matchAll(NAMED_TOKEN)) if (looksRandom(m[1]!)) return true;
  return false;
}
/**
 * The passwords and tokens a text names as such, as they are written in it. A ski pass, a gate pass or a bus pass is none (review
 * 2026-12-02): "pass" alone counts only as a label with something generated-looking behind it ("pass: Tr0ub4dor").
 */
export function namedSecrets(text: string): string[] {
  const said = [...text.matchAll(PASSWORD_WORDS)].flatMap((m) => {
    const value = m[0].slice(m[1]!.length + m[2]!.length).replace(/^["']|["']$/g, "").replace(/[.!?]+$/, "");
    return /^pass$/i.test(m[1]!) && (!/[:=]/.test(m[2]!) || !/^\w*[a-z]/i.test(value)) ? [] : [value];
  });
  return [...new Set([...said, ...[...text.matchAll(NAMED_TOKEN)].map((m) => m[1]!).filter((v) => looksRandom(v))])].filter((v) => v.length >= 8 && /\d/.test(v));
}
// A credential handed to a command or a config by name (security audit 2026-12-02: a server_shell step in
// data/tasks.jsonl kept an access key and secret written inline): `AWS_SECRET_ACCESS_KEY=...`, `HF_TOKEN: ...`,
// `"apiKey":"..."`, `?api_key=...`. The name must end in key, secret, token, password or credential(s), so
// `maxTokens` and `keyboard` stay; the value must hold a digit or symbol, so `"primaryKey":"customer_email"` stays.
// `$HF_TOKEN` (a reference, not a value) stays readable.
const NAMED_VALUE = /\b([A-Za-z0-9_.-]*(?:key|secret|token|password|passwd|passphrase|credentials?))(\\?"?\s*[=:]\s*\\?"?)(?![$[])(?=[^\s"'\\,;&|)]*[\d!@#%^*+=/~])([^\s"'\\,;&|)]{8,})/gi;
// The same handed as a command-line flag: `--aws-secret-access-key abc...`, `--token=abc...`.
const FLAG_VALUE = /(--[\w-]*(?:key|secret|token|password|passwd|credentials?)(?:-id)?)([ =]+)(?![$[])([^\s"'\\,;&|)]{8,})/gi;
// AWS-style access key ids, and a user and password inside a URL (`https://user:pass@host`).
const ACCESS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"'\\]+:[^\s/@"'\\]+@/gi;
// A PEM private key, whole: the body between the BEGIN and END lines (or to the end of the text when it was cut).
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const namedTokens = (text: string, random = looksRandom) => text.replace(NAMED_TOKEN, (m, value: string) => (random(value) ? m.replace(value, "[REDACTED]") : m));

/**
 * For anything written to disk (logs, task records, journals): known secrets and key shapes, a password in words, a
 * credential named as an assignment, flag or "the token is ...", AWS key ids and passwords in URLs.
 */
export function redactRecord(text: string, secrets: readonly string[]): string {
  let out = redact(text, secrets).replace(PASSWORD_WORDS, "$1$2$3[REDACTED]$3");
  out = out.replace(PRIVATE_KEY, "[REDACTED]").replace(ACCESS_KEY_ID, "[REDACTED]").replace(URL_USERINFO, "$1[REDACTED]@");
  out = out.replace(NAMED_VALUE, "$1$2[REDACTED]");
  out = out.replace(FLAG_VALUE, "$1$2[REDACTED]");
  return namedTokens(out);
}
/**
 * For a prompt that carries code (a diff, a check's output) to a hosted model: key shapes, AWS key ids, a password
 * inside a URL and a password said in words. Not the named-assignment rules of `redactRecord`: those turn ordinary
 * code such as `token = randomBytes(24)` into `[REDACTED]`, and the reader has to audit that code.
 */
export function redactPrompt(text: string): string {
  const out = redact(text, []).replace(PRIVATE_KEY, "[REDACTED]").replace(ACCESS_KEY_ID, "[REDACTED]").replace(URL_USERINFO, "$1[REDACTED]@").replace(PASSWORD_WORDS, "$1$2$3[REDACTED]$3");
  // A generated-looking value named as a token ("Authorization: Bearer x9Y..."); `token = randomBytes(24)` is not one.
  return namedTokens(out);
}
/**
 * For the code of a project in a saved conversation, which the model reads again and works on (E-1560): known secrets, key
 * shapes, private keys, logins inside addresses, generated-looking tokens. Not the rules for a named value or a password in
 * words: `key = a.slice(2)` and `password: form.password_again` are what a program is made of.
 */
export function redactCode(text: string, secrets: readonly string[]): string {
  const out = redact(text, secrets).replace(PRIVATE_KEY, "[REDACTED]").replace(ACCESS_KEY_ID, "[REDACTED]").replace(URL_USERINFO, "$1[REDACTED]@");
  // A setting read in code ("settings.SHOP_KEY_2") is a path through names: generated-looking only if one of its parts is.
  return namedTokens(out, (value) => value.split(".").some(looksRandom));
}
// A key that names a credential (`apiKey`, `HF_TOKEN`, `password`): its string value is checked as `key=value`, the way
// NAMED_VALUE read it when records were redacted as one serialized line.
const CREDENTIAL_KEY = /(?:key|secret|token|password|passwd|passphrase|credentials?)$/i;
/**
 * A JSON value with every string inside it (keys too) put through `redact`, so the result serializes to valid JSON
 * (ISSUES E-87: redacting the serialized line cut `\"` escapes in half, the line no longer parsed and was lost, and a
 * saved conversation threw). A string under a credential-named key that holds a value of its own shape is replaced
 * whole. `hits.n` counts the strings that changed. Values that are not plain JSON come back as JSON would write them.
 */
export function redactValue<T>(
  value: T, redactText: (text: string) => string, hits: { n: number } = { n: 0 },
  /** Another rule for this object and everything in it; undefined keeps the one in force. */
  ruleFor?: (node: Record<string, unknown>) => ((text: string) => string) | undefined,
): T {
  const seen = new WeakSet<object>();
  const walk = (v: unknown, rule: (text: string) => string, key?: string): unknown => {
    if (typeof v === "string") {
      const own = rule(v);
      if (own !== v) { hits.n += 1; return own; }
      if (key !== undefined && CREDENTIAL_KEY.test(key)) {
        const pair = `${key}=${v}`;
        if (rule(pair) !== pair) { hits.n += 1; return "[REDACTED]"; }
      }
      return v;
    }
    if (!v || typeof v !== "object") return v;
    const json = (v as { toJSON?: unknown }).toJSON;
    if (typeof json === "function") return walk((json as () => unknown).call(v), rule, key);
    if (seen.has(v)) return undefined; // JSON.stringify would throw on a cycle; a record keeps the rest
    seen.add(v);
    try {
      if (Array.isArray(v)) return v.map((x) => walk(x, rule));
      const inner = ruleFor?.(v as Record<string, unknown>) ?? rule;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const rk = inner(k);
        if (rk !== k) hits.n += 1;
        out[rk] = walk(x, inner, k);
      }
      return out;
    } finally {
      seen.delete(v);
    }
  };
  return walk(value, redactText) as T;
}
const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[REDACTED]");
  }
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, "[REDACTED]");
  return out;
}

type Meta = Record<string, unknown>;

export interface Logger {
  debug(event: string, meta?: Meta): void;
  info(event: string, meta?: Meta): void;
  warn(event: string, meta?: Meta): void;
  error(event: string, meta?: Meta): void;
  redact(text: string): string;
}

export interface LoggerOptions {
  file: string;
  level: LogLevel;
  secrets: readonly string[];
  /** One more thing to take out of every text, whatever the capitals or quotes (the owner's safeword, ADR-0404). */
  hide?: (text: string) => string;
  stderr?: { write(s: string): unknown };
}

function humanValue(v: unknown): string {
  if (typeof v === "string") return /^[\w.:/@-]+$/.test(v) ? v : JSON.stringify(v);
  return JSON.stringify(v) ?? String(v);
}

/**
 * Correlation (ADR-0200, E-466): what the code running now belongs to, such as `{ goal: "g_ab12", round: 3 }` for a goal's
 * work session or `{ job: "j_cd34" }` for a scheduled run. Every log line written inside `withLogContext` carries it, so one
 * grep of data/log.jsonl for a goal or job id shows everything that happened for it: model fallbacks, tool failures,
 * recoveries and the task lines (which carry their own taskId). Plain short values only; never task text.
 */
const logContext = new AsyncLocalStorage<Record<string, string | number>>();
export function withLogContext<T>(context: Record<string, string | number>, run: () => T): T {
  return logContext.run({ ...logContext.getStore(), ...context }, run);
}

export function createLogger(opts: LoggerOptions): Logger {
  fs.mkdirSync(path.dirname(opts.file), { recursive: true });
  const scrub = (text: string) => redactRecord(opts.hide ? opts.hide(text) : text, opts.secrets);
  const redactJson = (value: unknown) => JSON.stringify(redactValue(value, scrub));

  let lost = false;
  function write(level: LogLevel, event: string, meta: Meta = {}): void {
    if (RANK[level] < RANK[opts.level]) return;
    const line = redactJson({ ts: new Date().toISOString(), level, event, ...logContext.getStore(), ...meta });
    // A full disk or a folder that takes no writes must not end a talk, or the program from an event of a child process (GitHub 255).
    try { fs.appendFileSync(opts.file, line + "\n", "utf8"); lost = false; } catch (e) {
      if (!lost) opts.stderr?.write(`IMPEX cannot write its log (${(e as NodeJS.ErrnoException).code === "ENOSPC" ? "the disk is full" : scrub((e as Error).message)}).\n`);
      lost = true;
    }
    if (opts.stderr && RANK[level] >= RANK.warn) {
      const pairs = Object.entries(meta)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}=${humanValue(v)}`);
      opts.stderr.write(scrub([level, event, ...pairs].join(" ")) + "\n");
    }
  }

  return {
    debug: (e, m) => write("debug", e, m),
    info: (e, m) => write("info", e, m),
    warn: (e, m) => write("warn", e, m),
    error: (e, m) => write("error", e, m),
    redact: scrub,
  };
}
