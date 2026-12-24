// A form a model writes as its own markup though it goes nowhere (E-1988). Live one with action="#" cost three findings, a script and
// styles by hand and a made-up address at a form service. What it asks is all the builder needs: its own form has labels, colours that
// can be read, says that it is not connected, and sends to the owner's address once there is one. Every word of it comes along
// (E-2054): the headings of its parts, what stands beside a question, and what stands above and below. A form with an address, one the
// site's own code handles, and one with something the builder's form cannot hold stay as they are.
import { closest, INLINE, parseHtml, textOf, type El } from "./html.ts";
import { address, esc } from "./markdown.ts";
import { formTargets, tagsIn } from "./markup.ts";
import { fold } from "./owner-words.ts";
import { reachesNobody } from "./spec.ts";
import { plainWords, proseWords } from "./words.ts";

type Obj = Record<string, unknown>;
/** What may stand around the form: it becomes the section's title and the words above the form. */
const AROUND = new Set("div section article header main center span h1 h2 h3 h4 h5 h6 p br hr strong b em i u small a ul ol li".split(" "));
const FORM_MARKUP = new Set("div section p span strong b em i u small a br hr h1 h2 h3 h4 h5 h6 ul ol li fieldset legend label input select option optgroup textarea button code sup".split(" "));
const TYPES: Record<string, string> = { text: "text", email: "email", tel: "tel", number: "number", range: "number", date: "date", url: "url", time: "text", "datetime-local": "text", month: "text", week: "text" };
/** The builder's form says this itself. */
const UNCONNECTED = /\b(?:not (?:yet )?(?:connected|live|wired)|demo form|sample form|placeholder|endpoint|form service)\b/i;
/** What stands in a list before anything is chosen. */
const PROMPT = /^[^\p{L}\p{N}]*(?:(?:please|select|choose|pick|click|bitte|wähl\w*|auswähl\w*|s[ée]lection\w*|chois\w*|veuillez|elige|elija|seleccion\w*|escog\w*|scegli|selezion\w*|kies|escolh\w*|välj|vælg|velg|wybierz)(?!\p{L})|请选择|請選擇|選択|선택|$)|(?:\.{3}|\u2026)\s*$/iu;
/** More than any form a visitor fills in; beyond it the markup stays what it is. */
const MOST = 1_500;

const control = (e: El): boolean => e.tag === "select" || e.tag === "textarea" || (e.tag === "input" && !/^(?:hidden|submit|button|reset|image)$/i.test(e.attrs.type ?? ""));
const head = (e: El): boolean => /^(?:h[1-6]|legend)$/.test(e.tag);
/** Not words of the form: its fields and buttons, and what a script fills in after sending. */
const silent = (e: El): boolean => control(e) || /^(?:button|input|script|style)$/.test(e.tag) || e.attrs["aria-hidden"] === "true" || e.attrs.hidden !== undefined || e.attrs["aria-live"] !== undefined || /^(?:status|alert)$/.test(e.attrs.role ?? "");
const under = (e: El): El[] => { const all: El[] = [], walk = (x: El): void => { for (const c of x.children) if (typeof c !== "string") { all.push(c); walk(c); } }; walk(e); return all; };
/** The words of an element without those of the fields in it. */
function words(e: El): string {
  const own = (x: El): string => x.children.map((c) => (typeof c === "string" ? c : control(c) || /^(?:button|br)$/.test(c.tag) || c.attrs["aria-hidden"] === "true" ? " " : INLINE.has(c.tag) ? own(c) : ` ${own(c)} `)).join("");
  return own(e).replace(/\s+/g, " ").trim();
}
const HERE = "\u0003";
/** What is left of an element's words in the builder's own form, without the parts in `used`. HERE stands where the first question is. */
function rest(e: El, used: ReadonlySet<El>, first?: El): string {
  const html = (x: El): string => x.children.map((c) => (typeof c === "string" ? esc(c) : `${c === first ? HERE : ""}${used.has(c) && c !== first ? `${under(c).includes(first!) ? HERE : ""}<br>` : silent(c) ? "<br>" : c.tag === "br" ? "<br>" : `<${c.tag}${c.attrs.href ? ` href="${esc(c.attrs.href)}"` : ""}>${html(c)}</${c.tag}>`}`)).join("");
  return proseWords(`<div>${html(e)}</div>`).split(/\n{2,}/).map((p) => (UNCONNECTED.test(p) ? p.replace(/[^\u0003]/g, "") : p)).filter(Boolean).join("\n\n");
}

/** Whether a form asks who is writing, so that somebody has to answer. A calculator or a quiz does not ("Phone model"): the page itself answers it. */
export const wantsAnswer = (fields: ReadonlyArray<{ type: string; label: string }>): boolean => fields.some((f) => /^(?:email|tel|textarea)$/.test(f.type)
  || (/^(?:text)?$/.test(f.type) && (/\be-?mail\b/i.test(f.label) || /\b(?:tele)?phone(?: ?(?:number|no\.?|nr\.?))?\s*(?:\([^()]*\)|[*:])*\s*$/i.test(f.label))));
/** What a field is called on its page. */
const nameOf = (e: El, labels: ReadonlyMap<string, El>): string => { const l = (e.attrs.id ? labels.get(e.attrs.id) : undefined) ?? closest(e, "label"); return ((l ? words(l) : "") || e.attrs["aria-label"] || e.attrs.placeholder || e.attrs.name || e.attrs.id || "").replace(/\s+/g, " ").trim(); };
const labelsIn = (all: readonly El[]): Map<string, El> => { const m = new Map<string, El>(); for (const l of all) if (l.tag === "label" && l.attrs.for && !m.has(l.attrs.for)) m.set(l.attrs.for, l); return m; };
/** Whether a form in this markup asks something that somebody has to answer. */
export function asksSomebody(html: string): boolean {
  const all = parseHtml(html).all, labels = labelsIn(all), forms = new Map<El, Array<{ type: string; label: string }>>();
  for (const e of all) if (control(e)) { const f = closest(e, "form"); if (f) forms.set(f, [...(forms.get(f) ?? []), { type: e.tag === "input" ? (e.attrs.type ?? "").toLowerCase() : e.tag, label: nameOf(e, labels) }]); }
  return [...forms.values()].some(wantsAnswer);
}

/** The form as a contact section's fields, or undefined when it stays the model's own. `code`: the site's own script. */
export function ownForm(html: string, code = ""): Obj | undefined {
  const at = /<form\b/i.exec(html)?.index, end = /<\/form\s*>/i.exec(html);
  if (at === undefined || !end || end.index < at || (html.match(/<form\b/gi) ?? []).length !== 1) return undefined;
  const [target, ...others] = formTargets(html);
  if (!target || others.length || target.hosted || !reachesNobody(target.to)) return undefined;
  const around = html.slice(0, at) + html.slice(end.index + end[0].length);
  if ([...tagsIn(around)].some((t) => !AROUND.has(t.name))) return undefined;
  const doc = parseHtml(html), form = doc.all.find((e) => e.tag === "form")!, all = under(form), controls = all.filter(control);
  if (all.length > MOST || all.some((e) => !FORM_MARKUP.has(e.tag)) || /\bsubmit\b/.test(code) || (form.attrs.id && code.includes(form.attrs.id))) return undefined;

  const labels = labelsIn(all), place = new Map(all.map((e, i) => [e, i])), same = new Map<string, number>();
  /** How many questions stand in each part of the form, and the parts with a heading. */
  const asked = new Map<El, number>([[form, controls.length]]), headed = new Set<El>();
  const above = (e: El, mark: (p: El) => void): void => { for (let p = e.parent; p && p !== form; p = p.parent) mark(p); };
  for (const e of controls) { above(e, (p) => asked.set(p, (asked.get(p) ?? 0) + 1)); const key = `${e.attrs.type?.toLowerCase()} ${e.attrs.name ?? ""}`; if (e.attrs.name) same.set(key, (same.get(key) ?? 0) + 1); }
  for (const e of all) if (head(e)) above(e, (p) => headed.add(p));

  const fields: Obj[] = [], of = new Map<Obj, El>(), used = new Set<El>(), sets = new Map<string, { field: Obj; set: El }>();
  const add = (f: Obj, e: El): void => { fields.push(f); of.set(f, e); };
  const linksIn = (l: El | undefined): string => (l ? under(l) : []).flatMap((a) => { const to = a.tag === "a" ? address(a.attrs.href ?? "") : undefined, said = words(a); return to && said && !/[[\]]/.test(said) ? [`[${said}](${to})`] : []; }).join(", ");
  let submit = "";
  for (const e of all) {
    const type = (e.attrs.type ?? "").toLowerCase();
    if (e.tag === "button" || (e.tag === "input" && /^(?:submit|image|button|reset)$/.test(type))) {
      if (type === "reset") continue;
      if (type === "button") return undefined;
      submit ||= e.tag === "button" ? words(e) || textOf(e) : e.attrs.value ?? "";
      continue;
    }
    if (!control(e)) continue;
    const label = (e.attrs.id ? labels.get(e.attrs.id) : undefined) ?? closest(e, "label") ?? undefined, said = (label ? words(label) : "") || (e.attrs["aria-label"] ?? "").trim(), many = type === "radio" || type === "checkbox";
    if (label) used.add(label);
    const set = many ? closest(e, "fieldset") : null, legend = set ? under(set).find((x) => x.tag === "legend") : undefined, key = `${type} ${e.attrs.name ?? ""}`;
    const need = e.attrs.required !== undefined || e.attrs["aria-required"] === "true" || /\*\s*$/.test(said) || label?.children.some((c) => typeof c !== "string" && /^\s*\*\s*$/.test(textOf(c, new Set(), false) || String(c.children[0] ?? ""))) === true;
    const clean = said.replace(/\s*\*\s*$/, "").trim();
    // Several boxes or dots of one question are its choices.
    if (many && (type === "radio" || (legend && (same.get(key) ?? 0) > 1))) {
      if (!clean || !legend) return undefined;
      const had = sets.get(key)?.field;
      if (had) { (had.options as string[]).push(clean); if (need) had.required = true; continue; }
      used.add(legend);
      const f: Obj = { label: words(legend).replace(/\s*\*\s*$/, ""), type: type === "radio" ? "select" : "checkbox", ...(need ? { required: true } : {}), options: [clean] };
      sets.set(key, { field: f, set: set! });
      add(f, e);
      continue;
    }
    const as = e.tag === "textarea" ? "textarea" : e.tag === "select" ? "select" : type === "checkbox" ? "checkbox" : TYPES[type || "text"];
    if (!clean || !as) return undefined; // a password, a file, a field nobody named
    // "Choose a size" is no choice; "No preference" is one, though its value is empty. A choice says which group it is of.
    const options = as !== "select" ? [] : under(e).flatMap((x) => {
      const choice = x.tag === "option" ? textOf(x) : "", group = x.parent?.tag === "optgroup" ? (x.parent.attrs.label ?? "").trim() : "";
      if (!choice || x.attrs.disabled !== undefined || x.attrs.hidden !== undefined || (x.attrs.value === "" && (PROMPT.test(choice) || fold(clean).includes(fold(choice))))) return [];
      return [group && !fold(choice).includes(fold(group)) ? `${group}: ${choice}` : choice];
    });
    if (as === "select" && !options.length) return undefined;
    const f: Obj = { label: clean, type: as === "select" && e.attrs.multiple !== undefined ? "checkbox" : as, ...(need ? { required: true } : {}), ...(options.length ? { options } : {}) };
    // What stands beside the question is about it, and so is a link in its label.
    let box: El = e;
    above(e, (p) => { if (asked.get(p) === 1 && !headed.has(p) && (box === e || box.parent === p)) box = p; });
    const beside = box === e || (label && (box === label || closest(box, "label") === label)) ? "" : rest(box, used).replace(/\s*\n\s*/g, " ");
    if (box !== e) used.add(box);
    const hint = [beside || (linksIn(label) ? "" : (e.attrs.placeholder ?? "").trim()), linksIn(label)].filter(Boolean).join(" ");
    if (hint && hint.toLowerCase() !== clean.toLowerCase()) f.hint = hint;
    add(f, e);
  }
  if (!wantsAnswer(fields as Array<{ type: string; label: string }>)) return undefined;
  for (const { field, set } of sets.values()) if (asked.get(set) === (field.options as string[]).length) { const more = rest(set, used).replace(/\s*\n\s*/g, " "); if (more) field.hint = more; used.add(set); }

  // A heading above all questions is the form's title; several are the headings of its parts.
  const isIn = (e: El, set: ReadonlySet<El>): boolean => { for (let p: El | null = e; p && p !== form; p = p.parent) if (set.has(p)) return true; return false; };
  const heads = all.filter((e) => head(e) && !isIn(e, used) && !silent(e) && words(e)), start = place.get(controls[0]!)!, rank = (e: El): number => (e.tag === "legend" ? 7 : Number(e.tag[1]));
  const top = heads.filter((h) => place.get(h)! < start), titled = top[0] && (top.length > 1 || heads.every((h) => h === top[0] || rank(h) > rank(top[0]!))) ? top[0] : undefined;
  let title = titled ? words(titled) : "";
  if (titled) used.add(titled);
  for (const h of heads) {
    if (h === titled) continue;
    let scope = h.parent!;
    while (scope !== form && !asked.get(scope)) scope = scope.parent!;
    const from = place.get(h)!, till = heads.find((x) => place.get(x)! > from), to = till ? place.get(till)! : Infinity, mine = new Set([scope]);
    const its = fields.filter((f) => { const i = place.get(of.get(f)!)!; return i > from && i < to && (scope === form || isIn(of.get(f)!, mine)); });
    for (const f of its) f.group = words(h);
    if (its.length) used.add(h);
  }
  const short = title ? undefined : all.find((e) => e.tag === "p" && place.get(e)! < start && !isIn(e, used) && !silent(e) && words(e));
  if (short && !heads.length && words(short).length <= 60 && !/[.!?:]$/.test(words(short)) && !UNCONNECTED.test(words(short))) { title = words(short); used.add(short); }

  const [before = "", ...after] = rest(form, used, controls[0]).split(HERE), note = after.join(" ").trim();
  const lines = around.trim() ? proseWords(around).split(/\n{2,}/) : [], first = lines[0]?.startsWith("## ") ? plainWords(lines.shift()!.slice(3)) : "", intro = [...lines, before.trim()].filter(Boolean).join("\n\n").trim();
  const id = [...tagsIn(around)].flatMap((t) => t.attrs.filter((a) => a.name === "id" && a.value).map((a) => a.value!))[0] ?? form.attrs.id; // links to it still arrive
  return { ...(id ? { id } : {}), ...(first ? { title: first } : {}), ...(intro ? { intro } : {}), ...(title ? { formTitle: title } : {}), ...(note ? { formNote: note } : {}), fields, ...(submit ? { submitLabel: submit } : {}) };
}
