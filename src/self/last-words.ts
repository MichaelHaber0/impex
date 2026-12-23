// What IMPEX leaves behind when it does not start or ends by accident (ADR-0381, E-1552). On the owner's PC it runs without
// a terminal: what it printed was thrown away, and nothing caught an error nobody expected, so an IMPEX that was gone
// left no trace. Every such end is one line in data/log.jsonl now. Causes only: a message is redacted and cut short,
// never what was asked or answered.
import fs from "node:fs";
import path from "node:path";
import { createLogger, type Logger } from "../shared/logger.ts";

const SHORT = 300;

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const nameOf = (e: unknown): string => (e instanceof Error ? (e.name && e.name !== "Error" ? e.name : e.constructor.name) : typeof e);

/**
 * The first place in IMPEX's own code on the stack ("src/photon/channel.ts:212"), else the first place there is. Code that
 * cannot be loaded is no place on the stack: Node names it on a line above the error ("file:///.../src/brain/agent.ts:12").
 */
export function placeOf(e: unknown): string | undefined {
  if (!(e instanceof Error) || !e.stack) return undefined;
  const unloadable = /^(?:file:\/\/)?(\S.*\.(?:ts|mts|cts|js|mjs|cjs)):(\d+)\r?\n/.exec(e.stack);
  const places = unloadable ? [{ file: unloadable[1]!.replace(/\\/g, "/"), line: unloadable[2]! }] : [...e.stack.matchAll(/(?:file:\/\/)?([^\s()]+\.(?:ts|mts|cts|js|mjs|cjs)):(\d+):\d+/g)].map((m) => ({ file: m[1]!.replace(/\\/g, "/"), line: m[2]! }));
  const own = places.find((p) => !p.file.includes("/node_modules/") && !p.file.startsWith("node:"));
  const at = own ?? places[0];
  return at ? `${at.file.replace(/^.*\/(?=(?:src|test|scripts|evals|node_modules)\/)/, "")}:${at.line}` : undefined;
}

/**
 * From now on an error nobody caught is written to the log before it ends IMPEX. It still ends it (going on after an
 * unknown error is not safe; the service manager or the window starts IMPEX again), with the same exit code as before.
 */
export function noteCrashes(logger: Pick<Logger, "error" | "redact">, o: { onCrash?: ((e: unknown) => void) | undefined; exit?: (code: number) => void; print?: (text: string) => void } = {}): void {
  process.on("uncaughtException", (e: unknown, origin: string) => {
    try { logger.error("crashed", { error: nameOf(e), origin, detail: logger.redact(text(e)).slice(0, SHORT), at: placeOf(e) }); } catch { /* the log may be what broke */ }
    try { (o.print ?? ((t) => void fs.writeSync(2, t)))(`${logger.redact(e instanceof Error ? e.stack ?? text(e) : text(e))}\nIMPEX stopped: an error nobody caught (${origin}).\n`); } catch { /* no terminal */ }
    try { o.onCrash?.(e); } catch { /* it ends all the same */ }
    (o.exit ?? ((code) => process.exit(code)))(1);
  });
}

/** A start that did not get as far as running. `refused`: IMPEX runs already, nothing is wrong. */
export function noteFailedStart(logger: Logger | undefined, dataDir: string, e: unknown, refused: boolean): void {
  try {
    const log = logger ?? createLogger({ file: path.join(dataDir, "log.jsonl"), level: "info", secrets: [] });
    log[refused ? "warn" : "error"](refused ? "start_refused" : "start_failed", { error: nameOf(e), detail: log.redact(text(e)).slice(0, SHORT), at: refused ? undefined : placeOf(e) });
  } catch { /* the folder itself may be what is wrong */ }
}

/** When the run before this one last wrote to its log. Starts that failed since then wrote there too: they are not its life (E-1713). */
export function lastSignOfLife(dataDir: string): string | undefined {
  try {
    const fd = fs.openSync(path.join(dataDir, "log.jsonl"), "r");
    try {
      const size = fs.fstatSync(fd).size;
      const tail = Buffer.alloc(Math.min(size, 1024 * 1024)); // three days of a start every minute that fails
      fs.readSync(fd, tail, 0, tail.length, size - tail.length);
      for (const line of tail.toString("utf8").split("\n").reverse()) {
        try {
          const { ts, event } = JSON.parse(line) as { ts?: unknown; event?: unknown };
          if (typeof ts === "string" && event !== "start_failed" && event !== "start_refused") return ts;
        } catch { /* cut off */ }
      }
    } finally { fs.closeSync(fd); }
  } catch { /* no log yet */ }
  return undefined;
}
