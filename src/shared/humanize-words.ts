// Words that ask to have a text sound like a person wrote it (ADR-0486), for both of IMPEX's lines and Dive. In Dive they set the rewriting going, so
// a message that only holds one of the words ("natural gas prices", "a post about human rights", "search for AI detectors") must not match.
const TEXT = String.raw`(?:it|this|that|these|them|text|essay|e-?mail|mail|message|post|letter|paragraph|article|draft|caption|bio|report|answer|reply|paper|story|speech|description)`;
/** The adjective ends the thought: "sound human", never "human rights" or "a robot film". */
const END = String.raw`(?=\s*(?:$|[.,!?;:)"\n]|(?:and|but|so|please|again|than|like|sounding|enough|to|for|without|instead|tone|thanks?|when|if|wrote|written|did|would|made|in|before)\b))`;
const MACHINE = String.raw`(?:an? )?(?:ai|robots?|bots?|machines?|chat ?gpt)`;
const FILL = String.raw`(?:\s+(?:so|as|too|a (?:bit|little|lot)|really|very|just|much|completely|totally|100%|overly|all)){0,3}`;
const DETECT = String.raw`(?:ai[- ]?(?:detect(?:ion|ors?)|checkers?)|gpt ?zero|zero ?gpt|turnitin)`;
export const HUMANIZE_WORDS = new RegExp([
  String.raw`\bhum[ai]n?[iu]?[sz](?:e|er|ed|es|ing)\b|\b(?:de-?ai|un-?ai)\b`,
  String.raw`\b(?:sound|read|feel|seem|look|written|write|appear)(?:s|ing)?(?:\s+to be)?${FILL}\s+(?:(?:more|less)\s+)?(?:(?:human|robotic|natural|(?:like )?${MACHINE})|like (?:a (?:real |normal )?(?:person|human)|i wrote it))${END}`,
  String.raw`\b(?:more|less) (?:human|robotic|ai|natural)[- ]?(?:like|sounding)\b|\bai[- ]sounding\b|\b(?:more|less) (?:human|robotic)${END}|\b0 ?% ai\b`,
  String.raw`\b(?:pass|beat|get (?:past|through|by)|avoid|evade|bypass|fool|trick|trip|flagged|caught|detected|undetect(?:able|ed))\b[^.?!\n]{0,30}\b${DETECT}\b|\bundetectable\b[^.?!\n]{0,15}\bai\b|\b(?:detected|flagged) as ai\b`,
  String.raw`\b(?:rewrite|reword|rephrase|fix|make|change)\b[^.?!\n]{0,30}\b${TEXT}\b(?: \w+){0,2}? (?:to be |more |less |not )?(?:human|natural)${END}`,
].join("|"), "i");
/** "Don't humanize it". */
export const NOT_HUMANIZED = /\b(?:don['’]?t|do not|never|not|no|without|stop)\b[^.?!\n]{0,20}\bhum[ai]n?[iu]?[sz](?:e|er|ed|ing)\b/i;
