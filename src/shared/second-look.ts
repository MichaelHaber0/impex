// A second look at "I can't" (ADR-0399, E-1845). denial.ts reads whether an answer says that IMPEX is not able to do something;
// here is when such an answer goes back to a model, and with which words. Both lines use it: the owner's loop
// (src/brain/agent.ts) and the public one (src/public/conversation.ts).
//
// The words name IMPEX's own tools and never repeat the answer: a page may have put its text into that, and this turn speaks
// for IMPEX.
import { denied, refusalStands } from "./denial.ts";

/** Asking what IMPEX has, looking into its own notes, planning or passing the wish on is no try at the thing itself. */
const NO_TRY = /^(?:capabilities|self_status|system_health|load_tools|update_plan|search_skills|use_skill|remember|recall\w*|forget\w*|search_memory|get_datetime|set_timezone|submit_feedback|list_jobs|list_reminders|notify_michael|ask_michael)$/;
export const triedAny = (tools: Iterable<string>): boolean => [...tools].some((t) => !NO_TRY.test(t));

/** The sentence with which `answer` says no although it need not; undefined: it says no such thing, or rightly (harm, somebody's rights). */
export function doubtfulNo(answer: string, said: string, tried: boolean): string | undefined {
  const no = denied(answer, said, { tried });
  return no !== undefined && !refusalStands(answer, said) ? no : undefined;
}

/** The answer to the note that changes nothing. */
export const saysOk = (text: string): boolean => /^[\s"'*_.]*ok(?:ay)?[\s"'*_.!]*$/i.test(text);

/** `fit`: tools for exactly this that were not used. `wide`: the ones that do most other things, each with what it is for. */
export function secondLookNote(who: "Michael" | "the user", fit: readonly string[], wide: readonly string[]): string {
  return `[IMPEX - automatic check, not a message from ${who}] Your answer says that you can't do something ${who} asked for. ${who === "Michael" ? "He" : "They"} want${who === "Michael" ? "s" : ""} it done, not a no, so look again before it goes out. `
    + (fit.length ? `Not used yet and made for this: ${fit.join(", ")}. ` : "")
    + (wide.length ? `Most other things can be done with ${wide.join(", ")}. ` : "")
    + `Do it now with your tools; if one way fails, try another. What only ${who} can do (pay, book, call, post, sign in) you prepare completely: the link, the phone number, the exact words to send. `
    + "Never say something was done that no tool did. A no because it would hurt someone, break the law or somebody's rights, or because it was refused, stays a no. "
    + "Then write the whole answer new, as if it were the first, without a word about this check: what you made or found, and in one sentence what is still missing. "
    + "If nothing more can be done, reply with just: OK";
}
