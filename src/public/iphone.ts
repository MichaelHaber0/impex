// The person's own iPhone, for every account of the public line (ADR-0345, on ADR-0316's shortcuts). Each account has a link
// of its own: its own code, its own shortcuts, its own waiting jobs, and jobs are texted to that account's chat only. A text
// to someone else goes only to a number the user typed, never after web pages or files were read in the same message.
// There is no owner's approval step here, so what a weak model does by itself is stopped by rules over the user's own words
// and over what was sent before (E-1509, E-1510); each refusal says what the user can answer to have it done.
import { createHash } from "node:crypto";
import { z } from "zod";
import { createPhoneLink, jobFor, PART_ABOUT, PARTS, phoneInput, type Job, type Part, type PhoneDo, type PhoneLink } from "../iphone/jobs.ts";
import { ADDRESSED, heForbidsOne, SEND_VERBS, wordsHeAllows } from "../shared/forbids.ts";
import { writtenNumber } from "../shared/phone-number.ts";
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
    /** What was sent to this account's phone lately, so that nothing goes twice. */
    sent: (account: string): SentStore => ({ read: () => o.state.get(account, "phone-sent"), write: (v) => o.state.set(account, "phone-sent", v) }),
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

type SentStore = { read(): unknown; write(value: unknown): void };
const sentSchema = z.array(z.object({ key: z.string(), at: z.number() })).catch([]);
/** Jobs that add something each time: the same one within two hours is a model reading the old request again (seen live with reminders). */
const ONCE = new Set(["text", "alarm", "reminder", "event", "note"]);
const SAME_MS = 2 * 3_600_000;
const AGAIN = /\b(?:again|resend|re-send|once more|one more time|another)\b/i;
const ASKS = /\b(?:texts?|txt|messages?|msg|sms|send|tell|let|ask|reply|answer|write|say|invite|remind|warn|again)\b/i;
const YES = /\b(?:please|yes|yep|yeah|yup|ok(?:ay)?|sure|go ahead|do it|si|ja|oui)\b|\bsí(?!\p{L})|👍|✅/iu;
const TEXTS: ReadonlySet<string> = new Set([...SEND_VERBS, ...ADDRESSED, "write", "do"]);
/** A request for a text, a number just typed, or a yes to a text IMPEX has shown; "please don't text him yet" is none of them (E-1747). */
const wantsText = (message: string, typed: boolean): boolean => ASKS.test(wordsHeAllows(message)) || (!heForbidsOne(message, TEXTS) && (typed || YES.test(message)));
/** The words that ask for each kind of thing. Text from outside starts nothing on the phone that the message itself does not ask for. */
const KIND: Record<PhoneDo["action"], RegExp> = {
  alarm: /\b(?:alarm|wake)/i, timer: /\b(?:timer|count ?down)/i, reminder: /\bremind/i, event: /\b(?:calendar|events?|appointments?|meetings?|schedule)\b/i, note: /\bnotes?\b/i,
  quiet: /\b(?:do not disturb|dnd|quiet|silence|focus)\b/i, volume: /\b(?:volume|louder|quieter)\b/i, brightness: /\b(?:bright|dim)/i, flashlight: /\b(?:flash ?light|torch)\b/i,
  power: /\blow power\b/i, battery: /\bbattery\b/i, where: /\b(?:where|location|address)\b/i, open: /\bopen\b/i,
};
const plain = (t: string | undefined) => (t ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || (t ?? "");
const jobKey = (j: Job) => createHash("sha256").update([j.action, j.action === "text" ? j.a!.replace(/\D/g, "").slice(-10) : plain(j.a), plain(j.b), plain(j.c)].join("\n")).digest("hex").slice(0, 24);

/** `said`: the user's own typed words, this message first and then the recent ones. */
export function phoneTools(o: { link: PhoneLink; web: WebTurn; said: readonly string[]; zone: () => string | undefined; now: () => number; sent: SentStore }) {
  const message = o.said[0] ?? "";
  const asked = wordsHeAllows(message.replace(/\bdo[ -]not[ -]disturb\b/gi, "dnd")); // without what the message says not to do (E-1747)
  /** One job to the phone and its answer. A job that adds something is written down before it goes, so no second try sends it again. */
  async function send(job: Job, what: string, signal: AbortSignal): Promise<ToolOutput> {
    const recent = () => sentSchema.parse(o.sent.read()).filter((x) => x.at > o.now() - SAME_MS).slice(-30);
    const key = jobKey(job), before = ONCE.has(job.action) ? recent().find((x) => x.key === key) : undefined;
    if (before && !AGAIN.test(message)) {
      const verb = job.action === "text" ? "send" : "set";
      throw new NotAttempted(`Nothing was sent: the same job (${what}) already went to the iPhone ${Math.max(1, Math.round((o.now() - before.at) / 60_000))} minute(s) ago. If the user wants it once more, ask them to say "${verb} it again".`);
    }
    if (ONCE.has(job.action)) o.sent.write([...recent().filter((x) => x.key !== key), { key, at: o.now() }]);
    let r: { result: string } | undefined;
    try { r = await o.link.run(job, signal); } catch (e) { if (ONCE.has(job.action)) o.sent.write(recent().filter((x) => x.key !== key)); throw e; } // it never went out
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
      if (o.web.tainted && !KIND[i.action].test(asked)) throw new NotAttempted("Nothing was sent to the iPhone: I read web pages, mail or files in this message, and in it the user did not ask for this. Ask them first.");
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
    async run({ to, message: words }, ctx) {
      if (o.web.tainted) throw new NotAttempted("Nothing was sent: in a message where I read web pages, mail or files I don't text anyone. Show the user the text and ask them to say \"send it\".");
      const number = writtenNumber(to, o.said);
      if (!number) throw new NotAttempted("Nothing was sent: that is not a number the user typed. Ask for the phone number.");
      if (!wantsText(message, Boolean(writtenNumber(to, [message])))) throw new NotAttempted("Nothing was sent: this message does not ask for a text. If one is wanted, show the user the words and ask them to say \"send it\".");
      ready("reach");
      return send({ part: "reach", action: "text", a: number, b: words }, `a text to ${number}`, ctx.signal);
    },
  };
  return { setup, act, text };
}
