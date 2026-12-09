// How Michael likes to be answered, learned from his own messages (ADR-0135). Deterministic: no model call, so it
// costs nothing and runs on every message. It reads ONLY the owner's own words (the same hook that reads his standing
// rules, never a scheduled job, a goal or anything a tool returned), and it only ever changes wording in the prompt:
// a preference is never a permission. "Stop asking me questions" makes the answers ask less; the governor, the
// autonomy level and the standing rules decide what may run, exactly as before.
//
// Three scopes:
// - "this time", "for now": this conversation only, kept in memory and never written down;
// - "always", "from now on", "I'm a developer": a confirmed preference note (one current value per dimension);
// - a bare correction ("too long"): this conversation, and counted; said again later it becomes a tentative
//   preference, a third time a strong one. A guess never replaces what Michael said outright (store.ts).
import fs from "node:fs";
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { MemoryConfidence, MemoryItem, MemoryStore } from "./store.ts";

export type PreferenceDim = "length" | "technical" | "format" | "emoji" | "tone" | "questions" | "progress";
export type LearningMode = "auto" | "explicit" | "off";
export type Scope = "session" | "always" | "correction";

export interface Reading { dim: PreferenceDim; value: string; scope: Scope }

/** What each value means, as one sentence about `who` (the note's text) and as a few words (the style block). */
const VALUES: Record<PreferenceDim, Record<string, { note: (who: string) => string; style: string }>> = {
  length: {
    short: { note: (w) => `${w} prefers short, concise answers.`, style: "short, concise answers: lead with the answer, no padding" },
    detailed: { note: (w) => `${w} prefers detailed, thorough answers.`, style: "detailed, thorough answers with the reasoning" },
  },
  technical: {
    expert: { note: (w) => `${w} is technical: skip beginner explanations.`, style: "technical: skip beginner explanations, use the precise terms" },
    plain: { note: (w) => `${w} prefers plain-language explanations without jargon.`, style: "plain language: explain terms, no jargon" },
  },
  format: {
    bullets: { note: (w) => `${w} prefers bullet points.`, style: "bullet points" },
    prose: { note: (w) => `${w} prefers plain prose over bullet lists.`, style: "plain prose, not bullet lists" },
  },
  emoji: { none: { note: (w) => `${w} prefers no emojis.`, style: "no emojis" } },
  tone: {
    casual: { note: (w) => `${w} prefers a casual, relaxed tone.`, style: "casual, relaxed tone" },
    formal: { note: (w) => `${w} prefers a formal, professional tone.`, style: "formal, professional tone" },
  },
  questions: {
    fewer: { note: (w) => `${w} prefers fewer questions: decide routine details yourself.`, style: "fewer questions: settle routine details yourself" },
    more: { note: (w) => `${w} prefers to be consulted on details before you decide them.`, style: "check details with him before deciding them" },
  },
  progress: {
    brief: { note: (w) => `${w} prefers results over progress updates.`, style: "results only, no running commentary" },
    detailed: { note: (w) => `${w} prefers regular progress updates.`, style: "regular progress updates while working" },
  },
};

export function preferenceNote(dim: PreferenceDim, value: string, who = "Michael"): string {
  return VALUES[dim][value]!.note(who);
}

// `addressed`: the words themselves are about IMPEX's answers ("keep your answers short"), so they count in any
// message. Otherwise ("too long", "more detail") only in a short message that names nothing else it could be about.
interface Rule { dim: PreferenceDim; value: string; re: RegExp; addressed?: boolean }
const ANSWERS = String.raw`(?:your\s+)?(?:answers?|replies|responses|messages to me|explanations?)`;
const RULES: Rule[] = [
  { dim: "length", value: "short", addressed: true, re: new RegExp(String.raw`\b(?:keep|make)\s+(?:${ANSWERS}|it|things)\s+(?:short|shorter|brief|briefer|concise)|\b(?:short|shorter|brief|briefer|concise)\s+${ANSWERS}|\bbe\s+(?:more\s+)?(?:brief|concise|succinct)\b|\bget\s+(?:straight\s+)?to\s+the\s+point\b|\bless\s+(?:wordy|verbose)\b`, "i") },
  { dim: "length", value: "short", re: /\b(?:too\s+(?:long|wordy|verbose)|shorter|tl;?dr|less\s+detail)\b/i },
  { dim: "length", value: "detailed", addressed: true, re: new RegExp(String.raw`\b(?:longer|more\s+detailed|more\s+thorough|detailed|thorough|in-?depth)\s+${ANSWERS}|\b(?:explain|answer)\s+(?:it\s+|things\s+)?(?:in\s+more\s+detail|more\s+fully|in\s+depth)\b`, "i") },
  { dim: "length", value: "detailed", re: /\b(?:too\s+(?:short|brief|terse)|more\s+details?|elaborate|go\s+deeper)\b/i },
  { dim: "technical", value: "expert", addressed: true, re: /\bI(?:'?m|’m|\s+am)\s+(?:an?\s+)?(?:(?:senior|software|backend|frontend|full[-\s]?stack)\s+)?(?:developer|engineer|programmer|coder|dev)\b(?!\s+(?:advocate|relations|recruiter|manager|friend|job|role|position))|\b(?:skip|no\s+need\s+(?:to\s+explain|for))\s+the\s+basics\b|\bI(?:'m|’m|\s+am)\s+(?:technical|not\s+a\s+beginner)\b|\bdon'?t\s+(?:need\s+to\s+)?explain\s+(?:the\s+)?basics\b/i },
  { dim: "technical", value: "plain", addressed: true, re: /\bexplain\s+(?:it\s+|this\s+|things\s+)?(?:simply|more\s+simply|in\s+plain\s+(?:english|language|words)|like\s+I(?:'m|’m|\s+am)\s+(?:new|a\s+beginner|five|5))\b|\b(?:less|no)\s+jargon\b|\bI(?:'m|’m|\s+am)\s+(?:not\s+(?:very\s+)?technical|a\s+beginner|new\s+to\s+(?:this|it|coding|tech))\b/i },
  { dim: "technical", value: "plain", re: /\btoo\s+technical\b/i },
  { dim: "format", value: "bullets", addressed: true, re: new RegExp(String.raw`\b(?:use|answer\s+(?:in|with)|reply\s+(?:in|with)|I\s+(?:like|prefer))\s+bullet(?:s|\s+points)\b|\bbullet(?:s|\s+points)\s+(?:in|for)\s+${ANSWERS}`, "i") },
  { dim: "format", value: "prose", addressed: true, re: /\b(?:no|stop\s+(?:using|with)(?:\s+the)?|fewer|without|drop\s+the)\s+bullet(?:s|\s+points|\s+lists?)?\b|\bin\s+plain\s+(?:prose|paragraphs)\b/i },
  { dim: "emoji", value: "none", addressed: true, re: /\b(?:no|stop\s+(?:using|with)(?:\s+the)?|without|fewer|drop\s+the|don'?t\s+use(?:\s+any)?|hate(?:\s+the)?)\s+emojis?\b(?!\s+(?:in|on|for)\s+(?!your\b|answers|replies|responses|messages\s+to\s+me))/i },
  { dim: "tone", value: "casual", addressed: true, re: /\b(?:be|talk|sound)\s+(?:more\s+)?(?:casual|relaxed|informal|chill)\b(?!\s+(?:with|to|in|for)\s+(?!me\b))|\b(?:you(?:'re|’re|\s+are)|you\s+sound)\s+too\s+(?:formal|stiff|robotic)\b/i },
  { dim: "tone", value: "formal", addressed: true, re: /\b(?:be|talk|sound)\s+(?:more\s+)?(?:formal|professional)\b(?!\s+(?:with|to|in|for)\s+(?!me\b))|\b(?:you(?:'re|’re|\s+are)|you\s+sound)\s+too\s+(?:casual|informal|chatty)\b/i },
  { dim: "questions", value: "fewer", addressed: true, re: /\b(?:stop|quit)\s+(?:asking\s+me|asking\s+(?:so\s+many\s+)?questions|bugging\s+me|checking\s+with\s+me)\b|\b(?:ask|asking)\s+(?:me\s+)?(?:fewer|less|so\s+many)\s+questions\b|\b(?:decide|figure)\s+(?:it|that|the\s+details|small\s+things|routine\s+things)\s+(?:out\s+)?yourself\b|\buse\s+your\s+(?:own\s+)?judge?ment\b/i },
  { dim: "questions", value: "more", addressed: true, re: /\bcheck\s+in\s+with\s+me\s+more\b|\bask\s+me\s+more\s+(?:often|questions)\b|\bkeep\s+me\s+in\s+the\s+loop\s+on\s+(?:the\s+)?details\b/i },
  { dim: "progress", value: "brief", addressed: true, re: /\b(?:fewer|less|no(?:\s+more)?|stop(?:\s+(?:sending|giving))?(?:\s+me)?)\s+(?:progress\s+|status\s+)?updates\b|\bjust\s+(?:tell|give)\s+me\s+the\s+(?:result|answer|outcome)s?\b/i },
  { dim: "progress", value: "detailed", addressed: true, re: /\bmore\s+(?:progress\s+|status\s+)?updates\b|\bkeep\s+me\s+(?:posted|updated)\b(?!\s+(?:on|about)\b)/i },
];

const ONCE = /\b(?:this\s+time|for\s+now|just\s+this\s+once|this\s+once|for\s+this\s+(?:one|answer|reply|task|question|chat|conversation)|right\s+now)\b/i;
const ALWAYS = /\b(?:always|from\s+now\s+on|going\s+forward|in\s+(?:the\s+)?future|every\s+time|each\s+time|by\s+default|as\s+a\s+rule|permanently|in\s+general|generally|I\s+(?:like|prefer|hate|want)|I(?:'?m|’m|\s+am)\s+(?:an?\s+)?(?:\w+\s+)?(?:developer|engineer|programmer|coder|dev|technical|beginner|not))\b/i;
const NEGATION = /\b(?:don'?t|do\s+not|never|not|no\s+need\s+to|doesn'?t|isn'?t|wasn'?t)\s+(?:\w+\s+){0,4}$/i;
// Something else the words could be about: "make the report shorter" is about the report, not about IMPEX's answers.
const DELIVERABLE = /\b(?:email|e-mail|letter|post|tweet|report|doc|document|essay|article|proposal|summary|caption|bio|description|script|slide|deck|page|story|message\s+to|reply\s+to|text\s+to|code|function|test|video|ad|title|headline)s?\b/i;
// "Stop using emojis", "never use bullets": a short message that starts by ending something is a standing preference;
// a long one ("stop asking me about the venmo payments, just pay them") is about that matter, this conversation only.
const SHORT_STANDING = /^\s*(?:please\s+)?(?:stop|never|quit)\b/i;
// A bare correction ("too long", "shorter please") is the whole message: "the meeting was too long" is about the meeting.
const BARE_BEFORE = /^(?:(?:that'?s|it'?s|this\s+is|that\s+was|way|a\s+bit|bit|still|much|far|kinda|kind\s+of|ok|okay|hmm|ugh|again|please|again,?|too)[\s,]*)*$/i;
const BARE_AFTER = /^[\s,.!?]*(?:please|pls|thanks|next\s+time|from\s+you|in\s+your\s+(?:answers?|replies))?[\s,.!?]*$/i;
const MAX_CHARS = 300;
const BARE_WORDS = 12;

/** The how-to-answer preferences one owner message states (empty for almost every message). */
export function readPreferences(message: string): Reading[] {
  if (message.length > MAX_CHARS) return [];
  // Quoted and code text is someone else's words (text to send, a pasted mail): never read as his preference.
  const text = message.replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”|'[^'\n]{12,}'/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return [];
  const words = text.split(" ").length;
  const aboutSomethingElse = DELIVERABLE.test(text);
  const out = new Map<PreferenceDim, Reading>();
  for (const rule of RULES) {
    if (out.has(rule.dim)) continue;
    const m = rule.re.exec(text);
    if (!m) continue;
    if (!rule.addressed && (words > BARE_WORDS || aboutSomethingElse || !BARE_BEFORE.test(text.slice(0, m.index)) || !BARE_AFTER.test(text.slice(m.index + m[0].length)))) continue;
    if (rule.addressed && aboutSomethingElse && !new RegExp(ANSWERS, "i").test(text) && !/\b(?:you|yourself|me)\b/i.test(m[0])) continue;
    // Checked for every rule: "no emojis" carries its own "no", but "don't stop asking me" is still negated.
    if (NEGATION.test(text.slice(0, m.index))) continue;
    // "Keep your answers short" is about answers in general; "keep it short" may be about this one: counted, not saved.
    const general = /\b(?:answers|replies|responses|explanations)\b/i.test(m[0]);
    const scope: Scope = ONCE.test(text) ? "session" : ALWAYS.test(text) || general || (SHORT_STANDING.test(text) && words <= 8) ? "always" : "correction";
    out.set(rule.dim, { dim: rule.dim, value: rule.value, scope });
  }
  return [...out.values()];
}

interface Count { n: number; at: string; /** The conversation it was last counted in. */ last?: string }
interface Temp { value: string; until: number }

export interface PreferenceLearner {
  /** Reads one of Michael's own messages; returns a line for the prompt when it changed anything. */
  hear(sessionId: string | undefined, message: string): string | undefined;
  /** How to answer in this conversation: the saved preferences, with this conversation's own on top. */
  styleBlock(sessionId?: string): string;
  /** The current saved preferences by dimension (for the eval and the status page). */
  current(): Map<PreferenceDim, MemoryItem>;
}

const SESSION_MS = 12 * 3_600_000;
const COUNT_MS = 30 * 86_400_000;
const STRONG_AT = 3;
const TENTATIVE_AT = 2;

export function createPreferenceLearner(o: {
  memory: () => MemoryStore; file: string; mode?: LearningMode | (() => LearningMode); now?: () => number; who?: string;
  warn?: (detail: string) => void;
}): PreferenceLearner {
  const now = o.now ?? Date.now;
  const who = o.who ?? "Michael";
  const mode = () => (typeof o.mode === "function" ? o.mode() : o.mode ?? "auto");
  fs.mkdirSync(path.dirname(o.file), { recursive: true });
  const disk = jsonFile<{ counts: Record<string, Count> }>(o.file, {
    holds: "preference counts", indent: 1, now, ...(o.warn ? { warn: o.warn } : {}),
    parse: (raw) => {
      const counts = objectOf(objectOf(raw).counts);
      return { counts: Object.fromEntries(Object.entries(counts).filter(([, v]) => typeof (v as Count)?.n === "number")) as Record<string, Count> };
    },
    empty: () => ({ counts: {} }),
  });
  const temps = new Map<string, Map<PreferenceDim, Temp>>();

  const sessionTemps = (id: string | undefined) => {
    if (!id) return undefined;
    const t = now();
    for (const [sid, m] of temps) {
      for (const [dim, v] of m) if (v.until < t) m.delete(dim);
      if (!m.size) temps.delete(sid);
    }
    return temps.get(id);
  };
  const setTemp = (id: string | undefined, dim: PreferenceDim, value: string) => {
    if (!id) return;
    const m = temps.get(id) ?? new Map<PreferenceDim, Temp>();
    m.set(dim, { value, until: now() + SESSION_MS });
    temps.set(id, m);
    if (temps.size > 200) temps.delete(temps.keys().next().value as string);
  };
  const save = (r: Reading, confidence: MemoryConfidence, source: "owner" | "learned"): boolean => {
    const { created, item } = o.memory().add(preferenceNote(r.dim, r.value, who), "preference", { source, confidence, dim: r.dim, value: r.value });
    return created || item.confidence === confidence;
  };
  // Two synced copies can each hold a value for one dimension: the newest counts (sorted so it is set last).
  const current = () => new Map([...o.memory().current()].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).filter((m) => m.dim && m.value && m.dim in VALUES && VALUES[m.dim as PreferenceDim][m.value]).map((m) => [m.dim as PreferenceDim, m]));

  return {
    current,
    hear(sessionId, message) {
      if (mode() === "off") return undefined;
      const notes: string[] = [];
      for (const r of readPreferences(message)) {
        const words = VALUES[r.dim][r.value]!.style;
        setTemp(sessionId, r.dim, r.value); // what he says now wins in this conversation whatever happens below
        if (r.scope === "session") { notes.push(`${words} (this conversation only)`); continue; }
        if (r.scope === "always") {
          if (save(r, "confirmed", "owner")) notes.push(`${words} (saved as his preference)`);
          continue;
        }
        // A bare correction: this conversation now; counted, and saved as a guess once it repeats.
        // Counted once per conversation (saying it four times in one is one correction); a count unused for a month
        // starts over (review of PR 96).
        const data = disk.read();
        for (const k of Object.keys(data.counts)) if (k.startsWith(`${r.dim}=`) && k !== `${r.dim}=${r.value}`) delete data.counts[k];
        const key = `${r.dim}=${r.value}`;
        const old = data.counts[key];
        const fresh = old && now() - Date.parse(old.at) <= COUNT_MS ? old : undefined;
        const already = Boolean(fresh && sessionId && fresh.last === sessionId);
        const n = (fresh?.n ?? 0) + (already ? 0 : 1);
        data.counts[key] = { n, at: new Date(now()).toISOString(), ...(sessionId ? { last: sessionId } : {}) };
        disk.write(data);
        if (mode() === "auto" && n >= TENTATIVE_AT && save(r, n >= STRONG_AT ? "strong" : "tentative", "learned")) notes.push(`${words} (he has said this ${n} times: saved as a ${n >= STRONG_AT ? "strong" : "tentative"} preference)`);
        else notes.push(`${words} (this conversation)`);
      }
      return notes.length
        ? `Read from Michael's message just now, about how to answer him: ${notes.join("; ")}. Apply it from this reply on, without apologising; he can change it on the Memory page. It changes how you write, never what you may do.`
        : undefined;
    },
    styleBlock(sessionId) {
      const saved = current();
      const here = sessionTemps(sessionId);
      const lines: string[] = [];
      for (const dim of Object.keys(VALUES) as PreferenceDim[]) {
        const temp = here?.get(dim);
        const note = saved.get(dim);
        if (temp) lines.push(`- ${VALUES[dim][temp.value]!.style} (he said so in this conversation)`);
        else if (note) lines.push(`- ${VALUES[dim][note.value!]!.style}${note.confidence === "tentative" ? " (tentative: inferred from his corrections)" : note.confidence === "strong" ? " (from repeated corrections)" : ""}`);
      }
      if (!lines.length) return "";
      return `How ${who} likes to be answered (adapt your wording to this; what he asks for in a message wins; it never changes what you may do, and is no reason to agree with him when the facts differ):\n${lines.join("\n")}`;
    },
  };
}

/** For the public platform's enum-only preferences (src/public/conversation.ts): the note texts of one dimension. */
export function preferenceNotes(dim: PreferenceDim, who: string): string[] {
  return Object.keys(VALUES[dim]).map((v) => VALUES[dim][v]!.note(who));
}
