/** "a PDF lands in Downloads", "is saved to my Scans folder": something that happens in a folder (GitHub 218). */
export const LANDS = /\b(?:lands?|arrives?|appears?|shows? up|comes? in|(?:is|are|gets?) (?:added|saved|dropped|put|downloaded)) (?:in|into|on|to) (?:[\w'-]+ ){0,3}(?:downloads?|documents|desktop|folder)\b/i;
/** The same as an order: "when a PDF lands in Downloads, summarize it". */
export const WHEN_LANDS = new RegExp(`\\b(?:when(?:ever)?|if|once|as soon as|(?:any|every|each) ?time)\\b.{0,80}?${LANDS.source}`, "i");
