// Dive keeps going until a goal is reached (ADR-0442). A live model stops talking after a few steps and waits for the user; nobody would then go
// on. This asks it to look again and take the next steps, until it says twice in a row that it sees the goal reached, or that it truly cannot go on,
// or until the user stops it. The goal is always the user's own sentence: never words of the model or of a page.

import { setsLimit } from "./words.ts";

/** Words that ask for more than one round of steps. */
const PURSUES = /\b(?:goal|until|till|for (?:a )?(?:(?:really|very|quite) )?(?:long|hours|as long as|(?:the (?:next|whole|rest of) |about |at least )?(?:\d+|an?|two|three|four|five|six|eight|ten) hours?)|(?<!an )all (?:day|night)(?! event)|keep (?:on )?(?!in mind\b|it\b|that\b|this\b|the\b|my\b)\w+ing|keep at it|don['’]?t stop|without (?:stopping|a break|pause)|non-?stop|all (?:the way|of (?:it|them))|(?:the |an? )?(?:whole|entire|full|complete) (?:game|level|thing|list|course|book|form|inbox|folder|quest|story|campaign)|beat (?:the|this|it|him|her|them)|win (?:the|this|a|it)|everything (?:to|you need|it takes)|play(?!list|er|back)\w* (?!(?:the |a |an |some |my |this |that )?(?:song|music|video|movie|film|track|album|playlist|episode|podcast|show|next|something|clip|trailer)))\b/i;
export const pursues = (words: string): boolean => PURSUES.test(words);

const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, half: 0.5 };
const LASTS = /\b(?:play|work|keep|continue|go on|grind|practi[cs]e|train|farm|stay)\b.{0,200}?\bfor (?:the next |about |at least |another )?(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|eight|ten|half an?)[ -](minutes?|mins?|hours?|hrs?)\b/is;
/** "Play for two hours": how long they want it to go on, in ms; 0 when they said no time. "Set a timer for ten minutes" is none. */
export function lasts(words: string): number {
  const m = /\b(?:timer|alarm|remind\w*|meeting|appointment|event|schedule|book)\b/i.test(words) ? null : LASTS.exec(words);
  if (!m) return 0;
  const n = Number(m[1]) || NUMBER[m[1]!.toLowerCase().split(" ")[0]!] || 0;
  return Math.min(24, /^h/i.test(m[2]!) ? n : n / 60) * 3_600_000;
}

/** Asked so often in a row without one step done: it is stuck, whatever it says. */
const NO_STEPS = 10;
/** A goal the user asked for goes on all the same, with longer and longer pauses, until nothing was done for so long. */
const NOTHING_MS = 3 * 3_600_000, PAUSE_MS = 10 * 60_000;
/** A short job that became a goal by itself is mostly just done by then, whatever the model says. */
const SHORT = 12, SHORT_IDLE = 2; // the first question comes on top
/** After so many steps since it last said it was stuck, that was another time. */
const UNSTUCK = 5;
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
  ended(how: "reached" | "stuck" | "given up", why: string, o: { minutes: number; steps: number; nudges: number; /** Nobody asked for a goal, and it was a small job. */ small: boolean }): void;
}
export interface So { began: number; ends: number; steps: number }
export interface Goal {
  readonly on: boolean;
  readonly words: string;
  /** Nobody asked for a goal: a job became one because it took long. It may be done already, so its last words are heard and saying once that it is done is enough. */
  readonly byItself: boolean;
  /** A job of a few steps that became a goal by itself: something new they ask for takes its place. */
  readonly small: boolean;
  /** What it needs to go on after a restart of IMPEX: when it began, when the time they gave is over (0: none), the steps so far. */
  readonly so: So;
  set(words: string, byItself?: boolean, so?: So): void;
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
  let holds = 0, heldAt = 0, heldEnd = 0, until = 0; // heldEnd: the last time nobody answered; that is no time without a step
  let claimed: { state: string; steps: number } | undefined, stuckAt = 0, stuckSteps = 0, stepAt = 0, ends = 0;
  const small = () => words !== "" && byItself && steps < SHORT;
  const left = () => { const min = Math.ceil((ends - p.now()) / 60_000); return ends && min > 0 ? min : 0; };
  function end(how: "reached" | "stuck" | "given up", why: string): void {
    const o = { minutes: Math.round((p.now() - began) / 60_000), steps, nudges, small: small() };
    words = "";
    p.ended(how, why, o);
  }
  return {
    get on() { return words !== ""; },
    get words() { return words; },
    get byItself() { return words !== "" && byItself; },
    get small() { return small(); },
    get so() { return { began, ends, steps }; },
    set(text, own = false, so) {
      if (text === words) { byItself &&= own; return; }
      byItself = own;
      words = text.trim().slice(0, 1000);
      began = last = stepAt = p.now();
      ends = lasts(words) ? began + lasts(words) : 0;
      steps = nudges = idle = sinceNudge = stuckAt = stuckSteps = 0;
      if (so) ({ began, ends, steps } = so);
      claimed = undefined;
      since = [];
      holds = until = 0;
    },
    heard(text) {
      until = 0;
      const t = text.trim().slice(0, 200);
      if (words && t && t !== words) { const all = [...since, t]; since = all.filter((x, i) => i >= all.length - 4 || setsLimit(x)).slice(-12); last = p.now(); idle = 0; }
    },
    did(n) { if (words && n > 0) { steps += n; sinceNudge += n; idle = holds = until = 0; last = stepAt = p.now(); if (steps - stuckSteps >= UNSTUCK) stuckAt = 0; } },
    busy() { last = p.now(); },
    held() {
      if (!words) return;
      heldEnd = p.now();
      if (!holds) heldAt = p.now();
      until = p.now() + Math.min(HELD_LONGEST_MS, HELD_MS * 2 ** holds++);
      idle = 0;
    },
    claim(state, why) {
      last = p.now();
      if (state === "reached") {
        if (left()) return { ends: false, say: `The user wants this to go on for ${left()} more minutes. Go on with act: the next round, or make what is there better.` };
        // Once can be a hope: it has to say it again after a look, with nothing done in between.
        if (byItself || (claimed?.state === "reached" && claimed.steps === steps)) { const told = small(); end("reached", why); return { ends: true, say: told ? "Good. If you have not told the user yet, say in a few words that it is done; otherwise say nothing." : "Good. Tell the user in one short sentence what was reached." }; }
        claimed = { state, steps };
        return { ends: false, say: "Look at the screen as it is now. If you really see that all of the goal is reached, and that it is done well, not just somehow, call goal with reached again and say what shows it. Otherwise improve it and go on with act." };
      }
      claimed = undefined;
      stuckSteps = steps;
      if (++stuckAt >= 5) { end("stuck", why); return { ends: true, say: "Tell the user in one or two sentences how far you came and what holds you up." }; }
      return { ends: false, say: "Do not give up yet: look again and try another way (keys instead of the mouse, a menu, the controls list, another place, another program, the web, or learn how others do it). Only if no way is left, call goal with stuck again." };
    },
    tick() {
      if (!words || !p.free() || p.now() < until) return;
      if (holds && p.now() - heldAt > HELD_END_MS) return end("given up", "no free model answered for half a day");
      const pause = idle < NO_STEPS ? Math.min(LONGEST_MS, FIRST_MS * 2 ** idle) : Math.min(PAUSE_MS, LONGEST_MS * 2 ** (idle - NO_STEPS + 1));
      if (p.now() - last < pause) return;
      if (byItself ? idle >= (small() ? SHORT_IDLE : NO_STEPS) : idle >= NO_STEPS && p.now() - Math.max(stepAt, heldEnd) > NOTHING_MS) return end("given up", "the model took no more steps");
      if (!sinceNudge) idle++;
      sinceNudge = 0;
      nudges++;
      last = p.now();
      p.nudge(`(From IMPEX, not the user.) ${byItself ? "Is all of it done? Then call goal with reached and do nothing again. Otherwise go on." : left() ? `Not finished yet: it goes on for ${left()} more minutes.` : ends ? "The time they gave is over: bring it to a good end and call goal with reached." : "Not finished yet."} What the user wants: "${words}".${p.did?.() ?? ""}${since.length ? ` Since then they said: ${since.map((s) => `"${s}"`).join(", ")}. That counts more: if they want something else now or no longer want this, call goal with dropped and do what they said last.` : ""} Look at the screen as it is now and take the next steps with act; if the last way did not work, try another. Do not ask and do not explain. When you see that all of it is reached, call goal with reached; if no way is left, with stuck.`);
    },
    clear() { words = ""; },
  };
}
