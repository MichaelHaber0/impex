import type { Goal, GoalStore } from "./store.ts";
import { withoutPaid } from "./tools.ts";
import { showsKept } from "../models/private-data.ts";

// What IMPEX tells him to say about a goal ("resume goal g_1a2b3c4d", "cancel this goal"), carried out at once and without a model
// (E-1799). It is said most when every free model is at its limit; and a model that was asked went on to do the goal's work in the chat.
const WORDS = /^["'“”‘’`\s]*(?:please\s+)?(resume|continue|pause|cancel)\s+(?:all\s+(?:(?:the|my|of my)\s+)?(goals)|(?:(?:the|this|that|my)\s+)?goal(?:\s+(g_[0-9a-f]{8}))?|(g_[0-9a-f]{8}))["'“”‘’`\s.!]*$/i;
const FAILED_FOR = 7 * 86_400_000; // a goal that failed longer ago than this is history, not one that waits

const running = (g: Goal) => g.status === "active" && !g.paused;
const names = (goals: Goal[]) => goals.map((g) => `"${g.title}"`).join(", ").replace(/, (?=[^,]*$)/, " and ");

/** What he is told when `text`, his whole message, is one of these commands and it was carried out; undefined when it is not one for this IMPEX. */
export function goalCommand(store: GoalStore, text: string, o: { now?: () => number; halted?: () => boolean; freeOnly?: boolean } = {}): string | undefined {
  const m = WORDS.exec(text);
  if (!m) return undefined;
  const verb = m[1]!.toLowerCase() === "continue" ? "resume" : m[1]!.toLowerCase() as "resume" | "pause" | "cancel";
  const id = (m[3] ?? m[4])?.toLowerCase();
  const now = (o.now ?? Date.now)();
  const waits = (g: Goal) => g.status === "blocked" || Boolean(g.status === "active" && g.paused) || (g.status === "failed" && now - Date.parse(g.updatedAt) < FAILED_FOR);
  const fits = { resume: waits, pause: running, cancel: (g: Goal) => g.status === "active" || g.status === "blocked" }[verb];
  const named = id ? store.get(id) : undefined;
  if (id && !named) return undefined; // it may be a goal of the other computer: a model looks there
  const meant = named ? [named] : store.list().filter(fits).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!meant.length) return undefined;
  showsKept(...meant); // every answer below names them
  if (meant.length > 1 && !m[2]) {
    return [`${meant.length} goals are ${verb === "resume" ? "waiting" : "open"}. Which one?`, ...meant.map((g) => `- "${g.title}": say "${verb} goal ${g.id}"`), `Or say "${verb} all goals".`].join("\n");
  }
  if (named && !fits(named)) {
    if (named.status === "done") return `"${named.title}" is finished already. Tell me what should be different and I work on it again.`;
    if (verb === "resume" && running(named)) return `"${named.title}" is already running.`;
    if (verb === "pause") return named.paused ? `"${named.title}" is paused already. Say "resume goal" to carry on.` : `"${named.title}" is not running, so there is nothing to pause.`;
    if (verb === "cancel" && named.status === "cancelled") return `"${named.title}" is cancelled already.`;
  }
  const one = meant.length === 1;
  // As resume_goal does it: who asks without the right to cause costs brings none about by it (ADR-0408).
  if (verb === "resume" && o.freeOnly) for (const g of meant) store.update(g.id, { objective: withoutPaid(g.objective) });
  for (const g of meant) verb === "resume" ? store.resume(g.id) : verb === "pause" ? store.pause(g.id) : store.update(g.id, { status: "cancelled" });
  if (verb === "cancel") return `Cancelled ${names(meant)}.`;
  if (verb === "pause") return `Paused ${names(meant)}. Say "resume ${one ? "goal" : "all goals"}" to carry on from where ${one ? "it" : "they"} stopped.`;
  if (o.halted?.()) return `Resumed ${names(meant)}, but the emergency stop is still on. Say "lift the emergency stop" and ${one ? "it goes" : "they go"} on.`;
  return one ? `Resumed ${names(meant)}. It goes on by itself within a minute, and I tell you when it is done or needs you.`
    : `Resumed ${names(meant)}. They go on by themselves within a minute, and I tell you when they are done or need you.`;
}

const whole = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, "")}…`); // ends with a whole word

/** What is so of an open goal, a line of his day's summary (E-1959): it said "working" of one he had paused and of one that waited for a model. */
export function goalLine(g: Goal, o: { now: number; halted: boolean }): string {
  const waits = !g.running && Date.parse(g.nextRunAt) - o.now > 60_000;
  const state = g.status === "blocked" ? `waiting for you (${whole(g.needs ?? "it needs an answer", 160)})`
    : g.paused ? "paused by you"
    : o.halted ? "held by the emergency stop"
    : !waits ? "working"
    : g.modelWaits ? "waiting, every model is at its limit; it goes on by itself"
    : g.faultSince ? "held up by an outage; it goes on by itself"
    : "waiting; it goes on by itself";
  return `${g.title}: ${state}`;
}
