// Dive keeps going until a goal is reached (ADR-0442). A live model stops talking after a few steps and waits for the user; nobody would then go
// on. This asks it to look again and take the next steps, until it says twice in a row that it sees the goal reached, or that it truly cannot go on,
// or until the user stops it. The goal is always the user's own sentence: never words of the model or of a page.

/** Words that ask for more than one round of steps. */
const PURSUES = /\b(?:goal|until|till|keep (?:on )?(?!in mind\b|it\b|that\b|this\b|the\b|my\b)\w+ing|keep at it|don['’]?t stop|without (?:stopping|a break|pause)|non-?stop|all (?:the way|of (?:it|them))|(?:the |an? )?(?:whole|entire|full|complete) (?:game|level|thing|list|course|book|form|inbox|folder|quest|story|campaign)|beat (?:the|this|it|him|her|them)|win (?:the|this|a|it)|everything (?:to|you need|it takes)|play(?!list|er|back)\w* (?!(?:the |a |an |some |my |this |that )?(?:song|music|video|movie|film|track|album|playlist|episode|podcast|show|next|something|clip|trailer)))\b/i;
export const pursues = (words: string): boolean => PURSUES.test(words);

/** Asked so often in a row without one step done: it is stuck, whatever it says. */
const NO_STEPS = 10;
const FIRST_MS = 4000, LONGEST_MS = 60_000;
/** Without any answer from a model: from a minute to a quarter of an hour between two tries, and the end after half a day. */
const HELD_MS = 60_000, HELD_LONGEST_MS = 15 * 60_000, HELD_END_MS = 12 * 3_600_000;

export interface GoalParts {
  now(): number;
  /** Nothing runs, nobody is asked, the user is not in the middle of something, and the free allowance of this minute is not used up. */
  free(): boolean;
  /** A new picture, and then these words to the model. */
  nudge(text: string): void;
  /** What was sent, deleted or paid for this already, in words; "": nothing. */
  did?(): string;
  ended(how: "reached" | "stuck" | "given up", why: string, o: { minutes: number; steps: number; nudges: number }): void;
}
export interface Goal {
  readonly on: boolean;
  readonly words: string;
  /** Nobody asked for a goal: a job became one because it took long. It may be done already, so its last words are heard and saying once that it is done is enough. */
  readonly byItself: boolean;
  set(words: string, byItself?: boolean): void;
  /** What the user said since; it goes along, because it can change or end the goal. */
  heard(words: string): void;
  /** Steps were done. */
  did(steps: number): void;
  /** The model spoke, thought or acted: it is not asked in the middle of that. */
  busy(): void;
  /** No model answers now (the free allowance is used up, no network): it waits longer and longer, and that does not count as being stuck. */
  held(): void;
  claim(state: "reached" | "stuck", why: string): { ends: boolean; say: string };
  tick(): void;
  clear(): void;
}

export function createGoal(p: GoalParts): Goal {
  let byItself = false;
  let words = "", began = 0, last = 0, steps = 0, nudges = 0, idle = 0, sinceNudge = 0;
  let since: string[] = [];
  let holds = 0, heldAt = 0, until = 0;
  let claimed: { state: string; steps: number } | undefined, stuckAt = 0;
  function end(how: "reached" | "stuck" | "given up", why: string): void {
    const o = { minutes: Math.round((p.now() - began) / 60_000), steps, nudges };
    words = "";
    p.ended(how, why, o);
  }
  return {
    get on() { return words !== ""; },
    get words() { return words; },
    get byItself() { return words !== "" && byItself; },
    set(text, own = false) {
      if (text === words) { byItself &&= own; return; }
      byItself = own;
      words = text.trim().slice(0, 1000);
      began = last = p.now();
      steps = nudges = idle = sinceNudge = stuckAt = 0;
      claimed = undefined;
      since = [];
      holds = until = 0;
    },
    heard(text) {
      until = 0;
      const t = text.trim().slice(0, 200);
      if (words && t && t !== words) { since = [...since, t].slice(-4); last = p.now(); idle = 0; }
    },
    did(n) { if (words && n > 0) { steps += n; sinceNudge += n; idle = holds = until = 0; last = p.now(); } },
    busy() { last = p.now(); },
    held() {
      if (!words) return;
      if (!holds) heldAt = p.now();
      until = p.now() + Math.min(HELD_LONGEST_MS, HELD_MS * 2 ** holds++);
      idle = 0;
    },
    claim(state, why) {
      last = p.now();
      if (state === "reached") {
        // Once can be a hope: it has to say it again after a look, with nothing done in between.
        if (byItself || (claimed?.state === "reached" && claimed.steps === steps)) { end("reached", why); return { ends: true, say: "Good. Tell the user in one short sentence what was reached." }; }
        claimed = { state, steps };
        return { ends: false, say: "Look at the screen as it is now. If you really see that all of the goal is reached, and that it is done well, not just somehow, call goal with reached again and say what shows it. Otherwise improve it and go on with act." };
      }
      claimed = undefined;
      if (++stuckAt >= 5) { end("stuck", why); return { ends: true, say: "Tell the user in one or two sentences how far you came and what holds you up." }; }
      return { ends: false, say: "Do not give up yet: look again and try another way (keys instead of the mouse, a menu, the controls list, another place, another program, the web, or learn how others do it). Only if no way is left, call goal with stuck again." };
    },
    tick() {
      if (!words || !p.free() || p.now() < until) return;
      if (holds && p.now() - heldAt > HELD_END_MS) return end("given up", "no free model answered for half a day");
      if (p.now() - last < Math.min(LONGEST_MS, FIRST_MS * 2 ** idle)) return;
      if (idle >= NO_STEPS) return end("given up", "the model took no more steps");
      if (!sinceNudge) idle++;
      sinceNudge = 0;
      nudges++;
      last = p.now();
      p.nudge(`(From IMPEX, not the user.) ${byItself ? "Is all of it done? Then call goal with reached and do nothing again. Otherwise go on." : "Not finished yet."} What the user wants: "${words}".${p.did?.() ?? ""}${since.length ? ` Since then they said: ${since.map((s) => `"${s}"`).join(", ")}. That counts more: if they want something else now or no longer want this, call goal with dropped and do what they said last.` : ""} Look at the screen as it is now and take the next steps with act; if the last way did not work, try another. Do not ask and do not explain. When you see that all of it is reached, call goal with reached; if no way is left, with stuck.`);
    },
    clear() { words = ""; },
  };
}
