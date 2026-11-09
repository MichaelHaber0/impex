import fs from "node:fs";
import path from "node:path";
import type { LogLevel } from "../config/index.ts";

const KEY_PATTERNS = [/sk-ant-[\w-]+/g, /gsk_\w+/g];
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
  const scrub = (text: string) => redact(text, opts.secrets);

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
