// Approval wording shared by the interfaces that ask Michael in a message (Telegram, email).
import type { ApprovalRequest } from "../orchestrator.ts";

const YES = /^\s*(y|yes|yep|ok|approve|כן)\s*[.!]*\s*$/i;

/** Only a clear yes approves; anything else (including silence) declines. */
export function isYes(text: string): boolean {
  return YES.test(text);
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
 * one", "yes and add her number". "Yes? Who is that?", "go ahead and look it up first" and "yes, change it" are none.
 */
export function confirms(text: string): boolean {
  if (text.trim().length > 60 || /[?？؟]/.test(text)) return false;
  const [first = "", ...more] = text.trim().split(/\n+/).map((line) => line.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[👍👌✅]/gu, " yes ").replace(/[👎❌🚫]/gu, " no ").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/ +/g, " ").trim());
  return saysYes(first) && !more.some((line) => AGAINST.test(line));
}

/** The governor's sentence for a question the risk alone explains; the question shows the risk already. */
const ROUTINE = / is a (?:read_only|reversible|consequential) action and needs explicit approval\.$/;

/** Why this one is asked, when there is more to it than its risk (E-1485): the place, the number or the money it is about. */
export function whyAsked(req: ApprovalRequest): string {
  return req.reason && !ROUTINE.test(req.reason) ? `Why it asks: ${req.reason}` : "";
}

export function approvalQuestion(req: ApprovalRequest): string {
  return [`IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}):`, JSON.stringify(req.input), whyAsked(req), "Reply yes or no."].filter(Boolean).join("\n");
}
