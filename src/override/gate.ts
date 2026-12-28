// Full access inside a task (ADR-0404). While it is open his request runs without a question, and what would have been refused
// becomes one question that says what speaks against it. Three things go exactly as they would without it: a step that moves
// money, a step that touches stored secrets, and everything held by a control he cannot set aside here (the emergency stop).
// Whether it is open is asked of the code that heard the word (safeword.ts), never of a model or of anything a task has read.
import { actionsOf, type Hold } from "../directives/store.ts";
import { ACTION_NOUN_NEXT, askedFor } from "../governor-asked.ts";
import { touchesSecrets } from "../governor-refusals.ts";
import { callIsUsersOwn, type Verdict } from "../governor.ts";
import type { Risk, Tool } from "../tools/registry.ts";

/** Full access as one task of his sees it. */
export interface FullAccessTask {
  /** Said within the last hour or during this task; until the task ends or he closes it. */
  open(): boolean;
  /** Opened by his safeword, not only by the no-guardrails setting (ADR-0478), which leaves IMPEX's own safety code shut. Not there: by the word. */
  byWord?(): boolean;
  /** For the record: a step that ran although a rule or a doubt stood against it. */
  letThrough(tool: string, what: string): void;
}

const SPENDS = /(?:^|_)(?:pay|payments?|payouts?|purchase|buy|checkout|charge|refund|donate|withdraw|transfer|subscri(?:be|ptions?)|upgrade|billing|place_?order|top_?up|renew)(?:_|$)/;
const PAY_CONTROL = /\b(?:pay|payment|buy|purchase|order|check ?out|transfer|withdraw|subscribe|donate|renew|upgrade|top up)\b/i;
const PAY_VERBS: ReadonlySet<string> = new Set(["pay", "buy", "purchase", "order", "reorder", "book", "transfer", "subscribe", "donate", "renew", "checkout", "upgrade", "withdraw", "tip"]);
/** Tools that work a screen without saying what the control under the pointer is. */
const ON_SCREEN = /^(?:keyboard|mouse|screen_act)$/;

/** Does this step move money, change what limits it, or may it be the click that does? On a screen his own words decide it: a purchase he asked for. */
function movesMoney(tool: Tool<any>, input: unknown, risk: Risk, userText: string): boolean {
  if (risk === "read_only") return false;
  try { if (tool.guardsMoney?.(input)) return true; } catch { return true; }
  const name = tool.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (SPENDS.test(name) || actionsOf({ tool: tool.name, input, risk }).has("spending")) return true;
  const ui = tool.interaction;
  if (!ui && !ON_SCREEN.test(tool.name)) return false;
  if (askedFor(userText, PAY_VERBS, ACTION_NOUN_NEXT)) return true;
  let labels: readonly string[] | undefined = [];
  try { labels = ui?.labelsOf && input && typeof input === "object" ? ui.labelsOf(input as never) : []; } catch { return true; }
  if (!labels) return true; // nobody can tell what it would press
  const fields = Object.entries((input ?? {}) as Record<string, unknown>);
  const named = fields.filter(([k, v]) => typeof v === "string" && (k === "name" || ui?.descriptive.includes(k))).map(([, v]) => v as string);
  return [...labels, ...named].some((l) => PAY_CONTROL.test(l));
}

/** Open by his word: only that reaches IMPEX's own safety code and what he has switched off. */
export const openByWord = (access: FullAccessTask | undefined): boolean => access?.open() === true && access.byWord?.() !== false;

/** A step full access changes nothing about: every question, rule and refusal stays as it is without it. */
export const staysShut = (tool: Tool<any>, input: unknown, risk: Risk, userText: string): boolean =>
  movesMoney(tool, input, risk, userText) || touchesSecrets(tool, input, risk);

export interface StepBefore {
  tool: Tool<any>;
  input: unknown;
  tainted: boolean;
  /** Text from outside stands in the conversation before this request: his "go on" may mean what a page said. */
  heardOutside?: boolean;
  userText: string;
  /** What holds it, what asks for his yes, and what the governor says at the level "full". */
  held?: Hold;
  review?: string;
  verdict: Verdict;
  /** It is the no-guardrails setting that is open, not his word: the tool itself refuses a change of the safety code, so he is not asked about one,
   *  and what IMPEX may do by itself (`fullAccessIsYes`: his level, which still decides about money) is asked as ever. */
  setting?: boolean;
  /** Rules he already said yes to in this task. */
  agreed: ReadonlySet<string>;
}

export interface StepAfter {
  held?: Hold;
  verdict: Verdict;
  /** What stood against it, when it may run all the same (for the record, and so that one yes covers the task). */
  aside?: readonly string[];
}

/**
 * IMPEX changing its own program. He asked for that with full access, so it is no question, with two exceptions: the part that holds IMPEX to
 * his rules and limits, where one yes counts for the request, and anything a text from outside may have asked for.
 */
function ownChange(s: StepBefore): { rule: string; why: string } | undefined {
  const part = s.tool.ownPart?.(s.input as never);
  if (!part) return undefined;
  if ("guard" in part) return { rule: "a change of its own guard", why: `it changes ${part.guard}, a part of my own program that holds me to your rules${s.tainted ? ", and I read outside text for this (a web page, a mail or the like)" : ""}` };
  if (s.tainted) return { rule: "a change of its own program", why: `it changes ${part.program}, a part of my own program, and I read outside text for this (a web page, a mail or the like)` };
  if (s.heardOutside) return { rule: "a change of its own program", why: `it changes ${part.program}, a part of my own program, and there is text from outside in this conversation (a web page, a mail or the like)` };
  return undefined;
}
const ONE_YES = "Your yes counts for this whole request.";

/** What happens to a step while full access is open. Only for steps that do not stay shut. */
export function withFullAccess(s: StepBefore): StepAfter {
  if (s.held && !s.held.his) return { held: s.held, verdict: s.verdict };
  if (s.verdict.decision === "deny" && !s.verdict.why) return { verdict: s.verdict };
  const own = callIsUsersOwn(s.tool, s.input, s.userText);
  const rule = s.held && (s.held.directive ? `rule ${s.held.directive.n}` : s.held.rule ? `business rule ${s.held.rule}` : "a business limit");
  // His own words name everything in it, or he said yes to this rule before in this task: no question about the rule. A click
  // carries no words, so for a screen tool only his yes counts. After outside text every step is asked about anew.
  const settled = !rule || (own && !s.tool.interaction) || (!s.tainted && s.agreed.has(rule));
  const change = own || s.setting ? undefined : ownChange(s);
  const against = [
    ...(settled ? [] : [`${s.held!.his!.replace(/[.\s]+$/, "")}.${s.tainted ? "" : ` ${ONE_YES}`}`]),
    ...(!change || (!s.tainted && s.agreed.has(change.rule)) ? [] : [`${change.why}.${s.tainted ? "" : ` ${ONE_YES}`}`]),
    ...(s.verdict.decision === "deny" ? [s.verdict.why!] : []),
  ].join(" Also: ");
  const review = s.review && s.tainted && !own ? s.review : undefined;
  const asks = s.verdict.decision === "ask" && !(s.tool.fullAccessIsYes && !s.tainted && !s.setting) ? s.verdict.reason : undefined;
  const aside = [rule, change?.rule, s.verdict.decision === "deny" ? "a doubt he was asked about" : undefined].filter((x) => x !== undefined);
  const verdict: Verdict = against ? { decision: "ask", reason: against, why: against }
    : review ?? asks ? { decision: "ask", reason: (review ?? asks)!, why: (review ?? asks)! }
    : { decision: "allow" };
  return { verdict, ...(aside.length ? { aside } : {}) };
}
