// Evidence-based completion (ADR-0094). A task's answer is the model's account of what happened; the step records
// are the runtime's. Before an answer goes out, the runtime compares them: an action that failed, was refused or
// whose outcome is unknown, and that nothing later in the task settled, is said in IMPEX's own words at the end
// of the answer and keeps the task from being recorded as done. Code that changed is done only after a passing
// check. Deterministic: no model call, nothing the model wrote is trusted.
import type { StepRecord } from "./agent.ts";
import { CHANGES_CODE, checkPassed, COMMAND_TOOLS, deepCodeGate, HIDDEN, hiddenCheck, isCheckStep, NARROWED, onlySomeAgain, type GateResult } from "./code-modes.ts";
import { doings, filesChangedBy, kindOf, objectsOf, onlyShows, pipeWorked, TRIED, type CommandKind } from "./command-kind.ts";
import { askedFor, buildHolds, claimed, pageChange } from "./page-change.ts";
import type { ErrorClass } from "../tools/outcome.ts";
import { inertCommand, lookedAfter } from "../shared/inert-command.ts";

export interface Unsettled {
  tool: string;
  /** replaced: it failed, and the plan was then changed to do that step another way (ADR-0125); said, not held against "done". */
  state: "failed" | "refused" | "declined" | "unanswered" | "unknown" | "replaced";
  detail: string;
}

/** He was asked and gave no yes or no: that is not his decision, so it is never told as one (E-1527). */
const notSaid = (s: StepRecord) => (s.unanswered === "silence" ? "Michael did not answer in time" : "Michael wrote something else instead of a yes");

const sortKeys = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
const signature = (s: StepRecord) => `${s.tool} ${JSON.stringify(sortKeys(s.input ?? {}))}`;

// Fields that say what an action acts on. A later success settles a failure only when it acted on the same thing:
// an email to B does not settle a failed email to A (review 2026-12-02).
const TARGET_KEYS = ["to", "cc", "recipient", "recipients", "path", "file", "id", "url", "account", "name", "title", "channel", "chat", "repo", "branch"];
// A file named by a relative path and by an absolute one (the model is told the workspace folder, E-321, and retries
// with the longer name) is one file: compared by the end of the path, as the check logic below does.
const PATH_KEYS = new Set(["path", "file"]);
const pathTail = (v: unknown): unknown => (typeof v === "string" ? v.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").toLowerCase() : v);
function target(s: StepRecord): string {
  const input = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  return JSON.stringify(TARGET_KEYS.filter((k) => k in input).map((k) => [k, sortKeys(input[k])]));
}
function sameTarget(a: StepRecord, b: StepRecord): boolean {
  if (target(a) === target(b)) return true;
  const ia = a.input && typeof a.input === "object" ? (a.input as Record<string, unknown>) : {};
  const ib = b.input && typeof b.input === "object" ? (b.input as Record<string, unknown>) : {};
  const keys = TARGET_KEYS.filter((k) => k in ia || k in ib);
  return keys.length > 0 && keys.every((k) => {
    if (!PATH_KEYS.has(k)) return JSON.stringify(sortKeys(ia[k])) === JSON.stringify(sortKeys(ib[k]));
    const x = pathTail(ia[k]), y = pathTail(ib[k]);
    return typeof x === "string" && typeof y === "string" && x !== "" && y !== "" && (x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`));
  });
}
// Tools that do the same kind of change, so one may correct another: a write_code that failed because the file
// existed is settled by an edit_code of the same file; a document create_artifact could not make is settled by the
// same document made with workspace_make (E-96); a workspace_edit that found no match by the file written whole (E-1422).
const FAMILY: Record<string, string> = {
  write_code: "code-change", edit_code: "code-change", write_file: "file-change", edit_file: "file-change",
  create_artifact: "document", workspace_make: "document", workspace_write: "document", workspace_edit: "document", write_document: "document",
};
const familyOf = (tool: string) => FAMILY[tool] ?? tool;

const CHANGING = /^(?:write|edit|editor|create|append|overwrite|replace|save|patch|update|insert|delete|remove|rename|move|copy|send|reply|publish|upload|schedule|book|pay|bash|shell|terminal|exec|execute|run)$/;
/** A call of a tool that does not exist, by a name that says it changes something (`edit_file`, `Bash`): nothing was done (E-1643). */
function invented(s: StepRecord): boolean {
  if (s.ok || s.risk || !/^Unknown tool: /.test(s.output)) return false;
  const words = s.tool.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z]+/);
  return !/^(?:get|list|read|find|search|show|check|view|fetch)$/.test(words[0]!) && words.some((w) => CHANGING.test(w));
}

/** The command line of a step, with what was meant as one: a refused sandbox run of "find" (E-1642). */
function commandOf(s: StepRecord): string | undefined {
  const i = inputOf(s);
  if (COMMAND_TOOLS.has(s.tool) || invented(s)) return typeof i.command === "string" ? i.command : undefined;
  if (s.tool === "git") return typeof i.args === "string" ? `git ${i.args.replace(/^\s*git\s+/, "")}` : undefined;
  if (s.tool !== "workspace_run" || !s.rejected) return undefined;
  return [i.entry, ...(Array.isArray(i.args) ? i.args : []).map((a) => `'${String(a).replaceAll("'", "")}'`)].join(" ");
}
const kinds = new WeakMap<StepRecord, CommandKind>();
const kindOfStep = (s: StepRecord): CommandKind => {
  let k = kinds.get(s);
  // For the sandbox a model writes bash on every computer: in PowerShell's reading a backtick would hide the "rm" in `rm a.csv`.
  if (!k) { const c = commandOf(s); kinds.set(s, k = c === undefined || (s.tool === "workspace_run" && c.includes("`")) ? { kind: "act" } : kindOf(c)); }
  return k;
};
/**
 * Whether a step worked, by the exit code of its programs where the shell told it (E-1643): `npm test | tail` and
 * `git push | tail` end well whatever became of the tests and the push, a search behind them that finds nothing makes a line
 * fail that did its work, and Windows PowerShell calls a line failed because its tests printed a warning.
 */
function worked(s: StepRecord): boolean {
  const tests = s.exits && checkPassed(s), piped = pipeWorked(s);
  return tests !== false && piped !== false && (s.ok || piped === true || (tests === true && kindOfStep(s).kind === "test"));
}
/** A step that worked and shows or did something, so that a look before it which failed was not the last word: not a mere `cd` or `echo`. */
const shows = (s: StepRecord): boolean => worked(s) && (isCommand(s) ? kindOfStep(s).kind !== "talk" : s.risk !== undefined && s.risk !== "read_only");
/** Whether a failed look leaves nothing undone: something worked after it, or it was a search that found nothing. */
function lookIsOver(s: StepRecord, later: readonly StepRecord[]): boolean {
  if (kindOfStep(s).search && /^exit code 1\b/.test(s.output) && !/\nstderr:/.test(s.output) && s.output.length < 500) return true;
  const command = commandOf(s) ?? "";
  // The same file read by a reading tool is that look, made another way.
  return later.some((x) => shows(x) || (x.ok && x.risk === "read_only" && pathOf(x) !== undefined && command.toLowerCase().includes(baseOf(pathOf(x)!))));
}
const isCommand = (s: StepRecord): boolean => COMMAND_TOOLS.has(s.tool) || s.tool === "git";
const changesFile = (s: StepRecord): boolean => /^(?:code|file)-change$/.test(familyOf(s.tool));
/** A script or a build, of which the command line does not say what it does. */
const SCRIPT = /^(?:(?:node|nodejs|python3?|py|ruby|perl|php|deno|bun|tsx|ts-node|bash|sh|zsh|pwsh|powershell) (?!-)|make\b|(?:npm|pnpm|yarn|bun) (?:run|start|exec)\b|npx |\.{0,2}[\\/]\S)/i;
/** What git leaves behind for others to find: another git command does not stand for it. */
const LASTS = /^git (?:commit|push|merge|rebase|tag|cherry-pick|revert|am)$/;
/**
 * Whether later steps made a failed command good: with the same tool any that did something (a build script that failed may be
 * replaced by quite another one) and, where it is plain what the failed line was about, names that or runs a script; with another
 * command tool only when all that the failed line does was done again; with a file tool when changing just that file is all that
 * the line does.
 * A look, an `echo` and a passed `test -f` settle nothing: `ls` does not make the archive that `tar` could not. Tests that
 * pass settle a failed try of the code they test, not a push; tests that failed are settled by tests that pass (E-1643).
 */
function commandMadeGood(s: StepRecord, later: readonly StepRecord[]): boolean {
  const command = commandOf(s), mine = command === undefined ? [] : doings(command);
  const byTests = kindOfStep(s).kind === "test" || mine.every((d) => TRIED.test(d));
  const looked = command !== undefined && onlyShows(command);
  const did = later.filter((x) => worked(x) && isCommand(x) && /^(?:act|test)$/.test(kindOfStep(x).kind) && (looked || !onlyShows(commandOf(x)!)));
  if (checkPassed(s) === false) return did.some((x) => checkPassed(x) === true);
  if (hiddenCheck(s) !== undefined && kindOfStep(s).kind === "test") return did.some((x) => checkPassed(x) ?? kindOfStep(x).kind === "test"); // nothing shows how they ended
  if (/\bnothing to commit, working tree clean\b/.test(s.output) && mine.every((d) => /^git (?:add|commit)$/.test(d))) return true; // it is committed
  const lasts = mine.some((d) => LASTS.test(d)), about = command === undefined ? [] : objectsOf(command);
  if (!lasts && did.some((x) => x.tool === s.tool && (byTests || kindOfStep(x).kind === "act") && (!about.length || kindOfStep(x).kind === "test" || about.some((w) => commandOf(x)!.toLowerCase().includes(w)) || doings(commandOf(x)!).some((d) => SCRIPT.test(d))))) return true;
  if (s.denied) return false; // what was not allowed is not made good by another tool: it is said
  if (command === undefined) return did.length > 0; // called with no command at all
  const files = filesChangedBy(command);
  if (files?.every((f) => later.some((x) => x.ok && changesFile(x) && pathOf(x) !== undefined && samePath(pathOf(x)!, f)))) return true;
  const done = new Set(did.flatMap((x) => doings(commandOf(x)!)));
  return mine.length > 0 && mine.every((d) => done.has(d));
}

/** A command that did something and names this file. */
const actsOn = (x: StepRecord, file: string): boolean => COMMAND_TOOLS.has(x.tool) && worked(x) && kindOfStep(x).kind === "act" && commandOf(x)!.toLowerCase().includes(baseOf(file)) && !onlyShows(commandOf(x)!);
/** An edit whose old and new text are the same, of a file that another step of the task did change: nothing is left to do. */
function changesNothing(s: StepRecord, steps: readonly StepRecord[]): boolean {
  const i = inputOf(s), file = pathOf(s);
  return !s.denied && /^(?:edit_code|edit_file)$/.test(s.tool) && typeof i.old_text === "string" && i.old_text === i.new_text && file !== undefined
    && steps.some((x) => ((x.ok || x.madeGood === true) && changesFile(x) && pathOf(x) !== undefined && samePath(pathOf(x)!, file)) || actsOn(x, file));
}

// Who or what an action acts on, as against where its result is put (a path, a file name, a title). A call refused for
// its input did nothing, and its placement may be the very thing that was wrong ("slides" with no extension), so a
// corrected call may put the result elsewhere; it must still act on whoever the refused call named (E-96).
const NAME_KEYS = ["path", "file", "name", "title", "subject"];
const IDENTITY_KEYS = TARGET_KEYS.filter((k) => !NAME_KEYS.includes(k));
const PEOPLE_KEYS = ["to", "cc", "recipient", "recipients"];
const equal = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
/** The name without its extension; "note.docx.md" is the text of "note.docx". */
const stem = (name: string) => name.replace(/(?<=\.(?:docx|xlsx|pptx|pdf|html))\.(?:md|txt)$/, "").replace(/(?<=[^/])\.[a-z0-9]{1,5}$/, "");
/** Whether two calls name the same thing: the same path (one may be written in full), or the same file name or title, whatever its extension. */
function sameName(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const names = (i: Record<string, unknown>) => NAME_KEYS.flatMap((k) => (typeof i[k] === "string" && (i[k] as string).trim() ? [{ path: PATH_KEYS.has(k), text: stem(norm((i[k] as string).trim())) }] : []));
  return names(a).some((x) => names(b).some((y) => (x.path && y.path ? samePath(x.text, y.text) : baseOf(x.text) === baseOf(y.text))));
}
/** The lines of all texts in a call, but for who it is for, where it goes and what it replaces. */
function linesOf(input: Record<string, unknown>): string[] {
  const out: string[] = [];
  const take = (v: unknown): void => {
    if (typeof v === "string") out.push(...v.split("\n").map((l) => l.trim()).filter((l) => l.length > 2));
    else if (v && typeof v === "object") Object.values(v).forEach(take);
  };
  for (const [k, v] of Object.entries(input)) if (!NAME_KEYS.includes(k) && !IDENTITY_KEYS.includes(k) && k !== "old_text") take(v);
  const old = new Set(typeof input.old_text === "string" ? input.old_text.split("\n").map((l) => l.trim()) : []);
  return [...new Set(out)].filter((l) => !old.has(l));
}
/** Whether an edit, made in the text that another one was to replace, leaves what that one was to put there: "2.9%" to "3.3%" is "Square,2.9%" to "Square,3.3%" (E-1795). */
const makes = (edit: Record<string, unknown>, other: Record<string, unknown>): boolean =>
  edit.find !== "" && String(other.find).includes(String(edit.find)) && String(other.find).replace(String(edit.find), () => String(edit.replace ?? "")) === String(other.replace ?? "");
const sharesWord = (a: unknown, b: unknown): boolean => {
  const words = (v: unknown) => new Set(String(v ?? "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter((w) => !/^(?:the|and|for|you|your|with|shortcut)$/.test(w)));
  const there = words(b);
  return [...words(a)].some((w) => there.has(w));
};
/**
 * Whether a later call does the job of one that was refused for its input (E-96, E-1643): it acts on whoever that one
 * named, and is about the same thing: the same id, name or path, or the same content under another name. A second file that
 * was written does not stand for a first that never was. A call that named nothing at all is any later one of its kind.
 */
function sameJob(refused: StepRecord, later: StepRecord): boolean {
  const a = inputOf(refused), b = inputOf(later);
  if (!IDENTITY_KEYS.every((k) => !(k in a) || equal(a[k], b[k]))) return false;
  const named = NAME_KEYS.some((k) => typeof a[k] === "string" && (a[k] as string).trim() !== ""), edit = !named && typeof a.find === "string" && typeof b.find === "string";
  const lines = linesOf(named || edit ? { ...a, workspace: undefined } : a); // the project is where it goes: every other file of it has that in common
  if (a.id !== undefined || a.url !== undefined || (!named && (!lines.length || PEOPLE_KEYS.some((k) => k in a)))) return true;
  if (named && sameName(a, b)) return true;
  if (edit && (makes(b, a) || makes(a, b))) return true;
  const there = new Set(linesOf(b)), found = lines.filter((l) => there.has(l)).length;
  // A plan for a shortcut comes back for its name as well, so the good one often has another: half its lines or a word of the name tell.
  if (refused.tool === "make_shortcut" && (found * 2 >= Math.max(lines.length, 1) || sharesWord(a.name, b.name))) return true;
  return found > 0 && (named ? found === lines.length : found * 2 >= lines.length);
}

/** The files a step made, by the names its call and its result give them. */
export function filesMadeBy(s: Pick<StepRecord, "tool" | "input" | "output">): string[] {
  const i = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  // data_table makes a file only through save_as (its `file` is the table it read; a chart's own save_as is a page or image). E-421:
  // a budget made with data_table alone was sent back as "no tool made a spreadsheet", and the call that did so failed.
  if (s.tool === "data_table") return typeof i.save_as === "string" ? [i.save_as] : [];
  // A program names what it saved in front of what it printed.
  if (s.tool === "run_program") return [...s.output.split(/^(?:Printed|Result):/m)[0]!.matchAll(/\[([^\]\n]+)\]\(\/v1\/artifacts\//g)].map((m) => m[1]!);
  const named = [i.path, i.name, i.file].filter((v): v is string => typeof v === "string");
  const wrote = /\b(?:Wrote|Made|Saved)\s+(\S+\.[a-z0-9]{2,5})\b/i.exec(s.output)?.[1]; // write_document may rename .md to .docx
  return wrote ? [...named, wrote] : named;
}

/** Tools whose file lies in no project workspace: its path or link in the answer hands it over, no delivery does. */
const OUTSIDE_WORKSPACES = new Set(["write_document", "data_table", "create_artifact", "run_program"]);
/** A delivery that was refused for such a file: the file is there and nothing is left undone (E-1605). */
function needsNoDelivery(s: StepRecord, steps: readonly StepRecord[]): boolean {
  if (s.tool !== "workspace_deliver" || !s.rejected || s.denied) return false;
  const bare = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\\/g, "/").split("/").at(-1)!.toLowerCase() : "");
  const file = bare((s.input as { path?: unknown } | undefined)?.path);
  return file !== "" && steps.some((x) => x.ok && OUTSIDE_WORKSPACES.has(x.tool) && filesMadeBy(x).some((f) => bare(f) === file));
}

const READING = /^\s*(?:cat|type|head|tail|ls|dir|wc|pwd)(?:\s[^|;&<>`$\r\n]*)?$/i;
/** A sandbox run that was refused because its "program" was a reading command ("cat products.csv"): a look, and a look leaves nothing undone (E-1735). */
function wasALook(s: StepRecord): boolean {
  const entry = s.input && typeof s.input === "object" ? (s.input as { entry?: unknown }).entry : undefined;
  return s.tool === "workspace_run" && s.rejected === true && !s.denied && typeof entry === "string" && READING.test(entry);
}

const CLASS_WORDS: Record<ErrorClass, string> = {
  transient: "the service was temporarily unavailable",
  ambiguous: "the answer was lost after the request may have been taken",
  auth: "the connection's sign-in was refused",
  invalid: "the service rejected the input",
  permanent: "the service reported an error",
};

/** First line of a tool's error, without the runtime's prefix and advice. Third-party text is described, not quoted. */
function reason(s: StepRecord): string {
  if (s.untrusted && !s.denied) return CLASS_WORDS[s.errorClass ?? "permanent"];
  if (refusedByHand(s)) { // for its reader: what was to change, not how a model should do it
    const i = inputOf(s), short = (v: unknown): string => { const t = String(v ?? "").replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim(); return t.length > 60 ? `${t.slice(0, 59)}…` : t; };
    const was = short(i.find), now = short(i.replace);
    return `${was ? `"${was}" in ` : ""}${String(i.path)} was not ${!was || !now ? was ? "taken out" : "changed" : `changed to "${now}"`}`;
  }
  const line = s.output.split("\n").find((l) => l.trim() && !/^\[/.test(l.trim())) ?? s.output;
  return line.replace(/^Tool \S+ failed(?: \(tried \d+ times\))?:\s*/, "").replace(/^Denied:\s*/, "").trim().slice(0, 180);
}

/** Runs of tests, typechecks or builds: their result is judged by the code check, not as an action. A workspace run is
 *  one only after a change to source code in this task; otherwise it is the work itself and a failure is an action's. */
const isCheckRun = (s: StepRecord, i: number, steps: readonly StepRecord[]) =>
  s.tool === "run_checks" || s.tool === "self_check" || (s.tool === "workspace_run" && steps.slice(0, i).some((x) => x.ok && CHANGES_CODE.has(x.tool) && changesSource(x)));

/** An edit of a page the site builder wrote: nothing was changed, and the answer said where the change belongs (E-1978). */
const refusedByHand = (s: StepRecord): boolean => /^workspace_(?:edit|write)$/.test(s.tool) && !s.ok && !s.denied && !s.unknown && /^\S+ was not changed: site_build writes this /.test(s.output);
/**
 * Whether such an edit leaves nothing undone: a later build was given the change; or nobody asked for it and the answer does not say
 * that it was made, and this task's site stands as it passed its full test. `said`: the owner's request and the answer.
 */
function byHandSettled(steps: readonly StepRecord[], i: number, said: { asked?: string | undefined; answer?: string | undefined }): boolean {
  const s = steps[i]!, ws = inputOf(s).workspace;
  if (!refusedByHand(s) || typeof ws !== "string") return false;
  // Nothing was to change, or a note that says what is not real yet was to go: that one is meant to stay, and is said with the site.
  if (/^[^\n]*(?: and find and replace are the same: | and the note that says what is not real stays )/.test(s.output)) return true;
  const file = `${ws}/${norm(String(inputOf(s).path ?? "")).replace(/^(?:\.\/)?w-[a-z0-9]{12}\//, "")}`, its = (x: StepRecord): boolean => file.startsWith(`${siteKey(x)}/`);
  const builds = steps.filter((x) => x.tool === "site_build" && x.ok && its(x)), change = pageChange(s);
  const earlier = steps.slice(0, i).findLast((x) => builds.includes(x) && inputOf(x).spec !== undefined);
  if (steps.slice(i + 1).some((x) => builds.includes(x) && buildHolds(x, change, earlier))) return true;
  const proved = steps.findLastIndex((x) => siteProved(x) && its(x));
  return builds.length > 0 && proved >= 0 && !steps.slice(proved + 1).some((x) => changesSite(x, ws, siteDirOf(steps[proved]!)))
    && !askedFor(said.asked ?? "", change) && !claimed(said.answer ?? "", change, builds);
}

/**
 * Actions (anything not read-only) that did not succeed and were not settled later in the task. Settled: the very
 * same call succeeded later, or (for a clear failure, not an unknown outcome) a later action of the same kind succeeded on
 * the same target, the model having corrected its input. A call refused for its input before it acted (`rejected`) is also
 * settled by a later one of its kind that does the same job (`sameJob`): an email_draft without `to` by the draft with
 * `to`, a file name without an extension by the file under a proper one (E-96). A failed change of a file is settled when
 * the file holds it now, whoever wrote it (`madeGood`), a failed command by what `commandMadeGood` says (E-1643). A read
 * never settles an action; a refusal by the governor or Michael is never `rejected`.
 */
export function unsettledActions(steps: readonly StepRecord[], replanned: (index: number) => boolean = () => false, said: { asked?: string | undefined; answer?: string | undefined } = {}): Unsettled[] {
  const out = new Map<string, Unsettled>();
  steps.forEach((s, i) => {
    const nothing = invented(s);
    if (worked(s) || (!nothing && (!s.risk || s.risk === "read_only" || isCheckRun(s, i, steps) || wasALook(s)))) return;
    const sig = signature(s);
    const later = steps.slice(i + 1);
    // A failed site test is settled only by a test of the same site that looked at least as closely (E-1395).
    if (s.tool === "site_check" && !s.denied && !s.unknown && siteVerdict(s)) {
      if (later.some((x) => settlesSite(x, s)) || replacedSite(steps, i)) return;
      out.set(`site_check ${siteKey(s)}`, { tool: s.tool, state: replanned(i) ? "replaced" : "failed", detail: reason(s) });
      return;
    }
    if (later.some((x) => worked(x) && signature(x) === sig) || needsNoDelivery(s, steps)) return;
    // A command that only waits or looks left nothing behind: what was looked at after it settles it (E-888).
    if (s.tool === "run_command" && !s.denied && inertCommand(s.input) && lookedAfter(steps, i)) return;
    // A picture that did not come, for a site that passed its full test afterwards: that test fails on a missing picture, so the
    // site is finished without it (E-1298). That it has none is said with the site itself (`siteBuilderStatus`).
    if (s.tool === "site_image" && !s.unknown && later.some((x) => siteProved(x) && siteDirOf(x) === siteDirOf(s) && (workspaceOf(s) === undefined || siteKey(x) === siteKey(s)))) return;
    // A site spec that was refused before anything was written, for a site that was built and later passed its full check:
    // nothing is left undone by it (E-1294).
    if (s.tool === "site_build" && !s.denied && !s.unknown && /nothing was written/i.test(s.output.split("\n")[0]!)
      && steps.some((x) => x.tool === "site_build" && x.ok && siteDirOf(x) === siteDirOf(s)) && later.some((x) => siteProved(x) && siteDirOf(x) === siteDirOf(s))) return;
    // A command that only read did nothing, whatever became of it, also when it ran into its time limit (E-1642).
    const look = !s.denied && s.approved !== false && kindOfStep(s).kind === "look";
    if (look && lookIsOver(s, later)) return;
    if (byHandSettled(steps, i, said)) return;
    if (nothingLost(steps, i)) return;
    const prior = out.get(sig);
    const unknown = !look && (Boolean(s.unknown) || prior?.state === "unknown");
    if (!unknown && !look) {
      const sameKind = (x: StepRecord) => x.ok && x.risk && x.risk !== "read_only" && (nothing || familyOf(x.tool) === familyOf(s.tool));
      const file = pathOf(s);
      if (nothing && later.some((x) => sameKind(x) && (x.tool === "pc_do" || (isCommand(x) ? (file ? actsOn(x, file) : /^(?:act|test)$/.test(kindOfStep(x).kind)) : sameJob(s, x))))) return;
      if (isCommand(s) ? commandMadeGood(s, later) : !nothing && later.some((x) => sameKind(x) && sameTarget(x, s))) return;
      if (s.madeGood || changesNothing(s, steps)) return;
      // What a refused change of a file was to write may also stand in a command ("cat > file").
      const byCommand = (x: StepRecord) => changesFile(s) && COMMAND_TOOLS.has(x.tool) && worked(x) && kindOfStep(x).kind === "act";
      // An edit was meant for the file it names: only the same tool may put it right somewhere else (E-1422).
      if (s.rejected && !s.denied && later.some((x) => (sameKind(x) || byCommand(x)) && (s.tool !== "workspace_edit" || x.tool === s.tool) && sameJob(s, x))) return;
    }
    // Only a clear failure can be replanned around: never an unknown outcome (it may have happened) and never a refusal
    // or a decline (a replan must not route around a permission).
    const state: Unsettled["state"] = unknown ? "unknown" : s.unanswered ? "unanswered" : s.approved === false ? "declined" : s.denied ? "refused" : replanned(i) ? "replaced" : "failed";
    out.set(sig, { tool: s.tool, state, detail: unknown && prior?.state === "unknown" ? prior.detail : s.unanswered ? notSaid(s) : reason(s) });
  });
  return [...out.values()];
}

/**
 * A failed call that would have left nothing behind (E-2069): a workspace opened wrongly while one is open, a write that named no
 * file, and a refused try on this computer's own preview, the last two only when the site passed its full test. A write that
 * named its file, and anything on another website, stay undone.
 */
function nothingLost(steps: readonly StepRecord[], i: number): boolean {
  const s = steps[i]!, input = inputOf(s);
  if (s.unknown) return false;
  if (s.tool === "workspace_open") return Boolean(s.rejected) && !s.denied && steps.some((x) => x.ok && x.tool === "workspace_open");
  const named = s.tool === "workspace_write" && Boolean(s.rejected) && !s.denied && (input.path === undefined || input.path === "");
  if (named) return steps.slice(i + 1).some(siteProved);
  if (s.tool !== "web_act" || !s.denied || s.approved === false) return false;
  // Where it was: the address it named, else the page that was opened last. The site's full test tries the same page (E-2131).
  const at = String(input.url ?? inputOf(steps.slice(0, i).findLast((x) => x.ok && x.tool === "web_go") ?? s).url ?? "");
  const proof = steps.findLastIndex(siteProved);
  const preview = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?=[/?#]|$)/.exec(at)?.[0];
  return preview !== undefined && steps.some((x) => x.ok && x.tool === "site_preview" && x.output.includes(`${preview}/`)) && proof >= 0
    && !steps.slice(proof + 1).some((x) => changesSite(x, workspaceOf(steps[proof]!), siteDirOf(steps[proof]!)));
}

/** What a step acted on, for "the newest result on the same thing": a website by its folder, anything else by its target fields. */
const thing = (s: StepRecord): string => (s.tool.startsWith("site_") ? siteDirOf(s) : target(s));

/**
 * The tools of this task whose newest result on the same thing is a failure that nothing settled, with the reason (E-1392): a
 * plan step that names one is not done yet. A tool whose success on another thing still stands (the mail to B went out, the one
 * to A did not) is not among them.
 */
export function failingTools(steps: readonly StepRecord[], replanned?: (index: number) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of unsettledActions(steps, replanned)) {
    if (u.state !== "failed" && u.state !== "refused") continue;
    const stands = steps.some((x, i) => x.ok && x.tool === u.tool && !steps.slice(i + 1).some((y) => !y.ok && y.tool === x.tool && thing(y) === thing(x)));
    if (!stands) out.set(u.tool, u.detail);
  }
  return out;
}

/**
 * The failing tools whose work something else did afterwards (E-1392): a page written by hand where the builder refused, files packed or
 * handed over by another tool. A step that only names the work ("Build the page") is done then. Nothing stands in for a check.
 */
export function doneOtherwise(steps: readonly StepRecord[], failing: ReadonlyMap<string, string>): Set<string> {
  const wrote = (s: StepRecord, ext: RegExp) => pathsWritten(s).some((p) => ext.test(p));
  const made: Array<[tool: RegExp, by: (s: StepRecord) => boolean]> = [
    [/^site_build$/, (s) => wrote(s, /\.html?$/i)],
    [/^site_package$/, (s) => wrote(s, /\.zip$/i) || s.tool === "workspace_deliver"],
    [/^(?:site|cloudflare_pages)_publish$|^workspace_deliver$/, (s) => s.risk === "consequential"],
  ];
  return new Set([...failing.keys()].filter((tool) => {
    const by = made.find(([t]) => t.test(tool))?.[1];
    return by && steps.slice(steps.findLastIndex((s) => s.tool === tool && !s.ok) + 1).some((s) => s.ok && !s.denied && s.tool !== tool && s.risk !== "read_only" && by(s));
  }));
}

/** The files a step wrote, by its input and, for a program's run, by its own list of what changed. */
function pathsWritten(s: StepRecord): string[] {
  const i = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  const given = [i.path, i.file_path, i.file, i.filename, i.to].filter((v): v is string => typeof v === "string");
  return s.tool === "workspace_run" ? (/\bChanged: ([^\n]*)/.exec(s.output)?.[1] ?? "").replace(/\.$/, "").split(", ") : given;
}

// Files whose change is code that a test or typecheck can prove. A README, a page of HTML or a config file is not
// held to a check (review 2026-12-02: an edit to README.md alone left the task incomplete).
const SOURCE = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|rb|php|swift|c|cc|cpp|h|hpp|scala|dart|lua|sh|ps1)$/i;
const pathOf = (s: StepRecord): string | undefined => {
  const p = s.input && typeof s.input === "object" ? (s.input as { path?: unknown }).path : undefined;
  return typeof p === "string" ? p : undefined;
};
function changesSource(s: StepRecord): boolean {
  const p = pathOf(s);
  return p !== undefined && SOURCE.test(p);
}

const WRITES = /(?:write|edit|create|append|overwrite|replace|save|patch)/i;
/**
 * A step that wrote program source by any write tool (write_file on the PC as well as the code tools), for a goal's check
 * that its program was exercised after its last change (E-374). Writes made inside a shell command are not seen.
 */
export function writesSource(s: Pick<StepRecord, "tool" | "input" | "ok" | "denied">): boolean {
  if (!s.ok || s.denied || !(CHANGES_CODE.has(s.tool) || WRITES.test(s.tool))) return false;
  const i = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  const p = [i.path, i.file_path, i.file, i.filename].find((v): v is string => typeof v === "string");
  return p !== undefined && SOURCE.test(p);
}

// ---------------------------------------------------------------- what a passing check exercised (E-122)
// Build 1 of the 2026-12-07 exercise: verify.cjs copied the page's recalc() and grepped the HTML for strings. It passed,
// the reply said "Checks passed", and the page still took "12abc" as $12. The rule: a passing workspace check counts for
// what was built only if it ran or loaded it. Its entry is the artifact itself; or its source, as written in this task,
// imports/requires a built module, or reads a built page and runs code from it (vm, eval, new Function, a DOM such as
// jsdom or happy-dom, or a headless browser). A check whose source this task never saw (an existing test suite) is
// not judged. Runs of IMPEX's own checks (run_checks, self_check, a test command) are not judged either.
const ARTIFACT = /\.(?:[cm]?[jt]sx?|html?|svelte|vue)$/i;
const JS = /\.[cm]?[jt]sx?$/i;
const RUNS_CODE = /\bvm\.|\brunIn(?:New|This)?Context\b|\bnew\s+(?:vm\.)?Script\b|\bnew\s+Function\b|\beval\s*\(|\bJSDOM\b|happy-dom|linkedom|\bpuppeteer\b|\bplaywright\b|\.goto\s*\(/;
const TESTISH = /(?:^|[\\/])(?:verify|check|test|tests|spec)[^\\/]*$|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const norm = (p: string) => p.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").toLowerCase();
const samePath = (a: string, b: string) => { const x = norm(a), y = norm(b); return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`); };
const baseOf = (p: string) => norm(p).split("/").pop()!;
const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A file's text as this task left it before step `upTo`; undefined when the task never wrote it whole. */
function sourceOf(steps: readonly StepRecord[], file: string, upTo: number): string | undefined {
  let text: string | undefined;
  for (const s of steps.slice(0, upTo)) {
    const p = pathOf(s);
    if (!s.ok || p === undefined || !samePath(p, file)) continue;
    const i = s.input as Record<string, unknown>;
    if ((s.tool === "workspace_write" || s.tool === "write_code") && typeof i.content === "string") text = i.content;
    else if (s.tool === "workspace_edit" && text !== undefined && typeof i.find === "string" && typeof i.replace === "string") text = i.all ? text.split(i.find).join(i.replace) : text.replace(i.find, () => i.replace as string);
    else if (s.tool === "edit_code" && text !== undefined && typeof i.old_text === "string" && typeof i.new_text === "string") text = text.replace(i.old_text, () => i.new_text as string);
  }
  return text;
}

function loads(src: string, artifact: string): boolean {
  const base = baseOf(artifact);
  if (JS.test(base)) {
    const stem = escape(base.replace(JS, ""));
    return new RegExp(`(?:\\brequire\\s*\\(|\\bimport\\s*\\(|\\bfrom\\s*|\\bimport\\s+)\\s*[\`'"][^\`'"]*\\b${stem}(?:\\.[cm]?[jt]sx?)?[\`'"]`, "i").test(src);
  }
  return src.toLowerCase().includes(base) && RUNS_CODE.test(src);
}

/** The workspace files a check ran: the entry of a node run, or the test files of a test run (those written in this task when it named none). */
function checkerFiles(s: StepRecord, steps: readonly StepRecord[], upTo: number): string[] {
  const i = (s.input ?? {}) as { kind?: unknown; entry?: unknown; files?: unknown };
  if (i.kind === "node") return typeof i.entry === "string" ? [i.entry] : [];
  if (Array.isArray(i.files) && i.files.length) return i.files.filter((f): f is string => typeof f === "string");
  return [...new Set(steps.slice(0, upTo).flatMap((x) => (x.ok && CHANGES_CODE.has(x.tool) && pathOf(x) && /\.test\.[cm]?[jt]sx?$/i.test(pathOf(x)!) ? [pathOf(x)!] : [])))];
}

/**
 * Why the passing check at `index` proves nothing about what was built, or undefined when it counts (or cannot be judged).
 * Only workspace runs are judged; what was built is every page or script changed before it that no run used as a check.
 */
export function hollowCheck(steps: readonly StepRecord[], index: number): string | undefined {
  const s = steps[index];
  if (!s || s.tool !== "workspace_run" || !s.ok) return undefined;
  const runners = steps.filter((x) => x.tool === "workspace_run").flatMap((x, k, all) => checkerFiles(x, steps, steps.indexOf(all[k]!)));
  const built = [...new Set(steps.slice(0, index).flatMap((x, k) => {
    const p = pathOf(x);
    return x.ok && CHANGES_CODE.has(x.tool) && p && ARTIFACT.test(p) && !testedAsSite(steps, k) && !deletedLater(steps, k) && !TESTISH.test(norm(p)) && !runners.some((r) => samePath(r, p)) ? [p] : [];
  }))];
  if (!built.length) return undefined;
  const files = checkerFiles(s, steps, index);
  if (!files.length || files.some((f) => built.some((b) => samePath(b, f)))) return undefined; // it ran the artifact itself
  const sources = files.map((f) => sourceOf(steps, f, index));
  if (sources.some((t) => t === undefined)) return undefined; // not written in this task: not judged
  if (sources.some((t) => built.some((b) => loads(t!, b)))) return undefined;
  const names = built.map(baseOf).slice(0, 3).join(", ");
  return `the only check that passed (${files.map(baseOf).join(", ")}) never ran or loaded ${names}, so it tested a copy of the logic or the file's text`;
}
const HOLLOW_ADVICE = ". That proves nothing about what was built: write the check so it loads the real file (require or import a module; " +
  "for a page, read it and run its script with vm and a small DOM stub) and exercises it with real inputs, including bad ones";
const advised = (g: GateResult): GateResult => (g.why && /never ran or loaded/.test(g.why) ? { ...g, why: g.why + HOLLOW_ADVICE } : g);

const inputOf = (s: StepRecord): Record<string, unknown> => (s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {});
const siteDirOf = (s: StepRecord) => norm(typeof inputOf(s).dir === "string" ? inputOf(s).dir as string : "site").replace(/\/+$/, "");
/** A site check that passed in full in a real browser (not "PARTIAL", not on the files only). */
const siteProved = (s: StepRecord) => s.tool === "site_check" && s.ok && /^Result: PASS \(\d+ blocker[^\n]*Tested in headless Chrome/.test(s.output);
/** The workspace a step worked in: the one it was given, or, where that was left out or cannot be one (E-1983), the one its answer names. */
export function workspaceOf(s: StepRecord): string | undefined {
  const given = inputOf(s).workspace;
  return typeof given === "string" && /^w-[a-z0-9]{12}$/.test(given.trim()) ? given.trim() : /\bworkspace (w-[a-z0-9]{12})/.exec(s.output)?.[1];
}
/** The site a step is about: its workspace and folder. */
const siteKey = (s: StepRecord) => `${workspaceOf(s) ?? ""}/${siteDirOf(s)}`;
/** The verdict of a site check that ran to its end. */
export const siteVerdict = (s: StepRecord): "PASS" | "FAIL" | undefined => (s.tool === "site_check" ? /^Result: (PASS|FAIL)\b/.exec(s.output)?.[1] as "PASS" | "FAIL" | undefined : undefined);
/** How closely a site check looked: 0 only the files, 1 some pages or widths, 2 everything in a real browser. */
const siteDepth = (s: StepRecord) => (!/^Result:[^\n]*Tested in headless Chrome/.test(s.output) ? 0 : /^Result: \w+ \(PARTIAL/.test(s.output) ? 1 : 2);
const part = (s: StepRecord) => JSON.stringify([inputOf(s).pages, inputOf(s).viewports]);
const settlesSite = (pass: StepRecord, fail: StepRecord): boolean =>
  pass.ok && siteVerdict(pass) === "PASS" && siteKey(pass) === siteKey(fail) && (siteDepth(pass) === 2 || (siteDepth(pass) === siteDepth(fail) && part(pass) === part(fail)));
/** By the build's own answer: a call that sends only corrections names no site (E-1406). */
const nameOfSite = (s: StepRecord): string | undefined => { const n = /^Built (?:the app|\d+ page\(s\)) of "([^"\n]+)"/.exec(s.output)?.[1] ?? (inputOf(s).spec as { name?: unknown } | undefined)?.name; return typeof n === "string" ? n.trim().toLowerCase() : undefined; };
/** The site of step i was given up: the same business's site was later built somewhere else and passed its full test there. */
function replacedSite(steps: readonly StepRecord[], i: number): boolean {
  const key = siteKey(steps[i]!), mine = steps.findLast((x) => x.tool === "site_build" && x.ok && siteKey(x) === key), name = mine && nameOfSite(mine);
  return name !== undefined && steps.some((x, k) => k > i && x.tool === "site_build" && x.ok && siteKey(x) !== key && nameOfSite(x) === name && steps.slice(k + 1).some((y) => siteProved(y) && siteKey(y) === siteKey(x)))
    && !steps.slice(i + 1).some((x) => siteKey(x) === key && (x.tool === "site_build" || x.tool === "site_package"));
}

/**
 * A script of a website that was changed and then passed a full site check: that check loads every page and runs the
 * site's own scripts and flows in Chrome, so it is the test of that change (E-1294). Only for a file inside the very
 * folder and workspace that was checked, and only when the check came after the change.
 */
const testedAsSite = (steps: readonly StepRecord[], i: number): boolean => {
  const c = steps[i]!, p = pathOf(c), at = typeof inputOf(c).workspace === "string" ? workspaceOf(c) : undefined;
  return p !== undefined && at !== undefined && steps.slice(i + 1).some((x) =>
    siteProved(x) && workspaceOf(x) === at && norm(p).startsWith(`${siteDirOf(x)}/`) && !norm(p).split("/").includes(".."));
};

/** The file step `i` wrote was deleted later and not brought back: nothing of it is left to test (E-2069). */
const deletedLater = (steps: readonly StepRecord[], i: number): boolean => {
  const p = pathOf(steps[i]!), at = workspaceOf(steps[i]!);
  if (p === undefined || at === undefined) return false;
  const gone = steps.findLastIndex((s, k) => k > i && s.ok && s.tool === "workspace_move" && inputOf(s).to === undefined && workspaceOf(s) === at && pathOf(s) !== undefined && norm(pathOf(s)!) === norm(p));
  return gone >= 0 && !steps.slice(gone + 1).some((s) => s.ok && s.tool === "workspace_checkpoint" && inputOf(s).action === "restore" && workspaceOf(s) === at);
};
/** A change of source code that still needs a test of its own. */
const needsTest = (steps: readonly StepRecord[], i: number): boolean => changesSource(steps[i]!) && !testedAsSite(steps, i) && !deletedLater(steps, i);

/** The code check for any task: source code that changed needs a passing check after the last change, one that exercised what was built. */
export function codeGate(steps: readonly StepRecord[]): GateResult {
  const kept = steps.map((s, i) => [s, i] as const).filter(([s, i]) => !CHANGES_CODE.has(s.tool) || needsTest(steps, i));
  const gate = advised(deepCodeGate(kept.map(([s]) => s), (k) => hollowCheck(steps, kept[k]![1])));
  // Beside a site that passed its test, say which file is meant: a model took it for the site's own scripts and tested those again (E-2069).
  if (gate.ok || !gate.why?.startsWith("nothing has run") || !steps.some((s, i) => s.ok && CHANGES_CODE.has(s.tool) && testedAsSite(steps, i))) return gate;
  const names = [...new Set(kept.filter(([s]) => s.ok && CHANGES_CODE.has(s.tool)).map(([s]) => norm(pathOf(s)!).replace(/[^\w./-]/g, "").slice(0, 60)))].slice(0, 3).join(", ");
  return { ...gate, why: `${gate.why}: ${names}. The site's own scripts were tested by site_check; this is not part of the site. If it is a left-over nobody needs, delete it (workspace_move without "to")` };
}

/** Deep code's gate (every change, not only source), with the same rule for what a passing check must have exercised. */
export function deepGate(steps: readonly StepRecord[]): GateResult {
  return advised(deepCodeGate(steps, (i) => hollowCheck(steps, i)));
}

export interface Evidence {
  /** Nothing contradicts a "done". */
  ok: boolean;
  unsettled: Unsettled[];
  /** Code changed and no check passed after the last change. */
  unverifiedCode?: string;
  /** The answer says checks or tests passed and the record says otherwise (E-123). */
  falseClaim?: string;
  /** That claim is about a website whose last check failed (E-1391): its sentences are worded differently. */
  siteClaim?: true;
}

// "All tests pass", "Checks passed (19)", "unit-tested (7 cases) — all pass", "verified: it works". A claim that checks
// passed, in any order within one sentence; "the tests failed" or "not verified" is not one.
const CLAIMS_PASSED = /\b(?:tests?|checks?|self-?checks?|unit[- ]tested|tested|test suite|typecheck)\b[^.\n!?]{0,80}?\b(?:all pass|pass(?:ed|es|ing)?|green|succeed(?:ed|s)?|ok)\b|\b(?:all|every) (?:\d+ )?(?:tests?|checks?) (?:pass|passed|green)\b|\b(?:verified|tested) (?:and|that) (?:it )?works\b/i;
// A denial is tied to the claim: "did not pass", "never ran", "verify.js failed", "unverified". A bare "no" or "not" is not
// one ("All tests pass, no failures." is a claim; OpenCode review of PR 92).
const DENIES = /\b(?:not|never|\w+n['’]t|no longer)\s+(?:\w+\s+){0,2}?(?:pass(?:ed|es|ing)?|verified|tested|run|ran|green|succeed(?:ed|s)?|work(?:s|ed)?)\b|\b(?:tests?|checks?|it|they|runs?|script|build|typecheck|[\w-]+\.[cm]?[jt]sx?)\s+(?:\w+\s+){0,2}?fail(?:ed|s)?\b|\b(?:unverified|untested|failing)\b|\bno (?:tests?|checks?)\b/i;

/** Sentences of the answer that say checks passed (and do not deny it in the same sentence). */
export function claimsChecksPassed(answer: string): boolean {
  return answer.split(/(?<=[.!?])\s+|\n+/).some((sentence) => CLAIMS_PASSED.test(sentence) && !DENIES.test(sentence));
}

// "Your site is fully built, tested, and verified", "ready to publish", "all flows work": what is said of a website that passed
// (E-1391). "I tested it" alone is true of a failed check too. Read clause by clause: what follows a "but" does not take the
// claim before it back ("tested and verified, but swap in your own photos", E-1395).
const CLAIMS_SITE_OK = /\b(?:site|website|page|pages|form|flows?|layout|built|tested|checked|everything|fully|been|successfully)\b[^.\n!?]{0,80}\bverified\b|\bverified (?:across|on|at|in|that|with|and)\b|^[^\w\n]*(?:status\W+)?verified\b|\b(?:fully|thoroughly|properly|completely|successfully) tested\b|\b(?:publish|production|launch|live)[- ]ready\b|\bready (?:to|for) (?:publish\w*|launch|go live|production|deploy\w*|use)\b|\b(?:everything|all (?:the |of the )?(?:pages|flows|forms|features|links|buttons)|(?:the |your )?(?:site|website|form)) (?:works?|is working|are working|passe[sd]|pass)\b|\bfully (?:functional|working)\b|\b(?:tested|checked)\b[^.\n!?]{0,60}\b(?:works?|submits?|working) ?(?:perfectly|correctly|properly|fine|well|as (?:expected|intended))?|\bpass(?:e[sd])? (?:\w+ ){0,3}checks?\b|\bchecks? (?:\w+ ){0,3}(?:successful|clean|clear)\b|\bno (?:remaining |known |outstanding |blocker or major )?(?:issues|problems|errors|blockers|findings)\b/i;
// What takes such a claim back in its own clause: a denial of the very words, an exception, a condition that names the repair.
const SITE_DENIED = /\b(?:not(?! only\b)|never|no longer|cannot|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|\w+n['’]t)\s+(?:\w+\s+){0,4}?(?:verified|tested|checked|pass(?:ed|es|ing)?|ready|work(?:s|ing|ed)?|functional|complete)\b|\b(?:except|apart from|aside from|other than)\b|\b(?:once|after|when|until|unless|if|as soon as)\b[^.\n!?]{0,60}\b(?:fix(?:ed|es)?|resolved|repaired|corrected|solved|passes)\b|(?<!\b(?:no|never|without) )\bfail(?:ed|s|ing|ure|ures)?\b|\b(?:unverified|untested)\b/i;
// The sentence itself says that something is left, wherever it says it.
const SITE_OPEN = /\b(?:one|two|three|four|five|some|several|\d+)\b[^.\n!?]{0,40}\b(?:problems?|issues?|findings?|things?|errors?|blockers?|defects?)\b[^.\n!?]{0,20}\b(?:open|left|remains?|remaining|outstanding|unfixed)\b|\b(?:is|are|does|do|did) not\W*$/i;
// "The hours were verified on Google": a fact was checked, not the site.
const FACT = "(?:hours|address(?:es)?|prices?|phone|numbers?|e-?mails?|contact|names?|facts?|details|sources?|licen[cs]es?|credits|dates?|spelling)";
const FACT_VERIFIED = new RegExp(`\\b${FACT}\\b[^.\\n!?]{0,60}\\bverified\\b|\\bverified\\b[^.\\n!?]{0,40}\\b${FACT}\\b`, "i");
const CLAUSES = /\s*(?:;|,?\s+(?:but|however|though|although|yet)\b|\s[–—]\s)\s*/i;
const siteOkClaim = (sentence: string): boolean => !SITE_OPEN.test(sentence) && sentence.split(CLAUSES).some((c) =>
  (CLAIMS_SITE_OK.test(c) || CLAIMS_PASSED.test(c)) && !SITE_DENIED.test(c) && !DENIES.test(c) && !(FACT_VERIFIED.test(c) && !/\b(?:built|tested)\b/i.test(c)));

const CHANGES_SITE = /^(?:site_build|site_image|workspace_(?:write|edit|unzip|move|make|checkpoint|run))$/;
/**
 * Whether step `s` may have changed the site in folder `dir` of workspace `ws` (not known: any workspace may be it), so that what
 * was tested before is no longer what is there (E-1395): a page deleted or moved, a checkpoint put back and a script's run change it
 * as much as a new build does.
 */
export function changesSite(s: StepRecord, ws: string | undefined, dir: string): boolean {
  if (!CHANGES_SITE.test(s.tool) || (!s.ok && s.tool !== "workspace_run")) return false; // a run that failed halfway has changed what it had changed
  const i = inputOf(s), at = workspaceOf(s);
  if (ws !== undefined && at !== undefined && at !== ws) return false;
  const inside = (p: string): boolean => { const n = norm(p).replace(/^(?:\.?\/)+/, "").replace(/\/+$/, ""); return dir === "." || n === "" || n === "." || n === dir || n.startsWith(`${dir}/`) || dir.startsWith(`${n}/`); };
  if (s.tool.startsWith("site_")) return siteDirOf(s) === dir;
  if (s.tool === "workspace_checkpoint") return i.action === "restore";
  if (s.tool === "workspace_run") {
    const changed = /\bChanged: ([^\n]*)/.exec(s.output)?.[1]; // the record holds the start of the answer: a list that is cut short may name anything
    return changed !== undefined && (changed.includes("…") || s.output.endsWith(changed) && !changed.endsWith(".") || changed.replace(/\.$/, "").split(", ").some(inside));
  }
  if (s.tool === "workspace_unzip") return inside(typeof i.to === "string" ? i.to : String(i.path ?? "").replace(/\.zip$/i, ""));
  const paths = [i.path, i.to].filter((p): p is string => typeof p === "string");
  return !paths.length || paths.some(inside);
}

/**
 * What the record holds against "the site is tested and verified" (E-1391, E-1395), judged for each site of the task by itself:
 * only a full check in a real browser, after the site's last change and its last failed check, proves it. A check of one
 * page, of the files only, or of another site does not. `failed`: a test of it failed and nothing has settled that.
 */
function siteRecord(steps: readonly StepRecord[]): { failed: boolean; say: string } | undefined {
  const keys = [...new Set(steps.filter((s) => (s.tool === "site_build" && s.ok) || siteVerdict(s)).map(siteKey))].filter((k) => !k.startsWith("/")); // no workspace known: nothing to judge by
  let weaker: { failed: boolean; say: string } | undefined;
  for (const key of keys.reverse()) {
    const failedAt = steps.findLastIndex((s, i) => siteVerdict(s) === "FAIL" && siteKey(s) === key && !steps.slice(i + 1).some((x) => settlesSite(x, s)));
    if (failedAt >= 0) {
      if (replacedSite(steps, failedAt)) continue;
      const counts = /^Result: FAIL\b[^\n]*?(\d+ blocker, \d+ major)/.exec(steps[failedAt]!.output)?.[1];
      const again = steps.slice(failedAt + 1).some((x) => siteVerdict(x) === "PASS" && siteKey(x) === key);
      const where = keys.length > 1 ? ` of ${key}` : "";
      return { failed: true, say: again ? `the last full site_check${where} failed${counts ? ` (${counts})` : ""}, and only a part of it was checked again` : `the last site_check${where} failed${counts ? ` (${counts})` : ""}` };
    }
    const provedAt = steps.findLastIndex((s) => siteProved(s) && siteKey(s) === key), changedAt = steps.findLastIndex((s) => changesSite(s, key.slice(0, key.lastIndexOf("/")), key.slice(key.lastIndexOf("/") + 1)));
    if (provedAt >= 0 && provedAt > changedAt) continue;
    const lastBuild = steps.findLastIndex((s) => s.tool === "site_build" && s.ok);
    if (lastBuild >= 0 && siteKey(steps[lastBuild]!) !== key) continue; // an earlier try nobody was given
    weaker ??= { failed: false, say: provedAt >= 0 ? "the site was changed after its last full site_check" : "no full site_check in a real browser passed" };
  }
  return weaker;
}

/** The answer calls a website verified or passed and the record of this task does not. */
function contradictedSite(steps: readonly StepRecord[], answer: string | undefined): string | undefined {
  if (!answer || !answer.split(/(?<=[.!?])\s+|\n+/).some(siteOkClaim)) return undefined;
  const r = siteRecord(steps);
  return r && `The answer says the checks passed, but ${r.say}.`;
}

const checkName = (s: StepRecord): string => {
  const i = (s.input ?? {}) as Record<string, unknown>;
  if (s.tool === "workspace_run") return i.kind === "node" ? `node ${String(i.entry ?? "?")}` : `the tests${Array.isArray(i.files) ? ` ${i.files.join(", ")}` : ""}`;
  if (COMMAND_TOOLS.has(s.tool)) return String(i.command ?? "the test command").slice(0, 80);
  return s.tool;
};

/** E-123: the answer says checks passed; what the record of this task holds against that. Only for a task that changed code. */
function contradictedClaim(steps: readonly StepRecord[], answer: string | undefined): string | undefined {
  if (!answer || !claimsChecksPassed(answer)) return undefined;
  // Like the full check of a site (E-1395). Not when the answer itself says that something fails.
  if (/\btests?\b/i.test(answer) && !/(?<!\b(?:no|0|zero|none|without) (?:tests? )?)\bfail(?:s|ed|ing)?\b/i.test(answer) && onlySomeAgain(steps)) return "The answer says the checks passed, but the last run of all tests failed, and only some of them ran again.";
  let lastChange = -1;
  // Source only, as in codeGate: a README or changelog edited after a green run does not make "all tests pass" false (E-404).
  steps.forEach((s, i) => { if (s.ok && CHANGES_CODE.has(s.tool) && needsTest(steps, i)) lastChange = i; });
  if (lastChange < 0) return undefined;
  const runs = steps.map((s, i) => [s, i] as const).filter(([s]) => isCheckStep(s));
  const after = runs.filter(([, i]) => i > lastChange);
  const passed = after.filter(([s]) => checkPassed(s));
  if (passed.some(([, i]) => hollowCheck(steps, i) === undefined)) return undefined;
  const say = "The answer says the checks passed, but";
  if (passed.length) return `${say} ${hollowCheck(steps, passed[0]![1])}.`;
  const failed = runs.filter(([s]) => !checkPassed(s));
  if (!after.length && steps.slice(lastChange + 1).some((s) => hiddenCheck(s) !== undefined)) return `${say} nothing shows whether the last one passed.`;
  if (!failed.length) return `${say} no check ran after the last change.`;
  const counts = new Map<string, number>();
  for (const [s] of failed) counts.set(checkName(s), (counts.get(checkName(s)) ?? 0) + 1);
  const ever = (name: string) => runs.some(([s]) => checkName(s) === name && checkPassed(s));
  const parts = [...counts].slice(0, 3).map(([name, n]) => `${name} failed${n > 1 ? ` ${n} times` : ""}${ever(name) ? "" : " and never passed"}`);
  return `${say} ${parts.join("; ")}${after.length ? "" : ", and no check ran after the last change"}.`;
}

/** The runtime's account of the task's steps; with the answer, also whether it claims checks passed against the record. */
export function taskEvidence(steps: readonly StepRecord[], answer?: string, replanned?: (index: number) => boolean, earlier: readonly StepRecord[] = [], asked?: string): Evidence {
  const unsettled = unsettledActions(steps, replanned, { asked, answer });
  const gate = codeGate(steps);
  // NARROWED first: the reason names the runs, and a filter may itself contain "failed" (review of PR 93).
  const why = gate.why?.startsWith(NARROWED) ? "only some of the tests ran after the last code change, never the whole check"
    : gate.why?.startsWith(HIDDEN) ? "a test or typecheck ran after the last code change, but nothing shows whether it passed"
    : /never ran or loaded/.test(gate.why ?? "") ? gate.why!.split(HOLLOW_ADVICE)[0]!
    : /failed/.test(gate.why ?? "") ? "the last test or typecheck run after the last code change failed" : "no test or typecheck ran after the last code change";
  const site = contradictedSite(earlier.length ? [...earlier, ...steps] : steps, answer); // a site is as good as its last test, whichever run did it (E-1419)
  const falseClaim = site ?? contradictedClaim(steps, answer);
  // What Michael declined is said in the note but is his decision, not work left undone.
  const open = unsettled.filter((u) => u.state !== "declined" && u.state !== "replaced");
  return { ok: open.length === 0 && gate.ok && !falseClaim, unsettled, ...(gate.ok ? {} : { unverifiedCode: why }), ...(falseClaim ? { falseClaim } : {}), ...(site ? { siteClaim: true as const } : {}) };
}

const line = (u: Unsettled) =>
  u.state === "unknown" ? `- ${u.tool}: outcome unknown (${u.detail}). It may or may not have happened; check before doing it again.`
  : u.state === "refused" || u.state === "unanswered" ? `- ${u.tool} was not run: ${u.detail}`
  : u.state === "declined" ? `- ${u.tool} was not run: Michael declined it.`
  : u.state === "replaced" ? `- ${u.tool} failed (${u.detail}); the plan was changed to do that step another way.`
  : `- ${u.tool} failed: ${u.detail}`;

/** The runtime's own account, added to the answer when the steps contradict a clean "done". Empty when they do not. */
export function evidenceNote(e: Evidence): string {
  if (!e.unsettled.length && !e.unverifiedCode && !e.falseClaim) return "";
  // The same failure tried again with other words is one line for him (E-1409).
  const lines = [...(e.falseClaim ? [`- ${e.falseClaim}`] : []), ...new Set(e.unsettled.map(line)), ...(e.unverifiedCode && !(e.falseClaim && e.falseClaim.endsWith(`${e.unverifiedCode}.`)) ? [`- Not verified: ${e.unverifiedCode}.`] : [])];
  const head = !e.ok ? "Not done, from IMPEX's own record of this task"
    : e.unsettled.every((u) => u.state === "replaced") ? "Changed along the way, from IMPEX's own record of this task" : "Not done, as Michael decided";
  return `\n\n${head}:\n${lines.join("\n")}`;
}

// ---------------------------------------------------------------- the record leads (ADR-0285, E-325, E-99)

/**
 * The answer without the sentences (and list lines) that say checks or tests passed. Used only when the record
 * contradicts such a claim (E-325): a correction appended under a false "Verified: npm test passed" left the false
 * sentence first in the reply. Lines that become empty go; paragraph breaks stay single.
 */
export function withoutPassClaims(answer: string, site = false): string {
  const claims = site ? siteOkClaim : (s: string) => CLAIMS_PASSED.test(s) && !DENIES.test(s);
  const lines = answer.split("\n").map((line) => {
    // Sentence by sentence: a true sentence on the same line does not keep the false one (E-1395).
    const parts = line.split(/(?<=[.!?])\s+/), left = parts.filter((s) => !claims(s));
    if (left.length === parts.length) return line;
    const kept = left.join(" ");
    return /^\s*(?:[-*+]|\d+[.)])\s*$/.test(kept) || !kept.trim() ? undefined : kept;
  });
  return lines.filter((l): l is string => l !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The value an action acted on, for a reader: "to a@b.test", "path notes.txt". Third-party text is never quoted. */
function targetWords(s: StepRecord): string {
  const input = s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {};
  const k = TARGET_KEYS.find((key) => typeof input[key] === "string" || (Array.isArray(input[key]) && (input[key] as unknown[]).every((v) => typeof v === "string")));
  if (!k) return "";
  const v = Array.isArray(input[k]) ? (input[k] as string[]).join(", ") : (input[k] as string);
  return ` (${k} ${v.replace(/\s+/g, " ").slice(0, 120)})`;
}

/** What the tool itself says of the outcome where the name alone misleads: when a reminder really comes (E-2220), and that an item was only ticked off (E-2217). */
function outcomeWords(s: StepRecord): string {
  if (s.tool === "schedule_task") {
    const m = /^(?:Scheduled|Already scheduled as) \[[\w-]+\] (.{3,120}?)(?: \(\d{4}-\d\d-\d\dT|: )/.exec(s.output);
    return m ? ` (${m[1]})` : /^Set up \[/.test(s.output) ? " (a watch, not a reminder at a time)" : "";
  }
  if (s.tool === "list_done") return /^Done: /.test(s.output) ? " (ticked off, still on the list)" : /^Removed: /.test(s.output) ? " (removed from the list)" : "";
  return "";
}

/**
 * IMPEX's own account of what a task did, one line per action (anything not read-only), each with what it acted on and
 * its newest outcome. Deterministic, from step records only (E-99: a 1.7B model's answer named landmark@flats.test while
 * the draft went to landlord@flats.test). Check runs are left out: the code check says what they showed.
 */
export function recordAccount(steps: readonly StepRecord[]): string[] {
  const latest = new Map<string, { s: StepRecord; at: number }>();
  steps.forEach((s, i) => {
    if (!s.risk || s.risk === "read_only" || isCheckRun(s, i, steps)) return;
    const key = `${s.tool}${targetWords(s)}${s.ok ? outcomeWords(s) : ""}`;
    const prior = latest.get(key);
    latest.set(key, { s, at: prior?.at ?? i });
  });
  return [...latest.entries()].sort((a, b) => a[1].at - b[1].at).map(([key, { s }]) => {
    const outcome = s.ok ? "done" : s.unknown ? "outcome unknown" : s.unanswered ? `not run (${notSaid(s)})` : s.approved === false ? "not run (Michael declined it)" : s.denied ? `not run (${reason(s)})` : `failed (${reason(s)})`;
    return `- ${key}: ${outcome}`;
  });
}

/** Said under a small model's answer to a task that only read things: its content stays, the reader is told who wrote it. */
export const smallModelNote = (model: string) =>
  `\n\n(Answered by a small model (${model}) because no stronger model was available for this task: check names and numbers before relying on them.)`;

/** The tool that works out sums: the same sum always has the same result. */
export const SUMS = "calculate";
/** Nothing but sums was done, and every number of the answer stands in them: a computer worked it out, so there is nothing to check (GitHub 221). */
function onlySums(steps: readonly StepRecord[], body: string): boolean {
  const bare = (s: string) => new Set((s.replace(/(?<=\d),(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number)), known = bare(steps.map((s) => s.output).join("\n"));
  return steps.length > 0 && steps.every((s) => s.tool === SUMS && s.ok) && [...bare(body)].every((n) => known.has(n));
}

const ACCOUNT_LEAD = "What IMPEX's record of this task shows:";
const SMALL_WROTE = " because no stronger model was available for this task. Where it differs from the list above, the list is right:";
/** The report of a goal whose result independent checks have accepted: without the list of its last session's steps ("workspace_write (path tmp/audit5.cjs): done"), which tells him nothing (E-2149). */
export function withoutAccount(report: string): string {
  const from = report.indexOf(ACCOUNT_LEAD), label = report.indexOf(SMALL_WROTE, from);
  if (from < 0 || label < 0) return report;
  const model = /\(([^()]*)\)$/.exec(report.slice(from, label))?.[1];
  // The list alone, up to its first blank line: what the record says against the reply (a failed test of the website) stands after it and stays (E-2152).
  const between = report.slice(from, label).split("\n\n").slice(1, -1);
  return [`${report.slice(0, from)}${between[0] ?? ""}`, ...between.slice(1), report.slice(label + SMALL_WROTE.length).trimStart()].filter((x) => x.trim()).join("\n\n") + (model ? smallModelNote(model) : "");
}

const RECORD_COUNTS = "Where the reply below says otherwise, this counts.";

/**
 * The reply as it goes out, with IMPEX's record ahead of the model's words wherever they disagree (ADR-0285):
 * - a "checks passed" sentence the record contradicts is taken out and the record's finding leads (E-325);
 * - a website that failed its last test, or never had a full one, is always led by that, however the reply is worded (E-1395);
 * - an answer written by a small model (`smallModel`, the id) to a task that acted leads with `recordAccount`, and the
 *   model's words follow under a label; to a task that only read, it keeps its content with one plain line (E-99).
 * `note` is the evidence note for under the reply, without the line the lead already says.
 */
export function recordFirst(answer: string, e: Evidence, steps: readonly StepRecord[], smallModel?: string): { text: string; note: string; small?: "acted" | "read" } {
  const leads: string[] = [];
  let body = answer;
  let shown: Evidence = e;
  let small: "acted" | "read" | undefined;
  if (smallModel && steps.length) {
    const account = recordAccount(steps);
    small = account.length ? "acted" : "read";
    if (account.length) leads.push(`${ACCOUNT_LEAD}\n${account.join("\n")}`);
  }
  if (e.falseClaim) {
    body = withoutPassClaims(body, e.siteClaim);
    leads.push(`IMPEX's record of this task: ${e.falseClaim.replace(/^The answer says the checks passed, but /, "")} ${body !== answer.trim() ? "The sentence in the answer that said otherwise was taken out." : RECORD_COUNTS}`);
    // The lead says it: the note under the reply does not say it again (nor the code check's reason when the claim ends with it).
    const { falseClaim: _said, siteClaim: _site, unverifiedCode, ...rest } = e;
    shown = unverifiedCode && !e.falseClaim.endsWith(`${unverifiedCode}.`) ? { ...rest, unverifiedCode } : rest;
  }
  // The last test of a website is said by the record, whatever the reply says (E-1395), also that it was never tested in full: no list of wordings is ever complete.
  const site = e.falseClaim ? undefined : siteRecord(steps);
  if (site && answer.trim()) leads.push(`IMPEX's record of this task: ${site.say}. ${RECORD_COUNTS}`);
  if (small === "acted" && body.trim()) body = `The reply below was written by a small model (${smallModel})${SMALL_WROTE}\n\n${body}`;
  if (small === "read" && body.trim() && !onlySums(steps, body)) body += smallModelNote(smallModel!);
  const note = evidenceNote(shown) || (e.falseClaim ? "\n\nNot done: IMPEX's own record of this task does not back it (see the top of this reply)." : "");
  return { text: [...leads, body].filter((s) => s.trim()).join("\n\n"), note, ...(small ? { small } : {}) };
}
