// The files written since IMPEX started that a command or a program's text names (E-1646): the script that an earlier step of a
// task wrote, what that script loads, the list it goes through. The step that wrote such a file only wrote it, so nobody has judged
// yet what a program makes of it; trust.ts does so when one gets it. Files that were there before are the project's own.
// Nothing here reads or runs a file; it looks at names and dates only.
import fs from "node:fs";
import path from "node:path";

const isNew = (s: fs.Stats | undefined): boolean => s !== undefined && s.isFile() && s.mtimeMs >= performance.timeOrigin;
const statOf = (file: string): fs.Stats | undefined => { try { return fs.statSync(file, { throwIfNoEntry: false }); } catch { return undefined; } };

/** No text names more, and no folder is searched further. */
const MAX_NAMES = 2_000;
const MAX_ENTRIES = 3_000;
const LEFT_OUT = /^(?:node_modules|\.git|\.venv|venv|site-packages|__pycache__)$/;

/** The new files in a folder; `deep`: also in those below it, but not in installed packages. */
function newIn(dir: string, deep: boolean): string[] {
  const out: string[] = [], open = [dir];
  let left = MAX_ENTRIES;
  for (let d = open.pop(); d !== undefined && left > 0; d = open.pop()) {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { /* it is gone, or closed to IMPEX */ }
    for (const e of entries) {
      if (--left <= 0) break;
      const at = path.join(d, e.name);
      if (e.isDirectory()) { if (deep && !LEFT_OUT.test(e.name)) open.push(at); continue; }
      if (isNew(statOf(at))) out.push(at);
    }
  }
  return out;
}

const TEST_FILE = /(?:^|[\\/])(?:tests?|__tests__|spec)[\\/][^\\/]+\.\w+$|(?:^|[\\/])(?:test[\w-]*|[\w.-]*[._-](?:test|spec))\.\w+$|(?:^|[\\/])conftest\.py$/i;

const ENDINGS = [".js", ".mjs", ".cjs", ".ts", ".mts", ".tsx", ".jsx", ".json", ".py", "/index.js", "/index.ts", "/__init__.py", "/__main__.py"];
/** `./b.js` may be b.ts, `./b` b.js, and `pkg.b` pkg/b.py. */
function spellings(name: string): string[] {
  if (/\.[cm]?js$/.test(name)) return [name, name.replace(/js$/, "ts"), name.replace(/js$/, "tsx")];
  const bases = /^[\w.]+$/.test(name) && name.includes(".") ? [name, name.replaceAll(".", "/")] : [name];
  return [name, ...bases.flatMap((b) => ENDINGS.map((e) => b + e))];
}

/** What a text of JavaScript or Python loads from beside it. */
function loaded(code: string): string[] {
  const out = [...code.matchAll(/(?:\bfrom\s*|\b(?:require|import)\s*\(\s*|\bimport\s+)(["'`])(\.{1,2}\/[^"'`\n]*)\1/g)].map((m) => m[2]!);
  for (const m of code.matchAll(/^[ \t]*(?:from[ \t]+\.*([\w.]*)[ \t]+import[ \t]+\(?([\w, \t]+)|import[ \t]+([\w., \t]+))/gm)) {
    const names = (m[2] ?? m[3] ?? "").split(",").map((n) => n.trim().split(/\s/)[0]!).filter(Boolean);
    if (m[1]) out.push(m[1]);
    out.push(...names.map((n) => (m[1] ? `${m[1]}.${n}` : n)));
  }
  return out;
}

const WORD = /[^\s"'`;|&<>()=,{}\ue000-\ue07f]+/g;
const PATTERN = /[*?[]/;
/** A path or a name with an ending, which is all that counts in a program's text; `/**` begins a comment there and `a[0].b` is a value. */
const IN_CODE = /^[^*?[]*(?:[\\/]|\.[A-Za-z]\w{0,9}$)[^*?[]*$|\*[^\\/]*\.\w+$|\w[\\/]\*+$/;

/** The names that a text may mean a file by. `command`: each of its words, also a module. */
function namesIn(text: string, command: boolean): Set<string> {
  const names = new Set<string>(command ? [] : loaded(text).flatMap(spellings));
  for (const [w] of text.matchAll(WORD)) {
    if (names.size >= MAX_NAMES) break;
    if (/^[a-z][\w+.-]*:\/\//i.test(w) || !(command || IN_CODE.test(w))) continue;
    const name = w.replace(/^@(?=[\w./])/, "").replace(/::.*$|(?::\d+)+:?$|(?<=\w)[:.]+$/, "");
    for (const n of command ? spellings(name) : [name]) names.add(n);
  }
  return names;
}

/** Looks each file and folder up once: for the judgement of one command. */
export class NewFiles {
  readonly #files = new Map<string, fs.Stats | undefined>();
  readonly #folders = new Map<string, string[]>();
  readonly #were: readonly string[];

  /** `were`: files that count as new although they may be gone (E-1992). */
  constructor(were: readonly string[] = []) { this.#were = were; }

  #stat(file: string): fs.Stats | undefined {
    if (!this.#files.has(file)) this.#files.set(file, statOf(file));
    return this.#files.get(file);
  }

  #in(dir: string, deep: boolean): string[] {
    const key = `${deep ? "+" : "-"}${dir}`;
    let found = this.#folders.get(key);
    if (!found) this.#folders.set(key, (found = [...newIn(dir, deep), ...this.#were.filter((f) => (deep ? f.startsWith(path.join(dir, path.sep)) : path.dirname(f) === dir))]));
    return found;
  }

  /** What a test runner that is given no file finds by itself. */
  tests(dir: string): string[] {
    return this.#in(dir, true).filter((f) => TEST_FILE.test(f));
  }

  /** The new files that a text means when its names and patterns (`*.py`) are looked up in these folders. */
  named(text: string, dirs: Iterable<string>, command: boolean): string[] {
    const names = namesIn(text, command), out = new Set<string>();
    for (const d of new Set(dirs)) {
      for (const n of names) {
        if (PATTERN.test(n)) {
          const [, folder = "", rest = ""] = /^([^*?[]*[\\/])?(.*)$/.exec(n)!;
          const ending = /[^*?[\]]*$/.exec(rest)![0];
          for (const f of this.#in(path.resolve(d, folder), /\*\*|[\\/]/.test(rest))) if (f.endsWith(ending)) out.add(f);
          continue;
        }
        const file = path.resolve(d, n), s = this.#stat(file);
        if (isNew(s) || this.#were.includes(file)) out.add(file);
        else if (command && (s?.isDirectory() || (!s && this.#were.some((f) => f.startsWith(path.join(file, path.sep))))) && n !== "." && n !== "/") for (const f of this.tests(file)) out.add(f);
      }
    }
    return [...out];
  }
}
