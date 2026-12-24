// Pop-ups for Michael (ADR-0051): IMPEX asks him for something mid-task and waits. The window (PC and phone)
// shows each open question as a pop-up: a text answer, or "Done" after he did something himself, such as signing
// in on IMPEX's own browser. Passwords and codes are never typed into a pop-up: he types those into the site.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";

export interface Prompt { id: string; question: string; kind: "text" | "done"; placeholder?: string; at: string }

export interface Prompts {
  ask(p: { question: string; kind: "text" | "done"; placeholder?: string }, signal: AbortSignal, timeoutMs?: number): Promise<string | undefined>;
  open(): Prompt[];
  answer(id: string, text: string): boolean;
}

/** `read`: what is taken in of an answer he typed (his safeword goes out first, ADR-0404). */
export function createPrompts(onNew?: (p: Prompt) => void, read: (text: string) => string = (text) => text): Prompts {
  const pending = new Map<string, { p: Prompt; resolve: (t: string | undefined) => void }>();
  return {
    ask(q, signal, timeoutMs = 15 * 60_000) {
      const p: Prompt = { id: `p_${randomBytes(4).toString("hex")}`, question: q.question, kind: q.kind, ...(q.placeholder ? { placeholder: q.placeholder } : {}), at: new Date().toISOString() };
      return new Promise((resolve) => {
        const done = (t: string | undefined) => { clearTimeout(timer); signal.removeEventListener("abort", stop); pending.delete(p.id); resolve(t); };
        const stop = () => done(undefined);
        const timer = setTimeout(stop, timeoutMs);
        signal.addEventListener("abort", stop, { once: true });
        pending.set(p.id, { p, resolve: done });
        try { onNew?.(p); } catch { /* telling him is best effort */ }
      });
    },
    open: () => [...pending.values()].map((x) => x.p),
    answer(id, text) {
      const x = pending.get(id);
      if (!x) return false;
      x.resolve(read(text));
      return true;
    },
  };
}

export function promptTool(prompts: Prompts): Tool<any> {
  const input = z.object({
    question: z.string().min(3).max(500).describe("What you need, in one or two plain sentences."),
    kind: z.enum(["text", "done"]).describe("text: he types an answer (an email address, a choice, a name). done: he does something himself, e.g. signs in on your browser window, then presses Done."),
    placeholder: z.string().max(80).optional(),
  }).strict();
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
    async run(i, ctx) {
      if (i.kind === "text" && /password|passcode|pin\b|card number|cvv|one[- ]time code|2fa|verification code/i.test(i.question))
        throw new Error("Do not ask for secrets in a pop-up. Open the page in your browser and use kind 'done' so Michael types it into the site himself.");
      const answer = await prompts.ask(i, ctx.signal);
      if (answer === undefined) return "Michael did not answer in time (or the task was stopped). Continue without it, or tell him what you still need.";
      return i.kind === "done" ? `Michael pressed Done${answer && answer !== "done" ? ` and said: ${answer}` : ""}.` : `Michael answered: ${answer}`;
    },
  };
}
