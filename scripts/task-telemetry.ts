// node scripts/task-telemetry.ts [--data DIR] [--since ISO] [--until ISO] [--session ID] [--json] [--out FILE]
// Read-only summary of what IMPEX did: task records from data/tasks.jsonl (the step records, not the model's own answer).
// Counts tasks by status, tool calls and failed ones by tool, model calls, characters sent, models used, and the
// most common error texts. Prompt and reply content are never read (a record holds none); tool inputs are not printed.
// Used by the game-development benchmark (docs/evals/game-benchmark) to measure a long goal, and usable for any window.
import fs from "node:fs";
import path from "node:path";

interface Step { tool: string; ok: boolean; output?: string; latencyMs?: number; risk?: string }
interface Task {
  id: string; sessionId?: string; objective?: string; status: string; startedAt: string; endedAt?: string;
  modelCalls?: number; tokens?: { input?: number; output?: number }; steps?: Step[]; models?: string[];
  sent?: { system?: number; tools?: number; history?: number; task?: number }; error?: string;
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const dataDir = arg("data") ?? path.resolve(process.env.IMPEX_DATA_DIR ?? "data");
const since = arg("since") ? Date.parse(arg("since")!) : 0;
const until = arg("until") ? Date.parse(arg("until")!) : Infinity;
const session = arg("session");

export function summarize(tasks: Task[]) {
  const status: Record<string, number> = {};
  const toolCalls: Record<string, { calls: number; failed: number }> = {};
  const errors: Record<string, number> = {};
  const models: Record<string, number> = {};
  let steps = 0, failedSteps = 0, modelCalls = 0, tokensIn = 0, tokensOut = 0, charsSent = 0, wallMs = 0;
  for (const t of tasks) {
    status[t.status] = (status[t.status] ?? 0) + 1;
    modelCalls += t.modelCalls ?? 0;
    tokensIn += t.tokens?.input ?? 0;
    tokensOut += t.tokens?.output ?? 0;
    const s = t.sent;
    if (s) charsSent += (s.system ?? 0) + (s.tools ?? 0) + (s.history ?? 0) + (s.task ?? 0);
    if (t.endedAt) wallMs += Math.max(0, Date.parse(t.endedAt) - Date.parse(t.startedAt));
    for (const m of t.models ?? []) models[m] = (models[m] ?? 0) + 1;
    for (const st of t.steps ?? []) {
      steps++;
      const row = (toolCalls[st.tool] ??= { calls: 0, failed: 0 });
      row.calls++;
      if (!st.ok) {
        failedSteps++;
        row.failed++;
        const key = `${st.tool}: ${String(st.output ?? "").replace(/\s+/g, " ").slice(0, 110)}`;
        errors[key] = (errors[key] ?? 0) + 1;
      }
    }
    if (t.error) {
      const key = `task: ${t.error.replace(/\s+/g, " ").slice(0, 110)}`;
      errors[key] = (errors[key] ?? 0) + 1;
    }
  }
  const top = (o: Record<string, number>, n: number) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    tasks: tasks.length, status, steps, failedSteps, modelCalls, tokensIn, tokensOut, charsSent, wallMinutes: Math.round(wallMs / 60000),
    toolCalls: Object.fromEntries(Object.entries(toolCalls).sort((a, b) => b[1].calls - a[1].calls)),
    models: Object.fromEntries(top(models, 12)), topErrors: top(errors, 15),
  };
}

export function readTasks(dir: string): Task[] {
  const file = path.join(dir, "tasks.jsonl");
  if (!fs.existsSync(file)) return [];
  const out: Task[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as Task); } catch { /* a half-written last line */ }
  }
  return out;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("task-telemetry.ts")) {
  const tasks = readTasks(dataDir).filter((t) => {
    const at = Date.parse(t.startedAt);
    return at >= since && at <= until && (!session || t.sessionId === session);
  });
  const sum = summarize(tasks);
  const text = process.argv.includes("--json") ? JSON.stringify(sum, null, 2) : [
    `tasks ${sum.tasks} ${JSON.stringify(sum.status)}; model calls ${sum.modelCalls}; tool calls ${sum.steps} (${sum.failedSteps} failed); ` +
      `chars sent ${(sum.charsSent / 1e6).toFixed(2)}M; tokens in/out ${sum.tokensIn}/${sum.tokensOut}; wall ${sum.wallMinutes} min`,
    "models: " + JSON.stringify(sum.models),
    "tools: " + Object.entries(sum.toolCalls).slice(0, 25).map(([k, v]) => `${k} ${v.calls}${v.failed ? `(${v.failed} failed)` : ""}`).join(", "),
    "top errors:", ...sum.topErrors.map(([k, n]) => `  ${n}x ${k}`),
  ].join("\n");
  const out = arg("out");
  if (out) fs.writeFileSync(out, text + "\n");
  else console.log(text);
}
