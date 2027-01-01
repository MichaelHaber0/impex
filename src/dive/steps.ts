// Doing what the model of IMPEX Dive asks for, step by step (ADR-0393): find out what is really there, ask policy.ts, let the user
// look at what cannot be taken back, move, and stop in the middle when the user takes over, says something new or presses Stop.
// Every click and every key that could press, send or write something is looked at and judged by itself, and the helper compares once more
// right before it goes down: a tab, a slow page or a box that pops up can put something else there.
import { setTimeout as pause } from "node:timers/promises";
import type { Autonomy } from "../governor.ts";
import { EFFECTS, parseKeys, toPixel, toShare, type Point, type Rect, type Step } from "./actions.ts";
import { COARSE, ends, isPress, overlap, paper, readLines, sheet } from "./draw.ts";
import { arrived, disturbed, gridFor, inked, sketch, thickness, type Grey, type Stroke } from "./sketch.ts";
import type { PictureMaker } from "./picture.ts";
import { macKeys } from "./mac/keys.ts";
import type { Aim } from "./aim.ts";
import { HandsError, was, type Hands, type Listed, type Was } from "./hands.ts";
import { BUTTON, changesLine, copiesHere, copiesSecret, enterSends, isLauncher, isPasswordWindow, isTerminal, judge, LOOKUP_FIELD, mayBeNamed, meant, moves, mustSay, notWritten, presses, takesLines, talks, writes, type Control, type Decision, type Front, type Kind, type Lacking, type RuleOf } from "./policy.ts";

const ANSWER = /^Press “(?:submit|answer|guess|check)(?: (?:my |your |the )?(?:answer|guess|word))?”/i;
export interface Review { kind: Kind; what: string; hold: boolean; seconds: number }
/** "words": instead of an answer they said something else, which goes before the step. */
export type Answer = "yes" | "no" | "words" | "none";

/** What was written and not sent yet, kept between two calls, for each window. */
export interface Draft {
  /** Windows in which something was written, and when. */
  wrote: Map<string, number>;
  /** The line in a terminal or the Start menu; `text` undefined: it was changed by keys, so nobody knows what stands there. */
  line?: { in: string; text: string | undefined };
  /** In a folder: the file that was clicked last, whose menu can be open now. */
  item?: { win: number; control: Control };
  /** Something was pressed in a window with passwords, or a "Copy password" elsewhere: from then on what was copied last may be one, until something
   *  else was copied outside. `clip`: Windows' number for the clipboard before that press; as long as it is the same nothing was copied. */
  secret?: { clip: number | undefined };
  /** That was so once in this talk: Windows can keep a list of what was copied. */
  secretBefore?: boolean;
  /** The last step was keys that ended in "select all", pressed right after a click at this place: what is typed there next goes into the selection. */
  allSelected?: Point | false;
  /** Where the last click or typing step put the keyboard; forgotten with any key that could move it. */
  lastAt?: Point | undefined;
  /** A drawing that is not finished, or was just now. */
  drawing?: { what: string; win: number | undefined; title: string; on: Rect; strokes: Stroke[]; done: number; at: number; before?: Grey };
}
export const newDraft = (): Draft => ({ wrote: new Map() });
const DRAFT_MS = 15 * 60_000;

export interface StepWorld {
  hands: Hands;
  screen(): Rect;
  /** The controls listed last, by their number, in real pixels. */
  listed: Map<number, Listed>;
  /** What the user said lately and what of it still counts for a step of this kind. */
  words(kind: Kind): string;
  /** A wish of theirs is done by a step of this kind: said right before the press, because IMPEX can end in the middle of it. The answer takes it back. */
  used?(kind: Kind): (() => void) | void;
  /** One of this kind was done for this wish already, and it was IMPEX, not the user, that asked to go on: a second one needs their yes. */
  /** `talks`: a mail or chat program is in front. */
  again?(kind: Kind, talks?: boolean): boolean;
  /** They asked for a game or a quiz: its answers are not counted down one by one. */
  answers?(): boolean;
  autonomy(): Autonomy;
  /** The user wants no questions (their setting). */
  unasked?(): boolean;
  draft: Draft;
  /** A standing rule of the user that forbids this, in words. */
  rule?: RuleOf;
  /** The user named an account and nobody looked yet which one is signed in: why a step that sends, pays or deletes waits once. */
  account?: () => string | undefined;
  review(r: Review): Promise<Answer>;
  /** The pointer goes there next (0..1000), for the overlay. */
  pointer(at: Point, step: Step): void;
  /** IMPEX's own bar covers this place: move it away. */
  makeWay(at: Point): Promise<void>;
  /** The user let go of the mouse and keys again. False: the session ended or was stopped first. */
  untilIdle(): Promise<boolean>;
  /** Until the user is done writing into IMPEX's own box: their words go before the next step, and the keyboard is theirs. */
  untilWritten?(): Promise<void>;
  /** The user said or typed something since this began. */
  newWords(): boolean;
  /** The emergency stop is on: why nothing may run. */
  halted(): string | undefined;
  signal: AbortSignal;
  sleep?(ms: number): Promise<void>;
  /** Asked before a step: why it must wait (questions in view have no answer yet), or a smaller amount for it. */
  before?(step: Step): Promise<{ why?: string; amount?: number; at?: Point; /** Where the thing it names really is. */ aim?: Aim } | undefined>;
  /** What was seen after it, for the model. */
  /** What was seen after it. `failed`: the step was carried out and did nothing, so it does not count as done (owner, 2026-12-30: "clicking nothing
   *  thinking its clicking actual answers so makke it check the page for if it actually did"). */
  after?(step: Step): Promise<string | { failed: string } | undefined>;
  /** Writes the words of a type step again (ADR-0487), once it is known where they go. Undefined: they stay, and no time went by. */
  rewrite?(text: string, into: { control?: Control; front: Front }): Promise<string | undefined>;
  /** Makes a picture of these words to draw after. */
  picture?: PictureMaker;
}

export interface Outcome { lines: string[]; done: number; all: boolean; front?: Front }

/** Skydive waits "a few seconds" before such a step. */
export const REVIEW_SECONDS = 5;

const ELSEWHERE = "Another window or field has the keyboard now than before your text was written again, so nothing was typed. Look again, and do this step anew only if it still belongs there.";
const CHANGED = "The screen changed meanwhile, so it was not done. Look again.";
const STOPPED = "The user stopped you. Do nothing more until they ask for something.";
const NEW_WORDS = "The user just said something new. Read it first, then go on or change course.";
const MOVED = "The step before moved the page, so this place is from an old picture and something else is there now. Take the place from the new picture (or ask for controls again) and do it now.";
const PLACED: ReadonlySet<Step["do"]> = new Set(["click", "double_click", "right_click", "drag", "type", "draw"]);
/** Keys that only change what stands in the field, or what is selected. Every other one can scroll, open or answer something. */
const STAYS = /^(?:(?:ctrl|control|cmd|command)\+(?:shift\+)?[acvxzybiu]|shift\+(?:left|right|home|end)|shift|ctrl|control|alt|esc(?:ape)?|delete)$/i;
/** Buttons and links behind which another page or question stands. */
const GOES_ON = /\b(?:next|continue|submit|start|begin|back|previous|prev|check|finish|skip|link|page|question|open|go|sign in|log ?in|search)\b/i;
/** Whether something else can lie at the places of the picture after this step. */
const movesPage = (s: Step): boolean => s.do === "scroll" || s.do === "open" || (s.do === "keys" && !(s.keys ?? "").trim().split(/[\s,]+/).every((k) => STAYS.test(k)))
  || ((s.do === "click" || s.do === "double_click") && (s.do === "double_click" || GOES_ON.test(s.target ?? "")));
const ANSWERS: Record<Exclude<Answer, "yes">, string> = {
  no: "The user said no to this. Leave it, and do not try another way.",
  words: "The user said something while they were asked, so it was not done. Go by what they said; only if they still want exactly this, do this step again.",
  none: "The user did not answer, so it was not done. Tell them it is ready and waiting for their yes.",
};
const SAY = `Say in effect what this press itself does (${EFFECTS.join(", ")}), as you see it in the picture, and do it again.`;
/** Here a line with the button down would press, choose or move something. */
const NO_CANVAS = /^(?:Button|SplitButton|Hyperlink|MenuItem|Menu|MenuBar|ListItem|DataItem|TreeItem|TabItem|CheckBox|RadioButton|ComboBox|Edit|Slider|ScrollBar|Thumb|ToolBar|TitleBar|Header|HeaderItem|Spinner)$/i;
/** What to do with strokes that went wrong. The canvas may hold the user's own picture beside them. */
const CLEAN = "If the picture was empty before, empty it (keys ctrl+a, then delete). If anything else is on it, never empty it: take the strokes back with ctrl+z, or open a new, empty picture without saving over the old one.";
/** A picture drawn with thicker lines becomes one dark blot. Measured in the real Paint: 3.2 with the brush it begins with, 1.0 with the pencil; a line of two points gives 2.4. */
const THICK = 2.7;
/** Strokes between two looks at the user, and after how many it is looked whether the canvas takes them. */
const AT_ONCE = 40, TRIAL = 80;
const WRITTEN_IN = /^(?:Edit|ComboBox|Group|Custom|Pane|Text)$/i;
/** What a key or a click meets. */
/** With this many entries the window's list may be cut: what cannot be seen whole counts as unread (the policy then stays careful). */
const WHOLE_MOST = 400;
interface Seen { control?: Control; front: Front; at?: Point; end?: Point; to?: { control: Control; front: Front }; listed?: { name: string; type: string }; item?: Control; /** The window's names and words, read for this step. */ words?: string }
/** "(3) Inbox" and "(4) Inbox" are one window. */
const uncounted = (s: string) => s.replace(/\s*\(\d+\+?\)\s*|[●•*]/g, " ").replace(/\s+/g, " ").trim();
/** Seconds went by while the user was asked: it must still be the same thing, with the same words in it and around it. */
const same = (a: Seen, b: Seen): boolean => a.front.app === b.front.app && a.front.win === b.front.win && uncounted(a.front.title) === uncounted(b.front.title) && a.control?.name === b.control?.name && a.control?.type === b.control?.type
  && a.control?.password === b.control?.password && a.control?.value === b.control?.value && (a.control?.around ?? []).join("|") === (b.control?.around ?? []).join("|");
/** The question a "Yes" was shown for. */
const asks = (s: Seen) => s.control?.box?.texts.join("|");
/** The keyboard is still in the same field of the same window. What stands in it may have changed. */
const sameField = (a: Seen, b: Seen): boolean => a.front.app === b.front.app && a.front.win === b.front.win && uncounted(a.front.title) === uncounted(b.front.title) && a.control?.name === b.control?.name && a.control?.type === b.control?.type
  && a.control?.password === b.control?.password && (a.control?.around ?? []).join("|") === (b.control?.around ?? []).join("|");
const windowOf = (f: Front) => (f.win === undefined ? f.app : String(f.win));
/** The helper surely refused before anything went down. One press is all or nothing; in a row of them some may have been done.
 *  "elevated" is not among them: it is also said when only the release was refused, and then the press has worked. */
const notPressed = (step: Step, e: unknown): boolean => e instanceof HandsError && (e.code === "changed"
  || (["taken", "stopped", "typing", "own"].includes(e.code) && (step.do === "click" || step.do === "right_click" || (step.do === "keys" && !/\s/.test((step.keys ?? "").trim())))));
/** Something says that nothing may move any more. */
class Held extends Error {}

const SOLID = /^(?:RadioButton|CheckBox|Button|Edit|ComboBox)$/;
/** Something else that is pressed by itself stands at the place where the window says the control is. */
function covered(aim: Aim, there: Control): boolean {
  const a = aim.name.toLowerCase().trim(), b = there.name.toLowerCase().trim();
  return aim.by === "window" && SOLID.test(aim.type ?? "") && SOLID.test(there.type) && a !== "" && b !== "" && (aim.kept ? a !== b : !a.includes(b) && !b.includes(a));
}
const quoted = (s: string) => `"${s.replace(/\s+/g, " ").trim().slice(0, 60)}"`;
const named = (step: Step, c?: Control) => (c?.name ? ` ${quoted(c.name)}` : step.target ? ` ${quoted(step.target)}` : "");
const keyed = (chords: readonly string[][]) => chords.map((c) => c.join("+")).join(" ");

export async function runSteps(steps: readonly Step[], w: StepWorld): Promise<Outcome> {
  const lines: string[] = [];
  const sleep = w.sleep ?? ((ms: number) => pause(ms));
  const HELD_BEFORE = "The field held text before";
  const selectsAll = (c: readonly string[]) => c.length === 2 && /^(?:ctrl|cmd|control|command|meta)$/i.test(c[0]!) && c[1]!.toLowerCase() === "a";
  const empties = (c: readonly string[]) => c.length === 1 && /^(?:backspace|delete|del)$/i.test(c[0]!);
  const WRITING = /^(?:Edit|ComboBox|Document)$/;
  const sameControl = (a?: { name: string; type: string }, b?: { name: string; type: string }) => Boolean(a && b && a.name === b.name && a.type === b.type);

  let front: Front | undefined;
  let done = 0;
  let aim_: Aim | undefined; // found for the step at hand
  let moved = false; // what the picture and the list showed lies elsewhere now
  for (const [i, step] of steps.entries()) {
    const label = `${i + 1}. ${step.do.replace("_", " ")}`;
    const stopHere = (why: string): Outcome => {
      lines.push(`${label}: NOT done. ${clean(why)}`);
      if (i + 1 < steps.length) lines.push(`The other ${steps.length - i - 1 === 1 ? "step was" : `${steps.length - i - 1} steps were`} not tried.`);
      return { lines, done, all: false, ...(front ? { front } : {}) };
    };
    try {
      await w.untilWritten?.();
      still();
      // The places all come from the picture before the first step (owner, 2026-12-29: "its mouse placement is off").
      if (moved && PLACED.has(step.do) && (step.control !== undefined || step.x !== undefined) && !(step.do === "click" && step.x !== undefined && step.target)) return stopHere(MOVED);
      const wait = await w.before?.(step);
      if (moved && step.x !== undefined && PLACED.has(step.do) && !wait?.why && !wait?.aim?.carried) return stopHere(MOVED); // unless it was found again by itself
      if (wait?.why) return stopHere(wait.why);
      still();
      aim_ = wait?.aim;
      const said = await one({ ...step, ...(wait?.amount === undefined ? {} : { amount: wait.amount }), ...(wait?.at ?? {}) });
      const seen = typeof said === "string" ? await w.after?.(step) : undefined;
      if (movesPage(step)) { moved = true; w.listed.clear(); }
      if (typeof seen === "object") return stopHere(seen.failed);
      if (typeof said === "string") { lines.push(`${label}${clean(said)}${seen ? ` ${seen}` : ""}`); done++; } else return stopHere(said.why);
      // The text went in, but not as it was meant: what follows in this act (Save, Apply, Send) was planned for a field that reads right
      // (real run, 2026-12-31: the old name with the new one behind it was saved in the same act).
      if (typeof said === "string" && said.includes(HELD_BEFORE) && i + 1 < steps.length) {
        lines.push(`The other ${steps.length - i - 1 === 1 ? "step was" : `${steps.length - i - 1} steps were`} not tried: put the field right first.`);
        return { lines, done, all: false, ...(front ? { front } : {}) };
      }
    } catch (e) {
      if (e instanceof HandsError && e.code === "taken") {
        const back = await w.untilIdle();
        return stopHere(w.newWords() ? NEW_WORDS : back ? "The user took the mouse or keyboard themselves and has let go again. Look at the screen: do not undo what they did, and go on only if it is still needed." : "The user took over.");
      }
      if (e instanceof HandsError && e.code === "stopped") return stopHere(w.newWords() ? NEW_WORDS : STOPPED);
      if (e instanceof HandsError && e.code === "typing") { await w.untilWritten?.(); return stopHere(w.newWords() ? NEW_WORDS : "The user was writing to you. Look again."); }
      return stopHere(e instanceof Error ? e.message : String(e));
    }
  }
  return { lines, done, all: true, ...(front ? { front } : {}) };

  /** What stands in a password manager is named to no model. */
  function clean(text: string): string { return isPasswordWindow(front) ? text.replace(/["“]([^"“”]+)["”]/g, (all: string, name: string) => (mayBeNamed(name) ? all : "(something private)")) : text; }
  /** Asked before every step and again right before anything moves: to find out what is there, or to ask the user, can take seconds. */
  function still(): void {
    const halted = w.halted();
    if (halted) throw new Held(halted);
    if (w.newWords()) throw new Held(NEW_WORDS);
    if (w.signal.aborted) throw new Held(STOPPED);
  }

  /** The place a step means, in real pixels. */
  function place(step: Step): Point | undefined {
    if (aim_) return aim_.at;
    if (step.control !== undefined) {
      const c = w.listed.get(step.control);
      if (!c) throw new Error(`There is no control ${step.control} in the last list. Ask for controls again.`);
      return { x: c.x, y: c.y };
    }
    return step.x === undefined || step.y === undefined ? undefined : toPixel({ x: step.x, y: step.y }, w.screen());
  }

  function secretCopied(f: Front): boolean { const s = w.draft.secret; return Boolean(s && (s.clip === undefined || f.clip === undefined || s.clip !== f.clip)); }
  /** Before a press: from now on it may be a password. */
  function mayCopy(seen: Seen): void {
    if (!copiesSecret(seen.front, seen.control?.name ?? "")) return;
    if (!secretCopied(seen.front)) w.draft.secret = { clip: seen.front.clip };
    w.draft.secretBefore = true;
  }
  /** After a press that copies: only when Windows says that the clipboard is another one now, what was there before is gone. */
  async function copied(step: Step, seen: Seen): Promise<void> {
    const name = seen.control?.name ?? "";
    if (!w.draft.secret || seen.front.clip === undefined || copiesSecret(seen.front, name) || !copiesHere(step, name)) return;
    for (let i = 0; i < 6; i++) {
      const clip = (await w.hands.front().catch(() => undefined))?.clip;
      if (clip !== undefined && clip !== seen.front.clip) { w.draft.secret = undefined; return; }
      await sleep(100);
    }
  }

  function composed(f: Front): boolean { return Date.now() - (w.draft.wrote.get(windowOf(f)) ?? -Infinity) < DRAFT_MS; }
  function line(f: Front): string | undefined { return w.draft.line?.in === windowOf(f) ? w.draft.line.text : undefined; }

  /** What the policy says to this, after asking Windows for whatever it needs to be sure. */
  async function judged(step: Step, seen: Seen): Promise<Decision> {
    for (const got = new Set<string>(); ;) {
      let lacks: Lacking | undefined;
      const command = line(seen.front);
      const d = judge({
        step, ...(seen.control ? { control: seen.control } : {}), front: seen.front, ...(seen.to ? { to: seen.to } : {}), ...(seen.listed ? { listed: seen.listed } : {}), ...(seen.item ? { item: seen.item } : {}), composed: composed(seen.front), ...(command !== undefined ? { command } : {}), ...(seen.words !== undefined ? { seen: seen.words } : {}),
        words: (kind) => w.words(kind), autonomy: w.autonomy(), ...(w.unasked?.() ? { unasked: true } : {}), ...(secretCopied(seen.front) ? { secretCopied: true } : {}), ...(w.draft.secretBefore ? { secretBefore: true } : {}), lacks: (what) => { lacks ??= what; },
      });
      if (!lacks || !seen.control || got.has(lacks)) return d;
      got.add(lacks);
      if (lacks === "there") { if (seen.to && seen.end) seen.to = { ...seen.to, control: { ...seen.to.control, box: await w.hands.box(seen.end, true) } }; }
      else if (lacks === "item") { const item = w.draft.item; if (item) seen.item = { ...item.control, files: await w.hands.files(item.win, item.control.name) }; }
      else if (lacks === "words") { const read = await Promise.race([w.hands.controls(w.screen(), undefined, true).then((r) => (r.items.length >= WHOLE_MOST ? undefined : r.items.map((i) => i.name).join("\n")), () => undefined), sleep(3000).then(() => undefined)]); if (read !== undefined) seen.words = read; }
      else if (lacks === "options") { const options = await w.hands.options(); if (options) seen.control = { ...seen.control, options }; }
      else if (lacks === "box") seen.control = { ...seen.control, box: await w.hands.box(seen.at) };
      else seen.control = { ...seen.control, files: seen.front.win === undefined ? [] : await w.hands.files(seen.front.win, seen.control.name) };
    }
  }

  /**
   * Look, judge, ask the user where the policy wants it, and do it, all for the same thing. What changes on the way is looked at and judged anew.
   * `wanted`: the step, or what it is for what was seen. A string: why it was not done.
   */
  async function safely(wanted: Step | ((seen: Seen) => Step), look: () => Promise<Seen>, go: (seen: Seen, was: Was) => Promise<void>): Promise<{ seen: Seen; reviewed?: Kind } | string> {
    const stepFor = typeof wanted === "function" ? wanted : () => wanted;
    for (let tries = 0; ; tries++) {
      let seen = await look();
      front = seen.front;
      const first = await judged(stepFor(seen), seen);
      const twice = first.do === "review" && w.again?.(first.kind, talks(seen.front)) === true;
      const d: Decision = first.do === "review" && twice ? { do: "review", kind: first.kind, what: first.what, hold: true } : first;
      if (d.do === "refuse") return d.why;
      // The rules' own word for this press, whatever effect the model gave it ("Turn in" with effect "nothing").
      if (d.do === "review" && (d.kind === "send" || d.kind === "pay" || d.kind === "delete")) { const look = w.account?.(); if (look) return look; }
      if (d.do === "allow" && mustSay(stepFor(seen), seen.front, seen.control)) return SAY;
      if (d.do === "review") {
        const rule = w.rule?.(d.kind, seen.front, d.kind === "run" ? line(seen.front) ?? d.what : d.what);
        if (rule) return rule;
      }
      // The next question of a quiz waits for nobody: without questions its Submit goes at once, except where a person would get it.
      const answer_ = d.do === "review" && d.kind === "send" && !d.hold && ANSWER.test(d.what) && !talks(seen.front) && w.unasked?.() === true && w.answers?.() === true;
      if (d.do === "review" && !d.go && !answer_) {
        const answer = await w.review({ kind: d.kind, what: d.what, hold: d.hold, seconds: REVIEW_SECONDS });
        if (answer !== "yes") return ANSWERS[answer];
        // The yes was for what stood there then, not for whatever stands there now.
        const now = await look();
        const again = same(seen, now) ? await judged(stepFor(now), now) : undefined;
        if (again?.do !== "review" || again.kind !== d.kind || uncounted(again.what) !== uncounted(d.what) || asks(seen) !== asks(now)) return CHANGED;
        seen = now;
      }
      await w.untilWritten?.();
      still();
      mayCopy(seen);
      const undo = d.do === "review" ? w.used?.(d.kind) : undefined;
      try { await go(seen, was(seen, d.do === "allow")); } catch (e) {
        if (notPressed(stepFor(seen), e)) undo?.();
        if (!(e instanceof HandsError) || e.code !== "changed") throw e;
        if (d.do === "review" || tries >= 2) return CHANGED;
        continue;
      }
      await copied(stepFor(seen), seen);
      if (d.do === "review" && d.kind === "send") w.draft.wrote.delete(windowOf(seen.front));
      return { seen, ...(d.do === "review" ? { reviewed: d.kind } : {}) };
    }
  }

  /** `toWrite`: only to put the cursor there, for words that come next. */
  async function press(step: Step, at: Point, toWrite = false): Promise<string | { why: string }> {
    if (step.do === "drag" && (step.to_x === undefined || step.to_y === undefined)) return { why: "drag needs to_x and to_y." };
    const end = step.do === "drag" ? toPixel({ x: step.to_x!, y: step.to_y! }, w.screen()) : undefined;
    const listed = step.control === undefined ? undefined : w.listed.get(step.control);
    let place = at, aim = listed || aim_ ? undefined : step.target;
    const meant_ = aim_;
    const look = async (): Promise<Seen> => {
      let found = await w.hands.at(place, aim);
      if (found.front.own) { await w.makeWay(toShare(place, w.screen())); found = await w.hands.at(place, aim); }
      if (toWrite && BUTTON.test(found.type)) throw new Error(`There is ${quoted(found.name || found.type)}, which is pressed and not written in. Look at the screen again and click the field.`);
      place = { x: found.x, y: found.y };
      aim = undefined; // found: from now on it is this place
      if (meant_ && covered(meant_, found)) throw new Error(`${quoted(found.name)} (${found.type}) lies over ${quoted(meant_.name)} there, so nothing was pressed. Look what it is, close it or scroll a little, then do it again.`);
      const { front: there, x: _x, y: _y, ...control } = found;
      const over = end ? await w.hands.at(end) : undefined;
      return { control, front: there, at: place, ...(listed ? { listed: { name: listed.name, type: listed.type } } : {}), ...(over && end ? { end, to: { control: over, front: over.front } } : {}) };
    };
    const did = await safely(step, look, async (_seen, was) => {
      w.pointer(toShare(place, w.screen()), step);
      if (end) await w.hands.drag(place, end, was);
      else await w.hands.click(place, step.do === "right_click" ? "right" : "left", step.do === "double_click" ? 2 : 1, was);
    });
    if (typeof did === "string") return { why: did };
    chosen(did.seen);
    return `${named(step, did.seen.control)}: done.${did.seen.control?.name || !step.target ? "" : " Nobody can say what is there; check the picture."}`;
  }

  async function focus(): Promise<Seen> { return w.hands.focus(); }

  /** The keys of a step, on a Mac in its own way. */
  async function asked(step: Step): Promise<string[][]> {
    const text = step.keys ?? step.text ?? "";
    return parseKeys(w.hands.mac ? macKeys(text, /\+/.test(text) && isTerminal(await w.hands.front())) : text);
  }
  /** Keys, one after the other. Those that only move are pressed together; before each of the others it is looked where the keyboard is. */
  async function keys(step: Step, chords: string[][]): Promise<string | undefined> {
    const did: string[][] = [];
    const not = (chord: string[], why: string) => (did.length ? `Pressed: ${keyed(did)}. Then ${chord.join("+")} was not: ${why}` : why);
    for (let i = 0; i < chords.length;) {
      let group = [chords[i]!];
      if (!presses(group[0]!, w.hands.mac)) {
        let end = i + 1;
        // An arrow after a tab can choose something in a list: there it is looked again.
        while (end < chords.length && !presses(chords[end]!, w.hands.mac) && (!moves(chords[end]!) || group.every(moves))) group = chords.slice(i, ++end);
      }
      if (did.length) await sleep(120); // a page moves the focus a moment after the key
      const ok = await safely({ ...step, keys: keyed(group) }, focus, (_seen, was) => w.hands.keys(group, was));
      if (typeof ok === "string") return not(group[0]!, ok);
      did.push(...group);
      for (const c of group) { wrote(ok.seen, c); chosen(ok.seen, c); }
      i += group.length;
    }
    return undefined;
  }
  /** Which file in a folder a menu belongs to that opens now. */
  function chosen(seen: Seen, chord?: string[]): void {
    const c = seen.control;
    if (seen.front.app !== "explorer" || !c || [c.type, seen.listed?.type ?? ""].some((t) => /^(?:MenuItem|Menu|Button)$/i.test(t))) return;
    w.draft.item = seen.front.win !== undefined && /^(?:ListItem|DataItem|TreeItem)$/i.test(c.type) && !(chord && (moves(chord) || writes(chord))) ? { win: seen.front.win, control: c } : undefined;
  }
  function lined(seen: Seen): boolean { return isTerminal(seen.front, seen.control) || isLauncher(seen.front, seen.control); }
  /** Something stands here now that the user did not send yet. */
  function written(seen: Seen): void { if (!LOOKUP_FIELD.test(seen.control?.name ?? "")) w.draft.wrote.set(windowOf(seen.front), Date.now()); }
  /** What is known about the line in a terminal, or about a message, after this key. */
  function wrote(seen: Seen, chord: string[]): void {
    const key = chord.at(-1)!;
    if (!lined(seen)) { if (writes(chord) && WRITTEN_IN.test(seen.control?.type ?? "")) written(seen); return; }
    const mine = windowOf(seen.front), text = w.draft.line?.in === mine ? w.draft.line.text : "", mac = w.hands.mac === true;
    if (mac && keyed([chord]) === "ctrl+c") return; // Command: it only copies
    // Control and O runs the line too, and then a shell writes the next one of its history there; on Windows it does not even run it.
    if (key === "o" && meant(chord, seen.front, seen.control).includes("enter")) w.draft.line = { in: mine, text: undefined };
    else if (meant(chord, seen.front, seen.control).includes("enter") || (chord.includes("esc") && !mac) || keyed([chord]) === (mac ? "macctrl+c" : "ctrl+c")) w.draft.line = { in: mine, text: "" };
    else if (changesLine(chord)) w.draft.line = { in: mine, text: undefined };
    else if (text !== undefined) w.draft.line = { in: mine, text: key === "backspace" ? text.slice(0, -1) : key === "shift" ? text : text + (key === "space" ? " " : key) };
  }

  /** Text, in as many pieces as there are keys in it that could press or send something: a tab, and a line break where enter does more than begin a new line. */
  async function type(step: Step, text: string, intoSelection = false): Promise<string | { why: string }> {
    let typed = 0, into = "", held: string | undefined;
    const some = (why: string) => ({ why: typed ? `The first ${typed} characters were written. Then: ${why}` : why });
    // A click on "Reply" opens the field a moment later: until then the button has the keyboard.
    const field = async (): Promise<Seen> => {
      let seen = await focus();
      for (let i = 0; i < 8 && notWritten(seen.front, seen.control); i++) { await sleep(250); still(); seen = await focus(); }
      return seen;
    };
    if (w.rewrite) {
      const before = await field(), again = notWritten(before.front, before.control) ? undefined : await w.rewrite(text, { ...(before.control ? { control: before.control } : {}), front: before.front });
      still();
      // That can take many seconds: the user may be somewhere else by now.
      if (again !== undefined) { if (!sameField(before, await focus())) return { why: ELSEWHERE }; text = again; }
    }
    const oneGo = (seen: Seen) => enterSends(seen.front, seen.control) || takesLines(seen.front, seen.control);
    for (let rest = text; rest;) {
      const key = rest[0] === "\t" ? "tab" : rest[0] === "\n" && !oneGo(await focus()) ? "enter" : undefined;
      if (key) {
        const why = await keys({ ...step, do: "keys" }, [[key]]);
        if (why) return some(key === "enter" ? `${why} (The text has a line break there.)` : why);
        typed++;
        rest = rest.slice(1);
        if (rest) await sleep(120);
        continue;
      }
      const pieceFor = (seen: Seen) => {
        if (lined(seen) && rest.includes("\n")) return rest; // refused before anything is written
        const upToTab = rest.split("\t")[0]!;
        return oneGo(seen) ? upToTab : upToTab.split("\n")[0]!;
      };
      let piece = "";
      try {
        const ok = await safely((seen) => ({ ...step, text: pieceFor(seen) }), typed ? focus : field, async (seen, was) => {
          piece = pieceFor(seen);
          const mine = windowOf(seen.front), before = w.draft.line?.in === mine ? w.draft.line.text : "";
          // Before the first letter: when it ends in the middle something stands there all the same.
          if (lined(seen)) w.draft.line = { in: mine, text: undefined }; else written(seen);
          typed += await w.hands.type(piece, enterSends(seen.front, seen.control) ? "shift" : "enter", was);
          if (lined(seen) && before !== undefined) w.draft.line = { in: mine, text: (before + piece).slice(-2000) };
        });
        if (typeof ok === "string") return some(ok);
        if (!into && !intoSelection) held = ok.seen.control?.value; // what the field held before the first letter; undefined: nobody knows, or all of it was selected
        into ||= ok.seen.control?.name ?? "";
      } catch (e) {
        if (e instanceof HandsError && e.code === "moved") return some(e.message);
        throw e;
      }
      rest = rest.slice(piece.length);
    }
    return `${into ? ` into ${quoted(into)}` : ""}: done (${typed} characters).${await arrived_(text, into, held)}`;
  }
  /** What was typed is in the field, as far as the computer can say what stands in it. */
  /** The old text is still there with the new one behind it, before it or in the middle of it (a click puts the caret where it lands:
   *  "Riverside braRiversidench hours", real run 2026-12-31). */
  function stillHolds(now: string, text: string, held: string): boolean {
    const old = held.trim();
    if (now.includes(old)) return true;
    for (let i = now.indexOf(text); i >= 0; i = now.indexOf(text, i + 1)) if ((now.slice(0, i) + now.slice(i + text.length)).trim() === old) return true;
    return false;
  }

  async function arrived_(text: string, into: string, held?: string): Promise<string> {
    const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const now = into && !text.includes("\n") ? (await focus().catch(() => undefined))?.control : undefined;
    if (now?.name !== into || now.password || now.value === undefined || now.value.length > 1900) return "";
    // A field of one line that held text before (real run, 2026-12-31: "sam_r" became "sam_rSam Rivers" and was saved as the new name): what it
    // reads now is said, so that an addition that was meant as a replacement is seen before anything is saved. Only when the text from before is
    // known and still there: a field that fills itself in ("Ber" becomes "Berlin, Germany", "50" becomes "50.00") held nothing before.
    if (bare(now.value).includes(bare(text).slice(-200))) return now.lines === false && now.value.length <= 200 && bare(now.value) !== bare(text) && held?.trim() && stillHolds(now.value, text, held) ? ` ${HELD_BEFORE} and now reads “${now.value.replace(/\s+/g, " ").trim()}”. If the new text was meant to replace the old, type it again with keys ctrl+a on that step (on a Mac cmd+a) to select all first.` : "";
    return " But the field does not hold all of it now: look at it, and write what is missing or write it anew.";
  }

  /** A drawing with the mouse (ADR-0444): only on empty paper in the one window that was looked at, and what arrived there is measured, not believed. */
  async function draw(step: Step): Promise<string | { why: string }> {
    const at = place(step), words = step.text?.trim() ?? "", own = step.lines?.trim();
    if (!at) return { why: "Give x and y: a place in the middle of the empty canvas." };
    if (!own && words.length < 3) return { why: "Say in text what to draw, or give lines." };
    const box = step.to_x === undefined || step.to_y === undefined ? undefined : (() => {
      const to = toPixel({ x: step.to_x!, y: step.to_y! }, w.screen());
      return { x: Math.min(at.x, to.x), y: Math.min(at.y, to.y), w: Math.abs(to.x - at.x), h: Math.abs(to.y - at.y) };
    })();
    const lines = own ? readLines(own) : undefined;
    const middle = box ? { x: box.x + Math.round(box.w / 2), y: box.y + Math.round(box.h / 2) } : at;
    const where = async (p: Point): Promise<Seen> => {
      let found = await w.hands.at(p);
      if (found.front.own) { await w.makeWay(toShare(p, w.screen())); found = await w.hands.at(p); }
      const { front: there, x: _x, y: _y, ...control } = found;
      front = there;
      if (there.app === "explorer" || isTerminal(there, control) || NO_CANVAS.test(control.type)) throw new Error(`There is ${quoted(control.name || control.type || there.title)}, not an empty canvas. Open a drawing program such as Paint first.`);
      return { control, front: there, at: p };
    };
    /** A line with the button down can press what is under it. So nothing may stand in the part that a click would not simply be allowed on. */
    const harmless = async (seen: Seen) => {
      const d = await judged({ do: "click" } as Step, seen);
      if (d.do !== "allow" || BUTTON.test(seen.control?.type ?? "")) throw new Error(`${quoted(seen.control?.name || seen.control?.type || seen.front.title)} stands in that part, and drawing there would press it. Give a part of the canvas alone.`);
    };
    const onlyCanvas = async (on: Rect, points: readonly Point[]) => {
      const { items, front: there } = await w.hands.controls(on);
      for (const c of items) {
        if (c.x < on.x || c.x > on.x + on.w || c.y < on.y || c.y > on.y + on.h) continue;
        if (NO_CANVAS.test(c.type)) throw new Error(`${quoted(c.name || c.type)} stands in that part. Give a part of the canvas alone.`);
        if (c.name) await harmless({ control: { name: c.name, type: c.type, around: [] }, front: there, at: { x: c.x, y: c.y } });
      }
      const nine = [0.02, 0.5, 0.98].flatMap((fx) => [0.02, 0.5, 0.98].map((fy) => ({ x: Math.round(on.x + fx * on.w), y: Math.round(on.y + fy * on.h) })));
      for (const p of [...nine, ...points.map((q) => ({ x: on.x + q.x, y: on.y + q.y }))]) await harmless(await where(p));
    };
    const first = await where(middle);
    const title = (f: Front) => f.title.replace(/[*•●]/g, "").trim();
    /** The paper is as it was, but for what was drawn: no other page, box or button came there. */
    const untouched = (before: Grey, now: Grey, on: Rect, strokes: readonly Stroke[]) => !disturbed(before, now, inked(strokes, on.w, on.h, before.w, before.h));
    const seenAt = async (): Promise<Rect | undefined> => {
      const s = w.screen();
      return paper(await w.hands.grey(s, Math.ceil(s.w / COARSE), Math.ceil(s.h / COARSE)), s, middle);
    };
    const shot = (on: Rect): Promise<Grey> => w.hands.grey(on, Math.ceil(on.w / COARSE), Math.ceil(on.h / COARSE));
    const share = async (before: Grey, on: Rect, strokes: readonly Stroke[]) => arrived(before, await shot(on), inked(strokes, on.w, on.h, before.w, before.h));

    let job = w.draft.drawing;
    let done = 0;
    const goesOn = async (): Promise<boolean> => {
      if (own || !job?.before || job.what !== words || job.win !== first.front.win || job.title !== title(first.front) || job.done === 0 || job.done >= job.strokes.length || Date.now() - job.at >= DRAFT_MS) return false;
      const did = job.strokes.slice(0, job.done), now = await shot(job.on);
      return untouched(job.before, now, job.on, did) && arrived(job.before, now, inked(did, job.on.w, job.on.h, now.w, now.h)) > 0.6;
    };
    if (await goesOn()) done = job!.done;
    else {
      const free = await seenAt();
      const on = own && box ? box : free && (box ? overlap(free, box) : own ? free : sheet(free));
      if (!on) return { why: "There is no empty paper at that place. Make a new, empty picture that is large enough, zoom to 100%, and give a place in the middle of it." };
      let strokes: Stroke[];
      if (lines) strokes = lines.map((l) => l.map((v, i) => Math.round((v / 1000) * ((i % 2 ? on.h : on.w) - 1))));
      else {
        if (!w.picture) return { why: "There is no picture to draw after here. Draw it with lines of your own." };
        const file = await w.picture(words, on, w.signal);
        still();
        const size = gridFor(on.w, on.h);
        strokes = sketch(await w.hands.picture(file, size.w, size.h), on.w, on.h);
        if (strokes.length < 20) return { why: "The picture to draw after was almost empty. Say in more words what to draw." };
      }
      if (strokes.some(isPress)) strokes = strokes.filter((s) => !isPress(s));
      if (!strokes.length) return { why: "Every line has to be at least a few points long: a dot would be a click." };
      job = { what: words, win: first.front.win, title: title(first.front), on, strokes, done: 0, at: Date.now() };
      if (!own) w.draft.drawing = job;
    }
    const { on, strokes } = job!, from = done;
    await onlyCanvas(on, own ? ends(strokes) : []);
    const look = async (): Promise<Seen> => {
      const [a, b] = [await where({ x: on.x + 2, y: on.y + 2 }), await where({ x: on.x + on.w - 3, y: on.y + on.h - 3 })];
      if (a.front.win !== first.front.win || b.front.win !== first.front.win) throw new Error(CHANGED);
      return { ...a, end: b.at!, to: { control: b.control!, front: b.front } };
    };
    let share1 = 0, bad = false, thick = 0;
    const did = await safely({ ...step, do: "drag" }, look, async () => {
      const before = job!.before && from > 0 ? job!.before : await shot(on);
      job!.before = before;
      w.pointer(toShare({ x: on.x, y: on.y }, w.screen()), step);
      while (done < strokes.length) {
        await w.untilWritten?.();
        still();
        const some = strokes.slice(done, done + AT_ONCE);
        if (done > from) {
          const now = await where({ x: on.x + some[0]![0]!, y: on.y + some[0]![1]! });
          await harmless(now);
          if (now.front.win !== first.front.win || title(now.front) !== title(first.front) || !untouched(before, await shot(on), on, strokes.slice(0, done))) throw new Error("Something else came up where the drawing is, so I stopped. Look at the screen.");
        }
        await w.hands.strokes({ x: on.x, y: on.y }, first.front.win, some);
        done += some.length;
        job!.done = done;
        job!.at = Date.now();
        if (!own && done === AT_ONCE) {
          await sleep(300);
          thick = thickness(before, await shot(on), strokes.slice(0, done), on.w, on.h);
          if (thick > THICK) return;
        }
        if (done - from === TRIAL || done >= strokes.length) {
          await sleep(300);
          share1 = await share(before, on, strokes.slice(from, done));
          if (share1 < 0.5) { bad = true; return; }
        }
      }
    });
    if (typeof did === "string") return { why: did };
    if (thick > THICK) {
      w.draft.drawing = undefined;
      return { why: `The line is about ${Math.round(thick)} points thick, and the picture would become one dark blot, so I stopped after ${done} strokes. ${CLEAN} Then choose the Pencil or the thinnest size and black, and draw again.` };
    }
    if (bad) {
      w.draft.drawing = undefined;
      return { why: `Only ${Math.round(share1 * 100)}% of the first ${done - from} strokes can be seen, so I stopped. The canvas does not take them. ${CLEAN} Then choose the Pencil or a thin brush and black, zoom to 100%, and draw again.` };
    }
    return `: done. ${strokes.length} strokes, ${Math.round(share1 * 100)}% of them can be seen on the canvas. Compare it with what the user wants.`;
  }

  async function one(step: Step): Promise<string | { why: string }> {
    const selected = w.draft.allSelected || undefined;
    w.draft.allSelected = false;
    if (!/^(?:click|type|keys)$/.test(step.do)) w.draft.lastAt = undefined; // a scroll or a drag: another row may lie at that point now
    switch (step.do) {
      case "wait": await sleep(Math.min(60, Math.max(0.1, Math.abs(step.amount ?? 1))) * 1000); return ": done.";
      case "open": {
        const what = step.text?.trim() || step.target?.trim();
        if (!what) return { why: "Say in text which app or address to open." };
        let opened = what;
        const ok = await safely({ ...step, text: what }, async () => ({ front: front ?? { app: "", title: "" } }), async () => { opened = await w.hands.open(what); });
        if (typeof ok === "string") return { why: ok };
        front = await w.hands.front();
        return ` ${quoted(opened)}: done.`;
      }
      case "click": case "double_click": case "right_click": case "drag": {
        // Where the mouse is: a game that has caught it knows no places.
        const at = place(step) ?? (step.do !== "drag" && !step.target ? await w.hands.cursor() : undefined);
        w.draft.lastAt = step.do === "click" ? at : undefined;
        return at ? press(step, at) : { why: "Give x and y (0 to 1000), or the number of a control." };
      }
      case "draw": return draw(step);
      case "move": {
        const at = place(step);
        if (!at) return { why: "Give x and y (0 to 1000), or the number of a control." };
        w.pointer(toShare(at, w.screen()), step);
        await w.hands.move(at);
        return ": done.";
      }
      case "hold": {
        const chords = await asked(step);
        if (chords.length > 1) return { why: "hold takes the keys that are down together, for example w or shift+w; one hold after the other for the rest." };
        const seconds = Math.min(60, Math.max(0.05, Math.abs(step.amount ?? 1)));
        const ok = await safely({ ...step, do: "keys", keys: keyed(chords) }, focus, (_seen, was) => w.hands.hold(chords[0]!, Math.round(seconds * 1000), was));
        return typeof ok === "string" ? { why: ok } : ` ${keyed(chords)} for ${seconds} s: done.`;
      }
      case "turn": {
        if (!step.dx && !step.dy) return { why: "Give dx or dy: how far the mouse goes in pixels." };
        const ok = await safely(step, async () => ({ front: await w.hands.front() }), () => w.hands.turn(step.dx ?? 0, step.dy ?? 0));
        return typeof ok === "string" ? { why: ok } : ": done.";
      }
      case "scroll": {
        const at = place(step);
        if (at) w.pointer(toShare(at, w.screen()), step);
        await w.hands.scroll(at, Math.round(step.amount ?? 3) || 3);
        return ": done.";
      }
      case "type": {
        const text = (step.text ?? "").replace(/\r\n?/g, "\n");
        if (!text) return { why: "Give the words in text." };
        const at = place(step); // "type this there": into the field, then
        // Keys on a step that types (real runs, 2026-12-31: with "enter" nothing was searched; "ctrl+a" before a typing step with a place was undone
        // by the click on the field, and the new name stood behind the old one). "Select all" at the front goes before the text, and only in a
        // field for writing; a backspace or delete right after it is left out, since the text takes the selection's place. Every other key comes
        // after the text as a keys step with this step's own effect, judged like any keys step.
        let chords: string[][] = [];
        if (step.keys?.trim()) { try { chords = await asked({ ...step, do: "keys", text: undefined }); } catch (e) { return { why: e instanceof Error ? e.message : String(e) }; } }
        const first = chords.length && selectsAll(chords[0]!), after = first ? chords.slice(1).filter((c, i, all) => !(empties(c) && all.slice(0, i).every(empties))) : chords;
        if (!first && chords.some((c, i) => empties(c) && chords.slice(0, i).every(empties))) return { why: "A typing step cannot begin with backspace or delete. To replace what a field holds, give keys ctrl+a on the typing step; to delete something, use a keys step." };
        // Right after "select all" in this very field the click is left out: it would let go of the selection. In any other field it is clicked,
        // also in one with the same name (two rows "Amount"): it must be the field that was clicked before the selection, at its own place.
        const here = Boolean(selected && at && at.x === selected.x && at.y === selected.y && sameControl(await w.hands.at(at), (await focus()).control));
        w.draft.lastAt = at;
        if (at && !here) { const clicked = await press({ ...step, do: "click", keys: undefined, effect: "nothing" }, at, true); if (typeof clicked !== "string") return clicked; }
        // Only a short one in a field that surely has one line: a paragraph of an essay is written on.
        // A second answer takes the place of the first: "10" and then "6" stood there as "106" (Google's real model, 2026-12-30).
        const there = first || (at && w.answers?.()) ? (await focus()).control : undefined;
        if (first && !(there && WRITING.test(there.type) && !there.password)) return { why: "Select all before the text works only in a field for writing, and the keyboard is not in one. Click the field first, or leave the keys out." };
        let all = here; // the text goes into a selection: nothing old can be left, whatever the field makes of the new text ("15" reads "15.00")
        if (there && (first || (/^(?:Edit|ComboBox)$/.test(there.type) && there.lines === false && !there.password && there.value?.trim() && there.value.length <= 60))) { const why = await keys({ ...step, do: "keys" }, await asked({ ...step, do: "keys", text: undefined, keys: "ctrl+a" })); if (why) return { why }; all = true; }
        const wrote = await type({ ...step, x: undefined, y: undefined, control: undefined, keys: undefined }, text, all);
        if (typeof wrote !== "string" || !after.length) return wrote;
        // The field does not read as meant: Enter now would save or send it so (review, 2026-12-31).
        if (wrote.includes(HELD_BEFORE)) return `${wrote} So ${keyed(after)} was NOT pressed: put the field right first.`;
        const why = await keys({ ...step, do: "keys", x: undefined, y: undefined, control: undefined }, after);
        return why ? { why: `The text was written. Then: ${why}` } : `${wrote} Then ${keyed(after)}: done.`;
      }
      case "keys": {
        const chords = await asked(step);
        const why = await keys(step, chords);
        const only = chords.length > 0 && chords.every(selectsAll);
        if (!why && only && w.draft.lastAt) w.draft.allSelected = w.draft.lastAt;
        if (!only) w.draft.lastAt = undefined; // a tab, an arrow, Enter: the keyboard may be elsewhere now
        return why ? { why } : ` ${keyed(chords)}: done.`;
      }
    }
  }
}
