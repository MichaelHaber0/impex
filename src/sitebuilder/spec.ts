// What the model hands the site builder (ADR-0245): a structured description of a site or app, not HTML. The renderer
// owns structure, accessibility, security headers and responsive layout; the model owns the words and the facts. The
// spec is checked before anything is written: placeholder text, unknown links, bad addresses and pictures without alt
// text come back as plain errors the model fixes, so they never reach a page.
import { z } from "zod";
import { attributesIn, formTargets } from "./markup.ts";
import { ownersWords, type OwnersWords } from "./owner-words.ts";

const text = (max: number) => z.string().trim().min(1).max(max);
const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const hex = z.string().regex(/^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "a colour like #2a6fdb");

export const designSchema = z.object({
  mood: z.enum(["calm", "bold", "playful", "elegant", "technical", "warm", "minimal"]).optional(),
  brand: hex.optional().describe("The owner's brand colour, if they have one."),
  scheme: z.enum(["auto", "light", "dark"]).optional(),
  fonts: z.enum(["sans", "serif", "rounded", "mono"]).optional(),
  radius: z.enum(["sharp", "soft", "round"]).optional(),
}).strict();

export const imageSchema = z.object({
  src: z.string().min(1).max(200).describe("A path inside the site folder, e.g. images/team.jpg. External pictures are not allowed (they break offline use and the security policy)."),
  alt: z.string().trim().max(200).describe("What the picture shows; empty only for a purely decorative picture."),
  width: z.number().int().min(16).max(8000).describe("The picture's real width in pixels (prevents layout shift)."),
  height: z.number().int().min(16).max(8000),
}).strict();

// The limits are a fence against runaway text, not a rule of taste: a page wraps a long title, and a refusal costs a free model a minute (E-1403).
const action = z.object({ label: text(80), href: text(500), style: z.enum(["primary", "secondary", "accent"]).optional() }).strict();
const base = { id: z.string().regex(slugRe).max(40).optional(), title: text(200).optional(), sample: z.boolean().optional().describe("true when the content is an example the owner has not given: it is shown with a visible 'Sample content' notice and the site is not publish-ready.") };
/** Every section but the hero and the call to action also takes a line under its title and buttons at its end. */
const usual = { ...base, intro: text(2000).optional(), actions: z.array(action).max(3).optional() };

/** One field of a form (E-1404). There is no password, card or file field: a static site must not ask for those. */
const fieldSchema = z.object({
  label: text(200), type: z.enum(["text", "email", "tel", "textarea", "select", "checkbox", "number", "date", "url"]).default("text"),
  required: z.boolean().optional(), options: z.array(text(120)).min(1).max(60).optional(), hint: text(400).optional(),
}).strict().refine((f) => f.type !== "select" || f.options !== undefined, "a select needs options");
export type FormField = z.infer<typeof fieldSchema>;

export const sectionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hero"), ...base, eyebrow: text(120).optional(), text: text(1500).optional(), actions: z.array(action).max(3).optional(), image: imageSchema.optional(), layout: z.enum(["center", "split"]).optional() }).strict(),
  z.object({ type: z.literal("features"), ...usual, items: z.array(z.object({ title: text(160), text: text(1500).optional(), icon: z.string().max(8).optional() }).strict()).min(1).max(40) }).strict(),
  z.object({ type: z.literal("steps"), ...usual, items: z.array(z.object({ title: text(160), text: text(1500).optional() }).strict()).min(1).max(30) }).strict(),
  z.object({ type: z.literal("stats"), ...usual, items: z.array(z.object({ value: text(40), label: text(160) }).strict()).min(1).max(24) }).strict(),
  z.object({ type: z.literal("pricing"), ...usual, plans: z.array(z.object({ name: text(80), price: text(60).optional(), period: text(60).optional(), features: z.array(text(300)).max(30).optional(), cta: action.optional(), featured: z.boolean().optional() }).strict()).min(1).max(12) }).strict(),
  z.object({ type: z.literal("testimonials"), ...usual, items: z.array(z.object({ quote: text(2000), name: text(100).optional(), role: text(160).optional() }).strict()).min(1).max(40) }).strict(),
  z.object({ type: z.literal("faq"), ...usual, items: z.array(z.object({ q: text(400), a: text(5000) }).strict()).min(1).max(60) }).strict(),
  z.object({ type: z.literal("gallery"), ...usual, images: z.array(imageSchema.extend({ caption: text(400).optional() }).strict()).min(1).max(60) }).strict(),
  z.object({ type: z.literal("cta"), ...base, text: text(1500).optional(), action, actions: z.array(action).max(2).optional().describe("More buttons beside it.") }).strict(),
  z.object({
    type: z.literal("contact"), ...usual,
    form: z.boolean().optional().describe("A message form, sent to contact.formEndpoint or contact.email. Default true."),
    formTitle: text(160).optional(), submitLabel: text(60).optional(), formNote: text(1000).optional(),
    fields: z.array(fieldSchema).min(1).max(40).optional().describe("The form's own fields; without them it asks for name, email and message."),
  }).strict(),
  z.object({ type: z.literal("text"), ...usual, body: text(20_000).describe("Paragraphs separated by a blank line; a line starting with '- ' is a bullet, '## ' a sub-heading, '1. ' a numbered item."), image: imageSchema.optional() }).strict(),
  z.object({ type: z.literal("team"), ...usual, items: z.array(z.object({ name: text(100), role: text(160).optional(), bio: text(1500).optional(), image: imageSchema.optional() }).strict()).min(1).max(60) }).strict(),
  z.object({ type: z.literal("list"), ...usual, items: z.array(z.object({ name: text(160), text: text(1500).optional(), price: text(60).optional(), image: imageSchema.optional() }).strict()).min(1).max(200) }).strict(),
  z.object({ type: z.literal("info"), ...usual, groups: z.array(z.object({ label: text(120), lines: z.array(text(400)).min(1).max(40) }).strict()).min(1).max(24) }).strict(),
  z.object({ type: z.literal("html"), ...usual, html: text(20000).describe("Your own markup for a section the other types cannot express. No <script>, no style attribute (the security policy blocks both): use classes from the stylesheet or assets/custom.css.") }).strict(),
]);
export type Section = z.infer<typeof sectionSchema>;

interface JsonShape { type?: string; const?: unknown; enum?: unknown[]; properties?: Record<string, JsonShape>; required?: string[]; items?: JsonShape; oneOf?: JsonShape[]; anyOf?: JsonShape[] }
const shapeOf = (s: JsonShape): string => {
  if (s.enum) return s.enum.join("|");
  if (s.type === "array") return `[${shapeOf(s.items ?? {}) || "text"}]`;
  if (s.type === "object") return `{ ${Object.entries(s.properties ?? {}).map(([k, v]) => { const of = shapeOf(v); return `${k}${s.required?.includes(k) ? "" : "?"}${of ? `: ${of}` : ""}`; }).join(", ")} }`;
  return s.type === "boolean" ? "true|false" : s.type === "integer" || s.type === "number" ? "number" : "";
};

/**
 * The fields of each section type in one line each, read from the schema itself so they cannot drift (E-1285). Nothing told
 * the model these: live it guessed the names one refused build after another.
 */
export function sectionFields(types?: ReadonlySet<string>): string[] {
  const all = (z.toJSONSchema(sectionSchema, { io: "input" }) as JsonShape);
  return (all.oneOf ?? all.anyOf ?? []).flatMap((s) => {
    const { type, id: _id, title: _title, sample: _sample, ...rest } = s.properties ?? {};
    const name = String(type?.const ?? type?.enum?.[0]);
    if (types && !types.has(name)) return [];
    if (name !== "hero" && name !== "cta") { delete rest.intro; delete rest.actions; }
    return [`${name}: ${shapeOf({ type: "object", properties: rest, required: s.required ?? [] }).slice(2, -2)}`];
  });
}

export const pageSchema = z.object({
  slug: z.string().max(40).refine((s) => s === "" || slugRe.test(s), "lowercase words joined by '-', or empty for the home page"),
  title: text(160),
  description: text(500).optional().describe("The search-result description of the page (about 120 to 160 characters)."),
  nav: z.boolean().optional().describe("Show in the menu (default true)."),
  sections: z.array(sectionSchema).min(1).max(60),
}).strict();
export type Page = z.infer<typeof pageSchema>;

/** One plain https address: it goes into a security header, a robots file and a form, where a blank, a quote or a ";" would start something else. */
export function plainAddress(address: string): boolean {
  if (/[\s\u0000-\u0020\u007f-\u00a0"'`<>\\]/.test(address) || !URL.canParse(address)) return false;
  const u = new URL(address);
  return u.protocol === "https:" && /^[a-z0-9.-]+$/.test(u.hostname) && !u.username && !u.password;
}
const PLAIN_ADDRESS = "one plain https:// address, without blanks, quotes or a password";

const contactSchema = z.object({
  email: z.string().email().max(120).optional(),
  phone: text(80).optional(),
  address: text(300).optional(),
  hours: z.array(text(160)).max(30).optional(),
  formEndpoint: z.string().max(300).refine(plainAddress, PLAIN_ADDRESS).optional().describe("An https address that receives the form (a free form service the owner has set up). Without it the form opens the visitor's email program."),
  source: z.enum(["owner", "research", "sample"]).optional().describe("Where the email, phone, address and hours come from (required when any is given): owner = the owner wrote them in the request; research = found on the business's own real page (give sourceUrl); sample = you made them up as an example (the site then shows a Sample content notice and is not publish-ready; a sample email must be on example.com). Never invent facts and call them the owner's."),
  sourceUrl: z.string().url().startsWith("https://").max(300).optional().describe("The page the details were read from, when source is research."),
}).strict();

const common = {
  name: text(120),
  tagline: text(400).optional(),
  description: text(1000).optional(),
  lang: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).default("en"),
  baseUrl: z.string().max(200).refine(plainAddress, PLAIN_ADDRESS).optional().describe("The final address, when it is known: enables canonical links, the sitemap and social tags."),
  design: designSchema.optional(),
  contact: contactSchema.optional(),
  footer: z.object({
    text: text(1000).optional(),
    links: z.array(z.object({ label: text(80), href: text(500) }).strict()).max(40).optional(),
  }).strict().optional(),
};

export const siteSchema = z.object({
  kind: z.literal("site").default("site"),
  ...common,
  headerAction: action.optional().describe("A button in the header (for example Book now)."),
  pages: z.array(pageSchema).min(1).max(50),
}).strict();

export const appSchema = z.object({
  kind: z.literal("app"),
  ...common,
  views: z.array(z.object({
    slug: z.string().regex(slugRe).max(40),
    title: text(60),
    html: z.string().max(40_000).default("").describe("The view's markup (inside the app's <main>); labels on every field, buttons for actions. Its logic goes in assets/main.js, which site_build never overwrites."),
  }).strict()).min(1).max(10),
}).strict();

/** The schema is chosen by `kind` before parsing, so an error names the real problem and not "Invalid input" (a union hides every issue). */
export const specSchema = {
  safeParse: (v: unknown) => ((v && typeof v === "object" && (v as { kind?: unknown }).kind === "app") ? appSchema.safeParse(v) : siteSchema.safeParse(v)),
  parse: (v: unknown): AppSpec | SiteSpec => ((v && typeof v === "object" && (v as { kind?: unknown }).kind === "app") ? appSchema.parse(v) : siteSchema.parse(v)),
};
export type SiteSpec = z.infer<typeof siteSchema>;
export type AppSpec = z.infer<typeof appSchema>;
export type Spec = SiteSpec | AppSpec;

// ------------------------------------------------------------------ checks that need the whole spec

/** Text that is not finished, and (marked `fact`) a made-up fact, which may stand in a section that is shown as sample content.
 * A `reserved` one can be nobody's. */
const PLACEHOLDERS: Array<[RegExp, string, ("fact" | "reserved")?]> = [
  [/\blorem ipsum\b|\bdolor sit amet\b/i, "Lorem ipsum"],
  [/\[(?:insert|your|company|client|name|address|phone|email|business)[^\]\n]{0,40}\]/i, "a bracketed field such as [Your name]"],
  [/\b(?:your|company|business) (?:name|text|tagline|logo|address) here\b|\binsert (?:text|content|image|logo|copy) here\b|\bplaceholder\b/i, "placeholder wording"],
  [/\b(?:123 main st|1234 main street|555-?(?:01\d\d|1234|0100))\b/i, "an invented address or phone number", "fact"],
  [/\b(?:john|jane) (?:doe|smith)\b/i, "an invented person (John Doe)", "fact"],
  [/\bexample\.(?:com|org|net)\b/i, "an example.com address", "reserved"],
  [/\b(?:xxx[- ]xxx|000[- ]0000|\(?555\)? ?555)/i, "an invented phone number", "fact"],
];
/** A number that is an example, not a line: the reserved fictional 555-01xx range, a 555 exchange, a counted run of digits. */
export const inventedPhone = (phone: string): boolean => {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (d.length === 10 && /^555/.test(d.slice(3))) return true;
  if (d.length === 7 && /^555/.test(d)) return true;
  return /^(?:123456789\d?|1234567|0123456789|9876543210|0000000|1111111|0{3,}|(\d)\1{6,})$/.test(d) || /1234567/.test(d);
};
/** A domain nobody owns: example.com/org/net, .test, .example, .invalid, .localhost. */
export const exampleHost = (host: string): boolean => /^(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|[a-z0-9-]+\.(?:test|example|invalid|localhost)|example|test|invalid|localhost)$/i.test(host.trim());
export const exampleDomain = (email: string): boolean => /@/.test(email) && exampleHost(email.slice(email.lastIndexOf("@") + 1));
/** An address nobody can own, given as a real one. Not `.test`: that is a staging address, and what the tests use for a real one. */
const nobodysHost = (host: string): boolean => exampleHost(host) && !/\.test$/i.test(host.trim());
export const nobodysEmail = (email: string): boolean => /@/.test(email) && nobodysHost(email.slice(email.lastIndexOf("@") + 1));
/** What markup shows or reads out: its text and the words of its alt, title, label and hint attributes. The names of attributes and classes are not on the page (E-1416). */
const shown = (s: string): string => s.replace(/<!--[^]*?-->/g, " ").replace(/<[a-z/](?:"[^"]*"|'[^']*'|[^'"<>])*>/gi, (tag) => ` ${[...tag.matchAll(/\s(?:alt|title|aria-label|placeholder|value)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]).join(" ")} `);
/** Everything unfinished or made up in a text. A made-up fact counts in an address of the markup too (mailto:hello@example.com), but not
 * in the hint of a field. What the owner said is no invention: a Jane Smith at 123 Main St exists (E-1414). */
const unfinished = (s: string, owner?: OwnersWords): Array<{ what: string; fact: boolean; words: string }> => {
  const text = shown(s), facts = s.replace(/\splaceholder\s*=\s*(?:"[^"]*"|'[^']*')/gi, " ");
  return PLACEHOLDERS.flatMap(([re, what, fact]) => {
    const from = fact ? facts : text;
    const m = [...from.matchAll(new RegExp(re, "gi"))].find(([words]) => fact !== "fact" || !(owner?.has(words) || owner?.phone(words)));
    return m ? [{ what, fact: fact !== undefined, words: from.slice(Math.max(0, m.index - 20), m.index + m[0].length + 30).replace(/\s+/g, " ").trim() }] : [];
  });
};
export const placeholderIn = (s: string): string | undefined => unfinished(s)[0]?.what;
/** The made-up fact a text holds, when nothing else in it is unfinished. */
export const inventedFact = (s: string, owner?: OwnersWords): string | undefined => { const hits = unfinished(s, owner); return hits.length && hits.every((h) => h.fact) ? hits[0]!.what : undefined; };

/** Every string the spec shows a visitor, with where it is. */
function* strings(v: unknown, at: string): Generator<[string, string]> {
  if (typeof v === "string") yield [at, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${at}[${i}]`);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!["type", "href", "src", "id", "slug", "kind", "lang", "baseUrl", "formEndpoint", "scheme", "mood", "fonts", "radius", "layout", "style"].includes(k)) yield* strings(x, at ? `${at}.${k}` : k);
}

export const safeHref = (h: string): boolean => /^(?!\/\/)(?:#[\w-]*|\/?[\w./~%-]+(?:\.html|\/)?(?:#[\w-]*)?|\.\.?\/[\w./~%-]*(?:#[\w-]*)?|mailto:[^\s<>"']+|tel:[+\d\s().-]+|https:\/\/[^\s<>"']+)$/.test(h) || h === "";

/** A URL as a browser reads it: character references decoded (also without the closing ";", and &colon;, &Tab;, &NewLine;),
 * then tab, newline and other control characters and spaces removed, which a browser ignores inside a scheme (E-741). */
export function urlAsBrowserReads(raw: string): string {
  const named: Record<string, string> = { colon: ":", tab: "\t", newline: "\n", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", sol: "/", lpar: "(", rpar: ")", period: ".", nbsp: " " };
  let s = raw;
  for (let round = 0; round < 3; round++) { // "&amp;#106;" decodes twice in some readers: a few rounds settle it
    const next = s.replace(/&#x([0-9a-f]+);?|&#(\d+);?|&([a-z]+);/gi, (m, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (name !== undefined) return named[name.toLowerCase()] ?? m;
      const n = hex !== undefined ? parseInt(hex, 16) : parseInt(dec!, 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    });
    if (next === s) break;
    s = next;
  }
  return s.replace(/[\u0000-\u0020\u007f-\u009f\u00a0\u2028\u2029\ufeff]+/g, "");
}

/** A scheme that runs code when the address is opened. */
export const scriptUrl = (raw: string): boolean => /^(?:javascript|vbscript|livescript):|^data:text\/html/i.test(urlAsBrowserReads(raw));

/** What is wrong with model-written markup (an html section, an app view), or undefined: no script element, no style element or
 * attribute, no on* handler, no address that runs code (encoded or not). The security policy blocks all of them (E-741). */
export function htmlProblem(html: string): string | undefined {
  if (/<\s*script\b/i.test(html)) return "may not hold <script> (the security policy blocks it). Put code in assets/main.js.";
  if (/<\s*style\b/i.test(html)) return "may not hold a <style> element (the security policy blocks it). Use classes and assets/custom.css.";
  const attrs = attributesIn(html), set = attrs.filter((a) => a.value !== undefined);
  if (set.some((a) => a.name === "style")) return "may not hold style attributes (the security policy blocks them). Use classes and assets/custom.css.";
  if (set.some((a) => /^on[a-z]+$/.test(a.name))) return "may not hold on* handlers such as onclick (the security policy blocks them). Attach them in assets/main.js with addEventListener (or App.on).";
  if (attrs.some((a) => a.name.startsWith("data-impex-"))) return "may not use data-impex-* attributes (they mark what the builder generated).";
  if (/<\s*(?:iframe|object|embed|base|frame)\b/i.test(html) || attrs.some((a) => a.name === "http-equiv")) return "may not hold iframe, object, embed, base or meta refresh elements.";
  for (const { name, value = "" } of set) {
    // An animation in a drawing sets an address, too: values="#;javascript:...".
    const addresses = /^(?:href|src|action|formaction|xlink:href|poster|data|srcdoc|background|cite|ping)$/.test(name) ? [value] : /^(?:values|to|from|by)$/.test(name) ? urlAsBrowserReads(value).split(";").slice(0, 200) : [];
    if (addresses.some(scriptUrl)) return `may not hold javascript: links (found in ${name}, also when written with character references or spaces). Use a real address or a button with code in assets/main.js.`;
  }
  return undefined;
}

/**
 * An address for a form that nobody set up (E-1413): live a model wrote https://formspree.io/f/sample-endpoint, and the check
 * called the form sent. Judged by what such an address is made of; one that looks real is still only as good as its owner says.
 */
export function exampleEndpoint(address: string): boolean {
  let u: URL;
  try { u = new URL(address); } catch { return true; }
  if (nobodysHost(u.hostname)) return true;
  const rest = decodeURIComponent(u.pathname.replace(/%(?![0-9a-f]{2})/gi, "%25")), parts = rest.split("/").filter(Boolean), last = parts.at(-1) ?? "";
  if (/[{}<>[\]]|\.\.\.|your[-_ ]?(?:unique|own|form|id|end|code|key|name|user|e?mail|address|token)|(?:sample|example|placeholder|dummy|fake|change[-_]?me|replace[-_]?(?:me|this)|form[-_]?id)(?![a-z])|x{5,}|1234567?|abc[-_]?123|abcdef|your@/i.test(rest)) return true;
  if (/@/.test(last)) return nobodysEmail(last);
  if (/^(?:demo|test|todo|foo|bar|endpoint|id|form)$/i.test(last)) return true;
  // Formspree names every form with eight letters the service makes up.
  return /(?:^|\.)formspree\.io$/i.test(u.hostname) && !/^\/(?:f\/)?[a-z]{7,9}\/?$/.test(u.pathname);
}

export const hasForm = (s: Section): boolean => s.type === "contact" && s.form !== false;
/** Where the forms in a page's or view's own markup send to. */
export const markupTargets = (spec: Spec): Array<{ file: string; to: string }> => (spec.kind === "app" ? spec.views.flatMap((v) => formTargets(v.html).map((to) => ({ file: "index.html", to }))) : spec.pages.flatMap((p) => p.sections.flatMap((s) => (s.type === "html" ? formTargets(s.html).map((to) => ({ file: pageFile(p.slug), to })) : []))));
/** An address that reaches nobody: none, or a made-up one (E-1413). */
export const reachesNobody = (to: string): boolean => to === "" || (/^mailto:/i.test(to) ? nobodysEmail(mailOf(to)) : /^https?:/i.test(to) && exampleEndpoint(to));
export const mailOf = (to: string): string => /^mailto:([^?]*)/i.exec(to)?.[1] ?? "";
/** A form with no address, or only an example one: built and marked as an example, it reaches nobody. */
export const unconnected = (spec: Spec, s: Section): boolean => hasForm(s) && !spec.contact?.formEndpoint && (!spec.contact?.email || spec.contact.source === "sample");

export const pageFile = (slug: string): string => (slug === "" ? "index.html" : `${slug}.html`);
export const sectionId = (s: Section, i: number): string => s.id ?? `${s.type}-${i + 1}`;

export interface SpecProblem { at: string; message: string }

/** Everything wrong with a parsed spec that the schema alone cannot say. Empty means it can be built. */
export function specProblems(spec: Spec, o: { fileExists?: (rel: string) => boolean; /** Pictures recorded as stock (assets/img/credits.json). */ stock?: Set<string>; /** What the owner is known to have said. */ said?: string } = {}): SpecProblem[] {
  const out: SpecProblem[] = [], owner = o.said ? ownersWords(o.said) : undefined;
  const add = (at: string, message: string) => out.push({ at, message });
  const sampleAt = new Set<string>();
  if (spec.kind === "site") {
    const slugs = spec.pages.map((p) => p.slug);
    if (!slugs.includes("")) add("pages[0].slug", 'One page needs slug "" (the home page).');
    const twice = slugs.findIndex((x, i) => slugs.indexOf(x) !== i), reserved = slugs.findIndex((x) => x === "index" || x === "404");
    if (twice >= 0) add(`pages[${twice}].slug`, `Two pages share a slug ("${slugs[twice]}").`);
    if (reserved >= 0) add(`pages[${reserved}].slug`, 'The slugs "index" and "404" are reserved (the home page has slug "", and 404.html is generated).');
    spec.pages.forEach((p, pi) => {
      const ids = new Set<string>();
      p.sections.forEach((s, si) => {
        const id = sectionId(s, si);
        if (ids.has(id)) add(`pages[${pi}].sections[${si}].id`, `Two sections on "${p.title}" share the id "${id}".`);
        ids.add(id);
        if (s.sample) sampleAt.add(`pages[${pi}].sections[${si}]`);
        if (!s.sample && unconnected(spec, s)) add(`pages[${pi}].sections[${si}]`, "A contact form needs contact.email or contact.formEndpoint (a static site cannot receive a message otherwise). Without either, mark the section sample: true: the form then says that it is not connected. Set form: false to show details only.");
        // A stock picture never stands for a real person of the business (E-736).
        if (s.type === "team") s.items.forEach((m, mi) => { if (m.image && o.stock?.has(m.image.src.replace(/^\.?\//, ""))) add(`pages[${pi}].sections[${si}].items[${mi}].image`, `${m.image.src} is a stock picture (assets/img/credits.json): it cannot show ${m.name}. Use their real photograph or none.`); });
        if (s.type === "html") { const bad = htmlProblem(s.html); if (bad) add(`pages[${pi}].sections[${si}].html`, `An html section ${bad}`); }
      });
      // Link targets on this page.
      const known = new Set(spec.pages.map((q) => pageFile(q.slug)));
      p.sections.forEach((s, si) => {
        const links: Array<[string, string]> = (s.actions ?? []).map((a, i) => [`actions[${i}]`, a.href]);
        if (s.type === "cta") links.push(["action", s.action.href]);
        if (s.type === "pricing") links.push(...s.plans.flatMap((pl, i): Array<[string, string]> => (pl.cta ? [[`plans[${i}].cta`, pl.cta.href]] : [])));
        for (const [where, h] of links) badLink(known, h, `pages[${pi}].sections[${si}].${where}.href`, add);
      });
    });
    const files = new Set(spec.pages.map((q) => pageFile(q.slug)));
    if (spec.headerAction) badLink(files, spec.headerAction.href, "headerAction.href", add);
    (spec.footer?.links ?? []).forEach((l, i) => badLink(files, l.href, `footer.links[${i}].href`, add));
  } else {
    const slugs = spec.views.map((v) => v.slug);
    if (new Set(slugs).size !== slugs.length) add("views", "Two views share a slug.");
    // A view's markup goes into the page exactly like an html section: the same rules (E-741).
    spec.views.forEach((v, vi) => { const bad = htmlProblem(v.html); if (bad) add(`views[${vi}].html`, `A view's html ${bad}`); });
  }
  // Contact facts: where they came from (E-897). A model made up a phone number, an address and opening hours and the check
  // called the site publish-ready; patterns cannot tell a true fact from a false one, so the spec has to say who gave it.
  const k = spec.contact;
  if (k?.source === "sample") sampleAt.add("contact");
  if (k && (k.email || k.phone || k.address || k.hours?.length)) {
    if (!k.source) add("contact.source", 'Say where the contact details come from: contact.source "owner" (the owner wrote them in the request), "research" (read on the business\'s own real page; add contact.sourceUrl) or "sample" (you made them up as an example: the site shows a Sample content notice and is not publish-ready). Never invent a phone number, address or hours and call them the owner\'s.');
    else if (k.source === "research" && !k.sourceUrl) add("contact.sourceUrl", 'contact.source "research" needs contact.sourceUrl: the page the details were read from.');
    if (k.source === "sample" && k.email && !exampleDomain(k.email)) add("contact.email", `A sample email must be on a reserved example domain (hello@example.com), not "${k.email}": a made-up address on a real domain can reach a real company.`);
    if (k.source !== "sample" && k.phone && inventedPhone(k.phone) && !owner?.phone(k.phone)) add("contact.phone", `The phone number "${k.phone}" looks made up (an example or fictional number). Use the real one from the owner, or set contact.source to "sample".`);
  }
  // Pictures: they must exist, and say what they show.
  const images: Array<[string, { src: string; alt: string }]> = [];
  const walk = (v: unknown, at: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
    else if (v && typeof v === "object") {
      const o2 = v as Record<string, unknown>;
      if (typeof o2.src === "string" && typeof o2.alt === "string") images.push([at, o2 as { src: string; alt: string }]);
      for (const [k, x] of Object.entries(o2)) walk(x, at ? `${at}.${k}` : k);
    }
  };
  walk(spec, "");
  for (const [at, img] of images) {
    if (/^[a-z][a-z0-9+.-]*:|^\/\/|\.\.[\\/]/i.test(img.src) || img.src.startsWith("/")) add(at, `Picture ${img.src}: use a path inside the site folder (images/name.jpg); no web addresses, no "..".`);
    else if (o.fileExists && !o.fileExists(img.src)) add(at, `Picture ${img.src} does not exist in the site folder. Save it there first (workspace_write or an image tool) or leave the picture out.`);
    if (!img.alt.trim() && !/(?:^|\.)(?:decor\w*|bg|background)\b/i.test(at)) add(at, `Picture ${img.src} has no alt text. Say what it shows (empty alt only for pure decoration).`);
  }
  // Placeholder text, outside sections marked as sample.
  for (const [at, s] of strings(spec, "")) {
    const inSample = [...sampleAt].some((p) => at.startsWith(p));
    if (inSample) continue;
    const found = unfinished(s, owner).find((x) => !x.fact || !at.endsWith(".hint"));
    if (found) add(at, `${found.what} ("${found.words}"). Use the owner's real facts, or mark the section sample: true.`);
  }
  return out;
}

function badLink(known: Set<string>, href: string, at: string, add: (at: string, m: string) => void): void {
  if (!safeHref(href)) { add(at, `The link "${href.slice(0, 60)}" is not allowed (use a page like about.html, #section, mailto:, tel: or https://).`); return; }
  if (/^(?:https:|mailto:|tel:|#)/.test(href) || href === "") return;
  const file = href.replace(/^\.?\//, "").replace(/#.*$/, "");
  const target = file === "" || file === "/" ? "index.html" : file.endsWith("/") ? `${file}index.html` : file;
  if (!known.has(target) && !/\.[a-z0-9]{2,5}$/i.test(target)) add(at, `The link "${href}" goes to no page of this site (pages: ${[...known].join(", ")}).`);
  else if (!known.has(target) && target.endsWith(".html")) add(at, `The link "${href}" goes to no page of this site (pages: ${[...known].join(", ")}).`);
}

/**
 * What a build offers that a later build must not lose by accident (E-881, found live: a model removed the wholesale form to
 * get past a markup rule and then said the form was there). Pages by file name, and the pages that hold a form: a contact
 * section with its form on, or markup with a <form>.
 */
export interface Features { pages: string[]; forms: string[] }
/** Forms to fill in inside markup: a search box (role=search) is not one. */
const countForms = (html: string): number => (html.match(/<\s*form\b(?![^>]*role\s*=\s*["']?search)/gi) ?? []).length;
export function featuresOf(spec: Spec): Features {
  if (spec.kind === "app") {
    const views = spec.views.map((v) => v.slug || "home");
    const forms = spec.views.flatMap((v) => Array<string>(countForms(String((v as { html?: unknown }).html ?? ""))).fill(v.slug || "home"));
    return { pages: views, forms };
  }
  const pages = spec.pages.map((p) => pageFile(p.slug));
  const forms = spec.pages.flatMap((p) => Array<string>(p.sections.reduce((n, x) => n + (x.type === "contact" && (x as { form?: boolean }).form !== false ? 1 : x.type === "html" ? countForms(String((x as { html?: unknown }).html ?? "")) : 0), 0)).fill(pageFile(p.slug)));
  return { pages, forms };
}
/** What `before` had that `after` lacks. A form that moved to another page is not lost. */
export function lostFeatures(before: Features, after: Features): string[] {
  const out: string[] = [];
  for (const p of before.pages) if (!after.pages.includes(p)) out.push(`the page ${p}`);
  if (before.forms.length > after.forms.length) out.push(`a form (it was on ${before.forms.join(", ")}; the new build has ${after.forms.length === 0 ? "none" : `${after.forms.length} on ${after.forms.join(", ")}`})`);
  return out;
}
