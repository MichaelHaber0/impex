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
import type { Tool } from "../tools/registry.ts";

export interface Prompt { id: string; question: string; kind: "text" | "done"; placeholder?: string; at: string }

/** What `ask` gives when nobody can have seen the question: there was nothing to wait for. */
export const NOBODY = Symbol("nobody can answer");

export interface Prompts {
  /** Shows the question and waits. undefined: he did not answer in time, or the task was stopped. `here`: the chat the task runs in asks him too. */
  ask(p: { question: string; kind: "text" | "done"; placeholder?: string }, signal: AbortSignal, here?: (signal: AbortSignal) => Promise<string | undefined>): Promise<string | typeof NOBODY | undefined>;
  open(): Prompt[];
  answer(id: string, text: string): boolean;
}

export interface PromptsOptions {
  /** Tells him that a question waits, where he is. False: no window shows it and no channel took it. */
  reach(p: Prompt): Promise<boolean>;
  /** How long a question waits for him (default 15 minutes). */
  waitMs?: number;
}

export function createPrompts(o: PromptsOptions): Prompts {
  const pending = new Map<string, { p: Prompt; resolve: (t: string | undefined) => void }>();
  return {
    ask(q, signal, here) {
      const p: Prompt = { id: `p_${randomBytes(4).toString("hex")}`, question: q.question, kind: q.kind, ...(q.placeholder ? { placeholder: q.placeholder } : {}), at: new Date().toISOString() };
      return new Promise((resolve) => {
        const over = new AbortController(); // answered in one place: the other stops asking
        const done = (t: string | typeof NOBODY | undefined) => {
          if (!pending.delete(p.id)) return;
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          over.abort();
          resolve(t);
        };
        const stop = () => done(undefined);
        const timer = setTimeout(stop, o.waitMs ?? 15 * 60_000);
        pending.set(p.id, { p, resolve: done });
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        if (here) here(AbortSignal.any([signal, over.signal])).then(done, () => done(NOBODY));
        else o.reach(p).then((seen) => { if (!seen) done(NOBODY); }, () => done(NOBODY));
      });
    },
    open: () => [...pending.values()].map((x) => x.p),
    answer(id, text) {
      const x = pending.get(id);
      if (!x) return false;
      x.resolve(text);
      return true;
    },
  };
}

const NOT_DONE = /^\W*(?:no\b|not\b|can'?t|cannot|could ?n[o']t|didn'?t|don'?t|won'?t|later|skip|michael (?:could not|chose not))/i;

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
      if (answer === undefined) {
        if (task) silent.add(task);
        return "Michael did not answer in time (or the task was stopped). Do not ask again in this task: go on without it, and say in your final answer what you assumed or still need.";
      }
      if (i.kind === "text") return `Michael answered: ${answer}`;
      if (NOT_DONE.test(answer)) return `Michael did not do it: ${answer}. Go on without it, and say in your final answer what is still open.`;
      return `Michael did it${answer && answer.trim().toLowerCase() !== "done" ? `, and said: ${answer}` : ""}.`;
    },
  };
}
