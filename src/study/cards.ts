// Flashcards (ADR-0437): decks of cards, when each comes back, and one running quiz. Pure: the owner's IMPEX keeps them in
// data/flashcards.json, the public number in each account's own sealed row. What is right and when a card is due is worked out here,
// never by a model: a model that marks answers lets wrong ones pass and forgets the count.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { addDays } from "../shared/due.ts";
import { slips } from "../shared/typos.ts";

export type Grade = "again" | "hard" | "good" | "easy";
export interface Card {
  id: string;
  deck: string;
  front: string;
  back: string;
  /** The day it is due on the person's own calendar. */
  due: string;
  /** Days until it comes back after the last answer; 0: new, or not known the last time. */
  every: number;
  ease: number;
  reps: number;
  lapses: number;
  createdAt: string;
  updatedAt?: string;
  suspended?: true;
  /** Written by a task that held private business data (E-1498); and one whose words others wrote. */
  private?: true;
  foreign?: true;
}
/** The quiz that is running: one at a time. `card` was asked and not answered yet. */
export interface Quiz {
  at: number;
  deck?: string;
  reverse?: true;
  /** Cards that are not due are asked too; knowing one of those moves nothing. */
  all?: true;
  card?: string;
  /** The other side of `card` was shown: the person marks it now. */
  shown?: true;
  /** What was asked, with whether it was known the first time; what is to come again. */
  first: Record<string, boolean>;
  again: string[];
  total: number;
  /** The turn this was asked in: an answer needs another one. */
  said?: string;
  /** Their long answer was no word for word match: whether it means the same is for the model to say. */
  judge?: true;
  /** The last card marked, as it was before: "I did know that". */
  last?: { id: string; was: Card; grade: Grade };
}
export interface Cards { cards: Card[]; quiz?: Quiz }

export const MOST_CARDS = 5_000, MOST_ASKED = 50, QUIZ_LASTS = 12 * 3_600_000;
const DAY = z.string().regex(/^\d{4}-\d\d-\d\d$/), N = z.number();
const card = z.looseObject({ id: z.string(), deck: z.string(), front: z.string(), back: z.string(), due: DAY, every: N, ease: N, reps: N, lapses: N, createdAt: z.string() });
const shape = z.looseObject({ cards: z.array(card), quiz: z.looseObject({ at: N, first: z.record(z.string(), z.boolean()), again: z.array(z.string()), total: N, last: z.looseObject({ id: z.string(), was: card, grade: z.string() }).optional() }).optional() });
export const noCards = (): Cards => ({ cards: [] });
/** Fails on anything that is not a whole box of cards, so a damaged one is never taken for an empty one. */
export const readCards = (data: unknown): Cards => shape.parse(data) as unknown as Cards;

export const deckName = (s: string): string => s.normalize("NFC").replace(/[\p{C}"“”<>[\]\s]+/gu, " ").trim().replace(/^(?:my|the)\s+/i, "").replace(/\s+(?:flash ?-?cards?|cards?|decks?)$/i, "").slice(0, 60).trim();
export const sameName = (a: string, b: string): boolean => bare(a) === bare(b);

/** "perro = dog", "perro - dog", "perro: dog", "perro,dog" or with a tab: a card a line. What has no two sides comes back in `left`. */
export function readLines(text: string): { cards: { front: string; back: string }[]; left: string[] } {
  const cards: { front: string; back: string }[] = [], left: string[] = [];
  const lines = text.split(/\r?\n/).flatMap((l) => ((l.match(/ ?= ?/g) ?? []).length > 1 ? l.split(/[,;](?=[^,;=]*=)/) : [l])).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
  for (const l of lines) {
    const at = ["\t", " = ", "=", " – ", " — ", " - ", " -> ", " → ", ": ", ":", ";", ","].map((s) => [l.indexOf(s), s.length] as const).find(([n]) => n > 0);
    const front = at ? l.slice(0, at[0]) : "", back = at ? l.slice(at[0] + at[1]) : "", clean = (s: string) => s.trim().replace(/^"(.*)"$/s, "$1").trim();
    if (clean(front) && clean(back)) cards.push({ front: clean(front), back: clean(back) }); else left.push(l);
  }
  return { cards, left };
}

export function newCard(c: { deck: string; front: string; back: string }, today: string, now: number): Card {
  return { id: `fc_${randomUUID().replaceAll("-", "").slice(0, 12)}`, ...c, due: today, every: 0, ease: 2.5, reps: 0, lapses: 0, createdAt: new Date(now).toISOString() };
}

const FURTHEST = 3_650, ease = (n: number) => Math.max(1.3, Math.round(n * 100) / 100);
/** When a card comes back: not known, today; known, after 1 day, then 3, then so many times longer as it was easy. */
export function mark(c: Card, g: Grade, today: string, now: number): Card {
  const every = Math.min(FURTHEST, g === "again" ? 0 : g === "hard" ? Math.max(1, Math.ceil(c.every * 1.2)) : g === "easy" ? (c.every ? Math.ceil(c.every * c.ease * 1.3) : 4) : c.reps === 0 || !c.every ? 1 : c.reps === 1 ? 3 : Math.max(c.every + 1, Math.round(c.every * c.ease)));
  return { ...c, every, due: addDays(today, every), ease: ease(c.ease + { again: -0.2, hard: -0.15, good: 0, easy: 0.15 }[g]), reps: g === "again" ? 0 : c.reps + 1, lapses: c.lapses + (g === "again" ? 1 : 0), updatedAt: new Date(now).toISOString() };
}

// ---- Is the answer right? ----

/** As it counts for an answer: no accents, capitals or marks. A word of marks only ("+") stays. */
export function bare(s: string): string {
  const t = s.normalize("NFKD").replace(/(?<=\p{Script=Latin})\p{M}+/gu, "").normalize("NFC").toLowerCase().replace(/ß/g, "ss").replace(/['’`]/g, "");
  return t.replace(/[^\p{L}\p{M}\p{N}+%$€£]+/gu, " ").trim() || s.trim().toLowerCase();
}
const ARTICLE = /^(?:the|an?|to|el|la|los|las|un|una|der|die|das|ein|eine|le|les|une|il|lo|gli|uno|o|os|as|um|uma) (?=\S)/;
const forms = (s: string): string[] => { const t = bare(s); return [...new Set([t, t.replace(ARTICLE, "")])]; };
/** "I think it's dog?" is "dog". */
const answered = (s: string): string[] => { const t = bare(s).replace(/^(?:(?:um+|uh+|hm+|is it|its|it is|that is|thats|i think|i guess|i believe|maybe|probably|the answer is|answer) )+/, "").replace(/(?: (?:i think|i guess|i believe|maybe|probably|right|please))+$/, ""); return [...new Set([...forms(s), ...forms(t)])]; };
/** What counts as the other side: all of it, without what stands in brackets, or one of several short ones ("dog / hound"). */
function sides(back: string): string[] {
  const open = back.replace(/\([^()]*\)|\[[^[\]]*\]/g, " "), parts = open.split(/\s*(?:[/;,|]|\bor\b)\s*/i).filter((p) => p.trim());
  return [...new Set([back, open, ...(parts.length > 1 && parts.every((p) => bare(p).split(" ").length <= 3) && !/\d,\d/.test(open) ? parts : [])].filter((s) => s.trim()).flatMap(forms))];
}
/** One slip in a word from five letters on, two from eight; a number has to be the number. */
const near = (a: string, b: string): boolean => {
  const x = a.split(" "), y = b.split(" ");
  return x.length === y.length && x.every((w, i) => { const v = y[i]!; if (w === v) return true; if (/\d/.test(w + v)) return false; const most = v.length >= 8 ? 2 : v.length >= 5 ? 1 : 0; return most > 0 && slips(w, v, most) <= most; });
};
/** "right", "typo" (right but for a slip), "wrong", or "judge": a long text said in other words, which no code can mark. */
export function check(answer: string, back: string, others: readonly string[]): "right" | "typo" | "wrong" | "judge" {
  const said = answered(answer), want = sides(back);
  if (said.some((s) => want.includes(s))) return "right";
  // A slip that makes another card's answer is that answer.
  if (said.some((s) => want.some((w) => near(s, w))) && !others.some((o) => sides(o).some((w) => said.includes(w)))) return "typo";
  return bare(back).split(" ").length > 4 && bare(answer).split(" ").length > 1 ? "judge" : "wrong";
}

// ---- The quiz ----

export const inDeck = (c: Card, deck: string | undefined): boolean => deck === undefined || sameName(c.deck, deck);
export const dueNow = (c: Card, today: string): boolean => !c.suspended && c.due <= today;
/** The next card: what was due longest first, then new ones, then what was not known a moment ago. */
export function nextCard(b: Cards, q: Quiz, today: string): Card | undefined {
  if (Object.keys(q.first).length >= MOST_ASKED && !q.again.length) return undefined;
  const open = b.cards.filter((c) => inDeck(c, q.deck) && !c.suspended && q.first[c.id] === undefined && (q.all || c.due <= today));
  const order = (c: Card) => (c.reps || c.lapses ? 0 : 1), byDue = open.sort((x, y) => order(x) - order(y) || (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
  if (byDue.length && Object.keys(q.first).length < MOST_ASKED) return byDue[0];
  for (const id of q.again) { const c = b.cards.find((x) => x.id === id); if (c && !c.suspended) return c; }
  return undefined;
}
export const known = (q: Quiz): { right: number; asked: number } => { const all = Object.values(q.first); return { right: all.filter(Boolean).length, asked: all.length }; };
/** A question of the last half hour that waits for its answer: "dog" is about the quiz then, whatever it may mean otherwise. */
export const asking = (b: Cards, now: number): boolean => b.quiz?.card !== undefined && now - b.quiz.at < 30 * 60_000;
