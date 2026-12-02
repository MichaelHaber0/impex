// An `npx <package>` MCP server runs from a copy installed once in ~/impex-tools when there is one. On the server the
// fence and the egress allowlist keep npx from reaching the npm registry (by design), and a fresh download on every
// start is slow and changes under IMPEX anyway; a pinned local copy starts the same way every time. Nothing is
// installed here: without a local copy the configuration is used as written.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface LocalInstallOptions {
  home?: string;
  exists?: (p: string) => boolean;
  read?: (p: string) => string;
  node?: string;
}

const NPX = /^npx(\.cmd)?$/i;
const FLAG_WITHOUT_VALUE = new Set(["-y", "--yes", "-q", "--quiet"]);

/** `@scope/name@1.2` or `name@latest` -> `@scope/name` / `name`; undefined for anything that is not a package name. */
export function packageName(spec: string): string | undefined {
  const m = /^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@[^/\s]+)?$/i.exec(spec);
  return m?.[1];
}

/** The program a package's `bin` names: its only entry, or the one named like the package. */
function binOf(pkgDir: string, name: string, read: (p: string) => string): string | undefined {
  let bin: unknown;
  try { bin = (JSON.parse(read(path.join(pkgDir, "package.json"))) as { bin?: unknown }).bin; } catch { return undefined; }
  if (typeof bin === "string") return bin;
  if (!bin || typeof bin !== "object") return undefined;
  const entries = Object.entries(bin as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string");
  const short = name.split("/").pop()!;
  return (entries.length === 1 ? entries[0] : entries.find(([k]) => k === short || k === name))?.[1];
}

export function preferLocalInstall<T extends { command?: string; args?: string[] }>(cfg: T, o: LocalInstallOptions = {}): T {
  if (!cfg.command || !NPX.test(path.basename(cfg.command)) || !cfg.args?.length) return cfg;
  const args = cfg.args;
  let i = 0;
  while (i < args.length && FLAG_WITHOUT_VALUE.has(args[i]!)) i++;
  const spec = args[i];
  const name = spec ? packageName(spec) : undefined;
  if (!name) return cfg;
  const exists = o.exists ?? fs.existsSync;
  const read = o.read ?? ((p: string) => fs.readFileSync(p, "utf8"));
  const pkgDir = path.join(o.home ?? os.homedir(), "impex-tools", "node_modules", ...name.split("/"));
  const bin = binOf(pkgDir, name, read);
  if (!bin) return cfg;
  const program = path.resolve(pkgDir, bin);
  if (!program.startsWith(pkgDir + path.sep) || !exists(program)) return cfg;
  return { ...cfg, command: o.node ?? process.execPath, args: [program, ...args.slice(i + 1)] };
}
