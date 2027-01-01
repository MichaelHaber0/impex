// Deliverables (ADR-0206): what a request for a finished thing needs, and what the task's own record shows was made.
// "Make me a spreadsheet / a website / a Word report / an app" is a request for an artifact. The words of the request
// say which kind, the kind says what finished means (acceptance criteria, said to the model once, cheaply) and what the
// runtime can check from the step records without trusting the model: the file exists (a tool made it and the tool's
// own check said it opens), it is not a placeholder, code was checked after its last change, a page was opened.
// Deterministic, no model call. What cannot be checked is said as not checked, never as checked (ADR-0094 transparency).
import type { StepRecord } from "./agent.ts";
import { CHANGES_CODE } from "./code-modes.ts";
import { changesSite, codeGate, filesMadeBy, workspaceOf } from "./evidence.ts";
import { asksForShortcut } from "../shortcuts/asked.ts";
import { DOES as ACTS } from "../shared/asks.ts";

export type DeliverableKind = "document" | "spreadsheet" | "presentation" | "website" | "app" | "shortcut";

export interface Deliverable {
  kind: DeliverableKind;
  /** How the request names it, for the model and the note ("a spreadsheet"). */
  label: string;
  /** File extensions that count as this deliverable (narrowed when the request names a format). */
  exts: readonly string[];
  /** Whether a real file is part of the request (a "report" written in the chat is a text answer; a "PDF report" is a file). */
  requiresFile: boolean;
  /** What finished means for this kind: acceptance criteria. */
  finished: string;
  /** How many files he asks for, where he says that each thing is to be its own, or orders several, each with its format. */
  count?: number;
  /** His words leave open whether he wants one made ("I want an app for learning Spanish"): the model is told, the answer is not held to it. */
  maybe?: true;
}

export interface DeliverableStatus {
  deliverable: Deliverable;
  /** A tool made it (a file with the right extension, or code). */
  made: boolean;
  /** Checked by the runtime from the record. */
  checked: string[];
  /** Said not to have been checked. */
  unchecked: string[];
  /** Blocks "done": not made, made with placeholder text, a total that does not add up. */
  problems: string[];
  /** Defects found in what was written that the model can fix at once (a page that does not fit a phone); sent back with the problems, never block "done". */
  fixes: string[];
}

// A request to make something: "build me", "create a", "I need a", "can you put together". A question about how
// ("how do I make a spreadsheet") or "make sure" is not one.
const QUESTION_LEAD = /^\s*(?:how|what|why|which|when|where|who|is|are|does|do(?!\s+(?:an?|the|my|our)\s[^?]*$)|did|(?:can|could) i(?!\s+(?:please\s+)?(?:get|have)\b)|should)\b/i;
const MAKE = "(?:build|make|create|generate|write|prepare|draft|produce|design|develop|code|compose|put together|throw together|set up|whip up|(?<=\\b(?:can|could|would|will)\\s(?:you|u)\\s(?:please\\s|pls\\s)?)do)";
const BUILD = "(?:build|make|create|generate|design|develop|code|put together|throw together|set up|whip up|(?<=\\b(?:can|could|would|will)\\s(?:you|u)\\s(?:please\\s|pls\\s)?)do)";
// "The design app", "my draft proposal": the word is not a verb there.
const NO_VERB = "(?<!\\b(?:the|a|an|my|our|your|his|her|their|this|that)\\s)";
// What he wants explained, not made (E-1879): "show me how to build a website", "the steps to make a landing page", "what it costs to build an app". The thing
// was demanded: a good explanation was sent back twice for a website nobody had ordered, and then called unfinished.
const ASKS_HOW = new RegExp(`\\b(?:how|what|where|when|why|whether|which|steps?|ways?|tips?|tricks?|advice|instructions?|guide(?:line)?s?|tutorials?|courses?|class(?:es)?|lessons?|learn(?:s|ed|ing)?|teach(?:es|ing)?|costs?|prices?|hard|easy|difficult)\\b[^,;:.!?\\n]{0,120}?` +
  `\\b(?:to|i|you|we|he|she|they|people|one)\\s+(?:(?:\\w+ly|best|first|can|could|would|should|might)\\s+){0,3}${MAKE}\\b(?:(?!\\b(?:and|then|also)\\s+(?:(?:also|then|please)\\s+){0,2}${MAKE}\\s+(?:me|us)\\b)[^,;:.!?\\n])*`, "gi");
/** "I don't know how to make a website, build one for my bakery": then he does want it. */
const MAKE_ONE = new RegExp(`\\b(?:${MAKE}|do)\\s+(?:(?:me|us)\\s+)?(?:one|it|this|that)\\s+(?:for\\s+(?!free|less|under|nothing)|about\\s|please\\b)|\\b(?:please|pls|can you|could you)\\s+(?:${MAKE}|do)\\s+(?:(?:me|us)\\s+)?(?:one|it|this|that)\\b`, "i");
const NOT_MAKE = /\bmake\s+(?:sure|sense|it|them|that|this|time|up|a note|notes|a call|a decision|a payment|an appointment|a reservation|a booking)\b/i;
const NEED = "(?:needs?|wants?|get me|give me|(?:i|we)(?:['’]d| would) (?:(?:really|also) )?(?:like|love|appreciate|prefer)|looking for|prepare me)";
// Up to three plain words between the verb and the thing made. A preposition or a word that names another thing ("a tweet
// about the app", "a task to review the deck", "a summary of the pdf") means the noun is not what is being made.
const OTHER = "about|for|of|to|with|on|in|from|that|which|and|or|by|comparing|explaining|describing|covering|summary|tweet|post|event|task|reminder|note|email|message|meeting|logo|image|picture|video|token|key|calendar|plan|list|schedule|review";
const GAP = `(?:\\s+(?!(?:${OTHER})\\b)[\\w'’&/-]+){0,3}?`;
/** Behind its own article a name may be longer: "build me a food truck menu slideshow", "a wedding vendor payment tracker". */
const NAME = `(?:${GAP}|(?:\\s+(?:me|us))?\\s+an?(?:\\s+(?!(?:${OTHER})\\b)[\\w'’&/-]+){1,5}?)`;
// What may not follow the noun: "the website faster", "an api key", "a bot token", "the app store", and what the noun only describes: "an excel
// formula", "a deck outline", "an app password" (E-1494: the formula was sent back twice because no tool had made a spreadsheet).
const AFTER = "(?!\\s+(?:faster|slower|better|bigger|smaller|shorter|longer|load|loads|work|works|look|looks|responsive|secure|keys?|tokens?|store|icons?|logo|names?|ideas?|recommendations?|reviews?|id|formulas?|macros?|functions?|formatting|layout|outline|plans?|copy|text|wording|words|description|bio|blurb|titles?|headlines?|captions?|tagline|slogan|banner|domain|address|url|links?|login|passwords?|accounts?|usernames?|settings?|permissions?|notifications?|calls?|requests?|answers?|questions?|essays?|letters?|courses?|class(?:es)?|training|workshops?|lessons?|tutorials?|tips?|tricks?|shortcuts?|skills?|help|errors?|problems?|speech|warning|lights?|readers?|viewers?|editors?|converters?|software|less|more)\\b)";
// A table with rows to keep: "an inventory sheet", "a budget table". The table may as well stand in the answer.
const DATA = "(?:track(?:er|ing)|log|inventory|budget|attendance|roster|expense|sales|revenue|orders?|payment|cost|price|analysis|comparison|list|schedule|calc|appointment)";
const DATA_TABLE = `(?:${DATA} (?:sheet|grid|table)|ledger)`;
/** A table to keep up, or a small app for it: which one he leaves open, and a table in the answer may do. */
const TRACKER = "(?:(?:expense|billing|stats|inventory|sales|payment|budget|referral|attendance|mileage|hours|client|order|spending|invoice|time|habit|workout|maintenance) (?:tracker|log))";
/** What is written, tabled or shown, for a format named with nothing but the thing: "word reference letter for my tenant", "excel budget for the trip". */
const WRITTEN = "(?:essay|report|letter|article|paper|summary|story|speech|eulogy|toast|plan|contract|agreement|lease|notice|note|guide|handout|resume|cv|proposal|brochure|flyer|leaflet|poster|menu|newsletter|poem|memo|minutes|recipe|agenda|itinerary|form|template|waiver|invoice|quote|receipt|certificate|check ?list|invitation|handbook|manual|bio|script|instructions)";
const TABLED = "(?:table|lists?|budget|tracker|log|schedule|roster|rota|inventory|overview|comparison|chart|calendar|timesheet|attendance|hours|expenses|costs|prices)";
const SHOWN = "(?:talk|speech|eulogy|toast|deck|pitch|presentation|lecture|lesson|slides?|slide ?show|story|orientation|training)";
// `weak`: a word that names the thing only after a verb of making, and not next to these words ("a cheat sheet", "a site visit", "our Facebook page").
const KINDS: Array<{ kind: DeliverableKind; label: string; noun: string; weak?: string; exts: readonly string[]; named: RegExp; fileByDefault: boolean; finished: string }> = [
  { kind: "spreadsheet", label: "a spreadsheet", noun: "(?:spread ?sheet|google sheets?|apple numbers(?:\\s+(?:file|sheet|table))?|excel(?:\\s+(?:file|sheet|workbook|table|list|tracker|thing))?|xlsx|workbook|csv(?:\\s+file)?|price ?list)",
    weak: `(?:${DATA_TABLE}|${TRACKER}\\b|(?<!\\b(?:cheat|fact|tip|info|answer|music|balance|rap|bed|fitted|cover|baking|dryer)[ -])sheet(?=\\s+(?:for|with|that|to|where|so)\\b))`, exts: ["xlsx", "csv", "xls"], named: /\b(?:excel|xlsx|csv)\b/i, fileByDefault: true,
    finished: "a header row, one value per column in every row, correct totals (computed with the calculator or data tools, not guessed), a real file that opens" },
  { kind: "presentation", label: "a presentation", noun: "(?:presentation|slide ?deck|slide ?show|slides|deck(?!\\s+(?:of\\s+cards|chairs?|stain|boards?|railing|stairs|(?:in|on|behind|at)\\s+(?:the|my|our)\\s+(?:back|front|yard|garden|house|patio))\\b)|power ?point|pptx?|pitch deck)", exts: ["pptx"], named: /\b(?:power ?point|pptx?)\b/i, fileByDefault: true,
    finished: "a title slide, one idea per slide with short bullets, a closing slide, a real .pptx that opens" },
  { kind: "website", label: "a website", noun: "(?:web ?site|landing page|web ?page|homepage|home page|(?:shop|store|booking) page|(?:portfolio|one[- ]page|simple|small|little|basic|personal) site)",
    weak: "(?:site(?!\\s+(?:visit|map|plan|survey|inspection|manager|safety)\\b)|(?<!\\b(?:facebook|fb|instagram|insta|linkedin|tiktok|youtube|notion|wiki|numbers|excel|word|title|cover|test|colou?ring|sales|first|last|next|extra)[ -])page(?=\\s+for\\b))", exts: ["html", "htm"], named: /\bhtml\b/i, fileByDefault: true,
    finished: "all pages and sections the request implies, working navigation and forms, a layout that fits a phone, no console errors, opened in a browser" },
  { kind: "app", label: "an app", noun: "(?:web ?app|app|(?:web|mobile|desktop|phone|software|windows|android|ios|mac|python|java|node|react) application|application(?=\\s+(?:that|which)\\b)|game(?!\\s+(?:plan|night|day|time|list|schedule|room|show|score|strategy|clan|pieces?|to\\s+play|for\\s+(?:the|a|an|our|my)\\s+(?:[\\w-]+\\s+)?(?:party|road ?trip|trip|wedding|shower|reunion|sleepover|picnic))\\b)|(?:computer|software|python|java|node|rust|little|small|tiny|simple|mini) program|(?<!\\b(?:workout|training|exercise|fitness|diet|reading|study|school|tv|loyalty|rewards?|referral|volunteer|mentoring|running|gym|meal|wellness|rehab|recovery|savings) )program(?=\\s+(?:that|which|to|in|for\\s+(?:my|our)\\s+(?!(?:[\\w'’-]+\\s+){0,2}(?:wedding|funeral|memorial|recital|concert|service|church|ceremony|graduation|play|show|event|party)\\b))\\b|\\s*(?:$|[.!?,]))|calculator|dashboard|(?:python|node|bash|shell|js|javascript|typescript|powershell) script|bot|chrome extension|browser extension|api|cli|command[- ]line tool)",
    weak: "(?:widget|(?:script|tool)(?=\\s+(?:to|that|which)\\b))", exts: ["js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "java", "kt", "cs", "rb", "php", "swift", "c", "cpp", "html"], named: /(?!x)x/, fileByDefault: true,
    finished: "it builds, its tests pass after the last change, it was run, and it has short instructions for running it" },
  { kind: "document", label: "a document", noun: `(?:word (?:doc|document|file|version|copy|form)|word(?=\\s+(?:[\\w'’-]+\\s+){0,3}?${WRITTEN}\\b)|google docs?|apple pages(?:\\s+(?:file|document|doc))?|docx|pdf(?:\\s+(?:report|document|file))?|document|report|proposal|letter|memo|contract|quote|invoice|one-?pager|brochure|white ?paper|resume|cv|newsletter|handbook|manual|guide|flyer|leaflet|handout|poster|booklet|certificate|worksheet|check ?list|form|template|receipt|menu|agreement|covenant|waiver|addendum|timeline|itinerary|syllabus)`,
    weak: "doc(?=\\s+(?:for|with|about|of|that|on|so)\\b)", exts: ["docx", "pdf", "html", "md", "txt", "doc", "odt", "rtf"], named: /\b(?:word|docx?|pdf|google docs?|apple pages|printable|editable|(?:can|to) print|print (?:it )?for)\b/i, fileByDefault: false,
    finished: "every section the request implies, readable headings and formatting, no placeholder text, a real file that opens" },
];

// E-1051 (E-492): a request that names no artifact but asks for one by what it does: "I want something to track my habits",
// "make me a little tool that converts my receipts". A handful of verbs that only an app does; a lookup ("track my package",
// "something to eat"), a question and a request for advice are not one. Deterministic words only, a miss costs the note, not a wrong answer.
const SOMETHING = "(?:something|a (?:(?:little|small|simple|quick|custom|handy) )?tool|a program|a thing)";
const DOES = "(?:keeps? track of|tracks?|manages?|organi[sz]es?|calculates?|converts?|logs?|counts?|monitors?|automates?|budgets?)";
const SOMETHING_ASKED = new RegExp(`\\b(?:${NEED}|${MAKE})\\b\\s+(?:me\\s+|us\\s+)?${SOMETHING}\\s+(?:to|that|which|for)\\s+(?:(?:help|helps|let|lets) (?:me|us)\\s+)?${DOES}\\b(?!\\s+(?:my |the |a )?(?:package|parcel|shipment|delivery|flight|order|bus|train|stock|price|weather|key|wallet|luggage|suitcase|dog|cat|pet|kid|phone|car|bike)s?\\b)`, "i");

// The rest of E-492 (2026-12-23), measured on requests worded by somebody else (`evals/requests-heldout.txt`): 25 of 60 were seen before.
// "Something I can open in Excel", "a version we can edit in Word": the program names the kind.
const OPENS_IN: Array<[DeliverableKind, RegExp]> = [
  ["spreadsheet", /^(?:excel|xlsx|csv|(?:google )?sheets?|(?:apple )?numbers|libre ?office calc)$/i], ["presentation", /^(?:power ?point|pptx|google slides|keynote)$/i], ["document", /^(?:word|docx|pdf|google docs?|(?:apple )?pages)$/i],
];
const GREET = "(?:(?:hey|hi|yo|ok|okay|so|pls|plz|please|also|and|impex|quick one)[,:!\\s]+)*";
const CAN_OPEN = new RegExp(`(?:^\\W*${GREET}(?:something|a (?:file|table|list|version))|\\b(?:${MAKE}|${NEED})\\b[^.?!\\n]{0,60}?)\\s+(?:that\\s+)?(?:i|we|he|she|they|people|customers)\\s+can\\s+(?:open|use|edit|import|load|put|fill in)\\s+(?:it\\s+|this\\s+)?(?:in|into|with)\\s+(excel|(?:google )?sheets|(?:apple )?numbers|libre ?office calc|power ?point|google slides|keynote|word|google docs?|(?:apple )?pages)\\b`, "i");
// The program or the format alone at the end, behind a comma, in brackets or as a sentence of its own: "rent roll with unit and tenant, excel please", "an agenda for
// Monday (Word)", "a packing list for Rome. PDF pls" (E-1878). Not where several are named or it is what he speaks of: "my favorite program, Excel".
const LAST_WORD = new RegExp("(?<!\\b(?:word|docx?|pdfs?|excel|xlsx|csv|power ?point|pptx|programs?|apps?|tools?|software|courses?|class(?:es)?|training|skills?|lessons?|workshops?|formats?|types?|jobs?)\\s{0,2})(?:[,;:(]\\s*|[.!]\\s+)" +
  "(?:(?:maybe|preferably|please|pls|plz)\\s+)?(?:(?:in|as|into)\\s+(?:an?\\s+)?)?(excel|xlsx|csv|(?:google )?sheets?|(?:apple )?numbers|libre ?office calc|power ?point|pptx|google slides|keynote|word|docx|pdf|google docs?|(?:apple )?pages)" +
  "(?:\\s+(?:please|pls|plz|format|file|doc|document|version|style|is fine|if possible|thanks|thx)){0,3}\\s*[.!)]*$", "i");
const ORDERED = new RegExp(`(?:\\b(?:${MAKE}|${NEED})\\b|^\\W*${GREET}(?:translate|summari[sz]e|rewrite|type up|plan|list|compare|calculate)\\b)[^?\\n]*$`, "i");
const inShort = (text: string): string | undefined => {
  const end = LAST_WORD.exec(text.slice(-120));
  return end && ORDERED.test(text.slice(0, Math.max(0, text.length - 120) + end.index)) ? end[1] : undefined;
};
/** Not behind what one does in a program ("working in Excel", "people who work in Excel" are taught or named); a wedding and a meeting are things (E-1878). */
const NOT_DOING = "(?<!\\b(?!(?:wedding|meeting|evening|morning|building|\\w*thing|spring|clothing|gathering|outing|opening|hearing|offering|listing|booking|christening|king|ring)\\b)[\\w'’-]*ing|\\bworks?)";
/** Numbers and Pages with a capital are Apple's programs; "in numbers" and "in pages" are words. */
const APPLES = /(?<=\b(?:[Ii]n|[Ii]nto|[Aa]s|[Tt]o)\s(?:an?\s)?)(?:Numbers|Pages)\b(?!\s*(?:\d|[ivx]+\b))|\b(?:Numbers|Pages)(?=\s(?:file|sheet|spreadsheet|table|document|doc|format)\b)|(?<=\(\s*)(?:Numbers|Pages)(?=\s*\))|(?<=\b[Aa]\s)(?:Numbers|Pages)(?=\s[a-z])/g;
/** "Create a document that explains …" is a file; a letter or a report may be a text in the chat (E-1878). "I need a document translated" speaks of one that is there. */
const A_DOCUMENT = new RegExp(`\\b${NO_VERB}(?:${MAKE}\\b(?:\\s+(?:me|us|an?|some|one|another|my|our))*${GAP}\\s+doc(?:ument)?\\b${AFTER}|${NEED}\\s+(?:an?|one|some)${GAP}\\s+document\\s+(?:with|about|explaining|listing|showing|describing)\\b)`, "i");
const NO_FILE_IN_IT = /\b(?:formulas?|macros?|functions?|shortcuts?|how|explain|fix|name|title|wording|outline)\b/i;
// "My son wants a game" is a present; "I want a game where you catch apples" is not.
const A_PRESENT = /\b(?:needs?|wants?)\b(?:\s+[\w'’-]+){0,4}?\s+games?\b(?!\s+(?:that|where|with|in|which)\b)/i;
// "I need a website that sells cheap tires" looks for one.
const ELSEWHERE = /\b(?:web ?)?(?:site|page)\s+(?:(?:that|which|to|where)\s+)(?:(?:i|we|you)\s+can\s+|lets?\s+(?:me|us|you)\s+)?(?:sells?|buy|watch|find|book|download|stream|order|rent|read|check|compare|look|learn|has|have|lists?|offers?)\b/i;
// "Need a site for my dog walking": only his own; "need a site for cheap flights" is a search.
const LACKS: Array<[DeliverableKind, RegExp]> = [
  ["website", /\b(?:needs?|wants?|i['’]d like|i would like)\s+(?:a\s+|an\s+)?(?:[\w-]+\s+)?(?:site|page)\s+for\s+(?:my|our|the|his|her|their)\b(?!\s+(?:[\w'’-]+\s+){0,2}(?:wedding|party|picnic|reception|camp|camping|parking|storage|construction|event|book|album)\b)/i],
  ["app", /\b(?:needs?|wants?|i['’]d like|i would like)\s+(?:a\s+|an\s+)?(?:[\w-]+\s+)?script\s+(?:to|that|which)\b/i],
  ["spreadsheet", /\b(?:needs?|wants?|i['’]d like|i would like)\s+(?:a\s+|an\s+)?(?:(?!(?:bed|fitted|flat|top|queen|king|twin|spare|extra|clean|new|cheat|fact|tip|rain|music|baking|cookie|dryer|ice|plywood|metal|answer|rap|the)\b)[\w'’-]+\s+){1,3}sheet\s+(?:for|with|that)\b/i],
];
// "Turn these receipts into a spreadsheet", "a budget table for the cafe, in excel format", "rent roll with unit and tenant, excel please".
const INTO = "\\b(?:turn|convert|change|put|transform|make)\\b[^.?!\\n]{1,80}?\\binto\\s+(?:a|an|some)\\s+(?:[\\w'’-]+\\s+){0,2}?";
/** "Make the list a spreadsheet", "make this a website" (E-1878); "make cleaning a game" builds none. */
const BECOMES = "\\bmake\\s+(?:it|them|this|that|these|those|(?:the|my|our|this|that)\\s+(?:[\\w'’-]+\\s+){1,4}?)\\s*an?\\s+(?!game\\b)";
/** What he does himself: "Make a price list, I will turn it into a PDF myself" (E-1875). */
const HE_DOES = /\b(?:i|we)(?:['’]ll| will| can| could| would| might)\s+(?:(?:then|also|just)\s+)?(?:turn|convert|change|put|transform|make)\b[^.?!;\n]*/gi;
/** What the program he asks for is to do: "a tool to turn photos into a PDF". */
const ITS_JOB = /\b(script|function|program|app|application|tool|bot|macro|(?:web ?)?site|plug-?in|extension|button)\s+(to|that|which)\s[^.?!;\n]*/gi;
const TO_PRINT = new RegExp(`\\b(?:${MAKE}|${NEED})\\b\\s+(?:me\\s+|us\\s+)?(?:something|a (?:page|sheet|copy|version|list|sign))\\s+(?:that\\s+)?(?:i|we|he|she|they)\\s+can\\s+print\\b`, "i");
// No verb at all: "slides for monday's pitch, 6 max", "little app for my shop that scans barcodes", "landing page for my bookkeeping". Only at the
// start of the message, behind nothing but words that say how it should be, and not when the rest says something about a thing that exists.
const SMALL = "(?:little|small|tiny|simple|mini|quick|basic)";
const HOW = `(?:${SMALL}|short|nice|cute|clean|fun|modern|professional|editable|printable|blank|new|pdf|word|excel|google|budget|expense|inventory|attendance|training|pitch|\\d+[- ](?:page|slide)|one[- ]page|two[- ]page)`;
const VERBLESS: Array<[DeliverableKind, RegExp]> = ([
  ["spreadsheet", `(?:${HOW}\\s+){0,3}(?:spread ?sheet|google sheet|excel (?:file|sheet|table|list|tracker|thing)|csv(?: file)?)\\s+(?:for|with|of|to|that)`],
  ["presentation", `(?:${HOW}\\s+){0,3}(?:presentation|slide ?deck|slide ?show|slides|deck(?!\\s+of)|power ?point|pptx?)\\s+(?:for|about|on|to|with)(?!\\s+(?:my |the |our )?(?:back ?yard|patio|pool|porch|garden)\\b)`],
  ["website", `(?:${HOW}\\s+){0,2}(?:(?:landing|home|web) ?page|(?:web ?)?(?:site|page)(?=\\s+for\\s+(?:my|our)\\b[^.?!\\n]{3,60}?(?:\\bwith\\b|,))|${SMALL}\\s+(?:web ?)?site)\\s+(?:for|with|about)`],
  ["app", `(?:${HOW}\\s+){0,2}${SMALL}\\s+(?:web ?app|app|program|tool|script|widget|calculator|bot)\\s+(?:for\\s+(?:my|our|me|the)|to|that)`],
  ["document", `(?:${HOW}\\s+){0,3}(?:doc(?:ument)?|pdf|flyer|leaflet|handout|poster|booklet|certificate|worksheet|check ?list|form|template|receipt|menu|letter|invoice|contract|proposal)\\s+(?:for|to|with|about|on)`],
] as Array<[DeliverableKind, string]>).map(([kind, what]) => [kind, new RegExp(`^\\W*${GREET}(?:(?:a|an|some|another|one)\\s+)?${what}\\b`, "i")]);
// "Gym site with class schedule, prices, trainer bios", "expense tracker. rent, food, gas, total": a heading that names the thing, and behind it what
// goes in. Not when it starts with something to do ("open", "fix") or points at a thing that exists ("my", "the").
const TO_DO = "(?:open(?!\\s+house)|find|fix|check|send|show|look|read|get|got|pull|go|use|see|tell|give|help|explain|compare|remind|add|change|update|edit|delete|remove|move|copy|share|print|sign|book|pay|call|text|email|search|google|recommend|suggest|best|good|cheap(?:est)?|top|any|need|want|make|build|create|write|name|not|no|is|are|was|do|does|did|how|what|where|when|why|which|who)";
const POINTS_AT = "(?:the|my|our|your|his|her|their|this|that|these|those|its|it|i|i['’]m|im|we|you|u|he|she|they|is|are|was|were|has|have|had|for|to|of|in|on|with|from|about|at|by|or|but|so|if|not)";
const HEADING_NOUN: Record<DeliverableKind, string> = {
  spreadsheet: `(?:spread ?sheet|google sheet|excel (?:file|sheet|table)|${DATA_TABLE}|${TRACKER}|inventory|price list|sign-?up sheet|roster)`,
  presentation: "(?:presentation|slide ?deck|slide ?show|slides|deck)",
  website: "(?:web ?site|site|landing page|web ?page|home ?page)",
  app: "(?:app|tool|calculator|dashboard|bot|widget|browser extension)",
  document: "(?:agreement|contract|covenant|waiver|addendum|proposal|invoice|quote|report|letter|memo|resume|cv|flyer|leaflet|brochure|handout|poster|certificate|worksheet|check ?list|form|template|timeline|itinerary|syllabus|menu|paper|booklet|pdf|word doc)(?: (?:file|pdf|word doc|doc))?",
  shortcut: "(?!)", // read by its own words (asksForShortcut), before any heading is looked at
};
const HEADING = Object.fromEntries((Object.keys(HEADING_NOUN) as DeliverableKind[]).map((kind) => [kind,
  new RegExp(`^\\W*${GREET}(?:(?:a|an|some)\\s+)?(?!${TO_DO}\\b)(?:(?!${POINTS_AT}\\b)[\\w'’&/+-]+\\s+){0,5}?${HEADING_NOUN[kind]}(?:\\s+(?:please|pls|plz|thanks|thx))?(?=\\s*[.,:!]|\\s+(?:with|by|for|about|on|of|to|that|where|using|showing)\\s)`, "i")])) as Record<DeliverableKind, RegExp>;
/** Three things or more, each in a few words: "date, client, amount paid". */
const listsParts = (behind: string) => (behind.match(/(?:^|[,;:.\n]|\b(?:with|and)\b)\s*(?:[\w'’$%#&/+-]+\s+){0,4}[\w'’$%#&/+?-]+\s*(?=[,;.\n]|and\b|$)/gi)?.length ?? 0) >= 3 && /,/.test(behind);
// In what follows a heading only a fault says that the thing exists: "auto repair site. it crashes".
const A_FAULT = /\b(?:isn['’]?t|aren['’]?t|won['’]?t|doesn['’]?t|don['’]?t|didn['’]?t|can['’]?t|crash\w*|broken?|fail\w*|missing|errors?|down|slow|stuck|recommend\w*|suggest\w*|cheap(?:er|est)?|under \$?\d+|near me|remind|which one)\b|\?/i;
/** He looks for the best there is; "names, ages, best times" is a column. */
const BEST_ONE = /\b(?:which|what(?:['’]?s| is| are)?|the|is|are|works?) best\b|^\W*best\b|\bbest (?:one|app|site|website|page|program|tool|game|software|way|option|choice|for)\b/i;
const POLITE = /\b(?:can|could|would|will)\s+(?:you|u)\s+(?:please\s+)?(?:do|make|build|generate|create|write|help with)\s*(?:that|it|this|one)?(?:\s+(?:for me|please|pls))?\s*\?/gi;
/** A table he reads as well in the answer. */
const A_TABLE = new RegExp(`\\b(?:${DATA} (?:grid|table)|ledger|${TRACKER})\\b`, "i");
const SAYS_OF_IT = /\b(?:loads?|freezes?|hangs|lags|costs?|takes (?:ages|forever|too|so)|is|are|was|were|isn['’]?t|aren['’]?t|won['’]?t|doesn['’]?t|don['’]?t|didn['’]?t|can['’]?t|keeps|crash\w*|broken?|fail\w*|missing|shows? (?:up|only|nothing|zero|0|an?|the)|says?|looks?|needs|has|got|went|arrived|where|which|recommend\w*|suggest\w*|best|remind)\b|\?/i;
// A page on somebody else's service, or on paper, is not a website.
const THEIR_PAGE = /\b(?:notion|facebook|fb|instagram|insta|linkedin|confluence|wiki|tiktok|youtube|patreon|gofundme|etsy|onenote|notebook|scrapbook|diary|magazine|yearbook)\b/i;
// "Generate a payment confirmation pdf in the bank app", "a pay stub pdf from the employer portal": that program makes it, or has it already.
const IN_THEIR_APP = /\b(?:in|inside|from|through|using|with)\s+(?:the|my|our|your)\s+(?!(?:word|excel|power ?point|pages|numbers|keynote|google)\b)(?:[\w'’-]+\s+){0,2}(?:app|portal)\b/i;
// "write a script that opens our podcast" is a text to be spoken, not a program.
const SPOKEN = /\b(?:video|podcast|play|movie|film|scene|call|speech|voicemail|radio|tiktok|reels?|youtube|commercial|sales|skit|sketch|actors?|dialogue|theat(?:er|re))\b|\bscript\s+(?:to|for when i|i can)\s+(?:say|tell|propose|ask|explain|convince|apologi[sz]e|greet|thank|invite|negotiate|complain|decline|resign|quit|confront|introduce|welcome|read (?:out|aloud|to))\b/i;
// He asks something beside it, or where to get one: "my teacher wants a presentation on volcanoes, what are three facts", "tiny calculator for my desk, buy me one".
const ASKS = /(?:^|[,.;:!?\n]|\b(?:and|but|so)\s)\s*(?:what|how|which|where|who|when|why|(?:is|are) there|any (?:ideas|suggestions?|tips|recommendations?|good))\b|\b(?:buy|for sale|how much|suggestions?|recommendations?)\b/i;
// "I want an app for learning Spanish" may look for one; "for my shop", "with prices", "that counts my push-ups" says what it is to be.
const FOR_HIM = /\b(?:for|about)\s+(?:my|our|the|his|her|their|an?)\b|\b(?:with|that|which|where|showing|including)\b/i;

// "Word" is the program where he writes a file, a letter or a format of it, names it behind "in", "as", "or" or a comma, or writes it with a capital. "A 200-word
// letter", "in one word", "the word grateful" and "word order" ask for no file (E-1876): the letter in the chat was all there was to do, and was called unfinished.
const NUMBER_BEFORE = /(?:\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|fifty|hundred|thousand|few|single))[\s-]+$/i;
const NO_PROGRAM_AFTER = /^(?:['’-]|\s*:?\s+(?:forms?|orders?|counts?|limits?|lengths?|games?|problems?|puzzles?|search|choices?|play|clouds?|lists?|banks?|art|salad|roots?|stems?|class|processing|by word|for word|of(?! (?:about|\d))|or (?:two|so|deed)|and deed)\b)/i;
const WORD_THING = /^\s+(?:files?|documents?|docs?|formats?|versions?|copy|copies|templates?|app|(?:cover )?letters?|reports?|resumes?|cv|invoices?|contracts?|proposals?)\b/i;
const WORD_BEFORE = new RegExp(`(?:^|\\b${MAKE}\\s+(?:(?:me|us)\\s+)?(?:a\\s+)?)\\W*$`, "i");
const WORD_FIRST = new RegExp(`^(?:\\s+(?:[\\w'’-]+\\s+){0,3}?${WRITTEN}\\b|\\s*(?::|\\s[-–—])\\s+(?:please\\s+)?${MAKE}\\b|\\s+(?:please|pls|plz)\\b)`, "i");
function isProgramWord(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 24), at), after = text.slice(at + 4, at + 40);
  if (text[at] === "W" && /\ban?\s+$/i.test(before) && /^\s+forms?\b/i.test(after)) return true; // "a Word form to fill in"; "14 in word form" is none
  if (NUMBER_BEFORE.test(before) || NO_PROGRAM_AFTER.test(after)) return false;
  if (WORD_BEFORE.test(text.slice(Math.max(0, at - 60), at)) && WORD_FIRST.test(after)) return true;
  if (WORD_THING.test(after) || /\b(?:(?:microsoft|ms)|in(?:to)?)\s+$/i.test(before)) return true; // whatever follows: "in Word that I can edit", "in word i can change later" (E-1878)
  if (/^\s+(?:it|this|that|the)\b/i.test(after)) return false; // "word it politely", "the word that you want"
  if (text[at] === "W" && /[a-z0-9,/&(+]\s*$/.test(before)) return !/\b(?:the|this|that|his|her|god['’]s)\s+$/i.test(before);
  return /(?:\b(?:to|as|or|and|with|using)\s+|[,/&(+]\s*)$/i.test(before) && /^\s*(?:$|[.,;:!?)/&+]|(?:please|pls|plz|and|or|so|for|if|when|with|by|from|on|at|then|but|not|rather|instead|style|is|would)\b)/i.test(after);
}

const FORMAT_EXTS: Array<[RegExp, string[]]> = [
  [/\b(?:word|docx)\b/i, ["docx", "doc"]], [/\bpdf\b/i, ["pdf"]], [/\b(?:excel|xlsx)\b/i, ["xlsx", "xls"]], [/\bcsv\b/i, ["csv"]],
  [/\b(?:power ?point|pptx?)\b/i, ["pptx"]],
];

/** An iPhone shortcut (ADR-0384). It comes before the kinds above: "a tip calculator shortcut" is no app, "a PDF shortcut" no document. */
const SHORTCUT: Deliverable = { kind: "shortcut", label: "an iPhone shortcut", exts: ["shortcut"], requiresFile: true,
  finished: "make_shortcut made it (group shortcuts), it does the whole job, and it asks only for what changes each time" };
// The format he gives a thing decides which kind of file it is (E-1779): a price list is usually a spreadsheet, but "a price list, as a Word
// file" is a document. Demanding the spreadsheet as well called every such finished job unfinished.
const FORMAT = "(?:word|docx|pdfs?|excel|xlsx|csv|power ?point|pptx?|google (?:sheets?|slides|docs?)|keynote(?!\\s+(?:speech|speaker|address|talk|session|lecture))|libre ?office calc|apple (?:numbers|pages))";
const FORMATS = `(${FORMAT}(?:\\s*(?:,|/|&|\\+|and|or)\\s*(?:an?\\s+)?${FORMAT})*)\\b`;
/** Behind "as" and "be" the kind alone says it: "as a spreadsheet", "could this be slides?" */
const SHAPE = `(${FORMAT}(?:\\s*(?:,|/|&|\\+|and|or)\\s*(?:an?\\s+)?${FORMAT})*|spread ?sheet|slides|slide ?(?:deck|show)|presentation|doc(?:ument)?)\\b`;
const ONE = "(?:(?:an?|one|its|their|own|separate|single|new|nice|clean|simple|short|printable|real|proper|editable|finished|microsoft|ms)\\s+)*";
const IT = "(?:it|them|this|that|both|all|each|everything)";
const SAVE_IT_AS = `(?:save|export|store|convert|turn|print|give|send|deliver|put|make|need|want)\\s+(?:me\\s+)?${IT}\\b[^.!?;\\n]{0,40}?\\b(?:as|in|into|to)\\s+${ONE}${FORMATS}`;
/** Said right before the thing ("a PDF price list"), of it ("each as its own Word file", "(PDF)", "and export it to PDF"), or "in Word" unless that is what it is about. */
const GIVEN_BEFORE = new RegExp(`\\b${FORMATS}\\s+$`, "i");
const GIVEN = [new RegExp(`(?:\\bas\\s+${ONE}|\\(\\s*)${FORMATS}`, "i"), new RegExp(`(?<!\\bi(?:['’]ll| will| can| could| would| might)\\s)\\b${SAVE_IT_AS}`, "i")];
/** What the thing is about, up to the format: "a presentation on how to save a file as PDF" (E-1875). */
const HOW_TO = new RegExp(`\\bhow\\b[^,;:.!?\\n]*\\b(?:save|export|convert|turn|print|open|store|send|make|create|write|generate|edit|sign|scan|merge|split)\\b[^,;:.!?\\n]*?\\b(?:as|in|into|to)\\s+${ONE}${FORMATS}`, "gi");
const GIVEN_IN = new RegExp(`\\bin\\s+${ONE}${FORMATS}`, "i");
const TOPIC = /\b(?:about|on|how|why|what|regarding|explaining|covering|comparing)\b/i;
/** Said in a sentence of its own: "Save it as a PDF", "I want them in Word". */
const GIVEN_LATER = new RegExp(`[.!?;\\n]\\s*(?:(?:please|then|and|i)\\s+)*${SAVE_IT_AS}`, "i");
/** The next thing he wants made: a format said behind it is that one's. */
const NEXT_THING = new RegExp(`\\b${MAKE}\\b(?!\\s+${IT}\\b)|\\b(?:and\\s+(?:also|then)|plus)\\s+(?:an?|another|one)\\s`, "i");
const SENTENCE_END = /(?<!\b(?:mrs?|ms|dr|prof|st|inc|ltd|co|no|jr|sr))[.!?;\n](?=\s|$)/i;
/** Names of things that are usually one kind of file, and the words that say this kind and no other. */
const USUALLY: Partial<Record<DeliverableKind, { name: RegExp; says: RegExp }>> = {
  spreadsheet: { name: /\bprice ?lists?\b/i, says: /\b(?:spread ?sheets?|excel|xlsx|csv|workbook)\b/i },
  presentation: { name: /\b(?:presentation|slide ?deck|slide ?show|slides|(?:pitch )?deck)\b/i, says: /\b(?:power ?point|pptx)\b/i },
};
const KIND_OF_FORMAT: ReadonlyArray<[RegExp, DeliverableKind]> = [
  [/\b(?:word|docx?|pdfs?|google docs?|apple pages|document)\b/i, "document"], [/\b(?:excel|xlsx|csv|google sheets?|libre ?office calc|apple numbers|spread ?sheet)\b/i, "spreadsheet"],
  [/\b(?:power ?point|pptx?|google slides|keynote|slides|slide ?(?:deck|show)|presentation)\b/i, "presentation"],
];
/** The kinds of file to be made instead of the usual one, by the format he named for it; none when he left it open. */
function kindsNamed(kind: DeliverableKind, text: string): DeliverableKind[] {
  const usual = USUALLY[kind], at = usual && !usual.says.test(text) ? usual.name.exec(text) : null;
  if (!at) return [];
  const after = text.slice(at.index + at[0].length, at.index + at[0].length + 400).replace(HOW_TO, " ").split(NEXT_THING)[0]!, same = after.split(SENTENCE_END)[0]!;
  const said = [GIVEN_BEFORE.exec(text.slice(Math.max(0, at.index - 40), at.index)), ...GIVEN.map((is) => is.exec(same)), GIVEN_IN.exec(same.split(TOPIC)[0]!), GIVEN_LATER.exec(after)].find(Boolean)?.[1] ?? "";
  return KIND_OF_FORMAT.filter(([is]) => is.test(said)).map(([, k]) => k);
}

// A format he names for anything he wants made or saved asks for that file (E-1873): "a packing list as a PDF", "put the results in an Excel
// file". Only behind an order to make or save it: what Dana sent as a PDF, how one saves a page as a PDF and a script that writes a CSV are none.
const STORE = "(?:save|export|store|put|turn(?!\\s+(?:[\\w'’-]+\\s+){0,5}?(?:on|off|up|down|over|around)\\b)|collect|gather|compile|organi[sz]e|record)";
/** "Convert the menu to PowerPoint"; "convert pdf to word" may be typed to find a program for it. */
const CONVERT = "convert(?=\\s+(?:this|that|the|my|our|his|her|their|these|those|it|them|all|both)\\b)";
const LEADS = "hi|hey|hello|ok(?:ay)?|impex|pl(?:ea?|ae?)?[sz]+e?|also|then|now|next|finally|just|(?:can|could|would|will) (?:you|u)|i (?:want|need) you to|i['’]d like you to|help me(?: to)?";
const LEAD = `^\\W*(?:(?:${LEADS})\\W+)*`;
const ORDER = new RegExp(`${LEAD}(?:(?:${MAKE}|${STORE}|${CONVERT}|track|translate|summari[sz]e|rewrite|type up|plan|list|compare|calculate)\\b|(?:i\\s+)?${NEED}\\s+(?:(?:me|us)\\s+)?(?:an?|some)\\s)`, "i");
/** "We need the opening hours as a PDF", "I'd like the menu as a Word doc" (E-1878); "I need the offer letter in Word" may say where it is. */
const WANTS_AS = new RegExp(`${LEAD}(?:(?:i|we)\\s+)?${NEED}\\s+(?:(?:my|our|the|this|these|those|that|\\w+\\s+list)\\s|(?:(?!(?:help|with|about|for|of|on|to|from)\\b)[\\w'’-]+\\s+){0,3}(?:${WRITTEN}|${TABLED}|${SHOWN})s?$)`, "i");
const WORK = new RegExp(`${LEAD}(?:research|analy[sz]e|review|extract|compute|find out|figure out|look up)\\b`, "i");
const STORES = new RegExp(`${LEAD}${STORE}\\b`, "i"), CONVERTS = new RegExp(`${LEAD}${CONVERT}`, "i"), DOES_IT = new RegExp(`${LEAD}(?:do\\s+(?:an?|the|my|our)\\s|(?:log(?!\\s+in\\b)|schedule|chart|tally|itemi[sz]e)\\s|budget\\b|(?:keep\\s+)?track\\s)`, "i");
/** An order about something else than what stands before the format: a file that came, a message or a program that is to do it. */
const PAST = "how|why|whether|if|when|not|never|is|are|was|were|be|has|have|had|got|get|gets|send|sends|sent|sending|gave|came|received|(?<!\\b(?:the|this|that|these|those|my|our|your)\\s)(?:attached|uploaded|downloaded|shared|emailed|forwarded)|asking|saying";
const NO_FILE_ORDER = new RegExp(`\\b(?:${PAST}|script|function|program|code|app|application|tool|bot|macro|formula|query|web ?site|plug-?in|extension|api|button)\\b|n['’]t\\b|\\b(?:to|that|which|who|can)\\s+(?:${MAKE}|${STORE}|convert|print)s?\\b`, "i");
const NO_ORDER = new RegExp(`${NO_FILE_ORDER.source}|\\b(?:an? (?:\\w+ )?(?:task|reminder|event|to-?do(?!\\s+list)|alarm|appointment|note|e-?mail|message|sms|tweet|reply))\\b`, "i");
/** "Save the poem i sent as a pdf": his own, and here. */
const HE_SENT = new RegExp(`${LEAD}(?:${MAKE}|${STORE}|${CONVERT})\\b[^,;]*\\b(?:i|we)\\s+(?:just\\s+)?(?:sent|gave|wrote|typed|made|uploaded|shared|pasted|showed)(?:\\s+(?:you|here|above|earlier|yesterday|today))*\\s*$`, "i");
const A_NOTE = /\ban? (?:\w+ )?(?:note|e-?mail|message|reply)\b/i;
/** "Give it to me", "send me the results", "I want it": what the order before it made. */
const HANDS_IT = /\b(?:give|send|e-?mail|mail|text|deliver|share|hand|get|want|need|like)\b.{0,40}\b(?:it|them|everything|the (?:whole thing|results?|findings|list|summary|table|comparison|overview|plan|translation|answer|notes|numbers))(?:\s+(?:to|over|back)\b[^,]{0,40})?\s*$/i;
const NO = /\b(?:no|not|never|nothing)\b|n['’]t\b/i;
const FILLER = /^\W*(?:(?:each|both|all|maybe|preferably|ideally|please|if possible|one)\W*)*$/i;
const NO_FILE = "(?!\\s+(?:text|data|strings?|rows?|lines?|blocks?|formulas?|functions?|macros?|expressions?|quer(?:y|ies)|shortcuts?|readers?|viewers?|editors?|converters?|apps?|programs?|experts?|users?|add-?ins?|plug-?ins?)\\b)";
const AS_A = new RegExp(`\\bas\\s+${ONE}${SHAPE}${NO_FILE}`, "i");
const TO_A = new RegExp(`\\b(?:into|to)\\s+${ONE}${FORMATS}${NO_FILE}`, "i");
const INTO_A = new RegExp(`\\b(?:in|into|to)\\s+${ONE}${FORMATS}${NO_FILE}`, "i");
/** Behind another order "in Excel" may also say where the numbers are ("in an Excel file I sent"), or what is taught ("working in Excel"). */
const MADE_THERE = new RegExp(`${NOT_DOING}\\s+in(?:to)?\\s+${ONE}${FORMATS}${NO_FILE}(?!(?:\\s+\\w+){0,2}?\\s+(?:i|he|she|we|they|you)\\b(?!\\s+can))`, "i");
/** A part of a page that is there ("make the columns in Excel wider", "put my signature in Word"), what a program holds, and what one learns or gets for it. */
const A_PART = new RegExp(`\\b(?:${MAKE}|${STORE}|${NEED}|add|insert|move|change)\\s+(?:(?:me|us|an?|the|my|our|this|that|these|those|some|all|new|every)\\s+)*(?:text|fonts?|headings?|headers?|footers?|cells?|columns?|rows?|lines?|margins?|borders?|tabs?|links?` +
  "|filters?|drop-?downs?|check ?box(?:es)?|buttons?|bullets?|words?|page numbers?|page breaks?|signature|initials|logo|watermark|stamp|table of contents)\\b", "i");
const NOT_A_FILE = /\b(?:accounts?|drives?|folders?|place|spot|passwords?|log-?ins?|settings?|comments?|shortcuts?|cop(?:y|ies) of\b.*)\s*$/i;
const LEARNS = new RegExp(`\\b${NEED}\\s+(?:.*\\s)?(?:courses?|class(?:es)?|lessons?|tutorials?|training|practice|tutors?|teachers?|certificates?|certification|degrees?|skills?|help|tips?|tricks?|jobs?|experts?)\\s*$`, "i");
/** What is usually made in such a program: "an essay about bridges in Word" is, "a post about pivot tables in Excel" is a text about it. */
const FITS: ReadonlyArray<[RegExp, RegExp]> = [WRITTEN, TABLED, SHOWN].map((usual, n) => [KIND_OF_FORMAT[n]![0], new RegExp(`\\b${usual}\\b`, "i")]);
const USUAL = new RegExp(`\\b(?:${WRITTEN}|${TABLED}|${SHOWN})\\b`, "i");
const fits = (format: string, thing: string): boolean => FITS.some(([is, usual]) => is.test(format) && usual.test(thing));
const IN_PRESENTER = KIND_OF_FORMAT[2]![0];
/** "Make it a PDF", "make the chore chart a Word document": what is there becomes that file (E-1878). */
const MAKES_IT = new RegExp(`${LEAD}make\\s+(?:(?:${IT}|these|those)\\s+(?:an?\\s+)?|(?:the|my|our|this|that)\\s+(?:[\\w'’-]+\\s+){1,5}?an?\\s+)${ONE}${FORMATS}${NO_FILE}`, "i");
/** "A Keynote schedule for our open house", "an Excel summary of the dues": the program and what is to be in it. */
const PROGRAM_THING = new RegExp(`\\b${NO_VERB}(?:${MAKE}|${NEED})\\s+(?:(?:me|us)\\s+)?(?:an?|another|one|some|my|our)\\s+${ONE}(${FORMAT})\\s+((?:(?!(?:${TO_DO}|${POINTS_AT})\\b)[\\w'’&-]+\\s+){0,4}?(?:${WRITTEN}|${TABLED}|${SHOWN}|outline|notes))\\b(?!\\s+(?:class|course|training|lesson|tutorial|workshop|formula|macro|shortcut|error|problem)(?:s|es)?\\b)`, "i");
/** "A PowerPoint speech", "a Google Slides outline": the slides, or the words to go with them. */
const TO_SPEAK = /\b(?:speech|eulogy|toast|script|notes|outline|story)$/i;
/** "Could the toast be saved as a PDF?" */
const COULD_BE = new RegExp(`^\\W*${GREET}(?:can|could|would|may)\\s+(?:(?:it|this|that|these|those|they)|(?:the|my|our|this|that|these|those|his|her|their)\\s+(?:[\\w'’-]+\\s+){0,4}?[\\w'’-]+)\\s+(?:(?:please|also|perhaps|maybe)\\s+)?be\\s+(?:(?:please|also)\\s+)?(?:saved|turned|converted|exported|changed|made|put|sent|delivered|formatted|prepared|provided|shared|given|done)\\s+(?:(?:to\\s+)?(?:me|us)\\s+)?(?:as|into|in|to)\\s+${ONE}${FORMATS}${NO_FILE}`, "i");
/** "Can I get that as a PDF?", "send me the lease in Word", "i want it in word": it may be there already, or stand in the talk. */
const ASKS_FOR = new RegExp(`${LEAD}(?:(?:can|could|may) (?:i|we) (?:please )?(?:get|have)|(?:send|give|get|e-?mail|text|share|export)(?: (?:me|us))?|(?:i|we)(?:(?:['’]d| would) (?:like|love|prefer|appreciate)| (?:want|need)))\\s+` +
  `(?:${IT}|these|those|(?:the|my|our|this|that)\\s+(?:(?!(?:sent|came|received|attached|uploaded|downloaded|shared|emailed|forwarded|from|for|of)\\b)[\\w'’-]+\\s*){1,5})\\s*$`, "i");
/** "Can u send costs as excel?" */
const ASKS_FOR_AS = new RegExp(`${LEAD}(?:send|give|get|e-?mail|text|share|export)(?: (?:me|us))?\\s+(?:(?!(?:sent|from|for|of|to|rid|the|my|our|your|his|her|their|this|that|an?)\\b)[\\w'’-]+\\s*){1,3}$`, "i");
/** "A packing list on Google Sheets"; "a presentation on Google Sheets" is about it. */
const ON_SHEETS = /\bon\s+(?:an?\s+)?(google sheets?)\b/i;
// A format and hardly more, as people text it: "budget in Excel please", "guest list (PDF), two columns", "excel budget for the trip", "pdf please", "google docs so we can
// comment". The thing may stand in the talk, and the words may only be about one: the model is told both.
const NAMED_THING = `(?:(?!(?:${TO_DO}|${POINTS_AT})\\b)[\\w'’&-]+\\s+)`;
const BARE = new RegExp(`^\\W*${GREET}(?:(?:an?|one|some)\\s+)?(?!(?:${MAKE}|${STORE}|convert|insert|type|paste|merge|split|sort|turn|track|translate|summari[sz]e|rewrite|plan|list|compare|calculate|format|highlight|count|set|try|let|do|keep|work|draw|upload|download|attach)\\b)` +
  `(${NAMED_THING}{1,5}?)(?:(?:in|as)\\s+(?:an?\\s+)?|\\(\\s*)${FORMATS}(?:\\s+(?:file|doc|document|format|version))?\\s*\\)?(?:\\s*[.!?]*$|\\s*[,;.?]\\s|\\s+(?:please|pls|plz|thanks|thx|and|with|so|for)\\b)`, "i");
const WITH_FORMAT = new RegExp(`^\\W*${GREET}(?:an?\\s+)?${FORMATS}\\s+(?:(?:file|doc|sheet)\\s+)?${NAMED_THING}{0,4}?(?:${WRITTEN}|${TABLED}|${SHOWN})(?=\\s*(?:$|[,.:;!(])|\\s+(?:for|with|of|about|on|to|by|please|pls|plz|and|that|where|so|showing)\\b)`, "i");
const ONLY_FORMAT = new RegExp(`^\\W*${GREET}(?:(?:maybe|just|preferably|ideally|rather)\\s+)?(?:(?:as|in|into)\\s+)?(?:an?\\s+)?${FORMATS}(?:\\s+(?:files?|docs?|documents?|format|version|link|deck|sheet|spreadsheet|workbook|copy|handout|presentation|slides))*` +
  `(?:\\s+(?:of|for)\\s+(?:(?!(?:is|are|was|were|has|had|came|got|went|from|in|on)\\b)[\\w'’-]+\\s*){1,6}?)?(?:\\s*\\b(?:please|pls|plz|thanks|thx|instead|then|too|now|asap|if (?:possible|you can|that['’]s ok(?:ay)?)|(?:is )?fine|works(?: too| best| better)?|would (?:be|work|help)(?: (?:so|for|as|if|because|to|and|or|\\w+)){0,9}|(?:so|because|cause|bc|cuz) [^.!?\\n]{3,60})){0,4}` +
  "\\s*(?:[.!?]*$|(?:[,;.!?]|[-–—]\\s)\\s*(?=\\S)(?!(?:and |but |so )?(?:(?:can|won|does|is)n?['’]?t|what|how|why|which|who|whose|where|when|is|are|was|were|does|do (?:i|you|we|they)|did|has|have|had|it|that|they|and|or)\\b)[^\\n]{2,90}$)", "i");
/** "Excel: make a table of what we spent": the program first, the order behind it. */
const PROGRAM_FIRST = new RegExp(`^\\W*${GREET}${FORMATS}\\s*(?::|\\s[-–—])\\s+(.+)$`, "is");
/** "Write a note (Word) to the neighbors": the format of the thing in front of it. */
const IN_BRACKETS = new RegExp(`(\\b${NO_VERB}${MAKE}\\s+(?:(?:me|us)\\s+)?(?:an?|another|one)\\s+(?:(?!(?:of|from|in|on|about|that|which|who|with|and)\\b)[\\w'’&-]+\\s+){1,6}?)\\(\\s*(?:(?:in|as)\\s+(?:an?\\s+)?)?(${FORMAT})(?:\\s+(?:file|doc|document|format|version))?\\s*\\)`, "i");
/** "Make a chart of rooms with size, color", "and price in Excel". */
const NEXT_ORDER = new RegExp(`^\\W*(?:${TO_DO}|ask|let|put|invite|order|buy|take|bring)\\b`, "i"), LISTS_PARTS = /\b(?:with|including|showing|listing|containing)\s[^.!?\n]*$/i;
/** "A budget for our trip in Excel, please". */
const BARE_FOR = new RegExp(`^\\W*${GREET}(?:an?|one|some)\\s+(${NAMED_THING}{1,4}?)(?:for|of|about|with|to)\\s+(?:(?:the|my|our|his|her|their|an?)\\s+)?(?:(?!(?:${TO_DO}|${POINTS_AT})\\b)[\\w'’&-]+\\s+){1,4}?(?:in|as)\\s+(?:an?\\s+)?${FORMATS}(?:\\s+(?:file|doc|document|format|version))?(?:\\s*[.!?]*$|\\s*[,;.?]\\s|\\s+(?:please|pls|plz|thanks|thx|with|so)\\b)`, "i");
/** The words are to be changed here, in the talk: "client wants pdf but fix the wording here first". */
const CHANGES_HERE = /\b(?:change|edit|fix|tweak|correct|reword|shorten|keep|leave|paste|rather|prefer)\b[^.?!\n]{0,40}\b(?:here|in (?:the |this |our )?chat)\b|\bchat (?:edits?|works|is (?:fine|ok(?:ay)?|enough)|only|first)\b/i;
const CAME = /\b(?:sent|came|received|attached|uploaded|downloaded|shared|emailed|forwarded|gave|got|found|saw|read|opened)\b/i;
/** Numbers and Pages in small letters, where the words before or behind say that the program is meant. */
const SMALL_APPLES = new RegExp(`^(\\W*${GREET}(?:(?:as|in)\\s+)?)(numbers|pages)(?=\\s+(?:file|doc|document|format|version|spreadsheet|sheet)\\b|\\s+${NAMED_THING}{0,3}?(?:${WRITTEN}|${TABLED})\\b)` +
  `|^(\\W*${GREET}(?:as|in)\\s+)(numbers|pages)(?=(?:\\s+(?:please|pls|plz))?\\W*$)|^(\\W*${GREET})(numbers|pages)(?=\\s+(?:please|pls|plz)\\s*(?:$|[,.;!]))|^(\\W*${GREET}(?:an?\\s+)?${NAMED_THING}{0,4}?(?:${WRITTEN}|${TABLED})\\s+in\\s+)(numbers|pages)(?=\\s*(?:$|[,.;!]))`, "i");
const IN_APPLES = /\b(?:in|into|as|to)\s+(numbers|pages)(?=\s*(?:$|[,.;!)])|\s+(?:so|please|pls|for|with|by|because)\b|(\s+(?:format|file)\b))/i;
/** Nothing in it says that the words only speak of a file: no question about one, nothing done with one that is there, nothing that was sent. */
const ONLY_ABOUT = new RegExp(`^\\W*${GREET}(?:how|what|where|when|who|whose|why|which|is|are|was|were|does|did|do (?:i|you|we|they)|has|have|had|am)\\b` +
  `|^\\W*${GREET}(?:(?:can|could|would|will|may) (?:you|u|i|we)\\s+(?:please\\s+)?|help me (?:to )?|(?:i|we) (?:want|need|have) (?:you )?to\\s+)*(?:open|find|look|search|check|read|show|fix|change|edit|update|delete|remove|move|copy|rename|share|upload|download|attach|print|sign|explain|compare|translate|summari[sz]e|proofread|review|count|teach|learn|tell|ask|remind|e-?mail|text|call|forward|reply|merge|split|compress|crop|highlight|insert|type|paste|scroll|zoom|watch|listen|see|hear|remember|forget|try|use|start|stop|install|buy)\\b` +
  "|\\b(?:is|are|was|were|has|had|got|came|comes|sent|sends|saved|saves|asking|saying|says?|should|let me|how (?:to|you|i|we|do|does|it)|(?<!\\b(?:can|could|may) )(?:i|we) have(?! to\\b)|gave|opened|opens|wrote|did|does|don['’]?t|uses?|used|using|likes?|hates?|loves?|knows?|works? in|good (?:in|at|with)|wants? (?:us|me|him|her|them)|(?:he|she|they) (?:needs?|wants?)|will(?! (?:you|u)\\b)|won['’]?t|there['’]s|problems?|errors?|mistakes?|typos?|issues?|help|questions? about)\\b" +
  "|[,.;!?]\\s*(?:what|how|where|who|when|why|which|should i|do i|is|are)\\b", "i");
const ENDS = "(?=\\s*(?:$|[,.;!?)])|\\s+(?:please|pls|plz|thanks|thx|so|for|with|if|that|to (?:print|edit|share|sign|keep|use|fill|send|open|hand|show|read|save|work|look|bring|take)|i|we|instead|not|by|when|because|and|too|today|tonight|tomorrow)\\b)";
const SUBJECT = "(?:it|this|that|these|those|they|(?:the|my|our|this|that|these|those|his|her|their)\\s+(?:[\\w'’-]+\\s+){0,4}?[\\w'’-]+)";
const LOOSE = [
  // "can this list be an excel file", "could this be slides", "can the talk be in keynote"
  new RegExp(`^\\W*${GREET}(?:can|could|would|should|may)\\s+${SUBJECT}\\s+be\\s+(?:in\\s+)?${ONE}${SHAPE}${NO_FILE}`, "i"),
  // "a chore list for the kids as a word file", "can i have a copy as a pdf"
  new RegExp(`^[^.?!\\n]{3,140}?\\bas\\s+${ONE}${SHAPE}${NO_FILE}(?:\\s+(?:files?|docs?|documents?|format|version))?${ENDS}`, "i"),
  // "a training plan for may in google sheets", "can we get a version in excel"
  new RegExp(`^\\W*${GREET}(?:(?:can|could|may) (?:i|we) (?:please )?(?:get|have)\\s+)?(?:an?|one|some|my|our)\\s+(?:(?!(?:of|for|with|about|in|on|from)\\b)[\\w'’-]+\\s+){0,4}?(?:${WRITTEN}|${TABLED}|${SHOWN}|sign[- ]?ups?|copy|version|notes)\\b[^.?!,\\n]{0,100}?\\bin\\s+${ONE}${FORMATS}(?:\\s+(?:files?|docs?|documents?|format|sheet))?(?=\\s*(?:$|[,.;!?)])|\\s+(?:please|pls|plz|thanks|thx|so|with|if|that)\\b)`, "i"),
  // "could you send a pdf version"
  new RegExp(`^\\W*${GREET}(?:(?:can|could|would|will|may) (?:you|u|i|we) (?:please )?|please )?(?:send|give|get|share|have|do)(?: (?:me|us))?\\s+(?:an?|the)\\s+${FORMATS}\\s+(?:version|copy|file|link)${ENDS}`, "i"),
  // "i have to sign it so pdf please"
  new RegExp(`^(?:i|we|he|she|they|it)\\b[^.?!\\n]{3,100}?\\bso\\s+(?:in\\s+|as\\s+)?(?:an?\\s+)?${FORMATS}(?:\\s+(?:please|pls|plz|works|is (?:best|fine|good)|would be (?:best|great|good)|thanks))*\\s*[.!]*$`, "i"),
  // "word please i have to change the date"
  new RegExp(`^\\W*${GREET}${FORMATS}\\s+(?:please|pls|plz)\\s+(?:i|we|my|it|so|because|to|he|she|they)\\b[^?\\n]{2,80}$`, "i"),
  // "make a keynote for my team meeting": slides, or a speech
  new RegExp(`\\b${NO_VERB}${MAKE}\\s+(?:(?:me|us)\\s+)?(?:an?|the|my|our)\\s+${ONE}(keynote)\\s+(?:for|about|on|with)\\b`, "i"),
];
const TAUGHT = "courses?|class(?:es)?|lessons?|tutorials?|training|workshops?|errors?|typos?|bugs?|problems?|issues?|formulas?|macros?|functions?";
const TAUGHT_OR_WRONG = new RegExp(`\\b(?:${TAUGHT})\\s*$`, "i"), NO_THING = new RegExp(`(?:\\b(?:${TAUGHT}|jobs?|skills?|tips?|tricks?|shortcuts?|stuck|lost|\\w*ing)|\\b\\d+)\\s*$`, "i");
/** "My client wants google slides": told beside something else, or an order. */
const THEY_WANT = new RegExp(`\\b(?:wants|needs)\\s+(?:an?\\s+)?${FORMAT}\\b`, "i");
/** "Compare the two quotes in PDF": that is where they are, not what he wants made. */
const IN_IT = new RegExp(`^\\s+in\\s+${FORMAT}$`, "i");
const ARE_THERE = /\b(?:compare|summari[sz]e|translate|rewrite|list|calculate)\s+(?:the|my|our|his|her|their|these|those|both|this|that)\b/i;
/** Words he dictates: they ask somebody else. */
const DICTATED = /\b(?:message|e-?mail|text|sms|dm|note|reply|post|tweet)\b[^:\n]{0,80}:.*$/is;
const QUOTED = /"[^"\n]{0,2000}"|“[^”]{0,2000}”/g;
const CLAUSES = new RegExp(`[,;:()]|\\s[-–—]\\s|(?<!\\bbetween\\s(?:[\\w'’-]+\\s){1,3})\\b(?:and|then|plus|but)\\b(?!\\s+(?:an?\\s+)?${FORMAT}\\b)`, "i");
/** One more thing an order makes: "Write a speech for Eva", "and a flyer"; "the letter" and "it" are what he spoke of before. */
const NEW_THING = new RegExp(`^(?:.*?\\b(?:${MAKE}|${NEED})\\b(?:\\s+(?:me|us))?|\\W*(?:(?:also|then|plus)\\s+)*)\\s*(?:an?|another|one(?:\\s+more)?)\\s+(\\S.*)$`, "i");
const OTHERWISE = /^\W*(?:or|otherwise|alternatively|else|if)\b/i;
/**
 * The formats named for what he wants made or saved, as he wrote them, how many files he asks for ("a letter for Bob and a menu for Eva,
 * each as its own PDF"), and which of the things he orders it is about (E-1875); no number where he leaves it open which one he gets.
 */
function formatsWanted(text: string): Array<{ said: string; count?: number; of?: number; maybe?: true }> {
  const out: Array<{ said: string; count?: number; of?: number; maybe?: true }> = [], things: string[][] = [];
  const short = text.replace(SMALL_APPLES, "$1$3$5$7apple $2$4$6$8"), bare = BARE.exec(short), alone = bare ? undefined : (WITH_FORMAT.exec(short) ?? ONLY_FORMAT.exec(short))?.[1];
  const first = PROGRAM_FIRST.exec(short), its = bare || alone ? null : BARE_FOR.exec(short);
  if (its && fits(its[2]!, its[1]!) && !A_FAULT.test(short.replace(/\?/g, ""))) out.push({ said: its[2]!, maybe: true });
  if (first && ORDER.test(first[2]!)) out.push({ said: first[1]!, ...(new RegExp(`${LEAD}${MAKE}\\b`, "i").test(first[2]!) ? {} : { maybe: true as const }) });
  else if ((bare || alone) && !(bare && (NO_THING.test(bare[1]!) || CAME.test(bare[1]!))) && !A_FAULT.test(bare ? text.replace(/\?/g, "") : text.split(/[,;.!?]/)[0]!) && !CHANGES_HERE.test(text)) out.push({ said: bare?.[2] ?? alone!, maybe: true });
  const could = COULD_BE.exec(text)?.[1];
  if (could) out.push({ said: could, maybe: true });
  text = text.replace(IN_BRACKETS, (all, its: string, format: string) => (NO_THING.test(its) ? all : `${its}as ${format}`));
  let worked = false; // something was to be made or worked out, so "it" has a meaning
  let thing = 0;
  for (const sentence of text.replace(QUOTED, " ").replace(DICTATED, " ").split(new RegExp(SENTENCE_END, "gi"))) {
    let ordered = false, either = false;
    for (const clause of sentence.split(CLAUSES)) {
      const orders = ORDER.test(clause), becomes = MAKES_IT.exec(clause)?.[1];
      either ||= OTHERWISE.test(clause);
      if (becomes) {
        out.push({ said: becomes, ...(either ? {} : { of: thing }) });
        ordered = worked = true;
        continue;
      }
      const its = PROGRAM_THING.exec(clause);
      if (its) out.push({ said: its[1]!, ...(IN_PRESENTER.test(its[1]!) && TO_SPEAK.test(its[2]!) ? { maybe: true as const } : either ? {} : { of: thing }) });
      const as = AS_A.exec(clause), at = as ?? (CONVERTS.test(clause) ? TO_A : STORES.test(clause) ? INTO_A : MADE_THERE).exec(clause);
      const before = at ? clause.slice(0, at.index) : "";
      // Where "in Excel" says no more than where the thing is, or what a lesson is about.
      const elsewhere = as === null && (A_PART.test(before) || NOT_A_FILE.test(before) || LEARNS.test(before));
      const topic = at !== null && TOPIC.test(before) && !(IN_PRESENTER.test(at[1]!) && fits(at[1]!, before) && !/\b(?:how|why|what)\b/i.test(before));
      const named = orders || ordered ? NEW_THING.exec(at ? before : clause)?.[1]?.toLowerCase().match(/[\p{L}\p{N}]+/gu) : null;
      if (named) {
        const same = things.findIndex((t) => t.every((w) => named.includes(w)) || named.every((w) => t.includes(w)));
        thing = same < 0 ? things.push(named) : same + 1;
      }
      if (at && (FILLER.test(before) ? ordered : HANDS_IT.test(before) && !orders ? worked && !NO.test(before) : (orders || (as !== null && WANTS_AS.test(before)) || (ordered && /^\W*(?:also\s+)?(?:an?|the|my|one|some|two|three|\d+)\s/i.test(before))) && !NO_ORDER.test(before) && (as !== null || !(topic || elsewhere || (ARE_THERE.test(before) && IN_IT.test(at[0])))))) {
        const each = as && /\b(?:each|both)(?:\s+one)?\s*$/i.test(before) ? sentence.slice(0, sentence.indexOf(clause)).match(THINGS)?.length : undefined;
        out.push({ said: at[1]!, ...(each !== undefined && each > 1 ? { count: each } : either ? {} : { of: thing }) });
      } else if (at && !elsewhere && !/^\s+to\s/i.test(clause.slice(at.index + at[0].length)) && (ASKS_FOR.test(before) || (as !== null && (ASKS_FOR_AS.test(before) || HE_SENT.test(before) || (orders && A_NOTE.test(before) && !NO_FILE_ORDER.test(before)))) || (as === null && !NO_ORDER.test(before) && !TAUGHT_OR_WRONG.test(before) && (WANTS_AS.test(before) || DOES_IT.test(before) || (ordered && !orders && !NEXT_ORDER.test(clause) && LISTS_PARTS.test(sentence.slice(0, sentence.indexOf(clause)))) ||
        (orders && topic && fits(at[1]!, before) && !/\b(?:who|that|which|where|lost|stuck|trapped)\b/i.test(before)))))) {
        out.push({ said: at[1]!, maybe: true });
      } else if (!at && (orders || DOES_IT.test(clause) || ASKS_FOR.test(clause.slice(0, IN_APPLES.exec(clause)?.index ?? 0)))) {
        const on = ON_SHEETS.exec(clause), its = on ? clause.slice(0, on.index) : "";
        if (on && fits(on[1]!, its) && !TOPIC.test(its) && !NO_ORDER.test(its)) out.push({ said: on[1]!, maybe: true });
        const small = IN_APPLES.exec(clause), told = small ? clause.slice(0, small.index) : "", name = `apple ${small?.[1]?.toLowerCase()}`;
        if (small && (ASKS_FOR.test(told) || ((small[2] !== undefined || USUAL.test(told)) && !TOPIC.test(told) && !NO_ORDER.test(told)))) out.push({ said: name, maybe: true });
      }
      ordered ||= orders;
      worked ||= orders || WORK.test(clause);
    }
  }
  const plain = text.replace(QUOTED, " ").replace(DICTATED, " ").replace(ITS_JOB, "$1 $2 ").trim();
  if (!out.length && plain.length <= 200 && !CHANGES_HERE.test(plain)) for (const [n, is] of LOOSE.entries()) {
    const found = is.exec(plain)?.[1];
    if (found && !(n < 4 && ONLY_ABOUT.test(plain))) { out.push({ said: found, maybe: true }); break; }
  }
  return out;
}
/** The things of a list, each with its own "a": "a report for Acme, an agenda and a letter for Bob". */
const THINGS = new RegExp(`(?:\\b${MAKE}(?:\\s+(?:me|us))?|,|\\b(?:and|plus)\\b|&)\\s+(?:an?|one|another)\\s+(?=\\p{L})`, "giu");

/** A file he says he does not want (E-1874): "I don't need a spreadsheet", "not as a PDF", "a Word file instead of a PDF". Only where the "not" is about having or making it. */
const NOT_WANTED = new RegExp(`(?:\\b(?:do not|does not|not|never|no need|without|instead of|rather than)|n['’]t)\\s+(?:(?:to|for|really|even|also|actually|have to|need to|want to|want you to|need you to)\\s+)*` +
  `(?:(?:need|want|like|make|making|create|creating|write|writing|build|prepare|generate|produce|draft|design|give|send|use|using|put|save|turn|export|convert)\\b(?:\\s+(?!and\\b|but\\b)[\\w'’-]+){0,4}?|(?:as|in)(?:\\s+an?)?|an?|the|any|it)\\s+(?:${KINDS.map((k) => k.noun).join("|")}|${FORMAT})\\b|\\bnot?\\s+${FORMAT}\\b`, "gi");

/**
 * The message ends in a question that opens with a question word, behind a scene it describes: "If 5 machines take 5 minutes to
 * make 5 widgets, how long do 100 machines take?", "My friend wants to build an app, how much would that cost?" (E-2900). The verb
 * of making stands in the scene. "Can you build me one?" asks for the thing itself and is none of these.
 */
const ENDS_ASKING = /(?:^|[.!?;:,\n]\s*|\b(?:then|so|and|but)\s+)(?:how|what|why|which|when|where|who|whose|is|are|was|were|does|do|did|should|(?:would|will|can|could)(?!\s+(?:you|u)\b))\b(?:[^.!?\n]|(?<=\d)\.(?=\d))*\?[\s"'”’)\]]*$/i;
/** Said to IMPEX wherever it stands: "can you", "I'd love for you to", "I was wondering if you could", "let's". */
const TO_IMPEX = "(?:(?:can|could|would|will) (?:you|u)(?: be able to)?|(?:i|we)(?:['’]d| would)?(?: (?:really|just|also))? (?:want|need|like|love)(?: for)? (?:you|u) to|(?:wondering|hoping|chance)(?: (?:if|whether|that))? (?:you|u) (?:can|could|would|might)|let['’]?s|let us)";
/** And what may stand between that, or the start of the sentence, and the verb. "My friend will help me build it" starts with somebody else. No two
 *  words here may read the same text ("go and" beside "and"): each of a hundred would double the tries, and one message could stop the server. */
const LEADS_UP = `(?:(?:${LEADS}|yo|dude|bro|bruh|man|mate|kindly|possibly|perhaps|want (?:you|u) to|and|so|but|yes|yeah|yep|sure|great|perfect|cool|thanks|al ?right|well|first|quick(?:ly)?|maybe|go(?: ahead)?|try (?:to|and)|help us(?: to)?)[\\s,]+)*`;
/** Another order in front of it: "Research my competitors and", "Take my notes, then". "Research shows that" and "take a team of five and" are none. */
const WORKS_FIRST = `(?:(?:${ACTS}|research|analy[sz]e|review|read|look|check|compare|summari[sz]e|find|search|get|take(?! an?\\b)|use|go|open|pick|choose|list|plan|extract|translate|study|sort|write|draft)` +
  "\\s+(?:me|us|my|our|the|this|that|these|those|it|them|at|up|out|for|through|into|over|all|some|an?|what|how|which|two|three|\\d+)\\b[^.!?;:\\n]*?[\\s,](?:and|then)[\\s,]+)";
/** "For my sister's shop build ...", "With plain JavaScript make ...": no "s" and no "can" before the verb, else somebody in a scene makes it ("In 12 days three students build"). */
const FOR_WHAT = "(?:(?:for|with|using|in|on|by|from)\\s+(?:(?:my|our|these|those|this)\\s+[\\w'’-]+|(?:(?!and\\b)[\\w'’-]+\\s+){0,5}(?!(?:to|can|could|will|would|may|might|should|must|not|they|he|she|it|we|i|who|that|which|people|men|women|children)\\b|[\\w-]+s\\b(?!['’]))[\\w'’-]+)\\s+)";
const ORDER_LEAD = new RegExp(`(?:(?:^|[.!?;:\\n])\\s*${LEADS_UP}(?:${WORKS_FIRST}|${FOR_WHAT})?|,\\s*|\\bso\\s+|\\b${TO_IMPEX}[\\s,]+)${LEADS_UP}$`, "i");
/** "Build me ..." is said to IMPEX behind anything that names nobody who does it: "something like Stripe build me", but "a guy will build me", "they want $900 to build me". */
const TO_ME = /^\S+(?:\s(?:up|together))?\s+(?:me|us)\b/i, SOMEBODY = /\b(?:to|can|could|will|would|may|might|should|must|not|never|i|we|they|you|u|who|people|(?:any|some|every|no)(?:one|body))(?:['’]\w+)?(?:\s+(?:just|also|really|maybe|probably|easily|quickly|even|always|then|now))*\s*$/i;
/** "You can build me ...": only with "me". "You can build a website with WordPress" says what anybody can. */
const YOU_CAN = new RegExp(`(?:^|[.!?;:,\\n]|\\b(?:and|so|but))\\s*(?:you|u) (?:can|could|may|should|must|need to|have to)\\s+${LEADS_UP}$`, "i");
/** He asks what IMPEX needs for it: then "I want to build a website" hands the work over. "Where do I start?" and "What do you think?" want advice. */
const HANDS_OVER = /\b(?:do|will|would) (?:you|u) (?:(?:still|also|first) )?(?:need|require|want)\b/i;
const HIS_PLAN = new RegExp(`(?:^|[.!?;:,\\n])\\s*${LEADS_UP}(?:(?:can|could|shall) )?(?:i|we)\\b[^.!?;:\\n]*$`, "i");
/** The verb of making at `at` is said to IMPEX, not about somebody in a scene. */
function ordersIt(text: string, at: number): boolean {
  const before = text.slice(0, at), from = text.slice(at);
  return ORDER_LEAD.test(before) || (TO_ME.test(from) && (YOU_CAN.test(before) || !SOMEBODY.test(before))) || (HANDS_OVER.test(from) && HIS_PLAN.test(before));
}

/** What the objective asks to be made. Empty for a question, a lookup, an action on something that exists, or a simple chat. */
export function requestedDeliverables(objective: string): Deliverable[] {
  if (asksForShortcut(objective.slice(0, 4000))) return [SHORTCUT];
  const said = objective.slice(0, 4000).replace(/\bword\b/gi, (word, at: number, all: string) => (isProgramWord(all, at) ? word : "term")).replace(APPLES, (name) => `apple ${name.toLowerCase()}`).replace(/(?<=\ban?\s)(numbers|pages?)(?=\s(?:file|sheet|spreadsheet|document|doc)\b)/gi, (name) => (/^n/i.test(name) ? "apple numbers" : "apple pages")).replace(NOT_WANTED, " ");
  if (QUESTION_LEAD.test(said) && !/\b(?:please|can you|could you)\b/i.test(said.slice(0, 40))) return [];
  const text = MAKE_ONE.test(said) ? said : said.replace(ASKS_HOW, " "), asked = text.replace(ITS_JOB, "$1 $2 ");
  const out: Deliverable[] = [];
  // Asked about a scene (E-2900): only a verb said to IMPEX itself orders something.
  const scene = ENDS_ASKING.test(said);
  for (const k of KINDS) {
    // "make the website faster" changes a thing that exists: only the other verbs take "the".
    const maker = new RegExp(`\\b${NO_VERB}${MAKE}\\b(?:\\s+(?:a|an|some|me|us|my|our|the))?${NAME}\\s+${k.noun}\\b${AFTER}`, "i");
    // "I need the pdf contract summarized": that one exists already.
    const wants = new RegExp(`\\b${NEED}\\b(?!\\s+(?:the|that|this|those|these|your|his|her|their)\\b)(?:\\s+(?:a|an|some))?${NAME}\\s+${k.noun}\\b${AFTER}`, "i").test(asked) && !/\?|\b(?:recommend|suggest|which|should)\b/i.test(text) && !BEST_ONE.test(text) && !(k.kind === "website" && ELSEWHERE.test(text)) && !(k.kind === "app" && A_PRESENT.test(text));
    let making = asked.replace(NOT_MAKE, " ").replace(/\bmake\s+the\b/gi, " ");
    // "Set up my bank app": it exists. "Make cleaning a game for the kids": no program.
    if (k.kind === "app") making = making.replace(/\bset up\s+(?:the|my|our|this|that)\b/gi, " ").replace(/\bmake\s+(?!(?:me|us)\b)[\w'’-]+\s+a\s+(?:[\w'’-]+\s+)?game\b/gi, " ");
    const loosely = () => { const m = k.weak === undefined ? null : new RegExp(`\\b${NO_VERB}${k.kind === "app" ? MAKE : BUILD}\\b(?:\\s+(?:a|an|some|me|us|my|our))*${NAME}\\s+${k.weak}${AFTER}`, "i").exec(making); return m !== null && !(scene && !ordersIt(making, m.index)) && !(k.kind === "app" ? SPOKEN : k.kind === "website" ? THEIR_PAGE : /(?!x)x/).test(text); };
    const needed = () => LACKS.some(([kind, re]) => kind === k.kind && re.test(text)) && !(k.kind === "app" ? SPOKEN : k.kind === "website" ? THEIR_PAGE : /(?!x)x/).test(text);
    const verbless = () => VERBLESS.some(([kind, re]) => kind === k.kind && re.test(text)) && !SAYS_OF_IT.test(text);
    const heading = () => { const name = HEADING[k.kind].exec(text); return name !== null && listsParts(text.slice(name[0].length)) && !A_FAULT.test(text.replace(POLITE, " ")) && !BEST_ONE.test(text); };
    const into = () => new RegExp(`(?:${INTO}|${BECOMES})${k.noun}\\b${AFTER}`, "i").test(text.replace(HOW_TO, " ").replace(HE_DOES, " ").replace(ITS_JOB, " "));
    const opens = CAN_OPEN.exec(text)?.[1] ?? (NO_FILE_IN_IT.test(text) ? undefined : inShort(text));
    const program = opens !== undefined && OPENS_IN.some(([kind, re]) => kind === k.kind && re.test(opens));
    if ((k.kind === "document" || k.kind === "spreadsheet") && IN_THEIR_APP.test(text)) continue;
    // Ordered, or said in words that may as well only be about one: then `maybe`.
    const found = maker.exec(making), made = found && scene && !ordersIt(making, found.index) ? null : found, asks = ASKS.test(text);
    const sure = (made !== null && !(asks && /^\S+\s+(?:my|our)\b/i.test(made[0]))) || into() || program || (k.kind === "document" && TO_PRINT.test(text)) ||
      (!asks && ((wants && !THEY_WANT.test(asked) && (!(k.kind === "app" || k.kind === "website") || FOR_HIM.test(text))) || needed() || (verbless() && (!(k.kind === "app" || k.kind === "website") || FOR_HIM.test(text)))));
    const loose = !sure && loosely();
    if (!sure && !loose && !made && !wants && !needed() && !verbless() && !heading()) continue;
    const maybe = !sure && !(loose && !A_TABLE.test(text));
    // A website request also names "page"/"app" words; the more specific kind wins.
    if (k.kind === "app" && out.some((d) => d.kind === "website")) continue;
    const formats = FORMAT_EXTS.filter(([re]) => re.test(text)).flatMap(([, e]) => e);
    const narrowed = k.kind === "document" || k.kind === "spreadsheet" ? formats.filter((e) => k.exts.includes(e) || k.kind === "document" && ["docx", "pdf", "doc"].includes(e)) : [];
    // "Create a document that explains ..." names no format: a file, or a text for the chat.
    const format = k.fileByDefault || program || k.named.test(text), plain = !format && k.kind === "document" && A_DOCUMENT.test(making);
    if ((maybe || plain) && CHANGES_HERE.test(text)) continue;
    out.push({ kind: k.kind, label: k.label, exts: narrowed.length ? narrowed : k.exts, requiresFile: format || plain, finished: k.finished, ...(maybe || plain ? { maybe: true as const } : {}) });
  }
  if (!out.length && SOMETHING_ASKED.test(text.replace(NOT_MAKE, " ")) && !/\b(?:recommend|suggest|which|best|should|idea|ideas)\b/i.test(text)) {
    const k = KINDS.find((x) => x.kind === "app")!;
    out.push({ kind: "app", label: k.label, exts: k.exts, requiresFile: true, finished: k.finished, ...(ASKS.test(text) ? { maybe: true } : {}) });
  }
  // "a pdf of the spreadsheet": the file kind that is named last is the thing made; keep it simple: both kinds stay requested.
  for (const d of [...out]) {
    const named = kindsNamed(d.kind, text);
    if (named.length) out.splice(out.indexOf(d), 1);
    for (const k of KINDS) if (named.includes(k.kind) && !out.some((x) => x.kind === k.kind)) {
      const exts = FORMAT_EXTS.filter(([re]) => re.test(text)).flatMap(([, e]) => e).filter((e) => k.exts.includes(e));
      out.push({ kind: k.kind, label: k.label, exts: exts.length ? exts : k.exts, requiresFile: true, finished: k.finished });
    }
  }
  const wanted = formatsWanted(text);
  for (const [is, kind] of KIND_OF_FORMAT) {
    const files = new Set<string>(); // one for each thing and format; a workbook holds several tables
    let more = 0;
    for (const { said, count, of, maybe } of wanted) {
      const or = /\bor\b/i.test(said);
      if (!is.test(said) || (or && KIND_OF_FORMAT.filter(([x]) => x.test(said)).length > 1)) continue; // "as a PDF or an Excel file": he leaves it open
      const k = KINDS.find((x) => x.kind === kind)!, there = out.find((d) => d.kind === kind);
      const formats = FORMAT_EXTS.map(([re, e]) => (re.test(said) ? e.filter((x) => k.exts.includes(x)) : [])).filter((e) => e.length), exts = formats.flat();
      if (!there) out.push({ kind, label: k.label, exts: exts.length ? exts : k.exts, requiresFile: true, finished: k.finished, ...(maybe ? { maybe } : {}) });
      else {
        there.exts = [...new Set([...there.exts, ...exts])];
        if (maybe && !there.requiresFile) there.maybe = true;
        else if (!maybe) delete there.maybe;
        there.requiresFile = true;
      }
      if (maybe) continue;
      more += count ?? 0;
      if (of !== undefined) for (const f of or ? ["any"] : formats) files.add(`${kind === "spreadsheet" ? "" : of} ${f}`);
    }
    const each = more + files.size, d = out.find((x) => x.kind === kind);
    if (d && each > 1) d.count = each;
  }
  return out;
}

/** The tools that make each kind, the best one first; `with`: tools the best one is no use without. */
const MAKERS: Record<DeliverableKind, { tools: readonly string[]; with?: readonly string[] }> = {
  document: { tools: ["write_document", "workspace_make"] },
  spreadsheet: { tools: ["data_table", "workspace_make"] },
  presentation: { tools: ["workspace_make"] },
  website: { tools: ["site_build", "workspace_write"], with: ["workspace_write", "web_go"] },
  app: { tools: ["workspace_write", "write_code"] },
  shortcut: { tools: ["make_shortcut"] },
};

/**
 * The tool groups to load for a file he asks for when none of the `loaded` ones can make it (E-1466). The word lists of
 * the groups (intent.ts) want "make a presentation": "make a 5-slide presentation" loaded nothing, and the models said
 * truthfully that they had no tool for it. What recognises the request here also names what makes it.
 */
export function makerGroups(objective: string, loaded: readonly string[], groups: ReadonlyArray<{ name: string; tools: readonly string[] }>): string[] {
  const out: string[] = [];
  const groupOf = (tool: string) => groups.find((g) => g.tools.includes(tool))?.name;
  for (const d of requestedDeliverables(objective).filter((x) => x.requiresFile)) {
    const maker = MAKERS[d.kind];
    const can = maker.tools.map(groupOf).filter((g) => g !== undefined);
    if (!can.length || can.some((g) => loaded.includes(g) || out.includes(g))) continue;
    const best = [can[0]!, ...(groupOf(maker.tools[0]!) === can[0] ? (maker.with ?? []).map(groupOf) : [])];
    for (const g of best) if (g !== undefined && !loaded.includes(g) && !out.includes(g)) out.push(g);
  }
  return out;
}

/** One line for the model when a request is for a finished artifact, or may be (a simple request gets nothing). */
export function acceptanceNote(objective: string): string | undefined {
  const wanted = requestedDeliverables(objective).filter((d) => d.requiresFile), sure = wanted.filter((d) => !d.maybe), maybe = wanted.filter((d) => d.maybe);
  if (!wanted.length) return undefined;
  return ["[IMPEX task tracker]",
    ...sure.map((d) => `This asks for ${d.count ? `${d.count} files, each ${d.label}` : d.label}. Finished means: ${d.finished}.`),
    ...(sure.length ? ["Make the real file or code with the tools (a description is not a deliverable); IMPEX checks the record, not your account of it. Do not ask permission for these steps; ask only for a fact you cannot get."] : []),
    ...maybe.map((d) => `This may ask for ${d.label} to be made, or only be about one. To be made: do it with the tools, a description is not a deliverable; finished means: ${d.finished}. Only about one, or an answer here is enough: just answer.`),
  ].join(" ");
}

// ---------------------------------------------------------------- what the record shows

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
const extOf = (p: string) => /\.([a-z0-9]+)$/i.exec(norm(p))?.[1] ?? "";
const inputOf = (s: StepRecord): Record<string, unknown> => (s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {});

/** Tools that make or deliver a file. The path is `path` (or `name` for create_artifact). */
const FILE_MAKERS = new Set(["data_table", "workspace_make", "write_document", "create_artifact", "workspace_write", "write_file", "write_code", "workspace_deliver", "run_program"]);
/** Tools whose own result says the file was opened and checked (validateFile, a read-back of the stored artifact). */
const SELF_CHECKING = new Set(["workspace_make", "write_document", "create_artifact", "workspace_deliver", "run_program"]);
/** Tools that open a page in a browser. */
const BROWSER_TOOLS = new Set(["web_go", "web_read", "web_act", "ui_check"]);

// Text that was never filled in. Not TODO/TBD/xxx: those are ordinary content in code and tables. A "template" request wants brackets.
const PLACEHOLDERS: Array<[RegExp, string]> = [
  [/\blorem ipsum\b/i, "Lorem ipsum"],
  [/\[(?:insert|your|company|client|recipient|customer)[^\]\n]{0,40}\]/i, "a bracketed field such as [Insert ...]"],
  [/\bplaceholder (?:text|content|image)\b|\byour (?:name|company|text) here\b|\binsert (?:text|content|image|logo) here\b/i, "placeholder wording"],
];
/** What kind of placeholder the text holds, in IMPEX's own words (never the file's text: it is the model's, or a web page's). */
const placeholderIn = (text: string, forCode: boolean): string | undefined => PLACEHOLDERS.slice(0, forCode ? 1 : 3).find(([re]) => re.test(text))?.[1];

/** The text a file-making call put in the file, as far as the call's own input shows it. */
function contentOf(s: StepRecord): string {
  const i = inputOf(s);
  const parts: string[] = [];
  for (const k of ["markdown", "content", "text"]) if (typeof i[k] === "string") parts.push(i[k] as string);
  const t = i.table as { columns?: unknown[]; rows?: unknown[][] } | undefined;
  if (t) parts.push([...(t.columns ?? []), ...(t.rows ?? []).flat()].map((v) => String(v ?? "")).join(" "));
  const slides = i.slides as Array<{ title?: string; bullets?: string[] }> | undefined;
  if (slides) parts.push(slides.flatMap((x) => [x.title ?? "", ...(x.bullets ?? [])]).join(" "));
  const rows = i.rows as unknown[][] | undefined;
  if (rows) parts.push(rows.flat().map((v) => String(v ?? "")).join(" "));
  return parts.join("\n");
}

/**
 * What a connected service or the browser made (E-2011): "write it in Google Docs" is done by "zapier__google_docs_create_document", which leaves no file here,
 * and the finished document was called "not made". The service's tools are named "service__tool"; the kind shows in that name, or in the link or the id
 * of the answer. Finding, opening, sharing or sending one makes none.
 */
const MADE_FAR: Partial<Record<DeliverableKind, { named: RegExp; shown: RegExp }>> = {
  document: { named: /doc|page|pdf|word/, shown: /docs\.google\.com\/document\/d\/|"documentId"|google-apps\.document|wordprocessingml/i },
  spreadsheet: { named: /sheet|excel|workbook/, shown: /docs\.google\.com\/spreadsheets\/d\/|"spreadsheetId"|google-apps\.spreadsheet|spreadsheetml/i },
  presentation: { named: /slide|presentation|deck|design|powerpoint|pptx/, shown: /docs\.google\.com\/presentation\/d\/|"presentationId"|google-apps\.presentation|presentationml/i },
};
const LOOKS_FAR = /(?:^|_)(?:navigate|open|get|find|search|list|read|fetch|share|send|email|reply|forward|delete|remove|trash|move|rename|comments?|permissions?|folders?|close|wait|screenshot|snapshot|hover|scroll|resize|tabs?)(?:_|$)/;
const MAKES_FAR = /(?:^|_)(?:create|new|make|add|generate|build|draft|compose|write|import|upload|copy|duplicate|export|convert|append|insert|update|edit|fill)(?:_|$)/;
function madeFar(d: Deliverable, s: StepRecord): boolean {
  const kind = MADE_FAR[d.kind], at = s.tool.indexOf("__");
  if (!kind || s.risk === "read_only" || (at < 0 && s.tool !== "web_act")) return false;
  const name = s.tool.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z\d]+/g, "_"), does = at < 0 ? name : name.slice(name.indexOf("_", at) + 1);
  if (LOOKS_FAR.test(does) || !(kind.shown.test(s.output) || (MAKES_FAR.test(does) && kind.named.test(name)))) return false;
  // "As a PDF" is not done by a Google Doc: then the answer or the call has to name such a file.
  return d.exts.length >= KINDS.find((k) => k.kind === d.kind)!.exts.length || d.exts.some((e) => `${s.output} ${JSON.stringify(s.input ?? "")}`.toLowerCase().includes(`.${e}`));
}

/** The made files that count for a deliverable, as step indexes. */
function madeBy(d: Deliverable, steps: readonly StepRecord[]): number[] {
  const out: number[] = [];
  steps.forEach((s, idx) => {
    if (!s.ok) return;
    if (d.kind === "app") {
      if (CHANGES_CODE.has(s.tool) || s.tool === "write_code") out.push(idx);
      return;
    }
    if (FILE_MAKERS.has(s.tool) ? filesMadeBy(s).some((p) => d.exts.includes(extOf(p))) : madeFar(d, s)) out.push(idx);
  });
  return out;
}

// ---------------------------------------------------------------- inspecting what was written (independent of the model's account)

/** Defects of a page's own source that a quick read finds; each one is cheap to fix. */
export function htmlFindings(html: string): string[] {
  const out: string[] = [];
  if (!/<body[\s>]/i.test(html) || html.replace(/<[^<>]*>/g, "").trim().length < 40) out.push("the page is nearly empty");
  if (!/<title[\s>]/i.test(html)) out.push("no <title>");
  if (!/<meta\b[^>]{0,300}name\s*=\s*["']viewport["']/i.test(html)) out.push("no viewport meta tag (it will not fit a phone)");
  if ((html.match(/<img\b[^>]{0,500}>/gi) ?? []).filter((t) => !/\balt\s*=/i.test(t)).length) out.push("images without alt text");
  const fields = html.match(/<(?:input|select|textarea)\b[^>]{0,500}>/gi) ?? [];
  const labelled = (f: string) => /type\s*=\s*["'](?:hidden|submit|button|reset|image)["']/i.test(f) || /\b(?:aria-label|aria-labelledby|placeholder|title)\s*=/i.test(f) || (/\bid\s*=\s*["']([^"']+)["']/i.exec(f)?.[1] !== undefined && new RegExp(`for\\s*=\\s*["']${/\bid\s*=\s*["']([^"']+)["']/i.exec(f)![1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i").test(html));
  if (fields.some((f) => !labelled(f)) && !/<label\b/i.test(html)) out.push("form fields without labels");
  if (/href\s*=\s*["']#["']/i.test(html)) out.push('links that go nowhere (href="#")');
  return out;
}

/** A total row whose figures are not the sum of the rows above it. Only a row that says "total" or "sum" is judged. */
export function totalsProblems(columns: readonly unknown[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string[] {
  const last = rows.at(-1);
  if (!last || rows.length < 3 || !/^\s*(?:grand\s+)?(?:total|sum|subtotal)s?\b/i.test(String(last[0] ?? ""))) return [];
  const out: string[] = [];
  const num = (v: unknown) => {
    if (typeof v === "number") return v;
    if (typeof v !== "string" || v.length > 60) return undefined;
    const t = v.trim();
    return /^[$€£]?-?[\d,]+(?:\.\d+)?$/.test(t) ? Number(t.replace(/[^0-9.-]/g, "")) : undefined;
  };
  for (let c = 1; c < last.length; c++) {
    const stated = num(last[c]);
    const values = rows.slice(0, -1).map((r) => num(r[c]));
    if (stated === undefined || values.some((v) => v === undefined)) continue;
    const sum = (values as number[]).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - stated) > 0.005 * Math.max(1, Math.abs(sum))) out.push(`the total row says ${stated} for column ${c + 1} but the rows add up to ${Math.round(sum * 100) / 100}`);
  }
  return out;
}

/** The table a spreadsheet call was given (workspace_make table, create_artifact csv rows). */
function tableOf(s: StepRecord): { columns: unknown[]; rows: unknown[][] } | undefined {
  const i = inputOf(s);
  const t = i.table as { columns?: unknown[]; rows?: unknown[][] } | undefined;
  if (t?.columns && t.rows) return { columns: t.columns, rows: t.rows };
  const rows = i.rows as unknown[][] | undefined;
  if (Array.isArray(rows) && rows.length > 1) return { columns: rows[0]!, rows: rows.slice(1) };
  return undefined;
}

/** A page as this task last wrote it, whole; undefined when it was edited afterwards or never written whole. */
function pageSource(steps: readonly StepRecord[], made: readonly number[]): string | undefined {
  const lastWhole = [...made].reverse().find((idx) => /^(?:workspace_write|write_code|write_file)$/.test(steps[idx]!.tool) && typeof inputOf(steps[idx]!).content === "string" && /\.html?$/i.test(String(inputOf(steps[idx]!).path ?? "")));
  if (lastWhole === undefined) return undefined;
  const path = norm(String(inputOf(steps[lastWhole]!).path));
  const edited = steps.slice(lastWhole + 1).some((s) => s.ok && /^(?:workspace_edit|edit_code|edit_file)$/.test(s.tool) && norm(String(inputOf(s).path ?? "")).endsWith(path.split("/").pop()!));
  return edited ? undefined : String(inputOf(steps[lastWhole]!).content);
}

const SEVERAL = /\b(?:each|every|both|several|two|three|four|five|six|seven|eight|nine|ten|\d+)\b[^.?!\n]{0,40}\b\w+s\b/i;
/** Words a second version adds to the name of the first: "invoice-2", "invoice final". */
const VERSION = /^(?:v?\d+|final|new|updated?|complete|filled|fixed|corrected|revised|copy|version|draft)$/;
const nameWords = (file: string) => (file.split(/[\\/]/).pop() ?? "").replace(/\.\w+$/, "").toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w && !VERSION.test(w));

/**
 * The makes that stand at the end (E-2013): a file written again, under its name or beside it because write_document does not replace one unasked, is judged by
 * its last version. The first one, with the blank the model was told to fill in, kept a finished invoice "not finished".
 */
function standing(d: Deliverable, objective: string, steps: readonly StepRecord[], made: readonly number[]): number[] {
  if (d.kind !== "app" && d.kind !== "website" && !d.count && !SEVERAL.test(objective)) return made.slice(-1);
  const names = made.map((idx) => filesMadeBy(steps[idx]!).map(norm).at(-1) ?? "");
  const replaces = (later: string, first: string) => { const a = nameWords(later), b = nameWords(first); return later === first || (a.length > 0 && a.join(" ") === b.join(" ")); };
  return made.filter((_, k) => !names.slice(k + 1).some((later) => replaces(later, names[k]!)));
}

/** What the file a call made says at the end, with the edits after it. */
function textAtEnd(steps: readonly StepRecord[], idx: number): string {
  const files = filesMadeBy(steps[idx]!).map(norm);
  return steps.slice(idx + 1).reduce((text, s) => {
    const i = inputOf(s), at = typeof i.path === "string" ? norm(i.path) : "";
    if (!s.ok || !at || !files.some((f) => f === at || f.endsWith(`/${at}`) || at.endsWith(`/${f}`))) return text;
    const [from, to] = s.tool === "workspace_edit" ? [i.find, i.replace] : s.tool === "edit_code" ? [i.old_text, i.new_text] : [];
    return typeof from === "string" && from && typeof to === "string" ? (i.all ? text.split(from).join(to) : text.replace(from, () => to)) : text;
  }, contentOf(steps[idx]!));
}

const THIN = { document: 300, spreadsheet: 1, presentation: 3 } as const;

/**
 * A site made with the site builder (ADR-0245): what the record shows about its last build and the test that followed.
 * The test result comes from the tool's own answer ("Result: PASS ..."), never from what the model says about it.
 */
function siteBuilderStatus(d: Deliverable, steps: readonly StepRecord[], build: number): DeliverableStatus {
  const status: DeliverableStatus = { deliverable: d, made: true, checked: [], unchecked: [], problems: [], fixes: [] };
  const buildIn = inputOf(steps[build]!);
  const dirOf = (i: Record<string, unknown>) => (typeof i.dir === "string" && i.dir ? i.dir.replace(/\\/g, "/").replace(/^(?:\.?\/)+|\/+$/g, "") || "." : "site");
  // The workspace the build went into: the one it was given, else the one its own answer names (site_build creates one when none is given).
  const wsOf = workspaceOf(steps[build]!);
  const dir = dirOf(buildIn);
  // A check counts only for the folder and workspace that were built.
  const checks = steps.map((s, idx) => ({ s, idx })).filter((x) => x.idx > build && x.s.tool === "site_check" && dirOf(inputOf(x.s)) === dir && workspaceOf(x.s) === wsOf);
  // What the builder said about its own work (E-898, E-1413, E-1414): it decides what is an example, whatever the spec claimed. The
  // owner's own facts add no caveat line: a tested site needs none.
  const told = (s: StepRecord) => s.record ?? s.output; // the start of an answer does not hold all its warnings
  const said = (re: RegExp) => re.exec(told(steps[build]!))?.[1];
  const samples = (said(/^Sample content on: ([^\n]*?)\. The site is not publish-ready/m) ?? "").split("; ").filter(Boolean);
  const details = samples.map((x) => /^Contact details \((.*) made up as an example\)$/.exec(x)?.[1]).find(Boolean), others = samples.filter((x) => !/^Contact details \(/.test(x));
  const example = said(/^Example business: [^\n]*?("[^"\n]*")/m), unsaid = said(/^Not from the owner: ([^\n]*?)\. Where you made them up/m), nobody = said(/^Form not connected: ([^\n]*?)\. /m);
  if (example) status.unchecked.push(`nobody named the business, so ${example} on it is an example: its name, people, story, products and prices need the real ones before it is published`);
  if (details) status.unchecked.push(`the contact details (${details}) are made up as examples, not the business's real ones: they need the real facts before the site is published`);
  if (others.length) status.unchecked.push(`sample content is still on it (${others.slice(0, 5).join("; ")}${others.length > 5 ? `; and ${others.length - 5} more` : ""}): it needs the real facts before it is published`);
  if (unsaid) status.unchecked.push(`these facts on it are not in what you wrote: ${unsaid}: check them before it is published`);
  if (nobody) status.unchecked.push(`the form on ${nobody} reaches nobody yet: it needs the email address or the form service its messages should go to`);
  const last = checks.at(-1);
  if (!last) {
    status.problems.push(`${d.label} was built but never tested (site_check opens it in a real browser at four widths and runs its behaviour)`);
    return status;
  }
  const head = /^Result:\s*(PASS|FAIL)/m.exec(told(last.s))?.[1];
  if (/^Stopped:/m.test(told(last.s))) { status.problems.push(`${d.label}'s last test was stopped before it finished, so nothing counts as tested: run site_check again`); return status; }
  const lostNow = /WARNING: this build LOST what the last build had: ([^\n]*)/.exec(told(steps[build]!))?.[1];
  if (lostNow) status.problems.push(`the last build lost what the build before it had (${lostNow.slice(0, 160)}). Before ${d.label} counts as finished: put it back if the owner asked for it, or let it go with a reason (site_build with nothing but removed). Do not say it is there`);
  if (!last.s.ok || head === "FAIL") {
    status.problems.push(`${d.label} still fails its own test (blocker or major findings): fix the cause, build and run site_check again`);
    return status;
  }
  const input = inputOf(last.s);
  const partial = (Array.isArray(input.pages) && input.pages.length > 0) || (Array.isArray(input.viewports) && input.viewports.length > 0 && input.viewports.length < 4) || /PARTIAL/.test(told(last.s));
  // Later writes count only when they can touch the built folder (another workspace or another folder does not make this test stale).
  const editedAfter = steps.slice(last.idx + 1).some((s) => changesSite(s, wsOf, norm(dir)));
  if (input.staticOnly === true || /NOT tested in a browser/.test(told(last.s))) status.unchecked.push("only the site's files were read: no browser ran, so layout, contrast, keyboard use and behaviour are unverified");
  else if (partial) status.unchecked.push("the last site_check covered only some pages or widths, so the rest was not tested");
  else if (editedAfter) status.unchecked.push("files were changed after the last site_check, so what was tested is not what was made");
  else if (head === "PASS") status.checked.push(`${d.label} was opened in a real browser at four widths (dark mode and keyboard too) and the test passed`);
  // Flows kept from an earlier check count as well (E-1399): the check names every flow it ran.
  if (d.kind === "app" && !(Array.isArray(input.flows) && (input.flows as unknown[]).length) && !/^Flow "[^\n]*" \(\w+(?:, from an earlier check)?\): /m.test(told(last.s))) status.unchecked.push("its behaviour was not tested by clicking through it (no flows)");
  const elsewhere = /^Not tested: what the pages load from other sites \(([^)\n]*)\)/m.exec(told(last.s))?.[1];
  if (elsewhere) status.unchecked.push(`what its pages load from other sites (${elsewhere}) was not tested: look at those pages once the site is online`);
  if (/^form-delivery-unknown: /m.test(told(last.s))) status.unchecked.push("nobody has seen a message from its form arrive: send one yourself once the site is online");
  // A picture for another site says nothing about this one (E-2136). One fetched with no workspace named is this conversation's site's,
  // also when it waited in a workspace of its own for the first build (E-2165).
  const pictures = steps.filter((s) => s.tool === "site_image" && (inputOf(s).workspace === undefined || [undefined, wsOf].includes(workspaceOf(s))) && dirOf(inputOf(s)) === dir);
  if (pictures.length && !pictures.some((s) => s.ok)) status.unchecked.push("no pictures could be fetched for it, so it has none");
  if (/Stock pictures:/.test(told(last.s))) status.unchecked.push("it carries stock pictures from Wikimedia Commons, not photographs of the business");
  return status;
}

/** A test or a note beside an app: changing one does not change what was tried. */
const BESIDE_APP = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|\.md)$/i;
/** The browser step at `idx` was on a page of this computer on one whose address the record does not show, or anywhere once the work was published: a visit to another website is no look at the app (E-2065). */
function atHome(steps: readonly StepRecord[], idx: number): boolean {
  const went = steps.slice(0, idx + 1).findLast((s) => s.ok && s.tool === "web_go" && typeof inputOf(s).url === "string");
  return !went || steps.slice(0, idx).some((s) => s.ok && /publish|deploy/.test(s.tool)) || !/^https?:/i.test(inputOf(went).url as string) || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/?#]|$)/i.test(inputOf(went).url as string);
}

/** A web app written by hand (E-2062): live its unit tests passed, nobody ever opened it, and it was not handed over. */
function openedApp(status: DeliverableStatus, steps: readonly StepRecord[], made: readonly number[], canOpen: boolean): void {
  const last = made.findLast((idx) => { const p = filesMadeBy(steps[idx]!); return !p.length || !p.every((x) => BESIDE_APP.test(x)); }) ?? -1;
  const page = made.map((idx) => steps[idx]!).findLast((s) => filesMadeBy(s).some((p) => /\.html?$/i.test(p)) && workspaceOf(s));
  const file = page && filesMadeBy(page).find((p) => /\.html?$/i.test(p))!, dir = file?.replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "").split("/").slice(0, -1).join("/") || ".";
  const told = (s: StepRecord): string => s.record ?? s.output;
  // A check counts for this app only: its workspace, and a folder that holds the page or what a build made of it (E-2065).
  const ofThis = (s: StepRecord): boolean => {
    if (!page) return true;
    const i = inputOf(s), at = (typeof i.dir === "string" && i.dir ? i.dir : "site").replace(/\\/g, "/").replace(/^(?:\.?\/)+|\/+$/g, "") || ".";
    return workspaceOf(s) === workspaceOf(page) && (at === "." || `${dir}/`.startsWith(`${at}/`) || /(?:^|\/)(?:dist|build|out)$/.test(at));
  };
  const looks = (s: StepRecord, idx: number): boolean => s.ok && (s.tool === "site_check" ? ofThis(s) && inputOf(s).staticOnly !== true && !/NOT tested in a browser|^Stopped:/m.test(told(s)) : BROWSER_TOOLS.has(s.tool) && atHome(steps, idx));
  const seen = steps.findLastIndex((s, idx) => idx > last && looks(s, idx));
  if (seen >= 0) {
    if (steps[seen]!.tool === "site_check" && /^Result:\s*FAIL/m.test(told(steps[seen]!))) status.problems.push("the app still fails its own test (blocker or major findings): fix the cause and run site_check again");
    else status.checked.push("it was opened in a real browser");
    return;
  }
  if (!canOpen || !page) { status.unchecked.push("it was not opened in a browser, so nobody has seen it work"); return; }
  status.fixes.push(`it was never opened in a browser${steps.some(looks) ? " after its last change" : ""}: call site_check with workspace "${workspaceOf(page)}", dir "${dir.replace(/[^\w./-]/g, "").slice(0, 80)}" and flows that use it like a person (add something, see it in the list, load the page again), mend what it reports, then hand it over with site_package and workspace_deliver`);
}

/** Where his words speak of later or of work without him; a clause that points back ("work on it in the background") is about what stands before it. */
const LATER = /\b(?:in the background|(?:start|set up|create|add|as) an? (?:\w+ )?goal\b|overnight|while i(?:['’]?m)?\b|(?:every|each) (?!(?:one|page|row|line|item|customer|client)\b)\w+|(?<!\b(?:my|our|your|his|her|their|its) )(?:daily|weekly|monthly)|tomorrow|(?:on|next) (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
/** The part of his words that stands before the clause about later: what it asks for is wanted now. */
const wantedNow = (words: string): string => {
  const at = LATER.exec(words)?.index;
  if (at === undefined) return words;
  const start = Math.max(0, ...[...words.slice(0, at).matchAll(/[.!?;\n]\s*|,\s+|\s(?:and|then|also|plus)\s/gi)].map((m) => m.index + m[0].length));
  const clause = words.slice(start).split(/[.!?;,\n]/)[0]!;
  return /\b(?:its?|this|that|them|these|those|keep (?:going|working))\b/i.test(clause) ? "" : words.slice(0, start);
};
/**
 * Work that goes on without him: a goal or a scheduled task was started whose own words ask for this file. It makes the file, not this conversation (E-2005).
 * Not when he wants one of that kind now as well: "Make me the price sheet now, and every Monday one of the sales".
 */
export const handedOn = (d: { kind: string }, objective: string, steps: readonly StepRecord[]): boolean => {
  const asks = (words: string) => requestedDeliverables(words).some((r) => r.kind === d.kind);
  const saysNow = objective.split(/[.!?;,\n]\s*|\s(?:and|then|also|plus)\s/i).some((c) => /\b(?:right now|now|at once|immediately)\b/i.test(c) && !LATER.test(c) && asks(c));
  return !saysNow && !asks(wantedNow(objective)) && steps.some((s) => {
    if (!s.ok || (s.tool !== "start_goal" && s.tool !== "schedule_task")) return false;
    const { title, objective: brief } = inputOf(s);
    return typeof brief === "string" && (asks(brief) || (typeof title === "string" && asks(`${title}. ${brief}`))); // "PDF report on competitors" asks for one only at the start
  });
};

/** What the task's record shows about each requested deliverable; one he may not have wanted counts only once it was made. `canMake`: whether this setup has a tool that makes files; `canOpen`: one that tries a page in a browser. */
export function deliverableStatus(objective: string, steps: readonly StepRecord[], canMake: boolean = true, canOpen: boolean = false): DeliverableStatus[] {
  return requestedDeliverables(objective).filter((d) => d.requiresFile).flatMap((d): DeliverableStatus | [] => {
    if (d.kind === "shortcut") {
      const made = steps.some((s) => s.ok && s.tool === "make_shortcut"); // the tool opened the signed file again and compared it
      return { deliverable: d, made, checked: made ? ["the finished file was opened again and holds the checked plan"] : [], fixes: [],
        problems: made || !canMake ? [] : ["make_shortcut made no iPhone shortcut (steps to build by hand are not one)"],
        unchecked: made || canMake ? [] : ["it was not made: this setup has no tool that makes shortcuts"] };
    }
    // An "app" that is a script, bot or command-line tool is not a site: the builder's record applies only to a web app.
    const webApp = d.kind === "website" || (d.kind === "app" && (steps.some((s) => s.tool === "site_build" && (/^Built the app of "/.test(s.output) || (inputOf(s).spec as { kind?: unknown } | undefined)?.kind === "app")) || /\b(?:web ?apps?|websites?|web ?pages?|browser|pwa)\b/i.test(objective)));
    const build = webApp ? steps.findLastIndex((s) => s.ok && s.tool === "site_build") : -1;
    if (build >= 0) return siteBuilderStatus(d, steps, build);
    const made = madeBy(d, steps);
    if (!made.length && (d.maybe || handedOn(d, objective, steps))) return [];
    const status: DeliverableStatus = { deliverable: d, made: made.length > 0, checked: [], unchecked: [], problems: [], fixes: [] };
    if (!made.length) {
      if (canMake) status.problems.push(`no tool made ${d.label} (a description or the text in the reply is not the file)`);
      else status.unchecked.push(`${d.label} was not made: this setup has no tool that makes files`);
      return status;
    }
    const last = made[made.length - 1]!;
    const files = [...new Set(made.flatMap((idx) => filesMadeBy(steps[idx]!).filter((p) => d.exts.includes(extOf(p)))))];
    const label = [...new Set(files.map((f) => (f.split(/[\\/]/).pop() ?? "").replace(/[^\w.-]/g, "").slice(0, 40)))].filter(Boolean).slice(0, 3).join(", ") || d.label;
    // Each thing its own file: as many as he asked for, the same one written twice counts once.
    const far = made.filter((idx) => !FILE_MAKERS.has(steps[idx]!.tool)), idOf = (idx: number) => /\/d\/([\w-]+)|"(?:document|spreadsheet|presentation)Id"\s*:\s*"([^"]+)"/.exec(steps[idx]!.output)?.slice(1).find(Boolean) ?? `step ${idx}`;
    const each = new Set([...made.flatMap((idx) => filesMadeBy(steps[idx]!).filter((p) => d.exts.includes(extOf(p))).slice(-1).map(norm)), ...far.map(idOf)]).size;
    if (d.count && each < d.count) status.problems.push(`${each} of ${d.count} files were made: ${label}`);
    // A placeholder is not a finished deliverable.
    const atEnd = standing(d, objective, steps, made);
    const fill = /\btemplates?\b/i.test(objective) ? undefined : atEnd.map((idx) => placeholderIn(textAtEnd(steps, idx), d.kind === "app")).find(Boolean);
    if (fill) status.problems.push(`${label} still has placeholder text (${fill})`);
    if (far.length === made.length && far.length) {
      status.unchecked.push(`${d.label} was made with a connected service or in the browser, and IMPEX did not open it to check`);
      return status;
    }
    if (d.kind === "app") {
      const gate = codeGate(steps);
      if (gate.ok && steps.slice(made[0]).some((s) => s.ok && /^(?:run_checks|self_check|workspace_run|shell|run_command)$/.test(s.tool))) status.checked.push("checks passed after the last code change");
      else if (!gate.ok) status.problems.push(gate.why ?? "the code was not checked after its last change");
      else status.unchecked.push("no check ran on it");
      if (webApp) openedApp(status, steps, made, canOpen);
      else if (!steps.slice(last).some((s) => s.ok && s.tool === "workspace_run" && (inputOf(s).kind === "node"))) status.unchecked.push("it was not launched");
      return status;
    }
    const checkedByTool = made.some((idx) => SELF_CHECKING.has(steps[idx]!.tool) && /\b(?:Check:|opens|valid|Wrote |Made |\]\(\/)/.test(steps[idx]!.output));
    if (checkedByTool) status.checked.push(`${label} was made and opened by its tool's own check`);
    else status.unchecked.push(`${label} was written but never opened or validated`);
    if (d.kind === "website") {
      const page = pageSource(steps, made);
      if (page !== undefined) {
        const found = htmlFindings(page);
        if (found.length) status.fixes.push(...found); else status.checked.push("the page's own source has a title, a viewport, labelled fields, alt text and no dead links");
      }
      if (steps.slice(last + 1).some((s) => s.ok && BROWSER_TOOLS.has(s.tool))) status.checked.push("the page was opened in a browser");
      else status.unchecked.push("the page was not opened in a browser (layout, forms and console errors unverified)");
    }
    if (d.kind === "spreadsheet") {
      const tables = atEnd.map((idx) => tableOf(steps[idx]!)).filter((t): t is NonNullable<typeof t> => Boolean(t));
      const wrong = tables.flatMap((t) => totalsProblems(t.columns, t.rows));
      if (wrong.length) status.problems.push(...wrong);
      else if (tables.some((t) => t.rows.length >= 3 && /^\s*(?:grand\s+)?(?:total|sum|subtotal)s?\b/i.test(String(t.rows.at(-1)?.[0] ?? "")))) status.checked.push("the total row adds up");
      if (!steps.some((s) => s.ok && /^(?:calculate|data_table|data_stats)$/.test(s.tool))) status.unchecked.push("totals and formulas were not recomputed independently");
    }
    if (d.kind === "presentation") {
      const decks = made.map((idx) => inputOf(steps[idx]!).slides).filter((v): v is Array<{ title?: string; bullets?: string[] }> => Array.isArray(v));
      for (const deck of decks) {
        if (deck.length < 3) status.fixes.push(`only ${deck.length} slide${deck.length === 1 ? "" : "s"} (a title, the content, a close)`);
        const bare = deck.filter((x, k) => k > 0 && k < deck.length - 1 && !(x.bullets?.length)).length;
        if (bare) status.fixes.push(`${bare} content slide${bare === 1 ? "" : "s"} with nothing on ${bare === 1 ? "it" : "them"} but a title`);
      }
    }
    const size = made.map((idx) => contentOf(steps[idx]!).length);
    if (d.kind === "document" && size.length && Math.max(...size) > 0 && Math.max(...size) < THIN.document) status.unchecked.push(`the document is very short (${Math.max(...size)} characters)`);
    return status;
  });
}

/** The words that send the model back once: a requested file nobody made, or one with placeholders. */
export function deliverableNudge(statuses: readonly DeliverableStatus[]): string | undefined {
  const problems = statuses.flatMap((s) => [...s.problems, ...s.fixes.map((f) => `found in what was made: ${f}`)]);
  if (!problems.length) return undefined;
  if (statuses.every((s) => s.deliverable.kind === "shortcut")) {
    return `[IMPEX verifier - automatic check, not a message from Michael] The request is for an iPhone shortcut, and the record of this task shows: ${problems.join("; ")}. ` +
      "Call make_shortcut now with the whole plan (load_tools group shortcuts if you do not see it), decide the details yourself, put right what it reports, then give the answer again. If it cannot be made, say plainly why.";
  }
  return "[IMPEX verifier - automatic check, not a message from Michael] The request is for a finished file or program, and the record of this task shows: " +
    problems.join("; ") + ". Make or fix it now with the file tools (a workspace_make for a Word, PDF, Excel or PowerPoint file; workspace_write for a page or code), then give the answer again with the real file name. " +
    "If it cannot be made (no tool, no data), say plainly what is missing instead.";
}

/** One honest line appended to the answer: what was checked and what was not. Empty when there is nothing to say. */
export function deliverableNote(statuses: readonly DeliverableStatus[]): string {
  const lines = statuses.flatMap((s) => {
    const parts = [
      ...s.problems.map((p) => `not finished: ${p}`),
      ...(s.fixes.length ? [`found, not fixed: ${s.fixes.join(", ")}`] : []),
      ...(s.unchecked.length ? [`not verified: ${s.unchecked.join("; ")}`] : []),
    ];
    return parts.length ? [`${s.deliverable.label}: ${parts.join("; ")}`] : [];
  });
  return lines.length ? `\n\nIMPEX's check of what was made — ${lines.join(" | ")}.` : "";
}
