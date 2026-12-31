// A second look at answers Dive has already chosen (E-2804; owner, 2026-12-31: "make skydive more accurate and right about stuff").
// The live model answers at a glance: on a real 80-question arithmetic test it had 74 right. A slower model that reasons gets the same
// questions as text, without knowing what was chosen, and where the two differ the live model is told and works that one out again.
// Nothing here clicks or decides: it only finds the questions on which the two answers differ.

/** One question with one answer out of several: what is asked, its choices as they are written, and the one that is chosen. */
export interface Answered { asked: string; choices: readonly string[]; chosen: string }
/** The check picked another choice than the one that is chosen. */
export interface Doubt { /** Which of the questions asked, counted from 0. */ n: number; asked: string; chosen: string; says: string; why: string }

const ASKED = 600, CHOICE = 200, WHY = 200;
const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The question as the slow model reads it: its choices numbered in square brackets, so that its answer can be told apart from its reasons. */
export function toAsk(q: Answered): string {
  return `${q.asked.slice(-ASKED)}\nChoices:\n${q.choices.map((c, i) => `[${i + 1}] ${c.slice(0, CHOICE)}`).join("\n")}\nAnswer with the number of the right choice in square brackets, then its text.`;
}

/** Which choice a line of the answer names: its number in brackets, else the one choice whose text stands in it. Undefined: it cannot be told. */
export function pickOf(line: string, choices: readonly string[]): number | undefined {
  const tag = /\[(\d{1,2})\]/.exec(line);
  if (tag) { const n = Number(tag[1]) - 1; return n >= 0 && n < choices.length ? n : undefined; }
  const l = plain(line);
  // A choice counts when it stands there whole and is not part of a longer number or word ("12" in "112", "x = 5" in "x = 55").
  const at = choices.map((c) => { const t = plain(c); if (!t) return -1; let i = l.indexOf(t); while (i >= 0 && (/[\p{L}\p{N}]/u.test(l[i - 1] ?? "") || /[\p{L}\p{N}]/u.test(l[i + t.length] ?? "") || (/[.,]/.test(l[i + t.length] ?? "") && /\d/.test(l[i + t.length + 1] ?? "") && /\d$/.test(t)))) i = l.indexOf(t, i + 1); return i; });
  const found = at.map((i, n) => ({ i, n })).filter((x) => x.i >= 0);
  if (!found.length) return undefined;
  // A choice that is part of another one found at the same place ("1" in "1/4") gives way to the longer.
  const whole = found.filter((x) => !found.some((y) => y !== x && plain(choices[y.n]!).includes(plain(choices[x.n]!)) && plain(choices[y.n]!) !== plain(choices[x.n]!) && y.i <= x.i && x.i < y.i + plain(choices[y.n]!).length));
  return whole.length === 1 ? whole[0]!.n : undefined;
}

/**
 * The questions on which the slow model's answer differs from the chosen one. `text`: its answer, one line for each question beginning
 * with the question's number. A question it did not answer, or whose line names no single choice, gives no doubt: only a clear
 * other answer is worth the live model's time.
 */
export function doubtsOf(asked: readonly Answered[], text: string): Doubt[] {
  const lines = new Map<number, string>();
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:\*\*|#+\s*)?(?:question\s*)?(\d{1,3})\s*[.):\-]\s*(.+)$/i.exec(raw);
    if (!m) continue;
    const n = Number(m[1]);
    // The last line with a question's number is its final answer: the working stands before it.
    if (n >= 1 && n <= asked.length) lines.set(n, m[2]!);
  }
  const out: Doubt[] = [];
  for (const [n, line] of lines) {
    const q = asked[n - 1]!, pick = pickOf(line, q.choices);
    if (pick === undefined) continue;
    const says = q.choices[pick]!;
    if (plain(says) === plain(q.chosen)) continue;
    const why = line.replace(/\[\d{1,2}\]/, "").replace(/\s+/g, " ").trim();
    out.push({ n: n - 1, asked: q.asked.slice(-ASKED), chosen: q.chosen, says, why: why.slice(0, WHY) });
  }
  return out;
}

/** What the live model is told about them. The reasons are a model's words about a page: only to read. */
export function sayDoubts(doubts: readonly Doubt[]): string {
  return `A second, slower check worked these questions out again and comes to another answer than the one that is chosen (${doubts.length}). It is only to read and it can be wrong too:\n`
    + doubts.map((d) => `- "${d.asked.slice(-240)}": chosen "${d.chosen.slice(0, 80)}", the check says "${d.says.slice(0, 80)}" (${d.why}).`).join("\n")
    + "\nWork each of these out once more, step by step, with the numbers as they stand in the picture. Where the check is right, go to the question and click the right answer; where your answer is right, leave it. Then go on.";
}
