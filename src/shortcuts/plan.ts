// Checks the shortcut a model planned and builds it (ADR-0384). Everything wrong is said in ONE message that tells how to put
// it right, so a small free model needs one more try, not ten. What only a careless plan would do is settled here: a result
// nobody sees, "15%" that a sum would read as 15, an event without an end. Nothing private goes into the steps, because an
// outside service signs the file: numbers, addresses, people and keys become questions the phone asks while it is added.
import { NotAttempted } from "../tools/outcome.ts";
import { containsCredential, redactRecord } from "../shared/logger.ts";
import { phoneClock } from "../iphone/jobs.ts";
import { Build, SPECIAL, dataPath, detailsOf, isNumber, label, measure, nameKey, onlyRef, parseSum, refs, sortOfDetail, type Action, type Question, type Ref, yours } from "./build.ts";
import { LANGUAGE_NAMES, languageCode, languageSaid, voice } from "./languages.ts";
import { shortcutDescription, shortcutName } from "./names.ts";
import { afterTimer, dayHeat, degrees, drawn, forToday, freeNames, isDrawn, keepsOut, lineByLine, oneStart, siteSearch, switchesSaid, toPerson, typed, unseenWords, whichList } from "./meant.ts";
import { clockIn, onlyWhen, readStart, runsByItself, sharedSort, type Start } from "./starts.ts";
import { COMPARE, FIELDS, KINDS, howWritten, newsAbout, type Field, type Kind, type Step } from "./steps.ts";
import { phoneTime } from "./times.ts";
import { EXAMPLE, OPENS, Problems, closeBlocks, readSteps, refsOf, startInSteps, renameRefs, lengthOf, sameUnit, sameValue, type Line } from "./draft.ts";
import { RESULT, albums, appleTranslates, askedDates, batteryWay, cameras, clockUnits, collages, dateSums, emptyBranches, feeds, gives, howToGet, keptByName, lengths, mapApp, nameResults, namedDate, namedPerson, nextEvents, notHere, notOther, oneValue, ownScreenshot, passwords, phoneLists, rainToday, randomOnes, remindNow, sameDays, sameHours, samePerson, sameAddress, samePlace, searches, shared, songs, stopIfNothing, timers, toKnow, travelTimes, waits, wayBack, wording, type Fresh } from "./slips.ts";

export const MAX_STEPS = 60;
export interface Draft { name?: unknown; description?: unknown; start?: unknown; steps?: unknown }
export interface Plan {
  name: string;
  description: string;
  start: Start;
  steps: Step[];
  actions: Action[];
  questions: Question[];
  /** What the person does while adding it: "pick Mom for the message". */
  asks: string[];
  /** What was changed on the way, for the one who planned it. */
  changes: string[];
  /** What the person should know: "needs Apple Intelligence". */
  limits: string[];
  /** It holds a step no file can carry: only the words can be given. */
  wordsOnly: boolean;
}

/** Checks a draft and builds it. Throws one NotAttempted that lists everything to put right. */
export function readPlan(draft: Draft): Plan {
  const problems = new Problems();
  const changes = new Set<string>();
  const limits = new Set<string>();
  const { steps, start: written } = startInSteps(typeof draft.steps === "string" ? parsed(draft.steps) : draft.steps);
  const says = toPerson(typeof draft.description === "string" ? draft.description : "");
  const said = readStart(oneStart(draft.start, says)), first = written === undefined ? undefined : readStart(oneStart(written, says));
  const read = typeof first === "object" && (typeof said === "string" || !draft.start) ? first : said;
  if (typeof read === "string") problems.add(read);
  const start: Start = typeof read === "string" ? { when: "tap" } : read;
  let lines = readSteps(steps, problems);
  if (!lines.length && !problems.list.length) problems.add(`steps is empty. Example: ${EXAMPLE}`);
  const place = samePlace(start, says, typeof draft.name === "string" ? draft.name : "");
  if (place) problems.add(place);
  sameDays(start, says, changes);
  sameHours(start, lines, says, changes);
  batteryWay(start, says);
  ownScreenshot(lines, start, says, changes);
  const about = `${typeof draft.name === "string" ? draft.name : ""}\n${says}`;
  phoneLists(lines, changes, problems);
  lines = searches(lines, changes, problems);
  feeds(lines, changes);
  passwords(lines, about, changes);
  cameras(lines, about);
  albums(lines, says, problems);
  notOther(lines, problems);
  wording(lines, problems);

  /** A name nothing has yet: "end", then "end 2". */
  const names = new Set(lines.map((l) => nameKey(l.step.save_as ?? "")));
  const fresh: Fresh = (base) => { let name = base; for (let i = 2; names.has(nameKey(name)); i++) name = `${base} ${i}`; names.add(nameKey(name)); return name; };
  freeNames(lines, fresh);
  nameResults(lines, names);
  passOn(lines, names, fresh, problems);
  lines = unseenWords(lines);
  oneValue(lines);
  lines = songs(lines, says);
  lines = keptByName(lines, about, fresh, changes);
  lines = randomOnes(lines, fresh, changes, problems);
  drawn(lines, about);
  lines = typed(lines, start, says, fresh, changes);
  lines = shared(lines, start, says, changes, problems);
  siteSearch(lines, about);
  lines = whichList(lines, says, fresh);
  forToday(lines, about, runsByItself(start), changes);
  lines = sameAddress(samePerson(lines, says, changes), changes);
  if (/\b(?:last|latest|newest|(?:most )?recent) screenshots?\b/i.test(says)) for (const { step } of lines) if (step.do === "last_photo") step.type ??= "screenshot";
  appleTranslates(lines, (to) => languageCode(to) !== undefined);
  namedPerson(lines, says);
  recipients(lines, changes, problems);
  dateSums(lines, changes, problems);
  lines = namedDate(lines, says, changes);
  notHere(lines);
  lines = rainToday(lines, says, fresh, changes);
  lines = dayHeat(lines, fresh);
  degrees(lines, about);
  lines = lineByLine(lines, fresh, changes);
  askedDates(lines);
  lines = remindNow(lines, runsByItself(start), says, changes);
  mapApp(lines, about);
  collages(lines, about);
  lines = wayBack(lines, fresh);
  nextEvents(lines, about);
  travelTimes(lines);
  clockUnits(lines);
  lengths(lines, says, problems);
  lines = afterTimer(lines, says, fresh, changes, problems);
  lines = timers(lines, fresh, changes, problems);
  lines = lines.flatMap((l) => values(l, fresh, problems));
  percents(lines, changes);
  for (const { step } of lines) if (step.do === "speak" && !step.to) { const from = lines.find((l) => l.step.do === "translate" && nameKey(l.step.save_as ?? "") === onlyRef(step.text)?.name); if (from) step.to = from.step.to!; } // a translation is read by a voice that speaks it
  if (runsByItself(start)) byItself(lines, changes, limits);
  lines = stopIfNothing(closeBlocks(lines, problems));
  waits(lines, problems);
  emptyBranches(lines, problems);
  showResult(lines, runsByItself(start), fresh, changes);
  entries(lines, fresh);
  if (!lines.some((l) => l.step.do === "other")) results(lines, problems);
  keepsOut(lines, start, says, problems);
  const answers = hidePrivate(lines, fresh, problems);
  if (lines.length > MAX_STEPS) problems.add(`${lines.length} steps are too many: at most ${MAX_STEPS}. One shortcut does one job`);

  const used = new Set([...lines.map((l) => l.step.do), ...(isDrawn(lines) ? ["random pick"] : [])]);
  const name = shortcutName(draft.name, draft.description);
  if ("problem" in name) problems.add(name.problem);
  const description = shortcutDescription(says, "name" in name ? name.name : "", used, start);
  if ("problem" in description) problems.add(description.problem);
  const missing = switchesSaid(says, used);
  if (missing) problems.add(missing);
  for (const know of toKnow(lines.map((l) => l.step))) limits.add(know);

  const b = new Build({ variables: needVariables(lines), input: sharedSort(start.what) });
  if ("description" in description) b.add("is.workflow.actions.comment", { WFCommentActionText: description.description });
  for (const step of runsByItself(start) ? onlyWhen(start) : []) KINDS[step.do]!.make(step, b);
  for (const line of lines) {
    if (!line.bad) for (const p of meaning(line.step, b)) problems.at(line, p);
    if (line.bad || line.step.do === "other") { keepGoing(line.step, b); continue; }
    KINDS[line.step.do]!.make(line.step, b);
  }
  if (problems.list.length || "problem" in name || "problem" in description) {
    throw new NotAttempted(`Nothing was made yet. Put this right and call it again with the whole plan:\n${problems.list.map((p) => `- ${p}`).join("\n")}${reminder(problems)}`);
  }
  // The card tells the person what to type; the file only holds the question.
  const asks = b.asks.map((a) => { const known = answers.get(/^answer "(.+)"$/.exec(a)?.[1] ?? ""); return known ? `${a} with ${known}` : a; });
  return { name: name.name, description: description.description, start, steps: lines.map((l) => l.step), actions: b.actions, questions: b.questions, asks, changes: [...changes], limits: [...limits], wordsOnly: used.has("other") };
}
/** How the steps that went wrong are written: a small model may have been sent the tool without its list of steps. */
const reminder = ({ kinds, unknown }: Problems) => `${kinds.size ? `\nHow these steps are written:\n${[...kinds].slice(0, 8).map(howWritten).join("\n")}` : ""}${unknown ? `\nEvery step there is: ${Object.keys(KINDS).join(", ")}` : ""}`;
const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return []; } };
const refsUsed = (lines: Line[]) => new Set(lines.flatMap((l) => refsOf(l.step).map((r) => r.name)));

// ---- Fields ----
/** Fields that take the result of the step before when they are left out, as actions in the Shortcuts app do. */
const PASSES_ON = new Set<Field>(["value", "text", "url"]);
const HERE = /\{\s*(?:previous(?:[ _](?:result|step|output))?|last[ _]result|result|output|it)\s*\}/gi;

function passOn(lines: Line[], names: Set<string>, fresh: Fresh, problems: Problems) {
  lines.forEach((line, i) => {
    const { step } = line;
    const before = lines[i - 1]?.step;
    const previous = () => `{${(before!.save_as ??= fresh(RESULT[before!.do] ?? "result"))}}`;
    const has = before && gives(before);
    if (has) for (const f of FIELDS) if (f !== "options" && f !== "save_as" && step[f]) step[f] = step[f]!.replace(HERE, (m) => (names.has(nameKey(m.slice(1, -1))) ? m : previous()));
    const k = KINDS[step.do]!;
    for (const f of k.needs ?? []) {
      if (f === "options" ? step.options?.length : step[f]) continue;
      if (has && PASSES_ON.has(f)) step[f as "value"] = previous();
      else problems.at(line, `${f} is missing${k.hint?.[f] ? ` (${k.hint[f]})` : k.one?.[f] ? `; it can be ${k.one[f]!.join(", ")}` : ""}`);
    }
    if (step.do === "choose" && !step.options?.length && !step.value) problems.at(line, `options is missing: the choices as a list, or value: a list from an earlier step`);
  });
}

/** A typed or chosen name reaches nobody: Messages and Phone need a contact or a number. */
function recipients(lines: Line[], changes: Set<string>, problems: Problems) {
  lines.forEach((line, i) => {
    const to = ["message", "call"].includes(line.step.do) ? onlyRef(line.step.to) : undefined;
    const from = to && lines.slice(0, i).findLast((l) => nameKey(l.step.save_as ?? "") === to.name)?.step;
    if (from?.do === "ask" && !/\b(?:number|phone|e-?mail|address)\b/i.test(from.question ?? "")) {
      for (const f of ["question", "type", "value"] as const) delete from[f];
      from.do = "pick_contact";
      changes.add(`{${from.save_as}} is picked from the contacts, because a typed name reaches nobody`);
    } else if (from?.do === "choose" && from.options?.length && !from.options.some((o) => /\d{3}/.test(o))) problems.at(line, `{${from.save_as}} is only a name, and a name alone reaches nobody: use pick_contact, or a menu with one case and one ${line.step.do} for each person`);
  });
}

/** Words that need no unit of their own: a millilitre is what Health takes. */
const WATER: Record<string, number> = { ml: 1, l: 1000, liter: 1000, liters: 1000, oz: 29.5735, ounce: 29.5735, ounces: 29.5735, cup: 240, cups: 240, glass: 250, glasses: 250 };
const NAME = /^\p{L}[\p{L}\p{N}_ -]{0,30}$/u;

/** One step with every value in the form its action takes; some need a step of their own before them. */
function values(line: Line, fresh: Fresh, problems: Problems): Line[] {
  const { step, n } = line;
  const k = KINDS[step.do]!;
  const wrong = (text: string) => problems.at(line, text);
  for (const [f, allowed] of Object.entries(k.one ?? {}) as [Exclude<Field, "options">, readonly string[]][]) {
    if (step[f] === undefined || (f === "to" && onlyRef(step[f]))) continue;
    const v = sameValue(f, allowed, step[f]!);
    if (v) step[f] = v; else wrong(`${f} is "${step[f]!.slice(0, 30)}"; it can be ${allowed.join(", ")}`);
  }
  if (step.save_as !== undefined && ((SPECIAL as readonly string[]).includes(nameKey(step.save_as)) || !NAME.test(step.save_as))) wrong(`save_as "${step.save_as.slice(0, 40)}" cannot be a name: use one or two words, and not ${SPECIAL.join(", ")}`);
  if (/^(?:placeholder|dummy|fake|tbd)\b/.test(nameKey(step.save_as ?? ""))) wrong(`{${step.save_as}} stands in for something: put the step there that gets the real value`);
  if (step.do === "choose" && step.options?.length === 1 && onlyRef(step.options[0])) { step.value = step.options[0]!; delete step.options; }
  if (step.do === "menu" && step.options && (new Set(step.options.map(nameKey)).size !== step.options.length || step.options.some((o) => refs(o).length))) wrong("each option is a different plain word or two; for options that come from a value use choose");
  if (step.do === "translate" && step.to) { if (languageCode(step.to)) step.to = languageSaid(step.to)!; else wrong(`Apple translates into ${LANGUAGE_NAMES.join(", ")}. For another language use ai with "Translate this into ${step.to.slice(0, 20)}: {text}"`); }
  if (step.do === "speak" && step.to) { if (voice(step.to)) step.to = languageSaid(step.to)!; else delete step.to; }
  if (["reminder", "event"].includes(step.do) && step.text === step.title) delete step.text; // the same words are no note
  if (step.do === "password") step.amount ??= "16";
  if (step.do === "news") { step.url ??= newsAbout(step.text); delete step.text; }
  if (step.url && !refs(step.url).length && !/^[a-z][a-z0-9+.-]*:/i.test(step.url)) step.url = `https://${step.url}`;
  if (step.do === "get_data" && step.value) step.value = dataPath(step.value);
  if (["get_data", "page_text", "news"].includes(step.do) && step.url && !/^(?:https?:\/\/|\{)/i.test(step.url)) wrong("url must be a web address that begins with https://");
  amount(step, k, wrong);
  return [...times(step, n, fresh, wrong), line];
}

/** How loud or how bright, in words. */
const LEVELS: Record<string, string> = { max: "100", maximum: "100", full: "100", highest: "100", half: "50", low: "20", min: "0", minimum: "0", lowest: "0", mute: "0", muted: "0", silent: "0", off: "0", zero: "0", up: "80", high: "80", loud: "80", bright: "80", down: "20", quiet: "20", dim: "20" };
/** "25 minutes", "50 percent" and "16 oz" as the bare number the action takes. */
function amount(step: Step, k: Kind, wrong: (text: string) => void) {
  if (step.amount === undefined) return;
  if (["choose", "pick_photo", "pick_contact"].includes(step.do)) { step.amount = /^(?:1|one|single|false|no)$/i.test(step.amount) ? "one" : "many"; return; }
  if (step.do === "alert") { step.amount = "cancel"; return; }
  const isLevel = step.do === "volume" || step.do === "brightness";
  // "half", and 0.5 as code counts it, are 50 percent.
  if (isLevel) step.amount = LEVELS[step.amount.trim().toLowerCase()] ?? (/^(?:0?[.,]\d+|1[.,]0+)$/.test(step.amount.trim()) ? String(Math.round(Number(step.amount.replace(",", ".")) * 1000) / 10) : step.amount);
  const length = step.do === "wait" && !/^\{/.test(step.amount) ? lengthOf(step.amount) : undefined;
  if (length) step.amount = `${length.amount} ${length.unit}`;
  const m = /^(-?\d+(?:[.,]\d+)*|\{[^{}]+\})\s*([a-z%]*)$/i.exec(step.amount.trim());
  if (!m || (!m[1]!.startsWith("{") && !isNumber(m[1]))) return wrong(`amount is "${step.amount.slice(0, 30)}"; it must be one number${k.may?.includes("unit") || k.needs?.includes("unit") ? ", with unit for the rest" : ""}, or a {name}`);
  const [, value, word] = m as unknown as [string, string, string];
  step.amount = value;
  const plain = value.startsWith("{") ? undefined : Number(value.replace(/,(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
  const unit = word.toLowerCase();
  if (step.do === "resize_photo") { if (unit === "%" || unit === "percent") step.amount = `${value}%`; return; }
  if (step.do === "password") { if (plain !== undefined && (plain < 8 || plain > 64 || plain % 1)) wrong(`amount is ${value}; a password has 8 to 64 characters`); return; }
  if (isLevel) { if (plain !== undefined && (plain < 0 || plain > 100)) wrong(`amount is ${value}; it is a percentage from 0 to 100`); return; }
  if (!unit) return;
  if (k.one?.unit) { const u = sameUnit(unit, k.one.unit); if (u) step.unit = u; else wrong(`unit is "${word}"; it can be ${k.one.unit.join(", ")}`); return; }
  const times = step.do === "wait" ? ({ minutes: 60, hours: 3600 } as Record<string, number>)[sameUnit(unit, ["seconds", "minutes", "hours"]) ?? ""] : step.do === "log_health" && step.type === "water" ? WATER[unit] : undefined;
  if (times === undefined || times === 1) return;
  if (plain === undefined) return wrong(`amount is in ${step.do === "wait" ? "seconds" : "mL"}: work it out first with math, like ${value} * ${times}`);
  step.amount = String(Math.round(plain * times));
}

// ---- Times ----
/** Times in the phone's own form. "In 20 minutes" and an event without an end become a step that works the time out. */
function times(step: Step, n: number, fresh: Fresh, wrong: (text: string) => void): Line[] {
  const before: Line[] = [];
  const later = (s: Omit<Step, "do" | "save_as">, base: string) => { const name = fresh(base); before.push({ step: { do: "add_time", ...s, save_as: name }, n }); return `{${name}}`; };
  for (const f of ["at", "until"] as const) {
    const v = step[f];
    if (!v || !["alarm", "reminder", "event", "do_not_disturb", "time_between"].includes(step.do)) continue;
    const span = lengthOf(v);
    const time = step.do === "alarm" && !refs(v).length && clockIn(v) ? phoneClock(clockIn(v)!) : phoneTime(v);
    if (span) {
      step[f] = later({ ...span, ...(step.do === "event" && f === "until" && step.at ? { value: step.at } : {}) }, f === "until" ? "end" : "time");
    } else if (!time || (step.do === "alarm" && !refs(time).length && !/^\d{1,2}:\d{2} [AP]M$/.test(time))) wrong(`${f} is "${v.slice(0, 40)}"; write ${step.do === "alarm" ? "a time like 07:00" : "18:00, tomorrow at 9:00 or 2027-01-31 at 9:00"}, or a {name}`);
    else step[f] = time;
  }
  if ((step.do === "add_time" || step.do === "time_between") && step.value && !refs(step.value).length) step.value = phoneTime(step.value) ?? step.value;
  if (step.do === "event" && step.at) {
    const day = / at \d{1,2}:\d{2} [AP]M$/.exec(step.at);
    if (!step.until) step.until = later({ amount: "1", unit: "hours", value: step.at }, "end");
    else if (day && /^\d{1,2}:\d{2} [AP]M$/.test(step.until)) step.until = `${step.at.slice(0, day.index)} at ${step.until}`; // "tomorrow at 15:00" until "16:00" ends tomorrow too
  }
  return before;
}

// ---- What a plan means ----
/** An answer used in a sum is a number; "15%" to choose from, or a percentage asked for, counts in hundredths. */
function percents(lines: Line[], changes: Set<string>) {
  const steps = lines.map((l) => l.step);
  for (const step of steps) {
    if (!step.save_as) continue;
    const mine = (value: string | undefined) => { const r = onlyRef(value); return !!r && !r.detail && r.name === nameKey(step.save_as!); };
    const sums = steps.filter((s) => s.do === "math" && refs(s.value).some((r) => !r.detail && r.name === nameKey(step.save_as!)));
    const sized = steps.some((s) => s.do === "if" && mine(s.value) && ["over", "under", "at_least", "at_most"].includes(s.is ?? ""));
    if (step.do === "ask" && !step.type && (sums.length || sized)) step.type = "number";
    if (step.do === "setup" && !step.type && sums.length) step.type = "number";
    const signs = step.do === "choose" && !!step.options?.length && step.options.every((o) => /^\d+(?:[.,]\d+)?\s*%$/.test(o));
    if (!sums.length || !(signs || (step.do === "ask" && /percent|%/i.test(step.question ?? "")))) continue;
    if (signs) { step.options = step.options!.map((o) => o.replace(/\s*%$/, "")); if (!/percent|%/i.test(step.question ?? "")) step.question = `${(step.question ?? "").replace(/\s*\?\s*$/, "")} (%)?`; }
    for (const s of sums) {
      if (/(?:\/|÷)\s*100\b|\*\s*0?\.01\b/.test(s.value!)) continue;
      const next = s.value!.replace(/\{[^{}]+\}(?!\s*%)/g, (m) => (mine(m) ? `${m}%` : m));
      if (next !== s.value) { s.value = next; changes.add(`{${step.save_as}} is a percentage, so the sum counts it in hundredths: ${next}`); }
    }
  }
}

/** Nobody may be looking: what it has to say comes as a notification, and what needs a hand waits for one. */
function byItself(lines: Line[], changes: Set<string>, limits: Set<string>) {
  for (const { step } of lines) {
    if (step.do !== "show" && (step.do !== "alert" || step.amount === "cancel")) continue;
    step.do = "notify";
    delete step.amount;
    changes.add("it runs by itself, so its result comes as a notification");
  }
  if (lines.some(({ step }) => KINDS[step.do]!.present)) limits.add("It runs by itself, but one of its steps needs you at the phone, so that part waits until you unlock it.");
}

const PICTURES = new Set(["take_photo", "pick_photo", "last_photo", "resize_photo", "convert_photo", "combine_photos", "remove_background", "screenshot", "qr_code", "make_pdf", "make_gif", "pick_file", "record", "rename"]);
/** The last step worked something out and nothing shows it: show it. */
function showResult(lines: Line[], auto: boolean, fresh: Fresh, changes: Set<string>) {
  const i = lines.findLastIndex((l) => l.step.do !== "end");
  const last = lines[i]?.step;
  if (!last || !KINDS[last.do]!.gives || (last.save_as && refsUsed(lines).has(nameKey(last.save_as)))) return;
  last.save_as ??= fresh(RESULT[last.do] ?? "result");
  lines.splice(i + 1, 0, { step: PICTURES.has(last.do) ? { do: "preview", value: `{${last.save_as}}` } : { do: auto ? "notify" : "show", text: `{${last.save_as}}` }, n: lines[i]!.n });
  changes.add(`added a last step that shows ${label(last.save_as)}`);
}
/** An answer that is itself a list has no key to begin with: its entry is taken out first, as real shortcuts do it. */
function entries(lines: Line[], fresh: Fresh) {
  const split = (path = "") => /^(\d+)(?:\.(.+))?$/.exec(path) ?? [];
  for (let i = 0; i < lines.length; i++) {
    const { step, n } = lines[i]!;
    if (!["get_data", "news"].includes(step.do) || !step.save_as) continue;
    const own = step.save_as;
    const again = lines.findIndex((l, j) => j > i && nameKey(l.step.save_as ?? "") === nameKey(own));
    const later = lines.slice(i + 1, again < 0 ? undefined : again + 1);
    const rename = (to: (detail?: string) => string | undefined) => { for (const l of later) renameRefs(l.step, (r) => (r.name === nameKey(own) ? to(r.detail) : undefined)); };
    const take = (nth: string, name: string) => lines.splice(i + 1, 0, { step: { do: "pick_item", value: `{${step.save_as}}`, at: nth === "1" ? "first" : nth, save_as: name }, n });
    const [, nth, rest] = split(step.value);
    if (nth) {
      delete step.value;
      step.save_as = fresh(`${own} list`);
      take(nth, own);
      if (rest) rename((detail) => [own, rest, ...(detail ? [detail] : [])].join("."));
      continue;
    }
    const names = new Map<string, string>();
    rename((detail) => {
      const [, at, more] = split(detail);
      if (!at) return undefined;
      if (!names.has(at)) names.set(at, fresh(`${own} ${at}`));
      return [names.get(at)!, ...(more ? [more] : [])].join(".");
    });
    for (const [at, name] of [...names].reverse()) take(at, name);
  }
}
/** Whatever is worked out is used, and something comes of it. */
function results(lines: Line[], problems: Problems) {
  const used = refsUsed(lines);
  for (const line of lines) {
    const { step } = line;
    if (!(gives(step) || step.do === "set" || step.do === "add_to") || (step.save_as && used.has(nameKey(step.save_as)))) continue;
    if (!line.bad) problems.at(line, step.save_as ? `nothing uses {${step.save_as}}. Use it in a later step, or leave this step out` : "nothing uses its result. Give it save_as and use that {name}, or leave it out");
  }
  if (lines.length && !lines.some(({ step }) => KINDS[step.do]!.acts && !(KINDS[step.do]!.group === "Flow" && step.do !== "other") && !["menu", "case", "set", "add_to"].includes(step.do))) problems.add("nothing is shown, sent or changed: end with a step like show");
}

/** Names a pointer cannot reach: given twice, or made inside a block and used after it (or in its other branch). */
function needVariables(lines: Line[]): Set<string> {
  const out = new Set<string>();
  const made = new Map<string, string[]>();
  const path: string[] = [];
  lines.forEach(({ step }, i) => {
    if (step.do === "end") path.pop();
    if (step.do === "else" || step.do === "case") path[path.length - 1] = `${path.at(-1)!.split("/")[0]}/${i}`;
    for (const r of refsOf(step)) { const at = made.get(r.name); if (at && !at.every((p, d) => path[d] === p)) out.add(r.name); }
    if (OPENS.has(step.do)) { path.push(`${i}/0`); return; }
    if (!step.save_as) return;
    const name = nameKey(step.save_as);
    if (made.has(name)) out.add(name);
    made.set(name, [...path]);
  });
  return out;
}

/** What only shows once the names are known: values that do not exist, details they do not have, comparisons that never fit. */
function meaning(step: Step, b: Build): string[] {
  const unknown = refsOf(step).flatMap((r) => { const w = b.wrong(r); return w ? [`${w}${w.startsWith("nothing before") ? howToGet(r.name) : ""}`] : []; });
  if (unknown.length) return [...new Set(unknown)];
  if (step.do === "math") { try { parseSum(step.value!); } catch (err) { return [(err as Error).message]; } }
  if (step.do === "math" || step.do === "round") for (const r of refs(step.value)) { const w = noNumber(r, b); if (w) return [w]; }
  if (step.do === "for_each" && !b.isRef(step.value)) return ["value must be a list from an earlier step, like {events}"];
  if (step.do !== "if") return [];
  const r = onlyRef(step.value);
  if (!r) return refs(step.value).length ? [] : ["value must be a {name} from an earlier step"];
  const c = COMPARE[step.is as keyof typeof COMPARE];
  if ("alone" in c) return [];
  if (!step.than) return ["than is missing: what to compare it with"];
  const source = b.sourceOf(`{${r.name}}`)!;
  const sort = r.detail ? sortOfDetail(source.sort, r.detail) : source.sort;
  if (sort === "measure" && !measure(step.than)) return ["than needs its unit: 25°C, 77°F, 30 km/h or 20 mph"];
  if (sort === "date") return [`a whole date cannot be compared: compare a part of it like {${r.name}.hour} or {${r.name}.weekday}, or get the days between with time_between and compare those`];
  if ("number" in c && sort !== "measure" && !onlyRef(step.than) && !isNumber(step.than.replace(/\s*%$/, ""))) return [`than is "${step.than.slice(0, 30)}"; to compare size it must be a number`];
  return [];
}
/** Why a value cannot be calculated with: many at once, or a thing with parts. */
function noNumber(r: Ref, b: Build): string | undefined {
  const own = `{${r.name.replace(/ /g, "_")}}`;
  const source = b.sourceOf(own);
  if (!source || r.detail) return undefined;
  if (source.many) return `${own} is a list: take one with {"do":"pick_item","value":"${own}","at":"first","save_as":"one"}, count them with count, or go through them with for_each`;
  const parts = detailsOf(source.sort);
  return source.sort !== "date" && parts.length ? `${own} is no number: use a part of it, like ${own.slice(0, -1)}.${parts[0]}}` : undefined;
}
/** After a mistake the name still exists, so the steps behind it are not blamed too. */
function keepGoing(step: Step, b: Build) {
  const g = KINDS[step.do]!.gives;
  if (OPENS.has(step.do)) b.open(step.do === "for_each" ? "each" : step.do === "repeat" ? "loop" : (step.do as "if" | "menu"), "", {}, "any", step.do === "for_each" ? step.save_as : undefined);
  else if (step.save_as) b.pretend(step.save_as, g ? (typeof g === "string" ? g : g.each) : "any");
}

// ---- Private things ----
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
const DIGITS = /(?<![\p{L}\p{N}.,:/{=_-])\+?\(?\d[\d ().-]{5,18}\d(?![\p{L}\p{N}:/}]|[.,-]\d)/u;
const isPhone = (s: string) => {
  const n = s.replace(/\D/g, "").length;
  return !/^\d{4}-\d{1,2}-\d{1,2}/.test(s) && !/^\d{1,2}([.-])\d{1,2}\1\d{2,4}$/.test(s) && (s.startsWith("+") ? n >= 8 && n <= 15 : (n >= 9 && n <= 11) || /^\d{3}-\d{4}$/.test(s));
};
const NOT_STREET = "minutes?|mins?|hours?|hrs?|seconds?|days?|weeks?|steps?|miles?|km|kilometers?|meters?|feet|percent|people|persons?|items?|times?|more|left|per|to|of|on|in|for|and|or|by|at|is|until|with|from|a|an|your|my|am|pm";
const STREET = new RegExp(`\\b\\d{1,5}[a-z]?\\s+(?:(?!(?:${NOT_STREET})\\b)[\\p{L}\\d.'-]+\\s+){1,4}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|terrace|parkway|pkwy|highway|hwy|way|place|pl)\\b\\.?(?:,?\\s+(?:apt|apartment|unit|#)\\s*\\w+)?(?:,\\s*\\p{Lu}[\\p{L} .'-]+(?:,\\s*[A-Z]{2})?(?:\\s+\\d{5})?)?`, "iu");
const OWN_PLACE = /^(?:(?:my|our)\s+)?(home|house|work|workplace|office|school|gym|mosque|church|synagogue)$/i;
const isSecret = (s: string) => containsCredential(s) || redactRecord(s, []) !== s || /\b(?:\d{4}[ -]?){3}\d{4}\b/.test(s);

/** The first private detail in a text, with the question that stands in for it. */
function privateIn(t: string): { found: string; name: string; question: string } | undefined {
  const email = EMAIL.exec(t)?.[0];
  if (email) return { found: email, name: "email address", question: "Which email address should it use?" };
  const street = STREET.exec(t)?.[0].trim();
  if (street) return { found: street, name: "address", question: "Which address should it use?" };
  const phone = [DIGITS.exec(t)?.[0].trim(), /(?<=^(?:tel|sms|facetime(?:-audio)?):(?:\/\/)?)\+?\d{7,15}/i.exec(t)?.[0]].find((p) => p && isPhone(p));
  return phone ? { found: phone, name: "phone number", question: "Which phone number should it use?" } : undefined;
}

/** Private details become questions the phone asks while the shortcut is added. Returns the answers the card may show. */
function hidePrivate(lines: Line[], fresh: Fresh, problems: Problems): Map<string, string> {
  const answers = new Map<string, string>();
  const asked = new Map<string, Line>();
  /** The {name} that stands for it; `secret` is what the person will type, when it was written in the plan. */
  const ask = (n: number, name: string, question: string, secret?: string): string => {
    const key = nameKey(secret ?? question);
    const known = asked.get(key);
    if (known) return `{${known.step.save_as}}`;
    const own = fresh(name);
    const same = [...asked.values()].filter((l) => l.step.question!.startsWith(question.replace(/\?$/, ""))).length;
    const q = same ? question.replace(/\?$/, ` (number ${same + 1})?`) : question;
    asked.set(key, { step: { do: "setup", question: q, save_as: own }, n });
    if (secret) answers.set(q, secret);
    return `{${own}}`;
  };
  const clean = (text: string, n: number): string => {
    let t = text;
    for (let p = privateIn(t); p; p = privateIn(t)) t = t.replace(p.found, ask(n, p.name, p.question, p.found));
    return t;
  };
  for (const line of lines) {
    const { step, n } = line;
    // What the person would type themselves is said in the reply and is not in the file.
    if (step.do === "setup" && step.value && (refs(step.value).length || privateIn(step.value) || isSecret(step.value))) { if (!refs(step.value).length && !isSecret(step.value)) answers.set(step.question!, step.value); delete step.value; }
    if (FIELDS.some((f) => (f === "options" ? step.options ?? [] : [step[f] ?? ""]).some(isSecret))) {
      problems.at(line, `a key, password or card number must not stand in a shortcut. Put {"do":"setup","question":"What is your key?","save_as":"key"} first and use {key}`);
      continue;
    }
    if (step.do === "menu" || step.do === "case") {
      if ([...(step.options ?? []), step.value ?? ""].some(privateIn)) problems.at(line, "an option must not hold a phone number or an address: name the option, and keep the number in a setup step");
      continue;
    }
    const to = step.to && !refs(step.to).length ? step.to.trim() : undefined;
    if (to) step.to = whereTo(step, to, (name, question, secret) => ask(n, name, question, secret));
    if (step.options) step.options = step.options.map((o) => clean(o, n));
    for (const f of FIELDS) if (!["options", "save_as", "app", "amount"].includes(f) && !(f === "value" && step.do === "math") && step[f as "text"]) step[f as "text"] = clean(step[f as "text"]!, n);
  }
  lines.unshift(...asked.values());
  return answers;
}
/** Who or where a step goes to: a person is picked on the phone, an own place is asked for once. */
function whereTo(step: Step, to: string, ask: (name: string, question: string, secret?: string) => string): string {
  if (step.do === "message" || step.do === "call") return privateIn(to) ? "the right person" : to;
  if (step.do === "email") {
    if (/^(?:me|myself|mine)$/i.test(to)) return ask("my email", "What is your email address?");
    return EMAIL.test(to) ? to : ask("email address", `What is the email address of ${yours(to)}?`);
  }
  if (!["directions", "travel_time", "weather", "forecast"].includes(step.do)) return to;
  const own = OWN_PLACE.exec(to)?.[1]!.toLowerCase();
  if (own) return ask(`${own} address`, `What is the address of your ${own}?`);
  return /\d/.test(to) ? ask("address", "Which address should it use?", to) : to;
}
