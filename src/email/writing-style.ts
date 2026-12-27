// How he writes to other people (ADR-0440, GitHub 319), so that a mail written for him sounds like him: read by plain code from what he sent himself,
// one profile for each mail account, and the rules he says himself ("I never say Best regards"), which come first. No model reads his mail for this and
// nothing of what his mails say goes into a prompt: only his greeting, his sign-off (both of a fixed kind: a word of greeting or of goodbye and a name)
// and counts. It is about style alone: it never sends, never allows a send and names no recipient.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { ownerName } from "../shared/owner.ts";
import { STYLE_WORDS, WRITES_MAIL } from "../shared/mail-style-words.ts";
import { jsonFile, listIn } from "../shared/json-store.ts";
import { answers, forwards, othersMail } from "../shared/others-mail.ts";
import { isSecret } from "../shortcuts/private.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import type { Records } from "../undo/changes.ts";
import type { MailAccount, MailAccounts } from "./accounts.ts";
import type { Mail } from "./gmail.ts";

const DAY = 86_400_000;
export const FEWEST = 5, SAMPLE = 40, STALE_MS = 30 * DAY;
const MONTHS_BACK = 180, LOOK_AT = 100, AT_ONCE = 4, RETRY_MS = 3 * DAY, MOST_RULES = 30;

const counted = z.object({ text: z.string(), count: z.number() });
const profileShape = z.object({
  account: z.string(), label: z.string(), builtAt: z.number(), sampleCount: z.number(),
  greeting: counted.optional(), signOff: counted.optional(),
  sentences: z.number(), paragraphs: z.number(), tone: z.enum(["formal", "neutral", "casual"]),
  contractions: z.boolean(), exclamations: z.boolean(), emoji: z.boolean(), language: z.string().optional(), examples: z.array(z.string()),
});
const ruleShape = z.object({ id: z.string(), text: z.string(), never: z.array(z.string()).optional(), account: z.string().optional(), at: z.number(), private: z.literal(true).optional() });
export type StyleProfile = z.infer<typeof profileShape>;
export type StyleRule = z.infer<typeof ruleShape>;
interface Kept { profiles: StyleProfile[]; rules: StyleRule[] }

// ---- Reading one mail

const NAME = "\\p{Lu}[\\p{L}'’.-]{0,20}", EVERYONE = "all|everyone|everybody|team|there|folks|guys|both|friends|alle|zusammen|todos|equipo|tous|tutti";
const GREET = "hi|hey|hello|hiya|howdy|dear|greetings|good (?:morning|afternoon|evening|day)|morning|hola|buen[oa]s? (?:d[ií]as|tardes|noches)|estimad[oa]|querid[oa]|bonjour|bonsoir|salut|ch[eè]re?|hallo|liebe[rs]?|guten (?:tag|morgen|abend)|moin|sehr geehrte[rs]?|ciao|gentile|car[oa]|buongiorno|ol[aá]|bom dia|boa tarde|prezad[oa]|beste|שלום|היי|הי|привет|здравствуйте|добрый день";
const GREETING = new RegExp(`^((?i:${GREET}))(?![\\p{L}'’])(?:,? +(?:((?i:${EVERYONE}))(?!\\p{L})|((?:(?i:mrs?|ms|dr|prof|herr|frau|sr|sra|mme|m)\\.? )?(?!I\\b)${NAME}(?: (?:(?:and|&|y|et|und|e) )?${NAME}){0,2}|\\p{Ll}[\\p{L}'’-]{1,20}(?=[,!:]? *$))))? *([,!.:–-]|$)`, "u");
const BYE = "(?:many |best |warm(?:est)? |kind(?:est)? |with )?(?:thanks|regards|thank you|wishes)(?: (?:so much|very much|again|a lot|a million|in advance|and regards|all))?|thx|ty|best|all the best|all my best|cheers|sincerely|yours(?: truly| sincerely| faithfully)?|respectfully|cordially|warmly|talk soon|speak soon|see you(?: soon| then)?|take care|love|xo+|have a (?:good|great|nice) (?:day|one|weekend|week|evening)|saludos(?: cordiales)?|un (?:saludo|abrazo)|(?:muchas |mil )?gracias|atentamente|(?:bien )?cordialement|merci(?: beaucoup| d'avance)?|bien à (?:vous|toi)|bises|(?:mit )?(?:freundlichen|besten|vielen|viele|liebe|lieben|schöne) grü(?:ß|ss)en?|vielen dank|danke(?: dir| ihnen)?|gru(?:ß|ss)|mfg|vg|lg|grazie(?: mille)?|(?:cordiali|distinti) saluti|obrigad[oa]|abraços?|atenciosamente|(?:met )?vriendelijke groet(?:en)?|groet(?:en|jes)?|תודה(?: רבה)?|בברכה|спасибо|с уважением";
const CLOSING = new RegExp(`^((?i:${BYE}))(?!\\p{L})([,!.]|(?: ?[-–])?)(?: *(${NAME}(?: ${NAME}){0,2}))?[.!]?$`, "u");
const ONLY_NAME = new RegExp(`^(?:[-–—~] ?)?(${NAME}(?: ${NAME}){0,2})[.!]?$`, "u");
const SIGNATURE = /^(?:--|__+|—)\s*$|^(?:sent (?:from (?:my|outlook|mail|yahoo|proton|the all)|with (?:proton|spark|superhuman|airmail)|via (?:superhuman|my))|get outlook for|gesendet von mein|von meinem \S+ gesendet|envoy[eé] (?:de|depuis) mon|enviado desde mi|inviato da|נשלח מ)/i;
const EVENT = /^\s*(?:accepted|declined|tentative|tentatively accepted|invitation|updated invitation|cancell?ed(?: event)?|new time proposed|automatic reply|out of office|zugesagt|abgelehnt|aceptado|accepté)\s*:/i;
const EMOJI = /\p{Extended_Pictographic}/u, SMILEY = /(?:^|\s)[:;]-?[)DP(](?=\s|$)/m;

interface Read { greeting: string; signOff: string; body: string }
/** The parts of a mail he wrote himself; undefined where nothing of it is a sentence of his. */
export function readOwnMail(m: Pick<Mail, "text" | "to">): Read | undefined {
  let lines = m.text.slice(0, 40_000).replace(/\r\n?/g, "\n").split("\n");
  const others = othersMail(lines);
  if (others) lines = lines.slice(0, others.at);
  const quoted = lines.findIndex((l) => /^\s*>/.test(l));
  if (quoted >= 0) lines = lines.filter((l) => !/^\s*>/.test(l));
  const sig = lines.findIndex((l) => SIGNATURE.test(l.trim()));
  if (sig >= 0) lines = lines.slice(0, sig);
  let own = lines.map((l) => l.trim());
  while (own.length && !own[0]) own.shift();
  while (own.length && !own.at(-1)) own.pop();
  let greeting = "", greeted = "";
  const g = GREETING.exec((own[0] ?? "").slice(0, 200));
  if (g) {
    const everyone = g[2]?.toLowerCase(), name = g[3];
    greeted = (name ?? "").toLowerCase();
    greeting = `${capital(g[1]!)}${everyone ? ` ${everyone}` : name ? " <name>" : ""}${g[4] && g[4] !== "." ? g[4] : ""}`;
    own = [own[0]!.slice(g[0].length).trim(), ...own.slice(1)];
    while (own.length && !own[0]) own.shift();
  }
  let signOff = "";
  const from = Math.max(0, own.length - 7);
  for (let i = own.length - 1; i >= from; i--) {
    const c = CLOSING.exec(own[i]!.slice(0, 120));
    if (!c) continue;
    const next = own.slice(i + 1).find(Boolean)?.slice(0, 80) ?? "", below = ONLY_NAME.exec(next)?.[1] ?? /^\p{Ll}{1,12}$/u.exec(next)?.[0];
    // "Thanks, Dana" at the end is said to Dana: the name is not his.
    const theirs = c[3] !== undefined && (greeted.startsWith(c[3].toLowerCase()) || m.to.toLowerCase().includes(c[3].toLowerCase()));
    signOff = `${capital(c[1]!)}${c[2]?.trim() ?? ""}${c[3] && !theirs ? ` ${c[3]}` : below ? `\n${below}` : ""}`;
    own = own.slice(0, i);
    break;
  }
  if (!signOff && own.length > 1) {
    const last = ONLY_NAME.exec(own.at(-1)!.slice(0, 80))?.[1];
    if (last && !m.to.toLowerCase().includes(last.toLowerCase())) { signOff = last; own = own.slice(0, -1); }
  }
  const body = own.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return (body.match(/\p{L}{2,}/gu) ?? []).length < 3 ? undefined : { greeting, signOff, body };
}
const capital = (t: string) => { const s = t.toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

const median = (all: number[]): number => [...all].sort((a, b) => a - b)[Math.floor((all.length - 1) / 2)] ?? 0;
/** What he uses most, where it is a habit: in at least three mails and a third of them. */
function habit(all: readonly string[]): { text: string; count: number } | undefined {
  const n = new Map<string, { text: string; count: number }>();
  for (const t of all) if (t) { const k = t.toLowerCase().replace(/[^\p{L}\p{N}<>]+/gu, " ").trim(), had = n.get(k); n.set(k, { text: had?.text ?? t, count: (had?.count ?? 0) + 1 }); }
  const top = [...n.values()].sort((a, b) => b.count - a.count)[0];
  return top && top.count >= 3 && top.count * 3 >= all.length ? top : undefined;
}
const TONGUES: ReadonlyArray<[string, RegExp]> = [
  ["Hebrew", /\p{Script=Hebrew}/gu], ["Arabic", /\p{Script=Arabic}/gu], ["Russian", /\p{Script=Cyrillic}/gu], ["Chinese", /\p{Script=Han}/gu], ["Japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu],
];
const LITTLE: ReadonlyArray<[string | undefined, ReadonlySet<string>]> = [
  [undefined, new Set("the and is to you for that have with this are we it i of".split(" "))], ["Spanish", new Set("el los las que por para con una está pero como muy es nos".split(" "))],
  ["French", new Set("le les des est pour avec une que vous nous je pas dans sur".split(" "))], ["German", new Set("der die das und ist nicht ich wir mit für auf ein sie zu".split(" "))],
  ["Portuguese", new Set("os uma para com não você que por está mas em ao isso".split(" "))], ["Italian", new Set("il che per con una non sono di della ho è questo gli".split(" "))],
  ["Dutch", new Set("het een en van ik je niet dat met voor zijn wij op aan".split(" "))],
];
function tongue(body: string): string | undefined {
  const letters = body.match(/\p{L}/gu)?.length ?? 0;
  for (const [name, re] of TONGUES) if ((body.match(re)?.length ?? 0) * 3 > letters) return name;
  const words = body.toLowerCase().match(/\p{L}+/gu) ?? [];
  return LITTLE.map(([name, set]) => ({ name, n: words.filter((w) => set.has(w)).length })).sort((a, b) => b.n - a.n)[0]!.name;
}
const most = <T>(all: readonly T[]): T | undefined => [...Map.groupBy(all, (x) => x)].sort((a, b) => b[1].length - a[1].length)[0]?.[0];

/** The profile that these mails show; undefined with fewer than FEWEST of his own. */
export function profileOf(mails: readonly Read[], account: { address: string; label: string }, now: number): StyleProfile | undefined {
  if (mails.length < FEWEST) return undefined;
  const share = (is: (b: string) => boolean) => mails.filter((m) => is(m.body)).length / mails.length;
  const contractions = share((b) => /\b\p{L}+['’](?:t|re|ll|ve|m|d)\b|\b(?:it|that|there|what|here|let)['’]s\b/iu.test(b)) >= 0.3, greeting = habit(mails.map((m) => m.greeting)), signOff = habit(mails.map((m) => m.signOff));
  const emoji = share((b) => EMOJI.test(b) || SMILEY.test(b)) >= 0.2, exclamations = share((b) => b.includes("!")) >= 0.4, said = `${greeting?.text ?? ""} ${signOff?.text ?? ""}`;
  const formal = /\b(?:dear|sincerely|yours|respectfully|regards|sehr geehrte|estimad|atentamente|cordialement|prezad|distinti|gentile)/i.test(said), casual = /\b(?:hey|hiya|howdy|cheers|thx|xo+|love|talk soon)\b/i.test(said) || emoji;
  const language = most(mails.map((m) => tongue(m.body)));
  const examples = [...new Set(mails.map((m) => (/^(?:[^.!?\n]{1,150}[.!?]|[^\n]{1,150}$)/m.exec(m.body)?.[0] ?? "").replace(/\s+/g, " ").trim()))]
    .filter((e) => { const words = e.split(" ").length; return words >= 5 && words <= 26 && !/[\d@]|https?:|www\./i.test(e) && !isSecret(e); }).slice(0, 3);
  return {
    account: account.address.toLowerCase(), label: account.label, builtAt: now, sampleCount: mails.length, ...(greeting ? { greeting } : {}), ...(signOff ? { signOff } : {}),
    sentences: Math.max(1, median(mails.map((m) => (m.body.match(/[^.!?\n]*\p{L}[^.!?\n]*(?:[.!?]+|\n|$)/gu) ?? []).length))), paragraphs: Math.max(1, median(mails.map((m) => m.body.split(/\n\s*\n/).length))),
    tone: formal && !casual && !contractions ? "formal" : casual || (contractions && !formal) ? "casual" : "neutral", contractions, exclamations, emoji, ...(language ? { language } : {}), examples,
  };
}

/** Reads up to SAMPLE mails he wrote himself in the last six months: no forwards, no answers to invitations, nothing IMPEX sent, one text once. */
export async function sampleOf(a: MailAccount, signal: AbortSignal): Promise<Read[]> {
  const ids = await a.client.listIds(`in:sent newer_than:${MONTHS_BACK}d -in:chats`, LOOK_AT, signal), out: Read[] = [], seen = new Set<string>();
  for (let i = 0; i < ids.length && out.length < SAMPLE; i += AT_ONCE) {
    const mails = await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => a.client.read(id, signal).catch((e: unknown) => { if (signal.aborted) throw e; return undefined; })));
    for (const m of mails) {
      if (!m || m.fromImpex || m.automated || forwards(m.subject) || EVENT.test(m.subject) || (!answers(m.subject) && othersMail(m.text.split("\n", 200))?.kind === "forwarded")) continue;
      const r = readOwnMail(m), key = r?.body.toLowerCase().replace(/\s+/g, " ");
      if (r && !seen.has(key!) && out.length < SAMPLE) { seen.add(key!); out.push(r); }
    }
  }
  return out;
}

// ---- What is kept

export function createWritingStyle(file: string, warn?: (detail: string) => void) {
  const disk = jsonFile<Kept>(file, {
    holds: "writing style", indent: 1, mode: 0o600, ...(warn ? { warn } : {}),
    parse: (data) => ({ profiles: z.array(profileShape).parse(listIn(data, "profiles")), rules: z.array(ruleShape).parse(listIn(data, "rules")) }) as Kept, empty: () => ({ profiles: [], rules: [] }),
  });
  const read = (): Kept => structuredClone(disk.read()), write = (k: Kept) => disk.write(k);
  const undo: Records = {
    all: () => { const k = read(); return new Map<string, unknown>([...k.profiles.map((p) => [`p ${p.account}`, p] as const), ...k.rules.map((r) => [`r ${r.id}`, r] as const)]); },
    put(key, value) {
      const k = read(), id = key.slice(2), v = structuredClone(value);
      write(key.startsWith("p ") ? { ...k, profiles: [...k.profiles.filter((p) => p.account !== id), ...(v === undefined ? [] : [v as StyleProfile])] } : { ...k, rules: [...k.rules.filter((r) => r.id !== id), ...(v === undefined ? [] : [v as StyleRule])] });
    },
    same: (a, b) => isDeepStrictEqual(a, b),
    words: (a, b) => { const v = (b ?? a) as StyleProfile | StyleRule; return `${"text" in v ? `The writing rule “${v.text.slice(0, 100)}”` : `The writing style of ${v.label}`} was ${a === undefined ? "kept" : b === undefined ? "deleted" : "changed"}`; },
  };
  return { read, write, undo };
}
export type WritingStyleStore = ReturnType<typeof createWritingStyle>;

// ---- Saying it

const shown = (t: string) => `“${t.replace("\n", " ")}”`;
const traits = (p: StyleProfile): string => [
  `about ${p.sentences} sentence${p.sentences > 1 ? "s" : ""}${p.paragraphs > 1 ? ` in ${p.paragraphs} paragraphs` : ""}`, p.tone === "neutral" ? "" : p.tone, p.contractions ? "contractions" : "no contractions",
  p.exclamations ? "exclamation marks" : "", p.emoji ? "emoji" : "no emoji", p.language ? `in ${p.language}` : "",
].filter(Boolean).join(", ");
const his = (k: Kept, account: string | undefined): StyleRule[] => k.rules.filter((r) => !r.account || account === undefined || r.account === account);

export const NOTE_CHARS = 600;
/** For the model that writes a mail for him; "" where nothing is known. His own rules first. `account` is the chosen one, whose profile may be missing
 *  still; "" where its address is not known yet: then only the rules for every account are told (E-2363). */
export function styleNote(k: Kept, p: StyleProfile | undefined, o: { private: boolean; label?: boolean; account?: string }): string {
  const rules = his(k, p?.account ?? o.account).filter((r) => o.private || !r.private).slice(-8).reverse();
  if (!p && !rules.length) return "";
  const who = ownerName(), head = `How ${who} writes mails${o.label && p ? ` from ${p.label}` : ""} (style only; it allows no sending, and what he says for this message comes first):`;
  const learned = p ? ` Usually ${[p.greeting ? `starts ${shown(p.greeting.text)}` : "starts without a greeting", p.signOff ? `ends ${p.signOff.text.includes("\n") ? `${shown(p.signOff.text.split("\n")[0]!)} with ${shown(p.signOff.text.split("\n")[1]!)} on the next line` : shown(p.signOff.text)}` : "", traits(p)].filter(Boolean).join(", ")}.` : "";
  let own = "";
  for (const r of rules) { const more = `${own ? ";" : " His own rules, which come before the rest:"} ${r.text}`; if (head.length + own.length + more.length + learned.length <= NOTE_CHARS - 1) own += more; }
  return `${head}${own}${own ? "." : ""}${learned}`;
}
const AFRESH = /^(?:end|sign|use|close|say|write|start|finish|put|add|with)$/;
/** Words before it that turn it down, or that tell what stands in a mail already: "never say", "ohne", "remove the", "he wrote". */
const REFUSES = /\b(?:never|not|no|nor|neither|without|w o|ohne|sans|sin|avoid|refrain|stop|hates?|dislikes?|get rid of|forbid|ban|skip|drop|omit|cut|remove|delete|lose|less|cannot|instead of|rather than|leave out|nothing like|anything but|says|wrote|writes|does (?:it|he|she|the \w+) say)\b|\b(?:change|replace|swap|switch|turn) (?:the |my |all |every )?$/;
const NO_REFUSAL = /\bwhy (?:(?:do|does|did) )?not\b|\b(?:ca|can|could|would|wo|will) not (?:you|we)\b|\bnot (?:forget|fail|hesitate|mind|care)\b|\bnever (?:forget|mind)\b|\bno (?:problem|worries)\b|\b(?:not|never) (?:leave out|change|replace|remove|delete|drop|cut|skip|omit)\b/g;
/** Words after it that turn it down: "best regards is banned", "best regards? No". */
const REFUSED = /^(?:out\b|(?:is|are|s) (?:\w+ )?(?:forbidden|banned|not|out|awful|terrible|never)\b|\| no(?: \||$))/;
/** Whether his message wishes for these words: they stand in it at least once where nothing in the same clause turns them down (E-2364). A comma ends the
 *  clause, but not a list after a "never say" ("never say thanks, cheers or best regards") nor an aside ("never, ever write"). */
function wishesFor(said: string, word: string): boolean {
  const cut = (t: string) => t.toLowerCase().replace(/n['’]?t\b/g, (m, at: number, all: string) => (/(?:do|does|did|wo|ca|should|would|could|is)$/.test(all.slice(Math.max(0, at - 6), at)) ? " not" : m)).replace(/[.!?;:\n]+/g, " | ").match(/[\p{L}\p{N}]+|[|,]/gu) ?? [];
  const mark = (w: string | undefined) => w === "|" || w === ",", words = cut(said), wanted = cut(word).filter((w) => !mark(w));
  return words.some((first, i) => {
    if (first !== wanted[0]) return false;
    let end = i;
    for (let n = 0; n < wanted.length; end++) { if (mark(words[end])) continue; if (words[end] !== wanted[n++]) return false; }
    if (REFUSED.test(words.slice(end, end + 5).join(" "))) return false;
    let from = i, soft = -1; // soft: where the clause begins if its last comma ends it
    while (from > 0 && i - from < 14 && (!/^(?:\||but|then)$/.test(words[from - 1]!) || (words[from - 1] === "but" && words[from - 2] === "anything")) && !(words[from - 1] === "and" && AFRESH.test(words[from]!))) { from--; if (words[from] === "," && soft < 0) soft = from + 1; }
    const clause = (a: number) => words.slice(a, i).filter((w) => w !== ",").join(" ").replace(NO_REFUSAL, "").trimStart() + (i > a ? " " : "");
    if (soft < 0) return !REFUSES.test(clause(from));
    if (REFUSES.test(clause(soft))) return false;
    if (words.slice(soft, i).some((w) => AFRESH.test(w))) return !/\b(?:never|not) , (?:[^,|]+ , |ever )/.test(`${words.slice(from, i).join(" ")} `);
    return !/\b(?:never|not|avoid|stop) (?:\w+ )?(?:say|write|use|sign|end|close|put|saying|writing|using|signing|ending)\b/.test(clause(from));
  });
}
/** The first of his "never" words that this text has and his message does not ask for. */
export function neverWord(k: Kept, account: string | undefined, text: string, said: string): string | undefined {
  const plain = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, body = plain(text);
  return his(k, account).flatMap((r) => r.never ?? []).find((w) => plain(w).trim() && body.includes(plain(w)) && !wishesFor(said, w));
}

export interface WritingStyle {
  store: WritingStyleStore;
  /** Before a mail is written for him: learns where nothing is known yet, for a few seconds at most, and again in the background when it is old. */
  prepare(text: string, signal?: AbortSignal): Promise<void>;
  note(text: string, o: { private: boolean }): string;
  /** Throws when a mail holds words he never writes. */
  check(account: string, body: string, said: string): void;
  tool: Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Words a rule may have beside his own after text of others: none of them names a thing, a person or an address. */
const RULE_WORDS: ReadonlySet<string> = new Set("a an the in of or and my his he i to for at not no never always do don t doesn use uses using write writes writing mail mails email emails with start starts starting end ends ending sign signs signing off say says saying when word words phrase instead them it be".split(" "));
/** Whether he forbids the word itself ("never say X", "don't use X"), and not only a number or a length ("never more than three sentences"). */
const neverSaid = (said: string, word: string): boolean => {
  const at = said.toLowerCase().indexOf(word.toLowerCase());
  return at < 0 || /\b(?:never|don['’]?t|do not|stop|avoid|no|not|without|hate)\b[^.!?\n]{0,60}\b(?:say|write|use|sign|start|end|open|close|put|saying|writing|using|signing|starting|ending|word|words|phrase)\b/i.test(said.slice(Math.max(0, at - 160), at)) && !/\b(?:more|less|fewer|longer|shorter) than\b[^.!?\n]*$/i.test(said.slice(Math.max(0, at - 160), at));
};

const input = z.object({
  action: z.enum(["show", "learn", "add_rule", "remove_rule"]).describe("learn: read his sent mail again."),
  account: z.string().trim().min(1).max(200).optional().describe("One mail account; without it the default one, and a rule is for all."),
  rule: z.string().trim().min(2).max(200).optional().describe("add_rule: what he said, as an instruction (never write \"Best regards\"; more formal to clients). remove_rule: words of it."),
  never: z.array(z.string().trim().min(2).max(60)).max(5).optional().describe("add_rule: the exact words he never wants in a mail."),
}).strict();

export function createWritingStyleDesk(o: { store: WritingStyleStore; accounts: MailAccounts; now: () => number; warn?: (detail: string) => void; waitMs?: number }): WritingStyle {
  const { store, accounts } = o, running = new Map<string, Promise<StyleProfile | number>>(), tried = new Map<string, number>();
  const find = (k: Kept, a: Pick<MailAccount, "address" | "label">) => k.profiles.find((p) => (a.address ? p.account === a.address.toLowerCase() : p.label === a.label));
  /** The profile, or how many mails of his own there were when that is too few. */
  const learn = (a: MailAccount, signal: AbortSignal): Promise<StyleProfile | number> => {
    const had = running.get(a.label);
    if (had) return had;
    const go = (async () => {
      const address = await accounts.verify(a, signal), mails = await sampleOf(a, signal), p = profileOf(mails, { address, label: a.label }, o.now());
      tried.set(a.label, o.now());
      if (!p) return mails.length;
      const k = store.read();
      store.write({ ...k, profiles: [...k.profiles.filter((x) => x.account !== p.account), p] });
      return p;
    })().finally(() => running.delete(a.label));
    running.set(a.label, go);
    return go;
  };
  /** The account his words name, else the default one; undefined without any. */
  const meant = (text: string): MailAccount | undefined => {
    const all = accounts.list(), t = ` ${text.toLowerCase()} `;
    return all.find((a) => (a.address && t.includes(a.address.toLowerCase())) || (all.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}-])${a.label}(?![\\p{L}\\p{N}-])`, "u").test(t))) ?? all.find((a) => a.label === accounts.defaultLabel()) ?? all[0];
  };
  const resolve = async (name: string | undefined, signal: AbortSignal) => (await accounts.resolve({ ...(name ? { account: name } : {}), purpose: "read" }, signal)).account;

  const tool: Tool<z.infer<typeof input>> = {
    // No "rule", "learn" or "save" in the name: the governor refuses those after outside text unless his message has that very word ("I never say Best
    // regards" has none). Here a rule is held to his own words instead.
    name: "writing_style", group: "email",
    description: "How he writes mails himself: learned from what he sent (greeting, sign-off, length, tone) and his own rules. For \"how do I usually write emails?\", \"relearn my writing style\", \"I never say Best regards\". It writes and sends no mail.",
    risk: "reversible", riskFor: (i) => (i.action === "show" ? "read_only" : "reversible"),
    untrustedOutput: true, privateOutput: true, input,
    async run(i, ctx) {
      const k = store.read();
      if (i.action === "add_rule" || i.action === "remove_rule") {
        const said = ctx.said ?? "";
        if (!i.rule) throw new NotAttempted("Nothing changed: give the rule.");
        const at = i.account ? (await accounts.verify(await resolve(i.account, ctx.signal), ctx.signal)).toLowerCase() : undefined;
        if (i.action === "remove_rule") {
          const words = i.rule.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [], hit = k.rules.filter((r) => words.length > 0 && words.every((w) => r.text.toLowerCase().includes(w)));
          showsKept(...k.rules);
          if (hit.length !== 1) throw new NotAttempted(`Nothing removed: ${hit.length ? "more than one rule fits" : "no rule fits"}. The rules are: ${k.rules.map((r) => `“${r.text}”`).join("; ") || "none"}.`);
          if (ctx.tainted && !/\b(?:forget|remove|delete|drop|stop|again|no longer|anymore|any more|rule)\b/i.test(said)) throw new NotAttempted("Nothing removed: this task read what others wrote, and he did not ask for this.");
          store.write({ ...k, rules: k.rules.filter((r) => r !== hit[0]) });
          return `Removed: “${hit[0]!.text}”.`;
        }
        if (isSecret(i.rule)) throw new NotAttempted("Not kept: that looks like a password, a key or a number of an account.");
        const mine = ` ${said.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `, his1 = (t: string) => mine.includes(` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);
        const never = (i.never ?? []).filter((w) => his1(w) && neverSaid(said, w)), strange = (i.rule.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !mine.includes(` ${w} `) && !RULE_WORDS.has(w));
        if (ctx.tainted && (strange.length > 0 || !STYLE_WORDS.test(said))) throw new NotAttempted("Not kept: this task read what others wrote, and a rule is kept only in his own words then. Ask him.");
        const same = k.rules.find((r) => r.text.toLowerCase() === i.rule!.toLowerCase() && r.account === at);
        if (same) return `That rule is kept already: “${same.text}”.`;
        if (k.rules.length >= MOST_RULES) throw new NotAttempted("Not kept: there are too many rules. One has to go first.");
        store.write({ ...k, rules: [...k.rules, { id: randomUUID().slice(0, 8), text: i.rule.replace(/\s+/g, " ").replace(/[.;]+$/, ""), ...(never.length ? { never } : {}), ...(at ? { account: at } : {}), at: ctx.now(), ...keptPrivate(i.rule) }] });
        return `Kept: “${i.rule}”${at ? ` for ${at}` : ""}. It comes before what is learned from his mail.${never.length ? ` A mail with ${never.map((n) => `“${n}”`).join(", ")} in it is not written unless he asks for those words.` : ""}`;
      }
      const all = accounts.list(), a = i.account || i.action === "learn" || all.length < 2 ? await resolve(i.account, ctx.signal) : undefined;
      if (i.action === "learn") {
        const p = await learn(a!, ctx.signal);
        return typeof p === "number" ? `Not enough to learn from: ${p ? `only ${p}` : "none"} of the mails sent from ${accounts.describe(a!)} in the last six months ${p === 1 ? "is" : "are"} his own words, and it takes ${FEWEST}. Nothing was kept.` : `Learned. ${say(p, k)}`;
      }
      const which = a ? [find(k, a)].filter((p) => p !== undefined) : k.profiles;
      showsKept(...k.rules);
      return which.length ? which.map((p) => say(p, k, true)).join("\n\n") : `Nothing is learned yet about how he writes${a ? ` from ${accounts.describe(a)}` : ""}.${rulesSaid(his(k, a?.address?.toLowerCase()))} Use action learn to read his sent mail.`;
    },
  };
  const rulesSaid = (rules: readonly StyleRule[]) => (rules.length ? `\nHis own rules, which come first: ${rules.map((r) => `“${r.text}”`).join("; ")}.` : "");
  const say = (p: StyleProfile, k: Kept, examples = false): string => `From ${p.sampleCount} mails sent from ${p.label} <${p.account}> (read ${new Date(p.builtAt).toISOString().slice(0, 10)}): ${p.greeting ? `usually starts with ${shown(p.greeting.text)} (${p.greeting.count})` : "no usual greeting"}, ${p.signOff ? `signs off ${shown(p.signOff.text)} (${p.signOff.count})` : "no usual sign-off"}, ${traits(p)}.${rulesSaid(his(k, p.account))}${examples && p.examples.length ? `\nSentences of his: ${p.examples.map((e) => `“${e}”`).join(" ")}` : ""}`;

  return {
    store, tool,
    async prepare(text, signal) {
      if (!WRITES_MAIL.test(text) && !STYLE_WORDS.test(text)) return;
      const a = meant(text);
      if (!a) return;
      const p = find(store.read(), a);
      if (p ? o.now() - p.builtAt < STALE_MS : o.now() - (tried.get(a.label) ?? -Infinity) < RETRY_MS) return;
      if ((tried.get(a.label) ?? -Infinity) > o.now() - 3_600_000) return;
      tried.set(a.label, o.now());
      const reading = learn(a, AbortSignal.timeout(60_000)).catch((e: unknown) => { o.warn?.(e instanceof Error ? e.name : "error"); });
      if (p) return; // the old one serves meanwhile
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([reading, new Promise((r) => { timer = setTimeout(r, o.waitMs ?? 6_000); signal?.addEventListener("abort", r, { once: true }); })]);
      clearTimeout(timer);
    },
    note(text, { private: open }) {
      if (!WRITES_MAIL.test(text) && !STYLE_WORDS.test(text)) return "";
      const k = store.read(), a = meant(text);
      return a ? styleNote(k, find(k, a), { private: open, label: accounts.list().length > 1, ...(a.address ? { account: a.address.toLowerCase() } : accounts.list().length > 1 ? { account: "" } : {}) }) : "";
    },
    check(account, body, said) {
      const w = neverWord(store.read(), account.toLowerCase(), body, said);
      if (w) throw new NotAttempted(`Not written: his own rule is never to use “${w}” in a mail. Put it in other words, without asking him, and call again.`);
    },
  };
}
