// What Michael said about the paid Claude models (ADR-0402): the one he named, or that none may be used. Plain code reads it from
// his own words, so no model can talk its way past it. A name is taken narrowly, because it is an order to spend his money: not from
// a quote, a mail's header, what he says somebody else wrote, or a text he pasted. A "no" is taken widely, from anywhere he may have
// put it: a mistake there only means that the free models do the work.
import type { ClaudeHelper } from "../config/paid.ts";
import type { TaskOrigin } from "./initiative.ts";

const VERSION = String.raw`(?:[\s-]*\d(?:[.-]\d)?)?`;
const NAME = String.raw`(?:claude[\s-]+)?(opus|sonnet)(?![a-z])(?!\s+(?:form|structure|style|format|met(?:er|re)|rhyme|verse|lines?|files?|dei|codec|audio)\b)${VERSION}`;
const FILLER = String.raw`(?:(?:please|pls|kindly|now|then|so|just|also|only|ok(?:ay)?|this time|here|instead|rather|no|wait|actually|can|could|would|will|you|should|must|may|i|i['’]?d|want|like|let['’]?s|let us|to|better|maybe|perhaps|for (?:this|that|it))\s+)*`;
const IT = String.raw`(?:it|this|that|these|those|them|everything|the\s+[\w-]+(?:\s+[\w-]+)?)`;
/** An order at the start of a clause: "use Opus", "can you ask Sonnet", "hand this over to Opus", "I want Opus". */
const ORDER = new RegExp(String.raw`^\s*${FILLER}(?:use|ask|let|have|try|get|take|choose|pick|want|like|bring\s+in|(?:switch|change|move|go)(?:\s+(?:over|back))?\s+to|go\s+(?:with|for)|start\s+with|(?:give|hand|pass|send|leave)\s+${IT}(?:\s+over)?\s+to|(?:run|do|put)\s+${IT}\s+(?:on|in|with|through)|with|via|using)\s+(?:the\s+)?${NAME}`, "i");
/** At the end of one: "fix the parser with Opus please". */
const MEANS = new RegExp(String.raw`\b(?:with|via|using|through|on)\s+(?:the\s+)?${NAME}(?:\s+(?:please|pls|now|instead|this\s+time|for\s+(?:this|that|it)(?:\s+(?:one|job|task))?))*\s*$`, "i");
/** "Opus: ...", "Claude Sonnet 5.6, ...", "Opus 5.6 please". "Sonnet" alone may be a poem. */
const ADDRESSED = new RegExp(String.raw`^\s*(?:(?:hey|ok|dear)\s+)?(?:(?:claude[\s-]+)?(opus)${VERSION}|claude[\s-]+(sonnet)${VERSION}|(sonnet)[\s-]*\d(?:[.-]\d)?)(?:\s+(?:please|pls))?\s*$`, "i");
const SHOULD = new RegExp(String.raw`^\s*(?:(?:can|could|would|will|should)\s+${NAME}\s+\w|(?:i\s+think\s+)?${NAME}\s+(?:should|must|shall|please|pls|has\s+to|is\s+to|(?:would|might)\s+be\s+(?:best|better|good))\b)`, "i");
/** After "not Opus but": the other one, by its bare name. */
const RATHER = new RegExp(String.raw`^\s*(?:rather\s+|instead\s+)?${NAME}(?:\s+(?:please|pls|instead))?\s*$`, "i");
/** A question about them, or an order for later: the free models come first anyway. */
const ABOUT_THEM = /^\s*(?:how|what|why|which|who|where|should\s+i|did|does|do\s+you|is|are|was|were|has)\b/i;
const LATER = /\b(?:if|when|whenever|unless|in\s+case|once|next\s+time|as\s+a\s+last\s+resort)\b(?!\s+(?:possible|you\s+(?:can|like)|available))/i;
const AUDIO = /\b(?:codecs?|audio|songs?|sounds?|music|encod\w+|bitrate|ffmpeg|mp3|ogg|webm|wav|recordings?)\b/i;

/** The negations that forbid, not those that tell what happened ("you could not fix it"). */
const NOT = String.raw`\b(?:don['’]?t|do\s+not|never|not|(?:must|should|may)n['’]?t|without|stop|avoid|no\s+need\s+to|refrain\s+from)\s+(?:want\s+(?:you\s+)?to\s+|(?:\w+\s+){0,2}?)`;
const PAID = String.raw`(?:(?<!\ba\s)sonnet|opus|claude|anthropic|paid|money|credits?(?!\s+cards?))(?![a-z])`;
const DET = String.raw`(?:(?:the|any|a|my|your|more|with|by|from|via|for|of|that)\s+){0,3}`;
const FREE = String.raw`free(?:\s+(?:ones?|models?|ais?|tools?|stuff))?`;
const THIS = String.raw`(?:for\s+(?:this|it|that)|on\s+(?:this|it|that)|to\s+me|at\s+all|for\s+me|please)`;
const NO = [
  String.raw`${NOT}(?:us(?:e|ing)|ask(?:ing)?|let(?:ting)?|hav(?:e|ing)|want|need|tak(?:e|ing)|try(?:ing)?|go(?:ing)?|switch(?:ing)?|touch(?:ing)?|bother(?:ing)?|involv(?:e|ing)|wast(?:e|ing)|burn(?:ing)?|spend(?:ing)?|pay(?:ing)?|cost)\b.{0,30}?\b${PAID}`,
  String.raw`${NOT}(?:spend(?:ing)?|pay(?:ing)?|cost(?:s|ing)?|charg(?:e|ing))(?:\s+me)?(?:\s+(?:any|anything|a\s+(?:cent|penny|dollar)|dollars?)\b|(?:\s+${THIS})*\s*$)`,
  String.raw`\b(?:no|without|never|zero|not|nothing|none|skip|avoid|except|forget|disable|(?:turn|switch|hands)\s+off|no\s+need\s+for|leave|keep)\s+${DET}(?:costs?\s+)?${PAID}(?!\s+(?:on|in|to|with)\b)`,
  String.raw`\b(?:claude|opus|(?<!\ba\s)sonnet|paid\s+\w+)\s+(?:(?:is|are|stays?|should|must)\s+)?(?:not\s+(?:needed|necessary|allowed|wanted)|never|off|out|unnecessary|isn['’]?t|aren['’]?t)\b`,
  String.raw`\b(?:no|without|zero|avoid|at\s+no)\s+(?:any\s+)?(?:costs?|spending|expenses?|charges?)\b(?:\s+${THIS})*\s*$|\bcosts?\s+(?:at|to)\s+(?:zero|\$?0)\b`,
  String.raw`\b(?:only|just|solely|exclusively|strictly)\s+(?:\w+\s+){0,3}(?:${FREE}(?:\s+${THIS})*\s*$|free\s+(?:ones?|models?|ais?|tools?|stuff)\b|unpaid\b)|\b${FREE}\s+(?:only|alone)\b`,
  String.raw`\b(?:use|stick\s+(?:to|with)|stay\s+(?:with|on|at)|keep\s+(?:to|using|with)|go\s+on\s+with|rely\s+on)\s+(?:only\s+)?(?:the\s+|your\s+|my\s+)?(?:usual\s+|normal\s+)?free\s+(?:ones?|models?|ais?|tools?|stuff)\b(?!.{0,30}\b(?:rest|then|first)\b)`,
  String.raw`\b(?:do|make|fix|write|build|finish|run|solve|get|keep|leave|stay|(?:must|should|(?:has|have)\s+to)\s+be)\s+(?:(?:it|(?:this|that)(?:\s+one)?|everything|all|all\s+of\s+(?:it|this))\s+)?(?:for\s+|completely\s+|totally\s+|entirely\s+)*free(?:\s+of\s+charge)?(?:\s+please)?\s*$`,
  String.raw`^\s*(?:for\s+)?free(?:\s+of\s+charge)?(?:\s+please)?\s*$`,
  String.raw`(?:^|\s)\$\s?0(?![.,]?\d)|\b(?:0|zero)\s+(?:dollars?|cents?|usd)\b`,
  String.raw`\b(?:spend|cost|costs|pay)\s+(?:me\s+)?nothing(?:\s+${THIS})*\s*$|\bsave\s+(?:my\s+)?(?:money|credits?)\b`,
].map((r) => new RegExp(r, "i"));
/** Words about a program that calls Claude, not about who works for him ("don't call Claude for that"). */
const PROGRAM = /\b(?:calls?|called|calling)\s+(?:the\s+)?claude\b/i;
const CALL = new RegExp(String.raw`^\s*(?:please\s+)?(?:don['’]?t|do\s+not|never)\s+call\s+(?:claude|opus|sonnet)(?:\s+${THIS})*\s*$`, "i");

type Wish = ClaudeHelper | "none" | undefined;
const helperIn = (m: RegExpExecArray | null): ClaudeHelper | undefined => m?.slice(1).find((g) => /^(?:opus|sonnet)$/i.test(g ?? ""))?.toLowerCase() as ClaudeHelper | undefined;

/** What one text says, the last word counting. */
function read(text: string): Wish {
  let out: Wish;
  let refused: ClaudeHelper | undefined; // "not Opus"
  for (const line of text.split("\n")) {
    line.split(/[!?;:,]+|\.(?!\d)|\bbut\b/i).forEach((clause, i) => {
      const no = CALL.exec(clause) ?? (PROGRAM.test(clause) ? undefined : NO.map((r) => r.exec(clause)).filter((m) => m !== null).sort((a, b) => a.index - b.index)[0]);
      const said = no ? clause.slice(0, no.index) : clause;
      const name = ABOUT_THEM.test(said) ? undefined : said.split(/\b(?:and|then|so)\b/i).filter((c) => !LATER.test(c)).map((c, n) =>
        helperIn(ORDER.exec(c)) ?? helperIn(MEANS.exec(c)) ?? helperIn(SHOULD.exec(c)) ?? (i === 0 && n === 0 && c === said ? helperIn(ADDRESSED.exec(c)) : undefined)).findLast(Boolean)
        ?? (refused ? helperIn(RATHER.exec(said)) : undefined);
      if (name && !(name === "opus" && AUDIO.test(said))) out = name;
      if (!no) return;
      // "Use Sonnet, not Opus": only that one is ruled out, and the other one stays his wish.
      const about = [/\bopus\b/i, /\bsonnet\b/i].map((r) => r.test(clause.slice(no.index)));
      refused = about[0] === about[1] ? undefined : about[0] ? "opus" : "sonnet";
      if (!refused || out === undefined || out === refused) out = "none";
    });
  }
  return out;
}

const HEADER = /^\s*(?:subject|from|sent|to|cc|date)\s*:.*$/gim;
/** The marks of somebody else's text after his own first line: a quoted or forwarded mail, or one that begins with a greeting. */
const PASTED = /^\s*(?:>|from\s*:|-{3,}\s*(?:original|forwarded))|^\s*(?:dear|hi|hello|hey)\b[^\n]{0,40},\s*$/im;
const LONG = 1_200;
/** Of a longer text only its two ends are read: what he says about the models stands there, and no text can keep this busy. */
const MOST = 8_000;
/** What he says or writes to somebody else: "Tell Anna: ...", "Write him: ...", and what somebody said: "She wrote: ...". */
const TO_OTHERS = /(?:^|\n)[ \t]*(?:please\s+)?(?:tell|text|e-?mail|message|remind|reply|answer|say|send|write\s+(?:to\s+)?(?:him|her|them))\b[^:\n]{0,60}:|(?<!\bi\s)\b(?:wrote|writes|sa(?:ys|id)|ask(?:s|ed)|told|tells|repl(?:ies|ied)|texted|mailed|answered)\b[^:\n]{0,40}:/gi;
const TO_NAME = /(?:^|\n)[ \t]*(?:[Pp]lease\s+)?[Ww]rite\s+(?:to\s+)?[A-Z]\w+\b[^:\n]{0,60}:/g;
/** All of a last line that can only be meant for IMPEX: "Use Opus for this.", "Translate it with Opus". */
const PLAIN = new RegExp(String.raw`^\s*(?:(?:please|now)\s+)?(?:(?:use|ask|let|have|try|take)\s+${NAME}|[\w-]+\s+(?:it|this|that)\s+(?:with|using|via|on)\s+${NAME}|(?:claude[\s-]+)?opus${VERSION}|(?:claude[\s-]+)?sonnet[\s-]*\d(?:[.-]\d)?)(?:\s+(?:for|on|do|fix|handle|write)\s+(?:this|it|that)(?:\s+(?:one|job|task))?)?(?:,?\s*please)?[\s.!]*$`, "i");

/** His own words, as far as that can be told: no quotes, code or mail headers, and of a text he pasted only what he wrote before it, and a plain order after it. */
function own(said: string): string {
  const text = said.replace(HEADER, "")
    .replace(/["“„'‘]\s*((?:claude\s+)?(?:opus|sonnet)(?:\s+\d(?:\.\d)?)?)\s*["”“'’]/gi, "$1") // the name alone in quotes is still the name
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"]*"|“[^”]*”|„[^“”]*[“”]|«[^»]*»/g, " ").replace(/(^|[\s(:])['‘][^'‘’\n]{3,}['’](?=[\s).,!?:;]|$)/gm, "$1 ")
    .replace(new RegExp(`(${TO_OTHERS.source}).*`, "gi"), "$1").replace(new RegExp(`(${TO_NAME.source}).*`, "g"), "$1").trim();
  const first = text.indexOf("\n");
  if (text.length <= LONG && !(first >= 0 && PASTED.test(said.replace(/^\s*subject\s*:.*$/im, "").trim().split("\n").slice(1).join("\n")))) return text;
  const paragraphs = text.split(/\n\s*\n/);
  const before = (/^.{0,40},$/.test(paragraphs[0]!.trim()) ? paragraphs.slice(0, 2).join("\n") : paragraphs[0]!).replace(/:[ \t]*\n[\s\S]*$/, "").slice(0, LONG / 2);
  const last = text.slice(first < 0 ? text.length : text.lastIndexOf("\n") + 1);
  return PLAIN.test(last) || read(last) === "none" ? `${before}\n${last}` : before;
}

function wish(all: string): Wish {
  const said = all.length > MOST ? `${all.slice(0, MOST / 2)}\n\n${all.slice(-MOST / 2)}` : all;
  const his = read(own(said));
  if (his) return his;
  return read(said.length > LONG ? `${said.slice(0, LONG / 2)}\n${said.slice(-LONG / 2)}` : said) === "none" ? "none" : undefined;
}

/** The paid model he asked for by name. */
export function namedHelper(said: string): ClaudeHelper | undefined {
  const w = wish(said);
  return w === "none" ? undefined : w;
}

/** He said that no paid model may be used. */
export const declinesHelp = (said: string): boolean => wish(said) === "none";

/** The line that goes with a goal when no paid model may help it: read by `declinesHelp` where the goal runs, here or on the server. */
export const FREE_ONLY = "Use free models only.";

/**
 * What a task hands on with a job for his PC or a goal: only what he said himself while it ran. The job's own text is a model's,
 * so a name in it is nobody's order; and work that no message of his started gets free models only.
 */
export function handOn(o: TaskOrigin | undefined): { freeOnly?: true; helper?: ClaudeHelper } {
  const said = o?.wrote?.join("\n") ?? "";
  if (!o || o.unattended || o.freeOnly || declinesHelp(said)) return { freeOnly: true };
  const helper = namedHelper(said);
  return helper ? { helper } : {};
}
