// Software engineering tools (ADR-0029): find code, read it with line numbers, change it by exact
// replacement, run a project's checks and commands, and use git. They work on any project on this PC and
// on IMPEX's own source. Pure Node for reading and editing (no ripgrep, no new dependency); the shell
// (PowerShell on Windows, bash on the Linux server) and git are the only programs started, both injected so
// unit tests never start them.
// Risk: reading is read-only; writing is reversible inside IMPEX's workspace folder and consequential
// anywhere else (so it asks). IMPEX's state and secrets (data/, .env, .git, node_modules of its own folder)
// are never written by these tools at all.
import { knownFolders, knownFoldersNote, type KnownFolders } from "../../shared/known-folders.ts";
import { carriesOutsideText, commandIsThirdParty, keepingScratch, thirdPartyPlace, writingScratch } from "./trust.ts";
import { isGuardCode, isMoneyCode, isOwnProgram, isPermissionState, isSafetyCode, runGuarded, type ProtectedOptions } from "./protected.ts";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { askExits, exitsNote } from "../../shared/exit-codes.ts";
import { forPowerShell, ranAsNote } from "../../shell/for-powershell.ts";
import { outOfTime, timeLimit } from "../../shell/time-limit.ts";
import { isPrivateFile } from "../../models/private-files.ts";
import { NotAttempted } from "../outcome.ts";
import type { Risk, Tool, ToolContext } from "../registry.ts";
import { fullAccessOpen } from "../../brain/initiative.ts";
import { realish } from "../../shared/realpath.ts";
import { openForRead, readChecked, readdirChecked, writeChecked } from "../../shell/opened.ts";
import { namesFolder } from "../../workspace/paths.ts";
import { createInstructionsTracker, type InstructionsTracker } from "./project-instructions.ts";
import { childEnv, hostExec, hostShell, isInside, isSensitivePath, mustBeFile, mustBeFolder, notThere, psQuote, runProcess, type PcExec, type PcExecResult, PRETEND_FILES } from "./pc.ts";
import { readStart } from "../../shared/read-start.ts";
import { inTurns, translates, within } from "../../shared/turns.ts";

export const CODE_GROUP = "code";
export const CODE_DESCRIPTION = "software engineering in any language: search, read and edit code, run tests, commands, git";
/** Reversible only inside the workspace; anywhere else these ask whatever is granted (governor). */
export const CODE_GRANTED = ["edit_code", "write_code", "run_checks", "project_memory"];

export type GitRunner = (args: string[], opts: { cwd: string; signal: AbortSignal; timeoutMs: number }) => Promise<PcExecResult>;

export interface CodeOptions {
  /** Which repository instructions each conversation has been shown (ADR-0095); one is made if absent. */
  instructions?: InstructionsTracker;
  /** IMPEX's own project folder: writing there is reversible, elsewhere consequential. */
  workspace: string;
  /** Where IMPEX's own source code is. Its src/, test/ and docs/ are trusted text and may be edited; its state may not. */
  selfRoot?: string;
  /** IMPEX's data folder wherever it is (IMPEX_DATA_DIR may put it outside selfRoot, S-06): never written either. */
  dataDir?: string;
  /** This is the server his computer writes to over ssh (ADR-0408). */
  linked?: boolean;
  exec?: PcExec;
  /** Which computer this is (tests inject it): it picks the shell, PowerShell on Windows and bash elsewhere. */
  platform?: NodeJS.Platform;
  /** The user's real Desktop, Documents and Downloads (tests inject them); read from the registry on Windows when absent. */
  folders?: KnownFolders;
  git?: GitRunner;
  /** Called with the absolute path just before a file of IMPEX's own source is changed (the undo journal). */
  onBeforeWrite?: (file: string) => void;
  /** Keeps a file of IMPEX's program that a command changed with full access open (ADR-0404). */
  keep?: ProtectedOptions["keep"];
  /** Called with the absolute path after edit_code or write_code wrote it. */
  onWritten?: (file: string) => void;
}

const OWN_DIRS = new Set(["src", "test", "docs", "evals"]);
const OWN_FILES = new Set(["package.json", "tsconfig.json", "claude.md", "read.md", "impex-guide.txt", ".env.example", "impex.mcp.example.json", "dockerfile"]);
const STATE_DIRS = new Set(["data", "node_modules", ".git"]);

const top = (root: string, p: string): string | undefined => {
  if (!isInside(root, p)) return undefined;
  // Both slashes on every platform: on Linux `data\model-keys.json` is one odd file name, but it is still refused,
  // so a path spelled for Windows never reaches IMPEX's state from the server either.
  return path.relative(realish(root), realish(p)).split(/[\\/]/)[0]!.toLowerCase();
};

/** A file of IMPEX's own program: written by Michael and IMPEX, so reading it does not taint a task. */
export function isOwnSource(selfRoot: string | undefined, p: string): boolean {
  if (!selfRoot) return false;
  const first = top(selfRoot, p);
  if (first === undefined) return false;
  const rel = path.relative(path.resolve(selfRoot), path.resolve(p));
  return rel.includes(path.sep) ? OWN_DIRS.has(first) : OWN_FILES.has(first);
}

/** IMPEX's state and secrets: the code tools never write there, whoever asks. */
export function isOwnState(selfRoot: string | undefined, p: string): boolean {
  if (!selfRoot) return false;
  const first = top(selfRoot, p);
  if (first === undefined) return false;
  // A file is judged by its own name and by the name of what it really is (E-403): a link called notes.txt that points
  // at .env is .env. The link is followed here, so the write that follows lands where this check looked.
  const named = (n: string) => /^\.env(\.|$)/.test(n) && n !== ".env.example";
  const real = path.basename(realish(p)).toLowerCase();
  return STATE_DIRS.has(first) || named(path.basename(p).toLowerCase()) || named(real) || first === "package-lock.json";
}

/**
 * The controls that hold IMPEX to Michael's rules (ADR-0091, widened by ADR-0281): the one list in protected.ts.
 * IMPEX's own tools never rewrite them: a change to what limits IMPEX is Michael's to make.
 */
export function isProtectedControl(selfRoot: string | undefined, p: string): boolean {
  return isSafetyCode(selfRoot, p);
}

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", ".venv", "venv", "__pycache__", "target", "obj", ".idea", ".vscode", "coverage", ".cache", "vendor", ".gradle", ".pytest_cache", ".mypy_cache"]);
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|7z|rar|exe|dll|so|dylib|bin|class|jar|woff2?|ttf|otf|eot|mp[34]|wav|ogg|mov|avi|sqlite|db|lock|map|min\.js|min\.css|pyc|o|a|lib|pdb)$/i;
const MAX_FILE = 1_500_000;
const MAX_FILES = 6_000;

const slash = (p: string) => p.split(path.sep).join("/");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `*.ts`, `src/**\/*.test.ts`, `*.{js,ts}`: with a slash the whole relative path must match, without one the file name. */
export function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i += glob[i + 2] === "/" ? 2 : 1;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{" && glob.indexOf("}", i) > i) {
      const end = glob.indexOf("}", i);
      re += `(?:${glob.slice(i + 1, end).split(",").map(escapeRe).join("|")})`;
      i = end;
    } else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`, "i");
}

interface Found {
  abs: string;
  rel: string;
}

/** Source files under `root`, in a stable order, without dependency, build and state folders. */
interface WalkOptions { glob?: string; selfRoot?: string }
interface Walked { files: Found[]; capped: boolean }
export function walk(root: string, opts: WalkOptions = {}): Walked {
  const steps = walkSteps(root, opts);
  for (;;) { const s = steps.next(); if (s.done) return s.value; }
}
/** The same for a folder that may be big: what else IMPEX has to do goes on in between (E-1965). */
async function walkInTurns(root: string, opts: WalkOptions, turn: () => Promise<void>, signal: AbortSignal): Promise<Walked> {
  if (opts.glob) await usable(globToRegex(opts.glob), `glob (${opts.glob})`, signal);
  const steps = walkSteps(root, opts);
  for (;;) { const s = steps.next(); if (s.done) return s.value; await turn(); }
}
/** How long a pattern may take for one file, or a glob for one folder (E-1966). */
const LOOK_MS = 1_000;
const endless = (what: string) => new NotAttempted(`This ${what} would not come to an end: it repeats something that already repeats, or has many repeats or choices in a row. Write it simpler, or look for plain words.`);
/**
 * Before a pattern from a model is used: the engine must be able to translate it. Tells whether it repeats or offers a choice: without that it cannot
 * run away. With up to six of these signs it is translated in a moment: "((\b|)(\b|)…\w){3}aa" takes 0.04 s with six, 0.5 s with seven, 8 s with eight (E-1966).
 */
async function usable(re: RegExp, what: string, signal: AbortSignal): Promise<boolean> {
  const signs = re.source.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]/g, "").match(/[*+?{|]/g) ?? [];
  if (signs.length > 6 && !(await translates(re, signal))) throw endless(what);
  return signs.length > 0;
}
/** One step is one folder. */
function* walkSteps(root: string, opts: WalkOptions): Generator<undefined, Walked> {
  const base = path.resolve(root);
  const matcher = opts.glob ? globToRegex(opts.glob) : undefined;
  const wholePath = Boolean(opts.glob?.includes("/"));
  const files: Found[] = [];
  const stack = [base];
  let capped = false;
  while (stack.length) {
    yield;
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = readdirChecked(dir);
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? 1 : -1)); // popped in reverse: alphabetical
    const wanted = matcher && within(LOOK_MS, () => new Set(entries.filter((e) => matcher.test(wholePath ? slash(path.relative(base, path.join(dir, e.name))) : e.name))));
    if (matcher && !wanted) throw endless(`glob (${opts.glob})`);
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || (e.name.startsWith(".") && e.name !== ".github") || PRETEND_FILES.has(abs)) continue;
        if (opts.selfRoot && path.resolve(opts.selfRoot) === dir && (e.name === "data" || e.name === "workspace")) continue;
        stack.push(abs);
      } else if (e.isFile()) {
        if (BINARY.test(e.name) || isSensitivePath(abs)) continue;
        if (wanted && !wanted.has(e)) continue;
        const rel = slash(path.relative(base, abs));
        if (files.length >= MAX_FILES) {
          capped = true;
          return { files, capped };
        }
        files.push({ abs, rel });
      }
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return { files, capped };
}

function readText(file: string): string | undefined {
  try {
    const fd = openForRead(file); // the file that was opened is checked, not only its path (E-11)
    try {
      if (fs.fstatSync(fd).size > MAX_FILE) return undefined;
      const { data, more } = readStart(fd, MAX_FILE); // it may hold more than it says (E-1767)
      return more || data.includes(0) ? undefined : data.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/** The declarations of a source file, by language family, with their line numbers. */
export function outline(text: string, file: string): string[] {
  const ext = path.extname(file).toLowerCase();
  const patterns: RegExp[] =
    /\.(m?[jt]sx?|cjs|vue|svelte)$/.test(ext) ? [/^\s{0,2}(export\s+)?(default\s+)?(declare\s+)?(abstract\s+)?(async\s+)?(function\*?|class|interface|type|enum|namespace)\s+[\w$]+/, /^(export\s+)?(const|let|var)\s+[\w$]+\s*(:[^=]+)?=\s*(async\s*)?(\(|function|<|[\w$]+\s*=>)/, /^\s{2,4}(public |private |protected |static |async |readonly |get |set |override )*[\w$]+\s*(<[^>]*>)?\([^)]*\)\s*(:\s*[^{;]+)?\{\s*$/]
    : ext === ".py" ? [/^\s*(async\s+def|def|class)\s+\w+/]
    : ext === ".go" ? [/^(func|type)\s+(\([^)]*\)\s*)?\w+/]
    : ext === ".rs" ? [/^\s*(pub(\([^)]*\))?\s+)?(async\s+)?(unsafe\s+)?(fn|struct|enum|trait|impl|mod|type|macro_rules!)\s*[\w<>:' ]+/]
    : /\.(java|cs|kt|kts|scala|swift|dart)$/.test(ext) ? [/^\s*(@\w+\s+)*((public|private|protected|internal|static|final|abstract|sealed|open|override|async|suspend|data|partial|virtual|extern|unsafe)\s+)*(class|interface|struct|enum|record|object|trait|protocol|extension|fun|func|namespace)\s+[\w<>.]+/, /^\s{2,8}((public|private|protected|internal|static|final|abstract|override|async|virtual)\s+)+[\w<>\[\],.? ]+\s+\w+\s*\([^;]*$/]
    : /\.(c|h|cc|cpp|cxx|hpp|hh|m|mm)$/.test(ext) ? [/^(class|struct|enum|union|namespace|typedef|template)\b.*/, /^[A-Za-z_][\w:<>*&\s,]*\s+\**[\w:~]+\s*\([^;]*\)?\s*(const)?\s*\{?\s*$/]
    : /\.(rb|php|pl|lua|sh|bash|ps1|psm1|ex|exs|erl|clj|jl|r)$/.test(ext) ? [/^\s*(class|module|def|function|sub|defmodule|defp?|local function|trait|interface|filter|workflow)\s+[\w:.?!$-]+/, /^\s*[\w.-]+\s*\(\)\s*\{/]
    : ext === ".sql" ? [/^\s*(create|alter)\s+(or\s+replace\s+)?(table|view|function|procedure|index|trigger|type)\s+[\w."]+/i]
    : /\.(md|markdown)$/.test(ext) ? [/^#{1,4}\s+\S.*/]
    : /\.(css|scss|less)$/.test(ext) ? [/^[^\s@/][^{]*\{\s*$/, /^@(media|keyframes|layer|font-face)[^{]*\{/]
    : [/^\s*(class|interface|struct|enum|trait|module|namespace|def|func|fun|function|fn|sub)\s+[\w$:.]+/];
  const skip = /^\s*(if|for|while|switch|catch|else|return|do|try)\b/;
  const out: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < 160; i++) {
    const line = lines[i]!;
    if (line.length > 400 || skip.test(line)) continue;
    if (patterns.some((p) => p.test(line))) out.push(`${i + 1}: ${line.trimEnd().slice(0, 150)}`);
  }
  return out;
}

const clip = (text: string, max: number, headShare = 0.25): string => {
  if (text.length <= max) return text;
  const head = Math.floor(max * headShare);
  return `${text.slice(0, head)}\n[... ${text.length - max} characters left out ...]\n${text.slice(text.length - (max - head))}`;
};
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n/g, "\n");

/** Split a command line into arguments, honouring double and single quotes. */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | undefined;
  let has = false;
  for (const c of s.trim()) {
    if (quote) {
      if (c === quote) quote = undefined;
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (cur || has) out.push(cur);
      cur = "";
      has = false;
    } else cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}

const GIT_READ = new Set(["status", "diff", "log", "show", "blame", "ls-files", "rev-parse", "describe", "shortlog", "grep", "reflog", "cat-file", "ls-tree", "whatchanged", "merge-base", "name-rev", "count-objects", "version"]);
const GIT_NETWORK = new Set(["push", "pull", "fetch", "clone", "submodule", "ls-remote", "archive"]);
// Options that make a "looking" command run a program (-O / --open-files-in-pager, --ext-diff, --textconv), write a file (--output) or read outside the repository (--no-index): refused (audit B-13).
const GIT_REFUSED = /^(-c|--exec(=|$)|--upload-pack|--receive-pack|--config-env|--git-dir|--work-tree|-C$|-O|--open-files-in-pager|--output|--ext-diff|--textconv|--no-index)/;
// Git also accepts an unambiguous abbreviation of a long option (`git grep --open-fi=prog` runs prog) and a short option
// glued to the flags before it (`git grep -nOprog`); both got past the list above (stage 4b, bug B-31).
const GIT_DANGEROUS_LONG = ["--exec", "--upload-pack", "--receive-pack", "--config-env", "--git-dir", "--work-tree", "--open-files-in-pager", "--output", "--ext-diff", "--textconv", "--no-index"];
function gitOptionRefused(a: string): boolean {
  if (GIT_REFUSED.test(a) || /^-[A-Za-z]*O/.test(a)) return true;
  if (!a.startsWith("--") || a.length < 3) return false;
  const name = a.split("=")[0]!;
  return GIT_DANGEROUS_LONG.some((d) => d.startsWith(name));
}

/**
 * Commands that throw away uncommitted work across the whole tree, not only IMPEX's own: on 2026-11-25 IMPEX ran
 * `git checkout .` to undo its edit and wiped 19 files Claude was changing in the same checkout. Returns why, or
 * undefined when the command is allowed.
 */
export function gitDiscards(args: string[]): string | undefined {
  const sub = args.find((a) => !a.startsWith("-"));
  if (!sub) return undefined;
  const rest = args.slice(args.indexOf(sub) + 1);
  const paths = rest.filter((a) => !a.startsWith("-"));
  const whole = (p: string) => /^(\.|\.\/|\*|\.\/\*|:\/\*?|:\(top\).*)$/.test(p) || /^(\.\/)?(src|test)\/?$/.test(p);
  if ((sub === "checkout" || sub === "restore") && paths.some(whole)) return `git ${sub} ${paths.join(" ")} discards every uncommitted change, not only yours`;
  if (sub === "checkout" && rest.some((a) => a === "-f" || a === "--force")) return "git checkout --force discards uncommitted changes";
  if (sub === "reset" && rest.some((a) => a === "--hard" || a === "--merge" || a === "--keep")) return `git reset ${rest.join(" ")} discards uncommitted changes`;
  if (sub === "clean" && rest.some((a) => /^-[a-zA-Z]*f/.test(a) || a === "--force")) return "git clean deletes untracked files, which may be someone else's work";
  if (sub === "stash" && !["list", "show", "pop", "apply"].includes(paths[0] ?? "")) return "git stash takes uncommitted changes out of the tree, other people's too";
  return undefined;
}

/** How risky a git command is: looking is read-only, the network and history rewriting ask. */
export function gitKind(args: string[]): "read" | "write" | "network" | "refused" {
  if (args[0] === "git") args = args.slice(1);
  if (args.some(gitOptionRefused)) return "refused";
  const sub = args.find((a) => !a.startsWith("-"));
  if (!sub || sub === "config") return sub ? "refused" : "read";
  const rest = args.slice(args.indexOf(sub) + 1);
  const bare = rest.filter((a) => !a.startsWith("-"));
  if (sub === "reflog") return bare.some((a) => a === "expire" || a === "delete") ? "write" : "read"; // expire and delete destroy the recovery data
  if (GIT_READ.has(sub)) return "read";
  if (GIT_NETWORK.has(sub)) return "network";
  if (sub === "branch" || sub === "tag") return bare.length === 0 && !rest.some((a) => /^-(d|D|m|M|f)$|^--(delete|move|force)$/.test(a)) ? "read" : "write";
  if (sub === "stash") return bare[0] === "list" || bare[0] === "show" ? "read" : "write";
  if (sub === "remote") return bare.length === 0 || bare[0] === "show" || bare[0] === "get-url" ? "read" : "network";
  return "write";
}

const realGit: GitRunner = (args, opts) =>
  runProcess("git", args, { ...opts, env: { ...childEnv(), GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", GIT_OPTIONAL_LOCKS: "0" } });

/** The command that runs a project's own check, worked out from what is in its folder. */
export function checkCommand(dir: string, kind: "test" | "typecheck" | "lint" | "build" | "audit", filter: string | undefined, selfRoot?: string, platform: NodeJS.Platform = process.platform): { command: string } | { error: string } {
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  const quote = platform === "win32" ? psQuote : (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
  const q = filter ? quote(filter) : "";
  // Known vulnerabilities in the project's dependencies, with the ecosystem's own auditor.
  if (kind === "audit") {
    if (has("package.json")) return { command: "npm audit --omit=dev" };
    if (has("pyproject.toml") || has("requirements.txt")) return { command: "python -m pip_audit" };
    if (has("Cargo.toml")) return { command: "cargo audit" };
    if (has("go.mod")) return { command: "go run golang.org/x/vuln/cmd/govulncheck@latest ./..." };
    return { error: "No dependency manifest here to audit." };
  }
  if (selfRoot && path.resolve(selfRoot) === path.resolve(dir)) {
    // IMPEX itself: its tests are node:test files run directly. On the small Linux server one file at a time,
    // so the suite cannot run it out of memory.
    if (kind === "test") return { command: `node --import ./test/temp-sandbox.ts --test${platform === "win32" ? "" : " --test-concurrency=1"} --test-timeout=120000 "${filter ? `test/unit/*${filter}*.test.ts` : "test/unit/**/*.test.ts"}"` };
    if (kind === "typecheck" || kind === "lint" || kind === "build") return { command: "node node_modules/typescript/bin/tsc --noEmit" };
  }
  if (has("package.json")) {
    let scripts: Record<string, string> = {};
    try {
      scripts = (JSON.parse(readStart(path.join(dir, "package.json"), 2_000_000).data.toString("utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      return { error: "package.json is not valid JSON." };
    }
    if (kind === "test") return scripts.test ? { command: `npm test --silent${q ? ` -- ${q}` : ""}` } : { error: 'package.json has no "test" script. Run the tests with shell, or add one.' };
    if (kind === "typecheck") return scripts.typecheck ? { command: "npm run typecheck --silent" } : has("tsconfig.json") ? { command: "npx --no-install tsc --noEmit" } : { error: "No typecheck script and no tsconfig.json here." };
    return scripts[kind] ? { command: `npm run ${kind} --silent` } : { error: `package.json has no "${kind}" script.` };
  }
  // Linux has python3 but often no "python" (the server).
  const py = platform === "win32" ? "python" : "python3";
  const files = fs.readdirSync(dir);
  const pyTests = files.some((f) => /^test_.*\.py$|_test\.py$/.test(f));
  if (has("pyproject.toml") || has("pytest.ini") || has("setup.py") || has("requirements.txt") || has("tests") || pyTests) {
    return { command: kind === "test" ? `${py} -m pytest -q${q ? ` -k ${q}` : ""}` : kind === "typecheck" ? `${py} -m compileall -q .` : kind === "lint" ? `${py} -m ruff check .` : `${py} -m compileall -q .` };
  }
  if (has("Cargo.toml")) return { command: kind === "test" ? `cargo test${q ? ` ${q}` : ""}` : kind === "typecheck" ? "cargo check" : kind === "lint" ? "cargo clippy" : "cargo build" };
  if (has("go.mod")) return { command: kind === "test" ? `go test ./...${q ? ` -run ${q}` : ""}` : kind === "build" ? "go build ./..." : "go vet ./..." };
  if (fs.readdirSync(dir).some((f) => /\.(sln|csproj|fsproj)$/i.test(f))) return { command: kind === "test" ? `dotnet test${q ? ` --filter ${q}` : ""}` : "dotnet build" };
  if (has("pom.xml")) return { command: kind === "test" ? "mvn -q test" : "mvn -q compile" };
  if (has("build.gradle") || has("build.gradle.kts")) return { command: kind === "test" ? "gradle test" : "gradle build" };
  // A plain Node project has no package script. Node --check accepts one file per invocation.
  const sources = kind === "lint" ? [] : walk(dir, { glob: "*.{js,mjs,cjs,ts,mts,cts}" }).files;
  if (kind === "test" && sources.some((f) => /\.test\.[cm]?[jt]s$/.test(f.rel))) return { command: "node --test" };
  if ((kind === "typecheck" || kind === "build") && sources.length) {
    const script = 'for (const file of process.argv.slice(1)) { const check = require(`node:child_process`).spawnSync(process.execPath, [`--check`, file], { stdio: `inherit` }); if (check.status !== 0) process.exit(check.status ?? 1); }';
    return { command: `node --input-type=commonjs -e ${quote(script)} -- ${sources.map((f) => quote(`./${f.rel}`)).join(" ")}` };
  }
  return { error: "No known project type in this folder (package.json, pyproject.toml, Cargo.toml, go.mod, .csproj, pom.xml). Use shell with the right command." };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function codeTools(opts: CodeOptions): Tool<any>[] {
  const platform = opts.platform ?? process.platform;
  const exec = opts.exec ?? hostExec(platform);
  const shellName = hostShell(platform);
  // Models write bash on a PowerShell host (head, ls -la, &&) and fail (audit B-23).
  const shellHint = shellName === "PowerShell" ? " This is Windows PowerShell 5.1, not bash: no head, tail, grep, ls -la, find or &&. Use Select-Object -First N, Select-String, Get-ChildItem, and ; to chain." + knownFoldersNote(opts.folders ?? knownFolders()) : "";
  const git = opts.git ?? realGit;
  const own = (p: string) => isOwnSource(opts.selfRoot, p);
  const writeRisk = (p: string): Risk => (isInside(opts.workspace, p) && !isSensitivePath(p) ? "reversible" : "consequential");
  const ownFolder = (dir: string) => Boolean(opts.selfRoot) && (path.resolve(dir) === path.resolve(opts.selfRoot!) || own(path.join(dir, "x")));
  // A relative path is resolved against IMPEX's own folder, so a model that names a workspace file with these
  // tools creates a new top-level folder in the checkout: the 2026-12-07 build exercise wrote
  // w-5eopvafu7hcd/check-safety.cjs there (a workspace task's file, resolved against the process folder).
  // A task's files belong in its workspace (workspace_write); a new top-level folder is refused, while an
  // existing folder (src, test, docs, scripts, deploy, workspace) still takes new files.
  const guardTopFolder = (file: string) => {
    if (!opts.selfRoot) return;
    const root = path.resolve(opts.selfRoot);
    const rel = path.relative(root, path.resolve(file));
    if (!rel || path.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${path.sep}`)) return;
    const parts = rel.split(/[\\/]/);
    if (parts.length < 2) return; // a file at the top of the folder
    const first = parts[0]!;
    if (!fs.existsSync(path.join(root, first))) {
      throw new Error(`That would create a new folder "${first}" in IMPEX's own folder. Files for a task belong in its workspace: use workspace_write with the workspace id. To work on a separate project, give an absolute path outside IMPEX's folder.`);
    }
  };
  const guardWrite = (file: string) => {
    const inData = opts.dataDir !== undefined && (path.resolve(file) === path.resolve(opts.dataDir) || isInside(opts.dataDir, file));
    if (inData || isOwnState(opts.selfRoot, file) || isPermissionState({ selfRoot: opts.selfRoot, dataDir: opts.dataDir }, file)) throw new Error("That is IMPEX's own state or secrets (data/, .env, .git, node_modules, the lock file): the code tools never change it. Settings are Michael's to change in the window.");
    // Without the undo journal nothing of it is changed, whoever asks (ADR-0404: with full access open a copy is kept first).
    if (isProtectedControl(opts.selfRoot, file) && !(opts.onBeforeWrite && fullAccessOpen())) throw new Error("That file is one of the controls that hold IMPEX to Michael's rules (its safety code: the governor, his standing rules and grants, the business policy engine, the injection guard, the fence, secrets, the logger, the $0 rule). IMPEX does not change them itself: tell Michael what you would change and why.");
    guardTopFolder(file);
    if (own(file)) opts.onBeforeWrite?.(file);
  };

  const limitsMoney = (p: string) => isMoneyCode(opts.selfRoot, path.resolve(p));
  // While full access is open (ADR-0404) a change of what keeps his spending under his limits is asked about each time; for the rest of
  // IMPEX's own program src/override/gate.ts decides from `ownPart`.
  const moneyAsk = (p: string) => (fullAccessOpen() && limitsMoney(p) ? `it changes ${ownName(p)}, a part of my own program that keeps your spending under your limits.` : undefined);
  const ownName = (p: string) => path.relative(path.resolve(opts.selfRoot!), path.resolve(p)).split(path.sep).join("/");
  const ownPart = (p: string) => (isGuardCode(opts.selfRoot, path.resolve(p)) ? { guard: ownName(p) } : isOwnProgram(opts.selfRoot, path.resolve(p)) ? { program: ownName(p) } : undefined);
  const write = (file: string, text: string, o?: Parameters<typeof writeChecked>[2]) => {
    writeChecked(file, text, o);
    opts.onWritten?.(file);
  };
  const guarded: ProtectedOptions = { selfRoot: opts.selfRoot, dataDir: opts.dataDir, linked: opts.linked, keep: opts.keep };

  const searchInput = z.object({
    pattern: z.string().min(1).max(300).describe("Text or a regular expression."),
    path: z.string().max(500).optional().describe("Folder or file to search. Default: IMPEX's own folder."),
    glob: z.string().max(120).optional().describe('Only these files, e.g. "*.ts" or "src/**/*.py".'),
    context: z.number().int().min(0).max(20).optional().describe("Lines shown around each match. Default 0."),
    max_results: z.number().int().min(1).max(100).optional().describe("Default 40."),
    ignore_case: z.boolean().optional(),
    files_only: z.boolean().optional().describe("List only the files that match."),
  }).strict();
  const codeSearch: Tool<z.infer<typeof searchInput>> = {
    name: "code_search",
    description: "Search source files for text or a regular expression, like grep. Returns path:line: text for each match. Skips dependency and build folders. Use it to find where something is defined or used before reading or editing.",
    risk: "read_only",
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => !own(path.resolve(i.path ?? ".", "x")) && !own(path.resolve(i.path ?? ".")) && thirdPartyPlace(path.resolve(i.path ?? ".")),
    // A folder walk skips secret files; naming one file bypassed that (E-432), so it asks like read_code.
    riskFor: (i): Risk => (i.path !== undefined && isSensitivePath(i.path) ? "consequential" : "read_only"),
    input: searchInput,
    async run(i, { signal }) {
      const root = path.resolve(i.path ?? ".");
      if (!fs.existsSync(root)) throw notThere(root, { folder: !path.extname(root), marked: true });
      const single = fs.statSync(root).isFile(), turn = inTurns(signal);
      const { files, capped } = single ? { files: [{ abs: root, rel: path.basename(root) }], capped: false } : await walkInTurns(root, { ...(i.glob ? { glob: i.glob } : {}), ...(opts.selfRoot ? { selfRoot: opts.selfRoot } : {}) }, turn, signal);
      let re: RegExp;
      try {
        re = new RegExp(i.pattern, i.ignore_case ? "i" : "");
      } catch {
        re = new RegExp(escapeRe(i.pattern), i.ignore_case ? "i" : "");
      }
      const max = i.max_results ?? 40;
      const ctx = i.context ?? 0;
      const mayRunAway = await usable(re, "pattern", signal);
      const out: string[] = [];
      const hitFiles: string[] = [];
      let hits = 0;
      let more = false;
      let outside = false;
      for (const f of files) {
        await turn();
        const text = readText(f.abs);
        if (text === undefined) continue;
        const lines = text.split(/\r?\n/);
        const look = () => {
          const at: number[] = [];
          for (let n = 0; n < lines.length && at.length <= max - hits; n++) if (lines[n]!.length <= 2_000 && re.test(lines[n]!)) at.push(n);
          return at;
        };
        const at = mayRunAway ? within(LOOK_MS, look) : look();
        if (!at) throw endless(`pattern, here in ${f.rel},`);
        more = at.length > max - hits;
        if (more) at.pop();
        hits += at.length;
        if (at.length) hitFiles.push(`${f.rel} (${at.length})`);
        outside ||= at.length > 0 && !i.files_only && carriesOutsideText(f.abs);
        if (!i.files_only) for (const n of at) {
          for (let k = Math.max(0, n - ctx); k < n; k++) out.push(`${f.rel}-${k + 1}- ${lines[k]!.trimEnd().slice(0, 220)}`);
          out.push(`${f.rel}:${n + 1}: ${lines[n]!.trim().slice(0, 220)}`);
          for (let k = n + 1; k <= Math.min(lines.length - 1, n + ctx); k++) out.push(`${f.rel}-${k + 1}- ${lines[k]!.trimEnd().slice(0, 220)}`);
          if (ctx) out.push("--");
        }
        if (more) break;
      }
      if (hits === 0) return `No match for ${JSON.stringify(i.pattern)} in ${root} (${files.length} files searched${i.glob ? `, glob ${i.glob}` : ""}). Try a shorter pattern, ignore_case, or another folder.`;
      const head = `${hits}${more ? "+" : ""} match${hits === 1 ? "" : "es"} in ${hitFiles.length} file${hitFiles.length === 1 ? "" : "s"} under ${root}:`;
      const tail = [more ? `[More matches exist: narrow the pattern, add a glob, or raise max_results.]` : "", capped ? `[Only the first ${MAX_FILES} files were searched: give a narrower path.]` : ""].filter(Boolean);
      return { text: [head, ...(i.files_only ? hitFiles : out), ...tail].join("\n"), ...(outside ? { outside } : {}) };
    },
  };

  const outlineInput = z.object({ path: z.string().min(1).max(500).describe("A source file, or a folder for its tree."), depth: z.number().int().min(1).max(4).optional().describe("Folder levels. Default 2.") }).strict();
  const codeOutline: Tool<z.infer<typeof outlineInput>> = {
    name: "code_outline",
    description: "The map before the detail. For a folder: its tree with each file's line count. For a file: its functions, classes and types with line numbers. Use it to learn a codebase and to find the lines to read.",
    risk: "read_only",
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => !own(path.resolve(i.path, "x")) && !own(path.resolve(i.path)) && thirdPartyPlace(path.resolve(i.path)),
    riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
    input: outlineInput,
    async run(i, { signal }) {
      const target = path.resolve(i.path);
      if (!fs.existsSync(target)) throw notThere(target, { folder: !path.extname(target), marked: true });
      const stat = fs.statSync(target);
      if (stat.isFile()) {
        const text = readText(target);
        if (text === undefined) return `${target} is binary or too large to outline.`;
        const symbols = outline(text, target);
        const lines = text.split(/\r?\n/).length;
        return symbols.length ? `${target} (${lines} lines):\n${symbols.join("\n")}` : `${target} (${lines} lines): no declarations recognised. Read it with read_code.`;
      }
      const depth = i.depth ?? 2;
      const turn = inTurns(signal);
      const { files, capped } = await walkInTurns(target, opts.selfRoot ? { selfRoot: opts.selfRoot } : {}, turn, signal);
      const dirs = new Map<string, { files: string[]; deeper: number }>();
      for (const f of files) {
        await turn();
        const parts = f.rel.split("/");
        const dir = parts.slice(0, Math.min(parts.length - 1, depth)).join("/");
        const slot = dirs.get(dir) ?? { files: [], deeper: 0 };
        if (parts.length - 1 > depth) slot.deeper++;
        else {
          const text = files.length <= 400 ? readText(f.abs) : undefined;
          slot.files.push(`${parts.at(-1)}${text !== undefined ? ` (${text.split("\n").length})` : ""}`);
        }
        dirs.set(dir, slot);
      }
      const out = [`${target}: ${files.length}${capped ? "+" : ""} source files (line counts in brackets)`];
      for (const [dir, slot] of [...dirs].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(0, 120)) {
        const list = slot.files.slice(0, 40).join(", ") + (slot.files.length > 40 ? `, ... ${slot.files.length - 40} more` : "");
        out.push(`${dir || "."}/: ${list}${slot.deeper ? `${list ? "; " : ""}${slot.deeper} files deeper` : ""}`);
      }
      return clip(out.join("\n"), 9_000, 0.9);
    },
  };

  const readInput = z.object({
    path: z.string().min(1).max(500),
    start_line: z.number().int().min(1).optional().describe("First line to show. Default 1."),
    end_line: z.number().int().min(1).optional().describe("Last line to show. At most 300 lines come back at once."),
  }).strict();
  const readCode: Tool<z.infer<typeof readInput>> = {
    name: "read_code",
    description: 'Read a source file with line numbers ("12| text"), at most 300 lines at a time. Read the lines you are about to change; the numbers are not part of the file.',
    risk: "read_only",
    riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => !own(i.path) && thirdPartyPlace(path.resolve(i.path)),
    input: readInput,
    async run(i) {
      const file = path.resolve(i.path);
      mustBeFile(file, { marked: true });
      const text = readText(file);
      if (text === undefined) return `${file} is binary, larger than ${MAX_FILE / 1000} KB, or cannot be read.`;
      const lines = text.split(/\r?\n/);
      const from = Math.min(i.start_line ?? 1, Math.max(1, lines.length));
      let to = Math.min(lines.length, i.end_line ?? from + 199, from + 299);
      const body: string[] = [];
      let chars = 0;
      for (let n = from; n <= to; n++) {
        const row = `${n}| ${lines[n - 1]!.replace(/\r$/, "").slice(0, 400)}`;
        chars += row.length + 1;
        if (chars > 16_000) {
          to = n - 1;
          break;
        }
        body.push(row);
      }
      const rest = to < lines.length ? `\n[${lines.length - to} more lines: read_code with start_line ${to + 1}]` : "";
      return `${file} (lines ${from}-${to} of ${lines.length})\n${body.join("\n")}${rest}`;
    },
  };

  const editInput = z.object({
    path: z.string().min(1).max(500),
    old_text: z.string().min(1).max(20_000).describe("The exact text to replace, copied from the file without line numbers. Include enough lines to be unique."),
    new_text: z.string().max(40_000).describe("What to put there instead. Empty to delete."),
    replace_all: z.boolean().optional().describe("Replace every occurrence. Default: exactly one must match."),
  }).strict();
  const editCode: Tool<z.infer<typeof editInput>> = {
    name: "edit_code",
    description: "Change a file by replacing an exact piece of its text. Read the lines first; the old text must match exactly once. Make small edits, one at a time. A relative path is inside IMPEX's own folder; a file of a project workspace is changed with workspace_write. Inside IMPEX's workspace it runs at once, elsewhere it asks Michael.",
    risk: "consequential",
    riskFor: (i): Risk => writeRisk(i.path),
    mustAsk: (i) => moneyAsk(i.path),
    guardsMoney: (i) => limitsMoney(i.path),
    ownPart: (i) => ownPart(i.path),
    group: CODE_GROUP,
    input: editInput,
    async run(i, ctx) {
      const file = path.resolve(i.path);
      if (!fs.existsSync(file)) throw new NotAttempted(`${notThere(file).message} Use write_code to create it.`);
      const text = readText(file);
      if (text === undefined) throw new Error(`${file} is binary or too large to edit.`);
      const eol = text.includes("\r\n") ? "\r\n" : "\n";
      // The line numbers of read_code are not part of the file: a copy that kept them is cleaned.
      const numbered = (s: string) => s.split(/\r?\n/).every((l) => /^\s*\d+\| ?/.test(l) || l === "");
      const clean = (s: string) => (numbered(i.old_text) ? s.split(/\r?\n/).map((l) => l.replace(/^\s*\d+\| ?/, "")).join("\n") : s).replace(/\r?\n/g, eol);
      const oldText = clean(i.old_text);
      const newText = clean(i.new_text);
      if (oldText === newText) throw new Error("old_text and new_text are the same: nothing to change.");
      const count = text.split(oldText).length - 1;
      if (count === 0 && !i.replace_all) {
        // Free models often get indentation or trailing spaces slightly wrong. When exactly one block matches with
        // each line's outer whitespace ignored, edit that block and keep the file's own indentation.
        const lines = text.split(/\r?\n/);
        const want = oldText.split(/\r?\n/).map((l) => l.trim());
        while (want.length && !want[0]) want.shift();
        while (want.length && !want[want.length - 1]) want.pop();
        const hits: number[] = [];
        if (want.length) for (let s = 0; s + want.length <= lines.length && hits.length < 2; s++) if (want.every((w, k) => lines[s + k]!.trim() === w)) hits.push(s);
        if (hits.length === 1) {
          guardWrite(file);
          const s = hits[0]!;
          const fileIndent = /^\s*/.exec(lines[s]!)![0];
          const newLines = newText.split(/\r?\n/);
          const theirIndent = /^\s*/.exec(newLines.find((l) => l.trim()) ?? "")![0];
          const fixed = newText ? newLines.map((l) => (l.startsWith(theirIndent) ? fileIndent + l.slice(theirIndent.length) : l)) : [];
          lines.splice(s, want.length, ...fixed);
          writingScratch(file, ctx, false, () => write(file, lines.join(eol)));
          return `Edited ${file} at line ${s + 1} (matched ignoring indentation).\n${lines.slice(Math.max(0, s - 1), s + Math.min(fixed.length, 10) + 1).map((l, k) => `${Math.max(1, s) + k}| ${l.slice(0, 200)}`).join("\n")}`;
        }
      }
      if (count === 0) {
        const first = oldText.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 3) ?? "";
        const at = first ? text.split(/\r?\n/).findIndex((l) => l.includes(first)) : -1;
        throw new Error(`old_text was not found in ${file}. It must match the file exactly, including spaces and indentation.${at >= 0 ? ` A similar line is at line ${at + 1}: read_code lines ${Math.max(1, at - 2)}-${at + 12} and copy from there.` : " Read the file again with read_code."}`);
      }
      if (count > 1 && !i.replace_all) {
        const where: number[] = [];
        for (let pos = text.indexOf(oldText); pos >= 0 && where.length < 6; pos = text.indexOf(oldText, pos + 1)) where.push(text.slice(0, pos).split("\n").length);
        throw new Error(`old_text matches ${count} places in ${file} (lines ${where.join(", ")}). Add surrounding lines so it matches one, or set replace_all.`);
      }
      guardWrite(file);
      const at = text.indexOf(oldText);
      writingScratch(file, ctx, false, () => write(file, i.replace_all ? text.split(oldText).join(newText) : text.slice(0, at) + newText + text.slice(at + oldText.length)));
      const line = text.slice(0, at).split("\n").length;
      const after = readChecked(file, "utf8").split(/\r?\n/);
      const span = newText ? newText.split(/\r?\n/).length : 0;
      const show = after.slice(Math.max(0, line - 2), Math.min(after.length, line + Math.min(span, 10) + 1)).map((l, k) => `${Math.max(1, line - 1) + k}| ${l.slice(0, 200)}`);
      return `Edited ${file}${count > 1 ? ` (${count} places)` : ""} at line ${line}. It now reads:\n${show.join("\n")}${span > 10 ? "\n[...]" : ""}\nRun the tests before you call it done.`;
    },
  };

  const writeInput = z.object({ path: z.string().min(1).max(500), content: z.string().max(400_000), overwrite: z.boolean().optional().describe("Replace an existing file. Default false: use edit_code to change a file.") }).strict();
  const writeCode: Tool<z.infer<typeof writeInput>> = {
    name: "write_code",
    description: "Create a new source file (folders are created). To change an existing file use edit_code; replacing a whole file needs overwrite. A relative path is inside IMPEX's own folder; a task's files go to workspace_write. Inside IMPEX's workspace it runs at once, elsewhere it asks Michael.",
    risk: "consequential",
    riskFor: (i): Risk => writeRisk(i.path),
    mustAsk: (i) => moneyAsk(i.path),
    guardsMoney: (i) => limitsMoney(i.path),
    ownPart: (i) => ownPart(i.path),
    group: CODE_GROUP,
    input: writeInput,
    async run(i, ctx) {
      const file = path.resolve(i.path);
      if (namesFolder(i.path)) throw new Error(`${i.path} names a folder: give the file a name too. Folders are made with the files in them.`);
      const exists = fs.existsSync(file);
      if (exists && !i.overwrite) throw new Error(`${file} already exists. Change it with edit_code, or pass overwrite: true to replace all of it.`);
      guardWrite(file);
      writingScratch(file, ctx, true, () => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        write(file, i.content, { exclusive: !i.overwrite });
      });
      return `${exists ? "Replaced" : "Created"} ${file} (${i.content.split("\n").length} lines).`;
    },
  };

  const checkInput = z.object({
    path: z.string().max(500).optional().describe("The project's folder. Default: IMPEX's own folder."),
    kind: z.enum(["test", "typecheck", "lint", "build", "audit"]).optional().describe("Default test. audit checks the dependencies for known vulnerabilities."),
    filter: z.string().max(120).regex(/^[\w .:/\\*@-]+$/).optional().describe("Run only tests whose name or file matches."),
  }).strict();
  const runChecks: Tool<z.infer<typeof checkInput>> = {
    name: "run_checks",
    description: "Run a project's own tests, typecheck, linter or build (npm, pytest, cargo, go, dotnet, maven: worked out from the folder) and return PASSED or FAILED with the end of the output. Run it after every change.",
    risk: "consequential",
    riskFor: (i): Risk => {
      const dir = path.resolve(i.path ?? ".");
      return isInside(opts.workspace, path.join(dir, "x")) || ownFolder(dir) ? "reversible" : "consequential";
    },
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => !ownFolder(path.resolve(i.path ?? ".")) && thirdPartyPlace(path.resolve(i.path ?? ".")),
    input: checkInput,
    async run(i, ctx) {
      const dir = path.resolve(i.path ?? ".");
      mustBeFolder(dir, { marked: true });
      const kind = i.kind ?? "test";
      const cmd = checkCommand(dir, kind, i.filter, opts.selfRoot, platform);
      if ("error" in cmd) throw new Error(cmd.error);
      // A project's tests are programs like any other: they change nothing of IMPEX's own (ADR-0408).
      const own = { selfRoot: opts.selfRoot, dataDir: opts.dataDir, linked: opts.linked };
      const r = await runGuarded(cmd.command, dir, own, async () => {
        const r = await exec(cmd.command, { signal: ctx.signal, timeoutMs: 420_000, cwd: dir });
        const output = plain([r.stdout, r.stderr].filter((s) => s.trim()).join("\n")).trim();
        return { ok: r.code === 0, text: `${r.code === 0 ? "PASSED" : `FAILED (exit code ${r.code})`}: ${cmd.command}\n${clip(output, 5_000, 0.15) || "(no output)"}`, failed: r.code !== 0 };
      }, { tainted: ctx.tainted, what: "These checks" });
      return { text: r.failed && r.ok ? r.text.replace(/^PASSED: /m, "FAILED: ") : r.text, failed: r.failed };
    },
  };

  const shellInput = z.object({
    command: z.string().min(1).max(8000).describe(`A ${shellName} command.`),
    cwd: z.string().max(500).optional().describe("Folder to run in."),
    timeout_s: z.number().int().min(1).max(900).optional().describe("Default 120; 600 for a test run, a build or an install."),
  }).strict();
  const shell: Tool<z.infer<typeof shellInput>> = {
    name: "shell",
    description: `Run a ${shellName} command in a project folder and return its output and exit code: run a program, install packages, start a script, anything the other code tools do not cover. Asks Michael first.${shellHint}`,
    risk: "consequential",
    group: CODE_GROUP,
    untrustedOutput: true,
    // Local output is Michael's own computer; a command that fetches from the network, or works where others' text lands, is not (trust.ts).
    untrustedFor: (i) => commandIsThirdParty(i.command, i.cwd),
    input: shellInput,
    async run(i, ctx) {
      // Safety code and permission state are never changed by a command (ADR-0281).
      return runGuarded(i.command, i.cwd, guarded, () => keepingScratch(i.command, i.cwd, ctx, async () => {
        // Models write bash whatever this tool says of itself: such a line is run as the PowerShell it means (ADR-0525).
        const meant = platform === "win32" ? forPowerShell(i.command) : undefined;
        const asked = askExits(meant?.script ?? i.command, platform === "win32");
        const seconds = timeLimit(i.command, i.timeout_s, 120);
        const r = await exec(asked.script, { signal: ctx.signal, timeoutMs: seconds * 1000, ...(i.cwd ? { cwd: path.resolve(i.cwd) } : {}) }).catch((e: unknown) => { throw outOfTime(e, seconds, i.timeout_s, 900); });
        const { stdout, exits } = asked.read(r.stdout);
        const parts = [`exit code ${r.code}${exitsNote(r.code, exits)}`];
        if (stdout.trim()) parts.push(clip(plain(stdout).trim(), 7_000));
        if (r.stderr.trim()) parts.push(`stderr:\n${clip(plain(r.stderr).trim(), 3_000)}`);
        if (meant && r.code !== 0) parts[parts.length - 1] += ranAsNote(meant);
        return { text: parts.join("\n"), failed: r.code !== 0, ...(exits ? { exits } : {}) };
      }, { platform }), { tainted: ctx.tainted });
    },
  };

  const gitInput = z.object({
    args: z.string().min(1).max(2000).describe('Everything after "git", e.g. "status --short", "diff -- src/app.ts", "log --oneline -10", "commit -am \\"fix: ...\\"".'),
    cwd: z.string().max(500).optional().describe("The repository folder. Default: IMPEX's own folder."),
  }).strict();
  const gitTool: Tool<z.infer<typeof gitInput>> = {
    name: "git",
    description: "Run a git command in a repository. Looking (status, diff, log, show, blame) runs at once; committing and branching ask outside IMPEX's workspace; anything that uses the network (push, pull, fetch, clone) always asks.",
    risk: "consequential",
    riskFor: (i): Risk => {
      const kind = gitKind(splitArgs(i.args));
      if (kind === "read") return "read_only";
      return kind === "write" && isInside(opts.workspace, path.join(path.resolve(i.cwd ?? "."), "x")) ? "reversible" : "consequential";
    },
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => (!ownFolder(path.resolve(i.cwd ?? ".")) && thirdPartyPlace(path.resolve(i.cwd ?? "."))) || gitKind(splitArgs(i.args)) === "network",
    input: gitInput,
    async run(i, ctx) {
      const args = splitArgs(i.args);
      if (args[0] === "git") args.shift();
      if (gitKind(args) === "refused") throw new Error("That git option is not allowed here (configuration overrides and alternate programs). Use plain git commands.");
      const discard = gitDiscards(args);
      if (discard) throw new Error(`Refused: ${discard}. Other work (Michael's, Claude's) may be uncommitted in this checkout. To undo your own change, use self_undo, or git checkout/restore naming only the files you changed.`);
      const cwd = path.resolve(i.cwd ?? ".");
      // A checkout, merge, apply or stash in IMPEX's own folder changes files as surely as a shell command (ADR-0281).
      return runGuarded(["git", ...args].join(" "), cwd, guarded, async () => {
        const r = await git(["--no-pager", ...args], { cwd, signal: ctx.signal, timeoutMs: 120_000 });
        const out = plain([r.stdout, r.stderr].filter((s) => s.trim()).join("\n")).trim();
        return { text: `${r.code === 0 ? "" : `exit code ${r.code}\n`}${clip(out, 8_000, 0.7) || "(no output)"}`, failed: r.code !== 0 };
      }, { tainted: ctx.tainted });
    },
  };

  // Technical memory that stays with the project (ADR-0033): what was decided, what broke and why, how to run it.
  // It is a plain file in the project, so it survives restarts and the next task starts from it.
  const NOTES = ".impex-notes.md";
  const memoryInput = z.object({
    path: z.string().min(1).max(500).describe("The project's folder."),
    note: z.string().min(3).max(1500).optional().describe("A fact worth keeping: a decision and its reason, how to build or test, a bug's root cause. Leave out to read the notes."),
  }).strict();
  const projectMemory: Tool<z.infer<typeof memoryInput>> = {
    name: "project_memory",
    description: "Read or add to a project's engineering notes (decisions, how to run and test it, root causes of past bugs). Read them at the start of work on a project; add a note when you learn something the next task will need.",
    risk: "reversible",
    riskFor: (i): Risk => (i.note === undefined ? "read_only" : writeRisk(path.join(i.path, NOTES))),
    group: CODE_GROUP,
    untrustedOutput: true,
    untrustedFor: (i) => !ownFolder(path.resolve(i.path)) && thirdPartyPlace(path.resolve(i.path)),
    privateResult: (text) => isPrivateFile(text.split("\n", 1)[0]!), // the notes come below the file's own path (E-1498)
    input: memoryInput,
    async run(i, ctx) {
      const dir = path.resolve(i.path);
      mustBeFolder(dir, { marked: true });
      // IMPEX's own notes are part of its state, not its source: they live in docs/.
      const file = ownFolder(dir) ? path.join(path.resolve(opts.selfRoot!), "docs", "engineering-notes.md") : path.join(dir, NOTES);
      if (i.note === undefined) {
        const text = fs.existsSync(file) ? readChecked(file, "utf8") : "";
        return text.trim() ? `${file}\n${text.slice(-6_000)}` : `No engineering notes for ${dir} yet. Add one when you learn how it is built, tested or why something broke.`;
      }
      if (own(file)) opts.onBeforeWrite?.(file);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeChecked(file, `- ${new Date(ctx.now()).toISOString().slice(0, 10)}: ${i.note.replace(/\s+/g, " ").trim()}\n`, { append: true });
      return `Noted in ${file}.`;
    },
  };
  // The repository's own instructions (AGENTS.md, CLAUDE.md) come with the first result from it (ADR-0095).
  const instructions = opts.instructions ?? createInstructionsTracker();
  const withInstructions = <I,>(t: Tool<I>): Tool<I> => ({
    ...t,
    async run(i, ctx) {
      const out = await t.run(i, ctx);
      const given = (i as { path?: string; cwd?: string });
      const target = path.resolve(given.path ?? given.cwd ?? opts.selfRoot ?? ".");
      let dir = target;
      try { if (!fs.statSync(target).isDirectory()) dir = path.dirname(target); } catch { dir = path.dirname(target); }
      // A tool whose result never taints the task does not carry a downloaded repository's instructions: they come
      // with the next tool that reads there, whose own untrustedFor marks the task (review finding, ADR-0095).
      if (!t.untrustedOutput && thirdPartyPlace(dir)) return out;
      const extra = instructions.take(ctx.sessionId ?? "local", dir);
      if (!extra) return out;
      return typeof out === "string" ? out + extra : { ...out, text: out.text + extra };
    },
  });
  return [codeSearch, codeOutline, readCode, editCode, writeCode, runChecks, shell, gitTool, projectMemory].map((t) => withInstructions(t as Tool<unknown>));
}
