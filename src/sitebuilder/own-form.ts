// A form a model writes as its own markup though it goes nowhere (E-1988). Live one with action="#" cost three findings, a script and
// styles by hand and a made-up address at a form service. What it asks is all the builder needs: its own form has labels, colours that
// can be read, says that it is not connected, and sends to the owner's address once there is one. A form with an address, one the
// site's own code handles, and one with something the builder's form cannot hold stay as they are.
import { closest, INLINE, parseHtml, textOf, type El } from "./html.ts";
import { formTargets, tagsIn } from "./markup.ts";
import { reachesNobody } from "./spec.ts";
import { plainWords, proseWords } from "./words.ts";

type Obj = Record<string, unknown>;
/** What may stand around the form: it becomes the section's title and the words above the form. */
const AROUND = new Set("div section article header main center span h1 h2 h3 h4 h5 h6 p br hr strong b em i u small a ul ol li".split(" "));
const FORM_MARKUP = new Set("div section p span strong b em i u small a br hr h1 h2 h3 h4 h5 h6 ul ol li fieldset legend label input select option optgroup textarea button code sup".split(" "));
const TYPES: Record<string, string> = { text: "text", email: "email", tel: "tel", number: "number", range: "number", date: "date", url: "url", time: "text", "datetime-local": "text", month: "text", week: "text" };
/** The builder's form says this itself. */
const UNCONNECTED = /\b(?:not (?:yet )?(?:connected|live|wired)|demo form|sample form|placeholder|endpoint|form service)\b/i;

const control = (e: El): boolean => e.tag === "select" || e.tag === "textarea" || (e.tag === "input" && !/^(?:hidden|submit|button|reset|image)$/i.test(e.attrs.type ?? ""));
const under = (e: El): El[] => e.children.flatMap((c) => (typeof c === "string" ? [] : [c, ...under(c)]));
/** The words of an element without those of the fields in it. */
function words(e: El): string {
  const own = (x: El): string => x.children.map((c) => (typeof c === "string" ? c : control(c) || c.tag === "button" || c.attrs["aria-hidden"] === "true" ? " " : c.tag === "br" ? " " : own(c))).join(INLINE.has(x.tag) ? "" : " ");
  return own(e).replace(/\s+/g, " ").trim();
}

/** Whether a form asks who is writing, so that somebody has to answer. A calculator or a quiz does not: the page itself answers it. */
export const wantsAnswer = (fields: ReadonlyArray<{ type: string; label: string }>): boolean => fields.some((f) => /^(?:email|tel|textarea)$/.test(f.type) || /e-?mail|phone/i.test(f.label));

/** The form as a contact section's fields, or undefined when it stays the model's own. `code`: the site's own script. */
export function ownForm(html: string, code = ""): Obj | undefined {
  const at = /<form\b/i.exec(html)?.index, end = /<\/form\s*>/i.exec(html);
  if (at === undefined || !end || end.index < at || (html.match(/<form\b/gi) ?? []).length !== 1) return undefined;
  const [target, ...others] = formTargets(html);
  if (!target || others.length || target.hosted || !reachesNobody(target.to)) return undefined;
  const around = html.slice(0, at) + html.slice(end.index + end[0].length);
  if ([...tagsIn(around)].some((t) => !AROUND.has(t.name))) return undefined;
  const doc = parseHtml(html), form = doc.all.find((e) => e.tag === "form")!, all = under(form);
  if (all.some((e) => !FORM_MARKUP.has(e.tag)) || /\bsubmit\b/.test(code) || (form.attrs.id && code.includes(form.attrs.id))) return undefined;

  const fields: Obj[] = [], notes: string[] = [], used = new Set<El>(), groups = new Map<string, Obj>();
  let title = "", submit = "";
  const labelFor = (e: El): El | undefined => (e.attrs.id ? all.find((l) => l.tag === "label" && l.attrs.for === e.attrs.id) : undefined) ?? closest(e, "label") ?? undefined;
  for (const e of all) {
    const type = (e.attrs.type ?? "").toLowerCase();
    if (e.tag === "button" || (e.tag === "input" && /^(?:submit|image|button|reset)$/.test(type))) {
      if (type === "reset") continue;
      if (type === "button") return undefined;
      submit ||= e.tag === "button" ? words(e) || textOf(e) : e.attrs.value ?? "";
      continue;
    }
    if (!control(e)) continue;
    const label = labelFor(e), said = (label ? words(label) : "") || (e.attrs["aria-label"] ?? "").trim(), many = type === "radio" || type === "checkbox";
    if (label) used.add(label);
    const set = many ? closest(e, "fieldset") : null, legend = set ? under(set).find((x) => x.tag === "legend") : undefined;
    const need = e.attrs.required !== undefined || e.attrs["aria-required"] === "true" || /\*\s*$/.test(said) || label?.children.some((c) => typeof c !== "string" && /^\s*\*\s*$/.test(textOf(c, new Set(), false) || String(c.children[0] ?? ""))) === true;
    const clean = said.replace(/\s*\*\s*$/, "").trim();
    // Several boxes or dots of one question are its choices.
    const same = many ? all.filter((x) => x.tag === "input" && x.attrs.type?.toLowerCase() === type && (x.attrs.name ?? "") === (e.attrs.name ?? "") && e.attrs.name) : [];
    if (many && (type === "radio" || (legend && same.length > 1))) {
      if (!clean || !legend) return undefined;
      const key = `${type} ${e.attrs.name ?? ""}`, had = groups.get(key);
      if (had) { (had.options as string[]).push(clean); if (need) had.required = true; continue; }
      used.add(legend);
      const f: Obj = { label: words(legend).replace(/\s*\*\s*$/, ""), type: type === "radio" ? "select" : "checkbox", ...(need ? { required: true } : {}), options: [clean] };
      groups.set(key, f); fields.push(f);
      continue;
    }
    const as = e.tag === "textarea" ? "textarea" : e.tag === "select" ? "select" : type === "checkbox" ? "checkbox" : TYPES[type || "text"];
    if (!clean || !as) return undefined; // a password, a file, a field nobody named
    const options = under(e).filter((x) => x.tag === "option" && x.attrs.disabled === undefined && x.attrs.value !== "").map((x) => textOf(x)).filter(Boolean);
    if (as === "select" && !options.length) return undefined;
    // What stands beside the field is about it.
    let box = e.parent!;
    while (box.parent && box.parent !== form && box !== form && under(box.parent).filter(control).length === 1) box = box.parent;
    const beside = box === form || under(box).filter(control).length !== 1 ? [] : under(box).filter((x) => /^(?:p|small|span)$/.test(x.tag) && !(label && (x === label || closest(x, "label") === label)) && words(x));
    beside.forEach((x) => used.add(x));
    const hint = beside.map(words).join(" ") || (e.attrs.placeholder ?? "").trim();
    fields.push({ label: clean, type: as === "select" && e.attrs.multiple !== undefined ? "checkbox" : as, ...(need ? { required: true } : {}), ...(options.length ? { options } : {}), ...(hint && hint.toLowerCase() !== clean.toLowerCase() ? { hint } : {}) });
  }
  if (!wantsAnswer(fields as Array<{ type: string; label: string }>)) return undefined;
  for (const e of all) {
    if (!/^(?:h[1-6]|p|li|legend)$/.test(e.tag) || used.has(e) || e.attrs["aria-live"] !== undefined || /^(?:status|alert)$/.test(e.attrs.role ?? "") || [...used].some((u) => under(u).includes(e)) || under(e).some(control)) continue;
    const said = words(e);
    if (!said || UNCONNECTED.test(said)) continue;
    if (!title && (e.tag !== "p" || (!notes.length && said.length <= 60 && !/[.!?:]$/.test(said) && all.indexOf(e) < all.findIndex(control)))) title = said;
    else notes.push(said);
  }
  const lines = around.trim() ? proseWords(around).split(/\n{2,}/) : [], first = lines[0]?.startsWith("## ") ? plainWords(lines.shift()!.slice(3)) : "", intro = lines.join("\n\n").trim();
  const id = [...tagsIn(around)].flatMap((t) => t.attrs.filter((a) => a.name === "id" && a.value).map((a) => a.value!))[0] ?? form.attrs.id; // links to it still arrive
  return { ...(id ? { id } : {}), ...(first ? { title: first } : {}), ...(intro ? { intro } : {}), ...(title ? { formTitle: title } : {}), ...(notes.length ? { formNote: notes.join(" ") } : {}), fields, ...(submit ? { submitLabel: submit } : {}) };
}
