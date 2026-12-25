// The site builder's building blocks without a browser: colours, design tokens, the spec, the renderer, the page reader,
// the file checks and the preview server. Each test fails on the behaviour it names; none touches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { contrast, ensureContrast, isHex, parseHex, readableOn } from "../../src/sitebuilder/colors.ts";
import { designTokens, MOODS, moodFromWords, stylesheet } from "../../src/sitebuilder/design.ts";
import { Findings, passes, count } from "../../src/sitebuilder/findings.ts";
import { parseHtml, byTag, textOf } from "../../src/sitebuilder/html.ts";
import { checkStatic, scanSite } from "../../src/sitebuilder/check-static.ts";
import { chooseStack, kindsFor, planSite } from "../../src/sitebuilder/kinds.ts";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { startPreview, parseHeaders } from "../../src/sitebuilder/serve.ts";
import { specProblems, specSchema } from "../../src/sitebuilder/spec.ts";
import { ALL, bistro, saas, todoApp } from "../fixtures/site-specs.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "site-core-"));
const NOW = new Date("2026-12-13T12:00:00Z");
function write(dir: string, files: Map<string, string>) { for (const [f, c] of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); } }
function built(spec = bistro()) { const dir = tmp(); const out = renderSite(spec, { now: NOW }); write(dir, out.files); write(dir, out.starters); return { dir, out }; }

// ---------------------------------------------------------------- colours and design

test("contrast follows the WCAG formula and ensureContrast reaches the target", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(Math.round(contrast("#777777", "#ffffff") * 100) / 100, 4.48);
  const fixed = ensureContrast("#9aa5b1", "#ffffff", 4.5);
  assert.ok(contrast(fixed, "#ffffff") >= 4.5, fixed);
  assert.deepEqual(parseHex("#abc"), parseHex("#aabbcc"));
  assert.equal(isHex("not a colour"), false);
  assert.ok(contrast(readableOn("#2a6fdb"), "#2a6fdb") >= 4.5);
});

test("E-1408: a page's title is whole words, never cut with dots, and names the site once", () => {
  const titles = (tagline: string, about = "About Northfield Coffee") => {
    const spec = specSchema.parse({ name: "Northfield Coffee", tagline, pages: ["", "about", "shop"].map((slug) => ({ slug, title: slug === "about" ? about : slug === "shop" ? "Shop" : "Home", sections: [{ type: "text", body: "We roast every Monday." }] })) });
    const { files } = renderSite(spec, { now: NOW });
    return ["index.html", "about.html", "shop.html"].map((f) => /<title>([^<]*)<\/title>/.exec(files.get(f)!)![1]);
  };
  assert.deepEqual(titles("Roasted on Mondays"), ["Northfield Coffee: Roasted on Mondays", "About Northfield Coffee", "Shop | Northfield Coffee"]);
  assert.equal(titles("Small-batch coffee roasted every Monday, packed the same day, and sent to cafes across the valley")[0], "Northfield Coffee: Small-batch coffee roasted every Monday");
  assert.equal(titles("Small-batch coffee that is roasted every single Monday for cafes across the whole valley")[0], "Northfield Coffee");
});

test("E-1408, live 2026-12-24: \"&\" in a title is one character: the builder's own title of 70 is not called too long", () => {
  const spec = specSchema.parse({ name: "Harbour & Lantern Coffee", tagline: "Small-batch coffee, roasted by hand in Leeds", pages: [{ slug: "", title: "Home", sections: [{ type: "text", body: "We roast every Monday & pack the same day." }] }] });
  const dir = tmp(), out = renderSite(spec, { now: NOW }); write(dir, out.files); write(dir, out.starters);
  assert.match(out.files.get("index.html")!, /<title>Harbour &amp; Lantern Coffee: Small-batch coffee, roasted by hand in Leeds<\/title>/);
  assert.deepEqual(ids(dir).list.filter((f) => f.id === "title-length").map((f) => f.message), []);
  assert.equal(textOf(byTag(parseHtml("<title>Salt &amp; Vinegar</title>"), "title")[0]!, new Set()), "Salt & Vinegar");
  assert.equal(textOf(byTag(parseHtml("<body><textarea>5 &lt; 6</textarea></body>"), "textarea")[0]!, new Set()), "5 < 6", "a browser reads both this way");
  assert.equal(textOf(byTag(parseHtml("<script>a &amp;&amp; b</script>"), "script")[0]!, new Set()), "a &amp;&amp; b", "a script is left as it is");
});

test("E-1970, live 2026-12-24: a section without a title of its own leaves out no heading level, whatever it holds", () => {
  // The builder's own page failed its own check on this, and the model spent minutes rewriting the page by hand.
  const picture = { src: "assets/a.jpg", alt: "A paper bag of coffee beans", width: 800, height: 600 };
  const kinds = [
    { type: "features", items: [{ title: "Fresh", text: "Roasted on Mondays." }] }, { type: "steps", items: [{ title: "Order", text: "By Sunday." }] }, { type: "pricing", plans: [{ name: "One bag", price: "$14" }] },
    { type: "team", items: [{ name: "The roasters", bio: "Two of us." }] }, { type: "text", body: "## Why we roast\n\nBecause we like it." }, { type: "contact" }, { type: "list", items: [{ name: "House blend", price: "$14", image: picture }] },
  ];
  const levels = (html: string) => [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
  for (const section of kinds) for (const title of [undefined, "What we do"]) {
    const spec = specSchema.parse({ name: "Harbour Lantern Coffee", contact: { email: "hello@harbourlantern.test", source: "owner" }, pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Coffee, roasted on Mondays" }, { ...section, ...(title ? { title } : {}) }] }] });
    const got = levels(/<main[^]*<\/main>/.exec(renderSite(spec, { now: NOW }).files.get("index.html")!)![0]);
    assert.ok(got.every((n, i) => i === 0 || n <= got[i - 1]! + 1), `${section.type} ${title ? "with" : "without"} a title: ${got}`);
    if (title && got.length > 2) assert.deepEqual(got, [1, 2, 3], `${section.type}: what stands under a title stays under it`);
  }
  assert.match(renderSite(bistro(), { now: NOW }).files.get("assets/styles.css")!, /h3,\.h3\{font-size:var\(--t-md\)\}/, "it looks as before");
});

test("E-1971, live 2026-12-24: a home page never has \"Home\" as its headline", () => {
  const h1 = (page: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    const spec = specSchema.parse({ name: "Harbour Lantern Coffee", ...more, pages: [{ slug: "", title: "Home", ...page }, { slug: "shop", title: "Shop", sections: [{ type: "hero", text: "Three coffees." }] }] });
    const { files } = renderSite(spec, { now: NOW });
    assert.match(files.get("shop.html")!, /<h1[^>]*>Shop<\/h1>/);
    if (page.title === undefined) assert.match(files.get("index.html")!, /<a href="index.html" aria-current="page">Home<\/a>/, "the menu still says so");
    return /<h1[^>]*>([^<]*)<\/h1>/.exec(files.get("index.html")!)![1];
  };
  const hero = { sections: [{ type: "hero", text: "We roast small batches." }] }, tagline = "Small-batch coffee, roasted by the harbour";
  assert.equal(h1(hero, { tagline }), tagline);
  assert.equal(h1(hero), "Harbour Lantern Coffee");
  assert.equal(h1({ sections: [{ type: "hero", text: tagline }] }, { tagline }), "Harbour Lantern Coffee", "not the same words twice");
  assert.equal(h1({ sections: [{ type: "hero", title: "Good morning", text: "x" }] }, { tagline }), "Good morning");
  assert.equal(h1({ sections: [{ type: "text", body: "We roast." }] }, { tagline }), "Harbour Lantern Coffee", "a page without a hero");
  assert.equal(h1({ title: "Coffee from the old harbour", ...hero }, { tagline }), "Coffee from the old harbour", "a title that says something is kept");
  for (const title of ["Home Page", "Main page", "Start Page", "Our Home Page"]) assert.equal(h1({ title, ...hero }, { tagline }), tagline, `"${title}" is a word for the menu too`);
});

test("every mood, with any brand colour and scheme, yields text pairs that meet WCAG AA in light and dark", () => {
  const brands = [undefined, "#ff0000", "#ffee00", "#00ff88", "#111111", "#ffffff", "#7a00ff", "#e0e0e0"];
  for (const mood of MOODS) for (const brand of brands) {
    const t = designTokens({ mood, ...(brand ? { brand } : {}) });
    assert.ok(t.pairs.length >= 10, "pairs are listed");
    for (const p of t.pairs) assert.ok(p.ratio >= p.min - 0.001, `${mood} ${brand ?? "-"} ${p.scheme} ${p.name}: ${p.ratio} < ${p.min}`);
  }
});

test("the stylesheet has no external request, no gradient behind text, a reduced-motion rule and a dark scheme", () => {
  const css = stylesheet(designTokens({ mood: "bold" }));
  assert.doesNotMatch(css, /url\(\s*["']?https?:/i);
  assert.doesNotMatch(css, /@import/i);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /:focus-visible/);
});

test("a mood is guessed from the words of the request", () => {
  assert.equal(moodFromWords("a playful site for a kids' party shop"), "playful");
  assert.ok(MOODS.includes(moodFromWords("law firm")));
});

// ---------------------------------------------------------------- planning

test("site_plan picks what a kind of site needs and never a paid stack", () => {
  assert.ok(kindsFor("a website for my restaurant with a menu").some((k) => k.id === "restaurant"));
  assert.ok(kindsFor("an online shop that sells candles").some((k) => k.id === "shop"));
  const plan = planSite("a landing page for my SaaS invoice tool with pricing");
  assert.ok(plan.kind === "saas" || plan.alsoLike.includes("saas"), JSON.stringify([plan.kind, plan.alsoLike]));
  assert.ok(["static", "static+free-backend", "framework"].includes(chooseStack("a todo app that saves in the browser").choice));
  assert.doesNotMatch(JSON.stringify(plan), /\$\d|paid plan|subscription required/i);
});

// ---------------------------------------------------------------- the spec

test("a spec is refused for invented facts, dead links, missing pictures and a form with nowhere to go", () => {
  const spec = specSchema.parse({
    name: "Acme", contact: {},
    pages: [{ slug: "", title: "Home", sections: [
      { type: "hero", title: "Lorem ipsum dolor", actions: [{ label: "Go", href: "nowhere.html" }], image: { src: "images/none.jpg", alt: "", width: 100, height: 100 } },
      { type: "contact", title: "Write" },
      { type: "text", title: "About", body: "Call John Doe on 555-0100 or write to a@example.com" },
    ] }],
  });
  const text = specProblems(spec, { fileExists: () => false }).map((p) => p.message).join("\n").toLowerCase();
  assert.match(text, /lorem/);
  assert.match(text, /nowhere\.html|link/);
  assert.match(text, /none\.jpg|picture|image/);
  assert.match(text, /form|email/);
  assert.match(text, /john doe|invented/);
});

test("a sample section is allowed to hold example words, and says so on the page", () => {
  const spec = specSchema.parse({ name: "Acme", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Welcome to Acme" }, { type: "testimonials", sample: true, items: [{ quote: "Great service, truly.", name: "A. Customer" }] }] }] });
  assert.deepEqual(specProblems(spec), []);
  const out = renderSite(spec, { now: NOW });
  assert.ok(out.sample.length > 0);
  assert.match(out.files.get("index.html")!, /Sample content/);
});

test("duplicate slugs and a missing home page are named", () => {
  const spec = specSchema.parse({ name: "X", pages: [{ slug: "a", title: "A", sections: [{ type: "text", body: "hello there" }] }, { slug: "a", title: "B", sections: [{ type: "text", body: "hello there" }] }] });
  const text = specProblems(spec).map((p) => p.message).join(" ");
  assert.match(text, /home page/i);
  assert.match(text, /share a slug/i);
});

// ---------------------------------------------------------------- the renderer

test("rendering is deterministic and escapes everything it is given", () => {
  const a = renderSite(bistro(), { now: NOW }), b = renderSite(bistro(), { now: NOW });
  assert.deepEqual([...a.files], [...b.files]);
  const evil = specSchema.parse({ name: "<script>alert(1)</script>", tagline: `"><img src=x onerror=alert(1)>`, pages: [{ slug: "", title: "Home <b>", sections: [{ type: "hero", title: "<svg onload=alert(1)>" }] }] });
  const out = renderSite(evil, { now: NOW });
  for (const [f, c] of out.files) if (f.endsWith(".html")) {
    assert.doesNotMatch(c, /<script>alert/i, f);
    assert.doesNotMatch(c, /<img src=x onerror/i, f);
    assert.doesNotMatch(c, /<svg onload/i, f);
  }
});

test("the generated site has the structure a reviewer asks for, and its own headers allow nothing inline", () => {
  const { out } = built();
  const home = out.files.get("index.html")!;
  assert.match(home, /<!doctype html>/i);
  assert.match(home, /<html lang="en">/);
  assert.match(home, /<meta name="viewport"/);
  assert.match(home, /class="skip/);
  assert.match(home, /<main\b/);
  assert.equal((home.match(/<h1\b/g) ?? []).length, 1);
  assert.doesNotMatch(home, /\sstyle=|\sonclick=|<script>[^<]/i);
  const headers = parseHeaders(out.files.get("_headers")!)["content-security-policy"] ?? "";
  assert.match(headers, /script-src 'self'/);
  assert.doesNotMatch(headers, /unsafe-inline|\*/);
  assert.ok(out.files.has("404.html") && out.files.has("robots.txt") && out.files.has("favicon.svg"));
});

test("every kind of fixture site renders, passes its spec checks and the file checks without a blocker or major finding", () => {
  for (const [name, make] of ALL) {
    const spec = make();
    assert.deepEqual(specProblems(spec), [], name);
    const { dir } = built(spec);
    const found = new Findings();
    checkStatic(scanSite(dir), found, {});
    const bad = found.list.filter((f) => f.severity === "blocker" || f.severity === "major");
    assert.deepEqual(bad.map((f) => `${f.id} ${f.message}`), [], name);
  }
});

test("a baseUrl adds canonical links and a sitemap; without one there are none", () => {
  const withUrl = renderSite({ ...saas(), baseUrl: "https://tallyfox.test" } as never, { now: NOW });
  assert.ok(withUrl.files.has("sitemap.xml"));
  assert.match(withUrl.files.get("index.html")!, /rel="canonical" href="https:\/\/tallyfox\.test\/"/);
  const without = renderSite(saas(), { now: NOW });
  assert.equal(without.files.has("sitemap.xml"), false);
});

test("starter files are returned apart so a rebuild never overwrites the model's own code", () => {
  const out = renderSite(todoApp(), { now: NOW });
  assert.ok(out.starters.has("assets/main.js") && out.starters.has("assets/custom.css"));
  assert.ok(!out.files.has("assets/main.js"));
  assert.ok(out.files.has("assets/app.js"));
});

// ---------------------------------------------------------------- the page reader

test("the page reader copes with unclosed tags, attributes without quotes and entities", () => {
  const doc = parseHtml(`<!doctype html><p>one<p>two &amp; <b>three<img src=a.png alt=x><a href='/q?a=1&amp;b=2'>link</a>`);
  assert.equal(doc.hasDoctype, true);
  assert.equal(byTag(doc, "p").length, 2);
  assert.match(textOf(doc.root), /two & three/);
  assert.equal(byTag(doc, "img")[0]!.attrs.alt, "x");
  assert.equal(byTag(doc, "a")[0]!.attrs.href, "/q?a=1&b=2");
});

// ---------------------------------------------------------------- the file checks catch what they claim to

const ids = (dir: string, kind?: string) => { const f = new Findings(); checkStatic(scanSite(dir), f, kind ? { kind } : {}); return f; };
const hasFinding = (f: Findings, re: RegExp) => f.list.some((x) => re.test(`${x.id} ${x.message}`));

test("file checks name a missing title, viewport, alt text, label, dead link, missing file and inline script", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "index.html"), `<html><body><img src="gone.png"><a href="missing.html">x</a><a href="#">y</a><input type="text"><button></button><script>alert(1)</script><div style="color:red" onclick="x()">hi</div></body></html>`);
  const f = ids(dir);
  for (const re of [/title/i, /viewport/i, /alt/i, /label/i, /missing\.html|dead|broken/i, /gone\.png|missing|broken/i, /inline|script/i, /lang/i, /landmark|main/i]) assert.ok(hasFinding(f, re), `expected a finding like ${re}\n${f.list.map((x) => x.message).join("\n")}`);
  assert.equal(passes(f.list), false);
  assert.ok(count(f.list).blocker + count(f.list).major > 0);
});

test("file checks name thin pages and a missing page a kind of site needs", () => {
  const { dir } = built(saas());
  const f = ids(dir, "restaurant");
  assert.ok(hasFinding(f, /menu|hours|complete|restaurant/i), f.list.map((x) => x.message).join("\n"));
});

test("a site with sample content is reported as not publish-ready by the file checks", () => {
  const spec = specSchema.parse({ name: "Acme", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Acme", text: "We make things." }, { type: "testimonials", sample: true, items: [{ quote: "Truly great.", name: "A. Customer" }] }] }] });
  const { dir } = built(spec);
  const f = ids(dir);
  assert.ok(hasFinding(f, /sample/i));
});

// ---------------------------------------------------------------- preview server

async function get(url: string, init: RequestInit = {}) { const r = await fetch(url, init); return { status: r.status, headers: r.headers, text: await r.text() }; }

test("the preview serves the site on 127.0.0.1 with the site's own headers and refuses everything outside it", async () => {
  const { dir } = built();
  fs.writeFileSync(path.join(dir, ".env"), "SECRET=1");
  fs.writeFileSync(path.join(tmp(), "outside.txt"), "x");
  const outside = tmp(); fs.writeFileSync(path.join(outside, "secret.txt"), "TOPSECRET");
  try { fs.symlinkSync(outside, path.join(dir, "link")); } catch { /* no symlinks here */ }
  const p = await startPreview(dir, {});
  try {
    assert.match(p.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const home = await get(`${p.url}/index.html`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);
    assert.match(home.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.equal((await get(`${p.url}/.env`)).status, 404);
    assert.equal((await get(`${p.url}/%2e%2e/%2e%2e/etc/passwd`)).status >= 400, true);
    assert.equal((await get(`${p.url}/link/secret.txt`)).status, 404);
    assert.doesNotMatch((await get(`${p.url}/link/secret.txt`)).text, /TOPSECRET/);
    const missing = await get(`${p.url}/nope.html`);
    assert.equal(missing.status, 404);
    assert.match(missing.text, /<h1/);
    assert.equal((await get(`${p.url}/index.html`, { method: "POST", body: "x" })).status, 405);
  } finally { await p.close(); }
});

test("a single-page app preview answers unknown paths with index.html", async () => {
  const { dir } = built(todoApp());
  const p = await startPreview(dir, { spa: true });
  try { const r = await get(`${p.url}/anything/deep`); assert.equal(r.status, 200); assert.match(r.text, /<!doctype html>/i); } finally { await p.close(); }
});

// ---------------------------------------------------------------- found by the independent review (2026-12-13)

test("a _headers file with a bad name or a non-Latin-1 value cannot crash the preview", async () => {
  const { dir } = built();
  fs.writeFileSync(path.join(dir, "_headers"), "/*\n  X-Fine: yes\n  Bad Name: x\n  X-Euro: caf€\n  Content-Security-Policy: default-src 'self'\n");
  assert.deepEqual(Object.keys(parseHeaders(fs.readFileSync(path.join(dir, "_headers"), "utf8"))).sort(), ["content-security-policy", "x-fine"]);
  const p = await startPreview(dir, {});
  try { assert.equal((await get(`${p.url}/index.html`)).status, 200); assert.equal((await get(`${p.url}/index.html`)).status, 200); } finally { await p.close(); }
});

test("a spec error names the real problem, not a union's 'Invalid input', and reserved slugs and protocol-relative links are refused", () => {
  const bad = specSchema.safeParse({ name: "X", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Hi", actions: [{ label: "Go" }] }] }] });
  assert.equal(bad.success, false);
  if (!bad.success) assert.match(bad.error.issues.map((i) => i.path.join(".")).join(" "), /actions|href/);
  const spec = specSchema.parse({ name: "X", pages: [{ slug: "", title: "Home", sections: [{ type: "hero", title: "Hi", actions: [{ label: "Go", href: "//evil.example/x" }] }] }, { slug: "index", title: "Again", sections: [{ type: "text", body: "hello there" }] }, { slug: "404", title: "Gone", sections: [{ type: "text", body: "hello there" }] }] });
  const text = specProblems(spec).map((p) => p.message).join(" ");
  assert.match(text, /reserved/);
  assert.match(text, /not allowed/);
});

test("a flow's expect step with nothing to check is a failure, not a pass", async () => {
  const { stepSchema } = await import("../../src/sitebuilder/flows.ts");
  assert.equal(stepSchema.safeParse({ do: "expect", text: "" }).success, false);
  assert.equal(stepSchema.safeParse({ do: "expect", gone: "x" }).success, false, "an unknown field is refused");
});
