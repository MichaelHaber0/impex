// The iPhone tools (ADR-0316). They exist only while his own iMessage line is paired: that line is the way to the phone.
import { z } from "zod";
import { currentTaskOrigin, whoseIdea } from "../brain/initiative.ts";
import { unconfirmedNumber, type Contact } from "../memory/contacts.ts";
import { localZone } from "../scheduler/time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { isNumber, sameNumber, writtenNumber } from "../shared/phone-number.ts";
import { jobFor, PART_ABOUT, PARTS, phoneInput, type Job, type Part, type PhoneDo, type PhoneLink } from "./jobs.ts";

export { jobFor } from "./jobs.ts";

export const IPHONE_GROUP = "iphone";
export const IPHONE_DESCRIPTION = "Michael's own iPhone: alarms, timers, reminders, notes, settings, battery, where it is, texts from his number";
export const IPHONE_TOOLS = ["iphone_setup", "iphone_do", "iphone_send_text"];

/**
 * The number a text goes to: one Michael wrote himself, or the only one saved for a contact. One that is saved but that he
 * never confirmed (E-1205: a page or a mail gave it, or IMPEX read it off a picture or made it up) never wins over the
 * number he has: `unconfirmed` when it is all there is, and he is asked. `outside`: it came from outside text.
 */
export function textRecipient(to: string, said: readonly string[], find: (name: string) => Contact | undefined): { number: string; name?: string; unconfirmed?: { id: string; outside: boolean } } {
  const plain = to.trim();
  if (isNumber(plain)) {
    if (writtenNumber(plain, said)) return { number: plain };
    throw new NotAttempted(`${plain} is not a number Michael wrote, so nothing was sent. Pass the contact's name instead, or ask him for the number.`);
  }
  const c = find(plain);
  if (!c || c.name.toLowerCase() !== plain.toLowerCase()) throw new NotAttempted(`There is no saved contact named exactly "${plain}", so nothing was sent. Look the person up in his contacts, or ask him for the number.`);
  const his = c.phones.filter((n) => !unconfirmedNumber(c, n));
  const numbers = his.length ? his : c.phones;
  if (numbers.length !== 1) throw new NotAttempted(`${c.name} has ${numbers.length ? "more than one phone number" : "no phone number"} saved, so nothing was sent. Ask him which number to use.`);
  return { number: numbers[0]!, name: c.name, ...(his.length ? {} : { unconfirmed: { id: c.id, outside: (c.outsidePhones ?? []).some((n) => sameNumber(n, numbers[0]!)) } }) };
}

export function iphoneTools(o: {
  link: PhoneLink;
  contact: (name: string) => Contact | undefined;
  /** He said yes to a text to this number of that contact, which he had not confirmed before. */
  confirmed?: (contactId: string, number: string) => void;
  now?: () => number; zone?: string;
}): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const now = o.now ?? Date.now;
  const zone = o.zone ?? localZone();
  async function send(job: Job, what: string, signal: AbortSignal): Promise<ToolOutput> {
    const r = await o.link.run(job, signal);
    if (r) return { text: r.result === "-" ? `The iPhone's shortcut ran and answered: ${what}.` : `The iPhone answered: ${r.result}` };
    const never = o.link.state(job.part) !== "works";
    // Worded as an unknown outcome on purpose (src/tools/outcome.ts): the text went out, and only the phone knows the rest.
    throw new Error(`Outcome unknown: the job (${what}) was texted to the iPhone and its shortcut has not answered. ${never
      ? `The "${job.part}" shortcut has never answered, so it is probably not finished: Michael should open it in Shortcuts, check that Confirm Before Run is off, and run it once.`
      : "The phone may be off, offline, restarted and not unlocked since, or showing a question."} Do not say it was done.`);
  }

  const setupInput = z.object({
    part: z.enum(PARTS).optional().describe(`${PARTS.map((p) => `${p}: ${PART_ABOUT[p]}`).join(". ")}. Default plan.`),
    test: z.boolean().optional().describe("true: he says he added it, so check that the phone answers."),
  }).strict();
  const setup: Tool<z.infer<typeof setupInput>> = {
    name: "iphone_setup",
    description: "Connect Michael's iPhone, with no computer: texts him words to paste into the Shortcuts app. One part at a time; start with plan. When he says it is added or says \"test my iPhone\", call it with test.",
    risk: "reversible", group: IPHONE_GROUP, input: setupInput,
    async run({ part, test }, ctx) {
      if (currentTaskOrigin()?.unattended) throw new NotAttempted("Only Michael's own message can set up his iPhone.");
      const which: Part = part ?? (test ? [...PARTS].reverse().find((p) => o.link.state(p) === "sent") ?? "plan" : PARTS.find((p) => o.link.state(p) === "none") ?? "plan");
      if (test) return send({ part: which, action: "ping" }, `a test of the "${which}" shortcut`, ctx.signal);
      await o.link.setUp(which);
      return { text: `Texted him the steps and the words to paste for "${which}" (${PART_ABOUT[which]}). Do not repeat them. It works only after he adds the shortcut and a test answers.` };
    },
  };

  const doIt: Tool<PhoneDo> = {
    name: "iphone_do",
    description: "Do one thing on Michael's iPhone through his shortcut, also while it is locked (except open). It cannot see the screen or tap inside other apps. If it is not set up, call iphone_setup. Say it is done only when the phone answered.",
    risk: "reversible", noReplay: true, group: IPHONE_GROUP, input: phoneInput,
    askWhenTainted: (i, { knownUrls }) => i.action === "open" && !knownUrls.has(i.url ?? ""),
    async run(i, ctx) {
      const job = jobFor(i, zone, now());
      if (["alarm", "timer", "reminder"].includes(i.action) && whoseIdea("schedule").by === "impex") throw new NotAttempted("Michael did not ask for this, so nothing was sent. Suggest it in your reply instead.");
      return send(job, [i.action, job.a, job.b, job.c].filter(Boolean).join(", "), ctx.signal);
    },
  };

  const textInput = z.object({
    to: z.string().min(1).max(100).describe("The exact name of a saved contact, or a phone number Michael wrote himself."),
    message: z.string().min(1).max(500),
  }).strict();
  const text: Tool<z.infer<typeof textInput>> = {
    name: "iphone_send_text",
    description: "Text someone from Michael's own number, through his iPhone. The person sees it as sent by him.",
    risk: "consequential", noReplay: true, group: IPHONE_GROUP, input: textInput,
    mustAsk({ to }) {
      if (isNumber(to.trim())) return undefined;
      let who: ReturnType<typeof textRecipient>;
      try { who = textRecipient(to, [], o.contact); } catch { return undefined; } // refused by the call itself, with the reason
      return who.unconfirmed ? `The number saved for ${who.name}, ${who.number}, ${who.unconfirmed.outside ? "was read on a web page, in a mail or in a file" : "did not come from you: IMPEX read it off a picture or made it up"}, and nobody confirmed that it is right.` : undefined;
    },
    async run({ to, message }, ctx) {
      const origin = currentTaskOrigin();
      const who = textRecipient(to, [...(origin?.said ?? []), ...(origin?.objective ? [origin.objective] : [])], o.contact);
      if (who.unconfirmed) o.confirmed?.(who.unconfirmed.id, who.number); // the call only runs after his yes to the question above
      return send({ part: "reach", action: "text", a: who.number, b: message }, `a text to ${who.name ?? who.number}`, ctx.signal);
    },
  };
  return [setup, doIt, text];
}
