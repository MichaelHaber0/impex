// Plain-language errors (ADR-0103). What went wrong, in words a person who has never seen a terminal can act on,
// and the one thing to do about it. Pure: it never reads a key, a prompt or a reply, and what it is given is
// matched, not repeated, so a secret inside an error message cannot leak through here.
import { ConfigError } from "../config/index.ts";

export interface Explained {
  /** One sentence: what happened. */
  what: string;
  /** One sentence: what to do. */
  fix: string;
}

const code = (e: unknown): string => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The status a failed HTTP call carried, from the error's own field or its first words ("401 Unauthorized"). */
function httpStatus(e: unknown): number | undefined {
  const s = e && typeof e === "object" && "status" in e ? Number((e as { status: unknown }).status) : NaN;
  if (Number.isInteger(s) && s >= 100 && s < 600) return s;
  const m = /\b(?:HTTP |status |error |^)(4\d\d|5\d\d)\b/.exec(text(e));
  return m ? Number(m[1]) : undefined;
}

/** Settings that have a friendlier fix than "expected ...": name -> what to do. */
const SETTING_HINTS: Array<[RegExp, string]> = [
  [/^IMPEX_API_TOKEN/, "Delete the IMPEX_API_TOKEN line in .env and start again: IMPEX makes a new one."],
  [/^IMPEX_API_PORT/, "Use a number from 1 to 65535, or delete the line to use 7700."],
  [/^No model provider key/, "Leave IMPEX_KEYLESS on (the default), or paste a free key on the Models page."],
];

export function explain(e: unknown, o: { nodeVersion?: string } = {}): Explained {
  const msg = text(e);
  const c = code(e);
  if (e instanceof ConfigError && /already running/.test(msg)) return { what: msg, fix: "Use the IMPEX window that is already open (or the tray icon). To start it fresh, choose \"Restart IMPEX\" in the tray. If it does not answer, restart the computer." };
  if (e instanceof ConfigError && !/^Invalid configuration/.test(msg)) return { what: msg, fix: "If that does not make sense, run \"npm run doctor\": it checks everything and says what to change." };
  if (e instanceof ConfigError) {
    const lines = msg.split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim()).filter((l) => l && !/^Invalid configuration:?$/.test(l));
    const hints = lines.map((l) => SETTING_HINTS.find(([re]) => re.test(l))?.[1]).filter((h): h is string => Boolean(h));
    const settings = lines.map((l) => /^([A-Z][A-Z0-9_]+)\b/.exec(l)?.[1]).filter((n): n is string => Boolean(n));
    const generic = settings.length ? `Open the file called .env and fix or delete ${settings.length === 1 ? "this line" : "these lines"}: ${settings.join(", ")}. "npm run doctor" checks everything and says what to change.` : "Run \"npm run doctor\": it checks everything and says what to change.";
    return { what: `A setting is not right: ${lines.map((l) => l.replace(/[.\s]+$/, "")).join("; ")}.`, fix: hints[0] ?? generic };
  }
  if ((c === "EEXIST" || c === "ENOTDIR") && (e as NodeJS.ErrnoException).syscall === "mkdir") {
    return { what: `IMPEX needs a folder for its data, but ${c === "EEXIST" ? "this is a file" : "a part of this path is a file"}: ${(e as NodeJS.ErrnoException).path ?? msg}.`, fix: "Set IMPEX_DATA_DIR in .env to a folder, or delete that line: IMPEX then uses its own data folder." };
  }
  if (c === "EADDRINUSE") {
    return { what: "IMPEX could not start because its port is already in use. Most likely another IMPEX is already running.", fix: "Look for the IMPEX window or the system tray icon and use that one. If you are sure nothing else runs, restart the computer or set another IMPEX_API_PORT in .env." };
  }
  if (c === "EACCES" && (e as NodeJS.ErrnoException).syscall === "listen") {
    return { what: "IMPEX could not start because this computer keeps its port for something else (on Windows often Hyper-V, WSL or Docker).", fix: "Restart the computer, which usually frees it. If this comes back, set another IMPEX_API_PORT in .env." };
  }
  if (e instanceof Error && e.name === "JsonFileUnreadable") {
    return { what: `IMPEX could not read one of its own files: ${msg}.`, fix: "Most often a virus scan, a backup or a sync program holds the file for a moment, and IMPEX tries again by itself. If this stays, restart the computer." };
  }
  if (c === "EACCES" || c === "EPERM") return { what: "IMPEX is not allowed to write in its folder.", fix: "Move the IMPEX folder out of a protected place (not Program Files or a synced read-only folder), or start it as the user who owns the folder." };
  if (c === "ENOSPC") return { what: "The disk is full.", fix: "Free some space and start again." };
  if (c === "ERR_MODULE_NOT_FOUND" || /Cannot find (?:module|package)/.test(msg)) return { what: "IMPEX is missing some of its parts.", fix: "Run \"npm install\" in the IMPEX folder once, then start again." };
  if (/ERR_UNKNOWN_FILE_EXTENSION|Unexpected token|SyntaxError: .*(?:type|import)/.test(msg) && Number((o.nodeVersion ?? process.versions.node).split(".")[0]) < 24) return { what: `This computer has Node.js ${o.nodeVersion ?? process.versions.node}, and IMPEX needs 24 or newer.`, fix: "Install the current Node.js from nodejs.org (or run start-impex.cmd, which does it), then start again." };
  if (["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"].includes(c) || /fetch failed|network|getaddrinfo/i.test(msg)) {
    return { what: "IMPEX could not reach the internet or the service it called.", fix: "Check the connection (and a VPN or firewall that blocks IMPEX), then try again. IMPEX tries other models by itself, so one failure is not the end." };
  }
  const status = httpStatus(e);
  if (status === 401 || status === 403) return { what: "A service refused IMPEX's key.", fix: "Make a new key at that service and paste it on the Models page of the window; the old one is replaced." };
  if (status === 429) return { what: "A free service says it has been used up for now.", fix: "Nothing to do: IMPEX moves to another free model and tries this one again later. A second free key (Models page) gives it more room." };
  if (status && status >= 500) return { what: "A service had a problem on its side.", fix: "Wait a minute and try again; IMPEX tries other models meanwhile." };
  return { what: "Something unexpected went wrong.", fix: "Run \"npm run doctor\" to check the setup. If it says everything is fine, the details are in data/log.jsonl (it never contains your keys)." };
}

/** Two lines for a terminal, redacted by the caller if it holds keys. */
export function explainLines(e: unknown, o?: { nodeVersion?: string }): string {
  const x = explain(e, o);
  return `${x.what}\n  What to do: ${x.fix}`;
}
