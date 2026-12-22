// How far a web source can be trusted, from where it is published (ADR-0256, directive section 16). Deterministic: a
// rule per kind of publisher, no model call, so a page cannot talk its way to a higher score. This is a judgement about
// the PUBLISHER, never about a page's claims: a high score means the claim is worth checking against it first, not that
// everything it says is true. The score is one input to the labels in ledger.ts, never the only one.

export type SourceTier = "official" | "academic" | "reference" | "news" | "company" | "community" | "social" | "unknown";

export interface Credibility {
  tier: SourceTier;
  /** 0-100. */
  score: number;
  reasons: string[];
}

/** Two-label public suffixes that matter for telling sites apart ("bbc.co.uk" and "evil.co.uk" are different sites). */
const SECOND_LEVEL = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "gov.au", "edu.au", "co.il", "gov.il", "ac.il", "co.nz", "co.jp", "com.br", "gov.br", "co.in", "gov.in", "com.mx", "co.za"]);

// Where many unrelated people publish under one registered name: each of them is its own site.
const SHARED_HOSTS = new Set(["github.io", "gitlab.io", "wixsite.com", "blogspot.com", "wordpress.com", "netlify.app", "vercel.app", "herokuapp.com", "pages.dev", "workers.dev", "myshopify.com", "squarespace.com", "weebly.com", "webflow.io", "azurewebsites.net", "appspot.com", "firebaseapp.com", "web.app", "substack.com", "medium.com", "tumblr.com"]);
const SECOND_LEVEL_LABELS = new Set(["com", "co", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "ltd", "plc", "mil"]);

export function hostOf(url: string): string | undefined {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return undefined; }
}

/** The part of a host a person registered: "news.bbc.co.uk" -> "bbc.co.uk". Used to tell independent sources apart. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const tail2 = labels.slice(-2).join(".");
  // A two-letter country code behind com/co/net/org...: "shop-a.com.sg" and "shop-b.com.sg" are two sites.
  const countrySecond = labels[labels.length - 1]!.length === 2 && SECOND_LEVEL_LABELS.has(labels[labels.length - 2]!);
  return SECOND_LEVEL.has(tail2) || SHARED_HOSTS.has(tail2) || countrySecond ? labels.slice(-3).join(".") : tail2;
}

/**
 * Who published a page: the registered domain, or on GitHub the account the repository belongs to, because anybody can
 * have one there. `github.com/nodejs/...` and its raw copy are one publisher, not two independent sites (E-1292).
 */
export function publisherOf(url: string): string {
  const host = hostOf(url);
  if (!host) return url;
  if (host === "github.com" || host === "raw.githubusercontent.com") {
    const owner = /^\/([a-z0-9][a-z0-9-]*)\/[^/]/i.exec(new URL(url).pathname)?.[1];
    if (owner) return `github.com/${owner.toLowerCase()}`;
  }
  return registrableDomain(host);
}

const hostIn = (host: string, list: readonly string[]) => list.some((d) => host === d || host.endsWith(`.${d}`));

const STANDARDS = ["w3.org", "ietf.org", "rfc-editor.org", "iso.org", "ecma-international.org", "iana.org", "unicode.org", "who.int", "un.org", "europa.eu", "oecd.org", "imf.org", "worldbank.org"];
const ACADEMIC = ["arxiv.org", "doi.org", "pubmed.ncbi.nlm.nih.gov", "ncbi.nlm.nih.gov", "nature.com", "science.org", "sciencedirect.com", "springer.com", "ieee.org", "acm.org", "jstor.org", "plos.org", "thelancet.com", "nejm.org", "bmj.com", "cell.com", "semanticscholar.org"];
const REFERENCE = ["wikipedia.org", "britannica.com", "wikidata.org", "mdn.io", "developer.mozilla.org"];
const NEWS = ["reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "npr.org", "ft.com", "wsj.com", "nytimes.com", "economist.com", "bloomberg.com", "theguardian.com", "washingtonpost.com", "cnbc.com", "aljazeera.com", "dw.com", "axios.com", "politico.com"];
const COMMUNITY = ["reddit.com", "quora.com", "stackexchange.com", "stackoverflow.com", "news.ycombinator.com", "medium.com", "substack.com", "wordpress.com", "blogspot.com", "tumblr.com", "wixsite.com", "weebly.com", "fandom.com", "yelp.com", "tripadvisor.com", "trustpilot.com", "answers.com", "ask.com", "pinterest.com"];
const SOCIAL = ["x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "linkedin.com", "youtube.com", "threads.net", "t.me", "discord.com"];

/** Where a URL's publisher sits. A URL that does not parse, or is not http(s), is unknown with a low score. */
export function assessSource(url: string): Credibility {
  const host = hostOf(url);
  if (!host) return { tier: "unknown", score: 10, reasons: ["not a readable web address"] };
  const reasons: string[] = [];
  const https = (() => { try { return new URL(url).protocol === "https:"; } catch { return false; } })();
  const out = (tier: SourceTier, score: number, why: string): Credibility => ({ tier, score: Math.max(0, Math.min(100, score + (https ? 0 : -10))), reasons: [why, ...(https ? [] : ["not served over https"]), ...reasons] });
  if (/\.(gov|mil)$/.test(host) || /\.gov\.[a-z]{2}$/.test(host) || /(^|\.)(gov|mil)\.[a-z]{2}$/.test(host) || host.endsWith(".int") || hostIn(host, STANDARDS)) return out("official", 92, "a government, standards body or international organisation");
  if (host.endsWith(".edu") || /\.ac\.[a-z]{2}$/.test(host) || /\.edu\.[a-z]{2}$/.test(host) || hostIn(host, ACADEMIC)) return out("academic", 85, "a university or an academic publisher");
  if (hostIn(host, SOCIAL)) return out("social", 20, "a social network post: anyone can say anything");
  if (hostIn(host, COMMUNITY)) return out("community", 30, "user-written or self-published content");
  if (hostIn(host, REFERENCE)) return out("reference", 65, "an encyclopedia: a good start, not a final source");
  if (hostIn(host, NEWS)) return out("news", 75, "an established news organisation");
  if (host.endsWith(".org")) return out("company", 55, "an organisation's own site (reliable about itself, less about others)");
  return out("company", 45, "a company or personal site (reliable about itself, less about others)");
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * A source is primary for a claim when it is the subject of the claim: the claim is about Acme and the page is Acme's
 * own site, or the claim names the source's own domain. Primary sources win over commentary about them.
 */
export function isPrimaryFor(url: string, about: string | undefined): boolean {
  const host = hostOf(url);
  if (!host || !about) return false;
  const publisher = publisherOf(url);
  const label = norm(publisher.startsWith("github.com/") ? publisher.slice(11) : registrableDomain(host).split(".")[0] ?? "");
  const target = hostOf(/^https?:\/\//i.test(about) ? about : `https://${about}`);
  if (target && /\./.test(about) && registrableDomain(target) === registrableDomain(host)) return true;
  const name = norm(about);
  // The page is the subject's own: its name is the registered name, or begins with it ("Acme Corp" on acme.com). A site whose
  // name merely begins with the subject ("best-widgets-reviews.com" for "best widgets") is not.
  return name.length >= 3 && label.length >= 4 && (label === name || name.startsWith(label));
}
