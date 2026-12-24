// Spec to files (ADR-0245): semantic, accessible, responsive HTML with no external requests and no inline styles or
// scripts, so one strict content security policy fits (`_headers`). Everything a visitor sees is escaped here; the model
// never writes markup except in an explicit `html` section, which the spec check restricts. Deterministic: the same spec
// gives the same files (the year comes from `now`).
import { designTokens, heroArt, stylesheet, type Tokens } from "./design.ts";
import type { Credit } from "./images.ts";
import { BOLD, ITALIC, LINK, plainWords, STRONG } from "./words.ts";
import { hasForm, markupTargets, pageFile, plainAddress, safeHref, sectionId, unconnected, type AppSpec, type FormField, type Page, type Section, type SiteSpec, type Spec } from "./spec.ts";

export interface Rendered {
  /** Every generated file, by path inside the site folder. They are rewritten on every build. */
  files: Map<string, string>;
  /** Files written only when missing: the model's own code and styles live there and are never overwritten. */
  starters: Map<string, string>;
  tokens: Tokens;
  pages: Array<{ file: string; title: string }>;
  sample: string[];
  notes: string[];
}

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const unesc = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");

/** Inline markup of already-escaped text: **bold**, *italic*, [label](address). */
function inline(escaped: string): string {
  return escaped
    .replace(LINK, (_m, label: string, href: string) => (safeHref(unesc(href)) ? `<a href="${href}">${label}</a>` : label))
    .replace(BOLD, "<strong>$1</strong>")
    .replace(STRONG, "<strong>$1</strong>")
    .replace(ITALIC, "<em>$1</em>");
}
export const rich = (s: string): string => inline(esc(s));

/** The heading of a part of a section: one level below the section's title, or in its place where there is none (E-1970). It looks the same. */
const small = (under: boolean, inner: string, attrs = ""): string => (under ? `<h3${attrs}>${inner}</h3>` : `<h2 class="h3"${attrs}>${inner}</h2>`);

const HEAD = /^\s{0,3}#{1,6}\s+(?=\S)/, BULLET = /^\s{0,3}[-*+\u2022]\s+(?=\S)/, NUMBER = /^\s{0,3}\d{1,3}[.)]\s+(?=\S)/;
/** A body of paragraphs, bullets, numbered items and "## " sub-headings (`under` a title or not). */
export function markdownLite(body: string, under = true): string {
  const out: string[] = [];
  for (const block of body.split(/\n{2,}/)) {
    const lines = block.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*(?:-{3,}|\*{3,}|_{3,})$/.test(l));
    // One line with a number is a list only when it is its first entry: "2. floor, left" is an address.
    const numbered = (i: number): boolean => NUMBER.test(lines[i] ?? "") && (/^\s*1[.)]/.test(lines[i]!) || NUMBER.test(lines[i + 1] ?? "") || NUMBER.test(lines[i - 1] ?? ""));
    let i = 0;
    const list = (tag: string, mark: RegExp, is: (i: number) => boolean): void => {
      const items: string[] = [];
      while (i < lines.length && is(i)) items.push(`<li>${rich(lines[i++]!.replace(mark, ""))}</li>`);
      out.push(`<${tag}>${items.join("")}</${tag}>`);
    };
    while (i < lines.length) {
      if (HEAD.test(lines[i]!)) { out.push(small(under, rich(lines[i++]!.replace(HEAD, "")))); continue; }
      if (BULLET.test(lines[i]!)) { list("ul", BULLET, (n) => BULLET.test(lines[n]!)); continue; }
      if (numbered(i)) { list("ol", NUMBER, numbered); continue; }
      const para: string[] = [];
      do para.push(lines[i++]!); while (i < lines.length && !HEAD.test(lines[i]!) && !BULLET.test(lines[i]!) && !numbered(i));
      out.push(`<p>${rich(para.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}
/** A text of a card, a question or a quote: a paragraph, or what several lines of it are. */
const says = (s: string, cls = ""): string => {
  if (!/\n\s*\S/.test(s) && !BULLET.test(s) && !HEAD.test(s)) return `<p${cls}>${rich(s)}</p>`;
  const all = markdownLite(s);
  return cls ? `<div${cls}>${all}</div>` : all;
};

const href = (h: string): string => esc(h === "" ? "index.html" : h.replace(/^\.?\/(?!\/)/, "").replace(/^$/, "index.html"));

interface Image { src: string; alt: string; width: number; height: number }
const img = (i: Image, o: { eager?: boolean; cls?: string } = {}): string =>
  `<img${o.cls ? ` class="${o.cls}"` : ""} src="${esc(i.src)}" alt="${esc(i.alt)}" width="${i.width}" height="${i.height}"${o.eager ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}>`;

const btn = (a: { label: string; href: string; style?: string | undefined }, i = 0): string =>
  `<a class="btn${(a.style ?? (i === 0 ? "primary" : "secondary")) === "secondary" ? " btn-secondary" : a.style === "accent" ? " btn-accent" : ""}" href="${href(a.href)}">${esc(a.label)}</a>`;

/** What a page says at its top when nobody wrote a headline. "Home" is a word for the menu: a home page says what the site is (E-1971). */
function headline(spec: SiteSpec, page: Page): string {
  if (page.slug !== "" || (/\S\s+\S/.test(page.title.trim()) && !/^\W*(?:(?:the|our) )?(?:home|main|start|front|landing|index) ?page\W*$/i.test(page.title))) return page.title;
  const first = page.sections[0];
  return spec.tagline && first?.type === "hero" && first.text !== spec.tagline ? spec.tagline : spec.name;
}

interface Ctx { spec: SiteSpec; page: Page; tokens: Tokens; alt: { n: number }; sample: string[]; pageIndex: number }

function head(s: Section, id: string): string {
  const intro = "intro" in s && s.intro ? says(s.intro, ' class="lead"') : "";
  return s.title || intro ? `<div class="section-head">${s.title ? `<h2 id="${id}-title">${esc(s.title)}</h2>` : ""}${intro}</div>` : "";
}
const btns = (actions: ReadonlyArray<{ label: string; href: string; style?: string | undefined }> | undefined, before = 0): string => (actions?.length ? `<div class="btn-row">${actions.map((a, i) => btn(a, i + before)).join("")}</div>` : "");

function renderSection(s: Section, idx: number, c: Ctx): string {
  const id = sectionId(s, idx);
  const alt = c.alt.n++ % 2 === 1;
  const wrap = (inner: string, o: { cls?: string; plain?: boolean } = {}) => {
    const sample = s.sample ? `<p class="notice" role="note"><strong>Sample content.</strong> Replace this with real information before publishing.</p>` : "";
    return `<section class="${o.plain ? "" : "section"}${alt && !o.plain ? " section-alt" : ""}${o.cls ? ` ${o.cls}` : ""}" id="${id}"${s.sample ? " data-impex-sample" : ""}${s.title ? ` aria-labelledby="${id}-title"` : ""}>\n<div class="wrap">${sample}\n${inner}${"actions" in s ? btns(s.actions) : ""}\n</div>\n</section>`;
  };
  const h = () => head(s, id), sub = (inner: string) => small(s.title !== undefined, inner);
  switch (s.type) {
    case "hero": {
      c.alt.n--;
      const image = s.image ?? undefined;
      const split = (s.layout ?? "split") === "split";
      const media = split ? `<div class="hero-media">${image ? img(image, { eager: true }) : `<img src="assets/hero.svg" alt="" width="600" height="420" fetchpriority="high">`}</div>` : "";
      const actions = btns(s.actions);
      return `<section class="hero ${split ? "hero-split" : "center"}" id="${id}"${s.sample ? " data-impex-sample" : ""} aria-labelledby="${id}-title">\n<div class="wrap">${s.sample ? `<p class="notice" role="note"><strong>Sample content.</strong> Replace this with real information before publishing.</p>` : ""}<div class="hero-grid"><div>${s.eyebrow ? `<span class="eyebrow">${esc(s.eyebrow)}</span>` : ""}<h1 id="${id}-title">${esc(s.title ?? headline(c.spec, c.page))}</h1>${s.text ? says(s.text, ' class="lead"') : ""}${actions}</div>${media}</div></div>\n</section>`;
    }
    case "features":
      return wrap(`${h()}<div class="grid">${s.items.map((it) => `<article class="card">${it.icon ? `<div class="icon" aria-hidden="true">${esc(it.icon)}</div>` : ""}${sub(esc(it.title))}${it.text ? says(it.text) : ""}</article>`).join("")}</div>`);
    case "steps":
      return wrap(`${h()}<ol class="steps">${s.items.map((it) => `<li>${sub(esc(it.title))}${it.text ? says(it.text) : ""}</li>`).join("")}</ol>`);
    case "stats":
      return wrap(`${h()}<dl class="stats">${s.items.map((it) => `<div class="stat"><dt>${esc(it.label)}</dt><dd>${esc(it.value)}</dd></div>`).join("")}</dl>`);
    case "pricing":
      return wrap(`${h()}<div class="grid">${s.plans.map((p) => `<article class="card plan${p.featured ? " plan-featured" : ""}">${p.featured ? `<span class="badge">Most popular</span>` : ""}${sub(esc(p.name))}${p.price || p.period ? `<p class="price">${[...(p.price ? [esc(p.price)] : []), ...(p.period ? [`<small>${esc(p.period)}</small>`] : [])].join(" ")}</p>` : ""}${p.features?.length ? `<ul>${p.features.map((f) => `<li>${rich(f)}</li>`).join("")}</ul>` : ""}${p.cta ? btn({ ...p.cta, style: p.cta.style ?? (p.featured ? "primary" : "secondary") }) : ""}</article>`).join("")}</div>`);
    case "testimonials":
      return wrap(`${h()}<div class="grid">${s.items.map((t) => `<figure class="card quote"><blockquote>${says(t.quote)}</blockquote>${t.name || t.role ? `<figcaption>${[t.name, t.role].flatMap((x) => (x ? [esc(x)] : [])).join(", ")}</figcaption>` : ""}</figure>`).join("")}</div>`);
    case "faq":
      return wrap(`${h()}<div class="faq">${s.items.map((q) => `<details><summary>${esc(q.q)}</summary>${says(q.a)}</details>`).join("")}</div>`);
    case "gallery":
      return wrap(`${h()}<div class="gallery">${s.images.map((g) => `<figure>${img(g)}${g.caption ? `<figcaption>${esc(g.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`);
    case "cta":
      c.alt.n--;
      return `<section class="section" id="${id}"${s.sample ? " data-impex-sample" : ""}${s.title ? ` aria-labelledby="${id}-title"` : ""}>\n<div class="wrap"><div class="cta-band">${s.sample ? `<p class="notice" role="note"><strong>Sample content.</strong> Replace this with real information before publishing.</p>` : ""}${s.title ? `<h2 id="${id}-title">${esc(s.title)}</h2>` : ""}${s.text ? says(s.text) : ""}${btns([s.action, ...(s.actions ?? [])])}</div></div>\n</section>`;
    case "contact": return wrap(`${h()}${contactBlock(s, c, id)}`);
    case "text": {
      const words = `${h()}<div class="prose">${markdownLite(s.body, s.title !== undefined)}</div>`;
      return wrap(s.image ? `<div class="beside"><div>${words}</div>${img(s.image)}</div>` : words);
    }
    case "team":
      return wrap(`${h()}<div class="grid">${s.items.map((p) => `<article class="card person">${p.image ? img(p.image) : ""}${sub(esc(p.name))}${p.role ? `<p class="muted">${esc(p.role)}</p>` : ""}${p.bio ? says(p.bio) : ""}</article>`).join("")}</div>`);
    case "list":
      return wrap(`${h()}<ul class="items">${s.items.map((it) => `<li><span class="name">${esc(it.name)}</span>${it.price ? `<span class="price">${esc(it.price)}</span>` : ""}${it.text ? says(it.text, ' class="desc"') : ""}${it.image ? img(it.image) : ""}</li>`).join("")}</ul>`);
    case "info":
      return wrap(`${h()}<div class="info">${s.groups.map((g) => `<dl><dt>${esc(g.label)}</dt>${g.lines.map((l) => `<dd>${rich(l)}</dd>`).join("")}</dl>`).join("")}</div>`);
    case "html":
      return wrap(`${h()}${s.html}`);
  }
}

/** A declared-sample contact value, marked so the page check knows it is the example the page says it is (E-899). */
const mark = (spec: Spec, html: string): string => (sampleContact(spec) ? `<span data-impex-sample>${html}</span>` : html);

const PLAIN_FORM: FormField[] = [{ label: "Your name", type: "text", required: true }, { label: "Your email", type: "email", required: true }, { label: "Message", type: "textarea", required: true }];
/** The name a field is sent under: "email" and "name" so a form service knows whom to answer, else its label, which is what the owner reads in the message. */
function fieldNames(fields: readonly FormField[]): string[] {
  const used = new Set<string>();
  return fields.map((f) => {
    const usual = f.type === "email" ? "email" : f.type === "textarea" && /^message$/i.test(f.label) ? "message" : /^(?:your |full |contact )?name$/i.test(f.label) ? "name" : f.label;
    let name = used.has(usual) ? f.label : usual;
    for (let n = 2; used.has(name); n++) name = `${f.label} ${n}`;
    used.add(name);
    return name;
  });
}
const COMPANY = /^(?:company|organi[sz]ation|business)$|\b(?:business|company|organi[sz]ation|cafe|café|restaurant|shop|firm) name\b/i;
function formField(f: FormField, name: string, id: string): string {
  const need = f.required ? " required" : "", hint = f.hint ? `<p class="hint" id="${id}-hint">${esc(f.hint)}</p>` : "", by = f.hint ? ` aria-describedby="${id}-hint"` : "";
  const label = `<label for="${id}">${esc(f.label)}</label>`, n = `name="${esc(name)}"`;
  const fills = f.type === "email" ? "email" : f.type === "tel" ? "tel" : f.type === "url" ? "url" : name === "name" ? "name" : COMPANY.test(f.label) ? "organization" : "";
  if (f.type === "checkbox") {
    const box = (text: string, i: number | undefined, value: string) => `<div class="check"><input id="${id}${i === undefined ? "" : `-${i + 1}`}" ${n} type="checkbox" value="${esc(value)}"${i === undefined ? need + by : ""}><label for="${id}${i === undefined ? "" : `-${i + 1}`}">${esc(text)}</label></div>`;
    return f.options ? `<fieldset class="field"${by}><legend>${esc(f.label)}</legend>${f.options.map((x, i) => box(x, i, x)).join("")}${hint}</fieldset>` : `${box(f.label, undefined, "yes")}${hint}`;
  }
  const control = f.type === "textarea" ? `<textarea id="${id}" ${n}${need}${by}></textarea>`
    : f.type === "select" ? `<select id="${id}" ${n}${need}${by}><option value="">Please choose</option>${(f.options ?? []).map((x) => `<option>${esc(x)}</option>`).join("")}</select>`
    : `<input id="${id}" ${n} type="${f.type}"${fills ? ` autocomplete="${fills}"` : ""}${f.type === "number" ? ' min="0" step="any"' : ""}${need}${by}>`;
  return `<div class="field">${label}${control}${hint}</div>`;
}

/** Where a form goes that nobody has given an address for: it can be filled in and tried, and says that it reaches nobody (E-1413). */
const NOBODY = "mailto:hello@example.com";
function contactBlock(s: Extract<Section, { type: "contact" }>, c: Ctx, id: string): string {
  const k = c.spec.contact ?? {};
  const details: string[] = [];
  if (k.email) details.push(`<dt>Email</dt><dd>${mark(c.spec, `<a href="mailto:${esc(k.email)}">${esc(k.email)}</a>`)}</dd>`);
  if (k.phone) details.push(`<dt>Phone</dt><dd>${mark(c.spec, `<a href="tel:${esc(k.phone.replace(/[^+\d]/g, ""))}">${esc(k.phone)}</a>`)}</dd>`);
  if (k.address) details.push(`<dt>Address</dt><dd>${mark(c.spec, esc(k.address))}</dd>`);
  if (k.hours?.length) details.push(`<dt>Hours</dt>${k.hours.map((x) => `<dd>${mark(c.spec, esc(x))}</dd>`).join("")}`);
  const list = details.length ? `<dl class="info">${details.join("")}</dl>` : "";
  if (!hasForm(s)) return `<div class="prose">${list}</div>`;
  const nobody = unconnected(c.spec, s), post = k.formEndpoint ? `method="post" action="${esc(k.formEndpoint)}"` : `method="post" action="${nobody ? NOBODY : `mailto:${esc(k.email!)}`}" enctype="text/plain"`;
  const fields = s.fields ?? PLAIN_FORM, names = fieldNames(fields), usual = ["name", "email", "message"];
  const form = `<form class="form" data-impex-form="contact" ${post} aria-labelledby="${id}-form-title">
${small(s.title !== undefined, esc(s.formTitle ?? "Send a message"), ` id="${id}-form-title"`)}
${fields.map((f, i) => formField(f, names[i]!, `${id}-${s.fields ? `field-${i + 1}` : usual[i]}`)).join("\n")}
<div><button class="btn" type="submit">${esc(s.submitLabel ?? "Send message")}</button></div>
${s.formNote ? `<p class="hint">${rich(s.formNote)}</p>` : ""}${nobody ? `<p class="hint"><strong>This form is not connected yet:</strong> nothing sent here reaches anybody.</p>` : k.formEndpoint ? "" : `<p class="hint">This opens your email program with the message ready to send.</p>`}
</form>`;
  return `<div class="grid">${list ? `<div>${list}</div>` : ""}<div>${form}</div></div>`;
}

/** What a browser tab and a search result show: whole words, never cut in the middle (E-1408). */
function title(spec: Spec, p: { title: string }, home: boolean): string {
  if (!home) return esc(p.title.toLowerCase().includes(spec.name.toLowerCase()) ? p.title : `${p.title} | ${spec.name}`);
  const fits = (t: string) => `${spec.name}: ${t}`.length <= 70;
  let said = spec.tagline ?? "";
  // As much of the tagline as fits, up to where a thought ends.
  while (said && !fits(said)) { const at = Math.max(...[", ", "; ", ". ", " - ", " \u2013 ", " \u2014 "].map((x) => said.lastIndexOf(x))); said = at > 0 ? said.slice(0, at) : ""; }
  return esc(said ? `${spec.name}: ${said}` : spec.name);
}

function shell(spec: Spec, t: Tokens, o: { page: string; pageTitle: string; description: string; home: boolean; body: string; nav: string; headerAction?: string; extraHead?: string; ld?: string; bodyClass?: string; scripts?: string; noindex?: boolean; now: Date; footer: string }): string {
  const url = spec.baseUrl ? spec.baseUrl.replace(/\/$/, "") : undefined;
  const canonical = url ? `<link rel="canonical" href="${esc(`${url}/${o.page === "index.html" ? "" : o.page}`)}">` : "";
  const og = [`<meta property="og:title" content="${o.pageTitle}">`, `<meta property="og:description" content="${esc(o.description)}">`, `<meta property="og:type" content="website">`, `<meta property="og:site_name" content="${esc(spec.name)}">`, url ? `<meta property="og:url" content="${esc(`${url}/${o.page === "index.html" ? "" : o.page}`)}">` : ""].filter(Boolean).join("\n");
  const themeColor = t.scheme === "dark" ? t.dark.bg : t.light.bg;
  return `<!doctype html>
<html lang="${esc(spec.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.pageTitle}</title>
<meta name="description" content="${esc(o.description)}">
${o.noindex ? '<meta name="robots" content="noindex">\n' : ""}<meta name="theme-color" content="${themeColor}">
<meta name="color-scheme" content="${t.scheme === "auto" ? "light dark" : t.scheme}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
${canonical}
${og}
<link rel="stylesheet" href="assets/styles.css">
<link rel="stylesheet" href="assets/custom.css">
<script src="assets/site.js"></script>
${o.ld ?? ""}
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<div class="wrap bar">
<a class="brand" href="index.html"><span class="brand-mark" aria-hidden="true">${esc([...spec.name][0]!.toUpperCase())}</span><span>${esc(spec.name)}</span></a>
<button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
<nav class="nav" id="site-nav" aria-label="Main">${o.nav}</nav>
</div>
</header>
<main id="main"${o.bodyClass ? ` class="${o.bodyClass}"` : ""}>
${o.body}
</main>
${o.footer}
${o.scripts ?? ""}
</body>
</html>
`;
}

const SITE_JS = `// Menu button for small screens. Without JavaScript the menu is simply open.
document.documentElement.classList.add("js");
document.addEventListener("DOMContentLoaded", function () {
  var btn = document.querySelector(".menu-toggle");
  var nav = document.getElementById("site-nav");
  if (!btn || !nav) return;
  function set(open) { nav.classList.toggle("is-open", open); btn.setAttribute("aria-expanded", String(open)); }
  btn.addEventListener("click", function () { set(btn.getAttribute("aria-expanded") !== "true"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && btn.getAttribute("aria-expanded") === "true") { set(false); btn.focus(); } });
});
`;

function appJs(spec: AppSpec): string {
  const first = spec.views[0]!.slug;
  const ns = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
  return `// App shell: a hash router, a small store kept in this browser (localStorage) and a toast. Generated; rewritten by site_build.
// Your own code goes in assets/main.js, which site_build never overwrites. Use App.on(...) for events and App.store for data.
(function () {
  var NS = ${JSON.stringify(ns + ":")}, FIRST = ${JSON.stringify(first)};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(NS + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); return true; } catch (e) { toast("Could not save: this browser's storage is full or blocked."); return false; } },
    remove: function (k) { try { localStorage.removeItem(NS + k); } catch (e) { /* storage blocked */ } }
  };
  var timer;
  function toast(msg) { var t = $("#toast"); if (!t) return; t.textContent = msg; clearTimeout(timer); timer = setTimeout(function () { t.textContent = ""; }, 3500); }
  function on(type, selector, fn) { document.addEventListener(type, function (e) { var el = e.target && e.target.closest ? e.target.closest(selector) : null; if (el) fn(e, el); }); }
  function route() {
    var name = (location.hash.replace(/^#\\/?/, "") || FIRST).split("?")[0];
    var views = $$("[data-view]");
    if (!views.some(function (v) { return v.getAttribute("data-view") === name; })) name = FIRST;
    views.forEach(function (v) { v.hidden = v.getAttribute("data-view") !== name; });
    $$("[data-nav]").forEach(function (a) { if (a.getAttribute("data-nav") === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    var v = $('[data-view="' + name + '"]'), h = v && $("h1", v);
    if (h) document.title = h.textContent + " | " + ${JSON.stringify(spec.name)};
    document.dispatchEvent(new CustomEvent("app:view", { detail: { view: name } }));
  }
  window.App = { $: $, $$: $$, store: store, toast: toast, on: on, route: route };
  window.addEventListener("hashchange", route);
  document.addEventListener("DOMContentLoaded", route);
})();
`;
}

function pagesToNav(spec: SiteSpec, current: Page): string {
  const items = spec.pages.filter((p) => p.nav !== false).map((p) => `<li><a href="${pageFile(p.slug)}"${p.slug === current.slug ? ' aria-current="page"' : ""}>${esc(p.title)}</a></li>`);
  if (spec.headerAction) items.push(`<li>${btn(spec.headerAction)}</li>`);
  return `<ul>${items.join("")}</ul>`;
}

/** Contact details the builder was told are an example (E-897). */
const sampleContact = (spec: Spec): boolean => spec.contact?.source === "sample" && Boolean(spec.contact.email || spec.contact.phone || spec.contact.address || spec.contact.hours?.length);

function footerFor(spec: Spec, now: Date, pages?: Array<{ file: string; title: string }>, credits = false, example = false): string {
  const k = spec.contact ?? {};
  const examples = example ? `The business on this site is an example: its name, people, story, products${sampleContact(spec) ? ", prices and contact details" : " and prices"} are not real.` : sampleContact(spec) ? "The contact details on this site are examples." : "";
  const sampleNote = examples ? `<p class="notice" role="note"><strong>Sample content.</strong> ${examples} Replace them with the real ones before publishing.</p>` : "";
  const contact = [k.email ? `<li>${mark(spec, `<a href="mailto:${esc(k.email)}">${esc(k.email)}</a>`)}</li>` : "", k.phone ? `<li>${mark(spec, `<a href="tel:${esc(k.phone.replace(/[^+\d]/g, ""))}">${esc(k.phone)}</a>`)}</li>` : "", k.address ? `<li>${mark(spec, esc(k.address))}</li>` : ""].filter(Boolean).join("");
  const links = (spec.footer?.links ?? []).map((l) => `<li><a href="${href(l.href)}">${esc(l.label)}</a></li>`).join("");
  return `<footer class="site-footer">
<div class="wrap">
<div class="footer-grid">
<div><h2>${esc(spec.name)}</h2>${spec.tagline ? `<p>${esc(spec.tagline)}</p>` : ""}</div>
${pages ? `<nav aria-label="Pages"><h2>Pages</h2><ul>${pages.map((p) => `<li><a href="${p.file}">${esc(p.title)}</a></li>`).join("")}</ul></nav>` : ""}
${contact ? `<div><h2>Contact</h2><ul>${contact}</ul></div>` : ""}
${links ? `<nav aria-label="More"><h2>More</h2><ul>${links}</ul></nav>` : ""}
</div>
${sampleNote}
<p class="fine">${esc(spec.footer?.text ?? `\u00a9 ${now.getUTCFullYear()} ${spec.name}. All rights reserved.`)}${credits ? ` <a href="credits.html">Picture credits</a>` : ""}</p>
</div>
</footer>`;
}

function favicon(spec: Spec, t: Tokens): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${t.light.brand}"/><text x="32" y="44" text-anchor="middle" font-family="system-ui, sans-serif" font-size="36" font-weight="700" fill="${t.light.onBrand}">${esc([...spec.name][0]!.toUpperCase())}</text></svg>\n`;
}

/** The host's security headers: one strict policy (no inline script or style, nothing from other origins). */
export function headersFile(spec: Spec): string {
  const form = new Set<string>(["'self'"]);
  if (spec.contact?.email || (spec.kind === "site" && spec.pages.some((p) => p.sections.some((x) => unconnected(spec, x))))) form.add("mailto:");
  // The forms in the site's own markup, too: a header that lacks their address blocks them (E-1413).
  for (const to of [spec.contact?.formEndpoint, ...markupTargets(spec).map((t) => t.to)]) {
    if (to && plainAddress(to)) form.add(new URL(to).origin);
    else if (to && /^mailto:/i.test(to)) form.add("mailto:");
  }
  const csp = `default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'self'; form-action ${[...form].join(" ")}; frame-ancestors 'none'; object-src 'none'`;
  return `/*\n  Content-Security-Policy: ${csp}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()\n  X-Frame-Options: DENY\n`;
}

const STARTER_CSS = "/* Your own styles. site_build never overwrites this file; the generated stylesheet is assets/styles.css. Use the tokens (var(--brand), var(--space), ...). */\n";
const STARTER_SITE = "// Your own code for this site. site_build never overwrites this file. Every page loads it, so look first whether the element you want is on the page.\n";
const STARTER_MAIN = "// Your app's code. site_build never overwrites this file. App.store keeps data in this browser; views are in index.html.\n";

/** Every picture path a spec shows. */
export function specImages(spec: Spec): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") { const r = v as Record<string, unknown>; if (typeof r.src === "string" && typeof r.alt === "string") out.add(r.src.replace(/^\.?\//, "")); for (const x of Object.values(r)) walk(x); }
  };
  walk(spec);
  if (spec.kind === "app") for (const v of spec.views) for (const m of v.html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) out.add(m[1]!.replace(/^\.?\//, ""));
  return out;
}

/**
 * The credits page (E-736): every stock picture saved for this site, its author, licence and source. One no page shows yet is
 * named too: a page edited by hand may show it later, and then its licence asks for the credit (live run 1).
 */
function creditsBody(spec: Spec, credits: Credit[], shown: ReadonlySet<string>): string {
  // A link's own words say which picture it leads to; two pictures of one name are told apart by a number.
  const names = new Map<string, number>();
  const nameOf = (c: Credit) => { const n = (names.get(c.title) ?? 0) + 1; names.set(c.title, n); return n > 1 ? `${c.title} (${n})` : c.title; };
  // One fact per line: inline pieces side by side wrap onto a second line, which is harder to read.
  const item = (c: Credit) => `<li><p><strong>${esc(c.title)}</strong></p><p>By ${esc(c.author)}</p><p>Licence: <a href="${esc(c.licenceUrl || c.source)}">${esc(c.licenceName || c.licence)}</a></p><p>Source: <a href="${esc(c.source)}">${esc(nameOf(c))} on Wikimedia Commons</a></p>${shown.has(c.file) ? `<p>Shown as: ${esc(c.alt)}</p>` : ""}</li>`;
  return `<section class="section"><div class="wrap prose"><h1>Picture credits</h1>
<p>These pictures are stock photographs from Wikimedia Commons, used under the free licences named here. They are not photographs of ${esc(spec.name)}: they do not show its own premises, products or people.</p>
<ul>${credits.map(item).join("")}</ul>
<p>Pictures under a Creative Commons licence (CC BY, CC BY-SA) may be reused by anyone under the same licence, with the credit shown above.</p>
</div></section>`;
}

/** A small picture is shown at its own width at most: blown up it looks soft (live run 1: 480 px shown at 1,088). */
function smallPictures(spec: Spec): string {
  const widths = new Set<number>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") { const r = v as Record<string, unknown>; if (typeof r.src === "string" && typeof r.width === "number" && r.width > 0 && r.width < 900) widths.add(r.width); Object.values(r).forEach(walk); }
  };
  walk(spec);
  return [...widths].sort((a, b) => a - b).map((w) => `img[width="${w}"]{max-width:min(100%,${w}px);margin-inline:auto}\n`).join("");
}

export function renderSite(spec: Spec, o: { now?: Date; credits?: Credit[]; /** Nobody named this business (facts.ts): every page says that it is an example. */ example?: boolean } = {}): Rendered {
  const now = o.now ?? new Date();
  const shown = specImages(spec);
  const credits = (o.credits ?? []).filter((c) => /^https:\/\//.test(c.source));
  const used = credits.filter((c) => shown.has(c.file)), idle = credits.filter((c) => !shown.has(c.file));
  const credited = used.length > 0;
  const tokens = designTokens(spec.design ?? {});
  const files = new Map<string, string>();
  const starters = new Map<string, string>([["assets/custom.css", STARTER_CSS]]);
  const notes: string[] = [];
  if (idle.length) notes.push(`Saved but on no page yet: ${idle.slice(0, 6).map((c) => `${c.file} (${c.alt.slice(0, 60)})`).join(", ")}. Give a picture a place in the description, or leave it.`);
  const sample: string[] = [];
  const baseUrl = spec.baseUrl?.replace(/\/$/, "");
  files.set("assets/styles.css", stylesheet(tokens) + smallPictures(spec));
  files.set("assets/site.js", SITE_JS);
  files.set("favicon.svg", favicon(spec, tokens));
  files.set("_headers", headersFile(spec));
  const description = (d?: string) => d ?? spec.description ?? spec.tagline ?? `${spec.name}`;
  let pages: Rendered["pages"];

  if (spec.kind === "app") {
    starters.set("assets/main.js", STARTER_MAIN);
    files.set("assets/app.js", appJs(spec));
    pages = [{ file: "index.html", title: spec.name }];
    const nav = `<ul>${spec.views.map((v) => `<li><a href="#/${v.slug}" data-nav="${v.slug}">${esc(v.title)}</a></li>`).join("")}</ul>`;
    const body = `<div class="wrap section">\n${spec.views.map((v, i) => `<section data-view="${v.slug}" id="view-${v.slug}" aria-labelledby="view-${v.slug}-title"${i === 0 ? "" : " hidden"}>\n<h1 id="view-${v.slug}-title">${esc(v.title)}</h1>\n${v.html}\n</section>`).join("\n")}\n<noscript><p class="notice">This app needs JavaScript to run.</p></noscript>\n</div>\n<div id="toast" class="toast" role="status" aria-live="polite"></div>`;
    files.set("index.html", shell(spec, tokens, { page: "index.html", pageTitle: title(spec, { title: spec.name }, true), description: description(), home: true, body, nav, now, footer: footerFor(spec, now, undefined, credited), scripts: '<script src="assets/app.js"></script>\n<script src="assets/main.js"></script>' }));
    if (credited) files.set("credits.html", shell(spec, tokens, { page: "credits.html", pageTitle: esc(`Picture credits | ${spec.name}`), description: `Credits for the stock pictures on ${spec.name}.`, home: false, noindex: true, body: creditsBody(spec, credits, shown), nav: `<ul><li><a href="index.html">Back to ${esc(spec.name)}</a></li></ul>`, now, footer: footerFor(spec, now) }));
    files.set("404.html", shell(spec, tokens, { page: "404.html", pageTitle: esc(`Page not found | ${spec.name}`), description: "That page does not exist.", home: false, noindex: true, body: `<div class="wrap section"><h1>Page not found</h1><p><a href="index.html">Back to ${esc(spec.name)}</a></p></div>`, nav, now, footer: footerFor(spec, now) }));
    files.set("robots.txt", `User-agent: *\nAllow: /\n${baseUrl ? `Sitemap: ${baseUrl}/sitemap.xml\n` : ""}`);
    if (baseUrl) files.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>${esc(baseUrl)}/</loc></url>\n</urlset>\n`);
    return { files, starters, tokens, pages, sample, notes };
  }

  // The model is told to put its code there (instead of a <script> in an html section): the pages must load it (E-1402).
  starters.set("assets/main.js", STARTER_SITE);
  pages = spec.pages.map((p) => ({ file: pageFile(p.slug), title: p.title }));
  const isSample = sampleContact(spec);
  if (isSample) sample.push(`Contact details (${(["email", "phone", "address", "hours"] as const).filter((f) => spec.contact?.[f]?.length).join(", ")} made up as an example)`);
  spec.pages.forEach((page, pageIndex) => {
    const ctx: Ctx = { spec, page, tokens, alt: { n: 0 }, sample, pageIndex };
    const first = page.sections[0];
    const sections = page.sections.map((s, i) => {
      if (s.sample) sample.push(`${page.title}: ${s.title ?? s.type}`);
      return renderSection(s, i, ctx);
    });
    const needsH1 = first?.type !== "hero";
    const pageHead = needsH1 ? `<section class="section page-head" aria-label="Page title"><div class="wrap"><h1>${esc(headline(spec, page))}</h1>${page.description ? `<p class="lead">${rich(page.description)}</p>` : ""}</div></section>` : "";
    const ld: unknown[] = [];
    const hasLocal = Boolean(!isSample && (spec.contact?.address || spec.contact?.phone));
    if (page.slug === "") {
      ld.push({ "@context": "https://schema.org", "@type": hasLocal ? "LocalBusiness" : "Organization", name: spec.name, ...(baseUrl ? { url: baseUrl + "/" } : {}), ...(!isSample && spec.contact?.phone ? { telephone: spec.contact.phone } : {}), ...(!isSample && spec.contact?.email ? { email: spec.contact.email } : {}), ...(!isSample && spec.contact?.address ? { address: spec.contact.address } : {}) });
    }
    for (const s of page.sections) if (s.type === "faq") ld.push({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: s.items.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: plainWords(q.a).replace(/\s*\n\s*/g, " ") } })) });
    const ldHtml = ld.map((x) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, "\\u003c")}</script>`).join("\n");
    const file = pageFile(page.slug);
    files.set(file, shell(spec, tokens, {
      page: file, pageTitle: title(spec, page, page.slug === ""), description: description(page.description), home: page.slug === "",
      body: pageHead + sections.join("\n"), nav: pagesToNav(spec, page), now, ld: ldHtml, footer: footerFor(spec, now, pages, credited, o.example), scripts: '<script src="assets/main.js"></script>',
    }));
  });
  const nav404 = `<ul><li><a href="index.html">Home</a></li></ul>`;
  files.set("404.html", shell(spec, tokens, { page: "404.html", pageTitle: esc(`Page not found | ${spec.name}`), description: "That page does not exist.", home: false, noindex: true, body: `<section class="section"><div class="wrap"><h1>Page not found</h1><p>The page you wanted is not here. <a href="index.html">Go to the home page</a>.</p></div></section>`, nav: nav404, now, footer: footerFor(spec, now) }));
  if (credited) {
    files.set("credits.html", shell(spec, tokens, { page: "credits.html", pageTitle: esc(`Picture credits | ${spec.name}`), description: `Credits for the stock pictures on ${spec.name}.`, home: false, noindex: true, body: creditsBody(spec, credits, shown), nav: pagesToNav(spec, { slug: "\u0000credits", title: "", sections: [] } as unknown as Page), now, footer: footerFor(spec, now, pages, true) }));
    notes.push(`Picture credits: ${used.length} stock picture(s) from Wikimedia Commons are credited on credits.html (linked from every footer). They are not photographs of ${spec.name}.`);
  }
  // The hero's decorative art, in the palette (used by a hero with no picture of its own).
  files.set("assets/hero.svg", heroArt(spec.name, tokens) + "\n");
  files.set("robots.txt", `User-agent: *\nAllow: /\n${baseUrl ? `Sitemap: ${baseUrl}/sitemap.xml\n` : ""}`);
  if (baseUrl) files.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${spec.pages.map((p) => `<url><loc>${esc(baseUrl)}/${p.slug === "" ? "" : esc(pageFile(p.slug))}</loc></url>`).join("\n")}\n</urlset>\n`);
  else notes.push("No baseUrl: no sitemap, canonical links or social URLs yet (add baseUrl once the address is known).");
  return { files, starters, tokens, pages, sample, notes };
}
