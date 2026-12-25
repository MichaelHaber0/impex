// One shape for everything the quality engine finds (ADR-0246), and the honest arithmetic on top of it: a gate that
// passes only when nothing blocks or seriously hurts, and scores that are counts of findings, never a claim of taste.
export type Severity = "blocker" | "major" | "minor" | "info";
export type Category = "layout" | "visual" | "a11y" | "content" | "seo" | "performance" | "functional" | "security" | "completeness" | "tooling";
export const CATEGORIES: Category[] = ["layout", "visual", "a11y", "content", "seo", "performance", "functional", "security", "completeness"];

export interface Finding {
  id: string;
  severity: Severity;
  category: Category;
  message: string;
  /** The page (file) it was found on, when it belongs to one. */
  page?: string | undefined;
  /** The viewport label ("mobile 375"), for a layout or visual finding. */
  viewport?: string | undefined;
  /** Where: a selector, an element and line, or a file. */
  where?: string | undefined;
  /** What to change. */
  fix: string;
}

export class Findings {
  readonly list: Finding[] = [];
  private seen = new Set<string>();
  add(f: Finding): void {
    const key = [f.id, f.page, f.viewport, f.where, f.message.slice(0, 80)].join("|");
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(f);
  }
}

const WEIGHT: Record<Severity, number> = { blocker: 30, major: 10, minor: 3, info: 0 };

export function count(list: Finding[]): Record<Severity, number> {
  const c: Record<Severity, number> = { blocker: 0, major: 0, minor: 0, info: 0 };
  for (const f of list) c[f.severity]++;
  return c;
}

/** 100 minus the weight of what was found in the category (blocker 30, major 10, minor 3), never below 0. A count, not a taste score. */
export function categoryScores(list: Finding[]): Record<Category, number> {
  const out = {} as Record<Category, number>;
  for (const c of CATEGORIES) out[c] = Math.max(0, 100 - list.filter((f) => f.category === c).reduce((n, f) => n + WEIGHT[f.severity], 0));
  return out;
}

export const passes = (list: Finding[]): boolean => !list.some((f) => f.severity === "blocker" || f.severity === "major");

const ORDER: Severity[] = ["blocker", "major", "minor", "info"];
export const sortFindings = (list: Finding[]): Finding[] =>
  [...list].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || (a.page ?? "").localeCompare(b.page ?? "") || a.id.localeCompare(b.id));

/** One line per finding, for the model: what, where, and the fix. */
export function lineOf(f: Finding): string {
  return `[${f.severity}] ${f.id}${f.page ? ` ${f.page}` : ""}${f.viewport ? ` @${f.viewport}` : ""}: ${f.message.replace(/\.$/, "")}${f.where && !f.message.includes(f.where) ? ` (${f.where})` : ""}. Fix: ${f.fix}`;
}

/** The same finding at several widths, once, with all of them named: four equal lines told the model nothing more. */
export function perFinding(list: readonly Finding[]): Finding[] {
  const out = new Map<string, Finding>();
  for (const f of list) {
    const key = JSON.stringify([f.severity, f.id, f.page, f.where, f.message]), had = out.get(key);
    if (!had) out.set(key, { ...f });
    else if (f.viewport) had.viewport = had.viewport ? `${had.viewport}, ${f.viewport}` : f.viewport;
  }
  return [...out.values()];
}
