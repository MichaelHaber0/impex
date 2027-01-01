// A reply the checks sent back never reached the person (E-2902). The model knows its first try, so its second one opened with
// "Correction: my earlier answer cited two addresses I had not actually opened." to somebody who has never read an earlier answer.
// The check now says so; this takes such an opening off when a model writes it all the same. Pure code.

/** Goes behind a check that sends an answer back: the person reads only the next one. */
export const UNSEEN_DRAFT = " He has not seen that answer and will read only your next one: write it as the first and only answer, with no word about this check, a correction or an earlier answer.";

const START = String.raw`^[\s>*_#-]*`;
/** "Correction:", "**Corrected answer:**", "Updated answer -" in front of the answer itself. */
const LABEL = new RegExp(String.raw`${START}(?:correction|(?:corrected|revised|updated) (?:answer|reply|response|version))[*_]*\s*[:—–-]+[*_]*\s*`, "i");
/** A first sentence that is about the try before: "My earlier answer cited ...", "I apologize for the previous reply.", "Here is the same answer with only ...". */
const THE_DRAFT = /\bmy (?:earlier|previous|prior|first|last|original|initial) (?:answer|reply|response|message|version|draft|attempt)\b|\b(?:the|that) (?:earlier|previous|prior) (?:answer|reply|response|message)\b/i;
/** ... and says what was the matter with it. "My earlier answer still holds" is about one he has read. */
const AT_FAULT = /\b(?:wrong|incorrect|inaccurate|mistaken?|errors?|apologi[sz]e|sorry|cited|claimed|unverified|(?:not|n['’]t|never)(?: \w+)? (?:opened|read|fetched|verified|checked|looked|done|saved|sent))\b/i;
const SAME_AGAIN = /\b(?:here(?: is|['’]s)|this is) (?:the|a|my) (?:same|corrected|revised|updated|fixed) (?:answer|reply|response|version)\b|\bas the (?:check|verifier) (?:asked|said|noted|pointed out)\b/i;
const OF_THE_DRAFT = { test: (t: string) => SAME_AGAIN.test(t) || THE_DRAFT.test(t) && AT_FAULT.test(t) };
/** He speaks of an answer himself: then such a sentence is for him. */
const HE_SAID_SO = /\b(?:wrong|incorrect|mistake|error|not right|earlier|previous|before|last (?:answer|reply|message|time)|again|correct(?:ion|ed)?|fix|redo|retry)\b/i;

/** One sentence, to its full stop or the end of its row. Not past a decimal point or "e.g.". */
const SENTENCE = /^[^\n]*?(?:[.!?](?=\s+[*_"“(\[]*[\p{Lu}\p{N}]|\s*\n|\s*$)|\n|$)\s*/u;

/**
 * An answer that follows a check, as he should read it: without an opening that speaks of the try he never saw. What he asked
 * (`asked`) decides whether such an opening is his business; an answer that is nothing but that opening stays as it is.
 */
export function asFirstAnswer(answer: string, asked = ""): string {
  if (HE_SAID_SO.test(asked)) return answer;
  let rest = answer, cut = false;
  const label = LABEL.exec(rest);
  if (label) { rest = rest.slice(label[0].length); cut = true; }
  for (let i = 0; i < 2; i++) {
    const first = SENTENCE.exec(rest)?.[0] ?? "";
    if (!first.trim() || !OF_THE_DRAFT.test(first)) break;
    rest = rest.slice(first.length);
    cut = true;
  }
  rest = rest.trimStart();
  if (!cut || rest.length < 20) return answer;
  return rest.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}
