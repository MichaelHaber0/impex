// What the pages of a site hold, read from its description (E-1981). A model that ends a long task with little of it left in view
// wrote of origins, tasting notes and prices that were on no page: the last answers of the site tools therefore say what is there, by
// kind and number, with names and no other words of the pages.
import { hasForm, pageFile, type Section, type Spec } from "./spec.ts";

const wordCount = (t: string): number => t.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
const cut = (t: string, n = 40): string => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const several = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const names = (list: readonly string[]): string => `${list.slice(0, 5).map((n) => cut(n)).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`;

interface Entry { name: string; price?: string | undefined; text?: string | undefined; image?: unknown }
/** The entries of a list in one shape; undefined for a section that is no list of named things. */
function entries(s: Section): Entry[] | undefined {
  if (s.type === "list") return s.items;
  if (s.type === "features" || s.type === "steps") return s.items.map((i) => ({ name: i.title, text: i.text }));
  if (s.type === "pricing") return s.plans.map((p) => ({ name: p.name, price: p.price, text: p.features?.join(" ") }));
  return undefined;
}
const alone = (e: Entry): boolean => !e.price && !e.text && !e.image;

function held(s: Section, spec: Spec): string[] {
  const list = entries(s);
  if (list) {
    const what = s.type === "pricing" ? several(list.length, "plan") : s.type === "steps" ? several(list.length, "step") : several(list.length, "entry", "entries");
    if (list.every(alone)) return [`${what} by name only (${names(list.map((e) => e.name))})`];
    const having = ([["price", (e) => e.price], ["text", (e) => e.text], ["picture", (e) => e.image]] as Array<[string, (e: Entry) => unknown]>).map(([word, of]) => [word, list.filter(of).length] as const).filter(([, n]) => n);
    return [`${what} (${names(list.map((e) => e.name))}; ${having.map(([word, n]) => `${n} with a ${word}`).join(", ")})`];
  }
  switch (s.type) {
    case "hero": return ["a headline", ...(s.text ? [`a text of ${several(wordCount(s.text), "word")}`] : [])];
    case "text": return [`a text of ${several(wordCount(s.body), "word")}`];
    case "testimonials": return [several(s.items.length, "quote")];
    case "faq": return [`${several(s.items.length, "question")} with answers`];
    case "stats": return [several(s.items.length, "figure")];
    case "team": return [`${several(s.items.length, "person", "people")} (${names(s.items.map((p) => p.name))})`];
    case "gallery": return [several(s.images.length, "picture")];
    case "info": return [s.groups.map((g) => cut(g.label)).join(", ")];
    case "html": return ["markup of its own"];
    case "contact": {
      const c = spec.contact ?? {}, details = (["email", "phone", "address", "hours"] as const).filter((k) => (k === "hours" ? c.hours?.length : c[k]));
      return [...(details.length ? [`contact details (${details.join(", ")})`] : []), ...(hasForm(s) ? [`a form (${names(s.fields?.map((f) => f.label) ?? ["Your name", "Your email", "Message"])})`] : [])];
    }
    default: return []; // a band with a button holds no content of its own
  }
}

/** What every page holds, in one line of at most 1,500 characters. */
export function onThePages(spec: Spec): string {
  if (spec.kind === "app") return `The views ${names(spec.views.map((v) => v.title))}.`;
  const pages = spec.pages.map((p) => `${cut(p.title)}: ${[...new Set(p.sections.flatMap((s) => held(s, spec)))].join(", ") || "nothing but buttons"}.`), kept: string[] = [];
  for (const p of pages) { if (kept.join(" ").length + p.length > 1_400) break; kept.push(p); }
  return [...kept, ...(kept.length < pages.length ? [`And ${several(pages.length - kept.length, "more page")}.`] : [])].join(" ");
}

/** What to add on pages that say too little, with its place: the lists whose entries are names alone, else the page's text. */
export function tooLittle(spec: Spec, files: ReadonlySet<string>): string[] {
  if (spec.kind === "app") return [];
  return spec.pages.flatMap((p, n) => {
    if (!files.has(pageFile(p.slug))) return [];
    const bare = p.sections.flatMap((s, k) => {
      const list = entries(s);
      if (!list?.length || !list.every(alone)) return [];
      return [`${list.slice(0, 4).map((e) => `"${cut(e.name)}"`).join(", ")}${list.length > 4 ? ` and ${list.length - 4} more` : ""} are names alone; each entry of pages.${n}.sections.${k}.${s.type === "pricing" ? "plans" : "items"} takes a text${s.type === "list" || s.type === "pricing" ? " and a price" : ""}`];
    });
    const at = p.sections.findIndex((s) => s.type === "text"), more = [...(at >= 0 ? [`its text is pages.${n}.sections.${at}.body`] : []), `pages.${n}.sections.+ adds a section`];
    return [`${pageFile(p.slug)} (pages.${n}: ${(bare.length ? bare : more).join("; ")})`];
  });
}
