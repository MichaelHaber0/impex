// What the description of a shortcut says and its steps do not do (ADR-0384). A small model writes a good sentence and then a
// plan that is almost it: a "random" restaurant that is always the first of the list, "session done" shown as the timer
// starts, a total "for today" that never begins again at 0. The sentence is what the person reads and asked for, so it
// decides: what can only be meant one way is put right, the rest goes back with the steps to write.
import { appId, isAppName } from "./apps.ts";
import { SPECIAL, detailKey, nameKey, onlyRef, refs, type Ref } from "./build.ts";
import { refsOf, renameRefs, sameValue, stepFor, type Line, type Problems } from "./draft.ts";
import { isEnglish } from "./names.ts";
import { RESULT, SWITCHES, TELLS, YOU_SHARE, sortOf, source, uses, type Fresh } from "./slips.ts";
import { onlyIn, partOfDay, type Start } from "./starts.ts";
import { COMPARE, KINDS, type Step } from "./steps.ts";

const braces = (name: string, detail?: string) => `{${name.replace(/ /g, "_")}${detail ? `.${detail}` : ""}}`;
const capital = (word: string) => `${word[0]!.toUpperCase()}${word.slice(1)}`;

// ---- Whom it speaks to ----
const TO_YOU: Record<string, string> = { "i am": "you are", "i was": "you were", "am i": "are you", i: "you", "i'm": "you're", "i've": "you've", "i'll": "you'll", "i'd": "you'd", me: "you", my: "your", mine: "yours", myself: "yourself" };
/** "Texts my wife when I leave": the model copied the wish. What stands in quotes is what is sent and stays. */
export function toPerson(description: string): string {
  if (!isEnglish(description) && !/\b(?:I|my)\b/.test(description)) return description;
  return description.split(/(["“][^"”]*["”]|(?<!\p{L})['‘].+?['’](?!\p{L}))/u).map((part, i) => (i % 2 ? part : part.replace(/\b(?:I am|I was|am I|I['’](?:m|ve|ll|d)|I(?!\.e)|me|my|mine|myself)\b/gi, (w) => {
    const to = TO_YOU[w.toLowerCase().replace("’", "'")]!;
    return /^M/.test(w) || (/^I/.test(w) && !part.slice(0, part.indexOf(w)).trim() && i === 0) ? capital(to) : to;
  }))).join("");
}

// ---- Names that are taken ----
/** {"do":"dictate","save_as":"item"}: the name means something else, so the result gets another one, and so does all that uses it. */
export function freeNames(lines: Line[], fresh: Fresh) {
  lines.forEach(({ step }, i) => {
    const taken = nameKey(step.save_as ?? "");
    if (!(SPECIAL as readonly string[]).includes(taken)) return;
    if (step.do === "for_each" && taken === "item") { delete step.save_as; return; }
    const own = (step.save_as = fresh(RESULT[step.do] ?? "result")).replace(/ /g, "_");
    // {today.weekday} is still the day when the weather was called "today".
    const isTheDay = (r: Ref) => (taken === "now" || taken === "today") && !!r.detail && !!detailKey("date", r.detail) && !detailKey(sortOf(step.do), r.detail);
    const blocks: string[] = [];
    for (const { step: later } of lines.slice(i + 1)) {
      if (later.do === "end") blocks.pop();
      const ofLoop = (taken === "item" && blocks.includes("for_each")) || (taken === "index" && blocks.some((b) => b === "for_each" || b === "repeat"));
      if (!ofLoop) renameRefs(later, (r) => (r.name === taken && !isTheDay(r) ? `${own}${r.detail ? `.${r.detail}` : ""}` : undefined));
      if (["if", "menu", "repeat", "for_each"].includes(later.do)) blocks.push(later.do);
      if (nameKey(later.save_as ?? "") === taken) return;
    }
  });
}

// ---- A start with a bar in it ----
/** "arrive|leave work" and "share text|link", copied from a guide: the description or the steps say which. */
export function oneStart(start: unknown, description: string): unknown {
  if (typeof start !== "string" || !start.includes("|")) return start;
  if (/^\s*arrive\s*\|\s*leave\b/i.test(start)) return start.replace(/^\s*arrive\s*\|\s*leave/i, /\bleav|\bget(?:s|ting)? out\b|\bdisconnect/i.test(description) ? "leave" : "arrive");
  return /^\s*share\b/i.test(start) ? "share" : start.split("|")[0];
}

// ---- Typed or said, not shared ----
const YOU_TYPE = /\b(?:you|i|we) (?:\w+ )?(?:type|enter|write)\b|\btyped\b/i;
const YOU_SAY = /\b(?:you|i|we) (?:\w+ )?(?:say|speak|dictate)\b|\bspoken\b/i;
const ASKS: Record<string, string> = { search_web: "What do you want to search for?", open_link: "What do you want to search for?", search_maps: "What are you looking for?", translate: "What should I translate?", note: "What do you want to note?", log: "What do you want to note?", reminder: "What should I remind you of?", message: "What do you want to write?", email: "What do you want to write?", directions: "Where do you want to go?", qr_code: "What should be in the code?" };
/** "Searches YouTube for what you type", started from the Share button: nobody shares anything there. */
export function typed(lines: Line[], start: Start, description: string, fresh: Fresh, changes: Set<string>): Line[] {
  if (!uses(lines, "input") || !["share", "tap"].includes(start.when) || YOU_SHARE.test(description)) return lines;
  const how = YOU_SAY.test(description) ? "dictate" : YOU_TYPE.test(description) ? "ask" : undefined;
  if (!how) return lines;
  const user = lines.find((l) => refsOf(l.step).some((r) => r.name === "input"))!;
  const name = fresh(RESULT[how]!);
  for (const { step } of lines) renameRefs(step, (r) => (r.name === "input" ? name : undefined));
  start.when = "tap";
  delete start.what;
  changes.add(`what the person ${how === "ask" ? "types" : "says"} is asked for, so it starts with a tap`);
  return [{ step: { do: how, ...(how === "ask" ? { question: ASKS[user.step.do] ?? "What is your text?" } : {}), save_as: name }, n: user.n }, ...lines];
}

// ---- The search of a site ----
/** Each opens the app when it is on the phone. Every address answered on 2026-12-24, eBay with its page for machines. */
const SITES: [name: string, search: string][] = [
  ["youtube", "https://www.youtube.com/results?search_query="], ["amazon", "https://www.amazon.com/s?k="], ["reddit", "https://www.reddit.com/search/?q="], ["wikipedia", "https://en.wikipedia.org/w/index.php?search="],
  ["spotify", "https://open.spotify.com/search/"], ["ebay", "https://www.ebay.com/sch/i.html?_nkw="], ["pinterest", "https://www.pinterest.com/search/pins/?q="], ["tiktok", "https://www.tiktok.com/search?q="], ["twitter", "https://x.com/search?q="],
];
/** "youtube {input}" searched the web for the word YouTube too. */
export function siteSearch(lines: Line[], description: string) {
  const about = SITES.filter(([name]) => new RegExp(`\\b${name}\\b`, "i").test(description));
  for (const { step } of lines) {
    if (step.do !== "search_web" || !step.text) continue;
    for (const [name, search] of SITES) {
      const site = `(?:site:\\s*)?(?:www\\.)?${name}(?:\\.(?:com|org))?`;
      const rest = step.text.replace(new RegExp(`^\\s*${site}\\b\\s*:?\\s*(?:search\\s+)?(?:for\\s+)?|\\s+(?:(?:on|in|at|from)\\s+)?${site}\\s*$`, "i"), "").trim();
      const named = rest !== step.text.trim();
      if (!rest || !(named ? onlyRef(rest) || about.some(([n]) => n === name) : about.length === 1 && about[0]![0] === name)) continue;
      let from = 0, words = "";
      for (const r of refs(rest)) { words += encodeURIComponent(rest.slice(from, r.at)) + rest.slice(r.at, r.at + r.length); from = r.at + r.length; }
      delete step.text;
      Object.assign(step, { do: "open_link", url: `${search}${words}${encodeURIComponent(rest.slice(from))}` });
      break;
    }
  }
}

// ---- Which list ----
const TO_LIST = /\b(?:to|on|onto|in|into)\s+(?:your|the)\s+([\p{L}-]+(?:\s\p{Lu}[\p{L}-]+)?)\s+list\b/u;
const LISTS: Record<string, string | undefined> = { grocery: "Groceries", groceries: "Groceries", todo: undefined, "to-do": undefined, reminder: undefined, reminders: undefined, task: undefined, tasks: undefined, running: undefined, new: undefined, same: undefined };
/** "Adds it to your shopping list", and the reminder lands among all others. What the list is called only the person knows. */
export function whichList(lines: Line[], description: string, fresh: Fresh): Line[] {
  const said = TO_LIST.exec(description)?.[1], key = said?.toLowerCase();
  const list = key && (Object.hasOwn(LISTS, key) ? LISTS[key] : capital(said!));
  const open = list ? lines.filter((l) => l.step.do === "reminder" && !l.step.to) : [];
  if (!list || !open.length) return lines;
  const name = fresh("list");
  for (const { step } of open) { step.to = `{${name}}`; step.title = step.title?.replace(new RegExp(`^(?:${key}|${list}|shopping|grocer(?:y|ies))(?: list)?\\s*[:–-]\\s*`, "i"), ""); }
  return [{ step: { do: "setup", question: `What is your ${key} list in Reminders called?`, value: list, save_as: name }, n: open[0]!.n }, ...lines];
}

// ---- After a timer ----
const OVER = /\btime(?:['’]s| is)\s+(?:up|over)\b|\b(?:timer|session|focus|block|pomodoro|round|workout|countdown)\s+(?:is\s+|has\s+)?(?:done|over|up|finished|ended|completed?)\b|\b(?:is|are)\s+(?:over|up|done|ready|finished|complete)\b/i;
const BEGINS = /\bstart(?:s|ed|ing)?\b|\bin\s+(?:\d+|\{[^{}]+\})\s*(?:min|hour|sec)|\bfor\s+(?:\d+|\{[^{}]+\})\s*(?:min|hour|sec)|\buntil\b/i;
const AFTERWARDS = /\b(?:then|afterwards?|when (?:it|the timer|the time|time|the session)\b.{0,20}?\b(?:over|up|done|ends?|finish(?:es|ed)|rings)|after (?:that|it|the timer))\b,?\s*([^.]*)/i;
const DULL = new Set(["your", "the", "timer", "time", "session", "minutes", "minute", "hour", "hours", "seconds", "have", "has", "are", "and", "with", "you", "that", "this", "tells", "shows", "pings", "reminds", "says", "for"]);
const wordsIn = (t: string) => t.toLowerCase().replace(/\{[^{}]*\}/g, " ").split(/[^\p{L}]+/u).filter((w) => w.length > 2 && !DULL.has(w));
/** The Clock app runs the timer and the shortcut goes on at once: what is said for the end comes at the end. */
export function afterTimer(lines: Line[], description: string, fresh: Fresh, changes: Set<string>, problems: Problems): Line[] {
  const at = lines.findIndex((l) => l.step.do === "timer");
  if (at < 0) return lines;
  const afterwards = new Set(wordsIn(AFTERWARDS.exec(description)?.[1] ?? ""));
  let timer = lines[at]!.step, ended = false;
  const later = lines.slice(at + 1).flatMap((line): Line[] => {
    const { step, n } = line;
    if (step.do === "case") return [line]; // another choice, with a timer of its own or none
    if (step.do === "timer") {
      const sum = timer.unit === step.unit && Number(timer.amount) + Number(step.amount);
      if (afterwards.size || /\bbreaks?\b|\bfollowed by\b/i.test(description)) problems.at(line, `both timers start in the same moment. For what comes after the first use {"do":"add_time","amount":"${sum || 30}","unit":"${timer.unit ?? "minutes"}","save_as":"later"} and {"do":"reminder","at":"{later}","title":"Back to work"} instead`);
      timer = step;
      return [line];
    }
    if (ended && ["vibrate", "play_sound"].includes(step.do)) return [];
    if (!TELLS.has(step.do)) return [line];
    const text = [step.title, step.text].filter(Boolean).join(": "), over = OVER.test(text);
    if (BEGINS.test(text) || !(over || wordsIn(text).some((w) => afterwards.has(w)))) return [line];
    ended = true;
    if (over && wordsIn(text.replace(OVER, " ")).length < 2) { changes.add("the timer rings by itself when it is over, and the shortcut does not wait for the timer, so the words for that are left out"); return []; }
    changes.add("the shortcut does not wait for the timer, so what is said at its end is a reminder at that moment");
    const end = fresh("end");
    return [{ step: { do: "add_time", amount: timer.amount!, unit: timer.unit ?? "minutes", save_as: end }, n }, { step: { do: "reminder", title: text, at: `{${end}}` }, n }];
  });
  return [...lines.slice(0, at + 1), ...later];
}

// ---- A total for one day ----
const FOR_A_DAY = /\btoday\b|\bdaily (?:total|count|amount|sum|goal)\b|\b(?:per|a) day\b|\bday['’]s\b/i, EACH_DAY = /\bdaily\b|\b(?:each|every) day\b/i;
const FOR_EVER = /\bstreaks?\b|\bin a row\b|\bconsecutive\b|\ball[- ]time\b|\bever\b/i;
/** "Shows the total for today", and it went on from yesterday's: kept under the day, it begins at its first value again. */
export function forToday(lines: Line[], about: string, auto: boolean, changes: Set<string>) {
  if (lines.some(({ step }) => step.do === "if" && refsOf(step).some((r) => ["today", "now"].includes(r.name)))) return;
  lines.forEach(({ step: load }, i) => {
    const title = load.title ?? "", own = nameKey(load.save_as ?? "");
    if (load.do !== "load_value" || !own || refs(title).length || !/^\s*\d/.test(load.value ?? "")) return;
    const all = `${about}\n${title}`;
    if (!(FOR_A_DAY.test(all) || (!auto && EACH_DAY.test(all))) || FOR_EVER.test(all)) return;
    const same = lines.filter((l) => ["load_value", "save_value"].includes(l.step.do) && nameKey(l.step.title ?? "") === nameKey(title));
    const counts = same.some((l) => { const from = l.step.do === "save_value" ? onlyRef(l.step.value) : undefined; return from && refs(source(lines, lines.indexOf(l), from.name)?.value).some((r) => r.name === own); });
    if (!counts || i !== lines.findIndex((l) => l === same[0])) return;
    for (const { step } of same) step.title = `${title} {today.iso_date}`;
    changes.add(`"${title}" is kept under the day, so it starts at ${load.value} again tomorrow`);
  });
}

// ---- Degrees ----
const HEAT = new Set(["temperature", "feels_like", "high", "low"]), OF_NOW = new Set(["temperature", "feels_like"]);
/** The weather or forecast step behind a value; {item} is an entry of what its loop goes through. */
function weatherOf(lines: Line[], i: number, name: string): Step | undefined {
  let of = name, at = i;
  for (let depth = 0; name === "item" && at--;) {
    const { step } = lines[at]!;
    if (step.do === "end") depth++;
    else if (["if", "menu", "repeat", "for_each"].includes(step.do) && depth-- <= 0) { depth = 0; if (step.do === "for_each") { of = onlyRef(step.value)?.name ?? ""; break; } }
  }
  const from = at >= 0 ? source(lines, at, of) : undefined;
  return from && ["weather", "forecast"].includes(from.do) ? from : undefined;
}
const heatKey = (r: Ref) => (r.detail ? detailKey("weather", r.detail) : undefined) ?? "";
const heat = (lines: Line[], i: number, r: Ref): boolean => HEAT.has(heatKey(r)) && !!weatherOf(lines, i, r.name);
/** The forecast of a day has a high and a low but no temperature: that is of this minute, and a day to come has only the first two. */
export function dayHeat(lines: Line[], fresh: Fresh): Line[] {
  const dayOf = (s: Step | undefined) => (s?.do === "weather" ? /^(?:today|tomorrow)$/i.exec(s.at?.trim() ?? "")?.[0].toLowerCase() : s?.do === "forecast" && !/hour/i.test(s.type ?? "") ? "days" : undefined);
  const nowOf = new Map<Step, string>();
  lines.forEach(({ step }, i) => renameRefs(step, (r) => {
    const from = OF_NOW.has(heatKey(r)) ? weatherOf(lines, i, r.name) : undefined, day = dayOf(from);
    if (!from || !day) return undefined;
    if (day === "today") nowOf.has(from) || nowOf.set(from, fresh("now weather"));
    return `${day === "today" ? nowOf.get(from)! : r.name}.${day === "today" ? heatKey(r) : "high"}`.replace(/ /g, "_");
  }));
  return lines.flatMap((line) => {
    const { step, n } = line, own = nowOf.get(step);
    if (!own) return [line];
    const used = lines.flatMap((l) => refsOf(l.step)).filter((r) => r.name === nameKey(step.save_as ?? "")).map(heatKey);
    if (used.some((d) => d !== "condition")) return [line, { step: { do: "weather", ...(step.to ? { to: step.to } : {}), save_as: own }, n }];
    // Nothing else is asked of the day, so the weather of now is all of it.
    delete step.at;
    for (const l of lines) renameRefs(l.step, (r) => (r.name === own ? `${step.save_as}.${r.detail}` : undefined));
    return [line];
  });
}
/** The phone gives the weather in its own unit: "{day.high}°C" said "77°C" in Miami. A limit has to say which one it means. */
export function degrees(lines: Line[], about: string) {
  const said = `${about}\n${lines.flatMap(({ step }) => [step.text, step.title, step.than]).join("\n")}`;
  const unit = /°\s*F\b|\bfahrenheit\b/i.test(said) ? "°F" : /°\s*C\b|\bcelsius\b/i.test(said) ? "°C" : undefined;
  lines.forEach(({ step }, i) => {
    for (const f of ["text", "title"] as const) for (const r of refs(step[f]).reverse()) {
      if (!heat(lines, i, r)) continue;
      const end = r.at + r.length;
      step[f] = step[f]!.slice(0, end) + step[f]!.slice(end).replace(/^\s*°\s*[CF]\b/, "°").replace(/^\s*degrees?\s+(?:celsius|fahrenheit|[CF]\b)/i, " degrees");
    }
    const value = step.do === "if" ? onlyRef(step.value) : undefined;
    const n = value && heat(lines, i, value) ? /^\s*(-?\d+(?:[.,]\d+)?)\s*(?:°|º|deg(?:rees?)?)?\s*$/i.exec(step.than ?? "")?.[1] : undefined;
    if (!n) return;
    const cold = ["under", "at_most"].includes(sameValue("is", Object.keys(COMPARE), step.is ?? "") ?? ""), size = Number(n.replace(",", "."));
    // 60 is no weather in Celsius, "under 32" is frost and "over 30" is a hot day.
    step.than = `${n}${size >= 45 ? "°F" : unit ?? (cold && size >= 25 ? "°F" : "°C")}`;
  });
}

// ---- Several with several details ----
const HAS_DETAILS = new Set(["events", "reminders", "news", "forecast"]);
/** "{event.title} at {event.start}" of ten events is ten titles and then ten times. One line for each is what is meant. */
export function lineByLine(lines: Line[], fresh: Fresh, changes: Set<string>): Line[] {
  return lines.flatMap((line, i) => {
    const { step, n } = line, text = step.text ?? "";
    if (!(TELLS.has(step.do) || ["text", "message", "email", "note", "copy"].includes(step.do))) return [line];
    const many = refs(text).filter((r) => { const from = r.detail && !/^\d/.test(r.detail) ? source(lines, i, r.name) : undefined; return from && HAS_DETAILS.has(from.do) && !/^(?:1|one)$/i.test(from.amount ?? ""); });
    const own = many.filter((r) => r.name === many[0]!.name);
    if (own.length < 2) return [line];
    const first = own[0]!, last = own.at(-1)!, end = last.at + last.length;
    const lineStart = text.lastIndexOf("\n", first.at - 1) + 1;
    // "Today: Dentist at 9" has a heading; "- Dentist at 9" a dash that belongs to each line.
    const lead = text.slice(lineStart, first.at), heading = /[\p{L}\p{N}{}].*:\s*$|\{|[.!?]\s*$/u.test(lead) ? lead.trim() : "";
    const from = heading ? first.at : lineStart;
    const tail = /^[^\n{}]*?(?:[.!?](?=\s|$)|(?=\n|$))/.exec(text.slice(end))?.[0] ?? "";
    const each = text.slice(from, end + tail.length).replace(/\{[^{}]+\}/g, (m) => { const r = onlyRef(m); return r?.name === first.name && r.detail ? braces("item", r.detail) : m; });
    const name = fresh("lines");
    step.text = `${text.slice(0, lineStart)}${heading ? `${heading}\n` : ""}{${name}}${text.slice(end + tail.length).replace(/^[ \t]+(?=\S)/, "\n")}`;
    changes.add(`${braces(first.name)} is a list, so each one gets a line of its own`);
    return [{ step: { do: "for_each", value: braces(first.name) }, n }, { step: { do: "add_to", save_as: name, value: each }, n }, { step: { do: "end" }, n }, line];
  });
}

// ---- What only sounds as if it did something ----
/** Words nobody sees, put in a step of their own. With a value in them they were meant for something. */
export const unseenWords = (lines: Line[]): Line[] => lines.filter(({ step }, i) => step.do !== "text" || refsOf(step).length > 0 || (!!step.save_as && lines.slice(i + 1).some((l) => refsOf(l.step).some((r) => r.name === nameKey(step.save_as!)))));

const APP = "(?:the\\s+)?([\\p{L}\\d][\\p{L}\\d&+]*(?:\\s+(?!(?:after|at|before|between|during|in|on|when|while|by|until|from|past|for|once|every|and|or|so|if|as|with|again)\\b)[\\p{L}\\d&+]+){0,2})";
const KEEPS_OUT = [
  new RegExp(`\\b(?:stops?|keeps?|prevents?|blocks?|locks?)\\s+you\\s+(?:from\\s+)?(?:\\p{L}+ly\\s+)?(?:opening|using|checking|going (?:on|to)|scrolling(?:\\s+(?:on|through))?|out of|off|away from)\\s+${APP}`, "iu"),
  new RegExp(`\\b(?:blocks?|locks?|closes?|prevents?)\\s+(?:you\\s+)?(?:(?:from\\s+)?opening\\s+|using\\s+|access to\\s+)?${APP}`, "iu"),
];
/** "Blocks Instagram after 10 PM", and it showed a notice at ten. No step can lock an app; it can be left as soon as it opens. */
export function keepsOut(lines: Line[], start: Start, description: string, problems: Problems) {
  const leaves = lines.some((l) => l.step.do === "home_screen");
  if (lines.some((l) => l.step.do === "other") || (leaves && (start.when === "app" || /\bcloses?\b/i.test(description)))) return;
  // "Locks the phone", "blocks messages": Apple's own apps are called by plain words, so they need their capital.
  const isApp = (name: string) => { const known = appId(name); return known ? !known.id.startsWith("com.apple.") || /^\p{Lu}/u.test(name) : /\bapps?$|^social media$/i.test(name); };
  const said = KEEPS_OUT.map((words) => words.exec(description)?.[1]).find((app) => app && isApp(app));
  if (!said) return;
  const app = isAppName(said) ? said : "Instagram", between = onlyIn(description).between ?? partOfDay(description);
  problems.add(`no step keeps ${said} closed. A shortcut can only leave an app again the moment it is opened: write start: "app ${app}${between ? ` from ${between[0]} to ${between[1]}` : ""}" and the steps {"do":"home_screen"} and {"do":"notify","text":"${app} is closed for now"}`);
}

const ON_OFF = [
  /\b(?:turn|switch|put)(?:e?s)?\s+(on|off)\s+([^.,;]+?)(?=[.,;]|$|\s+(?:when|while|if|until|for|at|after|before|so|then|to|in|during|as|with|once|every)\b|\s+and\s+(?:then\s+)?\p{L}+s\b)/iu,
  /\b(?:turn|switch)(?:e?s)?\s+((?:[\p{L}-]+\s+){1,4}?)(on|off)\b/iu,
];
/** "Turns on Low Power Mode", and no step touches it. */
export function switchesSaid(description: string, used: ReadonlySet<string>): string | undefined {
  if (used.has("other")) return undefined;
  for (const [i, words] of ON_OFF.entries()) {
    const m = words.exec(description), way = (i ? m?.[2] : m?.[1])?.toLowerCase(), things = i ? m?.[1] : m?.[2];
    for (const thing of things?.split(/\s+and\s+|,\s*/) ?? []) {
      const kind = stepFor(thing.trim().replace(/^(?:(?:the|your|my|iphone['’]s|phone['’]s)\s+)+/i, ""))?.do;
      if (kind && SWITCHES.has(kind) && KINDS[kind]!.may?.includes("on") && !used.has(kind)) return `description says it turns ${way} ${thing.trim()}, but no step does. Use ${JSON.stringify({ do: kind, on: kind === "music" ? (way === "on" ? "play" : "pause") : way })}`;
    }
  }
  return undefined;
}

// ---- By chance ----
const BY_CHANCE = /\brandom(?:ly)?\b|\bsurprises?\b/i;
const DRAWS = new Set(["random", "password", "ai", "get_data"]);
/** A list somebody wrote out, and always its first entry: a pick from it is a draw. From what the phone has only when the description says so. */
export function drawn(lines: Line[], description: string) {
  const says = BY_CHANCE.test(description) && !lines.some((l) => DRAWS.has(l.step.do));
  lines.forEach(({ step }, i) => {
    if (step.do !== "pick_item") return;
    const from = onlyRef(step.value), list = from && source(lines, i, from.name);
    if ((!step.at && list?.do === "list" && (list.options?.length ?? 0) > 1) || (says && (!step.at || /^(?:first|1|0|any(?: one)?)$/i.test(step.at.trim())))) step.at = "random";
  });
}
export const isDrawn = (lines: Line[]): boolean => lines.some((l) => l.step.do === "pick_item" && l.step.at === "random");
