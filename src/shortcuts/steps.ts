// The steps IMPEX can put into an iPhone shortcut (ADR-0384). Each one says what it needs, what it gives, how it reads in
// plain words and which of Apple's actions it becomes. The settings used here were seen in real shared shortcuts:
// test/fixtures/shortcut-actions.json holds the names and shapes, and a test holds every step against it. A step without
// such evidence does not belong in this list, because a wrong setting fails silently on the phone.
import type { Plist } from "./plist.ts";
import { appId } from "./apps.ts";
import { AS, isClock, isNumber, label, refs, type Build } from "./build.ts";
import { languageCode, voice } from "./languages.ts";

/** What a value is; decides which details it has and how it is compared. */
export type Sort = "text" | "number" | "date" | "list" | "event" | "reminder" | "place" | "weather" | "travel" | "photo" | "file" | "link" | "contact" | "article" | "song" | "heard" | "data" | "any";

export const FIELDS = ["text", "title", "value", "question", "options", "type", "is", "than", "to", "at", "until", "amount", "unit", "on", "url", "app", "find", "with", "save_as"] as const;
export type Field = typeof FIELDS[number];
export type Step = { do: string; options?: string[] } & { [F in Exclude<Field, "options">]?: string };

/** How a step's fields read in plain words: `v` a value by its name, or a number; `q` a text in quotes with [names] in it; `sum` as it stands. */
export interface Words { v(value: string | undefined): string; q(text: string | undefined): string; sum(value: string | undefined): string; keep(s: Step): string }

export interface Kind {
  group: string;
  needs?: readonly Field[];
  may?: readonly Field[];
  /** What the model must know about a field's values, shown in the catalogue. */
  hint?: Partial<Record<Field, string>>;
  /** The same for a step without fields, whose name leaves something open. */
  about?: string;
  /** Allowed values of a field, checked. The first one is the default. */
  one?: Partial<Record<Field, readonly string[]>>;
  gives?: Sort | { each: Sort };
  /** It shows, sends or changes something by itself. A step that only works something out must have its result used. */
  acts?: true;
  /** Someone has to answer or look at the screen. */
  present?: true;
  /** It reaches other people, or carries something off the phone. */
  sends?: true;
  say(s: Step, w: Words): string;
  make(s: Step, b: Build): void;
}

const A = "is.workflow.actions.";
const DETAIL_ACTIONS: Record<string, string> = { links: "detect.link", numbers: "detect.number", dates: "detect.date", phone_numbers: "detect.phonenumber", emails: "detect.emailaddress" };
export const COMPARE = {
  is: { code: 4, say: "is" }, is_not: { code: 5, say: "is not" }, contains: { code: 99, say: "contains", text: true }, not_contains: { code: 999, say: "does not contain", text: true },
  starts_with: { code: 8, say: "begins with", text: true }, ends_with: { code: 9, say: "ends with", text: true },
  over: { code: 2, say: "is more than", number: true }, under: { code: 0, say: "is less than", number: true }, at_least: { code: 3, say: "is at least", number: true }, at_most: { code: 1, say: "is at most", number: true },
  has_value: { code: 100, say: "has a value", alone: true }, empty: { code: 101, say: "is empty", alone: true },
} as const satisfies Record<string, { code: number; say: string; text?: true; number?: true; alone?: true }>;
export type Compare = keyof typeof COMPARE;

export const DECIMALS = ["Ones Place", "Tenths", "Hundredths", "Thousandths"] as const;
const UNIT = { minutes: "min", hours: "hr", days: "days", weeks: "weeks", months: "months", years: "years", seconds: "sec" } as const;
export const UNITS = Object.keys(UNIT) as (keyof typeof UNIT)[];
/** What Health records and in which unit: the pairs seen in real shortcuts. */
export const HEALTH = { water: ["Water", "mL"], caffeine: ["Caffeine", "mg"], calories: ["Dietary Calories", "kcal"], protein: ["Protein", "g"], carbohydrates: ["Carbohydrates", "g"], fat: ["Total Fat", "g"], sugar: ["Sugar", "g"], fiber: ["Fiber", "g"], sodium: ["Sodium", "g"] } as const;
/** What Health adds up over a day by itself: its name there, and the unit where the phone's own is not the usual one. */
export const COUNTED = { steps: ["Steps"], active_calories: ["Active Calories"], resting_calories: ["Resting Calories"], water: ["Water", "mL"] } as const satisfies Record<string, readonly [string, string?]>;

/** The apps that show a way, as Apple's action names them. */
export const MAP_APPS: Record<string, string> = { apple_maps: "Maps", google_maps: "Google Maps", waze: "Waze" };

const switchWords = (thing: string) => (s: Step) => (s.on === "toggle" ? `Switch ${thing} on or off, whichever it is not` : `Turn ${thing} ${s.on ?? "on"}`);
const onOff = { on: ["on", "off", "toggle"] } as const;
/** Wi-Fi, Bluetooth and their like: the same three settings on each. */
const radio = (thing: string, id: string): Kind => ({
  group: "Phone", may: ["on"], one: onOff, acts: true, say: switchWords(thing),
  make: (s, b) => b.add(id, s.on === "toggle" ? { operation: "toggle" } : { OnValue: s.on !== "off" }),
});
/** Night Shift and the hotspot: on without a word, off as a number. Neither was seen being flipped. */
const plainSwitch = (thing: string, id: string): Kind => ({
  group: "Phone", may: ["on"], one: { on: ["on", "off"] }, acts: true, say: switchWords(thing),
  make: (s, b) => b.add(id, s.on === "off" ? { OnValue: 0 } : {}),
});
/** Actions that are part of the Shortcuts app itself, in Apple's newer form. */
const shortcutsApp = (intent: string): Plist => ({ TeamIdentifier: "0000000000", BundleIdentifier: "com.apple.ShortcutsActions", Name: "ShortcutsActions", AppIntentIdentifier: intent });
const quantity = (magnitude: Plist, unit: string): Plist => ({ Value: { Unit: unit, Magnitude: magnitude }, WFSerializationType: "WFQuantityFieldValue" });
const decimals = (n: string | undefined) => (!n || n === "0" ? "a whole number" : `${n} decimal${n === "1" ? "" : "s"}`);
const plural = (n: string | undefined, unit: string) => (n?.trim() === "1" ? unit.replace(/s$/, "") : unit);

export const KINDS: Record<string, Kind> = {
  // ---- Talking with the person ----
  ask: {
    group: "Talk", needs: ["question"], may: ["type", "value"], one: { type: ["text", "number", "date", "time", "date_time", "link"] }, hint: { value: "a first answer to suggest" }, present: true,
    say: (s, w) => `Ask ${w.q(s.question)}${s.type && s.type !== "text" ? ` (${s.type === "date_time" ? "a date and time" : `a ${s.type}`})` : ""}${w.keep(s)}`,
    make: (s, b) => {
      const type = { number: "Number", date: "Date", time: "Time", date_time: "Date and Time", link: "URL" }[s.type ?? ""];
      const first: { [key: string]: Plist } = s.value === undefined ? {} : s.type === "number" ? { WFAskActionDefaultAnswerNumber: b.loose(s.value, false, true) } : { WFAskActionDefaultAnswer: b.text(s.value) };
      b.out(s, `${A}ask`, { WFAskActionPrompt: b.text(s.question), ...(type ? { WFInputType: type } : {}), ...first }, "Ask for Input", s.type === "number" ? "number" : /date|time/.test(s.type ?? "") ? "date" : s.type === "link" ? "link" : "text", s.type === "time" ? { show: AS.time, clock: true } : s.type === "date" ? { show: AS.day } : {});
    },
  },
  choose: {
    group: "Talk", needs: ["question"], may: ["options", "value", "amount"], hint: { value: "a list, instead of options", amount: "many" }, present: true,
    say: (s, w) => `Let me choose ${s.amount === "many" ? "one or more" : "one"} of ${s.options?.length ? s.options.map((o) => w.q(o)).join(", ") : w.v(s.value)} with the question ${w.q(s.question)}${w.keep(s)}`,
    make: (s, b) => {
      const from = s.options?.length ? b.list(s.options) : b.whole(s.value);
      const of = b.sourceOf(s.value);
      b.out(s, `${A}choosefromlist`, { WFInput: from, WFChooseFromListActionPrompt: b.text(s.question), ...(s.amount === "many" ? { WFChooseFromListActionSelectMultiple: true } : {}) }, "Selected Item", s.options?.length ? "text" : of?.sort ?? "any", { many: s.amount === "many", ...(of?.day ? { day: true } : {}), ...(s.options?.length && s.options.every(isNumber) ? { digits: true } : {}) });
    },
  },
  menu: {
    group: "Talk", needs: ["question", "options"], hint: { options: "then one case per option, then end" }, present: true, acts: true,
    say: (s, w) => `Show a menu ${w.q(s.question)} with ${(s.options ?? []).map((o) => w.q(o)).join(", ")}`,
    make: (s, b) => b.open("menu", `${A}choosefrommenu`, { WFMenuPrompt: b.text(s.question), WFMenuItems: s.options ?? [] }),
  },
  case: {
    group: "Talk", needs: ["value"], hint: { value: "the option" }, acts: true,
    say: (s, w) => `For ${w.q(s.value)}`,
    make: (s, b) => b.middle(`${A}choosefrommenu`, { WFMenuItemTitle: s.value ?? "" }),
  },
  show: {
    group: "Talk", needs: ["text"], may: ["title"], acts: true, present: true,
    say: (s, w) => `Show ${w.q(s.title ? `${s.title}\n${s.text}` : s.text)}`,
    make: (s, b) => b.add(`${A}showresult`, { Text: b.text(s.title ? `${s.title}\n${s.text}` : s.text) }),
  },
  alert: {
    group: "Talk", needs: ["text"], may: ["title", "amount"], hint: { amount: "cancel: adds a Cancel button that stops it" }, acts: true, present: true,
    say: (s, w) => `Show an alert ${s.title ? `titled ${w.q(s.title)} ` : ""}that says ${w.q(s.text)}${s.amount === "cancel" ? ", with a Cancel button that stops here" : ""}`,
    make: (s, b) => b.add(`${A}alert`, { WFAlertActionMessage: b.text(s.text), ...(s.title ? { WFAlertActionTitle: b.text(s.title) } : {}), WFAlertActionCancelButtonShown: s.amount === "cancel" }),
  },
  notify: {
    group: "Talk", needs: ["text"], may: ["title"], acts: true,
    say: (s, w) => `Show the notification ${w.q(s.text)}${s.title ? ` titled ${w.q(s.title)}` : ""}`,
    make: (s, b) => b.add(`${A}notification`, { WFNotificationActionBody: b.text(s.text), ...(s.title ? { WFNotificationActionTitle: b.text(s.title) } : {}) }),
  },
  speak: {
    group: "Talk", needs: ["text"], may: ["to"], hint: { to: "its language, when it is not the phone's" }, acts: true,
    say: (s, w) => `Say ${w.q(s.text)} out loud${s.to ? ` in ${s.to}` : ""}`,
    make: (s, b) => b.add(`${A}speaktext`, { WFText: b.text(s.text), WFSpeakTextWait: true, ...(s.to ? { WFSpeakTextLanguage: voice(s.to)! } : {}) }),
  },
  dictate: {
    group: "Talk", gives: "text", present: true,
    say: (s, w) => `Write down what I say${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}dictatetext`, { WFDictateTextStopListening: "After Pause" }, "Dictated Text", "text"),
  },
  vibrate: { group: "Talk", acts: true, say: () => "Vibrate", make: (_s, b) => b.add(`${A}vibrate`, {}) },

  // ---- Working things out ----
  text: {
    group: "Work out", needs: ["text"], gives: "text",
    say: (s, w) => `Write the text ${w.q(s.text)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}gettext`, { WFTextActionText: b.text(s.text) }, "Text", "text"),
  },
  list: {
    group: "Work out", needs: ["options"], gives: { each: "text" },
    say: (s, w) => `Make a list of ${(s.options ?? []).map((o) => w.q(o)).join(", ")}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}list`, { WFItems: b.items(s.options ?? []) }, "List", "text", { many: true }),
  },
  math: {
    group: "Work out", needs: ["value"], may: ["amount"], hint: { value: "a sum like ({bill} + {tip}) / {people}", amount: "decimals" }, gives: "number",
    say: (s, w) => `Work out ${w.sum(s.value)}${s.amount === undefined ? "" : `, rounded to ${decimals(s.amount)}`}${w.keep(s)}`,
    make: (s, b) => b.math(s),
  },
  round: {
    group: "Work out", needs: ["value"], may: ["amount"], one: { amount: ["0", "1", "2", "3"] }, hint: { amount: "decimals" }, gives: "number",
    say: (s, w) => `Round ${w.v(s.value)} to ${decimals(s.amount)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}round`, { WFInput: b.whole(s.value), WFRoundTo: DECIMALS[Number(s.amount ?? 0)]!, WFRoundMode: "Normal" }, "Rounded Number", "number"),
  },
  random: {
    group: "Work out", needs: ["value"], hint: { value: "1-6" }, gives: "number",
    say: (s, w) => `Pick a random number from ${(s.value ?? "").replace(/\s*(?:-|to)\s*/, " to ")}${w.keep(s)}`,
    make: (s, b) => { const [from = "1", to = "10"] = (s.value ?? "").split(/\s*(?:-|to)\s*/); b.out(s, `${A}number.random`, { WFRandomNumberMinimum: b.loose(from, false, true), WFRandomNumberMaximum: b.loose(to, false, true) }, "Random Number", "number"); },
  },
  password: {
    group: "Work out", may: ["amount"], hint: { amount: "how long; default 16" }, gives: "text",
    say: (s, w) => `Make a random password of ${w.v(s.amount ?? "16")} letters, digits and signs${w.keep(s)}`,
    make: (s, b) => b.password(s),
  },
  count: {
    group: "Work out", needs: ["value"], may: ["unit"], one: { unit: ["items", "words", "characters", "lines"] }, gives: "number",
    say: (s, w) => `Count the ${s.unit ?? "items"} in ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}count`, { Input: b.whole(s.value), WFCountType: { words: "Words", characters: "Characters", lines: "Lines" }[s.unit ?? ""] ?? "Items" }, "Count", "number"),
  },
  replace: {
    group: "Work out", needs: ["text", "find"], may: ["with"], gives: "text",
    say: (s, w) => `In ${w.q(s.text)} replace ${w.q(s.find)} with ${s.with ? w.q(s.with) : "nothing"}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}text.replace`, { WFInput: b.token(s.text), WFReplaceTextFind: b.text(s.find), WFReplaceTextReplace: b.text(s.with ?? "") }, "Updated Text", "text"),
  },
  change_case: {
    group: "Work out", needs: ["text", "to"], one: { to: ["upper", "lower", "title"] }, gives: "text",
    say: (s, w) => `Change ${w.q(s.text)} to ${s.to === "title" ? "capitals at the start of each word" : `${s.to} case`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}text.changecase`, { text: b.token(s.text), WFCaseType: { upper: "UPPERCASE", lower: "lowercase", title: "Capitalize Every Word" }[s.to ?? ""] ?? "lowercase" }, "Updated Text", "text"),
  },
  split: {
    group: "Work out", needs: ["text"], may: ["with"], hint: { with: "lines, words or a separator" }, gives: { each: "text" },
    say: (s, w) => `Split ${w.q(s.text)} into ${!s.with || s.with === "lines" ? "lines" : s.with === "words" ? "words" : `parts at each ${w.q(s.with)}`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}text.split`, { text: b.whole(s.text), ...separator(s.with) }, "Split Text", "text", { many: true }),
  },
  join: {
    group: "Work out", needs: ["value"], may: ["with"], hint: { with: "lines, words or a separator" }, gives: "text",
    say: (s, w) => `Join ${w.v(s.value)} ${!s.with || s.with === "lines" ? "with each on its own line" : s.with === "words" ? "with spaces" : `with ${w.q(s.with)} between`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}text.combine`, { text: b.inWords(s.value), ...separator(s.with) }, "Combined Text", "text"),
  },
  pick_item: {
    group: "Work out", needs: ["value"], may: ["at"], hint: { at: "first, last, random or a number" }, gives: "any",
    say: (s, w) => `Take ${/^\d+$/.test(s.at ?? "") ? `item ${s.at}` : `${s.at === "random" ? "a" : "the"} ${s.at ?? "first"} item`} of ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getitemfromlist`, { WFInput: b.whole(s.value), ...({ last: { WFItemSpecifier: "Last Item" }, random: { WFItemSpecifier: "Random Item" } }[s.at ?? ""] ?? (/^\d+$/.test(s.at ?? "") ? { WFItemSpecifier: "Item At Index", WFItemIndex: s.at! } : { WFItemSpecifier: "First Item" })) }, "Item from List", b.sourceOf(s.value)?.sort ?? "any", { day: b.sourceOf(s.value)?.day ?? false }),
  },
  find: {
    group: "Work out", needs: ["value", "type"], one: { type: ["links", "numbers", "dates", "phone_numbers", "emails"] }, gives: "any",
    say: (s, w) => `Find the ${(s.type ?? "links").replace("_", " ")} in ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => {
      const type = s.type ?? "links";
      const asText = type === "links" || type === "phone_numbers" || type === "emails";
      b.out(s, A + DETAIL_ACTIONS[type]!, { WFInput: asText ? b.token(s.value) : b.whole(s.value) }, { links: "URLs", numbers: "Numbers", dates: "Dates", phone_numbers: "Phone Numbers", emails: "Email Addresses" }[type]!, ({ links: "link", numbers: "number", dates: "date" } as Record<string, Sort>)[type] ?? "text", { many: true });
    },
  },
  translate: {
    group: "Work out", needs: ["text", "to"], hint: { to: "a language" }, gives: "text",
    say: (s, w) => `Translate ${w.q(s.text)} into ${s.to}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}text.translate`, { WFInputText: b.token(s.text), WFSelectedLanguage: languageCode(s.to) ?? "en_US" }, "Translated Text", "text"),
  },
  add_time: {
    group: "Work out", needs: ["amount", "unit"], may: ["value"], one: { unit: UNITS }, hint: { value: "a date; default now", amount: "-2 goes back" }, gives: "date",
    say: (s, w) => `Take ${s.value ? w.v(s.value) : "the time now"} and ${(s.amount ?? "").startsWith("-") ? `go back ${s.amount!.slice(1)}` : `add ${w.v(s.amount)}`} ${plural(s.amount?.replace("-", ""), s.unit ?? "minutes")}${w.keep(s)}`,
    make: (s, b) => {
      const back = (s.amount ?? "").startsWith("-");
      b.out(s, `${A}adjustdate`, { WFDate: b.token(s.value ?? "{now}"), WFDuration: quantity(b.loose(back ? s.amount!.slice(1) : s.amount!, true), UNIT[(s.unit ?? "minutes") as keyof typeof UNIT]), WFAdjustOperation: back ? "Subtract" : "Add" }, "Adjusted Date", "date", { show: /minutes|hours|seconds/.test(s.unit ?? "minutes") ? AS.time : AS.day });
    },
  },
  time_between: {
    group: "Work out", needs: ["until"], may: ["value", "unit"], one: { unit: ["days", "minutes", "hours", "weeks", "months", "years", "seconds", "total"] }, hint: { until: "a date; one without a year is the next to come", value: "from; default now", unit: "total is written out, like 2 days, 3 hours" }, gives: "number",
    say: (s, w) => `Work out how ${s.unit === "total" ? "much time there is" : `many ${s.unit ?? "days"} there are`} from ${s.value ? w.v(s.value) : "now"} until ${isClock(s.until) ? "the next " : ""}${w.v(s.until)}${w.keep(s)}`,
    make: (s, b) => b.between(s),
  },
  set: {
    group: "Work out", needs: ["save_as", "value"], hint: { save_as: "gives a name a new value" }, acts: true,
    say: (s, w) => `Set ${w.v(`{${s.save_as}}`)} to ${w.v(s.value)}`,
    make: (s, b) => b.remember(s),
  },
  add_to: {
    group: "Work out", needs: ["save_as", "value"], hint: { save_as: "a list that grows" }, acts: true,
    say: (s, w) => `Add ${w.v(s.value)} to the list ${w.v(`{${s.save_as}}`)}`,
    make: (s, b) => b.remember(s, true),
  },

  // ---- Places and weather ----
  location: {
    group: "Places", gives: "place",
    say: (s, w) => `Get where I am now${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getcurrentlocation`, {}, "Current Location", "place"),
  },
  travel_time: {
    group: "Places", needs: ["to"], may: ["type"], one: { type: ["driving", "walking", "transit"] }, gives: "travel",
    say: (s, w) => `Get the ${s.type ?? "driving"} time to ${w.v(s.to)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}gettraveltime`, { WFDestination: b.whole(s.to), WFGetDirectionsActionMode: travel(s.type) }, "Travel Time", "travel"),
  },
  directions: {
    group: "Places", needs: ["to"], may: ["type", "app"], one: { type: ["driving", "walking", "transit"], app: Object.keys(MAP_APPS) }, acts: true, present: true,
    say: (s, w) => `Open ${s.type ?? "driving"} directions to ${w.v(s.to)}${s.app && s.app !== "apple_maps" ? ` in ${MAP_APPS[s.app]}` : ""}`,
    make: (s, b) => b.add(`${A}getdirections`, { WFDestination: b.whole(s.to), WFGetDirectionsActionMode: travel(s.type), ...(s.app && s.app !== "apple_maps" ? { WFGetDirectionsActionApp: MAP_APPS[s.app]! } : {}) }),
  },
  search_maps: {
    group: "Places", needs: ["text"], acts: true, present: true,
    say: (s, w) => `Search Maps for ${w.q(s.text)}`,
    make: (s, b) => b.add(`${A}searchmaps`, { WFInput: b.whole(s.text) }),
  },
  weather: {
    group: "Places", may: ["at", "to"], one: { at: ["now", "today", "tomorrow"] }, hint: { at: "today or tomorrow for a day's rain_chance, high and low", to: "a city; default where the phone is" }, gives: "weather",
    say: (s, w) => `Get ${s.at === "today" || s.at === "tomorrow" ? `the weather forecast for ${s.at}` : "the weather now"} ${s.to ? `in ${w.v(s.to)}` : "where I am"}${w.keep(s)}`,
    make: (s, b) => {
      const place = weatherPlace(s, b);
      if (s.at !== "today" && s.at !== "tomorrow") return b.out(s, `${A}weather.currentconditions`, place, "Weather Conditions", "weather");
      const days = b.out({}, `${A}weather.forecast`, { WFWeatherForecastType: "Daily", ...place }, "Weather Conditions", "weather", { many: true });
      return b.out(s, `${A}getitemfromlist`, { WFInput: b.attach(days.token), WFItemSpecifier: "Item At Index", WFItemIndex: s.at === "today" ? "1" : "2" }, "Item from List", "weather", { day: true });
    },
  },
  forecast: {
    group: "Places", may: ["type", "to"], one: { type: ["daily", "hourly"] }, hint: { type: "first item is today", to: "a city" }, gives: { each: "weather" },
    say: (s, w) => `Get the ${s.type ?? "daily"} weather forecast ${s.to ? `for ${w.v(s.to)}` : "where I am"}${w.keep(s)}`,
    make: (s, b) => { const place = weatherPlace(s, b); b.out(s, `${A}weather.forecast`, { WFWeatherForecastType: s.type === "hourly" ? "Hourly" : "Daily", ...place }, "Weather Conditions", "weather", { many: true, day: true }); },
  },

  // ---- Alarms, reminders, calendar, notes ----
  alarm: {
    group: "Plans", needs: ["at"], may: ["title"], acts: true,
    say: (s, w) => `Set an alarm for ${w.v(s.at)}${s.title ? ` called ${w.q(s.title)}` : ""}`,
    make: (s, b) => b.add("com.apple.mobiletimer-framework.MobileTimerIntents.MTCreateAlarmIntent", {
      dateComponents: b.token(s.at), ...(s.title ? { label: b.text(s.title), name: b.text(s.title) } : {}), repeatSchedule: { value: 0, displayString: "Never" }, AppIntentDescriptor: clockApp("CreateAlarmIntent"), ShowWhenRun: false,
    }),
  },
  timer: {
    group: "Plans", needs: ["amount"], may: ["unit"], one: { unit: ["minutes", "seconds", "hours"] }, acts: true,
    say: (s, w) => `Start a timer for ${w.v(s.amount)} ${plural(s.amount, s.unit ?? "minutes")}`,
    make: (s, b) => b.add(`${A}timer.start`, { WFDuration: quantity(b.loose(s.amount!, true), UNIT[(s.unit ?? "minutes") as keyof typeof UNIT]), AppIntentDescriptor: clockApp("INCreateTimerIntent") }),
  },
  reminder: {
    group: "Plans", needs: ["title"], may: ["at", "to", "text"], hint: { at: "when to alert", to: "a list by its name", text: "notes" }, acts: true,
    say: (s, w) => `Add the reminder ${w.q(s.title)}${s.to ? ` to my list ${w.q(s.to)}` : ""}${s.at ? ` that alerts me ${w.v(s.at)}` : ""}${s.text ? ` with the note ${w.q(s.text)}` : ""}`,
    make: (s, b) => { const list = s.to ? b.whole(s.to) : undefined; b.add(`${A}addnewreminder`, { WFCalendarItemTitle: b.text(s.title), ...(s.at ? { WFAlertEnabled: "Alert", WFAlertCustomTime: b.token(s.at) } : {}), ...(list ? { WFCalendarDescriptor: list } : {}), ...(s.text ? { WFCalendarItemNotes: b.text(s.text) } : {}) }); },
  },
  event: {
    group: "Plans", needs: ["title", "at"], may: ["until", "to", "text"], hint: { until: "default one hour later", to: "place", text: "notes" }, acts: true,
    say: (s, w) => `Add the calendar event ${w.q(s.title)} from ${w.v(s.at)} until ${w.v(s.until)}${s.to ? ` at ${w.v(s.to)}` : ""}${s.text ? ` with the note ${w.q(s.text)}` : ""}`,
    make: (s, b) => b.add(`${A}addnewevent`, { WFCalendarItemTitle: b.text(s.title), WFCalendarItemStartDate: b.token(s.at), WFCalendarItemEndDate: b.token(s.until), ...(s.to ? { WFCalendarItemLocation: b.text(s.to) } : {}), ...(s.text ? { WFCalendarItemNotes: b.text(s.text) } : {}), ShowWhenRun: false }),
  },
  events: {
    group: "Plans", may: ["at", "amount"], one: { at: ["today", "tomorrow", "any"] }, hint: { amount: "how many" }, gives: { each: "event" },
    say: (s, w) => `Get my next ${s.amount ?? "10"} calendar events${s.at === "any" ? "" : ` ${s.at ?? "today"}`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getupcomingevents`, { WFGetUpcomingItemCount: b.loose(s.amount ?? "10"), WFGetUpcomingItemCalendar: { IsAllCalendar: true }, ...(s.at === "any" ? {} : { WFDateSpecifier: s.at === "tomorrow" ? "Tomorrow" : "Today" }) }, "Upcoming Events", "event", { many: true }),
  },
  reminders: {
    group: "Plans", may: ["to", "amount"], hint: { to: "a list by its name: what is open in it", amount: "how many" }, gives: { each: "reminder" },
    say: (s, w) => (s.to ? `Get the ${s.amount === undefined ? "" : s.amount === "1" ? "next " : `next ${w.v(s.amount)} `}open reminder${s.amount === "1" ? "" : "s"} of my list ${w.q(s.to)}${w.keep(s)}` : `Get my next ${s.amount ?? "10"} reminders${w.keep(s)}`),
    make: (s, b) => {
      if (!s.to) return b.out(s, `${A}getupcomingreminders`, { WFGetUpcomingItemCount: b.loose(s.amount ?? "10") }, "Upcoming Reminders", "reminder", { many: true });
      // "Get Upcoming Reminders" goes by due dates, which a shopping list has none of.
      const only = (Property: string, Values: Plist) => ({ Operator: 4, Values, Removable: true, Property });
      const list = { Enumeration: { Value: b.isRef(s.to) ? b.whole(s.to) : s.to, WFSerializationType: "WFStringSubstitutableState" } };
      const open = b.out(s.amount === undefined ? s : {}, `${A}filter.reminders`, {
        WFContentItemFilter: { Value: { WFActionParameterFilterPrefix: 1, WFContentPredicateBoundedDate: false, WFActionParameterFilterTemplates: [only("List", list), only("Is Completed", { Bool: false })] }, WFSerializationType: "WFContentPredicateTableTemplate" },
        ...(s.amount === undefined ? {} : { WFContentItemSortProperty: "Due Date", WFContentItemSortOrder: "Oldest First" }),
      }, "Reminders", "reminder", { many: true });
      if (s.amount === undefined) return open;
      const first = s.amount === "1";
      return b.out(s, `${A}getitemfromlist`, { WFInput: b.attach(open.token), ...(first ? { WFItemSpecifier: "First Item" } : { WFItemSpecifier: "Items in Range", WFItemRangeStart: "1", WFItemRangeEnd: b.loose(s.amount, false, true) }) }, "Item from List", "reminder", { many: !first });
    },
  },
  complete_reminder: {
    group: "Plans", needs: ["value"], hint: { value: "one or more of reminders, ticked off" }, acts: true,
    say: (s, w) => `Mark ${w.v(s.value)} as completed`,
    make: (s, b) => {
      const tick = (one: Plist) => b.add(`${A}setters.reminders`, { Mode: "Set", WFContentItemPropertyName: "Is Completed", WFInput: one, WFReminderContentItemIsCompleted: 1 });
      if (!b.sourceOf(s.value)?.many) return tick(b.whole(s.value));
      b.open("each", `${A}repeat.each`, { WFInput: b.whole(s.value) }, "reminder");
      tick(b.whole("{item}"));
      return b.close();
    },
  },
  note: {
    group: "Plans", needs: ["text"], may: ["title"], hint: { title: "adds to the note of that name, or makes it" }, acts: true,
    say: (s, w) => (s.title ? `Add ${w.q(s.text)} to my note ${w.q(s.title)}, or make that note if there is none` : `Make a note with ${w.q(s.text)}`),
    make: (s, b) => {
      const app = (intent: string) => ({ TeamIdentifier: "0000000000", BundleIdentifier: "com.apple.mobilenotes", Name: "Notes", AppIntentIdentifier: intent });
      const words = b.token(s.text);
      const create = (name?: Plist) => b.add("com.apple.mobilenotes.SharingExtension", { WFCreateNoteInput: words, ...(name ? { name } : {}), AppIntentDescriptor: app("CreateNoteLinkAction"), OpenWhenRun: false });
      if (!s.title) return create();
      // The name must be the same: with "contains" a line for "Water" could land in "Water bill".
      const title = b.text(s.title);
      const named = { Operator: 4, Values: { Unit: { Value: 4, WFSerializationType: "WFCalendarUnitSubstitutableState" }, String: title }, Removable: true, Property: "Name" };
      const found = b.attach(b.out({}, `${A}filter.notes`, {
        WFContentItemFilter: { Value: { WFActionParameterFilterPrefix: 1, WFContentPredicateBoundedDate: false, WFActionParameterFilterTemplates: [named] }, WFSerializationType: "WFContentPredicateTableTemplate" },
        WFContentItemLimitEnabled: true, WFContentItemLimitNumber: 1,
      }, "Notes", "any").token);
      b.open("if", `${A}conditional`, { WFInput: { Type: "Variable", Variable: found }, WFCondition: COMPARE.has_value.code });
      b.add(`${A}appendnote`, { WFNote: found, WFInput: words, AppIntentDescriptor: app("AppendToNoteLinkAction") });
      b.middle(`${A}conditional`, {});
      create(title);
      b.close();
    },
  },
  log: {
    group: "Plans", needs: ["text", "title"], hint: { title: "file name; each run adds a line to it" }, acts: true,
    say: (s, w) => `Add the line ${w.q(s.text)} to the file ${w.q(textFile(s.title))} in my Shortcuts folder`,
    make: (s, b) => b.add(`${A}file.append`, { WFInput: b.token(s.text), WFFilePath: b.text(textFile(s.title)), WFAppendOnNewLine: true }),
  },
  // Kept as small files in the Shortcuts folder, as shared shortcuts do it: that works on every iPhone.
  save_value: {
    group: "Plans", needs: ["title", "value"], hint: { title: "a name to find it by", value: "kept for the next run" }, acts: true,
    say: (s, w) => `Save ${w.q(s.value)} as the file ${w.q(textFile(s.title))} in my Shortcuts folder and replace the old one`,
    make: (s, b) => {
      const words = b.attach(b.out({}, `${A}gettext`, { WFTextActionText: b.text(s.value) }, "Text", "text").token);
      b.add(`${A}documentpicker.save`, { WFInput: words, WFAskWhereToSave: false, WFFileDestinationPath: b.text(textFile(s.title)), WFSaveFileOverwrite: true });
    },
  },
  load_value: {
    group: "Plans", needs: ["title"], may: ["value"], hint: { title: "the same name", value: "what it is the first time" }, gives: "text",
    say: (s, w) => `Get the text of the file ${w.q(textFile(s.title))} in my Shortcuts folder${s.value === undefined ? "" : `, or ${w.q(s.value)} when there is no such file`}${w.keep(s)}`,
    make: (s, b) => {
      const file = b.attach(b.out({}, `${A}documentpicker.open`, { WFGetFilePath: b.text(textFile(s.title)), WFFileErrorIfNotFound: false }, "File", "file").token);
      const read = (as: { save_as?: string }) => b.out(as, `${A}detect.text`, { WFInput: file }, "Text", "text");
      if (s.value === undefined) return read(s);
      b.open("if", `${A}conditional`, { WFInput: { Type: "Variable", Variable: file }, WFCondition: COMPARE.has_value.code });
      read({});
      b.middle(`${A}conditional`, {});
      b.out({}, `${A}gettext`, { WFTextActionText: b.text(s.value) }, "Text", "text");
      b.closeAs(s, "text", { digits: isNumber(s.value) });
    },
  },
  log_health: {
    group: "Plans", needs: ["type", "amount"], one: { type: Object.keys(HEALTH) }, hint: { amount: "water in mL, caffeine in mg, calories in kcal, the rest in g" }, acts: true,
    say: (s, w) => `Log ${w.v(s.amount)} ${HEALTH[(s.type ?? "water") as keyof typeof HEALTH][1]} of ${s.type ?? "water"} in Health`,
    make: (s, b) => { const [type, unit] = HEALTH[(s.type ?? "water") as keyof typeof HEALTH]; b.add(`${A}health.quantity.log`, { WFQuantitySampleType: type, WFQuantitySampleQuantity: quantity(b.loose(s.amount!, true), unit) }); },
  },

  health_today: {
    group: "Plans", may: ["type"], one: { type: Object.keys(COUNTED) }, gives: "number",
    say: (s, w) => `Get the sum of my ${(s.type ?? "steps").replace("_", " ")} of today from Health, as a whole number${w.keep(s)}`,
    make: (s, b) => {
      const [type, unit] = COUNTED[(s.type ?? "steps") as keyof typeof COUNTED] as readonly [string, string?];
      const only = (Property: string, Operator: number, Values: Plist, Removable = false) => ({ Property, Operator, Values, Removable, Bounded: true });
      const found = b.out({}, `${A}filter.health.quantity`, {
        WFContentItemFilter: {
          Value: { WFActionParameterFilterPrefix: 1, WFContentPredicateBoundedDate: false, WFActionParameterFilterTemplates: [only("Type", 4, { Enumeration: { Value: type, WFSerializationType: "WFStringSubstitutableState" } }), only("Start Date", 1002, { Unit: 16, Number: "7" })] },
          WFSerializationType: "WFContentPredicateTableTemplate",
        },
        // An iPhone and a watch both count: Health puts them together when it groups, and a plain sum has every step twice.
        WFHKSampleFilteringGroupBy: "Day", WFHKSampleFilteringFillMissing: false, ...(unit ? { WFHKSampleFilteringUnit: unit } : {}),
      }, "Health Samples", "any", { many: true });
      const sum = b.out({}, `${A}statistics`, { Input: b.attach(found.token), WFStatisticsOperation: "Sum" }, "Statistics", "number");
      b.out(s, `${A}round`, { WFInput: b.attach(sum.token), WFRoundTo: DECIMALS[0], WFRoundMode: "Normal" }, "Rounded Number", "number");
    },
  },

  // ---- People ----
  pick_contact: {
    group: "People", may: ["amount"], hint: { amount: "many" }, gives: "contact", present: true,
    say: (s, w) => `Let me pick ${s.amount === "many" ? "people" : "a person"} from my contacts${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}selectcontacts`, s.amount === "many" ? { WFSelectMultiple: true } : {}, "Contacts", "contact", { many: s.amount === "many" }),
  },
  message: {
    group: "People", needs: ["text"], may: ["to", "value"], hint: { to: "a name, asked once when it is added, or {a picked contact}; never a number", value: "a photo or file to go with it" }, acts: true, sends: true,
    say: (s, w) => `Send the message ${w.q(s.text)}${s.value ? ` with ${w.v(s.value)}` : ""}${s.to ? ` to ${w.v(s.to)}` : ", asking me who it is for"}`,
    make: (s, b) => {
      const at = b.add(`${A}sendmessage`, {
        WFSendMessageContent: b.text(withThing(s)), ...(b.isRef(s.to) ? { WFSendMessageActionRecipients: b.whole(s.to) } : {}),
        IntentAppDefinition: { BundleIdentifier: "com.apple.MobileSMS", Name: "Messages", TeamIdentifier: "0000000000" }, ShowWhenRun: false,
      });
      if (s.to && !b.isRef(s.to)) b.askWho(at, "WFSendMessageActionRecipients", s.to, `the message "${plainStart(s.text)}"`);
    },
  },
  call: {
    group: "People", needs: ["to"], hint: { to: "a name, asked once when it is added" }, acts: true, sends: true, present: true,
    say: (s, w) => `Call ${w.v(s.to)}`,
    make: (s, b) => {
      const at = b.add("com.apple.mobilephone.call", {
        ...(b.isRef(s.to) ? { WFCallContact: b.whole(s.to) } : {}),
        IntentAppDefinition: { TeamIdentifier: "0000000000", BundleIdentifier: "com.apple.InCallService", Name: "Phone", ExtensionBundleIdentifier: "com.apple.TelephonyUtilities.PhoneIntentHandler" },
      });
      if (!b.isRef(s.to)) b.askWho(at, "WFCallContact", s.to ?? "them", "the call");
    },
  },
  email: {
    group: "People", needs: ["text"], may: ["title", "to", "value"], hint: { title: "subject", to: "whose address, asked once when it is added; it opens ready to send", value: "a photo or file" }, acts: true, sends: true, present: true,
    say: (s, w) => `Write an email${s.to ? ` to ${w.v(s.to)}` : ""}${s.title ? ` with the subject ${w.q(s.title)}` : ""} that says ${w.q(s.text)}${s.value ? ` with ${w.v(s.value)}` : ""} and show it to me before it is sent`,
    make: (s, b) => b.add(`${A}sendemail`, { WFSendEmailActionInputAttachments: b.token(withThing(s)), ...(b.isRef(s.to) ? { WFSendEmailActionToRecipients: b.whole(s.to) } : {}), ...(s.title ? { WFSendEmailActionSubject: b.text(s.title) } : {}), WFSendEmailActionShowComposeSheet: true }),
  },
  share: {
    group: "People", needs: ["value"], acts: true, sends: true, present: true,
    say: (s, w) => `Open the Share menu with ${w.v(s.value)}`,
    make: (s, b) => b.add(`${A}share`, { WFInput: b.whole(s.value) }),
  },
  copy: {
    group: "People", needs: ["value"], acts: true,
    say: (s, w) => `Copy ${w.v(s.value)} to the clipboard`,
    make: (s, b) => b.add(`${A}setclipboard`, { WFInput: b.whole(s.value) }),
  },

  // ---- Apps and the web ----
  open_app: {
    group: "Apps", needs: ["app"], acts: true, present: true,
    say: (s) => `Open the ${s.app} app`,
    make: (s, b) => {
      const known = appId(s.app);
      const at = b.add(`${A}openapp`, known ? { WFAppIdentifier: known.id, WFSelectedApp: { BundleIdentifier: known.id, Name: known.name, TeamIdentifier: "0000000000" } } : {});
      if (!known) b.askOnce(at, "WFAppIdentifier", `Which app is ${s.app}?`, `choose the ${s.app} app`);
    },
  },
  open_link: {
    group: "Apps", needs: ["url"], acts: true, present: true,
    say: (s, w) => `Open ${w.v(s.url)}`,
    make: (s, b) => b.add(`${A}openurl`, { WFInput: b.isRef(s.url) ? b.whole(s.url) : b.address(s.url) }),
  },
  search_web: {
    group: "Apps", needs: ["text"], acts: true, present: true,
    say: (s, w) => `Search the web for ${w.q(s.text)}`,
    make: (s, b) => b.add(`${A}searchweb`, { WFInputText: b.token(s.text) }),
  },
  page_text: {
    group: "Apps", needs: ["url"], gives: "text", sends: true,
    say: (s, w) => `Get the text of the web page at ${w.v(s.url)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getwebpagecontents`, { WFInput: refs(s.url).length ? b.address(s.url) : b.token(s.url) }, "Contents of Web Page", "text"),
  },
  get_data: {
    group: "Apps", needs: ["url"], may: ["value"], hint: { url: "an address you know works and answers JSON", value: "which part, like rates.EUR, or results.1.name for the first of a list" }, gives: "data", sends: true,
    say: (s, w) => `Get the data at ${w.v(s.url)}${s.value ? ` and take ${w.q(s.value)} from it` : ""}${w.keep(s)}`,
    make: (s, b) => {
      const url = b.address(s.url);
      if (!s.value) return b.out(s, `${A}downloadurl`, { WFURL: url }, "Contents of URL", "data");
      const from = b.out({}, `${A}downloadurl`, { WFURL: url }, "Contents of URL", "data");
      return b.out(s, `${A}getvalueforkey`, { WFInput: b.attach(from.token), WFDictionaryKey: b.text(s.value) }, "Dictionary Value", "any");
    },
  },
  news: {
    group: "Apps", may: ["text", "url", "amount"], hint: { text: "a topic; without one the top headlines", url: "or an RSS feed", amount: "how many; default 5" }, gives: { each: "article" }, sends: true,
    say: (s, w) => `Get the ${s.amount === undefined || s.amount === "5" ? "5" : w.v(s.amount)} latest articles from the RSS feed ${w.v(s.url)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}rss`, { WFRSSFeedURL: b.address(s.url), WFRSSItemQuantity: b.loose(s.amount ?? "5") }, "Items from RSS Feed", "article", { many: true }),
  },
  ai: {
    group: "Apps", needs: ["text"], hint: { text: "what Apple Intelligence should write, with the values it needs" }, gives: "text",
    say: (s, w) => `Ask Apple Intelligence ${w.q(s.text)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}askllm`, { WFLLMPrompt: b.text(s.text), WFGenerativeResultType: "Text" }, "Response", "text"),
  },

  // ---- The phone itself ----
  volume: {
    group: "Phone", needs: ["amount"], hint: { amount: "percent" }, acts: true,
    say: (s, w) => `Set the volume to ${w.v(s.amount)} percent`,
    make: (s, b) => b.add(`${A}setvolume`, { WFVolume: b.percent(s.amount!) }),
  },
  brightness: {
    group: "Phone", needs: ["amount"], hint: { amount: "percent" }, acts: true,
    say: (s, w) => `Set the brightness to ${w.v(s.amount)} percent`,
    make: (s, b) => b.add(`${A}setbrightness`, { WFBrightness: b.percent(s.amount!) }),
  },
  do_not_disturb: {
    group: "Phone", may: ["on", "until"], one: { on: ["on", "off"] }, hint: { until: "a time" }, acts: true,
    say: (s, w) => `${switchWords("Do Not Disturb")(s)}${s.until && s.on !== "off" ? ` until ${w.v(s.until)}` : ""}`,
    make: (s, b) => b.add(`${A}dnd.set`, { Enabled: s.on === "off" ? 0 : 1, ...(s.until && s.on !== "off" ? { AssertionType: "Time", Time: b.token(s.until) } : {}) }),
  },
  flashlight: {
    group: "Phone", may: ["on"], one: onOff, acts: true, say: switchWords("the flashlight"),
    make: (s, b) => b.add(`${A}flashlight`, s.on === "toggle" ? { operation: "toggle" } : { state: s.on === "off" ? 0 : 1 }),
  },
  dark_mode: {
    group: "Phone", may: ["on"], one: onOff, acts: true, say: switchWords("Dark Mode"),
    make: (s, b) => b.add(`${A}appearance`, s.on === "toggle" ? { operation: "toggle" } : { style: s.on === "off" ? "light" : "dark" }),
  },
  low_power: radio("Low Power Mode", `${A}lowpowermode.set`),
  airplane: radio("Airplane Mode", `${A}airplanemode.set`),
  wifi: radio("Wi-Fi", `${A}wifi.set`),
  bluetooth: radio("Bluetooth", `${A}bluetooth.set`),
  mobile_data: radio("mobile data", `${A}cellulardata.set`),
  orientation_lock: {
    group: "Phone", may: ["on"], one: onOff, acts: true, say: switchWords("the orientation lock"),
    make: (s, b) => b.add(`${A}orientationlock.set`, s.on === "toggle" ? {} : { ...(s.on === "off" ? { OnValue: 0 } : {}), operation: "set" }),
  },
  silent_mode: {
    group: "Phone", may: ["on"], one: onOff, acts: true, say: switchWords("Silent Mode"),
    make: (s, b) => b.add("com.apple.ShortcutsActions.SetSilentModeAction", { ...(s.on === "toggle" ? { operation: "toggle" } : s.on === "off" ? { state: 0 } : {}), AppIntentDescriptor: shortcutsApp("SetSilentModeAction") }),
  },
  night_shift: plainSwitch("Night Shift", `${A}nightshift.set`),
  hotspot: plainSwitch("the Personal Hotspot", `${A}personalhotspot.set`),
  music: {
    group: "Phone", may: ["on", "title"], one: { on: ["play", "pause", "toggle", "next", "previous"] }, hint: { on: "play carries on with what was playing", title: "a playlist in Apple Music by its exact name" }, acts: true,
    say: (s, w) => (s.on === "toggle" ? "Play or pause the music" : s.on === "pause" ? "Pause the music" : s.on === "next" || s.on === "previous" ? `Skip to the ${s.on} song` : s.title ? `Play the playlist ${w.q(s.title)} in Apple Music` : "Play the music"),
    make: (s, b) => {
      if (s.on === "next") return b.add(`${A}skipforward`, {});
      if (s.on === "previous") return b.add(`${A}skipback`, { WFSkipBackBehavior: "Previous Song" });
      if (!s.title || s.on === "pause" || s.on === "toggle") return b.add(`${A}pausemusic`, { WFPlayPauseBehavior: { toggle: "Play/Pause", pause: "Pause" }[s.on ?? ""] ?? "Play" });
      const list = b.out({}, `${A}get.playlist`, { WFPlaylistName: b.isRef(s.title) ? b.whole(s.title) : s.title }, "Playlist", "any");
      return b.add(`${A}playmusic`, { WFMediaItems: b.attach(list.token) });
    },
  },
  current_song: {
    group: "Phone", about: "what plays in Apple's Music app", gives: "song",
    say: (s, w) => `Get the song that is playing in the Music app${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getcurrentsong`, {}, "Current Song", "song"),
  },
  recognize_song: {
    group: "Phone", about: "listens like Shazam", gives: "heard",
    say: (s, w) => `Recognize the music that is playing around me${w.keep(s)}`,
    make: (s, b) => b.out(s, "com.apple.musicrecognition.RecognizeMusicIntent", {
      AppIntentDescriptor: { TeamIdentifier: "4GWDBCF5A4", BundleIdentifier: "com.apple.musicrecognition", Name: "Music Recognition", AppIntentIdentifier: "RecognizeMusicIntent" }, addToLibrary: false, errorIfNotRecognized: true,
    }, "Shazam Media", "heard"),
  },
  home_screen: { group: "Phone", about: "leaves the open app", acts: true, say: () => "Go to the Home Screen", make: (_s, b) => b.add(`${A}returntohomescreen`, {}) },
  battery: {
    group: "Phone", gives: "number",
    say: (s, w) => `Get the battery level${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}getbatterylevel`, {}, "Battery Level", "number"),
  },
  play_sound: { group: "Phone", acts: true, say: () => "Play a sound", make: (_s, b) => b.add(`${A}playsound`, {}) },
  lock: { group: "Phone", acts: true, say: () => "Lock the screen", make: (_s, b) => b.add(`${A}lockscreen`, {}) },
  wait: {
    group: "Phone", needs: ["amount"], hint: { amount: "seconds" }, acts: true,
    say: (s, w) => `Wait ${w.v(s.amount)} ${plural(s.amount, "seconds")}`,
    make: (s, b) => b.add(`${A}delay`, { WFDelayTime: b.loose(s.amount!) }),
  },

  // ---- Photos and files ----
  take_photo: {
    group: "Photos", may: ["to", "type"], one: { to: ["back", "front"], type: ["photo", "video"] }, gives: "photo", present: true,
    say: (s, w) => `Take a ${s.type ?? "photo"}${s.to ? ` with the ${s.to} camera` : ""}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}${s.type === "video" ? "takevideo" : "takephoto"}`, s.to ? { WFCameraCaptureDevice: s.to === "front" ? "Front" : "Back" } : {}, s.type === "video" ? "Taken Video" : "Photo", "photo"),
  },
  pick_photo: {
    group: "Photos", may: ["amount", "type"], one: { type: ["photo", "video"] }, hint: { amount: "many" }, gives: "photo", present: true,
    say: (s, w) => `Let me pick ${s.amount === "many" ? `${s.type ?? "photo"}s` : `a ${s.type ?? "photo"}`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}selectphoto`, { ...(s.amount === "many" ? { WFSelectMultiplePhotos: true } : {}), ...(s.type ? { WFPhotoPickerTypes: s.type === "video" ? ["Videos"] : ["Images", "Live Photos"] } : {}) }, "Photos", "photo", { many: s.amount === "many" }),
  },
  last_photo: {
    group: "Photos", may: ["amount", "type"], one: { type: ["photo", "screenshot", "video"] }, hint: { amount: "how many" }, gives: "photo",
    say: (s, w) => `Get my last ${s.amount && s.amount !== "1" ? `${w.v(s.amount)} ${s.type ?? "photo"}s` : s.type ?? "photo"}${w.keep(s)}`,
    make: (s, b) => {
      const [id, name] = ({ screenshot: ["getlastscreenshot", "Latest Screenshots"], video: ["getlastvideo", "Latest Videos"] } as const)[s.type ?? ""] ?? ["getlastphoto", "Latest Photos"];
      const several = !!s.amount && s.amount !== "1";
      return b.out(s, `${A}${id}`, several ? { WFGetLatestPhotoCount: b.loose(s.amount!) } : {}, name, "photo", { many: several });
    },
  },
  screenshot: {
    group: "Photos", gives: "photo",
    say: (s, w) => `Take a screenshot${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}takescreenshot`, {}, "Screenshot", "photo"),
  },
  save_photo: {
    group: "Photos", needs: ["value"], may: ["to"], hint: { to: "an album that is in Photos already" }, acts: true,
    say: (s, w) => `Save ${w.v(s.value)} to ${s.to ? `the album ${w.q(s.to)} in ` : ""}Photos`,
    make: (s, b) => b.add(`${A}savetocameraroll`, { WFInput: b.whole(s.value), ...(s.to ? { WFCameraRollSelectedGroup: s.to } : {}) }),
  },
  delete_photos: {
    group: "Photos", needs: ["value"], acts: true, present: true,
    say: (s, w) => `Delete ${w.v(s.value)} from Photos`,
    make: (s, b) => b.add(`${A}deletephotos`, { photos: b.whole(s.value) }),
  },
  resize_photo: {
    group: "Photos", needs: ["value", "amount"], hint: { amount: "width in pixels, or 50%" }, gives: "photo",
    say: (s, w) => `Resize ${w.v(s.value)} to ${/%$/.test(s.amount ?? "") ? `${s.amount} of its size` : `${w.v(s.amount)} pixels wide`}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}image.resize`, { WFImage: b.whole(s.value), ...(/%$/.test(s.amount ?? "") ? { WFImageResizeKey: "Percentage", WFImageResizePercentage: s.amount!.replace(/\s*%$/, "") } : { WFImageResizeWidth: b.loose(s.amount!, false, true) }) }, "Resized Image", "photo", { many: b.sourceOf(s.value)?.many ?? false }),
  },
  convert_photo: {
    group: "Photos", needs: ["value"], may: ["to"], one: { to: ["jpeg", "png", "heif"] }, gives: "photo",
    say: (s, w) => `Convert ${w.v(s.value)} to ${(s.to ?? "jpeg").toUpperCase()}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}image.convert`, { WFInput: b.whole(s.value), WFImageFormat: (s.to ?? "jpeg").toUpperCase() }, "Converted Image", "photo", { many: b.sourceOf(s.value)?.many ?? false }),
  },
  combine_photos: {
    group: "Photos", needs: ["value"], may: ["to"], one: { to: ["side_by_side", "stacked", "grid"] }, gives: "photo",
    say: (s, w) => `Combine ${w.v(s.value)} into one picture, ${{ stacked: "one below the other", grid: "in a grid" }[s.to ?? ""] ?? "side by side"}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}image.combine`, { WFInput: b.whole(s.value), WFImageCombineMode: { stacked: "Vertically", grid: "In a Grid" }[s.to ?? ""] ?? "Horizontally" }, "Combined Image", "photo"),
  },
  make_gif: {
    group: "Photos", needs: ["value"], gives: "photo",
    say: (s, w) => `Make a GIF of ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}makegif`, { WFInput: b.whole(s.value), WFMakeGIFActionLoopEnabled: true, WFMakeGIFActionAutoSize: true }, "GIF", "photo"),
  },
  remove_background: {
    group: "Photos", needs: ["value"], gives: "photo",
    say: (s, w) => `Remove the background from ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}image.removebackground`, { WFInput: b.whole(s.value) }, "Image Without Background", "photo", { many: b.sourceOf(s.value)?.many ?? false }),
  },
  photo_text: {
    group: "Photos", needs: ["value"], gives: "text",
    say: (s, w) => `Read the text in ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}extracttextfromimage`, { WFImage: b.whole(s.value) }, "Text from Image", "text"),
  },
  make_pdf: {
    group: "Photos", needs: ["value"], gives: "file",
    say: (s, w) => `Make a PDF of ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}makepdf`, { WFInput: b.whole(s.value) }, "PDF", "file"),
  },
  pdf_text: {
    group: "Photos", needs: ["value"], gives: "text",
    say: (s, w) => `Get the text of the PDF ${w.v(s.value)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}gettextfrompdf`, { WFInput: b.whole(s.value) }, "Text", "text"),
  },
  record: {
    group: "Photos", gives: "file", present: true,
    say: (s, w) => `Record sound until I tap stop${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}recordaudio`, { WFRecordingStart: "Immediately" }, "Recorded Audio", "file"),
  },
  transcribe: {
    group: "Photos", needs: ["value"], hint: { value: "a recording" }, gives: "text",
    say: (s, w) => `Turn the speech in ${w.v(s.value)} into text${w.keep(s)}`,
    make: (s, b) => b.out(s, "com.apple.ShortcutsActions.TranscribeAudioAction", { audioFile: b.whole(s.value), AppIntentDescriptor: shortcutsApp("TranscribeAudioAction") }, "Transcribe Audio", "text"),
  },
  qr_code: {
    group: "Photos", needs: ["text"], hint: { text: "the link or words in it" }, gives: "photo",
    say: (s, w) => `Make a QR code of ${w.q(s.text)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}generatebarcode`, { WFText: b.token(s.text) }, "QR Code", "photo"),
  },
  scan_code: {
    group: "Photos", gives: "text", present: true,
    say: (s, w) => `Scan a QR code or barcode${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}scanbarcode`, {}, "QR/Barcode", "text"),
  },
  pick_file: {
    group: "Photos", gives: "file", present: true,
    say: (s, w) => `Let me pick a file${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}file.select`, {}, "File", "file"),
  },
  rename: {
    group: "Photos", needs: ["value", "title"], hint: { title: "the new name" }, gives: "file",
    say: (s, w) => `Name ${w.v(s.value)} ${w.q(s.title)}${w.keep(s)}`,
    make: (s, b) => b.out(s, `${A}setitemname`, { WFInput: b.whole(s.value), WFName: b.text(s.title) }, "Renamed Item", b.sourceOf(s.value)?.sort ?? "file"),
  },
  save_file: {
    group: "Photos", needs: ["value"], may: ["title"], hint: { value: "it asks where", title: "its name" }, acts: true, present: true,
    say: (s, w) => `Save ${w.v(s.value)} in Files, asking me where`,
    make: (s, b) => b.add(`${A}documentpicker.save`, { WFInput: b.whole(s.value), WFAskWhereToSave: true }),
  },
  preview: {
    group: "Photos", needs: ["value"], hint: { value: "shows a picture or file" }, acts: true, present: true,
    say: (s, w) => `Show ${w.v(s.value)} full screen`,
    make: (s, b) => b.add(`${A}previewdocument`, { WFInput: b.whole(s.value) }),
  },

  // ---- Order of steps ----
  if: {
    group: "Flow", needs: ["value", "is"], may: ["than"], one: { is: Object.keys(COMPARE) }, hint: { than: "then steps, else, steps, end" }, acts: true,
    say: (s, w) => { const c = COMPARE[(s.is ?? "is") as Compare]; return `If ${w.v(s.value)} ${c.say}${"alone" in c ? "" : ` ${/^[-\d{]/.test(s.than ?? "") ? w.v(s.than) : w.q(s.than)}`}`; },
    make: (s, b) => b.when(s),
  },
  else: { group: "Flow", acts: true, say: () => "Otherwise", make: (_s, b) => b.middle(`${A}conditional`, {}) },
  repeat: {
    group: "Flow", needs: ["amount"], hint: { amount: "times, then steps, end" }, acts: true,
    say: (s, w) => `Repeat ${w.v(s.amount)} times`,
    make: (s, b) => b.open("loop", `${A}repeat.count`, { WFRepeatCount: b.loose(s.amount!) }),
  },
  for_each: {
    group: "Flow", needs: ["value"], may: ["save_as"], hint: { value: "a list, then steps with {item}, end", save_as: "another name for {item}" }, acts: true,
    say: (s, w) => `For each ${s.save_as ? label(s.save_as) : "item"} in ${w.v(s.value)}`,
    make: (s, b) => b.open("each", `${A}repeat.each`, { WFInput: b.whole(s.value) }, b.sourceOf(s.value)?.sort, s.save_as),
  },
  end: { group: "Flow", acts: true, say: () => "End", make: (_s, b) => b.close() },
  stop: { group: "Flow", acts: true, say: () => "Stop the shortcut", make: (_s, b) => b.add(`${A}exit`, {}) },
  other: {
    group: "Flow", needs: ["text"], hint: { text: "only for something no step here can do; then no file is made, only words to paste" }, acts: true,
    say: (s, w) => w.q(s.text).replace(/^["“]|["”.]+$/g, ""),
    make: () => { throw new Error("no file can hold this step"); },
  },
  setup: {
    group: "Flow", needs: ["question", "save_as"], may: ["type", "value"], one: { type: ["text", "number"] }, hint: { question: "asked once when the shortcut is added: home address, own number, a key", value: "first answer" }, gives: "text",
    say: (s, w) => `Add a ${s.type === "number" ? "number" : "text"}${s.value ? ` with ${w.q(s.value)} in it` : ""} that I fill in myself with my answer to ${w.q(s.question)}${w.keep(s)}`,
    make: (s, b) => {
      const number = s.type === "number";
      b.out(s, number ? `${A}number` : `${A}gettext`, number ? { WFNumberActionNumber: s.value ?? "0" } : { WFTextActionText: s.value ?? "" }, number ? "Number" : "Text", number ? "number" : "text");
      b.askOnce(b.lastIndex, number ? "WFNumberActionNumber" : "WFTextActionText", s.question!, `answer "${s.question}"`, s.value);
    },
  },
};
KINDS.ask!.gives = "text";
KINDS.choose!.gives = "any";

/** Headlines that open without an account, and a search over all papers for a topic. */
export const HEADLINES = "https://feeds.bbci.co.uk/news/rss.xml";
export const newsAbout = (topic: string | undefined): string => (topic ? `https://news.google.com/rss/search?q=${topic.split(/(\{[^{}]+\})/).map((t) => (t.startsWith("{") ? t : encodeURIComponent(t))).join("")}` : HEADLINES);
/** Lines, words, or a separator of its own. */
function separator(by: string | undefined): { [key: string]: Plist } {
  if (!by || by === "lines") return { WFTextSeparator: "New Lines" };
  return by === "words" ? { WFTextSeparator: "Spaces" } : { WFTextSeparator: "Custom", WFTextCustomSeparator: by };
}
/** Where the weather is asked for: here, or a place written as text, which the phone looks up. */
const weatherPlace = (s: Step, b: Build): { [key: string]: Plist } => ({ WFWeatherCustomLocation: s.to ? b.whole(s.to) : { isCurrentLocation: true } });
const travel = (type: string | undefined) => ({ walking: "Walking", transit: "Transit" }[type ?? ""] ?? "Driving");
const clockApp = (intent: string): Plist => ({ TeamIdentifier: "0000000000", BundleIdentifier: "com.apple.mobiletimer", AppIntentIdentifier: intent, Name: "Clock" });
const textFile = (name: string | undefined) => `${(name ?? "Log").replace(/\.txt$/i, "").replace(/[/\\:]+/g, " ").trim() || "Log"}.txt`;
/** What goes with a message stands on a line below its words, as in shared shortcuts. */
const withThing = (s: Step) => (s.value ? `${s.text}\n${s.value}` : s.text);
const plainStart = (text: string | undefined) => { const t = (text ?? "").replace(/\{[^{}]*\}/g, "…").replace(/\s+/g, " ").trim(); return t.length > 40 ? `${t.slice(0, 38)}…` : t; };

/** One step as the model reads it: "ask(question, type? = text|number)→", the arrow for a result save_as can name. */
export const howWritten = (name: string): string => name + written(name);
function written(name: string): string {
  const k = KINDS[name]!;
  const field = (f: Field, optional: boolean) => {
    const values = k.one?.[f]?.length ? k.one[f]!.join("|") : k.hint?.[f];
    const extra = k.one?.[f]?.length && k.hint?.[f] ? `; ${k.hint[f]}` : "";
    return `${f}${optional ? "?" : ""}${values ? ` = ${values}${extra}` : ""}`;
  };
  const fields = [...(k.needs ?? []).map((f) => field(f, false)), ...(k.may ?? []).map((f) => field(f, true))].join(", ");
  return `${fields || k.about ? `(${fields || k.about})` : ""}${k.gives ? "→" : ""}`;
}
/** Steps in a row that take the same stand together: "share,copy(value)". */
function together(names: string[], takes: (name: string) => string, comma: string, between: string): string {
  const out: { names: string[]; takes: string }[] = [];
  for (const name of names) {
    const own = takes(name), last = out.at(-1);
    if (last && own.startsWith("(") && last.takes === own) last.names.push(name); else out.push({ names: [name], takes: own });
  }
  return out.map((o) => o.names.join(comma) + o.takes).join(between);
}
/** Where the bare names of the fields told small models too little, or more than they need. */
const SHORT: Record<string, string> = {
  ask: "question,type? = number|date|time,value?", choose: "question,options or value", show: "text", alert: "text", notify: "text", speak: "text", math: "value", round: "value", count: "value", pick_contact: "", for_each: "value",
  travel_time: "to", directions: "to,app?", timer: "amount,unit?; nothing waits for it", search_web: "text; only opens Safari", get_data: "url of JSON,value?", news: "text?,amount?", message: "text,to?,value? = photo or file", health_today: "type? = steps|active_calories", take_photo: "to? = front", last_photo: "amount?,type? = screenshot", save_photo: "value,to? = album", reminders: "to? = a list,amount?", save_file: "value", setup: "question,save_as",
};
/** All of them in the fewest words, for a model with a small window. */
export function shortCatalogue(): string {
  return together(Object.keys(KINDS), (name) => {
    const fields = SHORT[name] ?? [...(KINDS[name]!.needs ?? []), ...(KINDS[name]!.may ?? []).map((f) => `${f}?`)].join(",");
    return fields && `(${fields})`;
  }, ",", " ");
}
/** All of them, one line per group. */
export function catalogue(): string {
  const groups = new Map<string, string[]>();
  for (const [name, k] of Object.entries(KINDS)) groups.set(k.group, [...(groups.get(k.group) ?? []), name]);
  return [...groups].map(([g, names]) => `${g}: ${together(names, written, ", ", " · ")}`).join("\n");
}
