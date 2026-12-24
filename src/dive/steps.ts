// Doing what the model of IMPEX Dive asks for, step by step (ADR-0393): find out what is really there, ask policy.ts, let the user
// look at what cannot be taken back, move, and stop in the middle when the user takes over, says something new or presses Stop.
import type { Autonomy } from "../governor.ts";
import { parseKeys, toPixel, toShare, type Point, type Rect, type Step } from "./actions.ts";
import { HandsError, type Found, type Hands } from "./hands.ts";
import { enterSends, isLauncher, isTerminal, judge, LOOKUP_FIELD, type Control, type Front, type RuleOf } from "./policy.ts";

export interface Review { what: string; hold: boolean; seconds: number }
/** "words": instead of an answer they said something else, which goes before the step. */
export type Answer = "yes" | "no" | "words" | "none";

/** What was written and not sent yet, kept between two calls. */
export interface Draft { composed: boolean; command: string }

export interface StepWorld {
  hands: Hands;
  screen(): Rect;
  /** The controls listed last, by their number, in real pixels. */
  listed: ReadonlyMap<number, Point & { name: string }>;
  words(): string;
  autonomy(): Autonomy;
  draft: Draft;
  /** A standing rule of the user that forbids this, in words. */
  rule?: RuleOf;
  review(r: Review): Promise<Answer>;
  /** The pointer goes there next (0..1000), for the overlay. */
  pointer(at: Point, step: Step): void;
  /** IMPEX's own bar covers this place: move it away. */
  makeWay(at: Point): Promise<void>;
  /** The user let go of the mouse and keys again. False: the session ended or was stopped first. */
  untilIdle(): Promise<boolean>;
  /** The user said or typed something since this began. */
  newWords(): boolean;
  /** The emergency stop is on: why nothing may run. */
  halted(): string | undefined;
  signal: AbortSignal;
  sleep?(ms: number): Promise<void>;
}

export interface Outcome { lines: string[]; done: number; all: boolean; front?: Front }

/** Skydive waits "a few seconds" before such a step. */
export const REVIEW_SECONDS = 5;

const CHANGED = "The screen changed while the user was asked. Look again.";
const STOPPED = "The user stopped you. Do nothing more until they ask for something.";
const NEW_WORDS = "The user just said something new. Read it first, then go on or change course.";
const ANSWERS: Record<Exclude<Answer, "yes">, string> = {
  no: "The user said no to this. Leave it, and do not try another way.",
  words: "The user said something while they were asked, so it was not done. Go by what they said; only if they still want exactly this, do this step again.",
  none: "The user did not answer, so it was not done. Tell them it is ready and waiting for their yes.",
};
/** Seconds went by while the user was asked: the keyboard must still be in the same place. */
const same = (a: Awaited<ReturnType<Hands["focus"]>>, b: typeof a) => a.front.app === b.front.app && a.front.title === b.front.title && a.control?.name === b.control?.name;
/** Something says that nothing may move any more. */
class Held extends Error {}

const quoted = (s: string) => `"${s.replace(/\s+/g, " ").trim().slice(0, 60)}"`;
const named = (step: Step, c?: Control) => (c?.name ? ` ${quoted(c.name)}` : step.target ? ` ${quoted(step.target)}` : "");

export async function runSteps(steps: readonly Step[], w: StepWorld): Promise<Outcome> {
  const lines: string[] = [];
  const sleep = w.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let front: Front | undefined;
  let done = 0;
  for (const [i, step] of steps.entries()) {
    const label = `${i + 1}. ${step.do.replace("_", " ")}`;
    const stopHere = (why: string): Outcome => {
      lines.push(`${label}: NOT done. ${why}`);
      if (i + 1 < steps.length) lines.push(`The other ${steps.length - i - 1 === 1 ? "step was" : `${steps.length - i - 1} steps were`} not tried.`);
      return { lines, done, all: false, ...(front ? { front } : {}) };
    };
    try {
      still();
      const said = await one(step);
      if (typeof said === "string") { lines.push(`${label}${said}`); done++; } else return stopHere(said.why);
    } catch (e) {
      if (e instanceof HandsError && e.code === "taken") {
        const back = await w.untilIdle();
        return stopHere(back ? "The user took the mouse or keyboard themselves and has let go again. Look at the screen: do not undo what they did, and go on only if it is still needed." : "The user took over.");
      }
      if (e instanceof HandsError && e.code === "stopped") return stopHere(w.newWords() ? NEW_WORDS : STOPPED);
      return stopHere(e instanceof Error ? e.message : String(e));
    }
  }
  return { lines, done, all: true, ...(front ? { front } : {}) };

  /** Asked before every step and again right before anything moves: to find out what is there, or to ask the user, can take seconds. */
  function still(): void {
    const halted = w.halted();
    if (halted) throw new Held(halted);
    if (w.newWords()) throw new Held(NEW_WORDS);
    if (w.signal.aborted) throw new Held(STOPPED);
  }

  /** The place a step means, in real pixels. */
  function place(step: Step): Point | undefined {
    if (step.control !== undefined) {
      const c = w.listed.get(step.control);
      if (!c) throw new Error(`There is no control ${step.control} in the last list. Ask for controls again.`);
      return { x: c.x, y: c.y };
    }
    return step.x === undefined || step.y === undefined ? undefined : toPixel({ x: step.x, y: step.y }, w.screen());
  }

  /** What the policy says, with the user's answer where it wants one. A string: why it may not be done. */
  async function allowed(step: Step, control: Control | undefined, there: Front | undefined): Promise<{ reviewed: boolean } | string> {
    const d = judge({ step, ...(control ? { control } : {}), ...(there ? { front: there } : {}), composed: w.draft.composed, ...(w.draft.command ? { command: w.draft.command } : {}), words: w.words(), autonomy: w.autonomy() });
    if (d.do === "refuse") return d.why;
    if (d.do === "allow") return { reviewed: false };
    const rule = w.rule?.(d.kind, there, d.kind === "run" && w.draft.command ? w.draft.command : d.what);
    if (rule) return rule;
    const answer = await w.review({ what: d.what, hold: d.hold, seconds: REVIEW_SECONDS });
    return answer === "yes" ? { reviewed: true } : ANSWERS[answer];
  }

  async function press(step: Step, at: Point): Promise<string | { why: string }> {
    let found: Found | undefined = await w.hands.at(at, step.control === undefined ? step.target : undefined);
    if (found.front.own) {
      await w.makeWay(toShare(at, w.screen()));
      found = await w.hands.at(at, step.target);
    }
    front = found.front;
    const ok = await allowed(step, found, front);
    if (typeof ok === "string") return { why: ok };
    if (ok.reviewed) {
      // Seconds went by: it must still be the same thing.
      const now = await w.hands.at({ x: found.x, y: found.y });
      if (now.name !== found.name || now.front.app !== front.app) return { why: CHANGED };
      w.draft.composed = false;
    }
    const to = { x: found.x, y: found.y };
    if (step.do === "drag") {
      if (step.to_x === undefined || step.to_y === undefined) return { why: "drag needs to_x and to_y." };
    }
    still();
    w.pointer(toShare(to, w.screen()), step);
    if (step.do === "drag") {
      await w.hands.drag(to, toPixel({ x: step.to_x!, y: step.to_y! }, w.screen()));
    } else await w.hands.click(to, step.do === "right_click" ? "right" : "left", step.do === "double_click" ? 2 : 1);
    return `${named(step, found)}: done.${found.name || !step.target ? "" : " Windows does not say what is there; check the picture."}`;
  }

  async function one(step: Step): Promise<string | { why: string }> {
    switch (step.do) {
      case "wait": await sleep(Math.min(10, Math.max(0.1, Math.abs(step.amount ?? 1))) * 1000); return ": done.";
      case "open": {
        const what = step.text?.trim() || step.target?.trim();
        if (!what) return { why: "Say in text which app or address to open." };
        const ok = await allowed({ ...step, text: what }, undefined, undefined);
        if (typeof ok === "string") return { why: ok };
        still();
        const opened = await w.hands.open(what);
        w.draft.composed = false;
        front = await w.hands.front();
        return ` ${quoted(opened)}: done.`;
      }
      case "click": case "double_click": case "right_click": case "drag": {
        const at = place(step);
        return at ? press(step, at) : { why: "Give x and y (0 to 1000), or the number of a control." };
      }
      case "move": {
        const at = place(step);
        if (!at) return { why: "Give x and y (0 to 1000), or the number of a control." };
        w.pointer(toShare(at, w.screen()), step);
        await w.hands.move(at);
        return ": done.";
      }
      case "scroll": {
        const at = place(step);
        if (at) w.pointer(toShare(at, w.screen()), step);
        await w.hands.scroll(at, Math.round(step.amount ?? 3) || 3);
        return ": done.";
      }
      case "type": {
        const text = step.text ?? "";
        if (!text) return { why: "Give the words in text." };
        const at = place(step); // "type this there": into the field, then
        if (at) { const clicked = await press({ ...step, do: "click" }, at); if (typeof clicked !== "string") return clicked; }
        const focus = await w.hands.focus();
        front = focus.front;
        const ok = await allowed(step, focus.control, front);
        if (typeof ok === "string") return { why: ok };
        if (ok.reviewed && !same(focus, await w.hands.focus())) return { why: CHANGED };
        still();
        const typed = await w.hands.type(text, enterSends(front, focus.control) ? "shift" : "enter");
        if (isTerminal(front) || isLauncher(front)) w.draft.command = (w.draft.command + text).slice(-2000);
        if (!isTerminal(front) && !LOOKUP_FIELD.test(focus.control?.name ?? "")) w.draft.composed = true;
        return `${focus.control?.name ? ` into ${quoted(focus.control.name)}` : ""}: done (${typed} characters).`;
      }
      case "keys": {
        const chords = parseKeys(step.keys ?? step.text ?? "");
        const focus = await w.hands.focus();
        front = focus.front;
        const ok = await allowed({ ...step, keys: chords.map((c) => c.join("+")).join(" ") }, focus.control, front);
        if (typeof ok === "string") return { why: ok };
        if (ok.reviewed && !same(focus, await w.hands.focus())) return { why: CHANGED };
        still();
        await w.hands.keys(chords);
        const enter = chords.some((c) => c.includes("enter"));
        if (enter || chords.some((c) => c.join("+") === "ctrl+c" || c.includes("esc"))) w.draft.command = "";
        if (ok.reviewed || (enter && LOOKUP_FIELD.test(focus.control?.name ?? ""))) w.draft.composed = false;
        return ` ${chords.map((c) => c.join("+")).join(" ")}: done.`;
      }
    }
  }
}
