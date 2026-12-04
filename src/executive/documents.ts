// Markdown Executive Reports and Directives (docs/exec/templates/): the hand-carried path used when no programmatic
// GPT channel is available, plus counts of open ISSUES.md rows for reports. Structure checks only; no network.
import fs from "node:fs";
import path from "node:path";
import { OWNER_ONLY } from "./protocol.ts";

export const REPORT_SECTIONS = [
  "Current objective", "Current system condition", "Work completed", "Files modified", "Technical findings",
  "Verified test results", "Failed tests", "Unresolved problems", "Security concerns", "Resource consumption",
  "Actual costs", "Available opportunities", "Recommended next actions", "Decisions required from ChatGPT",
] as const;

export const DIRECTIVE_SECTIONS = [
  "Decision", "Primary objective", "Priority", "Required actions", "Implementation constraints", "Risks to monitor",
  "Acceptance criteria", "Testing requirements", "Completion conditions", "Next reporting requirements",
] as const;

/** `## Heading` sections of a Markdown document, heading -> trimmed body. */
export function sections(markdown: string): Map<string, string> {
  const out = new Map<string, string>();
  let heading: string | undefined;
  let body: string[] = [];
  const flush = () => { if (heading !== undefined) out.set(heading, body.join("\n").trim()); };
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^##\s+(.+?)\s*:?\s*$/.exec(line);
    if (m && !line.startsWith("###")) {
      flush();
      heading = m[1];
      body = [];
    } else body.push(line);
  }
  flush();
  return out;
}

function field(markdown: string, name: string): string | undefined {
  return new RegExp(`^${name}:\\s*(.+)$`, "mi").exec(markdown)?.[1]?.trim();
}

function missing(markdown: string, wanted: readonly string[]): string[] {
  const found = sections(markdown);
  const problems: string[] = [];
  for (const name of wanted) {
    const body = found.get(name);
    if (body === undefined) problems.push(`missing section "${name}"`);
    else if (!body) problems.push(`section "${name}" is empty (write "none" if there is nothing)`);
  }
  return problems;
}

/** An Executive Report must have every section, an id, a date and the commit it describes. */
export function reportProblems(markdown: string): string[] {
  const problems = missing(markdown, REPORT_SECTIONS);
  if (!/^# IMPEX Executive Report\b/m.test(markdown)) problems.push('first heading must be "# IMPEX Executive Report"');
  if (!/^R-\d{4}$/.test(field(markdown, "Report") ?? "")) problems.push('needs "Report: R-nnnn"');
  if (!/^\d{4}-\d{2}-\d{2}/.test(field(markdown, "Date") ?? "")) problems.push('needs "Date: YYYY-MM-DD..."');
  if (!/^[0-9a-f]{7,40}\b/.test(field(markdown, "Commit") ?? "")) problems.push('needs "Commit: <sha>" (what the report describes)');
  // A test result is evidence only with the command that produced it.
  const tests = sections(markdown).get("Verified test results") ?? "";
  if (tests && !/^none\b/i.test(tests) && !/`[^`]+`/.test(tests)) problems.push('"Verified test results" must name the command run (in backticks) or say "none"');
  return problems;
}

// Kinds of action only Michael can authorize (OWNER_RULES.md). A directive asking for one is not refused here;
// it is flagged so the step waits for the owner's own word while the rest of the directive goes ahead.

export interface DirectiveCheck {
  problems: string[];
  /** Owner-only kinds of action the directive asks for: those steps wait for Michael. */
  needsOwner: string[];
  id?: string;
  status?: string;
}

/** A directive must have every section and come from the Executive Director or the owner. */
export function checkDirective(markdown: string): DirectiveCheck {
  const problems = missing(markdown, DIRECTIVE_SECTIONS);
  if (!/^# IMPEX Executive Directive\b/m.test(markdown)) problems.push('first heading must be "# IMPEX Executive Directive"');
  const id = field(markdown, "Directive");
  if (!/^D-\d{4}$/.test(id ?? "")) problems.push('needs "Directive: D-nnnn"');
  const issuer = (field(markdown, "Issued by") ?? "").toLowerCase();
  if (!/^(gpt|chatgpt|owner)\b/.test(issuer)) problems.push('"Issued by" must be gpt (ChatGPT) or owner (agents do not direct themselves)');
  if (!/^\d{4}-\d{2}-\d{2}/.test(field(markdown, "Date") ?? "")) problems.push('needs "Date: YYYY-MM-DD"');
  const status = field(markdown, "Status")?.toLowerCase();
  if (!["new", "accepted", "challenged", "done", "rejected"].includes(status ?? "")) problems.push('"Status" must be new, accepted, challenged, done or rejected');
  const actions = `${sections(markdown).get("Required actions") ?? ""}\n${sections(markdown).get("Decision") ?? ""}`;
  // Only the owner's own directive may authorize owner-only steps; from ChatGPT they are flagged.
  const needsOwner = issuer.startsWith("owner") ? [] : OWNER_ONLY.filter(([, re]) => re.test(actions)).map(([name]) => name);
  return { problems, needsOwner, ...(id ? { id } : {}), ...(status ? { status } : {}) };
}

export interface InboxEntry extends DirectiveCheck {
  file: string;
}

/** Every directive file in a folder, with its check; `new` ones are the inbox. */
export function readDirectives(dir: string): InboxEntry[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /^D-\d{4}.*\.md$/.test(f))
    .sort()
    .map((f) => ({ file: f, ...checkDirective(fs.readFileSync(path.join(dir, f), "utf8")) }));
}

export interface IssueCounts {
  open: number;
  bySeverity: Record<string, number>;
}

/** Counts of ISSUES.md rows that are not closed (status not verified, rejected or accepted). */
export function openIssues(markdown: string): IssueCounts {
  const bySeverity: Record<string, number> = {};
  let open = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const cells = line.split("|").map((c) => c.trim());
    if (!/^E-[\w]+$/.test(cells[1] ?? "")) continue;
    const sev = cells[2] ?? "?";
    // Columns: ID | Sev | Finding | Evidence | Reported by | Responsible | Status | Acceptance criteria.
    const statusCell = (cells[cells.length - 3] ?? "").toLowerCase();
    if (/^\**(verified|rejected|accepted|closed)\b/.test(statusCell)) continue;
    open++;
    bySeverity[sev] = (bySeverity[sev] ?? 0) + 1;
  }
  return { open, bySeverity };
}

export interface IssueRow { id: string; severity: string; finding: string; responsible: string; status: string; acceptance: string }

/** Open rows of ISSUES.md (same open/closed rule as `openIssues`), with the fields self-direction needs. */
export function openIssueRows(markdown: string): IssueRow[] {
  const rows: IssueRow[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const cells = line.split("|").map((c) => c.trim());
    if (!/^E-[\w]+$/.test(cells[1] ?? "")) continue;
    const status = cells[cells.length - 3] ?? "";
    if (/^\**(verified|rejected|accepted|closed)\b/i.test(status)) continue;
    rows.push({ id: cells[1]!, severity: cells[2] ?? "?", finding: cells[3] ?? "", responsible: cells[cells.length - 4] ?? "", status, acceptance: cells[cells.length - 2] ?? "" });
  }
  return rows;
}
