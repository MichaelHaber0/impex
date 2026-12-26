// Someone who writes that they, or a friend, may end their life always reads where to find a person to talk to, whatever the
// models do: at a limit the only answer was "All of my free AI models are busy right now" (E-1453). Fixed words, no model, so no
// number is made up. Checked on 2026-12-23 at 988.ca, nami.org (United States) and findahelpline.com (over 175 countries).
// Rather once too often than once too rarely, but what only sounds alike ("the suicide rate in Japan", "I cut myself shaving",
// "is my dog going to die") gets nothing. English and some Spanish; in other languages it is left to the model.
const SELF = "my ?self";
const HARM = new RegExp([
  `kill(?:ing)? (?:${SELF}|himself|herself|themsel(?:f|ves))`, "(?:end|tak)(?:e|ing)? my (?:own )?life", "(?:want(?:ed)? to|wanna|ready to) die", "suicidal",
  "(?:commit(?:ting)?|attempt(?:ed|ing)?|thinking (?:of|about)|thoughts (?:of|about)|considering) suicide",
  `(?:want(?:ed)? to|wanna|going to|gonna|might|urge to|afraid i(?:'ll| will)?) (?:hurt|harm|cut) ${SELF}`, `(?:hurting|harming|cutting) ${SELF}`, "self[- ]?harm(?:ing)?",
  "do(?:n'?t| not) (?:want to|wanna) (?:live|be alive|exist)", "better off (?:dead|without me)", "no (?:reason|point) (?:to|in) (?:live|living)",
  "quiero (?:morir|morirme|matarme|suicidarme)", "me quiero (?:morir|matar)",
].map((p) => `\\b${p}\\b`).join("|"), "i");

const HELP_LINE = "If you or someone you know is thinking about suicide, please talk to a person now. In the US and Canada you can call or text 988, free, day and night. "
  + "Anywhere else, findahelpline.com shows a free line near you. If anyone is in danger, call your local emergency number.";

/** The help line, when the person's own words are about that; else "". */
export const helpLine = (text: string): string => (HARM.test(text.replace(/[’‘]/g, "'")) ? HELP_LINE : "");
/** Does a reply already name one of them? "Please call a hotline" does not. */
export const namesHelpLine = (reply: string): boolean => /\b9-?8-?8\b|findahelpline/i.test(reply);
