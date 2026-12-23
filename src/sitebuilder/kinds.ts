// What a genuinely complete website or app of each common kind needs (ADR-0245): the pages, the facts only the owner can
// give, the things that must never be invented, the trust and legal pieces, and the stack that fits at $0. A reusable table,
// not a template: `planSite` reads a request, picks the closest kinds and turns the table into a checklist the builder works
// through (and the check reads back as "completeness" findings). Deterministic, no model call.
import { moodFromWords, type Mood } from "./design.ts";

export interface KindInfo {
  id: string;
  label: string;
  words: RegExp;
  /** Pages of a complete site of this kind: slug ("" is the home page), title, and the section types to put on it. */
  pages: Array<{ slug: string; title: string; sections: string[] }>;
  /** Facts only the owner can give; the builder asks or marks the section as sample, never invents them. */
  needs: string[];
  /** What a visitor expects to find, and so what the check looks for in the built pages (case-insensitive words). */
  expects: Array<{ what: string; words: RegExp }>;
  /** Legal or trust pieces that are the owner's to approve. */
  legal: string[];
  goal: string;
}

const common = [
  { what: "a way to contact the owner", words: /\b(contact|email|e-mail|phone|call|message|get in touch|book|reach)\b/i },
];

export const KINDS: KindInfo[] = [
  {
    id: "restaurant", label: "restaurant, cafe or food business", words: /\b(restaurant|cafe|café|coffee shop|bistro|bakery|bar\b|pizzeria|food truck|catering|diner|eatery|menu)\b/i,
    pages: [
      { slug: "", title: "Home", sections: ["hero", "features", "info", "cta"] },
      { slug: "menu", title: "Menu", sections: ["list"] },
      { slug: "about", title: "Our story", sections: ["text", "gallery"] },
      { slug: "contact", title: "Visit us", sections: ["info", "contact"] },
    ],
    needs: ["address", "opening hours", "phone or reservation link", "the menu with prices", "photos (or say none)"],
    expects: [{ what: "opening hours", words: /\b(hours|open|mon|monday|daily)\b/i }, { what: "an address or location", words: /\b(address|street|st\.|avenue|ave\b|road|rd\b|find us|located|location)\b/i }, { what: "a menu with prices", words: /(\$|€|£|₪)\s?\d|\b\d+(?:\.\d{2})\b/ }],
    legal: ["allergen notice", "privacy notice if a form or reservation widget collects data"], goal: "visits and reservations",
  },
  {
    id: "local-service", label: "local service business (trades, cleaning, salon, repair, studio)", words: /\b(plumb\w*|electric\w*|cleaning|cleaner|salon|barber|landscap\w*|contractor|handyman|repair|mechanic|roof\w*|painter|movers?|tutor\w*|photograph\w*|trainer|gym|studio|dentist|clinic|agency|consult\w*|accountant|lawyer|law firm|real estate|local business|small business)\b/i,
    pages: [
      { slug: "", title: "Home", sections: ["hero", "features", "steps", "testimonials", "cta"] },
      { slug: "services", title: "Services", sections: ["list", "faq"] },
      { slug: "about", title: "About", sections: ["text", "stats"] },
      { slug: "contact", title: "Contact", sections: ["info", "contact"] },
    ],
    needs: ["services offered", "service area", "phone or email", "real testimonials or none", "prices or how pricing works"],
    expects: [{ what: "services described", words: /\b(service|we offer|we provide|what we do)\b/i }, { what: "a service area or address", words: /\b(serving|service area|located|address|based in)\b/i }, ...common],
    legal: ["licence or insurance statement where the trade requires one", "privacy notice for the contact form"], goal: "enquiries and calls",
  },
  {
    id: "saas", label: "software product, SaaS or startup landing page", words: /\b(saas|software|startup|platform|app for|tool for|dashboard product|api product|product launch|waitlist|landing page)\b/i,
    pages: [
      { slug: "", title: "Home", sections: ["hero", "features", "steps", "pricing", "faq", "cta"] },
      { slug: "pricing", title: "Pricing", sections: ["pricing", "faq"] },
      { slug: "contact", title: "Contact", sections: ["contact"] },
    ],
    needs: ["what the product does in one sentence", "who it is for", "real pricing (or 'contact us')", "the sign-up or waitlist address", "real customer logos or quotes, or none"],
    expects: [{ what: "a clear call to action", words: /\b(get started|sign up|join|try|start|request|book a demo|waitlist|contact)\b/i }, { what: "what it costs or how to ask", words: /\b(pricing|price|free|plan|per month|\/mo|contact us)\b/i }],
    legal: ["privacy policy (an email field or sign-up collects personal data)", "terms of service"], goal: "sign-ups",
  },
  {
    id: "portfolio", label: "portfolio or personal site", words: /\b(portfolio|personal (web)?site|resume|cv\b|my work|freelanc\w*|designer|developer|artist|writer|about me)\b/i,
    pages: [
      { slug: "", title: "Home", sections: ["hero", "gallery", "cta"] },
      { slug: "work", title: "Work", sections: ["gallery", "list"] },
      { slug: "about", title: "About", sections: ["text", "stats"] },
      { slug: "contact", title: "Contact", sections: ["contact"] },
    ],
    needs: ["the work to show (images or links)", "a short bio", "how to get in touch"],
    expects: [{ what: "work samples", words: /\b(project|work|case study|selected)\b/i }, ...common],
    legal: ["privacy notice if a form is used"], goal: "being hired or contacted",
  },
  {
    id: "shop", label: "online shop or product catalogue", words: /\b(shop|store|ecommerce|e-commerce|sell (online|products)|catalog\w*|products? page|checkout|cart|merch)\b/i,
    pages: [
      { slug: "", title: "Home", sections: ["hero", "list", "features", "cta"] },
      { slug: "products", title: "Products", sections: ["list"] },
      { slug: "about", title: "About", sections: ["text"] },
      { slug: "contact", title: "Contact", sections: ["info", "contact", "faq"] },
    ],
    needs: ["each product with a real price, photo and description", "shipping and returns terms", "a payment provider the owner has approved (a checkout needs an account)", "business name and address"],
    expects: [{ what: "prices", words: /(\$|€|£|₪)\s?\d/ }, { what: "shipping or returns information", words: /\b(shipping|delivery|returns?|refund)\b/i }],
    legal: ["returns and refund policy", "privacy policy", "terms of sale", "payment checkout only through an approved provider; none is built here"], goal: "orders",
  },
  {
    id: "event", label: "event, conference or class", words: /\b(event|conference|meetup|webinar|workshop|festival|wedding|party invite|class\b|course|summit|launch party|reunion)\b/i,
    pages: [{ slug: "", title: "Home", sections: ["hero", "info", "list", "faq", "cta"] }, { slug: "contact", title: "Contact", sections: ["contact"] }],
    needs: ["date, time and place", "the schedule or agenda", "how to register or RSVP"],
    expects: [{ what: "a date", words: /\b(20\d\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b/i }, { what: "a place or online link", words: /\b(venue|location|address|online|zoom|where)\b/i }],
    legal: ["privacy notice for registration"], goal: "registrations",
  },
  {
    id: "nonprofit", label: "non-profit, club or community group", words: /\b(non-?profit|charity|ngo|foundation|church|club|association|community|volunteer\w*|donat\w*|school|pta)\b/i,
    pages: [{ slug: "", title: "Home", sections: ["hero", "stats", "features", "cta"] }, { slug: "about", title: "About", sections: ["text", "team"] }, { slug: "get-involved", title: "Get involved", sections: ["steps", "contact"] }],
    needs: ["mission", "how people can help or donate (a donation page needs an approved provider)", "contact details", "registration number if a charity"],
    expects: [{ what: "the mission", words: /\b(mission|our goal|we believe|purpose)\b/i }, ...common],
    legal: ["charity registration statement", "privacy notice"], goal: "support and sign-ups",
  },
  {
    id: "blog", label: "blog, newsletter or documentation site", words: /\b(blog|newsletter|articles?|documentation|docs site|knowledge base|magazine|news site)\b/i,
    pages: [{ slug: "", title: "Home", sections: ["hero", "list"] }, { slug: "about", title: "About", sections: ["text"] }, { slug: "contact", title: "Contact", sections: ["contact"] }],
    needs: ["the real articles (the builder writes pages, never invents posts to look busy)", "author details"],
    expects: [{ what: "articles", words: /\b(read|article|post|published)\b/i }],
    legal: ["privacy notice if sign-up or comments"], goal: "readers",
  },
  {
    id: "web-app", label: "web app or interactive tool (runs in the browser)", words: /\b(web ?app|calculator|converter|tracker|to-?do|planner|generator|quiz|dashboard|timer|notes app|budget app|crm|inventory|game|tool that|app that|app to|simple app)\b/i,
    pages: [{ slug: "", title: "App", sections: ["app"] }],
    needs: ["what a person does in it, step by step", "what is stored and where (this browser only, unless the owner approves a free-tier backend)", "limits and edge cases (empty, huge, wrong input)"],
    expects: [{ what: "a visible main action", words: /\b(add|create|calculate|start|save|convert|new|submit|play|generate)\b/i }],
    legal: ["privacy notice if anything leaves the device"], goal: "completing the task",
  },
];

export const KIND_BY_ID = new Map(KINDS.map((k) => [k.id, k]));

export interface SitePlan {
  kind: string;
  alsoLike: string[];
  isApp: boolean;
  mood: Mood;
  pages: KindInfo["pages"];
  needs: string[];
  legal: string[];
  goal: string;
  stack: { choice: "static" | "static+free-backend" | "framework"; why: string; ownerSteps: string[] };
  requirements: string[];
}

/** The kinds a request looks like, best first (a plain word count; "local-service" when nothing is named). */
export function kindsFor(text: string): KindInfo[] {
  const scored = KINDS.map((k) => ({ k, n: (text.match(new RegExp(k.words.source, "gi")) ?? []).length })).filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  return scored.length ? scored.map((s) => s.k) : [KIND_BY_ID.get("local-service")!];
}

const BACKEND = /\b(log ?in|sign ?in|accounts?|users? (can|will)|database|payments?|checkout|subscribe|subscription|stripe|real[- ]?time|chat|multi-?user|upload|admin panel|cms|bookings?|appointments?|reservations?|comments?|orders?)\b/i;
const FRAMEWORK = /\b(react|next\.?js|vue|nuxt|svelte|angular|astro|tailwind|typescript app|vite)\b/i;

/** The stack that fits, and what it would cost the owner in steps (never money: $0 stays). */
export function chooseStack(text: string): SitePlan["stack"] {
  const fw = FRAMEWORK.exec(text)?.[0];
  if (fw) return { choice: "framework", why: `The request names ${fw}. Build it with the code and shell tools in the workspace (npm needs the owner's approval to install anything), then point site_check at the folder it builds to (dist or build); the same checks apply to any built output.`, ownerSteps: [] };
  if (BACKEND.test(text)) {
    return {
      choice: "static+free-backend",
      why: "Parts of this need a server (accounts, payments, shared data, bookings). A static front end works at $0 on any free host; what is stored is kept in the visitor's own browser until a free-tier backend is approved, and the page says so.",
      ownerSteps: ["Approve a free-tier backend account (for example Supabase, Cloudflare D1 or Firebase) if shared data or accounts are wanted: IMPEX will not create accounts or enter payment details", "Payments need the owner's own provider account and approval: nothing is charged by IMPEX"],
    };
  }
  return { choice: "static", why: "Plain HTML, CSS and a little JavaScript: no build step, no dependencies, hostable for free anywhere (GitHub Pages, Cloudflare Pages, Netlify), the fewest things that can break.", ownerSteps: [] };
}

export function planSite(request: string): SitePlan {
  const kinds = kindsFor(request);
  const main = kinds[0]!;
  const stack = chooseStack(request);
  const isApp = main.id === "web-app" || (/\b(app|tool|calculator|tracker|game)\b/i.test(request) && !/\b(web ?site|landing page)\b/i.test(request) && main.id !== "shop");
  const requirements = [
    "One clear primary action per page, visible without scrolling on a phone and on a desktop",
    "Works at 360, 768, 1280 and 1920 px wide: no sideways scrolling, nothing cut off, nothing overlapping",
    "Every text colour meets WCAG AA contrast, light and dark; a visible keyboard focus; labelled form fields; alt text on every picture",
    "A title, description and one h1 on every page; a favicon; every link and image resolves",
    "No placeholder text; real facts only (anything not given by the owner is marked as sample content and blocks 'publish ready')",
    "No external fonts, scripts or trackers (nothing is sent to a third party); a content security policy file for the host",
    ...main.expects.map((e) => `A visitor expects: ${e.what}`),
  ];
  return { kind: main.id, alsoLike: kinds.slice(1, 3).map((k) => k.id), isApp, mood: moodFromWords(request), pages: main.pages, needs: main.needs, legal: main.legal, goal: main.goal, stack, requirements };
}

/** Words before "form" that do not say what the form is for. */
const PLAIN = /^(?:an?|the|this|that|and|or|with|in|on|of|to|for|as|is|has|have|plus|my|our|your|their|one|any|some|each|every|own|simple|small|short|working|nice|online|web|html|real|good|proper|contact|feedback|message|add|make|build|create|include|need|want|out|fill|send|submit|free)$/i;
const BY_WORD: Array<[RegExp, string]> = [[/\bbook(?:ing|ings)?\b/i, "Booking request"], [/\breserv\w+/i, "Reservation"], [/\bappointments?\b/i, "Appointment request"], [/\b(?:quote|estimate)s?\b/i, "Quote request"], [/\bregist(?:er|ration)\b/i, "Registration"], [/\b(?:in|en)quir(?:y|ies)\b/i, "Inquiry"]];
/** The form a request asks for beyond "contact us" ("a wholesale inquiry form for cafes": "Wholesale inquiry"), and a section that makes it (E-1416). */
export function formAskedFor(request: string): { name: string; section: { type: "contact"; formTitle: string; fields: Array<Record<string, unknown>> } } | undefined {
  let name: string | undefined;
  for (const m of request.matchAll(/((?:[\p{L}-]+ ){1,3})(?:forms?|questionnaire)\b/giu)) {
    const words = m[1]!.trim().split(" "), from = words.findLastIndex((w) => PLAIN.test(w)) + 1;
    if (from < words.length) { name = words.slice(from).join(" ").toLowerCase(); break; }
  }
  name = name ? name.charAt(0).toUpperCase() + name.slice(1) : BY_WORD.find(([re]) => re.test(request))?.[1];
  if (!name) return undefined;
  const dated = /\b(?:book|reserv|appointment|table|visit|tour|event|party|wedding|lesson|class)/i.test(name);
  const fields = dated
    ? [{ label: "Name", required: true }, { label: "Email", type: "email", required: true }, { label: "Phone", type: "tel" }, { label: "Date", type: "date", required: true }, { label: "How many people", type: "number" }, { label: "Anything else", type: "textarea" }]
    : [{ label: "Business name", required: true }, { label: "Email", type: "email", required: true }, { label: "Phone", type: "tel" }, { label: "How much do you need", type: "select", options: ["To try it", "Every week", "Every month"] }, { label: "Anything else", type: "textarea" }];
  return { name, section: { type: "contact", formTitle: name, fields } };
}
/** JSON the way the guidance writes it, with spaces a small model copies well. */
export const spaced = (v: unknown): string => Array.isArray(v) ? `[${v.map(spaced).join(", ")}]` : v && typeof v === "object" ? `{ ${Object.entries(v).map(([k, x]) => `"${k}": ${spaced(x)}`).join(", ")} }` : JSON.stringify(v);

/** The plan as the plain text the model reads. */
export function describePlan(p: SitePlan, request: string): string {
  const main = KIND_BY_ID.get(p.kind)!, form = p.isApp ? undefined : formAskedFor(request);
  const lines = [
    `Site plan for: ${request.slice(0, 200)}`,
    `Looks like: ${main.label}${p.alsoLike.length ? ` (also: ${p.alsoLike.join(", ")})` : ""}. Goal: ${p.goal}. ${p.isApp ? "An app: use kind \"app\" in site_build." : "A website: use kind \"site\" in site_build."}`,
    `Suggested look: mood "${p.mood}" (site_build design.mood; a brand colour from the owner wins).`,
    `Stack: ${p.stack.choice}. ${p.stack.why}`,
    ...(p.stack.ownerSteps.length ? ["Needs the owner (free, but theirs to approve):", ...p.stack.ownerSteps.map((s) => `  - ${s}`)] : []),
    "Pages and sections that make it complete:",
    ...p.pages.map((pg) => `  - ${pg.slug || "(home)"} "${pg.title}": ${pg.sections.join(", ")}`),
    ...(form ? [`The form they asked for is a contact section with its own fields: ${spaced(form.section)}. Change the questions to what this form needs; site_check fills it in and sends it by itself.`] : []),
    "Facts only the owner can give (ask once, in one message, or mark the section sample: true; never invent them):",
    ...p.needs.map((n) => `  - ${n}`),
    "Needs the owner's approval before publishing:",
    ...p.legal.map((n) => `  - ${n}`),
    "Quality bar the check enforces:",
    ...p.requirements.map((r) => `  - ${r}`),
    "Next: when the owner named their business, look up its own facts (web tools). Otherwise it is an example: write the content yourself; another company's pages are no source for a name, people, a story, prices or reviews. Then site_build, site_preview, site_check; fix what it reports and check again until no blocker or major finding is left; then site_package.",
  ];
  return lines.join("\n");
}
