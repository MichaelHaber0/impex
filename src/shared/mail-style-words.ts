// Words by which a message is about writing a mail for him, or about how he writes (ADR-0440).
const MAIL = "(?:e-?mails?|mails?|regards|sincerely|cheers|dear|thanks|yours|signature|sign[- ]?offs?)";
/** He wants a mail written: only then is the note on his style worth its room. */
export const WRITES_MAIL = /\b(?:(?i:draft|compose|write back)|(?i:e-?mail) (?:\p{Lu}|(?i:him|her|them|my|the|everyone|all)\b)|(?i:reply|respond) (?i:to)|(?i:write|send|answer|prepare)\b[^.!?\n]{0,50}\b(?i:e-?mails?|mails?|reply|response|him|her|them)\b)/u;
export const STYLE_WORDS = new RegExp([
  "\\b(?:writing|e-?mail|mail|my usual|my normal|my own) (?:style|voice|tone)\\b", "\\bsound(?:s|ing)? like me\\b", `\\bhow (?:do )?I (?:usually |normally |always )?(?:write|sign|start|end|open|close)\\b[^.!?\\n]{0,40}\\b${MAIL}\\b`,
  `\\b(?:never|always|stop|don['’]?t(?: ever)?|do not|usually)\\b[^.!?\\n]{0,15}\\b(?:say|write|use|sign|start|end|open|close|saying|writing|using|signing|starting|ending)\\b[^.!?\\n]{0,60}\\b${MAIL}\\b`,
  "\\b(?:always|never) sign\\b",
].join("|"), "iu");
