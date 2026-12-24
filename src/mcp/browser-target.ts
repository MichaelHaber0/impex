// Browser targets that work the first time (ADR-0087).
// The Playwright MCP server wants `target` to be a ref from its last snapshot ("e41", "f1e7") or a real selector.
// Models often write what they see instead: link 'Use another account'. The server then fails and the model
// retries with a ref, a wasted step. This maps such a description to the ref in the newest snapshot, locally.
// The same snapshot tells the governor what the page calls the thing a call would act on (E-1754).
import fs from "node:fs/promises";
import path from "node:path";

const REF = /^(f\d+)?e\d+$/;
// A string Playwright reads as a selector: leave those to the server.
const SELECTOR = /^(#|\.|\[|\/\/|\.\/|\(\/\/|css=|xpath=|text=|role=|id=|data-testid=|internal:|>>)|>>|^[a-z][a-z0-9-]*(\[|\.|#)/i;
const INTERACTIVE = new Set(["link", "button", "menuitem", "tab", "checkbox", "radio", "textbox", "combobox", "option", "searchbox", "switch", "menuitemcheckbox", "menuitemradio", "treeitem", "listitem", "cell", "row", "img", "heading"]);

interface Line { depth: number; role: string; name: string; marks: string; text: string; ref?: string; /** Shown without all that is in it. */ cut?: boolean }
interface Entry extends Line { ref: string }

// `- button "Pay now" [active] [ref=e3]: Pay $20`. A key with ": ", " #" or a brace in it stands in '…', and a ' in it is written twice.
// `[^]`, not `.`: an odd line break in a name must not make the end of the line be looked for again behind every quote.
const LINE = /^(\s*)(?:-\s+)?(?:'((?:[^']|'')*)'|(\/?[A-Za-z][\w-]*(?:\s+"(?:[^"\\]|\\[^])*")?(?:\s+\[[^\]]*\])*))(?::\s*([^]*))?$/;
const KEY = /^(\/?[A-Za-z][\w-]*)(?:\s+("(?:[^"\\]|\\[^])*"))?((?:\s+\[[^\]]*\])*)$/;
/** The server leaves out a name of more than 900 letters; what stands behind this many is text to read. */
const LINE_CHARS = 5000;
const PAGE_BYTES = 8_000_000;
const UNSEEN = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g; // "Dele\u00adte" shows as Delete
/** Between these two lines stands what a search or a look to some depth has shown: what else is in a box there, nobody has seen. */
const PARTLY = "### Shown in part", WHOLLY = "### Shown whole";

let last: { of: string; lines: Line[] } | undefined; // one page is asked about several times in a row
/** The page line by line. A ref is what the server wrote behind the name; the same characters inside a name or a text are the page's own words (E-1754). */
function lines(snapshot: string): readonly Line[] {
  if (last?.of === snapshot) return last.lines;
  const out: Line[] = [];
  let partly = false;
  for (const raw of snapshot.split(/\r?\n/)) {
    if (raw === PARTLY || raw === WHOLLY) partly = raw === PARTLY;
    const line = LINE.exec(raw.length > LINE_CHARS ? raw.slice(0, LINE_CHARS) : raw), key = line && KEY.exec(line[3] ?? line[2]!.replace(/''/g, "'"));
    if (!key) continue;
    const ref = /\[ref=((?:f\d+)?e\d+)\]/.exec(key[3]!)?.[1];
    const text = (line[4] ?? "").replace(UNSEEN, "");
    out.push({ depth: line[1]!.length, role: key[1]!.toLowerCase(), name: (key[2] ?? "").slice(1, -1).replace(/\\(.)/g, "$1").replace(UNSEEN, ""), marks: key[3]!, text, ...(ref ? { ref } : {}), ...(partly && !text ? { cut: true } : {}) });
  }
  last = { of: snapshot, lines: out };
  return out;
}
/** The things of the page that have a ref, each once: a part of the page may have been read again after the whole. */
function entries(snapshot: string): Entry[] {
  const seen = new Set<string>();
  return lines(snapshot).filter((l): l is Entry => l.ref !== undefined && !seen.has(l.ref) && Boolean(seen.add(l.ref)));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** What the model wrote, split into an optional role and the name: `link 'Use another account'`, `"Next"`, `text=Next`. */
function parse(target: string): { role?: string; name: string } | undefined {
  let t = target.trim();
  if (!t) return undefined;
  t = t.replace(/^text\s*=\s*/i, "");
  const quoted = /^([A-Za-z][\w-]*)?\s*(?:["'`])(.*)(?:["'`])\s*$/.exec(t);
  if (quoted) return { ...(quoted[1] ? { role: quoted[1].toLowerCase() } : {}), name: norm(quoted[2]!) };
  return { name: norm(t) };
}

/** The ref a description points at in `snapshot`, or undefined (a ref, a selector, nothing found): then the call goes through unchanged. */
export function resolveBrowserTarget(target: string, snapshot: string): string | undefined {
  const t = target.trim();
  const wrapped = /^\[?\s*ref\s*[=:]\s*((?:f\d+)?e\d+)\s*\]?$/i.exec(t)?.[1]; // "[ref=f3e60]", "ref=e41": a ref written the way the snapshot prints it
  if (wrapped) return wrapped;
  if (!t || !snapshot || REF.test(t) || SELECTOR.test(t)) return undefined;
  const want = parse(t);
  if (!want || !want.name) return undefined;
  const all = entries(snapshot);
  const roleOk = (e: Entry) => !want.role || e.role === want.role;
  const exact = all.filter((e) => roleOk(e) && norm(e.name) === want.name);
  const pool = exact.length ? exact : all.filter((e) => roleOk(e) && e.name && norm(e.name).includes(want.name));
  if (!pool.length) return undefined;
  if (pool.length === 1) return pool[0]!.ref;
  if (!exact.length) return undefined; // several partial matches: the model must say which
  const handy = pool.filter((e) => INTERACTIVE.has(e.role) && e.role !== "heading");
  return (handy[0] ?? pool[0])!.ref;
}

const CONTROL = new Set(["button", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "checkbox", "radio", "switch", "option", "treeitem"]);
/** What stands in one of these was typed there; it is not what it is called, and a click only puts the cursor there. */
const FIELD = new Set(["textbox", "searchbox", "combobox", "spinbutton", "slider"]);
/** Longer words are something to read (a mail in a list, a paragraph), not what a thing to press is called. */
const CAPTION = 60;
/** A name has a letter or a digit, or is one of the signs for closing, a menu, moving on, more and searching. A bin or a paper plane is no name. */
const SIGN = /^[\s×✕✖✗☰≡⋮⋯…‹›«»<>←→↑↓⌃⌄▲▼◀▶△▽▴▾◂▸+−–?!ⓘ🔍🔎-]+$/u;
const says = (name: string) => /[\p{L}\p{N}]/u.test(name) || SIGN.test(name.trim());
const pressable = (l: Line) => CONTROL.has(l.role) || l.marks.includes("[cursor=pointer]");

/** What is written in the thing in line `i`, until it is longer than `most`. Not what was typed in a field, and not an address (`/url`). */
function inside(page: readonly Line[], i: number, most: number): string {
  const own = page[i]!;
  let out = own.text;
  for (let j = i + 1; j < page.length && page[j]!.depth > own.depth && out.length <= most; j++) {
    const l = page[j]!;
    if (!l.role.startsWith("/")) out += ` ${l.name} ${FIELD.has(l.role) ? "" : l.text}`;
  }
  return out;
}
/** What the thing in line `i` is called: its name, and the words on it. Of a field only the name: the rest was typed there, or is what a list offers. */
function caption(page: readonly Line[], i: number): string[] {
  const { role, name } = page[i]!;
  if (FIELD.has(role)) return [name];
  return CONTROL.has(role) ? [name, inside(page, i, 200).slice(0, 200)] : [name, inside(page, i, CAPTION)].filter((s) => s.trim().length <= CAPTION);
}
/** The lines of the boxes around line `i`, the nearest first. */
function* around(page: readonly Line[], i: number): Generator<number> {
  for (let j = i - 1, depth = page[i]!.depth; j >= 0 && depth > 0; j--) if (page[j]!.depth < depth) { depth = page[j]!.depth; yield j; }
}

/**
 * What a click on line `i` would press, by the names the page gives it: the thing itself, what it is a part of, and in a box the controls in it, since
 * the click lands on whatever lies in its middle. `[""]`: nothing there has a name.
 */
function wordsOn(page: readonly Line[], i: number): string[] {
  const own = page[i]!, out = caption(page, i), links = own.role === "link" ? [i] : [];
  if (!CONTROL.has(own.role) && !FIELD.has(own.role)) for (let j = i + 1; j < page.length && page[j]!.depth > own.depth; j++) if (pressable(page[j]!)) out.push(...caption(page, j));
  for (const j of around(page, i)) {
    if (pressable(page[j]!)) out.push(...caption(page, j));
    if (page[j]!.role === "link") links.push(j);
  }
  const named = out.filter(says);
  if (named.length || FIELD.has(own.role) || (!pressable(own) && says(own.name + inside(page, i, 0)))) return named;
  // A picture that is a link: where it leads is all the page says about it. "#" and a script lead nowhere, they do something.
  const to = links.length ? page.slice(links[0]! + 1, links[0]! + 4).find((l) => l.role === "/url")?.text.replace(/^"([^]*)"$/, "$1") : undefined;
  return [to && !/^(?:#|(?!https?:)[a-z][a-z0-9+.-]*:)/i.test(to) ? to : ""];
}

/** A button in one of these belongs to an entry of it, or to that window or bar, not to a field that stands outside. */
const APART = new Set(["list", "table", "grid", "treegrid", "tree", "feed", "article", "dialog", "alertdialog", "search", "toolbar", "menu", "menubar"]);
/** The big parts of a page. A form lies in one of them, and never around one. */
const PARTS = new Set(["main", "banner", "navigation", "contentinfo", "complementary"]);
/** What Enter may not do unasked even with his own words in the field. To send or post them is no such thing: they are his. */
const HARMS = /\b(?:delete|remove|erase|wipe|empty|pay|buy|purchase|order|checkout|check out|transfer|withdraw|unsubscribe|install|grant|authori[sz]e|allow|approve|sign out|log ?out|deactivate)\b/i;
/**
 * The names of the buttons in the smallest box around line `i` that has any, at last the page: Enter in a field presses the form's own one, and
 * the page does not say which it is. `his`: what stands in the field are his own words. Then only a button that could do harm counts, none that
 * belongs to another field (the smallest box around it that has a field is not around this one), and none beyond what can be a form.
 */
function buttonsBeside(page: readonly Line[], i: number, his = false): string[] {
  const out: string[] = [];
  let parts = false;
  const look = (from: number, goesOn: (j: number) => boolean): number => {
    const open: Array<{ depth: number; before: number; field: boolean; apart: boolean }> = []; // what line j stands in
    const close = (depth: number) => {
      for (let box = open.at(-1); box && box.depth >= depth; box = open.at(-1)) {
        open.pop();
        if (his && (box.field || box.apart)) out.length = box.before;
        if (box.field && open.length) open.at(-1)!.field = true;
      }
    };
    let j = from;
    for (; j < page.length && goesOn(j); j++) {
      const { depth, role } = page[j]!;
      close(depth);
      parts ||= PARTS.has(role);
      open.push({ depth, before: out.length, field: FIELD.has(role), apart: APART.has(role) });
      if (role === "button") out.push(...caption(page, j));
    }
    close(-1);
    return j;
  };
  let first = i, next = i + 1; // the lines first … next - 1 were looked through
  for (const box of around(page, i)) {
    look(box + 1, (j) => j < first);
    next = look(next, (j) => page[j]!.depth > page[box]!.depth);
    first = box;
    if (his && (parts || PARTS.has(page[box]!.role) || /^(?:f\d+)?e1$/.test(page[box]!.ref ?? ""))) return []; // e1 is the body, always
    if (out.length) break;
  }
  if (!out.length && !his) {
    look(0, (j) => j < first);
    look(next, () => true);
  }
  return his ? out.filter((name) => HARMS.test(name)) : out;
}

/** Does the list in line `i` offer this choice, in the words the page shows? The server also takes the value behind them, which nobody sees. */
function offers(page: readonly Line[], i: number, choice: string): boolean {
  const plain = (s: string) => s.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
  for (let j = i + 1; j < page.length && page[j]!.depth > page[i]!.depth; j++) if (page[j]!.role === "option" && plain(page[j]!.name) === plain(choice)) return true;
  return false;
}

/** Does the call press Enter in the field it types in? Typed letter by letter, a line break is that key. */
const enters = (args: Record<string, unknown>) => Boolean(args.submit) || (Boolean(args.slowly) && /[\r\n]/.test(String(args.text ?? "")));
const PRESSES = /^(?:enter|numpadenter|space|[ \n\r])$/i; // Playwright reads a line break as Enter
/** What a call goes by besides its arguments: what has the focus (null: nobody has looked) and the field that holds what IMPEX typed. */
interface Seen { focus?: string | null | undefined; typed?: string | undefined; /** False: the call only puts something there, so only the thing's own name counts. */ presses?: boolean }
/**
 * The names the page gives what a call would act on (`target` or `ref`, resolved as `fixBrowserArgs` does), for the governor's sending/destroying
 * check (ADR-0087 amendment): a bare ref, or a vague description that resolves to "Delete account", is judged by that name, not only by what the
 * model wrote. Enter and Space act on what has the focus; a choice in a list goes by the words the page shows for it. `""` stands for a control
 * without a name; undefined: the newest page seen does not show it, so nobody can say what it is (E-1754).
 */
export function controlLabels(args: Record<string, unknown>, snapshot: string, seen: Seen = {}): string[] | undefined {
  const page = lines(snapshot), out: string[] = [];
  // A thing can stand in the text twice, once in a part that was read again: all that is said about it counts.
  const at = (is: (l: Line) => boolean) => page.flatMap((l, i) => (is(l) ? [i] : []));
  const named = (found: number[], words: (i: number) => string[]): boolean => {
    const all = found.flatMap(words), told = all.filter(says);
    out.push(...(told.length ? told : all.slice(0, 1)));
    return found.length > 0;
  };
  let targets = 0;
  for (const key of ["target", "ref", "startTarget", "endTarget"]) {
    const v = args[key];
    if (typeof v !== "string" || !v.trim()) continue;
    targets++;
    const ref = REF.test(v.trim()) ? v.trim() : resolveBrowserTarget(v, snapshot), found = at((l) => ref !== undefined && l.ref === ref);
    if (seen.presses !== false && found.length && found.every((i) => page[i]!.cut && !CONTROL.has(page[i]!.role) && !FIELD.has(page[i]!.role))) return undefined;
    if (!named(found, (i) => (seen.presses === false ? [page[i]!.name].filter(says) : wordsOn(page, i)))) return undefined;
    // Enter with an empty text, or behind what the page had put in the field, sends the page's words.
    if (enters(args)) for (const i of found) {
      const stands = page[i]!.text.trim() !== "", his = args.slowly && page[i]!.ref === seen.typed ? true : String(args.text ?? "").trim() !== "" && !(args.slowly && stands);
      if (his) out.push(...buttonsBeside(page, i, true));
      else named([i], () => buttonsBeside(page, i));
    }
    for (const choice of [args.values].flat()) if (typeof choice === "string" && choice.trim()) {
      if (!found.some((i) => offers(page, i, choice))) return undefined;
      out.push(choice.trim());
    }
  }
  // A form filled in one call can tick boxes and choose from lists too.
  for (const f of Array.isArray(args.fields) ? args.fields as Array<{ target?: unknown; value?: unknown } | null> : []) {
    const found = at((l) => l.ref !== undefined && l.ref === f?.target), choice = f?.value;
    named(found.filter((i) => !FIELD.has(page[i]!.role)), (i) => wordsOn(page, i));
    if (typeof choice === "string" && found.some((i) => offers(page, i, choice))) out.push(choice.trim());
  }
  if (!targets && typeof args.key === "string" && PRESSES.test(args.key)) {
    const focused = at((l) => (seen.focus === undefined ? l.marks.includes("[active]") : l.ref !== undefined && l.ref === seen.focus));
    const enter = !/^(?:space| )$/i.test(args.key);
    if (!named(focused, (i) => (!FIELD.has(page[i]!.role) ? wordsOn(page, i) : enter ? [page[i]!.name, ...buttonsBeside(page, i, page[i]!.ref === seen.typed)] : []))) return undefined;
  }
  return out;
}

/** What these answer with is the page's own text (its console, what a server sent it, what a script found), never its controls. */
const PAGE_TEXT = /console|network|evaluate|run_code|route|storage|cookie/;
/** These press something. The others put his words or his file into a place, or only look: there an unknown place is no harm. */
const PRESSING = /^browser_(?:click|drag|press_key|mouse_(?:click|down|drag)\w*)$/;
const urlOf = (answer: string) => /^- Page URL: (.*)$/m.exec(answer)?.[1];
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * What an open pop-up asks: `[]` when it only tells something. The server prints the page's own words as they are, so they can hold lines that look
 * like the server's: only the kind in the first line is its own, and all that follows counts as what the pop-up says.
 */
function popup(answer: string): string[] | undefined {
  const said = /^### Modal state\n([^]*)/m.exec(answer)?.[1];
  if (said === undefined || !/^- \["\w+" dialog/m.test(said)) return undefined;
  return /^- \["(?:alert|beforeunload)" dialog/.test(said) ? [] : [said];
}

/** The newest page a UI server has shown, with its refs: in the answer itself, or in the file the answer says it was saved to. */
export class BrowserSnapshotMemory {
  text = "";
  /** What has the focus since that page was read: a ref, null when nobody has looked, undefined while the page's own mark holds. */
  private focus: string | null | undefined;
  /** The field IMPEX wrote in last, and what. */
  private typed: { ref: string; text: string } | undefined;
  /** What the open pop-up asks; undefined: none is known. */
  private asked: string[] | undefined;

  /** What this call would press, by the names the page gives it (`controlLabels`); "yes" to a pop-up by what it asks. Undefined: nobody can tell. */
  controls(tool: string, args: Record<string, unknown>): string[] | undefined {
    if (tool === "browser_handle_dialog") return args.accept === false ? [] : this.asked;
    if (/^browser_mouse_(?:click|down|drag)/.test(tool)) return undefined; // a place on the screen (E-1942)
    // Typed letter by letter into a button, the blank between two words presses it.
    const presses = PRESSING.test(tool) || (tool === "browser_type" && lines(this.text).some((l) => l.ref !== undefined && l.ref === args.target && CONTROL.has(l.role)));
    return controlLabels(args, this.text, { focus: this.focus, typed: this.typed?.ref, presses }) ?? (presses || enters(args) || tool === "browser_select_option" ? undefined : []);
  }

  /**
   * Since 0.0.8x an action's answer only names the file its page was saved to: `- [Snapshot](.playwright-mcp/page-….yml)`. A page can put a file
   * of its own there as a download: with two such lines, one is not the server's, and then nobody has seen the page.
   */
  async load(answer: string, tool = "", args: Record<string, unknown> = {}, cwd = process.cwd()): Promise<void> {
    const files = PAGE_TEXT.test(tool) ? [] : [...answer.matchAll(/^### Snapshot\n- \[Snapshot\]\(([^)\n]+)\)$/gm)].map((m) => m[1]!);
    if (!files.length) return this.see(answer, tool, args);
    let page = "";
    try {
      const at = path.resolve(cwd, files[0]!);
      if (files.length === 1 && (await fs.stat(at)).size <= PAGE_BYTES) page = await fs.readFile(at, "utf8");
    } catch { /* not on this machine: its refs have no names until somebody looks */ }
    this.see(`${urlOf(answer) === undefined ? "" : `- Page URL: ${urlOf(answer)}\n`}${page}`, tool, args, popup(answer), true);
  }

  see(answer: string, tool = "", args: Record<string, unknown> = {}, asked = popup(answer), page = /\[ref=(?:f\d+)?e\d+\]/.test(answer)): void {
    if (PAGE_TEXT.test(tool)) {
      // A script may have gone to another page, where the same refs are other controls.
      if (/evaluate|run_code/.test(tool) && /^### (?:Page|Snapshot)$/m.test(answer)) this.show("");
      return;
    }
    this.asked = asked;
    this.acted(tool, args);
    const url = urlOf(answer), moved = url !== undefined && url !== urlOf(this.text);
    // A pop-up's words can look like the server's line that names the page, and another tab has the same refs for other controls: look again.
    if (asked || (/tabs$/.test(tool) && args.action !== "list" && !page)) return this.show("");
    const cut = /find$/.test(tool) || (/snapshot$/.test(tool) && Boolean(args.depth)), shown = cut ? `${PARTLY}\n${answer}\n${WHOLLY}` : answer;
    if (page && !moved && (cut || (/snapshot$/.test(tool) && Boolean(args.target)))) this.text = `${shown}\n${this.text}`.slice(0, PAGE_BYTES);
    else if (page || moved) this.show(shown);
  }

  /** Where the call put the focus, and what it typed. */
  private acted(tool: string, args: Record<string, unknown>): void {
    const ref = (target: unknown) => (typeof target === "string" && REF.test(target) ? target : null);
    const wrote = (target: unknown, text: unknown) => {
      this.focus = ref(target);
      this.typed = this.focus && typeof text === "string" && text.trim() ? { ref: this.focus, text } : undefined;
    };
    if (/press_key$/.test(tool)) {
      if (String(args.key ?? "").length > 1) this.focus = null; // Tab and the arrows move it
    } else if (/fill_form$/.test(tool)) {
      const last = Array.isArray(args.fields) ? args.fields.at(-1) as { target?: unknown; value?: unknown } | undefined : undefined;
      wrote(last?.target, last?.value);
    } else if (/type$/.test(tool)) wrote(args.target, args.slowly && this.fieldText(args.target) ? undefined : args.text);
    else if (/(?:click|select_option|drop)$/.test(tool)) this.focus = ref(args.target);
    else if (/drag|mouse_(?:click|down|up)/.test(tool)) this.focus = null;
  }

  private show(page: string): void {
    this.text = page;
    this.focus = undefined;
    // The same ref on another page is another field.
    if (this.typed && !letters(this.fieldText(this.typed.ref)).includes(letters(this.typed.text).slice(0, 40))) this.typed = undefined;
  }
  private fieldText(ref: unknown): string { return entries(this.text).find((e) => e.ref === ref)?.text ?? ""; }
}

/** Fix `target` / `ref` (the key an older server calls it) in a tool call's arguments. Returns the same object when nothing changes. */
export function fixBrowserArgs(args: Record<string, unknown>, snapshot: string): Record<string, unknown> {
  let out = args;
  for (const key of ["target", "ref", "startTarget", "endTarget"]) {
    const v = args[key];
    if (typeof v !== "string") continue;
    const ref = resolveBrowserTarget(v, snapshot);
    if (ref) out = { ...out, [key]: ref };
  }
  return out;
}
