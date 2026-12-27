// Dive says the main point and then works (ADR-0444). A live model likes to tell every single step. What it says before the first step goes
// through at once; what it says between steps is kept back and thrown away when the next step comes; the last words, when it is done, go
// through. When the user says something it may answer, and who asks to be told each step hears each step.

export interface Speech { text(t: string): void; voice(pcm: Buffer): void; done(): void }
export interface Quiet {
  said(text: string, done: boolean): void;
  voice(pcm: Buffer): void;
  /** The user said something: what comes now is an answer to them. `late`: the end of the sentence whose job it is doing already. */
  asked(words: string, late?: boolean): void;
  /** A step begins: from now on it works. */
  works(): void;
  /** It stopped by itself. `goesOn`: it will be asked to go on, so nothing is finished yet. */
  rests(goesOn: boolean): void;
  /** What comes next is for the user (a goal was reached, or cannot be). */
  open(): void;
  /** What was kept back is void. */
  drop(): void;
}

/** "Tell me what you are doing", "talk me through it", "explain every step". */
const TELL_ALL = /\b(?:(?:talk|walk|guide|lead) me through|(?:tell|explain|describe|say|show|narrate|comment)\b.{0,30}\b(?:(?:each|every|all|the) (?:single )?(?:steps?|clicks?|moves?)|what you(?:['’]re| are) doing|as you go|while you)|step by step|think (?:out loud|aloud)|narrate)\b/i;
const NOT_ALL = /\b(?:don['’]?t|do not|stop|no need to|without|never|quit)\b/i;
export const wantsAll = (words: string): boolean => TELL_ALL.test(words) && !NOT_ALL.test(words);
/** "I can't do that", in the languages the owner's programs speak most. Not "I can't hear you". */
const REFUSES = /\b(?:i(?:['’]m| am) (?:afraid i can(?:['’]?t|not)|not able to|unable to)|i (?:can(?:['’]?t|not| not)|couldn['’]?t|could not|won['’]?t be able to|do(?:n['’]t| not) have (?:the ability|a way|access))(?! (?:hear|understand|catch|make out|be sure))|(?:that|this|it)(?:['’]s| is) (?:not possible|impossible)|ich kann (?:das |dir |es |dabei )*(?:leider )?nicht|no puedo|je ne peux pas)(?![\p{L}])/iu;
export const givesUp = (words: string): boolean => REFUSES.test(words);

/** A minute of sound; more than that nobody wants to hear at the end. */
const MOST = 24_000 * 2 * 60;

export function createQuiet(out: Speech): Quiet {
  let working = false, all = false, speaking = false;
  let words = "", sound: Buffer[] = [], long = 0;
  const drop = () => { words = ""; sound = []; long = 0; };
  return {
    said(text, done) {
      if (working && !all) {
        // One saying after the other: only the newest counts.
        if (text && words.endsWith("\n")) drop();
        words += text;
        if (done && words && !words.endsWith("\n")) words += "\n";
        return;
      }
      if (text) { speaking = true; out.text(text); }
      if (done && speaking) { speaking = false; out.done(); }
    },
    voice(pcm) {
      if (!working || all) return out.voice(pcm);
      if (words.endsWith("\n")) drop();
      if ((long += pcm.length) <= MOST) sound.push(pcm);
    },
    asked(text, late) {
      all = wantsAll(text) || (all && !NOT_ALL.test(text));
      if (late) return;
      working = false;
      drop();
    },
    works() {
      drop();
      working = true;
      if (speaking && !all) { speaking = false; out.done(); }
    },
    rests(goesOn) {
      if (!working || goesOn) return drop();
      working = false;
      for (const s of sound) out.voice(s);
      const last = words.trim();
      drop();
      if (last) { out.text(last); out.done(); }
    },
    open() { working = false; drop(); },
    drop,
  };
}
