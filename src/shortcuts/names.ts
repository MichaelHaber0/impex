// What makes a shortcut's name and description good (ADR-0384). The name is what someone says to Siri and reads on a button;
// the description is the one line that tells a friend whether they want it. Both are checked against what the shortcut
// really does, so a description never promises something no step delivers.
import { isAppName } from "./apps.ts";
import { runsByItself, type Start } from "./starts.ts";

/** Short things Siri answers itself, so a shortcut with that name would never run by voice. */
const SIRI_OWN = new Set(["weather", "timer", "set timer", "set a timer", "alarm", "set alarm", "set an alarm", "stop", "cancel", "help", "play music", "pause music", "next song", "call", "message", "text", "send message", "send a message", "reminder", "remind me", "add reminder", "calendar", "my calendar", "directions", "home", "take a photo", "take photo", "flashlight", "turn on flashlight", "battery", "volume", "brightness", "low power mode", "do not disturb", "dark mode", "airplane mode", "bluetooth", "wifi", "translate", "calculator", "news", "notes", "time", "date"]);
const SMALL = new Set(["a", "an", "the", "to", "of", "for", "in", "on", "at", "and", "or", "by", "from", "with"]);

const ENGLISH = /\b(?:the|your|you|of|and|for|with|what|when|how|each|every|from|it|its|to)\b/i;
export const isEnglish = (text: string): boolean => ENGLISH.test(text);

/** The name made ready to say and to show, or what is wrong with it. English titles have capitals; another language, known by the description, keeps its own. */
export function shortcutName(raw: unknown, description: unknown = ""): { name: string } | { problem: string } {
  const english = !description || isEnglish(String(description));
  const text = String(raw ?? "").normalize("NFKC").replace(/[‘’]/g, "'").replace(/&/g, english ? " and " : " ").replace(/(\d)\s*%/g, english ? "$1 Percent" : "$1").replace(/[^\p{L}\p{N}' -]+/gu, " ");
  const words = text.split(/[\s-]+/).map((w) => w.replace(/^'+|'+$/g, "")).filter((w) => w && !/^(?:shortcuts?|automation)$/i.test(w));
  if (words.length > 2 && /^(?:my|the|a|an)$/i.test(words[0]!)) words.shift();
  const shouted = words.every((w) => w === w.toUpperCase());
  const name = words.map((w, i) => (i && !english && !shouted ? w : i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : !shouted && /^[A-Z0-9]{2,4}$/.test(w) ? w : w[0]!.toUpperCase() + (shouted ? w.slice(1).toLowerCase() : w.slice(1)))).join(" ");
  if (name.length < 2) return { problem: "name: give it a short name that says what it does, like \"Split the Bill\"" };
  if (name.length > 30 || words.length > 5) return { problem: `name "${name}" is too long to say or to fit under an icon: at most 5 words and 30 letters` };
  if (/^(?:new|test|untitled|example|sample|demo|untitled \d+)$/i.test(name)) return { problem: `name "${name}" does not say what it does` };
  if (isAppName(name)) return { problem: `name "${name}" is an app: Siri would open the app instead. Say what the shortcut does` };
  if (SIRI_OWN.has(name.toLowerCase())) return { problem: `name "${name}" is something Siri does itself, so the shortcut would not run by voice. Make it more specific` };
  return { name };
}

/** Words in a description that promise something, and the steps that keep the promise. */
const PROMISES: [says: RegExp, by: readonly string[], what: string, how?: string][] = [
  [/^(?:texts|messages|emails|mails)\b|\bsends\b/i, ["message", "email", "share", "call"], "sends something"],
  [/^calls\b/i, ["call"], "calls someone"],
  [/\breminds\b/i, ["reminder", "notify", "alarm", "alert", "speak", "timer", "event", "show"], "reminds"],
  [/\btranslates\b/i, ["translate", "ai"], "translates"],
  [/\b(?:saves(?! (?:you )?time)|logs|records)\b/i, ["log", "note", "save_photo", "save_file", "save_value", "log_health", "reminder", "event", "record", "copy"], "saves something"],
  [/\b(?:calculates|works out|adds up|converts)\b/i, ["math", "count", "time_between", "travel_time", "get_data", "round", "convert_photo", "make_pdf", "ai"], "works something out"],
  [/\b(?:speaks|(?:reads|says) (?:it |them |this |that )?(?:out loud|aloud))\b/i, ["speak"], "speaks"],
  [/\b(?:weather|forecast)\b/i, ["weather", "forecast", "get_data", "page_text", "ai", "open_app", "open_link"], "tells the weather"],
  [/\b(?:headlines|(?:top|latest|daily|morning|today['’]s|the) news)\b/i, ["news", "get_data", "page_text", "ai", "open_app", "open_link", "search_web"], "tells the news", 'Put {"do":"news","save_as":"news"} before the step that tells it, and write {news} there'],
  [/\b(?:ticks?|checks?|crosses) (?:\S+ ){0,2}off\b|\bmarks? .{0,40}\b(?:done|completed?|bought)\b/i, ["complete_reminder"], "ticks something off", 'Get the list with {"do":"reminders","to":"Groceries","save_as":"todo"} and tick off with {"do":"complete_reminder","value":"{done}"}'],
  [/\bcopies\b/i, ["copy"], "copies something"],
  [/(?:^set|\bsets) (?:an?|the|your|\d+) (?:\S+ ){0,3}alarms?\b/i, ["alarm"], "sets an alarm", 'Use {"do":"alarm","at":"07:00"}'],
  [/(?:^(?:start|set)|\b(?:starts|sets)) (?:an?|the|your) (?:\S+ ){0,4}timer\b/i, ["timer"], "starts a timer", 'Use {"do":"timer","amount":"10","unit":"minutes"}'],
  [/(?:^add|\badds)\b[^.]*\b(?:to|in|into|on) (?:your |the )?calendar\b/i, ["event"], "adds something to the calendar", 'Use {"do":"event","title":"Dentist","at":"tomorrow at 15:00"}'],
  [/(?:^take|\btakes) an? (?:\S+ ){0,2}(?:photo|picture|selfie)\b(?! (?:you|from|that|of yours)\b)/i, ["take_photo"], "takes a photo", 'Use {"do":"take_photo","save_as":"photo"}'],
  [/(?:^plays?|(?:, |\b(?:and|then) )plays)\b/i, ["music", "play_sound", "speak", "open_app", "open_link", "preview", "current_song", "recognize_song"], "plays something", 'For music use {"do":"music","on":"play"}, with "title" for a playlist by its name'],
  [/\brandom(?:ly)?\b/i, ["random", "random pick", "password", "ai", "get_data", "news"], "gives a random one", 'Put what there is into {"do":"list","options":["A","B","C"],"save_as":"list"} and take one with {"do":"pick_item","value":"{list}","at":"random","save_as":"pick"}'],
  [/\bopens\b/i, ["open_app", "open_link", "directions", "search_maps", "search_web", "share", "preview", "take_photo", "scan_code"], "opens something"],
  [/\b(?:what|which|the|a) (?:song|track|music)\b.{0,20}\bplaying\b|\b(?:current(?:ly playing)?|now playing) (?:song|track|music)\b/i, ["current_song", "recognize_song"], "knows what song is playing", 'Get it with {"do":"current_song","save_as":"song"}, or with recognize_song when it plays somewhere else, and write {song.title} by {song.artist}'],
  [/\bsteps\b.{0,20}\b(?:walked|taken|took|today)\b|\bstep count\b/i, ["health_today"], "tells the steps walked", 'Get them with {"do":"health_today","type":"steps","save_as":"steps"}'],
  [/\b(?:deletes|clears|removes) (?:\S+ ){0,5}(?:photos?|screenshots?|pictures?|images?)\b/i, ["delete_photos", "remove_background"], "deletes them", 'Get them with {"do":"last_photo","type":"screenshot","amount":"5","save_as":"shots"} and delete them with {"do":"delete_photos","value":"{shots}"}'],
  [/\b(?:to|into|as|makes?|creates?)\s+(?:(?:an?|one|your|new|the|animated)\s+){0,3}gifs?\b/i, ["make_gif"], "makes a GIF", 'Use {"do":"make_gif","value":"{photos}","save_as":"gif"}'],
  [/\bhow (?:long|much time|many (?:minutes|hours|days|weeks|months))\b.*\b(?:until|till|before|left|to go)\b|\b(?:minutes|hours|days|weeks|months) (?:left|until|till|to go)\b|\bcounts? ?down\b/i, ["time_between", "travel_time", "get_data", "ai", "timer", "math"], "tells how long it is until something", 'Put {"do":"time_between","until":"{event.start}","unit":"minutes","save_as":"left"} before the text and write {left} in it'],
];
/** A picture named PDF is none: "Photos to PDF", "into one PDF", "as a PDF". */
const TO_PDF = /\b(?:to|into|as|makes?|creates?)\s+(?:(?:a|an|one|single|your|new|the)\s+){0,3}pdfs?\b/i;

/** The description made ready, or what is wrong with it. `used`: the kinds of steps in the shortcut. */
export function shortcutDescription(raw: unknown, name: string, used: ReadonlySet<string>, start: Start): { description: string } | { problem: string } {
  let d = String(raw ?? "").replace(/\s+/g, " ").trim().replace(/^["“]+|["”]+$/g, "");
  // "This shortcut lets you split a bill" says less than "Split a bill", in more words.
  d = d.replace(/^(?:this|the|a|an|your)\s+(?:iphone\s+|siri\s+|simple\s+|handy\s+|quick\s+)*(?:shortcut|automation)\s*(?:that|which|to|for|will|is|helps you(?: to)?|lets you|allows you to|can be used to|quickly|automatically)*\s*/i, "");
  const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(d)?.[0] ?? d;
  d = (first.length >= 20 ? first : d).trim().replace(/[!.]*$/, "");
  if (!d || d.toLowerCase() === name.toLowerCase()) return { problem: "description: say in one sentence what the person gets, like \"Works out the tip and what each person pays\"" };
  d = `${d[0]!.toUpperCase()}${d.slice(1)}.`;
  if (d.length > 140) return { problem: `description has ${d.length} characters: one sentence of at most 140 that says what the person gets` };
  if (d.split(" ").length < 4 || /\b(?:does (?:stuff|things|something)|is (?:useful|helpful|handy)|makes (?:your )?life easier|useful shortcut|and more)\b/i.test(d)) return { problem: `description "${d}" does not say what the person gets` };
  if (/\b(?:automatically|by itself|(?<!\byou (?:\w+ ){1,2})every (?:day|morning|evening|night|week(?:day|end)?|hour|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i.test(d) && !runsByItself(start)) return { problem: "description says it runs by itself, but start is by hand: set start, or say what it does when it is tapped" };
  for (const [says, by, what, how] of PROMISES) if (says.test(d) && !used.has("other") && !by.some((k) => used.has(k))) return { problem: `description says it ${what}, but no step does${how ? `. ${how}` : ""}` };
  if (TO_PDF.test(`${name}\n${d}`) && !used.has("other") && !used.has("make_pdf")) return { problem: 'it promises a PDF, but no step makes one: use {"do":"make_pdf","value":"{photos}","save_as":"pdf"}' };
  return { description: d };
}

/** The icon: a picture and a colour that fit what it does. Numbers as Apple stores them, seen in shared shortcuts. */
const LOOKS: [words: RegExp, kinds: readonly string[], glyph: number, color: number][] = [
  [/\b(?:water|drink|hydrat)/i, ["log_health"], 59866, 1440408063],
  [/\b(?:tip|bill|split|money|price|cost|budget|expense|spend|currency|pay)/i, [], 59395, 4292093695],
  [/\b(?:weather|rain|umbrella|forecast|temperature)\b/i, ["weather", "forecast"], 62002, 463140863],
  [/\b(?:news|headlines?|stories)\b/i, ["news"], 59845, 4274264319],
  [/\b(?:morning|wake|sunrise|briefing)\b/i, [], 59845, 4271458815],
  [/\b(?:night|sleep|bed|bedtime|evening)\b/i, ["bedtime"], 59782, 946986751],
  [/\b(?:qr|barcode|scan)\b/i, ["qr_code", "scan_code"], 59819, 2846468607],
  [/\b(?:translat|language)/i, ["translate"], 59403, 2071128575],
  [/\b(?:drive|driving|car|commute|parking|parked)\b/i, [], 59452, 431817727],
  [/\b(?:music|song|playlist)\b/i, ["music", "current_song", "recognize_song"], 59790, 3980825855],
  [/\bbattery\b/i, ["battery"], 59489, 4292093695],
  [/\b(?:timer|alarm|focus|pomodoro)\b/i, ["timer", "alarm"], 59649, 4251333119],
  [/\b(?:photo|picture|image|screenshot|collage)/i, ["pick_photo", "last_photo", "resize_photo", "combine_photos", "remove_background", "convert_photo", "save_photo"], 61460, 3679049983],
  [/\bcamera\b/i, ["take_photo"], 59682, 2846468607],
  [/\b(?:calendar|meeting|schedule|event)/i, ["event", "events"], 59681, 4282601983],
  [/\b(?:call|dial|phone)\b/i, ["call"], 59498, 4292093695],
  [/\b(?:record|dictat|voice)/i, ["record", "dictate"], 59780, 4282601983],
  [/\b(?:message|text|eta)\b/i, ["message"], 59414, 4292093695],
  [/\b(?:map|direction|near|location|home)\b/i, ["directions", "travel_time", "search_maps", "location"], 59769, 463140863],
  [/\b(?:light|flashlight)\b/i, ["flashlight"], 59763, 4274264319],
  [/\b(?:clipboard|copy)\b/i, ["copy"], 59711, 3031607807],
  [/\b(?:wi-?fi|network)\b/i, ["wifi"], 59867, 463140863],
  [/\b(?:save|download|pdf|file)\b/i, ["save_file", "make_pdf"], 59693, 431817727],
];
/** By the name first, then the description, then the steps. */
export function lookFor(name: string, description: string, used: ReadonlySet<string>): { glyph: number; color: number } {
  const found = LOOKS.find(([w]) => w.test(name)) ?? LOOKS.find(([w]) => w.test(description)) ?? LOOKS.find(([, k]) => k.some((x) => used.has(x)));
  return found ? { glyph: found[2], color: found[3] } : { glyph: 59511, color: 463140863 };
}
