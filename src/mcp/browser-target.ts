// Browser targets that work the first time (ADR-0087).
// The Playwright MCP server wants `target` to be a ref from its last snapshot ("e41", "f1e7") or a real selector.
// Models often write what they see instead: link 'Use another account'. The server then fails and the model
// retries with a ref, a wasted step. This maps such a description to the ref in the newest snapshot, locally.
// The same snapshot tells the governor what the page calls the thing a call would act on (E-1754).
import fs from "node:fs/promises";
import path from "node:path";
import { RISKY_CONTROL } from "../governor-refusals.ts";
import { NotAttempted } from "../tools/outcome.ts";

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
const SIGN = /^[\s×✕✖✗☰≡⋮⋯…‹›«»<>←→↑↓↩^⌃⌄▲▼◀▶△▽▴▾◂▸+−–?!ⓘ🔍🔎-]+$/u;
const WORDS = /[\p{L}\p{N}]/u;
const says = (name: string) => WORDS.test(name) || SIGN.test(name.trim());
const BUTTONS = new Set(["button", "checkbox", "radio", "switch"]);
/** A longer text that can be clicked is read, not pressed (a mail in a list), unless it speaks of this. */
const DESTROYS = /\b(?:delete|remove|erase|wipe|deactivate)\b/i;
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
  if (!CONTROL.has(role)) return [name, inside(page, i, CAPTION)].filter((s) => s.trim().length <= CAPTION);
  const words = [name, inside(page, i, 200).slice(0, 200)];
  // The title of an article is read too: "The deal to buy the old station", as a link that leads there.
  return role === "link" && name.length > CAPTION && address(page, i) !== undefined && !words.some((s) => DESTROYS.test(s)) ? [] : words;
}
/** Where the link in line `i` leads. "#" and a script lead nowhere, they do something. */
function address(page: readonly Line[], i: number): string | undefined {
  const to = page[i]!.role === "link" ? page.slice(i + 1, i + 4).find((l) => l.role === "/url")?.text.replace(/^"([^]*)"$/, "$1") : undefined;
  return to && !/^(?:#|(?!https?:)[a-z][a-z0-9+.-]*:)/i.test(to) ? to : undefined;
}
/** Nobody knows what this one does: it has no words, and is no link that leads somewhere. */
const nameless = (page: readonly Line[], i: number): boolean => !caption(page, i).some(says) && address(page, i) === undefined;
/**
 * What a tick without a name belongs to: all words of the smallest box around it that has any, those before it and those behind it (a label that was
 * not made one, the row of a table). Undefined: that is too much to be what it is called.
 */
function beside(page: readonly Line[], i: number): string | undefined {
  for (const box of around(page, i)) {
    const words = `${page[box]!.name} ${inside(page, box, 300)}`;
    if (says(words)) return words.length > 300 ? undefined : words;
  }
  return undefined;
}
/** The lines of the boxes around line `i`, the nearest first. */
function* around(page: readonly Line[], i: number): Generator<number> {
  for (let j = i - 1, depth = page[i]!.depth; j >= 0 && depth > 0; j--) if (page[j]!.depth < depth) { depth = page[j]!.depth; yield j; }
}

/**
 * What a click on line `i` would press, by the names the page gives it: the thing itself, what it is a part of, and the controls in it, since the click
 * lands on whatever lies in its middle. `[""]`: it has no name. What stands around it has one, but a bin in the row of a mail does not open the mail.
 */
function wordsOn(page: readonly Line[], i: number): string[] {
  const own = page[i]!, holders = [...around(page, i)].filter((j) => pressable(page[j]!)), out = [i, ...holders].flatMap((j) => caption(page, j));
  if (FIELD.has(own.role)) return out.filter(says);
  for (let j = i + 1; j < page.length && page[j]!.depth > own.depth; j++) if (pressable(page[j]!)) out.push(...caption(page, j));
  const all = own.name + inside(page, i, LINE_CHARS);
  if (says(all)) return [...out, ...(pressable(own) && all.length > CAPTION && DESTROYS.test(all) ? [all] : [])].filter(says);
  // It shows no words. A picture and whatever lies in a button belong to what they lie on; of a link without words, where it leads is all the page says.
  const on = CONTROL.has(own.role) || !holders.length ? i : holders[0]!, to = address(page, on);
  if (to !== undefined) out.push(to);
  const label = TICKS.has(page[on]!.role) && nameless(page, on) ? beside(page, on) : undefined;
  if (label !== undefined) return [label];
  return nameless(page, on) || (on !== i && to === undefined && own.role !== "img" && !BUTTONS.has(page[on]!.role)) ? [""] : out.filter((s) => says(s) || s === to);
}
/** Can the server know more about what a click on line `i` presses than the page shows? A control whose name has no letters, or one without a name in it. */
function unsure(page: readonly Line[], i: number): boolean {
  const on = [i, ...around(page, i)].find((j) => CONTROL.has(page[j]!.role));
  if (on !== undefined && !WORDS.test(page[on]!.name) && address(page, on) === undefined) return true;
  for (let j = i + 1; j < page.length && page[j]!.depth > page[i]!.depth; j++) if (CONTROL.has(page[j]!.role) && nameless(page, j)) return true;
  return false;
}

/** A button in one of these belongs to an entry of it, or to that window or bar, not to a field that stands outside. */
const APART = new Set(["list", "table", "grid", "treegrid", "tree", "feed", "article", "dialog", "alertdialog", "search", "toolbar", "menu", "menubar"]);
/** The big parts of a page. A form lies in one of them, and never around one. */
const PARTS = new Set(["main", "banner", "navigation", "contentinfo", "complementary"]);
/** What Enter may not do unasked even with his own words in the field. To send or post them is no such thing: they are his. */
export const HARMS = /\b(?:delete|remove|erase|wipe|empty|pay|buy|purchase|order|checkout|check out|transfer|withdraw|unsubscribe|install|grant|authori[sz]e|allow|approve|sign out|log ?out|deactivate)\b/i;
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
/** In a list and among radio buttons these choose; elsewhere they only move about the page. */
const CHOOSES = /^(?:arrow(?:up|down|left|right)|home|end|page(?:up|down))$/i;
/** What the arrow keys can choose from line `i`. */
function choices(page: readonly Line[], i: number): string[] {
  const { role, depth } = page[i]!, out: string[] = [];
  if (role === "radio") return page.filter((l) => l.role === "radio").map((l) => l.name);
  if (role === "combobox" || role === "listbox") for (let j = i + 1; j < page.length && page[j]!.depth > depth; j++) if (page[j]!.role === "option") out.push(page[j]!.name);
  return out;
}
/** The marked entries of open lists of suggestions or commands: Enter in the field above runs the marked one. A <select> has its options under a combobox. */
const marked = (page: readonly Line[]): string[] => page.flatMap((l, i) => {
  if (l.role !== "option" || !l.marks.includes("[selected]")) return [];
  for (const j of around(page, i)) if (/^(?:combobox|listbox)$/.test(page[j]!.role)) return page[j]!.role === "listbox" ? [l.name] : [];
  return [];
});
/** Enter on one of these sends the form it stands in. */
const TICKS = new Set(["checkbox", "radio", "switch"]);
/** What a call goes by besides its arguments: what has the focus (null: nobody has looked) and the field that holds what IMPEX typed. */
interface Seen { focus?: string | null | undefined; typed?: string | undefined; /** False: the call only puts something there, so only the thing's own name counts. */ presses?: boolean; /** ... and what is written on it: "Drop to delete". */ drops?: boolean; /** Every letter of the text is a key press. */ keys?: boolean }
/** The words on the place in line `i`, without those of the buttons and fields in it: what is dropped there presses none of them. */
function written(page: readonly Line[], i: number): string {
  let out = page[i]!.text;
  for (let j = i + 1, apart = Infinity; j < page.length && page[j]!.depth > page[i]!.depth && out.length < 200; j++) {
    const { depth, role, name, text } = page[j]!;
    if (depth <= apart) apart = CONTROL.has(role) || FIELD.has(role) ? depth : Infinity;
    if (apart === Infinity && !role.startsWith("/")) out += ` ${name} ${text}`;
  }
  return out;
}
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
    if (!named(found, (i) => (seen.presses !== false ? wordsOn(page, i) : [page[i]!.name, seen.drops ? written(page, i) : ""].filter(says)))) return undefined;
    if (seen.keys) {
      if (!found.every((i) => FIELD.has(page[i]!.role))) return undefined; // "#" is a shortcut there, and the blank between two words presses
      out.push(...found.flatMap((i) => choices(page, i))); // in a closed list "d" chooses "Delete"
    }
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
  // A form filled in one call can tick boxes and choose from lists too. The server goes by the kind the call names, not by what stands there.
  for (const f of Array.isArray(args.fields) ? args.fields as Array<{ target?: unknown; type?: unknown; value?: unknown } | null> : []) {
    const found = at((l) => l.ref !== undefined && l.ref === f?.target), choice = f?.value;
    if (!found.length && !/^(?:textbox|slider)$/.test(String(f?.type))) return undefined;
    named(found.filter((i) => !FIELD.has(page[i]!.role)), (i) => wordsOn(page, i));
    if (typeof choice === "string" && found.some((i) => offers(page, i, choice))) out.push(choice.trim());
  }
  if (!targets && typeof args.key === "string") {
    const focused = at((l) => (seen.focus === undefined ? l.marks.includes("[active]") : l.ref !== undefined && l.ref === seen.focus));
    const enter = !/^(?:space| )$/i.test(args.key);
    const pressed = (i: number): string[] => {
      const { role, name, ref } = page[i]!;
      if (FIELD.has(role)) return enter ? [name, ...buttonsBeside(page, i, ref === seen.typed), ...marked(page)] : [];
      return enter && TICKS.has(role) ? [...wordsOn(page, i), ...buttonsBeside(page, i)] : wordsOn(page, i);
    };
    if (CHOOSES.test(args.key)) out.push(...focused.flatMap((i) => choices(page, i)));
    else if (PRESSES.test(args.key) && !named(focused, pressed)) return undefined;
  }
  return out;
}

/** What these answer with is the page's own text (its console, what a server sent it, what a script found), never its controls. */
const PAGE_TEXT = /console|network|evaluate|run_code|route|storage|cookie/;
/** These press something. The others put his words or his file into a place, or only look: there an unknown place is no harm. */
const PRESSING = /^browser_(?:click|drag|press_key|mouse_(?:click|down|drag)\w*)$/;
/**
 * Asked of the page itself, right before a press, where its text does not say enough: all names of a control. The server prints one of them, none of more
 * than 900 letters, and not what comes up beside the mouse.
 */
const NAME = `const name = (x) => [x.getAttribute("aria-label"), ...(x.getAttribute("aria-labelledby") ?? "").split(/\\s+/).map((id) => id && x.ownerDocument.getElementById(id)?.textContent), ...[...(x.labels ?? [])].map((l) => l.innerText),
  /^(?:button|submit|reset)$/.test(x.type) && x.value, x.alt, x.title, x.innerText ?? x.textContent, ...[...x.querySelectorAll("[alt],[title],[aria-label]")].flatMap((y) => [y.alt, y.title, y.getAttribute("aria-label")])].filter((s) => typeof s === "string" && s.trim()).join(" ").slice(0, ${LINE_CHARS});`;
/** What Enter in this field presses: the first button of its form that sends it, wherever that stands. One that sleeps too: typing can wake it. */
const SENDS = `(el) => { ${NAME}
  const f = el.form; if (!f) return null;
  const x = [...f.elements, ...document.querySelectorAll("input[type=image]")].filter((b) => b.form === f && ((b.localName === "button" && b.type === "submit") || (b.localName === "input" && /^(?:submit|image)$/.test(b.type))))
    .sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))[0];
  return x ? name(x) : null; }`;
/** What a key presses that the thing with the focus takes: that thing, whatever lies in its middle. */
const ITSELF = `(el) => { ${NAME} return name(el) || null; }`;
const CONTROLS = "a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=option],[role=treeitem]";
/**
 * What a click on this lands on, in the middle of what can be seen of it: "" for a control in it that has no name. An open web component gives only
 * itself, so its own root is asked what lies inside; the way back up is the one the page is laid out by.
 */
const LANDS = `(el) => { ${NAME}
  const controls = "${CONTROLS}";
  el.scrollIntoViewIfNeeded?.();
  const r = [...el.getClientRects()].find((q) => q.width * q.height > 1), middle = (from, to, most) => (Math.max(from, 0) + Math.min(to, most)) / 2;
  const x = r && middle(r.left, r.right, innerWidth), y = r && middle(r.top, r.bottom, innerHeight), way = [];
  let at = r && el.getRootNode().elementFromPoint(x, y);
  for (let root = at?.shadowRoot, next; root && (next = root.elementFromPoint(x, y))?.getRootNode() === root; root = at.shadowRoot) at = next;
  for (; at; at = at.assignedSlot ?? at.parentElement ?? at.getRootNode().host) way.push(at);
  const hit = way.slice(0, Math.max(0, way.indexOf(el))).find((z) => z.matches(controls));
  if (!hit) return name(el.closest(controls) ?? el) || null;
  if (/^(?:select|textarea)$/.test(hit.localName) || (hit.localName === "input" && !/^(?:button|submit|image|reset|checkbox|radio)$/.test(hit.type))) return null;
  return name(hit) || (/^(?!#|$|javascript:)/i.test(hit.getAttribute("href") ?? "") ? hit.getAttribute("href") : ""); }`;
/**
 * What lies at a place on the screen (a drawing, a map and a game have no refs): "" when nothing there is a control, else all names of the one that
 * would be pressed. A thing that is no control and has the hand as its pointer counts as one, but for a drawing and for what is as big as a map.
 * null: a control without a name, or a frame of another site, which cannot be read.
 */
const PLACE = `([x, y]) => { ${NAME}
  const controls = "${CONTROLS}", said = [];
  let root = document, at = root.elementFromPoint(x, y);
  for (let next; at; at = next, root = at.getRootNode()) {
    if (/^(?:iframe|frame|object|embed)$/.test(at.localName)) {
      let inside; try { inside = at.contentDocument; } catch { /* another site's */ }
      if (!inside) return JSON.stringify(null);
      const box = at.getBoundingClientRect(), sx = at.offsetWidth ? box.width / at.offsetWidth : 1, sy = at.offsetHeight ? box.height / at.offsetHeight : 1;
      const css = getComputedStyle(at);
      x = (x - box.left) / sx - at.clientLeft - parseFloat(css.paddingLeft); y = (y - box.top) / sy - at.clientTop - parseFloat(css.paddingTop);
      next = inside.elementFromPoint(x, y);
    } else next = at.shadowRoot?.elementsFromPoint(x, y).find((e) => e.getRootNode() === at.shadowRoot); // words in a slot give the component itself first
    if (!next || next === at) break;
  }
  const way = [];
  for (let z = at; z; z = z.assignedSlot ?? z.parentElement ?? z.getRootNode().host) way.push(z);
  const big = (z) => { const b = z.getBoundingClientRect(); return z.localName === "canvas" || (b.width >= 200 && b.height >= 80); };
  const hand = (z) => getComputedStyle(z).cursor === "pointer" || z.hasAttribute("onclick") || z.tabIndex >= 0;
  const hit = way.find((z) => z.matches(controls)), own = way.find((z) => !/^(?:body|html)$/.test(z.localName) && hand(z)), words = at ? name(at) : "";
  // The hand is inherited: what stands on the things around it counts too, but not all the words in them (a row holds other buttons).
  const takes = (z) => hand(z) || z.matches(controls), signs = way.filter((z) => !/^(?:body|html)$/.test(z.localName) && takes(z)).flatMap((z) => [z.getAttribute("aria-label"), z.getAttribute("title"),
    ...(z.getAttribute("aria-describedby") ?? "").split(/\\s+/).map((id) => id && z.ownerDocument.getElementById(id)?.textContent), [...z.children].find((c) => c.localName === "title")?.textContent]);
  said.push(...signs.filter(Boolean));
  const far = way.find((z) => z.localName === "label")?.control;
  if (far) { const its = name(far); if (its) said.push(its); }
  // A small picture, or a component that shows nothing of itself, without a word: it may listen without a hand.
  if (at && !hit && !own && !words && !big(at) && (/^(?:img|svg)$/.test(at.localName) || at.ownerSVGElement || (at.localName.includes("-") && !at.shadowRoot))) return JSON.stringify(null);
  // All that may take the press: the control, the thing with the hand, and the few words that stand right there.
  for (const z of new Set([hit, own])) if (z) {
    const its = name(z);
    if (its) said.push(its); else if (z === hit || !big(z)) return JSON.stringify(null);
  }
  if (words.length <= 200) said.push(words);
  return JSON.stringify(said.join(" ").trim()); }`;
/** The places a call by position touches, or undefined: it goes by the mouse as it stands, and nobody knows where that is. */
function placesOf(tool: string, a: Record<string, unknown>): number[][] | undefined {
  const all = tool === "browser_mouse_click_xy" ? [[a.x, a.y]] : tool === "browser_mouse_drag_xy" ? [[a.startX, a.startY], [a.endX, a.endY]] : [];
  return all.length && all.flat().every((n) => typeof n === "number" && Number.isFinite(n)) ? all as number[][] : undefined;
}
type Call = (tool: string, args: Record<string, unknown>) => Promise<{ text?: string | undefined; isError?: boolean | undefined }>;
/** The words of a control that send, destroy, pay or grant, and "" for one without a name. */
export const risks = (labels: readonly string[]) => new Set(labels.flatMap((l) => (l.trim() ? [...l.matchAll(RISKY_CONTROL)].map((m) => m[1]!.toLowerCase()) : [""])));
export const quoted = (name: string) => JSON.stringify(name.replace(/\s+/g, " ").trim().slice(0, 80));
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

/** Behind this stands what was pressed before a pop-up came, in the label of the pop-up (src/governor-refusals.ts, `unaskedWord`). */
export const PRESSED = " → ";

/** The newest page a UI server has shown, with its refs: in the answer itself, or in the file the answer says it was saved to. */
export class BrowserSnapshotMemory {
  text = "";
  /** What has the focus since that page was read: a ref, null when nobody has looked, undefined while the page's own mark holds. */
  private focus: string | null | undefined;
  /** The field IMPEX wrote in last, and what. */
  private typed: { ref: string; text: string } | undefined;
  /** What the open pop-up asks; undefined: none is known. */
  private asked: string[] | undefined;
  /** The names of what was pressed last: "Are you sure?" is about that. */
  private pressed: readonly string[] = [];
  /** All names of a thing whose names the server did not print, once the page was asked for them: from then on they count. */
  private readonly called = new Map<string, string>();
  /** What the server told in answer to IMPEX's own looks, and tells only once: a download that has arrived. */
  private told = "";

  /** What this call would press, by the names the page gives it (`controlLabels`); "yes" to a pop-up by what it asks. Undefined: nobody can tell. */
  controls(tool: string, args: Record<string, unknown>): string[] | undefined {
    if (tool === "browser_handle_dialog") return args.accept === false ? [] : this.asked?.map((text) => `${text}${PRESSED}${this.pressed.join(" ")}`);
    // A place on the screen has no name in the page's text. The page is asked for it right before the click (`today`), and only what holds no button of
    // weight is pressed that way; the mouse alone, wherever it stands, is not (E-1942).
    if (/^browser_mouse_(?:click|down|drag)/.test(tool)) return this.text && !this.asked && placesOf(tool, args) ? [] : undefined;
    const presses = PRESSING.test(tool), keys = tool === "browser_type" && Boolean(args.slowly);
    const labels = controlLabels(args, this.text, { focus: this.focus, typed: this.typed?.ref, presses, drops: tool === "browser_drop", keys });
    if (!labels) return presses || keys || enters(args) || /select_option|fill_form/.test(tool) ? undefined : [];
    const on = presses ? this.called.get(String(args.target ?? this.focus ?? this.active())) : undefined;
    return on ? [...labels, on] : labels;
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
    if (PRESSING.test(tool) || enters(args)) this.pressed = this.controls(tool, args) ?? [];
    this.asked = asked;
    this.acted(tool, args);
    const url = urlOf(answer), moved = url !== undefined && url !== urlOf(this.text);
    if (moved) this.called.clear();
    // A pop-up's words can look like the server's line that names the page, and another tab has the same refs for other controls: look again.
    if (asked || (/tabs$/.test(tool) && args.action !== "list" && !page)) return this.show("");
    const cut = /find$/.test(tool) || (/snapshot$/.test(tool) && Boolean(args.depth)), shown = cut ? `${PARTLY}\n${answer}\n${WHOLLY}` : answer;
    if (page && !moved && (cut || (/snapshot$/.test(tool) && Boolean(args.target)))) this.text = `${shown}\n${this.text}`.slice(0, PAGE_BYTES);
    else if (page || moved) this.show(shown);
  }

  /** Can this call press something, or choose or tick it? Text for a field and a key that types cannot. */
  private acts(tool: string, args: Record<string, unknown>): boolean {
    if (tool === "browser_press_key") return PRESSES.test(String(args.key)) || CHOOSES.test(String(args.key));
    if (tool === "browser_type") return enters(args) || lines(this.text).some((l) => l.ref !== undefined && l.ref === args.target && CONTROL.has(l.role));
    if (tool === "browser_fill_form") return Array.isArray(args.fields) && args.fields.some((f: { type?: unknown } | null) => !/^(?:textbox|slider)$/.test(String(f?.type)));
    return /^browser_(?:click|drag|select_option|drop)$/.test(tool);
  }

  /**
   * Right before a call that acts: what it would press may be called something else by now. His own word in the message field turns "Record" into
   * "Send", a page changes by itself, another tab has come to the front (E-1943). First the thing alone: the server gives a renamed one a new number
   * and forgets the old one, and only this answer says which. Then the whole page: after a look at one thing the server knows no other. Gives the
   * arguments with today's number, or throws. `outside`: the task has read outside text; without it a place on the screen is his to choose.
   */
  async today(tool: string, args: Record<string, unknown>, call: Call, outside = true): Promise<Record<string, unknown>> {
    const judged = this.controls(tool, args);
    const places = outside ? placesOf(tool, args) : undefined;
    if (!this.text || !judged || !(places || this.acts(tool, args))) return args;
    const ask = async (what: string, input: Record<string, unknown>): Promise<string> => {
      const answer = await call(what, input), text = answer.text ?? "";
      this.told += /^### Events\n((?:- .*(?:\n|$))+)/m.exec(text)?.[1] ?? "";
      if (!answer.isError) return text;
      if (/ not found in the current page/.test(text)) throw new NotAttempted("Not run: what this points at is no longer on the page, or is called something else now. Take browser_snapshot and use the ref it shows.");
      this.see(text, what, input); // a pop-up is in the way
      throw new NotAttempted(`Not run: ${text.replace(/^### Error\n/, "").trim() || "the page cannot be read now"}`);
    };
    if (places) {
      for (const [x, y] of places) {
        // A row shows its buttons when the mouse comes: so the mouse goes there first, then the page is asked.
        await ask("browser_mouse_move_xy", { x, y });
        const m = /^### Result\n(".*"|null)$/m.exec(await ask("browser_evaluate", { function: `() => (${PLACE})(${JSON.stringify([x, y])})` })), what = m ? JSON.parse(JSON.parse(m[1]!) as string ?? "null") as string | null : null;
        const use = "Take browser_snapshot and click the ref of what you mean.";
        if (what === null) throw new NotAttempted(`Not run: what lies at that place has no name that can be read, so nobody can tell what the click does. ${use}`);
        if (risks([what || "-"]).size) throw new NotAttempted(`Not run: at that place lies ${quoted(what)}. ${use}`);
      }
      return args;
    }
    let given = args;
    if (typeof args.target === "string" && REF.test(args.target)) {
      const part = entries(await ask("browser_snapshot", { target: args.target }));
      if (part.length && !part.some((l) => l.ref === args.target)) given = { ...args, target: part[0]!.ref };
    }
    this.see(await ask("browser_snapshot", {}), "browser_snapshot");
    const today = this.controls(tool, given), had = risks(judged), fresh = (labels: readonly string[]) => labels.find((l) => [...risks([l])].some((w) => !had.has(w))), changed = today && fresh(today);
    if (!today || changed !== undefined) {
      throw new NotAttempted(`Not run: the page has changed since it was last read${changed ? `: this would now press ${quoted(changed)}` : ""}. Take browser_snapshot and go on from what it shows.`);
    }
    // Where the page's text does not say enough, the page itself is asked. That takes half a second.
    const page = lines(this.text), on = String((tool === "browser_press_key" ? undefined : given.target) ?? this.focus ?? this.active()), at = page.findIndex((l) => l.ref === on);
    const names = async (what: string) => { const m = /^### Result\n(".*")$/m.exec(await ask("browser_evaluate", { element: "what is pressed", target: on, function: what })); return m ? JSON.parse(m[1]!) as string : undefined; };
    if (at < 0 || !(enters(given) || /^browser_(?:click|press_key)$/.test(tool))) return given;
    if (FIELD.has(page[at]!.role) || (TICKS.has(page[at]!.role) && tool === "browser_press_key")) {
      if (!enters(given) && !/^(?:enter|numpadenter|[\r\n])$/i.test(String(args.key))) return given;
      const harms = (name: string) => (enters(given) || this.typed?.ref === on ? HARMS.test(name) : risks([name]).size > 0);
      if (!today.some(harms) && page.some((l, i) => l.role === "button" && (!caption(page, i).some((c) => WORDS.test(c)) || caption(page, i).some((c) => c.trim() && harms(c))))) {
        const button = await names(SENDS);
        if (button?.trim() && harms(button)) throw new NotAttempted(`Not run: Enter there presses ${quoted(button)}. Type without submit, then click the button you mean.`);
      }
    } else if (unsure(page, at)) {
      const name = await names(tool === "browser_press_key" ? ITSELF : LANDS);
      if (name === "") throw new NotAttempted("Not run: in the middle of that lies a button without a name, and the click would land on it. Use the ref of the words or of the button that you mean.");
      if (name && fresh([name])) {
        this.called.set(on, name);
        throw new NotAttempted(`Not run: the page calls this ${quoted(name)}. If that is what you mean, do the same once more.`);
      }
    }
    return given;
  }
  /** Once: what the server told in answer to IMPEX's own looks. */
  news(): string { const told = this.told; this.told = ""; return told && `\n### Events\n${told.trimEnd()}`; }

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

  /** What the page itself marks as having the focus. */
  private active(): string | undefined { return lines(this.text).find((l) => l.ref !== undefined && l.marks.includes("[active]"))?.ref; }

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
