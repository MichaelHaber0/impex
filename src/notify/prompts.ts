// Pop-ups for Michael (ADR-0051): IMPEX asks him for something mid-task and waits. The window (PC and phone)
// shows each open question as a pop-up: a text answer, or "Done" after he did something himself, such as signing
// in on IMPEX's own browser. Passwords and codes are never typed into a pop-up: he types those into the site.
//
// A question costs the task its time, so it waits only while somebody can answer (E-1407): a task started without a way to
// ask him, a closed window that no phone channel makes up for, and a question he already left unanswered in the same task
// get "nobody can answer now" at once, with what to do instead. A task from a chat asks in that chat (E-1410).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { bareWords, unwrapped } from "../shared/bare-words.ts";
import type { HisAnswer, Tool, ToolOutput } from "../tools/registry.ts";

export interface Prompt { id: string; question: string; kind: "text" | "done"; placeholder?: string; at: string }

/** What `ask` gives when nobody can have seen the question: there was nothing to wait for. */
export const NOBODY = Symbol("nobody can answer");

export interface Prompts {
  /**
   * Shows the question and waits. undefined: he did not answer in time, or the task was stopped. `here`: the chat the task runs in
   * asks him too, and says itself when the time is over (he may have asked for a moment).
   */
  ask(p: { question: string; kind: "text" | "done"; placeholder?: string }, signal: AbortSignal, here?: (signal: AbortSignal) => Promise<HisAnswer | undefined>): Promise<HisAnswer | typeof NOBODY | undefined>;
  open(): Prompt[];
  answer(id: string, text: string): boolean;
}

export interface PromptsOptions {
  /** Tells him that a question waits, where he is. False: no window shows it and no channel took it. */
  reach(p: Prompt): Promise<boolean>;
  /** How long a question waits for him (default 15 minutes). */
  waitMs?: number;
  /** What is taken in of an answer he typed (his safeword goes out first, ADR-0404). */
  read?(text: string): string;
}

export function createPrompts(o: PromptsOptions): Prompts {
  const pending = new Map<string, { p: Prompt; resolve: (a: HisAnswer | undefined) => void }>();
  return {
    ask(q, signal, here) {
      const p: Prompt = { id: `p_${randomBytes(4).toString("hex")}`, question: q.question, kind: q.kind, ...(q.placeholder ? { placeholder: q.placeholder } : {}), at: new Date().toISOString() };
      return new Promise((resolve) => {
        const over = new AbortController(); // answered in one place: the other stops asking
        const done = (t: HisAnswer | typeof NOBODY | undefined) => {
          if (!pending.delete(p.id)) return;
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          over.abort();
          resolve(t);
        };
        const stop = () => done(undefined);
        let timer: ReturnType<typeof setTimeout> | undefined;
        pending.set(p.id, { p, resolve: done });
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        const elsewhere = () => {
          if (!pending.has(p.id)) return; // answered or stopped meanwhile
          timer = setTimeout(stop, o.waitMs ?? 15 * 60_000);
          o.reach(p).then((seen) => { if (!seen) done(NOBODY); }, () => done(NOBODY));
        };
        if (here) here(AbortSignal.any([signal, over.signal])).then(done, elsewhere); // the chat could not send it: the window or another channel may
        else elsewhere();
      });
    },
    open: () => [...pending.values()].map((x) => x.p),
    answer(id, text) {
      const x = pending.get(id);
      if (!x) return false;
      x.resolve({ text: o.read ? o.read(text) : text });
      return true;
    },
  };
}

// Only words that say so mean that he did it: "can't", "it says wrong password" and "what do you mean?" all came back as
// "Michael did it" (E-1410). What is neither a yes nor a no is passed on as he wrote it.
const NOT_DONE = /^\W*(?:no|nope|nah|not|can(?:['’]?t|not)|could ?n(?:o|['’])?t|did ?n(?:o|['’])?t|do ?n(?:o|['’])?t|does ?n(?:o|['’])?t|won['’]?t|(?:i|we) (?:can(?:['’]?t|not| not)|could ?n['’]?t|did ?n['’]?t|do ?n['’]?t|won['’]?t)|unable|later|skip|nein|לא|michael (?:could not|chose not))(?![\p{L}\p{N}])/iu;
const DID = /^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|sure|all|now|it['’]?s|i['’]?m|i am|i have|i['’]?ve|just)[\s,.!]+)*(?:done|did(?: it| that)?|i did(?: it| that)?|finished|completed?|ready|all set|set|signed in|signed[- ]?on|logged in|logged[- ]?on|in(?: now)?(?=[\s,.!]*$|[,.!])|yes|yep|yeah|yup|ok(?:ay)?|sure|כן|בוצע|עשיתי|סיימתי|התחברתי|מוכן|מוכנה)(?![\p{L}\p{N}])/iu;
const TROUBLE = /\?|\b(?:not|no|never|but|however|except|wrong|errors?|fail(?:s|ed|ing)?|problems?|stuck|locked|blocked|expired|unable|which|where|what|how|why|try(?:ing)?|tried|almost|nearly|before|later|soon|will|when|until|wait|half|part(?:ly|ially)?|first)\b|n['’]t\b|לא|שגיאה/iu;
/** Whether his answer says that he did what he was asked to do. */
const didIt = (said: string): "yes" | "no" | "unclear" => {
  const words = said.trim();
  if (NOT_DONE.test(words)) return "no";
  return /^[\s]*(?:👍|✅|👌|☑️|✔️)/u.test(words) || (DID.test(words) && !TROUBLE.test(words)) ? "yes" : "unclear";
};

/** His answer without the wrapping of the channel; what an inline reply is about stays when it is not this question. */
function ownAnswer(text: string, question: string): string {
  const { words, replyTo } = unwrapped(text), start = question.trim().slice(0, 40);
  return replyTo.every((q) => q.trim().startsWith(start)) ? words.trim() : text.trim();
}

export function promptTool(prompts: Prompts): Tool<any> {
  const input = z.object({
    question: z.string().min(3).max(500).describe("What you need, in one or two plain sentences."),
    kind: z.enum(["text", "done"]).describe("text: he types an answer (an email address, a choice, a name). done: he does something himself, e.g. signs in on your browser window, then presses Done."),
    placeholder: z.string().max(80).optional(),
  }).strict();
  /** Tasks in which he left a question unanswered: a second one would cost the same wait again. */
  const silent = new WeakSet<object>();
  const nobody = (kind: "text" | "done", why: string) => `Nobody can answer now: ${why}. Do not ask again in this task. ` + (kind === "done"
    ? "Do everything that works without it, and say in your final answer what he has to do himself and why."
    : "Choose the most sensible answer yourself and go on; leave out, or mark as an example, what only he knows (a price, an address, a name). Say in your final answer what you assumed.");
  return {
    name: "ask_michael",
    timeoutMs: 0, // its own 15-minute wait ends with "did not answer in time", not an error
    description:
      "Pop up a question for Michael on his PC and phone and wait for his answer (up to 15 minutes). Use kind 'done' when he must act himself, " +
      "above all to sign in: open the sign-in page in your browser first, then ask him to sign in there and press Done; afterwards you are signed in and can continue. " +
      "Never ask for a password, card number or one-time code in the pop-up: he types those into the site himself.",
    risk: "read_only",
    input,
    // A text question waits for his answer; "done" asks him to act himself (a sign-in), which only he can do.
    asksMichael: (i: z.infer<typeof input>) => (i.kind === "text" ? i.question : undefined),
    async run(i: z.infer<typeof input>, ctx) {
      if (i.kind === "text" && /password|passcode|pin\b|card number|cvv|one[- ]time code|2fa|verification code/i.test(i.question))
        throw new Error("Do not ask for secrets in a pop-up. Open the page in your browser and use kind 'done' so Michael types it into the site himself.");
      const task = currentTaskOrigin();
      if (ctx.canAsk === false) return nobody(i.kind, "this task was started without a way to ask Michael");
      if (task && silent.has(task)) return nobody(i.kind, "he did not answer the question before this one");
      const answer = await prompts.ask(i, ctx.signal, ctx.ask && ((signal) => ctx.ask!({ question: i.question, kind: i.kind }, signal)));
      if (answer === NOBODY) return nobody(i.kind, "the IMPEX window is closed and no message about it got through to him");
      const refused = answer && /^\(Michael chose not to answer now\)$/.test(answer.text);
      if (answer === undefined || refused) {
        if (task) silent.add(task);
        return `${refused ? "Michael chose not to answer now." : "Michael did not answer in time (or the task was stopped)."} Do not ask again in this task: go on without it, and say in your final answer what you assumed or still need.`;
      }
      const give = (text: string): string | ToolOutput => (answer.images?.length ? { text, images: answer.images } : text);
      if (i.kind === "text") return give(`Michael answered: ${ownAnswer(answer.text, i.question)}`);
      const said = bareWords(answer.text).trim(), did = didIt(said);
      const full = (s: string): string => (/[.!?\u2026]$/.test(s) ? s : `${s}.`);
      if (did === "no") return `Michael did not do it: ${full(said)} Go on without it, and say in your final answer what is still open.`;
      if (did === "yes") return full(`Michael did it${said.toLowerCase() !== "done" ? `, and said: ${said}` : ""}`);
      return give(`Michael wrote: ${said}\nThat does not say that he did it. If he asks something or needs help, answer it by asking once more, with what he needs to know; else look whether it is done now, and if not go on without it and say in your final answer what is still open.`);
    },
  };
}
