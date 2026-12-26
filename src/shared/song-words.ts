// Songs from the words people type (ADR-0378). Pure code for both lines: what a message about a song asks for, how well
// half-remembered words fit a lyrics text, and which line comes next in it. The lookups are in tools/builtin/song.ts.
// Nothing here makes up a word of a song: every line that is quoted comes out of a lyrics text that was looked up.
import { isBanter } from "./small-talk.ts";
import { meant, says, slips } from "./typos.ts";

// ------------------------------------------------------------------ what the message asks

export interface SongAsk {
  /** `next`: the words that follow; `which`: what song it is; `lyrics`: the words of a song (a title or a line was given). */
  want: "next" | "which" | "lyrics";
  /** The line or title in the person's own spelling. Never a model's version of it (E-1520). */
  words: string;
}

/** Words that say the message is about a song. Nothing is looked up without one of them. */
const SIGNAL = new Set(["lyrics", "lyric", "song", "songs", "tune", "verse", "chorus", "sings", "sang"]);
const NEXT = new Set(["finish", "complete", "continue", "next", "rest", "remaining", "following", "missing", "after", "sing"]);
/** Words of a request about a song that are not part of the song. Taking one too many off a line does no harm: it is matched loosely. */
const ASKING = new Set([...SIGNAL, ...NEXT, ...("a actual all am any are at by can carry come comes could did do does exact find for from full get give go goes going google "
  + "guess has have hey help hi how identify impex in is it its just know like line lines look me name named now of ok okay on or please pls plz recognize recognise remember s say says search send show some "
  + "tell that thats the these this those to track try u up was wat what whats which who whole whos will with word words you your called and part bit").split(" ")]);
/** The words a mistyped one is held against: "fiunish teh lyrcs". */
const COMMAND = ["lyrics", "lyric", "finish", "continue", "complete", "verse", "chorus", "song", "songs", "next", "line", "lines", "the", "what", "which", "sings", "rest"];

// Words of their own to write, a player, the meaning, or a question of fact ("what song won the Grammy in 2024"): work for a
// model or another tool, never a lookup of words. Leaving one out too many costs a model call, not a wrong answer.
const NOT_A_LOOKUP = /\b(?:write|wrote|written|compose[sd]?|make\s+up|rap|rhym\w+|rewrite|translat\w+|parody|original|(?:my|our)\s+(?:own\s+)?(?:\w+\s+)?(?:songs?|lyrics|verse|chorus|poem|track|album)|new\s+(?:verse|song|lyrics|chorus)|for\s+(?:my|our)|for\s+(?:an?|the|some|his|her|their)\s+(?:[\w'’]+\s+)?(?:card|toast|speech|vows|wedding|funeral|birthday|anniversary|party|caption|post|tattoo|shirt|poster|video|invitation|graduation)|play(?:s|ed|ing|lists?)?|download\w*|mp3|spotify|volume|queue|record\w*|upload\w*|poem|essay|homework|meaning|means?|about\s+the\s+(?:song|lyrics)|remind|songs?\s+(?:list|should|for(?!\s+me\b)|about|like|similar)|grammys?|billboard|charts?|number\s+one|most\s+(?:popular|famous|streamed)|movie|film|episode|season\s+\d+|album|released?|came\s+out|commercial|trending|recommend\w*|suggest\w*|(?:19|20)\d\d)\b/i;
/** "The song that GOES", "which song has the LINE", "what song IS THIS": the words that follow are words of the song, not a fact or a story about it. */
const POINTS_AT_WORDS = /(?:^| )(?:goes|go|going|says?|lines?|words?|lyrics?|verse|chorus)(?: |$)|(?:^| )(?:is|whats) (?:this|that|it|these|those)(?: from)?$|(?:^| )(?:sings|sang)$/;
/** Words that ask: without one of them "those lyrics hit me hard" and "she sent me the lyrics" only say something about a song. */
const ASKS_FOR = new Set("what whats wat which give show get find search look google tell send say sing know remember name guess identify recognize recognise track".split(" "));
/** "The song SARAH AND I HEARD at the clinic", "the lyrics I SENT you": where they know it from, no words of it. */
const FROM_WHERE = /^(?:(?:that|which|who|when|where|while) )?(?:(?:my|your|his|her|our|their) )?[\p{L}'’]+(?: and (?:i|me|my [\p{L}]+|[\p{L}]+))? (?:just |once |always )?(?:sent|gave|told|showed|saved|made|shared|posted|texted|e-?mailed|mentioned|heard|found|sang|loves?|loved|likes?|liked|danced|wrote|wants?|wanted|needs?|needed|asked)\b/iu;
/** A second request behind the line needs a model as well. */
const AND_MORE = /\s(?:and|then|also)\s+(?:then\s+|also\s+)?(?:tell|send|text|e-?mail|explain|translate|give|show|write|(?:who|what|when|why|how)(?:['’]?s)?|save|add|make)\b/i;
/** A message that asks for something is not a line of a song. A greeting in front asks for nothing: "hello darkness my old friend". */
const A_REQUEST = /^\s*(?:(?:please|pls|can|could|would|will|hi|hello|hey|impex|you|u)[\s,]+)*(?:remind|send|e-?mail|text|call|set|add|delete|remove|open|check|cancel|schedule|book|buy|order|make|create|write|draft|search|look|find|show|tell|give|list|(?:what|who|when|where|why|how)(?:['’]?s|['’]re)?|whom|which|is|are|do|does|did|can|could|should|will|would|yes|no|ok|okay|thanks|thank|stop|continue)\b/i;

/** Work, by its first word or by what it is about: in a bare line such words say that it is no line of a song. */
const WORK = new RegExp(String.raw`^\s*(?:(?:please|pls|now|then|also|just|ok|okay|so|and|to|i|want|need|let['’]?s|let|me|us)[\s,:]+)*(?:build|export|import|summari[sz]e|sum up|analy[sz]e|compare|research|study|refactor|repair|extract|convert|merge|(?:un)?install|deploy|scan|sort|rename|calculate|compute|generate|produce|organi[sz]e|review|proofread|shorten|prepare|plan|index|connect|forward|reply|respond|post|publish|brief|clean|fix|work out|go through|sign me up|look up|follow up|save|track|monitor|load|update|edit|(?:un)?mute|decide|explain|describe|transcribe|test|design|print|copy|upload|rank|chase|total)\b`
  + String.raw`|\b(?:e-?mails?|inbox|files?|folders?|csv|pdf|excel|spreadsheets?|reports?|invoices?|web ?sites?|web ?pages?|landing page|apps?|code|bugs?|repo|scripts?|modules?|projects?|meetings?|calendar|appointments?|reminders?|notes?|lists?|to-?dos?|contacts?|customers?|clients?|suppliers?|orders?|prices|budget|totals?|accounts?|passwords?|settings?|servers?|pc|laptop|computer|screenshots?|documents?|slides?|presentation|tasks?|business|data|browser|printer|receipts?|alerts?|crm|deadlines?|menu|logo|error)\b`
  + String.raw`|\.(?:csv|pdf|xlsx?|docx?|pptx?|txt|md|json|[mc]?[jt]s|py|html?|css|png|jpe?g|zip)\b`, "i");

const SONG = /\b(?:lyrics?|songs?|verses?|chorus|sings?|sang|sung|singer|tune|hook|(?:next|last|first|second) (?:line|verse|part)|(?:it|that|which|one|something) goes(?: like)?|shazam)\b/i;
/** Words of a song there is, also for a card or a speech: "the words to daisy bell", "a line from", "the next verse of". */
const OUT_OF_ONE = /\b(?:the|a|an|one|two|three|\d+|few|some|first|last|next|opening|exact|real) (?:words|lines?|verses?|chorus|hook|lyrics) (?:from|of|to) (?!(?:say|use|tell|describe|express|write|read|put|my|your|his|her|our|their|this|that|it|an?(?: new)? (?:song|poem|rap|tune|jingle))\b)/i;
/** A song to hear or to write, not one to find. */
const TO_PLAY = /\b(?:play(?:s|ed|ing|lists?)?|spotify|volume|queue|pause|skip|download\w*|mp3|record\w*|upload\w*)\b/i;
const TO_WRITE = /\b(?:writ(?:e|ing)|compose|make\s+up|rap|rhym\w+|rewrite|parody)\b/i;

/** The message says itself that it is about a song there is: not a Bible verse, a line of a file, or a song to write. */
export const saysSong = (text: string): boolean => says(text, /\b(?:lyrics?|songs?|chorus|sings?|sang|sung|singer)\b/i) && !TO_PLAY.test(text) && (!TO_WRITE.test(text) || OUT_OF_ONE.test(text));

/**
 * Whether the song tool should be at hand for a message: it is about a song, or it is a bare line that asks nothing and could be
 * out of one. Nothing is looked up because of this: what people write about their day looks like that too, and stays here.
 */
export function aboutSong(text: string): boolean {
  if (OUT_OF_ONE.test(text)) return !TO_PLAY.test(text);
  if (says(text, SONG)) return !TO_PLAY.test(text) && !TO_WRITE.test(text);
  return couldBeSung(text, 5);
}

/**
 * A bare line that could be out of a song: it asks for nothing, and there is no number, address or word of work in it. `known`: an
 * answer said that it is one, so it may read like a question too: "is this the real life", "how many roads must a man walk down".
 */
export function couldBeSung(text: string, least: number, known = false): boolean {
  const t = text.trim(), words = t.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)?.length ?? 0;
  return words >= least && words <= 60 && t.length <= 400 && !/[@\d#]|https?:|www\./i.test(t) && (known ? !SONG.test(t) : !t.includes("?") && !A_REQUEST.test(t)) && !WORK.test(t) && !NOT_A_LOOKUP.test(t) && !isBanter(t);
}

interface Token { word: string; from: number; to: number }
/** The words of a text and where they stand; a mistyped command word is read as the word it was meant to be. */
function tokens(text: string): Token[] {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)].map((m) => {
    const w = m[0].toLowerCase().replace(/['’]/g, "");
    return { word: ASKING.has(w) ? w : meant(w, COMMAND) ?? w, from: m.index, to: m.index + m[0].length };
  });
}

const trim = (s: string) => s.trim().replace(/^[\s"“”'‘’`(:;,.\-–—?!]+/, "").replace(/[\s"“”`()]+$/, "").trim();
/** Enough of a line to look up. */
export const enough = (s: string): boolean => (s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 2 && s.replace(/[^\p{L}\p{N}]+/gu, "").length >= 7;

/**
 * What a message asks about a song, or undefined when it asks something else, or for more than that (a model's job then).
 * `earlier`: what the person wrote before it, oldest first. "Finish the lyrics" on its own is about the line they typed a
 * moment ago, and it is that line that is looked up, never what a model made of it. Only the last thing they said is that line:
 * after "write me a song about my dog" the song IMPEX wrote is meant, and what stands before it is nobody else's business.
 * `known`: the last answer said which song that line is out of.
 */
export function songAsk(text: string, earlier: readonly string[] = [], known = false): SongAsk | undefined {
  const found = read(text);
  if (!found || AND_MORE.test(found.words)) return undefined;
  const { named, ...ask } = found;
  if (named || enough(ask.words)) return ask;
  // "Finish the lyrics bro" is about the line before it, "birthday song" is about something else.
  if (!stray(ask.words)) return undefined;
  const line = earlier.slice(-4).findLast((m) => !standsBetween(m));
  if (line === undefined) return undefined;
  const words = read(line)?.words ?? (couldBeSung(line, 2, known) ? trim(line) : "");
  return enough(words) && words.length <= 400 ? { want: ask.want, words } : undefined;
}

/** "No", "continue", a stray character or "what song is this" again, between a line and the question about it. A "thanks" or an "ok" closes the matter. */
const standsBetween = (m: string): boolean => (stray(m) && !/\b(?:thanks?|thx|ty|ok(?:ay)?)\b/i.test(m)) || stray(read(m)?.words ?? "x");

/** `named`: too short to be a line, but it stands where a title does: "lyrics to hello", "bad guy lyrics". */
function read(text: string): (SongAsk & { named: boolean }) | undefined {
  const t = text.trim();
  if (!t || t.length > 600 || NOT_A_LOOKUP.test(t)) return undefined;
  const list = tokens(t);
  // The request in front of the line. A colon, a quote or a new line behind it says exactly where the line starts.
  let head = 0;
  let cut = false;
  while (head < list.length && ASKING.has(list[head]!.word) && !cut) {
    const gap = t.slice(list[head]!.to, list[head + 1]?.from ?? t.length);
    head++;
    cut = /[:"“\n]/.test(gap) && list.slice(0, head).some((x) => SIGNAL.has(x.word));
  }
  // And behind it: "..., what song is this?", "... lyrics". A comma or a full stop in front of the request says where the line ends.
  let tail = list.length;
  let stop = false;
  while (tail > head && ASKING.has(list[tail - 1]!.word) && !stop) {
    tail--;
    stop = tail > 0 && /[,;:.?!"”\n]/.test(t.slice(list[tail - 1]!.to, list[tail]!.from)) && list.slice(tail).some((x) => SIGNAL.has(x.word));
  }
  const front = list.slice(0, head).map((x) => x.word);
  const back = list.slice(tail).map((x) => x.word);
  // "What comes after ... in that song", "who sings ... and whats the next line": the other end asks as well.
  const goesOn = (l: string[]) => l.some((w) => NEXT.has(w)) && l.some((w) => ["what", "whats", "wat", "line", "part", "bit", "comes"].includes(w));
  const said = front.some((w) => SIGNAL.has(w)), after = back.some((w) => SIGNAL.has(w));
  if (!said && !after) return undefined;
  const inFront = said || goesOn(front);
  const behind = after || goesOn(back);
  // Only the side that holds the request is taken off: "daisy daisy give me your answer do" keeps its first and last words.
  const words = trim(t.slice(inFront ? list[head]?.from ?? t.length : 0, behind && !(inFront && cut) ? list[tail - 1]?.to ?? 0 : t.length));
  const asked = [...(inFront ? front : []), ...(behind ? back : [])];
  const has = (...w: string[]) => w.some((x) => asked.includes(x));
  const want = asked.some((w) => NEXT.has(w)) ? "next" : has("song", "songs", "tune", "sings", "sang") && has("what", "whats", "wat", "which", "who", "whos", "name", "named", "guess", "identify", "find", "know", "recognize", "recognise") ? "which" : "lyrics";
  // "Who sings bohemian rhapsody" is a question of fact about a title; a whole line is not a title.
  if (want === "which" && has("sings", "sang") && !has("song", "lyrics") && (words.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < 8) return undefined;
  // Only words that are asked about are looked up. What is said about a song, or where they know it from, is for a model to read: these words would
  // go to three music services, and "Who sings it?" is no answer to "my dad died last night and he loved this song".
  if (words && !cut) {
    const start = front.join(" "), end = back.join(" "), asks = asked.some((w) => ASKS_FOR.has(w)), last = front.at(-1) ?? "";
    if (FROM_WHERE.test(words) && !after || has("send") && !has("me", "us")) return undefined;
    // "What song did queen sing at live aid", "sarah cried at the wedding, what song was that".
    if (want === "which" && (behind ? back.includes("was") : !POINTS_AT_WORDS.test(start))) return undefined;
    // "The rest of the song is boring".
    if (want === "next" && !behind && !asks && /^(?:is|are|was)$/.test(last)) return undefined;
    // "A christmas song", "he loved this song", "the lyrics are so sad", "my grandma loved those lyrics".
    if (want === "lyrics" && !(said ? / (?:to|of|for|from|by)$/.test(start) && has("lyrics", "lyric", "chorus", "verse") || has("lyrics", "lyric") && (asks || /^(?:song |full |whole |exact )?lyrics?(?: |$)/.test(start) && !/^(?:is|are|was)$/.test(last)) || /(?:^| )(?:goes|says?)(?: like)?$/.test(start)
      : has("lyrics", "lyric") && (asks || /^(?:song |full |whole |exact )?lyrics?(?: |$)/.test(end)))) return undefined;
  }
  const named = has("lyrics", "lyric") && letters(words).length >= 3 && (inFront && ["to", "of", "for"].includes(front[front.length - 1]!) || !stray(words) && (inFront ? front.length === 1 : ["lyrics", "lyric"].includes(back[0]!)));
  return { want, words, named };
}

const GO_ON = new Set("continue next line lines go on keep going more rest the finish finished it and then what whats is comes come after that this please pls plz one sing lyrics song of give me a ok okay now carry".split(" "));
const NOT_IT = new Set("no nope nah wrong not thats that its it is isnt wasnt the this song one another other different right correct incorrect sorry false bro dude man lol but i meant mean another a try again".split(" "));
/** Said along with a request, and no word of a song or a title: "finish the lyrics bro thx". */
const CHAT = new Set("bestie babe sis fam yo buddy mate pal boss sir thx thanks thank ty rn fr asap now quick quickly lmao haha omg btw here there already".split(" "));
const stray = (s: string): boolean => wordsOf(s).map((w) => w.toLowerCase().replace(/['’]/g, "")).every((w) => GO_ON.has(w) || NOT_IT.has(w) || CHAT.has(w));

/**
 * What a few words mean right after a song was named or a line of it quoted: "continue", "next line", "the rest" ask for the
 * next line, "no", "wrong song", "not that one" say it is another song. Undefined for anything longer or with a word of its own.
 */
export function songFollowUp(text: string): "next_line" | "other_song" | undefined {
  const words = [...text.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)].map((m) => m[0].replace(/['’]/g, "")).map((w) => (GO_ON.has(w) || NOT_IT.has(w) ? w : meant(w, FOLLOWING) ?? w));
  if (!words.length || words.length > 8) return undefined;
  const has = (...w: string[]) => w.some((x) => words.includes(x));
  if (words.every((w) => GO_ON.has(w)) && (has("continue", "next", "going", "more", "rest", "finish", "after", "sing", "then") || (has("go", "carry") && has("on")))) return "next_line";
  if (words.every((w) => NOT_IT.has(w)) && has("no", "nope", "nah", "wrong", "not", "isnt", "wasnt", "another", "other", "different", "incorrect", "false", "again") && !(has("right", "correct") && !has("not", "isnt", "wasnt"))) return "other_song";
  return undefined;
}
const FOLLOWING = ["continue", "finish", "wrong", "another", "different", "incorrect", "lyrics", "going", "please"];

// ------------------------------------------------------------------ how well the words fit a song

/** Sung or texted spellings of the same word. */
const SAME: Record<string, string> = { cuz: "cause", cos: "cause", coz: "cause", cus: "cause", becuz: "cause", because: "cause", u: "you", ya: "you", ur: "your", youre: "your", r: "are", n: "and", til: "till", until: "till", gonna: "goingto", wanna: "wantto", gotta: "gotto", em: "them", luv: "love", thru: "through", tho: "though", nite: "night" };
const LONGEST_ASKED = 300;
const LONGEST_SONG = 12_000;

const bare = (word: string): string => {
  const w = word.normalize("NFKD").replace(/[\p{M}'’`´]+/gu, "").toLowerCase();
  return SAME[w] ?? w;
};
export const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+(?:['’`´][\p{L}]+)*/gu) ?? [];
/** The letters of a text in one row: "every day" and "everyday" are the same then. */
export const letters = (text: string): string => wordsOf(text).map(bare).join("");

/** The lines of a lyrics text that are words of the song: no headings, credits, links or empty lines. */
export function songLines(lyrics: string): string[] {
  return lyrics.slice(0, LONGEST_SONG).split(/\r?\n/)
    .map((l) => l.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim())
    .filter((l) => l && /\p{L}/u.test(l) && !/^[[(].*[\])]:?$/.test(l) && !/https?:|www\.|@|\.(?:com|net|org)\b/i.test(l) && l.length <= 200);
}

export interface Heard {
  /** How well the words fit, 0 to 1 (1: letter for letter). */
  score: number;
  /** The line the words end in, and what follows them in that line ("" when they reach its end). */
  line: number;
  rest: string;
}

/** The place in a text whose letters come closest to `asked`: the least slips, and where that stretch ends (exclusive). */
function closest(asked: string, text: string): { slips: number; end: number } {
  const m = asked.length;
  let row = Uint16Array.from({ length: m + 1 }, (_, j) => j), above = new Uint16Array(m + 1), before = new Uint16Array(m + 1);
  let best = { slips: m, end: 0 };
  for (let i = 1; i <= text.length; i++) {
    [before, above, row] = [above, row, before];
    row[0] = 0; // the stretch may start anywhere
    const letter = text.charCodeAt(i - 1), previous = i > 1 ? text.charCodeAt(i - 2) : 0;
    for (let j = 1; j <= m; j++) {
      const a = asked.charCodeAt(j - 1);
      let d = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a === letter ? 0 : 1));
      if (i > 1 && j > 1 && a === previous && asked.charCodeAt(j - 2) === letter) d = Math.min(d, before[j - 2]! + 1);
      row[j] = d;
    }
    if (row[m]! < best.slips) best = { slips: row[m]!, end: i };
  }
  return best;
}

/** The song in one row of letters, and for each word of it where it stands: in the row, and in which line. */
function laidOut(lines: readonly string[]) {
  let row = "";
  const words: { from: number; to: number; line: number; start: number; end: number }[] = [];
  lines.forEach((l, line) => {
    for (const m of l.matchAll(/[\p{L}\p{N}]+(?:['’`´][\p{L}]+)*/gu)) {
      const from = row.length;
      row += bare(m[0]);
      words.push({ from, to: row.length, line, start: m.index, end: m.index + m[0].length });
    }
  });
  return { row, words };
}

/** What a crowd sings behind a line, and no text has: "sweet caroline ba ba ba". */
const CROWD = /(?:[\s,!.]+(?:b[ao]+h?|d[aou]+h?|l[ae]+h?|na+h?|o+h+|a+h+|bum|dum|hey|yeah|woah?|who+a+)){2,}[\s,!.]*$/i;
/** A line and behind it who sings it: "... only be in your way by dolly parton". The singer is no word of the song. */
export function singerSaid(words: string): { line: string; singer: string } | undefined {
  const at = words.toLowerCase().lastIndexOf(" by "), singer = at < 0 ? "" : words.slice(at + 4).trim();
  return at > 0 && singer.length >= 2 && singer.length <= 60 ? { line: words.slice(0, at), singer } : undefined;
}
/** Where in a song the words are, however they were spelled; undefined when there is nothing to compare. */
export function hear(text: string, lines: readonly string[]): Heard | undefined {
  const words = text.slice(0, LONGEST_ASKED * 3), asked = letters(words).slice(0, LONGEST_ASKED);
  if (!asked || !lines.length) return undefined;
  const { row, words: all } = laidOut(lines);
  const place = (part: string) => {
    const c = closest(part, row);
    // The end falls in the middle of a word when that word was misspelled: the word it is in counts as said.
    const last = all.find((w) => w.to >= c.end - 1) ?? all[all.length - 1]!;
    return { score: 1 - c.slips / part.length, line: last.line, rest: lines[last.line]!.slice(last.end).replace(/^[\s,;:.\-–—!?"”)]+/, "") };
  };
  const whole = place(asked);
  for (const [least, less] of [[0.85, words.replace(CROWD, "")], [0.97, singerSaid(words)?.line ?? ""]] as const) {
    const line = letters(less);
    if (whole.score < least && line.length >= 10 && line.length < asked.length) { const h = place(line.slice(0, LONGEST_ASKED)); if (h.score > whole.score) return h; }
  }
  // Two halves in the wrong order, or a line left out in between: each part on its own, the last one says where we are.
  const parts = words.split(/[,;/\n]+|\.{2,}|…/).map((p) => letters(p).slice(0, LONGEST_ASKED)).filter((p) => p.length >= 10);
  if (parts.length < 2 || whole.score >= 0.85) return whole;
  const each = parts.map((p) => ({ p, h: place(p) }));
  const total = each.reduce((n, e) => n + e.p.length, 0);
  const score = each.reduce((n, e) => n + e.h.score * e.p.length, 0) / total;
  return score > whole.score ? { ...each[each.length - 1]!.h, score } : whole;
}

/** Whether `given` is what comes next, wherever `words` stand in the song: it starts with that line, behind the words, or with the line after. */
export function comesNext(given: string, words: string, lines: readonly string[]): boolean {
  const at = hear(words, lines), asked = letters(given).slice(0, LONGEST_ASKED);
  if (!at || !asked) return true;
  const line = lines[at.line]!, tail = letters(line.slice(0, line.length - at.rest.length)).slice(-24), long = asked.length + 6;
  const from = (i: number) => letters(lines.slice(i, i + 12).join(" ")).slice(0, long);
  const starts = lines.flatMap((l, i) => {
    const row = letters(l), end = tail ? row.lastIndexOf(tail) + tail.length : 0;
    if (!tail || end < tail.length) return [];
    return [from(i), (row.slice(end) + from(i + 1)).slice(0, long), from(i + 1), ...(letters(lines[i + 1] ?? "").length < 10 ? [from(i + 2)] : [])]; // "Ooh, ooh" is often left out
  });
  return starts.some((s) => fits(given, 1 - closest(asked, s).slips / asked.length));
}

const backwards = (s: string) => s.split("").reverse().join("");
/**
 * The song's own words for a line somebody half remembers, and how close the two are. Over a line end they are whole lines, with a
 * stroke between them; of a line that is hardly touched nothing is taken.
 */
export function ownWords(line: string, lines: readonly string[]): { score: number; words: string } | undefined {
  const asked = letters(line).slice(0, LONGEST_ASKED);
  if (!asked || !lines.length) return undefined;
  const { row, words } = laidOut(lines);
  const there = closest(asked, row);
  // Where that stretch starts: the same search from its end backwards, no further than a stretch of that length can reach.
  const near = row.slice(Math.max(0, there.end - Math.ceil(asked.length * 1.5) - 8), there.end);
  const start = there.end - closest(backwards(asked), backwards(near)).end;
  const inside = words.filter((w) => Math.min(w.to, there.end) - Math.max(w.from, start) >= (w.to - w.from) / 2);
  const parts = [...new Set(inside.map((w) => w.line))].map((l) => {
    const of = words.filter((w) => w.line === l);
    const size = (list: typeof words) => list.reduce((n, w) => n + w.to - w.from, 0);
    // "Give me your answer true": the slips stand for the few letters that are left of the line.
    const left = of.filter((w) => w.from >= there.end), before = of.filter((w) => w.to <= start);
    const said = of.filter((w) => inside.includes(w) || size(left) <= there.slips && left.includes(w) || size(before) <= there.slips && before.includes(w));
    return { share: size(said) / size(of), all: of, said, text: lines[l]! };
  });
  const cut = (p: (typeof parts)[number], list: typeof words) => p.text.slice(list[0]!.start, list[list.length - 1]!.end);
  const whole = parts.length > 1 ? parts.filter((p) => p.share >= 0.5) : [];
  const own = whole.length ? whole.map((p) => cut(p, p.all)).join(" / ") : parts.length ? cut(parts[0]!, parts[0]!.share >= 0.85 ? parts[0]!.all : parts[0]!.said) : "";
  return own ? { score: 1 - there.slips / asked.length, words: own } : undefined;
}

/**
 * How well words have to fit before a song is named at all. Measured on parts of lines of 16 songs, half their words misspelled,
 * against every other song the searches gave for these lines (docs/evals/song-lookup-2026-12-22.md). From 45 letters up the closest
 * wrong song came to 0.58. Below that songs share whole phrases, so a wrong one can fit when the right one was not found: `surely`.
 */
export function fits(words: string, score: number): boolean {
  const n = letters(words).length;
  return score >= (n < 10 ? 1 : n < 16 ? 0.88 : n < 26 ? 0.72 : 0.62);
}

/**
 * Sure enough for "that's it" instead of "I think that's it": a long line, or five words and more of which all but one in eight
 * stand at that place, give or take a slip. Typos pass that way and another song with a phrase in common does not.
 */
export function surely(words: string, lines: readonly string[], line: number): boolean {
  const typed = wordsOf(words).map(bare);
  if (typed.join("").length >= 45) return true;
  const there = wordsOf(lines.slice(Math.max(0, line - Math.ceil(typed.length / 4)), line + 1).join(" ")).map(bare), row = there.join("");
  const near = (w: string, of: readonly string[]) => of.some((t) => slips(w, t, 2) <= (Math.min(w.length, t.length) < 3 ? 0 : Math.max(w.length, t.length) < 7 ? 1 : 2));
  // "Ballgame" and "ball game" are the same words, with a slip in them too.
  const together = there.slice(1).map((t, i) => there[i]! + t);
  const stands = (w: string, i: number) => w.length >= 4 && row.includes(w) || near(w, there) || w.length >= 6 && near(w, together)
    || [(typed[i - 1] ?? "") + w, w + (typed[i + 1] ?? "")].some((two) => two.length >= 6 && two.length > w.length && near(two, there));
  return typed.length >= 5 && typed.filter((w, i) => !stands(w, i)).length <= Math.floor(typed.length / 8);
}
