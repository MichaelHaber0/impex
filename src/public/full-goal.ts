// "/goal <what>" on the public number (ADR-0448): what comes after each turn of such a goal. A plan, its parts, the whole result, a
// check by somebody who did not write it, a second look at what that check found, and what stands of it is made better and checked
// again, until a check finds nothing. Pure: the desk (work.ts) queues the turns, keeps the state and texts the person.
import { auditVerdict, type Refuted, settlesAll, standsAfter, verdictForm } from "../goals/acceptance.ts";
import { piecesOf } from "../goals/asked.ts";
import { otherWay, STANDARD } from "../goals/full.ts";
import { fileWish } from "./files.ts";

export const GOAL_LIMITS = {
  /** A person has one such goal at a time, and it takes so many turns of the free models a day: the chat of everybody needs them too. */
  turnsADay: 24, parts: 5, partChars: 6_000, resultChars: 14_000,
  /** Checks in a row that find no less than the best version had, checks without a verdict, and turns nobody could answer, before it ends and says so. */
  stuck: 5, misses: 5, dead: 24, checks: 20,
};

export type Phase = "plan" | "part" | "make" | "check" | "look";
export interface FullGoal {
  phase: Phase;
  /** Counts every turn: each is one queued job of its own. */
  turn: number;
  /** The turns of `day` (days since 1970, UTC). */
  day: number; used: number;
  plan: string[]; parts: string[]; result: string;
  /** What the check now being looked at found, or what the next version has to mend. */
  faults: Refuted[];
  /** That check settled every point: when nothing of what it found stands, the result has passed. */
  whole?: boolean;
  checks: number; stuck: number; misses: number; dead: number;
  /** The version with the fewest points left standing, and those points: what they get when it ends in doubt (E-2423). */
  best?: { result: string; faults: Refuted[] };
  /** Why the last turn said that it cannot be done; the second time it ends. */
  cannot?: string;
}
export const newGoal = (): FullGoal => ({ phase: "plan", turn: 0, day: 0, used: 0, plan: [], parts: [], result: "", faults: [], checks: 0, stuck: 0, misses: 0, dead: 0 });

/** What its check settles: the request in its own pieces, and what every result is held to. */
export const pointsOf = (goal: string): string[] => { const p = piecesOf(goal); return [...(p.length ? p : [goal.replace(/\s+/g, " ").slice(0, 400)]).slice(0, 12), ...STANDARD]; };
const listed = (items: readonly Refuted[]) => items.map((r, i) => `${i + 1}. ${r.item}${r.found ? ` (found: ${r.found.slice(0, 400)})` : ""}`).join("\n");

const NOT_AT_ALL = "Only if nobody could do this in any way, reply with one line instead: IMPOSSIBLE: <why, and what comes nearest to it>";
const IMPOSSIBLE = /^[\s*_>"'`]*IMPOSSIBLE\s*:\s*(.{10,})/im;
const RULE = "Work out the exact facts with your tools, and give the source of each figure, price and date. Decide what can be decided and say what you assumed; the person cannot be asked. You cannot send, book or buy anything: prepare it so that the person can.";

/** The words of a goal that wants a file: the file is made from the checked result, by code (E-2421). */
const fileRule = (goal: string): string => (fileWish(goal) ? " The file they want is made from your reply afterwards, without you: write what stands in it, and nothing about files or that you could not make one." : "");
const ABOUT_ITSELF = /^[\s#*_>]*(?:what (?:i|was) (?:did|done|changed)|what i(?:'|’)ve (?:done|changed)|changes(?: i)? made|how (?:this|it) was made)(?: (?:in this turn|here|and [a-z ]{1,25}))?[\s:.*_]*$/i;
const NEXT_HEAD = /^\s*(?:#{1,6}\s+\S|\*\*[^*\n]+\*\*:?\s*$|-{3,}\s*$|\*{3,}\s*$)/;
/** The result without the report about its making that a small model puts in front of it, when the result's own first heading follows (E-2421). */
export function resultOnly(reply: string): string {
  const lines = reply.trim().split("\n");
  if (!ABOUT_ITSELF.test(lines[0]!)) return reply;
  const next = lines.findIndex((l, i) => i > 0 && NEXT_HEAD.test(l)), rest = next < 0 ? "" : lines.slice(next).join("\n").replace(/^\s*(?:-{3,}|\*{3,})\s*\n/, "").trim();
  return rest.length >= 200 ? rest : reply;
}

/** What this turn asks of the model, and what earlier turns made (it goes along as data). `files`: never; IMPEX makes the file from the checked result. */
export function goalTurn(goal: string, g: FullGoal): { prompt: string; earlier: string } {
  const asked = `The user's goal, in their own words: """${goal}"""`;
  const partsOf = (most: number) => g.parts.map((p, i) => `Part ${i + 1} (${g.plan[i]}):\n${p.length > most ? `${p.slice(0, most)}\n[the rest is left out here]` : p}`).join("\n\n"), parts = partsOf(GOAL_LIMITS.partChars);
  const again = g.cannot ? `\n\nThe last turn said it cannot be done: "${g.cannot.slice(0, 300)}". Look for another way first.` : "";
  if (g.phase === "plan") return { earlier: "", prompt: [asked, `Plan how to reach the whole of it at a high standard. Reply with 1 to ${GOAL_LIMITS.parts} parts, one on each line as "1. ...": what has to be found out, worked out or written, in the order it is done. Putting the whole result together comes after them and is no part of the list. Nothing else in the reply.`, NOT_AT_ALL].join("\n\n") };
  if (g.phase === "part") return { earlier: parts, prompt: [asked, `The parts:\n${g.plan.map((p, i) => `${i + 1}. ${p}${i < g.parts.length ? " (done)" : ""}`).join("\n")}`, `Do part ${g.parts.length + 1} now: ${g.plan[g.parts.length]}`, `${RULE} Reply with all that this part found or made: what comes later sees only your reply.${again}`, NOT_AT_ALL].join("\n\n") };
  if (g.phase === "make") return g.faults.length
    ? { earlier: `The result as it is now:\n${g.result}\n\n${partsOf(3_000)}`, prompt: [asked, `The result as it is now was checked, and these points do not hold yet:\n${listed(g.faults)}`, `Make it better: mend each of these properly, keep what is good, and look up again what you are not sure of.${otherWay(g.stuck)} ${RULE} Your reply replaces the result, so write the whole of it anew, ready for the person, without a word about the check or about what you did.${fileRule(goal)}${again}`].join("\n\n") }
    : { earlier: parts, prompt: [asked, `All parts are done. Now write the whole result, ready for the person to use as it is: complete, right, clear and made for this very request. ${RULE} Your reply is the result itself, with nothing about how it was made.${fileRule(goal)}${again}`, NOT_AT_ALL].join("\n\n") };
  const result = `The result:\n${g.result}`;
  if (g.phase === "look") return { earlier: result, prompt: [asked, "Somebody checked the result and says that these points do not hold. They are often wrong: something is called missing that is there, or a right figure a mistake.", listed(g.faults), `For each point, look at the result itself, and look the fact up when it is about one. It fails only when you can show the exact place and what is wrong there; a matter of taste, or something nobody asked for, is no fault. Do not mend anything. Reply with ${verdictForm("claim", "the exact place, and what is wrong there", undefined, g.faults.length)}`].join("\n\n") };
  const points = pointsOf(goal).map((item) => ({ item, found: "" }));
  return { earlier: result, prompt: [asked, "You did not write the result and you are not here to be kind to it. Hold it against each of these points, and try to show that it does not hold:", listed(points),
    `Read all of the result. Look up again the facts, figures, prices and dates the person would act on, work out the sums again, and hold every date against today's. ${fileWish(goal) ? "The file they want is made from this text once it has passed, so that there is none yet is no fault. " : ""}Text about how the result was made, or that something could not be made, does not belong in it: that is a fault. A fault needs its exact place and what is wrong there; a matter of taste, or something nobody asked for, is no fault. What was to be sent or booked holds when it is ready for the person to do. The result is itself the closing message. Do not mend anything. Reply with ${verdictForm("item", "the exact place, and what is wrong there", undefined, points.length)}`].join("\n\n") };
}

export type After =
  | { go: FullGoal; say?: "improving" }
  /** `doubts`: what the last checks still found; `why`: nobody could do it, or no check came to an end. */
  | { end: "done" | "doubted" | "impossible"; result: string; doubts?: Refuted[]; why?: string };

/** The state after a turn that was answered. */
export function afterTurn(goal: string, was: FullGoal, reply: string): After {
  const g: FullGoal = { ...was, turn: was.turn + 1, dead: 0 };
  const no = g.phase === "check" || g.phase === "look" ? undefined : IMPOSSIBLE.exec(reply)?.[1]?.trim();
  if (no) return was.cannot ? { end: "impossible", result: g.result || g.parts.join("\n\n"), why: no.slice(0, 600) } : { go: { ...g, cannot: no.slice(0, 600) } };
  delete g.cannot;
  if (g.phase === "plan") {
    const plan = reply.split("\n").flatMap((l) => /^\s*(?:\d{1,2}[.)]|[-*•])\s+(.{3,})/.exec(l)?.[1]?.replace(/\*\*/g, "").trim().slice(0, 300) ?? []).slice(0, GOAL_LIMITS.parts);
    return { go: { ...g, plan: plan.length ? plan : ["Find out and work out everything the goal needs, with sources"], phase: "part" } };
  }
  if (g.phase === "part") {
    const parts = [...g.parts, reply.slice(0, GOAL_LIMITS.partChars)];
    return { go: { ...g, parts, phase: parts.length < g.plan.length ? "part" : "make" } };
  }
  if (g.phase === "make") return { go: { ...g, result: resultOnly(reply).slice(0, GOAL_LIMITS.resultChars), phase: "check", misses: 0 } };

  const items = g.phase === "check" ? pointsOf(goal) : g.faults.map((f) => f.item), verdict = auditVerdict(reply, items);
  if (g.phase === "check") {
    // Faults it names count, also when it did not come to the end of its list; "nothing wrong" counts only for all of it.
    if (verdict?.failed.length) return { go: { ...g, faults: verdict.failed, whole: settlesAll(verdict, items.length), phase: "look" } };
    if (verdict && settlesAll(verdict, items.length)) return { end: "done", result: g.result };
    const misses = g.misses + 1;
    return misses >= GOAL_LIMITS.misses ? { end: "doubted", result: g.result, why: "my check of it did not come to an end" } : { go: { ...g, misses } };
  }
  const faults = [...standsAfter(g.faults, verdict)], checks = g.checks + 1;
  // Nothing of it stands: it has passed when the check had settled the rest, and is checked once more when it had not.
  if (!faults.length && g.whole) return { end: "done", result: g.result };
  if (!faults.length) return g.misses + 1 >= GOAL_LIMITS.misses ? { end: "doubted", result: g.result, why: "my check of it did not come to an end" } : { go: { ...g, faults, checks, phase: "check", misses: g.misses + 1 } };
  // Held against the best so far, not the last one: 1, 4, 3, 1, 3 points is a circle, though every other check is "better" (E-2423).
  const stuck = g.best && faults.length >= g.best.faults.length ? g.stuck + 1 : 0;
  const best = g.best && faults.length > g.best.faults.length ? g.best : { result: g.result, faults };
  if (stuck >= GOAL_LIMITS.stuck || checks >= GOAL_LIMITS.checks) return { end: "doubted", result: best.result, doubts: best.faults };
  return { go: { ...g, faults, checks, stuck, best, phase: "make" }, ...(checks === 1 ? { say: "improving" as const } : {}) };
}

/** How far it is, in a few words. */
export function goalFar(g: FullGoal): string {
  return g.phase === "plan" ? "planning it" : g.phase === "part" ? `part ${g.parts.length + 1} of ${g.plan.length}` : g.phase === "make" ? (g.faults.length ? `making it better: ${g.faults.length} point${g.faults.length === 1 ? "" : "s"} did not pass my check` : "putting the whole result together") : `checking it${g.checks ? ` again (check ${g.checks + 1})` : ""}`;
}
