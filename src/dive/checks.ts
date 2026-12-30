// What a step did, seen and not believed (ADR-0482, owner 2026-12-30: "A click is not proof of success ... A scroll command is not proof that
// the page moved"). Small grey pictures before and after, compared here on the computer: they go to no model.
import type { Grey } from "./sketch.ts";
import type { Step } from "./actions.ts";

/** Five points of a usual screen become one: a single digit that changes is still seen (at 96 by 54 it was not). */
const COLS = 384, ROWS = 216;
/** Their work is heard and not seen. */
const HEARD = /track|play|pause|volume|mute|media/i;
/** Over this many levels of 255 a part of the picture is another one. */
const LEVEL = 4;
/** The same step on the same picture with the same outcome so often leads nowhere. */
const SAME = 3;
const LOOKED_AT: ReadonlySet<Step["do"]> = new Set(["click", "double_click", "right_click", "scroll", "type", "keys", "drag"]);

/** How much of the picture is another one: 0 to 1. */
export function changed(a: Grey, b: Grey): number {
  if (a.d.length !== b.d.length) return 1;
  let n = 0;
  for (let i = 0; i < a.d.length; i++) if (Math.abs(a.d[i]! - b.d[i]!) > LEVEL) n++;
  return n / Math.max(1, a.d.length);
}

export interface ChecksWorld {
  /** The screen now, small and grey. */
  shot(cols: number, rows: number): Promise<Grey>;
  sleep(ms: number): Promise<unknown>;
  now?(): number;
  /** The steps were stopped: nothing is waited for any more. */
  stopped?(): boolean;
  /** Said to the user while a slow page is waited for. */
  waits?(): void;
}

export interface Checks {
  /** Before a step. `own`: IMPEX goes on by itself (a job), so nobody else ends a circle. A text: the step leads nowhere and is not done again. */
  before(step: Step, own?: boolean): Promise<string | undefined>;
  /** After it. `patience`: how long something may take to change (ms). `still`: nothing on the screen is different; `say`: what the model has to know. */
  after(step: Step, patience?: number): Promise<{ still?: true; say?: string; /** Something is different, and it was not yet at this time (now()). */ since?: number }>;
  /** Something new was asked for: what was tried before counts no more. */
  forget(): void;
}

export function createChecks(w: ChecksWorld): Checks {
  const shot = async (): Promise<Grey | undefined> => Promise.race([w.shot(COLS, ROWS).catch(() => undefined), w.sleep(1500).then(() => undefined)]);
  /** Steps and the pictures they ended in: a menu opened and closed for ever ends in the same two. */
  let tried: Array<{ key: string; end: Grey }> = [];
  let first: Grey | undefined, firstAt = 0;
  const clock = w.now ?? Date.now;
  const round = (n: number | undefined) => (n === undefined ? "" : Math.round(n / 15));
  const keyOf = (s: Step) => [s.do, round(s.x), round(s.y), s.control ?? "", s.keys ?? "", s.text ?? "", s.do === "scroll" ? Math.sign(s.amount ?? 3) : ""].join("|");
  return {
    async before(step, own = true) {
      first = undefined;
      if (!LOOKED_AT.has(step.do) || (step.do === "keys" && HEARD.test(step.keys ?? ""))) return undefined;
      firstAt = clock();
      first = await shot();
      if (!first || !own) return undefined;
      const now = first, key = keyOf(step);
      // It is as before, and this very step has brought it back here each time.
      if (tried.filter((t) => t.key === key && changed(t.end, now) === 0).length < SAME) return undefined;
      return `This same step was done ${SAME} times and the screen is as it was: it leads nowhere. Look at the picture afresh and find out why (a window over it, a button that is off, the wrong part of the page, still loading), then do something else. If nothing else is left, say what does not work.`;
    },
    async after(step, patience = step.do === "scroll" ? 1200 : 800) {
      const was = first;
      first = undefined;
      if (!was) return {};
      let now = await shot(), share = now ? changed(was, now) : 1;
      // Until something is different: a slow page gets its time, a quick one costs none.
      const enough = (s: number) => (step.do === "scroll" ? s > 0.01 : s > 0);
      for (let waited = 0; now && !enough(share) && waited < patience && !w.stopped?.(); waited += 200) { await w.sleep(200); now = await shot(); share = now ? changed(was, now) : 1; }
      if (now && enough(share) && (step.do === "scroll" || share > 0.2)) {
        // A new part of the page: until it stands still, and what comes later is there. Something that always moves is not waited for long.
        for (let i = 0; i < 8 && !w.stopped?.(); i++) {
          if (i === 2) w.waits?.();
          await w.sleep(250);
          const next = await shot();
          if (!next) break;
          const moving = changed(now!, next);
          now = next;
          if (moving <= 0.002) break;
        }
      }
      if (!now) return {};
      const end = now;
      tried = [...tried, { key: keyOf(step), end }].slice(-40);
      if (enough(share)) return { since: firstAt };
      if (step.do === "scroll") return { still: true, say: `The page did not move: this is its ${(step.amount ?? 3) > 0 ? "end" : "beginning"}, or another part of the window has to be scrolled (put x and y on it), or it is still loading. Look which it is; do not just scroll again.` };
      if (step.do === "type" || step.do === "keys") return { still: true, say: "Nothing on the screen is different after it. Check where the keyboard is before you go on." };
      return { still: true, say: "Nothing on the screen is different after it: it may not have worked. Check in the picture before you go on." };
    },
    forget() { tried = []; first = undefined; },
  };
}
