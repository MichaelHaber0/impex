// Reading a mistyped word (ADR-0379). Pure code for both lines. It only ever decides what a message is about: which tools
// to offer, whether "fiunish teh lyrics" is "finish the lyrics". It is never used for a yes, a recipient, an amount or what
// to delete: those need the exact word or a question back.

/**
 * How many slips turn one word into the other: a letter missing, added or wrong, or two neighbours swapped. More than `max`
 * is answered as `max + 1` without counting on.
 */
export function slips(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
      if (d < least) least = d;
    }
    if (least > max) return max + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length]!, max + 1);
}

/** Slips a word of this length may have and still be read as another: none under five letters (a swap aside), then one, from eight two. */
const allowed = (letters: number) => (letters < 5 ? 0 : letters < 8 ? 1 : 2);

/** The same letters with one pair of neighbours swapped: "teh", "sogn". */
const swapped = (a: string, b: string) => a.length === b.length && slips(a, b, 1) === 1 && [...a].sort().join("") === [...b].sort().join("");

/**
 * The word of `known` that `word` was most likely meant to be, or undefined when it is not clearly one of them (nothing
 * near, or two equally near). Short words count only when two neighbours are swapped, because one wrong letter makes
 * another real word ("sing", "long"). The first letter has to be right, or swapped with the second.
 */
export function meant(word: string, known: readonly string[]): string | undefined {
  const w = word.toLowerCase();
  if (w.length < 3) return undefined;
  if (known.includes(w)) return w;
  let best: string | undefined;
  let least = Infinity;
  let tie = false;
  for (const k of known) {
    if (w[0] !== k[0] && !(w[0] === k[1] && w[1] === k[0])) continue;
    const most = allowed(Math.min(k.length, w.length + 1));
    const d = most ? slips(w, k, most) : swapped(w, k) ? 1 : 9;
    if (d > (most || 1)) continue;
    if (d < least) { best = k; least = d; tie = false; }
    // "Remind" and "reminder" are one word in two forms: either will do, so that is no doubt.
    else if (d === least && !k.startsWith(best!) && !best!.startsWith(k)) tie = true;
  }
  return tie ? undefined : best;
}

// The most frequent words of English and of songs, and the real words a slip away from them ("form", "tow", "loose").
const COMMON = ("the and you that was for are with his they this have from one had but what all were when your can said there use each which she how their will other about out many then them these some her would make like him into time has look two "
  + "more see way could people than first been call who its now find long down day did get come made may over take only little know place year live back give most very after thing things our just name good think say great where help through much before "
  + "right too old any same tell girl boy came want show also around three small set put end does another well big even such because turn here why ask went men need home try kind hand again off play away animal house point mother answer found should "
  + "never world last night light heart love baby feel eyes gonna wanna tonight forever always dance song dream dreams believe remember friend friends alone together without ball game gone going goes something nothing everything everybody somebody "
  + "every between really still must keep leave stay wait young while word words better best lost hold close open break wrong hard high life left head face hands arms door road rain sun moon star stars sky blue black white red gold fire water summer "
  + "winter money morning woman man said told knew thought heard sweet kiss tears fall falling fly walk run running sing singing sound music crazy happy lonely sorry stop start until maybe someone somewhere whatever "
  + "form tow trail angle act cat cats sue era tide tired tried fried sign dose nay lots bets juts pats arts rats own won lead soon son god bee wee inn loose lose latter later butt add odd ass quiet quite united untied noon non root boot been well "
  + "feel feeling see seen sea bed bad need seed week weak keep fell feet meet meat school food foot wood room").split(" ");
const COMMON_WORDS = new Set(COMMON);
/** A common word with two neighbours swapped or a letter doubled ("teh", "jsut", "oout") put right, any other word as it is: for a search that does not see through typos. */
export function mended(word: string): string {
  const w = word.toLowerCase();
  if (w.length < 3 || w.length > 16 || COMMON_WORDS.has(w)) return word;
  const single = [...w].flatMap((c, i) => (c === w[i + 1] ? [w.slice(0, i) + w.slice(i + 1)] : [])).find((s) => COMMON_WORDS.has(s));
  return single ?? COMMON.find((c) => swapped(w, c)) ?? word;
}

// The words that say which tools a message needs (reminders, lists, mail, the phone, a lookup), on both lines.
const TOPIC_WORDS = ("remind reminder reminders schedule scheduled calendar appointment appointments meeting meetings tomorrow tonight weekly monthly alarm alarms timer timers grocery groceries shopping checklist list morning evening "
  + "monday tuesday wednesday thursday friday saturday sunday contact contacts customer customers client clients supplier suppliers email emails mail inbox message messages text forward attachment weather forecast news directions distance address translate translation definition synonym holiday stocks bitcoin wikipedia headlines currency exchange "
  + "spotify music playlist song lyrics chorus volume screenshot file download downloads folder computer laptop install restart clipboard bluetooth brightness flashlight iphone battery shortcut shortcuts website browser google youtube amazon spreadsheet excel invoice invoices document documents presentation powerpoint expenses "
  + "research competitor competitors notification notifications remember business revenue campaign continue picture homework background calculate").split(" ");
// Real words one or two slips away from those: they are what they say (measured on the 32,000 most frequent English words).
const REAL_WORDS = new Set(("shooting shouting showing stopping shocking stepping shipping slipping skipping snooping snapping slapping shoving shaping sipping stomping swapping contract contracts contains contents connects convicts contests convince confine tiger tigers tier timber timbers tamer moaning mourning "
  + "socks sticks stacks shocks massage massages compete competed composer commute camping directors directing cupboard involves invites transition transaction melting meting reindeer remainder rewind remand remanded distinct clint emil brightest foremost expel weakly shortest shootout housework preservation busiest circulate expresses exposes expanse fodder meanings bitchin holliday composition finnish "
  + "time times timed tiner custom customs customary supplies supplied revenge current currents currently distant directional directives chores chords batter buttery compute commuter commuters continuum continual definitive sundae frida homeworld homeward grocer excesses conducts renders instill mooning felder stocky storks googly massaged mesdames headliner scooping swooping werther").split(" "));
/** How people shorten the same words when they text. */
const TEXTING: Record<string, string> = {
  tmrw: "tomorrow", tmr: "tomorrow", tmw: "tomorrow", tmmrw: "tomorrow", tmro: "tomorrow", "2moro": "tomorrow", "2morrow": "tomorrow", "2mrw": "tomorrow", tonite: "tonight", "2nite": "tonight", "2night": "tonight",
  msg: "message", msgs: "messages", txt: "text", appt: "appointment", appts: "appointments", pic: "picture", hw: "homework", fwd: "forward", mins: "minutes", hrs: "hours", evry: "every", evrey: "every", eveyr: "every",
};

/** What a message is about stands at its beginning; further on in a long text each mistyped word costs time and changes nothing. */
const READ_CHARS = 4_000;
/** Whether the word at `at` begins a sentence or a line. Looked at backwards: a pattern for it took 21 seconds on a message of empty lines (E-1888). */
function begins(text: string, at: number): boolean {
  let i = at - 1;
  for (; i >= 0 && /\s/.test(text[i]!); i--) if (text[i] === "\n") return true;
  return i < 0 || ".!?".includes(text[i]!);
}

/**
 * The message with its mistyped topic words put right ("remnid me tommorow" becomes "remind me tomorrow"), for the word lists that
 * choose tools or tell whose idea something is. The model always gets the words as they were typed. A word with a capital inside
 * a sentence is taken for a name and left alone.
 */
export function readable(text: string): string {
  return text.slice(0, READ_CHARS).replace(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu, (w, at: number) => {
    const low = w.toLowerCase();
    if (Object.hasOwn(TEXTING, low)) return TEXTING[low]!;
    if (low.length < 3 || low.length > 16 || REAL_WORDS.has(low) || /[\d'’]/.test(w)) return w;
    if (w[0] !== low[0] && w !== w.toUpperCase() && !begins(text, at)) return w;
    return meant(low, TOPIC_WORDS) ?? w;
  }) + text.slice(READ_CHARS);
}

/** True when what is looked for is in the message as typed, or in what its mistyped words were meant to be. */
export function says(text: string, words: RegExp): boolean {
  if (words.test(text)) return true;
  const read = readable(text);
  return read !== text && words.test(read);
}

// Names of people, lists and other saved things (E-1534). Looking something up may use a near name and says so; who gets a message
// and what is deleted is decided by the name he wrote, or by his yes.

/** A name's words in plain letters: case, accents and signs do not matter. */
const wordsOf = (s: string): string[] => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’`´]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
/** One or many: "movie" and "movies", "party" and "parties". */
const single = (w: string) => (w.length < 4 ? w : w.replace(/ies$/, "y").replace(/([^s])s$/, "$1"));

/** A slip of the fingers rather than another word: neighbours swapped, a letter missing or added; in a long word also a wrong one. */
function slipped(a: string, b: string): boolean {
  if (/\d/.test(a) || /\d/.test(b)) return a === b; // flight 12 is not flight 13
  if (single(a) === single(b) || swapped(a, b)) return true;
  const short = Math.min(a.length, b.length);
  return short >= 5 && a[0] === b[0] && slips(a, b, 2) <= (short >= 8 ? 2 : a.length === b.length ? 0 : 1);
}

/** The one of `names` that `said` is but for the spelling, or undefined: nothing near, or two that are. */
export function nearest(said: string, names: readonly string[]): string | undefined {
  const a = wordsOf(said), as = names.map((name) => ({ name, b: wordsOf(name) }));
  const exact = as.find(({ b }) => b.join(" ") === a.join(" "));
  if (exact || !a.length) return a.length ? exact!.name : undefined;
  const near = as.filter(({ b }) => (b.length === a.length && a.every((w, i) => slipped(w, b[i]!))) || slipped(a.join(""), b.join("")) && a.join("").length >= 5);
  return near.length === 1 ? near[0]!.name : undefined;
}

/** Roughly how a name sounds: Catherine and Kathryn, Stephen and Steven, Geoff and Jeff are one. */
const sound = (w: string): string => {
  const k = w.replace(/ph|v/g, "f").replace(/ck|q/g, "k").replace(/sh/g, "s").replace(/ch/g, "k").replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/z/g, "s").replace(/^g(?=e)/, "j").replace(/x/g, "ks").replace(/(.)\1+/g, "$1");
  return (/^[aeiou]/.test(k) ? "a" : "") + k.replace(/[aeiouyhw]/g, "");
};
/** How far a word is from a word of a name: 0 the same, 1 to 2 a slip or two, 2 the beginning or the sound of it; undefined: another word. */
function off(w: string, n: string): number | undefined {
  if (w === n) return 0;
  const short = Math.min(w.length, n.length);
  if (short < 3 || Math.max(w.length, n.length) > 40) return undefined; // no name is that long, and a text of one word would take long
  const d = slips(w, n, 2);
  if (d === 1 || (d === 2 && short >= 6)) return d;
  if (n.startsWith(w) || (w.startsWith(n) && short >= 4)) return 2;
  return sound(w).length >= 2 && sound(w) === sound(n) && w[0] !== undefined ? 2 : undefined;
}
/** Words that say nothing about which name it is. */
const NO_NAME = new Set("the a an of for my your our his her him their them and mr mrs ms dr list from at with to me us you i im it its is are that this about when if so in on be by or but not no yes".split(" "));

/** The names that `said` may have meant, the closest first: misspelled, misheard, or only the beginning of it. For "did you mean", never to pick one. */
export function alike(said: string, names: readonly string[], max = 5): string[] {
  const a = wordsOf(said).filter((w) => !NO_NAME.has(w));
  if (!a.length) return [];
  const rated = names.flatMap((name) => {
    const b = wordsOf(name), whole = off(a.join(""), b.join(""));
    let sum = 0;
    for (const w of a) {
      const least = Math.min(...b.map((n) => off(w, n) ?? Infinity));
      if (least === Infinity) return whole === undefined ? [] : [{ name, sum: whole }];
      sum += least;
    }
    return [{ name, sum }];
  });
  return rated.sort((x, y) => x.sum - y.sum).slice(0, max).map((r) => r.name);
}

/** Two words that stand together: "customer 25" is customer25, "bedbarn" is Bed Barn. */
const pairs = (ws: readonly string[]) => ws.slice(1).map((w, i) => ws[i]! + w);

/** "Reply to Jane's mail" names Jane, not somebody who is called Janes. */
const owned = (s: string) => s.replace(/(\p{L})['’`´]s(?!\p{L})/giu, "$1");
/** The same with the apostrophe left out, where something of theirs follows: "Janes last mail", "Bobs team". "Email Lucas" is Lucas, not Luca. */
const OWNER = /(?<![\p{L}'’])(\p{L}{3,40})s(?=\s+(?:last|latest|newest|recent|first|second|new|old|mail|e-?mail|message|text|letter|note|question|invit\w+|offer|request|reply|answer|number|address|team|birthday|order|invoice)s?\b)/giu;
const WITH_AND_WITHOUT_S = new Set("luca luka marco carlo andrea elia jona nikola nicola toma mateo matteo jule mile han".split(" "));
const owners = (s: string): string[] => [...s.matchAll(OWNER)].map((m) => m[1]!.toLowerCase()).filter((n) => !WITH_AND_WITHOUT_S.has(n));

/**
 * The word he wrote where a name was probably meant, when no word of the name itself is in his words: taking it for that name is
 * then a guess, not his word. `said`: his messages, and what he said yes to; `where`: the words that could be the name, when not all
 * of them could. His words are read once for any number of names; past 200 words that could be one, the rest are not looked at.
 */
export function insteadOf(said: readonly string[], where: readonly string[] = said): (name: string) => string | undefined {
  const wrote = said.flatMap((s) => [wordsOf(s), wordsOf(owned(s))]), all = new Set([...wrote.flat(), ...wrote.flatMap(pairs), ...said.flatMap(owners)]);
  const his = [...new Set(where.flatMap((s) => wordsOf(owned(s))))].filter((w) => !NO_NAME.has(w) && w.length <= 40).slice(0, 200);
  return (name) => {
    const of = wordsOf(name.slice(0, 300)).filter((w) => !NO_NAME.has(w));
    if ([...of, ...pairs(of)].some((n) => all.has(n))) return undefined;
    return his.find((w) => of.some((n) => { const d = off(w, n); return d !== undefined && d > 0; }));
  };
}

// The words of a whole-message order to IMPEX itself ("stop", "wait a minute", "keep going", "status"), and words one slip from them.
const ORDER_WORDS = "stop cancel pause hold wait continue proceed resume finish going ahead keep carry again retry status update progress everything emergency".split(" ");
const NOT_ORDERS = new Set("cancer cancers chancel parse passe confine continual continuum finnish gong curry statue process prowess emergence".split(" "));

/**
 * A message that is nothing but an order to IMPEX, with its mistyped words put right: "stpo" is "stop", "contineu" is "continue".
 * Longer messages come back as they are, because there these words are part of something else.
 */
export function asOrder(text: string): string {
  if (text.length > 60 || text.trim().split(/\s+/).length > 5) return text;
  return text.replace(/\p{L}{3,}/gu, (w) => (NOT_ORDERS.has(w.toLowerCase()) ? w : meant(w, ORDER_WORDS) ?? w));
}
