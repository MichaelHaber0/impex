// What small free models get wrong in a plan that looks right (ADR-0384). Each of these passed every check once, a signed
// file went out, and on the phone it did something else than the person had asked for: "about {address} minutes" to his wife,
// Do Not Disturb that ended in the second it began, a day of the week minus today. What can only be meant one way is put
// right, and `changes` says so; the rest goes back with the way to do it.
import { RELATIVE, SPECIAL, dataPath, detailKey, isClock, nameKey, onlyRef, refs, sortOfDetail, type Ref } from "./build.ts";
import { SEARCH_GIVES_NOTHING, lengthOf, refsOf, renameRefs, sameValue, stepFor, type Line, type Problems } from "./draft.ts";
import { isEnglish } from "./names.ts";
import { DAYS, everyIn, everySaid, fillsUp, onlyIn, partOfDay, runsByItself, timesIn, timesPromised, type Start } from "./starts.ts";
import { FIELDS, KINDS, MAP_APPS, type Field, type Sort, type Step } from "./steps.ts";
import { phoneTime } from "./times.ts";

/** A name nothing has yet: "end", then "end 2". */
export type Fresh = (base: string) => string;
export const gives = (step: Step): boolean => !!KINDS[step.do]!.gives || step.do === "setup";
/** What a result is called when the plan gives it no name. */
export const RESULT: Record<string, string> = {
  ask: "answer", choose: "choice", dictate: "words", take_photo: "photo", pick_photo: "photo", last_photo: "photo", resize_photo: "picture", convert_photo: "picture", combine_photos: "picture", remove_background: "picture", screenshot: "screenshot",
  current_song: "song", recognize_song: "song", health_today: "total", transcribe: "words", make_gif: "gif",
  weather: "weather", location: "place", make_pdf: "pdf", qr_code: "code", scan_code: "code", translate: "translation", record: "recording", pick_file: "file", battery: "battery", photo_text: "words", pdf_text: "words", page_text: "page", get_data: "data", news: "news", pick_contact: "person",
};

// ---- Names nobody gave ----
/** Results that can hold anything, so their name says nothing: an answer, a sum, a part of what was loaded. */
const OPEN = new Set(["load_value", "ask", "choose", "dictate", "text", "list", "math", "round", "random", "count", "replace", "change_case", "split", "join", "pick_item", "find", "translate", "add_time", "page_text", "get_data", "ai", "photo_text", "pdf_text", "scan_code", "transcribe", "setup"]);
const PHOTO = /photo|picture|image|\bpics?\b|shot|selfie|collage|sticker|code|receipt|scan/;
const FILE = /file|pdf|doc|scan|report|receipt/;
/** What the others are called, beside their own words. */
const CALLED: Record<string, RegExp> = {
  time_between: /day|week|month|year|hour|minute|second|left|until|time|long|\bage\b|count|remain|since/, travel_time: /\beta\b|time|minute|drive|trip|commute|long|duration|arriv/,
  location: /place|address|city|town|here|where|spot|position|street|country/, battery: /level|charge|percent|power/,
  weather: /forecast|today|condition|temp|rain|outside/, forecast: /weather|day|tomorrow|week|rain/,
  events: /meeting|calendar|agenda|schedule|appointment|next|today|day|plan/, reminders: /to ?do|task|list|due|open/, pick_contact: /contact|name|\bwho\b|friend|recipient|someone|people/,
  current_song: /song|track|music|playing|tune/, recognize_song: /song|track|music|playing|tune|shazam/, health_today: /step|walk|calorie|burn|water|activ|health|energy/, make_gif: /gif|animation|picture|image/,
  news: /headline|article|stor(?:y|ies)|feed|rss|top/, record: /audio|voice|memo|note|sound|file/, make_pdf: FILE, pick_file: FILE, rename: FILE, resize_photo: PHOTO, convert_photo: PHOTO, combine_photos: PHOTO, remove_background: PHOTO, take_photo: PHOTO, pick_photo: PHOTO, last_photo: PHOTO, screenshot: PHOTO, qr_code: PHOTO,
};
const ANY_NAME = /^(?:results?|outputs?|values?|data|it|answers?|info|information|details?|response)$/;
const wordsOf = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
const said = (s: Step) => FIELDS.flatMap((f) => (f === "options" ? s.options ?? [] : f === "save_as" ? [] : [s[f] ?? ""])).join(" ").toLowerCase();
/** It is what the step is about: its own word, what such a result is called, or a word the step says itself. */
const isAbout = (s: Step, name: string) => ANY_NAME.test(name) || !!CALLED[s.do]?.test(name) || wordsOf(name).some((w) => wordsOf(s.do).includes(w) || said(s).includes(w));
const isOwn = (s: Step, name: string) => [s.do, RESULT[s.do]].some((x) => x && [x, `${x}s`, `${x} result`].includes(name.replace(/ /g, "_")));
/** The step that gives what a name says, when only the phone can know it: the weather, the way home. */
const stepNamed = (name: string): string | undefined => { const kind = /^(?:my )?steps?(?: today| count)?$/.test(name) ? "health_today" : stepFor(name)?.do; return kind && !OPEN.has(kind) && gives({ do: kind }) ? kind : undefined; };
export const sortOf = (kind: string): Sort => { const g = KINDS[kind]!.gives ?? "text"; return typeof g === "string" ? g : g.each; };

/** {"do":"weather"} and later {weather.high}: the result has no name, but everybody sees whose it is. */
export function nameResults(lines: Line[], names: Set<string>) {
  lines.forEach(({ step }, i) => {
    for (const { name, detail } of refsOf(step)) {
      if (names.has(name) || (SPECIAL as readonly string[]).includes(name)) continue;
      const nameless = lines.slice(0, i).filter((l) => gives(l.step) && !l.step.save_as).map((l) => l.step).reverse();
      const about = nameless.filter((s) => isAbout(s, name));
      const only = nameless.length === 1 && OPEN.has(nameless[0]!.do) ? nameless[0]! : undefined;
      // An answer called "weather" with a temperature in it is no answer: the step that gives it is missing.
      const other = stepNamed(name);
      const loaded = only && ["get_data", "ai", "page_text"].includes(only.do) && !(detail && other && detailKey(sortOf(other), detail));
      const from = nameless.find((s) => isOwn(s, name)) ?? (about.length === 1 ? about[0] : only && (!other || loaded) ? only : undefined);
      if (from) { from.save_as = name; names.add(name); }
    }
  });
}
const NEEDED: Partial<Record<Field, string>> = { to: "home", until: "June 12" };
/** The step to put before one that uses a name nobody gave: `: put {"do":"weather","save_as":"weather"} before it`. */
export function howToGet(name: string): string {
  const kind = stepNamed(name);
  const needs = kind ? KINDS[kind]!.needs ?? [] : [];
  return !kind ? "" : needs.every((f) => NEEDED[f]) ? `: put ${JSON.stringify({ do: kind, ...Object.fromEntries(needs.map((f) => [f, NEEDED[f]])), save_as: name.replace(/ /g, "_") })} before it` : `: put a ${kind} step with "save_as":"${name.replace(/ /g, "_")}" before it`;
}

const WHOLE = /^(?:level|percent|percentage|value|text|result|number|amount|total|name|contents?|answer|output|string|words?|link|url|response|item|choice|selection|title|body|input)$/;
/** {battery.level} and {choice.value}: a result that is one thing is meant whole. What was loaded, a day or a place has parts of its own. */
export function oneValue(lines: Line[]) {
  lines.forEach(({ step }, i) => renameRefs(step, (r) => {
    const from = r.detail ? source(lines, i, r.name) : undefined;
    if (!from) return undefined;
    const sort = from.do === "choose" ? (from.options?.length ? "text" : "any") : from.do === "ask" && /date|time/i.test(from.type ?? "") ? "date" : sortOf(from.do);
    const part = nameKey(r.detail!), own = from.do === "time_between" ? from.unit ?? "days" : r.name;
    return ["text", "number", "link"].includes(sort) && (WHOLE.test(part) || part === own) ? r.name.replace(/ /g, "_") : undefined;
  }));
}

// ---- News ----
/** An address of a news feed. A service that makes JSON of one is data, as before. */
const FEED = /(?:^|[/.?=&_-])(?:rss|atom|feeds?)(?:[/.?=&_\d-]|$)|\.(?:rss|atom|rdf)\b/i;
const isFeed = (url = "") => { const bare = url.replace(/^[a-z]+:\/\//i, "/").replace(/\{[^{}]*\}/g, "x"); return FEED.test(bare) && !/json|\/api[./]/i.test(bare); };
const BOXES = new Set(["rss", "channel", "feed", "items", "item", "entries", "entry", "articles", "article", "stories", "results", "data", "news"]);
/** "rss.channel.item.1.title" is the first article's title; what is around the articles has no name here. */
function inFeed(path: string | undefined): { nth?: string; part?: string } {
  const own = path ? dataPath(path).split(".").filter((w) => w && !BOXES.has(w.toLowerCase())) : [];
  const nth = own.find((w) => /^\d+$/.test(w)), part = own.find((w) => !/^\d+$/.test(w));
  return { ...(nth ? { nth } : {}), ...(part ? { part } : {}) };
}
/** "Get the data" at a news feed gives nothing on the phone: a feed is no JSON. The news step reads it. */
export function feeds(lines: Line[], changes: Set<string>) {
  lines.forEach(({ step }, i) => {
    if ((step.do !== "get_data" && step.do !== "page_text") || !isFeed(step.url)) return;
    const all = inFeed(step.value), own = nameKey(step.save_as ?? "");
    step.do = "news";
    delete step.value;
    changes.add("that address is a news feed, so the news step reads it");
    if (!own) return;
    let most = 5;
    for (const l of lines.slice(i + 1)) renameRefs(l.step, (r) => {
      if (r.name !== own) return undefined;
      const one = inFeed(r.detail), nth = one.nth ?? all.nth, part = one.part ?? (all.part && detailKey("article", all.part) !== "title" ? all.part : undefined);
      most = Math.max(most, Number(nth ?? 0));
      return [step.save_as!, ...(nth ? [nth] : []), ...(part ? [part] : [])].join(".");
    });
    if (most > 5) step.amount ??= String(Math.min(most, 50));
  });
}

// ---- What was shared ----
const isInput = (v: string | undefined) => onlyRef(v)?.name === "input";
/** Which kind of thing the steps can take from the Share button. */
const TAKES: [what: "photo" | "file" | "link", uses: (s: Step) => boolean][] = [
  ["photo", (s) => ["resize_photo", "convert_photo", "combine_photos", "remove_background", "save_photo", "photo_text"].includes(s.do) && isInput(s.value)],
  ["file", (s) => ["pdf_text", "save_file", "rename"].includes(s.do) && isInput(s.value)],
  ["link", (s) => isInput(s.url) || refs(s.url).some((r) => r.name === "input") || (s.do === "qr_code" && isInput(s.text))],
];
export const uses = (lines: Line[], name: string): boolean => lines.some((l) => refsOf(l.step).some((r) => r.name === name));
const NAMED: [RegExp, "photo" | "file" | "link" | "text"][] = [[/\b(?:photos?|pictures?|images?|screenshots?)\b/i, "photo"], [/\b(?:files?|pdfs?|documents?)\b/i, "file"], [/\b(?:links?|urls?|(?:web ?)?pages?|web ?sites?|articles?|videos?)\b/i, "link"], [/\b(?:text|words?|sentences?|paragraphs?)\b/i, "text"]];

/** The person shares something with it. "Shares your ETA" is what the shortcut does. */
export const YOU_SHARE = /\b(?:you|i|we) (?:\w+ )?share\b|\bshared\b|\bshare (?:an?|the|any|some|it|this|to it|with it)\b|\bshare (?:sheet|button|menu)\b|compart|geteilt|\bteil(?:st|en)\b|partag|condivi/i;
const YOU_PICK = /\b(?:you|i|we) (?:\w+ )?(?:pick|choose|select)\b|\b(?:pick|choose|select)(?:s|ed)?\b.{0,20}\b(?:photos?|pictures?|images?|files?|pdfs?)\b/i;
/** The kind of thing a question asks for: "Paste the link". "What is the title of the text?" asks for no text. */
function askedFor(step: Step): string | undefined {
  if (step.do !== "ask" || !step.save_as) return undefined;
  if (step.type && sameValue("type", KINDS.ask!.one!.type!, step.type) === "link") return "link";
  const q = (step.question ?? "").replace(/\b(?:of|for|about|with|to|from) (?:the|this|your)\b.*$/i, "");
  return NAMED.find(([word]) => word.test(q))?.[1];
}
/** A start from the Share button and the steps that use {input} belong together. */
export function shared(lines: Line[], start: Start, description: string, changes: Set<string>, problems: Problems): Line[] {
  let out = lines;
  if (!uses(out, "input") && start.when === "share") {
    const byHand = (why: string) => { start.when = "tap"; delete start.what; changes.add(`${why}, so it starts with a tap`); return out; };
    const says = YOU_SHARE.test(description);
    // Asking for a photo, or for the link, that was shared a moment ago.
    const i = out.findIndex(({ step }) => (step.do === "pick_photo" && [undefined, "photo"].includes(start.what)) || (step.do === "pick_file" && [undefined, "file"].includes(start.what)));
    const at = i < 0 && says ? out.findIndex(({ step }) => { const kind = askedFor(step); return (kind === "link" || kind === "text") && (start.what ?? kind) === kind; }) : i;
    const taken = out[at]?.step;
    if (taken?.save_as && taken.do !== "ask" && !says && YOU_PICK.test(description)) return byHand("it lets you pick what it works on");
    if (taken?.save_as) {
      const old = nameKey(taken.save_as);
      out = out.filter((_, j) => j !== at);
      for (const { step } of out) renameRefs(step, (r) => (r.name === old ? `input${r.detail ? `.${r.detail}` : ""}` : undefined));
      start.what = taken.do === "pick_file" ? "file" : taken.do === "pick_photo" ? "photo" : askedFor(taken)!;
      if (taken.amount && !ONLY_ONE.test(taken.amount)) start.several = true;
      changes.add(`what is shared is {input}, so the ${taken.do} step is left out`);
    } else if (uses(out, "clipboard")) return byHand("it works on what was copied, not on something shared");
    else if (!says) return byHand("nothing is shared with it");
    else return problems.add(`start says something is shared with it, but no step uses {input}: write {input} where what was shared belongs, or leave start out`), out;
  }
  if (!uses(out, "input")) return out;
  if (start.when === "tap") { start.when = "share"; changes.add("it uses {input}, so it starts from the Share button"); }
  else if (start.when !== "share") return problems.add(`{input} is what the Share button hands over, and this starts ${start.when === "time" ? "at a time" : "by itself"}: ask for it instead, or set start to "share link", "share text", "share photo" or "share file"`), out;
  start.what ??= TAKES.find(([, use]) => out.some((l) => use(l.step)))?.[0] ?? NAMED.find(([word]) => word.test(description))?.[1] ?? (out.some((l) => l.step.do === "make_pdf") ? "photo" : "text");
  if (["photo", "file"].includes(start.what) && out.some(({ step }) => ["combine_photos", "for_each"].includes(step.do) && isInput(step.value))) start.several = true;
  return out;
}
/** An amount that means a single one. */
const ONLY_ONE = /^(?:1|one|single|false|no)$/i;

// ---- Dates in a sum ----
const MINUS = /^\s*(\{[^{}]+\})\s*[-−–]\s*(\{[^{}]+\})\s*$/;
const UNIT_WORD = /\b(second|minute|hour|day|week|month|year)s?\b/i;
/** The step before `i` that made this value last. */
export const source = (lines: Line[], i: number, name: string): Step | undefined => lines.slice(0, i).findLast((l) => nameKey(l.step.save_as ?? "") === name)?.step;
/** A date, or its day or time as words: nothing to calculate with. Its hour is a number. */
function isDate(lines: Line[], i: number, r: Ref): boolean {
  const from = source(lines, i, r.name);
  const sort = ["now", "today"].includes(r.name) || (from?.do === "ask" && /date|time/.test(from.type ?? "")) ? "date" : from && sortOf(from.do);
  return sort === "date" ? !r.detail || sortOfDetail("date", r.detail) !== "number" : !!sort && !!r.detail && sortOfDetail(sort, r.detail) === "date";
}
/** "minutes" for a {left} that is followed by that word in what is told later. */
const unitBehind = (lines: Line[], i: number, name: string): string | undefined => {
  const word = lines.slice(i + 1).flatMap((l) => [l.step.text, l.step.title]).map((t) => new RegExp(`\\{\\s*${name.replace(/[^\p{L}\p{N}]+/gu, "[\\s_-]+")}\\s*\\}\\s*([a-z]+)`, "iu").exec(t ?? "")?.[1]).find((w) => w && UNIT_WORD.test(w));
  return word && `${UNIT_WORD.exec(word)![1]!.toLowerCase()}s`;
};
const unitIn = (name: string): string | undefined => { const m = UNIT_WORD.exec(name.replace(/_/g, " ")); return m ? `${m[1]!.toLowerCase()}s` : undefined; };
/** "{day} - {today}" is what time_between works out. */
export function dateSums(lines: Line[], changes: Set<string>, problems: Problems) {
  lines.forEach((line, i) => {
    const { step } = line;
    const all = step.do === "math" ? refs(step.value) : [];
    const day = all.find((r) => isDate(lines, i, r) && !["now", "today"].includes(r.name)) ?? all.find((r) => isDate(lines, i, r));
    if (!day) return;
    const [, until, since] = MINUS.exec(step.value!) ?? [];
    const sides = [until, since].map((v) => onlyRef(v));
    // The other side is a day too, whatever it was asked for as.
    const asked = sides.map((r) => (r && !isDate(lines, i, r) ? source(lines, i, r.name) : undefined));
    if (until && since && sides.every((r, k) => r && (isDate(lines, i, r) || (asked[k]?.do === "ask" && [undefined, "text"].includes(asked[k]!.type))))) {
      for (const a of asked) if (a) a.type = "date";
      const bare = (r: Ref) => `{${r.name.replace(/ /g, "_")}${r.detail && sortOfDetail("date", r.detail) !== "text" ? `.${r.detail}` : ""}}`;
      const name = step.save_as ?? "";
      const unit = unitBehind(lines, i, name) ?? unitIn(name) ?? (asked.concat(sides.map((r) => source(lines, i, r!.name))).some((a) => a?.type === "time") ? "minutes" : "days");
      const from = ["now", "today"].includes(sides[1]!.name) ? undefined : bare(sides[1]!);
      for (const f of ["value", "amount"] as const) delete step[f];
      Object.assign(step, { do: "time_between", until: bare(sides[0]!), ...(from ? { value: from } : {}), unit });
      changes.add(`a date is no number, so {${name || "the result"}} is worked out with time_between, in ${unit}`);
    } else problems.at(line, `{${day.name.replace(/ /g, "_")}} is a date, not a number. For the time from now until it use ${JSON.stringify({ do: "time_between", until: `{${day.name.replace(/ /g, "_")}}`, unit: "days", save_as: step.save_as ?? "days" })}; for a date some days later use add_time`);
  });
}

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const NAMED_DATE = new RegExp(`(?<!\\b(?:like|say|as|example|instance|e\\.g\\.),?\\s+(?:on\\s+)?)\\b(?:${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4}\\b)?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:\\s+\\d{4}\\b)?|Christmas(?:\\s+(?:Day|Eve))?\\b|Halloween\\b|New\\s+Year['’]?s(?:\\s+(?:Day|Eve))?\\b|Valentine['’]?s\\s+Day\\b)`, "u");
/** "Until your vacation on June 12", and then it asks for the date every time: the one it names is meant. */
export function namedDate(lines: Line[], description: string, changes: Set<string>): Line[] {
  const day = NAMED_DATE.exec(description)?.[0];
  const asked = lines.filter((l) => l.step.do === "ask" && l.step.type === "date");
  const name = nameKey(asked[0]?.step.save_as ?? "");
  const used = lines.flatMap((l) => refsOf(l.step)).filter((r) => r.name === name);
  if (!day || asked.length !== 1 || !name || used.some((r) => r.detail) || !lines.some((l) => l.step.do === "time_between" && onlyRef(l.step.until)?.name === name)) return lines;
  for (const { step } of lines) for (const f of FIELDS) if (f !== "options" && f !== "save_as" && step[f]) step[f] = refs(step[f]).reduceRight((t, r) => (r.name === name ? t.slice(0, r.at) + day + t.slice(r.at + r.length) : t), step[f]!);
  changes.add(`the date is ${day}, as the description says, so it is not asked for`);
  return lines.filter((l) => l !== asked[0]);
}

// ---- How long something is ----
const UNITS_SAID = "(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|Minuten|Std\\.?|Stunden|minutos?|minuti|minuts?|heures?)";
const TEXTS = ["text", "title"] as const;
const named = (r: Pick<Ref, "name">) => `\\{\\s*${r.name.replace(/[^\p{L}\p{N}]+/gu, "[\\s_-]+")}\\s*\\}`;
/** A value that brings its own unit: "about {time} minutes" would read "about 25 min minutes". */
const withoutUnit = (text: string, r: Ref) => text.replace(new RegExp(`(${named(r)})\\s*${UNITS_SAID}(?![\\p{L}])`, "giu"), "$1");
/** Fields in which a value is a number. */
const COUNTS = (s: Step): Field[] => (["math", "round"].includes(s.do) ? ["value", "amount"] : ["amount"]);
const SIZES = new Set(["over", "under", "at_least", "at_most"]);
const counted = (s: Step) => s.do === "if" && (SIZES.has(s.is ?? "") || /^\s*-?\d/.test(s.than ?? ""));

/** The way home reads "25 min" and counts in seconds; whoever compares it with 30 means minutes. */
export function travelTimes(lines: Line[]) {
  lines.forEach(({ step }, i) => {
    const isTrip = (r: Ref | undefined): r is Ref => !!r && !r.detail && source(lines, i, r.name)?.do === "travel_time";
    const inMinutes = (v: string) => refs(v).reduceRight((t, r) => (isTrip(r) ? `${t.slice(0, r.at)}{${r.name.replace(/ /g, "_")}.minutes}${t.slice(r.at + r.length)}` : t), v);
    for (const f of TEXTS) for (const r of refs(step[f])) if (isTrip(r)) step[f] = withoutUnit(step[f]!, r);
    for (const f of COUNTS(step)) if (f !== "options" && step[f]) step[f] = inMinutes(step[f]!);
    if (!counted(step) || !(isTrip(onlyRef(step.value)) || isTrip(onlyRef(step.than)))) return;
    const than = lengthOf(step.than ?? "");
    if (than) step.than = String(Number(than.amount) * (than.unit === "hours" ? 60 : 1));
    step.value = inMinutes(step.value!);
    if (step.than) step.than = inMinutes(step.than);
  });
}

const TODAY = /\b(?:today|tonight|this (?:morning|afternoon|evening)|the day|day['’]s|daily|heute|hoy|oggi|hoje|aujourd)/i;
const NEXT = /\b(?:next|upcoming|n[äa]chste\p{L}*|pr[óo]xim\p{L}*|prossim\p{L}*|prochaine?s?)\b/iu;
/** "My next event" may be on any day, and until then it is "2 days, 3 hours" rather than 3060 minutes. */
export function nextEvents(lines: Line[], title: string) {
  const all = `${title}\n${lines.flatMap(({ step }) => [step.text, step.title]).join("\n")}`;
  lines.forEach(({ step }, i) => {
    if (step.do === "events" && !step.at && NEXT.test(all) && !TODAY.test(all)) step.at = "any";
    const until = step.do === "time_between" && !step.value && (step.unit === "minutes" || step.unit === "hours") ? onlyRef(step.until) : undefined;
    const from = until && /^start/.test(until.detail ?? "") ? source(lines, i, until.name) : undefined;
    const own = nameKey(step.save_as ?? "");
    const later = lines.slice(i + 1).filter((l) => refsOf(l.step).some((r) => r.name === own));
    if (from?.do !== "events" || from.at !== "any" || !own || !later.every((l) => TELLS.has(l.step.do) || ["message", "note", "text"].includes(l.step.do))) return;
    step.unit = "total";
    for (const l of later) for (const f of TEXTS) for (const r of refs(l.step[f])) if (r.name === own) l.step[f] = withoutUnit(l.step[f]!, r);
  });
}

const CLOCK_UNITS = ["hours", "minutes", "seconds"];
/** How long until 6 PM is always 0 days. The word behind it says in what it counts; whoever compares it means minutes; else it is written out. */
export function clockUnits(lines: Line[]) {
  lines.forEach(({ step }, i) => {
    const given = (v: string | undefined) => { const r = onlyRef(v), from = r && !r.detail ? source(lines, i, r.name) : undefined; return r ? from?.do === "ask" && sameValue("type", KINDS.ask!.one!.type!, from.type ?? "") === "time" : isClock(phoneTime(v ?? "")); };
    if (step.do !== "time_between" || [...CLOCK_UNITS, "total"].includes(sameValue("unit", KINDS.time_between!.one!.unit!, step.unit ?? "") ?? "") || !(given(step.until) || given(step.value))) return;
    const own = step.save_as ?? "", later = lines.slice(i + 1).filter((l) => refsOf(l.step).some((r) => r.name === nameKey(own)));
    const counts = later.some(({ step: s }) => counted(s) || COUNTS(s).some((f) => f !== "options" && refs(s[f]).some((r) => r.name === nameKey(own))));
    step.unit = [unitBehind(lines, i, own), unitIn(own), counts ? "minutes" : undefined].find((u) => u && CLOCK_UNITS.includes(u)) ?? "total";
    if (step.unit === "total") for (const l of later) for (const f of TEXTS) if (l.step[f]) l.step[f] = l.step[f]!.replace(new RegExp(`(${named({ name: nameKey(own) })})\\s*days?\\b`, "giu"), "$1");
  });
}

/** "Starts in {left}" shows a bare number: its unit belongs behind it. And what is written out is no number. */
export function lengths(lines: Line[], description: string, problems: Problems) {
  lines.forEach((line, i) => {
    const { step } = line;
    const left = (v: string | undefined) => refs(v).map((r) => ({ r, from: source(lines, i, r.name) })).filter(({ from }) => from?.do === "time_between");
    if (step.do === "math" || step.do === "round" || counted(step)) {
      const out = left(step.value).find(({ from }) => from!.unit === "total");
      if (out) problems.at(line, `{${out.r.name.replace(/ /g, "_")}} is written out, like "2 days, 3 hours": set the unit of its time_between to days, hours or minutes to count with it`);
    }
    if (!TELLS.has(step.do) && !["message", "note"].includes(step.do)) return;
    const bare = refs(step.text).reduceRight((t, r) => t.slice(0, r.at) + t.slice(r.at + r.length), step.text ?? "");
    if (!isEnglish(description) || UNIT_WORD.test(bare) || !/\p{L}/u.test(bare)) return;
    for (const { r, from } of left(step.text).reverse()) {
      if (from!.unit === "total") continue;
      step.text = `${step.text!.slice(0, r.at + r.length)}${/^\s*(?:[^\p{L}\p{N}\s]|$|(?:left|to go|until|till|before|remaining|more|away|from now)\b)/iu.test(step.text!.slice(r.at + r.length)) ? ` ${from!.unit ?? "days"}` : ""}${step.text!.slice(r.at + r.length)}`;
    }
  });
}

// ---- When it runs ----
const EVERY_DAY = /\b(?:every|each) (?:single )?(?:day|night|morning|evening|afternoon)\b|\b(?:daily|nightly)\b|\bcada (?:d[ií]a|ma[ñn]ana|noche|tarde|manh[ãa]|noite)(?!\p{L})|\btod[oa]s (?:los|las|os|as) (?:d[ií]as|ma[ñn]anas|noches|tardes|manh[ãa]s|noites)\b|\bjede[nr] (?:tag|morgen|abend|nacht)\b|(?<!\p{L})t[äa]glich|\bchaque (?:jour|matin|soir)\b|\btous les (?:jours|matins|soirs)\b|\bogni (?:giorno|mattina|sera)\b/iu;
const WEEKDAYS = /\b(?:every|each|on) (?:week|work) ?days?\b|\bweekdays\b|\bentre semana\b|\bwerktags\b/i;
/** Days of work or of a week, in the languages above: then the start knows better which. */
const SOME_DAYS = /\b(?:week|work|school) ?(?:days?|ends?)\b|\bschool\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\bsemana\b|\blaborables?\b|\blunes\b|\bviernes\b|\bwerktags?\b|\bwochentags?\b|\bmontag|\bsemaine\b|\bouvr(?:és|ables?)|\blundi\b|\bferiali\b|\bluned|\b[úu]teis\b|\bsegunda\b/i;
/** "Every night at 10:30", and the start copied from the guide: "weekdays at 22:30". The description says what was asked for. */
export function sameDays(start: Start, description: string, changes: Set<string>) {
  if (start.when !== "time") return;
  if (start.days?.join() === DAYS.slice(0, 5).join() && EVERY_DAY.test(description) && !SOME_DAYS.test(description)) {
    delete start.days;
    changes.add("it starts every day, as the description says");
  } else if (!start.days && WEEKDAYS.test(description)) {
    start.days = DAYS.slice(0, 5);
    changes.add("it starts from Monday to Friday, as the description says");
  }
}

/** Starts that say themselves what time of day it is. */
const HAS_ITS_HOUR = new Set(["time", "sunrise", "sunset", "alarm_stopped", "bedtime"]);
const LATER = new Set(["reminder", "alarm", "event", "add_time"]);
/**
 * "Reminds you every 2 hours" with one start a day, and "dims the screen when you charge at night" that did it at noon as well:
 * how often and at which hours it runs is what the description says, unless a step looks at the clock itself.
 */
export function sameHours(start: Start, lines: Line[], description: string, changes: Set<string>) {
  const gap = everyIn(description);
  if (gap && (start.when === "time" ? !start.times : start.when === "tap" && !lines.some((l) => LATER.has(l.step.do)))) {
    const times = timesIn(`every ${gap} minutes${start.time ? ` starting at ${start.time}` : ""}`);
    if (times.length < 2 || times.length > 25) return;
    delete start.time;
    Object.assign(start, { when: "time", times });
    changes.add(`it starts ${everySaid(gap)} during the day, as the description says`);
    return;
  }
  if (start.when === "time") {
    const times = timesPromised(description, start.times ?? (start.time ? [start.time] : []), lines.flatMap(({ step }) => Object.values(step).flat()).join("\n"));
    if (!times) return;
    delete start.time;
    delete start.times;
    Object.assign(start, times.length > 1 ? { times } : { time: times[0] });
    changes.add("it starts at the times its description names");
    return;
  }
  if (!runsByItself(start) || HAS_ITS_HOUR.has(start.when)) return;
  const looks = (detail: RegExp) => lines.some((l) => l.step.do === "if" && refsOf(l.step).some((r) => ["now", "today"].includes(r.name) && detail.test(r.detail ?? "")));
  // "At night" is always the hour it runs at; "in the morning" can also be what it speaks of.
  const { days } = onlyIn(description), clause = /\b(?:when(?:ever)?|if|once|as soon as|every time|each time)\b[^.;]*/i.exec(description)?.[0] ?? "";
  const between = partOfDay(clause) ?? (/night/i.test(description) ? partOfDay(description.replace(/\b(?:in|during|every|each) (?:the )?(?:morning|evening|afternoon)s?\b/gi, "")) : undefined);
  if (days && !start.days && !looks(/weekday/)) { start.days = days; changes.add("it runs only on the days the description names"); }
  if (between && !start.between && !looks(/^(?:hour|hhmm|minute|time)$/)) { start.between = between; changes.add(`it runs only from ${between[0]} to ${between[1]}, as the description says`); }
}

/** "Tells you to unplug when your battery reaches 80%", and the start says only "battery 80%". */
export function batteryWay(start: Start, description: string) {
  if (start.when === "battery" && /\bbattery\b|\bcharged\b/i.test(description) && fillsUp(description, parseInt(start.what!, 10))) start.rises = true;
}

const MINUTES_IT_WAITS = 10;
/** Six waits of two hours: a shortcut is no clock, the phone ends it in the first one. */
export function waits(lines: Line[], problems: Problems) {
  const rounds = [1];
  let all = 0;
  let longest: Line | undefined;
  for (const line of lines) {
    const { step } = line;
    if (step.do === "end") rounds.pop();
    else if (["if", "menu", "for_each", "repeat"].includes(step.do)) rounds.push(rounds.at(-1)! * (step.do === "repeat" && Number(step.amount) > 1 ? Number(step.amount) : 1));
    if (step.do !== "wait" || !(Number(step.amount) > 0)) continue;
    all += Number(step.amount) * rounds.at(-1)!;
    if (!longest || Number(step.amount) > Number(longest.step.amount)) longest = line;
  }
  if (!longest || all <= MINUTES_IT_WAITS * 60) return;
  const gap = Math.round(Number(longest.step.amount) / 60);
  problems.at(longest, `iPhone stops a shortcut that waits longer than a few minutes. ${gap >= 15 ? `For something ${everySaid(gap)} leave wait out and write start: "${everySaid(gap)} from 09:00 to 21:00"; for` : "For"} one moment later use a timer, a reminder or an alarm`);
}

const RIGHT_NOW = /^\{?(?:right )?(?:now|away)\}?$|^(?:immediately|instantly|at once)$/i;
const bareWords = (t: string | undefined) => (t ?? "").toLowerCase().replace(/[^\p{L}\p{N}{}]+/gu, " ").trim();
/** "Remind me every night": a reminder without a time to alert is one more line in a list each night, and nobody sees it. */
export function remindNow(lines: Line[], automatic: boolean, description: string, changes: Set<string>): Line[] {
  return lines.filter(({ step }) => {
    if (step.do !== "reminder" || step.to || !(step.at ? RIGHT_NOW.test(step.at.trim()) : automatic && !/\breminders\b|\bto-?dos?\b|\blists?\b/i.test(description))) return true;
    changes.add("what is to be seen right away is a notification, not a line in Reminders");
    if (lines.some((l) => TELLS.has(l.step.do) && [l.step.text, l.step.title].some((t) => t && bareWords(t) === bareWords(step.title)))) return false;
    const { title, text } = step;
    for (const f of ["title", "text", "at"] as const) delete step[f];
    Object.assign(step, { do: "notify", text: text ?? title, ...(text ? { title } : {}) });
    return true;
  });
}

// ---- One of several ----
const END = "(-?\\d+(?:[.,]\\d+)?|\\{[^{}]+\\})";
const RANGE = new RegExp(`^(?:a )?(?:random )?(?:number )?(?:between |from )?${END}\\s*(?:-|–|\\.{2,}|to|and|through|until|,)\\s*${END}$`, "i");
/** "Pizza, Tacos or Pasta" and "heads or tails" as what there is to pick from; undefined when it is one thing. Lines are whole texts, with the commas they have. */
function choicesIn(text: string | undefined): string[] | undefined {
  const lines = (text ?? "").split("\n").map((p) => p.trim()).filter(Boolean);
  if (lines.length > 1) return lines.length <= 60 ? lines : undefined;
  const parts = (text ?? "").split(/\s*[,;|\n]\s*(?:(?:and|or)\s+)?|\s+or\s+|\s*\/\s*/i);
  const all = (parts.length > 1 ? parts.flatMap((p, i) => (i === parts.length - 1 ? p.split(/\s+and\s+/i) : [p])) : parts).map((p) => p.trim()).filter(Boolean);
  return all.length > 1 && all.length <= 60 ? all : undefined;
}
/** "Good morning, Mom! Have a great day." is one message that has a comma, not "Good morning" and the rest. */
const isOneText = (text: string, parts: string[] | undefined): boolean => !text.includes("\n") && !!parts && (parts.some((p) => /[.!?]\s+\S/.test(p)) || (parts.length === 2 && /[.!?]$/.test(text.trim())));
const WHOLE_TEXTS = 'that is one text with a comma in it, and each part of it would be picked alone. Put {"do":"list","options":["the first text","the second text"],"save_as":"texts"} before it and pick from {texts}';
const isMany = (s: Step) => typeof KINDS[s.do]!.gives === "object" || ["add_to", "get_data", "ai", "find"].includes(s.do);
/** "A random one of {meals}": the phone was told to pick a number from {meals} to 10. A number has two ends; words are picked from. */
export function randomOnes(lines: Line[], fresh: Fresh, changes: Set<string>, problems: Problems): Line[] {
  return lines.flatMap((line, i) => {
    const { step } = line;
    if (!["random", "pick_item"].includes(step.do) || !step.value) return [line];
    const value = step.value.trim(), one = onlyRef(value);
    const from = one && !one.detail ? source(lines, i, one.name) : undefined;
    /** The list it is taken from, as a step of its own. */
    const pickFrom = (before: Step): Line[] => {
      Object.assign(step, { do: "pick_item", value: `{${before.save_as}}`, ...(step.do === "random" ? { at: "random" } : {}) });
      return [{ step: before, n: line.n }, line];
    };
    const said = from?.do === "text" || from?.do === "set" ? from.text ?? from.value ?? "" : one ? "" : value;
    if (isOneText(said, choicesIn(said))) { problems.at(line, WHOLE_TEXTS); return [line]; }
    if (step.do === "pick_item") { const all = one ? undefined : choicesIn(value); return all ? pickFrom({ do: "list", options: all, save_as: fresh("list") }) : [line]; }
    const [, low, high] = RANGE.exec(value) ?? [];
    if (low && high) { step.value = `${low} to ${high}`; return [line]; }
    if (from && (from.do === "text" || from.do === "set")) {
      const all = choicesIn(from.text ?? from.value);
      if (all && !refs(from.text ?? from.value).length) { for (const f of ["text", "value"] as const) delete from[f]; Object.assign(from, { do: "list", options: all }); }
    }
    if (from && isMany(from)) { Object.assign(step, { do: "pick_item", at: "random" }); changes.add(`one of {${one!.name}} is picked with pick_item, because random gives a number`); return [line]; }
    if (from?.do === "ask" && from.type !== "number" && !/\b(?:how (?:many|much|high)|numbers?|sides|max(?:imum)?|highest)\b/i.test(from.question ?? "")) return pickFrom({ do: "split", text: value, with: ",", save_as: fresh("list") });
    if (one || /^-?\d+(?:[.,]\d+)?$/.test(value)) { step.value = `1 to ${value}`; return [line]; }
    const all = choicesIn(value);
    if (all) return pickFrom({ do: "list", options: all, save_as: fresh("list") });
    problems.at(line, `value is "${value.slice(0, 40)}"; write it like "1 to 6", or give it a list to pick from`);
    return [line];
  });
}

// ---- What is asked ----
/** Where a date goes, and what is asked for it. */
const DATED: Record<string, [Field[], string]> = { time_between: [["value", "until"], "date"], add_time: [["value"], "date"], event: [["at", "until"], "date_time"], reminder: [["at"], "date_time"], alarm: [["at"], "time"], do_not_disturb: [["until"], "time"] };
const HOW_WRITTEN = /\s*\((?:[^()]*\b(?:mm|dd|yyyy|month|day|year|format|hh)\b[^()]*)\)/i;
const BIRTH = /\b(?:birth ?day|birth ?date|date of birth|born)\b/i;
/** A date typed as words can be misread, so the phone shows its calendar. The person's own birthday never changes: it is asked for once. */
export function askedDates(lines: Line[]) {
  for (const { step: ask } of lines) {
    const name = nameKey(ask.save_as ?? "");
    if (ask.do !== "ask" || !name || (ask.type && ask.type !== "text" && ask.type !== "date")) continue;
    const type = lines.flatMap(({ step }) => (DATED[step.do]?.[0].some((f) => { const r = onlyRef(step[f as "at"]); return r && r.name === name && !r.detail; }) ? [DATED[step.do]![1]] : []))[0];
    if (!type) continue;
    if (BIRTH.test(ask.question ?? "") && /\byour?\b/i.test(ask.question ?? "")) { ask.do = "setup"; delete ask.type; delete ask.value; continue; }
    if (ask.type !== "date") ask.type = type === "date" && /\btime\b|\bo['’]?clock\b/i.test(ask.question ?? "") && !/\b(?:date|day)\b/i.test(ask.question!) ? "time" : type;
    ask.question = ask.question?.replace(HOW_WRITTEN, "");
  }
}

// ---- Rain ----
const RAIN = new Set(["rain_chance", "rain"]);
/** What only the weather of this minute has. */
const OF_NOW = new Set(["temperature", "feels_like"]);
const THIS_MINUTE = /\bright now\b|\bat the moment\b|\bcurrently\b|\bis (?:it )?raining\b/i;
/** "Do I need an umbrella today": this minute's chance is 0 on a dry morning before a wet afternoon. */
export function rainToday(lines: Line[], description: string, fresh: Fresh, changes: Set<string>): Line[] {
  return lines.flatMap((line, i) => {
    const { step } = line, own = nameKey(step.save_as ?? "");
    if (step.do !== "weather" || !own || THIS_MINUTE.test(description)) return [line];
    if (step.at === undefined && /\btomorrow\b/i.test(description) && !TODAY.test(description)) { step.at = "tomorrow"; return [line]; }
    if (step.at !== undefined && !(sameValue("at", KINDS.weather!.one!.at!, step.at) === "now" && TODAY.test(description))) return [line];
    const again = lines.findIndex((l, j) => j > i && nameKey(l.step.save_as ?? "") === own);
    const later = lines.slice(i + 1, again < 0 ? undefined : again + 1);
    const part = (r: Ref) => (r.name === own && r.detail ? detailKey("weather", r.detail) : undefined);
    const used = later.flatMap((l) => refsOf(l.step)).filter((r) => r.name === own).map(part);
    if (!used.some((d) => d && RAIN.has(d))) return [line];
    changes.add("the rain chance is that of the whole day, not of this minute");
    if (used.every((d) => d && !OF_NOW.has(d))) { step.at = "today"; return [line]; }
    const day = fresh("day");
    for (const l of later) renameRefs(l.step, (r) => (RAIN.has(part(r) ?? "") ? `${day}.${r.detail}` : undefined));
    return [line, { step: { do: "weather", at: "today", ...(step.to ? { to: step.to } : {}), save_as: day }, n: line.n }];
  });
}

// ---- What the phone has ----
const HAS: [RegExp, string][] = [
  [/\b(?:contacts?|friends?|people|address book)$/i, "pick_contact"], [/\b(?:photos?|pictures?|images?|camera roll|photo library)$/i, "pick_photo"], [/\b(?:events?|calendar|appointments?|meetings?)$/i, "events"], [/\b(?:reminders?|to-?dos?)$/i, "reminders"], [/\b(?:files?|documents?)$/i, "pick_file"],
];
/** {"do":"find","type":"reminders","value":"Groceries"}: find looks into a text; what the phone keeps has steps of its own. */
function lookedFor(step: Step, type: string) {
  const kind = HAS.find(([words]) => words.test(type.trim()))?.[1];
  if (!kind) return;
  const where = step.value ?? "";
  step.do = kind;
  for (const f of ["type", "value"] as const) delete step[f];
  if (kind === "reminders" && where && !/^(?:all|my|the|open|today|incomplete|not completed|uncompleted|\s)*(?:reminders?|today|open|incomplete)$/i.test(where)) step.to = where.replace(/^(?:my |the )?(.+?) (?:list|reminders)$/i, "$1");
  if (kind === "events") step.at = /tomorrow/i.test(where) ? "tomorrow" : /today/i.test(where) ? "today" : "any";
}
/** {"do":"list","options":"contacts"} made a list with one word in it, and the shortcut called "contacts". */
export function phoneLists(lines: Line[], changes: Set<string>, problems: Problems) {
  for (const line of lines) {
    if (line.step.do === "find" && line.step.type) lookedFor(line.step, line.step.type.replace(/\(s\)/gi, "s"));
    const { step } = line, one = step.options?.length === 1 ? step.options[0]! : undefined;
    if (!one || refs(one).length || (step.do !== "list" && step.do !== "choose")) continue;
    const kind = one.split(/\s+/).length <= 4 ? HAS.find(([words]) => words.test(one.trim()))?.[1] : undefined;
    if (!kind) { problems.at(line, `one thing is nothing to pick from: options needs two or more, like ["Pasta","Tacos"]`); continue; }
    changes.add(`${step.do === "list" ? "a list of" : "choosing from"} "${one}" is ${kind}, which gets them from the phone`);
    for (const f of ["options", "question"] as const) delete step[f];
    step.do = kind;
  }
}

// ---- For the next time ----
const GROWS = /\b(?:logs?|logging|append(?:s|ed)?|new line|history|journal|diary|track(?:s|er|ing)?|running list|all in one file|each (?:one|time)|every (?:one|time)|adds? .{0,40}\b(?:file|list|log))\b/i;
/**
 * "Save it as Level.txt" is no question where to save it: words with a name of their own are kept by it. A PDF or a photo gets the
 * name. An expense in a new line of one file is a log: kept as a value, each one would take the place of all before it.
 */
export function keptByName(lines: Line[], about: string, fresh: Fresh, changes: Set<string>): Line[] {
  const readAgain = new Set(lines.filter((l) => l.step.do === "load_value").map((l) => fileKey(l.step.title)));
  return lines.flatMap((line, i) => {
    const { step } = line, r = onlyRef(step.value), title = step.title;
    const from = r && source(lines, i, r.name);
    if (step.do === "save_file" && title) {
      if (r?.name === "input" || (from && ["photo", "file", "any"].includes(sortOf(from.do)))) {
        const named = fresh("named file");
        delete step.title;
        const before: Step = { do: "rename", value: step.value!, title, save_as: named };
        step.value = `{${named}}`;
        return [{ step: before, n: line.n }, line];
      }
      step.do = "save_value";
    }
    if ((step.do === "save_value" || step.do === "load_value" || step.do === "log") && title) step.title = title.replace(/\.(?:txt|json|text)$/i, "");
    if (step.do === "save_value" && title && !readAgain.has(fileKey(title)) && GROWS.test(`${about}\n${title}`)) {
      changes.add(`"${step.title}" grows by a line each time (log), because save_value keeps only the last one`);
      return [{ step: { do: "log", text: step.value!, title: step.title! }, n: line.n }];
    }
    return [line];
  });
}
const fileKey = (title: string | undefined) => nameKey((title ?? "").replace(/\.(?:txt|json|text)$/i, ""));

// ---- Passwords ----
/** Apple Intelligence makes up what looks random, on a few new iPhones; the phone's own chance is random on every one. */
export function passwords(lines: Line[], about: string, changes: Set<string>) {
  for (const { step } of lines) {
    // {"do":"random","value":"16","save_as":"password"} is a number from 1 to 16. A code of digits stays a number.
    if (step.do === "random" && /\bpass(?:word|code|phrase)\b/i.test((step.save_as ?? "").replace(/_/g, " ")) && !/\b(?:digits?|pins?|numbers?|numeric)\b/i.test(about)) {
      const long = Number(/(\d+)\s*$/.exec(step.value ?? "")?.[1]);
      delete step.value;
      Object.assign(step, { do: "password", ...(long >= 6 && long <= 64 ? { amount: String(long) } : {}) });
      changes.add("a password is letters, digits and signs drawn at random, not one number");
      continue;
    }
    if (step.do !== "ai" || refs(step.text).length || !/\bpass(?:word|code)s?\b/i.test(step.text ?? "") || !/\b(?:random|strong|secure|generate|create|make|new)\b/i.test(step.text!)) continue;
    const size = /(\d{1,2})[\s-]*(?:characters?|chars?|letters?|digits?|signs?|symbols?|long)\b/i.exec(step.text!)?.[1];
    delete step.text;
    Object.assign(step, { do: "password", ...(size ? { amount: size } : {}) });
    changes.add("the password is drawn at random by the phone itself, without Apple Intelligence");
  }
}

// ---- Songs ----
const SONGS = new Set(["current_song", "recognize_song"]);
/** A song in a sentence is its title and who plays it. Nothing playing gives an empty one, and " by " is no line for a note. */
export function songs(lines: Line[], description: string): Line[] {
  const english = isEnglish(description);
  const isSong = (i: number, r: Ref) => !r.detail && SONGS.has(source(lines, i, r.name)?.do ?? "");
  lines.forEach(({ step }, i) => {
    if (step.do === "if") return;
    for (const f of FIELDS) {
      if (f === "options" || f === "save_as" || !step[f]) continue;
      const all = refs(step[f]);
      step[f] = all.reduceRight((t, r) => {
        if (!isSong(i, r)) return t;
        const own = r.name.replace(/ /g, "_"), named = all.some((x) => x.name === r.name && x.detail && detailKey("song", x.detail) === "artist");
        return `${t.slice(0, r.at)}{${own}.title}${named ? "" : `${f === "url" ? "%20" : english ? " by " : " - "}{${own}.artist}`}${t.slice(r.at + r.length)}`;
      }, step[f]!);
    }
  });
  return lines.flatMap((line) => {
    const { step, n } = line, own = nameKey(step.save_as ?? "");
    if (step.do !== "current_song" || !own || !english || lines.some((l) => l.step.do === "if" && onlyRef(l.step.value)?.name === own)) return [line];
    const none: Step[] = [{ do: "if", value: `{${own.replace(/ /g, "_")}}`, is: "empty" }, { do: "show", text: "No song is playing in the Music app." }, { do: "stop" }, { do: "end" }];
    return [line, ...none.map((s) => ({ step: s, n }))];
  });
}

// ---- Camera and albums ----
/** "Opens the front camera": the photo step can do that, opening the Camera app cannot. */
export function cameras(lines: Line[], about: string) {
  if (!/\bfront(?:[- ]facing)? camera\b|\bselfies?\b|\bmirror\b/i.test(about)) return;
  const app = lines.find((l) => l.step.do === "open_app" && /^camera$/i.test(l.step.app ?? ""));
  if (app && !lines.some((l) => l.step.do === "take_photo")) { app.step.do = "take_photo"; delete app.step.app; }
  for (const { step } of lines) if (step.do === "take_photo") step.to ??= "front";
}
const LIBRARY = /^(?:(?:the|my|your|all) )?(?:recents?|camera ?roll|photos?(?: ?(?:library|app|album|roll))?|library|gallery|all photos)$/i;
const TITLED = "[\"“'‘]?(\\p{Lu}[\\p{L}\\p{N}'’&-]*(?:\\s+\\p{Lu}[\\p{L}\\p{N}'’&-]*){0,3})[\"”'’]?";
const ALBUM = new RegExp(`\\balbum\\s+(?:(?:called|named|titled)\\s+)?${TITLED}|(?<!^)${TITLED}\\s+album\\b`, "u");
/** "Saves it to the Receipts album", and the step puts it among all the others. */
export function albums(lines: Line[], description: string, problems: Problems) {
  const m = ALBUM.exec(description), named = m && (m[1] ?? m[2]);
  for (const line of lines) {
    const { step } = line;
    if (step.do !== "save_photo") continue;
    if (named) step.to ??= named;
    if (step.to && LIBRARY.test(step.to.trim())) delete step.to;
    if (refs(step.to).length) problems.at(line, "to is an album by its own name, like Receipts: one that is picked while it runs is not possible");
  }
}

// ---- "Only you can do that on the phone" ----
const LAST_SHOTS = '{"do":"last_photo","type":"screenshot","save_as":"shot"} and {"do":"delete_photos","value":"{shot}"}';
/** What was written as a step for the person, and the step there is. */
const THERE_IS: [RegExp, string][] = [
  [/\bfront(?:[- ]facing)? camera\b|\bselfie\b/i, '{"do":"take_photo","to":"front"}'],
  [/\b(?:go|goes|return|back|exit|leave|close)\b.{0,40}\bhome ?screen\b|\b(?:close|quit|exit) (?:the|that|this) app\b/i, '{"do":"home_screen"}'],
  [/\b(?:song|track|music)\b.{0,30}\bplaying\b|\b(?:current(?:ly playing)?|now playing) (?:song|track|music)\b/i, '{"do":"current_song","save_as":"song"}'],
  [/\bshazam\b|\b(?:recogni[sz]e|identify)\b.{0,20}\b(?:song|music|track)\b/i, '{"do":"recognize_song","save_as":"song"}'],
  [/\bsilent mode\b|\bmute (?:the |my |your )?(?:phone|iphone|ringer)\b/i, '{"do":"silent_mode","on":"on"}'],
  [/\bhotspot\b/i, '{"do":"hotspot","on":"on"}'], [/\bnight shift\b/i, '{"do":"night_shift","on":"on"}'], [/\b(?:orientation|rotation)\b.{0,20}\block\b|\block\b.{0,30}\b(?:orientation|rotation)\b/i, '{"do":"orientation_lock","on":"on"}'],
  [/\bstep count\b|\bsteps\b.{0,40}\b(?:today|walked|health)\b/i, '{"do":"health_today","type":"steps","save_as":"steps"}'],
  [/\bdelete\b.{0,40}\b(?:photos?|screenshots?|pictures?)\b/i, LAST_SHOTS], [/\bgifs?\b/i, '{"do":"make_gif","value":"{photos}","save_as":"gif"}'], [/\btranscri\p{L}+/iu, '{"do":"transcribe","value":"{recording}","save_as":"words"}'],
];
/** One step like this and there is no file at all, only words to paste, which many iPhones cannot use. */
export function notOther(lines: Line[], problems: Problems) {
  for (const line of lines) {
    if (line.step.do !== "other") continue;
    const text = (line.step.text ?? "").trim().replace(/[.!]+$/, ""), same = stepFor(text.replace(/\b(?:the|an?|my|your)\s+/gi, ""));
    const how = same && same.do !== "other" ? JSON.stringify({ ...same, ...(KINDS[same.do]!.gives ? { save_as: RESULT[same.do] ?? "result" } : {}) }) : THERE_IS.find(([says]) => says.test(text))?.[1];
    if (how) problems.at(line, `there is a step for that: ${how}`);
  }
}

// ---- What to know before it works ----
/** What the person has to have, or should know, for the reply. */
const TO_KNOW: Record<string, (s: Step) => string | undefined> = {
  ai: () => "It uses Apple Intelligence, so it needs an iPhone 15 Pro or newer with Apple Intelligence turned on.",
  if: (s) => (onlyRef(s.value)?.detail === "condition" ? "It compares the weather's name in words, which works on an iPhone set to English." : undefined),
  music: (s) => s.title && `The playlist${refs(s.title).length ? "" : ` "${s.title}"`} has to be in your Apple Music library under exactly that name.`,
  directions: (s) => (s.app && s.app !== "apple_maps" ? `It opens the ${MAP_APPS[s.app] ?? "map"} app, so that has to be on your iPhone.` : undefined),
  save_photo: (s) => s.to && `The album "${s.to}" has to be in Photos already, under exactly that name.`,
  reminder: (s) => (s.to && !refs(s.to).length ? `The list "${s.to}" has to be in Reminders already, under exactly that name.` : undefined),
  current_song: () => "It sees what plays in Apple's Music app, not in Spotify or another app.",
  silent_mode: () => "A shortcut can switch Silent Mode only on an iPhone with an Action button (15 Pro or newer).",
};
export const toKnow = (steps: Step[]): string[] => steps.flatMap((s) => TO_KNOW[s.do]?.(s) ?? []);

// ---- The way back ----
const SAYS_APP: [RegExp, string][] = [[/\bgoogle ?maps\b/i, "google_maps"], [/\bwaze\b/i, "waze"]];
/** "Opens Google Maps with directions to work", and the step that opens the way does not say in which app. */
export function mapApp(lines: Line[], about: string) {
  const app = SAYS_APP.find(([says]) => says.test(about))?.[1];
  if (app) for (const { step } of lines) if (step.do === "directions") step.app ??= app;
}
/** "Makes a collage": a grid, when the step does not say how the pictures stand. */
export function collages(lines: Line[], about: string) {
  if (/\b(?:collages?|grids?|mosaics?)\b/i.test(about)) for (const { step } of lines) if (step.do === "combine_photos") step.to ??= "grid";
}
/** A link that leads to a place given as "25.79,-80.13". */
const WAY: Record<string, (to: string, mode: string) => string> = {
  apple_maps: (to, mode) => `https://maps.apple.com/directions?destination=${to}&mode=${mode}`,
  google_maps: (to, mode) => `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=${mode}`,
  waze: (to) => `https://waze.com/ul?ll=${to}&navigate=yes`,
};
/**
 * A place kept for later reads as an address, which can be a whole mall. When all it is for is the way back, its coordinates are
 * kept, with a point on every phone ("25,79" where a comma is usual), and Apple's own map link leads there: "Directions" would
 * look for an address of that name (Maps no longer takes "daddr=25.79,-80.13", Apple's forum, thread 784030).
 */
export function wayBack(lines: Line[], fresh: Fresh): Line[] {
  return lines.flatMap((line, i) => {
    const { step } = line;
    const place = step.do === "save_value" ? onlyRef(step.value) : undefined;
    const from = place && !place.detail ? source(lines, i, place.name) : undefined;
    if (!from || sortOf(from.do) !== "place") return [line];
    const names = new Set(lines.filter((l) => l.step.do === "load_value" && nameKey(l.step.title ?? "") === nameKey(step.title ?? "")).map((l) => nameKey(l.step.save_as ?? "")));
    const used = lines.filter((l) => l.step.do !== "if" && refsOf(l.step).some((r) => names.has(r.name)));
    if (!used.length || !used.every((l) => l.step.do === "directions")) return [line];
    for (const { step: way } of used) {
      const mode = way.type ?? "driving", to = way.to!, app = sameValue("app", Object.keys(WAY), way.app ?? "") ?? "apple_maps";
      for (const f of ["to", "type", "app"] as const) delete way[f];
      Object.assign(way, { do: "open_link", url: WAY[app]!(to, mode) });
    }
    const [lat, long] = ["latitude", "longitude"].map((detail) => ({ do: "replace", text: `{${place!.name}.${detail}}`, find: ",", with: ".", save_as: fresh(detail) }));
    step.value = `{${lat!.save_as}},{${long!.save_as}}`;
    return [{ step: lat!, n: line.n }, { step: long!, n: line.n }, line];
  });
}

const HERE = /^(?:(?:my|the|your)\s+)?(?:current|present)?\s*(?:location|place|position)$|^(?:here|right here|current|where (?:i am|you are)|aqu[ií]|hier|ici|qui)$/i;
/** The weather "at current location": the phone would look for a place of that name. */
export function notHere(lines: Line[]) {
  for (const { step } of lines) if ((step.do === "weather" || step.do === "forecast") && step.to && HERE.test(step.to.trim())) delete step.to;
}

// ---- Words with something missing ----
const GAP = /(?:^|\n)[ \t]*([\p{L}\p{N}][^\n:{}]{0,40}:\s*(?:\.{3}|…|_{2,}|\?{2,}|\[\s*\]|X{2,}|N\/A))[ \t]*(?=\n|$)/iu;
/** A sum between the braces of a text, and "In: ..." where a value belongs: the phone shows both as they stand. */
export function wording(lines: Line[], problems: Problems) {
  for (const line of lines) for (const f of ["text", "title", "question"] as const) {
    const t = line.step[f] ?? "";
    // The names become a mark, so what is left between braces is what no name explains. JSON has quotes and colons.
    const bare = refs(t).reduceRight((x, r) => (/\s[-−]\s/.test(t.slice(r.at, r.at + r.length)) ? x : `${x.slice(0, r.at)}\u0000${x.slice(r.at + r.length)}`), t);
    if (/\{[^{}"':]*(?:\u0000[^{}"':]*[-+*/×÷%(|]|[-+*/×÷(|][^{}"':]*[\u0000\p{L}\d])[^{}"':]*\}/u.test(bare)) problems.at(line, `${f} has a sum between its braces, and the phone shows that as it stands: work it out with a math step before it, like {"do":"math","value":"{bill} * 2","save_as":"total"}, and write only {total}`);
    const gap = GAP.exec(t)?.[1];
    if (gap) problems.at(line, `"${gap.replace(/\s+/g, " ")}" has no value behind it: work it out in a step before and write its {name} there, or leave it out`);
  }
}

// ---- If something is empty ----
const YES = /^(?:true|yes|1|none|null|nothing|nil|undefined|empty|""|'')$/i;
/** "If it is empty" with the words to show in the wrong field, or with the empty thing itself shown. */
export function emptyBranches(lines: Line[], problems: Problems) {
  lines.forEach((line, i) => {
    const { step } = line;
    if (step.do !== "if" || (step.is !== "empty" && step.is !== "has_value")) return;
    const words = step.than;
    delete step.than;
    if (words && !YES.test(words)) return problems.at(line, `"${words.slice(0, 60)}" does nothing in an if that only asks whether something is there. Show it inside: {"do":"show","text":"${words.slice(0, 60)}"}, then {"do":"else"} and the steps for the other case, then {"do":"end"}`);
    const name = onlyRef(step.value)?.name;
    let depth = 0, empty = step.is === "empty";
    for (const l of lines.slice(i + 1)) {
      if (l.step.do === "end" && depth-- === 0) return;
      if (["if", "menu", "repeat", "for_each"].includes(l.step.do)) depth++;
      else if (l.step.do === "else" && depth === 0) { empty = !empty; continue; }
      const used = empty ? refsOf(l.step).find((r) => r.name === name) : undefined;
      if (used) return problems.at(l, `{${used.name.replace(/ /g, "_")}${used.detail ? `.${used.detail}` : ""}} is empty there. Say what to show without it, and put the steps that use it ${step.is === "empty" ? 'after an {"do":"else"}' : "before the else"}`);
      if (nameKey(l.step.save_as ?? "") === name) return; // it has a new value from here on
    }
  });
}

/** "If there is nothing: say so. Read it." The steps after the end run in every case, so it has to stop there. */
export function stopIfNothing(lines: Line[]): Line[] {
  const out = [...lines];
  for (let i = out.length - 1; i >= 0; i--) {
    const { step, n } = out[i]!, name = step.do === "if" && step.is === "empty" ? onlyRef(step.value)?.name : undefined;
    if (!name) continue;
    const end = out.findIndex((l, j) => j > i && !SAYS_SO.has(l.step.do));
    if (end < i + 2 || out[end]!.step.do !== "end") continue; // it has an "else", or does more than say it
    let loop = 0;
    for (const l of out.slice(0, i)) if (OPENS.has(l.step.do)) loop++; else if (l.step.do === "end") loop--;
    if (!loop && out.slice(end + 1).some((l) => refsOf(l.step).some((r) => r.name === name))) out.splice(end, 0, { step: { do: "stop" }, n });
  }
  return out;
}

// ---- Steps that do not wait or give nothing back ----
const LOADS = new Set(["get_data", "page_text", "ai"]);
export const TELLS = new Set(["show", "alert", "notify", "speak"]);
const SAYS_SO = new Set([...TELLS, "vibrate", "play_sound"]);
const OPENS = new Set(["if", "menu", "repeat", "for_each"]);
/** A search in Safari is the end of a shortcut: its result comes back to nobody. */
export function searches(lines: Line[], changes: Set<string>, problems: Problems): Line[] {
  return lines.filter((line, i) => {
    if (line.step.do !== "search_web" || line.bad || ["end", "case", "else", undefined].includes(lines[i + 1]?.step.do)) return true;
    const later = lines.slice(i + 1).map((l) => l.step.do);
    if (later.some((k) => LOADS.has(k))) { changes.add("search_web only opens Safari and gives nothing back, so it is left out"); return false; }
    if (later.some((k) => TELLS.has(k))) problems.at(line, SEARCH_GIVES_NOTHING);
    return true;
  });
}

export const SWITCHES = new Set(["do_not_disturb", "dark_mode", "low_power", "airplane", "wifi", "bluetooth", "mobile_data", "orientation_lock", "silent_mode", "night_shift", "hotspot", "flashlight", "music"]);
const isOff = (s: Step) => /^(?:off|false|no|pause|stop)$/i.test(s.on ?? "");
/** The timer runs in the Clock app and the shortcut goes on at once, so what is turned off after it was never on. */
export function timers(lines: Line[], fresh: Fresh, changes: Set<string>, problems: Problems): Line[] {
  const at = lines.findIndex((l) => l.step.do === "timer");
  if (at < 0) return lines;
  const { amount, unit } = lines[at]!.step;
  let out = lines;
  const wait = `the shortcut does not wait for the timer, so this comes at once`;
  for (const l of lines.slice(at + 1)) {
    if (!SWITCHES.has(l.step.do) || !isOff(l.step)) continue;
    const on = lines.slice(0, lines.indexOf(l)).findLast((x) => x.step.do === l.step.do && !isOff(x.step));
    if (!on) continue;
    if (l.step.do === "do_not_disturb" && amount) {
      out = out.filter((x) => x !== l);
      if (on.step.until) continue;
      const end = fresh("end");
      on.step.until = `{${end}}`;
      on.step.on ??= "on";
      out.splice(out.indexOf(on), 0, { step: { do: "add_time", amount, unit: unit ?? "minutes", save_as: end }, n: on.n });
      changes.add("the steps after a timer do not wait for the timer, so Do Not Disturb is turned on until it is over instead of off right away");
    } else problems.at(l, `${wait}. For a minute or two put {"do":"wait","amount":"60"} (seconds) before it instead of the timer; for longer leave it out`);
  }
  return out;
}

// ---- Who and where the description speaks of ----
const PERSON = `(?:your|my)\\s+(?:\\p{Ll}+\\s+)?(?:${RELATIVE})\\b|(?:Mom|Mum|Dad|Grandma|Grandpa)\\b|\\p{Lu}\\p{Ll}[\\p{L}'’-]*(?:\\s+\\p{Lu}\\p{Ll}[\\p{L}'’-]*)?`;
const REACHES: Record<string, RegExp> = {
  message: new RegExp(`\\b(?:[Tt]ext|[Mm]essage|[Tt]ell|[Ll]et)s?\\s+(${PERSON})|\\b(?:[Tt]ext|[Mm]essage|[Ss]end)s?\\b[^.]*?\\sto\\s+(${PERSON})`, "u"),
  call: new RegExp(`\\b(?:[Cc]all|[Pp]hone|[Dd]ial|[Rr]ing|[Ff]ace[Tt]ime)s?\\s+(${PERSON})`, "u"),
  email: new RegExp(`\\b(?:[Ee]-?mail|[Mm]ail|[Tt]ell)s?\\s+(${PERSON})|\\b(?:[Ee]-?mail|[Mm]ail|[Ss]end)s?\\b[^.]*?\\sto\\s+(${PERSON})`, "u"),
};
/** "Texts your wife when …": the message is for her, also when the step does not say so. */
export function namedPerson(lines: Line[], description: string) {
  for (const { step } of lines) {
    const m = step.to === undefined ? REACHES[step.do]?.exec(description) : undefined;
    const who = m && (m[1] ?? m[2]);
    if (who) step.to = who;
  }
}

/** Nobody has two of them; a friend or a colleague may be another one each time. */
const ONE_PERSON = /^(?:(?:my|your) )?(wife|husband|partner|spouse|fianc[ée]e?|girlfriend|boyfriend|mom|mum|mother|dad|father|parents|son|daughter|brother|sister|grandma|grandmother|grandpa|grandfather|boss|manager|roommate|landlord|babysitter)(?: contact| s contact)?$/i;
const ANYBODY = /\b(?:pick|choose|select)\b|\b(?:friends?|colleagues?|team|kids|children|neighbou?rs?)$/i;
/** "Who is your boss? (name or email)" at every run, for one mail to that person: the phone asks for them once, while it is added. */
export function sameAddress(lines: Line[], changes: Set<string>): Line[] {
  return lines.filter(({ step }) => {
    const who = step.do === "ask" ? /\b(?:my|your)\s+([\p{L}-]+)/iu.exec(step.question ?? "")?.[1]?.toLowerCase() : undefined, name = nameKey(step.save_as ?? "");
    if (!who || !name || !ONE_PERSON.test(who)) return true;
    const used = lines.map((l) => l.step).filter((s) => refsOf(s).some((r) => r.name === name));
    if (!used.length || !used.every((s) => REACHES[s.do] && onlyRef(s.to)?.name === name && refsOf(s).filter((r) => r.name === name).length === 1)) return true;
    for (const s of used) s.to = who;
    changes.add(`${who} is picked once, while the shortcut is added, and not every time`);
    return false;
  });
}

const TRANSLATES = /^\W*(?:please )?translate (?:(?:this|the following|it|that|the text)(?: text)? )?(?:in)?to ([\p{L}]+(?: \([\p{L} ]+\))?)\s*[:,.]?\s*(\{[^{}]+\})\W*$/iu, TRANSLATES_IT = /^\W*(?:please )?translate (\{[^{}]+\}) (?:in)?to ([\p{L}]+)\W*$/iu;
/** Only new iPhones have Apple Intelligence; translating is a step every one has. */
export function appleTranslates(lines: Line[], speaks: (language: string) => boolean) {
  for (const { step } of lines) {
    if (step.do !== "ai" || !step.text) continue;
    const a = TRANSLATES.exec(step.text), b = a ? undefined : TRANSLATES_IT.exec(step.text), to = a?.[1] ?? b?.[2], text = a?.[2] ?? b?.[1];
    if (to && text && speaks(to)) Object.assign(step, { do: "translate", text, to });
  }
}

/** "Sends it to your mom", and it lets them pick her from the contacts each time: she is picked while the shortcut is added. */
export function samePerson(lines: Line[], description: string, changes: Set<string>): Line[] {
  return lines.filter(({ step }) => {
    const name = nameKey(step.save_as ?? "");
    if (step.do !== "pick_contact" || !name || (step.amount && !ONLY_ONE.test(step.amount))) return true;
    const used = lines.map((l) => l.step).filter((s) => refsOf(s).some((r) => r.name === name));
    const only = used.every((s) => { const to = onlyRef(s.to); return REACHES[s.do] && to?.name === name && !to.detail && refsOf(s).filter((r) => r.name === name).length === 1; });
    const m = used[0] && REACHES[used[0].do]?.exec(description), named = m && (m[1] ?? m[2]);
    const who = ONE_PERSON.exec(name)?.[1] ?? (named && !ANYBODY.test(description) && !ANYBODY.test(named) ? named : undefined);
    if (!used.length || !only || !who) return true;
    for (const s of used) s.to = who;
    changes.add(`${who} is picked once, while the shortcut is added, and not every time`);
    return false;
  });
}

const FOLLOWS_ONE = /\b(?:when(?:ever)?|after|once|as soon as|(?:every|each) time)\s+(?:you|i)\b[^.]*\bscreenshots?\b|\b(?:each|every|any|new|latest) screenshots?\b|\bscreenshots? (?:that )?(?:you|i) (?:take|took|make|just took)\b/i;
/** Started by every screenshot, and then it takes one itself: either it works on the one just taken, or it is started by hand. */
export function ownScreenshot(lines: Line[], start: Start, description: string, changes: Set<string>) {
  const own = lines.filter((l) => l.step.do === "screenshot");
  if (start.when !== "screenshot" || !own.length) return;
  if (FOLLOWS_ONE.test(description)) {
    for (const { step } of own) step.do = "last_photo";
    changes.add("the screenshot just taken is the last photo, so it does not take a second one");
  } else {
    start.when = "tap";
    changes.add("it takes the screenshot itself, so it starts with a tap and not with every screenshot");
  }
}

const PLACES: [string, RegExp][] = [["home", /^(?:home|house|apartment|flat)$/i], ["work", /^(?:work|workplace|office|job)$/i], ["the gym", /^(?:gym|fitness(?: studio)?)$/i], ["school", /^(?:school|class|campus|university|college)$/i], ["the store", /^(?:store|shop|supermarket|grocery(?: store)?|mall)$/i], ["the airport", /^airport$/i], ["the station", /^(?:station|train station)$/i], ["the church", /^church$/i], ["the synagogue", /^(?:synagogue|shul)$/i], ["the mosque", /^mosque$/i], ["the park", /^park$/i], ["the hospital", /^hospital$/i], ["the hotel", /^hotel$/i]];
const placeOf = (t: string | undefined) => PLACES.find(([, is]) => is.test((t ?? "").trim().replace(/^(?:at|to|in|the|your|my|a|an)\s+/gi, "")))?.[0];
const PLACE = "(?:(?:the|your|my)\\s+)?(\\p{L}+)";
const COMES: Partial<Record<Start["when"], RegExp>> = {
  arrive: new RegExp(`\\b(?:arriv(?:e|es|ing)(?:\\s+(?:at|in|to|back))?|gets?\\s+(?:back\\s+)?to|gets?(?=\\s+home)|reach(?:es)?|enters?|comes?\\s+to|comes?(?=\\s+home)|walks?\\s+into)\\s+${PLACE}`, "iu"),
  leave: new RegExp(`\\bleav(?:e|es|ing)\\s+${PLACE}`, "iu"),
};
/** "start: arrive home" under "when you arrive at the gym" would never run where it should. */
export function samePlace(start: Start, description: string, name: string): string | undefined {
  const own = placeOf(start.what);
  const says = own && [description, name].map((t) => placeOf(COMES[start.when]?.exec(t)?.[1])).find(Boolean);
  return says && says !== own ? `start says "${start.what}", but the ${COMES[start.when]!.test(description) ? "description" : "name"} says "${says}": write start like "${start.when} ${says.replace(/^the /, "")}"` : undefined;
}
