// Words that ask to have a text sound like a person wrote it (ADR-0486), for both of IMPEX's lines and Dive.
const TEXT = String.raw`(?:it|this|that|these|them|text|essay|e-?mail|mail|message|post|letter|paragraph|article|draft|caption|bio|report|answer|reply|paper|story|speech|description)`;
export const HUMANIZE_WORDS = new RegExp([
  String.raw`\bhum[ai]n?[iu]?[sz](?:e|er|ed|es|ing)\b|\b(?:de-?ai|un-?ai)\b`,
  String.raw`\b(?:sounds?|reads?|look(?:s|ing)?|feels?|seems?|written)\b[^.?!\n]{0,20}\b(?:more |less |too |so )?(?:human|robotic|natural|like (?:a (?:real )?(?:person|human)|(?:an? )?(?:ai|robots?|bots?|machines?)|chat ?gpt|i wrote it))\b`,
  String.raw`\b(?:more|less) (?:human|robotic|ai)\b|\bai[- ]?(?:sounding|detect(?:ion|ors?|ed|able)|checkers?)\b|\b(?:gptzero|zerogpt|undetectable)\b`,
  String.raw`\b(?:rewrite|reword|rephrase|fix|make|change)\b[^.?!\n]{0,30}\b${TEXT}\b[^.?!\n]{0,40}\b(?:human|natural|not (?:sound|look|read|be) (?:like )?(?:an? )?(?:ai|robot\w*))\b`,
].join("|"), "i");
