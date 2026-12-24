// The person's own iPhone, for every account of the public line (ADR-0345, on ADR-0316's shortcuts). Each account has a link
// of its own: its own code, its own shortcuts, its own waiting jobs, and jobs are texted to that account's chat only. A text
// to someone else goes only to a number the user typed, never after web pages or files were read in the same message.
import { z } from "zod";
import { createPhoneLink, jobFor, PART_ABOUT, PARTS, phoneInput, writtenNumber, type Job, type Part, type PhoneDo, type PhoneLink } from "../iphone/jobs.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { AccountState } from "./account-state.ts";
import { aside } from "./closing.ts";
import type { WebTurn } from "./web.ts";

export const PHONE_TOOLS = ["iphone_setup", "iphone_do", "iphone_send_text"] as const;

export type Phones = ReturnType<typeof createPhones>;

/** `send` texts the account's own chat exactly these words; it throws when the account has none. */
export function createPhones(o: { state: AccountState; send: (account: string, text: string) => Promise<void>; now?: () => number; waitMs?: number }) {
  const links = new Map<string, PhoneLink>();
  const linkOf = (account: string): PhoneLink => {
    let l = links.get(account);
    if (!l) {
      l = createPhoneLink({
        store: { read: () => o.state.get(account, "iphone"), write: (v) => o.state.set(account, "iphone", v) },
        send: (text) => o.send(account, text), ...(o.now ? { now: o.now } : {}), ...(o.waitMs ? { waitMs: o.waitMs } : {}),
      });
      links.set(account, l);
    }
    return l;
  };
  return {
    of: linkOf,
    /** An incoming text of this account: true when it is its shortcut's answer, which is never a request. */
    take(account: string, text: string): boolean {
      if (!/^\s*iPhone done /i.test(text) || o.state.get(account, "iphone") === undefined) return false;
      return linkOf(account).take(text);
    },
    forget(account: string) { links.delete(account); },
  };
}

/** What the model is told about this person's phone (E-1442): without it, it offered texts "from your number" to people who have not connected one. */
export function phoneLine(link: Pick<PhoneLink, "state">): string {
  const on = PARTS.filter((p) => link.state(p) === "works"), off = PARTS.filter((p) => !on.includes(p));
  if (!on.length) return "The user's own iPhone is not connected, so you cannot set an alarm or timer on it, use its calendar, change its settings or text anyone from their number. "
    + "Asked for a timer, an alarm or to be woken, do not ask first: set_reminder, and say that it comes as a text in this chat, not as a ringing alarm. For the rest offer to connect the phone (iphone_setup, needs iOS 27 with Apple Intelligence). ";
  return `The user's iPhone is connected for ${on.map((p) => PART_ABOUT[p]).join("; ")} (iphone_do${on.includes("reach") ? ", iphone_send_text to a number the user typed" : ""})${off.length ? `, not yet for ${off.map((p) => PART_ABOUT[p]).join("; ")} (iphone_setup)` : ""}. Say one of these is done only when the tool says the phone answered. `;
}

/** What cannot work until its shortcut was sent to the phone (E-1610): offered, a model tried it first and then asked the person which way they want it. */
export function notConnected(link: Pick<PhoneLink, "state">): Set<string> {
  return new Set([...(PARTS.every((p) => link.state(p) === "none") ? ["iphone_do"] : []), ...(link.state("reach") === "none" ? ["iphone_send_text"] : [])]);
}

/** Whether a shortcut of IMPEX's own was sent to this phone: then "the shortcut" can be that one (ADR-0384). */
export const hasOwnShortcut = (link: Pick<PhoneLink, "state">): boolean => PARTS.some((p) => link.state(p) !== "none");

const setupInput = z.object({
  part: z.enum(PARTS).optional().describe(`${PARTS.map((p) => `${p}: ${PART_ABOUT[p]}`).join(". ")}. Default plan.`),
  test: z.boolean().optional().describe("true: the user says it is added, so check that the phone answers."),
}).strict();
const textInput = z.object({
  to: z.string().min(7).max(25).describe("The phone number, exactly as the user typed it."),
  message: z.string().min(1).max(500),
}).strict();

/** `said`: the user's own typed words, this message and the recent ones. */
export function phoneTools(o: { link: PhoneLink; web: WebTurn; said: readonly string[]; zone: () => string | undefined; now: () => number }) {
  async function send(job: Job, what: string, signal: AbortSignal): Promise<ToolOutput> {
    const r = await o.link.run(job, signal);
    if (r) {
      o.web.addPrivate(r.result); // where the phone is must not leave in a later search
      return { text: r.result === "-" ? `The iPhone's shortcut ran and answered: ${what}.` : `The iPhone answered: ${r.result}` };
    }
    throw new Error(`Outcome unknown: the job (${what}) was texted to the iPhone and its shortcut has not answered. ${o.link.state(job.part) !== "works"
      ? `The "${job.part}" shortcut has never answered, so it is probably not finished: the user should open it in Shortcuts, check that Confirm Before Run is off, and run it once.`
      : "The phone may be off, offline, restarted and not unlocked since, or showing a question."} Do not say it was done.`);
  }
  const ready = (part: Part) => {
    if (o.link.state(part) === "none") throw new NotAttempted(`The user's iPhone is not connected for ${PART_ABOUT[part]} yet, so nothing was done. Call iphone_setup with part "${part}" (needs iOS 27 with Apple Intelligence); for a plain reminder, set_reminder works without it.`);
  };

  const setup: Tool<z.infer<typeof setupInput>> = {
    name: "iphone_setup",
    description: "Connect the user's iPhone: texts them words to paste into the Shortcuts app. One part at a time; start with plan. When they say it is added or \"test my iPhone\", call it with test.",
    risk: "reversible", input: setupInput,
    async run({ part, test }, ctx) {
      const which: Part = part ?? (test ? [...PARTS].reverse().find((p) => o.link.state(p) === "sent") ?? "plan" : PARTS.find((p) => o.link.state(p) === "none") ?? "plan");
      if (test) { ready(which); return send({ part: which, action: "ping" }, `a test of the "${which}" shortcut`, ctx.signal); }
      await o.link.setUp(which);
      return { text: `The steps and the words to paste for ${PART_ABOUT[which]} are in this chat.\n${aside(`part "${which}". Do not repeat them. It works only after they add the shortcut and a test answers.`)}` };
    },
  };

  const act: Tool<PhoneDo> = {
    name: "iphone_do",
    description: "Do one thing on the user's own iPhone through their shortcut. It cannot see the screen or tap inside apps. Say it is done only when the phone answered.",
    risk: "reversible", noReplay: true, input: phoneInput,
    async run(i, ctx) {
      const zone = o.zone();
      if (!zone && (i.action === "reminder" || i.action === "event")) throw new NotAttempted("The user's time zone is not known, so nothing was sent. Ask which city they are in and call set_timezone first.");
      if (i.action === "open") {
        let href = "";
        try { href = new URL(i.url ?? "").href; } catch { /* refused below */ }
        if (!o.web.vouched.has(href)) throw new NotAttempted("I only open links that the user wrote or a web_search returned.");
      }
      const job = jobFor(i, zone ?? "UTC", o.now());
      ready(job.part);
      return send(job, [i.action, job.a, job.b, job.c].filter(Boolean).join(", "), ctx.signal);
    },
  };

  const text: Tool<z.infer<typeof textInput>> = {
    name: "iphone_send_text",
    description: "Text someone from the user's own number, through their iPhone, when they ask for it. The person sees it as sent by the user.",
    risk: "consequential", noReplay: true, input: textInput,
    async run({ to, message }, ctx) {
      if (o.web.tainted) throw new NotAttempted("Nothing was sent: in a message where I read web pages, mail or files I don't text anyone. Show the user the text and ask them to say \"send it\".");
      const number = writtenNumber(to, o.said);
      if (!number) throw new NotAttempted("Nothing was sent: that is not a number the user typed. Ask for the phone number.");
      ready("reach");
      return send({ part: "reach", action: "text", a: number, b: message }, `a text to ${number}`, ctx.signal);
    },
  };
  return { setup, act, text };
}
