// When a message is about the book of dated entries (ADR-0430): read on both lines, to offer its tools. A tool offered for nothing
// costs a few tokens; one that is missing gets "written down" by a model that has nowhere to write, so these words are wide.
const PEOPLE = String.raw`(?:me|us|him|her|them|you|\p{Lu}\w+)`, MONEY = String.raw`(?:[$€£¥₪₹] ?\d[\d.,]{0,15}|\d[\d.,]{0,15} ?(?:[$€£¥₪₹]|dollars?|bucks?|euros?|pounds?|quid|shekels?|nis|usd|eur|gbp|pesos?|rupees?|yen))`;
const words = (parts: readonly string[]) => new RegExp(parts.join("|"), "iu");
export const RECORD_WORDS = {
  owed: words([
    String.raw`\b(?:owes?|owed|owing|ious?|i\.o\.u)\b`, String.raw`\b(?:paid|pay|pays|payed) (?:\w+ ){0,2}back\b|\brepaid\b|\bpaid ${PEOPLE} (?:the |my |that |his |her )?(?:${MONEY}|\d)`,
    String.raw`\bgave (?:me|us|him|her|them) [^.!?\n]{0,20}\bback\b|\b(?:has|have)n['’]?t paid\b|\bpaid (?:me|us)\b`, String.raw`\b(?:lent|loaned|borrowed|spotted) \b|\bdebts?\b|\bsettle(?:d)? up\b|\bwe(?:['’]?re| are) (?:even|square)\b`,
  ]),
  spending: words([
    String.raw`^\W*\d{1,6}(?:[.,]\d{1,2})? (?:for|on) \p{L}|\bbought [^.!?\n\d]{1,40}\d|\bgot [^.!?\n\d]{1,40} for [$€£¥₪₹]?\d`,
    String.raw`\b(?:spent|spend|spending|expenses?|budgets?|splurged)\b`, String.raw`\b(?:paid|cost me|cost us|bought|shelled out|dropped|charged)\b[^.!?\n]{0,60}${MONEY}|${MONEY}[^.!?\n]{0,40}\b(?:on|for|at) \w+`,
    String.raw`\b(?:groceries|gas|lunch|dinner|breakfast|coffee|rent|taxi|uber|tickets?) (?:was|were|cost|came to|for) [^.!?\n]{0,12}\d`, String.raw`\bhow much (?:money )?(?:did|have|do) (?:i|we)\b[^.!?\n]{0,40}\b(?:pa(?:y|id)|us(?:e|ed)|blown|blow)\b`,
  ]),
  habit: words([
    String.raw`^\W*(?:i )?(?:just )?did (?:my|the) \p{L}[^?]*$|\bstart \p{L}+ing\b[^.!?\n]{0,40}\b(?:every|each) (?:day|morning|night|evening|week)\b`,
    String.raw`\b(?:habits?|streaks?|days? in a row)\b`, String.raw`^\W*(?:[\p{L}'’-]{1,30} ){1,3}done\W*$|^\W*done (?:with |my |the ){0,2}(?:[\p{L}'’-]{1,30} ?){1,2}\W*$`, String.raw`\bmark\b[^.!?\n]{1,40}\b(?:done|off|complete)\b`, String.raw`\b(?:start(?:ed)?|keep|kept|stop|been) track(?:ing)?\b|\btrack (?:my|that i|whether i|if i|when i)\b`,
    String.raw`\blog (?:that i|my) (?!hours|time)\w+`, String.raw`\b(?:did i|have i|i) (?:already )?(?:t(?:a|oo)ken?|do|did|done|go|went|meditated?|exercised?|work(?:ed)? out|read|run|ran|stretch(?:ed)?|floss(?:ed)?|journal(?:ed)?)\b[^.!?\n]{0,40}\b(?:today|yesterday|this week|again)\b`,
  ]),
  time_log: words([
    String.raw`\b(?:time ?sheets?|time track(?:ing|er)|clock(?:ed|ing)? (?:in|out|me)|billable)\b`, String.raw`\b(?:start|stop|pause|resume|end|begin|keep) (?:\w+ )?(?:tim(?:er|ing)|track(?:ing)? (?:my )?time|the clock)\b|\btrack(?:ing)? (?:my )?(?:time|hours)\b`,
    String.raw`\bhow (?:many hours|much time|long)\b[^.!?\n]{0,40}\b(?:i|we)\b[^.!?\n]{0,40}\b(?:on|work\w*|spen[dt])\b`, String.raw`\b(?:log|add|put)\b[^.!?\n]{0,20}\b(?:hours?|hrs?|minutes?|mins?|h)\b`, String.raw`\bi worked\b|\b(?:hours|time) by (?:project|client)\b|\bwhat(?:['’]?s| is) running\b|\bmy (?:hours|time) (?:this|last|for|on)\b|\b(?:switch|move) (?:me )?to (?:the |my )?\w+ (?:project|work|client)\b`,
  ]),
  saved_links: words([
    String.raw`\b(?:bookmark\w*|read(?:ing)?[- ]?(?:it )?(?:list|later)|watch(?:ing)?[- ]?(?:it )?later|saved (?:links?|articles?|pages?|videos?|posts?)|my (?:links|saves|unread))\b`,
    String.raw`\b(?:save|keep|stash|store|remember)\b[^.!?\n]{0,40}\b(?:links?|articles?|pages?|urls?|videos?|posts?|sites?|for later)\b`, String.raw`\b(?:save|keep|stash|for later|later:?)\b[^\n]{0,60}\bhttps?://`, String.raw`\bhttps?://\S{1,400} [^\n]{0,60}\b(?:save|later|keep)\b`, String.raw`\bwhat (?:did|have) i sav`, String.raw`\bmark\b[^.!?\n]{1,60}\bas (?:un)?read\b`,
  ]),
  journal: words([String.raw`\b(?:journals?|journal(?:l)?ing|diary|diaries)\b`, String.raw`\bwhat did i (?:write|do|note)\b[^.!?\n]{0,30}\b(?:yesterday|last|on|this)\b|\bhow (?:was|were) my (?:day|week|month)\b`]),
} as const;
export const aboutRecords = (text: string): boolean => Object.values(RECORD_WORDS).some((w) => w.test(text));
