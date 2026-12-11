// Requirements (ADR-0125): what the objective itself asks for, taken from Michael's words before any model call and
// kept as the source of truth for the whole task. Deterministic and conservative: only an explicit list counts. A
// requirement that can never be done would keep a task incomplete for good, so a bullet that is context, an example
// or a constraint ("don't use X") is not one, and the list must be the objective's own top-level list.

export interface Requirement {
  /** R1, R2, ... in the order Michael wrote them. */
  id: string;
  text: string;
}

export const MAX_REQUIREMENTS = 12;

// A bullet that limits how the work is done rather than naming work: a constraint, not a step.
const CONSTRAINT = /^(?:don['’]?t|do not|never|no\b|not\b|avoid|without|only\b|keep\b|make sure not|note\b|nb\b|e\.g\.|for example|example)/i;
// A lead-in that hands the bullets below to IMPEX as work ("Please do all of this:", "Can you:"), ending in a colon.
// "Here are the steps I took:" or a pasted email's "Hi team," is context, not a request (review of PR 98).
const DIRECTIVE_LEAD = /\b(?:please|can you|could you|would you|I need you to|I want you to|do (?:all of )?(?:this|these|the following)|your (?:tasks?|to-?dos?))\b[^:\n]*:\s*$/i;
// Words a bullet that names work starts with (an imperative), for a list without a lead-in.
const IMPERATIVE = /^(?:add|analy[sz]e|answer|archive|ask|book|build|buy|calculate|call|cancel|change|check|clean|collect|compare|compile|confirm|connect|convert|copy|create|delete|deploy|design|draft|email|ensure|estimate|export|file|find|fix|follow|gather|generate|get|import|install|invite|issue|list|look|make|message|migrate|move|order|organi[sz]e|pay|plan|post|prepare|print|publish|put|read|record|refactor|remind|remove|rename|reply|report|research|reserve|reset|respond|review|run|save|schedule|search|send|set|share|sign|sort|start|submit|summari[sz]e|tell|test|text|translate|update|upload|verify|write)\b/i;

const BULLET = /^([-*•])\s+(\S.*)$/;
const NUMBERED = /^(\d{1,2})[.)]\s+(\S.*)$/;

/** Lines of the objective outside fenced code blocks (a pasted script's list is not a requirement). */
function unfenced(objective: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of objective.split(/\r?\n/)) {
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) { fenced = !fenced; continue; }
    if (!fenced) out.push(line);
  }
  return out;
}

/** A top-level numbered list 1., 2., 3. ... (two or more, in order). Titles keep their numbers, as before ADR-0125. */
function numbered(lines: string[]): string[] | undefined {
  const items: string[] = [];
  for (const line of lines) {
    const item = NUMBERED.exec(line);
    if (!item) continue;
    const n = Number(item[1]);
    if (n !== items.length + 1 || n > MAX_REQUIREMENTS) return undefined;
    items.push(`${n}. ${item[2]}`.slice(0, 200).trim());
  }
  return items.length >= 2 ? items : undefined;
}

/** One block of top-level bullets that names work: after a directive lead-in, or every item an imperative. */
function bulleted(lines: string[]): string[] | undefined {
  const blocks: Array<{ lead: string; items: string[] }> = [];
  let current: { lead: string; items: string[] } | undefined;
  lines.forEach((line, i) => {
    const b = BULLET.exec(line); // top level only: an indented bullet is detail of the one above
    if (b) {
      if (!current) {
        const lead = [...lines.slice(0, i)].reverse().find((l) => l.trim()) ?? "";
        current = { lead, items: [] };
        blocks.push(current);
      }
      current.items.push(b[2]!.trim());
    } else if (line.trim() && !/^\s/.test(line)) current = undefined; // a paragraph ends the block; indented lines continue it
  });
  const whole = lines.every((l) => !l.trim() || BULLET.test(l) || /^\s/.test(l));
  // Exactly one list of work: with two, which one is the work is a guess.
  const work = blocks.map((block) => {
    const steps = block.items.filter((t) => !CONSTRAINT.test(t));
    // Without such a lead-in, only a list that is the whole message and names work in every item.
    const directed = DIRECTIVE_LEAD.test(block.lead.trim()) || (whole && steps.length > 0 && steps.every((t) => IMPERATIVE.test(t)));
    return directed && steps.length >= 2 && steps.length <= MAX_REQUIREMENTS ? steps : undefined;
  }).filter((s): s is string[] => Boolean(s));
  return work.length === 1 ? work[0]!.map((t) => t.slice(0, 200)) : undefined;
}

/** The objective's explicit requirements, or none when it has no list of work. */
export function extractRequirements(objective: string): Requirement[] {
  const lines = unfenced(objective);
  const items = numbered(lines) ?? bulleted(lines) ?? [];
  return items.map((text, i) => ({ id: `R${i + 1}`, text }));
}
