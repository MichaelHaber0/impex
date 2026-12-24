// Every setting the shortcut engine can write (ADR-0384): each step with each of its allowed values, each detail of each sort
// of value, each comparison and language. test/unit/shortcut-evidence.test.ts holds them against what real shortcuts use.
import { Build, detailsOf, type Action } from "../../src/shortcuts/build.ts";
import { LANGUAGE_NAMES } from "../../src/shortcuts/languages.ts";
import { COMPARE, KINDS, type Sort, type Step } from "../../src/shortcuts/steps.ts";

/** One value of each sort, by a name. */
const SOURCES: Step[] = [
  { do: "dictate", save_as: "words" }, { do: "ask", question: "How many?", type: "number", save_as: "number" }, { do: "ask", question: "When?", type: "date_time", save_as: "date" }, { do: "list", options: ["one", "two"], save_as: "list" },
  { do: "weather", save_as: "weather" }, { do: "weather", at: "today", save_as: "day" }, { do: "location", save_as: "place" }, { do: "take_photo", save_as: "photo" }, { do: "pick_file", save_as: "file" },
  { do: "pick_contact", save_as: "contact" }, { do: "get_data", url: "https://api.example.com/rates", save_as: "data" }, { do: "events", save_as: "events" }, { do: "reminders", save_as: "reminders" }, { do: "news", url: "https://example.com/feed.xml", save_as: "news" }, { do: "current_song", save_as: "song" }, { do: "recognize_song", save_as: "heard" },
];
const NAMED: [Sort, string][] = [["weather", "weather"], ["weather", "day"], ["place", "place"], ["contact", "contact"], ["photo", "photo"], ["file", "file"], ["date", "date"], ["song", "song"], ["heard", "heard"]];
/** What the needed fields hold, where a kind does not say so by its allowed values. */
const FILL: Partial<Record<string, Partial<Step>>> = {
  ask: { question: "Which one?", value: "5" }, choose: { question: "Which one?", options: ["one", "two"] }, math: { value: "({number} + 2) * 3 / {number} - 15%" }, random: { value: "1-6" }, replace: { find: "a", with: "b" }, split: { with: "," }, join: { with: ", " },
  add_time: { amount: "5" }, time_between: { until: "{date}" }, set: { save_as: "kept", value: "{words}" }, add_to: { save_as: "more", value: "{words}" }, travel_time: { to: "{words}" }, directions: { to: "{words}" }, alarm: { at: "7:00 AM", title: "Up" }, timer: { amount: "5" },
  reminder: { at: "{date}", to: "Home", text: "note" }, event: { at: "{date}", until: "{date}", to: "Hall", text: "note" }, events: { amount: "5" }, log_health: { amount: "5" }, message: { to: "{contact}" }, call: { to: "{contact}" }, email: { to: "{words}", title: "About" },
  open_app: { app: "Maps" }, open_link: { url: "https://example.com" }, page_text: { url: "https://example.com" }, get_data: { url: "https://api.example.com/rates", value: "rates.EUR" }, volume: { amount: "50" }, brightness: { amount: "50" }, wait: { amount: "2" },
  resize_photo: { value: "{photo}", amount: "800" }, setup: { question: "Which one?", save_as: "mine" }, translate: { to: "Spanish" }, count: { value: "{list}" }, pick_item: { value: "{list}", at: "2" }, find: { value: "{words}" }, notify: { title: "Hello" }, alert: { title: "Hello" }, note: { title: "Hello" }, log: { title: "Log" }, news: { url: "https://example.com/feed.xml" },
};
const PICTURE = new Set(["save_photo", "convert_photo", "combine_photos", "remove_background", "photo_text", "make_pdf", "pdf_text", "rename", "save_file", "preview", "share", "copy", "make_gif", "delete_photos", "transcribe"]);
const fill = (kind: string): Step => ({
  do: kind,
  ...Object.fromEntries((KINDS[kind]!.needs ?? []).map((f) => [f, KINDS[kind]!.one?.[f]?.[0] ?? (f === "options" ? ["one", "two"] : f === "value" ? (PICTURE.has(kind) ? "{photo}" : "{words}") : f === "title" ? "Title" : "Say {words} now")])),
  ...FILL[kind],
} as Step);
const BLOCKS = new Set(["if", "else", "menu", "case", "repeat", "for_each", "end", "other"]);

/** `build(b)` after a value of every sort was made: the actions it added. */
export function added(build: (b: Build) => void): Action[] {
  const b = new Build({ input: "link" });
  for (const s of SOURCES) KINDS[s.do]!.make(s, b);
  const before = b.actions.length;
  build(b);
  return b.actions.slice(before);
}
const make = (...steps: Step[]) => added((b) => { for (const s of steps) KINDS[s.do]!.make(s, b); });
const show = (text: string): Step => ({ do: "text", text });

export function everyVariant(): Action[] {
  const out: Action[] = added(() => {});
  for (const s of SOURCES) out.push(...make(s));
  for (const kind of Object.keys(KINDS)) {
    if (BLOCKS.has(kind)) continue;
    out.push(...make(fill(kind)));
    for (const [field, values] of Object.entries(KINDS[kind]!.one ?? {})) for (const v of values!) out.push(...make({ ...fill(kind), [field]: v }));
  }
  for (const to of LANGUAGE_NAMES) out.push(...make({ do: "translate", text: "{words}", to }), ...make({ do: "speak", text: "{words}", to }));
  for (const to of ["Hebrew", "Greek", "Swedish", "Danish", "Norwegian", "Finnish", "Czech", "Hungarian", "Romanian", "Slovak"]) out.push(...make({ do: "speak", text: "{words}", to }));
  for (const at of ["first", "last", "random", "3"]) out.push(...make({ do: "pick_item", value: "{list}", at }));
  for (const by of ["lines", "words", ","]) out.push(...make({ do: "split", text: "{words}", with: by }), ...make({ do: "join", value: "{list}", with: by }));
  out.push(...make({ do: "choose", question: "Which?", value: "{list}", amount: "many" }), ...make({ do: "pick_contact", amount: "many" }), ...make({ do: "pick_photo", amount: "many" }), ...make({ do: "last_photo", amount: "3" }), ...make({ do: "last_photo", type: "screenshot", amount: "3" }), ...make({ do: "take_photo", type: "video", to: "front" }), ...make({ do: "save_photo", value: "{photo}", to: "Receipts" }), ...make({ do: "resize_photo", value: "{photo}", amount: "50%" }));
  out.push(...make({ do: "add_time", amount: "-2", unit: "days" }), ...make({ do: "time_between", until: "December 25" }), ...make({ do: "time_between", until: "6:00 PM", unit: "minutes" }), ...make({ do: "time_between", until: "6:00 PM", unit: "total" }), ...make({ do: "music", on: "play", title: "Road Trip" }), ...make({ do: "weather", to: "Paris" }), ...make({ do: "message", text: "Hi", to: "Sam" }), ...make({ do: "call", to: "Sam" }), ...make({ do: "open_app", app: "Unheard Of" }), ...make({ do: "do_not_disturb", on: "on", until: "{date}" }), ...make({ do: "alert", text: "Stop?", amount: "cancel" }));
  out.push(...make({ do: "load_value", title: "Count", value: "0" }));
  out.push(...make(show("$ {number}")), ...make(show("{today} {now} {clipboard} {input}")));
  // Every detail, once in a sentence and once as a value of its own.
  out.push(...make({ do: "reminders", to: "Groceries" }), ...make({ do: "reminders", to: "{words}", amount: "1" }), ...make({ do: "reminders", to: "Groceries", amount: "3" }), ...make({ do: "complete_reminder", value: "{reminders}" }), ...make({ do: "password", amount: "{number}" }));
  out.push(...make({ do: "message", text: "Look", value: "{photo}" }), ...make({ do: "email", text: "Look", value: "{file}" }), ...make({ do: "join", value: "{news}" }), ...make(show("{news}")));
  const both = (ref: string): Step[] => [show(`It is ${ref}, yes`), { do: "count", value: ref }];
  for (const [sort, name] of NAMED) for (const d of detailsOf(sort)) out.push(...make(...both(`{${name}.${d}}`)));
  for (const [sort, list] of [["event", "{events}"], ["reminder", "{reminders}"], ["article", "{news}"]] as const) for (const d of detailsOf(sort)) out.push(...make({ do: "for_each", value: list }, ...both(`{item.${d}}`), { do: "end" }));
  // Every comparison, with what it can compare.
  for (const [is, c] of Object.entries(COMPARE)) {
    const pairs: [string, string][] = "alone" in c ? [["{words}", ""], ["{photo}", ""]] : "text" in c ? [["{words}", "yes"], ["{date.weekday}", "Monday"]] : "number" in c ? [["{number}", "5"], ["{day.rain_chance}", "50%"], ["{weather.temperature}", "25°C"], ["{weather.temperature}", "77°F"], ["{weather.wind}", "30 km/h"], ["{weather.wind}", "20 mph"], ["{date.hour}", "{number}"]] : [["{words}", "yes"], ["{number}", "5"], ["{words}", "{date.weekday}"]];
    for (const [value, than] of pairs) out.push(...make({ do: "if", value, is, ...(than ? { than } : {}) }, { do: "stop" }, { do: "else" }, { do: "stop" }, { do: "end" }));
  }
  out.push(...make({ do: "menu", question: "Which?", options: ["A", "B"] }, { do: "case", value: "A" }, { do: "stop" }, { do: "case", value: "B" }, { do: "stop" }, { do: "end" }));
  out.push(...make({ do: "repeat", amount: "3" }, show("{index}"), { do: "for_each", value: "{list}" }, show("{item} {index}"), { do: "end" }, { do: "end" }));
  return out;
}
