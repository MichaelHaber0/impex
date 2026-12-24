// How a shortcut starts (ADR-0384): by hand, from the Share button, or by itself. The automations with a `file` form travel
// inside the shortcut (iOS 27) and arrive switched off, because Apple leaves that switch to the person; their forms were
// seen in exported shortcuts. The rest needs something only the phone knows (a place, an app, a sender), so the person sets
// them up, and `tell` says how.
import { phoneClock } from "../iphone/jobs.ts";
import { wallToInstant, zoneOffsetMin } from "../shared/local-time.ts";
import type { Plist } from "./plist.ts";
import type { Sort, Step } from "./steps.ts";

type Keyed = { [key: string]: Plist };
export interface Start { when: When; time?: string; days?: string[]; what?: string }

interface Kind {
  /** What it needs to know: a time, or `what` (with what that is, for the model). */
  needs?: "time" | "what";
  what?: string;
  /** "When I arrive at the gym": the first words of the description. */
  say(s: Start): string;
  /** Apple's name in the list of automations. By hand and by Share have none. */
  pick?: string;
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

export const SHARED = { link: ["WFURLContentItem", "WFSafariWebPageContentItem"], text: ["WFStringContentItem", "WFRichTextContentItem"], photo: ["WFImageContentItem"], file: ["WFGenericFileContentItem", "WFPDFContentItem"] } as const;
export const sharedSort = (what: string | undefined): Sort => (what && what in SHARED ? (what as keyof typeof SHARED) : "any");

export const STARTS = {
  tap: { say: () => "" },
  share: { needs: "what", what: "link, text, photo or file: what is shared, as {input}", say: (s) => `When I share a ${s.what} with it` },
  time: {
    needs: "time", say: (s) => `${upper(often(s.days))} at ${phoneClock(s.time!)}`, pick: "Time of Day",
    file: (s, zone, now) => {
      const [hour, minute] = s.time!.split(":").map(Number) as [number, number];
      const local = new Date(now + zoneOffsetMin(zone, now) * 60_000);
      const calendar = { current: 1, firstWeekday: 1, identifier: "gregorian", locale: { current: 1, identifier: "en_US" }, minimumDaysInFirstWeek: 1, timeZone: { identifier: zone } };
      return {
        id: "WFTimeOfDayTrigger",
        params: {
          WFTime: new Date(wallToInstant(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute), zone)),
          WFTimeComponents: { hour, minute }, WFTimeOffset: "at_time",
          // Every day: the form Apple writes for a list of weekdays was never seen, so the shortcut itself checks the day (`onlyOn`).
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
  low_power: { say: () => "When Low Power Mode turns on", pick: "Low Power Mode, Is Turned On", file: oneWay("WFLowPowerModeTrigger", "WFLowPowerModeType", "on") },
  airplane: { say: () => "When Airplane Mode turns on", pick: "Airplane Mode, Is Turned On", file: oneWay("WFAirplaneModeTrigger", "WFAirplaneModeType", "on") },
  screenshot: { say: () => "When I take a screenshot", pick: "Screenshot", file: () => ({ id: "WFScreenshotTrigger", params: {} }) },
  arrive: { needs: "what", what: "the place", say: (s) => `When I arrive ${/^home$/i.test(s.what!) ? "home" : `at ${s.what}`}`, pick: "Arrive" },
  leave: { needs: "what", what: "the place", say: (s) => `When I leave ${s.what}`, pick: "Leave" },
  app: { needs: "what", what: "the app", say: (s) => `When I open ${s.what}`, pick: "App" },
  message: { needs: "what", what: "who from or which words", say: (s) => `When I get a message: ${s.what}`, pick: "Message" },
  email: { needs: "what", what: "who from or which words", say: (s) => `When I get an email: ${s.what}`, pick: "Email" },
  battery: { needs: "what", what: "percent", say: (s) => `When my battery falls below ${s.what}`, pick: "Battery Level" },
  bluetooth: { needs: "what", what: "the device", say: (s) => `When ${mine(s.what!)} connects`, pick: "Bluetooth" },
  nfc: { needs: "what", what: "the tag", say: (s) => `When I tap ${s.what}`, pick: "NFC" },
  focus: { needs: "what", what: "which Focus", say: (s) => `When ${s.what} turns on`, pick: "Focus" },
} as const satisfies Record<string, Kind>;
export type When = keyof typeof STARTS;
const kind = (s: Start): Kind => STARTS[s.when];

/** It runs without a tap, so nobody may be looking at the screen. */
export const runsByItself = (s: Start): boolean => !!kind(s).pick;
export const startWords = (s: Start): string => kind(s).say(s);
export const triggerFor = (s: Start, zone: string, now: number): Plist[] => {
  const t = kind(s).file?.(s, zone, now);
  return t ? [{ WFTriggerIdentifier: t.id, WFTriggerSerializedParameters: t.params }] : [];
};
/** The first steps of a shortcut that wakes every day but has work on some days only. */
export const onlyOn = (days: string[] | undefined): Step[] => (days ? [{ do: "if", value: days.join(" "), is: "not_contains", than: "{now.weekday}" }, { do: "stop" }, { do: "end" }] : []);

/** "When I open my mail" said to the person instead of by them. */
const toYou = (text: string) => text.replace(/\bI\b/g, "you").replace(/\bmy\b/g, "your");
/** How the person gets it going, for the reply. */
export function howToStart(s: Start, name: string): string[] {
  const k = kind(s);
  if (s.when === "tap") return [`Start it with a tap, or say "Siri, ${name.toLowerCase()}".`];
  if (s.when === "share") return [`Start it from the Share button: share a ${s.what} and pick "${name}" at the bottom of the list. ${s.what === "link" ? "Or copy a link and tap it." : s.what === "text" ? "Or tap it and type the text." : `Or tap it and pick a ${s.what}.`}`];
  const when = toYou(k.say(s)).replace(/^(?:When|Every)/, (w) => w.toLowerCase());
  const pick = k.pick!.split(", ")[0]!;
  const place = s.what ? `, then ${s.when === "bluetooth" ? toYou(mine(s.what)) : s.what}` : "";
  return k.file
    ? [
        `It is set to run ${when}. Apple keeps a new automation off until you allow it: open it in Shortcuts, tap Edit, then Automation, check ${s.time ? "the time" : "it"} and switch it on.${s.days ? " It shows as daily: the shortcut stops by itself on the other days." : ""}`,
        `On iOS 26 or older: Automation tab, +, ${k.pick}, Run Immediately, then pick "${name}".`,
      ]
    : [`To make it run ${when}: open it in Shortcuts, tap Edit, then Automation, and choose ${pick}${place}. On iOS 26 or older: Automation tab, +, ${pick}${place}, Run Immediately, then pick "${name}".`];
}

// ---- Reading what the model wrote ----
const OTHER_NAMES: Record<string, When> = {
  manual: "tap", manually: "tap", button: "tap", siri: "tap", voice: "tap", widget: "tap", home_screen: "tap", on_demand: "tap", none: "tap", back_tap: "tap", action_button: "tap", control_center: "tap", hey_siri: "tap", run: "tap", when_i_tap_it: "tap",
  share_sheet: "share", share_button: "share", share_menu: "share", shared: "share", input: "share", text: "share", selected_text: "share", link: "share", url: "share", web_page: "share", photo: "share", photos: "share", image: "share", file: "share", pdf: "share",
  schedule: "time", scheduled: "time", daily: "time", weekly: "time", time_of_day: "time", every_day: "time", at_time: "time", weekdays: "time", clock: "time",
  arriving: "arrive", arrival: "arrive", location: "arrive", arrives: "arrive", leaving: "leave", leaves: "leave", departure: "leave",
  alarm: "alarm_stopped", alarm_off: "alarm_stopped", wake_up: "alarm_stopped", waking_up: "alarm_stopped", wakeup: "alarm_stopped", sleep: "bedtime", wind_down: "bedtime",
  plugged_in: "charger", charging: "charger", power: "charger", power_connected: "charger", charger_connected: "charger", charger_disconnected: "unplugged", power_disconnected: "unplugged",
  wi_fi: "wifi", wifi_connected: "wifi", car: "carplay", car_play: "carplay", low_power_mode: "low_power", airplane_mode: "airplane", take_screenshot: "screenshot",
  open_app: "app", app_opened: "app", app_open: "app", receive_message: "message", message_received: "message", text_message: "message", sms: "message", email_received: "email", mail: "email",
  battery_level: "battery", low_battery: "battery", bluetooth_connected: "bluetooth", nfc_tag: "nfc", tag: "nfc", focus_mode: "focus",
};
/** A start said as a sentence: "when I get to the gym". What comes after is the place, the app or the sender. */
const SAID: [RegExp, When][] = [
  [/\bsunrise\b/i, "sunrise"], [/\bsunset\b/i, "sunset"], [/\b(?:stop|stops|turn off|dismiss)\w* (?:my |the )?alarm\b|\balarm (?:is |goes )?(?:stopped|off)\b|\bwake up\b/i, "alarm_stopped"], [/\bbed ?time\b|\bgo to (?:bed|sleep)\b/i, "bedtime"],
  [/\b(?:unplug|disconnect)\w*\b.*\b(?:charger|power|iphone|phone)\b/i, "unplugged"], [/\b(?:plug|charg)\w*\b/i, "charger"], [/\bcar ?play\b|\bget in(?:to)? (?:the|my) car\b/i, "carplay"], [/\blow power\b/i, "low_power"], [/\bairplane mode\b/i, "airplane"], [/\bscreenshot\b/i, "screenshot"],
  [/\bbattery\b.*?(\d{1,2}) ?%?/i, "battery"], [/\bwi-?fi\b/i, "wifi"], [/\b(?:arriv\w+ (?:at|in|to|home)|get(?:ting)? (?:to|home)|reach|come home)\b ?(.*)/i, "arrive"], [/\bleav(?:e|es|ing) (.+)/i, "leave"],
  [/\bopen(?:s|ing)? (?:the )?(.+?)(?: app)?$/i, "app"], [/\be-?mails? (?:from|about|with|containing) (.+)/i, "email"], [/\b(?:message|text)s? (?:from|with|containing|that says) (.+)/i, "message"], [/\bconnect(?:s|ed)? to (.+)/i, "bluetooth"], [/^(?:when )?(.+?) (?:bluetooth|connects?)\b/i, "bluetooth"], [/^(?!when\b)(.+) app$/i, "app"], [/\b(?:tap|scan) (?:an? |the )?(.*\bnfc\b.*|.*\btag\b.*)/i, "nfc"],
  [/\bshar(?:e|ed|ing)\b/i, "share"], [/\b(?:tap|manual|siri|button|widget)/i, "tap"],
];
const key = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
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
/** The weekdays a text names; undefined for every day. */
function daysIn(text: string): string[] | undefined {
  const t = text.toLowerCase();
  const named = DAYS.filter((d) => new RegExp(`\\b${d.slice(0, 3).toLowerCase()}(?:${d.slice(3).toLowerCase()}|s|r|rs)?s?\\b`).test(t));
  const days = /\bweek ?days?\b|\bworkdays?\b|\bwork ?days?\b|\bmon(?:day)?\s*(?:-|–|to|through)\s*fri(?:day)?\b/.test(t) ? DAYS.slice(0, 5) : /\bweekends?\b/.test(t) ? DAYS.slice(5) : named;
  return days.length && days.length < 7 ? days : undefined;
}

/** How each start is written, for the answer to a wrong one. */
const WRITE: Partial<Record<When, string>> = { share: "share text", time: "every day at 07:00", arrive: "arrive gym", leave: "leave work", app: "app Maps", message: "message Mom", email: "email invoice", battery: "battery 20", bluetooth: "bluetooth AirPods", nfc: "nfc desk tag", focus: "focus Work" };

/** "leave app" is two starts pasted together, "arrive <place>" is the guide itself: neither names anything. */
const NO_NAME = /^(?:<[^<>]*>|(?:the |an? |my |your )?(?:place|location|somewhere|name|app|device|thing|connect(?:s|ed)?|arriv(?:es?|ing)|leav(?:es?|ing)|bluetooth|tap|share))$/i;

/** The start as the model wrote it, as one text or as fields. A string answer says what to write instead. */
export function readStart(raw: unknown): Start | string {
  if (raw === undefined || raw === null || raw === "") return { when: "tap" };
  const o = typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const say = (...keys: string[]) => keys.map((k) => o[k]).filter((v) => v !== undefined && v !== null && v !== "").map((v) => (Array.isArray(v) ? v.join(" ") : String(v)))[0];
  const text = typeof raw === "string" ? raw : say("when", "type", "trigger", "kind", "on", "start") ?? "";
  const time = clockIn(`${text} ${say("time", "at", "hour") ?? ""}`);
  const said = SAID.map(([words, w]) => ({ w, m: words.exec(text) })).find((x) => x.m);
  // "arrive at the gym", "app Instagram", "message from Mom": the start first, then what it needs to know.
  const [, lead = "", rest = ""] = /^\s*([\p{L}_-]+)\s*[:,]?\s+(.+)$/u.exec(text) ?? [];
  const first = whenOf(lead);
  const pair = first && (first === "wifi" || (STARTS[first] as Kind).needs === "what") ? { w: first, what: rest.replace(/^(?:connect(?:s|ed)? (?:to|with)|at|to|in|on|from|with|containing|that says|below|under|is)\s+/i, "") } : undefined;
  const when = whenOf(text) ?? (time ? "time" : pair?.w ?? said?.w);
  if (!when) return `start "${text.slice(0, 40)}" is not a way to start. Write it like one of these: tap, ${Object.values(WRITE).map((w) => `"${w}"`).join(", ")}, ${Object.entries(STARTS as Record<string, Kind>).filter(([k, s]) => s.pick && !s.needs && k !== "time").map(([k]) => k).join(", ")}`;
  const home = when === "arrive" && /\bhome\b/i.test(text) ? "home" : undefined;
  let what = (say("what", "place", "location", "app", "device", "contains", "from", "sender", "name", "input", "level", "percent", "network", "focus", "tag") ?? (whenOf(text) ? undefined : home ?? pair?.what ?? said?.m?.[1]))?.trim().replace(/[.!]$/, "");
  if (when === "time") {
    if (!time) return `start needs a time: write it like "${WRITE.time}" or "weekdays at 07:00"`;
    const days = daysIn(`${text} ${say("days", "day", "repeat", "weekdays") ?? ""}`);
    return { when, time, ...(days ? { days } : {}) };
  }
  if (when === "share") {
    const k = key(what ?? text);
    const sort = /photo|image|picture|screenshot/.test(k) ? "photo" : /file|pdf|document/.test(k) ? "file" : /link|url|page|site|article|video/.test(k) ? "link" : /text|word|note|selection/.test(k) ? "text" : undefined;
    return { when, ...(sort ? { what: sort } : {}) }; // the steps say it when the start does not
  }
  if (when === "battery") { const level = /\d{1,2}/.exec(what ?? text)?.[0]; what = level && `${level}%`; }
  if ((STARTS[when] as Kind).needs === "what" && (!what || NO_NAME.test(what))) return `start needs ${(STARTS[when] as Kind).what}: write it like "${WRITE[when]}"`;
  return { when, ...(what && ((STARTS[when] as Kind).needs || when === "wifi") ? { what: what.slice(0, 60) } : {}) };
}
