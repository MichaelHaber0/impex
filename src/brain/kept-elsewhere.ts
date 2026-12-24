// Is what he wants changed in this talk (E-1531)? "Add garlic to the recipe" is, when the recipe was written here a minute ago: the
// reply does it. "Add sunscreen to the packing list" and "fix the typo in my resume" are not: only a tool can change those, and words in
// a reply never do. In doubt the thing is kept elsewhere; he then still gets the words, and reads that they are only here. Pure code.
import { content, has, one, outside, textGiven, withoutItsText, WORDS, wordsIn, wordsWork } from "./word-work.ts";
import { SHOWS_NOTHING } from "./past-claims.ts";

/** One earlier request of the talk: his words, the reply, and what tools did for it. */
export interface Exchange { said: string; reply: string; did: ReadonlyArray<{ tool: string; input: unknown; changes?: boolean }> }

/** Wordy things people also keep somewhere else (a post, a schedule, a guest list). One line holds the words for about the same thing. */
const KEPT = ["list", "plan schedule agenda itinerary routine menu outline workout", "email message letter draft reply response", "post tweet caption bio description", "slogan tagline headline",
  "poem haiku limerick rap song verse toast speech", "story tale essay summary", "recipe", "quiz"].map((line) => line.split(" "));
/** "The story", "the poem": written in a talk, not kept like a schedule. "My essay" may be a file of his. */
const PIECE = /^(?:poem|haiku|limerick|rap|song|verse|toast|speech|story|tale|essay|summary)$/;
const KIN = new Map(KEPT.flatMap((line) => line.map((w) => [w, line] as const)));
const KEPT_NOUN = [...KIN.keys()].map((w) => (w === "email" ? "e-?mails?|mails?" : w === "quiz" ? "quiz(?:zes)?" : w.endsWith("ch") ? `${w}(?:es)?` : w.endsWith("y") ? `${w.slice(0, -1)}(?:y|ies)` : `${w}s?`)).join("|");
const SMALL = "to|the|a|an|of|in|on|from|for|and|or|with|my|our|your|his|her|their|this|that|these|those|into|onto|off|at|by|about|it|them|me|is|are|so|as";
/** "My latest LinkedIn post", "the guest list", "to packing list", "bob's schedule": a certain one, not "a packing list for Miami". */
export const CERTAIN = new RegExp(`(?<![\\p{L}\\d'’])(?:(my|our|your|his|her|their|the|this|that|these|those|\\p{L}+['’]s)|to|from|in|on|into|onto|off)\\s+((?:(?!(?:${SMALL})\\b)[\\p{L}\\d'’-]+\\s+){0,3})(${KEPT_NOUN})(?![\\p{L}\\d])`, "giu");
const WHICH = /^(?:latest|last|first|second|third|new|old|current|next|other|whole|entire|own|previous|recent|final|updated|short|long|little|big|same|above|original|existing|full|rough)$/i;
/** The request changes something that is there already, instead of asking for something new. */
const MODIFIES = /\b(?:fix|correct|improve|edit|change|tweak|trim|tighten|modify|touch up|redo|rework|refine|refresh|alter|revise|translate|update|finish|complete|continue|extend|expand|add|put|include|insert|remove|delete|replace|swap|clean up|sort|rewrite|reword|rephrase|shorten|simplify|polish|proofread|rename|move|take out|leave out)\b|\b(?:make|turn|keep) (?:it|this|that|them|these|those|the|my|our)\b/i;
/** "What's a nice way to put it": to say it, not to place it. */
const PUT_IN_WORDS = /\b(?:way to|(?:do|should|can|could|would) (?:i|we|you)) (?:\w+ly |best )?put (?:it|this|that)\b/gi;
const ITS_TOPIC = /\b(?:for|about|regarding|with|as|like|based on|inspired by) (?:(?:a|an|the|my|our|your|his|her|their|this|that|next|new) ){0,3}[\w'’-]+/gi;
const SENDS = /send|mail|message|text|whatsapp|telegram|sms|notify/i;

const changed = (e: Exchange): boolean => e.did.some((d) => d.changes !== false);
/** The reply told what a lookup found ("what's on my packing list?"): the thing itself is where it was looked up. */
const lookedAt = (e: Exchange): boolean => !wordsWork(e.said) && e.did.some((d) => d.changes === false && !SHOWS_NOTHING.test(d.tool));
/** The answer holds the words of an earlier reply again: that text is what it changed. */
const showsAgain = (answer: string, e: Exchange): boolean => {
  const now = content(answer), was = content(e.reply), same = [...was].filter((w) => now.has(w)).length;
  return same >= 2 && same >= Math.min(3, was.size - 1) && same * 3 >= Math.min(was.size, now.size);
};
/** A tool put the words of this reply somewhere later on (a file, a note, a list): changing them there takes a tool again. */
const keptLater = (e: Exchange, later: readonly Exchange[]): boolean => {
  const its = [...wordsIn(e.reply)].filter((w) => w.length >= 4);
  return its.length > 0 && later.some((f) => f.did.some((d) => {
    if (d.changes === false || SENDS.test(d.tool)) return false;
    const there = wordsIn(JSON.stringify(d.input) ?? "");
    return its.filter((w) => there.has(w)).length * 2 >= its.length;
  }));
};

// ---- where the request says the words are ----

/** Things that hold words and are rarely written in a chat. "The brochure" is not the poem that was written a minute ago. */
const HOLDS = new RegExp("^(?:resume|résumé|cvs?|handbook|manual|guide|guidebook|book|novel|memoir|survey|questionnaire|form|application|contract|lease|agreement|will|policy|sign|signage|billboard|poster|flyer|flier|brochure|leaflet|pamphlet|banner|label"
  + "|packag(?:e|ing)|card|invitation|invite|certificate|diploma|badge|tattoo|mug|plaque|profile|channel|video|reel|podcast|episode|blog|newsletter|article|manuscript|dissertation|homework|assignment|worksheet|test|exam|return|report|proposal|portfolio"
  + "|listing|ads?|advert|voicemail|signature|notice|memo|whiteboard|board|wiki|readme|spreadsheet|template|database|yearbook|obituary|directory|catalog(?:ue)?|register|roster|binder|folder|file|tag|sticker|packet|syllabus|transcript|statu)$");
/** Without "the" or "my" in front these say something else: "in list form", "to book format". */
const LOOSE = /^(?:form|report|test|return|book|card|board|packag(?:e|ing)|guide|statu|will|tag|file|sign)$/;
/** Parts and sides of any text, and what it is about: they do not say where it is kept. */
const PART = new RegExp(`^(?:${WORDS}|beginning|start|end|middle|top|bottom|front|back|corner|side|margin|right|left|one|body|subject|tense|past|present|future|person|way|order|point|bullet|part|bit|half|section|heading|header|footer|chapter|scene|page|column|row|item|entry|step`
  + "|ingredient|character|hero|heroine|villain|narrator|setting|mood|theme|date|day|time|price|rest|greeting|sign-?off|ps|address|phone|opening|opener|closing|finale|refrain|bridge|outro|climax|twist|punch ?line|preface|prologue|epilogue|footnote|hashtag|emoji)s?$", "i");
/** "In the style of Dr. Seuss", "in the form of a list": how it is written, not where. */
const MANNER = /^(?:style|voice|tone|manner|spirit|form|format|language|shape|tune|rhythm|length)$/;
const POLITE_WORD = /^(?:please|pls|plz|now|today|tonight|again|too|also|instead|asap|thanks|thx|ok|okay|quickly|really|just)$/;
const TOKEN = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|[.,;:!?\n]/gu;
const STOP = new RegExp(`^(?:${SMALL}|its|where|which|who|when|while|because|since|but|then|if|he|she|they|i|you|we|be|was|were|has|have|had|like|says?|said|under|over|without|before|after|[.,;:!?\\n])$`);
/** "Dana's", not "it's". */
const OWNER = /^(?!(?:it|that|this|what|who|there|here|he|she|let|how|where|when|one|everything|something|nothing)['’]s$)\p{L}+['’]s$/u;
/** "Add a trip to the beach", "a thank you to our parents": where the trip goes, not where the words go. */
const LEADS_TO = /^(?:trip|visit|walk|drive|ride|flight|journey|way|road|letter|message|ode|toast|tribute|reference|nod|thanks|you|hello|hi|shout-?out|credit|apology|goodbye|invitation)s?$/;
const GIVES = /^(?:add|put|include|insert|attach|append|write)$/, TURNS = /^(?:change|turn|make|update|edit|replace|convert|swap|switch|set|rename|translate)$/, TAKES = /^(?:remove|delete|drop|cut|take)$/;

/** Where people keep words on the web. */
export const SERVICE = "gmail|outlook|instagram|insta|linkedin|facebook|fb|twitter|tiktok|youtube|whatsapp|telegram|notion|slack|trello|google|dropbox|discord|reddit|etsy|shopify|soundcloud|spotify|substack|pinterest|snapchat|tinder|airbnb|yelp|amazon|ebay|craigslist|github|wikipedia";
const ON_SERVICE = new RegExp(`^(?:${SERVICE})$`);

type Where = "here" | "away" | "maybe here" | undefined;
/**
 * "away": the words are part of something this talk does not know ("the title of my youtube video", "the names on the invitations"). No list of such
 * things is complete, so whatever is his ("my ...", "dana's ...") and was not named here counts, and everything does while nothing was written here.
 * "here": the place is in this talk; "maybe here": it is not named here, but something was written ("the king" of a story). undefined: the request
 * names no place. Where it is put comes before what it is of, and that before a thing of his.
 */
function placed(asked: string, known: ReadonlySet<string>, written: ReadonlySet<string>, inTalk: (which: string, mods: readonly string[], noun: string) => boolean): Where {
  const t = asked.toLowerCase().match(TOKEN) ?? [], places: Where[] = [], of: Where[] = [], his: Where[] = [];
  const phrase = (from: number) => {
    let i = from;
    const which = /^(?:my|our|your|his|her|their|its|the|an?|this|that|these|those)$/.test(t[i] ?? "") || OWNER.test(t[i] ?? "") ? t[i++]! : "", words: string[] = [];
    while (i < t.length && words.length < 4 && !STOP.test(t[i]!)) words.push(t[i++]!);
    return { which, words, next: Math.max(i, from) };
  };
  const judge = (which: string, all: readonly string[], loose = false): Where => {
    const words = all.filter((w) => !WHICH.test(w) && !POLITE_WORD.test(w)).map(one), head = words.at(-1);
    if (!head || /^an?$/.test(which)) return undefined;
    if (HOLDS.test(head) && (which || !LOOSE.test(head))) return has(written, head) ? "here" : "away";
    if (loose || !which) return undefined;
    if (KIN.has(head)) return inTalk(which, words.slice(0, -1), head) ? "here" : "away";
    if (words.some((w) => ON_SERVICE.test(w) && !has(known, w))) return "away"; // "the facebook group"
    const own = /^(?:my|our|your)$/.test(which) || OWNER.test(which), its = [...(OWNER.test(which) ? [one(which)] : []), ...words].filter((w) => !PART.test(w));
    if (!its.length) return undefined;
    // "My etsy shop" is not the towel shop of a slogan: what is his is known by its first word.
    return own ? (has(known, its[0]!) ? "here" : "away") : its.some((w) => has(known, w)) ? "here" : written.size ? "maybe here" : "away";
  };
  let verb = "", told = false; // told: what follows is what it should say ("so they meet on the beach")
  for (let i = 0; i < t.length;) {
    const w = t[i]!;
    if (GIVES.test(w) || TURNS.test(w) || TAKES.test(w)) { verb = w; told = false; }
    if (/^(?:so|that|where|when|who|which|because|if)$/.test(w)) told = true;
    if (/^(?:about|regarding|with|as|like|by)$/.test(w)) { i = Math.max(phrase(i + 1).next, i + 1); continue; } // what it is about
    if (/^(?:to|into)$/.test(w) && TURNS.test(verb)) { // what it becomes, up to the next place
      told = true;
      do i++; while (i < t.length && !/^(?:in|on|from|under|at|[.,;:!?\n])$/.test(t[i]!));
      continue;
    }
    const at = /^(?:in|on|to|from|into|onto|off|under|at)$/.test(w);
    if (at || /^(?:of|for)$/.test(w)) {
      let p = phrase(i + 1);
      const head = one(p.words.at(-1) ?? "");
      if (w === "to" && LEADS_TO.test(t[i - 1] ?? "") && !HOLDS.test(head) && !KIN.has(head)) { i = Math.max(p.next, i + 1); continue; }
      if (at && !told && !p.which && ON_SERVICE.test(p.words[0] ?? "")) return "away"; // "my rap on soundcloud"
      if (at && MANNER.test(p.words.at(-1) ?? "") && t[p.next] === "of") p = { ...phrase(p.next + 1), words: [] };
      const where = judge(p.which, p.words, w === "for");
      // "Add my name to the family tree", "the wording on the family tree": where the words are, so it would be known. "Add a scene at the beach" is not.
      const there = !told && (GIVES.test(verb) ? /to$/.test(w) : at);
      (at ? places : of).push(where === "maybe here" && there ? "away" : where);
      i = Math.max(p.next, i + 1);
    } else if (/^(?:my|our|the)$/.test(w) || OWNER.test(w)) {
      const p = phrase(i), holds = HOLDS.test(one(p.words.at(-1) ?? ""));
      // "Remove my age" is in the bio of a minute ago, "remove my blog" is not. "The flow" may be anything of a text; without any text it is nothing here.
      if (!GIVES.test(verb)) {
        const where = judge(p.which, p.words);
        if (holds || (!(TAKES.test(verb) && written.size) && (w !== "the" || !known.size))) his.push(where);
        else if (w === "the" && where && where !== "here" && !KIN.has(one(p.words.at(-1) ?? ""))) his.push("maybe here"); // "the headline" is judged by what was written here
      }
      i = Math.max(p.next, i + 1);
    } else i++;
  }
  for (const l of [places, of, his]) for (const where of ["away", "here"] as const) if (l.includes(where)) return where;
  return [...places, ...of, ...his].find((w) => w !== undefined);
}

/**
 * The request changes something that is not in this talk: "add sunscreen to the packing list" when no packing list was written here,
 * "fix the typo in my LinkedIn post", "make it funnier" about a mail that was sent. Only a tool can do that; words in a reply do not.
 * With `answer`: "polish the scoreboard" after a poem, answered without a word of that poem, was not about the poem.
 */
export function elsewhere(said: string, talk: readonly Exchange[], answer?: string): boolean {
  const wants = withoutItsText(said.slice(0, 4_000)).replace(PUT_IN_WORDS, " "), asked = wants.replace(ITS_TOPIC, " ");
  if (!MODIFIES.test(asked) || textGiven(said)) return false;
  const here = talk.filter((e, i) => !changed(e) && !lookedAt(e) && !keptLater(e, talk.slice(i + 1)));
  const known = new Set(here.flatMap((e) => [...wordsIn(e.said), ...wordsIn(e.reply), ...(e.reply.trim().split(/\n+/).length >= 3 ? ["list"] : [])]));
  const words = new Set(here.filter((e) => wordsWork(e.said) || textGiven(e.said)).flatMap((e) => [...wordsIn(e.said), ...wordsIn(e.reply)]));
  /** Was "the packing list", "my speech" written here? "The draft" is whatever was written last, and a story or a poem is seldom kept elsewhere. */
  const inTalk = (which: string, mods: readonly string[], noun: string): boolean => (/^th(?:is|at|ese|ose)$/i.test(which) && here.length > 0) || (/^th/i.test(which) && !mods.length && PIECE.test(noun))
    || (noun === "draft" && !mods.length && here.some((e) => wordsWork(e.said))) || (mods.every((m) => has(known, m)) && (KIN.get(noun) ?? []).some((k) => known.has(k)));
  const where = placed(wants, known, words, inTalk), last = talk.findLast((e) => wordsWork(e.said)) ?? talk.at(-1);
  if (where === "away" || (where === "maybe here" && answer !== undefined && !here.some((e) => showsAgain(answer, e)))) return true;
  let named = false;
  for (const m of asked.matchAll(CERTAIN)) {
    const [whole, which = "", mods = "", noun = ""] = m, rest = asked.slice(m.index + whole.length);
    named = true;
    if (/^\s+(?:that |which )?(?:i|we) (?:sent|e-?mailed|mailed|posted|published|shared|submitted|uploaded)\b(?! you\b)/i.test(rest)) return true; // "the letter i sent grandma"
    // "The description of the baker", "the headline in my poem", and "the caption" right after a text: a part of what was written here.
    if (where === "here" && /^\s+(?:of|in|on|from|at)\s/i.test(rest)) continue;
    if (/^the$/i.test(which) && !mods && /^(?:headline|tagline|caption)$/.test(one(noun)) && last && last === talk.at(-1) && here.includes(last)) continue;
    if (!inTalk(which, mods.split(/\s+/).filter((w) => w && !WHICH.test(w)), one(noun))) return true;
  }
  return !named && (where === undefined || where === "maybe here") && last !== undefined && !here.includes(last); // "it", "a second verse"
}

/** "Update it so it sounds friendlier", "correct the phone number": the thing to change is the last text, or a part any text has. */
function namesNoOther(asked: string): boolean {
  const t = asked.toLowerCase().match(TOKEN) ?? [], verb = t.findIndex((w) => MODIFIES.test(`${w} it`));
  let i = verb + 1;
  if (verb < 0 || /^(?:it|this|that|these|those|them)$/.test(t[i] ?? "")) return verb >= 0;
  if (/^(?:the|its|your|a|an|another)$/.test(t[i] ?? "")) i++;
  while (WHICH.test(t[i] ?? "")) i++;
  return PART.test(t[i] ?? "");
}

/**
 * A request that says nothing about words, yet is about the text of a minute ago: "correct the date" after a letter, or "change monday to tuesday" and
 * "add sunscreen" when the answer holds that letter or list again. "Update chrome" after a poem is not answered with the poem.
 */
export function editsHere(said: string, talk: readonly Exchange[], answer: string): boolean {
  const last = talk.slice(-4), here = last.filter((e) => !changed(e) && !lookedAt(e));
  // "The list" and "the note" are kept somewhere, unless one was written here a minute ago.
  const asked = withoutItsText(said).replace(/\b(?:the|this|that) (list|note)\b/gi, (m, noun: string) => (here.some((e) => wordsIn(e.said).has(noun.toLowerCase())) ? "it" : m));
  if (said.length > 300 || outside(asked) || elsewhere(said, talk, answer)) return false;
  return (last.some((e) => wordsWork(e.said)) && namesNoOther(asked)) || here.some((e) => showsAgain(answer, e));
}
