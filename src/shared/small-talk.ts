// What needs nothing but a friendly word back (E-408, E-1521). Pure code for both lines.
//
// Only messages made up of these words count. "Short" is not "easy": "what song is this", "no", "finish it" and "who wrote
// sapiens" are a few words each and need the whole conversation or real knowledge, and handing every short message to the
// smallest free models is why they were misread (2026-12-22, both lines).

const SOCIAL = "(?:hi|hey|hello|yo|hiya|howdy|thanks|thank you|thx|ty|cheers|good (?:morning|afternoon|evening|night)|how are you(?: doing| today)?|how'?s it going|what'?s up|that'?s all|that is all|that'?s it)";
const FILL = "(?:a lot|a ton|so much|very much|again|there|everyone|you|impex|jarvis|too|man|mate|buddy)";
const SMALL_TALK = new RegExp(`^${SOCIAL}(?: ${FILL})*(?:[,!.?\\s]+${SOCIAL}(?: ${FILL})*)*[!.?\\s]*$`, "i");

/** A greeting or thanks and nothing else: one cheap call, no tool specs. "Ok", "cool" and "great" are usually a go-ahead to an offer. */
export function isSmallTalk(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 60 && SMALL_TALK.test(t);
}

const REACTION = "(?:impex|jarvis|lol|lmao|rofl|ha(?:ha)+h?|hehe|wow|nice(?: one)?|cool|great(?: job| work)?|good (?:job|work|one)|well done|awesome|amazing|perfect|love it|bravo|congrats|bye(?: bye)?|goodbye|see (?:you|ya)(?: later| soon| tomorrow)?|later|gn|gm|sup|welcome|you'?re welcome|np|no problem)";
const BANTER = new RegExp(`^(?:${SOCIAL}|${REACTION})(?: ${FILL})*(?:[,!.?\\s]+(?:${SOCIAL}|${REACTION})(?: ${FILL})*)*[!.?\\s\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}]*$`, "iu");

/** Small talk, a reaction or just the name: nothing to look up, work out or do, so the quickest model may answer it. */
export function isBanter(text: string): boolean {
  const t = text.trim().replace(/’/g, "'");
  return t.length > 0 && t.length <= 80 && !/\n/.test(t) && BANTER.test(t);
}
