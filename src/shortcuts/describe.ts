// Says a shortcut in plain words (ADR-0384): the lines to paste into Apple's own builder ("Describe a Shortcut", iOS 27 with
// Apple Intelligence), and what the person reads when it is ready. Both come from the checked steps, never from the model.
import { label, onlyRef, refs, type Ref } from "./build.ts";
import { hostsOf } from "./check.ts";
import { takesAlong } from "./goes.ts";
import type { Plan } from "./plan.ts";
import { howToStart, startWords, type Start } from "./starts.ts";
import { KINDS, type Step, type Words } from "./steps.ts";

const SHARED: Record<string, string> = { link: "the shared link", text: "the shared text", photo: "the shared photo", file: "the shared file" };
const NOW: Record<string, string> = { time: "the time now", date: "today's date", short_date: "today's date", weekday: "today's weekday", hour: "the hour now", month: "this month", year: "this year", day: "the day of the month" };

const wordsFor = (start: Start): Words => {
  const spoken = (r: Ref): string => {
    const detail = r.detail?.replace(/_/g, " ");
    if (r.name === "now" || r.name === "today") return r.detail ? NOW[r.detail] ?? `today's ${detail}` : r.name === "now" ? "the date and time now" : "today's date";
    const own = { input: SHARED[start.what ?? ""] ?? "what was shared", clipboard: "the clipboard", item: "the item", index: "the number of the round" }[r.name] ?? label(r.name);
    return detail ? `${own}'s ${detail}` : own;
  };
  const filled = (text: string, wrap: (name: string) => string) => {
    let out = "";
    let from = 0;
    for (const r of refs(text)) { out += text.slice(from, r.at) + wrap(spoken(r)); from = r.at + r.length; }
    return out + text.slice(from);
  };
  const quoted = (text: string | undefined) => (onlyRef(text) ? spoken(onlyRef(text)!) : `"${filled(text ?? "", (name) => `[${name}]`)}"`);
  return {
    v: (value) => (refs(value).length && !onlyRef(value) ? quoted(value) : filled(value ?? "", (name) => name)),
    q: quoted,
    sum: (value) => filled(value ?? "", (name) => name),
    keep: (s: Step) => (s.save_as ? ` and call it ${label(s.save_as)}` : ""),
  };
};

const OPENS = new Set(["if", "menu", "repeat", "for_each"]);
/** One line per step; steps inside an If, a menu or a loop are set in under it. */
export function stepsInWords(plan: Pick<Plan, "steps" | "start">): string[] {
  const w = wordsFor(plan.start);
  const lines: string[] = [];
  const open: string[] = [];
  let closed: string | undefined;
  for (const s of plan.steps) {
    if (s.do === "end") { closed = open.pop(); continue; }
    const heads = OPENS.has(s.do) || s.do === "else" || s.do === "case";
    const depth = open.reduce((n, kind) => n + (kind === "menu" ? 2 : 1), 0) - (s.do === "else" || s.do === "case" ? 1 : 0);
    const say = KINDS[s.do]!.say(s, w);
    const then = !closed || s.do === "else" || s.do === "case" ? "" : closed === "if" || closed === "menu" ? "After that, in every case: " : "After the last round: ";
    lines.push(`${"  ".repeat(Math.max(0, depth))}${then}${then ? say[0]!.toLowerCase() + say.slice(1) : say}${heads ? ":" : /[.?!]"$/.test(say) ? "" : "."}`);
    if (OPENS.has(s.do)) open.push(s.do);
    closed = undefined;
  }
  return lines;
}

/** What to paste into "Describe a Shortcut": how it starts first, then one short sentence per step, as Apple's guide asks. */
export function describePrompt(plan: Plan): string {
  const starts = startWords(plan.start);
  return [`Make a shortcut named "${plan.name}".${starts ? ` ${starts}, do this without asking first:` : ""}`, ...stepsInWords(plan)].join("\n");
}

/** So many steps are said one by one. */
const SAID = 12;
/**
 * What the person reads. `file`: the shortcut goes with the message; otherwise the words to paste do, after `why` there is no file.
 * What goes where and what is deleted is read from the steps, because the description is only the model's word; `outside`: it had
 * read text of others before, which may have put that word into its mouth, so every step is said.
 */
export function readyCard(plan: Plan, file: boolean, why = "", outside = false): string {
  const lines = [`${plan.name}: ${plan.description}`];
  if (file) {
    lines.push("Tap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.)");
    if (plan.asks.length === 1) lines.push(`While adding it, ${plan.asks[0]}.`);
    else if (plan.asks.length) lines.push(`While adding it: ${plan.asks.map((a, i) => `${i + 1}) ${a}`).join("; ")}.`);
  // A block to copy: a chat sends it as a message of its own (src/shared/reply-files.ts).
  } else lines.push(...(why ? [why] : []), 'Open Shortcuts on your iPhone, tap +, choose "Describe a Shortcut" and paste this:', "```copy", describePrompt(plan), "```", "That needs an iPhone 15 Pro or newer with Apple Intelligence.");
  const hosts = hostsOf(plan.steps);
  if (hosts.length) lines.push(`It loads data from ${hosts.join(" and ")}. Your iPhone asks the first time: allow it.`);
  for (const [what, host] of takesAlong(plan.steps)) lines.push(`It sends ${what} to ${host}.`);
  if (plan.steps.some((s) => s.do === "delete_photos") && !/\b(?:delet|remov|eras)/i.test(plan.description)) lines.push("It deletes photos.");
  if (outside && file) { const says = stepsInWords(plan); lines.push("What it does, step by step:", ...says.slice(0, SAID), ...(says.length > SAID ? [`and ${says.length - SAID} more steps.`] : [])); }
  return [...lines, ...howToStart(plan.start, plan.name), ...plan.limits].join("\n");
}
