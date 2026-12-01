import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { engineeringSecrets } from "./secrets.ts";
import type { EngineeringCheck, EngineeringCheckResult, EngineeringFiles } from "./types.ts";

const MAX_FILES = 3500;
const MAX_ENTRIES = 20_000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_WORKSPACE_BYTES = 16 * 1024 * 1024;
const MAX_PATH = 240;
const MAX_DEPTH = 16;
const MAX_LIST = 100;
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const FORBIDDEN_NAME = /[\\<>:"|?*\p{Cc}\p{Cf}]/u;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/iu;
const SHORT_ALIAS = /~[0-9]+(?:\.|$)/u;
const SENSITIVE_NAME = /^(?:\.env(?:\.|$)|impex\.mcp\.json$|vault\.json$|.*(?:password|credential|wallet)|(?:id_(?:rsa|ed25519|ecdsa)|secrets?)(?:[._-]|$))|\.(?:pem|key|pfx|p12|kdbx|log)$/iu;
const SENSITIVE_TEXT = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|gsk_[A-Za-z0-9]{24,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|xox[baprs]-[A-Za-z0-9-]{12,})\b/u;
const SKIP = new Set(["node_modules", "vendor", "data", "dist", "build", "out", "coverage", "target", "__pycache__", "venv", "workspace"]);
const DOT_FILES = new Set([".editorconfig", ".gitattributes", ".gitignore", ".dockerignore", ".prettierignore", ".prettierrc", ".prettierrc.json"]);

/** Portable exact paths keep snapshot operations independent of host path conventions. */
export function isEngineeringPath(value: string): boolean {
  if (!value || value.length > MAX_PATH || !value.isWellFormed() || value.normalize("NFC") !== value) return false;
  const parts = value.split("/");
  return parts.length <= MAX_DEPTH && parts.every((part, index) => {
    const name = part.toLowerCase();
    return part.length > 0 && part.length <= 100 && !FORBIDDEN_NAME.test(part) && !/[. ]$/.test(part)
      && !DEVICE_NAME.test(part) && !SHORT_ALIAS.test(part) && !SENSITIVE_NAME.test(part) && !SKIP.has(name) && name !== "__proto__"
      && (!part.startsWith(".") || (index === parts.length - 1 && DOT_FILES.has(name)));
  });
}

function safeText(content: string, secrets: readonly string[]): boolean {
  return content.isWellFormed() && Buffer.byteLength(content) <= MAX_FILE_BYTES && !TEXT_CONTROLS.test(content)
    && !SENSITIVE_TEXT.test(content) && !secrets.some((value) => content.includes(value));
}

/** Reject file and directory aliases so an export cannot collapse two snapshot paths. */
function pathIndex(files: readonly string[]): void {
  const seen = new Map<string, string>();
  const leaf = new Set(files.map((file) => file.toLowerCase()));
  for (const file of files) {
    if (!isEngineeringPath(file)) throw new Error("Invalid or sensitive engineering workspace path.");
    const parts = file.split("/");
    let key = "";
    for (const [index, part] of parts.entries()) {
      key += index ? `/${part}` : part;
      const folded = key.toLowerCase();
      if ((seen.has(folded) && seen.get(folded) !== key) || (index < parts.length - 1 && leaf.has(folded))) {
        throw new Error("Engineering workspace paths collide.");
      }
      seen.set(folded, key);
    }
  }
}

function snapshotSize(files: EngineeringFiles, secrets: readonly string[]): number {
  const names = Object.keys(files);
  if (names.length > MAX_FILES) throw new Error("Engineering workspace has too many files.");
  pathIndex(names);
  let bytes = 0;
  for (const [name, content] of Object.entries(files)) {
    if (!safeText(name, secrets) || !safeText(content, secrets)) throw new Error("Engineering workspace contains unsupported or sensitive content.");
    bytes += Buffer.byteLength(content);
    if (bytes > MAX_WORKSPACE_BYTES) throw new Error("Engineering workspace exceeds its size limit.");
  }
  return bytes;
}

function importText(file: string, info: fs.Stats, secrets: readonly string[]): string | undefined {
  if (info.nlink !== 1 || info.size > MAX_FILE_BYTES) return undefined;
  const noFollow = process.platform === "win32" ? 0 : fs.constants.O_NOFOLLOW ?? 0;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) {
      throw new Error("A file changed during workspace import.");
    }
    const buffer = Buffer.alloc(info.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const count = fs.readSync(fd, buffer, used, buffer.length - used, used);
      if (!count) break;
      used += count;
    }
    if (used !== info.size || fs.fstatSync(fd).mtimeMs !== info.mtimeMs) throw new Error("A file changed during workspace import.");
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, used));
    } catch {
      return undefined;
    }
    return safeText(content, secrets) ? content : undefined;
  } finally {
    fs.closeSync(fd);
  }
}

/** Import an owner-selected project as data. Links, artifacts and detected secret files are omitted. */
export function importWorkspace(dir: string): EngineeringFiles {
  const start = path.resolve(dir);
  const rootInfo = fs.lstatSync(start);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("Choose an existing workspace directory.");
  const root = fs.realpathSync(start);
  const files: EngineeringFiles = Object.create(null);
  const secrets = engineeringSecrets();
  let entries = 0;
  let bytes = 0;
  let count = 0;
  function walk(relative: string): void {
    const targetDir = path.join(root, relative);
    if (path.relative(targetDir, fs.realpathSync(targetDir)) !== "") throw new Error("A directory changed during workspace import.");
    const folder = fs.opendirSync(targetDir);
    try {
      for (let entry = folder.readSync(); entry; entry = folder.readSync()) {
        if (++entries > MAX_ENTRIES) throw new Error("Workspace import exceeds its directory entry limit.");
        const name = relative ? `${relative}/${entry.name}` : entry.name;
        if (!isEngineeringPath(name) || !safeText(name, secrets) || !(entry.isDirectory() || entry.isFile())) continue;
        const target = path.join(root, name);
        const info = fs.lstatSync(target);
        if (info.dev !== rootInfo.dev || info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          if (!entry.name.startsWith(".") && name.split("/").length < MAX_DEPTH) walk(name);
        } else if (info.isFile()) {
          const content = importText(target, info, secrets);
          if (content === undefined) continue;
          bytes += Buffer.byteLength(content);
          if (++count > MAX_FILES || bytes > MAX_WORKSPACE_BYTES) throw new Error("Workspace import exceeds its file or size limit.");
          files[name] = content;
        }
      }
    } finally {
      folder.closeSync();
    }
  }
  walk("");
  pathIndex(Object.keys(files));
  return files;
}

/** Publish the snapshot on explicit request into a fresh directory. */
export function exportWorkspace(files: EngineeringFiles, dir: string): void {
  writeSnapshot(files, dir, false);
}

function writeSnapshot(files: EngineeringFiles, dir: string, containerReadable: boolean): void {
  snapshotSize(files, engineeringSecrets());
  const target = path.resolve(dir);
  const parent = path.dirname(target);
  if (path.relative(parent, fs.realpathSync(parent)) !== "") throw new Error("Choose a destination with a direct parent directory.");
  const dirMode = containerReadable ? 0o755 : 0o700;
  const fileMode = containerReadable ? 0o644 : 0o600;
  fs.mkdirSync(target, { mode: dirMode });
  const chmod = (location: string, mode: number) => {
    if (process.platform !== "win32") fs.chmodSync(location, mode);
  };
  chmod(target, dirMode);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(target, name);
    const created = fs.mkdirSync(path.dirname(file), { recursive: true, mode: dirMode });
    if (created && process.platform !== "win32") {
      for (let folder = path.dirname(file); folder !== path.dirname(created); folder = path.dirname(folder)) chmod(folder, dirMode);
    }
    fs.writeFileSync(file, content, { encoding: "utf8", flag: "wx", mode: fileMode });
    chmod(file, fileMode);
  }
}

const workspacePath = z.string().max(MAX_PATH).refine(isEngineeringPath, "Use a portable workspace-relative path.");
const prefixInput = workspacePath.optional();
const under = (name: string, prefix?: string) => prefix === undefined || name === prefix || name.startsWith(`${prefix}/`);

/** Only this snapshot is visible to model tools, even during writable lifecycle stages. */
export function workspaceTools(files: EngineeringFiles, writable: boolean): Tool<any>[] {
  const secrets = engineeringSecrets();
  let bytes = snapshotSize(files, secrets);
  const list: Tool<{ prefix?: string; after?: string }> = {
    name: "workspace_list",
    description: "List up to 100 workspace files. Use a relative directory prefix or continue after the last path shown.",
    risk: "read_only",
    untrustedOutput: true,
    input: z.object({ prefix: prefixInput, after: workspacePath.optional() }).strict(),
    async run({ prefix, after }) {
      const names = Object.keys(files).filter((name) => under(name, prefix) && (after === undefined || name > after)).sort();
      const page = names.slice(0, MAX_LIST).join("\n");
      return page ? `${page}${names.length > MAX_LIST ? "\n[more files]" : ""}` : "No matching files.";
    },
  };
  const read: Tool<{ path: string; start_line?: number; end_line?: number }> = {
    name: "workspace_read",
    description: "Read a workspace file with line numbers. Use line ranges for large files.",
    risk: "read_only",
    untrustedOutput: true,
    input: z.object({ path: workspacePath, start_line: z.number().int().positive().optional(), end_line: z.number().int().positive().optional() }).strict(),
    async run(input) {
      if (!Object.hasOwn(files, input.path)) throw new Error("No such workspace file.");
      const lines = files[input.path]!.split(/\r?\n/);
      const start = input.start_line ?? 1;
      const end = Math.min(input.end_line ?? start + 99, start + 199, lines.length);
      if (start > end) throw new Error("No lines in that range.");
      let output = "";
      let line = start;
      for (; line <= end; line++) {
        const row = `${line}| ${lines[line - 1]!.slice(0, 2000)}\n`;
        if (output.length + row.length > 15_000) break;
        output += row;
      }
      return `${input.path} (${start}–${line - 1} of ${lines.length})\n${output}`;
    },
  };
  const search: Tool<{ text: string; prefix?: string }> = {
    name: "workspace_search",
    description: "Find up to 40 lines containing literal text. Use a workspace-relative prefix to narrow the search.",
    risk: "read_only",
    untrustedOutput: true,
    input: z.object({ text: z.string().min(1).max(160), prefix: prefixInput }).strict(),
    async run({ text, prefix }) {
      const matches: string[] = [];
      for (const name of Object.keys(files).sort()) {
        if (!under(name, prefix)) continue;
        const content = files[name]!;
        if (!content.includes(text)) continue;
        const lines = content.split(/\r?\n/);
        for (const [index, line] of lines.entries()) {
          const offset = line.indexOf(text);
          if (offset < 0) continue;
          const start = Math.max(0, offset - 40);
          matches.push(`${name}:${index + 1}: ${line.slice(start, start + 210)}`);
          if (matches.length === 40) return `${matches.join("\n")}\n[result limit reached]`;
        }
      }
      return matches.length ? matches.join("\n") : "No matches.";
    },
  };
  if (!writable) return [list, read, search];
  const write: Tool<{ path: string; content: string }> = {
    name: "workspace_write",
    description: "Create or replace a complete text file in the isolated workspace.",
    risk: "reversible",
    input: z.object({ path: workspacePath, content: z.string().max(MAX_FILE_BYTES) }).strict(),
    async run(input, ctx) {
      ctx.signal.throwIfAborted();
      if (!safeText(input.path, secrets) || !safeText(input.content, secrets)) throw new Error("Unsupported or sensitive file content.");
      const names = Object.keys(files);
      const exists = Object.hasOwn(files, input.path);
      const nextBytes = bytes + Buffer.byteLength(input.content) - (exists ? Buffer.byteLength(files[input.path]!) : 0);
      if ((!exists && names.length >= MAX_FILES) || nextBytes > MAX_WORKSPACE_BYTES) throw new Error("Engineering workspace size limit exceeded.");
      if (!exists) pathIndex([...names, input.path]);
      files[input.path] = input.content;
      bytes = nextBytes;
      return `Saved ${input.path}.`;
    },
  };
  const remove: Tool<{ path: string }> = {
    name: "workspace_delete",
    description: "Remove a text file from the isolated workspace snapshot.",
    risk: "reversible",
    input: z.object({ path: workspacePath }).strict(),
    async run(input, ctx) {
      ctx.signal.throwIfAborted();
      if (!Object.hasOwn(files, input.path)) throw new Error("No such workspace file.");
      bytes -= Buffer.byteLength(files[input.path]!);
      delete files[input.path];
      return `Removed ${input.path}.`;
    },
  };
  return [list, read, search, write, remove];
}

const DOCKER_HOST = process.platform === "win32" ? "npipe:////./pipe/docker_engine" : "unix:///var/run/docker.sock";
const PINNED_IMAGE = /^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/;

function docker(config: string, args: string[], signal: AbortSignal): Promise<number | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
    const child = spawn("docker", ["--config", config, "--host", DOCKER_HOST, ...args], {
      cwd: config, env, signal, killSignal: "SIGKILL", windowsHide: true, stdio: "ignore",
    });
    child.on("error", () => {});
    child.on("close", resolve);
  });
}

type NodeCheckFailure = { detail: string; unavailable?: true };
const unavailable = (detail: string): NodeCheckFailure => ({ detail, unavailable: true });

async function checkNode(files: EngineeringFiles, check: EngineeringCheck, signal: AbortSignal): Promise<NodeCheckFailure | undefined> {
  const image = process.env.IMPEX_ENGINEERING_NODE_IMAGE?.trim();
  if (!image || !PINNED_IMAGE.test(image)) return unavailable("A pinned local Docker Node image must be configured.");
  if (!/\.(?:[cm]?[jt]s)$/.test(check.path)) return unavailable("Node checks require a JavaScript or TypeScript entry file.");
  const args = check.args ?? [];
  if (args.length > 12 || args.some((arg) => arg.length > 300 || !arg.isWellFormed() || arg.includes("\0"))) return unavailable("Invalid Node check arguments.");
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "impex-check-"));
  const config = path.join(root, "docker");
  const source = path.join(root, "source");
  const name = `impex-check-${randomUUID()}`;
  try {
    if (/[,"\r\n]/.test(source)) return unavailable("The temporary path is incompatible with a Docker mount.");
    fs.mkdirSync(config);
    writeSnapshot(files, source, true);
    const runSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const code = await docker(config, [
      "run", "--rm", "--name", name, "--pull=never", "--platform=linux", "--network=none", "--read-only", "--ipc=none",
      "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=65534:65534", "--no-healthcheck", "--log-driver=none",
      "--cpus=1", "--memory=256m", "--memory-swap=256m", "--pids-limit=64", "--ulimit", "nofile=256:256", "--ulimit", "core=0:0",
      "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777", "--mount", `type=bind,source=${source},target=/workspace,readonly`,
      // The in-container deadline still applies if the IMPEX worker is killed or loses its daemon connection.
      "--workdir=/workspace", "--entrypoint=/usr/bin/timeout", image, "--foreground", "--kill-after=1s", "25s",
      "/usr/local/bin/node", "--", `/workspace/${check.path}`, ...args,
    ], runSignal);
    if (runSignal.aborted) {
      await docker(config, ["rm", "--force", "--volumes", name], AbortSignal.timeout(5000));
      return { detail: signal.aborted ? "Node check cancelled." : "Node check timed out." };
    }
    if (code === null || code === 125 || code === 126 || code === 127) return unavailable("The local Docker Node sandbox could not run this check.");
    if (code === 124) return { detail: "Node check timed out." };
    return code === 0 ? undefined : { detail: `Node check exited with status ${code}.` };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export async function checkWorkspace(files: EngineeringFiles, check: EngineeringCheck, signal: AbortSignal): Promise<EngineeringCheckResult> {
  const result = (passed: boolean, detail: string) => ({ id: check.id, passed, detail });
  if (signal.aborted) return result(false, "Check cancelled.");
  if (!isEngineeringPath(check.path)) return result(false, "Invalid workspace check path.");
  if (!Object.hasOwn(files, check.path)) return result(false, "Required workspace file missing.");
  if (check.kind === "exists") return result(true, "Required workspace file exists.");
  if (check.kind === "contains") {
    const found = Boolean(check.text && files[check.path]!.includes(check.text));
    return result(found, found ? "Required text found." : "Required text missing.");
  }
  if (check.kind !== "node") return result(false, "Unsupported workspace check.");
  try {
    const failure = await checkNode(files, check, signal);
    return failure ? { id: check.id, passed: false, ...failure } : result(true, "Node check exited successfully in the sandbox.");
  } catch {
    return { ...result(false, "The local Docker Node sandbox could not run this check."), unavailable: true };
  }
}
