// The iPhone tools (ADR-0316). They exist only while his own iMessage line is paired: that line is the way to the phone.
import { z } from "zod";
import { currentTaskOrigin, whoseIdea } from "../brain/initiative.ts";
import type { Contact } from "../memory/contacts.ts";
import { localZone } from "../scheduler/time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { PART_ABOUT, PARTS, phoneClock, phoneDate, type Job, type Part, type PhoneLink } from "./jobs.ts";

export const IPHONE_GROUP = "iphone";
export const IPHONE_DESCRIPTION = "Michael's own iPhone: alarms, timers, reminders, notes, settings, battery, where it is, texts from his number";
export const IPHONE_TOOLS = ["iphone_setup", "iphone_do", "iphone_send_text"];

const ON_OFF = z.enum(["on", "off"]);
const digits = (s: string) => s.replace(/\D/g, "");

/** The number a text goes to: one Michael wrote himself, or the only one saved for a contact. Never one a model or a page came up with. */
export function textRecipient(to: string, said: readonly string[], find: (name: string) => Contact | undefined): { number: string; name?: string } {
  const plain = to.trim();
  if (/^\+?[\d\s().-]{7,20}$/.test(plain) && digits(plain).length >= 7) {
    const d = digits(plain);
    const same = (other: string) => { const x = digits(other); return x.length >= 7 && (x === d || (x.length === 10 && d === `1${x}`) || (d.length === 10 && x === `1${d}`)); };
    if (said.some((t) => (t.match(/\+?\d[\d\s().-]{5,}\d/g) ?? []).some(same))) return { number: plain };
    throw new NotAttempted(`${plain} is not a number Michael wrote, so nothing was sent. Pass the contact's name instead, or ask him for the number.`);
  }
  const c = find(plain);
  if (!c || c.name.toLowerCase() !== plain.toLowerCase()) throw new NotAttempted(`There is no saved contact named exactly "${plain}", so nothing was sent. Look the person up in his contacts, or ask him for the number.`);
  if (c.phones.length !== 1) throw new NotAttempted(`${c.name} has ${c.phones.length ? "more than one phone number" : "no phone number"} saved, so nothing was sent. Ask him which number to use.`);
  return { number: c.phones[0]!, name: c.name };
}

/** A link the phone may open: a web page and nothing else (an app link could start an action in that app). */
function phoneUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new NotAttempted(`"${raw}" is not a full address. It must start with https://.`); }
  if (u.protocol !== "https:" || u.username || u.password) throw new NotAttempted("Only an https:// address can be opened on the iPhone.");
  return u.href;
}

const input = z.object({
  action: z.enum(["alarm", "timer", "reminder", "event", "note", "quiet", "volume", "brightness", "flashlight", "power", "battery", "where", "open"])
    .describe("quiet: Do Not Disturb. power: Low Power Mode. where: the phone's address now."),
  text: z.string().min(1).max(500).optional().describe("The alarm's label, the reminder's or event's title, or the note."),
  at: z.string().max(20).optional().describe("His local time. alarm: HH:MM. reminder, event: YYYY-MM-DD HH:MM."),
  until: z.string().max(20).optional().describe("event: when it ends, YYYY-MM-DD HH:MM."),
  minutes: z.number().int().min(1).max(1440).optional().describe("timer"),
  percent: z.number().int().min(0).max(100).optional().describe("volume, brightness"),
  turn: ON_OFF.optional().describe("quiet, flashlight, power"),
  url: z.string().max(1500).optional().describe("open: an https address. The phone must be unlocked."),
}).strict();
type Do = z.infer<typeof input>;

/** What Michael asks for in one call, as the lines the shortcut reads. */
export function jobFor(i: Do, zone: string, now: number): Job {
  const need = <K extends keyof Do>(key: K): NonNullable<Do[K]> => {
    if (i[key] === undefined) throw new NotAttempted(`"${i.action}" needs "${key}".`);
    return i[key] as NonNullable<Do[K]>;
  };
  switch (i.action) {
    case "alarm": return { part: "plan", action: "alarm", a: phoneClock(need("at")), b: i.text ?? "Alarm" };
    case "timer": return { part: "plan", action: "timer", a: String(need("minutes")) };
    case "reminder": return { part: "plan", action: "reminder", a: need("text"), b: phoneDate(need("at"), zone, now) };
    case "event": {
      const from = need("at"), to = need("until");
      const job: Job = { part: "plan", action: "event", a: need("text"), b: phoneDate(from, zone, now), c: phoneDate(to, zone, now) };
      if (to.replace("T", " ") <= from.replace("T", " ")) throw new NotAttempted("The event must end after it starts.");
      return job;
    }
    case "note": return { part: "plan", action: "note", a: need("text") };
    case "volume": case "brightness": return { part: "device", action: i.action, a: String(need("percent")) };
    case "quiet": case "flashlight": case "power": return { part: "device", action: i.action, a: need("turn") };
    case "battery": case "where": return { part: "device", action: i.action };
    case "open": return { part: "reach", action: "open", a: phoneUrl(need("url")) };
  }
}

export function iphoneTools(o: { link: PhoneLink; contact: (name: string) => Contact | undefined; now?: () => number; zone?: string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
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

  const doIt: Tool<Do> = {
    name: "iphone_do",
    description: "Do one thing on Michael's iPhone through his shortcut, also while it is locked (except open). It cannot see the screen or tap inside other apps. If it is not set up, call iphone_setup. Say it is done only when the phone answered.",
    risk: "reversible", noReplay: true, group: IPHONE_GROUP, input,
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
    async run({ to, message }, ctx) {
      const origin = currentTaskOrigin();
      const who = textRecipient(to, [...(origin?.said ?? []), ...(origin?.objective ? [origin.objective] : [])], o.contact);
      return send({ part: "reach", action: "text", a: who.number, b: message }, `a text to ${who.name ?? who.number}`, ctx.signal);
    },
  };
  return [setup, doIt, text];
}
