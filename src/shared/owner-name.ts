// IMPEX was written for one person, and its instructions and tool descriptions call its user by that name (E-301). In a copy that belongs to
// somebody else (IMPEX_OWNER_NAME) they get that person's name. Only IMPEX's own fixed words are changed here, never what the user or
// their records say: they may well know a Michael.
import type { ModelRequest, ToolSpec } from "../models/types.ts";

/** A name that can stand in a prompt and in a page without being anything but a name. Undefined when nothing is left of it. */
export function cleanName(raw: string | undefined): string | undefined {
  const name = (raw ?? "").replace(/[^\p{L}\p{M}' -]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return /\p{L}/u.test(name) ? name : undefined;
}

/** Whose IMPEX this is: undefined for the owner's own. A downloaded copy is somebody else's, also without a name that can be used. */
export const ownerNameFor = (raw: string | undefined, copy: boolean): string | undefined => {
  const name = cleanName(raw);
  return copy ? name ?? "friend" : name === "Michael" || name === "Michael Haber" ? undefined : name; // his own name in his own copy changes nothing
};

/** Also the owner's business, which stands as an example in some descriptions, gets a made-up name. */
export function nameOwner(text: string, name: string | undefined): string {
  if (!name) return text;
  // Where the name stands already it stays as it is: some texts come here twice, and "Michael Jones" is not to become "Michael Jones Jones".
  const there = new RegExp(`Michael Haber\\b|(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})|(?<!\\p{L})Michael(?!\\p{L})`, "gu");
  return text.replace(there, () => name).replace(/\bSaunders\b/g, "Acme").replace(/\bsaunders\b/g, "acme");
}

/** For what is written while a task runs and still says "Michael". */
export const nameNote = (name: string | undefined): string => (name ? `You work for ${name}. Where a note from IMPEX itself says "Michael", it means ${name}: never call them Michael.` : "");

/** One of IMPEX's own pages or scripts for this person: their name, and no address of the owner's server (E-2111). */
export function pageFor(text: string, name: string | undefined): string {
  if (!name) return text;
  // The scripts hold the name inside quotes, where a straight apostrophe would end the text.
  return nameOwner(text, name.replaceAll("'", "\u2019")).replaceAll("https://theimpex.duckdns.org", "https://YOUR-IMPEX-ADDRESS");
}

/** The tool descriptions a model gets, with the owner's name in them. The same object for the same tool each time. */
export function namedTools(name: string | undefined): (req: ModelRequest) => ModelRequest {
  if (!name) return (req) => req;
  const inJson = JSON.stringify(name).slice(1, -1);
  const done = new WeakMap<ToolSpec, ToolSpec>();
  const one = (t: ToolSpec): ToolSpec => {
    let named = done.get(t);
    if (!named) done.set(t, (named = { ...t, description: nameOwner(t.description, name), inputSchema: JSON.parse(nameOwner(JSON.stringify(t.inputSchema), inJson)) as ToolSpec["inputSchema"] }));
    return named;
  };
  return (req) => ({
    ...req,
    ...(req.tools ? { tools: req.tools.map(one) } : {}),
    ...(req.compact ? { compact: { ...req.compact, ...(req.compact.tools ? { tools: req.compact.tools.map(one) } : {}) } } : {}),
  });
}
