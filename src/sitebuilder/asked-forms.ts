// Which forms a request asks for beyond "contact us", each with questions that fit it (E-1416). A small model copies what it is
// handed: a booking form for "our book club", one the owner said no to, or "How much do you need" on a patient's form is worse than
// no hint at all. So a form is found by what it is for, never by the word before "form" alone, and the owner's last word on it counts.
import { hasForm, pageFile, type Spec } from "./spec.ts";

/** "Label", "Label*" when it must be answered, "Label:type", "Label:One|Two" for a choice. */
const field = (f: string): Record<string, unknown> => {
  const [label, kind] = f.split(":") as [string, string?], options = kind?.includes("|") ? kind.split("|") : undefined;
  return { label: label.replace("*", ""), ...(options ? { type: "select", options } : kind ? { type: kind } : {}), ...(label.endsWith("*") ? { required: true } : {}) };
};
const WHO = ["Name*", "Email*:email", "Phone:tel"], MORE = "Anything else:textarea";
const VERB = "(?:book|request|make|schedule|arrange|ask for|get|need)", ONE = "(?:(?:an?|your|their|our|the) )?(?:[\\w-]{1,20} ){0,2}";
const MEETING = "(?:appointments?|consultations?|viewings?|lessons?|sessions?|trials?|call ?-?backs?|fittings?|check-?ups?|haircuts?)";

interface Kind {
  name: string;
  /** What "<this> form" is called. */
  noun: RegExp;
  /** What people do with it: "people can ...", "a form to ...". */
  does?: RegExp;
  fields: string[];
}
const re = (source: string): RegExp => new RegExp(`\\b(?:${source})\\b`, "i");
/** The first that fits counts: a "wholesale order form" is for businesses, a "class sign-up form" no booking. */
const KINDS: readonly Kind[] = [
  { name: "Job application", noun: re("jobs?|careers?|employment|hiring|recruit\\w*|staff"), does: re("apply (?:for|to) (?:an? |the |our )?(?:jobs?|positions?|work)"), fields: [...WHO, "Which job is it about*", "Your experience*:textarea", "When could you start"] },
  { name: "Wholesale inquiry", noun: re("wholesale|trade|b2b|bulk|resellers?|stockists?|retailers?"), does: re("wholesale"), fields: ["Business name*", "Email*:email", "Phone:tel", "How much do you need:To try it|Every week|Every month", MORE] },
  { name: "Partner inquiry", noun: re("partner\\w*|sponsor\\w*|vendors?|suppliers?|exhibitors?|corporate|press"), fields: ["Name*", "Company", "Email*:email", "Phone:tel", "What do you have in mind*:textarea"] },
  { name: "Volunteer sign-up", noun: re("volunteer\\w*"), does: re("(?:sign up to )?volunteer|sign up to help"), fields: [...WHO, "When can you help", "What would you like to do:textarea"] },
  { name: "Newsletter", noun: re("news-?letters?|subscri\\w+|mailing[ -]lists?|e-?mail (?:lists?|sign[ -]?ups?)"), does: re("subscribe|(?:sign up|register) (?:for|to) (?:our |the |a |my )?(?:[\\w-]{1,20} )?(?:news-?letters?|mailing list|updates|news)"), fields: ["Name", "Email*:email"] },
  { name: "Waitlist", noun: re("wait(?:ing)?[ -]?lists?|early access|beta|pre-?launch"), does: re("join (?:the |our |a )?(?:wait(?:ing)?[ -]?list|beta)"), fields: ["Name", "Email*:email", "What would you use it for:textarea"] },
  { name: "Membership", noun: re("member\\w*|joining"), does: re("become (?:an? )?members?|join (?:the |our )?(?:club|gym|team|society|association)"), fields: [...WHO, "Why would you like to join:textarea"] },
  { name: "RSVP", noun: re("rsvps?|attendance"), does: re("rsvp"), fields: ["Name*", "Email*:email", "Will you come*:Yes|No", "How many of you:number", "Anything we should know:textarea"] },
  { name: "Quote request", noun: re("quotes?|quotations?|estimates?|proposals?"), does: re(`(?:ask for|request|get|receive) ${ONE}(?:quotes?|quotations?|estimates?)`), fields: [...WHO, "What do you need done*:textarea", "When do you need it"] },
  { name: "Order", noun: re("(?:pre-?)?orders?|ordering|takeaway"), does: re("(?:pre-?)?order"), fields: [...WHO, "What would you like to order*:textarea", "When do you need it:date", MORE] },
  { name: "Appointment request", noun: re(MEETING), does: re(`${VERB} ${ONE}${MEETING}`), fields: [...WHO, "Which day suits you*:date", "What is it about:textarea"] },
  { name: "Sign-up", noun: /^(?:an? )?sign[ -]?ups?$/i, fields: ["Name", "Email*:email"] },
  { name: "Registration", noun: re("regist\\w+|sign[ -]?ups?|enrol\\w*|entry|participa\\w+"), does: re("register|sign up|enrol|enroll"), fields: [...WHO, "What are you signing up for*", MORE] },
  { name: "Booking request", noun: re("bookings?|reserv\\w+|tables?|tours?|visits?|events?|part(?:y|ies)|weddings?|catering|class(?:es)?|rooms?|trips?|rentals?"), does: re("book|reserve|hire|rent|bookings?|reservations?"), fields: [...WHO, "Date*:date", "How many people:number", MORE] },
  { name: "Application", noun: re("applications?|admissions?|grants?|scholarships?|adoptions?"), does: re("apply"), fields: [...WHO, "What are you applying for*", "About you*:textarea"] },
  { name: "Donation", noun: re("donat\\w+|pledges?"), fields: ["Name*", "Email*:email", "How would you like to help*:textarea"] },
  { name: "Intake", noun: re("intake|patients?|clients?|customers?|health|medical"), fields: [...WHO, "Have you been here before:Yes|No", "What can we help you with*:textarea"] },
  { name: "Service request", noun: re("repairs?|services?|maintenance|pick-?ups?|returns?|complaints?|warranty|claims?"), fields: [...WHO, "What do you need*:textarea", "When does it suit you"] },
];
/** A form of another kind says so with its last word: "lost pet report", "prayer request". Any other word may be about its looks. */
const ANY_KIND = /^(?:requests?|reports?|submissions?|referrals?|nominations?|surveys?|consent|waivers?|assessments?|evaluations?|proposals?|audits?)$/i, ALONE = /^(?:referral|nomination|survey|consent|waiver|assessment|evaluation|audit)s?$/i;
/** "A wholesale page with an inquiry form": what it is about stands beside it. */
const INQUIRY = /^(?:in|en)quir(?:y|ies)$/i;

/** Words before "form" that do not say what the form is for; the usual form asks for a name, an email and a message by itself. */
const PLAIN = /^(?:an?|the|this|that|these|those|and|or|with|in|on|of|to|for|as|is|has|have|plus|also|my|our|your|their|its|one|two|three|any|some|each|every|both|own|simple|small|short|long|quick|working|nice|good|proper|real|new|online|web|html|google|multi-?step|responsive|beautiful|clean|modern|free|separate|contact|general|feedback|message|e-?mail|add|make|build|create|include|need|needs|want|wants|like|out|fill|send|submit|no|not|without|remove|drop|delete|skip)$/i;
/** After "form" it is another thing: "form of a story", "form school". */
const OTHER_THING = /^\s{0,3}(?:of|schools?|factors?|letters?|teachers?|studios?|follows)\b/i;
/** They do it somewhere else: by phone, through another company's page. */
const ELSEWHERE = /^[^.;!?\n]{0,40}?\b(?:by (?:phone|calling|e-?mail|text|post)|over the phone|in person)\b|^\s{0,3}(?:[\w']{1,20} ){0,4}(?:through|via|on|with|using) (?!the\b|our\b|my\b|this\b|it\b|an?\b|your\b)\p{Lu}/iu;

const DOING = /(?:\b(?:can|could|may|able to|(?:can|able to)(?: [\w'-]{1,20}){1,5} (?:and|or)|(?:let|allow|help)s?(?: [\w'-]{1,20}){1,4}?(?: to)?|(?:way|page|place|button|link|option|where)(?: for(?: [\w'-]{1,20}){1,3})? to)(?: (?:also|easily|quickly|directly|online|simply|then))?) {1,3}(?:send (?:us )?(?:an? |their |your )?)?$/i;
/** "We can book speakers for you", "reservations by phone only": nothing is asked for on the site. */
const OURS = /\b(?:i|we)(?: (?:also|then|now))? (?:can|could|may)\b[^.;!?\n]{0,60}$/i;
/** The clause up to here is about not having it. "Don't forget the booking form" is not. */
const REFUSED = /(?:\b(?:no|without|nor|neither|instead of|rather than|remove|drop|delete|skip|avoid|leave out|take out|take off|get rid of)(?: [\w'-]{1,20}){0,3}|\b(?:not|never|(?:do|does|did|wo|ca|should|need|is|are)n['\u2019]?t|cannot)(?! forget)(?: [\w'-]{1,20}){0,6}) {0,3}$/i;
const CLAUSE = /[.,;:!?()\n]|\b(?:but|then|and (?=i\b|we\b|it\b|they\b|want|need|would|also|add|please|have))/gi;
const clause = (before: string): string => before.slice([...before.matchAll(CLAUSE)].reduce((n, m) => m.index + m[0].length, 0));
const refusedAt = (request: string, at: number): boolean => REFUSED.test(clause(request.slice(Math.max(0, at - 90), at)));

export interface AskedForm {
  name: string;
  section: { type: "contact"; formTitle: string; fields: Array<Record<string, unknown>> };
  /** Whether a form with these words on it is the one. */
  fits: (text: string) => boolean;
}
const titled = (words: string[]): string => { const t = words.map((w) => (/^(?:rsvps?|b2b|vip)$/i.test(w) ? w.toUpperCase() : w.toLowerCase())).join(" "); return t.charAt(0).toUpperCase() + t.slice(1); };
const asked = (kind: Kind, name = kind.name): AskedForm => ({ name, section: { type: "contact", formTitle: name, fields: kind.fields.map(field) }, fits: (text) => kind.noun.test(text) || kind.does?.test(text) === true || text.toLowerCase().includes(name.toLowerCase()) });

/** Where a request names a form: from its first word to its last, and up to what is said about its use. */
interface Hit { at: number; end: number; till: number; kind: Kind; name?: string }
function hitsIn(request: string): Hit[] {
  const hits: Hit[] = [];
  const nounIn = (text: string) => KINDS.find((k) => k.noun.test(text));
  for (const m of request.matchAll(/\b(?:forms?|questionnaires?)\b/gi)) {
    const end = m.index + m[0].length, after = request.slice(end, end + 90);
    if (OTHER_THING.test(after)) continue;
    const words = /(?:[\p{L}\p{N}'-]{1,30} {1,3}){1,4}$/u.exec(request.slice(Math.max(0, m.index - 124), m.index))?.[0].trim().split(/ +/) ?? [], from = words.findLastIndex((w) => PLAIN.test(w)) + 1, own = words.slice(from).slice(-3);
    // "Prices in table form" is a way of writing, no form.
    if (/^in$/i.test(words[from - 1] ?? "")) continue;
    const about = own.length === 1 && INQUIRY.test(own[0]!) ? KINDS.find((k) => k.name.endsWith("inquiry") && k.noun.test(clause(request.slice(Math.max(0, m.index - 90), m.index)) + after.split(/[.;!?\n]/)[0]!)) : undefined;
    if (about) { hits.push({ at: m.index, end, till: end, kind: about }); continue; }
    const kind = own.length ? nounIn(own.join(" ")) ?? (ANY_KIND.test(own.at(-1)!) && (own.length > 1 || ALONE.test(own[0]!)) ? { name: titled(own), noun: /$^/, fields: [...WHO, `${titled(own)}*:textarea`] } : undefined) : undefined;
    if (kind) { hits.push({ at: Math.max(0, m.index - own.join(" ").length - 1), end, till: end, kind, name: titled(own) }); continue; }
    // "A form to book a table", "a form where cafes can ask for a quote".
    const use = own.length ? null : /^ {1,3}(?:to|for|where|so|with which|which|that) ([^.;!?\n]{1,70})/i.exec(after), does = use && KINDS.find((k) => k.does?.test(use[1]!));
    if (does && !ELSEWHERE.test(after)) hits.push({ at: m.index, end, till: end + use[0].length, kind: does });
  }
  const phrase = (source: string, of: (text: string) => Kind | undefined, before?: RegExp, named = false) => {
    for (const m of request.matchAll(new RegExp(`\\b(?:${source})\\b`, "gi"))) {
      const end = m.index + m[0].length;
      const left = request.slice(Math.max(0, m.index - 110), m.index), kind = (!before || before.test(left)) && !OURS.test(left) ? of(m[0]) : undefined;
      if (kind && !ELSEWHERE.test(request.slice(end, end + 70))) hits.push({ at: m.index, end, till: end, kind, ...(named ? { name: titled([m[0]]) } : {}) });
    }
  };
  // "People can book a table": what they do there is a form, too.
  phrase(KINDS.flatMap((k) => (k.does ? [k.does.source.slice(5, -3)] : [])).join("|"), (t) => KINDS.find((k) => k.does?.test(t)), DOING);
  phrase("online (?:bookings?|reservations?|ordering|appointments?|registration)", nounIn);
  phrase("(?:news-?letter|mailing list|e-?mail|wait(?:ing)?[ -]?list|volunteer|membership|event|class) (?:sign[ -]?ups?|subscriptions?)", nounIn, undefined, true);
  phrase("(?:bookings?|reservations?)(?! (?:fees?|policy|terms|rules|numbers?|links?|desk|office|hours|costs?|prices?|signs?)\\b)", nounIn, /\bwith\b[^.;!?\n]{0,90}$/i);
  return hits.sort((a, b) => a.at - b.at);
}
/** The forms a request asks for, in its order: at most three, for a plan. */
export function formsAskedFor(request: string, most = 3, hits: readonly Hit[] = hitsIn(request)): AskedForm[] {
  // An account needs a server: no form of a page makes one.
  const accounts = /\b(?:log[ -]?in|accounts?|passwords?)\b/i.test(request), out = new Map<Kind | string, AskedForm>();
  for (const h of hits) {
    if (accounts && /^(?:Sign-up|Registration)$/.test(h.kind.name)) continue;
    const key = KINDS.includes(h.kind) ? h.kind : h.kind.name;
    if (refusedAt(request, h.at)) out.delete(key);
    else if (!out.has(key)) out.set(key, asked(h.kind, h.name));
  }
  return [...out.values()].slice(0, most);
}

/** The usual form asks for name, email and message. "A contact form for wholesale orders" is one form, and that one is no usual one. */
const USUAL = "contact|message|feedback";
function contactFormAsked(request: string, hits: readonly Hit[], called = USUAL): boolean {
  let wanted = false;
  for (const m of request.matchAll(new RegExp(`\\b(?:${called})(?:[ -]us)? forms?\\b`, "gi"))) if (!hits.some((h) => h.end === m.index + m[0].length)) wanted = !refusedAt(request, m.index);
  return wanted;
}
/** What visitors are to send, said without the word "form": contact, an address they leave, a list they join, something they describe (E-2055). */
const WISH = new RegExp(["\\bcontact\\b(?! (?:details|info(?:rmation)?|data|numbers?)\\b)", "\\b(?:write|talk|speak|message|e-?mail|ask|tell|text|reach|send)(?: to)? us\\b", "\\bget in touch\\b", "\\btheir (?:e-?mails?|names?|details|(?:phone )?numbers?|address(?:es)?)\\b",
  "\\b(?:collect|gather|capture)(?:s|ing)? [^.;!?\\n]{0,30}\\b(?:e-?mails?|address(?:es)?|names?|leads?|details)\\b", "\\b(?:news-?letters?|mailing[ -]lists?|sign(?:ing)?[ -]?ups?|wait(?:ing)?[ -]?lists?|subscri\\w+|register|registrations?|enrol\\w*|rsvps?|reserv(?:e|ations?)|(?:in|en)quir\\w+|feedback)\\b",
  "\\b(?:can|could|able to|way to|want to|like to|let [\\w'-]{1,20}|allow [\\w'-]{1,20} to)(?: (?:also|even|easily|simply|directly|then))? (?:describe|tell|ask|send|leave|submit|upload|report|request|apply|order|book|join|write|message|reach|e-?mail|enter|fill|sign|put|vote|comment|rate|review)\\b"].join("|"), "gi");
/** Whether a request holds such a wish beside the forms it names. When in doubt it does: a form is let go with a reason then, not in silence. */
function wishesMore(request: string, hits: readonly Hit[]): boolean {
  let rest = request.replace(new RegExp(`\\b(?:${USUAL})(?:[ -]us)? forms?\\b`, "gi"), (m) => " ".repeat(m.length));
  for (const h of hits) rest = rest.slice(0, h.at) + " ".repeat(h.till - h.at) + rest.slice(h.till);
  return [...rest.matchAll(WISH)].some((m) => !refusedAt(rest, m.index));
}
const REACH = /\b(?:contact|reach us|get in touch|visit|find us)\b/i;

interface FormThere { file: string; at: string; page: number; words: string; title: string; /** With questions of its own, not the usual name, email and message. */ own: boolean }
const formsOn = (spec: Spec): FormThere[] => (spec.kind === "app" ? [] : spec.pages.flatMap((p, pi) => p.sections.flatMap((x, si) => (hasForm(x) || (x.type === "html" && /<form\b/i.test(x.html))
  ? [{ file: pageFile(p.slug), at: `pages.${pi}.sections.${si}`, page: pi, words: JSON.stringify(x), title: `${(x as { formTitle?: string }).formTitle ?? x.title ?? ""}`.toLowerCase(), own: x.type === "html" || (x.type === "contact" && x.fields !== undefined) }] : []))));

/**
 * Whether every form the owner named is still there under the title it had, and nothing else was asked for that visitors send: then a
 * form that went was one nobody asked for (E-2051, E-2055). Live, a "Get in touch" form and the wholesale form they wanted became one,
 * and the finished site failed two checks for it.
 */
export function askedFormsStay(was: Spec, spec: Spec, said: string): boolean {
  // "A wholesale inquiry form" is one form, so an inquiry alone does not count as the usual one here.
  const hits = hitsIn(said), all = formsAskedFor(said, Infinity, hits), plain = contactFormAsked(said, hits) ? 1 : 0, then = formsOn(was), now = formsOn(spec);
  return all.length + plain > 0 && now.length >= all.length + plain && !wishesMore(said, hits) && (!plain || now.some((f) => !f.own || /"textarea"|<textarea\b/i.test(f.words)))
    && all.every((a) => {
      // The one they asked for is the one whose title says so; another that only mentions it does not stand in for it.
      const says = (f: FormThere): number => (f.title.includes(a.name.toLowerCase()) ? 3 : a.fits(f.title) ? 2 : a.fits(f.words) ? 1 : 0), theirs = then.filter((f) => f.own && says(f) > 0), best = Math.max(0, ...theirs.map(says));
      return best > 0 && theirs.filter((f) => says(f) === best).every((f) => now.some((g) => g.own && g.title === f.title));
    });
}

const CONTACT = { name: "Contact", section: { type: "contact", title: "Contact" }, fits: (t: string): boolean => REACH.test(t) };
/**
 * The form the owner's words ask for and the site does not have: it has only the usual one, lacks one of several, or has none at
 * all. `fix` puts it right as it stands: on the page that is there for it, else on one of its own. The usual form is turned into it only
 * when nobody asked for that one, too (E-2055).
 */
export function owedForm(spec: Spec, said: string): { name: string; say: string; fix: Array<{ at: string; value: unknown }> } | undefined {
  if (spec.kind === "app") return undefined;
  const hits = hitsIn(said), forms = formsOn(spec), own = forms.filter((f) => f.own), usual = forms.find((f) => !f.own), all = formsAskedFor(said, 3, hits), plain = contactFormAsked(said, hits);
  const few = forms.length < all.length + (plain ? 1 : 0), owed = few || own.length < all.length ? all.find((a) => !own.some((f) => a.fits(f.words))) : undefined;
  if (owed && usual && !plain) return { name: owed.name, say: `The form on ${usual.file} asks for name, email and message only. For the "${owed.name}" they asked for, give it its own questions`, fix: [{ at: `${usual.at}.fields`, value: owed.section.fields }] };
  const form = owed ?? ((forms.length ? few && plain && !usual : contactFormAsked(said, hits, `${USUAL}|inquiry|enquiry`)) ? CONTACT : undefined);
  if (!form) return undefined;
  const its = spec.pages.findIndex((p) => p.slug !== "" && form.fits(`${p.title} ${p.slug.replace(/-/g, " ")}`)), page = (form === CONTACT && its >= 0 ? its : own[0]?.page) ?? (its >= 0 ? its : usual?.page ?? -1);
  const slug = form.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "form";
  return { name: form.name, say: `The "${form.name}" form they asked for is not there yet. Add it`, fix: [page >= 0 ? { at: `pages.${page}.sections.+`, value: form.section } : { at: "pages.+", value: { slug, title: form.name, sections: [form.section] } }] };
}
