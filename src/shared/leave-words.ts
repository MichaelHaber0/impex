// Words by which a message is about when to leave (ADR-0441), on both lines.
const GOES = "(?:leave|leaving|head (?:out|over|off)|set (?:off|out)|get going|be on my way)";
export const LEAVE_WORDS = new RegExp([
  `\\b(?:when|what time|how early|how late|by when)\\b[^.!?\\n]{0,40}\\b${GOES}\\b`, "\\b(?:when|what time|how early) (?:should|do|must|shall|would) (?:I|we) (?:\\w+ ){0,3}?go\\b",
  `\\b(?:remind|tell|text|ping|alert|warn|notify|nudge)\\b[^.!?\\n]{0,60}\\b(?:to leave|leave (?:for|by|in time|the house|home|now)|leaving|head (?:out|over)|set off|time to go)\\b`,
  "\\bleave[- ](?:reminders?|by|time)\\b|\\btime to leave\\b", "\\b(?:need|have|got|gotta|must|should) (?:to )?be (?:at|in|there|back)\\b", "\\bmy (?:home|work|office)(?: address)? is\\b|\\b(?:I|we) (?:live|work) (?:at|on) \\d",
].join("|"), "i");

const TELLS = /\b(?:remind\w*|alarm|nudge|ping|alert|notify|wake)\b|\b(?:text|message|tell|warn|buzz) me (?:\d+ \w+ before|before|(?:when|once|as soon as) (?:it['’]?s|it is|I (?:have|need|must|should|got) to|time|to))\b|\blet me know (?:\d+ \w+ before|when (?:it['’]?s|I (?:have|need|must|should) to|to))\b/i;
const NONE = /\b(?:don['’]?t|do not|no|without|not|never|skip) (?:[\w'’]+ ){0,4}?(?:remind\w*|alarm|alert|notif\w*)\b|\bjust (?:tell me|the time|wondering|curious)\b/i;
/** Whether their words ask for a reminder and not only for the time: "when should I leave?" asks for none. */
export const wantsReminder = (said: string): boolean => TELLS.test(said) && !NONE.test(said);
export const wantsNone = (said: string): boolean => NONE.test(said);

/** How every such reminder begins: its words are written by code, so it is known by them. */
export const LEAVE_REMINDER = /^Leave (?:now|in \d+ min(?: \([^)]{1,20}\))?) for /;
