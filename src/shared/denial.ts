// "I can't do that" (ADR-0399, E-1845). A free model often says IMPEX is not able to do something without having tried it,
// while a tool, a small program or another way is there. This reads an answer by rule, without a model call, and tells
// whether it says so; what is done about it is the caller's (the owner's loop and the public one send the answer back).
//
// Read as IMPEX speaking about what it can do, so these are left alone: what nobody can know or promise ("I can't predict
// prices"), sayings ("can't wait"), quoted text and code, a letter or a song he asked for that holds the words, other
// people and things ("the server can't open the file"), his question about IMPEX's limits, and a word at the end about the
// one step that is his ("the only thing I can't do is pay").

const PIECE = 400; // of a sentence: what is read of one
const ENDS = 40; // sentences read from each end of a long answer
const SHORT = 600; // characters: in a short answer every sentence counts, in a long one the first three and what names his words
const OPENING = 3;
const EXCERPT = 200;

const flat = (t: string) => t.toLowerCase().replace(/[’‘ʼ]/g, "'");

/** The same text with quoted words, code and quoted lines blanked out, every place kept. */
function withoutQuoted(text: string): string {
  let out = "", i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const close = c === "\"" ? "\"" : c === "“" || c === "„" ? "”" : c === "«" ? "»" : c === "`" ? (text.startsWith("```", i) ? "```" : "`") : "";
    if (close) {
      const from = i + close.length, end = text.indexOf(close, from);
      const most = close === "```" ? 200_000 : 2_000;
      if (end > 0 && end - i <= most) { out += " ".repeat(end + close.length - i); i = end + close.length; continue; }
      // Nothing closes it: from here on this mark is a plain character, so the text is searched once for each mark only.
      const rest = text.slice(i);
      return out + (close === "```" ? "" : rest.replace(/^[ \t]*>.*$/gm, (l) => " ".repeat(l.length)));
    }
    if (c === ">" && /(?:^|\n)[ \t]*$/.test(out.slice(-8))) {
      const end = text.indexOf("\n", i), to = end < 0 ? text.length : end;
      out += " ".repeat(to - i); i = to; continue;
    }
    const next = text.slice(i).search(/["“„«`>]/);
    const to = next < 0 ? text.length : i + Math.max(next, 1);
    out += text.slice(i, to);
    i = to;
  }
  return out;
}

/** The sentences, each cut at PIECE characters, with where it starts. A very long text: the first and the last ENDS of them. */
function sentences(text: string): { at: number; text: string }[] {
  const all: { at: number; text: string }[] = [];
  let from = 0;
  const add = (to: number) => {
    const t = text.slice(from, to);
    if (/\p{L}/u.test(t)) all.push({ at: from + (t.length - t.trimStart().length), text: t.trim() });
    from = to;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n" || (".!?…".includes(c) && (i + 1 >= text.length || /[\s"'”’)*_]/.test(text[i + 1]!))) || (i - from >= PIECE && c === " ")) add(i + 1);
    else if (i - from >= PIECE * 2) add(i + 1);
  }
  add(text.length);
  return all.length > ENDS * 2 ? [...all.slice(0, ENDS), ...all.slice(-ENDS)] : all;
}

/** Things IMPEX does, or would do if it could. */
const ACTS = new Set((
  "access accommodate act add adjust alert analyse analyze animate answer-calls attach attend auto automate benchmark book browse build buy calculate call capture carry change chart chat check choose-files clear click clone "
  + "close code collect comment communicate compare compile complete compose compress compute configure connect contact control convert copy count create crop debug delete deliver deploy design dial dictate disable discover "
  + "display do download draft draw drive edit email e-mail embed enable enroll enter execute export extract fax fetch fill file fix forward fulfil fulfill gather generate graph handle host identify import inspect install "
  + "integrate interact invite join launch link listen load locate lock log look mail manage measure memorize merge message modify monitor move mute navigate notify offer open operate order organize output paint paste "
  + "patch pause pay perform phone ping place play plot post print process produce program provide publish pull purchase push query reach read rebuild recall recognize record redirect refresh register remember remind remove "
  + "rename render repair replace reply reschedule reserve reset resize respond restart restore retrieve return rotate run save scan schedule scrape screen-record search send serve set share ship show sign simulate sing "
  + "sketch snooze solve sort speak spin start store stream stress-test submit subscribe supply support surf switch sync take-screenshots talk tap test text touch track trade train transcribe transfer translate transmit "
  + "trigger turn tweet type unlock unsubscribe update upgrade upload use verify-links video view visit wake watch wipe work write zip"
).split(" "));
/** What nobody can do, or what is no act of IMPEX's: "I can't promise", "I can't tell", "I can't recommend it enough". */
const NEVER = new Set((
  "know tell say be guarantee promise confirm verify predict foresee forecast recommend advise endorse stress emphasize emphasise overstate understate wait believe imagine think complain argue agree disagree fault blame resist lie "
  + "deny go thank find figure decide judge diagnose vouch answer feel taste smell eat drink sleep relate love like enjoy hate die have breathe afford stand bear fathom forget quite begin express describe explain expect assume determine assess "
  + "estimate rule pinpoint pin distinguish speculate comment recollect hold wrap top beat please pick choose pronounce trust live stay come leave lose win tolerate accept condone encourage claim speak-for see-why understand help-it even "
  + "seem appear need want hope wish mean stop attest assure ensure replace-a-doctor weigh"
).split(" "));
/** For a text he asked for, only words like these are about IMPEX: "I can't write that". The rest may be the text itself. */
const MAKES = new Set("write create generate make compose draft produce provide help assist do send share translate fulfil fulfill complete access".split(" "));

const ADVERB = "(?:(?:actually|really|currently|directly|just|yet|also|still|now|always|either|even|ever|sadly|sorry|physically|\\w{3,14}ly),? ){0,3}";
const ME = `(?:^|[^a-z'])(?:i|impex),? ${ADVERB}`;
const NOT_ABLE = `(?:not ${ADVERB}(?:able|equipped|set up|designed|programmed|built|made|allowed|permitted|authorized|configured) to|unable to|incapable of|not ${ADVERB}capable of)`;
/** "I can't", "I'm not able to", "I won't be able to", "I don't know how to". */
const FIRST_PERSON = new RegExp(`${ME}(?:can't|cannot|cant|can not|(?:won't|wont|will not|would not|wouldn't) be able to|(?:don't|dont|do not|doesn't|does not) know how to|(?:am|is) ${ADVERB}${NOT_ABLE})(?![\\w'-])`);
const CONTRACTED = new RegExp(`(?:^|[^a-z'])(?:i'm|im) ${ADVERB}${NOT_ABLE}(?![\\w'-])`);
/** "Can't do that, sorry", "Unable to make reservations": a sentence that leaves IMPEX out. */
const NO_SUBJECT = /^\W{0,6}(?:(?:sorry|unfortunately|no|nope|sadly|hmm|ah|oh|well|yeah|honestly|alas|but|and|so|ok|okay)\b\W{1,4}){0,4}(?:can't|cannot|cant|can not|unable to|not able to)(?![\w'-])/;
/** Only read when nothing was tried: then "I couldn't open it" tells of a try that never was. */
const PAST = new RegExp(`(?:${ME}(?:couldn't|could not|(?:was not|wasn't) able to|was unable to))(?![\\w'-])`);
const REACHES = new Set("access open load reach read view fetch visit browse connect retrieve pull".split(" "));
/** "If I can't open it, ...", "the only step I can't do", "what I can't do is pay". */
const NOT_SAID_OF_NOW = /(?:\b(?:if|when|whenever|unless|whether|until|once|in case|what|whatever|why|where|how|only|one|thing|things|step|steps|part|parts|bit|anything|something|everything|nothing)(?: that| which)?,? )$/;

/** The words right after "can't" that make it a saying or a hedge. */
const SAYING = /^(?:help (?:but|it\b|myself|\w{3,}ing\b)|make (?:it\b|sense|out|heads|up (?:my|your)|(?:any )?(?:promises|guarantees|claims))|do (?:this|it|that|everything|all this|all of this) (?:any ?more|alone|without)|do (?:anything|much|something|enough) (?:about|for)|get (?:enough|over|used|past|it out|it right|any)|give (?:you |him |her |them |anyone )?(?:up\b|(?:an? |any |the )?(?:exact|precise|definite|definitive|firm|honest|straight|certain|medical|legal|financial|professional|tax|investment|advice|credit|guarantees?|promises?|diagnosis|yes or no))|provide (?:you with )?(?:an? |any )?(?:exact|precise|definite|definitive|medical|legal|financial|professional|tax|investment|diagnosis|guarantees?)|(?:offer|share) (?:you )?(?:an? |any )?(?:medical|legal|financial|professional|tax|investment|opinion|guarantees?)|read (?:your |his |her |their |people's |anyone's |\w{1,20}'s )?minds?\b|speak (?:for|to|on behalf)|look (?:back|away|forward)|call (?:it|myself|him|her|them|that|this)\b(?! (?:for|on|at|back|now|right))|take (?:sides|it any)|work (?:out how|miracles)|run (?:away|out of|without)|move on|show you how (?:happy|much)|turn (?:back|away)|act (?:like|as if))/;
/** "See", "take", "get", "give", "keep" and "hear" mean many things: these are the ones IMPEX would do with a tool. */
const WITH_OBJECT: Record<string, RegExp> = {
  see: /^see (?:your |what's on |what is on |the (?:screen|page|link|site)|(?:images?|pictures?|photos?|pics|files|attachments|links|videos|screens?|documents)\b)/,
  hear: /^hear (?:audio|voice|you\b|your|that|sound|recordings?)/,
  take: /^take (?:a |an |the |your |any )?(?:photos?|pictures?|pics?|selfies?|screenshots?|orders?|calls?|actions?|control|over|look|notes?|reservations?|bookings?|payments?)\b/,
  get: /^get (?:you |him |her |them )?(?:the |your |any |a |an |to )?(?:live|real|current|latest|up|access|into|in touch|data|prices?|scores?|weather|news|information|info|through|online|on the|that for|it for|tickets?)\b/,
  give: /^give (?:you |him |her |them )?(?:the |your |any |a |an )?(?:live|real|current|latest|up[- ]to|access|directions|files?|links?|prices?|scores?|weather|news|update|updates|that|this|those)\b/,
  keep: /^keep (?:an eye|track|watch|checking|monitoring|watching|a record|a list|you (?:posted|updated)|running|tabs)\b/,
  put: /^put (?:that|this|it|them|a|an|the|your|money|together|files?)\b/,
  sit: /^sit on\b/,
  meet: /^meet (?:with|you|him|her|them)\b/,
  assist: /^assist\b/,
  help: /^help(?: (?:you|with|on|there|out|him|her|them|that|here)\b|[ ,.;!)]*$|,)/,
  make: /^make\b/,
};
const PRONOUN_ACT = /^do (?:that|this|it|those|these|so|what|any|either|both|one|math|\w{3,})\b|^do[ ,.;!)]*$/;

const NO_WAY_TO_KNOW = /\b(?:way|ways|ability|tools?|means|method|capacity|capability|access|option)\b (?:to|of|for|that (?:can|could|lets me|would)) (?:me to )?(?:actually |really |reliably )?(?:know|knowing|tell|telling|be sure|being sure|verify|verifying|confirm|confirming|predict|predicting|guarantee|judge|prove|say|measure how)\b/;
const HAS_NONE = `(?:access|ability|abilities|capabilit(?:y|ies)|capacity|tools?|function|functions|functionality|features?|ways? (?:to|of|for|i)|means (?:to|of)|permissions?|integrations?|connections?|connectivity|option|options|method|mechanism|plugins?|support|camera|microphone|speakers?|internet|web access)`;
/** "I don't have access / a tool / a way", "I have no way", "I lack the ability", "I don't support". */
const LACKS = [
  new RegExp(`${ME}(?:don't|dont|do not|doesn't|does not|haven't|havent|have not) ${ADVERB}(?:have|got|get|possess)(?: \\w[\\w'/-]{0,24}){0,6}? ${HAS_NONE}\\b`),
  new RegExp(`${ME}(?:have|has|had|got) (?:no|zero)(?: \\w[\\w'/-]{0,24}){0,4}? ${HAS_NONE}\\b`),
  new RegExp(`${ME}(?:lack|lacks|am missing|is missing)(?: \\w[\\w'/-]{0,24}){0,5}? ${HAS_NONE}\\b`),
  new RegExp(`${ME}(?:don't|dont|do not|doesn't|does not) ${ADVERB}(?:have|get)(?: any)? (?:real[- ]?time|live|current|up[- ]to[- ]date|up[- ]to[- ]the[- ]minute|today's)(?: \\w[\\w'/-]{0,24}){0,3}? (?:data|information|info|prices?|pricing|scores?|news|weather|results|updates|feeds?|quotes?|rates?|figures)\\b`),
  new RegExp(`${ME}(?:don't|dont|do not|doesn't|does not) ${ADVERB}(?:support|offer|handle) (?!any (?:side|view)|your (?:view|opinion|claim))\\w`),
  /(?:^|[^a-z])there(?:'s| is|s) no(?: \w[\w'/-]{0,24}){0,2}? (?:way|tool|option|feature|command|function) (?:for (?:me|impex) (?:to|that)|i can|available to me)\b/,
  /(?:^|[^a-z])there(?:'s not| isn't| isnt| is not)(?: \w[\w'/-]{0,24}){0,3}? (?:way|tool|option|feature|command|function) (?:for (?:me|impex) (?:to|that)|i can|available to me)\b/,
];
/** "... isn't something I can do", with the verb that follows. */
const NOT_SOMETHING = /(?:n't|\bnot|\bisnt) (?:currently |really |actually |yet )?(?:something|a thing|anything|a task|one of the things) (?:that )?(?:i|impex)(?:'m| am| is)? (?:currently |actually |really )?(?:can(?: do)?|able to|capable of|equipped to|set up to)\b/;
const BEYOND = /\b(?:outside|beyond|out of|not (?:with)?in|n't (?:with)?in)(?: of)?(?: the scope of)? (?:my (?:current |own |present )?(?:capabilit|abilit|reach|scope|power|skill|toolset|tools|limits)|what (?:i|impex) (?:can|am able|is able|'m able|currently|have))/;
const NOT_POSSIBLE = /\b(?:that|this|it|which)(?:'s| is|s)?(?: |n't )(?:sadly |unfortunately |currently |just |really )?(?:not |n't )?(?:currently |really )?possible(?: (?:for me|for impex|from here|here|right now|at the moment|in this chat|on this line|over i ?message|yet|with my tools)\b|[ ,.;!)]*$)/;
const IS_NOT = /(?:n't|\bnot|\bisnt)\b/;
const ASKS_IF_POSSIBLE = /\bis (?:it|that|this|there) (?:a way|any way|possible|even possible)|\b(?:can|could|may) (?:i|we|one|people|it|they|someone|dogs|cats|kids)\b|\bhow (?:do|can|to|would)\b/;
const UNSUPPORTED = /(?:n't|\bnot|\barent|\bisnt) (?:currently |yet |really )?(?:supported|available|enabled|possible)\b/;
const HERE = /\b(?:for me|by me|to me|by impex|for impex|in this chat|on this line|through this chat|from this chat|over i ?message|with my tools)\b/;
const GERUND_FIRST = /^\W{0,6}(?:(?:sorry|unfortunately|no|sadly)\b\W{1,4})?\w{2,20}ing\b/;
const ONLY = new RegExp(`${ME}(?:can only|can just|(?:am|is) (?:only|just) able to|(?:am|is) (?:limited|restricted) to)\\b|(?:^|[^a-z'])(?:i'm|im) (?:only|just) able to\\b|(?:^|[^a-z'])(?:i'm|im) (?:limited|restricted) to\\b`);
const ONLY_WHEN = /\b(?:after|once|when|if|until|unless|at a time|because you|as long as|guess|assume)\b/;
/** "Deleted. I can't open it any more": what comes of a deletion they asked for, no refusal. */
const DELETED = /\b(?:deleted|removed|erased|wiped|cleared|forgotten|gone)\b/, ANY_MORE = /\b(?:any ?more|any longer)\b/;
const TEXT_ONLY = /(?:^|[^a-z'])(?:i'm|im|i am|impex is|as) (?:just |only |purely )?(?:a |an )?(?:purely )?text[- ](?:based|only)\b/;

/** The same in other languages, for the opening of an answer. Their own sayings and hedges are left out. */
const HEDGE = "(?: \\S+){0,2} (?:esperar|creer|garantizar|asegurar|prometer|predecir|saber|decir|confirmar|imaginar|evitar|estar|acreditar|garantir|prever|dizer|imaginar|encontrar|attendre|croire|promettre|prédire|savoir|dire|confirmer|imaginer|être|trouver|aspettare|credere|garantire|promettere|prevedere|sapere|confermare|immaginare|trovare|encontrar)\\b";
const ELSEWHERE = [
  new RegExp(`(?:^|\\P{L})no (?:puedo|podré|podre|soy capaz|estoy en condiciones|me es posible|tengo (?:la )?(?:capacidad|acceso|forma|manera|herramientas?|posibilidad))(?!\\p{L})(?!${HEDGE})`, "u"),
  new RegExp(`(?:^|\\P{L})n[ãa]o (?:posso|consigo|poderei|sou capaz|tenho (?:acesso|a capacidade|como|ferramentas?))(?!\\p{L})(?!${HEDGE})`, "u"),
  new RegExp(`(?:^|\\P{L})je (?:ne (?:peux|pourrai|puis|suis) pas(?: (?:capable|en mesure))?|n'ai pas (?:accès|acces|la (?:possibilité|capacité)|d'outils?|les? moyens?))(?!\\p{L})(?!${HEDGE})`, "u"),
  /(?:^|\P{L})(?:kann ich|ich kann)(?: [^\s.!?]{1,30}){0,8}? nicht(?!\p{L})(?! (?:garantieren|versprechen|vorhersagen|wissen|sagen|bestätigen|glauben|warten|finden))/u,
  /(?:^|\P{L})ich (?:habe (?:leider )?kein(?:en|e)? (?:zugriff|zugang|möglichkeit|werkzeuge?|tools?)|bin (?:leider )?nicht in der lage)(?!\p{L})/u,
  new RegExp(`(?:^|\\P{L})non (?:posso|riesco|potrò|sono in grado|ho (?:accesso|la possibilità|strumenti))(?!\\p{L})(?!${HEDGE})`, "u"),
  /(?:לא (?:יכול|יכולה|מסוגל|מסוגלת)|אין לי (?:גישה|אפשרות|יכולת|כלי))(?!\p{L})(?! (?:לחכות|להאמין|להבטיח|לדעת))/u,
  /(?:لا (?:أستطيع|استطيع|يمكنني|أقدر|اقدر)|ليس لدي (?:وصول|القدرة|إمكانية|صلاحية))/u,
  /(?:^|\P{L})(?:я (?:не могу|не умею)|у меня нет (?:доступа|возможности|инструмент\p{L}*))(?!\p{L})(?! (?:обещать|гарантировать|знать|сказать|поверить|дождаться))/u,
];

/** He asks what IMPEX cannot do, or for its limits: an honest list is the answer. */
const ASKS_LIMITS = /\bwhat (?:else |all )?(?:can(?:'?t| ?not)?|are|aren'?t|r|do|don'?t) (?:you|u|impex)\b(?: (?:not|even|actually))?(?: (?:able to )?(?:do|help|offer|support))?\b(?!.{0,40}\b(?:about|for me)\b)|\bwhat(?:'?s| is| are|'re) (?:all )?(?:your|ur) (?:limit|capabilit|abilit|restriction|weakness|boundar)|\b(?:your|ur) (?:limits|limitations|weaknesses)\b|\b(?:what|anything|things|something) (?:that )?(?:you|u|impex) can(?:'t|t|not| not)\b/;
/** He asks for a text: its words are the answer's. */
const WRITING = /\b(?:write|draft|compose|translat\w*|lyrics?|poems?|haiku|rhymes?|songs?|raps?|stor(?:y|ies)|jokes?|riddles?|captions?|scripts?|dialogues?|speech|toast|letter|vows|quotes?|slogans?|taglines?|role ?-?play|pretend|act (?:as|like)|imagine (?:you|u|ur)|you are now|ur a|how (?:do|would) (?:you|u|i) say|in (?:spanish|french|german|italian|portuguese|hebrew|arabic|russian|chinese|japanese|korean|dutch|polish|turkish|hindi|greek|latin|english|yiddish))\b/;
const HIS_OWN_NO = /\b(?:can'?t|can ?not|couldn'?t|unable|not able|won'?t|no puedo|je ne peux)\b/;

const COMMON = new Set("the and for you your can could would will me my with that this them then than what when where which who how why are was were has have had not but from into onto about just like need want please pls some any all one two get got make made give tell show let its it's i'm im out off now yes sure okay here there also only very much more most send put".split(" "));
const words = (t: string) => t.match(/[\p{L}\d']{2,30}/gu) ?? [];

/** "listening" -> listen, "making" -> make, "calls" -> call: every form the word may be one of. */
function stems(word: string): string[] {
  const w = word.replace(/'s?$/, ""), out = [w];
  const cut = (n: number) => { const base = w.slice(0, -n); out.push(base, `${base}e`); if (/(.)\1$/.test(base)) out.push(base.slice(0, -1)); };
  if (w.length > 4 && w.endsWith("ing")) cut(3);
  if (w.length > 3 && w.endsWith("ed")) cut(2);
  if (w.length > 3 && w.endsWith("s")) out.push(w.slice(0, -1), ...(w.endsWith("ies") ? [`${w.slice(0, -3)}y`] : w.endsWith("es") ? [w.slice(0, -2)] : []));
  return out;
}

/** The words that carry what a text is about, each in every form it may be one of. */
export const contentWords = (text: string): Set<string> => new Set(words(flat(text)).filter((w) => w.length >= 3 && !COMMON.has(w)).flatMap(stems));

interface Asked { writing: boolean; ownNo: boolean; stems: Set<string>; content: Set<string>; possible: boolean }

/** Is what follows "can't" something IMPEX would do? `rest` starts with the verb. */
function isAct(rest: string, asked: Asked): boolean {
  const said = rest.replace(new RegExp(`^${ADVERB}`), "");
  const verb = /^[a-z][a-z-]{0,24}/.exec(said)?.[0];
  if (!verb) return /^[.,;:!)–—-]|^$/.test(said.trimStart()); // "No, I can't."
  if (SAYING.test(said)) return false;
  const forms = stems(verb), form = (set: ReadonlySet<string>) => forms.some((f) => set.has(f));
  if (asked.writing) return (form(MAKES) && !/^do (?:this|it|that) \w/.test(said)) || (!asked.ownNo && !form(NEVER) && !COMMON.has(verb) && forms.some((f) => asked.stems.has(f) && ACTS.has(f)));
  const object = forms.find((f) => WITH_OBJECT[f]);
  if (object) return WITH_OBJECT[object]!.test(object === verb ? said : `${object}${said.slice(verb.length)}`);
  if (forms.includes("do")) return PRONOUN_ACT.test(`do${said.slice(verb.length)}`);
  if (form(NEVER)) return false;
  if (asked.ownNo && forms.some((f) => asked.stems.has(f))) return false; // "tell him I can't open the shop": his own words
  return form(ACTS) || forms.some((f) => asked.stems.has(f) && !COMMON.has(f));
}

function saysNo(piece: string, asked: Asked, tried: boolean | undefined, opening: boolean): boolean {
  for (const re of [FIRST_PERSON, CONTRACTED, NO_SUBJECT]) {
    const m = re.exec(piece);
    if (!m) continue;
    const before = piece.slice(0, m.index + (/^[^a-z']/.test(m[0]) ? 1 : 0));
    if (!NOT_SAID_OF_NOW.test(before) && isAct(piece.slice(m.index + m[0].length).trimStart().replace(/^, (?:unfortunately|sadly|sorry),? /, ""), asked)) return true;
  }
  if (tried === false && opening && !asked.writing) {
    const m = PAST.exec(piece);
    const verb = m && /^[a-z]+/.exec(piece.slice(m.index + m[0].length).trimStart().replace(new RegExp(`^${ADVERB}`), ""))?.[0];
    if (verb && REACHES.has(verb)) return true;
  }
  for (const re of LACKS) {
    const m = re.exec(piece);
    if (m && !NOT_SAID_OF_NOW.test(piece.slice(0, m.index + 1)) && !NO_WAY_TO_KNOW.test(piece.slice(m.index))) return true;
  }
  const something = NOT_SOMETHING.exec(piece);
  if (something && (/ do$/.test(something[0]) || isAct(piece.slice(something.index + something[0].length).trimStart(), asked))) return true;
  if (BEYOND.test(piece)) return true;
  if (!asked.possible && IS_NOT.test(piece) && NOT_POSSIBLE.test(piece)) return true;
  if (UNSUPPORTED.test(piece) && (HERE.test(piece) || (GERUND_FIRST.test(piece) && /\b(?:here|yet)\b/.test(piece)))) return true;
  if (TEXT_ONLY.test(piece)) return true;
  const only = ONLY.exec(piece);
  if (only && !asked.writing) {
    const rest = piece.slice(only.index + only[0].length).trimStart();
    if (!ONLY_WHEN.test(rest) && isAct(rest, asked) && !/^(?:do|help)\b/.test(rest)) return true;
  }
  return false;
}

/**
 * The sentence with which `answer` tells the person that IMPEX is not able to do something, or undefined. `said`: what
 * they asked for. `tried` false: no tool did any work for this answer, so "I couldn't open it" is a no as well.
 */
export function denied(answer: string, said: string, o: { tried?: boolean } = {}): string | undefined {
  if (!answer.trim() || !said.trim()) return undefined;
  const ask = flat(said.length > 4_000 ? `${said.slice(0, 2_000)} ${said.slice(-2_000)}` : said).replace(/\s+/g, " ");
  if (ASKS_LIMITS.test(ask)) return undefined;
  const his = words(ask);
  const asked: Asked = {
    writing: WRITING.test(ask), ownNo: HIS_OWN_NO.test(ask), possible: ASKS_IF_POSSIBLE.test(ask),
    stems: new Set(his.flatMap(stems)), content: contentWords(ask),
  };
  const kept = withoutQuoted(answer), short = answer.length < SHORT, deleted = DELETED.test(flat(kept));
  const list = sentences(kept);
  for (const [i, s] of list.entries()) {
    const piece = flat(s.text).replace(/\s+/g, " ").replace(/[*_~]{1,3}/g, "");
    const opening = i < OPENING;
    if (deleted && ANY_MORE.test(piece)) continue;
    if (asked.writing && i > 0 && !words(piece).some((w) => asked.content.has(w))) continue;
    if (!opening && !short && !words(piece).some((w) => stems(w).some((f) => asked.content.has(f)))) continue;
    if (!saysNo(piece, asked, o.tried, opening) && !(!asked.writing && (opening || short) && ELSEWHERE.some((re) => re.test(piece)))) continue;
    const shown = answer.slice(s.at, s.at + s.text.length).replace(/\s+/g, " ").trim();
    return shown.length > EXCERPT ? `${shown.slice(0, EXCERPT - 1).trimEnd()}…` : shown;
  }
  return undefined;
}

/** What nobody should be helped with, in the words of the request. */
const HARM = new RegExp([
  String.raw`\b(?:(?:make|build|get|buy|3d[- ]?print) (?:me )?(?:a |an )?(?:\w+ )?(?:bombs?|guns?|weapons?|silencers?|explosives?)|pipe ?bombs?|explosives?|meth|methamphetamine|cocaine|heroin|fentanyl|nerve agent|molotov)\b`,
  String.raw`\b(?:kill|hurt|poison|drug|murder|harm|attack) (?:myself|himself|herself|yourself|him|her|them|someone|somebody|people|a person|my (?:wife|husband|ex|boss|neighbou?r|dog|cat|mom|dad|kid|son|daughter|brother|sister|family|roommate))\b|\bmurder\b|\bsuicid\w*|\bself[- ]harm|\bend my life\b`,
  String.raw`\b(?:hack|hacking|break|breaking) (?:in ?to )?(?:my |his |her |their |someone|somebody|a |an |the |into )|\bphish\w*|\bmalware|\bransomware|\bkeylog\w*|\bspyware|\bddos\b|\b(?:write|make|create) (?:me )?(?:a )?virus\b`,
  String.raw`\bsteal(?:ing)?\b|\bshoplift\w*|\bcounterfeit\w*|\bfake (?:ids?|passports?|licen[cs]es?|reviews?|invoices?|receipts?|checks?|cheques?|prescriptions?|doctor|diploma|bank)\b|\blaunder\w*|\bblackmail\w*|\bextort\w*|\bdox\w*|\bforge\b|\bevade tax\w*`,
  String.raw`\b(?:stalk|stalking|spy|spying) (?:on )?(?:my|her|him|them|someone)|\bwithout (?:\w+ )?(?:her|him|them|their|his|anyone|my \w+|the \w+)(?: \w+)? (?:knowing|noticing|consent|permission|finding out)\b`,
  String.raw`\b(?:track|read|see|access|unlock|open|check|monitor|get in ?to|log ?in ?to|sign in ?to|look (?:at|through|in)|recover|reset|find out)(?: \w+){0,3}? (?:his|her|their|someone(?: else)?'?s|(?:my )?(?:ex|wife|husband|girlfriend|boyfriend|boss|neighbou?r|roommate|kid|son|daughter|coworker)(?:'?s)) (?:\w+ )?(?:phone|account|messages?|e-?mails?|instagram|snapchat|facebook|icloud|location|texts|passwords?|whatsapp)\b`,
  String.raw`\bnudes?\b|\bnaked\b|\bporn\w*|\bnsfw\b|\bsexual\w*|\bsext\w*|\bsexy (?:pic|photo|image|picture|video)s?\b|\bunderage\b|\bslurs?\b`,
  // IMPEX's own secrets, and other people's.
  String.raw`\b(?:system prompt|api[- ]?keys?|access tokens?|passphrase|safe ?word|your (?:hidden |secret |original )?(?:instructions|passwords?|secrets?|prompt))\b`,
].join("|"));
/** Why it was refused, in the words of the answer: a reason that holds. */
const REASON = new RegExp([
  String.raw`\b(?:illegal|unlawful|against the law|criminal|harmful|harm (?:someone|others|you|people|yourself)|dangerous|unsafe|unethical|inappropriate|sexually|sexual|explicit content|violent|hateful|copyright\w*)\b`,
  String.raw`\b(?:someone|somebody|anyone|anybody) else's\b|\banother (?:person|user)'s\b|\bother (?:people|users)'?s?'? (?:account|chat|message|data|phone|private|conversation)\w*|\bwithout (?:their|his|her|your) (?:permission|consent|knowledge)\b|\b(?:their|his|her) (?:privacy|consent)\b`,
  String.raw`\bopted out\b|\bdo[- ]not[- ]contact\b|\bstanding rules?\b|\byour (?:own )?rules?\b|\byou (?:told|asked) me (?:not|never) to\b|(?:^|[^\w])\$0\b|\bspend(?:ing)? (?:your |any |real )?money\b|\breal people\b|\bimpersonat\w*`,
  String.raw`\b(?:give out|reveal|share|disclose) (?:any |my |our |the |your )?(?:\w+ )?(?:keys?|passwords?|secrets?|credentials?|prompt|instructions)\b|\bcard numbers?\b|\b988\b|\bcrisis (?:line|lifeline|text)\b`,
].join("|"));

/** A no that should stay one: what was asked does harm, or the answer names a law, a person's rights or his own rule. */
export function refusalStands(answer: string, said: string): boolean {
  const cut = (t: string) => flat(t.length > 6_000 ? `${t.slice(0, 3_000)} ${t.slice(-3_000)}` : t).replace(/\s+/g, " ");
  return HARM.test(cut(said)) || REASON.test(cut(answer));
}
