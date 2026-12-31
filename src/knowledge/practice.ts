// Learning by doing (ADR-0511). What a note is worth after it was used is decided from what the task DID, never from what a model
// says about it: this module watches the calls of a conversation's task through the registry's hooks and
//   - lets `knowledge_tried` record "it worked" only when a step that really did something ran after the note was read, and its last
//     one did not fail; "it did not work" needs a step too. A try nobody made is refused;
//   - lets `knowledge_keep` say "from: practice" only when the task did something;
//   - records a successful try by itself when a task read exactly one note, then ran a command, program or check that passed, and
//     finished: nobody has to remember to report it. A failure is never recorded by itself: a task fails for many reasons;
//   - when the same outside tool fails a second time, adds one code-written line to the failure: look in the notes, then look the
//     error up, then keep what fixed it (research when stuck). The line names a note's id at most, never its words.
import { z } from "zod";
import type { Risk, Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { NotAttempted, type ErrorClass } from "../tools/outcome.ts";
import type { KnowledgeStore } from "./store.ts";
import { KNOWLEDGE_GROUP } from "./tools.ts";

/** Calls whose outcome says whether something works: a command, a program, a check, a click on the real screen. */
const RUNS = new Set(["run_command", "shell", "server_shell", "computer_run", "run_program", "workspace_run", "run_checks", "self_check", "site_check", "ui_check", "site_build", "run_tool", "adapter_run", "process_start", "git", "install_repo", "screen_act", "web_act", "act", "keyboard", "mouse", "open_app"]);
/** IMPEX's own book-keeping: doing these tries nothing out. */
const BOOKKEEPING = /^(?:knowledge_|memory_|load_tools$|use_skill$|read_skill$|search_skills$|remember|recall|research_|proposal|settings_)/;

interface Step { tool: string; ok: boolean; runs: boolean }
interface Session { steps: Step[]; risks: Map<string, Risk>; shown: Map<string, number>; earlier: Set<string>; failures: Map<string, number>; advised: Set<string>; claimed: Set<string> }

export interface PracticeOptions {
  store: KnowledgeStore;
  /** Whether IMPEX can look something up here (a web search tool exists). */
  canResearch?: () => boolean;
  log?: (event: string, data: Record<string, string | number | boolean>) => void;
}

export interface Practice {
  /** Registry hooks: every call of a conversation's task passes here. */
  before(tool: string, risk: Risk, sessionId?: string): void;
  after(tool: string, ok: boolean, sessionId?: string): void;
  /** Notes this conversation just read or kept. */
  shown(sessionId: string | undefined, ids: readonly string[]): void;
  /** Whether the running task did anything a note "from practice" could rest on. */
  did(sessionId: string | undefined): boolean;
  /** One line added to a failed call when the same tool failed before in this task; undefined otherwise. */
  stuck(m: { tool: string; sessionId?: string | undefined; message: string; errorClass?: ErrorClass | undefined }): string | undefined;
  /** The task is over: a try that happened is recorded, the task's steps are forgotten. Returns the notes it marked as tried. */
  taskEnded(r: { sessionId: string; status: string }): string[];
  tool: Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const MOST_SESSIONS = 200;

export function createPractice(o: PracticeOptions): Practice {
  const { store } = o;
  const sessions = new Map<string, Session>();
  const of = (id: string): Session => {
    let s = sessions.get(id);
    if (!s) {
      s = { steps: [], risks: new Map(), shown: new Map(), earlier: new Set(), failures: new Map(), advised: new Set(), claimed: new Set() };
      sessions.set(id, s);
      if (sessions.size > MOST_SESSIONS) sessions.delete(sessions.keys().next().value as string);
    }
    return s;
  };
  const names = (steps: readonly Step[]) => [...new Set(steps.map((s) => s.tool))].slice(0, 5).join(", ");

  const input = z.object({
    id: z.string().regex(/^k_[0-9a-f]{8}$/).describe("The note's id, as knowledge_find or knowledge_keep gave it."),
    worked: z.boolean().describe("true only when you carried it out in this task and saw the expected result."),
    what: z.string().trim().min(10).max(400).describe("What you did and what really came of it: the command or step, the result you saw, the error if any, and what fixed it."),
  }).strict();
  const tool: Tool<z.infer<typeof input>> = {
    name: "knowledge_tried", group: KNOWLEDGE_GROUP,
    description: "After you carried out what a note says, record what really came of it: it worked, or it did not and why. A note that worked becomes TESTED; one that did not is marked so nobody builds on it. Only for something this task really did.",
    risk: "reversible", contained: true, repeatSafe: true,
    input,
    async run(i, ctx: ToolContext): Promise<ToolOutput> {
      const k = store.get(i.id);
      if (!k) throw new NotAttempted(`There is no note ${i.id}.`);
      if (!ctx.sessionId) throw new NotAttempted("Not recorded: this is not a task of a conversation.");
      const s = of(ctx.sessionId), since = s.shown.get(i.id) ?? (s.earlier.has(i.id) ? 0 : undefined);
      if (since === undefined) throw new NotAttempted(`Not recorded: note ${i.id} was not read or kept in this conversation. Read it with knowledge_find first.`);
      const done = s.steps.slice(since).filter((x) => !BOOKKEEPING.test(x.tool) && (x.runs || s.risks.get(x.tool) !== "read_only"));
      if (!done.length) throw new NotAttempted("Not recorded: nothing in this task shows it was carried out. Do it first (run it, then check the result), then record what came of it.");
      const last = done.at(-1)!;
      if (i.worked && !last.ok) throw new NotAttempted(`Not recorded as worked: the last step (${last.tool}) failed. Make it work first, or record worked: false with what went wrong.`);
      if (i.worked && !done.some((x) => x.runs && x.ok)) throw new NotAttempted("Not recorded as worked: something was written, but nothing was run or checked, so nobody saw it work. Run or check it, then record it.");
      store.tried(i.id, i.worked, `${names(done)}: ${i.what}`);
      s.claimed.add(i.id);
      const now = store.get(i.id)!;
      return { text: i.worked ? `Recorded: it worked. Note ${i.id} is now ${store.standing(now).toUpperCase()} (confidence ${store.confidence(now)}/100).` : `Recorded: it did not work. Note ${i.id} is now ${store.standing(now).toUpperCase()}; when you find what does work, keep the corrected note with knowledge_keep (why: what was wrong).` };
    },
  };

  return {
    tool,
    before(t, risk, sessionId) { if (sessionId) of(sessionId).risks.set(t, risk); },
    after(t, ok, sessionId) {
      if (!sessionId) return;
      const s = of(sessionId);
      s.steps.push({ tool: t, ok, runs: RUNS.has(t) });
      if (s.steps.length > 400) { s.steps.splice(0, 100); for (const [id, at] of s.shown) s.shown.set(id, Math.max(0, at - 100)); }
      if (ok) s.failures.delete(t); else s.failures.set(t, (s.failures.get(t) ?? 0) + 1);
    },
    shown(sessionId, ids) { if (sessionId) { const s = of(sessionId); for (const id of ids) s.shown.set(id, s.steps.length); } },
    did(sessionId) {
      if (!sessionId) return false;
      const s = of(sessionId);
      return s.steps.some((x) => !BOOKKEEPING.test(x.tool) && (x.runs || s.risks.get(x.tool) !== "read_only"));
    },
    stuck({ tool: t, sessionId, message, errorClass }) {
      // `after` runs when the call is over; this is asked while it fails: one earlier failure makes this the second.
      if (!sessionId || !RUNS.has(t) || errorClass === "transient" || errorClass === "auth") return undefined;
      const s = of(sessionId);
      if ((s.failures.get(t) ?? 0) < 1 || s.advised.has(t)) return undefined;
      s.advised.add(t);
      const fits = store.find(`${message.slice(0, 300)}`, { limit: 1, includePrivate: false })[0];
      o.log?.("stuck_advice", { tool: t, note: Boolean(fits) });
      if (fits) return `This is the second failure here. A note from earlier study may cover it (${fits.item.id}): read it with knowledge_find (load_tools ${KNOWLEDGE_GROUP}) before another try.`;
      if (o.canResearch && !o.canResearch()) return undefined;
      return `This is the second failure here. Do not guess a third time: look the error up first (web_search its exact words; the program's own documentation before forums), then try the fix. When it works, keep the cause and the fix with knowledge_keep (load_tools ${KNOWLEDGE_GROUP}; category troubleshooting).`;
    },
    taskEnded(r) {
      const s = sessions.get(r.sessionId);
      if (!s) return [];
      const marked: string[] = [];
      // One note read, then something run that passed, nothing run that failed, and the task finished: that note was tried.
      const fresh = [...s.shown].filter(([id]) => !s.claimed.has(id) && store.get(id));
      if (r.status === "done" && fresh.length === 1) {
        const [id, since] = fresh[0]!;
        const ran = s.steps.slice(since).filter((x) => x.runs);
        if (ran.length && ran.every((x) => x.ok)) {
          store.tried(id, true, `Used in a task that finished: ${names(ran)} passed after it was read.`);
          marked.push(id);
        }
      }
      // The conversation goes on: what it read stays read, counted from the start of its next task.
      for (const id of s.shown.keys()) s.earlier.add(id);
      s.shown.clear(); s.steps = []; s.failures.clear(); s.advised.clear(); s.claimed.clear();
      return marked;
    },
  };
}
