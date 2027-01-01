// A second look at answers Dive has already chosen (E-2804; owner, 2026-12-31: "make skydive more accurate and right about stuff").
// The live model answers at a glance: on a real 80-question arithmetic test it had 74 right. A slower model that reasons gets the same
// questions as text, without knowing what was chosen, and where the two differ the live model is told and works that one out again.
// Nothing here clicks or decides: it only finds the questions on which the two answers differ.

/**
 * One question with its answer: what is asked, its choices as they are written, and the one that is chosen.
 * `many`: boxes to tick, several can be right, and `chosen` holds the ticked ones, each on a line of its own, in the order of the choices.
 * `written`: a field to write in, without choices; `chosen` is what was written (E-3001).
 */
export interface Answered { asked: string; choices: readonly string[]; chosen: string; many?: boolean; written?: boolean }
/** A question before it has an answer: the slow model can work it out ahead (E-3003). */
export type Asked = Omit<Answered, "chosen">;
/** The check picked another choice than the one that is chosen. */
export interface Doubt { /** Which of the questions asked, counted from 0. */ n: number; asked: string; chosen: string; says: string; why: string; many?: boolean; written?: boolean }

const ASKED = 600, CHOICE = 200, WHY = 200;
const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** A form asks for a name, a survey for an opinion: the slow model is not to make one up. Its "[?]" names no answer. */
const OWN = " If only the person who is asked can know the answer (their name, their data, their opinion), answer [?].";
/** The question as the slow model reads it: its choices numbered in square brackets, so that its answer can be told apart from its reasons. */
export function toAsk(q: Asked): string {
  if (q.written) return `${q.asked.slice(-ASKED)}\nThere are no choices. Give the answer alone in square brackets, as short as it can be: a number without unit and without thousands separator, or the word.${OWN}`;
  if (q.many) return `${q.asked.slice(-ASKED)}\nChoices:\n${q.choices.map((c, i) => `[${i + 1}] ${c.slice(0, CHOICE)}`).join("\n")}\nSeveral can be right. Answer with the numbers of all right choices, each in square brackets.${OWN}`;
  return `${q.asked.slice(-ASKED)}\nChoices:\n${q.choices.map((c, i) => `[${i + 1}] ${c.slice(0, CHOICE)}`).join("\n")}\nAnswer with the number of the right choice in square brackets, then its text and, for a calculation, the check that proves it.${OWN}`;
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

/** The choices a line ticks: every number in square brackets, as their texts in the order of the choices. Undefined: none, or one that is no choice. */
export function ticksOf(line: string, choices: readonly string[]): string | undefined {
  const all = [...line.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1]) - 1);
  if (!all.length || all.some((n) => n < 0 || n >= choices.length)) return undefined;
  return choices.filter((_c, i) => all.includes(i)).join("\n");
}
const sameTicks = (a: string, b: string): boolean => a.split("\n").map(plain).sort().join("\n") === b.split("\n").map(plain).sort().join("\n");
/** One number and nothing else that counts: "20,616", "$783.00", "9000 seconds", "6%". */
function numberOf(text: string): number | undefined {
  const t = text.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[−–]/g, "-").trim(), m = /^[^\d-]{0,3}(-?\d+(?:\.\d+)?)(?:\s?[^\d\s]{0,12})?$/.exec(t);
  return m ? Number(m[1]) : undefined;
}
/**
 * Whether two written answers say the same: as numbers when both are one, else as words without case, signs and articles. Undefined: it
 * cannot be told (a number against a word, "six" and "6"; a longer text), and that is no doubt.
 */
export function sameWritten(a: string, b: string): boolean | undefined {
  const x = numberOf(a), y = numberOf(b);
  if (x !== undefined && y !== undefined) return Math.abs(x - y) < 1e-9;
  if (x !== undefined || y !== undefined) return undefined;
  const words = (t: string) => plain(t).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\b(?:the|a|an)\b/g, " ").replace(/\s+/g, " ").trim(), p = words(a), q = words(b);
  if (!p || !q || p.split(" ").length > 4 || q.split(" ").length > 4) return undefined;
  return p === q || ` ${p} `.includes(` ${q} `) || ` ${q} `.includes(` ${p} `);
}

/** The line of the answer that belongs to each question, by the question's number (from 1). */
function linesOf(count: number, text: string): Map<number, string> {
  const lines = new Map<number, string>();
  // One question alone needs no number before its answer.
  let now = count === 1 ? 1 : 0;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:\*\*|#+\s*)?(?:question\s*)?(\d{1,3})\s*[.):\-]\s*(.+)$/i.exec(raw);
    // The answer in its brackets can stand on a line of its own under the working of its question (a real run, 2026-12-31:
    // "2. The distance one way is ... = 15 miles." and then "[3] c. 15", which went unread).
    if (!m) { if (now && /\[[^\[\]]{1,80}\]/.test(raw)) lines.set(now, raw.trim()); continue; }
    const n = Number(m[1]);
    // The last line with a question's number is its final answer: the working stands before it.
    if (n >= 1 && n <= count) { now = n; lines.set(n, m[2]!); } else now = 0;
  }
  return lines;
}

/** The slow model's answer to one question, in the form an answer has here (a choice's text; ticks, a line each; what to write). */
export interface Said { says: string; why: string }
/**
 * What the slow model answers to each question, in their order. `text`: its answer, one line for each question beginning with the
 * question's number. Undefined where it gave none or where its line names no single answer: only a clear answer counts.
 */
export function saidOf(asked: readonly Asked[], text: string): Array<Said | undefined> {
  const lines = linesOf(asked.length, text);
  return asked.map((q, i) => {
    const line = lines.get(i + 1);
    if (line === undefined) return undefined;
    if (q.written || q.many) {
      const says = q.written ? /\[([^\[\]]{1,80})\]/.exec(line)?.[1]?.trim() : ticksOf(line, q.choices);
      return says && !/^(?:\?+|unknown|n\/a|none)$/i.test(says) ? { says, why: line.replace(/\[[^\[\]]{1,80}\]/g, "").replace(/\s+/g, " ").trim().slice(0, WHY) } : undefined;
    }
    const pick = pickOf(line, q.choices);
    return pick === undefined ? undefined : { says: q.choices[pick]!, why: line.replace(/\[\d{1,2}\]/, "").replace(/\s+/g, " ").trim().slice(0, WHY) };
  });
}
/** Whether an answer is the one the slow model gave. Undefined: it cannot be told (a number against a word), and that is no doubt. */
export function sameAnswer(q: Pick<Asked, "many" | "written">, mine: string, says: string): boolean | undefined {
  return q.written ? sameWritten(mine, says) : q.many ? sameTicks(mine, says) : plain(says) === plain(mine);
}

/**
 * The questions on which the slow model's answer differs from the chosen one. A question it did not answer, or whose line names no
 * single choice, gives no doubt: only a clear other answer is worth the live model's time.
 */
export function doubtsOf(asked: readonly Answered[], text: string): Doubt[] {
  const out: Doubt[] = [];
  for (const [n, said] of saidOf(asked, text).entries()) {
    const q = asked[n]!;
    if (!said || sameAnswer(q, q.chosen, said.says) !== false) continue;
    out.push({ n, asked: q.asked.slice(-ASKED), chosen: q.chosen, says: said.says, why: said.why, ...(q.many ? { many: true } : q.written ? { written: true } : {}) });
  }
  return out;
}

const named = (lines: string): string => lines.split("\n").map((c) => `"${c.slice(0, 80)}"`).join(", ");
/** What the live model is told about them. The reasons are a model's words about a page: only to read. */
export function sayDoubts(doubts: readonly Doubt[]): string {
  return `A second, slower check worked these questions out again and comes to another answer than the one that is chosen (${doubts.length}). It is only to read and it can be wrong too:\n`
    + doubts.map((d) => `- "${d.asked.slice(-240)}": ${d.many ? "ticked" : d.written ? "written" : "chosen"} ${named(d.chosen)}, the check says ${named(d.says)} (${d.why}).`).join("\n")
    + `\nWork each of these out once more, step by step, with the numbers as they stand in the picture. Where the check is right, go to the question and ${doubts.some((d) => d.many || d.written) ? "put it right (click the right answer; tick what is missing and take away a wrong tick; write a written answer anew in place of the old one)" : "click the right answer"}; where your answer is right, leave it. Then go on.`;
}
