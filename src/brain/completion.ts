// The completion controller (ADR-0125): the one place that decides whether a task ends "done" or "incomplete".
// Deterministic, outside the model: it reads the runtime's facts (the plan, the step records' evidence, the gates)
// and never the model's account of itself. Every reason it gives is recorded on the task, so a task that did not end
// "done" says why, and a test can hold each rule on its own.
import { looksUp, OPEN_STATUSES, satisfied, uncoveredRequirements, type Plan, type PlanStep } from "./plan.ts";

export type IncompleteReason =
  | "open_steps" // a plan step is pending or in progress
  | "steps_failed_or_skipped" // a plan step was given up (a reason is recorded, but the work was not done)
  | "replacement_unfinished" // a superseded step's replacements are not all done
  | "requirement_uncovered" // a requirement of the objective has no done step
  | "action_unconfirmed" // an action that must not run twice has an unknown or failed outcome
  | "answer_unverified" // the answer failed a deterministic evidence check
  | "evidence" // the step records contradict "done" (ADR-0094: unsettled actions, unverified code, a false claim)
  | "no_answer" // refused or empty final turn
  | "cut_off" // the reply was cut off at the length limit
  | "app_unchecked" // IMPEX's own app changed and ui_check did not pass
  | "deep_unverified" // deep code's stricter gate did not pass
  | "deliverable_incomplete"; // a requested file or program was not made, or still has placeholder text (ADR-0206)

export interface CompletionFacts {
  plan?: Plan;
  /** The request in its own words, to tell a step it names from one the model added. */
  objective?: string;
  /** The request dictated its message or reminder, and a tool did it (`dictatedActionDone`). */
  dictatedDone?: boolean;
  /** He asked for a number of shops or sites, and the answer gives that many that were read (`enoughPlaces`). */
  placesDone?: boolean;
  /** An action with noReplay ran and did not confirm its outcome. */
  unconfirmedAction: boolean;
  /** The deterministic answer check (sources, claims) found a problem. */
  answerProblem: boolean;
  /** taskEvidence(...).ok */
  evidenceOk: boolean;
  /** The final turn has an answer (not refused, not empty). */
  answered: boolean;
  cutOff: boolean;
  appChecked: boolean;
  /** Only for deep code tasks: its gate passed. */
  deepOk?: boolean;
  /** Every requested deliverable (ADR-0206) was made and is not a placeholder; absent when none was requested. */
  deliverableOk?: boolean;
}

/** Planned for a case that may not come up: "Fix the remaining errors, if any", "Update the README (optional)". */
const ONLY_IF = /\b(?:if|where|when) (?:needed|necessary|required|any|applicable)\b|\bas (?:needed|necessary)\b|\(optional\)|^\W*(?:\d+[.)]\s*)?optional(?:ly)?\b|\boptional(?:ly)?\W*$/i;
/**
 * A step that only looks at IMPEX's own work once more (E-2923): "Verify the schedule runs at 7am", "Test the message format". Models
 * plan one by habit and then skip it; where his request asked for no check, nothing he asked for is missing, and whether the
 * work is proven stays the evidence's question (a changed program without a passed check is unfinished whatever the plan
 * says). The thing looked at stands right behind the word and is one that only IMPEX makes: a schedule, a reminder, a message's
 * format. An account, an address, a domain, opening hours or an invoice are verified in the world: that is his errand, and so is
 * what the result must be ("Make sure the phone number stays visible"). Nor a word to somebody or a step that also does something.
 */
const CHECK = "verify|validate|test|double[- ]check|re-?check";
const OWN_WORK = new RegExp(`^\\W*(?:\\d+[.)]\\s*)?(?:(?:${CHECK})\\s+(?:and\\s+)?)+(?:that\\s+)?(?:(?:the|its|this|new|weekday|daily|weekly|hourly|monthly)\\s+){0,2}` +
  "(?:schedule|cron|reminder|alarm|(?:scheduled|recurring|weekday|daily|weekly|hourly|monthly)\\s+(?:job|task|message|run)|(?:first|next|test|dry)\\s+run|(?:[\\w-]+\\s+)?(?:message|answer|output)\\s+format)\\b", "i");
const BEGINS_WITH_CHECK = new RegExp(`^\\W*(?:\\d+[.)]\\s*)?(?:${CHECK})\\b`, "i");
const DOES_MORE = new RegExp(`\\b(?:with|by|via)\\b|(?:\\s(?:and|then|plus)\\s|[,;&+]\\s*)(?!(?:and\\s+)?(?:${CHECK}|that|whether|if)\\b)`, "i");
/** His request speaks of a check in any way, or hangs on a condition: then a skipped one is his request left undone. Read widely on purpose. */
const SPEAKS_OF_CHECK = /\b(?:tests?|tested|testing|verif\w*|check\w*|confirm\w*|validat\w*|make sure|ensur\w*|prov(?:e|es|en|ing)|proof|review\w*|inspect\w*|try (?:it|them|this|that)|works?|working|if|unless|only when|as long as|provided|otherwise)\b/i;
/** The step's own title names the case it was planned for, a change to the code or a file: "Verify and restart (if code changed)". */
const IN_A_CASE = /\((?:[^()]*\s)?(?:if|unless|only when)\s(?:[^()]*\s)?(?:changed|edited|modified)\b[^()]*\)/i;
/**
 * Keeping the work in version control, which coding models plan by habit: every part of the title is about that and about nothing
 * else (E-1774). "Push the changes live", "Create a PR list of local journalists" and "Open a branch account" are work.
 */
const IN_GIT = /^(?:(?:git\s+)?(?:commit|push)(?:\s+(?:the|all|my|these))*(?:\s+(?:changes?|code|work|fix(?:es)?|files?|edits?|commits?|branch))?|(?:open|create|make|raise)(?:\s+(?:a|the|new|draft|feature|git))*\s+(?:pull\s+request|pr|branch)|git\s+(?:init|add|status|tag)\b.*)(?:\s+(?:to|in|on)\s+(?:the\s+)?(?:git\w*|origin|remote|repo(?:sitory)?|branch|main|master|version\s+control))?(?:\s+(?:for|with)\s+(?:the|these|this|my)\s+(?:changes?|fix(?:es)?|work|code|edits?))?$/i;
const keepsInGit = (title: string): boolean => {
  const parts = title.replace(/^\W*(?:\d+[.)]\s*)?/, "").replace(/\W+$/, "").split(/[,;&+]|\b(?:and|then|finally)\b/i).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => IN_GIT.test(p));
};
/** Something others see online: there the push the model gave up may be the step that would have changed it. */
const ONLINE = /\b(?:web\s?(?:sites?|pages?|shop)|sites?|home\s?page|landing page|online|live|blog|deploy\w*|publish\w*|production|server|hosting|hosted|domain)\b/i;
const NAMES_GIT = /\b(?:git\w*|commit\w*|push\w*|branch\w*|pull requests?|prs?|merge\w*|repo(?:s|sitory|sitories)?|version control|release\w*)\b/i;

/** "Best Buy" and "bestbuy" are one name. */
const squeezed = (t: string): string => t.toLowerCase().replace(/[^a-z0-9&]/g, "");
/** He named this shop: in full, by its first two words ("Micro Center Dallas"), or by a first word that stands in his order and is no everyday word. */
const PLAIN_FIRST = /^(?:pi|price|tell|shop|store|online|compare|cheapest|best|micro|home|office|big|whole|old|dollar|family|general|the|my|new|first|one)$/i;
const namedIn = (objective: string, place: string): boolean => {
  const all = squeezed(objective), w = place.split(" ");
  return all.includes(squeezed(place)) || (w.length > 2 && all.includes(squeezed(w.slice(0, 2).join(" ")))) || (w.length > 1 && !PLAIN_FIRST.test(w[0]!) && objective.toLowerCase().split(/[^a-z0-9&]+/).includes(squeezed(w[0]!)));
};
/** A look-up step at a place: what it seeks, and where ("Get price", "Micro"). */
const AT_PLACE = /^(.*?)\s+(?:at|from|on)\s+([A-Z][\w&'’-]*(?: [A-Z][\w&'’-]*)*)/;
const COUNTS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const PLACES = /\b(two|three|four|five|six|seven|eight|nine|ten|(?<![\d.])[2-9]|10)\s+(?:[\w-]+\s+){0,2}?(?:shops?|stores?|sites?|websites?|retailers?|sellers?|suppliers?|vendors?)\b/gi;
const PRICE = /\b(?:pric\w*|costs?|cheap\w*)\b/i;
const MONEY = /[$€£]\s?\d|\b\d[\d.,]*\s?[€£$]|\b(?:usd|eur|gbp)\s?\d|\b\d[\d.,]*\s?(?:dollars?|usd|euros?|eur|pounds?|gbp)\b/i;
const FINDS_SHOPS = /^(?:google|bing|duckduckgo|yahoo|brave|ecosia|startpage)\./;
/** One name per shop: "shop.sparkfun.com" is sparkfun.com. */
const shopOf = (url: unknown): string | undefined => {
  try {
    const parts = new URL(String(url)).hostname.toLowerCase().split("."), keep = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3 ? 3 : 2, name = parts.slice(-keep).join(".");
    return FINDS_SHOPS.test(name) ? undefined : name;
  } catch { return undefined; }
};
/**
 * "Compare the price at three online shops": the answer gives that many different ones, each on a line with an amount of money and a link to a
 * shop this task really read. Counted from the step records, so two shops are never "three". Only for prices: nothing else can be counted so surely.
 */
export function enoughPlaces(objective: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input?: unknown }>, answer: string): boolean {
  const asked = [...objective.matchAll(PLACES)].map((m) => COUNTS[m[1]!.toLowerCase()] ?? Number(m[1]));
  if (asked.length !== 1 || !PRICE.test(objective)) return false;
  const read = new Set(steps.filter((s) => s.ok && (s.tool === "fetch_url" || s.tool === "research_read")).map((s) => shopOf((s.input as { url?: unknown } | undefined)?.url)));
  const given = new Set<string>();
  for (const line of answer.split("\n")) {
    const links = line.match(/https?:\/\/[^\s|)\]>"]+/g) ?? [], shop = links.length === 1 ? shopOf(links[0]) : undefined;
    if (shop && read.has(shop) && MONEY.test(line.replace(links[0]!, " "))) given.add(shop);
  }
  return given.size >= asked[0]!;
}

/**
 * The plan steps given up with work left undone. Not among them (E-1590): a step the model skipped because the case it was
 * planned for did not come up, a commit or push in a request that names no version control, and a skipped check of its own
 * work that he did not ask for (E-2923); and a look-up, skipped or
 * failed, before a message or reminder he dictated and a tool then did (E-1607). A requirement of the request and any other
 * step that was tried and failed always count. Nor a shop or site only the model had picked, once others gave the number he asked for (E-2024).
 */
export function givenUp(plan: Plan | undefined, objective: string | undefined, dictatedDone = false, placesDone = false): PlanStep[] {
  /** Only the model had picked this shop, and another step that sought the same elsewhere is done. */
  const ownPick = (title: string) => {
    const [, seeks, place] = AT_PLACE.exec(title) ?? [];
    return place !== undefined && !namedIn(objective ?? "", place) && (plan?.steps ?? []).some((s) => s.status === "done" && AT_PLACE.exec(s.title)?.[1]?.toLowerCase() === seeks!.toLowerCase());
  };
  const notNeeded = (s: PlanStep) => !s.req?.length && looksUp(s.title) && (dictatedDone || (placesDone && ownPick(s.title)));
  const unasked = (title: string) => objective !== undefined && !NAMES_GIT.test(objective) && keepsInGit(title) && !(/\b(?:push|pull request|pr)\b/i.test(title) && ONLINE.test(objective));
  const inItsCase = (title: string) => BEGINS_WITH_CHECK.test(title) && IN_A_CASE.test(title) && !DOES_MORE.test(title.replace(/\([^()]*\)/g, "").replace(/\band restart\b|\bwith self_check\b/i, ""));
  const ownCheck = (title: string) => inItsCase(title) || (OWN_WORK.test(title) && objective !== undefined && !SPEAKS_OF_CHECK.test(objective) && !DOES_MORE.test(title));
  const nothingLost = (s: PlanStep) => !s.req?.length && (ONLY_IF.test(s.title) || unasked(s.title) || ownCheck(s.title));
  return (plan?.steps ?? []).filter((s) => (s.status === "failed" || (s.status === "skipped" && !nothingLost(s))) && !notNeeded(s));
}

export interface Completion {
  done: boolean;
  reasons: IncompleteReason[];
}

export function decideCompletion(f: CompletionFacts): Completion {
  const reasons: IncompleteReason[] = [];
  const steps = f.plan?.steps ?? [];
  if (steps.some((s) => OPEN_STATUSES.has(s.status))) reasons.push("open_steps");
  if (givenUp(f.plan, f.objective, f.dictatedDone, f.placesDone).length) reasons.push("steps_failed_or_skipped");
  if (f.plan && steps.some((s) => s.status === "superseded" && !satisfied(f.plan!, s.title))) reasons.push("replacement_unfinished");
  if (uncoveredRequirements(f.plan).length) reasons.push("requirement_uncovered");
  if (f.unconfirmedAction) reasons.push("action_unconfirmed");
  if (f.answerProblem) reasons.push("answer_unverified");
  if (!f.evidenceOk) reasons.push("evidence");
  if (!f.answered) reasons.push("no_answer");
  if (f.cutOff) reasons.push("cut_off");
  if (!f.appChecked) reasons.push("app_unchecked");
  if (f.deepOk === false) reasons.push("deep_unverified");
  if (f.deliverableOk === false) reasons.push("deliverable_incomplete");
  return { done: reasons.length === 0, reasons };
}
