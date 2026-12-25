// Is a link on a page something to read, or does it carry something out (E-1881)? "Cancel appointment", "Yes, I'll be there"
// and "Unsubscribe" on a page made for one person often act as soon as their address is opened, so IMPEX never lists them as
// pages to read: a question about an appointment must not cancel it. IMPEX sends no cookie and no sign-in, so a link can act
// for somebody only if its address says for whom: with an id or a query in it. A site's general "/cancel" is a page like any
// other. What is left out here is still named in the page's own text; only its address is not offered.
// Of 11,095 links on 144 ordinary pages (2026-12-23) 80 were left out, 55 of them a wiki's "edit".

const DOES = "cancel|unsubscribe|opt[-_ ]?(?:out|in)|delete|remove|confirm|verify|approve|accept|decline|reject|deny|check[-_ ]?(?:out|in)|renew|(?:de|re)?activate|log[-_ ]?(?:out|off)|sign[-_ ]?out|rsvp|withdraw|revoke|dismiss|disable|enable|reschedule|re-?order|(?:buy|order) again|pay (?:now|[^\\p{L}\\p{N}]?\\d+)";
/** The same in Spanish, French and German, where the thing may stand before it: "Termin absagen". */
const ABROAD = "cancelar|anular|confirmar|eliminar|borrar|aceptar|rechazar|darse de baja|annuler|confirmer|supprimer|accepter|refuser|se d[ée]sabonner|absagen|zusagen|stornieren|k[üu]ndigen|abbestellen|abmelden|best[äa]tigen|l[öo]schen|ablehnen";
/** More of them, for a link that holds an id of its page or somebody's key: elsewhere they are pages to read ("Register with a GP"). */
const DOES_HERE = "going|not going|attending|interested|count me|agree|disagree|ok(?:ay)?|sure|pay|buy|edit|resend|submit|claim|redeem|vote|rate|pause|resume|skip|snooze|join|leave|flag|mute|hide|favou?rite|(?:un)?follow|upgrade|downgrade|extend|reserve|refund|finish|reopen|apply|register|subscribe|(?:un)?lock|running late|not me|(?:it|this|that) (?:was|is)|i|i'\\p{L}+"
  + "|(?:move|change|update|send|text|call|e-?mail|notify|remind|stop|mark|report|block|save|like|switch|book|add|sign|release|return|start|end|close|request|transfer|share|keep|let|use|get)(?=[^\\p{L}\\p{N}]*$| (?:me|us|them|him|her|it|this|that|these|my|your|the|an?|to|as|now|here|off|on)(?![\\p{L}\\p{N}]))";
const FIRST = "^[^\\p{L}\\p{N}]*(?:(?:please|just|(?:click|tap|press)(?: here)?(?: to)?|i(?:'d like| want) to)[ ,]+)?", SHORT = "(?![\\p{L}\\p{N}])(?:[^\\p{L}\\p{N}]+[\\p{L}\\p{N}']+){0,5}[^\\p{L}\\p{N}]*$";
const ORDER = new RegExp(`${FIRST}(?:${DOES}|(?:\\p{L}+ ){0,3}(?:${ABROAD}))${SHORT}`, "iu"), ORDER_HERE = new RegExp(`${FIRST}(?:${DOES_HERE})${SHORT}`, "iu");
/** "No, thanks" is an answer, "No Country for Old Men" and "No. 10" are not. */
const ANSWER = /^[^\p{L}\p{N}]*(?:yes|no|nope|maybe)(?:\s*$|\s*[,!:]|\.(?!\s*\d)|\s+(?:i|i'\p{L}+|we|thanks?|please|not|sorry|keep|count)(?![\p{L}\p{N}]))/iu;
const EXPLAINS = /(?<!\p{L})(?:how|why|c[óo]mo|comment|wie|explained|times|guide|instructions?|faqs?|deadlines?)(?!\p{L})/iu;
const IN_ADDRESS = new RegExp(`[/?&=](?:${`${DOES.replace(/\|pay .*$/, "")}|${ABROAD}`.replaceAll(" ", "[-_]?")})(?:[-_][a-z]+)?(?:[/?&=.]|$)`, "i");
/** There is something to read behind it. */
const INFORMS = new RegExp(["\\b(?:how|why|what|when|where|who|which|about|details?|info\\w*|status|track\\w*|program(?:me)?|schedule|agenda|itinerary|calendar|menu|polic(?:y|ies)|terms|conditions|rules?|faqs?|help|support|contact|directions?|maps?|locations?|hours|times?|dates?|pric\\w+|costs?|fees?|rates",
  "photos?|pictures|gallery|guests?|speakers?|documents?|files?|downloads?|print|pdf|invoices?|receipts?|statements?|results?|history|overview|summary|description|instructions?|guide|view|show|read|more|next|previous|pages?|parts?|chapters?|list|explained|reviews?|news|limits?|options)\\b|\\bsee (?!you)"].join("|"), "i");
const KEYED = /[?&](?:t|k|h|u|s|key|token|sig\w*|auth\w*|hash|code|uid|otp)=/i;
/** The days of an article's address say nothing about a person. */
const DAY = /\/(?:19|20)\d\d(?:[-/]\d\d?){0,2}(?=\/|$)/g;

const plain = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
/** Parts of an address that name one thing or one person: "77", "abc123", a value of its query, a long unbroken part. */
const idsOf = (url: URL): string[] => [...url.pathname.replace(DAY, "").split("/").map(plain), ...url.searchParams.values()].filter((x) => /\d|[a-z][A-Z]/.test(x) || x.length > 30);
/** Long, mixed, and no word in it: only the person it was made for has it. "pcmcat1764019250259" is a shop's department. */
const isKey = (id: string): boolean => id.length >= 16 && /\d/.test(id) && (id.match(/[a-z](?=[\dA-Z])|[A-Z](?=\d)|\d(?=[A-Za-z])/g)?.length ?? 0) >= 4 && !/(?<![\p{L}\p{N}])\p{L}{4,}(?![\p{L}\p{N}])/u.test(id);

/** Whether opening the link `text` to `url` on the page `page` may do something, not only show something. */
export function mayAct(text: string, url: URL, page: URL): boolean {
  const ids = idsOf(url);
  if (!url.search && !ids.length) return false;
  if (IN_ADDRESS.test(plain(url.pathname + url.search)) || ANSWER.test(text)) return true;
  if (EXPLAINS.test(text)) return false;
  if (ORDER.test(text)) return true;
  const own = new Set(idsOf(page)), shared = ids.filter((x) => own.has(x));
  if (shared.some(isKey) && !INFORMS.test(text)) return true; // to open it is to act as that person
  return (shared.length > 0 || ids.some(isKey) || KEYED.test(url.search)) && ORDER_HERE.test(text);
}
