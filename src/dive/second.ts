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
const OWN_ = " If only the person who is asked can know the answer (their name, their data, their opinion), answer [?].";
// A page numbers its own questions ("Question 3."), and a slow model answered by those numbers, not by the place in the request (a real
// run, 2026-12-31: "3 87" for the second of three). A name no page uses tells the answers apart.
const tagged = (n: number): string => ` Begin the line with your answer to this one with ITEM${n + 1}:`;
/** The question as the slow model reads it: its choices numbered in square brackets, so that its answer can be told apart from its reasons. */
export function toAsk(q: Asked, n = 0): string {
  const OWN = `${OWN_}${tagged(n)}`;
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

/** The number a page gave a question itself: "Question 3. ...", "12. 87 + 39 =". */
const ownNumber = (asked: string): number | undefined => { const m = /^\s*(?:question\s*)?(\d{1,3})\s*[.):]/i.exec(asked); return m ? Number(m[1]) : undefined; };
/** What the slow model wrote for one question: the rest of the line that names it, and the lines under it up to the next question. */
interface Part { own: string; under: string[] }
const BRACKET = /\[[^\[\]]{1,80}\]/;
const part = (body: string): Part => { const [own = "", ...under] = body.split(/\r?\n/); return { own: own.trim(), under: under.map((l) => l.trim()).filter(Boolean) }; };
/** What was written for each question, by the question's place in the request (from 1). */
function partsOf(asked: readonly Asked[], text: string): Map<number, Part> {
  const count = asked.length, parts = new Map<number, Part>();
  // The name can stand behind the working on the same line ("1. 6+6=12. ITEM1: [3]"). A dash after it belongs to it only with a blank
  // behind: "ITEM1: -5" answers minus five.
  const tags = [...text.matchAll(/\bITEM[ \t]*#?(\d{1,3})\b[ \t]*[:.)*]{0,4}[ \t]*(?:[-–—][ \t]+)?/gi)];
  if (tags.length) {
    for (const [k, m] of tags.entries()) {
      const n = Number(m[1]), here = part(text.slice(m.index + m[0].length, tags[k + 1]?.index ?? text.length));
      // A question's name can stand twice, over its working and over its answer: the last one that holds an answer counts.
      if (n >= 1 && n <= count && (!parts.has(n) || BRACKET.test(`${here.own}\n${here.under.join("\n")}`) || !BRACKET.test(`${parts.get(n)!.own}\n${parts.get(n)!.under.join("\n")}`))) parts.set(n, here);
    }
    // A question without its name can still have its numbered line before the first name ("1. [3] 12", then "ITEM2: [42]").
    for (const raw of text.slice(0, tags[0]!.index).split(/\r?\n/)) {
      const m = /^\s*(?:\*\*|#+\s*)?(?:question\s*)?(\d{1,3})\s*[.):\-]\s*(.*\[[^\[\]]{1,80}\].*)$/i.exec(raw), n = Number(m?.[1]);
      if (m && n >= 1 && n <= count && !tags.some((t) => Number(t[1]) === n)) parts.set(n, part(m[2]!));
    }
    return parts;
  }
  // Without the names: by number. One question alone needs none before its answer.
  const byNumber = new Map<number, Part>();
  let now = count === 1 ? 1 : 0;
  if (now) byNumber.set(1, { own: "", under: [] });
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:\*\*|#+\s*)?(?:question\s*)?(\d{1,3})(?:\s*[.):\-]\s*|\s+(?=\[))(.+)$/i.exec(raw);
    if (!m) { if (now && raw.trim()) byNumber.get(now)!.under.push(raw.trim()); continue; }
    now = Number(m[1]);
    byNumber.set(now, { own: m[2]!.trim(), under: [] });
  }
  for (const [n, p] of byNumber) if (!p.own && !p.under.some((l) => BRACKET.test(l))) byNumber.delete(n);
  // Whose numbers are these: the places in the request, or the page's own? Where that cannot be told, nothing is read.
  const own = asked.map((q) => ownNumber(q.asked)), used = [...byNumber.keys()];
  const places = used.every((n) => n >= 1 && n <= count), pages = count > 1 && own.every((n) => n !== undefined) && new Set(own).size === count && used.every((n) => own.includes(n));
  if (pages && (!places || used.some((n) => own[n - 1] !== n))) {
    if (places) return parts; // both fit, and they say different things
    for (const [n, p] of byNumber) parts.set(own.indexOf(n) + 1, p);
    return parts;
  }
  for (const [n, p] of byNumber) if (n >= 1 && n <= count) parts.set(n, p);
  return parts;
}

const MARKS = /^[\s>*_•·\-–—]{0,6}(?=\[)/;
/** What stands behind a bracket, without its choice's own text. */
function afterOwn(rest: string, choice: string): string {
  const text = choice.trim(), own = text ? new RegExp(`^[\\s:=\\-–—"“'*]*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}["”'*]*(?![\\p{L}\\p{N}])`, "iu").exec(rest) : null;
  return own ? rest.slice(own[0].length) : rest;
}
/** "no" behind the choice a line begins with, and more choices behind it ("[1] 10 no, [2] 11 no, [3] 12 yes"): a list of verdicts, not an answer. */
function listed(line: string, choices: readonly string[]): boolean {
  const l = line.replace(MARKS, ""), m = /^\[\s*(\d{1,2})\s*\]/.exec(l);
  if (!m || new Set(numbersIn(l)).size < 2) return false;
  return /^[\s:=\-–—]*(?:no|wrong|incorrect|false|✗|×)\s*(?:[,;.)]|$)/i.test(afterOwn(l.slice(m[0].length), choices[Number(m[1]) - 1] ?? "").split("[")[0]!);
}
/** Every choice number in square brackets, also several in one pair ("[2, 4]"). */
const numbersIn = (s: string): number[] => [...s.matchAll(/\[\s*(\d{1,2}(?:\s*[,;&]\s*\d{1,2})*)\s*\]/g)].flatMap((m) => m[1]!.split(/[,;&]/).map(Number));
/**
 * The choice numbers a line begins with: brackets one after the other, each with nothing but its own choice's text behind it. `rest`:
 * what follows them. Reasons name the wrong choices in brackets too ("[2] [4] because [1] = 7 x 13"): those are not the answer.
 */
function leading(line: string, choices: readonly string[]): { nums: number[]; rest: string } {
  let rest = line.replace(MARKS, "");
  const nums: number[] = [];
  for (;;) {
    const m = /^\[\s*(\d{1,2}(?:\s*[,;&]\s*\d{1,2})*)\s*\]/.exec(rest);
    if (!m) break;
    const got = m[1]!.split(/[,;&]/).map(Number);
    nums.push(...got);
    rest = rest.slice(m[0].length);
    if (got.length === 1) rest = afterOwn(rest, choices[got[0]! - 1] ?? "");
    rest = rest.replace(/^[\s,;&+*_]*(?:and\s+(?=\[))?/i, "");
  }
  return { nums, rest: rest.trim() };
}
const REASONS = /\b(?:because|since|as|not|no|never|but|while|whereas|unlike|except|wrong|incorrect|false)\b|n['’]t\b/i;
const valid = (nums: readonly number[], choices: readonly string[]): boolean => nums.length > 0 && nums.every((n) => Number.isInteger(n) && n >= 1 && n <= choices.length);
/** The boxes one line ticks. Undefined: none, one that is no choice, or it cannot be told which brackets are the answer. */
function ticksIn(line: string, choices: readonly string[]): number[] | undefined {
  const at = line.search(/\[\s*\d/);
  if (at < 0) return undefined;
  // A few words before the first bracket ("The right ones are [2] and [4]."), but no reasons.
  const before = line.slice(0, at);
  if (before.replace(MARKS, "").trim() && (before.length > 60 || REASONS.test(before))) return undefined;
  const { nums, rest } = leading(line.slice(at), choices);
  if (!valid(nums, choices)) return undefined;
  // Brackets behind the answer: reasons about the other choices, if the words say so; else it cannot be told ("[2] is right and so is [4]").
  if (numbersIn(rest).some((n) => !nums.includes(n)) && !REASONS.test(rest)) return undefined;
  return nums;
}
/** The choices a line ticks, as their texts in the order of the choices. Undefined: none, one that is no choice, or it cannot be told. */
export function ticksOf(line: string, choices: readonly string[]): string | undefined {
  const nums = ticksIn(line, choices);
  return nums ? choices.filter((_c, i) => nums.includes(i + 1)).join("\n") : undefined;
}
/** Boxes: the line with the question's name, if it holds brackets; under a line without any, the lines that are nothing but a tick each. */
function ticked(p: Part, choices: readonly string[]): number[] | undefined {
  if (BRACKET.test(p.own)) return ticksIn(p.own, choices);
  const with_ = p.under.filter((l) => BRACKET.test(l)), first = with_.filter((l) => MARKS.test(l) || l.startsWith("["));
  if (first.length) {
    const all: number[] = [];
    for (const l of first) { const { nums, rest } = leading(l, choices); if (!valid(nums, choices) || /[\p{L}\p{N}]/u.test(rest)) return undefined; all.push(...nums); } // a verdict behind each choice ("[1] 91 = 7 x 13, not prime") is no tick
    return all;
  }
  return with_.length === 1 ? ticksIn(with_[0]!, choices) : undefined;
}
/** One choice: the bracket the line begins with; else the one choice all of its brackets name; under a line without brackets the same. */
function picked(p: Part, choices: readonly string[]): { n: number; line: string } | undefined {
  const one = (lines: readonly string[]): { n: number; line: string } | undefined => {
    const firsts = lines.filter((l) => MARKS.test(l) || l.startsWith("[")), from_ = firsts.length ? firsts : lines;
    if (firsts.some((l) => listed(l, choices))) return undefined;
    const named = from_.map((l) => ({ l, ns: firsts.length ? leading(l, choices).nums.slice(0, 1) : numbersIn(l) })), all = new Set(named.flatMap((x) => x.ns));
    const n = [...all][0];
    return all.size === 1 && valid([n!], choices) ? { n: n!, line: named.find((x) => x.ns.includes(n!))!.l } : undefined;
  };
  if (BRACKET.test(p.own)) return one([p.own]);
  const with_ = p.under.filter((l) => /\[\s*\d{1,2}\s*\]/.test(l));
  if (with_.length) return one(with_);
  const byText = p.own ? pickOf(p.own, choices) : undefined;
  return byText === undefined ? undefined : { n: byText + 1, line: p.own };
}
/** A written answer: what stands in the brackets. Of several, the one that is a number ("[6 x 7] = [42]"); two that differ are no answer. */
function wrote(p: Part): { says: string; line: string } | undefined {
  const one = (lines: readonly string[]): { says: string; line: string } | undefined => {
    const all = lines.flatMap((l) => [...l.matchAll(/\[([^\[\]]{1,80})\]/g)].map((m) => ({ v: m[1]!.trim(), l }))), numbers = all.filter((x) => numberOf(x.v) !== undefined), pool = numbers.length ? numbers : all;
    return pool.length && pool.every((x) => (numberOf(x.v) !== undefined ? numberOf(x.v) === numberOf(pool[0]!.v) : plain(x.v) === plain(pool[0]!.v))) ? { says: pool[0]!.v, line: pool[0]!.l } : undefined;
  };
  if (BRACKET.test(p.own)) return one([p.own]);
  const with_ = p.under.filter((l) => BRACKET.test(l)), firsts = with_.filter((l) => MARKS.test(l) || l.startsWith("["));
  if (with_.length) return one(firsts.length ? firsts : with_);
  // A number at the very start counts as what to write when the brackets were forgotten ("20616 Multiplication gives 20616."), not the
  // first number of its working ("51 + 36").
  const bare = /^\s*(-?\$?\d[\d,]*(?:\.\d+)?%?)(?=$|[\s.:;,)])(?!\s*[+\-−–x×*\/÷=^]\s)/.exec(p.own)?.[1];
  return bare ? { says: bare, line: p.own } : undefined;
}

/** The slow model's answer to one question, in the form an answer has here (a choice's text; ticks, a line each; what to write). */
export interface Said { says: string; why: string }
/**
 * What the slow model answers to each question, in their order. `text`: its answer, one line for each question beginning with the
 * question's name or number. Undefined where it gave none or where it cannot be told which answer it means: only a clear answer counts.
 * A note, a check or a reason under an answer never replaces it (E-3005).
 */
export function saidOf(asked: readonly Asked[], text: string): Array<Said | undefined> {
  const parts = partsOf(asked, text), why = (line: string, all: boolean) => line.replace(all ? /\[[^\[\]]{1,80}\]/g : /\[\s*\d{1,2}\s*\]/, "").replace(/\s+/g, " ").trim().slice(0, WHY);
  return asked.map((q, i) => {
    const p = parts.get(i + 1);
    if (!p) return undefined;
    if (q.written) { const w = wrote(p); return w && w.says && !/^(?:\?+|unknown|n\/a|none)$/i.test(w.says) ? { says: w.says, why: why(w.line, true) } : undefined; }
    if (q.many) { const nums = ticked(p, q.choices); return nums?.length ? { says: q.choices.filter((_c, n) => nums.includes(n + 1)).join("\n"), why: why(BRACKET.test(p.own) ? p.own : p.under.filter((l) => BRACKET.test(l)).join(" "), true) } : undefined; }
    const pick = picked(p, q.choices);
    return pick ? { says: q.choices[pick.n - 1]!, why: why(pick.line, false) } : undefined;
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
    + doubts.map((d) => `- "${d.asked.slice(-240)}": ${d.many && !d.chosen ? "nothing is ticked" : `${d.many ? "ticked" : d.written ? "written" : "chosen"} ${named(d.chosen)}`}, the check says ${named(d.says)} (${d.why}).`).join("\n")
    + `\nWork each of these out once more, step by step, with the numbers as they stand in the picture. Where the check is right, go to the question and ${doubts.some((d) => d.many || d.written) ? "put it right (click the right answer; tick what is missing and take away a wrong tick; write a written answer anew in place of the old one)" : "click the right answer"}; where your answer is right, leave it. Then go on.`;
}
