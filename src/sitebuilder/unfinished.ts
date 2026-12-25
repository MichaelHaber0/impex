// Words on a site that are not finished (E-1414). Text nobody wrote ("Your text here", "{{business_name}}") is the builder's own work
// and stops the build. A fact nobody gave ("[phone number]", "Price: TBD") or a made-up one (John Doe) only the owner can settle: its
// section is shown as an example and named. Judged by the shape of the words: a sentence that only uses them stays as it is.
import type { OwnersWords } from "./owner-words.ts";

/** open: nobody gave it yet. fact: made up. reserved: can be nobody's, whoever wrote it. */
export interface Unfinished { what: string; kind?: "open" | "fact" | "reserved"; words: string }

/** What the blanks of a template are called. */
const FIELD = "(?:company|client|business|brand|customer|owner|contact|phone|e-?mail|street|city|town|state|zip|country|location|address|first|last|full|name|date|year|month|day|time|hours|price|amount|number|title|role|position|website|site|url|link|logo|image|photo|picture|product|service|tagline|slogan|quote|testimonial|review|story|text|content|copy|description|headline|paragraph|details?)";
const FIELDS = `${FIELD}(?:(?:[ ,/&_-]|or |and ){1,3}${FIELD}){0,4}`;
/** What a writer still has to write. */
const COPY = "(?:text|content|copy|description|headline|heading|title|subtitle|tagline|slogan|quote|testimonial|review|story|paragraph|image|photo|picture|logo|link|bio|caption|details?|intro|introduction|summary)";
const OF_THEIRS = "(?:company|business|brand|shop|store|website)";
const NTH = "(?:#?\\d{1,2}|one|two|three|four|five|six)";
const THING = "(?:service|product|feature|item|project|benefit)";
const LINE_ENDS = "[.!\\u2026]{0,3}$";

type Rule = [re: RegExp, what: string, kind?: Unfinished["kind"], /** Looks at the markup itself, where an address can stand. */ raw?: true];
const RULES: Rule[] = [
  [/\blorem ipsum\b|\bdolor sit amet,? consectetur\b/gi, "Lorem ipsum"],
  [new RegExp(`\\[\\s{0,3}(?:(?:insert|enter|your|add (?:your|the|an?))\\s[^\\]\\n]{1,50}|${OF_THEIRS}(?:[ _-](?:name|title|logo|tagline|description))?)\\s{0,3}\\](?!\\()`, "gi"), "a bracketed field such as [Your name]"],
  [new RegExp(`\\{\\{[^{}\\n]{1,60}\\}\\}|\\$\\{[^{}\\n]{1,60}\\}|\\{\\s{0,3}${FIELDS}\\s{0,3}\\}`, "gi"), "a template field such as {company name}"],
  [/<\s{0,3}(?:your|insert|enter)\s[^<>\n]{1,40}>/gi, "a template field such as <your email>", undefined, true],
  [new RegExp(`(?:^|[.!?:(]\\s{0,3})(?:(?:insert|add|enter|put|write|type|place)\\s(?:your\\s|the\\s|an?\\s|some\\s)?(?:[a-z]{1,20}\\s)?${COPY}|(?:your\\s)?(?:[a-z]{1,20}\\s)?(?:${COPY}|name|address|${OF_THEIRS}\\s${FIELD}))\\s(?:goes\\s|comes\\s)?here(?=\\s{0,3}(?:[.!?)]|$))`, "gim"), "placeholder wording"],
  [/\bYour (?:Company|Business|Brand) Name\b(?!\s(?:on|in|at|with|and)\b)/g, "placeholder wording"],
  [/\bplaceholder (?:text|content|copy|image|photo|picture|name|address|description|title|heading|paragraph|for)\b|\b(?:is|as|just|only|still) (?:an? )?placeholder\b|^placeholder$/gim, "placeholder wording"],
  [new RegExp(`\\b(?:description|details|name|text|title|summary) (?:of|for) (?:the |your )?${THING} (?:${NTH}|x)\\b|^(?:${THING}|testimonial|question|answer|heading|subtitle|paragraph|customer|client|team member|member|person|partner) (?:${NTH}|[a-c]|name)[.!:]?$`, "gim"), "a numbered stand-in such as Service 1"],
  [/^sample (?:text|title|heading|headline|content|description|paragraph|copy|name|caption)\b[^\n]{0,20}$/gim, "placeholder wording"],
  [/^(?:write|add|insert|put) (?:an?|the|your|some|more|one|two)\s[^.!?\n]{0,60}\babout (?:your|the) (?:business|company|products?|services?|team|brand|shop|store)[.!]?$/gim, "an instruction instead of the text"],
  [/\bTODO\s{0,3}[:(\u2013-][^\n]{0,20}|^TODO$|\bFIXME\b/gm, "a TODO"],

  [new RegExp(`\\[\\s{0,3}${FIELDS}\\s{0,3}\\](?!\\()`, "gi"), "a field nobody filled in", "open"],
  [new RegExp(`^(?:(?:this|the|our) )?(?:(?:page|section|site|website|shop|store|content|description|menu|story|text|photos?|pictures?|images?|gallery|more|(?:more )?(?:details|information|info)) )?(?:is |are |will be )?(coming soon)${LINE_ENDS}`, "gim"), "a part that nobody finished", "open"],
  [new RegExp(`^(?:(?:this|the|our) )?(?:(?:page|section|site|website) )?(?:is )?(?:still |currently )?(under construction)${LINE_ENDS}`, "gim"), "a part that nobody finished", "open"],
  [new RegExp(`^(more (?:details?|info(?:rmation)?|photos|pictures) (?:to follow|to come|soon|(?:will )?follow soon))${LINE_ENDS}`, "gim"), "a part that nobody finished", "open"],
  [/(?:^|[:(\u2013-]\s{0,3}|\b(?:is|are|[Dd]ate|[Tt]ime|[Pp]rices?|[Vv]enue|[Ll]ocation|[Hh]ours|[Mm]enu|[Dd]etails)\s)(TB[ACD]|[Tt]o be (?:announced|confirmed|determined|decided|added|advised))(?=\s{0,3}(?:[).,;!]|$))|^(tb[acd])[.!]?$/gm, "a fact nobody gave yet", "open"],
  [/\p{Sc}\s?[Xx]{1,4}(?:[.,][Xx]{1,2})?(?![\p{L}\d])|\b[Xx]{2}:[Xx]{2}\b|\b[Xx]{2,3}(?:\s?%|\+?\s(?:years|clients|customers|projects|people|guests|cafes|countries|employees)\b)/gu, "a number nobody filled in", "open"],
  [/\b(?:name surname|firstname lastname)\b/gi, "a name nobody filled in", "open"],

  [/\b(?:123 main st|1234 main street|555-?(?:01\d\d|1234|0100))\b|\bmusterstra(?:ß|ss)e\b|\bmusterstadt\b/gi, "an invented address or phone number", "fact", true],
  [/\b(?:john|jane) (?:doe|smith)\b(?!\s(?:&|and)\s(?:sons?|co|daughters?|bro(?:ther)?s|partners|company)\b)|\b(?:max|erika) mustermann\b/gi, "an invented person (John Doe)", "fact", true],
  [/\bexample\.(?:com|org|net)\b/gi, "an example.com address", "reserved", true],
  [/\b(?:xxx[- ]xxx|000[- ]0000|\(?555\)? ?555)/gi, "an invented phone number", "fact", true],
];

/** The label of a form field or a table column says what goes in it: "Item name" is finished there (E-2134). */
const NAMES_A_FIELD = /(<(?:label|th)\b[^<>]{0,300}>\s{0,20}(?:<span\b[^<>]{0,300}>\s{0,20})?|\saria-label\s?=\s?["'])[a-z -]{1,30} name\s?[:*]?(?=\s{0,20}[<"'])/gi;

/** What markup shows or reads out, a line for each tag: its text and the words of its alt, title and label attributes. The names of
 * attributes and classes are not on the page (E-1416), and the hint of a field tells the visitor what to type. */
const shown = (s: string): string => s.replace(/<!--[^]*?-->/g, "\n").replace(NAMES_A_FIELD, "$1").replace(/<[a-z/](?:"[^"]*"|'[^']*'|[^'"<>])*>/gi, (tag) => `\n${[...tag.matchAll(/\s(?:alt|title|aria-label|value)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]).join("\n")}\n`)
  .split("\n").map((l) => l.replace(/^[\s*_#>-]{1,40}/, "").replace(/[\s*_]{1,40}$/, "")).join("\n");

/** Everything unfinished or made up in a text. What the owner said is neither: a Jane Smith at 123 Main St exists, and a page can be
 * meant to say "coming soon". */
export function unfinished(s: string, owner?: OwnersWords): Unfinished[] {
  const text = shown(s), markup = s.replace(/\splaceholder\s*=\s*(?:"[^"]*"|'[^']*')/gi, " ");
  return RULES.flatMap(([re, what, kind, raw]) => {
    const from = raw ? markup : text;
    for (const m of from.matchAll(re)) {
      const said = m[1] ?? m[2] ?? m[0];
      if (kind !== "reserved" && owner && (owner.has(said) || owner.phone(said))) continue;
      return [{ what, ...(kind ? { kind } : {}), words: from.slice(Math.max(0, m.index - 20), m.index + m[0].length + 30).replace(/\s+/g, " ").trim() }];
    }
    return [];
  });
}
export const placeholderIn = (s: string): string | undefined => unfinished(s)[0]?.what;
/** What only the owner can settle in a text, when nothing else in it is unfinished. */
export const inventedFact = (s: string, owner?: OwnersWords): string | undefined => { const hits = unfinished(s, owner); return hits.length && hits.every((h) => h.kind) ? hits[0]!.what : undefined; };
