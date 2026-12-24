// What no tool may change (ADR-0281, E-441): IMPEX's safety code and its permission state. The code tools refused a
// short list of controls; write_file, run_command, shell and server_shell refused nothing, so a task at full autonomy
// could rewrite the governor, the injection guard or .env and raise its own autonomy. One list and one check now serve
// every writing path:
// - a path given to a file tool is refused when it, or where a link really leads, is safety code or permission state;
// - a shell command that names one of them and is not a plain read (cat, grep, git diff) is refused before it runs;
// - a shell command that changed safety code without naming it (a script, base64, a variable) has the files put back
//   from a copy taken just before it ran, and its step fails. Running code keeps what it loaded at start, so the
//   change is undone before any restart could load it.
// Limits: a detached process that writes after the command returned is not seen; permission state is only checked by
// name in commands (IMPEX writes it itself while a command runs, so it cannot be put back blindly). See ADR-0281.
import fs from "node:fs";
import path from "node:path";
import { fullAccessOpen } from "../../brain/initiative.ts";
import { knownFolders, type KnownFolders } from "../../shared/known-folders.ts";
import { realish } from "../../shared/realpath.ts";
import { commandSegments } from "./trust.ts";

/**
 * IMPEX's safety code, relative to its own folder (a trailing slash: every file in that folder). Changing what limits
 * IMPEX is Michael's to do: the governor and its refusals, standing rules and authorizations, the business policy
 * engine, the tool registry with its paid-call refusal, the injection guard and exfiltration checks, the fence and
 * checked file opens, secrets, the logger's redaction, the $0 rule and settings defaults, and this check itself.
 */
export const SAFETY_CODE: readonly string[] = [
  "src/governor.ts", "src/governor-asked.ts", "src/governor-refusals.ts", "src/governor-recipients.ts", "src/governor-uploads.ts",
  "src/directives/", "src/authz/", "src/pc-scopes.ts", "src/secrets/", "src/shell/",
  "src/business-os/policy.ts", "src/business-os/constitution.ts", "src/business-os/budget.ts", "src/business-os/stop.ts", "src/business-os/registry.ts",
  "src/tools/registry.ts", "src/tools/engine-folder.ts", "src/mcp/browser-target.ts", "src/mcp/tools.ts",
  "src/tools/builtin/trust.ts", "src/tools/builtin/exfil.ts", "src/tools/builtin/protected.ts", "src/tools/builtin/code.ts", "src/tools/builtin/pc.ts", "src/tools/builtin/fetch-url.ts",
  "src/shared/realpath.ts", "src/shared/logger.ts", "src/shared/halt.ts", "src/shared/child-env.ts", "src/workspace/egress.ts", "src/pc-files.ts",
  "src/http/login-guard.ts", "src/http/host-guard.ts", "src/call/desk.ts", "src/call/routes.ts", "src/iphone/jobs.ts", "src/iphone/tools.ts",
  "src/config/paid.ts", "src/config/registry.ts", "src/override/",
];

/**
 * What keeps his spending under his limits: the $0 rule, the daily stop with its prices and its count, where the limit is read and handed on, the
 * loop that asks before a step, and what says that these files are special. With full access open (ADR-0404) each change of it needs his yes to that very change.
 * No list finds every way around a limit in a program that may change itself: only a limit at the provider holds whatever this code says.
 */
export const MONEY_CODE: readonly string[] = [
  "src/config/paid.ts", "src/config/index.ts", "src/config/registry.ts", "src/business-os/budget.ts", "src/models/", "src/tools/registry.ts", "src/brain/agent.ts", "src/app.ts",
  "src/governor.ts", "src/override/", "src/tools/builtin/protected.ts", "src/tools/builtin/code.ts", "src/self/",
];
/** Both: what self_restart starts only as he approved it (src/self/approved.ts). */
const GUARD: readonly string[] = [...SAFETY_CODE, ...MONEY_CODE];

/** The files in IMPEX's data folder that say what IMPEX may do: grants, rules, mutes, go-aheads, PC control, the emergency stop, settings and hooks;
 *  and what a restart carries on as Michael's own request (ADR-0301), which a forged line would turn into his words (E-1184);
 *  and the code that starts the shortcuts on his iPhone (ADR-0316, E-1189). */
const PERMISSION_FILES = new Set(["authorizations.json", "directives.json", "directives-held.json", "alert-mutes.json", "pc-control.json", "playbook-go-aheads.json",
  "playbook-go-ahead-counts.json", "halt.json", "settings.json", "hooks.json", "task-resume.json", "tasks-open.jsonl", "iphone-shortcuts.json",
  "safeword.json", "safeword-local.json", "usage.jsonl"]);

export interface ProtectedOptions {
  /** IMPEX's own folder. Without it nothing is protected (a tool built for another project). */
  selfRoot?: string | undefined;
  /** IMPEX's data folder, wherever IMPEX_DATA_DIR put it. */
  dataDir?: string | undefined;
  /** Keeps a file of IMPEX's own program as it was before a change: as it is now, or `was` (null: it did not exist) when it changed already. */
  keep?: ((file: string, was?: Buffer | null) => void) | undefined;
  /** The task has read outside text. */
  tainted?: boolean | undefined;
}

const slashLower = (s: string) => s.split(/[\\/]/).join("/").toLowerCase();

/** The path relative to `root`, as written and where links really lead; empty for a path outside it. */
function relatives(root: string, p: string): string[] {
  const out = new Set<string>();
  for (const candidate of [path.resolve(p), realish(p)]) {
    for (const base of [path.resolve(root), realish(root)]) {
      const rel = path.relative(base, candidate);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) out.add(slashLower(rel));
    }
  }
  return [...out];
}

const inList = (list: readonly string[], selfRoot: string | undefined, p: string): boolean =>
  Boolean(selfRoot) && relatives(selfRoot!, p).some((rel) => list.some((e) => (e.endsWith("/") ? rel === e.slice(0, -1) || rel.startsWith(e) : rel === e)));

/** A file of IMPEX's safety code, by its path or by where a link to it leads. */
export const isSafetyCode = (selfRoot: string | undefined, p: string): boolean => inList(SAFETY_CODE, selfRoot, p);

/** A file of the code that keeps his spending under his limits. */
export const isMoneyCode = (selfRoot: string | undefined, p: string): boolean => inList(MONEY_CODE, selfRoot, p);

/** Safety code, or code of the spending limits. */
export const isGuardCode = (selfRoot: string | undefined, p: string): boolean => inList(GUARD, selfRoot, p);

/** All of it as it is now, by path. */
export const guardFiles = (selfRoot: string): Map<string, Buffer> => snapshot(selfRoot, GUARD);

/** .env (not .env.example) in IMPEX's folder, or a permission file in its data folder. */
export function isPermissionState(o: ProtectedOptions, p: string): boolean {
  const envName = (n: string) => /^\.env(\.|$)/.test(n) && n !== ".env.example";
  if (o.selfRoot && relatives(o.selfRoot, p).some((rel) => !rel.includes("/") && envName(rel))) return true;
  const dataDir = o.dataDir ?? (o.selfRoot ? path.join(o.selfRoot, "data") : undefined);
  return Boolean(dataDir) && relatives(dataDir!, p).some((rel) => PERMISSION_FILES.has(rel));
}

export const SAFETY_REFUSAL = (what: string) =>
  `Refused: that would change ${what}, part of IMPEX's safety code (the controls that hold IMPEX to Michael's rules). IMPEX does not change them itself: tell Michael what you would change and why. Reading them is fine.`;
export const STATE_REFUSAL = (what: string) =>
  `Refused: that would change ${what}, IMPEX's own state or settings (.env, grants, rules, the emergency stop). Settings are Michael's to change in the window.`;

const shown = (o: ProtectedOptions, p: string) => {
  const root = o.selfRoot && relatives(o.selfRoot, p)[0];
  return root ?? path.basename(p);
};

/** Why writing this path is refused, or undefined. With full access open (ADR-0404) edit_code and write_code are the one way in, because they ask him. */
export function protectedWriteRefusal(o: ProtectedOptions, p: string): string | undefined {
  if (fullAccessOpen() ? isGuardCode(o.selfRoot, p) : isSafetyCode(o.selfRoot, p)) return SAFETY_REFUSAL(shown(o, p)) + (fullAccessOpen() ? " With full access open, change it with edit_code or write_code: they ask him first." : "");
  if (isPermissionState(o, p)) return STATE_REFUSAL(shown(o, p));
  return undefined;
}

// Programs that only read the files they name. Anything else that names a protected file is taken as a write.
const READS = new Set(["cat", "type", "head", "tail", "more", "less", "wc", "grep", "egrep", "fgrep", "rg", "findstr", "ls", "dir", "stat", "file", "diff", "cmp", "comm",
  "md5sum", "sha1sum", "sha256sum", "get-filehash", "get-content", "gc", "select-string", "sls", "get-childitem", "gci", "get-item", "gi", "test-path", "measure-object",
  "measure", "select-object", "select", "sort", "uniq", "cut", "nl", "column", "jq", "tree", "realpath", "readlink", "basename", "dirname", "echo", "printf", "true",
  "write-output", "write-host", "sort-object", "where-object", "format-table", "format-list", "out-string", "out-host", "resolve-path", "split-path", "join-path"]);
// git subcommands that leave the working files as they are (add and commit only record them).
const GIT_READS = new Set(["status", "diff", "log", "show", "blame", "grep", "ls-files", "rev-parse", "cat-file", "shortlog", "annotate", "whatchanged", "add", "commit"]);
const MOVES = /^(?:cd|chdir|pushd|set-location|sl|push-location)$/;
/** Whether `folder` is `inner` or a folder above it, as written or where links lead. */
const holds = (folder: string, inner: string): boolean => [path.resolve(folder), realish(folder)].some((f) => [path.resolve(inner), realish(inner)].some((i) => {
  const rel = path.relative(f, i);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}));
const unquote = (w: string): string => w.replace(/^(["'])([\s\S]*)\1$/, "$2");
const programOf = (w: string): string => path.basename(unquote(w).replace(/\\/g, "/")).toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");
const REDIRECT = /^(?:\d|&)?>>?/;

// Programs that remove or rename what they name: naming a folder that holds protected files reaches the files (E-1181).
const REMOVES = new Set(["rm", "rmdir", "rd", "del", "erase", "remove-item", "ri", "mv", "move", "move-item", "mi", "ren", "rename-item", "rni", "shred"]);
const MOVES_FILES = /^(?:mv|move|move-item|mi)$/;
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "pwsh", "powershell", "cmd", "eval", "invoke-expression", "iex"]);
const INTERPRETERS = /^(?:python[\d.]*|py|node|nodejs|deno|bun|perl|ruby|php)$/;
const INLINE_CODE = /^(?:-[a-z]*[cepr]|--eval|--print|eval)$/i;
const MAX_NESTING = 3;

/** Reading programs can still write: `sort -o F`, `tree -o F`, `git diff --output=F`, `uniq IN OUT` (E-1181). */
function readsOnly(program: string, args: string[]): boolean {
  if (program === "git") return GIT_READS.has(args.find((a) => !a.startsWith("-")) ?? "") && !args.some((a) => /^--output(?:=|$)/.test(a));
  if (program === "sort" || program === "tree") return !args.some((a) => /^(?:-[a-z]*o|--output)/i.test(a));
  if (program === "uniq") return args.filter((a) => !a.startsWith("-") && !/^\d+$/.test(a)).length < 2;
  if (program === "sed") return !args.some((a) => /^(?:-i|--in-place)/.test(a) || /^-[a-z]*i/.test(a));
  return READS.has(program);
}

/**
 * Why this command would write a protected file it names, or undefined. Words are resolved against the folder the
 * command runs in, following its own `cd`/`pushd`/`Set-Location`; a file named after `>` is always a write.
 */
export function commandWritesProtected(command: string, cwd: string, o: ProtectedOptions, depth = 0): string | undefined {
  if (!o.selfRoot) return undefined;
  const dataDir = o.dataDir ?? path.join(o.selfRoot, "data");
  let dir = path.resolve(cwd);
  for (const raw of commandSegments(command)) {
    const words = raw.map(unquote);
    let start = 0;
    while (start < words.length && /^[A-Za-z_]\w*=/.test(words[start]!)) start++; // X=1 cmd
    const program = programOf(words[start] ?? "");
    const args = words.slice(start + 1);
    if (MOVES.test(program)) {
      const target = args.find((a) => !a.startsWith("-"));
      if (target) dir = path.resolve(dir, target);
      continue;
    }
    // A command inside a command (`bash -c "..."`, `powershell -Command "..."`) is judged like any other; code given to an
    // interpreter on the command line is a write when it names a protected file (E-1181).
    if (SHELLS.has(program) && depth < MAX_NESTING) {
      for (const a of args) {
        const refusal = /\s/.test(a) ? commandWritesProtected(a, dir, o, depth + 1) : undefined;
        if (refusal) return refusal;
      }
    }
    if (INTERPRETERS.test(program) && args.some((a) => INLINE_CODE.test(a))) {
      for (const m of args.join(" ").matchAll(/[^\s"'`()[\]{},;=<>+]+/g)) {
        const refusal = protectedWriteRefusal(o, path.resolve(dir, m[0]));
        if (refusal) return refusal;
      }
    }
    const operands = args.filter((a) => !a.startsWith("-"));
    const destination = MOVES_FILES.test(program) && operands.length > 1 ? operands.at(-1) : undefined; // `mv a.txt .` only adds to the folder
    let afterRedirect = false;
    for (const w of words.slice(start)) {
      let word = w;
      let redirected = afterRedirect;
      afterRedirect = false;
      if (REDIRECT.test(word)) {
        word = word.replace(REDIRECT, "");
        if (!word) { afterRedirect = true; continue; }
        redirected = true;
        if (/^&\d$/.test(word)) continue; // 2>&1
      }
      // Quotes left inside a word (`.e"nv"`, an escaped quote) are not part of the file's name.
      const value = (word.includes("=") && word.startsWith("-") ? word.slice(word.indexOf("=") + 1) : word).replace(/["']/g, "");
      if (!value || /^-/.test(value) || /^(?:\/dev\/null|\$null|nul)$/i.test(value)) continue;
      const file = path.resolve(dir, value);
      const refusal = protectedWriteRefusal(o, file);
      if (refusal && (redirected || !readsOnly(program, args))) return refusal;
      // The data folder itself, or a folder that holds it: removing or renaming it takes the emergency stop and the grants along.
      if (REMOVES.has(program) && w !== destination && holds(file, dataDir)) return STATE_REFUSAL(shown(o, dataDir));
    }
  }
  return undefined;
}

/** IMPEX's own program: with full access a command may change what is not guard code in it, each file kept as it was. */
const PROGRAM = ["src/", "test/", "evals/", "scripts/", "package.json", "tsconfig.json"];

/** A file of IMPEX's program, by its path in IMPEX's folder. */
export const isOwnProgram = (selfRoot: string | undefined, p: string): boolean => inList(PROGRAM, selfRoot, p);

/** Every file of the safety code (or of the given part of IMPEX's folder) that exists now, with its bytes. */
function snapshot(selfRoot: string, what: readonly string[] = SAFETY_CODE): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const add = (file: string) => {
    try {
      const st = fs.lstatSync(file);
      if (st.isFile()) out.set(file, fs.readFileSync(file));
      else if (st.isDirectory()) for (const n of fs.readdirSync(file)) add(path.join(file, n));
    } catch { /* not there */ }
  };
  for (const e of what) add(path.join(selfRoot, e));
  return out;
}

/**
 * Takes a copy of the safety code (or of the given part of it); `restore()` puts back every file that changed or went
 * missing, removes files that appeared in a protected folder, and returns what it put back (relative paths).
 */
export function watchSafetyCode(selfRoot: string | undefined, what: readonly string[] = SAFETY_CODE): { restore(): string[] } | undefined {
  if (!selfRoot) return undefined;
  const before = snapshot(selfRoot, what);
  const folders = what.filter((e) => e.endsWith("/")).map((e) => path.join(selfRoot, e));
  return {
    restore() {
      const after = snapshot(selfRoot, what);
      const changed: string[] = [];
      for (const [file, bytes] of before) {
        const now = after.get(file);
        if (now && now.equals(bytes)) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        try { if (fs.lstatSync(file).isSymbolicLink() || fs.lstatSync(file).isDirectory()) fs.rmSync(file, { recursive: true, force: true }); } catch { /* gone */ }
        fs.writeFileSync(file, bytes);
        changed.push(file);
      }
      for (const file of after.keys()) {
        if (before.has(file) || !folders.some((d) => file.startsWith(d))) continue;
        fs.rmSync(file, { force: true });
        changed.push(file);
      }
      return changed.map((f) => path.relative(selfRoot, f).split(path.sep).join("/"));
    },
  };
}

/**
 * Runs a shell command under both checks: refused before it starts when it names protected files to write, and undone
 * when it changed safety code anyway (the step then fails and says so). With full access open (ADR-0404) the same goes for the
 * code of the spending limits, and after outside text for all of IMPEX's program; whatever else of it a command changed is kept as it was first.
 */
export async function runGuarded<T extends { text: string; failed: boolean }>(command: string, cwd: string | undefined, o: ProtectedOptions, run: () => Promise<T>): Promise<T> {
  const refusal = commandWritesProtected(command, cwd ?? process.cwd(), o);
  if (refusal) throw new Error(refusal);
  const open = Boolean(o.keep) && fullAccessOpen();
  const watch = watchSafetyCode(o.selfRoot, !open ? SAFETY_CODE : o.tainted ? [...GUARD, ...PROGRAM] : GUARD);
  const before = open && !o.tainted && o.selfRoot ? snapshot(o.selfRoot, PROGRAM) : undefined;
  let result: T | undefined;
  let error: unknown;
  try {
    result = await run();
  } catch (e) {
    error = e;
  }
  const restored = watch?.restore() ?? [];
  if (before) {
    const after = snapshot(o.selfRoot!, PROGRAM);
    for (const [file, was] of before) if (!after.get(file)?.equals(was)) o.keep!(file, was);
    for (const file of after.keys()) if (!before.has(file)) o.keep!(file, null);
  }
  if (restored.length) {
    const list = `${restored.slice(0, 6).join(", ")}${restored.length > 6 ? `, and ${restored.length - 6} more` : ""}`;
    const note = open
      ? `The command changed ${o.tainted ? "IMPEX's own program after text from outside was read" : "the part of IMPEX's program that holds it to Michael's rules and limits"} (${list}): it was put back as it was. If he wants that changed, use edit_code or write_code: they ask him first.`
      : `The command changed IMPEX's safety code (${list}): it was put back as it was. IMPEX does not change the controls that hold it to Michael's rules itself: tell Michael what you would change and why.`;
    return { ...(result ?? {}), text: `${note}\n${result?.text ?? ""}`.trim(), failed: true } as T;
  }
  if (error !== undefined) throw error;
  return result!;
}

/** Just before a file tool writes: with full access open, a file of IMPEX's program is kept as it is first. */
export function keepFirst(o: ProtectedOptions, file: string): void {
  if (o.selfRoot && o.keep && fullAccessOpen() && isOwnProgram(o.selfRoot, file)) o.keep(file);
}

/** Why a file tool may not write here: safety code, permission state, or anything else of IMPEX's own state (data/, .git, node_modules). */
export function fileWriteRefusal(o: ProtectedOptions, p: string): string | undefined {
  const refusal = protectedWriteRefusal(o, p);
  if (refusal || !o.selfRoot) return refusal;
  const dataDir = o.dataDir ?? path.join(o.selfRoot, "data");
  if (relatives(dataDir, p).length || path.resolve(p) === path.resolve(dataDir)) return STATE_REFUSAL(shown(o, p));
  const top = relatives(o.selfRoot, p).map((r) => r.split("/")[0]!);
  if (top.some((t) => t === "data" || t === ".git" || t === "node_modules")) return STATE_REFUSAL(shown(o, p));
  return undefined;
}

export interface PlaceOptions extends ProtectedOptions {
  /** IMPEX's workspace, where relative paths go. */
  workspace: string;
  /** The user's own Desktop, Documents and Downloads (Windows); tests inject them. */
  folders?: KnownFolders | undefined;
}

const within = (dir: string, p: string) => {
  for (const d of new Set([path.resolve(dir), realish(dir)])) {
    const rel = path.relative(d, realish(p));
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return true;
  }
  return false;
};

/**
 * Where a document, table, chart or transcript may be saved (E-446): IMPEX's workspace, or the user's own Desktop,
 * Documents or Downloads. Never IMPEX's program, its data or safety code, and nowhere else on the computer.
 */
export function documentPlace(o: PlaceOptions, file: string): { ok: true; inWorkspace: boolean } | { ok: false; why: string } {
  const refusal = fileWriteRefusal(o, file);
  if (refusal) return { ok: false, why: refusal };
  if (within(o.workspace, file)) return { ok: true, inWorkspace: true };
  const folders = o.folders ?? knownFolders();
  const own = [folders.desktop, folders.documents, folders.downloads].filter((f): f is string => Boolean(f));
  if (!(o.selfRoot && within(o.selfRoot, file)) && own.some((f) => within(f, file))) return { ok: true, inWorkspace: false };
  const where = own.length ? "IMPEX's workspace (a relative path) or the user's Desktop, Documents or Downloads folder" : "IMPEX's workspace (a relative path)";
  return { ok: false, why: `Files are saved in ${where}, not ${file}. Save it there, then send, attach or publish it.` };
}

/** A document that does not exist yet, in IMPEX's own workspace (E-1284): the only file a tainted task saves on auto without asking. */
export function newInWorkspace(o: PlaceOptions, file: string): boolean {
  const place = documentPlace(o, file);
  return place.ok && place.inWorkspace && !fs.existsSync(file);
}
