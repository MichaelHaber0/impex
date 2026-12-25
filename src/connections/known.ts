// The services IMPEX can connect by name, from both lists (hosted connectors in catalog.ts, official APIs in apis.ts), and
// the words that name each (E-763). `keywords` there also hold words for wanting a connected service ("deploy", "crm",
// "analytics"); here only its own name counts, because a need is sent to the service it names.
import { API_CATALOG } from "./apis.ts";
import { CATALOG } from "./catalog.ts";

export interface KnownService { id: string; title: string; about: string; names: string[] }

const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The names among an entry's words: part of its title or its id ("jira" of "Jira & Confluence"), or its web address ("box.com"). */
function namesOf(e: { id: string; title: string; keywords: readonly string[] }): string[] {
  const own = e.keywords.filter((k) => squash(e.title).includes(squash(k)) || squash(k) === squash(e.id) || k.startsWith(`${e.id}.`));
  // A title that is an address counts whole: "monday" alone is a day of the week.
  return e.title.includes(".") ? [e.title.toLowerCase()] : own.length ? own : [e.title.toLowerCase()];
}

export const KNOWN_SERVICES: readonly KnownService[] = [...new Set([...CATALOG, ...API_CATALOG].map((e) => e.id))].map((id) => {
  const both = [CATALOG.find((e) => e.id === id), API_CATALOG.find((e) => e.id === id)].filter((e) => e !== undefined);
  return { id, title: both.at(-1)!.title, about: both.at(-1)!.about, names: [...new Set(both.flatMap(namesOf))] };
});

/** Names that are ordinary words too: they count with a capital inside the sentence ("pay with Square"), not in "a square table" or "Linear regression". */
const ORDINARY = new Set(["linear", "square", "wise", "neon", "sentry", "amplitude", "close", "render", "jam", "box", "kit", "mercury"]);

/** Whether a text names a service by one of these names, as a word of its own. */
export function namesService(text: string, names: readonly string[]): boolean {
  return names.some((name) => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (!ORDINARY.has(name)) return new RegExp(`(?<![\\w.])${esc}(?![\\w-]|\\.\\w)`, "i").test(text);
    return new RegExp(`\\S\\s+${esc[0]!.toUpperCase()}${esc.slice(1)}(?![\\w-])`).test(text) || text.trim().toLowerCase() === name;
  });
}
