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

/**
 * The message with its mistyped topic words put right ("remnid me tommorow" becomes "remind me tomorrow"), for the word lists that
 * choose tools or tell whose idea something is. The model always gets the words as they were typed. A word with a capital inside
 * a sentence is taken for a name and left alone.
 */
export function readable(text: string): string {
  return text.replace(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu, (w, at: number) => {
    const low = w.toLowerCase();
    if (Object.hasOwn(TEXTING, low)) return TEXTING[low]!;
    if (low.length < 3 || low.length > 16 || REAL_WORDS.has(low) || /[\d'’]/.test(w)) return w;
    if (w[0] !== low[0] && w !== w.toUpperCase() && !/(?:^|[.!?\n])\s*$/.test(text.slice(0, at))) return w;
    return meant(low, TOPIC_WORDS) ?? w;
  });
}

/** True when what is looked for is in the message as typed, or in what its mistyped words were meant to be. */
export function says(text: string, words: RegExp): boolean {
  if (words.test(text)) return true;
  const read = readable(text);
  return read !== text && words.test(read);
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
