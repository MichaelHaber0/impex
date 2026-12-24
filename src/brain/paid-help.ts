// When a paid Claude model may help with a task, and how cheaply (ADR-0402). The owner's rule (2026-12-23): usage as low as
// possible, "reserve those models for when IMPEX deems them neccesary (mainly for coding and very hard tasks)". A model
// cannot ask for it. It is read from the task's own record:
//   checks     what was changed failed its tests, type check or website check twice in a row: Sonnet, until they pass
//   circles    a very hard task that makes no progress: Sonnet, a few calls, once
//   answer     a very hard task whose answer was sent back: the same
//   free-down  no free model answers in coding or very hard work he waits for: Sonnet, a few calls
//   asked      he named the model
// Opus comes only after Sonnet had its chance, or by name. Work he did not start himself gets no help, but for a goal whose
// checks keep failing. What it may cost is held elsewhere: per task and model here (`capUsd`), and for good in `models/paid/`.
import { createHash } from "node:crypto";
import { CLAUDE_HELPERS, type ClaudeHelper } from "../config/paid.ts";
import { ModelError } from "../models/errors.ts";
import type { LaneClosed, PaidLane } from "../models/paid/lane.ts";
import type { ChatMessage, ModelResponse, ToolSpec } from "../models/types.ts";
import type { StepRecord } from "./agent.ts";
import { checkRun } from "./code-modes.ts";
import { siteVerdict, writesSource } from "./evidence.ts";
import { planLevel, renderPlan, type Plan } from "./plan.ts";

type Why = "checks" | "circles" | "answer" | "free-down" | "asked";

/** Failed attempts in a row before a paid model is asked. */
const ROUNDS = 2;
/** Calls for a task that is stuck but has no check that could say when it is not. */
const FEW_CALLS = 6;
/** A model that made this many calls, with `ROUNDS` more failed attempts, had its chance. */
const CHANCE = 8;

// ---------------------------------------------------------------------------------------------- what the record shows

/** A step that checked the work, and its verdict: the types or a build, or a run of what was built. */
export function checkOf(s: StepRecord): { kind: "types" | "run"; passed: boolean } | undefined {
  const c = checkRun(s);
  if (c) return { kind: /\b(?:typecheck|build|tsc|mypy|clippy|vet|check|py_compile|compileall)\b/i.test(c.label.replace(/^(?:run_checks|self_check)\b/, "")) ? "types" : "run", passed: c.passed };
  if (s.denied) return undefined;
  const site = siteVerdict(s);
  if (site) return { kind: "run", passed: site === "PASS" };
  const app = s.tool === "ui_check" ? /^(PASSED|FAILED)/.exec(s.output)?.[1] : undefined;
  return app ? { kind: "run", passed: app === "PASSED" } : undefined;
}

/**
 * How many times in a row the work was changed and a check of it then failed. The same failure looked at twice is one
 * attempt, tests that failed before anything was changed are none, and a pass ends the count of its kind.
 */
export function failedRounds(steps: readonly StepRecord[]): number {
  const failed = { types: 0, run: 0 };
  const changed = { types: false, run: false };
  for (const s of steps) {
    const c = checkOf(s);
    if (!c) {
      if (s.ok && s.risk !== undefined && s.risk !== "read_only") changed.types = changed.run = true;
      continue;
    }
    if (c.passed) failed[c.kind] = 0;
    else if (changed[c.kind]) failed[c.kind] += 1;
    changed[c.kind] = false;
  }
  return Math.max(failed.types, failed.run);
}

// ------------------------------------------------------------------------------------------------------ his own words

const MODEL = "(?:claude\\s+)?(opus|sonnet)\\b(?!\\s+(?:form|structure|style|format|met(?:er|re)|rhyme|verse|lines?|files?|dei)\\b)";
const NAMED = new RegExp(`\\b(?:use|ask|with|via|using|let|have|try|get|on|through|(?:switch|change|move|go)(?:ing)? to)\\s+(?:the\\s+)?${MODEL}`, "i");
/** At the start of a line: "Opus: ...", "Claude Sonnet 5.6, ...". "Sonnet" alone may be a poem. */
const ADDRESSED = /^\s*(?:(?:claude\s+)?(opus)(?:\s+\d(?:\.\d)?)?|claude\s+(sonnet)(?:\s+\d(?:\.\d)?)?|(sonnet)\s+\d(?:\.\d)?)\s*$/i;
const ABOUT_THEM = /^\s*(?:how|what|why|when|which|who|where|should|did|does|do you|is|are|was|were|has)\b/i;
const AUDIO = /\b(?:codecs?|audio|songs?|sounds?|music|encod\w+|bitrate|ffmpeg|mp3|ogg|webm|wav|recordings?)\b/i;
const DECLINED = [
  /\b(?:don['’]?t|do not|never|without|stop|avoid|not)\s+(?:\w+\s+){0,2}?(?:us(?:e|ing)|ask(?:ing)?|spend(?:ing)?|pay(?:ing)?)\b.{0,40}\b(?:opus|sonnet|claude|paid\s+(?:models?|ai|help))\b/i,
  /\bwithout\s+(?:(?:the|any)\s+)?(?:claude|opus|paid\s+(?:models?|ai|help))\b/i,
  /\bno\s+(?:claude|opus|paid\s+(?:models?|ai|help))\b/i,
  /\b(?:only|just)\s+(?:use\s+|with\s+)?(?:the\s+)?free\s+(?:models?|ai)\b|\bfree\s+(?:models?|ai)\s+only\b/i,
];

/** What he said about the paid models, the last word counting: the one he named, "none", or nothing. Long pasted text is not his wish: only its first and last part is read. */
function wish(said: string): ClaudeHelper | "none" | undefined {
  const near = said.length > 1_200 ? `${said.slice(0, 600)}\n${said.slice(-600)}` : said;
  let out: ClaudeHelper | "none" | undefined;
  for (const line of near.split("\n")) {
    if (ABOUT_THEM.test(line)) continue;
    line.split(/[!?;:,]+|\.(?!\d)|\bbut\b/i).forEach((clause, i) => {
      if (DECLINED.some((d) => d.test(clause))) { out = "none"; return; }
      const m = NAMED.exec(clause) ?? (i === 0 ? ADDRESSED.exec(clause) : null);
      const name = m?.slice(1).find(Boolean)?.toLowerCase() as ClaudeHelper | undefined;
      if (name && !(name === "opus" && AUDIO.test(clause))) out = name;
    });
  }
  return out;
}

/** The paid model he asked for by name. */
export function namedHelper(said: string): ClaudeHelper | undefined {
  const w = wish(said);
  return w === "none" ? undefined : w;
}

/** He said that no paid model may be used. */
export const declinesHelp = (said: string): boolean => wish(said) === "none";

// ------------------------------------------------------------------------------------------------- what is sent to it

/** The conversation is held to this many bytes, whatever the task has piled up. */
const MOST_BYTES = 120_000;
/** A conversation put together anew may already be this long; a longer one is cut to half of the most, so that it can grow for a while. */
const FRESH_BYTES = 72_000;
/** One text longer than this loses its middle: a file or a test's output is recognised by its start and end. */
const LONGEST_TEXT = 16_000;
/** Of the conversation before this task, only the end is sent. */
const EARLIER_CHARS = 6_000;
/** What Claude has read stays cheap for five minutes after its last use; a little less, for the way there. */
const CACHE_MS = 4.5 * 60_000;
const PICTURE_BYTES = 6_000;

const cutText = (t: string, most = LONGEST_TEXT): string => {
  if (t.length <= most + 200) return t;
  const half = Math.floor(most / 2);
  return `${t.slice(0, half)}\n[IMPEX: ${t.length - 2 * half} characters are left out here to save money. Read the part you need.]\n${t.slice(-half)}`;
};
const cutInput = (v: unknown, most: number): unknown =>
  typeof v === "string" ? cutText(v, most)
  : Array.isArray(v) ? v.map((x) => cutInput(x, most))
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutInput(x, most)]))
  : v;
const cut = (list: readonly ChatMessage[], most = LONGEST_TEXT): ChatMessage[] => list.map((m) => ({
  ...m, text: cutText(m.text, most), ...(m.toolCalls ? { toolCalls: m.toolCalls.map((c) => ({ ...c, input: cutInput(c.input, most) })) } : {}),
}));
const bytesOf = (list: readonly ChatMessage[]): number => list.reduce((n, m) =>
  n + Buffer.byteLength(JSON.stringify([m.text, m.toolCalls])) + (m.images?.length ?? 0) * PICTURE_BYTES, 0);

/** The end of the conversation before this task, as plain words: enough to know what "it" is. */
function endOf(earlier: readonly ChatMessage[]): ChatMessage[] {
  const words = earlier.filter((m) => m.role !== "tool" && !m.internal && m.text.trim()).map((m) => ({ role: m.role, text: m.text }));
  let from = words.length;
  for (let i = words.length - 1, n = 0; i >= 0; i--) {
    n += words[i]!.text.length;
    if (n > EARLIER_CHARS) break;
    if (words[i]!.role === "user") from = i;
  }
  return words.slice(from);
}

/** A task too long to send: his request, the plan as it stands, and the newest steps. */
function gist(task: readonly ChatMessage[], plan: Plan | undefined): ChatMessage[] {
  const first = task.find((m) => m.role === "user");
  const turns: ChatMessage[][] = [];
  for (const m of task.slice(first ? task.indexOf(first) + 1 : 0)) {
    if (m.role === "assistant" || !turns.length) turns.push([m]);
    else turns.at(-1)!.push(m);
  }
  let kept = turns.length - 1;
  for (let n = bytesOf(turns.at(-1) ?? []); kept > 0; kept--) {
    n += bytesOf(turns[kept - 1]!);
    if (n > MOST_BYTES / 2) break;
  }
  let tail = turns.slice(Math.max(0, kept)).flat();
  for (const most of [4_000, 1_500, 500]) if (bytesOf(tail) > MOST_BYTES / 2) tail = cut(tail, most); // one step with many long results
  const left = turns.slice(0, Math.max(0, kept)).flat().length;
  const note = `[IMPEX: ${left} older messages of this task are left out to save money.${plan ? ` The plan as it stands:\n${renderPlan(plan)}` : ""}]`;
  return [...(first ? cut([first]) : []), { role: "user", text: note, internal: true }, ...tail];
}

const CALLED: Record<Why, string> = {
  checks: "the checks of this task kept failing",
  circles: "the task made no progress",
  answer: "the answer given to it was not good enough",
  "free-down": "no free model can answer at the moment",
  asked: "Michael asked for you by name",
};
const brief = (why: Why): string =>
  `Free models do Michael's work. You are a paid model, called in because ${CALLED[why]}. Each of your calls costs him money, so use as few as you can: ` +
  "think first, send tool calls that do not depend on each other together in one turn, do not read again what is already above, fix the cause and not the symptom, " +
  `and run the failing check once after your change.${why === "checks" ? " As soon as it passes, the free models go on." : ""}`;

// ------------------------------------------------------------------------------------------------------ one task's help

/** What a task is given when it may be helped (`TaskOptions.paid`). */
export interface PaidHelpFor {
  lane: PaidLane;
  /** The goal an unattended run works for: its spending is counted under the goal, once for all its runs. */
  goal?: string;
}

export interface PaidHelpOptions extends PaidHelpFor {
  sessionId: string;
  /** What he asked for: the first message of the task, also when it is carried on. */
  request: string;
  /** What each of the two models may cost in this task, in USD. */
  capUsd: number;
  /** He switched on Deep code or Ultra code: a very hard task, whatever its plan looks like. */
  hard: boolean;
  /** The task's notices for him; one line of them is written here and kept up to date. */
  notices: string[];
  /** Older results shortened and older pictures dropped, as for every model. */
  shorten: (messages: ChatMessage[]) => ChatMessage[];
  signal?: AbortSignal;
  now?: () => number;
}

/** The task at one turn of its loop. */
export interface PaidMoment {
  steps: readonly StepRecord[];
  plan?: Plan;
  /** His own words in this task. */
  said: string;
  /** The code tools are loaded. */
  coding: boolean;
  /** Progress checks in a row without progress. */
  circles: number;
  /** What the answer was just sent back for, when it was. */
  sentBack?: string;
  system: string;
  tools: () => ToolSpec[];
  messages: ChatMessage[];
  /** How many of them belong to the conversation before this task. */
  earlier: number;
}

export interface PaidHelp {
  /** The next reply of the task: from a paid model where it is needed, from the free ones otherwise. */
  reply(m: PaidMoment, free: () => Promise<ModelResponse>): Promise<ModelResponse>;
  /** What the help cost in this task so far. */
  readonly usd: number;
}

const TOLD: Record<Why, string> = {
  checks: "its checks kept failing", circles: "it made no progress", answer: "its answer was not good enough",
  "free-down": "no free model answered", asked: "you asked for it",
};
const STOPPED: Record<LaneClosed, string> = {
  off: "no Claude key was set, or it was switched off",
  credit: "the Claude credit was used up",
  "console-limit": "the limit you set at Claude was reached",
  lifetime: "the lifetime limit was reached",
  day: "today's limit was reached",
  task: "this task's limit was reached",
  count: "the count of what was spent could not be read",
  busy: "Claude was busy or could not be reached",
  model: "your key does not have that model",
  declined: "Claude did not take the request",
};
const nobodyFree = (e: unknown) => e instanceof ModelError && (e.kind === "ALL_PROVIDERS_FAILED" || e.kind === "NO_PROVIDER");
const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

export function createPaidHelp(o: PaidHelpOptions): PaidHelp {
  const now = o.now ?? Date.now;
  // The same task after a restart, or after "continue", has the same name, so it gets no second limit.
  const task = o.goal ?? `t-${createHash("sha256").update(`${o.sessionId}\n${dayOf(now())}\n${o.request}`).digest("hex").slice(0, 16)}`;
  const attended = o.goal === undefined;

  // --- who is asked ---
  let stint: { helper: ClaudeHelper; calls: number; rounds: number } | undefined; // while checks fail
  let hopeless = false; // the best model had its chance too
  let few: { why: "circles" | "answer"; left: number } | undefined;
  const had = new Set<Why>();
  let downs = 0;
  const hard = (m: PaidMoment) => o.hard || planLevel(m.plan) === 3;

  const forChecks = (rounds: number): ClaudeHelper | undefined => {
    if (rounds < ROUNDS) { stint = undefined; return undefined; }
    if (hopeless) return undefined;
    stint ??= { helper: "sonnet", calls: 0, rounds };
    const usedUp = () => { const why = o.lane.closed(stint!.helper, task); return why === "task" || (why === "model" && stint!.helper === "sonnet"); };
    if ((stint.calls >= CHANCE && rounds - stint.rounds >= ROUNDS) || usedUp()) {
      if (stint.helper === "opus") { hopeless = stint.calls >= CHANCE; return hopeless ? undefined : "opus"; }
      stint = { helper: "opus", calls: 0, rounds };
    }
    return stint.helper;
  };

  const need = (m: PaidMoment): { helper: ClaudeHelper; why: Why } | undefined => {
    if (attended) {
      const named = wish(m.said);
      if (named === "none") return undefined;
      if (named) return { helper: named, why: "asked" };
    }
    const helper = forChecks(failedRounds(m.steps));
    if (helper) return { helper, why: "checks" };
    if (!attended) return undefined;
    if (few && few.left <= 0) few = undefined;
    if (!few && hard(m)) {
      const why = m.circles >= 2 ? "circles" : m.sentBack === "my answer" || m.sentBack === "the file you asked for" ? "answer" : undefined;
      if (why && !had.has(why)) few = { why, left: FEW_CALLS };
    }
    return few ? { helper: "sonnet", why: few.why } : undefined;
  };

  // --- what it is sent ---
  // The beginning of the conversation stays the same from call to call, so Claude reads it from its cache for a twentieth of the
  // price: what was sent once is sent again unchanged, and only the new messages are added.
  let view: { key: string; from: readonly ChatMessage[]; sent: ChatMessage[]; at: number } | undefined;
  const compose = (helper: ClaudeHelper, system: string, tools: ToolSpec[], m: PaidMoment): ChatMessage[] => {
    const key = JSON.stringify([helper, system, tools]);
    const v = view;
    if (v && v.key === key && now() - v.at < CACHE_MS && v.from.length <= m.messages.length && v.from.every((x, i) => x === m.messages[i])) {
      const sent = [...v.sent, ...cut(m.messages.slice(v.from.length))];
      if (bytesOf(sent) <= MOST_BYTES) { view = { key, from: m.messages, sent, at: now() }; return sent; }
    }
    const ours = cut(o.shorten(m.messages.slice(m.earlier)));
    const whole = [...endOf(m.messages.slice(0, m.earlier)), ...ours];
    const sent = bytesOf(whole) > FRESH_BYTES ? gist(ours, m.plan) : whole;
    view = { key, from: m.messages, sent, at: now() };
    return sent;
  };

  // --- what he is told ---
  let calls = 0;
  let usd = 0;
  const who = new Set<ClaudeHelper>();
  const reasons = new Set<Why>();
  let line: number | undefined;
  const say = (text: string) => { if (line === undefined) line = o.notices.push(text) - 1; else o.notices[line] = text; };
  const tell = (stopped?: LaneClosed) => say(
    `${[...who].map((h) => CLAUDE_HELPERS[h].name).join(" and ")} helped with this task (${[...reasons].map((w) => TOLD[w]).join("; ")}): ${calls} call${calls === 1 ? "" : "s"}, ` +
    `${usd < 0.005 ? "less than $0.01" : `$${usd.toFixed(2)}`} of your Claude credit.${stopped ? ` Then ${STOPPED[stopped]}, so the free models went on.` : ""}`);

  const ask = async (helper: ClaudeHelper, why: Why, m: PaidMoment): Promise<ModelResponse | undefined> => {
    if (!o.lane.closed(helper, task)) {
      const system = `${m.system}\n\n${brief(why)}`;
      const tools = m.tools();
      const r = await o.lane.ask({ helper, task, capUsd: o.capUsd, why, system, tools, messages: compose(helper, system, tools, m), effort: why === "free-down" ? "low" : "medium", sessionId: o.sessionId, ...(o.signal ? { signal: o.signal } : {}) });
      if (r) {
        calls += 1;
        usd += r.costUsd;
        who.add(helper);
        reasons.add(why);
        had.add(why);
        if (why === "checks" && stint) stint.calls += 1;
        if (few && why === few.why) few.left -= 1;
        tell();
        return r;
      }
    }
    const closed = o.lane.closed(helper, task);
    if (closed && calls > 0) tell(closed);
    else if (closed && why === "asked") say(`You asked for ${CLAUDE_HELPERS[helper].name}, but ${STOPPED[closed]}, so the free models did the work.`);
    return undefined;
  };

  return {
    get usd() { return usd; },
    async reply(m, free) {
      const want = need(m);
      const r = want && await ask(want.helper, want.why, m);
      if (r) return r;
      try {
        return await free();
      } catch (e) {
        const work = m.coding || hard(m) || m.steps.some((s) => writesSource(s) || (s.ok && s.tool === "site_build"));
        if (!attended || !nobodyFree(e) || !work || downs >= FEW_CALLS || declinesHelp(m.said)) throw e;
        const saved = await ask("sonnet", "free-down", m);
        if (!saved) throw e;
        downs += 1;
        return saved;
      }
    },
  };
}
