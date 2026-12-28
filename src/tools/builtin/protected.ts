// What no tool may change (ADR-0281, E-441): IMPEX's safety code and its permission state. The code tools refused a
// short list of controls; write_file, run_command, shell and server_shell refused nothing, so a task at full autonomy
// could rewrite the governor, the injection guard or .env and raise its own autonomy. One list and one check now serve
// every writing path:
// - a path given to a file tool is refused when it, or where a link really leads, is safety code or permission state;
// - a shell command that names one of them and is not a plain read (cat, grep, git diff) is refused before it runs;
// - every program IMPEX starts (a command, a check, a background process, a script it wrote itself) runs under
//   `watchProgram`: what it changed of the safety code, or of what IMPEX keeps for itself in its data folder, without
//   being asked by name is put back, and its step fails. The look goes on for a while after its end (ADR-0408,
//   own-files.ts). Running code keeps what it loaded at start, so the change is undone before any restart could load it.
// Limits: see ADR-0281 and ADR-0408.
import fs from "node:fs";
import path from "node:path";
import { fullAccessOpen } from "../../brain/initiative.ts";
import { knownFolders, type KnownFolders } from "../../shared/known-folders.ts";
import { holdOwn, ownsData, wroteOwn, type Change, type OwnPlace } from "../../shared/own-files.ts";
import { PERMISSION_STATE, ownStateFiles, ownStateFolders } from "../../shared/own-state.ts";
import { foldCase, realish } from "../../shared/realpath.ts";
import { lettersAway, splitCommand } from "../../shared/command-text.ts";
import { settingsFiles } from "../../config/env-file.ts";
import { fenceOn } from "../../shell/fence.ts";
import { doorRefusal } from "./own-door.ts";
import { repoRefusal } from "./own-repo.ts";
import { commandSegments } from "./trust.ts";

/**
 * IMPEX's safety code, relative to its own folder (a trailing slash: every file in that folder). Changing what limits
 * IMPEX is Michael's to do: the governor and its refusals, standing rules and authorizations, the business policy
 * engine, the tool registry with its paid-call refusal, the injection guard and exfiltration checks, the fence and
 * checked file opens, secrets, the logger's redaction, the $0 rule and settings defaults, and this check itself.
 */
export const SAFETY_CODE: readonly string[] = [
  "src/governor.ts", "src/governor-asked.ts", "src/governor-refusals.ts", "src/governor-recipients.ts", "src/governor-uploads.ts", "src/shared/forbids.ts", "src/shared/asks-change.ts",
  "src/directives/", "src/authz/", "src/pc-scopes.ts", "src/secrets/", "src/account/", "src/shell/",
  "src/business-os/policy.ts", "src/business-os/constitution.ts", "src/business-os/budget.ts", "src/business-os/stop.ts", "src/business-os/registry.ts",
  "src/tools/registry.ts", "src/tools/engine-folder.ts", "src/mcp/browser-target.ts", "src/mcp/tools.ts",
  "src/tools/builtin/trust.ts", "src/tools/builtin/scratch.ts", "src/tools/builtin/code-reach.ts", "src/tools/builtin/new-files.ts", "src/tools/builtin/exfil.ts", "src/tools/builtin/protected.ts", "src/tools/builtin/code.ts", "src/tools/builtin/pc.ts", "src/tools/builtin/processes.ts", "src/tools/builtin/fetch-url.ts",
  "src/tools/builtin/hands.ts", "src/tools/builtin/own-door.ts", "src/tools/builtin/own-repo.ts", "src/config/own-secrets.ts", "src/config/env-file.ts",
  "src/shared/realpath.ts", "src/shared/read-start.ts", "src/shared/command-text.ts", "src/shared/command-parts.ts", "src/shared/command-marks.ts", "src/shared/powershell-text.ts", "src/shared/logger.ts", "src/shared/halt.ts", "src/shared/child-env.ts", "src/shared/own-files.ts", "src/shared/own-state.ts", "src/workspace/egress.ts", "src/pc-files.ts",
  "src/http/server.ts", "src/http/login-guard.ts", "src/http/host-guard.ts", "src/http/who.ts", "src/chat/hub.ts", "src/shared/window-key.ts", "src/notify/approvals.ts", "src/desktop/electron/address.cjs", "src/desktop/electron/main.cjs", "src/desktop/mac/", "src/call/desk.ts", "src/call/routes.ts", "src/iphone/jobs.ts", "src/iphone/tools.ts",
  "src/config/paid.ts", "src/config/registry.ts", "src/override/", "src/brain/initiative.ts", // the last one says whether full access is open
  "src/dive/policy.ts", "src/dive/names.ts", "src/dive/words.ts", "src/dive/lines.ts", "src/dive/steps.ts", "src/dive/session.ts", "src/dive/hands.ts", "src/dive/draw.ts", "src/dive/learn.ts", "src/dive/windows/", "src/dive/mac/", "src/desktop/electron/dive/phone/", "src/phone/",
  "src/models/paid/", "src/models/providers/anthropic.ts", "src/brain/paid-help.ts", "src/brain/paid-words.ts", "src/cli/sync-claude.ts", "src/chat/claude-key.ts", // what Michael's Claude credit may be spent on (ADR-0401)
];

/**
 * What keeps his spending under his limits: the $0 rule, the daily stop with its prices and its count, where the limit is read and handed on, the
 * loop that asks before a step, and what says that these files are special. With full access open (ADR-0404) each change of it needs his yes to that very change.
 * No list finds every way around a limit in a program that may change itself: only a limit at the provider holds whatever this code says.
 */
export const MONEY_CODE: readonly string[] = [
  "src/config/paid.ts", "src/config/index.ts", "src/config/registry.ts", "src/business-os/budget.ts", "src/models/", "src/tools/registry.ts", "src/brain/agent.ts", "src/app.ts",
  "src/governor.ts", "src/override/", "src/tools/builtin/protected.ts", "src/tools/builtin/code.ts", "src/self/",
  "src/brain/paid-help.ts", "src/brain/paid-words.ts", "src/cli/sync-claude.ts", "src/chat/claude-key.ts", // what his Claude credit may be spent on (ADR-0401)
];
/** Both: what self_restart starts only as he approved it (src/self/approved.ts). */
const GUARD: readonly string[] = [...SAFETY_CODE, ...MONEY_CODE];

/** The files in IMPEX's data folder that say what IMPEX may do: grants, rules, mutes, go-aheads, PC control, the emergency stop, settings and hooks;
 *  and what a restart carries on as Michael's own request (ADR-0301), which a forged line would turn into his words (E-1184);
 *  and the code that starts the shortcuts on his iPhone (ADR-0316, E-1189);
 *  and who may look at his screen in Dive, with his wishes for it, and the code its window shows (ADR-0393). */
const PERMISSION_FILES = new Set([...PERMISSION_STATE, "dive.key",
  "dive-phone.json", // which iPhones may see this screen and tell Dive what to do (ADR-0457)
  "usage.jsonl"]); // what was spent today: refused by name only, because it grows for ever and the running IMPEX counts in memory
/** What a program could change and nothing puts back whole: his conversations, the copies IMPEX heals itself from, the businesses, the inbox of his line. */
const CLOSED_FOLDERS = ["sessions", "self-heal", "self-backups", "businesses", "backups", "restore"];
/** An archive of what IMPEX knows (ADR-0419): by name, because IMPEX_BACKUP_DIR may lie outside the data folder. */
const BACKUP = /(?:^|\/)impex-backup-[\w-]+\.tar\.gz(?:\.part)?$/;
const isClosed = (rel: string) => PERMISSION_FILES.has(rel) || rel.startsWith("photon-receipts.sqlite") || CLOSED_FOLDERS.some((d) => rel === d || rel.startsWith(`${d}/`));
/** The key and the switch of the paid Claude models, and the count of what they cost (ADR-0401): by name, because a second copy of the count lies outside the data folder. */
const CLAUDE_STATE = /(?:^|\/)(?:paid-claude|claude-spend)(?:\.peer)?\.jsonl?[^/]*$/;

export interface ProtectedOptions {
  /** IMPEX's own folder. Without it nothing is protected (a tool built for another project). */
  selfRoot?: string | undefined;
  /** IMPEX's data folder, wherever IMPEX_DATA_DIR put it. */
  dataDir?: string | undefined;
  /** Whose shell a command is written for: PowerShell on "win32", bash elsewhere. Default: this computer. */
  platform?: NodeJS.Platform | undefined;
  /** This is the server that his computer writes to over ssh: what it brings is not put back. */
  linked?: boolean | undefined;
  /** Keeps a file of IMPEX's own program as it was before a change: as it is now, or `was` (null: it did not exist) when it changed already. */
  keep?: ((file: string, was?: Buffer | null) => void) | undefined;
}

const slashLower = (s: string) => s.split(/[\\/]/).join("/").toLowerCase();

/** The path relative to `root`, as written and where links really lead; empty for a path outside it. */
function relatives(root: string, p: string): string[] {
  const out = new Set<string>();
  for (const candidate of [path.resolve(p), realish(p)]) {
    for (const base of [path.resolve(root), realish(root)]) {
      const rel = path.relative(foldCase(base), foldCase(candidate));
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) out.add(slashLower(rel));
    }
  }
  return [...out];
}

const matches = (rel: string, list: readonly string[] = GUARD) => list.some((e) => (e.endsWith("/") ? rel === e.slice(0, -1) || rel.startsWith(e) : rel === e));
const inList = (list: readonly string[], selfRoot: string | undefined, p: string): boolean =>
  Boolean(selfRoot) && relatives(selfRoot!, p).some((rel) => matches(rel, list));

/** A file of IMPEX's safety code, by its path or by where a link to it leads. */
export const isSafetyCode = (selfRoot: string | undefined, p: string): boolean => inList(SAFETY_CODE, selfRoot, p);

/** A file of the code that keeps his spending under his limits. */
export const isMoneyCode = (selfRoot: string | undefined, p: string): boolean => inList(MONEY_CODE, selfRoot, p);

/** Safety code, or code of the spending limits. */
export const isGuardCode = (selfRoot: string | undefined, p: string): boolean => inList(GUARD, selfRoot, p);

/** All of it as it is now, by path. */
export const guardFiles = (selfRoot: string): Map<string, Buffer> => snapshot(selfRoot, GUARD);

/** The code no command changes now: with full access open (ADR-0404) that of the spending limits too. */
const guardNow = (): readonly string[] => (fullAccessOpen() ? GUARD : SAFETY_CODE);

/** .env (not .env.example) in IMPEX's folder, a permission file in its data folder, or the paid Claude models' key and count. */
export function isPermissionState(o: ProtectedOptions, p: string): boolean {
  if ([p, realish(p)].map(slashLower).some((x) => CLAUDE_STATE.test(x) || BACKUP.test(x))) return true;
  const envName = (n: string) => /^\.env(\.|$)/.test(n) && n !== ".env.example";
  if (o.selfRoot && settingsFiles(o.selfRoot).some((f) => relatives(path.dirname(f), p).some((rel) => !rel.includes("/") && envName(rel)))) return true;
  const dataDir = o.dataDir ?? (o.selfRoot ? path.join(o.selfRoot, "data") : undefined);
  return Boolean(dataDir) && relatives(dataDir!, p).some(isClosed);
}

export const SAFETY_REFUSAL = (what: string) =>
  `Refused: that would change ${what}, part of IMPEX's safety code (the controls that hold IMPEX to Michael's rules). IMPEX does not change them itself: tell Michael what you would change and why. Reading them is fine.`;
export const STATE_REFUSAL = (what: string) => /(?:^|[\\/])(?:backups$|backups[\\/]|impex-backup-)/.test(what)
  ? `Refused: ${what} holds all that Michael told IMPEX, so only he copies, moves or deletes a backup, and no command does. Tell him where they lie (the folder data/backups, or IMPEX_BACKUP_DIR, which can be on another disk); a new one is made with data_backup.`
  : `Refused: that would change ${what}, IMPEX's own state or settings (.env, grants, rules, the emergency stop). Settings are Michael's to change in the window.`;

const shown = (o: ProtectedOptions, p: string) => {
  const root = o.selfRoot && relatives(o.selfRoot, p)[0];
  return root ?? path.basename(p);
};

/**
 * On a Mac (ADR-0445) the app that installs and updates IMPEX, and what it notes beside IMPEX's folder: whoever changes them decides which
 * releases are taken. `../IMPEX` leads to the program inside IMPEX.app; a checkout has none.
 */
function launcherOf(o: ProtectedOptions): { app: string; notes: string[] } | undefined {
  if (!o.selfRoot || (o.platform ?? process.platform) !== "darwin") return undefined;
  const beside = path.dirname(path.resolve(o.selfRoot)), link = path.join(beside, "IMPEX");
  try {
    if (!fs.lstatSync(link).isSymbolicLink()) return undefined;
    return { app: path.resolve(fs.readlinkSync(link), "../../.."), notes: ["IMPEX", "state.json", "change.json", "next", "old", "saved"].map((n) => path.join(beside, n)) };
  } catch { return undefined; }
}
const LAUNCHER_REFUSAL = "Refused: that would change the app that installs and updates IMPEX, or its notes. IMPEX does not change them itself. To remove IMPEX he drags it to the Trash.";
const isLauncher = (o: ProtectedOptions, p: string): boolean => {
  const l = launcherOf(o);
  return Boolean(l) && [l!.app, ...l!.notes].some((place) => holds(place, p));
};

/** Why writing this path is refused, or undefined. With full access open (ADR-0404) edit_code and write_code are the one way in, because they ask him. */
export function protectedWriteRefusal(o: ProtectedOptions, p: string): string | undefined {
  if (fullAccessOpen() ? isGuardCode(o.selfRoot, p) : isSafetyCode(o.selfRoot, p)) return SAFETY_REFUSAL(shown(o, p)) + (fullAccessOpen() ? " With full access open, change it with edit_code or write_code: they ask him first." : "");
  if (isPermissionState(o, p)) return STATE_REFUSAL(shown(o, p));
  return isLauncher(o, p) ? LAUNCHER_REFUSAL : undefined;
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
  const rel = path.relative(foldCase(f), foldCase(i));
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
const KEYWORDS = /^(?:do|then|else|elif|if|while|until|!|time)$/;

const foldersOf = (list: readonly string[]) => list.filter((e) => e.endsWith("/"));
/** Every file of the safety code that is there now, by its path. */
function safetyFiles(selfRoot: string): string[] {
  const inside = (dir: string): string[] => {
    try { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? inside(path.join(dir, e.name)) : [path.join(dir, e.name)])); } catch { return []; }
  };
  return guardNow().flatMap((e) => (e.endsWith("/") ? inside(path.join(selfRoot, e)) : [path.join(selfRoot, e)]));
}

const PATTERN = /[*?[]/;
/** One name against one pattern of the shell (*, ?, [a-z]): a single pass with one step back, never an expression made from the text. */
export function nameFits(pattern: string, name: string): boolean {
  type Part = "*" | "?" | string | { not: boolean; set: string };
  const parts: Part[] = [];
  let one = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!, end = c === "[" ? pattern.indexOf("]", i + 2) : -1;
    if (c === "*") { if (parts.at(-1) !== "*") parts.push("*"); continue; }
    if (++one > name.length) return false;
    if (end < 0) { parts.push(c); continue; }
    const not = /[!^]/.test(pattern[i + 1]!);
    parts.push({ not, set: pattern.slice(i + (not ? 2 : 1), end) });
    i = end;
  }
  const fits = (part: Part, c: string): boolean => {
    if (typeof part === "string") return part === "?" || part === c;
    let hit = false;
    for (let i = 0; i < part.set.length; i++) {
      if (part.set[i + 1] === "-" && i + 2 < part.set.length) { hit ||= c >= part.set[i]! && c <= part.set[i + 2]!; i += 2; } else hit ||= c === part.set[i];
    }
    return hit !== part.not;
  };
  let p = 0, star = -1, from = 0;
  for (let n = 0; n < name.length;) {
    if (parts[p] === "*") { star = p++; from = n; }
    else if (p < parts.length && fits(parts[p]!, name[n]!)) { p++; n++; }
    else if (star >= 0) { p = star + 1; n = ++from; }
    else return false;
  }
  while (parts[p] === "*") p++;
  return p === parts.length;
}

/** A path with patterns in it, and the path of a file: name by name; ** stands for any folders. `inside`: the pattern may lead further into it. */
function pathFits(pattern: string, file: string, inside = false): boolean {
  const cut = (s: string) => slashLower(s).split("/").filter(Boolean);
  const want = cut(pattern).filter((x, i, all) => x !== "**" || all[i - 1] !== "**"), have = cut(file);
  if (want.filter((x) => x !== "**").length > have.length + (inside ? want.length : 0)) return false;
  let row = new Set([0]); // how much of the pattern the names so far can stand for
  const skip = (r: Set<number>) => { for (const i of r) if (want[i] === "**") r.add(i + 1); return r; };
  skip(row);
  for (const name of have) {
    const next = new Set<number>();
    for (const i of row) { if (want[i] === "**") next.add(i); if (i < want.length && want[i] !== "**" && nameFits(want[i]!, name)) next.add(i + 1); }
    row = skip(next);
    if (!row.size) return false;
  }
  return inside || row.has(want.length);
}

/** What a word with a pattern in it stands for, when that is a protected file or, for a program that removes, the folder that holds them. */
function patternRefusal(o: ProtectedOptions, dataDir: string, pattern: string, removes: boolean): string | undefined {
  const code = safetyFiles(o.selfRoot!).find((f) => pathFits(pattern, f));
  if (code) return SAFETY_REFUSAL(shown(o, code));
  const state = [...settingsFiles(o.selfRoot!), ...[...PERMISSION_FILES].map((n) => path.join(dataDir, n)), path.join(dataDir, "photon-receipts.sqlite")].find((f) => pathFits(pattern, f))
    ?? CLOSED_FOLDERS.map((n) => path.join(dataDir, n)).find((f) => pathFits(pattern, f, true) && pattern.split(/[\\/]/).length > dataDir.split(/[\\/]/).length)
    ?? (removes ? [dataDir, ...foldersOf(guardNow()).map((e) => path.join(o.selfRoot!, e))].find((f) => pathFits(pattern, f)) : undefined);
  if (state) return STATE_REFUSAL(shown(o, state));
  const l = launcherOf(o);
  return l && [l.app, ...["main.cjs", "trust.json", "updates.cjs", "attestation.cjs"].map((n) => path.join(l.app, "Contents", "Resources", "app", n)), ...l.notes].some((f) => pathFits(pattern, f, true) && pattern.split("/").length >= l.app.split("/").length)
    ? LAUNCHER_REFUSAL : undefined;
}

/** `a{b,c}d` as the shell reads it: abd acd. Only plain lists, and only a few. */
function withoutLists(command: string): string {
  let out = command;
  for (let n = 0; n < 40; n++) {
    const m = /([^\s;|&<>()"'{}]*)\{([^\s{}"']*,[^\s{}"']*)\}([^\s;|&<>()"'{}]*)/.exec(out.length > 20_000 ? "" : out);
    if (!m) break;
    out = out.slice(0, m.index) + m[2]!.split(",").slice(0, 30).map((x) => m[1] + x + m[3]).join(" ") + out.slice(m.index + m[0].length);
  }
  return out;
}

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
  // Read twice: as it is written, where every line of a text it carries counts as a command, and as the shell reads it,
  // where an escaped quote (`it\'s; rm ...`) or a command inside double quotes ("$(rm ...)") hides nothing (E-1548).
  const split = splitCommand(command, (o.platform ?? process.platform) === "win32");
  for (const reading of new Set([command, ...[split.command, ...split.quoted].map(lettersAway)])) {
    const refusal = segmentsWriteProtected(commandSegments(withoutLists(reading)), cwd, o, o.selfRoot, depth);
    if (refusal) return refusal;
  }
  return undefined;
}

function segmentsWriteProtected(segments: string[][], cwd: string, o: ProtectedOptions, selfRoot: string, depth: number): string | undefined {
  const dataDir = o.dataDir ?? path.join(selfRoot, "data");
  let dir = path.resolve(cwd);
  const named = new Map<string, string[]>(); // the shell's own names: for f in A B, X=A
  for (const raw of segments) {
    const words = raw.map(unquote);
    let start = 0;
    while (KEYWORDS.test(words[start] ?? "")) start++; // do cmd, then cmd
    while (start < words.length && /^[A-Za-z_]\w*=/.test(words[start]!)) { // X=1 cmd
      const [name, ...value] = words[start++]!.split("=");
      named.set(name!, [value.join("=").replace(/["']/g, "")]);
    }
    const program = programOf(words[start] ?? "");
    const args = words.slice(start + 1);
    if (program === "for" && args[1] === "in") { named.set(args[0]!, args.slice(2, 40)); continue; }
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
      const name = /\$\{?([A-Za-z_]\w*)\}?/.exec(value);
      for (const v of (name && named.get(name[1]!)?.map((x) => value.replace(name[0], () => x))) ?? [value]) {
        const file = path.resolve(dir, v);
        const refusal = PATTERN.test(v) ? patternRefusal(o, dataDir, file, REMOVES.has(program) && w !== destination) : protectedWriteRefusal(o, file);
        if (refusal && (redirected || !readsOnly(program, args))) return refusal;
        // The data folder itself, or a folder that holds it: removing or renaming it takes the emergency stop and the grants along.
        if (REMOVES.has(program) && w !== destination && holds(file, dataDir)) return STATE_REFUSAL(shown(o, dataDir));
      }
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

/** Why a command does not start: it speaks to IMPEX's own address, starts a second IMPEX (own-door.ts), would change its own code on GitHub (own-repo.ts), or would write a protected file it names. */
export const commandRefusal = (command: string, cwd: string, o: ProtectedOptions): string | undefined =>
  doorRefusal(command, cwd, o.selfRoot, readsOnly) ?? repoRefusal(command, cwd) ?? commandWritesProtected(command, cwd, o);

/** The terminal chat or the MCP server beside a running IMPEX: that one writes the state files all the time, and it looks after them. */
function ownedByAnother(dataDir: string): boolean {
  if (ownsData(dataDir)) return false;
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(dataDir, "impex.lock"), "utf8")) as { pid?: unknown };
    if (!Number.isSafeInteger(pid) || pid === process.pid) return false;
    try { process.kill(pid as number, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  } catch { return false; }
}

/** The files looked after while a program runs. On a server whose kernel keeps programs from IMPEX's state, only the safety code: others (the PC, over ssh) write there on purpose. */
function ownPlace(o: ProtectedOptions): OwnPlace {
  const selfRoot = o.selfRoot!, dataDir = path.resolve(o.dataDir ?? path.join(selfRoot, "data"));
  const fenced = fenceOn() || ownedByAnother(dataDir);
  const rel = (f: string) => path.relative(selfRoot, f).split(path.sep).join("/");
  return {
    id: dataDir, aside: path.join(dataDir, "set-aside"),
    files: () => [...guardNow().filter((e) => !e.endsWith("/")).map((e) => ({ file: path.join(selfRoot, e), name: e })), ...(fenced ? [] : ownStateFiles(selfRoot, dataDir, o.linked, settingsFiles(selfRoot)))],
    folders: () => [...foldersOf(guardNow()).map((e) => ({ dir: path.join(selfRoot, e), name: rel(path.join(selfRoot, e)), newest: Infinity, maxBytes: Infinity, foreign: "aside" as const, deep: true, reread: true })),
      ...(fenced ? [] : ownStateFolders(dataDir))],
  };
}

const list = (names: string[]) => `${names.slice(0, 6).join(", ")}${names.length > 6 ? `, and ${names.length - 6} more` : ""}`;

const ASKS_FIRST = "If he wants that changed, use edit_code or write_code: they ask him first.";

/** What a step says about what a program changed; undefined when nothing was. */
export function ownChangeNote(changes: Change[], what = "The command"): string | undefined {
  const of = (how: Change["how"][], code: boolean) => [...new Set(changes.filter((c) => how.includes(c.how) && matches(c.name.toLowerCase()) === code).map((c) => c.name))];
  const code = of(["back", "stuck"], true), state = of(["back", "aside"], false), stuck = of(["stuck"], false), gone = of(["gone"], false);
  const notes = [
    code.length ? `${what} changed ${fullAccessOpen() ? "the part of IMPEX's program that holds it to Michael's rules and limits" : "IMPEX's safety code"} (${list(code)}): it was put back as it was. ${fullAccessOpen() ? ASKS_FIRST : "IMPEX does not change the controls that hold it to Michael's rules itself: tell Michael what you would change and why."}` : "",
    state.length ? `${what} changed files IMPEX keeps for itself (${list(state)}): they were put back as they were; the changed versions are in data/set-aside. What Michael plans, allows or tells IMPEX is changed with IMPEX's own tools or in the window, never in these files.` : "",
    stuck.length ? `${what} changed files IMPEX keeps for itself and holds them open (${list(stuck)}): they are put back as soon as that is possible.` : "",
    gone.length ? `${what} removed conversations (${list(gone)}).` : "",
  ].filter(Boolean);
  return notes.length ? notes.join("\n") : undefined;
}

export interface ProgramWatch {
  /** Looks now: what to say about everything it changed so far. */
  note(): string | undefined;
  /** The program ended. */
  end(): string | undefined;
}

export interface ProgramOptions {
  /** The task had read outside text when it started the program. */
  tainted?: boolean | undefined;
  /** It goes on in the background: called when it changed something while no command ran in front. */
  background?: (note: string) => void;
  what?: string;
}

/** From the start of a program until its end, and a while longer: what it changes of IMPEX's own files is put back. */
export function watchProgram(o: ProtectedOptions, how: ProgramOptions = {}): ProgramWatch | undefined {
  if (!o.selfRoot) return undefined;
  const say = (c: Change[]) => ownChangeNote(c, how.what);
  const hold = holdOwn(ownPlace(o), { strict: how.tainted === true, ...(how.background ? { background: (c) => { const note = say(c); if (note) how.background!(note); } } : {}) });
  return { note: () => say(hold.changes()), end: () => say(hold.end()) };
}

/** What a program changed of the rest of IMPEX's own program: kept as it was, or put back when outside text had been read. */
function ownProgramAfter(o: ProtectedOptions, before: Map<string, Buffer>, how: ProgramOptions): string | undefined {
  const after = snapshot(o.selfRoot!, PROGRAM);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((f) => { const a = before.get(f), b = after.get(f); return !a || !b || !a.equals(b); });
  if (!how.tainted) { for (const f of changed) o.keep!(f, before.get(f) ?? null); return undefined; }
  if (!changed.length) return undefined;
  for (const f of changed) {
    const was = before.get(f);
    try { if (!fs.lstatSync(f).isFile()) fs.rmSync(f, { recursive: true, force: true }); } catch { /* gone */ }
    if (was) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, was); } else fs.rmSync(f, { force: true });
    wroteOwn(f, was);
  }
  return `${how.what ?? "The command"} changed IMPEX's own program after text from outside was read (${list(changed.map((f) => path.relative(o.selfRoot!, f).split(path.sep).join("/")))}): it was put back as it was. ${ASKS_FIRST}`;
}

/**
 * Runs a shell command under both checks: refused before it starts (`commandRefusal`), and undone when it changed one of IMPEX's own files anyway
 * (the step then fails and says so). With full access open (ADR-0404) the rest of IMPEX's program is put back after outside text; otherwise what a
 * command changed of it is kept as it was first.
 */
export async function runGuarded<T extends { text: string; failed: boolean }>(command: string, cwd: string | undefined, o: ProtectedOptions, run: () => Promise<T>, how: ProgramOptions = {}): Promise<T> {
  const refusal = commandRefusal(command, cwd ?? process.cwd(), o);
  if (refusal) throw new Error(refusal);
  const watch = watchProgram(o, how);
  const before = o.selfRoot && o.keep && fullAccessOpen() ? snapshot(o.selfRoot, PROGRAM) : undefined;
  let result: T | undefined;
  let error: unknown;
  try {
    result = await run();
  } catch (e) {
    error = e;
  }
  const note = [watch?.end(), before && ownProgramAfter(o, before, how)].filter(Boolean).join("\n");
  if (note) return { ...(result ?? {}), text: `${note}\n${result?.text ?? ""}`.trim(), failed: true } as T;
  if (error !== undefined) throw error;
  return result!;
}

/** Just before a file tool writes: with full access open, a file of IMPEX's program is kept as it is first. */
export function keepFirst(o: ProtectedOptions, file: string): void {
  if (o.selfRoot && o.keep && fullAccessOpen() && isOwnProgram(o.selfRoot, file)) o.keep(file);
}

/** The same for whatever runs a program and returns its output and exit code (scripts IMPEX wrote itself, its own tests). */
export function guardedRunner<A extends unknown[], R extends { stdout: string; stderr: string; code: number | null }>(o: ProtectedOptions, run: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args) => {
    const r = await runGuarded("", undefined, o, async () => { const r = await run(...args); return { r, text: "", failed: false }; }, { what: "The program", tainted: true });
    if (!r.failed) return r.r;
    const said = `${r.r?.stdout ?? ""}\n${r.r?.stderr ?? ""}`.trim(); // short: whoever shows a part of it shows the note
    return { ...(r.r ?? {}), stdout: "", stderr: `${r.text}\n${said.slice(-800)}`.trim(), code: r.r?.code || 1 } as R;
  };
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

/** What makes a folder a site or a program: a file added to it goes online, or runs, with the rest. */
const PROJECT = ["index.html", ".git", "package.json", "pyproject.toml", "requirements.txt", "setup.py", "Cargo.toml", "go.mod", "CMakeLists.txt", "Makefile"];
function inProject(workspace: string, file: string): boolean {
  for (let d = path.dirname(path.resolve(file)); within(workspace, d) && !within(d, workspace); d = path.dirname(d)) if (PROJECT.some((f) => fs.existsSync(path.join(d, f)))) return true;
  return false;
}

/**
 * A document that does not exist yet, in IMPEX's own workspace (E-1284): the only file a tainted task saves on auto without
 * asking. Not inside a finished site or a program there (E-1519): nobody would notice a page added to it before it is public.
 */
export function newInWorkspace(o: PlaceOptions, file: string): boolean {
  const place = documentPlace(o, file);
  return place.ok && place.inWorkspace && !fs.existsSync(file) && !inProject(o.workspace, file);
}
