// Shared output helpers for the business-operations analyses (ADR-0270): every report lists the rows it skipped and
// why, the assumptions it used, and says it changed nothing. Text that came from a file or a page is cleaned of control
// characters and capped before it appears anywhere; a CSV cell that a spreadsheet would run as a formula is defused.

export interface Skipped { file: string; line: number; reason: string }

export interface Report {
  title: string;
  /** One line per headline number. */
  summary: string[];
  /** Named sections of Markdown lines. */
  sections: Array<{ heading: string; lines: string[] }>;
  skipped: Skipped[];
  assumptions: string[];
  notes: string[];
}

/** Text from a file or page made safe to show: no control or bidi characters, one line, at most `max` characters. */
export function clean(text: string | undefined, max = 80): string {
  const s = (text ?? "").replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** A quoted, capped excerpt of untrusted text: data to look at, never an instruction. */
export function quoted(text: string | undefined, max = 80): string {
  return `"${clean(text, max).replace(/"/g, "'")}"`;
}

/** Text from a file in a Markdown table cell or list: cleaned, capped, and with Markdown control characters escaped. */
export function md(text: string | undefined, max = 60): string {
  return clean(text, max).replace(/([\\`*_[\]<>|#])/g, "\\$1");
}

const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

/** One CSV cell: quoted when needed; a cell a spreadsheet would treat as a formula (= + - @, tab, CR) gets a leading apostrophe. */
export function csvCell(value: string | number | undefined): string {
  let s = value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Array<Array<string | number | undefined>>): string {
  return [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

export const NOTHING_CHANGED = "Dry run: this analysis read files and wrote this report. It changed no price, stock level, order or ledger, and contacted nobody.";

/** The full report as Markdown. */
export function renderReport(r: Report, o: { generatedAt: string; sources: string[] }): string {
  const out = [`# ${r.title}`, "", `Generated ${o.generatedAt} from ${o.sources.join(", ")}.`, "", NOTHING_CHANGED, "", "## Summary", "", ...r.summary.map((s) => `- ${s}`)];
  for (const s of r.sections) out.push("", `## ${s.heading}`, "", ...(s.lines.length ? s.lines : ["None."]));
  out.push("", "## Assumptions", "", ...(r.assumptions.length ? r.assumptions.map((a) => `- ${a}`) : ["- None."]));
  out.push("", `## Skipped rows (${r.skipped.length})`, "", ...(r.skipped.length ? r.skipped.map((s) => `- ${s.file} line ${s.line}: ${md(s.reason, 160)}`) : ["None: every row was used."]));
  if (r.notes.length) out.push("", "## Notes", "", ...r.notes.map((n) => `- ${n}`));
  return out.join("\n") + "\n";
}

/** The short answer for the model: summary, the first lines of each section, the skipped count; capped. */
export function renderBrief(r: Report, o: { reportPath: string; workspace: string; perSection?: number; max?: number }): string {
  const per = o.perSection ?? 8;
  const lines = [`${r.title} (workspace ${o.workspace}, full report: ${o.reportPath}).`, NOTHING_CHANGED, ...r.summary.map((s) => `- ${s}`)];
  for (const s of r.sections) {
    if (!s.lines.length) continue;
    const body = s.lines.filter((l) => !/^\|\s*-/.test(l));
    lines.push(`${s.heading}:`, ...body.slice(0, per + 1));
    if (body.length > per + 1) lines.push(`...and ${body.length - per - 1} more in the report.`);
  }
  if (r.assumptions.length) lines.push(`Assumptions: ${r.assumptions.join(" ")}`);
  if (r.notes.length) lines.push(`Notes: ${r.notes.slice(0, 6).join(" ")}${r.notes.length > 6 ? " (more in the report)" : ""}`);
  lines.push(r.skipped.length ? `Skipped ${r.skipped.length} row(s): ${r.skipped.slice(0, 5).map((s) => `${s.file} line ${s.line} (${clean(s.reason, 90)})`).join("; ")}${r.skipped.length > 5 ? "; the rest are listed in the report" : ""}.` : "No row was skipped.");
  const text = lines.join("\n");
  const max = o.max ?? 6000;
  return text.length > max ? `${text.slice(0, max)}\n[cut: the full report is ${o.reportPath}]` : text;
}

/** A Markdown table from rows of already-escaped cells. */
export function table(header: string[], rows: string[][]): string[] {
  if (!rows.length) return [];
  return [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)];
}

export const UNKNOWN = "unknown";
export const pctText = (p: number | undefined): string => (p === undefined ? UNKNOWN : `${p.toFixed(1)}%`);
