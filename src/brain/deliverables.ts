// Deliverables (ADR-0206): what a request for a finished thing needs, and what the task's own record shows was made.
// "Make me a spreadsheet / a website / a Word report / an app" is a request for an artifact. The words of the request
// say which kind, the kind says what finished means (acceptance criteria, said to the model once, cheaply) and what the
// runtime can check from the step records without trusting the model: the file exists (a tool made it and the tool's
// own check said it opens), it is not a placeholder, code was checked after its last change, a page was opened.
// Deterministic, no model call. What cannot be checked is said as not checked, never as checked (ADR-0094 transparency).
import type { StepRecord } from "./agent.ts";
import { CHANGES_CODE } from "./code-modes.ts";
import { changesSite, codeGate, workspaceOf } from "./evidence.ts";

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
const MAKE = "(?:build|make|create|generate|write|prepare|draft|produce|design|develop|code|compose|put together|set up|whip up)";
const NOT_MAKE = /\bmake\s+(?:sure|sense|it|them|that|this|time|up|a note|notes|a call|a decision|a payment|an appointment|a reservation|a booking)\b/i;
const NEED = "(?:need|want|get me|give me|i['’]d like|i would like|looking for|prepare me)";
// Up to three plain words between the verb and the thing made. A preposition or a word that names another thing ("a tweet
// about the app", "a task to review the deck", "a summary of the pdf") means the noun is not what is being made.
const OTHER = "about|for|of|to|with|on|in|from|that|which|and|or|by|summary|tweet|post|event|task|reminder|note|email|message|meeting|logo|image|picture|video|token|key|calendar|plan|list|schedule|review";
const GAP = `(?:\\s+(?!(?:${OTHER})\\b)[\\w'’&/-]+){0,3}?`;
// What may not follow the noun: "the website faster", "an api key", "a bot token", "the app store".
const AFTER = "(?!\\s+(?:faster|slower|better|bigger|smaller|load|loads|work|works|look|looks|responsive|secure|key|keys|token|tokens|store|icon|name|idea|ideas|recommendations?|review|reviews|id)\\b)";
const KINDS: Array<{ kind: DeliverableKind; label: string; noun: string; exts: readonly string[]; named: RegExp; fileByDefault: boolean; finished: string }> = [
  { kind: "spreadsheet", label: "a spreadsheet", noun: "(?:spreadsheet|excel(?:\\s+(?:file|sheet|workbook))?|xlsx|workbook|csv(?:\\s+file)?|price ?list)", exts: ["xlsx", "csv", "xls"], named: /\b(?:excel|xlsx|csv)\b/i, fileByDefault: true,
    finished: "a header row, one value per column in every row, correct totals (computed with the calculator or data tools, not guessed), a real file that opens" },
  { kind: "presentation", label: "a presentation", noun: "(?:presentation|slide ?deck|slides|deck|powerpoint|pptx|pitch deck)", exts: ["pptx"], named: /\b(?:powerpoint|pptx)\b/i, fileByDefault: true,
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

/** What the objective asks to be made. Empty for a question, a lookup, an action on something that exists, or a simple chat. */
export function requestedDeliverables(objective: string): Deliverable[] {
  const text = objective.slice(0, 4000);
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
  // A picture for another site says nothing about this one (E-2136).
  const pictures = steps.filter((s) => s.tool === "site_image" && [undefined, wsOf].includes(workspaceOf(s)) && dirOf(inputOf(s)) === dir);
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
  const last = made.findLast((idx) => { const p = pathsOf(steps[idx]!); return !p.length || !p.every((x) => BESIDE_APP.test(x)); }) ?? -1;
  const page = made.map((idx) => steps[idx]!).findLast((s) => pathsOf(s).some((p) => /\.html?$/i.test(p)) && workspaceOf(s));
  const file = page && pathsOf(page).find((p) => /\.html?$/i.test(p))!, dir = file?.replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "").split("/").slice(0, -1).join("/") || ".";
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

/** What the task's record shows about each requested deliverable. `canMake`: whether this setup has a tool that makes files; `canOpen`: one that tries a page in a browser. */
export function deliverableStatus(objective: string, steps: readonly StepRecord[], canMake: boolean = true, canOpen: boolean = false): DeliverableStatus[] {
  return requestedDeliverables(objective).filter((d) => d.requiresFile).map((d): DeliverableStatus => {
    // An "app" that is a script, bot or command-line tool is not a site: the builder's record applies only to a web app.
    const webApp = d.kind === "website" || (d.kind === "app" && (steps.some((s) => s.tool === "site_build" && (/^Built the app of "/.test(s.output) || (inputOf(s).spec as { kind?: unknown } | undefined)?.kind === "app")) || /\b(?:web ?apps?|websites?|web ?pages?|browser|pwa)\b/i.test(objective)));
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
