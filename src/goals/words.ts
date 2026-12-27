import type { Goal, GoalStore } from "./store.ts";
import { addGoal, withoutPaid } from "./tools.ts";
import { afterSlash, pointsBack, titleFrom } from "./full.ts";
import { showsKept } from "../models/private-data.ts";

// What IMPEX tells him to say about a goal ("resume goal g_1a2b3c4d", "cancel this goal"), carried out at once and without a model
// (E-1799). It is said most when every free model is at its limit; and a model that was asked went on to do the goal's work in the chat.
const WORDS = /^["'“”‘’`\s]*(?:please\s+)?(resume|continue|pause|cancel)\s+(?:all\s+(?:(?:the|my|of my)\s+)?(goals)|(?:(?:the|this|that|my)\s+)?goal(?:\s+(g_[0-9a-f]{8}))?|(g_[0-9a-f]{8}))["'“”‘’`\s.!]*$/i;
const FAILED_FOR = 7 * 86_400_000; // a goal that failed longer ago than this is history, not one that waits

const running = (g: Goal) => g.status === "active" && !g.paused;
const names = (goals: Goal[]) => goals.map((g) => `"${g.title}"`).join(", ").replace(/, (?=[^,]*$)/, " and ");

const HOW = "Send /goal and what you want done, all in one message: I keep at it until the whole of it is done and has passed a check of its quality.";
const VERBS = /^(status|list|stop|pause|resume|continue|go on|cancel|end|delete)(?:\s+(all(?:\s+goals)?|(?:goal\s+)?g_[0-9a-f]{8}))?[\s.!]*$/i;
/** What a goal typed at once may say; a longer text belongs in a file. */
const MOST_CHARS = 12_000;

export interface SlashOptions {
  now?: () => number; halted?: () => boolean; freeOnly?: boolean;
  /** The conversation it is typed in, and the sessions its store counts for a goal that has an end. */
  sessionId?: string; maxRounds?: number;
  /** New goals go to the server ("Where work runs"): the start tool knows the way there. */
  elsewhere?: () => boolean;
}
/** "/goal <what>" (ADR-0448): started, listed, stopped and carried on without a model, so it works when none is free. Undefined: not this command, or one that only a model can read. */
export function slashGoal(store: GoalStore, text: string, o: SlashOptions = {}): string | undefined {
  const words = afterSlash(text);
  if (words === undefined) return undefined;
  const verb = VERBS.exec(words), now = (o.now ?? Date.now)();
  if (!words || (verb && /^(?:status|list)$/i.test(verb[1]!))) {
    const open = store.list().filter((g) => g.status === "active" || g.status === "blocked");
    if (!open.length) return `No goal is running. ${HOW}`;
    showsKept(...open);
    return [...open.map((g) => `- ${goalLine(g, { now, halted: Boolean(o.halted?.()) })}${g.notes ? `\n  So far: ${whole(g.notes.replace(/\s+/g, " "), 200)}` : ""}`), "/goal stop holds it, /goal resume goes on, /goal cancel ends it."].join("\n");
  }
  if (verb) {
    const does = /^(?:stop|pause)$/i.test(verb[1]!) ? "pause" : /^(?:resume|continue|go on)$/i.test(verb[1]!) ? "resume" : "cancel";
    const which = verb[2]?.toLowerCase();
    return goalCommand(store, `${does} ${!which ? "goal" : which.startsWith("all") ? "all goals" : `goal ${which.replace(/^goal\s+/, "")}`}`, o)
      ?? (does === "resume" ? "No goal is waiting." : "No goal is running.");
  }
  if (pointsBack(words) || o.elsewhere?.()) return undefined;
  if (!/\p{L}{2}/u.test(words) || words.length < 10) return `Tell me a little more. ${HOW}`;
  if (words.length > MOST_CHARS) return "That is too long for one message. Put it in a file, and send /goal with the file and one sentence about it.";
  let said: string;
  try {
    said = addGoal(store, { title: titleFrom(words), objective: o.freeOnly ? withoutPaid(words, MOST_CHARS) : words, maxRounds: o.maxRounds ?? 100, full: true, ...(o.sessionId ? { parentSession: o.sessionId } : {}) });
  } catch (e) { return e instanceof Error ? e.message.replace(" (list_goals)", ": /goal shows them, /goal cancel ends one") : String(e); }
  const twin = /^Already a goal: \[(g_[0-9a-f]{8})\]/.exec(said), goal = twin && store.get(twin[1]!);
  if (goal) {
    store.update(goal.id, { full: true }); // the same one, and now it is not to stop
    if (!running(goal)) store.resume(goal.id);
    return `"${goal.title}" is a goal already. It goes on now, and does not end before the whole of it is done.`;
  }
  return `Goal started: "${titleFrom(words)}". ${o.halted?.() ? "The emergency stop is on: say \"lift the emergency stop\" and it begins." : "I keep at it, also after a restart or when every model is at its limit, until the whole of it is done and a separate check finds nothing wrong with it. Then you get the result here."} /goal shows how far it is, /goal stop holds it.`;
}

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
