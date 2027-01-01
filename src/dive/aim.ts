// Where a click goes (ADR-0484, owner 2026-12-30: "It should not guess where a button is. It should FIND the button."). The model says what it
// means and about where it sees it; the place itself comes from the window's own list of controls, or from the words read off the screen.
// Only where neither knows the thing (a game, a drawing) the place in the picture counts, and that is said. Real pixels everywhere.
import type { Point, Rect } from "./actions.ts";
import type { Listed } from "./hands.ts";

/** A line of words read off the screen. */
export interface Line { text: string; x: number; y: number; w: number; h: number; /** Each word of it with its own place, where the reader tells them. */ words?: Line[] }
export interface Aim {
  at: Point;
  /** What found it: the window's list, the words on the screen, or nothing but the picture. */
  by: "window" | "words" | "picture";
  name: string;
  type?: string;
  /** The same control as before the first step of the act, wherever it is now. */
  carried?: true;
  /** Found in the list of the look before, not in one read for this step: the thing at the place has to carry this very name. */
  kept?: true;
  box?: { x: number; y: number; w: number; h: number };
}

/** A name as it stands on the screen, with its signs: "-2" is not "2". */
const plain = (s: string): string => s.toLowerCase().replace(/[\u2212\u2013]/g, "-").replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
const LETTERED = /^\(?[a-h][.):]\s+/;
/** "the Submit button", "answer B: Paris": what is around the name itself. */
const core = (s: string): string => plain(s).replace(/^the\s+(?=.)/, "").replace(/^(?:answer|option|choice)\s+(?=[a-h][.):]\s)/, "").replace(/(?<=.)\s+(?:button|link|field|text ?box|box|tab|icon|check ?box|radio button|option|choice|answer|menu item|menu)$/, "");
export function sameName(name: string, target: string): boolean {
  const n = plain(name);
  if (!n) return false;
  for (const t of new Set([plain(target), core(target)])) {
    const a = n.replace(LETTERED, ""), b = t.replace(LETTERED, "");
    if (n === t || (a === b && a !== "" && (a === n || b === t))) return true;
  }
  return false;
}

/** The lines of a page lie under each other: up and down counts more than sideways, where the words of an answer can be long. */
export const far = (c: Point, at: Point): number => Math.abs(c.y - at.y) + Math.abs(c.x - at.x) * 0.3;
const within = (c: Listed, p: Point): boolean => c.w !== undefined && c.h !== undefined && Math.abs(p.x - c.x) <= c.w / 2 && Math.abs(p.y - c.y) <= c.h / 2;
/** Inside of it: the middle, or for something large the place that was meant, a little away from the edge. */
export function safePoint(c: Listed, meant: Point): Point {
  if (c.w === undefined || c.h === undefined || (c.w <= 400 && c.h <= 120)) return { x: c.x, y: c.y };
  const put = (v: number, mid: number, size: number) => { const half = Math.max(0, size / 2 - Math.min(12, size / 4)); return Math.round(Math.min(mid + half, Math.max(mid - half, v))); };
  return { x: put(meant.x, c.x, c.w), y: put(meant.y, c.y, c.h) };
}
export const found = (c: Listed, meant: Point): Aim => ({ at: safePoint(c, meant), by: "window", name: c.name, type: c.type, ...(c.w && c.h ? { box: { x: c.x - c.w / 2, y: c.y - c.h / 2, w: c.w, h: c.h } } : {}) });

/** Of several with one name the nearest, unless two are about as near: then nobody knows which is meant. `reach`: how far off the picture may be. */
function nearest<T extends Point>(all: readonly T[], at: Point, reach: number): T | undefined {
  const near = all.filter((c) => Math.abs(c.y - at.y) <= reach && Math.abs(c.x - at.x) <= reach * 2.5).sort((a, b) => far(a, at) - far(b, at));
  return near[0] && (!near[1] || far(near[1], at) - far(near[0], at) >= 12) ? near[0] : undefined;
}
const REACH = 90;
const PRESSED = /^(?:Button|SplitButton|Hyperlink|MenuItem|ListItem|TabItem|Edit|ComboBox|RadioButton|CheckBox)$/;
/** The control under this place that can be pressed. */
export const overThere = (items: readonly Listed[], at: Point): Listed | undefined => items.filter((c) => c.on && c.name.trim() && PRESSED.test(c.type) && within(c, at)).sort((a, b) => a.w! * a.h! - b.w! * b.h!)[0];
/** How far a place is from the border of a control. */
const beyond = (c: Listed, p: Point): number => Math.max(Math.abs(p.x - c.x) - (c.w ?? 0) / 2, Math.abs(p.y - c.y) - (c.h ?? 0) / 2, 0);
/** "Delete" can be short for the "Delete draft" it lies on. */
export const shortFor = (target: string, there: Listed): boolean => !sameName(there.name, target) && core(target).length > 1 && ` ${plain(there.name)} `.includes(` ${core(target)} `);
const isAnswer = (c: Listed): boolean => c.type === "RadioButton" || c.type === "CheckBox";
/** The control that is meant. "True" stands under every question: then only the one the place lies on, or the nearest of all answers there. */
export function inWindow(items: readonly Listed[], target: string, at: Point): Listed | undefined {
  let all = items.filter((c) => c.on && c.type !== "Text" && c.type !== "Document" && sameName(c.name, target));
  const exact = all.filter((c) => c.name.trim() === target.trim()); // mA is not MA
  if (exact.length) all = exact;
  const under = all.filter((c) => within(c, at)).sort((a, b) => a.w! * a.h! - b.w! * b.h!)[0];
  if (under) return under;
  const alone = all.length === 1 && isAnswer(all[0]!); // one answer alone in the whole window may be further off
  const hit = nearest(all, at, alone ? REACH * 3 : REACH);
  // Another control that can be pressed lies there: only for one right beside it. Else what lies there has to say what it is.
  if (hit && !isAnswer(hit) && overThere(items, at) && beyond(hit, at) > 40) return undefined;
  if (!hit || !isAnswer(hit) || (all.length === 1 && !twice(hit.name))) return hit;
  return items.some((c) => c !== hit && isAnswer(c) && far(c, at) < far(hit, at)) ? undefined : hit;
}
/** Words that are answers to many questions, so that another "True" can lie outside of the view. */
const twice = (name: string): boolean => /^(?:true|false|yes|no|[a-h]|all of (?:the above|these)|none of (?:the above|these)|both|neither|agree|disagree)\.?$/.test(plain(name).replace(LETTERED, ""));
export function inWords(lines: readonly Line[], target: string, at: Point): Aim | undefined {
  const hit = nearest(lines.filter((l) => sameName(l.text, target)).map((l) => ({ ...l, left: l.x, top: l.y, x: Math.round(l.x + l.w / 2), y: Math.round(l.y + l.h / 2) })), at, REACH);
  return hit && { at: { x: hit.x, y: hit.y }, by: "words", name: hit.text, box: { x: hit.left, y: hit.top, w: hit.w, h: hit.h } };
}
/**
 * A word or a few words inside what was read off the screen, with their own box: for a circle around one word (owner, 2026-12-30: "i asked it to
 * circle a word and it circled the word next to it"; the place came from the model's eye alone). Where the reader gives no single words, the
 * place inside the line is taken from the count of letters. Of several the nearest to where the model pointed.
 */
export function inLine(lines: readonly Line[], target: string, at: Point): Aim | undefined {
  const bare = (s: string) => plain(s).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), want = target.split(/\s+/).map(bare).filter(Boolean);
  if (!want.length) return undefined;
  const hits: Array<Point & { box: { x: number; y: number; w: number; h: number }; text: string }> = [];
  for (const l of lines) {
    let words = l.words?.filter((w) => w.text.trim());
    if (!words?.length) {
      // Letters are about equally wide: good enough to tell a word from its neighbour.
      let from = 0;
      words = l.text.split(/(\s+)/).flatMap((piece) => { const at_ = from; from += piece.length; return piece.trim() ? [{ text: piece, x: l.x + (l.w * at_) / Math.max(1, l.text.length), y: l.y, w: (l.w * piece.length) / Math.max(1, l.text.length), h: l.h }] : []; });
    }
    for (let i = 0; i + want.length <= words.length; i++) {
      if (!want.every((x, k) => bare(words![i + k]!.text) === x)) continue;
      const run = words.slice(i, i + want.length), x = Math.min(...run.map((w) => w.x)), y = Math.min(...run.map((w) => w.y)), right = Math.max(...run.map((w) => w.x + w.w)), bottom = Math.max(...run.map((w) => w.y + w.h));
      hits.push({ x: Math.round((x + right) / 2), y: Math.round((y + bottom) / 2), box: { x: Math.round(x), y: Math.round(y), w: Math.round(right - x), h: Math.round(bottom - y) }, text: run.map((w) => w.text).join(" ") });
    }
  }
  const hit = hits.sort((a, b) => far(a, at) - far(b, at))[0];
  return hit && { at: { x: hit.x, y: hit.y }, by: "words", name: hit.text, box: hit.box };
}
/** The answer that lies there under another name than the one that is meant. */
export const answerAt = (items: readonly Listed[], at: Point): Listed | undefined => items.find((c) => isAnswer(c) && within(c, at));
/** So near that an answer is meant and not something else on the page. */
export const byAnswers = (items: readonly Listed[], at: Point): boolean => items.some((c) => isAnswer(c) && c.on && Math.abs(c.y - at.y) <= 60 && Math.abs(c.x - at.x) <= 150);

/** Where a control of an older list is now: pages move, and boxes open over them. "gone": it is not there any more. */
export function whereNow(items: readonly Listed[], old: Listed): Listed | "gone" {
  if (old.id !== undefined) { const it = items.find((c) => c.id === old.id); if (it) return isAnswer(it) && it.name !== old.name ? "gone" : it; }
  const same = items.filter((c) => c.type === old.type && c.name === old.name).sort((a, b) => far(a, old) - far(b, old));
  // Several with one name ("True", "True"): after a move nobody knows which of them it was.
  if (!same[0] || (same[1] && far(same[0], old) > 6 && old.id !== undefined)) return "gone";
  return same[0];
}

/**
 * The same for a control without an id that has namesakes ("Remove" in every row), from the list it was seen in to the list of now (E-2680):
 * where a row went away the others moved up into its place, and the nearest one is another row. They are the same ones only when there are
 * as many as before and all of them moved alike; then it is the one at the same place in their order. "unsure": nobody can tell.
 */
export function sameOfMany(first: readonly Listed[], items: readonly Listed[], old: Listed): Listed | "unsure" | undefined {
  if (old.id !== undefined) return undefined;
  const of = (l: readonly Listed[]) => l.filter((c) => c.type === old.type && c.name === old.name).sort((a, b) => a.y - b.y || a.x - b.x), a = of(first), b = of(items);
  if (a.length < 2 && b.length < 2) return undefined;
  const n = a.indexOf(old);
  if (n < 0 || a.length !== b.length) return "unsure";
  const dx = b[0]!.x - a[0]!.x, dy = b[0]!.y - a[0]!.y;
  return a.every((c, i) => Math.abs(b[i]!.x - c.x - dx) <= 2 && Math.abs(b[i]!.y - c.y - dy) <= 2) ? b[n]! : "unsure";
}

/** The words that stand over each group of answers: from the end of the group before down to its first answer. */
export function questionsOf(items: readonly Listed[], groups: readonly (readonly number[])[], text: readonly Listed[]): string[] {
  const words = text.filter((c) => c.type === "Text" && c.name.trim());
  const spans = groups.map((g) => ({ top: Math.min(...g.map((i) => items[i]!.y)), end: Math.max(...g.map((i) => items[i]!.y)), left: Math.min(...g.map((i) => items[i]!.x)), names: new Set(g.map((i) => plain(items[i]!.name))) }));
  return spans.map((s) => {
    const above = Math.max(-Infinity, ...spans.filter((o) => o !== s && o.end < s.top && Math.abs(o.left - s.left) < 300).map((o) => o.end));
    const last = spans.find((o) => o.end === above);
    const over = words.filter((w) => w.y < s.top - 4 && w.y > above + 8 && s.top - w.y < 420 && !s.names.has(plain(w.name)) && !last?.names.has(plain(w.name)) && Math.abs(w.x - s.left) < 1100);
    // Upward from the answers, line by line, for as long as the lines stand together: a heading, an introduction or a list of links further up
    // or beside it is not the question (tests.com, E-2689: question 1 was told as the page's introduction and its related links).
    const near: Listed[] = [];
    let at = s.top;
    for (const w of over.filter((w) => w.x - (w.w ?? 0) / 2 < s.left + 700).sort((a, b) => b.y - a.y || b.x - a.x)) {
      if (near.length && at - w.y > Math.max(56, 2.5 * (w.h ?? 0))) break;
      near.push(w);
      at = Math.min(at, w.y);
    }
    return near.reverse().slice(-12).map((w) => w.name.trim()).join(" ").replace(/\s+/g, " ").slice(-300);
  });
}

/** How far to scroll until a question is whole, when some of its choices or its words are cut off by the edge (its real model, 2026-12-30: it
 *  took "1/4" while the right choice was still below). Undefined: it is whole, or nothing says otherwise. */
export function cutOff(items: readonly Listed[], group: readonly number[], asked: string, others: boolean, screen: Rect, atEnd: boolean): number | undefined {
  const g = group.map((i) => items[i]!), ys = g.map((c) => c.y), top = Math.min(...ys), end = Math.max(...ys), notches = (px: number) => Math.min(5, Math.max(1, Math.round(px / 100)));
  if (g[0]!.type === "RadioButton" && g.every((c) => c.pos && c.size)) {
    const first = Math.min(...g.map((c) => c.pos!)), last = Math.max(...g.map((c) => c.pos!)), size = g[0]!.size!, gap = g.length > 1 ? (end - top) / (g.length - 1) : 40;
    // Larger than the view it is never whole: down to its end, once, and what was seen is remembered (session.ts).
    if (size * gap + 150 > screen.h * 0.85) return last < size && !atEnd ? 4 : undefined;
    // Only the edge cuts a question: choices that are missing while the ones in view stand far from it are simply not shown (a page that holds
    // each choice twice, one copy out of sight: "4 of 8" for a whole question, tests.com, E-2689; it was sent up and down and answered nothing).
    const edge = Math.max(1.5 * gap, 60);
    if (first > 1 && top < screen.y + screen.h * 0.4 && top - edge < screen.y + 230) return -notches((first - 1) * gap + 150);
    if (last < size && !atEnd && end > screen.y + screen.h * 0.6 && end + edge > screen.y + screen.h - 150) return notches(top - screen.y - screen.h * 0.25);
  }
  return !asked && others && top < screen.y + screen.h * 0.3 ? -2 : undefined;
}
