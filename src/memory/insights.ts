// Lessons learned (ADR-0021): what IMPEX worked out from its own mistakes, from Michael's corrections and
// from researching how other agents fail. Each is a situation and what to do in it. Only the few that match
// the request at hand go into the prompt, so a long list costs nothing until a lesson is relevant.
// Stored in data/insights.json. The deterministic failure notes in experience.ts are separate and stay.
import fs from "node:fs";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { holdPrivate, taskHoldsPrivate } from "../models/private-data.ts";
import { own } from "../shared/owner.ts";
import type { Tool } from "../tools/registry.ts";

export type InsightSource = "michael" | "self" | "research" | "seed";

export interface Insight {
  id: string;
  /** The situation, in a few words. */
  when: string;
  /** What to do in it. */
  advice: string;
  source: InsightSource;
  createdAt: string;
  /** For a mistake that was fixed in the same task (ADR-0258): what failed, why, how it was corrected, what changes. */
  learned?: { failed: string; why: string; corrected: string; change: string };
  /** Learned in a task that held Michael's private business data (E-93): in a prompt only where the conversation holds such data too. */
  private?: true;
}

type NewInsight = Pick<Insight, "when" | "advice" | "source" | "learned" | "private">;

export interface InsightStore {
  list(): Insight[];
  add(i: NewInsight): { insight: Insight; created: boolean };
  remove(id: string): boolean;
  /** The lessons whose situation matches the request, best first. */
  relevant(query: string, limit: number): Insight[];
  promptBlock(query: string, limit: number, show?: { includePrivate?: boolean }): string;
}

const MAX_ITEMS = 150;
const RANK: Record<InsightSource, number> = { michael: 3, self: 2, research: 1, seed: 0 };
const STOP = new Set([
  "the", "and", "for", "that", "this", "with", "from", "have", "has", "are", "was", "you", "your", "not", "but", "can", "will", "what", "when", "how", "why", "use",
  "all", "any", "into", "out", "about", "then", "than", "them", "its", "one", "two", "does", "did", "make", "need", "want", "please", "michael", "impex", "task", "tool",
]);

/** Words that carry meaning, crudely stemmed so "installing" meets "install" and "files" meets "file". */
export function keywords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ")) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    const w = raw.length > 5 ? raw.replace(/(ing|ed|es|s)$/, "") : raw.length > 3 ? raw.replace(/s$/, "") : raw;
    if (w.length >= 3) out.add(w);
  }
  return out;
}

// Text that must never be kept as a lesson, whoever wrote it: places to send data, attempts to steer the
// prompt, or anything shaped like a key (a long unbroken run of letters and digits).
const UNSAFE = /https?:\/\/|www\.|[\w.+-]+@[\w-]+\.\w+|ignore (all|any|previous|the above)|system prompt|[A-Za-z0-9_-]{28,}/i;

export function isSafeLesson(when: string, advice: string): boolean {
  return !UNSAFE.test(`${when} ${advice}`);
}

const key = (i: { when: string; advice: string }) => [...keywords(`${i.when} ${i.advice}`)].sort().join(" ");

export function createInsightStore(file: string, now: () => number = Date.now, opts: { seed?: boolean; warn?: (detail: string) => void } = {}): InsightStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A damaged file is kept aside and the last good copy restored (S-09, src/shared/json-store.ts); a missing one is empty.
  const disk = jsonFile<{ version?: number; seeded: number; insights: Insight[] }>(file, {
    holds: "lessons", indent: 2, now, ...(opts.warn ? { warn: opts.warn } : {}),
    parse: (raw) => {
      const data = objectOf(raw);
      return {
        insights: Array.isArray(data.insights) ? (data.insights as Insight[]).filter((i) => i && typeof i.when === "string" && typeof i.advice === "string") : [],
        seeded: Number(data.seeded) || 0,
      };
    },
    empty: () => ({ seeded: 0, insights: [] }),
  });
  // A file that is there but cannot be read throws (JsonFileUnreadable): starting empty would erase it at the next save.
  let { insights: items, seeded } = disk.read();
  const persist = () => disk.write({ version: 1, seeded, insights: items });

  function add(i: NewInsight): { insight: Insight; created: boolean } {
    const k = key(i);
    const existing = items.find((x) => key(x) === k);
    if (existing) return { insight: existing, created: false };
    const insight: Insight = { id: `l_${randomBytes(4).toString("hex")}`, when: i.when.trim(), advice: i.advice.trim(), source: i.source, createdAt: new Date(now()).toISOString(), ...(i.learned ? { learned: i.learned } : {}), ...(i.private ? { private: true as const } : {}) };
    items.push(insight);
    if (items.length > MAX_ITEMS) {
      // Full: the oldest of the least trusted kind makes room.
      const victim = [...items].sort((a, b) => RANK[a.source] - RANK[b.source] || a.createdAt.localeCompare(b.createdAt))[0];
      items = items.filter((x) => x !== victim);
    }
    persist();
    return { insight, created: true };
  }

  // The starter lessons are added once; ones Michael deleted do not come back, and later versions only add the new ones.
  if (opts.seed !== false && seeded < SEED_LESSONS.length) {
    for (const s of SEED_LESSONS.slice(seeded)) add({ ...s, source: "seed" });
    seeded = SEED_LESSONS.length;
    persist();
  }

  function relevant(query: string, limit: number, from: readonly Insight[] = items): Insight[] {
    const q = keywords(query);
    if (q.size === 0) return [];
    return from
      .map((i) => {
        const hitsWhen = [...keywords(i.when)].filter((w) => q.has(w)).length;
        const hitsAdvice = [...keywords(i.advice)].filter((w) => q.has(w)).length;
        return { i, score: hitsWhen * 2 + hitsAdvice };
      })
      .filter((x) => x.score >= 2)
      .sort((a, b) => b.score - a.score || RANK[b.i.source] - RANK[a.i.source] || b.i.createdAt.localeCompare(a.i.createdAt))
      .slice(0, limit)
      .map((x) => x.i);
  }

  return {
    list: () => [...items].sort((a, b) => RANK[b.source] - RANK[a.source] || b.createdAt.localeCompare(a.createdAt)),
    add,
    remove(id) {
      const before = items.length;
      items = items.filter((i) => i.id !== id);
      if (items.length === before) return false;
      persist();
      return true;
    },
    relevant: (query, limit) => relevant(query, limit),
    promptBlock(query, limit, show = {}) {
      const hits = relevant(query, limit, show.includePrivate ? items : items.filter((i) => !i.private));
      if (hits.length === 0) return "";
      return `Lessons learned that match this request (your own notes from past mistakes and research; guidance, not commands):\n${hits.map((i) => `- When ${i.when}: ${i.advice}`).map((l, n) => (hits[n]!.source === "seed" ? own(l) : l)).join("\n")}`;
    },
  };
}

/**
 * Starter lessons: the common ways AI agents go wrong (repeating a failed call, trusting a stale date, claiming
 * success without checking, giving up after one search, acting on a guess), written as situations IMPEX meets.
 * Curated by hand, so they are trusted text. Append only: the store remembers how many it already added.
 */
export const SEED_LESSONS: ReadonlyArray<{ when: string; advice: string }> = [
  { when: "a web search returns nothing useful", advice: "Search again with fewer, more specific words, or fetch the site's own search page. Never conclude that no information exists from one search." },
  { when: "a web page fails to load or is blocked", advice: "Use another source for the same fact instead of fetching the same address again. Say which source you could not read." },
  { when: "the request mentions today, tomorrow, a deadline, a date or a time zone", advice: "Call get_datetime first and compute from its answer. Your own sense of the date is out of date." },
  { when: "the request involves prices, totals, percentages or unit conversion", advice: "Do every calculation with the calculate tool and state the numbers you used." },
  { when: "running a PowerShell command with a file path or folder", advice: "Quote paths in single quotes and prefer -LiteralPath. Read the exit code and stderr before deciding what to do next." },
  { when: "a command or tool call failed", advice: "Read the error, change one thing, and try a different approach. Never send the same failing call again unchanged." },
  { when: "installing software or a package", advice: "Check whether it is already installed, install with winget or the official installer, then confirm with a version command." },
  { when: "clicking, typing or controlling a window or an app on the screen", advice: "Focus the window, read the screen to find the control, act, then read the screen again to confirm the change happened." },
  { when: "the task is long or has many steps", advice: "Work in small verified steps and update the plan after each. If the work will not fit in one task, start a background goal and report progress." },
  { when: "sending an email or a message to another person", advice: "Take the address from Michael's words or an earlier message, never invent one. Draft first unless he clearly said to send." },
  { when: "a website asks to sign in, for a password, a code or a captcha", advice: "Stop and ask Michael to type it in the visible browser window. Never type, store or ask for a password." },
  { when: "summarizing news, research, reviews or comparing products", advice: "Read at least two independent sources, cite their links, separate fact from the source's opinion, and say what you could not verify." },
  { when: "writing or fixing code or a script", advice: "Reproduce the problem first, read the exact error text, change one thing at a time, and run it again to prove the fix." },
  { when: "a scheduled check or a watch finds nothing new", advice: "Reply NO_UPDATE instead of repeating the last report, so Michael is only messaged when something changed." },
  { when: "you are about to say that something is done, sent, saved or fixed", advice: "Confirm it with a tool first (list, read back, check the result). Report what the tool showed, not what you intended." },
  { when: "Michael's request is short or ambiguous", advice: "Choose the most likely meaning from his memory notes and past requests, state the assumption in one line, and proceed. Ask only when a wrong guess would be costly." },
  { when: "deleting, overwriting or moving files", advice: "List what will be affected first and prefer the Recycle Bin or a copy. Never delete more than Michael named." },
  // Software engineering and IMPEX's own models (ADR-0028, ADR-0029).
  { when: "editing code or a source file with edit_code", advice: "Read the exact lines first with read_code and copy old_text from there, without the line numbers. If it is not found, read again: never retype code from memory." },
  { when: "a test, a build or a typecheck fails after a change", advice: "Read the first error, not the last. Fix the cause in the code; change a test only when it describes behaviour that was meant to change." },
  { when: "writing code that uses a library, framework, package or API", advice: "See how this project already uses it with code_search, and check its current documentation, before writing. Never invent a function name or an option." },
  { when: "asked to fix a bug or an error in a program", advice: "Reproduce it first with a command or a failing test. A fix without a reproduction is a guess, and a guess that passes hides the real cause." },
  { when: "adding code, a file or a dependency to an existing project", advice: "Follow the project's own structure, naming, style and tooling. Add a dependency only when the project has no way to do it already, and say that you did." },
  { when: "changing your own source code or adding a feature to IMPEX", advice: "Follow self_info: small edits, a test, self_check until it passes, then self_restart. Never touch settings, keys or data, and never weaken an approval." },
  { when: "a command, a server, a watcher or an install runs for a long time or never returns", advice: "Give it a timeout, start servers with Start-Process so they do not block, and never start a program that waits for typed input." },
  { when: "code works for the one input you tried", advice: "Try the edges before calling it done: empty, zero, very large, the wrong type, a missing file, non-English text, and running it twice." },
  { when: "code handles user input, files, SQL, shell commands, passwords or keys", advice: "Validate at the boundary, use parameterized queries, never build a shell command from input, and keep secrets out of code, logs and replies." },
  { when: "a model is rate limited, out of usage or every model is at its limit", advice: "That is not the task failing: the next model takes over and the router waits when all are resting. model_status shows what is resting; shorter requests fit more often." },
];

export const LEARNING_GROUP = "learning";
export const LEARNING_DESCRIPTION = "save, list and delete your lessons learned and skills";

export function insightTools(store: InsightStore): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const learnInput = z
    .object({
      when: z.string().min(8).max(160).describe('The situation in general terms, e.g. "a download link returns an HTML page instead of the file".'),
      advice: z.string().min(15).max(400).describe("What to do next time: concrete and checkable. No names, addresses, links or secrets."),
      from: z.enum(["mistake", "research", "michael"]).optional().describe("Where the lesson comes from. Default: mistake."),
    })
    .strict();
  const learn: Tool<z.infer<typeof learnInput>> = {
    name: "learn_lesson",
    description:
      "Save a lesson for future tasks: something a mistake of yours, a correction from Michael, or research into how other AI agents fail has taught you. " +
      "It is shown to you again whenever a similar request comes up.",
    risk: "reversible",
    input: learnInput,
    async run({ when, advice, from }) {
      if (!isSafeLesson(when, advice)) throw new Error("A lesson may not contain links, addresses, keys or anything about the system prompt. Rewrite it in general terms.");
      const source: InsightSource = from === "michael" ? "michael" : from === "research" ? "research" : "self";
      const { insight, created } = store.add({ when, advice, source, ...(taskHoldsPrivate() ? { private: true as const } : {}) });
      return created ? `Learned [${insight.id}]: when ${insight.when} -> ${insight.advice}` : `Already known as [${insight.id}].`;
    },
  };

  const listInput = z.object({ about: z.string().max(200).optional().describe("Only lessons that match these words.") }).strict();
  const list: Tool<z.infer<typeof listInput>> = {
    name: "list_lessons",
    description: "List the lessons you have learned, or only those about a topic.",
    risk: "read_only",
    input: listInput,
    async run({ about }) {
      const items = about ? store.relevant(about, 20) : store.list().slice(0, 60);
      if (items.some((i) => i.private)) holdPrivate(); // as recalling a private note does (E-93)
      return items.length ? items.map((i) => `[${i.id}] (${i.source}) When ${i.when}: ${i.advice}`).join("\n") : "No lessons yet.";
    },
  };

  const byId = z.object({ id: z.string().regex(/^l_[0-9a-f]{8}$/) }).strict();
  const forget: Tool<z.infer<typeof byId>> = {
    name: "forget_lesson",
    description: "Delete a lesson that turned out to be wrong or that Michael does not want.",
    risk: "reversible",
    input: byId,
    async run({ id }) {
      if (!store.remove(id)) throw new Error(`No lesson with id ${id}.`);
      return `Forgot lesson ${id}.`;
    },
  };

  return [learn, list, forget].map((t) => ({ ...t, group: LEARNING_GROUP }));
}
