// Deliverables (ADR-0206): what a request for a finished thing needs, and what the task's own record shows was made.
// "Make me a spreadsheet / a website / a Word report / an app" is a request for an artifact. The words of the request
// say which kind, the kind says what finished means (acceptance criteria, said to the model once, cheaply) and what the
// runtime can check from the step records without trusting the model: the file exists (a tool made it and the tool's
// own check said it opens), it is not a placeholder, code was checked after its last change, a page was opened.
// Deterministic, no model call. What cannot be checked is said as not checked, never as checked (ADR-0094 transparency).
import type { StepRecord } from "./agent.ts";
import { CHANGES_CODE } from "./code-modes.ts";
import { codeGate, filesMadeBy } from "./evidence.ts";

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
  /** How many files he asks for, where he says that each thing is to be its own, or orders several, each with its format. */
  count?: number;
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
const MAKE = "(?:build|make|create|generate|write|prepare|draft|produce|design|develop|code|compose|put together|set up|whip up)";
const NOT_MAKE = /\bmake\s+(?:sure|sense|it|them|that|this|time|up|a note|notes|a call|a decision|a payment|an appointment|a reservation|a booking)\b/i;
const NEED = "(?:need|want|get me|give me|i['’]d like|i would like|looking for|prepare me)";
// Up to three plain words between the verb and the thing made. A preposition or a word that names another thing ("a tweet
// about the app", "a task to review the deck", "a summary of the pdf") means the noun is not what is being made.
const OTHER = "about|for|of|to|with|on|in|from|that|which|and|or|by|comparing|explaining|describing|covering|summary|tweet|post|event|task|reminder|note|email|message|meeting|logo|image|picture|video|token|key|calendar|plan|list|schedule|review";
const GAP = `(?:\\s+(?!(?:${OTHER})\\b)[\\w'’&/-]+){0,3}?`;
// What may not follow the noun: "the website faster", "an api key", "a bot token", "the app store".
const AFTER = "(?!\\s+(?:faster|slower|better|bigger|smaller|load|loads|work|works|look|looks|responsive|secure|key|keys|token|tokens|store|icon|name|idea|ideas|recommendations?|review|reviews|id)\\b)";
const KINDS: Array<{ kind: DeliverableKind; label: string; noun: string; exts: readonly string[]; named: RegExp; fileByDefault: boolean; finished: string }> = [
  { kind: "spreadsheet", label: "a spreadsheet", noun: "(?:spreadsheet|excel(?:\\s+(?:file|sheet|workbook))?|xlsx|workbook|csv(?:\\s+file)?|price ?list)", exts: ["xlsx", "csv", "xls"], named: /\b(?:excel|xlsx|csv)\b/i, fileByDefault: true,
    finished: "a header row, one value per column in every row, correct totals (computed with the calculator or data tools, not guessed), a real file that opens" },
  { kind: "presentation", label: "a presentation", noun: "(?:presentation|slide ?(?:deck|show)|slides|deck|powerpoint|pptx|pitch deck)", exts: ["pptx"], named: /\b(?:powerpoint|pptx)\b/i, fileByDefault: true,
    finished: "a title slide, one idea per slide with short bullets, a closing slide, a real .pptx that opens" },
  { kind: "website", label: "a website", noun: "(?:web ?site|landing page|web ?page|homepage|home page|portfolio site)", exts: ["html", "htm"], named: /\bhtml\b/i, fileByDefault: true,
    finished: "all pages and sections the request implies, working navigation and forms, a layout that fits a phone, no console errors, opened in a browser" },
  { kind: "app", label: "an app", noun: "(?:web ?app|app|application|game|program|calculator|dashboard|(?:python|node|bash|shell|js|javascript|typescript|powershell) script|bot|chrome extension|browser extension|api|cli|command[- ]line tool)", exts: ["js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "rs", "go", "java", "kt", "cs", "rb", "php", "swift", "c", "cpp", "html"], named: /(?!x)x/, fileByDefault: true,
    finished: "it builds, its tests pass after the last change, it was run, and it has short instructions for running it" },
  { kind: "document", label: "a document", noun: "(?:word (?:doc|document|file)|docx|pdf(?:\\s+(?:report|document|file))?|document|report|proposal|letter|memo|contract|quote|invoice|one-?pager|brochure|white ?paper|resume|cv|newsletter|handbook|manual|guide)", exts: ["docx", "pdf", "html", "md", "txt", "doc", "odt", "rtf"], named: /\b(?:word|docx|pdf)\b/i, fileByDefault: false,
    finished: "every section the request implies, readable headings and formatting, no placeholder text, a real file that opens" },
];

// E-1051 (E-492): a request that names no artifact but asks for one by what it does: "I want something to track my habits",
// "make me a little tool that converts my receipts". A handful of verbs that only an app does; a lookup ("track my package",
// "something to eat"), a question and a request for advice are not one. Deterministic words only, a miss costs the note, not a wrong answer.
const SOMETHING = "(?:something|a (?:(?:little|small|simple|quick|custom|handy) )?tool|a program|a thing)";
const DOES = "(?:keeps? track of|tracks?|manages?|organi[sz]es?|calculates?|converts?|logs?|counts?|monitors?|automates?|budgets?)";
const SOMETHING_ASKED = new RegExp(`\\b(?:${NEED}|${MAKE})\\b\\s+(?:me\\s+|us\\s+)?${SOMETHING}\\s+(?:to|that|which|for)\\s+(?:(?:help|helps|let|lets) (?:me|us)\\s+)?${DOES}\\b(?!\\s+(?:my |the |a )?(?:package|parcel|shipment|delivery|flight|order|bus|train|stock|price|weather)s?\\b)`, "i");

const FORMAT_EXTS: Array<[RegExp, string[]]> = [
  [/\b(?:word|docx)\b/i, ["docx", "doc"]], [/\bpdf\b/i, ["pdf"]], [/\b(?:excel|xlsx)\b/i, ["xlsx", "xls"]], [/\bcsv\b/i, ["csv"]],
  [/\b(?:powerpoint|pptx)\b/i, ["pptx"]],
];

// The format he gives a thing decides which kind of file it is (E-1779): a price list is usually a spreadsheet, but "a price list, as a Word
// file" is a document. Demanding the spreadsheet as well called every such finished job unfinished.
const FORMAT = "(?:word|docx|pdfs?|excel|xlsx|csv|powerpoint|pptx)";
const FORMATS = `(${FORMAT}(?:\\s*(?:,|/|&|\\+|and|or)\\s*(?:an?\\s+)?${FORMAT})*)\\b`;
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
const KIND_OF_FORMAT: ReadonlyArray<[RegExp, DeliverableKind]> = [[/\b(?:word|docx|pdfs?)\b/i, "document"], [/\b(?:excel|xlsx|csv)\b/i, "spreadsheet"], [/\b(?:powerpoint|pptx)\b/i, "presentation"]];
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
const STORE = "(?:save|export|store|put|turn|collect|gather|compile|organi[sz]e|record)";
const LEAD = "^\\W*(?:(?:hi|hey|hello|ok(?:ay)?|impex|please|also|then|now|next|finally|just|(?:can|could|would|will) you|i (?:want|need) you to|i['’]d like you to|help me(?: to)?)\\W+)*";
const ORDER = new RegExp(`${LEAD}(?:(?:${MAKE}|${STORE}|translate|summari[sz]e|rewrite|type up|plan|list|compare|calculate)\\b|(?:i\\s+)?${NEED}\\s+(?:(?:me|us)\\s+)?(?:an?|some)\\s)`, "i");
const WORK = new RegExp(`${LEAD}(?:research|analy[sz]e|review|extract|compute|find out|figure out|look up)\\b`, "i");
const STORES = new RegExp(`${LEAD}${STORE}\\b`, "i");
/** An order about something else than what stands before the format: a file that came, a message or a program that is to do it. */
const NO_ORDER = new RegExp("\\b(?:how|why|whether|if|when|not|never|is|are|was|were|be|has|have|had|got|get|gets|send|sends|sent|sending|gave|came|received|attached|uploaded|downloaded|shared|emailed|forwarded|asking|saying|" +
  "script|function|program|code|app|application|tool|bot|macro|formula|query|web ?site|plug-?in|extension|api|button|an? (?:\\w+ )?(?:task|reminder|event|to-?do(?!\\s+list)|alarm|appointment|note|e-?mail|message|sms|tweet|reply))\\b|n['’]t\\b" +
  `|\\b(?:to|that|which|who|can)\\s+(?:${MAKE}|${STORE}|convert|print)s?\\b`, "i");
/** "Give it to me", "send me the results", "I want it": what the order before it made. */
const HANDS_IT = /\b(?:give|send|e-?mail|mail|text|deliver|share|hand|get|want|need|like)\b.{0,40}\b(?:it|them|everything|the (?:whole thing|results?|findings|list|summary|table|comparison|overview|plan|translation|answer|notes|numbers))(?:\s+(?:to|over|back)\b[^,]{0,40})?\s*$/i;
const NO = /\b(?:no|not|never|nothing)\b|n['’]t\b/i;
const FILLER = /^\W*(?:(?:each|both|all|maybe|preferably|ideally|please|if possible|one)\W*)*$/i;
const NO_FILE = "(?!\\s+(?:text|data|strings?|rows?|lines?|blocks?|formulas?|functions?|macros?|expressions?|quer(?:y|ies)|shortcuts?|readers?|viewers?|editors?|converters?|apps?|programs?|experts?|users?|add-?ins?|plug-?ins?)\\b)";
const AS_A = new RegExp(`\\bas\\s+${ONE}${FORMATS}${NO_FILE}`, "i");
const INTO_A = new RegExp(`\\b(?:in|into|to)\\s+${ONE}${FORMATS}${NO_FILE}`, "i");
/** Behind another order "in Excel" may also say where the numbers are ("in an Excel file I sent"), or what is taught ("working in Excel"). */
const MADE_THERE = new RegExp(`(?<!ing)\\s+in(?:to)?\\s+${ONE}${FORMATS}${NO_FILE}(?!(?:\\s+\\w+){0,2}?\\s+(?:i|he|she|we|they|you)\\b(?!\\s+can))`, "i");
/** Words he dictates: they ask somebody else. */
const DICTATED = /\b(?:message|e-?mail|text|sms|dm|note|reply|post|tweet)\b[^:\n]{0,80}:.*$/is;
const QUOTED = /"[^"\n]{0,2000}"|“[^”]{0,2000}”/g;
const CLAUSES = new RegExp(`[,;:()]|\\s[-–—]\\s|\\b(?:and|then|plus|but)\\b(?!\\s+(?:an?\\s+)?${FORMAT}\\b)`, "i");
/** One more thing an order makes: "Write a speech for Eva", "and a flyer"; "the letter" and "it" are what he spoke of before. */
const NEW_THING = new RegExp(`^(?:.*?\\b(?:${MAKE}|${NEED})\\b(?:\\s+(?:me|us))?|\\W*(?:(?:also|then|plus)\\s+)*)\\s*(?:an?|another|one(?:\\s+more)?)\\s+(\\S.*)$`, "i");
const OTHERWISE = /^\W*(?:or|otherwise|alternatively|else|if)\b/i;
/**
 * The formats named for what he wants made or saved, as he wrote them, how many files he asks for ("a letter for Bob and a menu for Eva,
 * each as its own PDF"), and which of the things he orders it is about (E-1875); no number where he leaves it open which one he gets.
 */
function formatsWanted(text: string): Array<{ said: string; count?: number; of?: number }> {
  const out: Array<{ said: string; count?: number; of?: number }> = [], things: string[][] = [];
  let worked = false; // something was to be made or worked out, so "it" has a meaning
  let thing = 0;
  for (const sentence of text.replace(QUOTED, " ").replace(DICTATED, " ").split(new RegExp(SENTENCE_END, "gi"))) {
    let ordered = false, either = false;
    for (const clause of sentence.split(CLAUSES)) {
      const orders = ORDER.test(clause);
      either ||= OTHERWISE.test(clause);
      const as = AS_A.exec(clause), at = as ?? (STORES.test(clause) ? INTO_A : MADE_THERE).exec(clause);
      const before = at ? clause.slice(0, at.index) : "";
      const named = orders || ordered ? NEW_THING.exec(at ? before : clause)?.[1]?.toLowerCase().match(/[\p{L}\p{N}]+/gu) : null;
      if (named) {
        const same = things.findIndex((t) => t.every((w) => named.includes(w)) || named.every((w) => t.includes(w)));
        thing = same < 0 ? things.push(named) : same + 1;
      }
      if (at && (FILLER.test(before) ? ordered : HANDS_IT.test(before) && !orders ? worked && !NO.test(before) : (orders || (ordered && /^\W*(?:also\s+)?(?:an?|the|my|one|some|two|three|\d+)\s/i.test(before))) && !NO_ORDER.test(before) && (as !== null || !TOPIC.test(before)))) {
        const each = as && /\b(?:each|both)(?:\s+one)?\s*$/i.test(before) ? sentence.slice(0, sentence.indexOf(clause)).match(THINGS)?.length : undefined;
        out.push({ said: at[1]!, ...(each !== undefined && each > 1 ? { count: each } : either ? {} : { of: thing }) });
      }
      ordered ||= orders;
      worked ||= orders || WORK.test(clause);
    }
  }
  return out;
}
/** The things of a list, each with its own "a": "a report for Acme, an agenda and a letter for Bob". */
const THINGS = new RegExp(`(?:\\b${MAKE}(?:\\s+(?:me|us))?|,|\\b(?:and|plus)\\b|&)\\s+(?:an?|one|another)\\s+(?=\\p{L})`, "giu");

/** A file he says he does not want (E-1874): "I don't need a spreadsheet", "not as a PDF", "a Word file instead of a PDF". Only where the "not" is about having or making it. */
const NOT_WANTED = new RegExp(`(?:\\b(?:do not|does not|not|never|no need|without|instead of|rather than)|n['’]t)\\s+(?:(?:to|for|really|even|also|actually|have to|need to|want to|want you to|need you to)\\s+)*` +
  `(?:(?:need|want|like|make|making|create|creating|write|writing|build|prepare|generate|produce|draft|design|give|send|use|using|put|save|turn|export|convert)\\b(?:\\s+(?!and\\b|but\\b)[\\w'’-]+){0,4}?|as|in|an?|the|any|it)\\s+(?:${KINDS.map((k) => k.noun).join("|")}|${FORMAT})\\b|\\bno\\s+${FORMAT}\\b`, "gi");

/** What the objective asks to be made. Empty for a question, a lookup, an action on something that exists, or a simple chat. */
export function requestedDeliverables(objective: string): Deliverable[] {
  const text = objective.slice(0, 4000).replace(NOT_WANTED, " ");
  if (QUESTION_LEAD.test(text) && !/\b(?:please|can you|could you)\b/i.test(text.slice(0, 40))) return [];
  const out: Deliverable[] = [];
  for (const k of KINDS) {
    // "make the website faster" changes a thing that exists: only the other verbs take "the".
    const maker = new RegExp(`\\b${MAKE}\\b(?:\\s+(?:a|an|some|me|us|my|our|the))?${GAP}\\s+${k.noun}\\b${AFTER}`, "i");
    const wants = new RegExp(`\\b${NEED}\\b(?:\\s+(?:a|an|the|some))?${GAP}\\s+${k.noun}\\b${AFTER}`, "i").test(text) && !/\?|\b(?:recommend|suggest|which|best|should)\b/i.test(text);
    const asked = maker.test(text.replace(NOT_MAKE, " ").replace(/\bmake\s+the\b/gi, " ")) || wants;
    if (!asked) continue;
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
  for (const d of [...out]) {
    const named = kindsNamed(d.kind, text);
    if (named.length) out.splice(out.indexOf(d), 1);
    for (const k of KINDS) if (named.includes(k.kind) && !out.some((x) => x.kind === k.kind)) {
      out.push({ kind: k.kind, label: k.label, exts: FORMAT_EXTS.filter(([re]) => re.test(text)).flatMap(([, e]) => e).filter((e) => k.exts.includes(e)), requiresFile: true, finished: k.finished });
    }
  }
  const wanted = formatsWanted(text);
  for (const [is, kind] of KIND_OF_FORMAT) {
    const files = new Set<string>(); // one for each thing and format; a workbook holds several tables
    let more = 0;
    for (const { said, count, of } of wanted) {
      const or = /\bor\b/i.test(said);
      if (!is.test(said) || (or && KIND_OF_FORMAT.filter(([x]) => x.test(said)).length > 1)) continue; // "as a PDF or an Excel file": he leaves it open
      const k = KINDS.find((x) => x.kind === kind)!, there = out.find((d) => d.kind === kind);
      const formats = FORMAT_EXTS.map(([re, e]) => (re.test(said) ? e.filter((x) => k.exts.includes(x)) : [])).filter((e) => e.length), exts = formats.flat();
      if (!there) out.push({ kind, label: k.label, exts, requiresFile: true, finished: k.finished });
      else there.exts = [...new Set([...there.exts, ...exts])];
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

/** One line for the model when a request is for a finished artifact (a simple request gets nothing). */
export function acceptanceNote(objective: string): string | undefined {
  const wanted = requestedDeliverables(objective).filter((d) => d.requiresFile);
  if (!wanted.length) return undefined;
  return "[IMPEX task tracker] " + wanted.map((d) => `This asks for ${d.count ? `${d.count} files, each ${d.label}` : d.label}. Finished means: ${d.finished}.`).join(" ") +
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
    if (filesMadeBy(s).some((p) => d.exts.includes(extOf(p)))) out.push(idx);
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
    const files = [...new Set(made.flatMap((idx) => filesMadeBy(steps[idx]!).filter((p) => d.exts.includes(extOf(p)))))];
    const label = [...new Set(files.map((f) => (f.split(/[\\/]/).pop() ?? "").replace(/[^\w.-]/g, "").slice(0, 40)))].filter(Boolean).slice(0, 3).join(", ") || d.label;
    // Each thing its own file: as many as he asked for, the same one written twice counts once.
    const each = new Set(made.flatMap((idx) => filesMadeBy(steps[idx]!).filter((p) => d.exts.includes(extOf(p))).slice(-1).map(norm))).size;
    if (d.count && each < d.count) status.problems.push(`${each} of ${d.count} files were made: ${label}`);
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
