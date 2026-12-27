// The design system of a generated site or app (ADR-0245): one set of tokens (colour, type, space, radius) derived from a
// short brief, and the one stylesheet that uses nothing else. Every text colour pair reaches WCAG AA by construction
// (`ensureContrast`), is listed in `tokens.pairs`, and is measured again in a real browser by the audit. No web fonts and
// no external files: system font stacks only, so a page is fast, works offline and sends nothing to a third party.
import { contrast, ensureContrast, hsl, isHex, mix, parseHex, readableOn, rgbToHsl, toHex } from "./colors.ts";

export const MOODS = ["calm", "bold", "playful", "elegant", "technical", "warm", "minimal"] as const;
export type Mood = (typeof MOODS)[number];
export type FontStyle = "sans" | "serif" | "rounded" | "mono";

export interface DesignBrief {
  mood?: Mood | undefined;
  /** The brand colour as hex; the palette is derived from its hue. */
  brand?: string | undefined;
  /** light only, dark only, or both by the visitor's own setting (default). */
  scheme?: "auto" | "light" | "dark" | undefined;
  fonts?: FontStyle | undefined;
  radius?: "sharp" | "soft" | "round" | undefined;
}

export interface Palette {
  bg: string; surface: string; surface2: string; text: string; muted: string; border: string;
  /** Button background, with `onBrand` text on it. */
  brand: string; onBrand: string;
  /** The brand colour used as text or a link on bg, surface and surface2. */
  brandText: string;
  accent: string; onAccent: string;
  focus: string;
  danger: string; success: string;
}

export interface ContrastPair { name: string; fg: string; bg: string; ratio: number; min: number; scheme: "light" | "dark" }

export interface Tokens {
  mood: Mood;
  hue: number;
  scheme: "auto" | "light" | "dark";
  light: Palette;
  dark: Palette;
  fontBody: string;
  fontHeading: string;
  /** Modular type scale ratio. */
  ratio: number;
  radius: string;
  headingWeight: number;
  pairs: ContrastPair[];
}

const STACKS: Record<FontStyle, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, "Times New Roman", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
};

const PRESETS: Record<Mood, { hue: number; sat: number; ratio: number; heading: FontStyle; body: FontStyle; radius: number; weight: number }> = {
  calm: { hue: 200, sat: 0.55, ratio: 1.2, heading: "sans", body: "sans", radius: 12, weight: 650 },
  bold: { hue: 352, sat: 0.78, ratio: 1.333, heading: "sans", body: "sans", radius: 6, weight: 800 },
  playful: { hue: 275, sat: 0.7, ratio: 1.25, heading: "rounded", body: "rounded", radius: 20, weight: 750 },
  elegant: { hue: 38, sat: 0.55, ratio: 1.25, heading: "serif", body: "sans", radius: 4, weight: 600 },
  technical: { hue: 215, sat: 0.7, ratio: 1.2, heading: "sans", body: "sans", radius: 8, weight: 700 },
  warm: { hue: 18, sat: 0.65, ratio: 1.25, heading: "serif", body: "sans", radius: 14, weight: 650 },
  minimal: { hue: 222, sat: 0.2, ratio: 1.2, heading: "sans", body: "sans", radius: 2, weight: 600 },
};

/** The mood a request's words suggest (a plain word match; "calm" when nothing fits). */
export function moodFromWords(text: string): Mood {
  const t = text.toLowerCase();
  const rules: Array<[Mood, RegExp]> = [
    ["elegant", /\b(elegant|luxur\w*|boutique|wedding|jewel\w*|fine dining|law firm|attorney|premium|upscale|spa\b)/],
    ["playful", /\b(playful|kids?|children|toys?|game|fun\b|party|bakery|ice cream|candy|pet\b|puppy)/],
    ["technical", /\b(saas|software|developer|api\b|startup|devops|cyber|ai\b|analytics|platform|data\b|tech\b)/],
    ["warm", /\b(restaurant|cafe|coffee|bistro|catering|cozy|family|home|farm|artisan|craft|florist|yoga)/],
    ["bold", /\b(bold|gym|fitness|sport|fashion|streetwear|music|festival|crossfit|barber|tattoo)/],
    ["minimal", /\b(minimal\w*|portfolio|architect\w*|photograph\w*|studio|designer|consult\w*)/],
    ["calm", /\b(calm|clinic|medical|dental|health|wellness|therapy|nonprofit|charity|school|education|real estate|cleaning)/],
  ];
  return rules.find(([, re]) => re.test(t))?.[0] ?? "calm";
}

function palettes(hue: number, sat: number, brandSeed: string): { light: Palette; dark: Palette } {
  const s = Math.min(0.85, Math.max(0.12, sat));
  // Light
  const bg = hsl(hue, Math.min(0.3, s * 0.4), 0.985);
  const surface = "#ffffff";
  const surface2 = hsl(hue, Math.min(0.35, s * 0.45), 0.95);
  const text = hsl(hue, Math.min(0.3, s * 0.4), 0.11);
  const muted = ensureContrast(hsl(hue, Math.min(0.18, s * 0.25), 0.4), surface2, 4.8);
  const border = hsl(hue, Math.min(0.2, s * 0.3), 0.85);
  const brand = ensureContrast(brandSeed, "#ffffff", 4.8);
  const brandText = ensureContrast(brandSeed, surface2, 4.8);
  const accentSeed = hsl(hue + 160, Math.max(0.5, s), 0.5);
  const accent = ensureContrast(accentSeed, "#ffffff", 4.8);
  const light: Palette = {
    bg, surface, surface2, text, muted, border, brand, onBrand: "#ffffff", brandText, accent, onAccent: "#ffffff",
    focus: ensureContrast(hsl(hue, Math.max(0.6, s), 0.4), bg, 3.2), danger: ensureContrast("#c62828", surface2, 4.8), success: ensureContrast("#1b7f3b", surface2, 4.8),
  };
  // Dark
  const dbg = hsl(hue, Math.min(0.28, s * 0.35), 0.085);
  const dsurface = hsl(hue, Math.min(0.28, s * 0.35), 0.125);
  const dsurface2 = hsl(hue, Math.min(0.28, s * 0.35), 0.165);
  const dtext = hsl(hue, Math.min(0.2, s * 0.3), 0.94);
  const dmuted = ensureContrast(hsl(hue, Math.min(0.15, s * 0.2), 0.68), dsurface2, 4.8);
  const dborder = hsl(hue, Math.min(0.2, s * 0.25), 0.26);
  const [bh, bs] = rgbToHsl(parseHex(brandSeed));
  const dbrand = fill(bh, Math.max(0.45, bs), 0.66);
  const donBrand = ensureContrast(readableOn(dbrand), dbrand, 4.5);
  const dbrandText = ensureContrast(hsl(bh, Math.max(0.45, bs), 0.7), dsurface2, 4.8);
  const daccent = fill(hue + 160, Math.max(0.5, s), 0.66);
  const dark: Palette = {
    bg: dbg, surface: dsurface, surface2: dsurface2, text: dtext, muted: dmuted, border: dborder,
    brand: dbrand, onBrand: donBrand, brandText: dbrandText, accent: daccent, onAccent: ensureContrast(readableOn(daccent), daccent, 4.5),
    focus: ensureContrast(hsl(bh, 0.9, 0.72), dbg, 3.2), danger: ensureContrast("#ff8a80", dsurface2, 4.8), success: ensureContrast("#7ddf9a", dsurface2, 4.8),
  };
  return { light, dark };
}

/** A button colour that black or white text can sit on at AA: a mid-tone purple has neither, so it is lightened until one fits. */
function fill(h: number, s: number, l: number, min = 4.6): string {
  for (let i = 0; i < 40; i++, l = Math.min(0.92, l + 0.02)) { const c = hsl(h, s, l); if (Math.max(contrast("#ffffff", c), contrast("#111111", c)) >= min) return c; }
  return hsl(h, s, l);
}

function pairsOf(p: Palette, scheme: "light" | "dark"): ContrastPair[] {
  const pair = (name: string, fg: string, bg: string, min = 4.5): ContrastPair => ({ name, fg, bg, ratio: Math.round(contrast(fg, bg) * 100) / 100, min, scheme });
  return [
    pair("text on page", p.text, p.bg), pair("text on card", p.text, p.surface), pair("text on tinted band", p.text, p.surface2),
    pair("muted text on page", p.muted, p.bg), pair("muted text on card", p.muted, p.surface), pair("muted text on tinted band", p.muted, p.surface2),
    pair("brand text on page", p.brandText, p.bg), pair("brand text on card", p.brandText, p.surface), pair("brand text on tinted band", p.brandText, p.surface2),
    pair("button text", p.onBrand, p.brand), pair("accent button text", p.onAccent, p.accent),
    pair("error text", p.danger, p.surface2), pair("success text", p.success, p.surface2),
    pair("focus ring on page", p.focus, p.bg, 3),
  ];
}

export function designTokens(brief: DesignBrief = {}): Tokens {
  const mood = brief.mood ?? "calm";
  const pre = PRESETS[mood];
  let hue = pre.hue, sat = pre.sat, seed: string;
  if (brief.brand && isHex(brief.brand)) {
    const [h, s] = rgbToHsl(parseHex(brief.brand.startsWith("#") ? brief.brand : `#${brief.brand}`));
    hue = h; sat = Math.max(s, 0.15);
    seed = toHex(parseHex(brief.brand.startsWith("#") ? brief.brand : `#${brief.brand}`));
  } else seed = hsl(hue, sat, 0.45);
  const { light, dark } = palettes(hue, sat, seed);
  const heading = brief.fonts ?? pre.heading;
  const body = brief.fonts ?? pre.body;
  const radius = brief.radius === "sharp" ? 2 : brief.radius === "round" ? 22 : brief.radius === "soft" ? 12 : pre.radius;
  return {
    mood, hue: Math.round(hue), scheme: brief.scheme ?? "auto", light, dark,
    fontBody: STACKS[body], fontHeading: STACKS[heading], ratio: pre.ratio, radius: `${radius}px`, headingWeight: pre.weight,
    pairs: [...pairsOf(light, "light"), ...pairsOf(dark, "dark")],
  };
}

const vars = (p: Palette): string => [
  `--bg:${p.bg}`, `--surface:${p.surface}`, `--surface-2:${p.surface2}`, `--text:${p.text}`, `--muted:${p.muted}`, `--border:${p.border}`,
  `--brand:${p.brand}`, `--on-brand:${p.onBrand}`, `--brand-text:${p.brandText}`, `--accent:${p.accent}`, `--on-accent:${p.onAccent}`,
  `--focus:${p.focus}`, `--danger:${p.danger}`, `--success:${p.success}`,
  // Names a model's own CSS usually reaches for: defined, so a page it styles follows the colour scheme (E-884).
  `--heading:${p.text}`, `--fg:${p.text}`, `--card:${p.surface}`, `--primary:${p.brand}`, `--on-primary:${p.onBrand}`, `--text-muted:${p.muted}`,
].join(";");

/** The one stylesheet. Mobile first, fluid type, no fixed widths, every colour from the tokens. */
export function stylesheet(t: Tokens): string {
  const r = t.ratio;
  const step = (n: number) => `${(r ** n).toFixed(3)}rem`;
  // Fluid steps: a floor on a 360px phone, a ceiling on a wide screen.
  const fluid = (n: number) => { const lo = Math.max(1, r ** (n * 0.72)); const hi = r ** n; return `clamp(${lo.toFixed(3)}rem, ${(lo).toFixed(3)}rem + ${((hi - lo) * 1.15).toFixed(3)}vw, ${hi.toFixed(3)}rem)`; };
  const darkBlock = `:root{${vars(t.dark)};color-scheme:dark}`;
  const schemeCss = t.scheme === "dark"
    ? `${darkBlock}`
    : t.scheme === "light"
      ? `:root{${vars(t.light)};color-scheme:light}`
      : `:root{${vars(t.light)};color-scheme:light dark}\n@media (prefers-color-scheme:dark){${darkBlock}}`;
  return `/* Generated by IMPEX's site builder. Colours come from the tokens below and meet WCAG AA text contrast. */
${schemeCss}
:root{--font-body:${t.fontBody};--font-heading:${t.fontHeading};--radius:${t.radius};--weight-heading:${t.headingWeight};
--s1:.25rem;--s2:.5rem;--s3:.75rem;--s4:1rem;--s5:1.5rem;--s6:2.5rem;--s7:4rem;--s8:6rem;
--t-sm:${Math.max(0.875, r ** -1).toFixed(3)}rem;--t-base:1rem;--t-md:${fluid(1)};--t-lg:${fluid(2)};--t-xl:${fluid(3)};--t-2xl:${fluid(5)};
--measure:68ch;--wrap:72rem;--shadow:0 1px 2px rgb(0 0 0/.06),0 8px 24px rgb(0 0 0/.08)}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%;scroll-behavior:smooth;overflow-wrap:break-word}
body{margin:0;font:400 1.0625rem/1.65 var(--font-body);color:var(--text);background:var(--bg);min-height:100vh;display:flex;flex-direction:column}
main{flex:1}
img,svg,video,canvas{max-width:100%;height:auto;display:block}
h1,h2,h3,h4{font-family:var(--font-heading);font-weight:var(--weight-heading);line-height:1.15;margin:0 0 var(--s4);letter-spacing:-.01em;text-wrap:balance}
h1{font-size:var(--t-2xl)}h2{font-size:var(--t-xl)}h3,.h3{font-size:var(--t-md)}h4{font-size:var(--t-base)}
p,ul,ol,dl,figure,blockquote{margin:0 0 var(--s4)}
p{text-wrap:pretty}
a{color:var(--brand-text);text-underline-offset:.2em}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--focus);outline-offset:3px;border-radius:2px}
::selection{background:var(--brand);color:var(--on-brand)}
.visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.skip-link{position:absolute;left:var(--s4);top:-4rem;background:var(--brand);color:var(--on-brand);padding:var(--s3) var(--s4);border-radius:var(--radius);z-index:100;text-decoration:none;font-weight:600}
.skip-link:focus{top:var(--s3)}
.wrap{width:100%;max-width:var(--wrap);margin-inline:auto;padding-inline:clamp(1rem,5vw,2rem)}
.muted{color:var(--muted)}
.lead{font-size:var(--t-md);color:var(--muted);max-width:var(--measure)}
.eyebrow{display:inline-block;font-size:var(--t-sm);font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--brand-text);margin-bottom:var(--s3)}
.prose{max-width:var(--measure)}
.prose h2{margin-top:var(--s6)}
/* lists, quotes and samples of code in a text; a list that starts at 24 needs room for its numbers */
:where(main ul,main ol):not([class]){padding-left:1.25rem}
main ol[start]{padding-left:2.5rem}
.prose blockquote,.faq blockquote,.card>blockquote{border-left:3px solid var(--border);padding-left:var(--s4)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.95em;background:var(--surface-2);border-radius:4px;padding:.1em .35em}
pre code{background:none;padding:0}
/* header */
.site-header{position:sticky;top:0;z-index:50;background:var(--surface);border-bottom:1px solid var(--border)}
.bar{display:flex;align-items:center;justify-content:space-between;gap:var(--s4);min-height:4rem;flex-wrap:wrap;padding-block:var(--s2)}
.brand{display:inline-flex;align-items:center;gap:var(--s3);font:var(--weight-heading) 1.2rem/1 var(--font-heading);color:var(--text);text-decoration:none;min-height:44px}
.brand-mark{width:2rem;height:2rem;border-radius:calc(var(--radius) * .6);background:var(--brand);color:var(--on-brand);display:grid;place-items:center;font-size:1rem}
.nav ul{display:flex;flex-wrap:wrap;gap:var(--s1) var(--s2);list-style:none;margin:0;padding:0;align-items:center}
.nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 var(--s3);color:var(--text);text-decoration:none;border-radius:var(--radius);font-weight:500}
.nav a:hover{background:var(--surface-2)}
.nav a.btn{color:var(--on-brand);font-weight:600;padding:0 var(--s4);min-height:44px}
.nav a.btn:hover{background:var(--brand);box-shadow:var(--shadow)}
.nav a.btn.btn-secondary{color:var(--brand-text);background:transparent}
.nav a[aria-current=page]{color:var(--brand-text);font-weight:700;box-shadow:inset 0 -3px 0 var(--brand-text);border-radius:0}
.menu-toggle{display:none;min-height:44px;min-width:44px;padding:0 var(--s4);border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:var(--radius);font:inherit;cursor:pointer}
.js .menu-toggle{display:inline-flex;align-items:center}
@media (max-width:48rem){.js .nav{flex-basis:100%}.js .nav:not(.is-open){display:none}.js .nav ul{flex-direction:column;align-items:stretch}.js .nav a{width:100%}}
@media (min-width:48.01rem){.menu-toggle{display:none!important}}
/* buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:var(--s2);min-height:48px;padding:0 var(--s5);border-radius:var(--radius);border:2px solid var(--brand);background:var(--brand);color:var(--on-brand);font:600 1rem/1 var(--font-body);text-decoration:none;cursor:pointer;transition:transform .15s ease,box-shadow .15s ease,background-color .15s ease}
.btn:hover{transform:translateY(-1px);box-shadow:var(--shadow)}
.btn-secondary{background:transparent;color:var(--brand-text);border-color:var(--brand-text)}
.btn-accent{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn-row{display:flex;flex-wrap:wrap;gap:var(--s3);margin-top:var(--s5)}
.center .btn-row,.cta-band .btn-row{justify-content:center}
/* sections */
.section{padding-block:clamp(2.5rem,7vw,5.5rem)}
.section-alt{background:var(--surface-2)}
.section-head{max-width:var(--measure);margin-bottom:var(--s6)}
.section-head.center{margin-inline:auto;text-align:center}
.center{text-align:center}
.grid{display:grid;gap:var(--s5);grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:var(--s5);box-shadow:0 1px 2px rgb(0 0 0/.04)}
.card h3,.card .h3{margin-bottom:var(--s2)}
.card p:last-child{margin-bottom:0}
.icon{width:2.75rem;height:2.75rem;border-radius:calc(var(--radius) * .8);background:var(--surface-2);color:var(--brand-text);display:grid;place-items:center;font-size:1.4rem;margin-bottom:var(--s4)}
/* hero */
.hero{padding-block:clamp(3rem,9vw,7rem);background:var(--surface-2)}
.hero-grid{display:grid;gap:var(--s6);align-items:center}
@media (min-width:56rem){.hero-split .hero-grid{grid-template-columns:1.1fr .9fr}}
.hero h1{max-width:20ch}
.hero.center h1,.hero.center .lead{margin-inline:auto}
.hero-media{border-radius:calc(var(--radius) * 1.5);overflow:hidden;border:1px solid var(--border);background:var(--surface)}
.hero-media img,.hero-media svg{width:100%;height:auto}
.beside{display:grid;gap:var(--s6);align-items:center}
.beside img{width:100%;border-radius:calc(var(--radius) * 1.5)}
@media (min-width:56rem){.beside{grid-template-columns:1.1fr .9fr}}
/* steps, stats */
.steps{list-style:none;padding:0;margin:0;display:grid;gap:var(--s5);grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));counter-reset:step}
.steps>li{counter-increment:step;position:relative;padding-top:3.25rem}
.steps>li::before{content:counter(step);position:absolute;top:0;left:0;width:2.5rem;height:2.5rem;border-radius:50%;background:var(--brand);color:var(--on-brand);display:grid;place-items:center;font-weight:700}
.stats{display:grid;gap:var(--s5);grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));text-align:center;margin:0}
.stats dt{font-size:var(--t-sm);color:var(--muted);order:2}
.stats dd{margin:0;font:var(--weight-heading) var(--t-xl)/1.1 var(--font-heading);color:var(--brand-text)}
.stat{display:flex;flex-direction:column}
/* pricing */
.plan{display:flex;flex-direction:column;gap:var(--s3)}
.plan .price{font:var(--weight-heading) var(--t-xl)/1 var(--font-heading)}
.plan .price small{font-size:var(--t-sm);font-weight:400;color:var(--muted)}
.plan>ul{list-style:none;padding:0;margin:0 0 var(--s4);flex:1}
.plan>ul>li{padding:var(--s2) 0 var(--s2) 1.6rem;position:relative;border-top:1px solid var(--border)}
.plan>ul>li::before{content:"\\2713";position:absolute;left:0;color:var(--success);font-weight:700}
.plan-featured{border:2px solid var(--brand);box-shadow:var(--shadow)}
.badge{align-self:flex-start;background:var(--brand);color:var(--on-brand);font-size:var(--t-sm);font-weight:700;padding:.15rem .7rem;border-radius:99px}
/* quotes, team, gallery */
.quote{margin:0}
.quote blockquote{margin:0 0 var(--s3);font-size:var(--t-md);line-height:1.45}
.quote figcaption{color:var(--muted);font-size:var(--t-sm)}
.person img{border-radius:50%;width:6rem;height:6rem;object-fit:cover;margin-bottom:var(--s3)}
.gallery{display:grid;gap:var(--s4);grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr))}
.gallery figure{margin:0}
.gallery figure:only-child{grid-column:1/-1;max-width:48rem}
.gallery img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--radius);border:1px solid var(--border)}
.gallery figcaption{font-size:var(--t-sm);color:var(--muted);margin-top:var(--s2)}
/* faq */
.faq{max-width:var(--measure);margin-inline:auto}
.faq details{border-bottom:1px solid var(--border)}
.faq summary{cursor:pointer;font-weight:600;padding:var(--s4) 0;min-height:44px;list-style-position:inside}
.faq details[open] summary{color:var(--brand-text)}
.faq details p{margin-bottom:var(--s4);color:var(--muted)}
/* cta, info, list */
.cta-band{background:var(--brand);color:var(--on-brand);border-radius:calc(var(--radius) * 1.5);padding:clamp(2rem,6vw,4rem);text-align:center}
.cta-band h2,.cta-band p{color:var(--on-brand);margin-inline:auto}
.cta-band .btn{background:var(--on-brand);color:var(--brand);border-color:var(--on-brand)}
.info{display:grid;gap:var(--s5);grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))}
.info dl{margin:0}
.info dt{font-weight:700}
.info dd{margin:0 0 var(--s3);color:var(--muted)}
.items{list-style:none;padding:0;margin:0;display:grid;gap:var(--s4)}
.items>li{display:grid;grid-template-columns:1fr auto;gap:var(--s1) var(--s4);padding-bottom:var(--s4);border-bottom:1px dashed var(--border)}
.items .name{font-weight:700}
.items .desc{grid-column:1;color:var(--muted);margin:0}
.items .price{font-weight:700;color:var(--brand-text)}
.items img{grid-column:1/-1;border-radius:var(--radius);max-height:12rem;width:100%;object-fit:cover}
/* forms */
.form{display:grid;gap:var(--s4);max-width:36rem}
.field{display:grid;gap:var(--s2)}
.field label,legend{font-weight:600}
.hint{font-size:var(--t-sm);color:var(--muted)}
input,select,textarea{font:inherit;color:var(--text);background:var(--surface);border:1.5px solid var(--muted);border-radius:calc(var(--radius) * .7);padding:.7rem .9rem;min-height:48px;width:100%}
::placeholder{color:var(--muted);opacity:1}
textarea{min-height:9rem;resize:vertical}
input:focus-visible,select:focus-visible,textarea:focus-visible{outline-offset:1px}
input[type=checkbox],input[type=radio]{width:1.4rem;min-height:1.4rem;height:1.4rem;accent-color:var(--brand)}
button:where(:not(.btn,.menu-toggle)),input:where([type=submit],[type=button],[type=reset]){width:auto;min-height:44px;min-width:44px;padding:0 .8rem;border:1.5px solid var(--muted);border-radius:calc(var(--radius) * .7);background:var(--surface);color:var(--text);font:600 1rem/1.2 var(--font-body);cursor:pointer}
form button:where(:not([type=button],[type=reset],.btn,.menu-toggle)),input:where([type=submit]){min-height:48px;padding:0 var(--s5);border-color:var(--brand);background:var(--brand);color:var(--on-brand)}
summary{min-height:44px;padding:var(--s2) 0;cursor:pointer}
.check{display:flex;gap:var(--s3);align-items:center;min-height:44px}
.check input{flex:none}
.check label{font-weight:400;flex:1}
fieldset{border:0;margin:0;padding:0;min-width:0}
.group{display:grid;gap:var(--s4)}
.group>legend{font:var(--weight-heading) var(--t-md)/1.3 var(--font-heading);margin-bottom:var(--s3)}
legend{padding:0;margin-bottom:var(--s2)}
.error{color:var(--danger);font-weight:600}
[aria-invalid=true]{border-color:var(--danger)}
.notice{border-left:4px solid var(--brand);background:var(--surface-2);padding:var(--s4);border-radius:0 var(--radius) var(--radius) 0;margin-bottom:var(--s5)}
.notice-short{width:fit-content;padding:var(--s2) var(--s3);font-size:var(--t-sm)}
.cta-band .notice{color:var(--text);text-align:start;width:fit-content}
.site-footer .notice{margin-top:var(--s5)}
/* footer */
.site-footer{background:var(--surface-2);border-top:1px solid var(--border);padding-block:var(--s6);margin-top:auto;font-size:var(--t-sm)}
.footer-grid{display:grid;gap:var(--s5);grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))}
.footer-grid ul{list-style:none;padding:0;margin:0}
.footer-grid a{display:inline-flex;min-height:44px;align-items:center;color:var(--text)}
.footer-grid h2{font-size:var(--t-base);margin-bottom:var(--s2)}
.fine{color:var(--muted);margin-top:var(--s5)}
/* app parts */
.app-bar{display:flex;gap:var(--s3);flex-wrap:wrap;align-items:center;justify-content:space-between;margin-bottom:var(--s5)}
.toolbar{display:flex;gap:var(--s3);flex-wrap:wrap;align-items:center}
.table-wrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);margin:0 0 var(--s4)}
table{border-collapse:collapse;width:100%}
th,td{padding:var(--s3) var(--s4);text-align:left;border-bottom:1px solid var(--border)}
th{background:var(--surface-2);font-weight:700}
dialog{border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);color:var(--text);max-width:min(32rem,calc(100vw - 2rem));padding:var(--s5);box-shadow:var(--shadow)}
dialog::backdrop{background:rgb(0 0 0/.5)}
.toast{position:fixed;left:50%;bottom:var(--s5);transform:translateX(-50%);background:var(--text);color:var(--bg);padding:var(--s3) var(--s5);border-radius:var(--radius);box-shadow:var(--shadow);max-width:calc(100vw - 2rem)}
.toast:empty{display:none}
.empty{text-align:center;color:var(--muted);padding:var(--s6) var(--s4)}
[data-view][hidden]{display:none}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
@media print{.site-header,.site-footer,.skip-link,.menu-toggle{display:none}body{background:#fff;color:#000}a{color:#000}}
`;
}

/** The darkest and lightest pair failures, for a plain statement in the report. */
export function weakestPair(t: Tokens): ContrastPair {
  return [...t.pairs].sort((a, b) => a.ratio / a.min - b.ratio / b.min)[0]!;
}

/** Decorative art in the palette (an abstract SVG): no stock photo, no external file, seeded by the site's name. */
export function heroArt(seed: string, t: Tokens): string {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const r = (n: number) => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h = (h ^ (h >>> 13)) >>> 0; return (h % 1000) / 1000 * n; };
  const p = t.light;
  const soft = mix(p.brand, "#ffffff", 0.6), mid = mix(p.accent, "#ffffff", 0.35);
  const big = { x: 330 + r(120), y: 170 + r(60), r: 120 + r(40) };
  const small = { x: 150 + r(80), y: 250 + r(60), r: 70 + r(30) };
  const dots = Array.from({ length: 30 }, (_, i) => `<circle cx="${440 + (i % 6) * 22}" cy="${290 + Math.floor(i / 6) * 22}" r="3" fill="${p.brand}" opacity=".35"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 420" width="600" height="420" role="img" aria-hidden="true" focusable="false"><rect width="600" height="420" fill="${mix(p.surface2, "#ffffff", 0.45)}"/><circle cx="${big.x.toFixed(0)}" cy="${big.y.toFixed(0)}" r="${big.r.toFixed(0)}" fill="${soft}"/><circle cx="${(big.x + 40).toFixed(0)}" cy="${(big.y + 36).toFixed(0)}" r="${(big.r * 0.62).toFixed(0)}" fill="${p.brand}" opacity=".85"/><circle cx="${small.x.toFixed(0)}" cy="${small.y.toFixed(0)}" r="${small.r.toFixed(0)}" fill="${mid}"/><circle cx="${small.x.toFixed(0)}" cy="${small.y.toFixed(0)}" r="${(small.r + 18).toFixed(0)}" fill="none" stroke="${p.accent}" stroke-width="3" opacity=".6"/>${dots}</svg>`;
}
