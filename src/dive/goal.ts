// Dive keeps going until a goal is reached (ADR-0442). A live model stops talking after a few steps and waits for the user; nobody would then go
// on. This asks it to look again and take the next steps, until it says twice in a row that it sees the goal reached, or that it truly cannot go on,
// or until the user stops it. The goal is always the user's own sentence: never words of the model or of a page.

import { goesNow, keepsForThemselves, setsLimit } from "./words.ts";

/** Words that ask for more than one round of steps. */
const PURSUES = /\b(?:goal|until|till|for (?:a )?(?:(?:really|very|quite) )?(?:long|hours|as long as|(?:the (?:next|whole|rest of) |about |at least )?(?:\d+|an?|two|three|four|five|six|eight|ten) hours?)|(?<!an )all (?:day|night)(?! event)|keep (?:on )?(?!in mind\b|it\b|that\b|this\b|the\b|my\b)\w+ing|keep at it|don['’]?t stop|without (?:stopping|a break|pause)|non-?stop|all (?:the way|of (?:it|them))|(?:the |an? )?(?:whole|entire|full|complete) (?:game|level|thing|list|course|book|form|inbox|folder|quest|story|campaign)|beat (?:the|this|it|him|her|them)|win (?:the|this|a|it)|everything (?:to|you need|it takes)|play(?!list|er|back)\w* (?!(?:the |a |an |some |my |this |that )?(?:song|music|video|movie|film|track|album|playlist|episode|podcast|show|next|something|clip|trailer)))\b/i;
const CLAUSE = /[.,;:!?\n]+|\b(?:and|then|but)\b/i;
const POLITE = /^(?:\W|(?:please|hey|hi|ok|okay|now|so|also|first|impex|dive|just|can you|could you|will you|would you|(?:i )?(?:want|need) you to|i['’]?d like you to|let['’]?s|go ahead|yo|bro|dude|man|alright|all right|yes|yeah|help me(?: to)?(?! with\b)|try to|keep|go)\b)+/i;
/** A message to somebody is neither schoolwork nor a game, whatever it is about. */
const MESSAGE = /\b(?:e-?mails?|mail|text(?:s|ing)?(?! ?book)|messages?|sms|dms?|whatsapp|telegram|discord|slack|tell|reply|letter|tweet|write (?:to|back)|notify|remind)\b/i;
/** Each names the thing that is done, directly behind the verb: "do my math homework", not "write a post about my homework". */
const BETWEEN = String.raw`(?:(?!(?:not|never|about|on|for|to|from|with|that|of|against|at|in)\b|\S*['’]s\b)[\w'’-]+ ){0,5}?`;
const AFTER = String.raw`(?=$|\s+(?:on|in|for|from|before|by|with(?:out)?|until|till|only|now|please|today|tonight|so|if|that(?:['’]?s)?|which|where|when|it|again|completely|fully|to|as|due|online|yourself|all|number|\d+|question)\b)`;
const SUBJECT = String.raw`(?:math(?:s|ematics)?|algebra|geometry|calculus|science|biology|chemistry|physics|history|geography|english|spanish|french|german|latin|reading|grammar|vocab(?:ulary)?|spelling|quiz|exam|homework|practice)`;
const EACH = String.raw`(?:(?:all|every|each|the rest|the other|the first|the last|these|those|this|the|my|of|\d+|two|three|four|five|six|ten|remaining|other|single) ){1,4}`;
const SCHOOL = [
  new RegExp(String.raw`^(?:do|doing|finish|complete|solve|answer|write|start|work (?:on|through)|take care of|handle|fill (?:in|out)) (?:(?:all |the |these |every )*(?:questions?|problems?|exercises?|tasks?|parts?) (?:on|in|of|from|for) )?${BETWEEN}(?:assignments?|home ?work|hw|school ?work|class ?work|course ?work|missing work|worksheets?|quiz(?:zes)?|problem sets?|discussion (?:post|board)s?)${AFTER}`, "i"),
  new RegExp(String.raw`^(?:do|finish|complete|take) ${BETWEEN}(?:quiz(?:zes)?|tests?|exams?|labs?|modules?|lessons?|essays?|(?:lab|book) reports?)${AFTER}`, "i"),
  // Verbs that are said of other tests too: only with "my", "this" or a subject.
  new RegExp(String.raw`^(?!.*\b(?:repo\w*|code|vs ?code|server|staging|script|unit|deploy\w*)\b)(?:doing|taking|start|solve|ace|answer|(?:go )?through|work (?:on|through)|help (?:me )?with) (?:(?:all |the |these |every )*(?:questions?|problems?) (?:on|in|of|from|for) )?(?:(?:my|this|these) (?:${SUBJECT} )?|(?:the |an? )?${SUBJECT} )(?:quiz(?:zes)?|tests?|exams?|lessons?|essays?)${AFTER}`, "i"),
  new RegExp(String.raw`^(?:do|finish|complete|solve|answer) ${EACH}${SUBJECT} (?:questions?|problems?|exercises?)${AFTER}`, "i"),
  new RegExp(String.raw`^write (?:my|this|the|an?) (?:[\w-]+ ){0,2}?(?:essay|lab report|book report)${AFTER}`, "i"),
];
const clauses = (words: string): string[] => words.split(CLAUSE).map((c) => c.trim().replace(POLITE, "").trim()).filter(Boolean);
/** Questions on a page: all of them are to be answered, but they can stand in a test or in an application form, so nothing here orders to send them. */
const QUESTIONS = new RegExp(String.raw`^(?!.*\b(?:my|chat|threads?|comments?|forums?|reddit|quora|discord|customers?|clients?|listings?|call|inbox|channel|stream)\b)(?:do|finish|complete|solve|answer) ${EACH}(?:questions|(?<=(?:every|each|single) )question|(?:(?:problem|exercise)s|(?<=(?:every|each|single) )(?:problem|exercise))(?=$|\s+(?:here|on here|now|please|(?:on|in) (?:the|this) (?:page|screen|site|website))\b))${AFTER}`, "i");
const isQuestions = (words: string): boolean => clauses(words).some((c) => !MESSAGE.test(c) && QUESTIONS.test(c));
const FORM = /\b(?:applications?|forms?|surveys?|insurance|visa|job|tax(?:es)?|questionnaires?|polls?)\b/i;
const isSchool = (words: string): boolean => clauses(words).some((c) => !MESSAGE.test(c) && SCHOOL.some((r) => r.test(c)))
  || (isQuestions(words) && !FORM.test(words) && new RegExp(String.raw`\b(?:${SUBJECT}|tests?|quiz(?:zes)?|worksheet|assignment|class|school)\b`, "i").test(words));
const GAME_THING = /\b(?:games?|levels?|match(?:es)?|boss(?:es)?|rounds?|stages?|campaign|story|quest|puzzles?|computer|bots?|chess|checkers|solitaire|minesweeper|sudoku|tetris|poker|it)\b/i;
const NO_GAME = /\b(?:songs?|music|playlists?|albums?|videos?|movies?|films?|episodes?|podcasts?|radio|tracks?|auctions?|clients?|customers?|prices?|deals?|contracts?|reports?|reviews?|designs?|code|websites?|presentations?|articles?)\b/i;
const isGame = (words: string): boolean => PURSUES.test(words) && !MESSAGE.test(words) && clauses(words).some((c) => !NO_GAME.test(c) && (/^play(?:ing)?\b(?! (?:back|it (?:back|loud|for me)))/i.test(c) || (/^(?:beat|win|finish|complete)(?:ning|ing)?\b/i.test(c) && GAME_THING.test(c) && !SCHOOL.some((r) => r.test(c)))));
/** "Turn it in", "and submit it". */
const HAND_IN = /\b(?:turn(?:ed)?|hand(?:ed)?|send) (?:(?:it|them|this|that|everything|(?:the|my|this) [\w-]+) )?in\b|\bsubmit(?:ted)?\b/i;
/** After "let me check it first": they have. */
const APPROVES = /^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|sure|it['’]?s (?:fine|good|ok(?:ay)?|right)|(?:it |that )?looks (?:good|fine|great|right)|all good|perfect|great|go ahead|do it|go for it|now|please)\W*)+$/i;
/** They want it to stop with the work itself. */
const ENDS_THERE = /^\W*(?:(?:no|wait|stop|ok|please|actually)\W+)*(?:wait|don['’]?t|not yet|hold on|stop)(?: yet)?\W*$|\bnothing (?:else|more)\b|\bleave it (?:open|there|like that|for me)\b|\bstop (?:there|then|after(?:wards)?|when|once)\b|\bi(?:['’]?ll| will) (?:do|take care of|handle) the rest\b/i;
/** Questions on a page are to be answered, one part of the page after the other. */
export const hasQuestions = (words: string): boolean => isSchool(words) || isQuestions(words);
export const pursues = (words: string): boolean => PURSUES.test(words) || isSchool(words) || isQuestions(words);
/** One answer goes out after the other: after a restart the next one is no second time (not in a mail or chat program, `front`). */
export const manyAnswers = (words: string): boolean => !MESSAGE.test(words) && (isSchool(words) ? /\b(?:quiz(?:zes)?|tests?|exams?)\b/i.test(words) : isGame(words));

/**
 * The words name more than one piece of work ("both quizzes", "all my assignments", "the next one too", "3 worksheets"), or work that
 * can be any number of pieces ("my homework", "my schoolwork", "my missing work"): one page that says it is handed in is then not
 * the end of what they want (E-3004, review: "do my homework", the first piece said "Your work has been turned in" and the next one
 * stood right there as a link). Read widely on purpose: "all the questions" counts too, and costs only the second look every other
 * job gets.
 */
const SEVERAL = /\b(?:both|all|every|each|several|multiple|many|rest|remaining|others?|another|too|also|as well|twice|thrice|times|two|three|four|five|six|seven|eight|nine|ten|\d+|next (?:one|test|quiz|exam|assignment|worksheet|form|lesson|section|part|page))\b/i;
const PIECES = /\b(?:tests|quizzes|exams|assignments|homeworks|worksheets|forms|surveys|sections|parts|pages|lessons|modules|courses|units|chapters|tasks|exercises|sets|papers|sheets|levels|rounds|attempts)\b/i;
const ANY_NUMBER = /\b(?:homework|schoolwork|classwork|coursework|work)\b/i;
export const severalPieces = (words: string): boolean => SEVERAL.test(words) || PIECES.test(words) || ANY_NUMBER.test(words);

/** A hand-in asked for along with the work: "and hand it in", "then submit it", "and turn it in when you are done". */
const AND_HAND_IN = /(?:,?\s*\b(?:and|then|and then)\s+)?\b(?:(?:hand|turn|send)\s+(?:it|that|this|them)\s+in|(?:hand|turn)\s+in(?:\s+(?:it|that|this|them))?|submit(?:\s+(?:it|that|this|them))?)\b(?:\s+(?:when|once)\s+(?:you(?:'re| are)|it(?:'s| is))\s+(?:done|finished))?/gi;
/** Said around a wish without changing it, and whom it is said to. */
const AROUND = /\b(?:please|for me|right now|now|thanks|thank you)\b/gi, TO_WHOM = /^(?:\W|(?:hey|hi|ok|okay|impex|dive|just)\b)+/i;
/**
 * One piece of work, named plainly: "take this math test", "do my quiz", "finish the chapter review worksheet". A list of what is
 * allowed, not of what is forbidden (review: "ace this math test" and "take this test without mistakes" ended on a page that said
 * 50 %): one of four verbs, this/the/my, at most three plain words, and one of five kinds of work.
 */
const THE_WORK = /^(?:(?:can|could|would|will) you )?(?:take|do|finish|complete) (?:this|the|my) (?:[a-z]+(?:['’-][a-z]+)* ){0,3}(?:test|quiz|exam|worksheet|assignment)$/i;
/**
 * The words ask for one piece of work and at most for handing it in, and for nothing beside or after it ("take this test",
 * "do my quiz and hand it in"): only then can IMPEX itself see the end of it (E-3004). Read narrowly on purpose: any other word
 * ("... and tell me the score", "pass", "without mistakes", a second sentence, a condition, homework that can be several pieces)
 * leaves the end to the model as before.
 */
export const onlyTheWork = (words: string): boolean => {
  const rest = words.replace(AND_HAND_IN, " ").replace(AROUND, " ").replace(TO_WHOM, "").replace(/[\s.!]+$/, "").replace(/\s+/g, " ").trim();
  return THE_WORK.test(rest) && !severalPieces(words);
};

/** What kind of thing has an end of its own (ADR-0475): a game shows it, schoolwork is handed in. */
export function endOf(words: string, since: readonly string[] = []): { kind: "game" | "work" | "other"; handIn: "asked" | "if it can be" | "no"; say: string } {
  if (isSchool(words)) {
    let handIn: "asked" | "if it can be" | "no" = "if it can be"; // their last word on it counts
    for (const w of [words, ...since]) {
      if (goesNow(w) || (handIn === "no" && APPROVES.test(w))) handIn = "asked";
      else if (keepsForThemselves(w, "send") || ENDS_THERE.test(w)) handIn = "no";
      else if (HAND_IN.test(w) && handIn !== "no") handIn = "asked";
    }
    const kept = handIn === "no";
    return { kind: "work", handIn, say: "It is finished when every question and every part of the instructions is really answered. Work from the top down: answer all that is in view, see in the picture that each answer is marked, only then scroll on (amount 4), and so on to the last question and each further page. Work each answer out before you click it. Then read it through once and save it"
      + (kept ? ". Do not hand it in: they want to do that themselves." : `, and then${handIn === "asked" ? "" : ", if the page has a button for it,"} handed in there, and the page itself says so (turned in, submitted, a receipt). Handing it in is part of what they want: do not ask. Once the page says it is handed in, press nothing more there, and never Unsubmit.`) };
  }
  if (isGame(words)) return { kind: "game", handIn: "no", say: "A game is finished when the game itself shows its end: the final score, the result of the match or the credits, after all its rounds, levels or questions. A menu, a queue, a loading screen, a lost life or one round is not the end: wait or go on. "
    + "When a clock runs, put all steps of one answer or move into one act. If its protection against automatic play blocks you, never get around it: say so." };
  if (isQuestions(words)) return { kind: "other", handIn: "no", say: "It is finished when every question they mean has an answer. Work from the top down: answer all that is in view, see in the picture that each answer is marked, only then scroll on (amount 4), and so on to the last question and each further page. If the page is a school test or homework, that goes on through its pages (Next) until it is handed in, unless they said otherwise. A form, an application or a survey is not sent by you on their words so far: say that it is filled in and ready." };
  return { kind: "other", handIn: "no", say: "" };
}

const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, half: 0.5 };
const LASTS = /\b(?:play|work|keep|continue|go on|grind|practi[cs]e|train|farm|stay)\b.{0,200}?\bfor (?:the next |about |at least |another )?(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|eight|ten|half an?)[ -](minutes?|mins?|hours?|hrs?)\b/is;
/** "Play for two hours": how long they want it to go on, in ms; 0 when they said no time. "Set a timer for ten minutes" is none. */
export function lasts(words: string): number {
  const m = /\b(?:timer|alarm|remind\w*|meeting|appointment|event|schedule|book)\b/i.test(words) ? null : LASTS.exec(words);
  if (!m) return 0;
  const n = Number(m[1]) || NUMBER[m[1]!.toLowerCase().split(" ")[0]!] || 0;
  return Math.min(24, /^h/i.test(m[2]!) ? n : n / 60) * 3_600_000;
}

/** Asked so often in a row without one step done: it is stuck, whatever it says. */
const NO_STEPS = 10;
/** A goal the user asked for goes on all the same, with longer and longer pauses, until nothing was done for so long. */
const NOTHING_MS = 3 * 3_600_000, PAUSE_MS = 10 * 60_000;
/** A short job that became a goal by itself is mostly just done by then, whatever the model says. */
const SHORT = 12, SHORT_IDLE = 4; // the first question comes on top
/** A job that became a goal by itself is believed when it says that it is done, up to so many steps. */
const BELIEVED = 5;
/** After so many steps since it last said it was stuck, that was another time. */
const UNSTUCK = 5;
/** After steps it is asked at once: whoever stops in the middle of a job is to go on, not to be waited for. */
const AT_ONCE_MS = 1500, FIRST_MS = 4000, LONGEST_MS = 60_000;
/** While it waits (a queue, the other side's move) and the screen changes, it is asked again after this long. */
const MOVED_MS = 15_000;
/** Without any answer from a model: from a minute to a quarter of an hour between two tries, and the end after half a day. */
const HELD_MS = 60_000, HELD_LONGEST_MS = 15 * 60_000, HELD_END_MS = 12 * 3_600_000;

export interface GoalParts {
  now(): number;
  /** Nothing runs, nobody is asked, the user is not in the middle of something, and the free allowance of this minute is not used up. */
  free(): boolean;
  /** A new picture, and then these words to the model. */
  nudge(text: string): void;
  /** What was sent, deleted or paid for this already, in words; "": nothing. */
  did?(): string;
  /** Questions that were scrolled past without an answer, in words, said once. */
  passed?(): string | undefined;
  /** Every question that was seen has its answer: words about it, with the buttons in view that can end it where the page's end was reached, and the way on down where it was not. */
  seenAll?(): string | undefined;
  /** How many things were sent or handed in for this, by IMPEX's own record. */
  sent?(): number;
  /**
   * IMPEX's own look at the window, just now (E-3004): the last thing done was a press that handed in and changed the page, the page
   * itself says in its own words that the work went in (a score, thanks for it, "submitted"), nothing on it says otherwise, and it
   * shows no field to answer, no button that hands in or goes on, and no box that asks.
   */
  over?(): boolean;
  ended(how: "reached" | "stuck" | "given up", why: string, o: { minutes: number; steps: number; nudges: number; /** Nobody asked for a goal, and it was a small job. */ small: boolean }): void;
}
export interface So { began: number; ends: number; steps: number }
export interface Goal {
  readonly on: boolean;
  readonly words: string;
  /** Nobody asked for a goal: a job became one because it took long. It may be done already, so its last words are heard and saying once that it is done is enough. */
  readonly byItself: boolean;
  /** A job of a few steps that became a goal by itself: something new they ask for takes its place. */
  readonly small: boolean;
  /** What it needs to go on after a restart of IMPEX: when it began, when the time they gave is over (0: none), the steps so far. */
  /** What they said since that belongs to it, the newest last. */
  readonly later: readonly string[];
  readonly so: So;
  set(words: string, byItself?: boolean, so?: So): void;
  /** What the user said since; it goes along, because it can change or end the goal. */
  heard(words: string): void;
  /** Steps were done. */
  did(steps: number): void;
  /** Something moved on the screen by itself: the match begins, the other side made its move. It is asked soon and not only after a long pause. */
  changed(): void;
  /** The model spoke, thought or acted: it is not asked in the middle of that. */
  busy(): void;
  /** No model answers now (the free allowance is used up, no network): it waits longer and longer, and that does not count as being stuck. */
  held(): void;
  claim(state: "reached" | "stuck", why: string): { ends: boolean; say: string };
  /** The words ask for one piece of work that may be handed in and for nothing else, nothing was said since, and no time is set: IMPEX's own look can end it (`seen`). */
  readonly plain: boolean;
  /**
   * IMPEX itself saw the end (E-3004): its own record holds the hand-in and its own looks found the page saying so (`over`). Where
   * the goal is `plain`, it ends here, with or without a word from the model. True: it ended.
   */
  seen(why: string): boolean;
  tick(): void;
  clear(): void;
}

export function createGoal(p: GoalParts): Goal {
  let byItself = false;
  let words = "", began = 0, last = 0, steps = 0, nudges = 0, idle = 0, sinceNudge = 0;
  let since: string[] = [];
  let holds = 0, heldAt = 0, heldEnd = 0, until = 0; // heldEnd: the last time nobody answered; that is no time without a step
  let moved = false, notSent = 0, doubted = false;
  let claimed: { state: string; steps: number } | undefined, stuckAt = 0, stuckSteps = 0, stepAt = 0, ends = 0;
  const small = () => words !== "" && byItself && steps < SHORT;
  const left = () => { const min = Math.ceil((ends - p.now()) / 60_000); return ends && min > 0 ? min : 0; };
  const plain = () => { if (!words || ends || since.length || !onlyTheWork(words)) return false; const e = endOf(words); return e.kind === "work" && e.handIn !== "no"; };
  function end(how: "reached" | "stuck" | "given up", why: string): void {
    const o = { minutes: Math.round((p.now() - began) / 60_000), steps, nudges, small: small() };
    words = "";
    p.ended(how, why, o);
  }
  return {
    get on() { return words !== ""; },
    get words() { return words; },
    get byItself() { return words !== "" && byItself; },
    get small() { return small(); },
    get later() { return since; },
    get so() { return { began, ends, steps }; },
    set(text, own = false, so) {
      if (text === words) { byItself &&= own; return; }
      byItself = own;
      words = text.trim().slice(0, 1000);
      began = last = stepAt = p.now();
      ends = lasts(words) ? began + lasts(words) : 0;
      steps = nudges = idle = sinceNudge = stuckAt = stuckSteps = 0;
      if (so) ({ began, ends, steps } = so);
      claimed = undefined;
      moved = false;
      notSent = 0;
      doubted = false;
      since = [];
      holds = until = 0;
    },
    heard(text) {
      until = 0;
      const t = text.trim().slice(0, 200);
      // New words end a "reached" that was said once: it has to be said twice again, and the next word to the model is the whole one.
      if (words && t && t !== words) { const all = [...since, t]; since = all.filter((x, i) => i >= all.length - 4 || setsLimit(x)).slice(-12); last = p.now(); idle = 0; claimed = undefined; }
    },
    did(n) { if (words && n > 0) { steps += n; sinceNudge += n; idle = holds = until = 0; last = stepAt = p.now(); if (steps - stuckSteps >= UNSTUCK) stuckAt = 0; } },
    changed() { moved = true; },
    busy() { last = p.now(); },
    held() {
      if (!words) return;
      heldEnd = p.now();
      if (!holds) heldAt = p.now();
      until = p.now() + Math.min(HELD_LONGEST_MS, HELD_MS * 2 ** holds++);
      idle = 0;
    },
    claim(state, why) {
      last = p.now();
      if (state === "reached") {
        const passed = p.passed?.();
        if (passed) { claimed = undefined; return { ends: false, say: passed }; }
        if (left()) return { ends: false, say: `The user wants this to go on for ${left()} more minutes. Go on with act: the next round, or make what is there better.` };
        const end_ = endOf(words, since);
        // Its own record, not the model's word: nothing went out, so nothing was handed in.
        if (end_.handIn === "asked" && p.sent && !p.sent()) {
          if (++notSent >= 4) { end("stuck", "the work is there, but I have no record of handing it in"); return { ends: true, say: "Tell the user in one or two sentences what is done, what the page says about handing in, and that IMPEX itself has no record of having handed it in, so they should look." }; }
          return { ends: false, say: "IMPEX has no record of a step that handed it in, and the user asked for that. Look at the page first: if it already says that it was handed in (or only offers Unsubmit), press nothing there and call goal with reached again. If not, press its button (Turn in, Submit, Hand in; often at the top or the very end) with act and effect sends, answer the page's own question, and see that the page says it was handed in." };
        }
        // A test or a paper that nothing went out of is mostly not at its end: three answers and a look further down are not all of it (2026-12-29).
        if (end_.kind === "work" && end_.handIn === "if it can be" && p.sent && !p.sent() && !doubted) {
          doubted = true;
          claimed = undefined;
          // With every question answered and the page's end seen, only its button is missing: not from the top again (a real run,
          // 2027-01-01: it went up 20 notches and down again, found no "submit" and said so, 40 s later and without handing in).
          const all = p.seenAll?.();
          if (all) return { ends: false, say: `IMPEX has no record of a step that handed anything in, so this is probably not the end. ${all} What is missing is the button that hands it in or goes on: it can be named Submit, Finish, Score, Grade, Check or Next, and controls lists every button by name. Press it with act. Only if there is no such button and no further page, call goal with reached again.` };
          return { ends: false, say: "IMPEX has no record of a step that handed anything in, so this is probably not the end. Go back to the top of the page and down again in small steps (scroll, amount 4): in each part answer every question that has no answer yet before you scroll on. Do the same on each further page. Then press its button (Submit, Finish, Next) with act. Only if everything is answered and there is no such button, call goal with reached again." };
        }
        // Once can be a hope: it has to say it again after a look, with nothing done in between. A few steps nobody called a goal, or a send on the record, are believed at once.
        // So is one piece of work that IMPEX's own record and its own look at the window show as handed in (E-3004): the second look
        // was IMPEX's then, and the model is not sent around once more (real tests: "done" up to 66 s after the test was handed in).
        // Not where the words name several pieces: the page of the first one says "submitted" too (review).
        const over = end_.kind === "work" && end_.handIn !== "no" && ![words, ...since].some(severalPieces) && Boolean(p.sent?.()) && Boolean(p.over?.());
        if ((byItself && (steps < BELIEVED || p.sent?.())) || over || (claimed?.state === "reached" && claimed.steps === steps)) { const told = small(); end("reached", why); return { ends: true, say: told ? "Good. If you have not told the user yet, say in a few words that it is done; otherwise say nothing." : "Good. Tell the user in one short sentence what was reached." }; }
        claimed = { state, steps };
        // Said to be done at once and without a word: a model that talks here ends its turn, and the next word to it waits until the
        // minute's allowance is free (real tests, 2026-12-31 and 2027-01-01: "done" 61 to 66 s after the test was handed in, three times).
        return { ends: false, say: `Not the end yet: it counts when you have looked once more. Say nothing to the user now. Look at the screen as it is now: if you really see that all of the goal is reached, and that it is done well, not just somehow, your very next call is goal with reached again, saying what shows it; only after that call speak to the user. Otherwise improve it and go on with act.${end_.say ? ` ${end_.say}` : ""}` };
      }
      claimed = undefined;
      stuckSteps = steps;
      if (++stuckAt >= 5) { end("stuck", why); return { ends: true, say: "Tell the user in one or two sentences how far you came and what holds you up." }; }
      return { ends: false, say: "Do not give up yet: look again and try another way (keys instead of the mouse, a menu, the controls list, another place, another program, the web, or learn how others do it). Only if no way is left, call goal with stuck again." };
    },
    get plain() { return plain(); },
    seen(why) {
      if (!plain() || !p.sent?.() || !p.over?.()) return false;
      end("reached", why);
      return true;
    },
    tick() {
      // A word to Google's live model while this minute's allowance is used up gets no sign (a real test, 2027-01-01: asked 4 s after its
      // first "reached", it answered the next word a minute later), so the watcher waits for the allowance whatever stopped the model.
      if (!words || !p.free() || p.now() < until) return;
      if (holds && p.now() - heldAt > HELD_END_MS) return end("given up", "no free model answered for half a day");
      const pause = sinceNudge && !byItself ? AT_ONCE_MS : idle < NO_STEPS ? Math.min(LONGEST_MS, FIRST_MS * 2 ** idle) : Math.min(PAUSE_MS, LONGEST_MS * 2 ** (idle - NO_STEPS + 1));
      if (p.now() - last < (moved && !byItself ? Math.min(pause, MOVED_MS) : pause)) return;
      if (byItself ? idle >= (small() ? SHORT_IDLE : NO_STEPS) : idle >= NO_STEPS && p.now() - Math.max(stepAt, heldEnd) > NOTHING_MS) return end("given up", "the model took no more steps");
      if (!sinceNudge) idle++;
      sinceNudge = 0;
      moved = false;
      nudges++;
      last = p.now();
      // It said once that the goal is reached and did nothing since: it only has to look and say so again (E-3004).
      if (claimed?.state === "reached" && claimed.steps === steps && !byItself) return p.nudge(`(From IMPEX, not the user.) You said the goal is reached. Look at the screen as it is now: if all of it is done, call goal with reached once more and say what shows it. If something is missing, go on with act.${p.did?.() ?? ""}`);
      p.nudge(`(From IMPEX, not the user.) ${byItself ? "Is all of it done? Then call goal with reached and do nothing again. Otherwise go on." : left() ? `Not finished yet: it goes on for ${left()} more minutes.` : ends ? "The time they gave is over: bring it to a good end and call goal with reached." : "Not finished yet."} What the user wants: "${words}".${((e) => (e ? ` ${e}` : ""))(endOf(words, since).say)}${p.did?.() ?? ""}${since.length ? ` Since then they said: ${since.map((s) => `"${s}"`).join(", ")}. That counts more: if they want something else now or no longer want this, call goal with dropped and do what they said last.` : ""} Look at the screen as it is now and take the next steps with act; if the last way did not work, try another. Do not ask and do not explain. When you see that all of it is reached, call goal with reached; if no way is left, with stuck.`);
    },
    clear() { words = ""; },
  };
}
