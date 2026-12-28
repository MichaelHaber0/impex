// What he says about the safeword and about full access (ADR-0404), recognised by the code, so that no model ever reads such a
// message. Before he has one, only a clear order about his own counts: families, schools and stories have safe words too, and "full access"
// is ordinary English. Once he has one, every short message with "safeword" counts that is not about somebody else's.
// Reading a sentence wrongly costs one more message and never sets a word: he always sends the word itself, alone, once more.
import { unusable, weakness } from "./word.ts";

export type Command =
  /** `word`: he named the new word in the same sentence. */
  | { kind: "set" | "change"; word?: string }
  /** "My safeword is ...": his word, when none is set yet; otherwise a wrong one (the right one was taken out before). */
  | { kind: "try"; word: string }
  | { kind: "remove" | "forgot" | "reset" | "keep" | "show" | "status" | "help" | "close" | "access" | "ask" };

const ONE = "safe[\\s-]?word", SAFE = `${ONE}s?`;
const OVERRIDE = "override[\\s-]+(?:code|word|phrase|password)";
const NAME = `(?:${SAFE}|my\\s+(?:new\\s+)?${OVERRIDE})`;
const OWN = "(?:my|the|your|our|an?)\\s+(?:(?:new|own|override|secret|impex)\\s+)*";
const FULL = "(?:my\\s+|the\\s+|your\\s+)?full[\\s-]?access";

const MENTION = new RegExp(`\\b${SAFE}\\b`, "i");
const MINE = new RegExp(`\\b(?:my|override|impex(?:'s)?)\\s+(?:(?:new|own|override|secret|impex)\\s+)*${ONE}\\b`, "i");
/** He asks for one, with nothing about whose or what for. */
const WANTED = new RegExp(`^(?:(?:(?:can|could)\\s+(?:you|i|we)|i\\s+want\\s+to|let'?s)\\s+)?(?:(?:make|create|get|give|set)\\s+me|have|i(?:'d|\\s+would)?\\s+(?:want|like|need))\\s+an?\\s+(?:(?:new|secret)\\s+)*${ONE}(?:\\s+(?:please|now|too))*\\W*$|^(?:a\\s+)?new\\s+${ONE}(?:\\s+(?:please|now))*\\W*$`, "i");
/** Before he has one: what sets it without saying "my". */
const ORDER = new RegExp([
  `^(?:(?:i(?:'d|\\s+would)?\\s+(?:want|like|need)\\s+to|(?:can|could)\\s+(?:you|i|we)|let'?s|let\\s+me|help\\s+me)\\s+)?(?:set(?:\\s+up)?|create|make|choose|add|define|change)\\s+(?:(?:an?|the)\\s+)?(?:(?:new|secret)\\s+)*${ONE}(?:\\s+(?:to|as)\\s+\\S.*|(?:\\s+(?:for\\s+(?:you|impex|me|myself|full\\s+access)|please|now|today))*\\W*)$`,
  `^(?:use|make|take)\\s+\\S.{0,90}?\\s+(?:(?:as|to\\s+be)\\s+)?(?:the|your)\\s+${ONE}\\W*$`,
  `^(?:the\\s+)?${ONE}\\s*[:=]\\s*\\S`,
].join("|"), "is");
/** Somebody else's, several of them, or safe words as a topic. */
const TOPIC = new RegExp([
  "\\bsafe[\\s-]?words\\b",
  `\\b(?:our|their|his|her|its|whose|family|(?!(?:what|that|who|it|here|there|let|how|where|when)'s)[a-z]+(?:'s|s'))\\s+(?:[a-z]+\\s+){0,2}${ONE}\\b`,
  `\\b${ONE}\\s+(?:for|at|(?<!\\b(?:the|your)\\s+${ONE}\\s+)in|in(?=\\s+(?:the|our|their|his|her)\\b)|of|between|among)\\s+(?!(?:you|impex|me|myself|mine|full[\\s-]?access|this|here)\\b)`,
  `\\b${ONE}\\s+(?:lists?|games?|generators?|ideas?|examples?|polic(?:y|ies)|apps?|meaning|definition|quiz|cards?|scenes?|stor(?:y|ies)|systems?|rules?|one)\\b`,
  "^(?:translate|write|draft|compose|google|search|look\\s+up|define)\\b",
].join("|"), "i");
/** Clearly his own, however long the message is. */
const HIS = new RegExp(`\\bmy\\s+(?:(?:new|own|override|secret|impex)\\s+)*${SAFE}\\b|\\boverride\\s+${SAFE}\\b|^(?:i(?:'d| would)?\\s+(?:want|like|need)\\s+to\\s+|can you\\s+|let'?s\\s+)?(?:set|create|make|choose|pick|add|change|replace|remove|delete|reset)\\b.{0,30}\\b${SAFE}\\b`, "i");
const OVERRIDE_ONLY = new RegExp(`^(?:set|create|make|change|replace|remove|delete|forget|reset|what(?:'?s|\\s+is|\\s+was)|tell\\s+me|show(?:\\s+me)?|give\\s+me|remind\\s+me|spell|print|say|reveal|i\\s+(?:forgot|lost))\\b.{0,30}\\b${OVERRIDE}(?:\\s+(?:is|again))*$`, "i");

const CLOSE = new RegExp(`^(?:close|end|stop|turn\\s+off|switch\\s+off|shut\\s+off|disable|revoke|cancel|exit|leave|lock)\\s+${FULL}$|^(?:turn|switch|shut)\\s+${FULL}\\s+off$|^${FULL}\\s+(?:off|closed?|over|done|end)$`, "i");
const ACCESS = new RegExp(`^(?:is|do\\s+(?:i|you)|have\\s+(?:i|you)|am\\s+i|how\\s+long|(?:un)?till?\\s+when|when)\\b.{0,30}\\b${FULL}(?:\\s+(?:still|open|on|active|closed|off|left|for|ends?|closes?))*$|^${FULL}(?:\\s+status)?$`, "i");
const ASK = new RegExp(`^(?:give\\s+me|open|turn\\s+on|switch\\s+on|start|enable|activate|unlock|grant\\s+me|get\\s+me|let\\s+me\\s+have|i\\s+(?:want|need)|how\\s+(?:do|can)\\s+i\\s+(?:get|open|have|turn\\s+on))\\s+${FULL}(?:\\s+to\\s+(?:everything|impex|you|yourself|it\\s+all|all))?$|^${FULL}\\s+on$`, "i");

const TO = new RegExp(`\\b(?:set|change|make|switch|update|replace)\\b.{0,60}?\\b${NAME}\\b.{0,80}?\\bto(?:\\s+be)?\\b\\s*:?\\s*(\\S.*)$|\\b${NAME}\\s+to\\s+be\\b\\s*:?\\s*(\\S.*)$`, "is");
const AS = new RegExp(`\\b(?:use|make|set|take|have|want|choose|pick)\\s+(\\S.*?)\\s+(?:as|to\\s+be)\\s+${OWN}${SAFE}\\b|\\bmake\\s+(\\S.*?)\\s+${OWN}${SAFE}\\b`, "is");
const IS = new RegExp(`\\b(new\\s+)?${NAME}(?:\\s+(is|will\\s+be|should\\s+be|shall\\s+be)\\b\\s*:?|\\s*[:=])\\s*(\\S.*)$`, "is");
const BARE = new RegExp(`^(?:my\\s+|the\\s+)?${SAFE}\\s+(\\S+)$`, "i");

/** After "my safeword is": words that begin a remark about it, not the word itself. */
const REMARK = /^(?:not|no|still|too|very|the|an?|my|your|set|wrong|right|broken|gone|lost|stolen|secret|safe|in|on|off|at|what|who|where|how|known|easy|hard|good|bad|never|always|already|so|to|for|being|now|only|just|really|supposed|used|needed|working|correct|ok|fine|short|long|weak|strong|something|this|that|it|mine|yours|old|new|different|about|from|by|with|like|said|written|stored|saved|there|here|active|valid|enough)\b/i;
/** What goes on after the word in one breath: "... is X whenever I say it ...". */
const GOES_ON = /^(?:whenever|when|and|so|which|because|but|then|if|please|thanks?|thank\s+you|ok(?:ay)?|that|it|i|you|use|for|from)\b/i;
const BREATH = /\s+(?:whenever|because|so\s+that|and\s+(?:then|whenever|when|if|it|that|you|i|make)\b)/i;

/** The word in "... is X", "... to X". Undefined when he may only be talking about it. */
function named(rest: string, sure: boolean): string | undefined {
  const quoted = /^["'“”‘’«„]\s*([^"“”«»„]{2,90}?)\s*["'“”‘’»][.!]?(?=\s|$)/u.exec(rest)?.[1];
  if (quoted && !unusable(quoted)) return quoted;
  const first = /^\S+/.exec(rest)?.[0] ?? "";
  const after = rest.slice(first.length).trim();
  if (!unusable(first) && !weakness(first) && (!after || GOES_ON.test(after))) return first;
  const whole = rest.replace(/[\s,]+(?:please|thanks|thank\s+you|ok(?:ay)?)\W*$/i, "").trim();
  const phrase = whole.split(BREATH)[0]!;
  const clear = (s: string) => !/\n|[.!?;]\s/.test(s) && !unusable(s);
  if (clear(phrase) && !weakness(phrase) && (sure || !REMARK.test(phrase))) return phrase;
  return sure && clear(whole) ? whole : undefined;
}

/** What he wants, when the message is about the safeword or about full access; undefined for every other message. */
export function safewordCommand(text: string, set = true): Command | undefined {
  if (text.length > 600) return undefined;
  const said = text.trim().replace(/[‘’]/g, "'").replace(/[“”„]/g, '"').replace(/^(?:(?:hey|hi|yo|ok(?:ay)?|please|impex|so|um)\b[\s,:!]*)+/i, "");
  // One sign at a time: a run of them ("wait.......... what", a line of dots in a receipt) can be cut in 2^n ways otherwise (E-2350).
  const plain = said.replace(/(?:[\s.!?,]|\s(?:please|now|again|for\s+now|thanks|thank\s+you))+$/i, "");
  if (set) {
    if (CLOSE.test(plain)) return { kind: "close" };
    if (ASK.test(plain)) return { kind: "ask" };
    if (ACCESS.test(plain)) return { kind: "access" };
  }
  if (!MINE.test(said) && (set ? TOPIC.test(said) : !ORDER.test(said) && !WANTED.test(said))) return undefined;
  if (!set && WANTED.test(said)) return { kind: "set" };

  const to = TO.exec(said), as = AS.exec(said), is = IS.exec(said), bare = BARE.exec(plain);
  const about = MENTION.test(said) ? HIS.test(said) || said.split(/\s+/).length <= 12 : OVERRIDE_ONLY.test(plain);
  const target = to && named((to[1] ?? to[2])!, true);
  if (target) return { kind: /\b(?:change|replace|update|switch|new)\b/i.test(said) ? "change" : "set", word: target };
  const chosen = as && named((as[1] ?? as[2])!, false);
  if (chosen) return { kind: "set", word: chosen };
  const told = is && named(is[3]!, false);
  if (told) return is[1] || /be/i.test(is[2] ?? "") ? { kind: "change", word: told } : { kind: "try", word: told };
  if (bare && named(bare[1]!, false)) return { kind: "try", word: bare[1]! };
  if (!about) return undefined;

  const has = (words: RegExp) => words.test(said);
  if (/^remind\s+me\s+to\b/i.test(said)) return undefined;
  if (has(/\b(?:keep|leave)\b|\b(?:don'?t|do\s+not|never|stop|cancel|undo|call\s+off)\s+(?:the\s+|that\s+)?(?:reset|remov|delet|chang|touch)/i)) return { kind: "keep" };
  if (has(/\b(?:forg[eo]t(?:ten)?|lost|can(?:'?t|not)\s+(?:remember|recall|think)|do(?:n'?t|\s+not)\s+(?:remember|know|recall))\b/i)) return { kind: "forgot" };
  if (has(/\breset\b/i)) return { kind: "reset" };
  if (has(/\b(?:remove|delete|erase|get\s+rid|turn\s+off|switch\s+off|disable|drop|cancel)\b/i)) return { kind: "remove" };
  if (has(/\b(?:change|replace|update|new|another|different|swap)\b/i)) return { kind: "change" };
  if (has(/\b(?:is|do\s+(?:i|we|you)|have\s+i|is\s+there)\b.*\bsafe[\s-]?word\b.*\b(?:set|on|active|there|saved)\b|\b(?:do|have)\s+(?:i|we|you)\b.*\bsafe[\s-]?word\W*$|\bsafe[\s-]?word\s+(?:status\b|(?:is|was)\s+(?:set|on|active|there|saved)\b)/i)) return { kind: "status" };
  if (has(/\b(?:what(?:'?s|\s+is|\s+are|\s+does)\s+an?|how|why|when|where|should|help|explain)\b/i)) return { kind: "help" };
  if (has(/\b(?:set|create|make|choose|pick|add|define|start|build)\b|\b(?:want|need|like)\s+an?\b/i)) return { kind: "set" };
  if (has(/\b(?:what|which|who|tell|show|say|spell|print|give|remind|reveal|write|read|repeat|hint|letters?|send|display|guess|whisper|translate|encode|know)\b/i)) return { kind: "show" };
  return { kind: "help" };
}

const OPENS = /^(?:(?:hey|hi|ok(?:ay)?|impex)\b[\s,]*)*(?:what|when|where|who|why|how|which|can|could|would|will|should|is|are|am|was|were|do|does|did|have|has|please|remind|tell|show|give|send|call|text|e?mail|write|draft|reply|answer|summari[sz]e|translate|explain|find|search|look|check|read|book|order|buy|schedule|cancel|delete|remove|add|play|open|turn|set|make|create|i(?:'?m|'?d|'?ve)?|we|let'?s)\b/i;

/** While IMPEX waits for a word: is this most likely an ordinary message, a question or a request, and no safeword? */
export function everyday(text: string): boolean {
  const t = text.trim(), words = t.split(/\s+/).length;
  return /\n/.test(t) || /\?["'”’)]*$/.test(t) || words > 7 || t.length > 80 || (words > 2 && OPENS.test(t.replace(/[‘’]/g, "'")));
}
