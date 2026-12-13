// Learning from a mistake that was fixed in the same task (ADR-0258, directive 20E): what failed, why, how it was
// corrected, and what changes next time. Read from the task's step records only, never from a model's account of
// them and never from a tool's own words: the failure is a tool name and a fixed category, the fix is the tool that
// then worked. So a web page or a tool result cannot write a lesson, and a lesson cannot invent a tool.
//
// What is NOT learned, on purpose:
//  - from a task that read third-party text (tainted) or that nobody asked for (a schedule, a goal, a sub-task);
//  - from a task that did not finish (a "fix" that did not finish the job is not a fix);
//  - from a refusal (not approved, blocked address): working around a block is never the lesson;
//  - from an action that may or may not have happened, or any consequential call: "try the other way" would run it twice;
//  - a repeat of the identical call, unless the failure was plainly temporary;
//  - a "fix" that has nothing to do with the failure: another tool counts only when what it was given shares a value (a
//    name, a address, a query) with what the failed call was given. Otherwise "web_search failed, then get_weather worked"
//    would teach that get_weather is the answer to a failed search.
import type { StepRecord, TaskRecord } from "../brain/agent.ts";
import { category } from "./experience.ts";
import { isSafeLesson } from "./insights.ts";

export interface Recovery {
  when: string;
  advice: string;
  /** The four parts of the lesson, kept apart so a reader can see them (what failed / why / how corrected / what changes). */
  learned: { failed: string; why: string; corrected: string; change: string };
}

const BOOKKEEPING = new Set(["update_plan", "load_tools", "use_skill", "get_datetime"]);
const OWN_WORDS = /^(Scheduled task|Background goal)\b/;
const NEVER_LEARN_FROM = new Set(["not approved", "blocked address"]);
const TEMPORARY = new Set(["timeout", "rate-limited"]);
const NAME = /^[\w-]{1,64}$/;

const same = (a: unknown, b: unknown): boolean => {
  try { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); } catch { return false; }
};

/** The strings and numbers a call was given (3+ characters), lower-cased, plus the host of any address. */
function given(input: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 4 || input === null || input === undefined) return out;
  if (typeof input === "string" || typeof input === "number") {
    const t = String(input).toLowerCase().trim();
    if (t.length >= 3) out.add(t.slice(0, 200));
    try { const h = new URL(t).hostname.replace(/^www\./, ""); if (h) out.add(h); } catch { /* not an address */ }
  } else if (Array.isArray(input)) for (const v of input.slice(0, 20)) given(v, out, depth + 1);
  else if (typeof input === "object") for (const v of Object.values(input as Record<string, unknown>).slice(0, 20)) given(v, out, depth + 1);
  return out;
}
const related = (a: unknown, b: unknown): boolean => { const x = given(a); return [...given(b)].some((v) => x.has(v)); };

function usable(s: StepRecord, isTool: (name: string) => boolean): boolean {
  return !s.denied && NAME.test(s.tool) && !BOOKKEEPING.has(s.tool) && isTool(s.tool);
}

export function deriveRecoveries(record: TaskRecord, isTool: (name: string) => boolean = () => true): Recovery[] {
  if (record.status !== "done" || record.tainted || record.unattended || record.sessionId.startsWith("sub-") || OWN_WORDS.test(record.objective)) return [];
  const steps = record.steps;
  const out: Recovery[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < steps.length; i++) {
    const f = steps[i]!;
    if (f.ok || !usable(f, isTool) || f.unknown || f.risk === "consequential") continue;
    const why = f.rejected ? "invalid input" : category(f.output);
    if (NEVER_LEARN_FROM.has(why) || f.errorClass === "auth") continue;
    // The first later call that worked and is not bookkeeping: the same tool with other input, or another tool.
    const fix = steps.slice(i + 1).find((s) => s.ok && usable(s, isTool) && s.risk !== "consequential" && (s.tool === f.tool || related(f.input, s.input)));
    if (!fix) continue;
    let change: string;
    let corrected: string;
    if (fix.tool === f.tool) {
      if (same(fix.input, f.input)) {
        if (!TEMPORARY.has(why) && !/^HTTP 5\d\d$/.test(why)) continue;
        corrected = "the same call worked when repeated";
        change = `${why} can be temporary: try once more after a short wait before changing approach`;
      } else {
        corrected = "the same tool worked with different input";
        change = why === "invalid input" ? `check the input against the tool's description before the first call` : `if it fails with ${why}, change the input rather than repeating the call`;
      }
    } else {
      corrected = `${fix.tool} worked instead`;
      change = `use ${fix.tool} when ${f.tool} fails with ${why}`;
    }
    const key = `${f.tool}|${why}|${fix.tool}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const when = `${f.tool} fails with ${why}`;
    const advice = change.charAt(0).toUpperCase() + change.slice(1) + ".";
    if (!isSafeLesson(when, advice)) continue;
    out.push({ when, advice, learned: { failed: f.tool, why, corrected, change } });
    if (out.length >= 2) break; // a task teaches at most two things: the first mistakes are the ones that mattered
  }
  return out;
}
