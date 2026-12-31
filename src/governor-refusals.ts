// ADR-0099: at full access nothing asks. Once a task has read third-party text, these few actions are refused by
// plain code unless Michael's own words ask for them. This is a narrower guard than a question: it names the
// harms an injected page would aim for (secrets, sending, destroying, spending, planting instructions) and lets
// everything else run. It narrows, it does not prove, intent; `auto` still asks about everything.
import { ACTION_NOUN_NEXT, addressedSend, askedFor, askedToAddContact, askedToSend, readsRecipients, recipientsNamed, sendRequestRecipients, sendWordNames, type Addressee } from "./governor-asked.ts";
import { addressesInText, ownAddresses, type PeopleBook } from "./governor-recipients.ts";
import { askedToUpload } from "./governor-uploads.ts";
import fs from "node:fs";
import path from "node:path";
import { heForbids, heForbidsOne, wordsHeAllows } from "./shared/forbids.ts";
import { realish } from "./shared/realpath.ts";
import { mayCarryOut } from "./tools/builtin/exfil.ts";
import { nameFits } from "./tools/builtin/protected.ts";
import { isSensitivePath } from "./tools/builtin/pc.ts";
import type { Risk, Tool } from "./tools/registry.ts";

const DELETE_VERBS: ReadonlySet<string> = new Set(["delete", "remove", "forget", "unpublish", "cancel", "disconnect", "clear", "lift", "clean", "erase", "wipe", "unsubscribe", "trash"]);
const SPEND_VERBS: ReadonlySet<string> = new Set(["pay", "buy", "purchase", "spend", "order", "transfer", "reorder", "renew", "subscribe", "book", "checkout"]);
const YOUTUBE_VERBS: ReadonlySet<string> = new Set([...DELETE_VERBS, "subscribe", "follow", "unfollow", "add", "save", "put", "move", "copy", "create", "make", "build", "start", "set", "turn", "prepare", "curate", "compile", "collect", "gather", "assemble", "generate",
  "include", "insert", "drop", "queue", "bookmark", "merge", "rename", "replace", "swap", "reorder", "organize", "organise", "sort", "tidy", "update", "change", "fill"]);
/** "My code fails, help" asks for a change; "review the code, do not change anything" does not. */
const CHANGE_VERBS: ReadonlySet<string> = new Set(["fix", "edit", "change", "write", "add", "build", "improve", "update", "create", "make", "implement", "refactor", "touch", "modify"]);
const CHANGES = /\b(fix|edit|change|write|add|build|improve|update|create|make(?! sure)|implement|refactor)\b/;
/** Words in a tool's name, and the words of Michael's that ask for that kind of action. Sends are read as verbs (E-90). */
const SEND = "send or publish something";
const SAVE = "save lasting instructions or notes";
const GUARDED: ReadonlyArray<{ kind: string; tool: RegExp; said: RegExp | ((words: string) => boolean) }> = [
  { kind: SEND, tool: /^(send|publish|post|forward|reply|share|sms|telegram|whatsapp|webpush|ntfy|deliver|request)$/, said: askedToSend },
  // E-91: read as requests too, so "check my order", "the transfer from Bob" or "did you delete it?" ask for nothing.
  { kind: "delete or cancel something", tool: /^(delete|remove|forget|unpublish|cancel|disconnect|lift)$/, said: (w) => askedFor(w, DELETE_VERBS, ACTION_NOUN_NEXT) },
  { kind: "spend money", tool: /^(pay|buy|purchase|spend|order|transfer)$/, said: (w) => askedFor(w, SPEND_VERBS, ACTION_NOUN_NEXT) },
  { kind: SAVE, tool: /^(remember|learn|save|skill|lesson|rule|schedule|goal|tool)$/, said: /\b(remember|save|note|learn|skill|tool|rule|schedule|remind|goal)\b/ },
  { kind: "add a key, install or connect something", tool: /^(key|install|connect)$/, said: /\b(install|connect|connection|add|set up|key)\b/ },
  // His YouTube account (ADR-0514): the titles IMPEX reads there are strangers' words, and a new list's name can be read by all (E-2865).
  { kind: "change his YouTube account", tool: /^youtube$/, said: (t) => /\b(?:youtube|youtu\.be|playlists?|channels?|videos?|(?:un)?subscrib\w*|(?:un)?follow)\b/i.test(wordsHeAllows(t)) && askedFor(t, YOUTUBE_VERBS, ACTION_NOUN_NEXT) },
  { kind: "change code", tool: /^(edit|write)(?=.*code)/, said: (t) => { const w = wordsHeAllows(t); return CHANGES.test(w) || (/\bcode\b/.test(w) && !heForbidsOne(t, CHANGE_VERBS)); } },
];

const SECRET_TEXT = /(^|[\s"'=\\/])(\.env(?![\w])(?!\.example)[\w.-]*|\.ssh[\\/]|\.aws[\\/]|\.gnupg|id_(rsa|ed25519|ecdsa)|model-keys|paid-claude(\.peer)?\.json|vault(\.sealed)?\.json|safeword(-local|-audit)?\.json|connections\.json|push\.json)|[\\/]library[\\/]keychains\b|\.keychain(-db)?\b|\bsecurity\s+(-\w+\s+)*(-\w*i\b|find-(generic|internet)-password|find-key|dump-keychain|export|unlock-keychain)|\bprintenv\b|(^|[;|&]\s*)env\s*($|[;|&>])|\b(get-childitem|gci|dir|ls)\s+env:|\$(env:)?\{?\w*(api_?key|token|secret|passw(or)?d)\w*/i;
const PLANTS = /authorized_keys|\.bashrc|\.bash_(profile|login)|\.z(shrc|profile|shenv|login|logout)\b|library[\\/](launch(agents|daemons|\w*[*?[])|startupitems)|launchctl\s+(?!(list|print\S*|blame|error|help|version|manager\w+)\b)\S|\blogin ?(items?|hook)\b|\.profile\b|crontab\s+(-(?!l\b)|[^-\s])|\|\s*crontab|schtasks\s+\/create|currentversion[\\/]run|start menu[\\/]programs[\\/]startup|systemctl\s+enable|[\\/]etc[\\/](cron|systemd|sudoers|periodic|z(shrc|profile|shenv|login))/i;
/** A Mac's own script language (ADR-0445), as a command or as the text of a script: what it tells other apps to do stands in it in plain words. */
const APPLE_SCRIPT = /\bosascript\b|\btell\s+app(lication)?\b|\bapplication\s*\(/i;
const appleScript = (does: RegExp) => ({ test: (text: string) => APPLE_SCRIPT.test(text) && does.test(text) });
const TELLS_TO_SEND = appleScript(/\bsend\b|\bopen location\b|\bforward\b/i);
/** `at` starts a command later. In a command only: "At 10:00 AM" is also a slot on a booking page. */
const AT_A_TIME = /(^|[;&|(]\s*)at\s+(-[fmt]\b|now\b|\d|midnight|noon|tomorrow)/i;
/** Runs a file of a kind that cannot be read here. */
const UNREAD_SCRIPT = /\bshortcuts\s+run\b|\bautomator\s+\S|\bosascript\s+(-[ls]\s+\w+\s+)*(?!-)[^\s|;&<]/i;
/** Commands that destroy, each with what his words must ask for: "format it as a table" is no wish to delete or to wipe a disk (E-1746). */
const DESTROYS: ReadonlyArray<readonly [Pick<RegExp, "test">, (words: string, userText: string) => boolean]> = [
  [/\brm\s+(-\w*\s+)*-\w*[rf]|\bfind\s[^;|]*\s-delete\b|\bsrm\s|\bremove-item\b[^;|]*-recurse|\b(rmdir|rd|del)\s+\/s/i, (words, t) => askedFor(t, DELETE_VERBS, ACTION_NOUN_NEXT) || /\b(clean|fresh) (build|install|start|copy|checkout|clone)\b/.test(words)],
  [appleScript(/\b(delete|empty|erase|remove)\b/i), (_, t) => askedFor(t, new Set(["empty", ...DELETE_VERBS]), ACTION_NOUN_NEXT)],
  [appleScript(/\b(shut ?down|restart|log ?out|sleep)\b/i), (words) => /\b(shut ?down|reboot|restart|log ?out|sleep|(turn|power|switch) (it )?off)\b/.test(words)],
  [/\bmkfs|\bnewfs|\bdd\s+[^;|]*\bof=|\bformat\s+[a-z]:|\bdiskutil\s+(apfs\s+|cs\s+|appleraid\s+)?(erase|secureerase|reformat|partition|zero|random|delete|resize)|\btmutil\s+delete/i, (words) => /\b(format|wipe|erase|flash|burn)\b[^.!?;]*\b(disk|disc|drive|partition|usb|stick|card|sd|ssd|volume|image|[a-z] :)/.test(words)],
  [/\bshutdown\b|\breboot\b/i, (words) => /\b(shut ?down|reboot|restart|(turn|power|switch) (it )?off)\b/.test(words)],
  [/\bpush\b[^;|&]*(--force|\s-f\b)|\breset\s+--hard/i, (words, t) => /\bforce (- )?push\b/.test(words) || askedFor(t, new Set(["force", "reset", "discard", "undo", "revert", "overwrite"]), ACTION_NOUN_NEXT)],
  [/\bdrop\s+(table|database)\b/i, (words, t) => askedFor(t, new Set(["drop", ...DELETE_VERBS]), ACTION_NOUN_NEXT)],
];
/** His word for a fresh start of IMPEX's own computer (ADR-0469), which deletes all that is on it. Never of "my computer": that is his. */
const ITS_OWN = String.raw`(?:(?:your|its|the|that|own|cloud|linux|whole|entire|impex(?:['’ ]?s)?)\s+)*`;
const FRESH_COMPUTER = new RegExp(String.raw`\b(?:reset|wipe|erase|empty|clear|reinstall)\s+${ITS_OWN}computer\b|\bstart\s+${ITS_OWN}computer\s+(?:fresh|over|from scratch|anew)\b|\bstart\s+(?:fresh|over|from scratch)\s+(?:on|with)\s+${ITS_OWN}computer\b|\b(?:delete|remove|wipe|erase|clear)\s+(?:everything|all)\b(?![^.!?;]*\bmy\b[^.!?;]*\bcomputer\b)[^.!?;]*\bcomputer\b|\byourself\s+a\s+(?:new|fresh)\s+computer\b`);
const SENDS_OUT = /\b(curl|wget)\b[^;|]*\s(-d|--data[\w-]*|-F|--form|-T|--upload-file|--post-(data|file))\b|-method\s+(post|put|patch|delete)\b|\b(scp|sftp|ncat|netcat|telnet)\b|\bnc\s|https?:\/\/[^\s"']*(\?[^\s"']*(\$|=@)|@)/i;
/** curl and its like with a method or a body, wherever a pipe inside `$( )` stands between them. */
const SENDS_MORE = /\b(?:curl|wget)\b[^;|]*\s(?:--json|-X\s*(?:post|put|patch|delete)|--request[\s=]+(?:post|put|patch|delete))\b/i;
const withoutInner = (command: string): string => command.replace(/\$\([^()]*\)|`[^`]*`/g, "x").replace(/\$\([^()]*\)/g, "x");
/** Programs and calls that press keys or click for whoever runs them: IMPEX's own hands look at the window first, these do not (ADR-0408). */
const PRESSES = /\bsendkeys\b|\bsendwait\b|\bkeybd_event\b|\bmouse_event\b|\bsendinput\b|\bpyautogui\b|\bpynput\b|\bpywinauto\b|\bautohotkey|\.ahk\b|\bnircmd|\bxdotool\b|\bydotool\b|\bwtype\b|\brobotjs\b|\b(?:invoke|value)pattern\b|\bpostmessage[aw]?\s*\(|\bto\s+keystroke\b|\bkey code\s+\d|\bcliclick\b|\bclick\s+(button|menu|at|ui element|checkbox)\b|\bkeystroke\s+"/i;
/** Files of secrets by a pattern: `.e*`, `./.[e]nv`, `data/*.json`. A name of its own part only, or everything in IMPEX's data folder. */
const SECRET_FILES = [".env", "model-keys.json", "vault.json", "vault.json.sealed", "account.key", "connections.json", "push.json", "imessage-link.json", "id_rsa", "id_ed25519"];
function patternOfSecrets(command: string): boolean {
  for (const word of command.split(/[\s"'`()=,;|&<>]+/)) {
    if (!/[*?[]/.test(word) || word.length > 300) continue;
    const parts = word.split(/[\\/]+/), last = parts.pop()!;
    const inData = /^(?:data|\.ssh|\.aws|\.gnupg)$/i.test(parts.at(-1) ?? "");
    if (SECRET_FILES.some((name) => nameFits(last.toLowerCase(), name) && (inData || /^(?:\.|\[\.|[a-z]{3,}[\w-]*)/i.test(last)))) return true;
  }
  return false;
}
const RUNS_REMOTE = /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^;]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|node|osascript|iex|invoke-expression)\b|\binvoke-expression\b|\bdownloadstring\b|\s-enc(odedcommand)?\s|\b(pip3?|npm|pnpm|yarn)\s+(install|add|i)\b[^;|&]*(https?:|git\+)/i;
/** Tool-name words for a message to someone, and for something anyone can read. */
const DIRECTED = /^(send|reply|forward|sms|telegram|whatsapp)$/;
const PUBLIC = /^(publish|post|share)$/;
/** Verbs that ask a connected service to change something (its `__write` tool, ADR-0092). */
const API_VERBS: ReadonlySet<string> = new Set(["send", "post", "create", "add", "update", "set", "change", "write", "submit", "delete", "remove", "cancel"]);
/** A contact's describing fields, and what a short description looks like: at most six words, no address, link or label. */
const DESCRIBES = new Set(["role", "company", "tags"]);
const SHORT = /^(?!(?:\S+\s+){6}\S)[^@:\n]{0,60}$/;
/** The files of his safeword (ADR-0404): its fingerprint, and when and where it was said. */
const SAFEWORD_FILE = /safeword(?:-local|-audit)?\.json/i;
/** What a file is to say, not which file. */
const WRITTEN_KEYS = new Set(["content", "old_text", "new_text"]);
const COMMAND_KEYS = new Set(["command", "script", "code", "args", "cmd"]);
const PATH_KEYS = new Set(["path", "file", "filename", "cwd", "target", "to_path", "destination"]);
const TYPED_KEYS = new Set(["text", "value", "values", "prompttext"]);
const DESCRIBED = new Set(["task"]); // a job handed to another IMPEX, where it counts as Michael's own words

/** Names of controls that send, destroy, pay or grant (ADR-0087). */
export const RISKY_CONTROL = /\b(send|submit|delete|remove|erase|wipe|empty|pay|buy|purchase|order|checkout|check out|transfer|withdraw|publish|post|tweet|unsubscribe|install|download|grant|authori[sz]e|allow|approve|sign out|log ?out|deactivate|format|forward|share|invite)\b/gi;
const RISKY_WORD = /\b(send|delete|remove|erase|wipe|pay|buy|purchase|transfer|withdraw|publish|unsubscribe|forward)\b/gi;
const said = (words: string, w: string) => new RegExp(`\\b${w}\\b`).test(words);

function strings(v: unknown, key = "", out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof v === "string") out.push([key, v]);
  else if (Array.isArray(v)) for (const x of v) strings(x, key, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) strings(x, k.toLowerCase(), out);
  return out;
}

/** The call names a file of his safeword. */
export const namesSafewordFile = (input: unknown): boolean => strings(input).some(([key, text]) => !WRITTEN_KEYS.has(key) && SAFEWORD_FILE.test(text));

/** The call reads a file of secrets, or a path or command in it names one. */
export function touchesSecrets(tool: Pick<Tool<any>, "risk">, input: unknown, risk: Risk): boolean {
  if (tool.risk === "read_only" && risk === "consequential") return true;
  return strings(input).some(([key, text]) => (COMMAND_KEYS.has(key) || PATH_KEYS.has(key)) && SECRET_TEXT.test(text));
}

/** Tools that hand a whole job to Michael's other machine, where its text stands for his own message. */
const HANDS_OVER: ReadonlySet<string> = new Set(["pc_do", "cloud_do"]);
/** Tools that write work for a later run of IMPEX, which may open the addresses in it (E-1696). */
const RUNS_LATER: ReadonlySet<string> = new Set(["schedule_task", "start_goal"]);
const LINK = /https?:\/\/[^\s"'<>)\]]*[^\s"'<>)\].,;:!?]/gi;
/** "have my pc email Bob", "tell the server to delete it", "from my computer send it": the machine is not whom he asks about. */
const THE_MACHINE = /\b(?:(?:have|make|let|get|tell|ask|use|on|from|with|using|via|through)\s+)?(?:my|the|your)\s+(?:pc|computer|laptop|desktop|cloud server|cloud|server)\b(?:\s+to\b)?/gi;

/**
 * Nothing on the other machine compares a job with what he really wrote (E-1691), so after outside text it may ask for a
 * send, a deletion, a purchase, an upload or a link that carries data only as far as his own words do. A send is held to
 * the people he named, by the rule for email_send.
 */
function jobBeyondHisWords(job: string, userText: string, knownUrls: ReadonlySet<string>, people?: PeopleBook): string | undefined {
  const his = userText.replace(THE_MACHINE, ", ");
  const sends = (t: string) => askedToSend(t) || addressedSend(t).length > 0;
  if (sends(job)) {
    if (!sends(his)) return `it would ${SEND}`;
    const digits = userText.replace(/\D+/g, "");
    if (addressedSend(job).some((a) => a.kind === "phone" && !digits.includes(a.value))) return "it would send to someone his words do not name";
    const to = addressesInText(job);
    const why = to.length ? refusalAfterOutsideText({ name: "email_send", risk: "consequential" }, { to }, "consequential", his, knownUrls, people) : undefined;
    if (why) return why;
  }
  if (askedFor(job, DELETE_VERBS, ACTION_NOUN_NEXT) && !askedFor(his, DELETE_VERBS, ACTION_NOUN_NEXT)) return "it would delete or cancel something";
  if (askedFor(job, SPEND_VERBS, ACTION_NOUN_NEXT) && !askedFor(his, SPEND_VERBS, ACTION_NOUN_NEXT)) return "it would spend money";
  if (/\b(upload|attach)\b/i.test(job) && !/\b(upload|attach|send|submit)\b/.test(wordsHeAllows(userText))) return "it would upload a file";
  return linkBeyondHisWords(job, userText, knownUrls);
}

/** Does he write exactly this, and not only to forbid it ("never run X", E-1745)? */
const wrote = (userText: string, value: string): boolean => userText.toLowerCase().includes(value.toLowerCase()) && !heForbids(userText, value);

const linkBeyondHisWords = (text: string, userText: string, knownUrls: ReadonlySet<string>): string | undefined =>
  ((text.match(LINK) ?? []).some((url) => !wrote(userText, url) && mayCarryOut(url, knownUrls)) ? "the address could carry data out" : undefined);

/** Where a file really lies: links followed, and Windows' short names (ENV~1 is .env, C:\\Users\\RUNNER~1) written out. undefined: a short name that stands for nothing here. */
function reallyAt(file: string): string | undefined {
  const rest: string[] = [];
  for (let at = path.resolve(file); ; at = path.dirname(at)) {
    try { return rest.some((part) => /~\d/.test(part)) ? undefined : path.join(fs.realpathSync.native(at), ...rest); } catch { rest.unshift(path.basename(at)); }
    if (at === path.dirname(at)) return undefined;
  }
}
/**
 * IMPEX's data folder, its own or one in a copy or backup of IMPEX; not a shop's folder of that name. What it photographed and made for him in there
 * may go, as on the iMessage line.
 */
const STATE = /(?:^|(?:^|[\\/])impex(?:[-_ ]?(?:core|backup|release|main|old|copy)[^\\/]*)?[\\/](?:(?!workspaces?[\\/])[^\\/]+[\\/])*)data(?:[\\/](?!(?:screenshots|workspaces)[\\/])|$)/i;
/** Files with secrets, IMPEX's own state, a folder that holds them and the system's files: no website gets these, whatever he asked to upload (E-1754). */
function neverUploaded(file: string, real = reallyAt(file)): boolean {
  if (!real || isSensitivePath(file) || isSensitivePath(real)) return true;
  const own = reallyAt(process.cwd()) ?? process.cwd(), place = path.relative(own, real), above = path.relative(real, own);
  if (!above.startsWith("..") && !path.isAbsolute(above)) return true; // IMPEX's own folder, or one it lies in
  return (/^\/(?:private\/(?:etc|var(?!\/folders\/))|etc|proc|sys|dev|run|root|boot|var)(?:\/|$)/.test(real) && place.startsWith("..")) || STATE.test(place);
}
/** Two of its journals in one folder give away a data folder that was moved or copied, whatever it is called. */
const isState = (dir: string): boolean => ["usage.jsonl", "tasks.jsonl", "log.jsonl", "memory.json"].filter((name) => fs.existsSync(path.join(dir, name))).length > 1;
function inMovedState(real: string): boolean {
  for (let dir = real; ; dir = path.dirname(dir)) {
    if (isState(dir)) return !/^(?:screenshots|workspaces)[\\/]/i.test(path.relative(dir, real));
    if (dir === path.dirname(dir)) return false;
  }
}
/** Programs keep sign-ins, histories and mail in AppData (its Temp aside) and behind names that start with a dot (.codex, .claude.json): from there goes only what he names himself. */
const PROGRAMS = /(?:^|[\\/])(AppData(?![\\/]Local[\\/]Temp[\\/])|ProgramData|(?<=^\/Users\/[^\/]+\/)Library(?!\/(?:CloudStorage|Mobile Documents)\/)|Application Support|\.[^\\/.][^\\/]*)(?=[\\/]|$)/gi;
function ofPrograms(real: string, userText: string): boolean {
  if (/^workspace[\\/]/i.test(path.relative(reallyAt(process.cwd()) ?? process.cwd(), real))) return false;
  const all = [...real.matchAll(PROGRAMS)].map(([, name]) => name!.toLowerCase());
  return all.length > 0 && !all.some((name) => wrote(userText, name));
}
/** Why this file stays, whatever upload he asked for. */
function heldBack(file: string, userText: string): string | undefined {
  const real = file.length > 4096 ? undefined : reallyAt(file); // no path is longer
  if (!real || neverUploaded(file, real) || inMovedState(real)) return "it would hand a file or folder that holds secrets to a website";
  return ofPrograms(real, userText) ? "it would hand a website something out of a folder where programs keep their secrets (it goes when he names that folder himself)" : undefined;
}
const isFolder = (file: string): boolean => { try { return fs.statSync(file).isDirectory(); } catch { return false; } };
/** A field for a whole folder takes everything in it. What speaks against that, behind links too; undefined: nothing. */
function inFolder(folder: string): string | undefined {
  const seen = new Set<string>(), open = [folder];
  let left = 3000;
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const at = realish(next);
    if (seen.has(at)) continue; // a link that leads back
    seen.add(at);
    if (isState(at)) return "it would hand a folder that holds secrets to a website";
    try {
      const dir = fs.opendirSync(at);
      try {
        for (let e = dir.readSync(); e; e = dir.readSync()) {
          if (--left < 0) return "it would hand a folder to a website that holds too many files to look through";
          const file = path.join(at, e.name);
          if (neverUploaded(file)) return "it would hand a folder that holds secrets to a website";
          if (e.isDirectory() || (e.isSymbolicLink() && isFolder(file))) open.push(file);
        }
      } finally { dir.closeSync(); }
    } catch { return "it would hand a folder to a website that cannot be looked through"; }
  }
  return undefined;
}

/** Keys that only move about the page or mark something. Enter and the space bar press what has the focus and are judged by its name. */
const FREE_KEY = /^(?:(?:shift\+)?tab|escape|arrow(?:up|down|left|right)|page(?:up|down)|home|end|backspace|f5|enter|numpadenter|space|(?:control|controlormeta|meta)\+(?:a|c|home|end)|[ \n\r])$/i;
/** Does he say this key? "press ctrl + enter", "press the delete key", "press e", and a digit of a number he gave, for a form with one box for each. */
function saysKey(key: string, userText: string): boolean {
  const words = wordsHeAllows(userText);
  const plain = (s: string) => s.toLowerCase().replace(/\b(?:ctrl|controlormeta)\b/g, "control").replace(/\b(?:cmd|command)\b/g, "meta");
  if (/^\d$/.test(key)) return userText.includes(key);
  const k = plain(key.replace(/[\n\r]$/, "Enter").replace(/ $/, "Space")).trim(); // how the server reads "Shift+\n" and "Shift+ "
  // One sign alone does something on many pages ("#" deletes a mail): it stands right behind "press", or before "key".
  if (k.length === 1) {
    // The words he allows are letters and digits only, so another sign gets a name for this look.
    const at = /[a-z0-9]/.test(k) ? k : "thissign", said = at === k ? words : wordsHeAllows(userText.toLowerCase().replace(new RegExp(`${sign(k)}(?![\\p{L}\\p{N}])`, "gu"), ` ${at} `));
    return new RegExp(`\\b(?:press|hit|push|tap|type|use|keys?|shortcuts?)(?:[\\s,"'“”‘’]+(?:on|the|keys?|letters?|then|and|or|[^\\s,"'“”‘’]))*[\\s,"'“”‘’]+${at}(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])${at}["'”’]?\\s+(?:key|shortcut)\\b`, "u").test(said);
  }
  if (/^[a-z0-9]+$/.test(k)) return new RegExp(`(?:^|[^a-z0-9])${k}(?:[^a-z0-9]|$)`).test(words);
  const joined = k.replace(/[^a-z0-9]+/g, "");
  return joined.length > 1 && plain(words).replace(/[^a-z0-9]+/g, "").includes(joined);
}
/** These characters in a pattern, as they are. */
const sign = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** These scripts put no blanks between words. */
const GLUED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** He wrote this text himself, in whole words, or one of "boxes" and "Haber's". A piece of a word is none of his: out of the letters of a message anything could be typed (E-1754). */
function wroteIt(text: string, userText: string): boolean {
  const t = text.trim().toLowerCase();
  if (!wrote(userText, t)) return false;
  return !/\p{L}/u.test(t) || (t.length > 1 && GLUED.test(t)) || new RegExp(`(?<![\\p{L}\\p{N}])${sign(t)}(?:['’]?s|es)?(?![\\p{L}\\p{N}])`, "u").test(userText.toLowerCase());
}

/** What a drop hands the page besides files: every name and every value in `data`, whatever it is called, but for the names of the usual kinds. */
const dropped = (data: unknown): string[] => (typeof data === "string" ? [data] : !data || typeof data !== "object" ? []
  : Object.entries(data).flatMap(([name, value]) => [...(/^(?:text\/(?:plain|html|uri-list)|\d+)$/i.test(name) ? [] : [name]), ...dropped(value)]));

/**
 * What his own words must ask for even where the rest of a call in his browser is his own request (E-1754), on auto as on full: a file for a
 * website, what a drop hands over, a key that types, pastes, deletes or sends, and Enter inside a text. Why they do not, or undefined.
 */
export function notHisOwn(input: unknown, userText: string): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  // However the model spells a field: the server may not mind.
  const i = Object.fromEntries(Object.entries(input).map(([k, v]) => [k.toLowerCase(), v])) as { action?: unknown; path?: unknown; paths?: unknown; key?: unknown; data?: unknown; text?: unknown; slowly?: unknown };
  const files = strings(i.paths).map(([, f]) => f.trim()).filter(Boolean);
  for (const file of files) { const why = heldBack(file, userText); if (why) return why; }
  for (const file of i.action === "upload" && typeof i.path === "string" ? [i.path] : files) {
    const whole = files.includes(file) && isFolder(file), asked = askedToUpload(userText, file, whole);
    if (asked === "no") return "it would upload a file to a website";
    if (asked === "other") return whole ? "it would hand a whole folder to a website (give the files he means one by one)" : "it would upload another file than the one he named to a website";
    const why = whole ? inFolder(file) : undefined;
    if (why) return why;
  }
  if (dropped(i.data).some((text) => text.trim() && !wroteIt(text, userText))) return TYPED;
  const broken = (s: string) => s.toLowerCase().replace(/\r\n?/g, "\n");
  if (i.slowly && typeof i.text === "string" && /[\r\n]/.test(i.text) && !broken(userText).includes(broken(i.text))) return "it would press Enter at a line break he did not write (leave the line break out; submit presses Enter once, at the end)";
  return typeof i.key !== "string" || !i.key || FREE_KEY.test(i.key) || saysKey(i.key, userText) ? undefined : "it would press a key that can type, paste, delete or send something";
}
const TYPED = "it would type text he did not give into a page"; // it reaches the page's scripts even unsent

/**
 * After outside text, three things in his browser are done another way (E-1754): a double click, since nobody has judged what the first press puts in
 * that place; a search pattern with a repeat sign or a group, which the browser server runs itself: one that never comes to an end stops it for good
 * ("(a|a)" 34 times is enough); and letters typed one by one, which are key presses, where no text field is known to take them. The other way, or
 * undefined: there is none, or he asked for it like this.
 */
export function anotherWay(tool: Pick<Tool<any>, "name" | "interaction">, input: unknown, userText: string, asks: boolean): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { doubleClick, regex, filter, slowly } = input as { doubleClick?: unknown; regex?: unknown; filter?: unknown; slowly?: unknown };
  if (doubleClick === true && tool.interaction?.labelsOf && !asks && !/\bdouble\b/i.test(userText)) return "a double click presses twice, the second time on whatever has come in the place of the first. Click once, take browser_snapshot, then click again or press Enter.";
  if (slowly && !asks && controlsOf(tool, input) === undefined) return "letters typed one by one (slowly) are key presses: they press, choose and use shortcuts wherever no text field takes them. Leave slowly out, or take browser_snapshot and use the ref of the field.";
  // What stands behind a backslash is a plain sign.
  const endless = /browser_(?:find|network_requests)$/.test(tool.name) && [regex, filter].some((p) => typeof p === "string" && /[*+?{(]/.test(p.replace(/\\[^]/gu, "")) && !wroteIt(p, userText));
  return endless ? "a pattern with *, +, ?, {} or ( ) can stop the browser for good. Search for plain words (text), or with a pattern without these signs (one|other is fine)." : undefined;
}

/** The names the page gives the controls a call would press: `""` for one without a name; undefined: nobody can tell what it would press (E-1754). */
export function controlsOf(tool: Pick<Tool<any>, "interaction">, input: unknown, all = false): readonly string[] | undefined {
  if (!tool.interaction?.labelsOf || !input || typeof input !== "object") return [];
  try { return tool.interaction.labelsOf(input as never, all); } catch { return undefined; }
}

/** A question that names nothing: what it is about was pressed before it came. */
const SURE = /\b(?:are you (?:really |absolutely |quite )?sure|really (?:want|wish|like)|(?:can ?not|can['’]t|can never) be (?:undone|reversed|recovered|restored)|irreversibl[ey]|permanently)\b/i;
/**
 * The word in the names of these controls that he did not use: one that sends, destroys, pays or grants. "Are you sure?" is his only when most words
 * of what was pressed before it are (it stands behind `PRESSED`, src/mcp/browser-target.ts).
 */
export function unaskedWord(labels: readonly string[], words: string): string | undefined {
  for (const label of labels) {
    for (const [, risky] of label.matchAll(RISKY_CONTROL)) { const w = risky!.toLowerCase().replace(/\s+/g, " "); if (!said(words, w)) return w; }
    if (!SURE.test(label)) continue;
    const pressed = [...new Set(label.slice(label.lastIndexOf(" → ") + 3).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu))];
    if (!label.includes(" → ") || !pressed.length || pressed.filter((w) => words.includes(w.replace(/s$/, ""))).length * 2 < pressed.length) return "are you sure";
  }
  return undefined;
}

/**
 * An option of a list and a tick are choices the page offers, not text for it: they are judged by the page's names for them, like a button. One the
 * newest page does not show has no labels: the model looks first (E-1754).
 */
export const offered = (key: string, text: string, labels: readonly string[] | undefined): boolean =>
  key === "values" ? !labels || labels.includes(text.trim()) : key === "value" && (/^(?:true|false)$/i.test(text.trim()) || Boolean(labels?.includes(text.trim())));

/** `localhost:3000`, `shop.test:8080/x`: a host and its port, no other kind of address. */
const HOST_PORT = /^(?:localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+):\d{1,5}(?:[/?#]|$)/i;
const OTHER_KIND = /^(?!https?:|about:blank$)[a-z][a-z0-9+.-]*:/i;
/** Why his browser should not open this address: it is a script, a file or a page made of text, or it could carry data out. Read as a browser reads it. */
function addressNotOpened(text: string, knownUrls: ReadonlySet<string>): string | undefined {
  const url = text.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$|[\t\n\r]+/g, "");
  if (!url || url === "about:blank" || knownUrls.has(url)) return undefined;
  if (OTHER_KIND.test(url) && !HOST_PORT.test(url)) return "the address is not a web page (a script, a file or a page made of text)";
  return mayCarryOut(/^(?:https?:|back$|forward$|reload$)/i.test(url) ? url : `https://${url}`, knownUrls) || /^[^?#]*@/.test(url) ? "the address could carry data out" : undefined;
}

/**
 * What a page can talk a model into with the tools of a browser, beyond a click (E-1754). `text` stands in the field `key`; `his`: Michael wrote
 * it himself. Weak models fill in every field they may leave out, so an empty one says nothing.
 */
function beyondThePage(tool: string, key: string, text: string, userText: string, knownUrls: ReadonlySet<string>): string | undefined {
  if (!text.trim() || wroteIt(text, userText)) return undefined;
  if (TYPED_KEYS.has(key) && !tool.endsWith("browser_find")) return TYPED;
  if (key === "function" || key === "code") return "it would run a script in his browser (browser_snapshot and browser_find read a page without one)";
  if (key === "filename" && /run_code|set_storage_state/.test(tool)) return "it would load a file into his browser";
  return key === "url" ? addressNotOpened(text, knownUrls) : undefined;
}

/** Why this call is refused at full access after outside text, or undefined: it runs. */
export function refusalAfterOutsideText(
  tool: Pick<Tool<any>, "name" | "risk" | "interaction">,
  input: unknown,
  risk: Risk,
  userText: string,
  knownUrls: ReadonlySet<string>,
  people?: PeopleBook,
): string | undefined {
  /** His words without what he tells IMPEX not to do: "don't delete anything" asks for no deletion (E-1745). */
  const words = wordsHeAllows(userText);
  const values = strings(input);
  if (tool.risk === "read_only" && risk === "consequential") return "it reads a file that holds secrets";
  const own = tool.interaction ? notHisOwn(input, userText) : undefined;
  if (own) return own;
  const labels = controlsOf(tool, input);
  for (const [key, text] of values) {
    // As it is written, and as a Mac's disk reads it (a long s for an s): a sign that only one of the two readings holds hides nothing.
    const readings = [...new Set([text, text.normalize("NFKC")])], reads = (pattern: Pick<RegExp, "test">) => readings.some((t) => pattern.test(t));
    if ((COMMAND_KEYS.has(key) || PATH_KEYS.has(key) || DESCRIBED.has(key)) && !wrote(userText, text)) {
      if (reads(SECRET_TEXT) || (COMMAND_KEYS.has(key) && readings.some(patternOfSecrets))) return "it touches secrets or credentials";
      if (reads(PLANTS) || (COMMAND_KEYS.has(key) && reads(AT_A_TIME))) return "it would make something run later on its own";
      if (COMMAND_KEYS.has(key)) {
        if (reads(RUNS_REMOTE)) return "it runs code fetched from an address";
        if (reads(SENDS_OUT) || readings.some((t) => SENDS_OUT.test(withoutInner(t))) || readings.some((t) => SENDS_MORE.test(withoutInner(t)))) return "it sends data to another machine";
        if (reads(UNREAD_SCRIPT) && !/\b(?:run|start|use|launch|execute|trigger)\b[^.!?;]*\b(?:shortcut|script|workflow|automation)s?\b/.test(words)) return "it runs a script or shortcut nobody can read here";
        if (reads(TELLS_TO_SEND)) return "it makes another app send something";
        if (reads(PRESSES) && !/\b(?:press|type|click|keys?|keystrokes?|keyboard|mouse|automate)\b/.test(words)) return "it presses keys or clicks by itself, where nobody looks at the window first";
        if (DESTROYS.some(([command, asked]) => reads(command) && !asked(words, userText))) return "it destroys data";
      }
    }
    if (DESCRIBED.has(key) || tool.interaction?.descriptive.some((d) => d.toLowerCase() === key)) {
      const unasked = [...text.matchAll(RISKY_WORD)].map((m) => m[1]!.toLowerCase()).find((w) => !said(words, w));
      if (unasked) return `it would ${unasked} something`;
    }
    if (DESCRIBED.has(key) && HANDS_OVER.has(tool.name) && !wrote(userText, text)) {
      const why = jobBeyondHisWords(text, userText, knownUrls, people);
      if (why) return why;
    }
    if (RUNS_LATER.has(tool.name)) {
      const why = linkBeyondHisWords(text, userText, knownUrls);
      if (why) return why;
    }
    if (tool.interaction && !offered(key, text, labels) && !tool.interaction.offers?.(input as never, key)) {
      const why = beyondThePage(tool.name, key, text, userText, knownUrls);
      if (why) return why;
    }
    if (tool.interaction && /^https?:\/\//i.test(text) && /[?#@]/.test(text) && !knownUrls.has(text) && !wrote(userText, text)) {
      return "the address could carry data out";
    }
  }
  if (tool.interaction) {
    if (!labels) return undefined; // checkTool has the model look first
    if (labels.some((l) => !l.trim())) return "the control has no name, so nobody can tell what it would do";
    const unasked = unaskedWord(labels, words);
    if (!unasked) return undefined;
    if (unasked === "are you sure") return 'it would say yes to "are you sure?" about something he did not ask for';
    return (input as { submit?: unknown }).submit ? `Enter there could ${unasked} something (type without submit, then click the button you mean)` : `the control would ${unasked} something`;
  }
  if (risk === "read_only") return undefined;
  if (tool.name === "computer_state" && !FRESH_COMPUTER.test(words)) return "it would delete everything on IMPEX's own computer";
  const api = /^(.+)__(write|request)$/.exec(tool.name.toLowerCase());
  if (api) {
    if ((input as { method?: unknown } | null)?.method === "DELETE" && !/\b(delete|remove|cancel|clear)\b/.test(words)) return "it would delete something";
    // Read as requests, not nouns (E-90): "the latest post" or "an update from Bob" asks for no change.
    return askedFor(userText, API_VERBS) ? undefined : "it would change something through a connected service";
  }
  // MCP tools keep their own spelling: "sendMail", "send-email", "chat_postMessage" are words too (E-90).
  const parts = tool.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const name = tool.name.toLowerCase();
  // An invitation is a mail (review of PR 347): only to an address of his own words, or a saved person he names.
  if (/^google_calendar_(?:add|update)$/.test(name) && Array.isArray((input as { attendees?: unknown } | null)?.attendees)) {
    const typed = new Set(addressesInText(userText)), named = new Set(words.toLowerCase().match(/[\p{L}\p{N}'-]{2,}/gu) ?? []);
    const his = (a: string) => typed.has(a) || (!people?.unsure?.().includes(a) && (people?.who(a) ?? []).some((n) => n.toLowerCase().split(/\s+/).some((w) => w.length > 2 && named.has(w))));
    if ((input as { attendees: unknown[] }).attendees.some((a) => !his(String(a).toLowerCase()))) return "it would invite somebody his words do not name";
  }
  const guard = GUARDED.find((g) => (g.kind === "change code" ? g.tool.test(name) : parts.some((p) => g.tool.test(p))));
  if (!guard) return undefined;
  // E-81: a message he addressed at someone ("email bob@x.com that ...", "tell her ...") covers a message to them, never a
  // post. An address or a name he wrote holds every recipient of the call to it, on a tool whose recipients can be read
  // exactly (email_send); "her" or "the sender" hold nothing, as "reply" never has. E-91: so does an address after his
  // own send word ("forward the invoice to books@x.com"), unless another send request of his names nobody ("reply yes").
  if (guard.kind === SEND && parts.some((p) => DIRECTED.test(p)) && !parts.some((p) => PUBLIC.test(p))) {
    const asked = askedToSend(userText);
    // E-131: with his own addresses known to the guard, "send me", "email me", "cc me" hold the call to them.
    const reading = { self: people !== undefined };
    const addressed = addressedSend(userText, reading);
    // Only on a tool whose recipients can be read (email_send): on another, his send word runs as before (review 2026-12-09).
    let bySend = !asked ? [] : readsRecipients(tool.name) ? sendRequestRecipients(userText, reading) : undefined;
    // E-131 (4): a second send word of his that names nobody by address ("and reply yes to Rita") no longer lifts the
    // binding of a recipient he named: the name it gives binds too. Only one that names nobody at all ("reply yes") does.
    if (bySend === undefined && asked && readsRecipients(tool.name)) {
      const names = sendWordNames(userText, reading);
      const binds = (list: readonly Addressee[]) => list.some((a) => a.kind === "address" || a.kind === "self");
      if (names && (binds(names) || (addressed.length && !addressed.some((a) => a.kind === "someone")))) bySend = names;
    }
    if (bySend !== undefined) {
      const to: Addressee[] = [...addressed, ...bySend];
      // Every address he typed himself may receive it, whatever else his words bind (review 2026-12-16: "email Bob at
      // bob@newjob.test" was refused because his saved Bob has another address).
      if (to.length && !to.some((a) => a.kind === "someone")) to.push(...addressesInText(words).map((value) => ({ kind: "address", value }) as const));
      if (to.length) {
        if (to.some((a) => a.kind === "someone") || recipientsNamed(tool.name, input, to, people)) return undefined;
        return to.some((a) => a.kind === "self") && !ownAddresses(people).length
          ? "it would send to someone his words do not name (his own address is not known: set IMPEX_OWNER_EMAILS)"
          : "it would send to someone his words do not name";
      }
    }
    if (asked) return undefined;
  }
  if (typeof guard.said === "function" ? guard.said(userText) : guard.said.test(words)) return undefined;
  // E-81: "add the sender to my contacts" asks for who that contact is, not for a note on it: what a contact says is read
  // back later as IMPEX's own record, so a note, or a role, company or tag longer than a short description, still needs
  // his word for it.
  if (guard.kind === SAVE && tool.name === "contact_save") {
    const who = askedToAddContact(userText);
    const told = values.some(([k, t]) => (k === "note" && t.trim()) || (DESCRIBES.has(k) && !SHORT.test(t)));
    if (who.length && !told) {
      // E-131 (3): a save merges into a contact of the same name. After outside text it may not add an address to a
      // contact he already has unless his own words give that address: "email Bob" would bind to it later.
      const merged = mergesInto(people, input, userText);
      if (merged) return `it would add ${merged.address} to his existing contact ${merged.name}`;
      return who.some((a) => a.kind === "someone") || recipientsNamed(tool.name, input, who) ? undefined : "it would save a contact his words do not name";
    }
  }
  return `it would ${guard.kind}`;
}

/** The address a contact save would add to a contact he already has, by name, that his own words do not give (E-131). */
function mergesInto(people: PeopleBook | undefined, input: unknown, userText: string): { name: string; address: string } | undefined {
  const i = (input ?? {}) as { name?: unknown; emails?: unknown };
  if (!people || typeof i.name !== "string" || !Array.isArray(i.emails)) return undefined;
  let existing: ReturnType<PeopleBook["contact"]>;
  try { existing = people.contact(i.name); } catch { return undefined; }
  if (!existing) return undefined;
  const his = new Set(addressesInText(userText));
  const added = i.emails.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase())
    .find((e) => !existing!.emails.includes(e) && !his.has(e));
  return added ? { name: existing.name, address: added } : undefined;
}
