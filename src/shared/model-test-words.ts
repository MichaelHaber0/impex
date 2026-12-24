// The words that ask IMPEX to test its own AI models (ADR-0398, E-1840): "do a stress test on all your models". Read the
// same way on the owner's line and on the public one, and by rule, never by a model: the test must also run while no
// model answers. Only a whole message that says this and nothing else counts; "stress test my website", "... and write a
// post about it" or "... every day at 9" goes to the model, which has the tool for it.

const WHOSE = "(?:your|ur|its|it's|impex's)(?: own)?";
const ALL = "(?:all|every|each)(?: single)?(?: one)?(?: \\d{1,3})?(?: of)?";
const KIND = "(?:(?:free|ai|llm|language|different|available|current|active|chat|connected) )*";
const MODELS = "(?:models?|llms?|ais?|ai's|brains?)";
const OWN = `(?:${ALL} )?(?:the )?${WHOSE} (?:\\d{1,3} )?${KIND}${MODELS}`;
const HAVE = `(?:${ALL}|the)(?: the)? ${KIND}${MODELS} (?:that )?(?:you|u|impex) (?:have|has|use|uses|got|run|runs|are using)`;
/** Whose models are meant is said, or it is IMPEX itself. */
const TARGET = `(?:${OWN}|${HAVE}|yourself|urself)`;
const HARD_TEST = "(?:stress|load) ?-?test";
const TEST = `(?:${HARD_TEST}|speed ?-?test|benchmark|health ?-?check|check-?up|diagnostics?|test)`;
const RUN = "(?:do|run|make|perform|start|give|execute|conduct|redo|re-?run|repeat)";
const SIZE = "(?:(?:full|complete|quick|proper|real|big|hard|massive|deep|serious|new|fresh|another|little) )*";
const REQUEST = new RegExp(`^(?:${[
  `${RUN} (?:(?:a|an|the|one|some) )?${SIZE}${TEST}s? (?:on|of|for|across|with|to|against) ${TARGET}`,
  `(?:${TEST}|check|try)(?: out| on)? ${TARGET}`,
  // "All models" of what? With "stress test" there is only one answer; "check all models" can be cars.
  `(?:${RUN} (?:(?:a|an|the|one) )?${SIZE}${HARD_TEST}s? (?:on|of|for|across) |${HARD_TEST} )${ALL} ${KIND}${MODELS}`,
  `(?:are|r) ${OWN} (?:all |still )?(?:working|up|online|ok|okay|fine|alive|healthy|running)`,
  `do ${OWN} (?:all |still )?work`,
  `(?:which|what|how many)(?: ones)?(?: of)? ${OWN} (?:is |are |r )?(?:still |currently )?(?:the )?(?:working|work|fastest|slowest|slow|broken|down|dead|up|online|failing)`,
  `how (?:are|r) ${OWN} (?:doing|holding up|performing)`,
].join("|")})(?![\\w'-])`);

const HELLO = /^(?:(?:hey|hi|hello|yo|ok|okay|so|alright|please|pls|plz|now|just|and|impex|bro|dude|man|sir)\b[ ,.!:]*)+/;
const ASKING = /^(?:(?:can|could|will|would) (?:you|u|ya) |(?:i|we) (?:want|need|asked|told) (?:you|u) to |i(?:'d| would) like (?:you|u) to |(?:go ahead and|try to|let's|lets) )/;
/** What may follow without asking for anything else: when, how, and "tell me the result". */
const HOW = /^(?:[ ,.;!?]*\b(?:please|pls|plz|now|rn|right now|today|again|asap|quick(?:ly)?|real quick|for me|one by one|individually|separately|in parallel|at once|at the same time|fully|properly|thoroughly|hard|once more|one more time|impex|bro|dude|man|sir)\b)*/;
const REPORT = /^[ ,.;]*(?:(?:and|then|&|n) )*(?:please )?(?:(?:tell|show|give|send|text) (?:me|us)|let me know|report(?: back)?|(?:list|rank|say|see) (?:which|what|them|how|the|if))\b[^.!?\n]{0,90}[ .!?]*$/;
/** Asked for in the report's words, these are other work ("... and tell me every morning", "... and send me a post for my blog"). */
const OTHER_WORK = /\b(?:write|post|publish|e?-?mail|call|build|create|fix|repair|remove|delete|buy|book|remind|schedule|every|tomorrow|weekly|daily|blog|website|pdf|word|docx?|excel|xlsx|csv|spreadsheet|document|file|table|charts?|graphs?|slides?|presentation|image|picture|voice)\b/;
const AGAIN = /\b(?:again|another|new|fresh|redo|re-?run|repeat|once more|one more time)\b/;

const plain = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** The whole message asks for a test of IMPEX's own models. `again`: he wants a new run, not the last result. */
export function asksForModelTest(text: string): { again: boolean } | undefined {
  if (text.length > 240) return undefined;
  const said = plain(text);
  const ask = said.replace(HELLO, "").replace(ASKING, "").replace(HELLO, "");
  const found = REQUEST.exec(ask);
  if (!found) return undefined;
  const rest = ask.slice(found[0].length).replace(HOW, "");
  if (!/^[ .!?]*$/.test(rest) && (!REPORT.test(rest) || OTHER_WORK.test(rest))) return undefined;
  return { again: AGAIN.test(said) };
}

const NAMED = /\b(?:stress|load|speed) ?-?test|\bbenchmark/;
const MINE = new RegExp(`\\b${WHOSE} (?:\\w+ ){0,3}(?:models?|llms?|ais?|brains?)\\b`);
const STATE = /\b(?:tests?|testing|check|works?|working|fast\w*|slow\w*|broken|down|dead|fail\w*|limits?)\b/;

/** The message is about testing IMPEX's models, whatever else it asks: the model is offered the tool for it. */
export function aboutModelTest(text: string): boolean {
  const said = plain(text.length > 2_000 ? `${text.slice(0, 1_000)} ${text.slice(-1_000)}` : text);
  return NAMED.test(said) || (MINE.test(said) && STATE.test(said));
}
