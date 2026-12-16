// What a note is about, and how long it can be trusted without anyone checking it (ADR-0255, directive section 13).
// Deterministic: plain rules, no model call, so it costs nothing and cannot be steered by text a tool returned. The ten
// topics are views of the one note store (the five kinds of memory of ADR-0135 are views as well), never ten stores.
// It lives in src/shared because the public platform (ADR-0170) must not import the owner's memory modules; the owner's
// note store re-exports it from src/memory/topics.ts.

type MemoryKind = "fact" | "preference" | "instruction";
/** The parts of a note this file reads: the owner's MemoryItem and the public platform's rows both fit. */
interface MemoryItem {
  text: string; kind: MemoryKind; topic?: MemoryTopic; createdAt: string; updatedAt: string; confirmedAt?: string;
  source?: "owner" | "learned" | "model"; confidence?: "confirmed" | "strong" | "tentative";
}

export const MEMORY_TOPICS = ["preference", "personal", "project", "business", "objective", "mission", "responsibility", "environment", "decision", "workflow"] as const;
export type MemoryTopic = (typeof MEMORY_TOPICS)[number];

// Order matters: the most specific reading first. "wants to reach $50k wholesale revenue" is an objective before it is
// a business fact; "every Monday reviews the lead report" is a responsibility before it is about leads.
const RULES: Array<[MemoryTopic, RegExp]> = [
  ["decision", /\b(?:decided|chose|chosen|agreed|settled on|went with|switched to|picked|instead of|rather than|ruled out)\b/i],
  ["objective", /\b(?:wants? to|aims? to|goal|objective|target|plans? to|hopes? to|trying to|by the end of|this (?:year|quarter)|next (?:year|quarter))\b/i],
  ["responsibility", /\b(?:every (?:day|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|evening)|each (?:day|week|month)|daily|weekly|monthly|quarterly|is responsible for|in charge of|handles|takes care of|owns the)\b/i],
  ["mission", /\b(?:mission|completed|finished building|delivered|shipped|launched|was done|has been done)\b/i],
  ["workflow", /\b(?:when .{3,80},|whenever|workflow|process for|steps? (?:are|to)|first .{3,60} then|the way (?:to|we)|procedure|always .{3,60} before)/i],
  ["business", /\b(?:customers?|clients?|revenue|sales|sells?|selling|suppliers?|vendors?|wholesale|retail(?:ers?)?|invoices?|prices?|pricing|orders?|inventory|company|leads?|campaigns?|competitors?|margin|stock|products?)\b/i],
  ["project", /\b(?:project|repo|repository|codebase|website|web site|landing page|the app|application|feature|branch|deploys?|deployed|release|backend|frontend|database schema)\b/i],
  ["environment", /\b(?:runs?|running|uses?|using|installed|on)\b.{0,40}\b(?:node|python|windows|linux|mac(?:os)?|ubuntu|docker|server|laptop|pc|ram|gb|cpu|gpu|vps|oracle|aws|ollama|chrome|vscode|git)\b|\b(?:node|python|windows|linux|macos|ubuntu|docker|vps|ollama)\s*v?\d/i],
  ["personal", /\b(?:wife|husband|partner|son|daughter|sister|brother|mother|father|parents?|kids?|children|birthday|born|lives?|lived|allergic|vegan|vegetarian|speaks?|languages?|name is|called|age|hometown|phone|address|email)\b/i],
];

/** The topic of a note's text. A preference is always a preference; with no clear subject the safe default is personal. */
export function topicOf(text: string, kind: MemoryKind): MemoryTopic {
  if (kind === "preference") return "preference";
  for (const [topic, re] of RULES) if (re.test(text)) return topic;
  return kind === "instruction" ? "workflow" : "personal";
}

export const topicOfItem = (m: Pick<MemoryItem, "topic" | "text" | "kind">): MemoryTopic => m.topic ?? topicOf(m.text, m.kind);

/**
 * Days after which a note of this topic reads "may be outdated" unless somebody confirmed it since. A person's own
 * facts, decisions and finished missions are history, not conditions: no shelf life. What changes under people's feet
 * (a project's stack, a machine, a business's customers and prices, what they are working toward) does.
 */
export const STALE_AFTER_DAYS: Partial<Record<MemoryTopic, number>> = {
  project: 60, environment: 120, objective: 120, responsibility: 120, business: 180, workflow: 180,
};

const DAY = 86_400_000;

/** The last time the note was written or confirmed. Saying it again, or pressing Confirm, moves it. */
export const verifiedAt = (m: Pick<MemoryItem, "confirmedAt" | "updatedAt" | "createdAt">): string => m.confirmedAt ?? m.updatedAt ?? m.createdAt;

/** A note nobody has confirmed for longer than its topic allows. Standing instructions are rules, not claims: never stale. */
export function isStale(m: Pick<MemoryItem, "topic" | "text" | "kind" | "confirmedAt" | "updatedAt" | "createdAt">, now: number): boolean {
  if (m.kind === "instruction") return false;
  const days = STALE_AFTER_DAYS[topicOfItem(m)];
  if (days === undefined) return false;
  const at = Date.parse(verifiedAt(m));
  return Number.isFinite(at) && now - at > days * DAY;
}

/**
 * A guess, not a fact (directive: facts and assumptions are different things): IMPEX's own tentative reading, or a note
 * the model wrote that Michael never confirmed. What Michael said himself, or confirmed, is a fact.
 */
export function isAssumption(m: Pick<MemoryItem, "source" | "confidence" | "confirmedAt">): boolean {
  if (m.confirmedAt || m.confidence === "confirmed" || m.confidence === "strong") return false;
  return m.confidence === "tentative" || m.source === "model" || m.source === "learned";
}

/** The words a prompt line or a recall result adds when a note should be doubted: empty for a sound one. */
export function doubts(m: Pick<MemoryItem, "topic" | "text" | "kind" | "confirmedAt" | "updatedAt" | "createdAt" | "source" | "confidence">, now: number, o: { assumption?: boolean } = {}): string {
  const parts: string[] = [];
  if (o.assumption && isAssumption(m)) parts.push("assumption");
  if (isStale(m, now)) parts.push(`not confirmed since ${verifiedAt(m).slice(0, 10)}, may be outdated`);
  return parts.join(", ");
}
