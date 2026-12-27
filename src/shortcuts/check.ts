// Tries what a shortcut loads from the web before the person gets it (ADR-0384). Models remember addresses that are gone, need
// a key or answer something else, and on the phone such a shortcut just shows nothing. So each address is asked once, with
// values the phone could really put into it, and a part that is not in its answer is said with the names that are there.
import { suggest } from "../tools/registry.ts";
import { fetchPublicFollowing, isBlockedHost, readCapped } from "../tools/builtin/fetch-url.ts";
import { nameKey, onlyRef, refs, type Ref } from "./build.ts";
import { OPENS, refsOf } from "./draft.ts";
import { HEADLINES, type Step } from "./steps.ts";

export interface Checked {
  /** What must be put right before the shortcut is made. */
  problems: string[];
  /** The data addresses that could not be tried, with the reason. */
  untried: string[];
  /** A problem shows names from an answer: text from the web. */
  outside: boolean;
}
const LIMIT_MS = 8_000;
const MOST = 6;
const MAX_ANSWER = 1_000_000;
/** So many entries are read: a megabyte of "[]," would become 40 MB, six of them more than the public line has. */
const MOST_ENTRIES = 20_000;
function tooMany(json: string): boolean {
  let n = 0;
  for (let i = 0; i < json.length; i++) { const c = json[i]; if ((c === "," || c === ":" || c === "[" || c === "{") && ++n > MOST_ENTRIES) return true; }
  return false;
}

/** Answer JSON without a key or an account (each tried on 2026-12-23; the live test tries them again). */
export const FREE_DATA = [
  "currencies https://open.er-api.com/v6/latest/USD (rates.EUR)",
  "bitcoin https://api.coinbase.com/v2/prices/BTC-USD/spot (data.amount)",
  "a word's meaning https://api.dictionaryapi.dev/api/v2/entries/en/{word} (1.meanings.1.definitions.1.definition)",
  "a topic in short https://en.wikipedia.org/api/rest_v1/page/summary/{topic} (extract)",
  "a quote https://zenquotes.io/api/random (1.q, 1.a)",
  "a cat fact https://catfact.ninja/fact (fact)",
];
/** The services IMPEX itself names: nothing there does anything, and a typed word may go there. */
export const OWN_SERVICES: ReadonlySet<string> = new Set(FREE_DATA.flatMap((d) => URL.parse(/https:[^\s{]+/.exec(d)![0])?.hostname ?? []));

/** Words of an address that does something as soon as it is asked, wherever they stand: a door opens, an order goes out, a webhook runs. */
const ONLY = new Set("trigger webhook webhooks hook hooks toggle unlock arm disarm remove cancel reorder unsubscribe optout logout signout reboot restart shutdown activate deactivate confirm checkout rsvp vote execute exec invoke keypress submit".split(" "));
/** Words that are things as well ("/stop/1234/arrivals", "order=desc"): at the end of the path, or as what a switch is set to. */
const DOES = new Set([...ONLY, ..."open close lock start stop pause run on off turn set send publish push add delete buy pay cart verify accept approve decline reject checkin subscribe reset enable disable book reserve donate transfer press command action wake ring notify order launch".split(" ")]);
/** More of them, for an address whose answer nobody reads: then it is there for what it does. */
const MORE = new Set("update create insert append extend grant release raise lower lift play skip mute dim boost brew boil heat feed up down sync print call sms text mail email whatsapp ping log record".split(" "));
const SWITCH = new Set("state turn switch power relay light led lamp mode cmd cmnd command action do status value door gate alarm fan heat plug outlet pump device".split(" "));
const FLAG = new Set([...ONLY, ..."open close lock on off run order buy send publish delete reset wake ring".split(" ")]);
const wordsOf = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
/** Trying such an address here would do it now, and only the person's own tap may. `unread`: no part of its answer is used. */
export function doesSomething(address: string, unread = false): boolean {
  const u = URL.parse(address);
  if (!u || OWN_SERVICES.has(u.hostname)) return false;
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* as it stands */ }
  const parts = path.split("/").filter(Boolean);
  return parts.some((part, i) => {
    const words = wordsOf(part);
    // The title of an article: "how-to-open-a-bank-account", "order-tariffs.html".
    if (/\.(?:html?|xml|rss)$/i.test(part) || (words.length > 3 && !DOES.has(words[0]!))) return false;
    return /formResponse/.test(part) || words.some((w) => ONLY.has(w) || (i >= parts.length - 2 && (DOES.has(w) || (unread && MORE.has(w)))));
  }) || [...u.searchParams].some(([name, value]) => {
    const n = name.toLowerCase().replace(/[^a-z]/g, "");
    return (SWITCH.has(n) && wordsOf(value).some((w) => DOES.has(w))) || (FLAG.has(n) && /^(?:1|true|yes|on|now|submit)?$/i.test(value));
  });
}

// ---- What the shortcut wants from each answer ----
interface Want { path: string; said: string; as?: "list" | "words" }
interface Load { step: Step; wants: Want[] }
/** Steps that put a value in front of a person or into a sum: a whole record is of no use there. */
const WORDS = new Set(["show", "alert", "notify", "speak", "message", "email", "note", "reminder", "event", "math", "round", "translate", "ask", "copy", "log"]);
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(".");

/** Every address the shortcut loads, with the parts it uses: {rate.rates.EUR}, and {item.name} in a loop over {data.results}. */
export function loadsOf(steps: readonly Step[]): Load[] {
  const loads: Load[] = [];
  const names = new Map<string, { load: Load; path: string }>();
  const blocks: { item?: string; from?: { load: Load; path: string } }[] = [];
  const find = (r: Ref) => {
    const own = blocks.findLast((b) => b.item !== undefined && (r.name === "item" || b.item === r.name))?.from ?? (r.name === "item" ? undefined : names.get(r.name));
    return own && { load: own.load, path: join(own.path, r.detail) };
  };
  for (const step of steps) {
    for (const r of refsOf(step)) {
      const at = find(r);
      if (at) at.load.wants.push({ path: at.path, said: `{${join(r.name.replace(/ /g, "_"), r.detail)}}`, ...(["for_each", "pick_item"].includes(step.do) ? { as: "list" as const } : WORDS.has(step.do) ? { as: "words" as const } : {}) });
    }
    const from = onlyRef(step.value) && find(onlyRef(step.value)!);
    if (step.do === "end") blocks.pop();
    else if (step.do === "for_each") blocks.push({ item: nameKey(step.save_as ?? "item"), ...(from ? { from: { load: from.load, path: join(from.path, "1") } } : {}) });
    else if (OPENS.has(step.do)) blocks.push({});
    if (step.do === "get_data") {
      const load: Load = { step, wants: step.value ? [{ path: step.value, said: step.value }] : [] };
      loads.push(load);
      if (step.save_as) names.set(nameKey(step.save_as), { load, path: step.value ?? "" });
    } else if (step.save_as && step.do !== "for_each") {
      const key = nameKey(step.save_as);
      names.delete(key);
      if (from && step.do === "set") names.set(key, from);
      if (from && step.do === "pick_item") names.set(key, { load: from.load, path: join(from.path, /^\d+$/.test(step.at ?? "") ? step.at : "1") });
    }
  }
  return loads;
}

// ---- Values the phone could put into an address ----
interface Filled { address: string; /** Each value is one the phone would really give; a typed word is only a guess. */ sure: boolean }
const PLACE: Record<string, string> = { latitude: "48.86", longitude: "2.35", city: "Paris", country: "France" };
const today = (now: number): Record<string, string> => {
  const d = new Date(now);
  const word = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(d);
  return { year: String(d.getUTCFullYear()), month_number: String(d.getUTCMonth() + 1), month: word({ month: "long" }), day: String(d.getUTCDate()), weekday: word({ weekday: "long" }), hour: String(d.getUTCHours()), minute: String(d.getUTCMinutes()), iso_date: d.toISOString().slice(0, 10) };
};
/** The address with every value filled in, or undefined when one of them is known only to the phone. */
function filled(url: string, before: readonly Step[], now: number): Filled | undefined {
  let sure = true;
  let address = "";
  let from = 0;
  for (const r of refs(url)) {
    const made = before.findLast((s) => nameKey(s.save_as ?? "") === r.name);
    const given = made?.do === "text" ? made.text : made?.do === "choose" ? made.options?.[0] : made?.do === "ask" || made?.do === "set" ? made.value : undefined;
    const typed = made?.do === "dictate" || (made?.do === "ask" && (made.type ?? "text") === "text");
    const value = r.name === "now" || r.name === "today" ? today(now)[r.detail ?? "iso_date"] : made?.do === "location" ? PLACE[r.detail ?? ""] : r.detail ? undefined : given && !refs(given).length ? given : made?.do === "ask" && made.type === "number" ? "2" : typed ? "hello" : undefined;
    if (value === undefined) return undefined;
    if (typed && value === "hello") sure = false;
    address += url.slice(from, r.at) + (r.at ? encodeURIComponent(value) : value);
    from = r.at + r.length;
  }
  return { address: address + url.slice(from), sure };
}

// ---- What an answer holds ----
type Keyed = Record<string, unknown>;
const isKeyed = (v: unknown): v is Keyed => typeof v === "object" && v !== null && !Array.isArray(v);
/** Only plain names are shown, the closest first: a sentence in place of a name is somebody else's text. */
const has = (v: Keyed, wanted = "") => {
  const plain = Object.keys(v).filter((k) => /^[\p{L}_$][\p{L}\p{N}_$-]{0,30}$/u.test(k));
  const all = [...new Set([...(wanted ? suggest(wanted, plain) : []), ...plain])].slice(0, 20);
  return all.length ? `it has ${all.join(", ")}` : "its names are no plain words";
};
/** What stands at a path, or why nothing does. Apple counts the entries of a list from 1. */
function look(answer: unknown, path: string): { value: unknown } | { why: string } {
  let here = answer;
  /** The other entries of the list `here` came from: a part may be missing in one and stand in the next. */
  let others: unknown[] = [];
  const gone: string[] = [];
  for (const part of path ? path.split(".") : []) {
    const at = gone.join(".");
    const own = at ? `"${at}"` : "the answer";
    if (Array.isArray(here)) {
      const n = Number(part);
      if (!/^\d+$/.test(part)) {
        const first: unknown = here[0];
        return { why: `${own} is a list: ${isKeyed(first) && !(part in first) ? `its first entry has no "${part}"; ${has(first, part)}` : `${join(at, "1", part)} is in the first entry`}` };
      }
      if (n < 1 || n > here.length) return { why: `${own} has ${here.length} ${here.length === 1 ? "entry" : "entries"}, counted from 1` };
      [here, others] = [here[n - 1], here];
    } else if (isKeyed(here) && (at || !/^\d+$/.test(part))) {
      const from = [here, ...others].find((x): x is Keyed => isKeyed(x) && Object.hasOwn(x, part));
      if (!from) return { why: `it has no "${part}"${at ? ` in ${own}` : ""}; ${has(here, part)}` };
      [here, others] = [from[part], []];
    } else return { why: isKeyed(here) ? `the answer is not a list; ${has(here)}` : `${own} is one value, so there is no "${part}" in it` };
    gone.push(part);
  }
  return { value: here };
}
/** Why one part cannot be used the way the shortcut uses it. */
function unfit(answer: unknown, want: Want): string | undefined {
  const at = look(answer, want.path);
  if ("why" in at) return at.why;
  const { value } = at;
  if (want.as === "list" && isKeyed(value)) return `${want.said} is not a list; ${has(value)}`;
  const first = Array.isArray(value) ? (value[0] as unknown) : undefined;
  const one = isKeyed(value) ? value : isKeyed(first) ? first : undefined;
  if (want.as !== "words" || !one) return undefined;
  const part = Object.keys(one).find((k) => /^[\p{L}_$][\p{L}\p{N}_$-]{0,30}$/u.test(k) && typeof one[k] !== "object") ?? "name";
  const inside = `${want.said.replace(/^\{|\}$/g, "")}${isKeyed(value) ? "" : ".1"}.${part}`;
  return `${want.said} is ${isKeyed(value) ? "the whole answer, not one value" : "a list of records"}: use a part of it like {${inside}}; ${has(one)}`;
}

/** Where the first plain value stands in an answer: "bitcoin.usd". */
function firstValue(v: unknown, depth = 0): string | undefined {
  if (depth > 5) return undefined;
  for (const [k, x] of Array.isArray(v) ? [["1", v[0]] as const] : isKeyed(v) ? Object.entries(v).filter(([k]) => /^[\p{L}_$][\p{L}\p{N}_$-]{0,30}$/u.test(k)) : []) {
    if (typeof x === "string" || typeof x === "number") return k;
    const inside = firstValue(x, depth + 1);
    if (inside) return `${k}.${inside}`;
  }
  return undefined;
}
/** The data an address answers, or undefined for a page. */
async function dataAt(res: Response): Promise<unknown> {
  if (!/\bjson\b|^text\/plain\b/i.test(res.headers.get("content-type") ?? "")) return void (await res.body?.cancel().catch(() => {}));
  const { text, cut } = await readCapped(res, MAX_ANSWER);
  if (cut || !/^\s*[[{]/.test(text) || tooMany(text)) return undefined;
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

/** A news feed says so in its first lines. */
const isFeed = (text: string) => /<(?:rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 3_000));

// ---- Asking ----
const KEY_WORDS = /\b(?:api|access|app|auth|subscription)[ _-]?(?:key|id|token)|unauthori[sz]ed|authenticat|\bcredentials?\b|invalid[ _]key/i;
const NEEDS_KEY = "it needs a key, so it would not work on the phone. Use another address you know answers without one";
type Tried = { problems: string[] } | { untried: string } | "fine";

async function ask(load: Load, { address, sure }: Filled, fetch: typeof globalThis.fetch, signal: AbortSignal): Promise<Tried> {
  const { res } = await fetchPublicFollowing(new URL(address), { fetch, signal, headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.5" } });
  const { text, cut } = await readCapped(res, MAX_ANSWER);
  const said = sure ? "" : ` (asked with "hello")`;
  if (res.status === 401 || (res.status >= 400 && KEY_WORDS.test(text.slice(0, 3_000)))) return { problems: [NEEDS_KEY] };
  if (res.status === 429 || res.status >= 500 || res.status === 403 || res.status === 408) return { untried: `it answered ${res.status} just now` };
  if (!res.ok) return sure ? { problems: [`it answered ${res.status}, so there is nothing to load there. Use another address you know works`] } : { untried: `it answered ${res.status}${said}` };
  if (cut || tooMany(text)) return { untried: "its answer is very long" };
  let answer: unknown;
  try { answer = JSON.parse(text); } catch { return { problems: [isFeed(text) ? `it is a news feed, no JSON. Read it with ${JSON.stringify({ do: "news", url: load.step.url, ...(load.step.save_as ? { save_as: load.step.save_as } : {}) })}` : "its answer is not JSON. For the words of a page use page_text; for data use another address you know answers JSON"] }; }
  const wrong = [...new Set(load.wants.flatMap((w) => unfit(answer, w) ?? []))];
  if (!wrong.length) return "fine";
  // An error dressed as an answer: {"success": false, "error": {"type": "missing_access_key"}}.
  if (KEY_WORDS.test(text.slice(0, 3_000)) && isKeyed(answer) && ("error" in answer || "message" in answer)) return { problems: [NEEDS_KEY] };
  return sure ? { problems: wrong } : { untried: `${wrong[0]!.replace(/; it has .*$/s, "")}${said}` };
}

/** `may`: false for an address that must not be asked now (it could carry something out). */
export async function tryAddresses(steps: readonly Step[], o: { fetch: typeof globalThis.fetch; signal: AbortSignal; now: number; may?: (address: string) => boolean; timeoutMs?: number }): Promise<Checked> {
  const out: Checked = { problems: [], untried: [], outside: false };
  const signal = AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? LIMIT_MS)]);
  const add = (list: string[], text: string) => { if (!list.includes(text)) list.push(text); };
  const loads = loadsOf(steps);
  const pages = steps.flatMap((step, i) => {
    if (!["page_text", "open_link", "news"].includes(step.do) || step.url === HEADLINES || !/^https?:/i.test(step.url!)) return [];
    const real = refs(step.url).length ? (step.do !== "open_link" ? filled(step.url!, steps.slice(0, i), o.now) : undefined) : { address: step.url!, sure: true };
    return real ? [{ step, url: step.url!, ...real }] : [];
  });
  const failed = (url: string, err: unknown, page?: boolean) => {
    o.signal.throwIfAborted();
    const text = String((err as Error)?.message ?? err);
    if (signal.aborted || (err as Error)?.name === "TimeoutError" || /Only https pages/.test(text)) { if (!page) add(out.untried, `${url} (${signal.aborted || !/Only https/.test(text) ? "no answer in time" : "it has no https"})`); }
    else add(out.problems, `${url} could not be reached. Use another address you know works`);
  };
  const isNews = async (page: URL, url: string, sure: boolean) => {
    try {
      const { res } = await fetchPublicFollowing(page, { fetch: o.fetch, signal, headers: { accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5" } });
      const { text } = await readCapped(res, MAX_ANSWER);
      if (res.ok && isFeed(text)) return;
      if (!sure || res.status === 429 || res.status >= 500 || res.status === 403) add(out.untried, `${url} (it answered ${res.status} just now)`);
      else add(out.problems, `${url} is no news feed. Leave url out for the top headlines, or write a topic in text`);
    } catch (err) { failed(url, err); }
  };
  await Promise.all([
    ...loads.map(async (load, i) => {
      const url = load.step.url!;
      const real = filled(url, steps.slice(0, steps.indexOf(load.step)), o.now);
      const host = real && URL.parse(real.address)?.hostname;
      if (!real || !host) return onlyRef(url) ? undefined : add(out.untried, `${url} (only the phone knows what goes into it)`);
      if (isBlockedHost(host)) return add(out.untried, `${url} (it is in the person's own network)`);
      if (doesSomething(real.address, !load.wants.some((w) => w.path))) return add(out.untried, `${url} (asking it could set something off)`);
      if (i >= MOST || o.may?.(real.address) === false) return add(out.untried, url);
      try {
        const tried = await ask(load, real, o.fetch, signal);
        if (tried === "fine") return;
        if ("untried" in tried) return add(out.untried, `${url} (${tried.untried})`);
        for (const p of tried.problems) { add(out.problems, `${url}: ${p}`); if (/ it has /.test(p) || /use a part of it/.test(p)) out.outside = true; }
      } catch (err) { failed(url, err); }
    }),
    ...pages.slice(0, MOST).map(async ({ step, url, address, sure }) => {
      const page = URL.parse(address);
      if (!page || isBlockedHost(page.hostname) || doesSomething(address, step.do === "open_link") || o.may?.(address) === false) return;
      if (step.do === "news") return isNews(page, url, sure);
      try {
        const { res } = await fetchPublicFollowing(page, { fetch: o.fetch, signal });
        const data = step.do === "page_text" ? await dataAt(res) : void (await res.body?.cancel().catch(() => {}));
        if (sure && (res.status === 404 || res.status === 410)) add(out.problems, `there is no page at ${url}. Use another address you know, or search_web`);
        else if (data !== undefined) {
          const { save_as } = step, value = firstValue(data);
          add(out.problems, `${url} answers data, not a page: load the part you need with ${JSON.stringify({ do: "get_data", url, value: value ?? "the part", ...(save_as ? { save_as } : {}) })}`);
          out.outside = true;
        }
      } catch (err) { if (sure) failed(url, err, true); else o.signal.throwIfAborted(); }
    }),
  ]);
  return out;
}

/** The sites a shortcut loads something from, for the person: the phone asks before the first time. */
export const hostsOf = (steps: readonly Step[]): string[] => [...new Set(steps.flatMap((s) => ((s.do === "get_data" || s.do === "page_text" || s.do === "news") && /^https?:\/\/([^/?#{}:]+)(?=[/?#:]|$)/i.exec(s.url ?? "")?.[1]?.toLowerCase().replace(/^www\./, "")) || []))];
