// IMPEX's own code on GitHub (ADR-0409, E-2091): what is merged there runs on Michael's server by itself, so no tool of IMPEX writes to it, whatever
// key it was given and whoever asks. Reading it is free, and so is every other repository.
// Limit: this reads text, as own-door.ts does. A program that builds the address from pieces, and a click in a browser that is signed in to
// GitHub, are not seen; the wall is that no key with write rights to this repository is given to IMPEX.
import path from "node:path";
import { commandSegments, remotesAt } from "./trust.ts";

const OWN = /(?<![\w-])michaelhaber0\/impex(?:\.git)?(?![\w-]|\.\w)/i;
const REFUSED = "Refused: that would change IMPEX's own code on GitHub. What is merged there runs on Michael's server by itself, so IMPEX never writes there, whoever asks. This is not a question to him, and do not try another way. Reading it is free; say what should change in your answer.";

const ownRepoAt = (dir: string): boolean => remotesAt(dir).some((url) => OWN.test(url));
const bare = (w: string) => w.replace(/["'`]/g, "");
/** Subcommands of `gh` that only look. */
const LOOKS = /^(?:list|view|diff|checks|status|clone|download|watch|browse)$/;
const WRITES = /(?:-X|--request|--method|\bmethod\b["']?\s*[:=,])\s*=?\s*["']?(?:post|put|patch|delete)\b|\.(?:post|put|patch|delete)\s*\(|(?:^|\s)(?:-d|-F|-T|--data[\w-]*|--form|--json|--upload-file)(?=[\s=])/i;
const PUSHES = /\bgit\b[^\n|;&]{0,200}?\bpush\b|["'`]push["'`]/i;

/** Why this text (a script, a saved tool) must not run in one of these folders. */
export function repoCodeRefusal(code: string, ...folders: string[]): string | undefined {
  const named = OWN.test(code);
  if (named && WRITES.test(code)) return REFUSED;
  return PUSHES.test(code) && (named || folders.some(ownRepoAt)) ? REFUSED : undefined;
}

/** Why this command must not run in `cwd`. */
export function repoRefusal(command: string, cwd: string): string | undefined {
  if (!/\b(?:git|gh|push)\b|michaelhaber0/i.test(command)) return undefined;
  let dir = path.resolve(cwd);
  for (const raw of commandSegments(command.replace(/\{(owner|repo)\}/g, ":$1"))) { // the shell's braces would cut the word
    const words = raw.map(bare);
    if (/^(?:cd|chdir|pushd|set-location|sl|push-location)$/i.test(words[0] ?? "")) {
      const to = words.slice(1).find((a) => !a.startsWith("-"));
      if (to) dir = path.resolve(dir, to);
      continue;
    }
    for (const w of raw) if (/\s/.test(bare(w)) && /^(?:ba|z|da)?sh$|^(?:pwsh|powershell|cmd|eval)(?:\.exe)?$/i.test(path.basename(words[0]!))) { const inner = repoRefusal(bare(w), dir); if (inner) return inner; }
    const at = words.findIndex((w) => /^(?:git|gh)(?:\.exe)?$/i.test(w.split(/[\\/]/).at(-1)!));
    const text = words.join(" ");
    if (at < 0) {
      if (OWN.test(text) && WRITES.test(text) && /^(?:curl|wget|http|https|xh|iwr|irm|invoke-\w+)(?:\.exe)?$/i.test(path.basename(words[0] ?? ""))) return REFUSED;
      continue;
    }
    const args = words.slice(at + 1), said: string[] = [];
    let here = dir;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "-C") here = path.resolve(here, args[++i] ?? ".");
      else if (/^(?:-c|-R|--repo|--git-dir|--work-tree)$/.test(args[i]!)) i++;
      else if (!args[i]!.startsWith("-")) said.push(args[i]!);
    }
    if (/^git/i.test(words[at]!.split(/[\\/]/).at(-1)!)) {
      if (said[0] !== "push" && !(said[0] === "subtree" && said[1] === "push")) continue;
      // A place given in full is where it goes; a name (origin) is one of the folder's.
      const to = said.slice(1).find((a) => /:\/\/|^[\w.-]+@[\w.-]+:/.test(a));
      if (to ? OWN.test(to) : ownRepoAt(here)) return REFUSED;
      continue;
    }
    const other = args.find((a, i) => /^(?:-R|--repo)$/.test(args[i - 1] ?? "") || /^--repo=/.test(a));
    if (!(OWN.test(text) || (!other && ownRepoAt(here)))) continue;
    if (said[0] === "api" ? said.some((a) => OWN.test(a) || /:owner/.test(a)) ? WRITES.test(text) || /\s(?:-f|--field|--raw-field|--input)(?=[\s=])/.test(text) : false
      : !LOOKS.test(said[1] ?? "") && !/^(?:search|browse|status|auth|help|version)$/.test(said[0] ?? "help")) return REFUSED;
  }
  return undefined;
}

/** Why a call of a connector's tool does not run: it is no reading tool by its name, and its place is IMPEX's own repository. */
export function connectorAtOwnRepo(tool: string, args: Record<string, unknown>): string | undefined {
  if (/^(?:get|list|search|read|download)_|_(?:read|get|list)$/i.test(tool)) return undefined;
  const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
  const place = `${text("owner") || text("org") || text("organization")}/${text("repo") || text("repository") || text("name")}`;
  const whole = Object.values(args).some((v) => typeof v === "string" && v.length < 300 && !/\s/.test(v.trim()) && OWN.test(v));
  return OWN.test(place) || whole ? REFUSED : undefined;
}
