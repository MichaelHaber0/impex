// Which tools one public-chat model call is offered (E-355). The public assistant has 24 tools once mail is on, and some
// free tool-capable models refuse a request with more than 16 ("maximum 16 tools"), so every answer that needed one of
// them failed and fell to the next model (or to nothing). The registry still holds every tool: only the list sent to the
// model is cut, to what the message is about. A tool the model was not offered cannot be called (the registry's own
// run is untouched, but the model never sees its name).
import { PDF_WORDS, PHOTO_WORDS } from "../shared/edit-words.ts";
import { STRESS_TOOL } from "../models/stress.ts";
import type { ToolSpec } from "../models/types.ts";
import type { ShortcutTalk } from "./shortcuts.ts";
import { ASKS_TO_DELETE } from "./told.ts";
import { LEAVE_WORDS } from "../shared/leave-words.ts";
import { MEETING_TOOLS, MEETING_WORDS } from "../shared/meeting-words.ts";
import { LINK_WORDS } from "../shared/link-words.ts";
import { LIST_WORDS } from "../shared/list-words.ts";
import { aboutModelTest } from "../shared/model-test-words.ts";
import { MONEY_WORDS } from "../shared/money-words.ts";
import { COMPARE_WORDS } from "../shared/compare-words.ts";
import { HUMANIZE_WORDS } from "../shared/humanize-words.ts";
import { NEWS_WORDS } from "../shared/news-words.ts";
import { PICTURE_WORDS } from "../shared/picture-words.ts";
import { PLACE_WORDS } from "../shared/place-words.ts";
import { MOVING_WORDS, SOUND_WORDS } from "../shared/moving-words.ts";
import { RECORD_TOOLS } from "../records/tools.ts";
import { RECORD_WORDS } from "../shared/record-words.ts";
import { PROGRAM_WORDS } from "../shared/program-words.ts";
import { aboutSong, saysSong } from "../shared/song-words.ts";
import { says } from "../shared/typos.ts";
import { DAY_WORDS, TOUCH_WORDS } from "../shared/people-words.ts";
import { STUDY_WORDS } from "../shared/study-words.ts";
import { WATCH_WORDS } from "../shared/watch-words.ts";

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
  if (says(text, MAIL_WORDS)) return true;
  return text.length <= 60 && ELLIPTICAL.test(text) && recent.slice(-4).some((t) => says(t, MAIL_WORDS));
}

/** Tools only a message about them needs (ADR-0345): every tool's description is paid for on every call, out of about 8,000 free tokens a minute. */
const TIMES = /\b(?:remind(?:er)?s?|alarms?|every|daily|weekly|weekdays?|schedules?|calendar|events?|appointments?|tomorrow|tonight|o'?clock|noon|midnight|\d{1,2}(?::\d\d)? ?[ap]\.?m)\b/i;
const TOPICS: { tools: readonly string[]; words: RegExp | ((text: string) => boolean) }[] = [
  { tools: ["iphone_setup", "iphone_do", "iphone_send_text"],
    words: /\b(?:i ?phones?|my (?:phone|cell)|shortcuts?|alarms?|timers?|flash ?light|torch|brightness|volume|low power|battery|do not disturb|dnd|calendar|(?:apple |new )?notes? (?:on|in) my|where am i|open (?:the |this |my )?(?:link|page|site)|(?:text|message|sms) (?:\+?\(?\d|my \w+|him|her|them|someone)|from my (?:own )?(?:phone )?number)\b|\btext (?:to )?\+?\(?\d/i },
  // Reminders that came, wait or repeat, another time for them (ADR-0421); to-dos, the calendar and free time (ADR-0422).
  { tools: ["move_reminder"],
    words: /\b(?:snooze\w*|postpone\w*|resched\w+|re-?mind(?:er|ers)?|(?:push|move|bump|shift|put) (?:it|that|this|them|my|the|back|off)|(?:do|ask|tell|text|ping) me (?:again|later)|not now|an? \w+ later|instead)\b/i },
  { tools: ["todo"],
    words: /\b(?:to-?dos?|to do list|tasks?|check ?list|(?:my|the|a|grocery|groceries|shopping|packing|on|to|off) (?:\w+ )?list|grocer(?:y|ies)|due|overdue|deadlines?|tick(?:ed)? off|cross(?:ed)? off|(?:i|we)(?:'ve| have)? (?:already )?(?:did|done|finished|paid|bought|sent|called|booked) (?:it|that|them|the|my))\b|^\W*(?:done|did it|all done|finished)\W*$/i },
  { tools: ["calendar", "find_free_time"],
    words: /\b(?:calendars?|appointments?|meetings?|events?|agenda|my (?:day|week|schedule)|free (?:time|slots?|on|at|this|next|tomorrow|today|for|when|between)|(?:am|are|when|if) (?:i|we) (?:\w+ )?(?:free|busy|available)|availab\w+|open slots?|clash\w*|conflicts?|double[- ]?book\w*|resched\w+|(?:push|move|bump|shift) (?:my|the|it|that)|fit (?:in|it)|find (?:\w+ )?(?:a time|time|\d+ (?:min\w*|hours?)|an hour)|busy)\b/i },
  // Yearly days and whom they want to stay in touch with (ADR-0433).
  { tools: ["important_dates"], words: DAY_WORDS },
  { tools: ["keep_in_touch"], words: TOUCH_WORDS },
  // When to leave for something (ADR-0441).
  { tools: ["leave_by"], words: LEAVE_WORDS },
  // What was decided in a meeting or call and who does what (ADR-0439).
  { tools: MEETING_TOOLS, words: MEETING_WORDS },
  { tools: ["start_job"],
    words: /\b(?:research|reports?|compar\w+|analy[sz]\w+|investigat\w+|competitors?|suppliers?|options|plan|proposal|in the background|long(?:er)? job|step by step|(?:every|all|each) of|deep dive|find (?:me )?(?:\d+|several|all|the best)|jobs?)\b/i },
  { tools: ["schedule_job", "list_jobs", "cancel_job"],
    words: /\b(?:every (?:single )?(?:day|morning|evening|night|week\w*|hour|mon|tues?|wednes|thurs?|fri|satur|sun)\w*|daily|weekly|each (?:day|morning|week|evening)|recurring|repeat(?:ing|edly)?|on a schedule|scheduled?|jobs?|in the background|what'?s running|cancel)\b/i },
  { tools: ["forget_file", "forget_memory"], words: ASKS_TO_DELETE },
  { tools: ["get_weather"],
    words: /\b(?:weather|forecasts?|rain(?:s|ing|y|coat)?|snow(?:s|ing|y|fall)?|storms?|stormy|thunder\w*|hurricanes?|tornado(?:es)?|blizzards?|umbrella|jacket|coat|sunny|cloudy|windy|humid\w*|temperatures?|degrees|(?:hot|cold|warm|cool|chilly|freezing|icy|nice|wet|dry) (?:out|outside|today|tonight|tomorrow|there|this)|how (?:hot|cold|warm)|clima|pron[oó]stico|llov\w+|llover|lluvia|llueve|nieve|nevar|qu[eé] tiempo|m[eé]t[eé]o|pluie|pleuvoir|pleut|neige|quel temps|wetter|regnet|regnen|regen|schnee|schneit)\b/i },
  { tools: ["find_song"], words: aboutSong },
  { tools: ["schedule_job", "list_jobs", "cancel_job"], words: WATCH_WORDS },
  // What changed between two versions of a text (ADR-0436).
  { tools: ["compare_files"], words: COMPARE_WORDS },
  // A text that is to sound like a person wrote it (ADR-0486).
  { tools: ["humanize_text"], words: HUMANIZE_WORDS },
  { tools: ["make_file"],
    words: /\b(?:csv|tsv|json|xml|ya?ml|svg|html?|css|markdown|srt|subtitles?|javascript|typescript|python|java|sql|(?:source )?code|scripts?|(?:web|landing|one)[- ]?(?:page|site)r?s?|(?:text|code|web|html?) files?|(?:as|in|into|send|make|give) (?:me )?(?:a|an|one) (?:(?!word|excel|pdf)\w+ )?file|\.\w{2,5} files?|(?:make|build|create|code|design|program|write)(?: me| us)? (?:(?!word|excel|pdf)[\w'’-]+ ){0,4}(?:pages?|apps?|games?|calculators?|quiz(?:zes)?|countdowns?|stopwatch))\b/i },
  { tools: ["make_slides"], words: /\b(?:power ?points?|pptx?|slides?|slide ?(?:shows?|decks?)|presentations?|keynote|(?:pitch|slide) decks?)\b|מצגת|\bpr[eéä]sentaci[oó]n|\bpr[eéä]sentation|\bapresenta[cç]/iu },
  { tools: ["make_animation"], words: MOVING_WORDS },
  { tools: ["make_sound"], words: SOUND_WORDS },
  { tools: ["make_event"], words: /\b(?:calendars?|ics|(?:calendar |meeting |party )?invit(?:e|ation)s?|events?|appointments?|(?:class|work|practice|game|training) schedules?)\b/i },
  { tools: ["make_contact"], words: /\b(?:contact (?:cards?|files?)|v-?cards?|vcf|business cards?|(?:my|to|as a|new) contacts?|save (?:\w+ ){1,4}(?:number|contact))\b/i },
  { tools: ["make_qr"], words: /\b(?:qr|bar ?codes?|scan(?:nable)? codes?)\b/i },
  { tools: ["make_chart"], words: /\b(?:charts?|graphs?|plot(?:s|ted)?|histograms?|visuali[sz]e|pie|diagrams?|infographics?)\b/i },
  { tools: ["make_picture"], words: PICTURE_WORDS },
  // Work on a PDF or a photo they sent (ADR-0451).
  { tools: ["edit_pdf"], words: PDF_WORDS },
  { tools: ["edit_photo"], words: PHOTO_WORDS },
  { tools: ["run_program"], words: PROGRAM_WORDS },
  { tools: ["find_places", "directions"], words: PLACE_WORDS.test },
  { tools: ["one_tap_link"], words: LINK_WORDS },
  { tools: ["todo"], words: LIST_WORDS },
  // The book of dated entries (ADR-0430). "Done" may answer the question IMPEX asked about a habit.
  ...RECORD_TOOLS.map((name) => ({ tools: [name], words: name === "habit" ? new RegExp(`${RECORD_WORDS.habit.source}|\\bhave you done “|\\bnot done yet today:`, "iu") : RECORD_WORDS[name] })),
  { tools: ["flashcards", "quiz"], words: STUDY_WORDS }, // ADR-0437; an open quiz offers them too (conversation.ts)
  { tools: ["exchange_rate"], words: MONEY_WORDS },
  { tools: ["news"], words: NEWS_WORDS },
  { tools: [STRESS_TOOL], words: aboutModelTest },
  { tools: ["world_clock"],
    words: /\b(?:what(?:['’]?s| is)? (?:the )?(?:current |exact |local )?time(?: is it)?(?! (?:does|do|should|will|did|are|was|limit|to|for))|(?:time|clock)(?: is it| zones?| difference| now| right now)? (?:in|at|over in|between) (?!a |an |the |my |time\b|once|all\b|least)|time (?:zones?|difference)|hours? (?:ahead|behind)|(?:their|your|my|local|\w+) time,? what|(?:late|early|morning|night|awake|asleep) (?:is it )?(?:in|there|over there)|\d ?[ap]\.?m\.? (?:in|(?:[a-z]{2,4}|their) (?:time|to|in)))\b|\bawake (?:now|right now|yet)\b/i },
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
  const about = (words: string, topic: (typeof TOPICS)[number]) => (typeof topic.words === "function" ? topic.words(words) : says(words, topic.words));
  const on = new Set(TOPICS.filter((t) => about(text, t) || (short && recent.slice(-2).some((m) => about(m, t)))).flatMap((t) => t.tools));
  if (!zoneKnown && (says(text, TIMES) || (short && /\b(?:time zone|(?:which|what) city)\b/i.test(talk)))) on.add("set_timezone");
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
  // What this message itself is about stays; the last of the others go (the quiz that waits for its answer was the seventeenth).
  const own = onTopic(text, [], true);
  while (list.length > max && list.some((s) => !own.has(s.name))) list = list.toSpliced(list.findLastIndex((s) => !own.has(s.name)), 1);
  return list.slice(0, max);
}

/** Tools that answer straight away what a web search only finds pages about. */
const DIRECT: ReadonlySet<string> = new Set(["find_places", "directions", "one_tap_link", "exchange_rate", "news", "world_clock"]);
/**
 * Said once under a search's result when the message has a tool of its own that was not used: in the live round six searches in a
 * row for a flight's status or a shop's hours ended without an answer, with that tool on offer all the time.
 */
export function directNote(text: string, offered: readonly ToolSpec[], called: ReadonlySet<string>): string {
  const on = onTopic(text, [], true), fit = offered.filter((s) => DIRECT.has(s.name) && on.has(s.name));
  return fit.length && !fit.some((s) => called.has(s.name)) ? `\n\nThere is a tool for exactly this: ${fit.map((s) => s.name).join(", ")}. Use it before you search again.` : "";
}

/** What does most things there is no tool of its own for, with what it is for (a second look at a "no", ADR-0399). */
const WIDE: readonly [string, string][] = [
  ["web_search and read_page", "anything on the web"], ["run_program", "anything a small program works out or converts"], ["make_document", "a Word or PDF file"], ["make_spreadsheet", "a table as a file"], ["make_file", "a web page, CSV, code or any text file"],
  ["start_job", "long work in the background"], ["schedule_job", "watching or repeating something"],
];
/**
 * The tools for a second look, at most `max`: those his words and the sentence that said no are about, then the wide ones, then
 * the rest. `fit` names the topic tools for exactly this that were not called yet (after a try only what the no itself names
 * counts), `wide` the general ones that are there.
 */
export function offerAgain(all: readonly ToolSpec[], text: string, no: string, recent: readonly string[], o: { called: ReadonlySet<string>; tried: boolean; zoneKnown: boolean }, max = MAX_OFFERED_TOOLS): { tools: ToolSpec[]; fit: string[]; wide: string[] } {
  const about = `${text}\n${no}`, here = new Set(all.map((s) => s.name));
  const topical = [...new Set(TOPICS.flatMap((t) => t.tools))], on = onTopic(about, recent, o.zoneKnown), named = o.tried ? onTopic(no, [], true) : on;
  // aboutSong reads widely, for a person's words only: "the web search does not answer" is no line of a song.
  const fit = topical.filter((n) => here.has(n) && named.has(n) && !o.called.has(n) && (n !== "find_song" || aboutSong(text) || saysSong(no)));
  const wide = WIDE.map(([names, what]) => ({ names: names.split(" and "), what })).filter((w) => w.names.every((n) => here.has(n)));
  const first = [...new Set([...on, ...wide.flatMap((w) => w.names), ...offerTools(all, about, recent, max, o.zoneKnown).map((s) => s.name)])].filter((n) => here.has(n)).slice(0, max);
  return { tools: all.filter((s) => first.includes(s.name)), fit, wide: wide.filter((w) => !w.names.some((n) => fit.includes(n))).map((w) => `${w.names.join(" and ")} (${w.what})`) };
}
