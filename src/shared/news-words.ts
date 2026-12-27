// Whether a text asks what has happened in the world (E-1854): both of IMPEX's lines bring the news tool by it.
// Not "newsletter", not "what's happening at 5" (a calendar), not "any update on my order".

const OWN = "(?!(?:my|our|your|this|that|it|him|her|them|the (?:house|office|kitchen|project|order|app|site|website))\\b)";

export const NEWS_WORDS = new RegExp([
  String.raw`\b(?:news(?! ?(?:letter|paper|room))|headlines?|breaking (?:news|stor(?:y|ies))|current (?:events|affairs))\b`,
  String.raw`\bwhat(?:['’]?s| is| has been)? (?:happening|happened|going on|new) (?:right now )?(?:in|with|around|across|over in|to) ${OWN}`,
  String.raw`\b(?:the )?(?:latest|newest) (?:on|about|from|in|with) ${OWN}|\b(?:catch|bring) me up(?: to (?:date|speed))? (?:on|with) ${OWN}`,
  String.raw`\bdid (?:anything|something) (?:\w+ )?happen|\bwhat did i miss\b`,
  String.raw`\b(?:noticias|not[ií]cias|actualit|nachrichten|notizie|nieuws)|חדשות|новост|أخبار|新闻|新聞|ニュース`,
].join("|"), "iu");
