// Which tools one public-chat model call is offered (E-355). The public assistant has 24 tools once mail is on, and some
// free tool-capable models refuse a request with more than 16 ("maximum 16 tools"), so every answer that needed one of
// them failed and fell to the next model (or to nothing). The registry still holds every tool: only the list sent to the
// model is cut, to what the message is about. A tool the model was not offered cannot be called (the registry's own
// run is untouched, but the model never sees its name).
import type { ToolSpec } from "../models/types.ts";
import type { ShortcutTalk } from "./shortcuts.ts";

/** The most tools one request carries. The smallest limit measured on the free models (E-355). */
export const MAX_OFFERED_TOOLS = 16;

const MAIL_WORDS = /\b(e-?mails?|inbox|mailbox|unread|spam|drafts?|attachments?|forward(?:ed|ing)?|reply|replies|replied|cc|bcc|subject line|follow[- ]?up|sent mail|my mail|send (?:it|this|that|the (?:mail|draft))|approve)\b/i;

/** Tools a mail question still needs next to the mail tools (a lookup, a note, a reminder). */
const WITH_MAIL = ["web_search", "read_page", "remember", "set_reminder"];
/** Mail tools that read or start a draft, kept in an ordinary turn so "what is in my inbox" works without the word "email". */
const MAIL_GLANCE = ["email_list", "email_search", "email_read", "email_compose"];

/** A short answer to something IMPEX just asked or drafted ("yes, send it", "make it shorter"): it carries no topic of its own. */
const ELLIPTICAL = /^\s*(?:yes|yep|yeah|ok|okay|sure|no|nope|cancel|stop|send|go ahead|do it|approve|approved|looks good|change|edit|make it|shorter|longer|add|remove|also|and)\b/i;

/**
 * True when this message is about the user's mail: it says so itself, or it is a short reply ("yes, send it") to a
 * conversation whose last few messages were about mail. A new, complete request ("calculate 18% of 84") is judged by
 * its own words only, so a mail exchange earlier never takes its tools away.
 */
export function aboutMail(text: string, recent: readonly string[] = []): boolean {
  if (MAIL_WORDS.test(text)) return true;
  return text.length <= 60 && ELLIPTICAL.test(text) && recent.slice(-4).some((t) => MAIL_WORDS.test(t));
}

/** Tools only a message about them needs (ADR-0345): every tool's description is paid for on every call, out of about 8,000 free tokens a minute. */
const TIMES = /\b(?:remind(?:er)?s?|alarms?|every|daily|weekly|weekdays?|schedules?|calendar|events?|appointments?|tomorrow|tonight|o'?clock|noon|midnight|\d{1,2}(?::\d\d)? ?[ap]\.?m)\b/i;
const TOPICS: { tools: readonly string[]; words: RegExp }[] = [
  { tools: ["iphone_setup", "iphone_do", "iphone_send_text"],
    words: /\b(?:i ?phones?|my (?:phone|cell)|shortcuts?|alarms?|timers?|flash ?light|torch|brightness|volume|low power|battery|do not disturb|dnd|calendar|(?:apple |new )?notes? (?:on|in) my|where am i|open (?:the |this |my )?(?:link|page|site)|(?:text|message|sms) (?:\+?\(?\d|my \w+|him|her|them|someone)|from my (?:own )?(?:phone )?number)\b|\btext (?:to )?\+?\(?\d/i },
  { tools: ["start_job"],
    words: /\b(?:research|reports?|compar\w+|analy[sz]\w+|investigat\w+|competitors?|suppliers?|options|plan|proposal|in the background|long(?:er)? job|step by step|(?:every|all|each) of|deep dive|find (?:me )?(?:\d+|several|all|the best)|jobs?)\b/i },
  { tools: ["schedule_job", "list_jobs", "cancel_job"],
    words: /\b(?:every (?:single )?(?:day|morning|evening|night|week\w*|hour|mon|tues?|wednes|thurs?|fri|satur|sun)\w*|daily|weekly|each (?:day|morning|week|evening)|recurring|repeat(?:ing|edly)?|on a schedule|scheduled?|jobs?|in the background|what'?s running|cancel)\b/i },
  { tools: ["forget_file", "forget_memory"], words: /\b(?:delete|forget|remove|erase|clear|trash|get rid|borra\w*|elimina\w*|olvida\w*|supprime\w*|oublie\w*|l[öo]sch\w*|vergiss)\b/i },
  { tools: ["get_weather"],
    words: /\b(?:weather|forecasts?|rain(?:s|ing|y|coat)?|snow(?:s|ing|y|fall)?|storms?|stormy|thunder\w*|hurricanes?|tornado(?:es)?|blizzards?|umbrella|jacket|coat|sunny|cloudy|windy|humid\w*|temperatures?|degrees|(?:hot|cold|warm|cool|chilly|freezing|icy|nice|wet|dry) (?:out|outside|today|tonight|tomorrow|there|this)|how (?:hot|cold|warm)|clima|pron[oó]stico|llov\w+|llover|lluvia|llueve|nieve|nevar|qu[eé] tiempo|m[eé]t[eé]o|pluie|pleuvoir|pleut|neige|quel temps|wetter|regnet|regnen|regen|schnee|schneit)\b/i },
  { tools: ["set_timezone"], words: /\b(?:time ?zones?|i(?:'m| am| live| moved| just moved)(?: now)? (?:in|to)|my (?:local )?time)\b/i },
];
/** Only with a message about iPhone shortcuts (ADR-0384), which more than its words decides (shortcuts.ts). */
const SHORTCUTS = ["make_shortcut", "read_shortcut"];
/** While one is made only what helps to make it is there: with the rest a model did now what the shortcut is to do later. */
const FOR_A_NEW_ONE = new Set([...SHORTCUTS, "web_search", "read_page", "read_file", "set_timezone"]);
const CLAUSE = "(?:^|[.!?;,]\\s*|\\b(?:and|also|then|plus)\\s+)(?:(?:and|also|then|please)\\s+)*";
const BESIDE: Record<string, RegExp> = { set_reminder: new RegExp(`${CLAUSE}remind me\\b`, "i"), remember: new RegExp(`${CLAUSE}remember\\b`, "i") };
/** What makes room first when a message is about several of these at once. */
const FIRST_OUT = ["email_compose", "email_read", "email_search", "email_list", "submit_feedback", "make_spreadsheet", "cancel_reminder", "list_reminders", "read_page", "research"];

/** The topic tools this message (or, for a short answer, the talk just before it) is about. */
function onTopic(text: string, recent: readonly string[], zoneKnown: boolean): Set<string> {
  const short = text.trim().length <= 60;
  const talk = short ? recent.slice(-2).join("\n") : "";
  const on = new Set(TOPICS.filter((t) => t.words.test(text) || (talk !== "" && t.words.test(talk))).flatMap((t) => t.tools));
  if (!zoneKnown && (TIMES.test(text) || (short && /\b(?:time zone|(?:which|what) city)\b/i.test(talk)))) on.add("set_timezone");
  return on;
}

/**
 * At most `max` of `all`, in their own order. Topic tools (iPhone, longer jobs, time zone, shortcuts) go only with a message
 * about them. At or under the limit nothing else is cut. Over it, a mail turn keeps every mail tool and a few general ones; any
 * other turn keeps every general tool and the four mail tools that read or start a draft, and FIRST_OUT makes room.
 */
export function offerTools(all: readonly ToolSpec[], text: string, recent: readonly string[] = [], max = MAX_OFFERED_TOOLS, zoneKnown = true, shortcut?: ShortcutTalk): ToolSpec[] {
  const topical = new Set([...TOPICS.flatMap((t) => t.tools), ...SHORTCUTS]), on = onTopic(text, recent, zoneKnown);
  if (shortcut) for (const name of SHORTCUTS) on.add(name);
  if (shortcut && shortcut !== "about") {
    if (!zoneKnown) on.add("set_timezone"); // one that starts at a time needs it
    for (const name of ["iphone_setup", "iphone_do", "iphone_send_text", "start_job", "schedule_job", "list_jobs", "cancel_job"]) on.delete(name);
  }
  let list = all.filter((s) => !topical.has(s.name) || on.has(s.name));
  if (shortcut === "make") return list.filter((s) => FOR_A_NEW_ONE.has(s.name) || BESIDE[s.name]?.test(text)).slice(0, max);
  if (list.length <= max) return list;
  const isMail = (s: ToolSpec) => s.name.startsWith("email_");
  const mail = all.some(isMail) && aboutMail(text, recent); // without mail there is nothing to make room for (E-1629)
  list = list.filter((s) => mail ? isMail(s) || WITH_MAIL.includes(s.name) || SHORTCUTS.includes(s.name) : !isMail(s) || MAIL_GLANCE.includes(s.name));
  if (!mail) for (const name of FIRST_OUT) { if (list.length <= max) break; list = list.filter((s) => s.name !== name); }
  return list.slice(0, max);
}
