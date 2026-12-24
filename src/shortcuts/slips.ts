// What small free models get wrong in a plan that looks right (ADR-0384). Each of these passed every check once, a signed
// file went out, and on the phone it did something else than the person had asked for: "about {address} minutes" to his wife,
// Do Not Disturb that ended in the second it began, a day of the week minus today. What can only be meant one way is put
// right, and `changes` says so; the rest goes back with the way to do it.
import { detailKey, nameKey, onlyRef, refs, sortOfDetail, SPECIAL, type Ref } from "./build.ts";
import { SEARCH_GIVES_NOTHING, lengthOf, refsOf, renameRefs, stepFor, type Line, type Problems } from "./draft.ts";
import { isEnglish } from "./names.ts";
import type { Start } from "./starts.ts";
import { FIELDS, KINDS, type Field, type Sort, type Step } from "./steps.ts";

/** A name nothing has yet: "end", then "end 2". */
export type Fresh = (base: string) => string;
export const gives = (step: Step): boolean => !!KINDS[step.do]!.gives || step.do === "setup";
/** What a result is called when the plan gives it no name. */
export const RESULT: Record<string, string> = {
  ask: "answer", choose: "choice", dictate: "words", take_photo: "photo", pick_photo: "photo", last_photo: "photo", resize_photo: "picture", convert_photo: "picture", combine_photos: "picture", remove_background: "picture", screenshot: "screenshot",
  weather: "weather", location: "place", make_pdf: "pdf", qr_code: "code", scan_code: "code", translate: "translation", record: "recording", pick_file: "file", battery: "battery", photo_text: "words", pdf_text: "words", page_text: "page", get_data: "data", pick_contact: "person",
};

// ---- Names nobody gave ----
/** Results that can hold anything, so their name says nothing: an answer, a sum, a part of what was loaded. */
const OPEN = new Set(["ask", "choose", "dictate", "text", "list", "math", "round", "random", "count", "replace", "change_case", "split", "join", "pick_item", "find", "translate", "add_time", "page_text", "get_data", "ai", "photo_text", "pdf_text", "scan_code", "setup"]);
const PHOTO = /photo|picture|image|\bpics?\b|shot|selfie|collage|sticker|code|receipt|scan/;
const FILE = /file|pdf|doc|scan|report|receipt/;
/** What the others are called, beside their own words. */
const CALLED: Record<string, RegExp> = {
  time_between: /day|week|month|year|hour|minute|second|left|until|time|long|\bage\b|count|remain|since/, travel_time: /\beta\b|time|minute|drive|trip|commute|long|duration|arriv/,
  location: /place|address|city|town|here|where|spot|position|street|country/, battery: /level|charge|percent|power/,
  weather: /forecast|today|condition|temp|rain|outside/, forecast: /weather|day|tomorrow|week|rain/,
  events: /meeting|calendar|agenda|schedule|appointment|next|today|day|plan/, reminders: /to ?do|task|list|due|open/, pick_contact: /contact|name|\bwho\b|friend|recipient|someone|people/,
  record: /audio|voice|memo|note|sound|file/, make_pdf: FILE, pick_file: FILE, rename: FILE, resize_photo: PHOTO, convert_photo: PHOTO, combine_photos: PHOTO, remove_background: PHOTO, take_photo: PHOTO, pick_photo: PHOTO, last_photo: PHOTO, screenshot: PHOTO, qr_code: PHOTO,
};
const ANY_NAME = /^(?:results?|outputs?|values?|data|it|answers?|info|information|details?|response)$/;
const wordsOf = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
const said = (s: Step) => FIELDS.flatMap((f) => (f === "options" ? s.options ?? [] : f === "save_as" ? [] : [s[f] ?? ""])).join(" ").toLowerCase();
/** It is what the step is about: its own word, what such a result is called, or a word the step says itself. */
const isAbout = (s: Step, name: string) => ANY_NAME.test(name) || !!CALLED[s.do]?.test(name) || wordsOf(name).some((w) => wordsOf(s.do).includes(w) || said(s).includes(w));
const isOwn = (s: Step, name: string) => [s.do, RESULT[s.do]].some((x) => x && [x, `${x}s`, `${x} result`].includes(name.replace(/ /g, "_")));
/** The step that gives what a name says, when only the phone can know it: the weather, the way home. */
const stepNamed = (name: string): string | undefined => { const kind = stepFor(name)?.do; return kind && !OPEN.has(kind) && gives({ do: kind }) ? kind : undefined; };
const sortOf = (kind: string): Sort => { const g = KINDS[kind]!.gives ?? "text"; return typeof g === "string" ? g : g.each; };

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

// ---- What was shared ----
const isInput = (v: string | undefined) => onlyRef(v)?.name === "input";
/** Which kind of thing the steps can take from the Share button. */
const TAKES: [what: "photo" | "file" | "link", uses: (s: Step) => boolean][] = [
  ["photo", (s) => ["resize_photo", "convert_photo", "combine_photos", "remove_background", "save_photo", "photo_text"].includes(s.do) && isInput(s.value)],
  ["file", (s) => ["pdf_text", "save_file", "rename"].includes(s.do) && isInput(s.value)],
  ["link", (s) => isInput(s.url) || refs(s.url).some((r) => r.name === "input") || (s.do === "qr_code" && isInput(s.text))],
];
const uses = (lines: Line[], name: string) => lines.some((l) => refsOf(l.step).some((r) => r.name === name));
const NAMED: [RegExp, "photo" | "file" | "link" | "text"][] = [[/\b(?:photos?|pictures?|images?|screenshots?)\b/i, "photo"], [/\b(?:files?|pdfs?|documents?)\b/i, "file"], [/\b(?:links?|urls?|(?:web ?)?pages?|web ?sites?|articles?|videos?)\b/i, "link"], [/\b(?:text|words?|sentences?|paragraphs?)\b/i, "text"]];

/** A start from the Share button and the steps that use {input} belong together. */
export function shared(lines: Line[], start: Start, description: string, changes: Set<string>, problems: Problems): Line[] {
  let out = lines;
  if (!uses(out, "input") && start.when === "share") {
    // Asking for a photo that was shared a moment ago.
    const i = out.findIndex(({ step }) => (step.do === "pick_photo" && [undefined, "photo"].includes(start.what)) || (step.do === "pick_file" && [undefined, "file"].includes(start.what)));
    const picked = out[i]?.step;
    if (picked?.save_as) {
      const old = nameKey(picked.save_as);
      out = out.filter((_, j) => j !== i);
      for (const { step } of out) renameRefs(step, (r) => (r.name === old ? `input${r.detail ? `.${r.detail}` : ""}` : undefined));
      start.what = picked.do === "pick_file" ? "file" : "photo";
      changes.add(`what is shared is {input}, so the ${picked.do} step is left out`);
    } else if (uses(out, "clipboard")) {
      start.when = "tap";
      delete start.what;
      changes.add("it works on what was copied, not on something shared, so it starts with a tap");
      return out;
    } else return problems.add(`start says something is shared with it, but no step uses {input}: write {input} where what was shared belongs, or leave start out`), out;
  }
  if (!uses(out, "input")) return out;
  if (start.when === "tap") { start.when = "share"; changes.add("it uses {input}, so it starts from the Share button"); }
  else if (start.when !== "share") return problems.add(`{input} is what the Share button hands over, and this starts ${start.when === "time" ? "at a time" : "by itself"}: ask for it instead, or set start to "share link", "share text", "share photo" or "share file"`), out;
  start.what ??= TAKES.find(([, use]) => out.some((l) => use(l.step)))?.[0] ?? NAMED.find(([word]) => word.test(description))?.[1] ?? (out.some((l) => l.step.do === "make_pdf") ? "photo" : "text");
  return out;
}

// ---- Dates in a sum ----
const MINUS = /^\s*(\{[^{}]+\})\s*[-−–]\s*(\{[^{}]+\})\s*$/;
const UNIT_WORD = /\b(second|minute|hour|day|week|month|year)s?\b/i;
const source = (lines: Line[], i: number, name: string) => lines.slice(0, i).findLast((l) => nameKey(l.step.save_as ?? "") === name)?.step;
/** A date, or its day or time as words: nothing to calculate with. Its hour is a number. */
function isDate(lines: Line[], i: number, r: Ref): boolean {
  const from = source(lines, i, r.name);
  const sort = ["now", "today"].includes(r.name) || (from?.do === "ask" && /date|time/.test(from.type ?? "")) ? "date" : from && sortOf(from.do);
  return sort === "date" ? !r.detail || sortOfDetail("date", r.detail) !== "number" : !!sort && !!r.detail && sortOfDetail(sort, r.detail) === "date";
}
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
      const after = lines.slice(i + 1).flatMap((l) => [l.step.text, l.step.title]).map((t) => new RegExp(`\\{\\s*${name.replace(/[^\p{L}\p{N}]+/gu, "[\\s_-]+")}\\s*\\}\\s*([a-z]+)`, "iu").exec(t ?? "")?.[1]).find((w) => w && UNIT_WORD.test(w));
      const unit = `${(UNIT_WORD.exec(after ?? "") ?? UNIT_WORD.exec(name.replace(/_/g, " ")) ?? [, asked.concat(sides.map((r) => source(lines, i, r!.name))).some((a) => a?.type === "time") ? "minute" : "day"])[1]!.toLowerCase()}s`;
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
const named = (r: Ref) => `\\{\\s*${r.name.replace(/[^\p{L}\p{N}]+/gu, "[\\s_-]+")}\\s*\\}`;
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

// ---- Steps that do not wait or give nothing back ----
const LOADS = new Set(["get_data", "page_text", "ai"]);
const TELLS = new Set(["show", "alert", "notify", "speak"]);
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

const SWITCHES = new Set(["do_not_disturb", "dark_mode", "low_power", "airplane", "wifi", "bluetooth", "mobile_data", "flashlight", "music"]);
const OVER = /\btime(?:['’]s| is)\s+(?:up|over)\b|\btimer\s+(?:is\s+)?(?:done|over|up|finished|ended|complete)\b|\b(?:is|are)\s+(?:over|up|done|finished|complete)\b/i;
const isOff = (s: Step) => /^(?:off|false|no|pause|stop)$/i.test(s.on ?? "");
/** The timer runs in the Clock app and the shortcut goes on at once, so what stands after it comes too early. */
export function timers(lines: Line[], fresh: Fresh, changes: Set<string>, problems: Problems): Line[] {
  const at = lines.findIndex((l) => l.step.do === "timer");
  if (at < 0) return lines;
  const { amount, unit } = lines[at]!.step;
  let out = lines;
  const wait = `the shortcut does not wait for the timer, so this comes at once`;
  for (const l of lines.slice(at + 1)) {
    if (TELLS.has(l.step.do) && OVER.test(l.step.text ?? "")) { problems.at(l, `${wait}. The timer rings by itself when it is over: leave this step out`); continue; }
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
const RELATIVE = "wife|husband|partner|spouse|fianc[ée]e?|girlfriend|boyfriend|mom|mum|mother|dad|father|parents|son|daughter|kids?|children|brother|sister|grandma|grandmother|grandpa|grandfather|aunt|uncle|cousin|family|boss|manager|team|assistant|roommate|friends?|coach|doctor|babysitter|neighbou?r|landlord";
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
