// The row `live-goal` of `npm run live:verify` (ADR-0363): one long goal on the running IMPEX, ten linked files over as many work sessions
// as it needs. It is the first goal of docs/evals/live-goals-2026-12-22.md, so a run can be compared with that record. It is judged from
// the goal's own state and from the files on the disk, never from what a model says about them. It takes from a quarter of an hour to
// two hours of free model calls, so it runs only when it is named: `npm run live:verify -- --only live-goal`.
import fs from "node:fs";
import path from "node:path";
import { clip, type Api, type Verdict } from "./live-verify-lib.ts";

export const COURSE_TITLE = "Live verification: a long goal";
export const courseObjective = (folder: string): string =>
  `Write a complete beginner course on roasting coffee at home, ready to hand to a customer. Put it in the folder ${folder} in your workspace as Markdown files: ` +
  "lesson-01.md to lesson-08.md, each with a learning goal, at least 350 words of teaching, a practical exercise and three quiz questions with answers; glossary.md with at least 20 terms " +
  "that the lessons really use, each with a one-line meaning; and index.md that lists all eight lessons in order with a link and a one-sentence summary of each, and links the glossary. " +
  "The lessons build on each other: beans and storage, equipment, heat and safety, the stages of a roast, first and second crack, light to dark roast levels, cooling and resting, " +
  "tasting and fixing mistakes. No placeholder text anywhere. Done means all ten files are there, every link in index.md works, and you have checked each file for its parts.";

const words = (s: string): number => (s.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length;
/** A question may be an instruction ("Name two ..."): numbered or bulleted lines of the quiz count as much as question marks. */
const questionsIn = (text: string): number => {
  const quiz = text.slice(Math.max(0, text.search(/quiz/i))).split(/^#{1,6}\s+.*answer.*$/im)[0]!;
  return Math.max((text.match(/\?/g) ?? []).length, (quiz.match(/^\s*(?:\*\*)?(?:Q?\d+[.):]|[-*])\s+/gim) ?? []).length);
};

/** What is missing in a course folder; nothing: it is complete. */
export function courseProblems(dir: string): string[] {
  const get = (name: string): string | undefined => { try { return fs.readFileSync(path.join(dir, name), "utf8"); } catch { return undefined; } };
  const out: string[] = [];
  let lessons = "";
  for (let i = 1; i <= 8; i++) {
    const name = `lesson-0${i}.md`, text = get(name);
    if (text === undefined) { out.push(`${name} is missing`); continue; }
    lessons += text.toLowerCase();
    const sections = text.split(/^#{1,6}\s+/m).slice(1).map((s) => ({ head: s.split("\n")[0]!, words: words(s.slice(s.indexOf("\n"))) }));
    const taught = words(text) - sections.filter((s) => /goal|objective|exercise|practice|activity|quiz|question|answer/i.test(s.head)).reduce((n, s) => n + s.words, 0);
    if (taught < 350) out.push(`${name} has about ${taught} words of teaching, not 350`);
    if (!/goal|objective/i.test(text)) out.push(`${name} has no learning goal`);
    if (!/exercise|practice|activity/i.test(text)) out.push(`${name} has no exercise`);
    if (!/quiz/i.test(text) || !/answer/i.test(text) || questionsIn(text) < 3) out.push(`${name} has no complete quiz`);
    if (/\b(?:todo|tbd|lorem|placeholder|coming soon|insert here)\b|\[\.\.\.\]/i.test(text)) out.push(`${name} holds placeholder text`);
  }
  const glossary = get("glossary.md");
  if (glossary === undefined) out.push("glossary.md is missing");
  else {
    const terms = glossary.split("\n").flatMap((l) => /^\s*(?:[-*+]\s+|\|\s*|#{2,6}\s+)?\*{0,2}([A-Za-z][^:*|–—\n]{1,50}?)\*{0,2}\s*(?::|\||–|—|\s-\s)/.exec(l)?.[1]?.trim() ?? []);
    const used = terms.filter((t) => lessons.includes(t.toLowerCase().replace(/\s*\(.*\)$/, "").replace(/s$/, "")));
    if (used.length < 20) out.push(`glossary.md has ${terms.length} terms, ${used.length} of them used in the lessons (20 are asked for)`);
  }
  const index = get("index.md");
  if (index === undefined) out.push("index.md is missing");
  else {
    const links = [...index.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!.replace(/^\.\//, "").split("#")[0]!);
    const wanted = [...Array.from({ length: 8 }, (_, i) => `lesson-0${i + 1}.md`), "glossary.md"];
    for (const f of wanted) if (!links.includes(f)) out.push(`index.md has no link to ${f}`);
    for (const l of links) if (!/^https?:/.test(l) && !wanted.includes(l) && !fs.existsSync(path.join(dir, l))) out.push(`index.md has a broken link to ${clip(l, 60)}`);
  }
  return out;
}

/** The folders of that name under these roots: the project's own, not the copies its checkpoints and its final check keep. */
export function foldersNamed(name: string, roots: readonly string[], depth = 6): string[] {
  const out: string[] = [];
  const walk = (dir: string, left: number): void => {
    let list: fs.Dirent[];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (!e.isDirectory() || ["node_modules", ".git", "checkpoints"].includes(e.name)) continue;
      const at = path.join(dir, e.name);
      if (e.name === name) out.push(at); else if (left > 0) walk(at, left - 1);
    }
  };
  for (const r of new Set(roots.map((r) => path.resolve(r)))) walk(r, depth);
  return [...new Set(out)];
}

/** What the running IMPEX tells about a goal (GET /v1/overview). */
export interface LongGoal { id: string; status: string; notes?: string; rounds?: number; audits?: number; startedAt?: string; updatedAt?: string }

export function assessCourse(goal: LongGoal | undefined, folders: readonly string[]): Verdict {
  if (!goal) return { result: "FAIL", evidence: "the goal is not in IMPEX's list (it was not created, or was removed)" };
  const best = folders.map((dir) => courseProblems(dir)).sort((a, b) => a.length - b.length)[0];
  const files = !best ? "its folder was not found" : best.length ? `${best.length} thing(s) missing in the files: ${best.slice(0, 4).join("; ")}` : "all ten files are complete";
  const took = goal.startedAt && goal.updatedAt ? `, ${Math.round((Date.parse(goal.updatedAt) - Date.parse(goal.startedAt)) / 60_000)} minutes` : "";
  const run = `${goal.rounds ?? "?"} work session(s), ${goal.audits ?? 0} final check(s)${took}`;
  if (goal.status !== "done") return { result: "FAIL", evidence: `the goal ended "${goal.status}" after ${run}; ${files}${goal.notes ? `. It says: ${clip(goal.notes, 140)}` : ""}` };
  if (!best || best.length) return { result: "FAIL", evidence: `the goal says done after ${run}, but ${files}` };
  // What he is sent when it ends: a report and the files, not a folder inside IMPEX (E-1424) and not "OK" (E-1757).
  if (!/\/v1\/artifacts\//.test(goal.notes ?? "")) return { result: "FAIL", evidence: `the goal is done after ${run} and ${files}, but what he is sent holds none of them: ${clip(goal.notes ?? "nothing", 120)}` };
  if (words((goal.notes ?? "").replace(/^Files:.*$/gm, "")) < 8) return { result: "FAIL", evidence: `the goal is done after ${run} and ${files}, but the report he is sent is only "${clip(goal.notes ?? "", 60)}"` };
  return { result: "PASS", evidence: `done after ${run}; ${files}, handed over with a report` };
}

export interface GoalRun { goal?: LongGoal; roots?: string[]; problem?: string }

/** Starts the goal on the running IMPEX and waits until it has ended or the time is up; then it is cancelled, so nothing goes on working. */
export async function runLongGoal(api: Api, o: { title: string; prompt: string; limitMs: number; pollMs?: number }): Promise<GoalRun> {
  const headers = { authorization: `Bearer ${api.token}`, "content-type": "application/json" };
  const manage = (body: Record<string, unknown>) => fetch(`${api.base}/v1/manage`, { method: "POST", headers, body: JSON.stringify({ kind: "goal", ...body }), signal: AbortSignal.timeout(30_000) });
  const hours = Math.max(1, Math.ceil(o.limitMs / 3_600_000));
  const added = await manage({ action: "add", title: o.title, prompt: o.prompt, sessions: 40, hours });
  const said = (await added.json().catch(() => ({}))) as { text?: string; error?: string };
  const id = /\[([^\]]+)\]/.exec(said.text ?? "")?.[1];
  if (added.status !== 200 || !id || /^Already a goal/.test(said.text ?? "")) return { problem: `the goal was not started: ${clip(said.error ?? said.text ?? `HTTP ${added.status}`, 140)}` };
  const deadline = Date.now() + o.limitMs;
  let goal: LongGoal | undefined, roots: string[] = [];
  while (Date.now() < deadline) {
    // An IMPEX that restarts in between does not answer for a moment; the goal goes on when it is back.
    const seen = await fetch(`${api.base}/v1/overview`, { headers, signal: AbortSignal.timeout(30_000) }).then((r) => r.json()).catch(() => undefined) as { goals?: LongGoal[]; folders?: Record<string, unknown> } | undefined;
    roots = Object.values(seen?.folders ?? {}).filter((f): f is string => typeof f === "string").concat(roots);
    goal = seen?.goals?.find((g) => g.id === id) ?? goal;
    if (goal && goal.status !== "active") return { goal, roots };
    await new Promise((r) => setTimeout(r, o.pollMs ?? 10_000));
  }
  const stopped = await manage({ action: "cancel", id }).then((r) => r.ok, () => false);
  return { problem: `the goal was ${goal ? `still working (${goal.rounds ?? 0} work sessions, ${goal.audits ?? 0} final checks)` : "not in IMPEX's list"} after ${Math.round(o.limitMs / 60_000)} minutes (${stopped ? "it was cancelled" : "it could not be cancelled: cancel it in the window"})` };
}
