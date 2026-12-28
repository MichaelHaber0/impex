// Live progress for a running chat task (ADR-0222): what IMPEX is doing right now, in words a person on a phone can use.
// Built only from the task's own records (tool names, plan titles and statuses), never from tool output or model text
// beyond the plan titles the model wrote for the person, so a web page cannot put words into a progress message.
import type { StepRecord } from "../brain/agent.ts";
import type { Plan } from "../brain/plan.ts";
import { taskHoldsPrivate } from "../models/private-data.ts";
import { localWhen, localZone } from "../shared/local-time.ts";

const PHRASES: Array<[RegExp, string]> = [
  [/^(?:web_search|search_web|research|deep_research)/, "searching the web"],
  [/^(?:web_fetch|fetch_url|read_url|web_read|browse|web_act|browser)/, "reading a web page"],
  [/^(?:read_file|file_read|list_dir|list_files|grep|glob)/, "reading files"],
  [/^(?:write_file|edit_file|file_write|apply_patch|make_file|create_file|file_edit)/, "writing a file"],
  [/^(?:run_command|shell|bash|exec|run_code|code_run|sandbox)/, "running code"],
  [/^(?:email|mail|gmail|inbox)/, "checking mail"],
  [/^(?:calendar|schedule)/, "checking the calendar"],
  [/^(?:memory|remember|recall|notes)/, "checking what I know about you"],
  [/^computer_/, "working on my own computer"],
  [/^(?:screenshot|screen|pc_do|computer)/, "working on the computer"],
  [/^iphone/, "using your iPhone"],
  [/^(?:image|vision|ocr)/, "looking at an image"],
  [/^(?:spreadsheet|xlsx|csv|docx|pdf|pptx|document)/, "working on a document"],
  [/^update_plan$/, "planning"],
];

/** A short phrase for one tool call: "searching the web". Unknown tools read as "using <name>". */
export function stepPhrase(tool: string): string {
  for (const [re, phrase] of PHRASES) if (re.test(tool)) return phrase;
  return "using " + tool.replace(/[_-]+/g, " ").replace(/[^\w ]/g, "").trim().slice(0, 30);
}

/** Plan titles are written by the model: one line, no links, clipped. */
const cleanTitle = (title: string) => title.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 80);

export interface Progress {
  onStep(step: StepRecord): void;
  onPlan(plan: Plan): void;
  /** No model can go on with it for this long (ADR-0454); the next step or plan ends the wait. */
  onWait(ms: number): void;
  /** Until when it waits for a model, while it does. */
  waitsUntil(): number | undefined;
  /** Tool calls made so far, and how many failed. */
  counts(): { steps: number; failed: number };
  /** "step 2 of 5: Compare the invoices" or undefined when the task made no plan. */
  planLine(): string | undefined;
  /** One line for the person: where the work stands, with no tool output in it. */
  line(): string;
  /** The same for the prompt of another conversation: the steps of a task that holds his private data are not named there (E-1498). */
  lineElsewhere(): string;
}

export function createProgress(): Progress {
  let plan: Plan | undefined;
  let steps = 0;
  let failed = 0;
  let last: string | undefined;
  const live = () => (plan?.steps ?? []).filter((s) => s.status !== "superseded" && s.status !== "skipped");
  let isPrivate = false;
  let until = 0;
  const waitsUntil = () => (Date.now() < until ? until : undefined);
  const planLine = (named = true) => {
    const all = live();
    if (!all.length) return undefined;
    const done = all.filter((s) => s.status === "done").length;
    const current = all.find((s) => s.status === "in_progress") ?? all.find((s) => s.status === "pending");
    const title = current && named ? cleanTitle(current.title) : "";
    return `${done} of ${all.length} steps done${title ? `, now: ${title}` : ""}`;
  };
  const line = (named = true) => {
    const parts: string[] = [];
    const p = planLine(named);
    if (p) parts.push(p);
    if (last) parts.push(`last: ${last}`);
    if (waitsUntil()) parts.push(`waiting for a model until about ${localWhen(until, localZone())}`);
    if (!parts.length) return steps ? `${steps} actions so far` : "just getting started";
    return parts.join("; ") + (steps > 3 ? ` (${steps} actions so far)` : "");
  };
  return {
    onStep(step) {
      until = 0;
      steps++;
      if (!step.ok && !step.denied) failed++;
      last = stepPhrase(step.tool);
    },
    onPlan(next) { until = 0; plan = next; isPrivate ||= taskHoldsPrivate(); },
    onWait(ms) { until = Date.now() + ms; },
    waitsUntil,
    counts: () => ({ steps, failed }),
    planLine: () => planLine(),
    line: () => line(),
    lineElsewhere: () => line(!isPrivate),
  };
}
