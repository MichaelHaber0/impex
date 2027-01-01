/**
 * What a page says after a press that handed in (E-3004): read from the window's own list, its controls and its plain words
 * (type "Text"). What is missing proves nothing (review: a banner about required questions with its fields below the view,
 * "Submission failed", "Submitting...", "Start new section" all left no field and no button of a test in view): the page has to
 * say in its own words that the work went in, and nothing on it may say otherwise, ask, or tell of more to come.
 */
import { inView, leaves } from "./answers.ts";
import type { Listed } from "./hands.ts";
import type { Step } from "./actions.ts";

/** The page's own words that the work went in: a score, thanks for it, "submitted". Said of the work, not asked of the user. */
const SAYS_OVER = new RegExp([
  String.raw`\byou (?:scored|got|earned) \d`,
  String.raw`\bthank(?:s| you)\b`, String.raw`\b(?:submitted|turned in|handed in|received|recorded)\b`,
  String.raw`\b(?:test|quiz|exam|assignment|homework|worksheet|submission|attempt|survey|form|response) (?:is |was |has been |now )?completed?\b`, String.raw`\b(?:you(?: have|'ve)|has been|was|successfully) completed\b`,
].join("|"), "i");
/**
 * The same said so plainly that IMPEX's own look can end a job on it, without the model's word: a score that is named as theirs,
 * thanks for the work itself, "has been submitted", "quiz completed". Not a bare "submitted" or "recorded", which a side bar
 * ("Recently submitted") or a page on its way to the next question ("Answer recorded") says too.
 */
const SAYS_OVER_PLAINLY = new RegExp([
  String.raw`\byou (?:scored|got|earned) \d`,
  String.raw`\bthank(?:s| you) for (?:taking|completing|finishing|submitting|your (?:submission|response|answers))\b`,
  String.raw`\b(?:has|have) been (?:successfully )?(?:submitted|received|recorded|turned in|handed in)\b`, String.raw`\b(?:was|were|is|are) (?:successfully )?(?:submitted|received|recorded|turned in|handed in)\b`, String.raw`\bsuccessfully (?:submitted|turned in|handed in|completed)\b`,
  String.raw`\b(?:test|quiz|exam|assignment|homework|worksheet|survey|form|attempt) (?:(?:is|was|has been|now) ){0,2}(?:completed?|finished|submitted|turned in|handed in)\b`, String.raw`\byou(?: have|'ve) (?:completed|finished|submitted)\b`,
].join("|"), "i");
/**
 * A score is proof only when it is given: a number right behind it, or a letter grade ("Your grade: B+"). "Your score is hidden until
 * you submit" and "Your results" give none (review). Plainly theirs with "is" or a colon; in passing also "Your score 8/10" and "Score: 8".
 */
const SCORE = String.raw`(?:score|grade|result|mark)s?`;
const THEIR_SCORE_IS = new RegExp(String.raw`\b(?:your|final|total) (?:\w+ )?${SCORE} ?(?:is|was|:|=) ?(\S+)`, "gi");
const THEIR_SCORE = new RegExp(String.raw`\b(?:your|final|total) (?:\w+ )?${SCORE} ?(?:is|was|:|=)? ?(\S+)`, "gi");
const A_SCORE_IS = new RegExp(String.raw`\b${SCORE} ?(?:is|was|:|=) ?(\S+)`, "gi");
/** Read with its capitals as they stand: "a" is a word, "A" a grade. */
const GIVEN = /^(?:\d|[A-F][+-]?(?![\w']))/;
const given = (score: RegExp, said: string): boolean => [...said.matchAll(score)].some((m) => GIVEN.test(m[1]!));
/**
 * Words that say it did not go in, is still going, or is asked about first. Anywhere in view, on a button as well. A question counts
 * only where it is about handing in or going on: the real page with the score asks "Do you want to retake this Math Practice
 * Test?" next to its "Take the Test Again" (a real run, 2027-01-01: that line held IMPEX's own look back). "No answers have been
 * submitted", "Nothing was submitted", "saved as a draft", "hidden until you submit", "Sign in to submit", "0 files" say that nothing
 * went in (review), and so does a question mark behind the word: "Test submitted? Check your answers first."
 */
const SAYS_NOT = /\b(?:fail(?:ed|ure|s)?|errors?|no|none|nothing|never|drafts?|until|unless|once you|(?:sign|log) ?in to|(?:0|zero) (?:files?|answers?|responses?|attachments?)|not (?:yet )?(?:been )?(?:sent|submitted|saved|received|recorded|turned in|handed in|completed?|finished|answered)|(?:could|can|did|was|were|has|have|is|are) ?n[o']t|cannot|unable|required|unanswered|incomplete|missing|please wait|one moment|submitting|sending|saving|loading|processing|uploading|try again|retry|invalid|expired|timed? out|are you sure|(?:do you (?:want|wish)|would you like) to (?:submit|hand|turn|send|finish|end|leave|exit|quit|continue|proceed|go)|once (?:it is |you have |you )?submit\w*|will not be able|won't be able|(?:please|must|need to|have to) (?:answer|complete|fill|select|choose|check)|needs? (?:an |to be )?answer(?:ed|s)?|answer (?:all|every|each)|(?:questions?|items?|fields?|answers?) (?:left|remaining|skipped|to go)|before (?:submitting|you (?:can )?submit)|not all)\b/i;
const ASKED = /\b(?:submitted|turned in|handed in|recorded|received|sent|saved|completed?|finished)\s?\?/i;
/**
 * Words that tell of more of the same work (review: "Section 1 has been submitted. Take a break. Section 2 opens in 5 minutes", a
 * heading "Part 2: Fractions", "Scroll down to continue with the word problems"): a part or a section is named, there is a way on,
 * or something opens later; also a stage, module, level, exercise, unit or lesson with its number, "Proceed to the essay", "Keep going!",
 * "Your turn!", "Now do the essay below" (review). Anywhere in view, in plain words as well as on a button or a link of any length.
 */
const MORE_COMES = /\b(?:parts?|sections?|continue|scroll down|(?:opens?|starts?|begins?|unlocks?|resumes?) (?:in|at|on|again|after|when|shortly|soon|later|automatically|momentarily)|available (?:in|at|on|again|after|when)|(?:will|about to) (?:open|start|begin|resume|unlock)|break|next|remaining|more (?:questions?|problems?|exercises?|pages?|to (?:do|go|come))|(?:stage|module|level|exercise|unit|lesson) \d+|proceed|keep going|your turn|now (?:do|answer|write|complete|solve))\b/i;
/** A button that answers a box ("Submit the quiz?"): while one is there, something is still asked. */
const ANSWERS_A_BOX = /^(?:yes|no|ok(?:ay)?|confirm|cancel|not yet|go back|i(?:'| a)m sure|sure)\W*$/i;
/** "Take the test again", "Retake quiz", "Submit another response": on the page after the end, and no way on. Not a new part of the same work. */
const ONCE_MORE = /\b(?:(?:take|do|play|start)\b.{0,30}\bagain|retake|restart|start over|(?:another|new) (?:test|quiz|exam|attempt|response|submission|game|one))\b/i;
/** "Try again", "Resubmit": the hand-in did not go through. */
const TRY_AGAIN = /\b(?:try|tries|submit|send|upload) (?:it )?again\b|\bre(?:try|submit|send)\b/i;
/** "Start", "Begin section 2", "Go to question 5": more of the work lies ahead. */
const MORE_AHEAD = /\b(?:start|begin|resume|go on|go to|section|part|page \d+|questions?)\b/i;
/** "Question 3 of 10", "Page 1/4": the page counts on, so this was not the last of it. */
const COUNTS = /\b(?:question|page|part|section|step|item|test|quiz|exam|task|exercise|problem|lesson|level|round|stage|module|unit|chapter|assignment|activity)\s+(\d+)\s*(?:of|\/|out of)\s*(\d+)\b/i;
const countsOn = (n: string): boolean => { const m = COUNTS.exec(n); return m !== null && Number(m[1]) < Number(m[2]); };

/** What IMPEX's own look found. Only yes and no: never a word of the page. */
export interface Over {
  /** The page says that the work went in, and nothing in view speaks against it. */
  over: boolean;
  /** It says so in its own words. */
  proof: boolean;
  /** Something in view says that it did not go in, is still going, is asked about, or that more of it comes. */
  against: boolean;
  /** A field to answer is in view. */
  fields: boolean;
  /** A button or a short link hands in, goes on, tries again or answers a box. */
  asks: boolean;
  /** `over`, and said so plainly that it can only mean the work itself. */
  plainly: boolean;
}

/** Read the window's list as it stands after a hand-in: `items` with the page's plain words as type "Text", as `controls` gives them with `words`. */
export function readOver(items: readonly Listed[]): Over {
  const named = (c: Listed) => c.name.replace(/\s+/g, " ").trim();
  const controls = items.filter((c) => c.type !== "Text"), words = items.filter((c) => c.type === "Text").map(named);
  const fields = Boolean(inView(controls).fields);
  const said = words.join(" "); // a page says it in pieces: "Your Score is" and "80 out of 80 = 100%." were two texts on the real page
  const plain = SAYS_OVER_PLAINLY.test(said) || given(THEIR_SCORE_IS, said);
  const proof = plain || SAYS_OVER.test(said) || given(THEIR_SCORE, said) || given(A_SCORE_IS, said);
  // "Take the Test Again" tells of no more work, whatever else its words are.
  const against = items.some((c) => { const n = named(c); return SAYS_NOT.test(n) || ASKED.test(n) || countsOn(n) || (MORE_COMES.test(n) && !ONCE_MORE.test(n)); });
  // A button that hands in or goes on counts switched off as well ("Submitting..." greys it out); any other only while it can be pressed.
  const asks = controls.some((c) => { const n = named(c), button = /^(?:Button|SplitButton)$/.test(c.type), on = leaves({ do: "click", target: n } as Step); return (button || (c.type === "Hyperlink" && n.length <= 40)) && (TRY_AGAIN.test(n) || (c.on && ANSWERS_A_BOX.test(n)) || (((button && on) || (c.on && (on || MORE_AHEAD.test(n)))) && !ONCE_MORE.test(n))); });
  const over = proof && !against && !fields && !asks;
  return { over, proof, against, fields, asks, plainly: over && plain };
}
