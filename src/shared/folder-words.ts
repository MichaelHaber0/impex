const PLACE = String.raw`(?:in|into|on|onto|to) (?:(?:[\w'-]+ ){0,3}(?:downloads?|documents|desktop|pictures|photos|folder)\b|[a-z]:[\\/]|~?[\\/]\w|[\w-]+[\\/]\w)`;
const COMES = String.raw`\b(?:lands?|arrives?|appears?|(?:shows?|turns?|pops?) up|comes?(?: in)?|changes?|(?:is|are|gets?) (?:added|saved|dropped|put|downloaded|moved|copied|scanned|changed|updated))`;
/** "a PDF lands in Downloads", "is saved to my Scans folder", "I put a CSV in the reports folder", "there is a new invoice in Documents/Invoices": something that happens in a folder (GitHub 218). */
const HAPPENS = String.raw`(?:${COMES}|\bI (?:save|put|drop|download|add|move|copy|scan)\b.{1,40}?|\b(?:there(?:'s| is| are) (?:an? |any |some )?new|(?:some|any)thing new|new (?:files?|scans?|pdfs?|photos?|pictures?|documents?|invoices?))\b.{0,30}?) ${PLACE}`;
/** The same as an order: "when a PDF lands in Downloads, summarize it", "rename every new file in my Scans folder". */
export const WHEN_LANDS = new RegExp(String.raw`\b(?:when(?:ever)?|if|once|as soon as|(?:any|every|each) ?time|for (?:any|every|each)|look out for)\b.{0,80}?${HAPPENS}|\b(?:every|each) new\b.{1,40}? ${PLACE}`, "i");
