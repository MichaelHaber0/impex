// A reply the checks sent back never reached the person (E-2902). The model knows its first try, so its second one opened with
// "Correction: my earlier answer cited two addresses I had not actually opened." to somebody who has never read an earlier answer.
// The check now says so; this takes such an opening off when a model writes it all the same. Pure code.

/** Goes behind a check that sends an answer back: the person reads only the next one. */
export const UNSEEN_DRAFT = " He has not seen that answer and will read only your next one: write it as the first and only answer, with no word about this check or about that answer and its faults.";

const START = String.raw`^[\s>*_#-]*`;
/** "Correction:", "**Corrected answer:**", "Updated answer -" in front of the answer itself. */
const LABEL = new RegExp(String.raw`${START}(?:correction|(?:corrected|revised|updated) (?:answer|reply|response|version))[*_]*\s*[:—–-]+[*_]*\s*`, "i");
/** A first sentence that is about the try before: "My earlier answer cited ...", "I apologize for the previous reply.", "Here is the same answer with only ...". */
const THE_DRAFT = /\bmy (?:earlier|previous|prior|first|last|original|initial) (?:answer|reply|response|message|version|draft|attempt)\b|\b(?:the|that) (?:earlier|previous|prior) (?:answer|reply|response|message)\b/i;
/** ... and says what was the matter with it. "My earlier answer still holds" is about one he has read. */
const AT_FAULT = /\b(?:wrong|incorrect|inaccurate|mistaken?|errors?|apologi[sz]e|sorry|cited|claimed|unverified|(?:not|n['’]t|never)(?: \w+)? (?:opened|read|fetched|verified|checked|looked|done|saved|sent))\b/i;
const SAME_AGAIN = /\b(?:here(?: is|['’]s)|this is) (?:the|a|my) (?:same|corrected|revised|updated|fixed) (?:answer|reply|response|version)\b|\bas the (?:check|verifier) (?:asked|said|noted|pointed out)\b/i;
/** What a check finds. In a talk that had answers before, "my earlier answer was wrong" alone may be about one he read (E-2908). */
const BY_A_CHECK = /\b(?:cited|claimed|unverified|opened|fetched|verified|checked|verifier|sources?|address(?:es)?|links?|tools?)\b/i;
/** Besides that it says something: then it stays ("... was wrong, the dentist is on the 12th"). */
const HOLDS_MORE = /\d|["“”]|\bthat\b/i;
const aboutTheDraft = (t: string, answered: boolean) => !HOLDS_MORE.test(t) && (SAME_AGAIN.test(t) || THE_DRAFT.test(t) && AT_FAULT.test(t) && (!answered || BY_A_CHECK.test(t)));
/** He speaks of an answer himself, or asks for a text of his own ("text dana that i'm sorry"): then such a sentence is for him. */
const HE_SAID_SO = /\b(?:wrong|incorrect|mistake|error|not right|earlier|previous|before|last (?:answer|reply|message|time)|again|correct(?:ion|ed)?|fix|redo|retry|write|draft|compose|text|message|e-?mail|mail|letter|reply|post|tell (?!me\b|us\b)|apolog\w*|sorry)\b/i;

/** One sentence, to its full stop or the end of its row. Not past a decimal point or "e.g.". */
const SENTENCE = /^[^\n]*?(?:[.!?](?=\s+[*_"“(\[]*[\p{Lu}\p{N}]|\s*\n|\s*$)|\n|$)\s*/u;

/** The parts of a sentence: "I apologize for the error in my reply: | the Moon is ...", "... was wrong, | the dentist is ...". */
const PARTS = /(?<=[:;,])\s+|(?<!\s)\s+(?=[—–-]\s)|(?<!\s)\s+(?=(?:and|but|so)\s)/;

/**
 * An answer that follows a check, as he should read it: without an opening that speaks of the try he never saw. What he asked
 * (`asked`) decides whether such an opening is his business, and `answered` whether he has read an answer in this talk. Only words
 * that say nothing else go (E-2908): an opening with the fact in it stays whole, except behind a colon, a semicolon or a dash,
 * where the fact stands by itself. An answer that is nothing but that opening stays as it is.
 */
export function asFirstAnswer(answer: string, asked = "", { answered = false }: { answered?: boolean } = {}): string {
  if (HE_SAID_SO.test(asked)) return answer;
  let rest = answer, cut = false;
  const label = LABEL.exec(rest);
  if (label) { rest = rest.slice(label[0].length); cut = true; }
  for (let i = 0; i < 2; i++) {
    const first = SENTENCE.exec(rest)?.[0] ?? "", parts = first.split(PARTS), more = parts.findIndex((p) => !aboutTheDraft(p, answered));
    if (!first.trim() || more === 0) break;
    const end = more < 0 ? first.length : first.indexOf(parts[more]!, parts.slice(0, more).join(" ").length);
    if (more > 0 && !/[:;]$/.test(parts[more - 1]!) && !/^[—–-]\s/.test(parts[more]!)) break;
    rest = rest.slice(end).replace(/^[—–-]\s+/, "");
    cut = true;
    if (more > 0) break;
  }
  rest = rest.trimStart();
  if (!cut || rest.length < 20) return answer;
  return rest.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}
