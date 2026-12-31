// IMPEX's own doors (ADR-0408): its address and its command line are Michael's, so no program that IMPEX starts has any business there.
// A command, a script it runs, a saved tool and the browser that IMPEX works in are read for them first, at every level and whatever the task read.
// Limit: this reads text. A wall is only the kernel's fence (fence.ts); the settings are not shown to a model either way (own-secrets.ts).
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { readStart } from "../../shared/read-start.ts";
import { commandSegments } from "./trust.ts";
import { repoCodeRefusal } from "./own-repo.ts";

interface Door { port: number; names: readonly string[] }
const doors = new Set<Door>();
const bare = (name: string) => name.trim().toLowerCase().replace(/\.$/, "");
const MACHINE = bare(os.hostname());

/** IMPEX listens on this port, and answers to these names beside this computer's own. Returns what forgets it. */
export function knowOwnDoor(o: { port: number; names?: Iterable<string> }): () => void {
  const door = { port: o.port, names: [...(o.names ?? [])].map(bare).filter((n) => n && n !== "*" && n !== "localhost") };
  doors.add(door);
  return () => void doors.delete(door);
}

/** What stands behind /v1/ on IMPEX's server and on no model server. A test compares it with the server. */
export const DOOR_ROUTES: readonly string[] = [
  "approvals", "artifacts", "ask", "backups", "browser", "business", "connect", "costs", "execution", "full-access", "halt", "imessage", "inbox", "login", "logs", "machine", "manage", "memory", "knowledge", "messages", "observe", "ops", "overview",
  "activity", "pc", "photon", "prompts", "proposals", "push", "react", "restart", "schedules", "session-findings", "sessions", "settings", "state", "status", "steer", "stop", "vault", "account", "voice", "wake", "wallpaper", "widget", "window",
];
const ROUTE = new RegExp(`/v1/(?:(?:${DOOR_ROUTES.join("|")})(?![\\w-])|models/(?:key|refresh|claude)(?![\\w-]))`, "i");
/** Anyone may look at these: whether IMPEX is there, its page without a key, and the sites it publishes. */
const OPEN = /^\/?(?:$|[\s"'`;|&)<>]|health(?![\w/-])|sites\/|v1\/artifacts\/[\w-]+(?![\w/-]))/i;
const LOOPBACK = /(?<![\w.-])(?:localhost|(?:[\w-]+\.)+localhost|127(?:\.\d{1,3}){1,3}|0\.0\.0\.0|0x7f[\da-f.x]*|2130706433|\[::(?:1|ffff:[\d.a-f:]+)?\]|::1)(?![\w-]|\.\w)/gi;

/** The places where the text names this computer, and the names IMPEX is reached by from outside. */
function* mentions(text: string): Generator<{ from: number; to: number; outside: boolean }> {
  for (const m of text.matchAll(LOOPBACK)) yield { from: m.index, to: m.index + m[0].length, outside: false };
  const names = new Set([MACHINE, `${MACHINE}.local`, ...[...doors].flatMap((d) => d.names.flatMap((n) => (n.includes(".") ? [n] : [n, `${n}.local`])))]);
  for (const name of names) {
    if (name.length < 3) continue;
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
      const to = at + name.length;
      if (!/[\w.-]/.test(text[at - 1] ?? " ") && !/[\w-]/.test(text[to] ?? " ") && !/^\.\w/.test(text.slice(to, to + 2))) yield { from: at, to, outside: name.includes(".") && !name.endsWith(".local") };
    }
  }
}

/** The port behind an address: a number, "?" when something else gives it, undefined for none. */
function portAt(rest: string): number | "?" | undefined {
  const near = /^(?::(\d{1,5})(?!\d)|(:)[^\s/]|[\s,;)\]/-]{0,4}(?:-{0,2}port[\s:=]{1,3})?(\d{2,5})(?![\d.]))/i.exec(rest);
  if (!near) return undefined;
  return near[2] ? "?" : Number(near[1] ?? near[3]);
}

const SPEAKS = "that address is IMPEX itself. What comes in there counts as Michael's own words, his yes or his settings, so no program of IMPEX goes there. This is not a question to him. Do the work with your own tools in this task; for whether IMPEX runs, /health is free.";

/** Why this text (a command, a script, an address) must not run: it speaks to IMPEX's own address. */
export function ownDoorRefusal(written: string): string | undefined {
  const text = written.replace(/["'`^\\]/g, "").toLowerCase(); // quotes and escapes inside a word do not change what is reached
  const route = ROUTE.exec(text.replace(/\/v1\/artifacts\/[\w-]+/g, "")) !== null;
  const ports = new Set([...doors].map((d) => d.port));
  if (route && [...ports].some((p) => new RegExp(`(?<![\\w.])${p}(?![\\w.])`).test(text))) return `Refused: ${SPEAKS}`;
  for (const m of mentions(text)) {
    const rest = text.slice(m.to, m.to + 200), port = portAt(rest), url = text.slice(0, m.from).endsWith("://");
    if (m.outside ? route && (port === undefined || typeof port === "string" || [80, 443, ...ports].includes(port)) : port === "?" || (port === undefined && !url) ? route : ports.has(port ?? 80) && !(url && OPEN.test(rest.replace(/^:\d+/, "")))) return `Refused: ${SPEAKS}`;
  }
  return undefined;
}

/** The browser that IMPEX works in would show IMPEX's own window. */
export function opensOwnDoor(address: string): boolean {
  let url: URL;
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(address.trim()) ? address.trim() : `http://${address.trim()}`); } catch { return false; }
  const at = url.hostname, port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  const here = [...mentions(` ${at} `)][0];
  if (!here || (!here.outside && ![...doors].some((d) => d.port === port))) return false;
  return url.pathname === "/" || !OPEN.test(url.pathname);
}
/** Why a call of a browser tool does not run: it opens IMPEX's own window, or a script of it speaks to IMPEX. */
export function browserAtOwnDoor(args: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== "string") continue;
    if (/url$/i.test(key) && opensOwnDoor(value)) return `Refused: ${SPEAKS}`;
    const refusal = /^(?:function|code|script|expression)$/i.test(key) ? ownDoorRefusal(value) : undefined;
    if (refusal) return refusal;
  }
  return undefined;
}

const ENTRY = /(?:^|[\s"'`(=,[/\\])src[\\/]+cli[\\/]+(?:agent|app|backup|boot|business|cloud|email|feedback-mail|index|main|mcp|schedules|serve|sync|telegram|whatsapp)\.ts(?![\w.])/i;
const STARTS = /\b(?:spawn|spawnsync|exec|execfile|execsync|execfilesync|fork|popen|subprocess|system|start-process)\b|\bimport\s*\(/i;
const OWN_SCRIPT = /^(?:start|agent|app|backup|serve|telegram|email|whatsapp|mcp|business|sync|cloud)$/;
const SECOND = "Refused: this starts a second IMPEX, which would take its command line as Michael's own words and work beside this one. This is not a question to him. Do the work in this task; self_restart restarts IMPEX, data_backup makes backups and puts them back.";
const SCRIPT_FILE = /\.(?:[cm]?[jt]s|py|sh|bash|zsh|ps1|psm1|bat|cmd|rb|pl|php|vbs)$/i;
const RUNS_FILE = /^(?:(?:ba|z|da|k)?sh|source|\.|pwsh|powershell|cmd|call|start|start-process|saps|invoke-item|ii|node|nodejs|deno|bun|tsx|ts-node|python[\d.]*|py|ruby|perl|php|wscript|cscript)$/;
const plain = (w: string) => w.replace(/["'`]/g, "");

/** Does an IMPEX lie in this folder, this one or a copy? Many projects have a src/cli/index.ts. */
const isImpex = (dir: string): boolean => {
  try { return /"name"\s*:\s*"impex-core"/.test(readStart(path.join(dir, "package.json"), 4096).data.toString("utf8")); } catch { return false; }
};
/** Why this script must not run in one of these folders: it starts a second IMPEX, speaks to this one, or changes its code on GitHub. */
export const codeRefusal = (code: string, ...folders: string[]): string | undefined =>
  ownDoorRefusal(code) ?? (ENTRY.test(code) && STARTS.test(code) && folders.some(isImpex) ? SECOND : undefined) ?? repoCodeRefusal(code, ...folders);

/** What a script file says; undefined for anything else, and for one of IMPEX's own tests and sources, which name all of this. */
function scriptAt(file: string, selfRoot: string | undefined): string | undefined {
  const own = selfRoot && path.relative(path.resolve(selfRoot), file).split(path.sep)[0]!;
  if (own && /^(?:src|test|evals|node_modules)$/.test(own)) return undefined;
  try { return fs.statSync(file).isFile() ? readStart(file, 512 * 1024).data.toString("utf8") : undefined; } catch { return undefined; }
}

/** Options of node whose value is a word of its own. */
const TAKES_VALUE = /^(?:-r|-C|--require|--import|--loader|--experimental-loader|--conditions|--env-file|--env-file-if-exists|--title|--input-type|-W|-X)$/;
const nameOf = (word: string): string => path.basename(word.replace(/\\/g, "/")).toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");
/** Words that stand before a program and run nothing themselves. */
const BEFORE = /^(?:env|sudo|nohup|exec|command|time|&|[a-z_]\w*=.*)$/i;

/**
 * Why a command must not run: it, or a script file it runs, speaks to IMPEX's own address or starts a second IMPEX. `readsOnly` tells which
 * programs only show what they name: a search in the code for that address is free.
 */
export function doorRefusal(command: string, cwd: string, selfRoot: string | undefined, readsOnly: (program: string, args: string[]) => boolean): string | undefined {
  const parts = commandSegments(command).map((words) => {
    const w = words.map(plain);
    let at = 0;
    while (BEFORE.test(w[at] ?? "") || (at > 0 && /^-/.test(w[at] ?? ""))) at++;
    return { program: nameOf(w[at] ?? ""), args: w.slice(at + 1), first: w[at] ?? "" };
  });
  if (parts.every((p) => p.program === "cd" || readsOnly(p.program, p.args))) return undefined;
  const refusal = ownDoorRefusal(command);
  if (refusal) return refusal;
  let dir = path.resolve(cwd);
  for (const { program, args, first } of parts) {
    if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/.test(program)) {
      const to = args.find((a) => !a.startsWith("-"));
      if (to) dir = path.resolve(dir, to);
      continue;
    }
    if (/^(?:npm|pnpm|yarn|bun)$/.test(program) && isImpex(dir)) {
      const said = args.filter((a) => !a.startsWith("-"));
      if (OWN_SCRIPT.test(said[/^run(?:-script)?$/.test(said[0] ?? "") ? 1 : 0] ?? "")) return SECOND;
    }
    // What an interpreter is given to run, also behind a word like timeout or xargs.
    const words = [first, ...args], runner = words.findIndex((w) => RUNS_FILE.test(nameOf(w)));
    const given = runner < 0 ? [] : words.slice(runner + 1);
    if (given.length && ENTRY.test(command) && STARTS.test(command) && isImpex(dir)) return SECOND; // a script written and run in one command
    const main = given.find((a, i) => !a.startsWith("-") && !TAKES_VALUE.test(given[i - 1] ?? ""));
    if (main && ENTRY.test(` ${main}`) && !given.some((a) => /^--(?:check|test)\b/.test(a)) && isImpex(path.resolve(dir, main.replace(/\\/g, path.sep), "../../.."))) return SECOND; // those two run none of its starts
    for (const a of given) if (/\s/.test(a)) { const inner = doorRefusal(a, dir, selfRoot, readsOnly); if (inner) return inner; } // bash -c "..."
    for (const word of new Set([...(SCRIPT_FILE.test(first) ? [first] : []), ...given.filter((a) => SCRIPT_FILE.test(a) || a === main)])) {
      const file = path.resolve(dir, word.replace(/\\/g, path.sep)), code = word.length < 1024 ? scriptAt(file, selfRoot) : undefined;
      const why = code === undefined ? undefined : codeRefusal(code, dir, path.dirname(file), ...(selfRoot && code.includes(path.basename(selfRoot)) ? [selfRoot] : []));
      if (why) return why;
    }
  }
  return undefined;
}
