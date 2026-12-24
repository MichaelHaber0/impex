// What an answer to a yes or no question says, the same on every channel and on both lines (ADR-0379). A yes lets IMPEX
// send, pay or delete something, so it is never guessed: the whole message has to be made of words people use for a yes
// ("yeah", "sure, go ahead"). A yes or no with more in it ("yes but say 5 pm", "no, send it to Bob") is neither: it is a
// message of its own, and whoever asked passes it on as one instead of losing it.
import { slips } from "./typos.ts";

const YES = [
  "go ahead", "go for it", "go on then", "please do", "do so", "proceed", "you can", "you may", "of course", "for sure", "sure thing", "yes sir", "yessir", "all right",
  "(?:sure )?why not", "that works", "works for me", "good to go", "let'?s do it", "ship it", "lgtm", "i approve(?: it| this| that)?", "i confirm(?: it| this| that)?", "do (?:it|that|this)",
  "(?:sounds|looks|seems) (?:good|great|fine|right|ok|okay|perfect|correct)(?: to me)?", "(?:that|it)(?:'?s| is| looks| sounds) (?:fine|ok|okay|good|great|right|correct|perfect)(?: (?:with|by) me)?",
  "(?:fine|ok|okay|good) (?:with|by) me", "y", "ye", "yes+", "yep+", "yup+", "yeah+", "yea+", "yeh", "yah", "ya", "ok", "okay", "okey", "okie", "k", "kk", "sure", "absolutely", "definitely", "certainly",
  "totally", "affirmative", "approved?", "confirm(?:ed)?", "correct", "fine", "alright", "aight", "perfect", "go", "כן", "בטח", "אוקיי", "אוקי",
];
const NO = [
  "no way", "no thanks", "no thank you", "not (?:now|yet|today|ok|okay|good|right|like that)", "(?:absolutely|definitely|certainly|of course|please|hell) (?:not|no|don'?t|do not)",
  "(?:please )?(?:don'?t|do not)(?: (?:do|send|delete|remove|post|publish|pay|buy|run|save|write|call|email|text))?(?: (?:it|that|this|them|anything))?", "stop(?: it| that)?", "cancel(?: it| that| this)?", "leave it(?: alone| be)?",
  "skip(?: it| that| this)?", "never ?mind", "forget (?:it|that|about it)", "hold off", "n", "no+", "nope+", "nop", "nah+", "naw", "never", "negative", "decline(?: it)?", "declined", "deny", "denied", "reject(?: it)?", "rejected", "לא",
];
/** Said along with an answer; by itself it answers nothing. */
const ALONG = ["please", "pls", "plz", "thanks(?: a lot)?", "thank you", "thx", "ty", "man", "bro", "dude", "buddy", "sir", "mate", "impex", "now", "right now", "then", "cool", "great", "nice", "awesome", "lol", "haha"];
/**
 * "Send it" is a yes to a send and says nothing about a deletion: the act has to be the one that was asked about. Per kind:
 * how people say it, the words in a tool's name that mean it, and words that rule it out. "Change it" and "edit it" are no act here: about a file IMPEX
 * wants to write they mostly mean "not like this".
 */
const MAIL = "mail email gmail", TEXTS = "text sms imessage whatsapp telegram";
const ACTS: Array<[said: string, tool: string, not?: string]> = [
  ["send", "send reply forward"], ["mail email", MAIL], ["text message", `${TEXTS} message`, MAIL], ["forward", "forward"],
  ["delete remove trash clear", "delete remove trash clear"], ["post publish share", "post publish share"],
  ["run start execute", "run start execute command shell process act"], ["pay buy order", "pay buy order purchase spend charge"], ["save write create add", "save write create add"],
  ["install", "install"], ["restart reset", "restart reset"], ["merge", "merge"], ["book", "book"],
];
/** By themselves these name a thing: "text" as the answer about an email asks for another kind of message. */
const NEEDS_IT = new Set(["mail", "email", "text", "message", "order", "book", "add"]);
const VERBS = ACTS.flatMap(([said]) => said.split(" ")), THING = "(e ?mail|mail|text|message|draft|reply|note|file|post|page|site)", IT = "(?:it|that|this|them)";
const ACT = new RegExp(`^(?:and )?(?:(${VERBS.filter((v) => !NEEDS_IT.has(v)).join("|")})(?: (?:(?:the |that |this )?${THING}|${IT}))?|(${VERBS.filter((v) => NEEDS_IT.has(v)).join("|")}) (?:(?:the|that|this) ${THING}|${IT}))(?: (?:now|off|out))?(?= |$)`);

const one = (words: readonly string[]) => new RegExp(`^(?:${words.join("|")})(?= |$)`);
const [YES_WORDS, NO_WORDS, ALONG_WORDS] = [one(YES), one(NO), one(ALONG)];

const clean = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[’‘`´]/g, "'").replace(/[👍👌✅]/gu, " yes ").replace(/[👎❌🚫]/gu, " no ")
  .replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();

/** The whole message is made of these words, with nothing said that they do not cover. */
function only(said: string, words: RegExp, act?: (verb: string, thing: string) => boolean): boolean {
  let meant = false;
  for (let rest = said; rest; ) {
    const verb = act && ACT.exec(rest), hit = words.exec(rest) ?? (verb && act(verb[1] ?? verb[3]!, verb[2] ?? verb[4] ?? "") ? verb : null);
    const got = hit ?? ALONG_WORDS.exec(rest);
    if (!got) return false;
    meant ||= hit !== null;
    rest = rest.slice(got[0].length).trimStart();
  }
  return meant;
}

/** "Ok?" and "sure?" ask back and approve nothing. "Why not?" is how people say yes. */
const asksBack = (text: string): boolean => /[?\uFF1F\u061F]/.test(text.replace(/\bwhy not\s*\?+/gi, ""));

/** "yes" or "no" when the message is that and nothing else; `tool` is what the question was about ("send it" answers a send). */
export function yesOrNo(text: string, tool = ""): "yes" | "no" | undefined {
  if (text.length > 120 || asksBack(text)) return undefined;
  const said = clean(text);
  if (only(said, NO_WORDS)) return "no";
  const name = tool.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/), about = (words = "") => words.split(" ").some((w) => name.includes(w));
  // "Send the text" about an email names another message than the one that was asked about.
  const other = (thing: string) => thing === "text" ? about(MAIL) : thing.endsWith("mail") && about(TEXTS);
  return only(said, YES_WORDS, (verb, thing) => !other(thing) && ACTS.some(([words, tools, not]) => words.split(" ").includes(verb) && about(tools) && !about(not))) ? "yes" : undefined;
}

const at = (words: string) => new RegExp(`^(?:${words})(?= |$)`);
const PLAIN = at("y|ye[aps]+h*|yup|ja|ok(?:ay)?|sure|כן");
/** What people say for "that is the one", and what stands beside it. */
const YES_TO_IT = at("k|fine|perfect|great|correct|right|exactly|absolutely|definitely|confirmed|of course|sure thing|why not|please do|go (?:ahead|for it)|go"
  + "|(?:sounds|looks|seems) (?:good|great|fine|right|correct|ok(?:ay)?)|(?:it|that|she|he|still)(?: still)? is|still (?:right|correct|the same(?: one)?)|(?:that|this|the (?:same|right)) one"
  + "|(?:it|that|she|he)'?s (?:it|right|correct|fine|good|ok(?:ay)?|her|him|them|hers|his|theirs|(?:still )?the (?:same |right )?one)|(?:and )?(?:use|send|do|take) (?:it|that|this)(?: one)?(?: to (?:her|him|them))?");
const BESIDE = at("please|pls|thanks|thank you|thx|now|then|impex|sir|man");
/** After a yes: whose it is ("that's her work one"); after a plain one also a request of its own ("and add her number"). */
const WHOSE = /^(?:that|it|this|he|she|they)(?:'?s| is| are) /, MORE = /^(?:my|his|her|their|the|and|also|(?:e ?mail|mail|write|text|call|message)(?: to)? (?:her|him|them)) ?/;
const AGAINST = /\b(?:no|nope|not|wrong|but|instead|other|another|different|never|wait|stop|old|former|previous|first|before|unless|until|if|maybe|perhaps|probably|guess|think|who|whose|what|which|where|when|how|why|look|check|find|search|chang\w*|correct|update|replace|fix|use|and .*address)\b|n't\b/;

/** The whole text is a yes. */
function saysYes(said: string): boolean {
  let yes = false, plain = false;
  for (let rest = said; rest; ) {
    if (yes && (WHOSE.test(rest) || (plain && MORE.test(rest))) && !AGAINST.test(rest)) return true;
    const word = PLAIN.exec(rest), hit = word ?? YES_TO_IT.exec(rest), got = hit ?? BESIDE.exec(rest);
    if (!got) return false;
    yes ||= hit !== null;
    plain ||= word !== null;
    rest = rest.slice(got[0].length).trimStart();
  }
  return yes;
}

/**
 * A short yes to a question that names what it is about, such as an address (E-907): "yes", "that's the one", "yes, that's her work
 * one", "yes and add her number". "Yes? Who is that?", "go ahead and look it up first" and "yes, change it" are none. A wrong reading
 * sets nothing going by itself; an approval needs `yesOrNo`.
 */
export function confirms(text: string): boolean {
  if (text.trim().length > 60 || /[?？؟]/.test(text)) return false;
  const [first = "", ...more] = text.trim().split(/\n+/).map(clean);
  return saysYes(first) && !more.some((line) => AGAINST.test(line));
}

/** The message begins with a yes or a no and goes on: "yes but say 5 pm". It is about what was asked. */
export function answersWithMore(text: string): boolean {
  const said = clean(text.slice(0, 200));
  return (YES_WORDS.test(said) || NO_WORDS.test(said)) && yesOrNo(text) === undefined;
}

/** One word that is a slip away from a yes or a no ("yse", "yed", "np"): worth asking again, never an answer. */
export function almostAnswers(text: string): boolean {
  const said = clean(text);
  return /^\p{L}{2,6}$/u.test(said) && yesOrNo(said) === undefined && ["yes", "yeah", "yep", "sure", "okay", "no", "nope"].some((w) => slips(said, w, 1) === 1);
}
