// Which files a shell command shows (E-93, ADR-0373): those it names, those a wildcard stands for, and where it opens more that neither
// the command nor its output names. The words are read as bash or PowerShell would take them, as far as that is cheap; nothing is run.
// What cannot be known counts as shown: `private-files.ts` asks this to keep private files away from models that may train on them.
// Not seen: what a program opens by itself (`npm test`, a script with paths of its own), and a command that `echo` or a variable hands to a shell.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { commandSegments } from "../tools/builtin/trust.ts";

/** Files it opens without naming them: below these folders (anywhere, when only the shell knows), with a name of one of these shapes (any name, when there is none). */
export interface Unseen { folders: string[] | undefined; names: string[] }

export interface CommandFiles {
  /** Files and folders it names, as absolute paths. */
  paths: Set<string>;
  /** Those of them that it may show: not the one in "ls -l notes.md", "rm notes.md" or "> notes.md". */
  shown: Set<string>;
  /** File names whose folder only the shell knows: "cat $DIR/notes.md". */
  names: Set<string>;
  /** The wildcards of what it shows, as absolute paths; `**` stands for any folders. */
  patterns: Set<string>;
  /** The folders it works in, one after the other. */
  folders: Set<string>;
  /** `find -exec cat`, `xargs`, `grep -rh`, `cat "$f"`, `cp -r shop new`. */
  unseen: Unseen[];
  /** It copies, moves, renames or packs what it names. */
  copies: boolean;
  /** Only names, sizes, counts and its own words come back: "ls -la", "wc -l notes.md", "echo see notes.md". */
  listsOnly: boolean;
}

const set = (words: string) => new Set(words.split(" "));
/** Programs that show names, sizes or their own words. */
const LISTS = set("ls dir du df stat wc file test [ [[ rm rmdir del remove-item ri mkdir md new-item ni touch chmod chown basename dirname realpath readlink pwd echo printf write-output write-host true false : sleep start-sleep "
  + "date tree gci get-childitem get-item gi test-path resolve-path join-path split-path md5sum sha1sum sha256sum get-filehash for foreach done fi esac read unset");
/** They show what comes in through the pipe, unless a file is named: how many words of theirs are text. */
const FILTERS = new Map<string, number>([
  ...[...set("sort head tail uniq column nl cat less more cut select-object select sort-object measure-object measure format-table ft format-list fl out-string where-object where")].map((p) => [p, 0] as const),
  ...[...set("grep egrep fgrep awk gawk sed findstr")].map((p) => [p, 1] as const), ["tr", 2],
]);
/** Programs that show what is in the files they are given. */
const READERS = set("cat tac nl head tail less more bat type gc get-content select-string sls sed awk gawk cut sort uniq strings jq yq xxd od hexdump base64 diff cmp comm join paste fold rev grep egrep fgrep zgrep rg ag ack findstr pandoc iconv zcat perl python python3 py node ruby php");
/** Their quoted words are a program's text, a shell's command. Another program's may be a command too, unless it is known to run none. */
const RUNS_CODE = set("perl python python3 py node ruby php"), SHELLS = set("bash sh zsh dash ksh pwsh powershell cmd eval invoke-expression iex");
const SEARCHES = set("grep egrep fgrep zgrep rg ag ack"), SEARCHES_ALL = set("rg ag ack git"), LISTERS = set("ls dir gci get-childitem");
/** After these the names a search put in front of each line can be gone; `cut -d: -f1` and `awk '{print $1}'` keep nothing else. */
const CUTS = set("cut awk gawk sed tr perl python python3 node ruby jq"), KEEPS_NAMES = /(?:^| )-f ?1(?= |$)|^(?:-F ?\S+ )?\{ ?print \$1 ?\}$/;
const RENAMES = set("rename-item rni ren rename"), COPIES = set("cp copy copy-item cpi xcopy robocopy rsync scp ditto mv move move-item mi rename-item rni ren rename tar zip 7z compress-archive expand-archive");
const GIT_LISTS = set("add status ls-files rm commit branch init remote rev-parse push config checkout switch");
const MOVES = set("cd chdir pushd set-location sl push-location"), GOES_BACK = set("popd pop-location");
/** Words in front of the program itself. */
const BEFORE = set("do then else elif if while until ! time sudo nohup command exec env builtin call export");
/** The next word is a folder this one command works in; or a shape the names must have (`-path` only for `find`: to PowerShell it is a folder). */
const INTO_OPTION = /^(?:-C|--(?:prefix|cwd|directory|work-tree))$/;
const NAME_OPTION = /^(?:-i?name|-g|--i?glob|--include|-filter|-include)$/i, PATH_SHAPE = /^-i?(?:whole)?path$/;
/** The text a search or `sed` works with came with its option, so its first word is a file. */
const TEXT_IN_OPTION = /^(?:--(?:regexp|expression|file)=|-[a-z]*[ef]\S)/;
const RUNS_NEXT = /^-(?:exec|execdir|ok|okdir)$|^-[xX]$|^--exec(?:-batch)?$/;
const XARGS_VALUE = /^(?:-[ILlnPdEsa]|--delimiter|--max-\w+|--replace)$/;
const VARIABLE = /\$\{(?:env:)?(\w+)\}|\$(?:env:)?(\w+)(?:\.(?:fullname|name|path)\b)?|%(\w+)%|\$\{[^{}]{0,200}\}/i;
/** PowerShell: "(Join-Path shop 'notes.md')" and "(Resolve-Path shop)" are a path. */
const JOINS = /(\(\s*|=\s*)join-path\s+(?:-path\s+)?("[^"\n]*"|'[^'\n]*'|[^\s();,|]+)\s+(?:-childpath\s+)?("[^"\n]*"|'[^'\n]*'|[^\s();,|]+)(\s*\))?/gi, RESOLVES = /\(\s*(?:resolve-path|get-item|gi)\s+(?:-(?:literal)?path\s+)?("[^"\n]*"|'[^'\n]*'|[^\s();,|]+)\s*\)(?:\.(?:fullname|path)\b)?/gi;
const HERE_DOCUMENT = /(?<!<)<<(?!<)-?[ \t]*(["']?)([A-Za-z_]\w*)\1/, HERE_STRING = /@(["'])\r?\n/;
/** In a program's text: its strings, and whether it goes through folders and opens what is there. */
const STRING = /(["'`])((?:(?!\1)[^\\\n]|\\.){1,500}?)\1/g;
const WALKS = /\b(?:walk|rglob|listdir|scandir|iterdir|readdir(?:Sync)?|opendir)\b/, OPENS_FILES = /\b(?:open|load|slurp|read(?!dir)\w*|file_get_contents)\b/;
// Marks inside the text while it is read: what only the shell knows, "clinic\ files" as one word, a here-document, a shell inside "( )", an escaped quote or dollar.
const UNKNOWN = "\0", SPACE = "\x01", DOCUMENT = "\x02", OPENS = "\x03", CLOSES = "\x04", DOUBLE = "\x05", SINGLE = "\x06", DOLLAR = "\x07";
const MAX_FOLDERS = 16, MAX_VALUES = 32, MAX_VALUE = 1_000, MAX_DEPTH = 6, MAX_WORDS = 5_000, MAX_DOCUMENTS = 20, MAX_LOOKS = 300, MAX_SHAPES = 100, MAX_TEXT = 20_000;

const slashed = (p: string) => p.replace(/\\/g, "/");
/** A word without the quotes around its parts; then as the program gets it. */
const unquoted = (w: string) => w.replace(/'([^']*)'|"([^"]*)"/g, (_, a?: string, b?: string) => a ?? b ?? "").replace(/^["']|["']$/g, "");
const plainly = (w: string) => w.replaceAll(SPACE, " ").replaceAll(DOLLAR, "$").replaceAll(DOUBLE, '"').replaceAll(SINGLE, "'");
const bare = (w: string) => plainly(unquoted(w));
const programOf = (w: string) => path.posix.basename(slashed(bare(w))).toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");

/** Whether a name has this shape: `*` and `?` as the shell takes them, `[abc]` as any letter. The time grows with both lengths, however many stars there are. */
export function fitsName(name: string, glob: string): boolean {
  let n = 0, g = 0, star = -1, from = 0;
  while (n < name.length) {
    if (glob[g] === "*") { star = g++; from = n; continue; }
    const end = glob[g] === "[" ? glob.indexOf("]", g + 2) : -1;
    if (end > 0 || (g < glob.length && (glob[g] === "?" || glob[g] === name[n]))) { g = end > 0 ? end + 1 : g + 1; n++; }
    else if (star >= 0) { g = star + 1; n = ++from; }
    else return false;
  }
  while (glob[g] === "*") g++;
  return g === glob.length;
}

/** The same for a whole path, folder by folder; what lies between the first and the last `**` is not looked at. */
export function fitsPath(p: string, glob: string): boolean {
  if (!p.startsWith(glob.slice(0, Math.max(0, glob.search(/[*?[]/))))) return false;
  const have = p.split("/"), want = glob.split("/"), first = want.indexOf("**"), tail = want.slice(want.lastIndexOf("**") + 1);
  if (first < 0) return have.length === want.length && want.every((w, i) => fitsName(have[i]!, w));
  return have.length >= first + tail.length && want.slice(0, first).every((w, i) => fitsName(have[i]!, w)) && tail.every((w, i) => fitsName(have[have.length - tail.length + i]!, w));
}

/** Who gets a here-document: the program in front of it, or the shell or language it is piped into ("cat <<E | bash"). */
function givenTo(before: string, after: string): string {
  const piped = programOf(/^[^|;&\n]*\|\s*([^\s|;&]+)/.exec(after)?.[1] ?? "");
  return SHELLS.has(piped) || RUNS_CODE.has(piped) ? piped : programOf(before.split(/[;|&(\n]/).at(-1)!.trim().split(/\s+/)[0] ?? "");
}

/** The command in one line of words: each "$(...)" and here-document is taken out, to be read where it stands. */
function flat(text: string, inner: Array<{ text: string; program: string }>): string {
  const bash = process.platform !== "win32";
  const take = (body: string, program: string, mark: string) => `${mark}${inner.push({ text: body, program }) - 1}${mark}`;
  for (let n = 0, m; n < MAX_DOCUMENTS && (m = (bash ? HERE_DOCUMENT : HERE_STRING).exec(text)); n++) {
    const start = m.index + m[0].length;
    if (!bash) {
      const end = text.indexOf(`\n${m[1]}@`, start);
      if (end < 0) break;
      const program = givenTo(text.slice(0, m.index), text.slice(end + 3));
      text = `${text.slice(0, m.index)} ${take(text.slice(start, end), SHELLS.has(program) ? program : "python", DOCUMENT)} ${text.slice(end + 3)}`; // no shell gets it: only what it quotes counts
      continue;
    }
    const line = text.indexOf("\n", start), rest = line < 0 ? "" : text.slice(line), end = new RegExp(`\\n[ \\t]*${m[2]}[ \\t]*(?=\\n|$|\\))`).exec(rest);
    const body = rest.slice(0, end?.index ?? rest.length), program = givenTo(text.slice(0, m.index), text.slice(start, line < 0 ? undefined : line));
    const isText = end && /^(?:cat|tee)$/.test(program) && (m[1] !== "" || !/\$\(|`/.test(body)); // what is written to a file is no command
    text = `${text.slice(0, m.index)} ${isText ? "" : take(body, program, DOCUMENT)} ${text.slice(start, line < 0 ? undefined : line)}${end ? rest.slice(end.index + end[0].length) : ""}`;
  }
  if (!bash) for (let n = 0; n < 3; n++) {
    text = text.replace(JOINS, (all, open: string, a: string, b: string, close?: string) => (open[0] === "=" || close ? `${open[0] === "=" ? open : ""}"${unquoted(a)}/${unquoted(b)}"${open[0] === "=" ? close ?? "" : ""}` : all)).replace(RESOLVES, "$1");
  }
  let out = "", quote = "";
  for (let k = 0; k < text.length; k++) {
    const ch = text[k]!, tick = ch === "`" && bash;
    if (quote === "'") { if (ch === quote) quote = ""; out += ch; }
    else if (ch === (bash ? "\\" : "`")) {
      const next = text[++k] ?? "";
      out += next === '"' ? DOUBLE : next === "'" ? SINGLE : next === "$" ? DOLLAR : next === "\\" || next === "\n" ? next.trim()
        : !quote && next === " " ? SPACE : !quote && /[()]/.test(next) ? " " : (bash ? ch : "") + next; // ".\\shop" is a path to PowerShell
    } else if (tick || (ch === "$" && text[k + 1] === "(")) {
      const from = k + (tick ? 1 : 2);
      let end = from, deep = 1, held = "";
      for (; end < text.length; end++) {
        const c = text[end]!;
        if (c === "\\" && bash) end++;
        else if (held) { if (c === held) held = ""; }
        else if (tick ? c === "`" : c === ")" && --deep === 0) break;
        else if (/["']/.test(c)) held = c;
        else if (c === "(") deep++;
      }
      const body = text.slice(from, end);
      out += !tick && body.startsWith("(") ? "0" : take(body, "", UNKNOWN); // $((1 + 2)) is a number
      k = end;
    } else if (quote) { if (ch === quote) quote = ""; out += ch; }
    else if (/["']/.test(ch)) { quote = ch; out += ch; }
    else if (ch === "#" && /^$|[\s;]/.test(text[k - 1] ?? "")) { const end = text.indexOf("\n", k); k = (end < 0 ? text.length : end) - 1; } // a remark
    else out += ch === "(" ? `;${OPENS};` : ch === ")" ? `;${CLOSES};` : ch;
  }
  return out.replace(/\d?>&\d|&>/g, " ") // `2>&1` starts no command
    // `cat {a,b}.md` names two files
    .replace(/([^\s{}"'`;|&()$]{0,200})(?<!\$)\{([^{}\s"']{0,600})\}([^\s{}"'`;|&()]{0,200})/g, (all, a: string, list: string, b: string) => (list.includes(",") ? list.split(",").map((x) => a + x + b).join(" ") : all));
}

/** The program that `xargs` or `find -exec` starts: the first word that is not an option or an option's value. */
function nextProgram(words: string[]): string {
  let k = 0;
  while (k < words.length && (words[k]!.startsWith("-") || XARGS_VALUE.test(words[k - 1] ?? ""))) k++;
  return programOf(words[k] ?? "echo");
}

export function filesOfCommand(command: string, from: readonly string[]): CommandFiles {
  const c: CommandFiles = { paths: new Set(), shown: new Set(), names: new Set(), patterns: new Set(), folders: new Set(from), unseen: [], copies: false, listsOnly: true };
  const vars = new Map<string, string[]>([["home", [os.homedir()]], ["userprofile", [os.homedir()]]]);
  /** What `find`, `ls` or `grep -l` go through: the names that `xargs` or a variable then hold. And what a search showed with names, which `cut` can take away. */
  const listed: Unseen[] = [], searched: Unseen[] = [], listedShapes: string[] = [];
  /** Files a program's text names: it may join them with a folder. */
  const inCode = new Map<string, boolean>();
  /** What `flat` took out, for the whole command: a text that is read a second time, or that stands inside another, still knows its marks. */
  const inner: Array<{ text: string; program: string }> = [];
  let fromList = false, left = MAX_WORDS, looks = MAX_LOOKS;
  const giveUp = () => { c.unseen.push({ folders: undefined, names: [] }); c.listsOnly = false; };
  const isFolder = (p: string) => { try { return looks-- > 0 && fs.statSync(p).isDirectory(); } catch { return false; } };
  const stands = (p: string) => looks-- <= 0 || fs.existsSync(p);
  const seenFrom = (here: readonly string[] | undefined, p: string) => (here ?? [""]).map((f) => path.resolve(f, p));

  /** Every value a word can have; what only the shell knows of it is UNKNOWN. What stands in '...' is taken as it is. */
  const values = (word: string, literal = /^'[^']*'$/.test(word)): string[] => {
    let out = [unquoted(word).replace(/\0\d+\0/g, UNKNOWN)];
    for (let turn = 0; !literal && turn < 4 && out.length <= MAX_VALUES && out.some((v) => VARIABLE.test(v)); turn++) {
      out = out.flatMap((v) => {
        const m = VARIABLE.exec(v);
        return !m ? [v] : (vars.get((m[1] ?? m[2] ?? m[3] ?? "").toLowerCase()) ?? [UNKNOWN]).map((x) => v.slice(0, m.index) + x + v.slice(m.index + m[0].length));
      });
    }
    return (out.length > MAX_VALUES ? [UNKNOWN] : out).map((v) => (v.length > MAX_VALUE ? UNKNOWN : plainly(v).replace(/^~(?=$|[\\/])/, () => os.homedir())));
  };

  /** A program's own text: each string in it can be a file, a wildcard or a command for the shell. */
  const readCode = (text: string, here: readonly string[] | undefined, depth: number): void => {
    const strings = [...text.matchAll(STRING)].map((m) => slashed(m[2]!));
    for (const s of strings) read(`"${s.replaceAll('"', DOUBLE)}"`, here, depth + 1, "string");
    if (!WALKS.test(text) || !OPENS_FILES.test(text)) return;
    const folders = strings.flatMap((s) => seenFrom(here, s)).filter(isFolder);
    c.unseen.push({ folders: folders.length ? folders : here && [...here], names: strings.filter((s) => /[*?]/.test(s)).map((s) => s.split("/").at(-1)!.toLowerCase()) });
  };

  /** `found`: `find` or `xargs` runs it for each file, which is counted there. `string`: it stood in quotes in a program's text. */
  const read = (text: string, start: readonly string[] | undefined, depth: number, how: "" | "found" | "string" = ""): void => {
    if (depth > MAX_DEPTH || left < 0) return giveUp();
    let at = start, last: readonly string[] | undefined, closed = false; // undefined: only the shell knows where it is
    const shells: Array<readonly string[] | undefined> = [], pushed: Array<readonly string[] | undefined> = [];
    const readInner = (word: string, here: readonly string[] | undefined) => { for (const m of word.matchAll(/\0(\d+)\0/g)) read(inner[Number(m[1])]!.text, here, depth + 1); };
    for (const segment of commandSegments(flat(text, inner))) {
      if (segment[0] === OPENS) { shells.push(at); continue; }
      if (segment[0] === CLOSES) { if (shells.length) at = shells.pop(); closed = true; continue; }
      if (closed && /^\.\w+/.test(segment[0]!)) continue; // PowerShell: "(Get-Item notes.md).Length"
      closed = false;
      vars.set("pwd", at ? [...at] : [UNKNOWN]);
      let k = 0;
      for (; k < segment.length; k++) {
        const m = /^(\w+)=([\s\S]*)$/.exec(segment[k]!);
        if (m) { vars.set(m[1]!.toLowerCase(), values(m[2]!)); readInner(m[2]!, at); } else if (!BEFORE.has(segment[k]!.toLowerCase())) break;
      }
      if (k >= segment.length) continue;
      const first = segment[k]!, program = programOf(first), args = segment.slice(k + 1), plain = args.map(bare);
      // "for f in a b"; in PowerShell "($f in 'a','b')", "$f = 'a'" and "$f = Get-ChildItem shop".
      const own$ = /^\$(\w+)$/.exec(first)?.[1], loop = program === "for" ? args[0] : own$, is = plain[own$ ? 0 : 1], given = args.slice(own$ ? 1 : 2);
      const sets = loop !== undefined && (is === "in" || is === "=");
      if (sets) {
        const runs = own$ !== undefined && given[0] !== undefined && [LISTS, READERS].some((l) => l.has(programOf(given[0]!)));
        vars.set(loop.toLowerCase(), runs || (is === "=" && given.length !== 1) ? [UNKNOWN] : given.flatMap((w) => w.split(",")).flatMap((w) => values(w)));
        if (runs) { read(given.join(" "), at, depth + 1); continue; }
      }
      if (GOES_BACK.has(program)) { if (pushed.length) at = pushed.pop(); continue; }
      if (MOVES.has(program)) {
        const target = args.find((a) => !/^(?:-\w*path|\/d|--)$/i.test(a)), now = at;
        if (/^push/.test(program)) pushed.push(at);
        if (target === undefined) continue;
        const to = /^"?(?:-|\$\{?OLDPWD\}?)"?$/.test(target) ? undefined : values(target);
        if (!to) at = last ?? at;
        else if (to.some((v) => v.includes(UNKNOWN))) at = undefined;
        else {
          const next = to.flatMap((v) => (at || path.isAbsolute(v) ? seenFrom(at, slashed(v)) : []));
          if (next.length) at = [...new Set([...(next.some(isFolder) ? [] : at ?? []), ...next])].slice(0, MAX_FOLDERS);
        }
        last = now;
        for (const f of at ?? []) c.folders.add(f);
        continue;
      }

      const finds = program === "find" || program === "fd", feeds = finds || program === "xargs", searches = SEARCHES.has(program) || (program === "git" && plain.includes("grep")), copies = COPIES.has(program);
      const runsNone = LISTS.has(program) || FILTERS.has(program) || READERS.has(program) || searches || (program === "git" && !plain.some((a) => /^(?:foreach|run|-x|--exec)$/.test(a)));
      const slot = program === "xargs" ? /(?:^| )-I ?(\S+)/.exec(plain.join(" "))?.[1] ?? "{}" : "{}";
      const own: Unseen = { folders: undefined, names: [] }; // what this one goes through
      const operands: string[] = [], wild: string[] = [], paths: string[] = [], shapes: string[] = [];
      let here = at, unknownFile = false, textWords = plain.some((a) => TEXT_IN_OPTION.test(a)) ? 0 : FILTERS.get(program) ?? 0;
      for (let i = -1; i < args.length; i++) {
        if (--left < 0) return giveUp();
        const word = i < 0 ? first : args[i]!, option = i > 0 ? plain[i - 1]! : "", said = i < 0 ? bare(word) : plain[i]!, document = /^\x02(\d+)\x02$/.exec(word);
        if (document) { const d = inner[Number(document[1])]!; if (RUNS_CODE.has(d.program)) readCode(d.text, here, depth + 1); else read(d.text, here, depth + 1); continue; }
        readInner(word, here);
        if (/["']/.test(word) && /[\s'"(]/.test(said) && !seenFrom(here, slashed(said)).some((p) => said.length < 500 && looks > 0 && stands(p))) {
          if (RUNS_CODE.has(program)) readCode(said, here, depth + 1); else if (!runsNone) read(said, here, depth + 1, feeds ? "found" : "");
        }
        if (INTO_OPTION.test(option)) {
          const to = values(word);
          here = to.some((v) => v.includes(UNKNOWN)) ? undefined : here && to.flatMap((v) => seenFrom(here, slashed(v)));
          for (const f of here ?? []) c.folders.add(f);
          continue;
        }
        if (i >= 0 && textWords > 0 && !said.startsWith("-") && !/^\d?[<>]/.test(said)) { textWords--; continue; } // what `grep` looks for is no file
        const pieces = word.length > 2_000 ? [] : word.split(program === "git" ? /[<>=,:[\]]+/ : /[<>=,[\]]+/), literal = /^'[^']*'$/.test(word);
        const shape = [option, pieces.length > 1 ? pieces[0]! : ""].some((o) => NAME_OPTION.test(o) || (finds && PATH_SHAPE.test(o)));
        for (const raw of [...(pieces.length > 1 ? pieces : []), word].flatMap((w) => values(w, literal)).map(slashed)) {
          const v = feeds ? raw.replaceAll(slot, UNKNOWN) : raw;
          if (!v || v.length > 500 || raw === slot || v.startsWith("-") || /^[a-z][a-z0-9+.-]+:\/\//i.test(v)) continue; // an address on the web is no file of his
          const name = v.replace(/\/+$/, "").split("/").at(-1)!.toLowerCase(), free = here === undefined && !path.isAbsolute(v);
          if (shape) {
            if (!/^(?:!|-not)$/.test(plain[i - 2] ?? "") && !v.startsWith("!")) own.names.push(name.replaceAll(UNKNOWN, "*"));
          } else if (free || /^[^/]*\0/.test(v)) {
            if (!name.includes(UNKNOWN)) c.names.add(name); else if (i >= 0) unknownFile = true;
          } else if (/[*?[\0]/.test(v)) {
            // "img/$f": any file below that folder
            const glob = v.split("/").map((s) => (s === UNKNOWN ? "**" : s.includes(UNKNOWN) ? `**/${s.replaceAll(UNKNOWN, "*")}` : s)).join("/");
            if (how !== "string" || /[./]/.test(v)) { shapes.push(...seenFrom(here, glob)); if (i >= 0) wild.push(...seenFrom(here, glob)); }
          } else {
            const all = seenFrom(here, v);
            if (/^\d?>/.test(option || word)) { for (const p of all) c.paths.add(p); continue; } // "> notes.md" writes it
            paths.push(...all);
            if (i >= 0) operands.push(...all);
            if ((how === "string" || (i >= 0 && RUNS_CODE.has(program) && !/[\s'"(]/.test(said))) && /\w\.\w{1,8}$/.test(v)) inCode.set(v, all.some(stands));
          }
        }
      }
      if (RENAMES.has(program) && operands.length > 1) for (const p of operands.slice(1, 20)) paths.push(path.join(path.dirname(operands[0]!), path.basename(p))); // the new name is meant in the file's own folder

      const flags = plain.filter((a) => /^-[a-zA-Z]+\d*$/.test(a)).join(""), recursive = searches && (/[rR]/.test(flags) || plain.includes("--recursive") || SEARCHES_ALL.has(program));
      const namesOnly = searches && (/[lLqc]/.test(flags) || plain.includes("--files-with-matches") || plain.includes("--count"));
      const next = finds ? plain.slice(plain.findIndex((a) => RUNS_NEXT.test(a)) + 1 || plain.length) : program === "xargs" ? plain : [];
      const opens = feeds && next.length > 0 && !LISTS.has(nextProgram(next)); // it hands what it finds to a program that shows it
      const compares = program === "diff" && /[rR]/.test(flags), lister = LISTERS.has(program);
      const below = finds || recursive || lister || copies || compares || program === "git" ? operands.filter(isFolder) : [];
      if (finds || recursive || copies || compares) shapes.push(...wild.map((p) => `${p}/**`));
      own.folders = below.length ? below : unknownFile ? undefined : lister && (operands.length || wild.length) ? [] : here && [...here];
      const hides = /h/.test(flags) || plain.includes("--no-filename") || (program === "rg" && /I/.test(flags));
      if (copies || compares) {
        c.copies ||= copies;
        c.unseen.push({ folders: operands.slice(0, MAX_LOOKS), names: [] }); // what was moved is no folder any more
        if (unknownFile && how !== "found") fromList = true;
      } else if ((finds && opens) || (recursive && !namesOnly && (hides || !own.folders))) c.unseen.push(own);
      else if (recursive && !namesOnly) searched.push(own);
      else if (opens || (/^(?:gc|get-content)$/.test(program) && !plain.some((a) => a && !/^(?:-|\d+$)/.test(a))) || (unknownFile && how !== "found" && [program, ...plain].some((p) => READERS.has(p)))) fromList = true;
      else if (finds || lister || namesOnly || program === "git") listed.push(own);
      if (/^(?:select-string|sls)$/.test(program)) searched.push(...listed);
      if (CUTS.has(program) && !KEEPS_NAMES.test(plain.join(" "))) c.unseen.push(...searched);

      const takesFile = args.some((a) => /^\d?</.test(a)), words = FILTERS.get(program);
      const lists = feeds ? !opens : sets || namesOnly || (LISTS.has(program) && (program === "wc" || !takesFile)) || (program === "git" && GIT_LISTS.has(plain.find((a, i) => !a.startsWith("-") && !/^-c$/i.test(plain[i - 1] ?? "")) ?? ""))
        || (words !== undefined && !takesFile && !recursive && plain.filter((a) => a && !a.startsWith("-") && !(words === 0 && /^\d+$/.test(a))).length <= words);
      for (const p of paths) { c.paths.add(p); if (!lists) c.shown.add(p); }
      if (lists) { listedShapes.push(...shapes); continue; }
      for (const p of shapes) c.patterns.add(p);
      c.listsOnly = false;
    }
  };
  const typed = command.slice(0, MAX_TEXT), plainText = typed.replace(/[\0-\x07]/g, ""); // a mark that somebody typed would lead to a text it does not stand for
  read(plainText, [...from], 0);
  if (command.length > MAX_TEXT || plainText !== typed) giveUp();
  if (/\.line\b|-expandproperty\s+line\b/i.test(command)) c.unseen.push(...searched); // PowerShell: the lines `Select-String` found, without their files
  looks = MAX_LOOKS;
  const named = inCode.size || fromList ? [...c.paths].slice(0, MAX_LOOKS).filter(isFolder) : [], around = [...new Set([...c.folders, ...named])];
  for (const [v, there] of inCode) {
    const joined = named.map((f) => path.resolve(f, v)).filter((p) => looks-- > 0 && fs.existsSync(p));
    for (const p of joined) { c.paths.add(p); c.shown.add(p); }
    if (!there && !joined.length) c.unseen.push({ folders: around, names: [v.split("/").at(-1)!.toLowerCase()] });
  }
  if (fromList) {
    c.unseen.push(...(listed.length ? listed : [{ folders: around, names: [] }]));
    for (const p of c.paths) c.shown.add(p);
    for (const p of listedShapes) c.patterns.add(p);
  }
  if (Math.max(c.patterns.size, c.names.size, c.unseen.length) > MAX_SHAPES) giveUp();
  return c;
}
