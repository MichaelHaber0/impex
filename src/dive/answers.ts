// A page of questions, from the top down (ADR-0475, owner 2026-12-30: "it did the questions it saw, then scrolled and answered none and
// scrolled to the end"). The model is not trusted to look at each part: the fields in view say what has no answer yet, and the way down is
// open only once they are answered, or once the model has been told so and still wants to go on.
import type { Listed } from "./hands.ts";
import type { Step } from "./actions.ts";

/** What the fields in view say. `open`: places in the list of those without an answer; undefined when the window names no fields at all. */
export interface View { fields: number; open: number[] }

const NOT_ANSWERS = /address|search|url|e-?mail|password|find in page|zoom/i;
const ROW = 12;

/** Buttons of one question stand close together: a gap much larger than the smallest one begins the next question. */
function groups(all: ReadonlyArray<{ i: number; f: Listed }>): number[][] {
  const rows: Array<Array<{ i: number; f: Listed }>> = [];
  for (const b of [...all].sort((x, y) => x.f.y - y.f.y || x.f.x - y.f.x)) {
    const row = rows.at(-1);
    if (row && b.f.y - row[0]!.f.y < ROW) row.push(b); else rows.push([b]);
  }
  if (!rows.length) return [];
  // A, B, C and D beside each other: each line is a question.
  if (rows.filter((r) => r.length > 1).length * 2 > rows.length) return rows.map((r) => r.map((b) => b.i));
  const gaps = rows.slice(1).map((r, k) => r[0]!.f.y - rows[k]![0]!.f.y), least = Math.min(...gaps);
  const out: number[][] = [rows[0]!.map((b) => b.i)];
  for (const [k, r] of rows.slice(1).entries()) {
    if (gaps[k]! > least * 1.7) out.push([]);
    out.at(-1)!.push(...r.map((b) => b.i));
  }
  return out;
}

export function inView(items: readonly Listed[]): View {
  const known = items.map((f, i) => ({ f, i })).filter(({ f }) => f.set !== undefined && f.on && !NOT_ANSWERS.test(f.name));
  const radios = known.filter(({ f }) => f.type === "RadioButton"), written = known.filter(({ f }) => f.type === "Edit" || f.type === "ComboBox");
  // One box alone is "remember me"; several together are answers.
  const boxes = groups(known.filter(({ f }) => f.type === "CheckBox")).filter((g) => g.length > 1);
  const open = [...groups(radios), ...boxes].filter((g) => g.every((i) => !items[i]!.set)).flat();
  open.push(...written.filter(({ f }) => !f.set).map(({ i }) => i));
  return { fields: radios.length + written.length + boxes.flat().length, open: open.sort((a, b) => a - b) };
}

const DOWN_KEYS = /(?:^|[\s,])(?:page_?down|pgdn|end|ctrl\+end|control\+end|cmd\+down|command\+down)(?=$|[\s,])/i;
const ONWARD = /\b(?:next|submit|finish|turn (?:it )?in|hand (?:it )?in|done)\b/i;
export const byKeys = (s: Step): boolean => s.do === "keys" && DOWN_KEYS.test(s.keys ?? "");
/** Whether questions are left behind with this step. */
export const leaves = (s: Step): boolean => (s.do === "scroll" && (s.amount ?? 3) > 0) || (s.do === "click" && ONWARD.test(s.target ?? ""));
/** Whether this step can be an answer. */
export const answers = (s: Step): boolean => s.do === "type" || (s.do === "click" && !ONWARD.test(s.target ?? "")) || s.do === "drag" || (s.do === "keys" && !byKeys(s));
/** So far at once that nothing of the page is jumped over. */
export const MOST_NOTCHES = 5;
