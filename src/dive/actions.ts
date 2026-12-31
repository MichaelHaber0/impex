// What the model of IMPEX Dive may do (ADR-0393): the steps it takes on the computer, what it draws on the screen, and the tool
// list both brains get (the live one and the private one). Places are 0 to 1000 across and down the watched screen: the live model
// points far better that way than in pixels, and nothing here depends on the size of the picture it was sent.
import { z } from "zod";
import type { ToolSpec } from "../models/types.ts";

/** A screen in real pixels; the second screen may start left of or above the first, so x and y can be negative. */
export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

const place = z.coerce.number().transform((n) => Math.min(1000, Math.max(0, n)));
const some = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? undefined);

/** Google's model fills what it does not use with 0. */
const control = some(z.coerce.number().int().min(0).max(999)).transform((n) => n || undefined);

/** Pixels the mouse goes from where it is. */
const far = z.coerce.number().transform((n) => Math.round(Math.min(5000, Math.max(-5000, n))));

export const STEP_KINDS = ["click", "double_click", "right_click", "move", "drag", "type", "keys", "scroll", "wait", "open", "hold", "turn", "draw"] as const;
/** What the model takes a press to do at once. */
export const EFFECTS = ["nothing", "pays", "sends", "deletes", "allows", "runs", "ends"] as const;
export type Effect = (typeof EFFECTS)[number];
export const Step = z.object({
  do: z.enum(STEP_KINDS),
  x: some(place), y: some(place), to_x: some(place), to_y: some(place),
  control,
  text: some(z.string().max(8000)),
  keys: some(z.string().max(600)),
  amount: some(z.coerce.number().transform((n) => Math.min(100, Math.max(-100, n)))),
  dx: some(far), dy: some(far),
  lines: some(z.string().max(40_000)),
  target: some(z.string().transform((s) => s.slice(0, 200))),
  // A word nobody knows says nothing: a press without it is asked for again (policy.ts, mustSay).
  effect: some(z.string().transform((s) => EFFECTS.find((e) => e === s.trim().toLowerCase()))),
}).strip();
export type Step = z.infer<typeof Step>;

export const MAX_STEPS = 50;
export const Act = z.object({ steps: z.array(Step).min(1).max(MAX_STEPS) }).strip();

const SELECTS_ALL = /^(?:ctrl|cmd|control|command)\+a$/i, EMPTIES = /^(?:backspace|delete|del)$/i;
/**
 * What a model means with keys on a step that types (real run, 2026-12-31: `type` with keys "enter" searched nothing, with "ctrl+a backspace" it
 * wrote behind the old text): select all and delete come before the text, every other key after it. And a step that types at a place right after
 * "select all" types into the selection: clicking the field again would let go of it.
 */
export function spread(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const s of steps) {
    const last = out.at(-1), selected = last?.do === "keys" && (last.keys ?? "").trim().split(/\s+/).some((k) => SELECTS_ALL.test(k));
    if (s.do !== "type") { out.push(s); continue; }
    const { keys, ...typing } = s, chords = (keys ?? "").trim().split(/\s+/).filter(Boolean);
    const first = chords.filter((k) => SELECTS_ALL.test(k) || EMPTIES.test(k)), after = chords.filter((k) => !first.includes(k));
    const placed = typing.control !== undefined || (typing.x !== undefined && typing.y !== undefined);
    const { x: _x, y: _y, control: _c, ...unplaced } = typing;
    if (first.length && placed) out.push({ ...typing, do: "click", text: undefined, effect: "nothing" } as Step);
    if (first.length) out.push({ do: "keys", keys: first.join(" "), effect: "nothing" } as Step);
    out.push((first.length && placed) || (selected && placed) ? (unplaced as Step) : (typing as Step));
    if (after.length) out.push({ do: "keys", keys: after.join(" "), ...(s.effect ? { effect: s.effect } : {}) } as Step);
  }
  return out.slice(0, MAX_STEPS);
}

export const COLORS = ["yellow", "red", "green", "blue", "orange", "pink", "white", "black"] as const;
export const Mark = z.object({
  kind: z.enum(["text", "arrow", "circle", "box", "line"]),
  x: some(place), y: some(place), to_x: some(place), to_y: some(place),
  control,
  size: some(z.coerce.number().transform((n) => Math.min(500, Math.max(5, n)))),
  target: some(z.string().trim().transform((s) => s.slice(0, 120))),
  text: some(z.string().transform((s) => s.slice(0, 400))),
  color: some(z.enum(COLORS).catch("yellow")),
}).strip();
export type Mark = z.infer<typeof Mark>;
export const Show = z.object({ marks: z.array(Mark).max(20).default([]), clear: some(z.boolean()), seconds: some(z.coerce.number().transform((n) => Math.min(120, Math.max(1, n)))) }).strip();

export const Controls = z.object({ find: some(z.string().max(100)) }).strip();
export const Look = z.object({ screen: some(z.coerce.number().int().min(1).max(9)) }).strip();
export const Style = z.object({ text_color: some(z.enum(COLORS)), mouse_speed: some(z.enum(["deliberate", "balanced", "fast"])), speak: some(z.boolean()) }).strip();

/** From 0..1000 on the watched screen to a real pixel in it. */
export function toPixel(at: Point, screen: Rect): Point {
  return { x: screen.x + Math.round((at.x / 1000) * (screen.w - 1)), y: screen.y + Math.round((at.y / 1000) * (screen.h - 1)) };
}
export function toShare(at: Point, screen: Rect): Point {
  const share = (v: number, from: number, size: number) => Math.min(1000, Math.max(0, Math.round(((v - from) / Math.max(1, size - 1)) * 1000)));
  return { x: share(at.x, screen.x, screen.w), y: share(at.y, screen.y, screen.h) };
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  control: "ctrl", ctl: "ctrl", cmd: "ctrl", command: "ctrl", option: "alt", windows: "win", super: "win", meta: "win", start: "win",
  return: "enter", escape: "esc", del: "delete", ins: "insert", pgup: "pageup", pgdn: "pagedown", "page_up": "pageup", "page_down": "pagedown",
  arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", spacebar: "space", bksp: "backspace", plus: "+", minus: "-",
};
const NAMED = new Set(["ctrl", "macctrl", "alt", "shift", "win", "enter", "esc", "tab", "space", "backspace", "delete", "insert", "home", "end", "pageup", "pagedown", "up", "down", "left", "right", "printscreen", "volumeup", "volumedown", "volumemute", "playpause", "nexttrack", "prevtrack", ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`)]);

/** "ctrl+shift+s" or "down down enter" as the keys to press together, one group after the other. Throws on a key nobody has. */
export function parseKeys(text: string): string[][] {
  const chords = text.trim().toLowerCase().split(/[\s,]+/).filter(Boolean).map((chord) => {
    const parts = chord === "+" ? ["+"] : chord.endsWith("++") ? [...chord.slice(0, -2).split("+"), "+"] : chord.split("+");
    return parts.filter(Boolean).map((k) => {
      const key = KEY_NAMES[k] ?? k;
      if (!NAMED.has(key) && [...key].length !== 1) throw new Error(`There is no key "${k}". Use names like enter, tab, esc, down, f5 or ctrl+shift+s; use "type" to write words.`);
      return key;
    });
  }).filter((c) => c.length > 0);
  if (!chords.length || chords.length > 100) throw new Error("Give between 1 and 100 keys, for example ctrl+s or \"down down enter\".");
  return chords;
}

type Schema = { type: string; description?: string; enum?: readonly string[]; properties?: Record<string, Schema>; required?: readonly string[]; items?: Schema };
const num = (description: string): Schema => ({ type: "number", description });
const str = (description: string, of?: readonly string[]): Schema => ({ type: "string", description, ...(of ? { enum: of } : {}) });
const X = "0 (left edge) to 1000 (right edge)", Y = "0 (top) to 1000 (bottom)";

const ACT: ToolSpec = {
  name: "act",
  description: "Use the mouse and keyboard on the user's computer. Give the next few steps you are sure of (1 to 5 is best), then look at the new picture before you go on. "
    + "The answer says which steps were done. A step that sends, posts or deletes for good is shown to the user first.",
  inputSchema: {
    type: "object", required: ["steps"], properties: {
      steps: {
        type: "array", description: "Done in this order; a step that fails ends the list.", items: {
          type: "object", required: ["do", "effect"], properties: {
            do: str("click, double_click, right_click, move and scroll need a place. drag goes from x,y to to_x,to_y. type writes text where the cursor is: click the field first. keys presses keys. hold keeps one key or a few together down for amount seconds (walking in a game). turn moves the mouse by dx and dy from where it is (looking around in a game). A click without a place presses where the mouse is. open starts an app by its name or opens an https address. draw makes a real drawing on an empty canvas around x,y (in Paint: pencil and black first): either a realistic pencil drawing of what text says, which takes one to three minutes, or your own lines. Interrupted, the same step again goes on where it stopped.", STEP_KINDS),
            x: num(X), y: num(Y), to_x: num("drag: where to, across. draw: x,y to to_x,to_y is the part to use, only when it is not the whole canvas"), to_y: num("drag, draw: the same, down"),
            control: num("instead of x and y: a number from the last list of controls"),
            text: str("type: the words. open: the app's name or the address. draw: what to draw, in detail and in English: who or what, pose, clothes, how much of it; never a real person by name"),
            lines: str("draw, for something simple: x,y x,y x,y; x,y x,y with a semicolon between lines, 0 to 1000 across and down the part to use"),
            keys: str("keys: for example enter, ctrl+s, or several in a row: down down enter"),
            amount: num("scroll: how far down in notches (up is negative). wait and hold: seconds"),
            dx: num("turn: how far right in pixels (left is negative)"), dy: num("turn: how far down in pixels (up is negative)"),
            target: str("What you aim at, in a few words as it stands on the screen: Send button, search field. Always give it for clicks."),
            effect: str("What this step itself does at once, as you see it in the picture; a click, enter, space, delete or a key with ctrl without it is not done. nothing: also for moving, writing and looking, and when it opens a page, a box or a question in which one still has to agree. pays: costs money. sends: a message, post, form or file goes out. deletes: for good. allows: installs, shares, gives access. runs: a command or a downloaded program. ends: a subscription, a meeting, Windows.", EFFECTS),
          },
        },
      },
    },
  },
};
const SHOW: ToolSpec = {
  name: "show",
  description: "Draw on the user's screen, over everything, without touching anything: to answer with a picture, point something out, or show where to click when they want to do it themselves. New marks replace the old ones.",
  inputSchema: {
    type: "object", properties: {
      marks: {
        type: "array", items: {
          type: "object", required: ["kind"], properties: {
            kind: str("arrow points from x,y to to_x,to_y. circle goes around x,y. box goes from x,y to to_x,to_y. text stands at x,y.", ["text", "arrow", "circle", "box", "line"]),
            x: num(X), y: num(Y), to_x: num(X), to_y: num(Y), control: num("instead of a place: a number from the last list of controls"),
            size: num("circle: how wide, on the same 0 to 1000 scale"), target: str("circle or box around words on the screen: exactly these words as they stand there, and x and y about where; IMPEX then finds their exact place itself"), text: str("a short label, or the note itself"), color: str("", COLORS),
          },
        },
      },
      clear: { type: "boolean", description: "Take the drawings away." },
      seconds: num("How long they stay (default 12)"),
    },
  },
};
const CONTROLS: ToolSpec = {
  name: "controls",
  description: "List the buttons, fields, links and menus of the window in front, numbered, with their places. Use it when you missed something, or cannot tell small things apart; then use the numbers in act.",
  inputSchema: { type: "object", properties: { find: str("only controls with these words in their name") } },
};
const LOOK: ToolSpec = {
  name: "look",
  description: "Get a fresh picture, or go to another screen (monitor) of the computer: from then on you see that one, and all places count on it.",
  inputSchema: { type: "object", properties: { screen: num("the number of the screen to watch from now on") } },
};
export const GOAL_STATES = ["set", "reached", "stuck", "dropped"] as const;
export const GoalCall = z.object({ state: z.enum(GOAL_STATES), why: some(z.string().transform((s) => s.slice(0, 400))) }).strip();
const GOAL: ToolSpec = {
  name: "goal",
  description: "For anything that takes more than a few steps, such as a game, a long form or a whole list. set: at the start; from then on IMPEX lets you go on by yourself until it is done. "
    + "reached: only when you see on the screen that all of it is done. stuck: only when no way is left. dropped: the user no longer wants it, or asked for something else instead.",
  inputSchema: { type: "object", required: ["state"], properties: { state: str("", GOAL_STATES), why: str("reached: what on the screen shows it. stuck: what is in the way") } },
};
export const Learn = z.object({ task: z.string().trim().min(3).transform((s) => s.slice(0, 160)), worked: some(z.string().trim().min(10).transform((s) => s.slice(0, 1500))) }).strip();
const LEARN: ToolSpec = {
  name: "learn",
  description: "How to do something well that needs skill or a program you do not know well: a good drawing, a photo edit, a game, a special menu. With task alone, before you begin: what worked last time, or a short how-to looked up on the web. "
    + "With task and worked, once the result is really good: keeps how you did it for the next time.",
  inputSchema: { type: "object", required: ["task"], properties: { task: str("the job in a few general words and the program, for example: draw a realistic person in Paint. Never names or anything private"), worked: str("the way that worked, as short steps with the settings that mattered, and what did not work. Only the way of working, nothing about the user or what is on the screen") } },
};
export const LookUp = z.object({ question: z.string().trim().min(3).transform((s) => s.slice(0, 300)) }).strip();
const LOOK_UP: ToolSpec = {
  name: "look_up",
  description: "Looks something up on the web and gives back a short answer from what it found; takes up to half a minute. For a fact you are not sure of, a word, a date, a rule, how a site, a program or a game works. "
    + "Write one whole question in general words. Never put a name, an address, a number or anything private from the screen into it.",
  inputSchema: { type: "object", required: ["question"], properties: { question: str("the question, whole, as you would type it into a search engine") } },
};
export const AboutUser = z.object({ question: z.string().trim().min(2).transform((s) => s.slice(0, 300)) }).strip();
const ABOUT_USER: ToolSpec = {
  name: "about_user",
  description: "What IMPEX's long-term memory holds about the user: who they are, their people, places, work or school, tastes, how they write, what they told IMPEX to keep. "
    + "Ask before you fill in, write or choose something that depends on them, instead of guessing or asking them again.",
  inputSchema: { type: "object", required: ["question"], properties: { question: str("what you need to know about them, in a few words") } },
};
export const Think = z.object({ questions: z.array(z.string().trim().min(3).transform((s) => s.slice(0, 1500))).min(1).max(12) }).strip();
const THINK: ToolSpec = {
  name: "think",
  description: "Thinks slowly and carefully about hard questions and checks the answers; takes up to a minute. It sees no picture: write each question in full, with every number, sign and all its choices, exactly as they stand on the screen, and say in words what a drawing shows. Give all questions in view at once.",
  inputSchema: { type: "object", required: ["questions"], properties: { questions: { type: "array", items: str("one whole question with all its choices") } } },
};
const REMEMBER: ToolSpec = {
  name: "remember",
  description: "Keep for the next time what the user just asked you to remember. Their own sentence is kept, word for word.",
  inputSchema: { type: "object", properties: {} },
};
const STYLE: ToolSpec = {
  name: "style",
  description: "Change how you look or move, when the user asks: the color of your words on the screen, how fast the mouse goes, whether you answer aloud.",
  inputSchema: { type: "object", properties: { text_color: str("", COLORS), mouse_speed: str("", ["deliberate", "balanced", "fast"]), speak: { type: "boolean", description: "say answers aloud" } } },
};

/** The tools for this session: without hands (not Windows, or computer control is off) it can look, draw and explain. */
export function toolsFor(o: { hands: boolean; pictures: boolean; screens?: number; thinks?: boolean; /** The web can be asked. */ finds?: boolean; /** IMPEX's memory about the user can be asked. */ knows?: boolean }): ToolSpec[] {
  return [...(o.hands ? [ACT, CONTROLS, GOAL, LEARN] : []), ...(o.thinks ? [THINK] : []), ...(o.finds ? [LOOK_UP] : []), ...(o.knows ? [ABOUT_USER] : []), SHOW, ...(o.pictures || (o.screens ?? 1) > 1 ? [LOOK] : []), REMEMBER, STYLE];
}

/** The same tool list in the form Google's Live API takes: types in capitals. */
export function forGoogle(tools: readonly ToolSpec[], behavior: "BLOCKING" | "NON_BLOCKING"): object[] {
  const up = (s: Schema): object => ({
    type: s.type.toUpperCase(),
    ...(s.description ? { description: s.description } : {}),
    ...(s.enum ? { format: "enum", enum: s.enum } : {}),
    ...(s.properties ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, up(v)])) } : {}),
    ...(s.required ? { required: s.required } : {}),
    ...(s.items ? { items: up(s.items) } : {}),
  });
  return tools.map((t) => ({ name: t.name, description: t.description, behavior, parameters: up(t.inputSchema as unknown as Schema) }));
}
