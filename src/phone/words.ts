// The words that ask for the computer's screen on the phone (ADR-0457): "FaceTime me", "show me my PC", "let me control Dive". A phrase
// decides, never a model; anything longer ("FaceTime my mom at 5", "show me my PC's price") stays a normal message.

const PC = "(?:my |the )?(?:pc|computer|desktop|laptop|screen|(?:pc|computer|laptop)(?:'?s)? screen)";
const DIVE = "(?:impex )?(?:dive|sky ?dive)";
const TAIL = "(?: (?:please|now|right now|real quick|quick(?:ly)?|from (?:here|my (?:i?phone|cell))|on (?:my (?:i?phone|cell)|facetime|here)|(?:so|and) i can (?:see|control|use) (?:it|my (?:pc|screen|computer))|(?:with|using|and show me|and show) " + PC + "))*";
const ASKS = new RegExp(`^(?:(?:hey|hi|ok|okay|yo)[ ,]+)?(?:impex[ ,]+)?(?:(?:can|could|will|would) (?:you|u) (?:please )?|(?:please )|(?:let'?s )|(?:i (?:want|wanna|need|'?d like)(?: to)? ))?(?:${[
  "/facetime", "/pc", "facetime(?: me| you| u| call)?(?: back)?", "(?:call|ring) me (?:on|over|with|by|via) facetime",
  `(?:show|give)(?: me)? ${PC}`, `(?:let me |to )?(?:see|control|watch|use) (?:${PC}|${DIVE})`, `(?:start|open) ${DIVE}`, `connect(?: me)? to ${PC}`, DIVE,
].join("|")})${TAIL}\\s*[?!.]*$`, "i");
const plain = (text: string) => text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

/** The FaceTime link of an iPhone, exactly: only this address is ever opened, and only with the two keys Apple puts into it. */
const LINK = /https:\/\/facetime\.apple\.com\/join\/?#v=1&p=[\w-]{8,64}&k=[\w-]{40,64}(?:&l=[^\s&#<>"']{0,200})?/i;
export const facetimeLink = (text: string): string | undefined => LINK.exec(text)?.[0];

/** The whole message asks for the computer on the phone, or is a FaceTime link. */
export function asksForPc(text: string): boolean {
  const link = facetimeLink(text), rest = plain(link ? text.replace(link, " ") : text).replace(/^(?:join|here|join (?:me|this|here)|this one|my link)?[ :,.!]*$/i, "");
  return rest ? ASKS.test(rest) : Boolean(link);
}

/** "my pc 1234 5678": the code the phone's page shows once, so that this chat belongs to that computer. */
export const pcCode = (text: string): string | undefined => /^my (?:pc|computer) ([0-9]{4}) ?([0-9]{4})[.!]?$/i.exec(plain(text))?.slice(1).join("");
/** Ends the tie between the chat and the computer. */
export const forgetsPc = (text: string): boolean => /^(?:disconnect|forget|remove|unlink) (?:my |the )?(?:pc|computer)[.!]?$/i.test(plain(text));
