// Where a shortcut goes and what of the person's it takes along (ADR-0384): read from its steps, never from its description.
import { nameKey, onlyRef, refs } from "./build.ts";
import { FIELDS, type Step } from "./steps.ts";

const maker = (steps: readonly Step[], name: string, before: number) => steps.slice(0, before).findLast((s) => nameKey(s.save_as ?? "") === name);
export const addressOf = (written: string) => ({ written, bare: refs(written).reduceRight((t, r) => t.slice(0, r.at) + t.slice(r.at + r.length), written) });

/** Steps whose result the plan itself makes up. What a person types, copies, shares or scans, and what a page answers, is not that. */
const MADE_UP = new Set(["text", "set", "add_to", "list", "choose", "menu", "replace", "join", "split", "change_case", "translate", "find", "math", "random", "ai"]);
/** The address of a step with the texts of the steps before put in; undefined when its beginning is made up in another way, "" when the person brings it. */
function addressAt(steps: readonly Step[], i: number): string | undefined {
  let url = steps[i]!.url!;
  for (let n = 0, was = ""; url !== was && n < 5 && url.length < 4_000; n++) {
    was = url;
    for (const r of refs(url).reverse()) { const made = r.detail ? undefined : maker(steps, r.name, i); if (made && (made.do === "text" || made.do === "set")) url = url.slice(0, r.at) + (made.text ?? made.value ?? "") + url.slice(r.at + r.length); }
  }
  if (/^\s*https?:/i.test(url)) return url.trim();
  let first = refs(url)[0], made = first?.at === 0 ? maker(steps, first.name, i) : undefined;
  for (let n = 0; first && n < 5 && (made?.do === "pick_item" || made?.do === "for_each" || (first.name === "item" && !made)); n++) {
    made = first.name === "item" && !made ? steps.slice(0, i).findLast((x) => x.do === "for_each") : made;
    first = onlyRef(made?.value) ?? undefined;
    made = first && maker(steps, first.name, i);
  }
  return made && MADE_UP.has(made.do) ? undefined : "";
}
/** Every web address the steps ask for; undefined for one they work out. */
export const asksFor = (steps: readonly Step[]): (ReturnType<typeof addressOf> | undefined)[] =>
  steps.flatMap((s, i) => { const url = s.url ? addressAt(steps, i) : ""; return url === "" ? [] : [url === undefined ? undefined : addressOf(url)]; });

/** What a step reads of the person, in their words. */
const OWN: Record<string, string> = {
  input: "what you share", clipboard: "what you copied", ask: "what you type", choose: "what you choose", dictate: "what you say", record: "what you say", scan_code: "what you scan",
  location: "where you are", pick_contact: "the contact you pick", events: "your calendar", reminders: "your reminders", health_today: "your Health numbers",
  take_photo: "your photos", pick_photo: "your photos", last_photo: "your photos", screenshot: "what is on your screen", pick_file: "the file you pick", load_value: "what it kept from before",
  setup: "what you fill in while adding it",
};
/** Which of these is in a result, however many steps it went through. */
function own(steps: readonly Step[], name: string, before: number, seen = new Set<string>()): string[] {
  if (seen.has(name)) return [];
  seen.add(name);
  const from = steps.slice(0, before).filter((s) => (name === "item" ? s.do === "for_each" : nameKey(s.save_as ?? "") === name));
  if (!from.length) return OWN[name] ? [OWN[name]] : [];
  return from.flatMap((s) => [...(OWN[s.do] ? [OWN[s.do]!] : []), ...FIELDS.flatMap((f) => (f === "options" ? s.options ?? [] : f === "save_as" ? [] : [s[f] ?? ""])).flatMap((t) => refs(t)).flatMap((r) => own(steps, r.name, before, seen))]);
}
const hostOf = (address: string): string => /^https?:\/\/(?:[^/?#@]*@)?([^/?#{}:]+)(?=[/?#:]|$)/i.exec(address)?.[1]?.toLowerCase().replace(/^www\./, "") ?? "an address it works out";
/** What goes to which site: [what, site]. */
export function takesAlong(steps: readonly Step[]): [string, string][] {
  const out = new Map<string, [string, string]>();
  steps.forEach((s, i) => {
    const url = s.url ? addressAt(steps, i) : "";
    if (url === "") return;
    // An address that is only a value names its site itself; what the site gets is the rest.
    const told = url === undefined ? refs(s.url!).slice(1) : [...refs(s.url!), ...refs(url)];
    const texts = told.flatMap((r) => own(steps, r.name, i));
    for (const what of new Set(texts)) { const host = hostOf(url ?? ""); out.set(`${what} ${host}`, [what, host]); }
  });
  return [...out.values()];
}
