// The words that ask for work on a PDF, a photo or a video somebody has (ADR-0451), for both of IMPEX's lines. Making a new picture or a
// new document is other work and has its own words.
const DO = "(?:merge|combine|join|split|separate|extract|remove|delete|take out|pull out|rotate|turn|flip|reorder|re-?arrange|put)";
export const PDF_WORDS = new RegExp([
  String.raw`\b${DO}\b[^.?!\n]{0,60}\b(?:pdfs?|pages?|files|documents|scans?)\b`,
  String.raw`\b(?:merge|combine|join) (?:these|those|them|both|all|the two)\b`,
  String.raw`\bfill(?:ed|ing)?\b[^.?!\n]{0,40}\b(?:in|out|up|forms?|fields?|w-?[2489]\b|i-9|1040|application|pdf)\b|\bfillable\b|\b(?:w-?[49]|i-9)\b`,
  String.raw`\b(?:photos?|pictures?|pics?|images?|scans?|screenshots?|jpe?gs?|these|this|them|it)\b[^.?!\n]{0,25}\b(?:in|into|to|as|as one|in one) (?:an? |one |a single )?pdf\b`,
  String.raw`\bpdf\b[^.?!\n]{0,40}\b(?:pages?|forms?|fields?|upside down|sideways|together|apart)\b|\bpages? \d+[^.?!\n]{0,30}\bpdf\b`,
].join("|"), "i");
const PHOTO = "(?:photos?|pictures?|pics?|images?|selfies?|screenshots?|headshots?)";
export const PHOTO_WORDS = new RegExp([
  String.raw`\b(?:crop|resize|re-?size|rotate|flip|mirror|sharpen|blur|brighten|darken|lighten|compress|shrink|straighten|enhance|edit|retouch|colou?rize|desaturate)\b[^.?!\n]{0,40}\b(?:${PHOTO}|it|this|that|them|these)\b`,
  String.raw`\b(?:blur|remove|change|erase|replace)\b[^.?!\n]{0,25}\bbackground\b|\bsquare (?:version|crop|one)\b`,
  String.raw`\b(?:black (?:and|&|n) white|b ?& ?w|gr[ae]yscale|monochrome|sepia|side by side|before (?:and|&) after)\b`,
  String.raw`\b(?:make|turn|get|send|convert|save|cut)\b[^.?!\n]{0,30}\b(?:it|this|that|them|${PHOTO})\b[^.?!\n]{0,25}\b(?:brighter|darker|lighter|smaller|bigger|larger|warmer|cooler|square|sharper|blurry|clearer|upright|jpe?g|png|under \d+ ?[km]b)\b`,
  String.raw`\b(?:put|add|write)\b[^.?!\n]{0,80}\b(?:on|to|over|across|under) (?:the |my |this |that )?(?:${PHOTO}|it)\b|\b(?:caption|meme|watermark)\b`,
  String.raw`\b${PHOTO}\b[^.?!\n]{0,40}\b(?:crop(?:ped)?|sideways|upside down|too (?:dark|bright|big|large)|smaller|brighter|darker|square|passport size|jpe?g|png)\b|\b(?:heic)\b`,
].join("|"), "i");
export const VIDEO_WORDS = /\b(?:watch|look at|see|summari[sz]e|describe|transcribe|explain|what(?:'?s| is| does| happens?)|who|tell me)\b[^.?!\n]{0,40}\b(?:videos?|clips?|recording|footage|screen ?recording)\b|\.(?:mp4|mov|m4v|webm)\b/i;
/** Any of them: on Michael's line the three come in one group. */
export const EDIT_WORDS = { test: (t: string) => PDF_WORDS.test(t) || PHOTO_WORDS.test(t) || VIDEO_WORDS.test(t) };
