// "Only humanized text" (ADR-0487): what Dive itself is about to write goes through the humanizer first (src/humanize/), when the setting is on or the
// user's words for this job ask for it. The text is changed in the list of steps before anything judges, types or checks it, so all of them see the
// same words. The user's own words, code, short answers and anything the humanizer cannot do in time without losing a fact are typed as they are.
import { HUMANIZE_WORDS } from "../shared/humanize-words.ts";
import type { Humanized } from "../humanize/humanize.ts";
import { containsCredential } from "../shared/logger.ts";
import type { Step } from "./actions.ts";

/** `secret`: the user chose Private, so the model must be one that does not train on what it gets. */
export type Humanizer = (text: string, signal: AbortSignal, secret: boolean) => Promise<Humanized>;
const FEWEST_WORDS = 12;
export const HUMAN_MS = 40_000;

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A program, a formula, a table or a command is no writing. */
function prose(text: string): boolean {
  if (/^[ \t]*[=<{[$#]|[{};][ \t]*$|=>|\t|^[ \t]*(?:import|function|const|def|class|select|npm|git|sudo)\b/im.test(text)) return false;
  const all = text.split(/\s+/).filter(Boolean);
  return all.length >= FEWEST_WORDS && all.filter((w) => /^["'“‘(]*\p{L}[\p{L}'’-]*["'”’)]*[.,:;!?…)"”]*$/u.test(w)).length >= all.length * 0.75;
}

export const wantsHuman = (setting: boolean, words: string): boolean => setting || HUMANIZE_WORDS.test(words);

export async function humanSteps(steps: readonly Step[], o: { words: string; answers: boolean; secret: boolean; signal: AbortSignal; humanize: Humanizer }): Promise<{ steps: Step[]; changed: number; failed: number }> {
  let changed = 0, failed = 0;
  const said = flat(o.words);
  const out = await Promise.all(steps.map(async (s): Promise<Step> => {
    const text = s.text ?? "";
    // The answer on one line of a test is short or exact; what the user dictated stays word for word.
    if (s.do !== "type" || !prose(text) || (o.answers && !/\n/.test(text.trim()) && text.length < 200) || said.includes(flat(text)) || containsCredential(text)) return s;
    try {
      const signal = AbortSignal.any([o.signal, AbortSignal.timeout(HUMAN_MS)]);
      const r = await Promise.race([o.humanize(text.trim(), signal, o.secret), new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("Too slow.")), { once: true }))]);
      if (r.lost.length || r.added.length) throw new Error("A fact was lost.");
      changed++;
      return { ...s, text: `${/^\s*/.exec(text)![0]}${r.text}${/\s*$/.exec(text)![0]}` };
    } catch { failed++; return s; }
  }));
  return { steps: out, changed, failed };
}
