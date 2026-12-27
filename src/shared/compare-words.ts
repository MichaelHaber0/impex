// Words that ask what changed between two versions of a text (ADR-0436), for both lines. Two phones or two hotels are no such thing.
const PAPER = String.raw`(?:documents?|docs?|files?|versions?|drafts?|contracts?|leases?|agreements?|texts?|pdfs?|letters?|polic(?:y|ies)|proposals?|essays?|terms|clauses?|revisions?|copies|attachments?|cvs?|resumes?|manuscripts?|nda|offers?)`;
export const COMPARE_WORDS = new RegExp([
  String.raw`\b(?:compar\w+|diff|differen\w+|discrepanc\w+)\b(?:[^.!?\n]|\.(?=\w)){0,60}\b${PAPER}\b`,
  String.raw`\b${PAPER}\b(?:[^.!?\n]|\.(?=\w)){0,60}\b(?:compared?|diff|differ(?:s|en\w+)?|the same|identical|match(?:es)?)\b`,
  String.raw`\bred-?lin(?:e|ed|ing)\b|\btrack(?:ed)? changes\b|\bmark(?:ed)?[- ]?up (?:the )?changes\b`,
  String.raw`\bwhat(?:'s|’s| is| has| have| did| was| were)? ?(?:they|he|she|the \w+|exactly|all)? ?(?:change\w*|differ\w*|been (?:changed|added|removed)|added|removed|new) (?:between|from|in|since|to|here)\b(?:[^.!?\n]|\.(?=\w)){0,60}\b${PAPER}\b`,
  String.raw`\b(?:old|new|first|second|earlier|latest|previous|original|signed|final|updated|revised) (?:version|draft|copy|contract|lease|agreement|text)\b(?:[^.!?\n]|\.(?=\w)){0,60}\b(?:chang\w+|against|versus|vs|with the (?:old|new|first|second|earlier|latest|previous|original|signed|final|updated|revised))\b`,
  String.raw`\bwhat(?:'s|’s| is| has| did)? ?(?:they|he|she)? ?(?:chang\w+|different)\b[^.!?\n]{0,12}[?.!]?\s*$`,
].join("|"), "i");
