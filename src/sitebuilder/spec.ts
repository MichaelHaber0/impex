// What the model hands the site builder (ADR-0245): a structured description of a site or app, not HTML. The renderer
// owns structure, accessibility, security headers and responsive layout; the model owns the words and the facts. The
// spec is checked before anything is written: placeholder text, unknown links, bad addresses and pictures without alt
// text come back as plain errors the model fixes, so they never reach a page.
import { z } from "zod";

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

const action = z.object({ label: text(40), href: text(300), style: z.enum(["primary", "secondary", "accent"]).optional() }).strict();
const base = { id: z.string().regex(slugRe).max(40).optional(), title: text(120).optional(), sample: z.boolean().optional().describe("true when the content is an example the owner has not given: it is shown with a visible 'Sample content' notice and the site is not publish-ready.") };

export const sectionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hero"), ...base, eyebrow: text(60).optional(), text: text(400).optional(), actions: z.array(action).max(3).optional(), image: imageSchema.optional(), layout: z.enum(["center", "split"]).optional() }).strict(),
  z.object({ type: z.literal("features"), ...base, intro: text(400).optional(), items: z.array(z.object({ title: text(80), text: text(400), icon: z.string().max(4).optional() }).strict()).min(1).max(12) }).strict(),
  z.object({ type: z.literal("steps"), ...base, intro: text(400).optional(), items: z.array(z.object({ title: text(80), text: text(400) }).strict()).min(2).max(8) }).strict(),
  z.object({ type: z.literal("stats"), ...base, items: z.array(z.object({ value: text(20), label: text(80) }).strict()).min(2).max(6) }).strict(),
  z.object({ type: z.literal("pricing"), ...base, intro: text(400).optional(), plans: z.array(z.object({ name: text(40), price: text(30), period: text(20).optional(), features: z.array(text(120)).min(1).max(10), cta: action.optional(), featured: z.boolean().optional() }).strict()).min(1).max(4) }).strict(),
  z.object({ type: z.literal("testimonials"), ...base, items: z.array(z.object({ quote: text(500), name: text(60), role: text(80).optional() }).strict()).min(1).max(6) }).strict(),
  z.object({ type: z.literal("faq"), ...base, items: z.array(z.object({ q: text(200), a: text(1200) }).strict()).min(1).max(15) }).strict(),
  z.object({ type: z.literal("gallery"), ...base, images: z.array(imageSchema.extend({ caption: text(160).optional() }).strict()).min(1).max(24) }).strict(),
  z.object({ type: z.literal("cta"), ...base, text: text(300).optional(), action }).strict(),
  z.object({ type: z.literal("contact"), ...base, intro: text(400).optional(), form: z.boolean().optional().describe("A message form (needs contact.email or contact.formEndpoint). Default true."), submitLabel: text(30).optional() }).strict(),
  z.object({ type: z.literal("text"), ...base, body: text(8000).describe("Paragraphs separated by a blank line; a line starting with '- ' is a bullet, '## ' a sub-heading, '1. ' a numbered item.") }).strict(),
  z.object({ type: z.literal("team"), ...base, items: z.array(z.object({ name: text(60), role: text(80), bio: text(300).optional(), image: imageSchema.optional() }).strict()).min(1).max(12) }).strict(),
  z.object({ type: z.literal("list"), ...base, intro: text(400).optional(), items: z.array(z.object({ name: text(80), text: text(300).optional(), price: text(30).optional(), image: imageSchema.optional() }).strict()).min(1).max(60) }).strict(),
  z.object({ type: z.literal("info"), ...base, groups: z.array(z.object({ label: text(60), lines: z.array(text(160)).min(1).max(12) }).strict()).min(1).max(6) }).strict(),
  z.object({ type: z.literal("html"), ...base, html: text(20000).describe("Your own markup for a section the other types cannot express. No <script>, no style attribute (the security policy blocks both): use classes from the stylesheet or assets/custom.css.") }).strict(),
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
    return [`${name}: ${shapeOf({ type: "object", properties: rest, required: s.required ?? [] }).slice(2, -2)}`];
  });
}

export const pageSchema = z.object({
  slug: z.string().max(40).refine((s) => s === "" || slugRe.test(s), "lowercase words joined by '-', or empty for the home page"),
  title: text(80),
  description: text(200).optional().describe("The search-result description of the page (about 120 to 160 characters)."),
  nav: z.boolean().optional().describe("Show in the menu (default true)."),
  sections: z.array(sectionSchema).min(1).max(20),
}).strict();
export type Page = z.infer<typeof pageSchema>;

const contactSchema = z.object({
  email: z.string().email().max(120).optional(),
  phone: text(40).optional(),
  address: text(200).optional(),
  hours: z.array(text(80)).max(10).optional(),
  formEndpoint: z.string().url().startsWith("https://").max(300).optional().describe("An https address that receives the form (a free form service the owner has set up). Without it the form opens the visitor's email program."),
  source: z.enum(["owner", "research", "sample"]).optional().describe("Where the email, phone, address and hours come from (required when any is given): owner = the owner wrote them in the request; research = found on the business's own real page (give sourceUrl); sample = you made them up as an example (the site then shows a Sample content notice and is not publish-ready; a sample email must be on example.com). Never invent facts and call them the owner's."),
  sourceUrl: z.string().url().startsWith("https://").max(300).optional().describe("The page the details were read from, when source is research."),
}).strict();

const common = {
  name: text(80),
  tagline: text(160).optional(),
  description: text(300).optional(),
  lang: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).default("en"),
  baseUrl: z.string().url().startsWith("https://").max(200).optional().describe("The final address, when it is known: enables canonical links, the sitemap and social tags."),
  design: designSchema.optional(),
  contact: contactSchema.optional(),
  footer: z.object({
    text: text(300).optional(),
    links: z.array(z.object({ label: text(40), href: text(300) }).strict()).max(12).optional(),
  }).strict().optional(),
};

export const siteSchema = z.object({
  kind: z.literal("site").default("site"),
  ...common,
  headerAction: action.optional().describe("A button in the header (for example Book now)."),
  pages: z.array(pageSchema).min(1).max(14),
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

/**
 * What a model wrote in another form with one clear meaning, put in the form the schema has (E-1296): live, four builds were
 * refused for hours sent as one text, a home page called "index", `description` for an item's `text`, one button in `actions`
 * and `title`/`text` for an info group. Nothing is dropped or guessed: a field with two readings stays as it is and is refused.
 */
export function tidySpec(v: unknown): unknown {
  type Obj = Record<string, unknown>;
  const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
  const rename = (x: Obj, from: string, to: string): Obj => {
    if (typeof x[from] !== "string" || x[to] !== undefined) return x;
    const { [from]: said, ...rest } = x;
    return { ...rest, [to]: said };
  };
  const each = (x: unknown, f: (o: Obj) => Obj): unknown => (Array.isArray(x) ? x.map((e) => (isObj(e) ? f(e) : e)) : x);
  const lines = (t: string): string[] => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!isObj(v)) return v;
  const spec: Obj = { ...v };
  if (isObj(spec.contact) && typeof spec.contact.hours === "string" && spec.contact.hours.trim()) spec.contact = { ...spec.contact, hours: lines(spec.contact.hours) };
  if (!Array.isArray(spec.pages)) return spec;
  const home = spec.pages.some((p) => isObj(p) && p.slug === "");
  spec.pages = each(spec.pages, (p) => ({
    ...p,
    ...(!home && p.slug === "index" ? { slug: "" } : {}),
    ...(Array.isArray(p.sections) ? { sections: each(p.sections, (s) => {
      if (s.type === "features" || s.type === "steps" || s.type === "list") return { ...s, ...(s.items !== undefined ? { items: each(s.items, (it) => rename(it, "description", "text")) } : {}) };
      if (s.type === "cta" && s.action === undefined && Array.isArray(s.actions) && s.actions.length === 1) { const { actions, ...rest } = s; return { ...rest, action: (actions as unknown[])[0] }; }
      if (s.type === "info" && s.groups !== undefined) return { ...s, groups: each(s.groups, (g) => {
        const named = rename(g, "title", "label");
        if (named.lines !== undefined || typeof named.text !== "string") return named;
        const { text: said, ...rest } = named;
        return { ...rest, lines: lines(said as string) };
      }) };
      return s;
    }) } : {}),
  }));
  return spec;
}

/** The schema is chosen by `kind` before parsing, so an error names the real problem and not "Invalid input" (a union hides every issue). */
export const specSchema = {
  safeParse: (v: unknown) => ((v && typeof v === "object" && (v as { kind?: unknown }).kind === "app") ? appSchema.safeParse(v) : siteSchema.safeParse(v)),
  parse: (v: unknown): AppSpec | SiteSpec => ((v && typeof v === "object" && (v as { kind?: unknown }).kind === "app") ? appSchema.parse(v) : siteSchema.parse(v)),
};
export type SiteSpec = z.infer<typeof siteSchema>;
export type AppSpec = z.infer<typeof appSchema>;
export type Spec = SiteSpec | AppSpec;

// ------------------------------------------------------------------ checks that need the whole spec

const PLACEHOLDERS: Array<[RegExp, string]> = [
  [/\blorem ipsum\b|\bdolor sit amet\b/i, "Lorem ipsum"],
  [/\[(?:insert|your|company|client|name|address|phone|email|business)[^\]\n]{0,40}\]/i, "a bracketed field such as [Your name]"],
  [/\b(?:your|company|business) (?:name|text|tagline|logo|address) here\b|\binsert (?:text|content|image|logo|copy) here\b|\bplaceholder\b/i, "placeholder wording"],
  [/\b(?:123 main st|1234 main street|555-?(?:01\d\d|1234|0100))\b/i, "an invented address or phone number"],
  [/\b(?:john|jane) (?:doe|smith)\b/i, "an invented person (John Doe)"],
  [/\bexample\.(?:com|org|net)\b/i, "an example.com address"],
  [/\b(?:xxx[- ]xxx|000[- ]0000|\(?555\)? ?555)/i, "an invented phone number"],
];
/** A number that is an example, not a line: the reserved fictional 555-01xx range, a 555 exchange, a counted run of digits. */
export const inventedPhone = (phone: string): boolean => {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (d.length === 10 && /^555/.test(d.slice(3))) return true;
  if (d.length === 7 && /^555/.test(d)) return true;
  return /^(?:123456789\d?|1234567|0123456789|9876543210|0000000|1111111|0{3,}|(\d)\1{6,})$/.test(d) || /1234567/.test(d);
};
/** An address on a domain nobody owns: example.com/org/net, .test, .example, .invalid, .localhost. */
export const exampleDomain = (email: string): boolean => /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|[a-z0-9-]+\.(?:test|example|invalid|localhost)|example|test|invalid|localhost)$/i.test(email.trim());
export const placeholderIn = (s: string): string | undefined => PLACEHOLDERS.find(([re]) => re.test(s))?.[1];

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
  if (/[\s"'\/]style\s*=/i.test(html)) return "may not hold style attributes (the security policy blocks them). Use classes and assets/custom.css.";
  if (/[\s"'\/]on[a-z]+\s*=/i.test(html)) return "may not hold on* handlers such as onclick (the security policy blocks them). Attach them in assets/main.js with addEventListener (or App.on).";
  if (/[\s"'\/]data-impex-/i.test(html)) return "may not use data-impex-* attributes (they mark what the builder generated).";
  if (/<\s*(?:iframe|object|embed|base|frame)\b|http-equiv/i.test(html)) return "may not hold iframe, object, embed, base or meta refresh elements.";
  const attr = /([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (let m: RegExpExecArray | null; (m = attr.exec(html));) {
    const v = m[2] ?? m[3] ?? m[4] ?? "";
    if (/^(?:href|src|action|formaction|xlink:href|poster|data|srcdoc|background|cite|ping)$/i.test(m[1]!) && scriptUrl(v)) return `may not hold javascript: links (found in ${m[1]}, also when written with character references or spaces). Use a real address or a button with code in assets/main.js.`;
  }
  return undefined;
}

export const pageFile = (slug: string): string => (slug === "" ? "index.html" : `${slug}.html`);
export const sectionId = (s: Section, i: number): string => s.id ?? `${s.type}-${i + 1}`;

export interface SpecProblem { at: string; message: string }

/** Everything wrong with a parsed spec that the schema alone cannot say. Empty means it can be built. */
export function specProblems(spec: Spec, o: { fileExists?: (rel: string) => boolean; /** Pictures recorded as stock (assets/img/credits.json). */ stock?: Set<string> } = {}): SpecProblem[] {
  const out: SpecProblem[] = [];
  const add = (at: string, message: string) => out.push({ at, message });
  const sampleAt = new Set<string>();
  if (spec.kind === "site") {
    const slugs = spec.pages.map((p) => p.slug);
    if (!slugs.includes("")) add("pages", 'One page needs slug "" (the home page).');
    if (new Set(slugs).size !== slugs.length) add("pages", "Two pages share a slug.");
    if (slugs.some((x) => x === "index" || x === "404")) add("pages", 'The slugs "index" and "404" are reserved (the home page has slug "", and 404.html is generated).');
    spec.pages.forEach((p, pi) => {
      const ids = new Set<string>();
      p.sections.forEach((s, si) => {
        const id = sectionId(s, si);
        if (ids.has(id)) add(`pages[${pi}].sections[${si}]`, `Two sections on "${p.title}" share the id "${id}".`);
        ids.add(id);
        if (s.sample) sampleAt.add(`pages[${pi}].sections[${si}]`);
        if (s.type === "contact" && s.form !== false && !spec.contact?.email && !spec.contact?.formEndpoint) add(`pages[${pi}].sections[${si}]`, "A contact form needs contact.email or contact.formEndpoint (a static site cannot receive a message otherwise). Set form: false to show details only.");
        // A stock picture never stands for a real person of the business (E-736).
        if (s.type === "team") s.items.forEach((m, mi) => { if (m.image && o.stock?.has(m.image.src.replace(/^\.?\//, ""))) add(`pages[${pi}].sections[${si}].items[${mi}].image`, `${m.image.src} is a stock picture (assets/img/credits.json): it cannot show ${m.name}. Use their real photograph or none.`); });
        if (s.type === "html") { const bad = htmlProblem(s.html); if (bad) add(`pages[${pi}].sections[${si}]`, `An html section ${bad}`); }
      });
      // Link targets on this page.
      const known = new Set(spec.pages.map((q) => pageFile(q.slug)));
      p.sections.forEach((s, si) => {
        const links: string[] = [];
        if (s.type === "hero") links.push(...(s.actions ?? []).map((a) => a.href));
        if (s.type === "cta") links.push(s.action.href);
        if (s.type === "pricing") links.push(...s.plans.flatMap((pl) => (pl.cta ? [pl.cta.href] : [])));
        for (const h of links) badLink(spec, known, h, `pages[${pi}].sections[${si}]`, add);
      });
    });
    if (spec.headerAction) badLink(spec, new Set(spec.pages.map((q) => pageFile(q.slug))), spec.headerAction.href, "headerAction", add);
    for (const l of spec.footer?.links ?? []) badLink(spec, new Set(spec.pages.map((q) => pageFile(q.slug))), l.href, "footer.links", add);
  } else {
    const slugs = spec.views.map((v) => v.slug);
    if (new Set(slugs).size !== slugs.length) add("views", "Two views share a slug.");
    // A view's markup goes into the page exactly like an html section: the same rules (E-741).
    spec.views.forEach((v, vi) => { const bad = htmlProblem(v.html); if (bad) add(`views[${vi}]`, `A view's html ${bad}`); });
  }
  // Contact facts: where they came from (E-897). A model made up a phone number, an address and opening hours and the check
  // called the site publish-ready; patterns cannot tell a true fact from a false one, so the spec has to say who gave it.
  const k = spec.contact;
  if (k?.source === "sample") sampleAt.add("contact");
  if (k && (k.email || k.phone || k.address || k.hours?.length)) {
    if (!k.source) add("contact", 'Say where the contact details come from: contact.source "owner" (the owner wrote them in the request), "research" (read on the business\'s own real page; add contact.sourceUrl) or "sample" (you made them up as an example: the site shows a Sample content notice and is not publish-ready). Never invent a phone number, address or hours and call them the owner\'s.');
    else if (k.source === "research" && !k.sourceUrl) add("contact", 'contact.source "research" needs contact.sourceUrl: the page the details were read from.');
    if (k.source === "sample" && k.email && !exampleDomain(k.email)) add("contact.email", `A sample email must be on a reserved example domain (hello@example.com), not "${k.email}": a made-up address on a real domain can reach a real company.`);
    if (k.source !== "sample" && k.phone && inventedPhone(k.phone)) add("contact.phone", `The phone number "${k.phone}" looks made up (an example or fictional number). Use the real one from the owner, or set contact.source to "sample".`);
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
    const found = placeholderIn(s);
    if (found) add(at, `${found} ("${s.slice(0, 50)}"). Use the owner's real facts, or mark the section sample: true.`);
  }
  return out;
}

function badLink(spec: SiteSpec, known: Set<string>, href: string, at: string, add: (at: string, m: string) => void): void {
  if (!safeHref(href)) { add(at, `The link "${href.slice(0, 60)}" is not allowed (use a page like about.html, #section, mailto:, tel: or https://).`); return; }
  if (/^(?:https:|mailto:|tel:|#)/.test(href) || href === "") return;
  const file = href.replace(/^\.?\//, "").replace(/#.*$/, "");
  const target = file === "" || file === "/" ? "index.html" : file.endsWith("/") ? `${file}index.html` : file;
  if (!known.has(target) && !/\.[a-z0-9]{2,5}$/i.test(target)) add(at, `The link "${href}" goes to no page of this site (pages: ${[...known].join(", ")}).`);
  else if (!known.has(target) && target.endsWith(".html")) add(at, `The link "${href}" goes to no page of this site (pages: ${[...known].join(", ")}).`);
  void spec;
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
