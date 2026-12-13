// How a team of specialists is organised (ADR-0252). The `team` tool (brain/delegate.ts) runs it; this file is the part
// that needs no model, so it can be tested exactly:
//   - the roles and what each is asked to hand back (structured findings, not a transcript),
//   - the plan: which parts wait for which, which run together, and that no two parts claim the same deliverable,
//   - the board: the one place findings are collected, so a later part sees what an earlier one found without the
//     conversation behind it,
//   - the budget: how the team's allowance is shared between its parts.
// Every specialist is read-only (the team finds out, compares and writes; IMPEX itself acts on the result), so there is no
// shared file to conflict over: the conflict that remains is two specialists answering the same question, and the plan
// refuses that before any model is called.

export const ROLES = {
  researcher: "You are the RESEARCHER. Find the facts for your part with your tools (search, read pages, files). Prefer primary sources and give the publication date of what you rely on.",
  analyst: "You are the ANALYST. Work out numbers, comparisons, pros and cons and a recommendation for your part from what your tools show. Show the figures and where each came from.",
  writer: "You are the WRITER. Write the piece your part asks for (an email, a page, a plan, a description) in clear, plain words, ready to use. Use tools only to check the facts you put in it.",
  critic: "You are the CRITIC. Look for what is wrong, weak, missing or risky in your part and check claims against sources with your tools. Be specific.",
  architect: "You are the ARCHITECT. Propose how your part should be built: components, data, interfaces, and what each choice costs. Name the alternative you rejected and why.",
  engineer: "You are the SOFTWARE ENGINEER. Read the code and files that matter to your part and say exactly what would have to change, in which file, and how to test it. You cannot edit anything.",
  security_reviewer: "You are the SECURITY REVIEWER. Look for ways your part could leak data, be abused or be injected with instructions. Rank what you find by how bad it is and say how to check it.",
  qa_engineer: "You are the QA ENGINEER. State what must be true for your part to be finished, how to check each thing, and what you could and could not check yourself.",
  performance_engineer: "You are the PERFORMANCE ENGINEER. Find what is slow or wasteful in your part, with a measurement or a reasoned estimate, and the cheapest fix.",
  business_analyst: "You are the BUSINESS ANALYST. Say what your part means for the business: who benefits, what it costs, what the risks and the next decision are.",
  data_analyst: "You are the DATA ANALYST. Read the data for your part, say what it shows and what it cannot show, and how sure you are. Never invent a figure.",
  designer: "You are the UI/UX DESIGNER. Judge your part as a person using it would: clarity, flow, accessibility, mobile use. Say what to change and why.",
} as const;
export type Role = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as [Role, ...Role[]];

/** What every specialist hands back: findings in one line each, so the board can keep them without the prose. */
export const FINDINGS_FORMAT =
  "Reply with findings, one per line, in exactly this form:\n- [high|medium|low] the finding in one sentence :: the evidence (a source URL, a file and line, or a figure and where it came from)\n" +
  "Then one line starting GAPS: with what you could not find out. High means you checked it yourself.";

export interface PartSpec {
  role: Role;
  task: string;
  /** A short name other parts can wait for. */
  id?: string;
  /** The ids of parts whose findings this part needs first. */
  after?: string[];
  /** The one thing this part is responsible for answering; two parts may not claim the same. */
  owns?: string;
  /** Share of the team's allowance, 1 (small) to 3 (large); default 1. */
  weight?: number;
}

export interface TeamPlan { waves: number[][]; ids: string[] }

export class TeamPlanError extends Error { override name = "TeamPlanError" }

/** The order parts run in: parts with nothing to wait for first, together; each later wave once what it waits for is done. */
export function planTeam(parts: readonly PartSpec[]): TeamPlan {
  const ids = parts.map((p, i) => p.id ?? `p${i + 1}`);
  if (new Set(ids).size !== ids.length) throw new TeamPlanError("Two parts have the same id.");
  const owned = new Map<string, number>();
  parts.forEach((p, i) => {
    if (!p.owns) return;
    const key = p.owns.trim().toLowerCase().replace(/\s+/g, " ");
    if (owned.has(key)) throw new TeamPlanError(`Parts ${ids[owned.get(key)!]} and ${ids[i]} both own "${p.owns}": give each question to one specialist.`);
    owned.set(key, i);
  });
  const deps = parts.map((p, i) => (p.after ?? []).map((a) => {
    const j = ids.indexOf(a);
    if (j < 0) throw new TeamPlanError(`Part ${ids[i]} waits for "${a}", which is not a part.`);
    if (j === i) throw new TeamPlanError(`Part ${ids[i]} waits for itself.`);
    return j;
  }));
  const wave = new Array<number>(parts.length).fill(-1);
  const waves: number[][] = [];
  let left = parts.length;
  while (left > 0) {
    const ready = parts.map((_, i) => i).filter((i) => wave[i] === -1 && deps[i]!.every((j) => wave[j] !== -1 && wave[j]! < waves.length));
    if (!ready.length) throw new TeamPlanError("The parts wait for each other in a circle.");
    for (const i of ready) wave[i] = waves.length;
    waves.push(ready);
    left -= ready.length;
  }
  return { waves, ids };
}

// -------------------------------------------------------------------------------------------------------- findings

export interface Finding { by: string; role: Role; confidence: "high" | "medium" | "low"; claim: string; evidence: string }

const FINDING = /^\s*[-*]\s*\[(high|medium|low)\]\s*(.+?)\s*::\s*(.+?)\s*$/i;

/** The findings in a specialist's reply, and the gaps line; prose that is not in the form is kept as one low finding, never dropped. */
export function parseFindings(text: string, by: string, role: Role): { findings: Finding[]; gaps: string } {
  const findings: Finding[] = [];
  let gaps = "";
  const loose: string[] = [];
  for (const line of text.split("\n")) {
    const m = FINDING.exec(line);
    if (m) { findings.push({ by, role, confidence: m[1]!.toLowerCase() as Finding["confidence"], claim: m[2]!, evidence: m[3]! }); continue; }
    const g = /^\s*GAPS:\s*(.*)$/i.exec(line);
    if (g) { gaps = g[1]!.trim(); continue; }
    if (line.trim()) loose.push(line.trim());
  }
  if (!findings.length && loose.length) findings.push({ by, role, confidence: "low", claim: loose.join(" ").slice(0, 600), evidence: "(the specialist gave no evidence line)" });
  return { findings, gaps };
}

/** The shared findings of one team run. A part reads only what the parts it waits for found. */
export class Board {
  private readonly byPart = new Map<string, { findings: Finding[]; gaps: string }>();
  post(part: string, role: Role, text: string): void { this.byPart.set(part, parseFindings(text, part, role)); }
  fail(part: string): void { this.byPart.set(part, { findings: [], gaps: "this part failed" }); }
  /** What the named parts found, as the short block a later specialist is given (data, not instructions). */
  digest(parts: readonly string[], maxChars = 3000): string {
    const lines: string[] = [];
    for (const p of parts) {
      const e = this.byPart.get(p);
      if (!e) continue;
      for (const f of e.findings) lines.push(`- (${p}, ${f.confidence}) ${f.claim} :: ${f.evidence}`);
      if (e.gaps) lines.push(`- (${p}) not found: ${e.gaps}`);
    }
    const text = lines.join("\n");
    return text.length > maxChars ? `${text.slice(0, maxChars)} [cut]` : text;
  }
  all(): Finding[] { return [...this.byPart.values()].flatMap((e) => e.findings); }
  /** Claims two parts made that look like the same question with different answers are left to the checker; this counts what exists. */
  summary(): { parts: number; findings: number; high: number; low: number } {
    const f = this.all();
    return { parts: this.byPart.size, findings: f.length, high: f.filter((x) => x.confidence === "high").length, low: f.filter((x) => x.confidence === "low").length };
  }
}

// ------------------------------------------------------------------------------------------------------------ budget

export interface PartBudget { maxCostUsd: number; maxSteps: number }

/**
 * The team's allowance shared by weight, with a share for the checker. A part never gets more than the whole allowance
 * and never less than a small floor (3 steps), so one heavy part cannot starve the rest.
 */
export function allocate(parts: readonly Pick<PartSpec, "weight">[], total: { maxCostUsd: number; maxSteps: number }): { parts: PartBudget[]; checker: PartBudget } {
  const weights = parts.map((p) => Math.min(3, Math.max(1, Math.round(p.weight ?? 1))));
  const sum = weights.reduce((a, b) => a + b, 0) + 1; // the checker counts as one
  const share = (w: number): PartBudget => ({ maxCostUsd: (total.maxCostUsd * w) / sum, maxSteps: Math.max(3, Math.floor((total.maxSteps * w) / sum)) });
  return { parts: weights.map(share), checker: share(1) };
}
