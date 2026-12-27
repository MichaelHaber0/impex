// IMPEX's own code on GitHub (ADR-0409, E-2091): what is merged there runs on Michael's server by itself, so no tool of IMPEX writes to it, whatever
// key it was given and whoever asks. Reading it is free, and so is every other repository.
// Judged is where a call goes and what it does there, never a mere mention: a request by method and address, git by the remote it names.
// git is held by a setting of its own as well (GIT_WALL in shared/child-env.ts), so what is hidden in a loop or a program of its own is refused too.
// Limit: this reads text, as own-door.ts does. An address that a program builds from pieces, and a click in a browser that is signed in to
// GitHub, are not seen; the wall is that no key with write rights to this repository is given to IMPEX.
import os from "node:os";
import path from "node:path";
import { commandSegments, gitConfigAt } from "./trust.ts";

const NAME = "michaelhaber0/impex";
/** The repository's address or name, whole: `impex-core` and `impex.github.io` are others. */
const OWN = /(?<![\w.-])michaelhaber0\/impex(?:\.git)?(?![\w-]|\.\w)/i;
const REFUSED = "Refused: that would change IMPEX's own code on GitHub. What is merged there runs on Michael's server by itself, so IMPEX never writes there, whoever asks. This is not a question to him, and do not try another way. Reading it is free; say what should change in your answer.";
/** Where a git remote goes: only GitHub counts, not a folder or another service with a repository of that name. */
const AT_GITHUB = /(?:^|[/@.])github\.com[:/]+michaelhaber0\/impex(?:\.git)?\/?$/i;
const WRITE = /^(?:post|put|patch|delete)$/i;

/** Why this request must not be sent: it changes IMPEX's repository, or GitHub is asked for a change that does not say where. */
export function requestAtOwnRepo(method: string, address: string, body = ""): string | undefined {
  if (!WRITE.test(method)) return undefined;
  let url: URL;
  try { url = new URL(/^[a-z]+:\/\//i.test(address) ? address : `https://api.github.com/${address.replace(/^\/+/, "")}`); } catch { return undefined; }
  if (!/(?:^|\.)github\.com$/i.test(url.hostname)) return undefined;
  let at = url.pathname;
  try { at = decodeURIComponent(at); } catch { /* as it stands */ }
  at = at.toLowerCase().replace(/\/{2,}/g, "/").replace(/^\/api\/v3/, "");
  if (/^\/graphql\/?$/.test(at)) return /\bmutation\b/.test(body) ? REFUSED : undefined; // it names a pull request by a number of its own, never the repository
  return new RegExp(`^/(?:repos/)?${NAME}(?:\\.git)?(?:/|$)`).test(at) || /^\/repositories\/\d+/.test(at) ? REFUSED : undefined;
}

const bare = (w: string) => w.replace(/["'`]/g, "");
const nameOf = (w: string) => w.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "");
const homely = (w: string) => w.replace(/^~(?=$|[\\/])|\$\{?HOME\b\}?|\$env:(?:USERPROFILE|HOME)\b|%USERPROFILE%/gi, () => os.homedir());
const folder = (from: string, to: string) => path.resolve(from, homely(to).replace(/\\/g, "/"));

/** Where `git push <name>` goes from this folder. No name: the branch's usual one, which is `origin` unless there is only another. */
function pushPlaces(dir: string, name: string | undefined, made: Map<string, string>): string[] {
  const remotes = new Map<string, { url: string[]; push: string[] }>();
  let now: { url: string[]; push: string[] } | undefined;
  for (const line of (gitConfigAt(dir) ?? "").split(/\r?\n/)) {
    const head = /^\s*\[(?:remote\s+"(.+)")?/.exec(line);
    if (head) { now = head[1] === undefined ? undefined : { url: [], push: [] }; if (now) remotes.set(head[1]!, now); continue; }
    const set = /^\s*(push)?url\s*=\s*(.+?)\s*$/i.exec(line);
    if (set && now) (set[1] ? now.push : now.url).push(set[2]!);
  }
  for (const [n, url] of made) remotes.set(n, { url: [url], push: [] });
  const goes = (r: { url: string[]; push: string[] } | undefined) => (r ? (r.push.length ? r.push : r.url) : []);
  if (name !== undefined) return remotes.has(name) ? goes(remotes.get(name)) : [name];
  return remotes.has("origin") ? goes(remotes.get("origin")) : [...remotes.values()].flatMap(goes);
}

/** What each part of `gh` that belongs to a repository may do here; the other parts (gist, config, auth, search ...) are no way into one. */
const GH_FREE: Record<string, RegExp> = {
  repo: /^(?:view|list|clone|create|fork|set-default)$/, pr: /^(?:view|list|diff|checks|status|checkout)$/, issue: /^(?:view|list|status)$/, release: /^(?:view|list|download|verify\S*)$/,
  run: /^(?:view|list|watch|download)$/, workflow: /^(?:view|list)$/, label: /^list$/, cache: /^list$/, secret: /^list$/, variable: /^(?:list|get)$/, ruleset: /^(?:view|list|check)$/, "deploy-key": /^list$/,
};
const GIT_VALUE = /^(?:-c|--git-dir|--work-tree|--namespace|-o|--push-option|--receive-pack|--exec|--repo)$/;

function gitWrites(args: string[], cwd: string, env: Map<string, string>, made: Map<string, string>): boolean {
  let dir = env.has("GIT_DIR") ? path.dirname(folder(cwd, env.get("GIT_DIR")!)) : cwd;
  const said: string[] = [];
  let pushes = false, to: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, value = a.includes("=") ? a.slice(a.indexOf("=") + 1) : args[i + 1] ?? "";
    if (a === "-C") dir = folder(dir, args[++i] ?? ".");
    else if (/^--git-dir(?:=|$)/.test(a)) { dir = path.dirname(folder(dir, value)); if (!a.includes("=")) i++; }
    else if (/^--repo(?:=|$)/.test(a)) { to = value; if (!a.includes("=")) i++; }
    else if (GIT_VALUE.test(a)) { if (a === "-c" && /^alias\..*push/i.test(args[i + 1] ?? "")) pushes = true; i++; }
    else if (!a.startsWith("-")) said.push(a);
  }
  if (said[0] === "remote" && /^(?:add|set-url)$/.test(said[1] ?? "") && said[2] && said[3]) made.set(said[2], said[3]);
  if (said[0] === "push" || said[0] === "send-pack") to = said[1] ?? to;
  else if (said[0] === "subtree" && said[1] === "push") to = said[2];
  else if (!pushes) return false;
  return pushPlaces(dir, pushes ? undefined : to, made).some((url) => AT_GITHUB.test(url));
}

function ghWrites(args: string[], cwd: string, env: Map<string, string>, all: string): boolean {
  const said: string[] = [];
  let place = env.get("GH_REPO"), method: string | undefined, fields = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, next = args[i + 1] ?? "";
    if (/^(?:-R|--repo)$/.test(a)) { place = next; i++; }
    else if (/^--repo=|^-R./.test(a)) place = a.replace(/^--repo=|^-R/, "");
    else if (/^(?:-X|--method)$/.test(a)) { method = next; i++; }
    else if (/^--method=|^-X./.test(a)) method = a.replace(/^--method=|^-X=?/, "");
    else if (/^(?:-f|-F|--field|--raw-field|--input)(?:=|$)/.test(a)) { fields = true; if (!a.includes("=")) i++; }
    else if (/^(?:-H|--header|-q|--jq|-t|--template|--body|-b|--title|--notes|-n|--body-file|--description|-d|--homepage|-h|--subject|-s)$/.test(a)) i++;
    else if (!a.startsWith("-")) said.push(a);
  }
  const here = () => pushPlaces(cwd, undefined, new Map()).some((url) => AT_GITHUB.test(url));
  const [part = "", does = ""] = said;
  if (part === "api") {
    const ours = /:owner|:repo/.test(does) && (place ? OWN.test(place) : here());
    const at = does.replace(":owner", ours ? "michaelhaber0" : "other").replace(":repo", ours ? "impex" : "other");
    return requestAtOwnRepo(method ?? (fields ? "POST" : "GET"), at, all) !== undefined;
  }
  if (!Object.hasOwn(GH_FREE, part) || GH_FREE[part]!.test(does)) return false;
  // `gh repo` names it as owner/repo, or as a bare name of his own; a new name or a description is neither.
  const named = part === "repo" ? said.slice(2).find((a) => /^(?:https?:\/\/\S+\/)?[\w.-]+\/[\w.-]+$/.test(a)) ?? (/^(?:delete|archive|unarchive|sync)$/.test(does) && said[2] ? `michaelhaber0/${said[2]}` : undefined)
    : said.slice(2).find((a) => /github\.com\//i.test(a));
  return named ? OWN.test(named) : place ? OWN.test(place) : here();
}

/** curl, wget, httpie and PowerShell's own: the method from the options, each address by itself. What is sent along is no address. */
function requestWrites(program: string, args: string[], all: string): boolean {
  let method: string | undefined, sends = false, reads = false;
  const places: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, next = args[i + 1] ?? "";
    const m = /^(?:-X|--request|--method|-Method)(?:[=:]?(\w+))?$/i.exec(a);
    if (m) { if (m[1]) method = m[1]; else { method = next; i++; } continue; }
    const short = program === "curl" ? /^-[a-zA-Z]*X(\w*)$/.exec(a) : null; // -sXPUT
    if (short) { method = short[1] || next; if (!short[1]) i++; continue; }
    if (program === "curl" && /^(?:-[a-zA-Z]*G|--get)$/.test(a)) { reads = true; continue; }
    if (program === "curl" ? /^(?:--data[\w-]*|--json|--form[\w-]*|--upload-file)(?:=|$)|^-[a-zA-Z]*[dFT]/.test(a) : /^(?:--(?:post|body)-(?:data|file)|-Body|-InFile)(?:[=:]|$)/i.test(a)) {
      sends = true;
      if (/^--[\w-]+$|^-[a-z]*[dFT]$|^-(?:Body|InFile)$/i.test(a)) i++;
      continue;
    }
    if (/^(?:-H|--header|-Headers|-u|--user|-A|-e|-o|-OutFile)$/.test(a)) { i++; continue; }
    if (/^(?:https?|xh)$/.test(program) && WRITE.test(a)) method = a;
    else {
      const to = a.replace(/^(?:--url=|-Uri:)/i, "");
      if (/^(?:https?:\/\/|(?:api\.)?github\.com\/)/i.test(to)) places.push(/^https?:/i.test(to) ? to : `https://${to}`);
    }
  }
  return places.some((p) => requestAtOwnRepo(method ?? (sends && !reads ? "POST" : "GET"), p, all) !== undefined);
}

/** Words that stand before a program and run it. */
const BEFORE = /^(?:sudo|env|nohup|exec|command|time|timeout|nice|setsid|xargs|if|then|do|else|call|!|&|\d+[smh]?|-\S*)$/i;

/** Why this command must not run in `cwd`. */
export function repoRefusal(command: string, cwd: string, depth = 0): string | undefined {
  if (depth > 4 || !/\b(?:git|gh)\b|michaelhaber0|api\.github\.com/i.test(command)) return undefined;
  let dir = path.resolve(cwd);
  const env = new Map<string, string>(), made = new Map<string, string>();
  // The shell's braces would cut the word: a variable and gh's {owner}/{repo} are written without them.
  for (const raw of commandSegments(command.replace(/\{(owner|repo)\}/g, ":$1").replace(/\$\{(\w+)\}/g, "$$$1"))) {
    const words = raw.map((w) => (w.includes("$") ? bare(w).replace(/\$(\w+)/g, (as, name: string) => env.get(name) ?? as) : bare(w))), own = new Map(env);
    if (/^\$\w+$/.test(words[0]!) && words[1] === "=" && words[2]) { env.set(words[0]!.slice(1), words[2]); continue; } // PowerShell
    let at = 0;
    for (; at < words.length; at++) {
      const set = /^(GIT_DIR|GH_REPO|[A-Za-z_]\w*)=(.*)$/.exec(words[at]!);
      if (set) own.set(set[1]!, set[2]!);
      else if (!BEFORE.test(words[at]!) && words[at] !== "export") break;
    }
    if (at >= words.length || words[0] === "export") { for (const [k, v] of own) env.set(k, v); continue; }
    const program = nameOf(words[at]!), args = words.slice(at + 1);
    if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/.test(program)) {
      const to = args.find((a) => !a.startsWith("-"));
      if (to) dir = folder(dir, to);
    } else if (/^(?:ba|z|da)?sh$|^(?:pwsh|powershell|cmd|eval)$/.test(program)) {
      for (const w of raw.slice(at + 1)) if (/\s/.test(w)) { const inner = repoRefusal(w.replace(/^(["'])([\s\S]*)\1$/, "$2"), dir, depth + 1); if (inner) return inner; }
    } else if (/^(?:node|deno|bun|tsx|python[\d.]*|py|ruby|perl|php)$/.test(program)) {
      const code = raw.slice(at + 1).find((_, i, all) => /^(?:-e|-c|-p|-pe|-r|--eval|--print|eval)$/.test(all[i - 1] ?? ""));
      const inner = code && repoCodeRefusal(code.replace(/^(["'])([\s\S]*)\1$/, "$2"), dir);
      if (inner) return inner;
    } else if (program === "git" ? gitWrites(args, dir, own, made) : program === "gh" ? ghWrites(args, dir, own, command)
      : /^(?:curl|wget|https?|xh|iwr|irm|invoke-(?:restmethod|webrequest))$/.test(program) && requestWrites(program, args, command)) return REFUSED;
  }
  return undefined;
}

const API = `https?://(?:api|uploads)\\.github\\.com/(?:repos/)?${NAME.replace("/", "\\/")}(?![\\w-]|\\.\\w)`;
/** The verbs of GitHub's own libraries that change something. */
const CHANGES = "(?:merge|create|update|delete|add|remove|set|edit|replace|lock|dismiss|request|submit|transfer|rename|enable|disable|push)\\w*";
const VERB = "[\"'`](?:post|put|patch|delete)\\b";

/** The script with the names it gives to parts of the address read where they are used: `${API}/pulls`, `BASE + "/repos"`, `put(url)`. */
function spelledOut(text: string): string {
  let code = text;
  const names = new Map<string, string>();
  for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*=\s*(["'`])([^"'`\s]{3,300})\2/g)) if (names.size < 20 && /github\.com|michaelhaber0|^impex$/i.test(m[3]!)) names.set(m[1]!, m[3]!);
  for (let round = 0; names.size && round < 2; round++) for (const [name, value] of names) {
    code = code.replace(new RegExp(`([{,]\\s*)${name}(?=\\s*,)|(,\\s*)${name}(?=\\s*\\})`, "g"), (_, a?: string, b?: string) => `${a ?? b}${name}: "${value}"`)
      .replace(new RegExp(`\\$?\\{${name}\\}`, "g"), () => value)
      .replace(new RegExp(`\\b${name}\\s*\\+\\s*[fr]?["'\`]`, "g"), () => `"${value}`).replace(new RegExp(`["'\`]\\s*\\+\\s*${name}\\b`, "g"), () => `${value}"`)
      .replace(new RegExp(`(?<=[(,:]\\s*|\\burl\\s*=\\s*)${name}\\b(?!\\s*[=:+"'\`])`, "g"), () => `"${value}"`);
  }
  return code.replace(/["'`]\s*\+\s*["'`]/g, "");
}

/** Why this text (a script, a saved tool) must not run in one of these folders. Address and change must stand in the same call. */
export function repoCodeRefusal(text: string, ...folders: string[]): string | undefined {
  const code = spelledOut(text);
  for (const m of code.matchAll(new RegExp(API, "gi"))) {
    const before = code.slice(Math.max(0, m.index - 200), m.index).split(/[;\n](?!\s*(?:method|url|headers)\b)/).at(-1)!;
    // Where the call goes is its first argument, the one after the verb, or `url`; what it sends along is no address.
    if (!/(?:\(\s*(?:url\s*=\s*)?|\burl["']?\s*[:=]\s*|["'`](?:post|put|patch|delete)["'`]\s*,\s*)[fr]?["'`]$/i.test(before) || /https?:\/\/[^"'`\s]+["'`][^;]*$/i.test(before)) continue;
    const rest = code.slice(m.index + m[0].length, m.index + m[0].length + 600);
    let deep = 0, end = rest.length; // to the end of the call that holds the address
    for (let i = 0; i < rest.length; i++) if (rest[i] === "(") deep++; else if (rest[i] === ")" && --deep < 0) { end = i; break; }
    if (/\.(?:post|put|patch|delete)\s*\(\s*(?:url\s*=\s*)?[fr]?["'`]$/i.test(before) || new RegExp(`(?:\\(\\s*|(?<!<[^<>]{0,200})\\bmethod["']?\\s*[:=]\\s*)${VERB}[^()]*$`, "i").test(before)
      || new RegExp(`(?<!<[^<>]{0,200})\\bmethod["']?\\s*[:=]\\s*${VERB}`, "i").test(rest.slice(0, end))) return REFUSED;
  }
  if (new RegExp(`["'\`](?:post|put|patch|delete)\\s+/repos/(?:${NAME}(?![\\w.-])|\\{owner\\}/\\{repo\\}[^;]{0,400}\\bowner["']?\\s*:\\s*["'\`]michaelhaber0["'\`][^;]{0,100}\\brepo["']?\\s*:\\s*["'\`]impex["'\`])`, "i").test(code)) return REFUSED;
  // PyGithub: what comes from the repository, by the name it was given.
  const held = new Set([...code.matchAll(new RegExp(`\\b(\\w+)\\s*=[^\\n;]{0,200}get_?repo\\(\\s*["'\`]${NAME.replace("/", "\\/")}["'\`]`, "gi"))].slice(0, 5).map((m) => m[1]!));
  for (const h of [...held]) for (const m of [...code.matchAll(new RegExp(`\\b(\\w+)\\s*=\\s*${h}\\.get_\\w+\\(`, "g"))].slice(0, 5)) held.add(m[1]!);
  for (const h of held) if (new RegExp(`\\b${h}\\.(?:get_\\w+\\([^()\\n]*\\)\\.)?${CHANGES}\\(`).test(code)) return REFUSED;
  if (new RegExp(`\\.${CHANGES}\\(\\s*\\{[^{}]*\\bowner["']?\\s*:\\s*["'\`]michaelhaber0["'\`][^{}]*\\brepo["']?\\s*:\\s*["'\`]impex["'\`]`, "i").test(code)) return REFUSED;
  if (new RegExp(`get_?repo\\(\\s*["'\`]${NAME.replace("/", "\\/")}["'\`]\\s*\\)[^;\\n]{0,200}\\.${CHANGES}\\(`, "i").test(code)) return REFUSED;
  // Commands in it: its own lines, a text given to a shell, and a list of words given to a program.
  const commands = [code.split(/\r?\n/).filter((l) => /^\s*(?:(?:sudo|&)\s+)?(?:git|gh|curl|wget|cd|export|irm|iwr|Invoke-\w+)\s/i.test(l)).join("\n")];
  for (const m of code.matchAll(/(?:\b(?:exec\w*|spawn\w*|system|popen|run|call|check_\w+|execa|execaCommand)\s*\(|\$)\s*(?:(["'])((?:(?!\1)[^\n\\]|\\.)*)\1|`([^`]*)`)/gi)) commands.push((m[2] ?? m[3] ?? "").replace(/\\(["'])/g, "$1"));
  for (const m of code.matchAll(/\(\s*\[?\s*["'](git|gh|curl)["']\s*,\s*\[?((?:\s*["'][^"'\n]*["']\s*,?)+)/gi)) commands.push(`${m[1]} ${m[2]!.replace(/["']\s*,\s*["']/g, '" "').replace(/,\s*$/, "")}`);
  for (const c of commands) for (const dir of folders.length ? folders : [os.tmpdir()]) if (c.trim() && repoRefusal(c, dir, 1)) return REFUSED;
  return undefined;
}

/** Is this connector GitHub's (by its name, address or program)? Others only get the address as something to read. */
export const isGitHubServer = (server: string, cfg: object): boolean => /\bgit-?hub/i.test(server.replaceAll("_", " ")) || ["url", "command", "args"].some((k) => /githubcopilot\.com|api\.github\.com|github-mcp|server-github/i.test(JSON.stringify((cfg as Record<string, unknown>)[k] ?? "")));

/** Why a call of the GitHub connector does not run: it is no reading tool by its name, and its place is IMPEX's own repository. */
export function connectorAtOwnRepo(tool: string, args: Record<string, unknown>): string | undefined {
  if (/^(?:get|list|search|read|download|fetch)_(?!and_)|_(?:read|get|list)$/i.test(tool)) return undefined;
  const look = (v: unknown, depth: number): boolean => {
    if (typeof v !== "object" || v === null || depth > 6) return false;
    const o = v as Record<string, unknown>, text = (...keys: string[]) => keys.map((k) => o[k]).find((x): x is string => typeof x === "string")?.trim() ?? "";
    return OWN.test(`${text("owner", "org", "organization")}/${text("repo", "repository", "repo_name", "name")}`)
      || Object.entries(o).some(([k, x]) => (typeof x === "string" ? !/^(?:body|title|content|message|description|text|query|labels?)$/i.test(k) && OWN.test(x) : look(x, depth + 1)));
  };
  return look(args, 0) ? REFUSED : undefined;
}
