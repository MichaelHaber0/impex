// Which failing tool a plan step is about (E-1392): the one it names, or the one whose own work its words describe. The verb alone does
// not say it: "Check the opening hours" has nothing to do with a failed test of a website; "Check on a phone", "Final check" and "Package
// and deliver" have. Deterministic: what the verb is done to is read from the words around it.

const SITE = "(?:web)?(?:sites?|pages?|apps?)|websites?|landing|homepage|html|css|layouts?|links?|forms?|flows?|buttons?|navigation|mobile|desktop|tablet|phones?|screens?|browsers?|chrome|responsive\\w*|accessib\\w*|a11y|viewports?|quality|functionality|usability|errors?|issues?|problems?|bugs?|findings?|blockers?|cart|checkout|shop|store|blog|portfolio|dashboard";
const FILES = "files?|folders?|zips?|archives?|packages?|downloads?|documents?|(?:web)?sites?|websites?|apps?";
const work = (tool: RegExp, verb: RegExp, thing: string) => ({ tool, verb, thing: new RegExp(`^(?:${thing})$`) });
const CHECK = /^(?:re)?(?:check(?:s|ed|ing)?|test(?:s|ed|ing)?|verif(?:y|ies|ied|ying|ication))$/;
const BUILD = /^(?:re)?buil(?:d|ds|t|ding)$/;
const WORK = [
  work(/^site_check$/, CHECK, SITE),
  work(/^site_build$/, BUILD, SITE),
  work(/^site_package$/, /^packag(?:e|es|ed|ing)$/, FILES),
  work(/^(?:site|cloudflare_pages)_publish$/, /^publish(?:es|ed|ing)?$/, SITE),
  work(/^workspace_deliver$/, /^deliver(?:s|ed|ing)?$/, FILES),
  work(/^self_check$/, CHECK, "code|changes?|fix(?:es)?|impex|suite"),
  work(/^ui_check$/, CHECK, "ui|interface|screens?|pages?|windows?|panels?|buttons?|layouts?|apps?"),
  work(/^adapter_build$/, BUILD, "adapters?|connectors?|tools?|integrations?"),
];
/** Words that say nothing about what the work is done to. */
const SMALL = /^(?:the|an?|all|any|every|each|both|whole|entire|full|final|finished|last|first|second|next|new|real|own|our|my|his|her|him|their|them|its?|this|that|these|those|is|are|was|were|be|been|has|have|and|then|again|once|more|quick|thorough|complete|automat\w+|manual\w*|visual\w*|run|do|perform|ensure|make|sure|results?|work|works|working|everything|properly|correctly|fully|locally|live|passes|passed|ok)$/;
/** Where the words about the verb end. After a preposition the thing may still come ("on a phone"), after the others it does not. */
const PREPOSITION = /^(?:on|in|at|for|of|with|against|across|inside|from|to|by|about|via|using)$/;
const STOP = /^(?:and|or|but|then|until|so|if|when|while|before|after|[^\p{L}\p{N}])$/u;
/** The step reads a fact, whatever stands beside it ("the phone number", "the site's opening hours"). */
const FACT = /^(?:numbers?|prices?|pricing|hours?|times?|address(?:es)?|names?|facts?|details?|data|costs?|rates?|dates?)$/;
/** A page or site of somebody else is something to read, not the work. */
const NOT_OURS = /^(?:current|existing|old|other|competitors?|suppliers?|rivals?)$|['\u2019]s$|s['\u2019]$/;

function about(words: readonly string[]): string[] {
  const end = words.findIndex((w) => STOP.test(w) || PREPOSITION.test(w));
  return (end < 0 ? words : words.slice(0, end)).filter((w) => !SMALL.test(w));
}

/** Whether the words describe this work on this thing; `reads`: work that may also be done to somebody else's thing. */
function describes(title: string, verb: RegExp, thing: RegExp, reads: boolean): boolean {
  const words = title.toLowerCase().match(/[\p{L}\p{N}_]+(?:['\u2019][\p{L}]*)?|[^\s\p{L}\p{N}_]/gu) ?? [];
  const is = (w: string) => thing.test(w.replace(/['\u2019]s?$/, ""));
  const fits = (phrase: string[]) => phrase.some(is) && !phrase.some((w) => FACT.test(w) || (reads && NOT_OURS.test(w) && !is(w)));
  return words.some((w, i) => {
    if (!verb.test(w)) return false;
    const rest = words.slice(i + 1);
    const object = about(rest);
    if (object.length) return fits(object);
    const next = rest.findIndex((x) => !SMALL.test(x));
    if (next >= 0 && PREPOSITION.test(rest[next]!)) {
      const behind = about(rest.slice(next + 1));
      if (behind.length) return fits(behind);
    }
    const before = about(words.slice(0, i).reverse());
    return !before.length || fits(before);
  });
}

/** The failing tool a step's title stands for. One that another tool made up for since (`otherwise`) counts only where it is named. */
export function toolOfStep(title: string, failing: ReadonlyMap<string, string>, otherwise?: ReadonlySet<string>): string | undefined {
  return [...failing.keys()].find((t) => {
    if (new RegExp(`(?<!\\w)${t.replace(/[^\w]/g, "\\$&")}(?!\\w)`, "i").test(title)) return true;
    const w = otherwise?.has(t) ? undefined : WORK.find((x) => x.tool.test(t));
    return w !== undefined && describes(title, w.verb, w.thing, w.verb === CHECK);
  });
}
