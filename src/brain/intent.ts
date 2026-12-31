// Tool groups load on demand (ADR-0019), which costs a whole model call each time. When Michael's own words
// already say which group the task needs, load it up front (ADR-0021): on the free models, where a call can
// mean a minute's wait, that turn is worth saving. Deterministic: a word list per group, nothing learned.
import { DAY_WORDS, TOUCH_WORDS } from "../shared/people-words.ts";
import type { ToolGroup } from "../tools/registry.ts";
import { aboutShortcuts, asksForShortcut } from "../shortcuts/asked.ts";
import { EDIT_WORDS } from "../shared/edit-words.ts";
import { BRING_WORDS, holdsBrought, UNDO_BRING } from "../shared/memory-import.ts";
import { COMPARE_WORDS } from "../shared/compare-words.ts";
import { HUMANIZE_WORDS } from "../shared/humanize-words.ts";
import { WHEN_LANDS } from "../shared/folder-words.ts";
import { LINK_WORDS } from "../shared/link-words.ts";
import { STYLE_WORDS } from "../shared/mail-style-words.ts";
import { MEETING_WORDS } from "../shared/meeting-words.ts";
import { aboutModelTest } from "../shared/model-test-words.ts";
import { MONEY_WORDS } from "../shared/money-words.ts";
import { MOVING_OR_SOUND } from "../shared/moving-words.ts";
import { NEWS_WORDS } from "../shared/news-words.ts";
import { PICTURE_WORDS } from "../shared/picture-words.ts";
import { LEAVE_WORDS } from "../shared/leave-words.ts";
import { PLACE_WORDS } from "../shared/place-words.ts";
import { PROGRAM_WORDS } from "../shared/program-words.ts";
import { aboutSong } from "../shared/song-words.ts";
import { aboutRecords } from "../shared/record-words.ts";
import { readable } from "../shared/typos.ts";
import { STUDY_WORDS } from "../shared/study-words.ts";
import { WATCH_WORDS } from "../shared/watch-words.ts";

const either = (...all: readonly { test(text: string): boolean }[]) => ({ test: (t: string) => all.some((r) => r.test(t)) });
/** IMPEX's own computer in the cloud (ADR-0469); "my computer" is his. */
const OWN_COMPUTER = /\b(?:(?:your|its|impex'?s?) (?:own )?(?:\w+ )?(?:computer|pc|machine|desktop)|(?:cloud|virtual|linux) (?:computer|pc|desktop|machine)|libre ?office)\b/i;
const HINTS: Record<string, { test(text: string): boolean }> = {
  // His own YouTube account (ADR-0514).
  youtube: /\b(youtube|(?:my|his) subscriptions|subscribed? to|playlists?|liked videos?|watch later|(?:my|his) (?:saved |favou?rite )?(?:videos?|tutorials?|channels?))\b/i,
  computer: OWN_COMPUTER,
  // iPhone shortcuts people ask for (ADR-0384), not the ones IMPEX uses to work his phone (group iphone).
  shortcuts: { test: aboutShortcuts },
  research: /\b(research|learn (?:how|about|to use|the basics)|teach yourself|study (?:the|how|up on)|read up on|tutorials?|(?:official )?documentation|fact[- ]?check|cross[- ]?check|verify (?:the |whether |that )?\w*|(?:primary|reliable|credible|original|good) sources?|cite|citations?|credib\w*|contradict\w*|evidence|due diligence|market (?:research|analysis)|competitor (?:research|analysis)|literature review|how reliable)\b/i,
  business: /\b(business(es)?|saunders|leads?|prospects?|campaigns?|brevo|revenue|wholesale|emergency stop|stop everything)\b/i,
  rules: /\b(rules?|directives?|mute[ds]?|unmute|(?:stop|quit|no more) (?:\w+ ){0,2}(?:remind\w*|notif\w*|alert\w*|telling me|bugging me)|standing (rules?|instructions?|orders?)|until i say( so)?|until (i tell you|further notice)|from now on|going forward|lift (the |that |rule)|what did i tell you not|authori[sz]\w*|pre-?approv\w*|revoke|take back (?:the |that )?(?:permission|approval))\b/i,
  pc: /\b(spotify|music|song|playlist|play|pause|skip|next track|previous track|volume|opera( gx)?|files?|folders?|directory|desktop|downloads?|documents|open|launch|start|run|install|uninstall|apps?|programs?|windows?|click|type|press|screenshot|screen|pc|computer|laptop|powershell|command|terminal|clipboard|process(es)?|shut ?down|restart|volume|wi-?fi|bluetooth|settings|delete|rename|move|copy|notepad|chrome|edge|excel|word|spotify|say|speak|aloud|read (it |this )?out|scanned|(?:the|this|that|my|a) scan|receipts?|handwrit\w*|(?:[\w-]+\.)(?:pdf|docx|pptx|xlsx|png|jpe?g|heic|webp))\b/i,
  browser: /\b(browser|browse|websites?|web ?sites?|web ?pages?|sign ?up|log ?in|login|register|fill (in|out)|forms?|book|order|buy|purchase|checkout|cart|youtube|google|amazon|ebay|linkedin|twitter|facebook|instagram|reddit|online)\b/i,
  toolmaker: /\b((create|write|make|build)\s+(yourself\s+)?(a\s+|your own\s+)?(new\s+)?(tool|script)|custom tool|your own tools?|run_tool|create_tool)\b/i,
  adapters: /\b(adapters?|no tool (?:for|to)|missing (?:tool|capability|capabilities)|build (?:yourself )?an? (?:integration|connector|adapter)|(?:a|the) tool (?:for|that) (?:\w+ ){0,3}(?:doesn.t|does not) exist)\b/i,
  iphone: /\b(i ?phones?|my (?:phone|cell)(?:'s)?|alarms?|timers?|flash ?light|torch|brightness|low power|do not disturb|from my (?:own )?(?:phone )?number|where am i)\b/i,
  goals: /\b(goals?|missions?|projects?|in the background|background|keep working|keep going|overnight|until (it'?s |it is )?(done|finished)|on your own|autonomous(ly)?|long[- ]running|while i('m| am) (away|asleep|sleeping|out|gone|driving|at (work|school)|in (class|a meeting))|while (my |the )?(pc|computer|laptop) is (off|asleep|closed))\b/i,
  contacts: either(/\b(contacts?|customers?|clients?|suppliers?|vendors?|buyers?|leads?|partners?|who is|who's|who was|relationship|crm|address book|phone number|email address|follow[- ]?up with|last (talked|spoke|emailed|heard)|introduce|reach out|write to|email (him|her|them)|my (brother|sister|mom|dad|mother|father|wife|husband|friend|boss|cousin|uncle|aunt))\b/i, DAY_WORDS, TOUCH_WORDS),
  data: either(/\b(csv|tsv|xlsx|excel|spreadsheets?|sheets?|datasets?|data ?set|tables?|rows?|columns?|dedupe|de-?duplicate|duplicates?|averages?|totals?|sum (of|up)|group(ed)? by|pivot|clean (up )?(the |this |my )?(data|list|file)|merge (the |two )?(lists|files|sheets)|charts?|graphs?|plot|docx|word (doc|document|file)|pdfs?|documents?|reports?|proposals?|letters?|price ?lists?|quotes?|invoices?|one-?pagers?|brochures?|owes?|owed|owing|overdue|unpaid|receivables?|expenses?|transactions?|bank statements?|kpis?|content calendar|posting plan)\b/i, COMPARE_WORDS),
  // Exact work for a small program, and calendar or contact files for his phone (ADR-0400).
  program: PROGRAM_WORDS,
  moving: MOVING_OR_SOUND,
  // Work on a PDF, a photo or a video he has (ADR-0451).
  edits: EDIT_WORDS,
  links: LINK_WORDS,
  writing: HUMANIZE_WORDS,
  // Who owes him, spending, habits, hours, saved links, the journal (ADR-0430).
  records: { test: aboutRecords },
  study: STUDY_WORDS,
  cards: /\b(?:ics|v-?cards?|vcf|(?:contact|business) cards?|contact files?|invit(?:e|ation)s?|calendar (?:files?|events?|invites?|entr(?:y|ies))|(?:add|put|save|send|make|create|export|turn|block)\b[^.?!\n]{0,80}\b(?:calendars?|events?|appointments?|contacts?))\b/i,
  // The website and app builder (ADR-0245): building, previewing and testing a site in a real browser.
  // Read-only business analyses over files in a workspace (ADR-0270): pricing, stock, orders, supplier quotes, reconciliation, competitor prices.
  bizops: /\b(pricing (?:analysis|review|check|strategy|report)|(?:my|our) (?:pricing|prices|margins?|inventory)|(?:check|review|analy[sz]e|optimi[sz]e) (?:my |our |the )?(?:prices|pricing|margins?)|(?:profit|gross|minimum) margins?|markups?|inventory (?:report|levels?|check|analysis|count)|stock ?levels?|stock[- ]?outs?|out of stock|reorder\w*|dead stock|days of cover|orders? report|report on (?:my |our |the )?orders|(?:late|stuck|overdue) orders|supplier quotes?|(?:compare|rank) (?:the |my |our )?(?:supplier|vendor) (?:quotes|prices|offers)|landed cost|reconcil(?:e|ed|ing|iation)s?\b[^.?!]{0,60}\b(?:books|bank|accounts?|ledger|statements?|payments?|invoices?|spreadsheets?|transactions?)|bank statements? (?:against|vs\.?|with) (?:the |my |our )?(?:ledger|books|accounts)|competitors?'? (?:prices|pricing|price changes|monitoring)|(?:monitor|track|watch) (?:my |our |the )?competitors?)\b/i,
  // Watching a delivered site or app and repairing a confirmed failure (ADR-0273).
  maintenance: /\b(?:keep (?:it |(?:my|our|the) (?:\w+ ){1,2})(?:running|working|healthy|up)|monitor (?:my |our |the )?(?:\w+ )?(?:site|app|api|website|product)s?|watch (?:my |the )?(?:site|app|api|website)|(?:site|app|website|api) (?:is )?(?:down|broken)|(?:site|website|app|product) maintenance|maintenance (?:of|for) (?:my |our |the )?(?:\w+ )?(?:site|app|api|website|product)|uptime (?:monitor\w*|check|report|of (?:my |our |the )?(?:\w+ )?(?:site|app|api|website|product))|health ?checks? (?:of|for|on) (?:my |the )?(?:site|app|api|website)|repair (?:my |the )?(?:site|app))\b/i,
  site: /\b(?:(?:build|make|create|design|generate|launch|develop|redesign|prototype)\s+(?:me\s+|us\s+)?(?:an?\s+|the\s+|my\s+|our\s+)?(?:(?:[\w-]+\s+){0,2}(?:web ?sites?|web ?apps?|landing pages?|home ?pages?|portfolio sites?|online shop|web ?stores?|pwa)|(?:new\s+|simple\s+|small\s+|whole\s+|complete\s+|full\s+|one-page\s+|responsive\s+|professional\s+|free\s+)+sites?)|(?:test|check|audit|review|verify|qa)\s+(?:my\s+|the\s+|this\s+|our\s+)?(?:web ?sites?|web ?apps?|landing pages?|site|pages?\s+(?:layout|design))|lighthouse|responsive(?:ness)?|mobile[- ]friendly|(?:site|website|web ?page)\s+(?:design|builder|preview|check|test)\w*)\b/i,
  pet: /\b(electron|desktop pet|(my|the|your|impex'?s?) pet|pet)\b/i,
  workspace: /\b(workspaces?|sandbox(ed)?|(build|make|create|code|write) (me |us )?(an? |the |my )?(new )?(app|web ?app|website|web ?site|site|landing page|game|dashboard|prototype|tool|program|calculator|script)|(make|create|build|generate|prepare) (me |us )?(an? |the )?(spreadsheet|excel( file| sheet)?|word (doc|document|file)|powerpoint|presentation|slide ?deck|slides|deck|pdf|zip( file)?)|pptx|xlsx|docx|continue (building|working on|the)|(the|my|that) project|(publish|deploy|host) (it|this|that|the|my) (site|website|page)|cloudflare|pages\.dev)\b/i,
  web: /(\b(browse|browsing|scrape|scraping|crawl|visit|go to|look (it )?up on|open (the |this |that |their )?(site|page|website|web ?page|link|url)|(on|from|at|of) (the |this |that |their |a |his |her )?(site|page|website|web ?page|web ?site)|fill (in|out) (the |this |a )?(form|application)|extract|research|compare (the )?(prices|products|options|plans)|price comparison)\b|https?:\/\/|\bwww\.)/i,
  machines: /\b(cloud|server|computer use|which (machine|computer)|where (should|does|will|do) (it|this|that|work|jobs?) run|run (it |this )?(on|in) the (cloud|server)|specs?|specifications|how much (ram|memory)|cpus?|cores)\b/i,
  delegation: /\b(sub-?agents?|delegat\w*|team of|specialists?|researchers?|in depth|in-depth|deep (dive|research)|research|compare|comparison|investigate|analy[sz]e|ultracode|in parallel)\b/i,
  learning:/\b(lessons?|learn(ed|ing)?|mistakes?|improve yourself|self[- ]improve|post-?mortem|what went wrong|get better)\b/i,
  observe: /\b(observers?|observe|watch[- ]only|read[- ]only access|canvas|instructure|homework|due dates?|grades?|(rss|atom|news) feeds?|ical|\.ics|calendar (feed|link)|imap|webhooks?|qr ?codes?|pairing|scan(ning)? (a |the )?(qr|code))\b/i,
  connections: /\b(connect(ion|or|ed)?s?|(?:my|which|what) accounts?|signed in|logged in|integrat\w*|hook (it |this )?up|plug ?ins?|mcp|link (my|your|it)|sign in to|youtube|notion|slack|linear|canva|stripe|higgsfield|github|jira|asana|trello|discord|dropbox|figma|spotify|hubspot|salesforce|shopify|airtable|zapier|(g|e-?)?mail accounts?|(another|second|other|new) (g|e-?)mail( account)?|add (my |the )?[\w-]+ (g|e-?)mail)\b/i,
  world: /\b(chatgpt|chat gpt|openai|ask claude|second opinion|draw|image of|picture of|generate an? (image|picture|logo)|make an? (image|picture|logo)|wikipedia|wiki|news|headlines?|exchange rate|currenc(y|ies)|convert \d|usd|eur|ils|shekels?|dollars?|euros?|rss|feed|who (is|was)|encyclop\w*)\b/i,
  lookup: /\b(directions?|how (far|long) (is it |does it take )?(to|from)|distance|drive (to|from)|driving|route to|map of|where is|address of|coordinates|translat\w*|in (spanish|hebrew|french|german|arabic|russian|italian|chinese|japanese|portuguese)|define|definition|meaning of|what does .{1,30} mean|dictionary|synonyms?|holidays?|day off|research|papers?|studies|study on|scientific|academic|books?|authors?|qr ?codes?|domains?|whois|registrar|stocks?|shares?|ticker|share price|stock price|crypto\w*|bitcoin|ethereum|coins?|market price|npm|pypi|pip package|package|wayback|archived?|old version of|air quality|aqi|pollution|pollen|smog|sunrise|sunset)\b/i,
  dashboard: /\b(back(?:ed)? ?up (?:my|your|all|everything|impex|what you)|(?:impex|data|last|latest|daily|yesterday.s) backup|backups|backup of (?:my|your|all|everything|impex|what you)|restore (?:(?:the|my|your|a|last|latest|yesterday.s) )*(?:data|backup|memory)|settings?|quiet hours|do not disturb|don.t (text|message|bother) me (at night|between|after|before)|i ?message|autonomy|private routing|set ?up status|status page|chores?|fix (the )?(setup|env)|logs?|event log|workflows?|proposals?|proposed (skills?|lessons?)|vault|reconnect|morning briefing|evening recap|news watch|weekly improve|model health|correct (a |that |the )?(memory|note)|that.s (wrong|not right) in (your )?memory|approvals?|pending (approvals?|questions?))\b/i,
  models: /\b(models?|providers?|rate[- ]?limits?|quota|free (tier|api|llm)s?|groq|gemini|openrouter|cerebras|mistral|ollama|llms?|out of (credits?|usage|tokens)|token (usage|limit)s?|usage limits?|api[- ]?keys?|free (models?|brains?))\b/i,
  code: /\b(downloads?|open[- ]source|libraries|library|packages?|clone|github|repos?|cod(e|ing)|program(s|ming)?|scripts?|functions?|bugs?|debug\w*|compil\w*|refactor\w*|repo(sitory|s)?|git(hub)?|commits?|pull requests?|typescript|javascript|python|java|c\+\+|c#|rust|golang|html|css|react|next\.?js|node(\.?js)?|npm|pip|sql|apis?|endpoints?|unit tests?|test suite|lint\w*|stack ?trace|exceptions?|implement\w*|web ?(site|page|app)s?|front[- ]?end|back[- ]?end|database|algorithms?|regex\w*|json|yaml|docker|deploy\w*|software|developer|source|dev ?server|localhost|background process(es)?)\b/i,
  self: /\b(tell claude|report (it|this|that|the (bug|problem|error)) to claude|(have|get|ask) claude to|claude (should )?(fix|look at)|your(self| own)? ?(code|source|program|software)|(edit|change|improve|update|upgrade|modify|fix|rewrite|extend|patch|restart|rebuild) (yourself|impex)|(edit|change|improve|update|upgrade|modify|fix|rewrite|extend) your (own )?(code|source|ui|interface|website|window|tools?|prompt|design|look)|self[- ]?(edit|update|modif\w+|upgrade|improve\w*)|impex('s)? (code|source|ui|repo|window|website)|to (yourself|impex)\b|undo (your|the) (last )?(change|update|edit)s?)\b/i,
  library: either({ test: (t: string) => BRING_WORDS.test(t) || holdsBrought(t) || UNDO_BRING.test(t) }, /\b(skill library|find a skill|search (the )?skills|plugins?|last time|earlier conversation|past conversations?|we (discussed|talked about)|what did (i|we) (say|ask|decide)|remember when|do you remember)\b/i),
  bills: /\b(?:bills?|what(?:['’]s| is| do i have| have i got)? (?:coming )?due|(?:do|did) i (?:owe|have to pay|pay)|i owe|(?:subscription|membership|domain|trial|insurance|policy|registration)s? (?:renew\w*|expir\w*|end\w*|due)|renew\w*|(?:my|any|free) (?:subscriptions?|trials?|packages?|parcels?|deliver(?:y|ies))|return windows?|overdue|payments? due|deliver(?:y|ies) (?:coming|arriving|due))\b/i,
  meetings: either(/\b(?:(?:prep(?:are)?|brief|catch|fill) (?:me|us) (?:up |in )?(?:\d+ min(?:ute)?s? )?(?:for|on|before|about|with)|get me ready for|meeting (?:prep\w*|briefs?)|(?:briefs?|prep\w*) (?:for|before) (?:my|each|every|the|our)|before i (?:talk|speak|meet|see|call)|(?:about to|gonna|going to) meet|who(?:['’]s| is| am i| will be) (?:coming to|meeting|in|at|attending) (?:my|the|our|with|next|tomorrow))\b/i, MEETING_WORDS),
  undo: /\b(undo|redo|revert|restore|roll(?:ed)? back|(?:put|bring|get|want|give me) (?:[\w.'-]+ ){1,8}?back\b|(?:as|how|what|way) it was|(?:old|previous|earlier) version|what (?:\w+ ){0,3}?(?:did|have) you (?:just |already |even )?(?:change|delete|remove|overwrite|d[io]|done|been doing|been up to|sen[dt]|save|sched|remember|note)\w*|(?:did|have) you (?:\w+ )?(?:sen[dt]|e-?mail|text|save|schedule|delete|change|cancel)\w*|while i was (?:away|out|gone|asleep|sleeping)|your (?:activity|history)|you (?:deleted|removed|overwrote|changed|cleared) (?:the wrong|my))\b/i,
  // Drive and the emails that wait for an answer (E-2230); searching and sending mail need no group, so the word "email" alone loads nothing.
  email: either(/\b((?:google|my|our|his|the|shared) drive|(?:waiting|waits?) (?:on|for) (?:me|him|her|them|whom?|my (?:reply|answer|response)|an? (?:reply|answer|response))|(?:am|are|was|were) (?:i|we) (?:still )?waiting (?:on|for)|follow[- ]?ups?|(?:haven['’]?t|hasn['’]?t|have not|has not|didn['’]?t|did not|never|not) (?:yet )?(?:replied|reply|answered|answer|responded|respond|(?:heard|written|write|wrote|gotten|got|get) back)|(?:need|have|owe|supposed) (?:\w+ )?(?:to )?(?:reply|answer|respond|a reply|an answer)|unanswered|(?:who|whom) (?:do|should) i (?:still )?(?:owe|reply|answer|write)|ghost(?:ed|ing) me)\b/i, STYLE_WORDS),
  schedule: /\b(snooz\w*|postpon\w*|re-?schedul\w*|(move|push|shift|bump) (it|that|this|my|the)|(remind|tell|ask) me (again|later)|(am|are|when|if) (i|we) (\w+ )?(free|busy|available)|availab\w+|free (time|slots?)|double[- ]?book\w*|clash\w*|overdue|deadlines?|due|to-?do|(tick|cross|check)(ed)? off|grocer(y|ies)|shopping|checklist|(my|the|a|new) (\w+ )?list\b|calendar|my (day|week|schedule|meetings?)|meetings?|appointments?|events?|remind(er)?s?|schedul\w*|every (day|morning|evening|night|hour|week|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d+ ?(min|minutes?|hours?))|tomorrow|tonight|daily|weekly|hourly|alarm|timer|later today|in \d+ ?(min|minutes?|hours?|days?)|at \d{1,2}(:\d{2})? ?(am|pm)?|watch|monitor|keep an eye|let me know when|tell me when|notify me|alert me|whenever|as soon as|goes down|is down|comes back up|price (drops|changes)|cancel (the|my)|briefing)\b/i,
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words that mean a group is wanted, for groups that appear at run time (a connection Michael added). */
export function registerHint(group: string, words: string[]): void {
  const list = words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 3);
  if (list.length) HINTS[group] = new RegExp(`\\b(${list.map(escape).join("|")})\\b`, "i");
}

// A group that cannot work without another: changing IMPEX's own code needs the coding tools.
const NEEDS: Record<string, string[]> = { self: ["code"], site: ["workspace", "web"], bizops: ["workspace"], maintenance: ["workspace"] };

/** Groups a run-time group cannot work without (a website connection is worked on with the browser tools). */
export function registerNeeds(group: string, needs: string[]): void {
  if (group === "self") return; // the built-in pairs stay as they are
  NEEDS[group] = needs.filter((n) => n !== group);
}

/** Words that say a request is about code itself: a test run, a source file, a bug, a refactor. */
const CODING_TASK = /\b(npm (?:run )?test|node --test|pytest|unit tests?|test suite|failing tests?|tests? (?:pass|fail)\w*|(?:write|add|run) (?:the |some |your )?tests?|source code|the code\b|refactor\w*|debug\w*|stack ?trace|bugs?\b|\w+\.(?:js|ts|tsx|jsx|py|rs|go|java|rb|php|cs|cpp|sh)\b)/i;
/** For a coding request, the words a group needs to be wanted at all (the group's general words are too common in code). */
const OWN_WORDS: Record<string, RegExp> = {
  computer: OWN_COMPUTER,
  program: /\b(sudokus?|simulat\w+|dice|(?:random|strong) (?:\w+ )?(?:passwords?|numbers?|names?|winners?)|secret santa|raffles?)\b/i,
  moving: /\b(gifs?|mp3|mp4|ring ?tones?)\b/i,
  writing: /\bhumani[sz]e\b/i,
  edits: /\b(pdfs?|(?:this|that|the|my) (?:photo|picture|video))\b/i,
  records: /\b(owes? me|i owe|i spent|my (?:spending|habits?|streak|journal|diary|hours|time ?sheet)|(?:start|stop) timing|habit streak)\b/i,
  links: /\b(uber|lyft|doordash|my (?:package|parcel)|(?:get|call|book|order|find) me an? \w+)\b/i,
  bizops: /\b(pricing|margins?|inventory|stock ?levels?|reorder\w*|suppliers?|competitors?|reconcil\w*)\b/i,
  maintenance: /\b(uptime|keep (it|my \w+|the \w+) (running|working|healthy|up)|monitor (my |the )?(site|app|api|website|product)s?|(site|app|website|product) maintenance)\b/i,
  data: /\b(csv|tsv|xlsx|excel|spreadsheets?|datasets?|data ?set|pivot|charts?|graphs?|plot|docx|word (doc|document|file)|pdfs?|bank statements?|dedupe|de-?duplicate)\b/i,
  lookup: /\b(directions?|translat\w*|dictionary|synonyms?|holidays?|qr ?codes?|whois|stocks?|bitcoin|ethereum|crypto\w*|air quality|wayback|research|papers?|books?)\b/i,
  goals: /\b(goals?|missions?|in the background|overnight|keep working|on your own|autonomous(ly)?|long[- ]running|while i('m| am) (away|asleep|sleeping|out|gone|driving|at (work|school)|in (class|a meeting)))\b/i,
  // A log, a settings page, an event, a customer record, a rule or a plugin is what the code is about: on the live coding run of
  // 2026-12-22 "reads a web server log" sent the 21 dashboard tools with every call (E-1540). These need a job for IMPEX itself,
  // for his calendar, his people or his accounts.
  dashboard: /\b(quiet hours|do not disturb|private routing|set ?up status|event log|autonomy|morning briefing|evening recap|news watch|model health|your (own )?(logs?|settings?|vault|memory)|impex(?:'s)? (?:\w+ )?(?:logs?|settings?)|(?:pending|open|waiting) approvals?|proposed (?:skills?|lessons?)|fix (?:the |your )?(?:setup|env)\b)/i,
  schedule: /\b(remind me|(?:set|add|make) (?:me )?(?:an? |the )?(?:reminder|alarm|timer)|(?:my|our) (?:\w+ )?(?:calendar|day|week|schedule|meetings?|to-?do|(?:shopping|grocery) list)|grocer(?:y|ies)|shopping list|appointments?|every (?:day|morning|evening|night|weekday|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|tomorrow|tonight|later today|keep an eye|let me know when|(?:tell|notify|alert) me (?:when|if)|schedule (?:it|this|that|a (?:daily|weekly|nightly|run|task)))\b/i,
  connections: /\b(connect (?:my|to my|me to|yourself|impex)|link (?:my|your)|hook (?:it |this |my \w+ )?up|sign in to my|mcp servers?|integrat\w* (?:it |this )?with my|(?:in|on|to|from) (?:my )?(?:notion|slack|linear|canva|jira|asana|trello|discord|dropbox|figma|hubspot|salesforce|airtable|zapier)|my (?:notion|slack|linear|canva|stripe|jira|asana|trello|discord|dropbox|figma|spotify|hubspot|salesforce|shopify|airtable|zapier)|(?:another|second|other|new) (?:g|e-?)mail account)\b/i,
  contacts: /\b(my contacts?|address book|phone number of|follow[- ]?up with|reach out to|last (?:talked|spoke|emailed|heard)|(?:email|write to|text|call) (?:him|her|them|(?:the|my|our|all|every|each) (?:\w+ )?(?:customers?|clients?|suppliers?|vendors?|buyers?|leads?|partners?))|my (?:brother|sister|mom|dad|mother|father|wife|husband|friend|boss|cousin|uncle|aunt))\b/i,
  rules: /\b(from now on|going forward|until (?:i say|i tell you|further notice)|standing (?:rules?|instructions?|orders?)|unmute|(?:stop|quit|no more) (?:\w+ ){0,2}(?:remind\w*|notif\w*|alert\w*|telling me|bugging me)|what did i tell you not|pre-?approv\w*|your rules?|(?:a |new )?rules? for you)\b/i,
  models: /\b(groq|gemini|openrouter|cerebras|mistral|ollama|free (?:tier|apis?|llms?|models?|brains?)|your (?:models?|providers?|quota|limits?)|which (?:ai )?models? (?:are|do|can) you|out of (?:credits?|usage|tokens)|(?:token |your )?usage limits?)\b/i,
  learning: /\b(improve yourself|self[- ]improve|post-?mortem|what went wrong|lessons? learned|learn from (?:this|that|it|your)|your (?:lessons?|mistakes?))\b/i,
  library: /\b(skill library|find a skill|search (?:the )?skills|last time|earlier conversation|past conversations?|we (?:discussed|talked about)|what did (?:i|we) (?:say|ask|decide)|remember when|do you remember)\b/i,
  business: /\b((?:my|our|the|his|her) (?:\w+ )?business(?:es)?(?! (?:logic|rules?|layer|objects?|cases?))|saunders|brevo|prospects?|emergency stop|stop everything)\b/i,
  research: /\b(research|fact[- ]?check|(?:primary|reliable|credible) sources?|citations?|due diligence|market analysis|competitor analysis|literature review|how reliable)\b/i,
  world: /\b(ask (?:chatgpt|claude)|second opinion|(?:generate|make|draw) (?:me )?an? (?:image|picture|logo)|wikipedia|(?:the|any|latest|today'?s) (?:news|headlines?)|exchange rate|who (?:is|was) [A-Z]?\w+)\b/i,
  observe: /\b(observers?|watch[- ]only|instructure|homework|my (?:grades?|due dates?|canvas)|pairing code)\b/i,
  delegation: /\b(sub-?agents?|delegat\w* (?:it|this|the)|team of|specialists?|deep (?:dive|research)|research|ultracode|in parallel)\b/i,
  toolmaker: /\b(custom tool|your own tools?|run_tool|create_tool|(?:tool|script) for yourself|yourself (?:an? )?(?:new )?(?:tool|script))\b/i,
  pet: /\b(desktop pet|(?:my|your|impex'?s?) pet)\b/i,
  // A timer, an alarm screen or an iPhone app is what the code is about; only a job for his own phone loads its tools (E-1190).
  iphone: /\b((?:on|from|to|with) my (?:i ?phone|phone|cell)|connect my i ?phone|do not disturb|flash ?light|low power|(?:set|start) (?:an? |the |my )?(?:alarm|timer) (?:for|at))\b(?!['’]s| app)/i,
  machines: /\b(cloud|computer use|which (machine|computer)|how much (ram|memory)|cpus?)\b/i,
  songs: /\b(lyrics|(?:what|which|name (?:this|that|the)) song|sings?)\b/i,
  // Not checkout, login or sign up: in a coding request those name a function or a bug (E-407); a site's own name still loads it.
  browser: /\b(browser|browse|websites?|web ?sites?|web ?pages?|youtube|amazon|ebay|linkedin|twitter|facebook|instagram|reddit)\b/i,
  // The managed project workspaces (a sandbox with its own files) are for building deliverables; "your workspace" or "the project"
  // in a request about a folder of code made models write into a sandbox the user's project is not in (E-322).
  site: /\b(?:(?:build|make|create|design|generate|launch|develop|redesign|prototype)\s+(?:me\s+|us\s+)?(?:an?\s+|the\s+|my\s+|our\s+)?(?:(?:[\w-]+\s+){0,2}(?:web ?sites?|web ?apps?|landing pages?|home ?pages?|portfolio sites?|online shop|web ?stores?|pwa)|(?:new\s+|simple\s+|small\s+|whole\s+|complete\s+|full\s+|one-page\s+|responsive\s+|professional\s+|free\s+)+sites?)|(?:test|check|audit|review|verify|qa)\s+(?:my\s+|the\s+|this\s+|our\s+)?(?:web ?sites?|web ?apps?|landing pages?|site|pages?\s+(?:layout|design))|lighthouse|responsive(?:ness)?|mobile[- ]friendly|(?:site|website|web ?page)\s+(?:design|builder|preview|check|test)\w*)\b/i,
  workspace: /\b(sandbox(ed)?|(build|make|create|generate|prepare) (me |us )?(an? |the )?(spreadsheet|excel|word (doc|document|file)|powerpoint|presentation|slide ?deck|slides|pdf|zip|website|web ?site|web ?app|landing page|game)|pptx|xlsx|docx|continue (building|working on)|(publish|deploy|host) (it|this|that|the|my) (site|website|page)|cloudflare|pages\.dev|w-[a-z0-9]{12})\b/i,
};

/** The groups whose tools this request will clearly need. Unknown groups (any MCP server) match by their own name. */
export function groupsFor(text: string, groups: ToolGroup[]): string[] {
  // As typed, and as it was meant: "remnid me" wants the reminder tools as much as "remind me" does (E-1529).
  const typed = text.slice(0, 2000), read = readable(typed);
  const t = read === typed ? typed : `${typed}\n.\n${read}`;
  const names = new Set(groups.map((g) => g.name));
  // What a shortcut is to do ("texts Mom", "plays my playlist", "opens the site") is its content, not work for the contact,
  // music or browser tools, and with those in reach a model does the thing instead of making the shortcut.
  if (names.has("shortcuts") && asksForShortcut(t)) return ["shortcuts"];
  const wanted = groups
    .filter((g) => (g.name === "songs" ? aboutSong(typed) || aboutSong(typed.split("\n", 1)[0]!) // the request a "continue" goes on with comes first
      : HINTS[g.name] ? HINTS[g.name]!.test(t) : new RegExp(`\\b${escape(g.name)}\\b`, "i").test(t)))
    .map((g) => g.name);
  // "Stress test every ai u got": his models, whatever he calls them (E-1840).
  if (names.has("models") && !wanted.includes("models") && aboutModelTest(t)) wanted.push("models");
  if (names.has("schedule") && !wanted.includes("schedule") && (WATCH_WORDS.test(t) || WHEN_LANDS.test(t))) wanted.push("schedule");
  if (!CODING_TASK.test(t)) {
    if (names.has("world") && !wanted.includes("world") && (PICTURE_WORDS.test(t) || MONEY_WORDS.test(t) || NEWS_WORDS.test(t))) wanted.push("world");
    if (names.has("lookup") && !wanted.includes("lookup") && (PLACE_WORDS.test(t) || LEAVE_WORDS.test(t))) wanted.push("lookup"); // "sushi near union square" (E-1851)
  }
  // A request that is plainly about code mentions invoices, totals, packages and folders as the thing it builds, and
  // everyday words must not load the data, lookup, goals, machines and browser tools on top of the coding ones: on the
  // coding evaluation (2026-12-09) that was half of every model call (about 33K of 70K characters) and the free models'
  // allowances ran out within one task (E-324). Such a group still loads when its own, specific words are there.
  const coding = CODING_TASK.test(t);
  // A source file, a failing test or `npm test` says so as plainly as the word "code" does (E-1541).
  if (coding && names.has("code") && !wanted.includes("code")) wanted.push("code");
  if (coding) {
    const narrow = wanted.includes("code") ? Object.keys(OWN_WORDS) : ["program", "moving", "edits", "links", "records", "writing"];
    for (let i = wanted.length - 1; i >= 0; i--) {
      if (narrow.includes(wanted[i]!) && !OWN_WORDS[wanted[i]!]!.test(t)) wanted.splice(i, 1);
    }
  }
  for (const g of [...wanted]) for (const also of NEEDS[g] ?? []) if (names.has(also) && !wanted.includes(also)) wanted.push(also);
  return wanted;
}

/**
 * A request about code in the user's own folder, with no word that wants IMPEX's sandboxed project store (a document, a site, a
 * sandbox, a workspace id). A model that loads the store anyway writes the program where the user does not find it, and then needs
 * a shell command for every file it fetches back (E-1542, first seen as E-322).
 */
export function wantsOwnFolder(text: string): boolean {
  const t = text.slice(0, 2000);
  return CODING_TASK.test(t) && !OWN_WORDS.workspace!.test(t) && !OWN_WORDS.site!.test(t);
}
