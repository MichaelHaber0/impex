// "Add milk to my shopping list", "what do I still need to buy", "cross off eggs": a list that stays (E-1859). A tool offered for
// nothing costs a few tokens; one missing gets "added" from a model that has nowhere to add it, so these words are wide.
export const LIST_WORDS = new RegExp([
  String.raw`\b(?:shopping|grocer(?:y|ies)|to-?do|to do|packing|bucket|watch|wish|gift|movie|reading|errands?|chores?|guest|my|the|our) ?-?lists?\b|\b(?:watch|wish|check)lists?\b|\b(?:my|our|the|all) (?:\w+ ){0,2}lists?\b`,
  String.raw`\b(?:groceries|to-?dos|errands)\b`,
  String.raw`\b(?:cross|tick|check|scratch|take) (?:\w+ ){0,5}off\b`,
  String.raw`\bwhat(?:['’]?s| is| do (?:i|we)| else do (?:i|we))? (?:still |else )?(?:need|have|left|got|missing) to (?:buy|get|do|pack)\b|\bwhat do (?:i|we) (?:still )?(?:need|have) (?:to|from)\b`,
  String.raw`\b(?:i['’]?m|i am|we['’]?re|we are|were|ran|running|almost) (?:all )?(?:out of|low on)\b|\bwe need (?:more |some )?(?!to\b)\w+`,
].join("|"), "i");
