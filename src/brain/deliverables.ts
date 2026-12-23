// Deliverables (ADR-0206): what a request for a finished thing needs, and what the task's own record shows was made.
// "Make me a spreadsheet / a website / a Word report / an app" is a request for an artifact. The words of the request
// say which kind, the kind says what finished means (acceptance criteria, said to the model once, cheaply) and what the
// runtime can check from the step records without trusting the model: the file exists (a tool made it and the tool's
// own check said it opens), it is not a placeholder, code was checked after its last change, a page was opened.
// Deterministic, no model call. What cannot be checked is said as not checked, never as checked (ADR-0094 transparency).
import type { StepRecord } from "./agent.ts";
import { CHANGES_CODE } from "./code-modes.ts";
import { codeGate } from "./evidence.ts";

export type DeliverableKind = "document" | "spreadsheet" | "presentation" | "website" | "app";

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
const QUESTION_LEAD = /^\s*(?:how|what|why|which|when|where|who|is|are|does|do|did|can i|could i|should)\b/i;
const MAKE = "(?:build|make|create|generate|write|prepare|draft|produce|design|develop|code|compose|put together|throw together|set up|whip up|(?<=\\b(?:can|could|would|will)\\s(?:you|u)\\s(?:please\\s|pls\\s)?)do)";
const BUILD = "(?:build|make|create|generate|design|develop|code|put together|throw together|set up|whip up|(?<=\\b(?:can|could|would|will)\\s(?:you|u)\\s(?:please\\s|pls\\s)?)do)";
// "The design app", "my draft proposal": the word is not a verb there.
const NO_VERB = "(?<!\\b(?:the|a|an|my|our|your|his|her|their|this|that)\\s)";
const NOT_MAKE = /\bmake\s+(?:sure|sense|it|them|that|this|time|up|a note|notes|a call|a decision|a payment|an appointment|a reservation|a booking)\b/i;
const NEED = "(?:needs?|wants?|get me|give me|i['’]d like|i would like|looking for|prepare me)";
// Up to three plain words between the verb and the thing made. A preposition or a word that names another thing ("a tweet
// about the app", "a task to review the deck", "a summary of the pdf") means the noun is not what is being made.
const OTHER = "about|for|of|to|with|on|in|from|that|which|and|or|by|summary|tweet|post|event|task|reminder|note|email|message|meeting|logo|image|picture|video|token|key|calendar|plan|list|schedule|review";
const GAP = `(?:\\s+(?!(?:${OTHER})\\b)[\\w'’&/-]+){0,3}?`;
// What may not follow the noun: "the website faster", "an api key", "a bot token", "the app store", and what the noun only describes: "an excel
// formula", "a deck outline", "an app password" (E-1494: the formula was sent back twice because no tool had made a spreadsheet).
const AFTER = "(?!\\s+(?:faster|slower|better|bigger|smaller|shorter|longer|load|loads|work|works|look|looks|responsive|secure|keys?|tokens?|store|icons?|logo|names?|ideas?|recommendations?|reviews?|id|formulas?|macros?|functions?|formatting|layout|outline|plans?|copy|text|wording|words|description|bio|blurb|titles?|headlines?|captions?|tagline|slogan|banner|domain|address|url|links?|login|passwords?|accounts?|usernames?|settings?|permissions?|notifications?|calls?|requests?|answers?|questions?|essays?|letters?|courses?|lessons?|tutorials?|tips?|tricks?|shortcuts?|skills?|help|errors?|problems?)\\b)";
// `weak`: a word that names the thing only after a verb of making, and not next to these words ("a cheat sheet", "a site visit", "our Facebook page").
const KINDS: Array<{ kind: DeliverableKind; label: string; noun: string; weak?: string; exts: readonly string[]; named: RegExp; fileByDefault: boolean; finished: string }> = [
  { kind: "spreadsheet", label: "a spreadsheet", noun: "(?:spread ?sheet|google sheets?|excel(?:\\s+(?:file|sheet|workbook|table|list|tracker|thing))?|xlsx|workbook|csv(?:\\s+file)?|price ?list)",
    weak: "(?<!\\b(?:cheat|fact|tip|info|answer|music|balance|rap|bed|fitted|cover|baking|dryer)[ -])sheet(?=\\s+(?:for|with|that|to|where|so)\\b)", exts: ["xlsx", "csv", "xls"], named: /\b(?:excel|xlsx|csv)\b/i, fileByDefault: true,
    finished: "a header row, one value per column in every row, correct totals (computed with the calculator or data tools, not guessed), a real file that opens" },
  { kind: "presentation", label: "a presentation", noun: "(?:presentation|slide ?deck|slide ?show|slides|deck(?!\\s+(?:of\\s+cards|chairs?|stain|boards?|railing|stairs|(?:in|on|behind|at)\\s+(?:the|my|our)\\s+(?:back|front|yard|garden|house|patio))\\b)|power ?point|pptx?|pitch deck)", exts: ["pptx"], named: /\b(?:power ?point|pptx?)\b/i, fileByDefault: true,
    finished: "a title slide, one idea per slide with short bullets, a closing slide, a real .pptx that opens" },
  { kind: "website", label: "a website", noun: "(?:web ?site|landing page|web ?page|homepage|home page|(?:shop|store|booking) page|(?:portfolio|one[- ]page|simple|small|little|basic|personal) site)",
    weak: "(?:site(?!\\s+(?:visit|map|plan|survey|inspection|manager|safety)\\b)|(?<!\\b(?:facebook|fb|instagram|insta|linkedin|tiktok|youtube|notion|wiki|numbers|excel|word|title|cover|test|colou?ring|sales|first|last|next|extra)[ -])page(?=\\s+for\\b))", exts: ["html", "htm"], named: /\bhtml\b/i, fileByDefault: true,
    finished: "all pages and sections the request implies, working navigation and forms, a layout that fits a phone, no console errors, opened in a browser" },
  { kind: "app", label: "an app", noun: "(?:web ?app|app|(?:web|mobile|desktop|phone|software|windows|android|ios|mac|python|java|node|react) application|application(?=\\s+(?:that|which)\\b)|game(?!\\s+(?:plan|night|day|time|list|schedule|room|show|score|strategy|clan|pieces?|to\\s+play|for\\s+(?:the|a|an|our|my)\\s+(?:[\\w-]+\\s+)?(?:party|road ?trip|trip|wedding|shower|reunion|sleepover|picnic))\\b)|(?:computer|software|python|java|node|rust|little|small|tiny|simple|mini) program|(?<!\\b(?:workout|training|exercise|fitness|diet|reading|study|school|tv|loyalty|rewards?|referral|volunteer|mentoring|running|gym|meal|wellness|rehab|recovery|savings) )program(?=\\s+(?:that|which|to|in|for\\s+(?:my|our)\\s+(?!(?:[\\w'’-]+\\s+){0,2}(?:wedding|funeral|memorial|recital|concert|service|church|ceremony|graduation|play|show|event|party)\\b))\\b|\\s*(?:$|[.!?,]))|calculator|dashboard|(?:python|node|bash|shell|js|javascript|typescript|powershell) script|bot|chrome extension|browser extension|api|cli|command[- ]line tool)",
    weak: "(?:widget|(?:script|tool)(?=\\s+(?:to|that|which)\\b))", exts: ["js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "java", "kt", "cs", "rb", "php", "swift", "c", "cpp", "html"], named: /(?!x)x/, fileByDefault: true,
    finished: "it builds, its tests pass after the last change, it was run, and it has short instructions for running it" },
  { kind: "document", label: "a document", noun: "(?:word (?:doc|document|file)|google docs?|docx|pdf(?:\\s+(?:report|document|file))?|document|report|proposal|letter|memo|contract|quote|invoice|one-?pager|brochure|white ?paper|resume|cv|newsletter|handbook|manual|guide|flyer|leaflet|handout|poster|booklet|certificate|worksheet|check ?list|form|template|receipt|menu)",
    weak: "doc(?=\\s+(?:for|with|about|of|that|on|so)\\b)", exts: ["docx", "pdf", "html", "md", "txt", "doc", "odt", "rtf"], named: /\b(?:word|docx?|pdf|google docs?|printable|editable|(?:can|to) print)\b/i, fileByDefault: false,
    finished: "every section the request implies, readable headings and formatting, no placeholder text, a real file that opens" },
];

// E-1051 (E-492): a request that names no artifact but asks for one by what it does: "I want something to track my habits",
// "make me a little tool that converts my receipts". A handful of verbs that only an app does; a lookup ("track my package",
// "something to eat"), a question and a request for advice are not one. Deterministic words only, a miss costs the note, not a wrong answer.
const SOMETHING = "(?:something|a (?:(?:little|small|simple|quick|custom|handy) )?tool|a program|a thing)";
const DOES = "(?:keeps? track of|tracks?|manages?|organi[sz]es?|calculates?|converts?|logs?|counts?|monitors?|automates?|budgets?)";
const SOMETHING_ASKED = new RegExp(`\\b(?:${NEED}|${MAKE})\\b\\s+(?:me\\s+|us\\s+)?${SOMETHING}\\s+(?:to|that|which|for)\\s+(?:(?:help|helps|let|lets) (?:me|us)\\s+)?${DOES}\\b(?!\\s+(?:my |the |a )?(?:package|parcel|shipment|delivery|flight|order|bus|train|stock|price|weather)s?\\b)`, "i");

// The rest of E-492 (2026-12-23), measured on requests worded by somebody else (`evals/requests-heldout.txt`): 25 of 60 were seen before.
// "Something I can open in Excel", "a version we can edit in Word": the program names the kind.
const OPENS_IN: Array<[DeliverableKind, RegExp]> = [
  ["spreadsheet", /^(?:excel|(?:google )?sheets|numbers|libre ?office calc)$/i], ["presentation", /^(?:power ?point|google slides|keynote)$/i], ["document", /^(?:word|google docs?|pages)$/i],
];
const GREET = "(?:(?:hey|hi|yo|ok|okay|so|pls|plz|please|also|and|impex|quick one)[,:!\\s]+)*";
const CAN_OPEN = new RegExp(`(?:^\\W*${GREET}(?:something|a (?:file|table|list|version))|\\b(?:${MAKE}|${NEED})\\b[^.?!\\n]{0,60}?)\\s+(?:that\\s+)?(?:i|we|he|she|they|people|customers)\\s+can\\s+(?:open|use|edit|import|load|put|fill in)\\s+(?:it\\s+|this\\s+)?(?:in|into|with)\\s+(excel|(?:google )?sheets|numbers|libre ?office calc|power ?point|google slides|keynote|word|google docs?|pages)\\b`, "i");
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
const PROGRAM = "(excel|(?:google )?sheets|numbers|libre ?office calc|power ?point|google slides|keynote|word|google docs?|pages)";
const AS_FORMAT = new RegExp(`\\b(?:${MAKE}|${NEED})\\b[^?\\n]*?(?:\\b(?:in|as)\\s+(?:an?\\s+)?${PROGRAM}(?:\\s+(?:format|file|form|doc|version))?|,\\s*(?:maybe\\s+|preferably\\s+)?${PROGRAM}(?:\\s+(?:please|pls|plz|format|file|style|is fine|if possible))?)\\s*[.!]*$`, "i");
const NO_FILE_IN_IT = /\b(?:formulas?|macros?|functions?|shortcuts?|how|explain|fix|name|title|wording|outline)\b/i;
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
const SAYS_OF_IT = /\b(?:is|are|was|were|isn['’]?t|aren['’]?t|won['’]?t|doesn['’]?t|don['’]?t|didn['’]?t|can['’]?t|keeps|crash\w*|broken?|fail\w*|missing|shows? (?:up|only|nothing|zero|0|an?|the)|says?|looks?|needs|has|got|went|arrived|where|which|recommend\w*|suggest\w*|best|remind)\b|\?/i;
// A page on somebody else's service, or on paper, is not a website.
const THEIR_PAGE = /\b(?:notion|facebook|fb|instagram|insta|linkedin|confluence|wiki|tiktok|youtube|patreon|gofundme|etsy|onenote|notebook|scrapbook|diary|magazine|yearbook)\b/i;
// "Generate a payment confirmation pdf in the bank app", "a pay stub pdf from the employer portal": that program makes it, or has it already.
const IN_THEIR_APP = /\b(?:in|inside|from|through|using|with)\s+(?:the|my|our|your)\s+(?!(?:word|excel|power ?point|pages|numbers|keynote|google)\b)(?:[\w'’-]+\s+){0,2}(?:app|portal)\b/i;
// "write a script that opens our podcast" is a text to be spoken, not a program.
const SPOKEN = /\b(?:video|podcast|play|movie|film|scene|call|speech|voicemail|radio|tiktok|reels?|youtube|commercial|sales|skit|sketch|actors?|dialogue|theat(?:er|re))\b/i;

const FORMAT_EXTS: Array<[RegExp, string[]]> = [
  [/\b(?:word|docx)\b/i, ["docx", "doc"]], [/\bpdf\b/i, ["pdf"]], [/\b(?:excel|xlsx)\b/i, ["xlsx", "xls"]], [/\bcsv\b/i, ["csv"]],
  [/\b(?:powerpoint|pptx)\b/i, ["pptx"]],
];

/** What the objective asks to be made. Empty for a question, a lookup, an action on something that exists, or a simple chat. */
export function requestedDeliverables(objective: string): Deliverable[] {
  const text = objective.slice(0, 4000);
  if (QUESTION_LEAD.test(text) && !/\b(?:please|can you|could you)\b/i.test(text.slice(0, 40))) return [];
  const out: Deliverable[] = [];
  for (const k of KINDS) {
    // "make the website faster" changes a thing that exists: only the other verbs take "the".
    const maker = new RegExp(`\\b${NO_VERB}${MAKE}\\b(?:\\s+(?:a|an|some|me|us|my|our|the))?${GAP}\\s+${k.noun}\\b${AFTER}`, "i");
    // "I need the pdf contract summarized": that one exists already.
    const wants = new RegExp(`\\b${NEED}\\b(?!\\s+(?:the|that|this|those|these|your|his|her|their)\\b)(?:\\s+(?:a|an|some))?${GAP}\\s+${k.noun}\\b${AFTER}`, "i").test(text) && !/\?|\b(?:recommend|suggest|which|best|should)\b/i.test(text) && !(k.kind === "website" && ELSEWHERE.test(text)) && !(k.kind === "app" && A_PRESENT.test(text));
    let making = text.replace(NOT_MAKE, " ").replace(/\bmake\s+the\b/gi, " ");
    if (k.kind === "app") making = making.replace(/\bset up\s+(?:the|my|our|this|that)\b/gi, " "); // "set up my bank app": it exists
    const loosely = () => k.weak !== undefined && new RegExp(`\\b${NO_VERB}${k.kind === "app" ? MAKE : BUILD}\\b(?:\\s+(?:a|an|some|me|us|my|our))*${GAP}\\s+${k.weak}${AFTER}`, "i").test(making) && !(k.kind === "app" ? SPOKEN : k.kind === "website" ? THEIR_PAGE : /(?!x)x/).test(text);
    const needed = () => LACKS.some(([kind, re]) => kind === k.kind && re.test(text)) && !(k.kind === "app" && SPOKEN.test(text));
    const verbless = () => VERBLESS.some(([kind, re]) => kind === k.kind && re.test(text)) && !SAYS_OF_IT.test(text);
    const into = () => new RegExp(`${INTO}${k.noun}\\b${AFTER}`, "i").test(text);
    const format = NO_FILE_IN_IT.test(text) ? null : AS_FORMAT.exec(text);
    const opens = CAN_OPEN.exec(text)?.[1] ?? format?.[1] ?? format?.[2];
    const program = opens !== undefined && OPENS_IN.some(([kind, re]) => kind === k.kind && re.test(opens));
    if ((k.kind === "document" || k.kind === "spreadsheet") && IN_THEIR_APP.test(text)) continue;
    if (!maker.test(making) && !wants && !loosely() && !needed() && !verbless() && !into() && !program && !(k.kind === "document" && TO_PRINT.test(text))) continue;
    // A website request also names "page"/"app" words; the more specific kind wins.
    if (k.kind === "app" && out.some((d) => d.kind === "website")) continue;
    const formats = FORMAT_EXTS.filter(([re]) => re.test(text)).flatMap(([, e]) => e);
    const narrowed = k.kind === "document" || k.kind === "spreadsheet" ? formats.filter((e) => k.exts.includes(e) || k.kind === "document" && ["docx", "pdf", "doc"].includes(e)) : [];
    out.push({ kind: k.kind, label: k.label, exts: narrowed.length ? narrowed : k.exts, requiresFile: k.fileByDefault || k.named.test(text), finished: k.finished });
  }
  if (!out.length && SOMETHING_ASKED.test(text.replace(NOT_MAKE, " ")) && !/\b(?:recommend|suggest|which|best|should|idea|ideas)\b/i.test(text)) {
    const k = KINDS.find((x) => x.kind === "app")!;
    out.push({ kind: "app", label: k.label, exts: k.exts, requiresFile: true, finished: k.finished });
  }
  // "a pdf of the spreadsheet": the file kind that is named last is the thing made; keep it simple: both kinds stay requested.
  return out;
}

/** One line for the model when a request is for a finished artifact (a simple request gets nothing). */
export function acceptanceNote(objective: string): string | undefined {
  const wanted = requestedDeliverables(objective).filter((d) => d.requiresFile);
  if (!wanted.length) return undefined;
  return "[IMPEX task tracker] " + wanted.map((d) => `This asks for ${d.label}. Finished means: ${d.finished}.`).join(" ") +
    " Make the real file or code with the tools (a description is not a deliverable); IMPEX checks the record, not your account of it. Do not ask permission for these steps; ask only for a fact you cannot get.";
}

// ---------------------------------------------------------------- what the record shows

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
const extOf = (p: string) => /\.([a-z0-9]+)$/i.exec(norm(p))?.[1] ?? "";
const inputOf = (s: StepRecord): Record<string, unknown> => (s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {});

/** Tools that make or deliver a file. The path is `path` (or `name` for create_artifact). */
const FILE_MAKERS = new Set(["data_table", "workspace_make", "write_document", "create_artifact", "workspace_write", "write_file", "write_code", "workspace_deliver"]);
/** Tools whose own result says the file was opened and checked (validateFile, a read-back of the stored artifact). */
const SELF_CHECKING = new Set(["workspace_make", "write_document", "create_artifact", "workspace_deliver"]);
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

const pathsOf = (s: StepRecord): string[] => {
  const i = inputOf(s);
  // data_table makes a file only through save_as (its `file` is the table it read; a chart's own save_as is a page or image). E-421:
  // a budget made with data_table alone was sent back as "no tool made a spreadsheet", and the call that did so failed.
  if (s.tool === "data_table") return typeof i.save_as === "string" ? [i.save_as] : [];
  const named = [i.path, i.name, i.file].filter((v): v is string => typeof v === "string");
  const wrote = /\b(?:Wrote|Made|Saved)\s+(\S+\.[a-z0-9]{2,5})\b/i.exec(s.output)?.[1]; // write_document may rename .md to .docx
  return wrote ? [...named, wrote] : named;
};

/** The made files that count for a deliverable, as step indexes. */
function madeBy(d: Deliverable, steps: readonly StepRecord[]): number[] {
  const out: number[] = [];
  steps.forEach((s, idx) => {
    if (!s.ok) return;
    if (d.kind === "app") {
      if (CHANGES_CODE.has(s.tool) || s.tool === "write_code") out.push(idx);
      return;
    }
    if (!FILE_MAKERS.has(s.tool)) return;
    if (pathsOf(s).some((p) => d.exts.includes(extOf(p)))) out.push(idx);
  });
  return out;
}

// ---------------------------------------------------------------- inspecting what was written (independent of the model's account)

/** Defects of a page's own source that a quick read finds; each one is cheap to fix. */
export function htmlFindings(html: string): string[] {
  const out: string[] = [];
  if (!/<body[\s>]/i.test(html) || html.replace(/<[^>]*>/g, "").trim().length < 40) out.push("the page is nearly empty");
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

const THIN = { document: 300, spreadsheet: 1, presentation: 3 } as const;

/**
 * A site made with the site builder (ADR-0245): what the record shows about its last build and the test that followed.
 * The test result comes from the tool's own answer ("Result: PASS ..."), never from what the model says about it.
 */
function siteBuilderStatus(d: Deliverable, steps: readonly StepRecord[], build: number): DeliverableStatus {
  const status: DeliverableStatus = { deliverable: d, made: true, checked: [], unchecked: [], problems: [], fixes: [] };
  const buildIn = inputOf(steps[build]!);
  const dirOf = (i: Record<string, unknown>) => (typeof i.dir === "string" && i.dir ? i.dir.replace(/^\/+|\/+$/g, "") : "site");
  // The workspace the build went into: the one it was given, else the one its own answer names (site_build creates one when none is given).
  const wsOf = typeof buildIn.workspace === "string" ? buildIn.workspace : /workspace (w-[a-z0-9]{12})/.exec(steps[build]!.output)?.[1];
  const dir = dirOf(buildIn);
  // A check counts only for the folder and workspace that were built.
  const checks = steps.map((s, idx) => ({ s, idx })).filter((x) => x.idx > build && x.s.tool === "site_check" && dirOf(inputOf(x.s)) === dir && inputOf(x.s).workspace === wsOf);
  // Contact details say who gave them (E-897); made-up ones are named in the answer (E-898). The owner's own facts add no caveat line: a tested site needs none.
  const contact = (buildIn.spec as { contact?: { email?: unknown; phone?: unknown; address?: unknown; hours?: unknown; source?: unknown } } | undefined)?.contact;
  const given = contact ? (["email", "phone", "address", "hours"] as const).filter((f) => Array.isArray(contact[f]) ? contact[f].length > 0 : Boolean(contact[f])) : [];
  if (contact && given.length) {
    if (contact.source === "sample") status.unchecked.push(`the contact details (${given.join(", ")}) are made up as examples, not the business's real ones: they need the real facts before the site is published`);
  }
  if (/"sample"\s*:\s*true/.test(JSON.stringify(buildIn.spec ?? ""))) status.unchecked.push("sample content is still on it (it needs the real facts before it is published)");
  const last = checks.at(-1);
  if (!last) {
    status.problems.push(`${d.label} was built but never tested (site_check opens it in a real browser at four widths and runs its behaviour)`);
    return status;
  }
  const head = /^Result:\s*(PASS|FAIL)/m.exec(last.s.output)?.[1];
  if (/^Stopped:/m.test(last.s.output)) { status.problems.push(`${d.label}'s last test was stopped before it finished, so nothing counts as tested: run site_check again`); return status; }
  const lostNow = /WARNING: this build LOST what the last build had: ([^\n]*)/.exec(steps[build]!.output)?.[1];
  if (lostNow) status.problems.push(`the last build lost what the build before it had (${lostNow.slice(0, 160)}): put it back before calling ${d.label} finished, and do not say it is there`);
  if (!last.s.ok || head === "FAIL") {
    status.problems.push(`${d.label} still fails its own test (blocker or major findings): fix the cause, build and run site_check again`);
    return status;
  }
  const input = inputOf(last.s);
  const partial = (Array.isArray(input.pages) && input.pages.length > 0) || (Array.isArray(input.viewports) && input.viewports.length > 0 && input.viewports.length < 4) || /PARTIAL/.test(last.s.output);
  // Later writes count only when they can touch the built folder (another workspace or another folder does not make this test stale).
  const touchesSite = (s: StepRecord): boolean => {
    const i = inputOf(s);
    if (typeof i.workspace === "string" && wsOf && i.workspace !== wsOf) return false;
    if (s.tool === "site_build") return dirOf(i) === dir;
    const p = [i.path, i.dest, i.to].find((v): v is string => typeof v === "string");
    if (p === undefined) return true;
    const n = norm(p).replace(/^\.\//, "").replace(/^\/+/, "");
    const d = norm(dir);
    return n === d || n.startsWith(`${d}/`) || n === "" || n === ".";
  };
  const editedAfter = steps.slice(last.idx + 1).some((s) => s.ok && /^(?:workspace_write|workspace_edit|workspace_unzip|site_build|site_image)$/.test(s.tool) && touchesSite(s));
  if (input.staticOnly === true || /NOT tested in a browser/.test(last.s.output)) status.unchecked.push("only the site's files were read: no browser ran, so layout, contrast, keyboard use and behaviour are unverified");
  else if (partial) status.unchecked.push("the last site_check covered only some pages or widths, so the rest was not tested");
  else if (editedAfter) status.unchecked.push("files were changed after the last site_check, so what was tested is not what was made");
  else if (head === "PASS") status.checked.push(`${d.label} was opened in a real browser at four widths (dark mode and keyboard too) and the test passed`);
  if (d.kind === "app" && !(Array.isArray(input.flows) && (input.flows as unknown[]).length)) status.unchecked.push("its behaviour was not tested by clicking through it (no flows)");
  if (/Stock pictures:/.test(last.s.output)) status.unchecked.push("it carries stock pictures from Wikimedia Commons, not photographs of the business");
  return status;
}

/** What the task's record shows about each requested deliverable. `canMake`: whether this setup has a tool that makes files. */
export function deliverableStatus(objective: string, steps: readonly StepRecord[], canMake: boolean = true): DeliverableStatus[] {
  return requestedDeliverables(objective).filter((d) => d.requiresFile).map((d): DeliverableStatus => {
    // An "app" that is a script, bot or command-line tool is not a site: the builder's record applies only to a web app.
    const webApp = d.kind === "website" || (d.kind === "app" && (steps.some((s) => s.tool === "site_build" && (inputOf(s).spec as { kind?: unknown } | undefined)?.kind === "app") || /\b(?:web ?apps?|websites?|web ?pages?|browser|pwa)\b/i.test(objective)));
    const build = webApp ? steps.findLastIndex((s) => s.ok && s.tool === "site_build") : -1;
    if (build >= 0) return siteBuilderStatus(d, steps, build);
    const made = madeBy(d, steps);
    const status: DeliverableStatus = { deliverable: d, made: made.length > 0, checked: [], unchecked: [], problems: [], fixes: [] };
    if (!made.length) {
      if (canMake) status.problems.push(`no tool made ${d.label} (a description or the text in the reply is not the file)`);
      else status.unchecked.push(`${d.label} was not made: this setup has no tool that makes files`);
      return status;
    }
    const last = made[made.length - 1]!;
    const files = [...new Set(made.flatMap((idx) => pathsOf(steps[idx]!).filter((p) => d.exts.includes(extOf(p)))))];
    const label = files.length ? files.map((f) => (f.split(/[\\/]/).pop() ?? "").replace(/[^\w.-]/g, "").slice(0, 40)).filter(Boolean).slice(0, 3).join(", ") || d.label : d.label;
    // A placeholder is not a finished deliverable.
    const fill = /\btemplates?\b/i.test(objective) ? undefined : made.map((idx) => placeholderIn(contentOf(steps[idx]!), d.kind === "app")).find(Boolean);
    if (fill) status.problems.push(`${label} still has placeholder text (${fill})`);
    if (d.kind === "app") {
      const gate = codeGate(steps);
      if (gate.ok && steps.slice(made[0]).some((s) => s.ok && /^(?:run_checks|self_check|workspace_run|shell|run_command)$/.test(s.tool))) status.checked.push("checks passed after the last code change");
      else if (!gate.ok) status.problems.push(gate.why ?? "the code was not checked after its last change");
      else status.unchecked.push("no check ran on it");
      if (!steps.slice(last).some((s) => s.ok && s.tool === "workspace_run" && (inputOf(s).kind === "node"))) status.unchecked.push("it was not launched");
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
      const tables = made.map((idx) => tableOf(steps[idx]!)).filter((t): t is NonNullable<typeof t> => Boolean(t));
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
