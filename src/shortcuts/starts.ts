// How a shortcut starts (ADR-0384): by hand, from the Share button, or by itself. The automations with a `file` form travel
// inside the shortcut (iOS 27) and arrive switched off, because Apple leaves that switch to the person; their forms were
// seen in exported shortcuts. The rest needs something only the phone knows (a place, an app, a sender), so the person sets
// them up, and `tell` says how.
import { phoneClock } from "../iphone/jobs.ts";
import { wallToInstant, zoneOffsetMin } from "../shared/local-time.ts";
import type { Plist } from "./plist.ts";
import type { Sort, Step } from "./steps.ts";

type Keyed = { [key: string]: Plist };
/** `times`: several a day, in place of `time`. `days`, `between`: it holds only then; "21:00" to "06:00" goes over midnight. */
export interface Start { when: When; time?: string; times?: string[]; days?: string[]; between?: [from: string, until: string]; what?: string; /** More than one photo or file is shared at once. */ several?: true; /** The battery gets up to `what`, in place of down to it. */ rises?: true }

interface Kind {
  /** What it needs to know: a time, or `what` (with what that is, for the model). */
  needs?: "time" | "what";
  what?: string;
  /** "When I arrive at the gym": the first words of the description. */
  say(s: Start): string;
  /** Apple's name in the list of automations. By hand and by Share have none. */
  pick?: string;
  /** What is chosen there after it, when that is not `what` as it stands. */
  then?(s: Start): string;
  file?(s: Start, zone: string, now: number): { id: string; params: Keyed };
}
/** "car" as people say it: "when my car connects". AirPods and "the kitchen speaker" stay. */
const mine = (what: string) => (/^\p{Ll}/u.test(what) && !/^(?:my|the|an?|our)\s/.test(what) ? `my ${what}` : what);
const oneWay = (id: string, key: string, value: string) => () => ({ id, params: { [key]: value } });

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const list = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
/** "every weekday at 7:00 AM". */
const often = (days: string[] | undefined) => {
  if (!days) return "every day";
  const all = days.join();
  return all === DAYS.slice(0, 5).join() ? "every weekday" : all === DAYS.slice(5).join() ? "every Saturday and Sunday" : `every ${list(days)}`;
};
const upper = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const clocks = (s: Start): string[] => s.times ?? [s.time!];
const minuteOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
/** "every 2 hours", or undefined for a number of minutes nobody would say. */
export const everySaid = (minutes: number): string => (minutes % 60 ? `every ${minutes} minutes` : minutes === 60 ? "every hour" : `every ${minutes / 60} hours`);
/** "every day at 8:00 AM and 6:00 PM", "every weekday, every 2 hours from 9:00 AM to 5:00 PM". */
function atTimes(s: Start): string {
  const all = clocks(s), gap = minuteOf(all[1] ?? "00:00") - minuteOf(all[0]!);
  const even = all.length > 3 && all.every((t, i) => !i || minuteOf(t) - minuteOf(all[i - 1]!) === gap);
  return even ? `${s.days ? `${often(s.days)}, ` : ""}${everySaid(gap)} from ${phoneClock(all[0]!)} to ${phoneClock(all.at(-1)!)}` : `${often(s.days)} at ${list(all.map(phoneClock))}`;
}
/** " on weekdays between 9:00 PM and 6:00 AM", for a start that is no time itself. */
function onlyThen(s: Start): string {
  if (s.when === "time") return "";
  const all = s.days?.join(), [from, until] = s.between ?? [];
  const days = !all ? "" : ` on ${all === DAYS.slice(0, 5).join() ? "weekdays" : all === DAYS.slice(5).join() ? "weekends" : list(s.days!.map((d) => `${d}s`))}`;
  return `${days}${!from || !until ? "" : until === "00:00" ? ` after ${phoneClock(from)}` : from === "00:00" ? ` before ${phoneClock(until)}` : ` between ${phoneClock(from)} and ${phoneClock(until)}`}`;
}

export const SHARED = { link: ["WFURLContentItem", "WFSafariWebPageContentItem"], text: ["WFStringContentItem", "WFRichTextContentItem"], photo: ["WFImageContentItem"], file: ["WFGenericFileContentItem", "WFPDFContentItem"] } as const;
export const sharedSort = (what: string | undefined): Sort => (what && what in SHARED ? (what as keyof typeof SHARED) : "any");

export const STARTS = {
  tap: { say: () => "" },
  share: { needs: "what", what: "link, text, photo or file: what is shared, as {input}", say: (s) => `When I share ${s.several ? `${s.what}s` : `a ${s.what}`} with it` },
  time: {
    needs: "time", say: (s) => upper(atTimes(s)), pick: "Time of Day",
    file: (s, zone, now) => {
      const [hour, minute] = s.time!.split(":").map(Number) as [number, number];
      const local = new Date(now + zoneOffsetMin(zone, now) * 60_000);
      const calendar = { current: 1, firstWeekday: 1, identifier: "gregorian", locale: { current: 1, identifier: "en_US" }, minimumDaysInFirstWeek: 1, timeZone: { identifier: zone } };
      return {
        id: "WFTimeOfDayTrigger",
        params: {
          WFTime: new Date(wallToInstant(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute), zone)),
          WFTimeComponents: { hour, minute }, WFTimeOffset: "at_time",
          // Every day: the form Apple writes for a list of weekdays was never seen, so the shortcut itself checks the day (`onlyWhen`).
          WFRecurrence: {
            frequency: 3, interval: 1, calendar: Buffer.from(JSON.stringify(calendar)), matchingPolicy: "nextTimePreservingSmallerComponents", repeatedTimePolicy: "first",
            ...Object.fromEntries(["weeks", "seconds", "hours", "months", "daysOfTheYear", "setPositions", "weekdays", "daysOfTheMonth", "minutes"].map((k) => [k, [] as Plist[]])),
          },
        },
      };
    },
  },
  sunrise: { say: () => "Every day at sunrise", pick: "Time of Day, Sunrise", file: oneWay("WFTimeOfDayTrigger", "WFTimeEvent", "sunrise") },
  sunset: { say: () => "Every day at sunset", pick: "Time of Day, Sunset", file: oneWay("WFTimeOfDayTrigger", "WFTimeEvent", "sunset") },
  alarm_stopped: { say: () => "When I stop my alarm", pick: "Alarm, Is Stopped", file: oneWay("WFAlarmTrigger", "WFAlarmState", "stopped") },
  bedtime: { say: () => "When my bedtime begins", pick: "Sleep, Bedtime Begins", file: oneWay("WFSleepTrigger", "WFSleepMode", "bedtime") },
  charger: { say: () => "When I connect my iPhone to a charger", pick: "Charger, Is Connected", file: oneWay("WFPlugInTrigger", "WFConnectionType", "connect") },
  unplugged: { say: () => "When I disconnect my iPhone from the charger", pick: "Charger, Is Disconnected", file: oneWay("WFPlugInTrigger", "WFConnectionType", "disconnect") },
  wifi: { say: (s) => `When my iPhone joins ${s.what ? `the Wi-Fi network ${s.what}` : "a Wi-Fi network"}`, pick: "Wi-Fi" },
  carplay: { say: () => "When CarPlay connects", pick: "CarPlay, Connects", file: oneWay("WFCarPlayConnectionTrigger", "WFCarPlayConnectionType", "connect") },
  carplay_disconnects: { say: () => "When CarPlay disconnects", pick: "CarPlay", then: () => "Disconnects" }, // only "connect" was seen in a file
  low_power: { say: () => "When Low Power Mode turns on", pick: "Low Power Mode, Is Turned On", file: oneWay("WFLowPowerModeTrigger", "WFLowPowerModeType", "on") },
  airplane: { say: () => "When Airplane Mode turns on", pick: "Airplane Mode, Is Turned On", file: oneWay("WFAirplaneModeTrigger", "WFAirplaneModeType", "on") },
  screenshot: { say: () => "When I take a screenshot", pick: "Screenshot", file: () => ({ id: "WFScreenshotTrigger", params: {} }) },
  arrive: { needs: "what", what: "the place", say: (s) => `When I arrive ${/^home$/i.test(s.what!) ? "home" : `at ${s.what}`}`, pick: "Arrive" },
  leave: { needs: "what", what: "the place", say: (s) => `When I leave ${s.what}`, pick: "Leave" },
  app: { needs: "what", what: "the app", say: (s) => `When I open ${s.what}`, pick: "App" },
  message: { needs: "what", what: "who from or which words", say: (s) => `When I get a message: ${s.what}`, pick: "Message" },
  email: { needs: "what", what: "who from or which words", say: (s) => `When I get an email: ${s.what}`, pick: "Email" },
  battery: { needs: "what", what: "percent", say: (s) => `When my battery ${s.rises ? "reaches" : "falls below"} ${s.what}`, pick: "Battery Level", then: (s) => (!s.rises ? `Falls Below ${s.what}` : s.what === "100%" ? "Equals 100%" : `Rises Above ${s.what}`) },
  bluetooth: { needs: "what", what: "the device", say: (s) => `When ${mine(s.what!)} connects`, pick: "Bluetooth" },
  nfc: { needs: "what", what: "the tag", say: (s) => `When I tap ${s.what}`, pick: "NFC" },
  focus: { needs: "what", what: "which Focus", say: (s) => `When ${s.what} turns on`, pick: "Focus" },
} as const satisfies Record<string, Kind>;
export type When = keyof typeof STARTS;
const kind = (s: Start): Kind => STARTS[s.when];

/** It runs without a tap, so nobody may be looking at the screen. */
export const runsByItself = (s: Start): boolean => !!kind(s).pick;
export const startWords = (s: Start): string => { const words = kind(s).say(s); return words && `${words}${onlyThen(s)}`; };
/** One automation for each time of the day: an iPhone has none that repeats within a day. */
export const triggerFor = (s: Start, zone: string, now: number): Plist[] => (s.times?.map((time) => ({ ...s, time })) ?? [s]).flatMap((one) => {
  const t = kind(one).file?.(one, zone, now);
  return t ? [{ WFTriggerIdentifier: t.id, WFTriggerSerializedParameters: t.params }] : [];
});
/** The first steps of a shortcut that is woken more often than it has work: it stops on other days and at other hours. */
export function onlyWhen({ days, between }: Start): Step[] {
  const unless = (value: string, is: string, than: string, then: Step[] = [{ do: "stop" }]): Step[] => [{ do: "if", value, is, than }, ...then, { do: "end" }];
  const clock = (is: string, at: string, then?: Step[]) => unless("{now.hhmm}", is, String(Number(at.replace(":", ""))), then); // "06:30" is 630
  const [from, until] = between ?? ["00:00", "00:00"];
  return [
    ...(days ? unless(days.join(" "), "not_contains", "{now.weekday}") : []),
    ...(from > until && until !== "00:00" ? clock("at_least", until, clock("under", from)) : [...(from === "00:00" ? [] : clock("under", from)), ...(until === "00:00" ? [] : clock("at_least", until))]),
  ];
}

/** "When I open my mail" said to the person instead of by them. */
const toYou = (text: string) => text.replace(/\bI\b/g, "you").replace(/\bmy\b/g, "your");
/** How the person gets it going, for the reply. */
export function howToStart(s: Start, name: string): string[] {
  const k = kind(s);
  if (s.when === "tap") return [`Start it with a tap, or say "Siri, ${name.toLowerCase()}".`];
  if (s.when === "share") return [`Start it from the Share button: share ${s.several ? `the ${s.what}s` : `a ${s.what}`} and pick "${name}" at the bottom of the list.${s.several ? "" : s.what === "link" ? " Or copy a link and tap it." : s.what === "text" ? " Or tap it and type the text." : ` Or tap it and pick a ${s.what}.`}`];
  const when = toYou(startWords(s)).replace(/^(?:When|Every)/, (w) => w.toLowerCase());
  const pick = k.pick!.split(", ")[0]!;
  const place = k.then ? `, then ${k.then(s)}` : s.what ? `, then ${s.when === "bluetooth" ? toYou(mine(s.what)) : s.what}` : "";
  const each = s.times ? ", once for each time" : "";
  const switchOn = !s.times ? `check ${s.time ? "the time" : "it"} and switch it on` : `check the times and switch ${s.times.length === 2 ? "both times" : `each of the ${s.times.length} times`} on`;
  const other = s.when === "time" ? (s.days ? " It shows as daily: the shortcut stops by itself on the other days." : "") : s.days || s.between ? " At other times it stops by itself, also when you tap it to try it." : "";
  return k.file
    ? [
        `It is set to run ${when}. Apple keeps a new automation off until you allow it: open it in Shortcuts, tap Edit, then Automation, ${switchOn}.${other}`,
        `On iOS 26 or older${each}: Automation tab, +, ${k.pick}, Run Immediately, then pick "${name}".`,
      ]
    : [`To make it run ${when}: open it in Shortcuts, tap Edit, then Automation, and choose ${pick}${place}.${other} On iOS 26 or older: Automation tab, +, ${pick}${place}, Run Immediately, then pick "${name}".`];
}

// ---- Reading what the model wrote ----
const OTHER_NAMES: Record<string, When> = {
  manual: "tap", manually: "tap", button: "tap", siri: "tap", voice: "tap", widget: "tap", home_screen: "tap", on_demand: "tap", none: "tap", back_tap: "tap", action_button: "tap", control_center: "tap", hey_siri: "tap", run: "tap", when_i_tap_it: "tap", dictate: "tap", ask: "tap", menu: "tap", open: "tap", opened: "tap", launch: "tap", launched: "tap",
  share_sheet: "share", share_button: "share", share_menu: "share", shared: "share", input: "share", text: "share", selected_text: "share", link: "share", url: "share", web_page: "share", photo: "share", photos: "share", image: "share", file: "share", pdf: "share",
  schedule: "time", scheduled: "time", daily: "time", weekly: "time", time_of_day: "time", every_day: "time", at_time: "time", weekdays: "time", clock: "time",
  arriving: "arrive", arrival: "arrive", location: "arrive", arrives: "arrive", leaving: "leave", leaves: "leave", departure: "leave",
  alarm: "alarm_stopped", alarm_off: "alarm_stopped", wake_up: "alarm_stopped", waking_up: "alarm_stopped", wakeup: "alarm_stopped", sleep: "bedtime", wind_down: "bedtime",
  plugged_in: "charger", charging: "charger", power: "charger", power_connected: "charger", charger_connected: "charger", charger_disconnected: "unplugged", power_disconnected: "unplugged",
  wi_fi: "wifi", wifi_connected: "wifi", car: "carplay", car_play: "carplay", carplay_connects: "carplay", carplay_connected: "carplay", enter_car: "carplay", carplay_disconnect: "carplay_disconnects", carplay_disconnected: "carplay_disconnects", car_disconnects: "carplay_disconnects", car_disconnected: "carplay_disconnects", exit_car: "carplay_disconnects", low_power_mode: "low_power", airplane_mode: "airplane", take_screenshot: "screenshot",
  open_app: "app", app_opened: "app", app_open: "app", receive_message: "message", message_received: "message", text_message: "message", sms: "message", email_received: "email", mail: "email",
  battery_level: "battery", low_battery: "battery", bluetooth_connected: "bluetooth", nfc_tag: "nfc", tag: "nfc", focus_mode: "focus",
};
/** A start said as a sentence: "when I get to the gym". What comes after is the place, the app or the sender. */
const SAID: [RegExp, When][] = [
  [/\bsunrise\b/i, "sunrise"], [/\bsunset\b/i, "sunset"], [/\b(?:stop|stops|turn off|dismiss)\w* (?:my |the )?alarm\b|\balarm (?:is |goes )?(?:stopped|dismissed|off)\b|\bwake up\b/i, "alarm_stopped"], [/\bbed ?time\b|\bgo to (?:bed|sleep)\b/i, "bedtime"],
  [/\b(?:unplug|disconnect)\w*\b.*\b(?:charger|power|iphone|phone)\b/i, "unplugged"], [/\b(?:fully charged|charge[sd]? (?:up )?to \d|battery\b.*\b(?:full|\d{1,3})\b)/i, "battery"], [/\b(?:plug|charg)\w*\b/i, "charger"],
  [/\b(?:car|car ?play)\b.*\bdisconnect|\bget(?:s|ting)? out of (?:the |my |your )?car\b/i, "carplay_disconnects"], [/\bcar ?play\b|\bget(?:s|ting)? in(?:to)? (?:the |my |your )?car\b/i, "carplay"], [/\blow power\b/i, "low_power"], [/\bairplane mode\b/i, "airplane"], [/\bscreenshot\b/i, "screenshot"],
  [/wi-?fi\b/i, "wifi"], [/\b(?:arriv\w+ (?:at|in|to|home)|get(?:ting)? (?:to|home)|reach|come home)\b ?(.*)/i, "arrive"], [/\bleav(?:e|es|ing) (.+)/i, "leave"],
  [/\bopen(?:s|ing)? (?:the )?(.+?)(?: app)?$/i, "app"], [/\be-?mails? (?:from|about|with|containing) (.+)/i, "email"], [/\b(?:message|text)s? (?:from|with|containing|that says) (.+)/i, "message"], [/\bconnect(?:s|ed)? to (.+)/i, "bluetooth"], [/^(?:when )?(.+?) (?:bluetooth|connects?)\b/i, "bluetooth"], [/^(?!when\b)(.+) app$/i, "app"], [/\b(?:tap|scan) (?:an? |the )?(.*\bnfc\b.*|.*\btag\b.*)/i, "nfc"],
  [/\bshar(?:e|ed|ing)\b/i, "share"], [/\b(?:tap|manual|siri|button|widget|launch|shortcut (?:is )?opened)/i, "tap"],
];
const key = (s: string) => s.trim().replace(/(\p{Ll})(\p{Lu})/gu, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const whenOf = (s: string): When | undefined => { const k = key(s); return Object.hasOwn(STARTS, k) ? (k as When) : Object.hasOwn(OTHER_NAMES, k) ? OTHER_NAMES[k] : undefined; };

/** "7am", "7:30 PM", "19:05" or "noon" anywhere in a text as "HH:MM". */
export function clockIn(text: string | undefined): string | undefined {
  const t = (text ?? "").toLowerCase();
  if (/\bnoon\b/.test(t)) return "12:00";
  if (/\bmidnight\b/.test(t)) return "00:00";
  const m = /(?<![\d:.-])(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b/.exec(t) ?? /(?<![\d:.-])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/.exec(t);
  if (!m) return undefined;
  const h = Number(m[1]);
  if (m[3] && (h < 1 || h > 12)) return undefined;
  const hour = m[3] ? (h % 12) + (m[3] === "p" ? 12 : 0) : h;
  return `${String(hour).padStart(2, "0")}:${m[2] ?? "00"}`;
}
// ---- Several times a day, and only at some hours ----
const pad = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const CLOCK = /\bnoon\b|\bmidnight\b|(?<![\d:.])\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b|(?<![\d:.])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/gi;
const clocksIn = (text: string): string[] => (text.match(CLOCK) ?? []).flatMap((c) => clockIn(c) ?? []);
/** "at 9, 13 and 17", "at 8, 12 and 6pm": bare hours beside each other, each before the next. */
function hoursIn(text: string): string[] {
  const [, said, half] = /\bat\s+((?:\d{1,2}\s*(?:,\s*(?:and\s+)?|and\s+|&\s*))+\d{1,2})(?!\s*[\d:.%])\s*([ap])?/i.exec(text) ?? [];
  const hours = (said?.match(/\d+/g) ?? []).map(Number);
  if (hours.some((h) => h > 23)) return [];
  let next = 24;
  return (half ? hours.reverse().map((h, i) => (next = h % 12 + ((i ? h % 12 + 12 < next : /p/i.test(half)) ? 12 : 0))).reverse() : hours).map((h) => pad(h * 60));
}
const NUMBERS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, twelve: 12, other: 2, "couple of": 2, few: 3, half: 0.5, "half an": 0.5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, ninety: 90 };
const EVERY = new RegExp(`\\b(?:every|each)\\s+(?:(\\d+(?:[.,]\\d+)?|${Object.keys(NUMBERS).sort((a, b) => b.length - a.length).join("|")})[\\s-]*)?(hours?|hrs?|h|minutes?|mins?)\\b|\\bhourly\\b`, "i");
/** "every 2 hours" in minutes; undefined when it says nothing of the kind. */
export function everyIn(text: string): number | undefined {
  const m = EVERY.exec(text);
  if (!m) return undefined;
  const n = m[1] ? NUMBERS[m[1].toLowerCase()] ?? Number(m[1].replace(",", ".")) : 1;
  return Math.round(n * (/^m/i.test(m[2] ?? "") ? 1 : 60)) || undefined;
}
const A_DAY: [RegExp, string[]][] = [[/\b(?:twice|(?:two|2)(?: times|x)) (?:a|per|each|every) day\b|\btwice daily\b/i, ["09:00", "21:00"]], [/\b(?:three|3)(?: times|x) (?:a|per|each|every) day\b/i, ["09:00", "15:00", "21:00"]], [/\b(?:four|4)(?: times|x) (?:a|per|each|every) day\b/i, ["09:00", "13:00", "17:00", "21:00"]]];
/** Every time of day a text asks for, in order: "every 2 hours from 9:00 to 17:00", "at 8am and 8pm", "twice a day". Without hours of its own, the day goes from 8 to 8. */
export function timesIn(written: string): string[] {
  const text = written.replace(/\bat (\d{1,2})[.h](\d{2})\b/gi, "at $1:$2"); // "at 13.30", "at 13h30"
  const said = [...clocksIn(text), ...hoursIn(text)];
  // "Every evening at 9": the part of the day says which nine.
  const [, bare] = said.length ? [] : /\bat (1[0-2]|[1-9])\b(?![\d:.%])/i.exec(text) ?? [], half = bare && /\b(?:(mornings?)|(?:afternoon|evening|night)s?)\b/i.exec(text);
  if (half) said.push(pad((Number(bare) % 12 + (half[1] ? 0 : 12)) * 60));
  const gap = everyIn(text);
  if (!gap) return [...new Set(said.length ? said : A_DAY.find(([words]) => words.test(text))?.[1] ?? [])].sort();
  const allDay = /\b(?:all day|around the clock|day and night|24 ?hours|24\/7)\b/i.test(text);
  const ends = said.length === 1 && /\b(?:until|till|to|before)\s+\S+\s*(?:[ap]\.?m)?\W*$/i.test(text);
  const from = minuteOf(ends ? "08:00" : said[0] ?? (allDay ? "00:00" : "08:00")), last = minuteOf(ends ? said[0]! : said[1] ?? (allDay ? "23:59" : "20:00"));
  const until = last > from ? last : last + 24 * 60;
  return [...new Set(Array.from({ length: Math.floor((until - from) / gap) + 1 }, (_, i) => pad((from + i * gap) % (24 * 60))))].sort();
}
/** "Fridays at 5 PM and Sundays at 8 PM". */
const TWO_PLANS = new RegExp(`\\b(?:${DAYS.map((d) => d.slice(0, 3)).join("|")})\\p{L}*[^\\d\\n]*\\d.*?\\b(?:${DAYS.map((d) => d.slice(0, 3)).join("|")})\\p{L}*[^\\d\\n]*\\d`, "iu");
/** An hour more, and the default day still fits: 8 to 8 every half an hour. */
const MOST_TIMES = 25;

/** A part of the day by its name. */
const PARTS_OF_DAY: [RegExp, [string, string]][] = [
  [/\b(?:at|during the|in the) nights?\b|\bover ?night\b|\bnightly\b|\b(?:every|each) night\b/i, ["21:00", "06:00"]],
  [/\b(?:in|during) the evenings?\b|\b(?:every|each) evening\b/i, ["17:00", "23:00"]], [/\b(?:in|during) the mornings?\b|\b(?:every|each) morning\b/i, ["05:00", "11:00"]], [/\b(?:in|during) the afternoons?\b|\b(?:every|each) afternoon\b/i, ["12:00", "18:00"]],
];
export const partOfDay = (text: string): Start["between"] => PARTS_OF_DAY.find(([words]) => words.test(text))?.[1];
const A_CLOCK = `(?:noon|midnight|\\d{1,2}(?:[:.]\\d{2})?\\s*[ap]\\.?m\\b\\.?|\\d{1,2}:\\d{2})`;
const SPAN = new RegExp(`\\s*,?\\s*\\(?\\b(?:only\\s+)?(?:(?:between|from)\\s+(${A_CLOCK})\\s*(?:and|to|until|till|-|–)\\s*(${A_CLOCK})|(after|from|before|until)\\s+(${A_CLOCK}))\\)?`, "i");
const SOME_DAYS = new RegExp(`\\s*,?\\s*\\b(?:only\\s+)?(?:on|every|each)\\s+(?:week ?days?|weekends?|work ?days?|(?:${DAYS.map((d) => `${d.slice(0, 3)}(?:${d.slice(3)})?s?`).join("|")})\\b(?:\\s*(?:,|and|&|to|through|-|–)?\\s*(?:${DAYS.map((d) => `${d.slice(0, 3)}(?:${d.slice(3)})?s?`).join("|")})\\b)*)`, "i");
const AT_TIMES = new RegExp(`\\bat\\s+(?:(?:about|around|exactly)\\s+)?${A_CLOCK}(?:\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)(?:at\\s+)?${A_CLOCK})*`, "gi");
const HOURS = new RegExp(`(${A_CLOCK})\\s*(?:and|to|until|till|-|–)\\s*(${A_CLOCK})`, "i");
/** The times of day a description promises, where they are not those it starts at: "every 2 hours from 8 AM to 10 PM", "at 9 AM and 9 PM". A time that a step has is what the step is about. */
export function timesPromised(description: string, starts: readonly string[], steps: string): string[] | undefined {
  const gap = everyIn(description);
  const [, from, until] = HOURS.exec(description) ?? [];
  const taken = clocksIn(steps);
  // "Every night at 10:30", and 10:30 beside a start at 22:30.
  const late = (t: string) => { const after = pad(minuteOf(t) + 12 * 60); return minuteOf(t) < 12 * 60 && (starts.includes(after) || (minuteOf(t) >= 5 * 60 && /\b(?:evening|afternoon|night)/i.test(description))) ? after : t; };
  const inHalf = (words: string) => (/[ap]\.?m\b|noon|midnight/i.test(words) ? timesIn(words) : timesIn(words).map(late).sort());
  const said = gap ? [from && until ? timesIn(`every ${gap} minutes from ${clockIn(from)} to ${clockIn(until)}`) : []] : (description.match(AT_TIMES) ?? []).map(inHalf).filter((times) => !times.some((t) => taken.includes(t)));
  const times = said.find((all) => all.some((t) => starts.includes(t))) ?? said[0];
  return times?.length && times.length <= MOST_TIMES && times.join() !== starts.join() ? times : undefined;
}
/** The hours and days a start holds for, and what is left of the text without them: "charger at night", "leave work on weekdays". */
export function onlyIn(given: string): Pick<Start, "days" | "between"> & { rest: string } {
  const text = given.replace(/\s+/g, " "); // both patterns begin with blanks: a long run of them is read again from each of its places (E-2350)
  const m = SPAN.exec(text);
  const [from, until] = !m ? [] : m[1] ? [clockIn(m[1]), clockIn(m[2])] : /after|from/i.test(m[3]!) ? [clockIn(m[4]), (clockIn(m[4]) ?? "") >= "20:00" ? "05:00" : "00:00"] : ["00:00", clockIn(m[4])];
  const part = m ? undefined : partOfDay(text);
  const between = from && until && from !== until ? ([from, until] as [string, string]) : part;
  const said = SOME_DAYS.exec(text)?.[0], days = said && daysIn(said);
  let rest = between ? text.replace(m ? m[0] : PARTS_OF_DAY.find(([words]) => words.test(text))![0], " ") : text;
  if (days) rest = rest.replace(said, " ");
  return { ...(days ? { days } : {}), ...(between ? { between } : {}), rest: rest.replace(/\s+/g, " ").trim() };
}

/** The weekdays a text names; undefined for every day. */
function daysIn(text: string): string[] | undefined {
  const t = text.toLowerCase();
  const named = DAYS.filter((d) => new RegExp(`\\b${d.slice(0, 3).toLowerCase()}(?:${d.slice(3).toLowerCase()}|s|r|rs)?s?\\b`).test(t));
  const days = /\bweek ?days?\b|\bworkdays?\b|\bwork ?days?\b|\bmon(?:day)?\s*(?:-|–|to|through)\s*fri(?:day)?\b/.test(t) ? DAYS.slice(0, 5) : /\bweekends?\b/.test(t) ? DAYS.slice(5) : named;
  return days.length && days.length < 7 ? days : undefined;
}

/** How each start is written, for the answer to a wrong one. */
const SEVERAL = "every 2 hours from 08:00 to 20:00";
const WRITE: Partial<Record<When, string>> = { share: "share text", time: "every day at 07:00", arrive: "arrive gym", leave: "leave work", app: "app Maps", message: "message Mom", email: "email invoice", battery: "battery 20", bluetooth: "bluetooth AirPods", nfc: "nfc desk tag", focus: "focus Work" };

/** "leave app" is two starts pasted together, "arrive <place>" is the guide itself: neither names anything. */
const NO_NAME = /^(?:<[^<>]*>|(?:the |an? |my |your )?(?:place|location|somewhere|name|app|device|thing|connect(?:s|ed)?|arriv(?:es?|ing)|leav(?:es?|ing)|bluetooth|tap|share))$/i;

const UP = /\b(?:above|over|ris(?:es?|ing)|exceeds?|more than|at least|charge[sd]? (?:up )?to|full(?:y)?|up to)\b|[>≥]/i, DOWN = /\b(?:below|under|falls?|falling|drops?|less than|down to|low)\b|[<≤]/i;
/** Whether these words mean a battery that fills up to `level`: "reaches 80%" does, "reaches 20%" does not. */
export const fillsUp = (text: string, level: number): boolean => !DOWN.test(text) && (UP.test(text) || (level >= 50 && /\b(?:reach(?:es)?|hits?|gets? to|is at)\b/i.test(text)));
const CAR = /^(?:(?:the|my|your|our) )?car$/i;

/** The start as the model wrote it, as one text or as fields. A string answer says what to write instead. */
export function readStart(raw: unknown): Start | string {
  if (raw === undefined || raw === null || raw === "") return { when: "tap" };
  const o = typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const say = (...keys: string[]) => keys.map((k) => o[k]).filter((v) => v !== undefined && v !== null && v !== "").map((v) => (Array.isArray(v) ? v.join(" ") : String(v)))[0];
  const text = typeof raw === "string" ? raw : say("when", "type", "trigger", "kind", "on", "start") ?? "";
  // The fields as one sentence, so that both ways are read by the same words.
  const part = (lead: string, ...keys: string[]) => { const v = say(...keys); return v && v !== text ? ` ${lead} ${v}` : ""; };
  const whole = typeof raw === "string" ? raw : `${text}${part("every", "every", "interval", "frequency")}${part("from", "from", "after", "start_time", "start")}${part("to", "until", "to", "end", "end_time", "before")}${part("between", "between", "window")}${part("at", "time", "times", "at", "hour", "hours")}${part("on", "days", "day", "repeat", "weekdays")}`;
  const gap = everyIn(whole);
  const only = gap ? { rest: text } : onlyIn(whole);
  const bare = typeof raw === "string" ? only.rest : text;
  const times = timesIn(gap || !SPAN.test(whole) ? whole : only.rest); // the two clocks of a window are no start
  const said = SAID.map(([words, w]) => ({ w, m: words.exec(bare) })).find((x) => x.m);
  // "arrive at the gym", "app Instagram", "message from Mom": the start first, then what it needs to know.
  const [, lead = "", rest = ""] = /^\s*([\p{L}_-]+)\s*[:,]?\s+(.+)$/u.exec(bare) ?? [];
  const first = whenOf(lead);
  const pair = first && (first === "wifi" || (STARTS[first] as Kind).needs === "what") ? { w: first, what: rest.replace(/^(?:connect(?:s|ed)? (?:to|with)|at|to|in|on|from|with|containing|that says|below|under|is)\s+/i, "") } : undefined;
  const when = whenOf(bare) ?? (pair && ["message", "email"].includes(pair.w) ? pair.w : times.length ? "time" : pair?.w ?? said?.w);
  if (!when) return `start "${text.slice(0, 40)}" is not a way to start. Write it like one of these: tap, ${[...Object.values(WRITE), SEVERAL].map((w) => `"${w}"`).join(", ")}, ${Object.entries(STARTS as Record<string, Kind>).filter(([k, s]) => s.pick && !s.needs && k !== "time").map(([k]) => k).join(", ")}`;
  const home = when === "arrive" && /\bhome\b/i.test(bare) ? "home" : undefined;
  const what = (say("what", "place", "location", "app", "device", "contains", "from", "sender", "name", "input", "level", "percent", "network", "focus", "tag") ?? (whenOf(bare) ? undefined : home ?? pair?.what ?? said?.m?.[1]))?.trim().replace(/[.!]$/, "");
  if (when === "time") {
    if (!times.length) return `start needs a time: write it like "${WRITE.time}", "weekdays at 07:00" or "${SEVERAL}"`;
    if (times.length > MOST_TIMES) return `start would run it ${times.length} times a day, and each time is an automation of its own that somebody switches on: at most ${MOST_TIMES}. Write it like "every hour from 08:00 to 20:00"`;
    const days = daysIn(whole);
    if (times.length > 1 && TWO_PLANS.test(whole)) return "start has other times on other days, but a shortcut has the same times on each of its days: make one for each";
    return { when, ...(times.length > 1 ? { times } : { time: times[0]! }), ...(days ? { days } : {}) };
  }
  if (when === "share") {
    const k = key(what ?? text);
    const sort = /photo|image|picture|screenshot/.test(k) ? "photo" : /file|pdf|document/.test(k) ? "file" : /link|url|page|site|article|video/.test(k) ? "link" : /text|word|note|selection/.test(k) ? "text" : undefined;
    return { when, ...(sort ? { what: sort } : {}) }; // the steps say it when the start does not
  }
  if (when === "tap") return { when };
  if ((when === "arrive" || when === "leave") && CAR.test(what ?? "")) return { when: when === "arrive" ? "carplay" : "carplay_disconnects" };
  if (when === "battery") {
    const all = typeof raw === "string" ? raw : JSON.stringify(raw), level = Number(/\d+/.exec(what ?? "")?.[0] ?? /\d+/.exec(all)?.[0] ?? (/\bfull/i.test(all) ? 100 : 0));
    if (level < 1 || level > 100) return `start needs ${STARTS.battery.what}: write it like "${WRITE.battery}"`;
    return { when, what: `${level}%`, ...(level === 100 || fillsUp(all, level) ? { rises: true } : {}) };
  }
  if ((STARTS[when] as Kind).needs === "what" && (!what || NO_NAME.test(what))) return `start needs ${(STARTS[when] as Kind).what}: write it like "${WRITE[when]}"`;
  const { rest: _, ...then } = only;
  return { when, ...(what && ((STARTS[when] as Kind).needs || when === "wifi") ? { what: what.slice(0, 60) } : {}), ...then };
}
