// "/goal <what>" (ADR-0448): a goal that does not end before the whole of it is done at a high standard. It is an ordinary goal of
// the same store and worker with one mark, `full`. What the mark changes is here and where the worker asks for it: no end by sessions
// or hours, a longer patience with faults, a final check that always runs and also looks at the quality of the result.
import { ownerName } from "../shared/owner.ts";

/** Tries in a row that change nothing (work sessions, or checks that find as much as the one before) before such a goal ends and says so honestly. */
export const MAX_STUCK = 12;
/** Work sessions in a row that may die with IMPEX: an update or two in a long session is no reason to give up, taking IMPEX down every hour is. */
export const MAX_INTERRUPTED_FULL = 8;

/** What every result of such a goal is held to beside the points of the request; each is an item of its final check. */
export const CLOSING_TRUE = "What the closing message says is so: each result, file, figure and date it names is really there and the same in the work itself";
export const STANDARD: readonly string[] = [
  "The facts, figures, names, prices, sums and dates in the result are right, and nothing in it is planned for a day that is already over",
  "The result is whole and ready to use as it is: no gap, no placeholder, no part that is only promised or described instead of done",
  "The result is good work of its kind: clear, well ordered, made for this very request, with nothing generic, padded or repeated",
  CLOSING_TRUE,
];

const SLASH = /^\s*\/goal(?:@\w+)?(?=\s|$)/i;
/** "Don't stop until it is finished", in his own words. Not "don't stop until 5 pm" or "until I say so". */
const NEVER_STOP = /\b(?:do\s*n['’]?t|do\s+not|never|without)\s+(?:stop(?:ping)?|quit(?:ting)?|giv(?:e|ing)\s+up|rest(?:ing)?)\s+(?:until|till|'til|before)\s+(?:(?:you|it|this|that|they|the|all|every\w*|we)\b[^.!?\n]{0,60}?\b)?(?:done|finish(?:ed)?|complet(?:e|ed)|perfect|works?|working|right)\b/i;
/** Does what he wrote ask for a goal of this kind? */
export const wantsFull = (said: string | undefined): boolean => Boolean(said && (SLASH.test(said) || NEVER_STOP.test(said)));

const CODE_WORDS = /\b(?:coding|refactor\w*|debug\w*|unit tests?|test suite|failing tests?|source code|codebase|the code\b|(?:python|node|shell|bash|powershell|typescript|javascript) (?:script|program|tool|app|package|library)s?)\b/i;
const MAKES_CODE = /\b(?:build|make|create|write|develop|program|finish|fix|code|improve|update|extend)\b([^.!?\n]{0,60}?)\b(?:bugs?|(?:web ?|mobile |desktop )?apps?|web ?sites?|web ?pages?|landing pages?|games?|programs?|software|apis?|dashboards?|browser extensions?|plug-?ins?|back-?end|front-?end|login|checkout)\b/gi;
const ABOUT_IT = /\b(?:report|lists?|plans?|posts?|articles?|essays?|schedules?|e-?mails?|letters?|guides?|notes?|reviews?|summary|ads?)\s+(?:about|on|of|for|to|that|with|from|against|comparing)\b|\b(?:compar(?:e|ing|ison)|research|about|sales on)\b/i;
/** Does he ask for work on code: a program, a site, an app, a repair (ADR-0543)? Not for a text about one. Such a goal goes on until it is done. */
export const isCodingJob = (said: string | undefined): boolean => Boolean(said && (CODE_WORDS.test(said) || [...said.matchAll(MAKES_CODE)].some((m) => !ABOUT_IT.test(m[1]!))));

/** The words after "/goal", or undefined when his message is not that command. */
export function afterSlash(text: string): string | undefined {
  const m = SLASH.exec(text) ?? /^\s*\/goals(?:@\w+)?(?=\s*$)/i.exec(text);
  return m ? text.slice(m[0].length).trim() : undefined;
}

/** "/goal finish that", "/goal the second one": what is meant stands in the conversation, so a model that sees it writes the goal. */
export const pointsBack = (words: string): boolean => {
  const first = words.toLowerCase().replace(/[^\p{L}\p{N}\s'’]/gu, " ").trim().split(/\s+/).slice(0, 4);
  return first.some((w, i) => /^(?:it|this|that|these|those|them)$/.test(w) && !/^(?:so|sure|such)$/.test(first[i - 1] ?? "") && (i < 3 || first.length < 4))
    || /\b(?:as (?:we )?(?:discussed|talked about|said)|(?:from|mentioned|described|listed) (?:above|before|earlier)|the (?:above|first|second|third|last|other) one|what (?:i|you|we) (?:just )?(?:said|wrote|discussed|talked about))\b/i.test(words);
};

/** A short name for a goal from his own words. */
export function titleFrom(words: string): string {
  const line = words.split("\n").map((l) => l.replace(/^[\s#>*•-]+/, "").trim()).find((l) => /\p{L}{2}/u.test(l)) ?? words.trim();
  const one = line.replace(/\s+/g, " ").replace(/^(?:please|pls|i want you to|i want|i need you to|can you|could you)\s+/i, "");
  const first = /^(.{12,}?[.!?])\s/.exec(one)?.[1]?.replace(/[.!?]$/, "") ?? one.replace(/[.!]$/, "");
  const cut = first.length > 70 ? first.slice(0, 70).replace(/[\s,;:(]+\S*$/, "") : first;
  return `${cut.charAt(0).toUpperCase()}${cut.slice(1)}`;
}

/** What a work session of such a goal is told beside what every goal is told. Plain words only: a word such as "scripts" here would choose its tools (E-2009). */
export const fullRules = (): string[] => [
  `${ownerName()} asked for this one to go on until the whole of it is done, at a high standard. No number of sessions ends it: give each part the time it needs and do it properly rather than quickly.`,
  `After your "done", someone who did not do the work checks every point of the request, and these too: ${STANDARD.map((s) => `(${s})`).join(" ")}. What does not hold comes back to you, so look at all of it yourself first and make it better where it is weak.`,
  "Decide what can be decided and say what you assumed. Blocked is only for something nobody but him has or may decide, when every other way was tried. If the goal cannot be reached at all, by nobody and in no way, the last line is instead:",
  "GOAL: impossible - <why, and what comes nearest to it>",
];

/** Said to the next session when the last one gave up: once it has to look for another way, the second time he is told. */
export const tryAnotherWay = (needs: string, cannot: boolean): string =>
  `\n\nThe last session ended with "${cannot ? "impossible" : "blocked"}: ${needs.replace(/\s+/g, " ").slice(0, 400)}". ${ownerName()} is not told yet. Look for another way now: another source, another tool, another order, a part that can be done without it, an assumption he can change later. Only if it still stands after you tried, end the same way again and say what you tried.`;

/** Added to what a check found when it was so before: the same repair again does not help. */
export const otherWay = (times: number): string => times < 2 ? "" : ` This is time ${times} in a row that it is no better. Do not mend it the same way again: do that part anew in another way, and look at the result as he will see it.`;

