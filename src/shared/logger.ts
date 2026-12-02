import fs from "node:fs";
import path from "node:path";
import type { LogLevel } from "../config/index.ts";

// Well-known API key and token shapes, so a key pasted into a chat never lands in a log or task record
// (2026-11-25: a Pollinations sk_ key Michael pasted was kept in data/tasks.jsonl).
export const KEY_PATTERNS = [
  /sk-ant-[\w-]+/g, /gsk_\w+/g,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, // OpenAI and look-alikes
  /\bsk_[A-Za-z0-9]{20,}/g, // Pollinations and others
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /\bnvapi-[\w-]{20,}/g, /\bcsk-\w{20,}/g, /\bhf_[A-Za-z0-9]{30,}/g, /\bxkeysib-[\w-]{20,}/g,
  /\bAIza[\w-]{30,}/g, // Google
  /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}/g, /\bgithub_pat_\w{30,}/g,
  /\bxox[abpr]-[\w-]{10,}/g, // Slack
  /\b\d{8,10}:AA[\w-]{30,}/g, // Telegram bot token
];
// "my password is Secret1!": a password said in plain words (audit B-11: one sat in data/tasks.jsonl). Only for what is
// written to disk, not for the Telegram key-paste check, because "the password is wrong" is a normal message. The value
// must hold a digit or symbol, so "password is required" stays readable.
const PASSWORD_WORDS = /\b(pass(?:word|wd|phrase)?|pwd)(\s*(?:is|are|was|=|:)\s*)(["']?)(?=[^\s"',;]*[\d!@#$%^&*_+=~-])[^\s"',;]{6,}\3/gi;
// "the API key is 9f8e...": a credential named in words, followed by a long token (the shapes above miss unknown issuers).
const NAMED_TOKEN = /\b(?:api[ _-]?key|access[ _-]?key|secret(?:[ _-]?key)?|client[ _-]?secret|token|bearer)\b\s*(?:is|was|=|:)?\s*["']?([A-Za-z0-9_\-./+=]{16,})/gi;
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
export function redactRecord(text: string, secrets: readonly string[]): string {
  return redact(text, secrets).replace(PASSWORD_WORDS, "$1$2$3[REDACTED]$3");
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
  stderr?: { write(s: string): unknown };
}

function humanValue(v: unknown): string {
  if (typeof v === "string") return /^[\w.:/@-]+$/.test(v) ? v : JSON.stringify(v);
  return JSON.stringify(v) ?? String(v);
}

export function createLogger(opts: LoggerOptions): Logger {
  fs.mkdirSync(path.dirname(opts.file), { recursive: true });
  const scrub = (text: string) => redactRecord(text, opts.secrets);

  function write(level: LogLevel, event: string, meta: Meta = {}): void {
    if (RANK[level] < RANK[opts.level]) return;
    const line = scrub(JSON.stringify({ ts: new Date().toISOString(), level, event, ...meta }));
    fs.appendFileSync(opts.file, line + "\n", "utf8");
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
