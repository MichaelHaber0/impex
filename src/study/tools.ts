// The two flashcard tools (ADR-0437), the same for the owner's IMPEX and for the public number: `flashcards` keeps the decks, `quiz` asks
// one card at a time. The other side of a card is never in what `quiz` hands out before it is answered, so no model can give it away.
import { createHash } from "node:crypto";
import { z } from "zod";
import { agreed } from "../records/tools.ts";
import { dayAt, daysBetween } from "../shared/due.ts";
import { containsCredential } from "../shared/logger.ts";
import { alike, nearest } from "../shared/typos.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Risk, Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { bare, check, deckName, dueNow, inDeck, known, mark, MOST_CARDS, newCard, nextCard, QUIZ_LASTS, readLines, sameName, type Card, type Cards, type Grade, type Quiz } from "./cards.ts";

export const STUDY_TOOLS = ["flashcards", "quiz"] as const;
export interface CardKeeper {
  load(): Cards;
  save(b: Cards): void;
  /** Good enough to tell one day from the next. */
  dayZone(): string;
  said(ctx: ToolContext): string;
  asked?(ctx: ToolContext): string | undefined;
  /** One turn of the talk, where `ctx.turn` does not say: an answer needs another one than the question. */
  turn?: string;
  tainted(ctx: ToolContext): boolean;
  marks?(text: string): { private?: true };
  shows?(cards: readonly Card[]): void;
  wrap?(text: string): string | ToolOutput;
  file(name: string, table: { columns: string[]; rows: (string | number | null)[][] }): ToolOutput | string;
  /** Nothing brings a deleted deck back here: it takes the person's own words, or their yes. */
  forGood?: boolean;
  /** The most they may take, in bytes. */
  most?: number;
}

/** Said to the model alone; the public number takes it out again when a small model repeats it (src/public/closing.ts). */
const aside = (note: string): string => ` (For you only, never for the user: ${note})`;
const text = (max: number) => z.string().trim().min(1).max(max), no = (why: string) => new NotAttempted(why);
const cardsIn = z.object({
  action: z.enum(["add", "decks", "cards", "rename", "remove", "delete", "suspend", "resume", "export"]).describe("decks: what there is and what is due. cards: both sides of a deck. remove: one card. delete: a whole deck."),
  deck: text(80).optional().describe("Spanish, Biology ch. 3"),
  cards: z.array(z.object({ front: text(500), back: text(1_000) })).max(100).optional().describe("add: front is what is asked, back the answer. The same front again changes its back."),
  lines: text(30_000).optional().describe('add, instead of cards: their pasted list as it is, one card a line, "perro = dog".'),
  which: text(500).optional().describe("remove, suspend, resume: the front of the card. Without it suspend and resume take the whole deck."),
  new_name: text(80).optional(),
}).strict();
const quizIn = z.object({
  deck: text(80).optional().describe("Only if they named one."),
  answer: text(2_000).optional().describe("Their answer to the open question, as they typed it, also \"I don't know\"."),
  grade: z.enum(["again", "hard", "good", "easy"]).optional().describe("Only when they mark themselves, or you were asked to compare a long answer."),
  show: z.boolean().optional().describe("They want to see the other side."),
  stop: z.boolean().optional().describe("They have had enough."),
  reverse: z.boolean().optional().describe("Ask the back, want the front (English to Spanish)."),
  all: z.boolean().optional().describe("Also cards that are not due yet: only if they want to go on."),
}).strict();

const GONE = /\b(?:delet\w*|remov\w*|eras\w*|clear|trash|drop|scrap|throw|get rid|wipe|forget)\b/i;
const IDK = /^\W*(?:(?:um+|uh+|hm+|well|sorry),?\s+)?(?:i\s+)?(?:(?:(?:really|just)\s+)?(?:do\s?n['’]?t|dont|do not|ca\s?n['’]?t|cannot)\s+(?:know|remember|recall)|dunno|idk|(?:have\s+)?(?:no|not a|not the)\s+(?:idea|clue)|not sure|pass|skip|next|(?:give|gave) up|forgot|(?:(?:just|please)\s+)?(?:tell|show) me|what(?:['’]?s| is) (?:it|the answer)|\?+)(?:,?\s+(?:it|that|this|one|card|the answer|please|sorry))*\W*$/i;
const ENOUGH = /^\W*(?:(?:ok(?:ay)?|please|let['’]?s|i want to|can we)\s+)?(?:stop|quit|enough|end(?: (?:it|the quiz))?|that['’]?s (?:enough|it|all)|i['’]?m (?:done|finished)|done|no more)(?:\s+(?:the quiz|quiz(?:zing)?|now|here|for (?:now|today)|please|thanks?(?: you)?))*\W*$/i;
const plural = (n: number, what: string) => `${n.toLocaleString("en-US")} ${what}${n === 1 ? "" : "s"}`;
const one = (s: string) => s.replace(/\s+/g, " ").trim();
const when = (due: string, today: string) => { const n = daysBetween(today, due); return n <= 0 ? "today" : n === 1 ? "tomorrow" : n < 60 ? `in ${n} days` : `in ${Math.round(n / 30)} months`; };

export function studyTools(k: CardKeeper): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const today = (ctx: ToolContext) => dayAt(ctx.now(), k.dayZone());
  const decks = (b: Cards): string[] => { const out: string[] = []; for (const c of b.cards) if (!out.some((d) => sameName(d, c.deck))) out.push(c.deck); return out; };
  /** What is handed out may hold what others wrote, or private data. */
  const out = (words: string, shown: readonly Card[]): string | ToolOutput => { k.shows?.(shown); return shown.some((c) => c.foreign) && k.wrap ? k.wrap(words) : words; };
  const keep = (b: Cards) => { if (k.most && Buffer.byteLength(JSON.stringify(b)) > k.most) throw no("Not saved: there is no more room for cards. Delete or export a deck first."); k.save(b); };
  const deckOf = (b: Cards, said: string): string => {
    const all = decks(b), name = deckName(said), exact = all.find((d) => sameName(d, name)) ?? all.filter((d) => ` ${bare(d)} `.includes(` ${bare(name)} `)).find((_d, _n, hits) => hits.length === 1) ?? nearest(name, all);
    if (exact) return exact;
    const near = alike(name, all, 3);
    throw no(all.length ? `There is no deck "${name}". ${near.length ? `Did they mean ${near.join(" or ")}?` : `There is: ${all.slice(0, 20).join(", ")}.`}` : 'There are no cards yet. "add" makes them from a list they send, or offer to write some.');
  };
  const state = (b: Cards, day: string) => decks(b).map((d) => {
    const cs = b.cards.filter((c) => sameName(c.deck, d)), live = cs.filter((c) => !c.suspended), due = live.filter((c) => dueNow(c, day)), fresh = due.filter((c) => !c.reps && !c.lapses).length;
    const next = due.length || !live.length ? "" : `, the next ${when(live.map((c) => c.due).sort()[0]!, day)}`, off = cs.length - live.length;
    return `${d}: ${plural(cs.length, "card")}, ${due.length - fresh ? `${due.length - fresh} due` : fresh ? "" : "none due"}${fresh ? `${due.length - fresh ? ", " : ""}${fresh} new` : ""}${next}${off ? `, ${off} set aside` : ""}`;
  });

  const flashcards: Tool<z.infer<typeof cardsIn>> = {
    name: "flashcards", risk: "reversible", keepsText: true, input: cardsIn,
    riskFor: (i): Risk => (i.action === "delete" ? "consequential" : ["decks", "cards"].includes(i.action) ? "read_only" : "reversible"),
    description: "The user's flashcard decks: add cards, see what is due, rename, remove, export as CSV. Cards stay until deleted. To ask them use quiz; for another time set a plain reminder, a quiz needs them here.",
    async run(i, ctx) {
      const b = k.load(), day = today(ctx);
      if (i.action === "decks") return b.cards.length ? state(b, day).join("\n") : "No flashcards yet.";
      if (i.action === "add") {
        const read = i.lines ? readLines(i.lines) : { cards: [], left: [] }, given = [...(i.cards ?? []), ...read.cards];
        if (!given.length) throw no(i.lines ? 'Nothing saved: no line has two sides. One card a line, as in "perro = dog".' : "Nothing saved: give cards, or lines with their list.");
        if (given.some((c) => containsCredential(`${c.front}: ${c.back}`) || containsCredential(c.back))) throw no("Nothing saved: one of these looks like a password or a key, and those are never kept in cards. Say so.");
        const all = decks(b), said = i.deck ? deckName(i.deck) : "", deck = said ? all.find((d) => sameName(d, said)) ?? said : all.length === 1 ? all[0]! : "General";
        const from = k.tainted(ctx) ? { foreign: true as const } : {};
        let made = 0, changed = 0;
        const cards = [...b.cards];
        for (const g of given) {
          const front = g.front.trim(), back = g.back.trim(), at = cards.findIndex((c) => sameName(c.deck, deck) && bare(c.front) === bare(front)), marks = { ...(k.marks?.(`${front} ${back}`) ?? {}), ...from };
          if (at < 0) { cards.push({ ...newCard({ deck, front, back }, day, ctx.now()), ...marks }); made++; } else if (cards[at]!.back !== back) { cards[at] = { ...cards[at]!, back, ...marks, updatedAt: new Date(ctx.now()).toISOString() }; changed++; }
        }
        if (cards.length > MOST_CARDS) throw no(`Nothing saved: ${MOST_CARDS.toLocaleString("en-US")} cards is the most, and there are ${b.cards.length.toLocaleString("en-US")} already.`);
        const next = { ...b, cards }; keep(next);
        const same = given.length - made - changed;
        return [`Saved to the deck ${deck}: ${plural(made, "new card")}${changed ? `, ${changed} changed` : ""}${same ? `, ${same} there already` : ""}.`, read.left.length ? `Not read, no two sides: ${read.left.slice(0, 5).map((l) => `"${one(l).slice(0, 60)}"`).join(", ")}${read.left.length > 5 ? ` and ${read.left.length - 5} more` : ""}.` : "", state(next, day).find((l) => l.startsWith(`${deck}: `)) ?? "", 'They can say "quiz me" to start.'].filter(Boolean).join(" ");
      }
      if (!i.deck && decks(b).length !== 1) throw no(b.cards.length ? `Say which deck. There is: ${decks(b).slice(0, 20).join(", ")}.` : "There are no cards yet.");
      const deck = i.deck ? deckOf(b, i.deck) : decks(b)[0]!, mine = b.cards.filter((c) => sameName(c.deck, deck)), others = b.cards.filter((c) => !sameName(c.deck, deck));
      const find = (): Card => {
        const w = bare(i.which!), hit = mine.find((c) => bare(c.front) === w) ?? mine.filter((c) => bare(c.front).includes(w) || bare(c.back) === w).find((_c, _n, all) => all.length === 1);
        if (!hit) throw no(`Nothing changed: no card "${one(i.which!).slice(0, 80)}" in ${deck}, or more than one.`);
        return hit;
      };
      const sure = (what: string, name: string) => {
        if (!k.forGood) return;
        const words = agreed(k.said(ctx), k.asked?.(ctx));
        if (!GONE.test(words) || (name && decks(b).length > 1 && !` ${bare(words)} `.includes(` ${bare(name)} `))) throw no(`Nothing deleted. Ask them first: "Shall I delete ${what} for good?"`);
      };
      switch (i.action) {
        case "cards": {
          // What the quiz asks right now is not told by the list beside it.
          const shown = mine.slice(0, 100), q = b.quiz && !b.quiz.shown && ctx.now() - b.quiz.at < QUIZ_LASTS ? b.quiz : undefined, side = (c: Card, s: "front" | "back") => (c.id === q?.card && (s === "front") === Boolean(q.reverse) ? "(asked now)" : one(c[s]));
          return out(`${deck}, ${plural(mine.length, "card")}:\n${shown.map((c) => `- ${side(c, "front")} = ${side(c, "back")}${c.suspended ? " (set aside)" : ` (${when(c.due, day)})`}`).join("\n")}${mine.length > 100 ? `\n[${mine.length - 100} more: export gives all.]` : ""}`, shown);
        }
        case "export": k.shows?.(mine); return k.file(`${deck.replace(/[^\p{L}\p{N} _-]+/gu, " ").trim() || "flashcards"}.csv`, { columns: ["front", "back", "due", "reps"], rows: mine.map((c) => [c.front, c.back, c.due, c.reps]) });
        case "rename": {
          const name = deckName(i.new_name ?? ""); if (!name) throw no("Say the new name.");
          if (others.some((c) => sameName(c.deck, name))) throw no(`Nothing changed: there is a deck ${name} already.`);
          const now = new Date(ctx.now()).toISOString();
          keep({ ...b, cards: b.cards.map((c) => (sameName(c.deck, deck) ? { ...c, deck: name, updatedAt: now } : c)), ...(b.quiz?.deck && sameName(b.quiz.deck, deck) ? { quiz: { ...b.quiz, deck: name } } : {}) });
          return `The deck ${deck} is called ${name} now.`;
        }
        case "delete": { sure(`the deck ${deck} with ${plural(mine.length, "card")}`, deck); const { quiz, ...rest } = b; keep({ ...rest, cards: others, ...(quiz && !(quiz.deck && sameName(quiz.deck, deck)) ? { quiz } : {}) }); return `Deleted: the deck ${deck}, ${plural(mine.length, "card")}.`; }
        case "remove": { if (!i.which) throw no("Say which card, by its front. A whole deck goes with delete."); const c = find(); sure(`the card "${one(c.front).slice(0, 60)}"`, ""); keep({ ...b, cards: b.cards.filter((x) => x.id !== c.id) }); return out(`Removed from ${deck}: ${one(c.front)}.`, [c]); }
        default: {
          const off = i.action === "suspend", hit = i.which ? [find()] : mine, now = new Date(ctx.now()).toISOString(), ids = new Set(hit.map((c) => c.id));
          keep({ ...b, cards: b.cards.map((c) => { if (!ids.has(c.id)) return c; const { suspended: _s, ...rest } = c; return { ...rest, ...(off ? { suspended: true as const } : {}), updatedAt: now }; }) });
          return `${i.which ? "The card" : `The deck ${deck}`} ${off ? "is set aside and not asked any more, until you resume it" : "is asked again"}.`;
        }
      }
    },
  };

  const quiz: Tool<z.infer<typeof quizIn>> = {
    name: "quiz", risk: "reversible", keepsText: true, input: quizIn,
    description: "Quiz the user on their flashcards, one card at a time. Ask exactly the question it returns and end your message; when they answer, call it with their answer. It marks, keeps count and gives the next question. Never mark or give away an answer yourself.",
    async run(i, ctx) {
      const b = k.load(), day = today(ctx), now = ctx.now(), message = k.said(ctx), last = message.split("\n").filter((l) => l.trim()).at(-1) ?? "", stamp = k.turn ?? ctx.turn ?? createHash("sha256").update(message).digest("hex").slice(0, 12);
      if (!b.cards.length) throw no('There are no flashcards yet. Offer to save a list they send, or to write some ("flashcards" with add).');
      const running = b.quiz && now - b.quiz.at < QUIZ_LASTS ? b.quiz : undefined, face = (c: Card, q: Quiz) => (q.reverse ? c.back : c.front), other = (c: Card, q: Quiz) => (q.reverse ? c.front : c.back);
      const put = (cards: Card[], q: Quiz | undefined) => { const { quiz: _q, ...rest } = b; keep({ ...rest, cards, ...(q ? { quiz: q } : {}) }); };
      const score = (cards: Card[], q: Quiz): string => {
        const { right, asked } = known(q); if (!asked) return "Nothing was answered.";
        const back = new Map<string, number>(); for (const c of cards) if (q.first[c.id] !== undefined) back.set(c.due < day ? day : c.due, (back.get(c.due < day ? day : c.due) ?? 0) + 1);
        const soon = [...back].sort(([x], [y]) => (x < y ? -1 : 1)), says = soon.slice(0, 3).map(([d, n]) => `${n} ${when(d, day)}`), rest = soon.slice(3).reduce((n, [, m]) => n + m, 0);
        return `${right} of ${asked} right the first time. They come back: ${says.join(", ")}${rest ? `, ${rest} later` : ""}.`;
      };
      /** The next question, or the end. */
      const ask = (cards: Card[], q: Quiz, before: string, shown: Card[]): string | ToolOutput => {
        const c = nextCard({ cards }, q, day), { card: _c, shown: _s, judge: _j, ...rest } = q;
        if (!c) {
          put(cards, undefined);
          const left = cards.filter((x) => inDeck(x, q.deck) && dueNow(x, day) && q.first[x.id] === undefined).length;
          return out(`${before}${before ? "\n" : ""}The quiz is over. ${score(cards, q)}${left ? ` ${left} more are due: "quiz me" goes on.` : ""}`, shown);
        }
        const again = q.first[c.id] !== undefined, n = Object.keys(q.first).length + 1;
        put(cards, { ...rest, at: now, card: c.id, said: stamp, again: q.again.filter((id) => id !== c.id) });
        return out(`${before}${before ? "\n" : ""}Ask now: ${again ? "Once more" : `Card ${n} of ${Math.max(q.total, n)}`}: ${face(c, q)}${q.reverse || !decks({ cards }).slice(1).length || q.deck ? "" : ` (${c.deck})`}${aside('Ask this and wait. You are not told the answer; do not guess it for them.')}`, [...shown, c]);
      };
      const settle = (c: Card, q: Quiz, g: Grade, words: string): string | ToolOutput => {
        const first = q.first[c.id] === undefined, moves = g === "again" || c.due <= day, next = moves ? mark(c, g, day, now) : c, cards = b.cards.map((x) => (x.id === c.id ? next : x));
        const q2: Quiz = { ...q, first: first ? { ...q.first, [c.id]: g !== "again" } : q.first, again: g === "again" ? [...q.again, c.id] : q.again, last: { id: c.id, was: c, grade: g } };
        return ask(cards, q2, `${words} ${g === "again" ? "It comes again in this quiz." : `It comes back ${when(next.due, day)}.`}`, [c]);
      };
      const open = running?.card ? b.cards.find((c) => c.id === running.card) : undefined;
      // His own words first: "stop" and "next" can be what stands on the card, whatever the model made of them.
      const others = open ? b.cards.filter((c) => c.id !== open.id && sameName(c.deck, open.deck)).map((c) => other(c, running!)) : [];
      if (open && running!.said !== stamp && !i.deck && !i.grade && !i.show && check(last, other(open, running!), others) === "right") return settle(open, running!, "good", `Right: ${one(open.front)} = ${one(open.back)}.`);
      if (i.stop || (running && !i.grade && ENOUGH.test(last))) { if (!running) return "No quiz is running."; put(b.cards, undefined); return `Stopped. ${score(b.cards, running)}`; }

      if (i.answer !== undefined && running && open) {
        const his = !message.trim() || ` ${bare(message)} `.includes(` ${bare(i.answer)} `);
        if (running.said === stamp) throw no("They have not answered yet: this question was only just asked. Send it to them and wait for their next message.");
        const answer = his || last.length > 2_000 ? i.answer : last, back = other(open, running), both = `${one(open.front)} = ${one(open.back)}`;
        if (IDK.test(answer)) return settle(open, running, "again", `The answer: ${both}.`);
        const verdict = check(answer, back, others);
        if (verdict === "judge") {
          put(b.cards, { ...running, at: now, shown: true, judge: true, said: stamp });
          return out(`Not word for word the same. The card says: ${one(back)}\nTheir answer: ${one(answer)}${aside('Compare the meaning only, strictly. Call quiz now with grade "good" if it says the same, "hard" if it is only partly right, "again" if not, and tell them what was missing.')}`, [open]);
        }
        return settle(open, running, verdict === "wrong" ? "again" : "good", verdict === "right" ? `Right: ${both}.` : verdict === "typo" ? `Right, but for the spelling: ${both}.` : `Not right: ${both}.`);
      }
      if (i.show && running && open) { put(b.cards, { ...running, at: now, shown: true, said: stamp }); return out(`${one(open.front)} = ${one(open.back)}${aside('Show them this and ask whether they knew it: again, hard, good or easy.')}`, [open]); }
      if (i.grade && running) {
        if (open && running.shown) {
          if (!running.judge && running.said === stamp) throw no("They have not said yet whether they knew it. Ask, and wait for their next message.");
          return settle(open, running, i.grade, `${i.grade === "again" ? "Not known" : "Known"}: ${one(open.front)} = ${one(open.back)}.`);
        }
        const l = running.last, c = l && b.cards.find((x) => x.id === l.id);
        if (l && c) {
          if (running.said === stamp) throw no("That card is marked already. Ask the next question and wait.");
          const moved = i.grade === "again" || l.was.due <= day ? mark(l.was, i.grade, day, now) : l.was, cards = b.cards.map((x) => (x.id === c.id ? moved : x));
          const q: Quiz = { ...running, first: { ...running.first, [c.id]: i.grade !== "again" }, again: [...running.again.filter((id) => id !== c.id), ...(i.grade === "again" ? [c.id] : [])] };
          // The same card may be the one that was asked again: known now, so the next one is asked.
          if (open && open.id !== c.id) { put(cards, { ...q, at: now, said: stamp }); return out(`Marked anew: ${one(c.front)} = ${one(c.back)}, ${i.grade === "again" ? "not known" : "known"}. The open question stays: ${face(open, running)}`, [c, open]); }
          return ask(cards, q, `Marked anew: ${one(c.front)} = ${one(c.back)}, ${i.grade === "again" ? "not known" : "known"}.`, [c]);
        }
      }
      if (i.answer !== undefined || i.grade || i.show) throw no("No question is open. Call quiz without an answer to start.");

      const deck = i.deck ? deckOf(b, i.deck) : undefined;
      if (running && open && (deck === undefined || (running.deck && sameName(running.deck, deck))) && (i.reverse === undefined || i.reverse === (running.reverse ?? false)) && (!i.all || running.all)) {
        put(b.cards, { ...running, at: now, said: stamp });
        return out(`The quiz is still open. Ask now: ${face(open, running)}${aside('Ask this and wait.')}`, [open]);
      }
      const live = b.cards.filter((c) => inDeck(c, deck) && !c.suspended), due = live.filter((c) => i.all || dueNow(c, day));
      if (!live.length) return `All cards${deck ? ` of ${deck}` : ""} are set aside. "resume" brings them back.`;
      if (!due.length) return `Nothing is due${deck ? ` in ${deck}` : ""}: the next card comes ${when(live.map((c) => c.due).sort()[0]!, day)}. If they want to go on all the same, call quiz with all: true.`;
      return ask(b.cards, { at: now, ...(deck ? { deck } : {}), ...(i.reverse ? { reverse: true } : {}), ...(i.all ? { all: true } : {}), first: {}, again: [], total: Math.min(due.length, 50) }, "", []);
    },
  };
  return [flashcards, quiz];
}
