// A page of questions, from the top down (ADR-0475, owner 2026-12-30: "it did the questions it saw, then scrolled and answered none and
// scrolled to the end"). The model is not trusted to look at each part: the fields in view say what has no answer yet, and the way down is
// open only once they are answered, or once the model has been told so and still wants to go on.
import type { Listed } from "./hands.ts";
import type { Step } from "./actions.ts";

/** What the fields in view say, as places in the list. */
export interface View {
  fields: number;
  /** Fields of questions that certainly have no answer: the computer itself says which buttons belong together. */
  open: number[];
  /** Without an answer as far as the distances tell: an option of two lines cuts one question in two, so this is never told as a fact. */
  maybe: number[];
  /** Some buttons in view cannot be told apart into questions, answered or not. */
  unsure: boolean;
  /** The places that belong together: one certain question each. */
  questions: number[][];
}

/** Fields to write in that are no answers. The whole name has to be such a label: "What is the message of the poem?" is a question. */
const NOT_ANSWERS = /\(optional\)\W*$|^(?:address and search bar|search\b.{0,20}\bor (?:type|enter)\b.{0,20}|find in page|zoom|password|user ?name|(?:web |e-?mail |site )?address|url|(?:(?:type|write|enter|add|leave|send|post|your|an?|any|the|new|public|private|class|optional|additional|other|to|here|search|e-?mail|chat|for|teacher|everyone)\s+)*(?:search|e-?mail|comments?|feedback|chat|messages?|notes?)(?: (?:here|box|field|to (?:the |your )?(?:teacher|class|everyone)|this (?:page|site)))?)[\s.:*\u2026]*$/i;
const ROW = 12;
type Known = { i: number; f: Listed };

/** Buttons of one question stand close together: a gap much larger than the smallest one begins the next question. Only a guess. */
function groups(all: readonly Known[]): number[][] {
  const rows: Known[][] = [];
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
/** As the computer counts them: "2 of 4" follows "1 of 4", and a number that does not go up begins the next question. */
function counted(all: readonly Known[]): number[][] {
  const out: number[][] = [];
  let before: Listed | undefined;
  for (const { i, f } of all) {
    if (!before || f.pos! <= before.pos! || f.size !== before.size) out.push([]);
    out.at(-1)!.push(i);
    before = f;
  }
  return out;
}

export function inView(items: readonly Listed[]): View {
  const known = items.map((f, i) => ({ f, i })).filter(({ f }) => f.set !== undefined && f.on && !((f.type === "Edit" || f.type === "ComboBox") && NOT_ANSWERS.test(f.name.trim())));
  const radios = known.filter(({ f }) => f.type === "RadioButton"), told = (f: Listed) => Boolean(f.pos) && (f.size ?? 0) > 1; // "1 of 1": the page did not say what belongs together
  const sure: Known[] = [], loose = radios.filter(({ f }) => !told(f));
  // Answers without a group around them can be told as one set over the whole page: so many, or the same one twice, are no single question.
  for (const g of counted(radios.filter(({ f }) => told(f)))) {
    const names = g.map((i) => items[i]!.name.trim()).filter(Boolean);
    (items[g[0]!]!.size! > 5 || new Set(names).size < names.length ? loose : sure).push(...g.map((i) => ({ i, f: items[i]! })));
  }
  // A field nobody names can be the search box of the page.
  const written = known.filter(({ f }) => f.type === "Edit" || f.type === "ComboBox"), named = written.filter(({ f }) => f.name.trim());
  // One box alone is "remember me"; several together are answers.
  const boxes = groups(known.filter(({ f }) => f.type === "CheckBox")).filter((g) => g.length > 1), guessed = [...groups(loose), ...boxes, ...written.filter(({ f }) => !f.name.trim()).map(({ i }) => [i])];
  const questions = [...counted(sure), ...named.map(({ i }) => [i])].sort((a, b) => a[0]! - b[0]!);
  const unanswered = (all: readonly number[][]) => all.filter((g) => g.every((i) => !items[i]!.set)).flat().sort((a, b) => a - b);
  return { fields: radios.length + written.length + boxes.flat().length, open: unanswered(questions), maybe: unanswered(guessed), unsure: loose.length + boxes.length > 0, questions };
}

/** A name as it stands on the screen, with its signs: "-2" is not "2". */
const plain = (s: string): string => s.toLowerCase().replace(/[\u2212\u2013]/g, "-").replace(/\s+/g, " ").trim();
const bare = (s: string): string => plain(s).replace(/^\(?[a-h][.):]\s+/, "");
const sameName = (name: string, target: string): boolean => { const n = plain(name), t = plain(target); return n !== "" && (n === t || (bare(n) === bare(t) && (bare(n) === n || bare(t) === t))); };
/** The control that is called exactly what the model says it aims at (owner, 2026-12-30: "better mouse control ... click the answers"). Its place
 *  comes from the window and not from the eye of the model, which can be a line off. Places are 0 to 1000. Undefined: none, or two as close. */
export function aimedAt<T extends { name: string; on: boolean; x: number; y: number }>(items: readonly T[], target: string, at: { x: number; y: number }): T | undefined {
  // The lines of a page lie under each other: up and down counts more than sideways, where an answer's words can be long.
  const far = (c: T) => Math.abs(c.y - at.y) + Math.abs(c.x - at.x) * 0.3;
  const all = items.filter((c) => c.on && sameName(c.name, target) && Math.abs(c.y - at.y) <= 80 && Math.abs(c.x - at.x) <= 400).sort((a, b) => far(a) - far(b));
  return all[0] && (!all[1] || far(all[1]) - far(all[0]) >= 12) ? all[0] : undefined;
}

/** One question of the list: the names the computer itself gives its fields, and which of them are chosen or written in. */
export interface Asked { ids: string[]; set: string[]; /** A field to write in: it can be one that needs no answer. */ w?: true | undefined; /** A number made of its choices' names, to know it again after the page was drawn anew. */ look?: number | undefined }
/** All questions found so far (owner, 2026-12-30: "Maintain a persistent list of discovered questions"). It outlives scrolling: a field keeps
 *  its name while its page is open, so one seen twice counts once, and an answer above the edge of the picture is still known. */
export interface Sheet {
  /** What is in view now, with only the fields that are really open. */
  see(items: readonly Listed[]): View;
  /** Something was scrolled: what is new now may be another part of the same page. */
  scrolled(): void;
  readonly found: number;
  readonly answered: number;
  /** The numbers of those without an answer when they were last seen. */
  open(): number[];
  /** Whether those are only fields to write in. */
  readonly written: boolean;
  readonly list: Asked[];
  start(list?: readonly Asked[]): void;
}
const MOST = 2000;

export function createSheet(): Sheet {
  let all: Asked[] = [], of = new Map<string, number>();
  /** What the last look showed, as long as nothing was scrolled since. */
  let last: number[] = [];
  /** Those whose page was drawn anew: the names of their fields are gone, so they are known again by their choices. */
  let gone: number[] = [];
  const lookOf = (names: readonly string[]) => { let h = 7; for (const c of names.join("\n")) h = (h * 31 + c.codePointAt(0)!) | 0; return h; };
  return {
    see(items) {
      const view = inView(items), done = new Set<number>(), now: number[] = [];
      const here = view.questions.filter((q) => q.every((i) => items[i]!.id)).map((q) => ({ q, look: lookOf(q.map((i) => items[i]!.name)), set: q.some((i) => items[i]!.set) }));
      // The same choices at the same places, none under its old name, and no answer lost: many pages are drawn anew after each answer.
      const anew = here.length > 0 && here.length === last.length && here.every(({ q, look, set }, k) => { const old = all[last[k]!]!; return old.look === look && (set || !old.set.length) && !q.some((i) => of.has(items[i]!.id!)); });
      if (anew) { of.clear(); gone = all.map((_q, n) => n).filter((n) => !last.includes(n)); for (const n of last) all[n]!.ids = []; }
      for (const [k, { q, look }] of here.entries()) {
        let n = anew ? last[k] : q.map((i) => of.get(items[i]!.id!)).find((x) => x !== undefined);
        if (n === undefined && (n = gone.find((x) => all[x]!.look === look)) !== undefined) { gone = gone.filter((x) => x !== n); all[n]!.ids = []; }
        if (n === undefined) { if (all.length >= MOST) continue; n = all.push({ ids: [], set: [], look, ...(items[q[0]!]!.type === "RadioButton" ? {} : { w: true as const }) }) - 1; }
        const one = all[n]!, ids = q.map((i) => items[i]!.id!);
        for (const id of ids) if (!of.has(id)) { of.set(id, n); one.ids.push(id); }
        one.set = [...one.set.filter((x) => one.ids.includes(x) && !ids.includes(x)), ...q.filter((i) => items[i]!.set).map((i) => items[i]!.id!)];
        now.push(n);
        if (one.set.length) for (const i of q) done.add(i);
      }
      last = now;
      return { ...view, open: view.open.filter((i) => !done.has(i)) };
    },
    scrolled() { last = []; },
    get found() { return all.length; },
    get answered() { return all.filter((q) => q.set.length).length; },
    open: () => all.flatMap((q, i) => (q.set.length ? [] : [i + 1])),
    get written() { return all.every((q) => q.set.length || q.w); },
    get list() { return all; },
    start(list = []) { all = list.map((q) => ({ ...q, ids: [...q.ids], set: [...q.set] })); of = new Map(all.flatMap((q, n) => q.ids.map((id) => [id, n] as const))); last = []; gone = []; },
  };
}

const DOWN_KEYS = /(?:^|[\s,])(?:page_?down|pgdn|end|ctrl\+end|control\+end|cmd\+down|command\+down)(?=$|[\s,])/i;
const ONWARD = /\b(?:next|continue|proceed|submit|finish|check (?:(?:my|your|the) )?answers?|turn (?:it )?in|hand (?:it )?in|done)\b/i;
export const byKeys = (s: Step): boolean => s.do === "keys" && DOWN_KEYS.test(s.keys ?? "");
/** Whether questions are left behind with this step. */
export const leaves = (s: Step): boolean => (s.do === "scroll" && (s.amount ?? 3) > 0) || (s.do === "click" && ONWARD.test(s.target ?? ""));
/** Whether this step can be an answer. */
export const answers = (s: Step): boolean => s.do === "type" || (s.do === "click" && !ONWARD.test(s.target ?? "")) || s.do === "drag" || (s.do === "keys" && !byKeys(s));
/** So far at once that nothing of the page is jumped over. */
export const MOST_NOTCHES = 5;
