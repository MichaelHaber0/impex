// Is a message about an iPhone shortcut (Apple's Shortcuts app), and does it ask for one to be made (ADR-0384)? One answer for
// both lines: which tools to offer, what counts as finished, and that "a shortcut that texts Mom" is no order to text her now.

/** Apple's own words: nothing else is meant by them. */
const APPLE = /\bicloud\.com\/shortcuts\/|\bdescribe a shortcut\b|\b(?:siri|apple|i ?phone|ipad|ios)(?:['’]s)? (?:\w+ )?(?:short ?cuts?|automations?)\b|\bshort ?cuts? app\b|\.shortcut\b/i;
/** A shortcut of another kind: on a keyboard, on a desktop, or a quicker way. */
const OTHER = /\b(?:key ?board|desktop|windows|taskbar|start menu|excel|sheets|word|vim|vs ?code|photoshop|figma|gmail|terminal|editor|browser|command line|hot ?key)(?:['’]s)? short ?cuts?\b|\bshort ?cut keys?\b|\b(?:tak(?:e|es|en|ing)|took|cut(?:ting)?|no) (?:a |any |the )?short ?cuts\b|\btak(?:e|ing) a short ?cut\b|\bshort ?cuts? (?:for|on|to|in) (?:my |the |a |this )?(?:desktop|taskbar|start menu|folder|windows|pc|computer|laptop|key ?board)\b/i;
const WORD = /\bshort ?cuts?\b/i;
/** The phone doing something by itself, without the word: "make my iPhone read me the weather every morning". */
const PHONE = "\\b(?:my |the )?(?:i ?phone|phone|ipad)\\b";
const ALONE = new RegExp(`${PHONE}.{0,80}\\bautomations?\\b|\\bautomations?\\b.{0,40}\\b(?:on|for) ${PHONE}|\\b(?:make|have|get|set(?: up)?|want|let) ${PHONE} .{0,100}\\b(?:when(?:ever)?|every (?:day|morning|evening|night|time|hour|week\\w*)|each (?:day|morning|evening|night|time)|as soon as|automatically|by itself|on its own)\\b`, "i");

export function aboutShortcuts(message: string): boolean {
  const text = message.slice(0, 2_000);
  return APPLE.test(text) || (WORD.test(text) && !OTHER.test(text)) || ALONE.test(text);
}

const MAKE = "(?:build|make|create|generate|write|design|develop|give|set up|put together|come up with|prepare|need|want|get|send|do)";
// The thing made is the shortcut itself: not "a list of shortcut ideas", "a tweet about my shortcut".
const BETWEEN = "(?:\\s+(?!(?:about|for|of|to|with|on|in|from|that|which|and|or|by|names?|list|tweet|post|note|reminder|email|message|picture|image|icon|description)\\b)[\\w'’-]+){0,6}?";
const THING = "\\s+(?:short ?cuts?|automations?)\\b(?!\\s+(?:ideas?|names?|descriptions?|icons?|app|faster|shorter|better|tips?)\\b)";
const ASKS = new RegExp(`\\b${MAKE}\\b${BETWEEN}${THING}|^\\W*(?:an?|one|the)\\s+(?:[\\w'’-]+\\s+){0,3}short ?cut\\s+(?:that|to|for|which|where|when)\\b|\\b(?:into|as) (?:an? )?(?:\\w+ ){0,2}short ?cut\\b`, "i");
/** "How do I make one?" and "what does it do?" ask about one; "can you make one" asks for it. */
const QUESTION = /^\W*(?:how|what|why|which|where|who|is|are|does|do|did|should)\b/i;

/** Whether somebody wants a shortcut made now. */
export function asksForShortcut(message: string): boolean {
  const text = message.slice(0, 2_000);
  if (!aboutShortcuts(text) || QUESTION.test(text)) return false;
  return ASKS.test(text) || ALONE.test(text);
}
