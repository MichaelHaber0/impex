// What people type (or say on a call) to steer IMPEX while it works: how is it going, hold it, stop it, go on (E-410, E-1530).
// The whole message has to be one of these, in their own words and with their typos ("stpo", "?", "never mind"); a sentence that
// only contains such a word is a request. The chat reads them only while something runs or is paused: idle, they are ordinary words.
import { asOrder } from "../shared/typos.ts";

const LEAD = "(?:(?:ok(?:ay)?|no|hey|yo|oh|so|and|well|sorry|actually|please|pls|plz|impex|bro|man|dude)[\\s,.!]+)*";
const TAIL = "(?:[\\s,.!]+(?:please|pls|plz|now|right now|for now|then|impex|bro|man|dude|thanks|thx|thank you))*";
const whole = (words: string, lead = LEAD): RegExp => new RegExp(`^${lead}(?:${words})${TAIL}[\\s?!.]*$`, "i");
const SHORT_WHILE = "(?: a (?:sec(?:ond)?|min(?:ute)?|moment|bit))?";

const STATUS = whole("\\/status|status(?: update)?|progress|updates?|eta|what(?:['’]?s| is) (?:the |your |my )?(?:status|progress|eta)"
  + "|how(?:['’]?s| is) (?:it|that|this) (?:going|coming(?: along)?)|how(?:['’]?s| is) (?:the |my |that |our )[\\w -]{2,40}? (?:coming(?: along)?|going)|how far(?: along)?(?: are (?:you|u)| is it)?"
  + "|what are (?:you|u) (?:doing|working on)|(?:are |r )?(?:you|u) (?:still )?(?:working|there|on it|alive)(?: on (?:it|that|this))?|still (?:working|there|going|on it)(?: on (?:it|that|this))?"
  + "|(?:is|are|r) (?:it|that|this|you|u|we) (?:done|ready|finished|there|almost (?:done|ready|there))(?: with (?:it|that|this))?(?: yet)?|(?:done|ready|finished|almost done|anything) yet"
  + "|any (?:updates?|progress|news|luck)(?: on (?:it|that|this))?(?: yet)?|how much longer|how long (?:left|more|will (?:it|this|that) take|until (?:it['’]?s |you['’]?re )?(?:done|ready|finished))|what(?:['’]?s| is) taking (?:you )?so long");
/** A bare "?", or one word with a question mark, is somebody waiting. */
const WAITING = /^\s*(?:(?:hello|helo|hey|hi|yo|done|ready|finished|working|and|so|well)\s*)?[?!\s]*\?[?!\s]*$/i;
const PAUSE = whole(`\\/pause|pause(?: it| that| this| everything| all(?: of it)?)?|hold (?:on${SHORT_WHILE}|it|up)|hang on${SHORT_WHILE}|(?:wait[\\s,.!]+)*wait(?:${SHORT_WHILE}|[\\s,.!]+no)`);
const STOP = whole("\\/stop|(?:(?:stop|cancel)[\\s,.!]+)*(?:stop|cancel|abort|quit)(?: (?:it|that|this|all(?: of it)?|everything|working(?: on (?:it|that|this))?|doing (?:it|that|this)|the (?:task|job|request)))?");
/** Lets it go. While IMPEX has a question open these answer that question; without one they stop what runs. */
const LET_GO = whole("never ?mind|nvm|forget (?:about )?it|(?:don['’]?t|do not)(?: (?:do|bother with) (?:it|that|this)| bother)?|leave it(?: alone| be)?");
const RESUME = whole("\\/resume|unpause|(?:continue|carry on|pick up|resume)(?:[\\s,]+from)? where (?:you|we|u) (?:left off|stopped|were)|(?:continue|resume|go on|carry on|go ahead|keep going|proceed)(?: (?:it|with (?:it|that|this)))?",
  "(?:(?:ok(?:ay)?|yes|yeah|yep|alright|now|please|pls|plz|and|so|impex|(?:you|u) (?:can|may))[\\s,.!]+)*");
const CHANGE = /^(?:change (?:of )?(?:the )?plans?|new plan|change course|scratch that|forget that|never ?mind that)\b[\s:,.!\-]*(.*)$/is;

const is = (words: RegExp) => (text: string): boolean => text.length <= 120 && (words.test(text) || words.test(asOrder(text)));
/** "Status", "?", "is it done yet": what is IMPEX doing. */
export const asksStatus = (text: string): boolean => is(STATUS)(text) || WAITING.test(text);
/** "Pause", "hold on", "wait". */
export const saysPause = is(PAUSE);
/** "Never mind", "don't", "leave it": a no to the open question, and a stop when nothing was asked. */
export const letsGo = is(LET_GO);
/** "Stop", "cancel it", "never mind": the status reply offers "stop to cancel", so plain words cancel like /stop (E-410). */
export const saysStop = (text: string): boolean => is(STOP)(text) || letsGo(text);
/** "Continue", "ok go on": picks up what was paused. An "ok" alone only takes note of the pause. */
export const saysResume = is(RESUME);
/** "Change the plan: make it blue": what comes after the words, "" when nothing does, undefined when the message is none. */
export const changesPlan = (text: string): string | undefined => CHANGE.exec(text)?.[1]?.trim();
