// Turns checked steps into Apple's actions and wires their results together (ADR-0384). `{name}` in a step becomes a pointer
// to the action that made the value, the way the Shortcuts app does it; a real variable is used only where a pointer cannot
// reach (a name given twice, or made inside an If, a menu or a loop and used after it).
import { randomUUID } from "node:crypto";
import type { Plist } from "./plist.ts";
import { COMPARE, DECIMALS, type Compare, type Sort, type Step } from "./steps.ts";

type Keyed = { [key: string]: Plist };
export interface Action { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: Keyed }
/** Something the phone asks once, while the shortcut is being added. */
export interface Question { ActionIndex: number; Category: "Parameter"; ParameterKey: string; Text: string; DefaultValue?: string }
/** `show`: how a date reads in a text. `day`: the weather of a whole day, not of this minute. */
export interface Source { token: Keyed; sort: Sort; many?: boolean; show?: Keyed; day?: boolean; /** Words that are nothing but a number: "2" picked from a list. */ digits?: boolean; /** A time of day somebody gave, without its day. */ clock?: boolean }
type Named = { save_as?: string };

const A = "is.workflow.actions.";
/** `{bill}`, `{weather.temperature}` or `{data.results[0].name}`. */
const REF = /\{\s*([\p{L}][\p{L}\p{N}_ -]{0,40}?)\s*(?:(?:\.\s*|(?=\[))([\p{L}\p{N}_ .$'"[\]-]{1,80}?)\s*)?\}/gu;
const PLACEHOLDER = "\ufffc"; // Apple's mark for "a value goes here"

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // without I, O, l, 0 and 1

/** Names are compared without case and with spaces and underscores alike. */
export const nameKey = (name: string): string => name.trim().toLowerCase().replace(/[\s_-]+/g, " ");
export const label = (name: string): string => nameKey(name).replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()).replace(/\b(?:Pdf|Qr|Url|Eta|Id|Ai)\b/g, (w) => w.toUpperCase());

/**
 * Where something is in fetched data, as Apple writes it: "results.1.name" is the name of the FIRST result (seen in real
 * shortcuts: "choices.1.message.content"). Code counts from 0, so "[0]" and ".0." move up by one.
 */
export function dataPath(path: string): string {
  const from0 = /\[\s*\d+\s*\]|(?:^|\.)0(?=\.|$)/.test(path);
  const parts = path.trim().replace(/^\$(?=[.[]|$)/, "").replace(/\[\s*["']?([^\]"']+?)["']?\s*\]/g, ".$1").replace(/^\./, "").split(".");
  return parts.map((p) => (from0 && /^\d+$/.test(p) ? String(Number(p) + 1) : p)).join(".");
}

export interface Ref { name: string; detail?: string; at: number; length: number }
export function refs(text: string | undefined): Ref[] {
  return [...(text ?? "").matchAll(REF)].map((m) => ({ name: nameKey(m[1]!), ...(m[2] ? { detail: dataPath(m[2]) } : {}), at: m.index, length: m[0].length }));
}
/** The one value a text is, or undefined when it is words (with or without values in them). */
export function onlyRef(text: string | undefined): Ref | undefined {
  const t = (text ?? "").trim();
  const [first] = refs(t);
  return first && first.at === 0 && first.length === t.length ? first : undefined;
}

/** Values that exist without a step. */
export const SPECIAL = ["now", "today", "input", "clipboard", "item", "index"] as const;

// ---- Numbers as people write them ----
const THOUSANDS = /(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/g;
/** "1,200.50" and "12,5" as the phone wants them: "1200.50", "12.5". */
const plain = (n: string) => n.trim().replace(THOUSANDS, (t) => t.replace(/,/g, "")).replace(",", ".");
export const isNumber = (s: string | undefined): boolean => /^-?\d+(?:\.\d+)?$/.test(plain(s ?? ""));
/** "6:00 PM" and nothing else: a time of day, on whatever day. */
export const isClock = (s: string | undefined): boolean => /^\d{1,2}:\d{2} [AP]M$/.test((s ?? "").trim());
const MEASURE = /^\s*(-?\d+(?:[.,]\d+)?|\{[^{}]+\})\s*(?:°\s*|degrees\s*)?(C|F|celsius|fahrenheit|km\/h|kmh|kph|mph)\s*$/i;
/** "25°C" or "40 mph" as a number and Apple's unit. */
export function measure(text: string | undefined): { amount: string; unit: string } | undefined {
  const m = MEASURE.exec(text ?? "");
  if (!m) return undefined;
  const u = m[2]!.toLowerCase();
  return { amount: m[1]!, unit: u.startsWith("c") ? "°C" : u.startsWith("f") ? "°F" : u === "mph" ? "mph" : "km/h" };
}

// ---- What a value can be asked for ----
const shown = (date: string, time: string): Keyed => ({ Type: "WFDateFormatVariableAggrandizement", WFDateFormatStyle: date, WFTimeFormatStyle: time, WFISO8601IncludeTime: false });
const pattern = (p: string): Keyed => ({ Type: "WFDateFormatVariableAggrandizement", WFDateFormatStyle: "Custom", WFDateFormat: p, WFISO8601IncludeTime: false });
/** How a date reads: the day alone, the time alone, or both. */
export const AS = { day: shown("Long", "None"), time: shown("None", "Short"), both: shown("Medium", "Short"), date: shown("Medium", "None") };

interface Part { name: string; sort: Sort | "measure"; time?: Keyed; info?: string | number | Keyed; as?: "degrees" | "percent" | "minutes" }
const text = (name: string, info?: string | number | Keyed): Part => ({ name, sort: "text", ...(info === undefined ? {} : { info }) });
const date = (name: string, time: Keyed): Part => ({ name, sort: "date", time });
const degrees = (name: string): Part => ({ name, sort: "measure", as: "degrees" });
const percent = (name: string): Part => ({ name, sort: "number", as: "percent" });
/** A part of what one of Apple's newer actions gives, which calls it by its own name. */
const newer = (name: string): Part => text(name, { WFLinkEntityContentPropertyUserInfoPropertyIdentifier: name });
const PARTS: Partial<Record<Sort, Record<string, Part>>> = {
  weather: {
    temperature: degrees("Temperature"), feels_like: degrees("Feels Like"), high: degrees("High"), low: degrees("Low"), condition: text("Condition"), rain_chance: percent("Precipitation Chance"), rain: text("Precipitation Amount"),
    wind: { name: "Wind Speed", sort: "measure" }, humidity: percent("Humidity"), uv: { name: "UV Index", sort: "number" }, air_quality: text("Air Quality Category"),
    sunrise: date("Sunrise Time", AS.time), sunset: date("Sunset Time", AS.time), place: text("Location"), date: date("Date", pattern("EEEE")),
  },
  travel: { arrival: date("Arrival Time", AS.time), route: text("Route Name"), minutes: { name: "Minutes", sort: "number", as: "minutes" } },
  event: { title: text("Title"), start: date("Start Date", AS.time), end: date("End Date", AS.time), start_date: date("Start Date", AS.both), end_date: date("End Date", AS.both), place: text("Location"), calendar: text("Calendar"), notes: text("Notes") },
  reminder: { title: text("Title"), due: date("Due Date", AS.both), notes: text("Notes"), list: text("List") },
  place: { city: text("City", "city"), street: text("Street", "street"), state: text("State", "state"), zip: text("ZIP Code", "postalCode"), country: text("Country", "country"), name: text("Name", "WFItemName"), latitude: { name: "Latitude", sort: "number" }, longitude: { name: "Longitude", sort: "number" } },
  contact: { name: text("Name", "WFItemName"), first_name: text("First Name", 0), last_name: text("Last Name", 1), company: text("Company", 10), phone: text("Phone Numbers", 3) },
  photo: { width: { name: "Width", sort: "number" }, height: { name: "Height", sort: "number" }, date: date("Date Taken", AS.day), name: text("Name", "WFItemName"), type: text("File Extension") },
  article: { title: text("Title"), link: { name: "URL", sort: "link" }, summary: text("Body"), author: text("Author"), date: date("Published Date", AS.both) },
  song: { title: text("Title", "title"), artist: text("Artist", "artist"), album: text("Album", "albumTitle") },
  heard: { title: newer("title"), artist: newer("artist") },
  file: { name: text("Name", "WFItemName"), size: text("File Size"), type: text("File Extension"), created: date("Creation Date", AS.day), changed: date("Last Modified Date", AS.day) },
};
/** Parts of a date. Those with a pattern can be compared: they are written out in English on every phone. */
const DATE_PARTS: Record<string, { show: Keyed; pattern?: string; sort: Sort }> = {
  time: { show: AS.time, sort: "text" }, date: { show: AS.day, sort: "text" }, short_date: { show: shown("Short", "None"), sort: "text" }, weekday: { show: pattern("EEEE"), pattern: "EEEE", sort: "text" },
  hour: { show: pattern("H"), pattern: "H", sort: "number" }, minute: { show: pattern("m"), pattern: "m", sort: "number" }, day: { show: pattern("d"), pattern: "d", sort: "number" },
  hhmm: { show: pattern("HHmm"), pattern: "HHmm", sort: "number" }, month: { show: pattern("MMMM"), pattern: "MMMM", sort: "text" }, year: { show: pattern("yyyy"), pattern: "yyyy", sort: "number" },
  month_number: { show: pattern("M"), pattern: "M", sort: "number" }, iso_date: { show: pattern("yyyy-MM-dd"), pattern: "yyyy-MM-dd", sort: "text" },
};
const OTHER_WORDS: Record<string, string> = {
  temp: "temperature", chance_of_rain: "rain_chance", precipitation: "rain_chance", precipitation_chance: "rain_chance", conditions: "condition", description: "condition", summary: "title", location: "place", name: "title", start_time: "start", end_time: "end",
  due_date: "due", address: "street", town: "city", zip_code: "zip", uv_index: "uv", wind_speed: "wind", day_of_week: "weekday", day_name: "weekday",
};
const SONG_WORDS: Record<string, string> = { song: "title", track: "title", song_name: "title", track_name: "title", artist_name: "artist", singer: "artist", band: "artist", by: "artist", album_name: "album", album_title: "album" };
const EVENT_WORDS: Record<string, string> = { date: "start_date", day: "start_date", when: "start_date", time: "start", begin: "start", finish: "end", description: "notes", note: "notes", address: "place" };
const REMINDER_WORDS: Record<string, string> = { start: "due", date: "due", time: "due", due_time: "due", when: "due", deadline: "due", text: "title", body: "notes", description: "notes", note: "notes" };
/** "temperatureMax", "min_temp" and "precipitationProbability", as weather services on the web call them. */
const WEATHER_WORDS: [RegExp, string][] = [
  [/^(?:max(?:imum)?|high(?:est)?)(?:_temp(?:erature)?)?$|^temp(?:erature)?_(?:max(?:imum)?|high(?:est)?)$/, "high"], [/^(?:min(?:imum)?|low(?:est)?)(?:_temp(?:erature)?)?$|^temp(?:erature)?_(?:min(?:imum)?|low(?:est)?)$/, "low"],
  [/^(?:apparent|feels?(?:_like)?|perceived)(?:_temp(?:erature)?)?$/, "feels_like"], [/^(?:precip(?:itation)?|rain|pop)(?:_(?:probability|percent(?:age)?|chances?))?$/, "rain_chance"], [/^(?:weather_)?(?:summary|status|state|text|weather)$/, "condition"],
];
const NEWS_WORDS: Record<string, string> = { headline: "title", url: "link", guid: "link", description: "summary", body: "summary", content: "summary", text: "summary", creator: "author", source: "author", published: "date", pubdate: "date", pub_date: "date", published_at: "date", published_date: "date", time: "date" };
const OWN_WORDS: Partial<Record<Sort, Record<string, string>>> = { article: NEWS_WORDS, song: SONG_WORDS, heard: SONG_WORDS, event: EVENT_WORDS, reminder: REMINDER_WORDS };
/** The details a sort of value has, for the message that corrects a wrong one. */
export const detailsOf = (sort: Sort): string[] => Object.keys(sort === "date" ? DATE_PARTS : PARTS[sort] ?? {});
/** The detail as this list knows it; undefined when the value has no such detail. */
export function detailKey(sort: Sort, detail: string): string | undefined {
  const all = detailsOf(sort);
  const k = nameKey(detail.replace(/(\p{Ll})(?=\p{Lu})/gu, "$1_")).replace(/ /g, "_");
  return [k, sort === "weather" ? WEATHER_WORDS.find(([w]) => w.test(k))?.[1] : OWN_WORDS[sort]?.[k], OTHER_WORDS[k]].find((x) => x && all.includes(x)) ?? Object.entries(PARTS[sort] ?? {}).find(([, part]) => nameKey(part.name).replace(/ /g, "_") === k)?.[0];
}
/** What `{x.detail}` is. A key of fetched data can be anything. */
export function sortOfDetail(sort: Sort, detail: string): Sort | "measure" {
  const key = detailKey(sort, detail);
  return !key ? "any" : sort === "date" ? DATE_PARTS[key]!.sort : PARTS[sort]![key]!.sort;
}

/** An article in a sentence is its headline; whole, it is the page behind it. */
const HEADLINE: Keyed = { Type: "WFPropertyVariableAggrandizement", PropertyName: "Title" };
const attached = (token: Keyed): Keyed => ({ Value: token, WFSerializationType: "WFTextTokenAttachment" });
const tokenOf = (p: Keyed): Keyed => p.Value as Keyed;
const withMore = (token: Keyed, ...more: Keyed[]): Keyed => ({ ...token, Aggrandizements: [...((token.Aggrandizements as Keyed[] | undefined) ?? []), ...more] });
const AS_NUMBER: Keyed = { Type: "WFCoercionVariableAggrandizement", CoercionItemClass: "WFNumberContentItem" };
const AS_DATA: Keyed = { Type: "WFCoercionVariableAggrandizement", CoercionItemClass: "WFDictionaryContentItem" };

/** People somebody has one of, or a few. */
export const RELATIVE = "wife|husband|partner|spouse|fianc[ée]e?|girlfriend|boyfriend|mom|mum|mother|dad|father|parents|son|daughter|kids?|children|brother|sister|grandma|grandmother|grandpa|grandfather|aunt|uncle|cousin|family|boss|manager|team|assistant|roommate|friends?|coach|doctor|babysitter|neighbou?r|landlord";
const RELATION = new RegExp(`^(?!(?:mom|mum|dad|grandma|grandpa)$)(?:${RELATIVE})$`, "iu");
/** "husband", "Wife" and "my wife" as the reply says them: "your husband". Mom and the babysitter keep their names. */
export const yours = (who: string): string => (/^(?:me|myself)$/i.test(who) ? "yourself" : /^my\s/i.test(who) ? who.replace(/^my/i, "your") : RELATION.test(who) ? `your ${who.toLowerCase()}` : /^\p{Ll}/u.test(who) && !/^(?:the|an?|your|our|this|that)\s/.test(who) ? `your ${who}` : who);

export class Build {
  readonly actions: Action[] = [];
  readonly questions: Question[] = [];
  /** What the person does while adding it, in order, for the reply. */
  readonly asks: string[] = [];
  private readonly sources = new Map<string, Source>();
  private readonly blocks: { kind: string; group: string; id: string; sort: Sort; item?: string }[] = [];
  /** Values already brought into shape for a text (rounded, as a percentage): one map per block, so nothing made in a block is used after it. */
  private shaped: Map<string, Keyed>[] = [new Map()];
  /** Names that hold words in one place at least: a branch or a round before may have given them, not the last step that did. */
  private readonly wordy = new Set<string>();
  private readonly variables: ReadonlySet<string>;
  private readonly uuid: () => string;

  /** `variables`: names that need a real variable (see above). `input`: what the Share button hands over. */
  constructor(o: { variables?: ReadonlySet<string>; input?: Sort; uuid?: () => string } = {}) {
    this.variables = o.variables ?? new Set();
    this.uuid = o.uuid ?? (() => randomUUID().toUpperCase());
    this.sources.set("now", { token: { Type: "CurrentDate" }, sort: "date" });
    this.sources.set("today", { token: { Type: "CurrentDate" }, sort: "date", show: AS.day });
    this.sources.set("input", { token: { Type: "ExtensionInput" }, sort: o.input ?? "any" });
    this.sources.set("clipboard", { token: { Type: "Clipboard" }, sort: "any" });
  }

  get lastIndex(): number { return this.actions.length - 1; }

  add(id: string, params: Keyed): number { return this.actions.push({ WFWorkflowActionIdentifier: id, WFWorkflowActionParameters: params }) - 1; }

  /** An action whose result later steps may use; `s.save_as` names it. */
  out(s: Named, id: string, params: Keyed, name: string, sort: Sort, more: Pick<Source, "many" | "show" | "day" | "digits" | "clock"> = {}): Source {
    const uuid = this.uuid();
    const own = s.save_as ? label(s.save_as) : undefined;
    this.add(id, { ...params, UUID: uuid, ...(own ? { CustomOutputName: own } : {}) });
    const source: Source = { token: { OutputUUID: uuid, Type: "ActionOutput", OutputName: own ?? name }, sort, ...more };
    if (s.save_as) this.save(s.save_as, source);
    return source;
  }

  private save(name: string, source: Source) {
    const key = nameKey(name);
    this.forget(key);
    this.holds(key, source);
    if (this.variables.has(key)) {
      this.add(`${A}setvariable`, { WFInput: attached(source.token), WFVariableName: label(name) });
      this.sources.set(key, { ...source, token: { Type: "Variable", VariableName: label(name) } });
    } else this.sources.set(key, source);
  }

  /** `set` and `add_to`: a named variable gets a value, or a list variable one more. */
  remember(s: Step, more = false) {
    const before = this.sourceOf(s.value);
    const input = more && !onlyRef(s.value) ? attached(this.out({}, `${A}gettext`, { WFTextActionText: this.text(s.value) }, "Text", "text").token) : this.whole(s.value);
    this.forget(nameKey(s.save_as!));
    this.add(A + (more ? "appendvariable" : "setvariable"), { WFInput: input, WFVariableName: label(s.save_as!) });
    const source: Source = { ...(before ?? { sort: isNumber(s.value) ? "number" : "text" }), token: { Type: "Variable", VariableName: label(s.save_as!) }, ...(more ? { many: true } : {}) };
    this.sources.set(nameKey(s.save_as!), source);
    this.holds(nameKey(s.save_as!), source);
  }
  private holds(name: string, source: Source) { if (source.sort === "text" && !source.digits) this.wordy.add(name); }

  isRef(value: string | undefined): boolean { return !!onlyRef(value); }
  sourceOf(value: string | undefined): Source | undefined { const r = onlyRef(value); return r && !r.detail ? this.find(r.name) : undefined; }
  attach(token: Keyed): Keyed { return attached(token); }
  private sortOf(value: string | undefined): Sort | "measure" | undefined {
    const r = onlyRef(value);
    const source = r && this.find(r.name);
    return source && (r.detail ? sortOfDetail(source.sort, r.detail) : source.sort);
  }

  /** `{item}` is the innermost loop's; a loop that names its item can be reached from the loops inside it. */
  private find(name: string): Source | undefined {
    const loops = this.blocks.filter((b) => b.kind === "each" || b.kind === "loop");
    const own = loops.findLastIndex((b) => b.item === name || (name === "item" && b.kind === "each"));
    const number = (i: number) => (i ? ` ${i + 1}` : ""); // Apple counts every loop around it: Repeat Item, Repeat Item 2
    if (own >= 0) return { token: { Type: "Variable", VariableName: `Repeat Item${number(own)}` }, sort: loops[own]!.sort, day: true };
    if (name === "index" && loops.length) return { token: { Type: "Variable", VariableName: `Repeat Index${number(loops.length - 1)}` }, sort: "number" };
    return this.sources.get(name);
  }

  /** Why `{name.detail}` cannot be used here, or undefined when it can. */
  wrong(r: Ref): string | undefined {
    const source = this.find(r.name);
    const names = () => { const own = [...this.sources.keys()].filter((k) => !(SPECIAL as readonly string[]).includes(k)); return own.length ? `the names so far: ${own.map((k) => `{${k.replace(/ /g, "_")}}`).join(", ")}` : "no earlier step has a save_as"; };
    if (!source) return r.name === "item" || r.name === "index" ? `{${r.name}} exists only inside for_each` : `nothing before it is called {${r.name.replace(/ /g, "_")}} (${names()})`;
    if (!r.detail || source.sort === "any" || source.sort === "data" || detailKey(source.sort, r.detail)) return undefined;
    const has = detailsOf(source.sort);
    return `{${r.name.replace(/ /g, "_")}} has no "${r.detail}"${has.length ? `; it has ${has.join(", ")}` : ", it is one value"}`;
  }
  /** Lets the check go on after a step that could not be built: its name exists, whatever it holds. */
  pretend(name: string, sort: Sort) { this.sources.set(nameKey(name), { token: { Type: "Variable", VariableName: label(name) }, sort }); }

  /** The bare pointer for one `{name.detail}`. */
  private point(r: Ref): Keyed {
    const source = this.find(r.name);
    if (!source) throw new Error(`nothing is called ${r.name}`);
    if (!r.detail) return source.token;
    const key = detailKey(source.sort, r.detail);
    if (source.sort === "date" && key) return withMore(source.token, DATE_PARTS[key]!.show);
    const part = key ? PARTS[source.sort]![key]! : undefined;
    if (!part) return withMore(source.token, AS_DATA, { Type: "WFDictionaryValueVariableAggrandizement", DictionaryKey: r.detail });
    return withMore(source.token, { Type: "WFPropertyVariableAggrandizement", PropertyName: part.name, ...(part.info === undefined ? {} : { PropertyUserInfo: part.info }) });
  }

  /** The same for a sentence: a time without its date, a temperature without decimals, money with two. */
  private pointInText(r: Ref, before: string, after: string): { token: Keyed; sign?: string } {
    const source = this.find(r.name);
    if (!source) throw new Error(`nothing is called ${r.name}`);
    const key = r.detail ? detailKey(source.sort, r.detail) : undefined;
    const part = key && source.sort !== "date" ? PARTS[source.sort]![key]! : undefined;
    if (part?.time) return { token: withMore(this.point(r), part.time) };
    if (part?.as === "degrees") return { token: this.shape(r, () => this.round(attached(this.point(r)))), ...(/^\s*(?:°|º|degrees)/i.test(after) ? {} : { sign: "°" }) };
    if (part?.as === "minutes") return { token: tokenOf(this.inMinutes(r)) };
    if (part?.as === "percent") return { token: tokenOf(this.asPercent(r)), ...(/^\s*(?:%|percent)/i.test(after) ? {} : { sign: "%" }) };
    if (!r.detail && source.sort === "article") return { token: withMore(source.token, HEADLINE) };
    if (!r.detail && source.sort === "date" && !source.many) return { token: withMore(source.token, source.show ?? AS.both) };
    if (!r.detail && source.sort === "number" && (/[$€£¥₹₪₩₺]\s?$/.test(before) || /^\s?(?:[$€£¥₹₪₩₺]|(?:USD|EUR|GBP|ILS|JPY|CHF|CAD|AUD)\b)/.test(after))) {
      return { token: this.shape(r, () => attached(this.out({}, `${A}format.number`, { WFNumber: attached(source.token), WFNumberFormatDecimalPlaces: 2 }, "Formatted Number", "text").token)) };
    }
    return { token: this.point(r) };
  }
  private shape(r: Ref, make: () => Keyed): Keyed {
    const sort = this.find(r.name)?.sort;
    const key = `${r.name}.${(sort && r.detail && detailKey(sort, r.detail)) || (r.detail ?? "")}`; // "maxTemp" and "high" are one
    const made = this.shaped.at(-1)!.get(key) ?? make();
    this.shaped.at(-1)!.set(key, made);
    return tokenOf(made);
  }
  /** The name has a new value, so what was made of its old one is stale. */
  private forget(name: string) { for (const made of this.shaped) for (const k of made.keys()) if (k.startsWith(`${name}.`)) made.delete(k); }

  /** Words for people, with values in them. Plain words stay plain. */
  text(value: string | undefined): Plist { return refs(value).length ? this.compose(value!, true) : value ?? ""; }
  /** The same for settings that take a value: a date alone stays a date, a photo a photo. Always in the form that can hold one. */
  token(value: string | undefined): Keyed { return this.compose(value ?? "", false); }
  /** A web address. Words in it are encoded first, or a space or an "&" somebody types would cut it short. */
  address(value: string | undefined): Plist { return refs(value).length ? this.compose(value!, false, true) : value ?? ""; }
  private encoded(r: Ref, before: string): Keyed | undefined {
    const name = `{${r.name}${r.detail ? `.${r.detail}` : ""}}`;
    const sort = this.sortOf(name);
    // A link in the path ("web.archive.org/save/{link}") stays as it is; after a "?" it would end at its own "&".
    if (!before || !(sort === "text" || (["any", "data", "link"].includes(sort ?? "") && before.includes("?")))) return undefined;
    return this.shape({ ...r, detail: `${r.detail ?? ""} encoded` }, () => attached(this.out({}, `${A}urlencode`, { WFInput: this.token(name) }, "URL Encoded Text", "text").token));
  }
  private compose(value: string, forPeople: boolean, inAddress = false): Keyed {
    const whole = !!onlyRef(value);
    const input = whole ? value.trim() : value;
    let out = "";
    let from = 0;
    const at: Keyed = {};
    for (const r of refs(input)) {
      out += input.slice(from, r.at);
      from = r.at + r.length;
      const encoded = inAddress ? this.encoded(r, input.slice(0, r.at)) : undefined;
      const { token, sign }: { token: Keyed; sign?: string } = encoded ? { token: encoded } : whole && !forPeople && this.find(r.name)?.sort !== "article" ? { token: this.point(r) } : this.pointInText(r, input.slice(0, r.at), input.slice(from));
      at[`{${out.length}, 1}`] = token;
      out += PLACEHOLDER + (sign ?? "");
    }
    return { Value: { string: out + input.slice(from), attachmentsByRange: at }, WFSerializationType: "WFTextTokenString" };
  }

  /** One whole value as a pointer. Words are written into a Text action first, a number into a Number action. */
  whole(value: string | undefined): Keyed {
    const r = onlyRef(value);
    if (r) {
      const source = this.find(r.name);
      const key = source && r.detail ? detailKey(source.sort, r.detail) : undefined;
      const part = key && source!.sort === "date" ? DATE_PARTS[key] : undefined;
      if (part?.pattern) return this.written(`{${r.name}}`, part.pattern, part.sort);
      const as = key ? PARTS[source!.sort]?.[key]?.as : undefined;
      if (as === "percent") return this.asPercent(r);
      if (as === "minutes") return this.inMinutes(r);
      return attached(this.point(r));
    }
    if (isNumber(value)) return this.number(plain(value!));
    return attached(this.out({}, `${A}gettext`, { WFTextActionText: this.text(value) }, "Text", "text").token);
  }
  /** The same for words: of an article its headline. */
  inWords(value: string | undefined): Keyed { const from = this.sourceOf(value); return from?.sort === "article" ? attached(withMore(from.token, HEADLINE)) : this.whole(value); }
  private number(value: Plist): Keyed { return attached(this.out({}, `${A}number`, { WFNumberActionNumber: value }, "Number", "number").token); }
  private round(value: Keyed, to: number = 0, s: Named = {}): Keyed { return attached(this.out(s, `${A}round`, { WFInput: value, WFRoundTo: DECIMALS[to]!, WFRoundMode: "Normal" }, "Rounded Number", "number").token); }
  /** The hour or the weekday of a date, to compare or count with: in English on every phone. */
  private written(value: string, format: string, sort: Sort): Keyed {
    return attached(this.out({}, `${A}format.date`, { WFDate: this.token(value), WFDateFormatStyle: "Custom", WFDateFormat: format, WFLocale: "en_US" }, "Formatted Date", sort).token);
  }

  /** A number a setting takes: written out, or a pointer. `inner`: inside a quantity, where the pointer stands bare. `words`: settings that hold a number as text. */
  loose(value: string, inner = false, words = false): Plist {
    if (onlyRef(value)) { const p = this.whole(value); return inner ? tokenOf(p) : p; }
    const n = plain(value);
    return inner || words ? n : Number(n);
  }
  /** 0 to 1, from percent. */
  percent(value: string): Plist {
    return this.isRef(value) ? attached(this.calculate(this.whole(value), "÷", "100").token) : Number(plain(value.replace("%", ""))) / 100;
  }

  items(options: readonly string[]): Plist[] { return options.map((o) => (refs(o).length ? { WFItemType: 0, WFValue: this.token(o) } : o)); }
  list(options: readonly string[]): Keyed { return attached(this.out({}, `${A}list`, { WFItems: this.items(options) }, "List", "text", { many: true }).token); }

  private calculate(left: Keyed, sign: string, right: Plist): Source {
    return this.out({}, `${A}math`, { WFInput: left, ...(sign === "+" ? {} : { WFMathOperation: sign }), WFMathOperand: right }, "Calculation Result", "number");
  }

  /** A value to calculate with. Out of words ("15%" beside "Custom", what somebody copied) the number is taken first. */
  private counted(ref: string): Keyed {
    const r = onlyRef(ref)!;
    if (r.detail || !(this.wordy.has(r.name) || ["clipboard", "input"].includes(r.name))) return this.whole(ref);
    return attached(this.shape({ ...r, detail: "number in it" }, () => attached(this.out({}, `${A}detect.number`, { WFInput: this.whole(ref) }, "Numbers", "number").token)));
  }
  /** A sum in words becomes one Calculate action per sign: the phone reads each number itself, so "12,50" works too. */
  math(s: Step) {
    const work = (e: Sum): string | Keyed => {
      if (typeof e === "string") return e;
      if ("ref" in e) return this.counted(e.ref);
      let [left, right] = [work(e.left), work(e.right)];
      if (typeof left === "string" && typeof right === "string") return String(solve(Number(left), e.sign, Number(right)));
      if (typeof left === "string" && (e.sign === "+" || e.sign === "×")) [left, right] = [right, left];
      return attached(this.calculate(typeof left === "string" ? this.number(left) : left, e.sign, right).token);
    };
    const result = work(parseSum(s.value ?? ""));
    // A division or a percentage gives a long tail of digits: two decimals unless told otherwise.
    const decimals = s.amount ?? (/[÷/%]|\d[.,]\d/.test(s.value ?? "") ? "2" : undefined);
    if (decimals !== undefined) this.round(typeof result === "string" ? this.number(result) : result, Number(decimals), s);
    else this.name(s, typeof result === "string" ? this.number(result) : result, "number");
  }
  /** Gives a result the step's name; the action that made it shows the name too, when it was the last one. */
  private name(s: Named, result: Keyed, sort: Sort) {
    if (!s.save_as) return;
    const last = this.actions.at(-1)!.WFWorkflowActionParameters;
    const own = last.UUID === tokenOf(result).OutputUUID && last.WFControlFlowMode === undefined;
    if (own) last.CustomOutputName = label(s.save_as);
    this.save(s.save_as, { token: own ? { ...tokenOf(result), OutputName: label(s.save_as) } : tokenOf(result), sort });
  }

  /** One of two values: the last action of each side gives it. `code`: 0 less than, 1 at most, 2 more than, 3 at least. */
  private either(value: Keyed, code: number, than: string, yes: () => unknown, no: () => unknown): Keyed {
    const [group, end] = [this.uuid(), this.uuid()];
    this.add(`${A}conditional`, { WFInput: { Type: "Variable", Variable: value }, WFCondition: code, WFNumberValue: than, GroupingIdentifier: group, WFControlFlowMode: 0 });
    yes();
    this.add(`${A}conditional`, { GroupingIdentifier: group, WFControlFlowMode: 1 });
    no();
    this.add(`${A}conditional`, { GroupingIdentifier: group, WFControlFlowMode: 2, UUID: end });
    return attached({ OutputUUID: end, Type: "ActionOutput", OutputName: "If Result" });
  }
  /**
   * Rain chance and humidity as 0 to 100. iPhones give 0.4 in a day's forecast and 40 for this minute (both seen in real
   * shortcuts, by iOS version), so the shortcut settles it itself: a careless "if the rain chance is over 50" never fires.
   */
  private asPercent(r: Ref): Keyed {
    return attached(this.shape(r, () => {
      const value = attached(this.point(r));
      return this.round(this.either(value, this.find(r.name)?.day ? 1 : 0, "1", () => this.calculate(value, "×", "100"), () => this.number(value)));
    }));
  }

  /** A travel time as a number is its seconds (seen in real shortcuts, which divide it by 60). */
  private inMinutes(r: Ref): Keyed {
    return attached(this.shape(r, () => this.round(attached(this.calculate(this.number(attached(this.find(r.name)!.token)), "÷", "60").token))));
  }

  /**
   * Days from today are whole days: both sides without their time. A yearly day ("December 25") is the next one to come, and so
   * is a time of day: at 8 PM "until 6 PM" would be -2 hours, and so would the night from 11 PM to 7 AM.
   */
  between(s: Step) {
    const unit = s.unit ?? "days";
    const whole = !["hours", "minutes", "seconds", "total"].includes(unit);
    const side = (value: string): Keyed => {
      const r = whole ? onlyRef(value) : undefined;
      return r && this.sortOf(value) === "date" ? { Value: { string: PLACEHOLDER, attachmentsByRange: { "{0, 1}": withMore(this.point(r), AS.date) } }, WFSerializationType: "WFTextTokenString" } : this.token(value);
    };
    const sort = unit === "total" ? "text" : "number";
    const count = (until: Keyed, name: Named = {}, inUnit = unit) => attached(this.out(name, `${A}gettimebetweendates`, { WFInput: until, WFTimeUntilFromDate: side(s.value ?? "{now}"), WFTimeUntilUnit: inUnit === "total" ? "Total Time" : inUnit[0]!.toUpperCase() + inUnit.slice(1) }, "Time Between Dates", inUnit === "total" ? "text" : "number").token);
    const yearly = yearlyDay(s.until);
    const clock = (value: string | undefined) => isClock(value) || !!this.sourceOf(value)?.clock;
    const now = (value = "{now}") => { const r = onlyRef(value); return !!r && !r.detail && ["now", "today"].includes(r.name); };
    if (!whole && ((clock(s.until) && (clock(s.value) || now(s.value))) || (clock(s.value) && now(s.until)))) {
      const until = side(s.until!), minutes = count(until, {}, unit === "total" ? "minutes" : unit);
      const later = () => {
        const next = this.out({}, `${A}adjustdate`, { WFDate: until, WFDuration: { Value: { Unit: "days", Magnitude: "1" }, WFSerializationType: "WFQuantityFieldValue" }, WFAdjustOperation: "Add" }, "Adjusted Date", "date");
        return count({ Value: { string: PLACEHOLDER, attachmentsByRange: { "{0, 1}": next.token } }, WFSerializationType: "WFTextTokenString" });
      };
      const aDay = { hours: "24", minutes: "1440", seconds: "86400" }[unit];
      return this.name(s, this.either(minutes, 0, "0", () => (aDay ? this.calculate(minutes, "+", aDay) : later()), () => (aDay ? this.number(minutes) : count(until))), sort);
    }
    if (!yearly || s.value) return void count(side(s.until!), s);
    const year = this.written("{now}", "yyyy", "number");
    const on = (y: Keyed): Keyed => ({ Value: { string: `${yearly}, ${PLACEHOLDER}`, attachmentsByRange: { [`{${yearly.length + 2}, 1}`]: tokenOf(y) } }, WFSerializationType: "WFTextTokenString" });
    const thisYear = count(on(year), {}, unit === "total" ? "days" : unit);
    const next = this.either(thisYear, 0, "0", () => count(on(attached(this.calculate(year, "+", "1").token))), () => (unit === "total" ? count(on(year)) : this.number(thisYear)));
    this.name(s, next, sort);
  }

  open(kind: "menu" | "loop" | "each" | "if", id: string, params: Keyed, sort: Sort = "any", item?: string) {
    const group = this.uuid();
    // A loop starts from nothing: in its second round a value from before it may be out of date.
    this.shaped.push(new Map(kind === "each" || kind === "loop" ? [] : this.shaped.at(-1)));
    this.add(id, { ...params, GroupingIdentifier: group, WFControlFlowMode: 0 });
    this.blocks.push({ kind, group, id, sort: sort === "list" ? "text" : sort, ...(item ? { item: nameKey(item) } : {}) });
  }
  middle(id: string, params: Keyed) { this.shaped.splice(-1, 1, new Map(this.shaped.at(-2))); this.add(id, { ...params, GroupingIdentifier: this.blocks.at(-1)!.group, WFControlFlowMode: 1 }); }
  close() { this.shaped.pop(); const b = this.blocks.pop()!; this.add(b.id, { GroupingIdentifier: b.group, WFControlFlowMode: 2, UUID: this.uuid() }); }
  /** Ends an If whose branches each gave a value, under one name for both; or a loop, with what each round gave. */
  closeAs(s: Named, sort: Sort, more: Pick<Source, "digits" | "many"> = {}): Source { this.shaped.pop(); const b = this.blocks.pop()!; return this.out(s, b.id, { GroupingIdentifier: b.group, WFControlFlowMode: 2 }, b.kind === "if" ? "If Result" : "Repeat Results", sort, more); }

  /** Letters and digits nobody mistakes for others, one by one; then a digit and a sign, because many sites ask for both. */
  password(s: Step) {
    const size = s.amount ?? "16";
    const from = attached(this.out({}, `${A}gettext`, { WFTextActionText: LETTERS }, "Text", "text").token);
    const all = attached(this.out({}, `${A}text.split`, { text: from, WFTextSeparator: "Every Character" }, "Split Text", "text", { many: true }).token);
    this.open("loop", `${A}repeat.count`, { WFRepeatCount: this.isRef(size) ? attached(this.calculate(this.whole(size), "-", "2").token) : Number(size) - 2 });
    this.out({}, `${A}getitemfromlist`, { WFInput: all, WFItemSpecifier: "Random Item" }, "Item from List", "text");
    const each = this.closeAs({}, "text", { many: true });
    const parts = [
      this.out({}, `${A}text.combine`, { text: attached(each.token), WFTextSeparator: "Custom" }, "Combined Text", "text"),
      this.out({}, `${A}number.random`, { WFRandomNumberMinimum: "2", WFRandomNumberMaximum: "9" }, "Random Number", "number"),
      this.out({}, `${A}getitemfromlist`, { WFInput: this.list([..."!#%*+-=?@"]), WFItemSpecifier: "Random Item" }, "Item from List", "text"),
    ];
    this.out(s, `${A}gettext`, { WFTextActionText: { Value: { string: PLACEHOLDER.repeat(3), attachmentsByRange: Object.fromEntries(parts.map((p, i) => [`{${i}, 1}`, p.token])) }, WFSerializationType: "WFTextTokenString" } }, "Text", "text");
  }

  /** If. Numbers are compared as numbers, a temperature or a speed with its unit, everything else as text. */
  when(s: Step) {
    const c = COMPARE[(s.is ?? "is") as Compare];
    const sort = this.sortOf(s.value);
    const input = this.whole(s.value);
    const params = (variable: Keyed, compared: Keyed) => this.open("if", `${A}conditional`, { WFInput: { Type: "Variable", Variable: variable }, WFCondition: c.code, ...compared });
    if ("alone" in c) return params(input, {});
    const than = (s.than ?? "").trim();
    const size = sort === "measure" ? measure(than) : undefined;
    if (size) return params(input, { WFMeasurement: { Value: { Unit: size.unit, Magnitude: this.loose(size.amount, true) }, WFSerializationType: "WFQuantityFieldValue" } });
    const number = plain(than.replace(/\s*%$/, ""));
    if (!("text" in c) && ("number" in c || sort === "number" || (sort !== "text" && (isNumber(number) || this.sortOf(than) === "number")))) {
      const right = this.isRef(than) ? this.whole(than) : number;
      return params(attached(withMore(tokenOf(input), AS_NUMBER)), { WFNumberValue: right });
    }
    // A weekday or a month to compare with is written in English too, not in the phone's language.
    const r = onlyRef(than);
    const other = r?.detail && this.find(r.name)?.sort === "date" ? { Value: { string: PLACEHOLDER, attachmentsByRange: { "{0, 1}": tokenOf(this.whole(than)) } }, WFSerializationType: "WFTextTokenString" } : this.text(than);
    params(input, { WFConditionalActionString: other });
  }

  /** A question the phone asks while the shortcut is added, for something that must not be written into the file. */
  askOnce(index: number, key: string, question: string, todo: string, first?: string) {
    this.questions.push({ ActionIndex: index, Category: "Parameter", ParameterKey: key, Text: question, ...(first ? { DefaultValue: first } : {}) });
    this.asks.push(todo);
  }
  /** Who a message or call goes to. The person's name stays out of the file; the reply says whom to pick. */
  askWho(index: number, key: string, who: string, what: string) { this.askOnce(index, key, `Who is ${what} for?`, `pick ${yours(who)} for ${what}`); }
}

// ---- Yearly days ----
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const HOLIDAYS: Record<string, string> = { christmas: "December 25", "christmas day": "December 25", "christmas eve": "December 24", halloween: "October 31", "new year": "January 1", "new years": "January 1", "new years day": "January 1", "new years eve": "December 31", "valentines day": "February 14" };
/** "December 25" for "Christmas", "25 December" or "Dec 25th"; undefined for a date with a year and for anything else. */
export function yearlyDay(value: string | undefined): string | undefined {
  const t = (value ?? "").trim().toLowerCase().replace(/[’']/g, "").replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  if (HOLIDAYS[t]) return HOLIDAYS[t];
  const m = /^(?:([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9}))$/.exec(t);
  const month = m && MONTHS.find((x) => x.toLowerCase().startsWith((m[1] ?? m[4])!));
  const n = Number(m?.[2] ?? m?.[3]);
  return month && n >= 1 && n <= 31 ? `${month} ${n}` : undefined;
}

// ---- Sums ----
export type Sum = string | { ref: string } | { sign: "+" | "-" | "×" | "÷"; left: Sum; right: Sum };
const solve = (a: number, sign: string, b: number) => Number((sign === "+" ? a + b : sign === "-" ? a - b : sign === "×" ? a * b : a / b).toPrecision(12));

const SPOKEN: [RegExp, string][] = [[/\bplus\b/gi, "+"], [/\bminus\b/gi, "-"], [/\b(?:times|multiplied by|of)\b/gi, "*"], [/\bdivided by\b/gi, "/"], [/\bpercent\b/gi, "%"]];
/** Reads "({bill} + 10%) / {people}" and "15% of {bill}". "%" after a value means hundredths of it; throws in words. */
export function parseSum(value: string): Sum {
  const signs = value.split(/(\{[^{}]*\})/).map((t) => (t.startsWith("{") ? t : SPOKEN.reduce((x, [word, sign]) => x.replace(word, sign), t))).join("");
  const parts = signs.replace(THOUSANDS, (t) => t.replace(/,/g, "")).match(/\{[^{}]*\}|\d+(?:[.,]\d+)?|[-+*/×÷x()%]|[^\s]/g) ?? [];
  let at = 0;
  const fail = () => new Error(`"${value}" is not a sum I can read: use {names}, numbers, + - * / and brackets`);
  const single = (): Sum => {
    const p = parts[at++];
    if (p === undefined) throw fail();
    let v: Sum;
    if (p === "(") { v = sum(); if (parts[at++] !== ")") throw fail(); }
    else if (p === "-") { const next = single(); v = typeof next === "string" ? String(-Number(next)) : { sign: "×", left: next, right: "-1" }; }
    else if (p.startsWith("{")) v = { ref: p };
    else if (/^\d/.test(p)) v = p.replace(",", ".");
    else throw fail();
    while (parts[at] === "%") { at++; v = typeof v === "string" ? String(solve(Number(v), "÷", 100)) : { sign: "÷", left: v, right: "100" }; }
    return v;
  };
  const level = (next: () => Sum, signs: Record<string, "+" | "-" | "×" | "÷">) => (): Sum => {
    let left = next();
    for (let sign = signs[parts[at] ?? ""]; sign; sign = signs[parts[at] ?? ""]) { at++; left = { sign, left, right: next() }; }
    return left;
  };
  const product = level(single, { "*": "×", "×": "×", x: "×", "/": "÷", "÷": "÷" });
  const sum = level(product, { "+": "+", "-": "-" });
  const all = sum();
  if (at !== parts.length) throw fail();
  return all;
}
