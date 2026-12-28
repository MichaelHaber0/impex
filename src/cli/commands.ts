import { localWhen, localZone } from "../shared/local-time.ts";
import { backupCommand } from "./backup.ts";
import fs from "node:fs";
import path from "node:path";
import type { App } from "../app.ts";
import { namedHelper } from "../brain/paid-words.ts";
import { describeConnection } from "../connections/tools.ts";
import { describeGoal } from "../goals/tools.ts";
import { describeOps, opsSnapshot } from "../ops/snapshot.ts";
import { isUnfinished } from "../memory/tasks.ts";
import { describeRepeat } from "../scheduler/store.ts";
import { filesFooter, hereNote, whereFilesAre } from "./here.ts";
import { ModelError, PROVIDER_NAMES, type ProviderId, type Reply, type Session, type StepRecord, type ApprovalRequest, type HandleOptions, type Plan, type PlanStep } from "../orchestrator.ts";

export interface CliState {
  /** The lines come from a pipe or a file, so nobody types them: his safeword opens nothing (ADR-0404). */
  piped?: boolean;
  session: Session;
  only?: ProviderId;
}

export interface CliIO {
  out(s: string): void;
  err(s: string): void;
}

export type Input =
  | { type: "empty" }
  | { type: "command"; name: string; arg?: string }
  | { type: "message"; text: string };

export const COMMANDS = new Set(["help", "exit", "quit", "clear", "usage", "use", "memory", "tools", "sessions", "resume", "lessons", "schedule", "tasks", "history", "deleted", "restore", "status", "export", "find", "skills", "goals", "connections", "inbox", "backup"]);

export const USAGE = [
  "Usage:",
  "  npm start                 interactive chat",
  "  npm start -- \"question\"   one answer, then exit (answer on stdout)",
  "  npm start -- /usage       run one command",
].join("\n");

const USE_TARGETS: Record<string, ProviderId> = { groq: "groq", custom: "custom", gemini: "gemini", cerebras: "cerebras", mistral: "mistral", openrouter: "openrouter", nvidia: "nvidia", ollama: "ollama" };

const HELP = [
  "Commands:",
  "  /help                 show this list",
  "  /usage                calls, tokens and cost for this session and today",
  "  /status               everything at a glance: models, budget, autonomy, interfaces, tools, memory",
  "  /find <words>         search long-term memory and saved conversations",
  "  /export               save this conversation as a Markdown file in data/exports",
  "  /use <provider>|auto pin one provider, or go back to automatic fallback",
  "  /clear                start a new session (forget this conversation)",
  "  /memory               list what IMPEX remembers long-term (ask it to forget or correct items)",
  "  /skills               procedures IMPEX saved for tasks that come up again",
  "  /tools                list the tools IMPEX can use and whether they ask first",
  "  /sessions             list recent conversations",
  "  /lessons              what IMPEX learned from its mistakes, your corrections and repeated tool failures",
  "  /tasks                recent tasks and which ones are unfinished",
  "  /history [when] [kind] what IMPEX did: /history yesterday, /history week sent",
  "  /deleted              deleted conversations; /restore <key> brings one back",
  "  /schedule             list scheduled tasks (they run while `npm run agent` or `npm run telegram` is running)",
  "  /goals                background goals IMPEX is working on by itself",
  "  /goal <what>          a goal that does not stop until the whole of it is done well; /goal stop, /goal resume",
  "  /ops                  missions, queue, what is waiting for you, cost and the emergency stop in one view",
  "  /halt [why]           emergency stop: nothing that changes anything runs until /unhalt",
  "  /unhalt               lift the emergency stop",
  "  /backup               back up what IMPEX knows; /backup list, /backup restore <id>",
  "  /connections          outside services IMPEX is connected to",
  "  /inbox                the latest messages IMPEX sent you on its own",
  "  /resume [id]          continue a saved conversation (default: the most recent other one)",
  "  /exit                 quit (Ctrl+C at the prompt also quits; during a reply it cancels)",
].join("\n");

export function parseInput(line: string): Input {
  const t = line.trim();
  if (!t) return { type: "empty" };
  if (!t.startsWith("/") || /^\/goal(?:\s|$)/i.test(t)) return { type: "message", text: t };
  const [name = "", ...rest] = t.slice(1).split(/\s+/);
  const arg = rest.join(" ").toLowerCase();
  return arg ? { type: "command", name: name.toLowerCase(), arg } : { type: "command", name: name.toLowerCase() };
}

export function formatFooter(r: Reply): string {
  const tools = r.steps.length ? ` | ${r.steps.length} tool${r.steps.length === 1 ? "" : "s"}` : "";
  return `[${r.model}${tools} | ${r.tokens.input}->${r.tokens.output} tok | $${r.costUsd.toFixed(4)} | ${(r.latencyMs / 1000).toFixed(1)}s]`;
}

export function formatWait(provider: ProviderId, ms: number): string {
  const s = Math.ceil(ms / 1000), time = s < 120 ? `${s}s` : s < 7200 ? `${Math.ceil(s / 60)} min` : `${Math.round(s / 3600)} h`;
  return `  ... ${PROVIDER_NAMES[provider]} is rate-limited; waiting ${time} (Ctrl+C to cancel)`;
}

const PLAN_MARK: Record<PlanStep["status"], string> = { pending: " ", in_progress: ">", done: "x", skipped: "-", failed: "!", superseded: "~" };

/** Plan lines printed as the plan changes: everything the first time, then only new or changed steps. */
export function formatPlanUpdate(prev: Plan | undefined, next: Plan): string[] {
  const lines = !prev && next.goal ? [`  plan: ${next.goal}`] : [];
  next.steps.forEach((s, i) => {
    const p = prev?.steps[i];
    if (p && p.title === s.title && p.status === s.status && p.note === s.note) return;
    lines.push(`  plan: [${PLAN_MARK[s.status]}] ${i + 1}. ${s.title}${s.note ? ` - ${s.note}` : ""}`);
  });
  return lines;
}

/** Prints plan changes during one task. */
export function planPrinter(print: (line: string) => void): (plan: Plan) => void {
  let prev: Plan | undefined;
  return (plan) => {
    for (const line of formatPlanUpdate(prev, plan)) print(line);
    prev = plan;
  };
}

/** One line per tool call, printed as it happens: `  > fetch_url {"url":"..."} ok 0.4s` */
export function formatStep(s: StepRecord): string {
  const input = JSON.stringify(s.input) ?? "";
  const shown = input.length > 80 ? `${input.slice(0, 77)}...` : input;
  const outcome = s.denied ? (s.unanswered ? "no yes" : s.approved === false ? "declined" : "denied") : s.approved ? "approved" : s.ok ? "ok" : `error: ${s.output.split("\n")[0]?.slice(0, 100)}`;
  return `  > ${s.tool} ${shown} ${outcome} ${(s.latencyMs / 1000).toFixed(1)}s`;
}

/** `fresh`: the message was the first of its conversation, so its length is not the conversation's. */
export function formatError(e: unknown, debug = false, fresh = false): string {
  if (e instanceof ModelError) {
    const lines = [`Error: ${e.message}`];
    for (const a of e.attempts.filter((x) => x.outcome !== "ok")) {
      const what = a.outcome === "skipped" ? `skipped, ${a.detail}` : `${a.errorKind} - ${a.detail}`;
      lines.push(`  - ${PROVIDER_NAMES[a.provider]} (${a.model}): ${what}`);
    }
    // Only when every model said so: with the others resting, it is the one left that takes little, not the conversation (GitHub 230).
    const failed = e.attempts.filter((a) => a.outcome !== "ok");
    if (!fresh && (failed.length ? failed.every((a) => a.detail?.startsWith("413")) : e.status === 413)) {
      lines.push("  The conversation is too long - use /clear to start a new session.");
    }
    return lines.join("\n");
  }
  if (e instanceof Error) return `Unexpected error: ${debug && e.stack ? e.stack : e.message}`;
  return `Unexpected error: ${String(e)}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** What the paid Claude models cost, apart from the free models' budget (ADR-0401); nothing while there is no key. */
const claudeLine = (app: App): string[] => [app.claude.line()].filter((l) => l !== undefined);

function usageReport(app: App, state: CliState): string {
  const s = app.usage.session(state.session.id);
  const spent = app.usage.todaySpentUsd();
  const t = { ...app.usage.today(), costUsd: spent };
  const budget = app.config.dailyBudgetUsd;
  const line = (x: typeof s) => `${plural(x.calls, "call")} | ${x.inputTokens} in / ${x.outputTokens} out tokens | $${x.costUsd.toFixed(4)}`;
  const health = Object.entries(app.router.providerStatus())
    .map(([id, h]) => `${PROVIDER_NAMES[id as ProviderId]} ${h}`)
    .join(", ");
  return [
    `Session: ${line(s)}`,
    `Today: ${line(t)} of $${budget.toFixed(2)} budget ($${Math.max(0, budget - spent).toFixed(4)} left)`,
    ...claudeLine(app),
    `Providers: ${health}`,
    `Mode: ${state.only ? `${PROVIDER_NAMES[state.only]} only` : "auto (configured providers)"}`,
  ].join("\n");
}

/** Everything at a glance (/status, and the MCP server's impex_status). Never includes key values. */
export function statusReport(app: App): string {
  const { config } = app;
  const plan = app.modelPlan();
  const health = app.router.providerStatus();
  const providers = app.providers.map((p) => `${PROVIDER_NAMES[p]} ${health[p] ?? "ok"} (${app.modelOf(p)})`);
  const spent = app.usage.todaySpentUsd();
  const onOff = (on: boolean) => (on ? "on" : "not set up");
  const specs = app.tools.specs();
  const mcpTools = specs.filter((s) => s.name.includes("__")).length;
  return [
    `Providers: ${providers.join(", ") || "none"}`,
    `Effort: ${plan.effort}`,
    `Budget: $${spent.toFixed(4)} of $${config.dailyBudgetUsd.toFixed(2)} spent today (${Math.round(plan.budgetLeft * 100)}% left); $${config.limits.maxCostUsd.toFixed(2)} per task`,
    ...claudeLine(app),
    `Autonomy: ${app.autonomy()}${app.autonomy() !== config.autonomy ? " (set in the IMPEX window)" : ""}`,
    `Interfaces: Telegram ${onOff(Boolean(config.secrets.telegramToken))}, Email ${onOff(Boolean(app.gmail))}, HTTP API ${onOff(Boolean(config.secrets.apiToken))}`,
    `Tools: ${specs.length}${mcpTools ? ` (${mcpTools} from MCP servers)` : ""}`,
    `Memory: ${plural(app.memory.current().length, "item")} | Skills: ${app.skills.list().length} | Lessons: ${app.insights.list().length} | Schedule: ${plural(app.schedule.list().length, "job")} | Goals: ${app.goals.list().filter((g) => g.status === "active").length} active | Unfinished tasks: ${app.recentTasks(50).filter(isUnfinished).length}`,
    `Connections: ${app.connections.list().map((c) => `${c.name} (${c.status === "connected" ? `${c.tools} tools` : c.status === "sign_in" ? "needs sign-in" : "error"})`).join(", ") || "none"} | Reaches you on: ${["the IMPEX window", ...app.notifier.channels()].join(", ")}`,
    `Voice: ${app.voice.canTranscribe() ? "hears you (Whisper)" : "browser only"}${app.voice.speechEngine() ? `, speaks with ${app.voice.speechEngine()}` : ""} | Vision: ${app.router.canSee() ? "can see pictures" : "no model that sees pictures is available"}`,
  ].join("\n");
}

/** The conversation as Markdown: what Michael and IMPEX said (tool traffic and internal notes left out). */
export function sessionMarkdown(session: Session): string {
  const turns = session.messages.filter((m) => m.role !== "tool" && !m.internal && m.text.trim());
  return [`# IMPEX conversation ${session.id}`, ...turns.map((m) => `**${m.role === "user" ? "Michael" : "IMPEX"}:**\n\n${m.text.trim()}`)].join("\n\n") + "\n";
}

const snippet = (s: string, n = 100) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 3)}...` : flat;
};

/** /find: long-term memory by relevance, saved conversations by exact words. */
function findReport(app: App, query: string): string {
  const lines: string[] = [];
  for (const m of app.memory.search(query, 5)) lines.push(`memory [${m.id}] (${m.kind}) ${snippet(m.text)}`);
  let shown = 0;
  for (const s of app.sessions.list(200)) {
    if (shown >= 10) break;
    const hit = app.sessions.load(s.id)?.messages.find((m) => m.role !== "tool" && !m.internal && m.text.toLowerCase().includes(query));
    if (!hit) continue;
    const at = Math.max(0, hit.text.toLowerCase().indexOf(query) - 30);
    lines.push(`session ${s.id.slice(0, 8)}  ${s.updatedAt.slice(0, 10)}  ${at ? "..." : ""}${snippet(hit.text.slice(at))}`);
    shown++;
  }
  return lines.length ? [...lines, ...(shown ? ["Continue a conversation with /resume <id>."] : [])].join("\n") : `Nothing found for "${query}".`;
}

/** Show the active autonomy mode when Michael raised it. */
export function autonomyNote(app: App): string {
  const level = app.config.autonomy;
  return level === "ask" ? "" : ` Autonomy: ${level} (asks after reading untrusted content).`;
}

export function startupLine(app: App): string {
  const providers = app.providers.map((p) => `${PROVIDER_NAMES[p]} (${app.modelOf(p)})`).join(", ");
  const spent = app.usage.todaySpentUsd();
  return `IMPEX ready. Providers: ${providers}. Today: ${spent.toFixed(4)} of ${app.config.dailyBudgetUsd.toFixed(2)}.${autonomyNote(app)} Type /help for commands.`;
}

export function runCommand(app: App, state: CliState, cmd: { name: string; arg?: string }, io: CliIO): "continue" | "exit" {
  switch (cmd.name) {
    case "help":
      io.out(HELP);
      return "continue";
    case "exit":
    case "quit":
      return "exit";
    case "clear":
      state.session = app.orchestrator.createSession();
      io.out("Started a new session.");
      return "continue";
    case "tools": {
      const width = Math.max(...app.tools.specs().map((s) => s.name.length));
      io.out(
        app.tools.specs().map((s) => {
          const t = app.tools.get(s.name)!;
          const level = app.autonomy();
          const policy = t.risk === "read_only" ? "read-only"
            : level !== "ask" ? `${t.risk} (asks after reading untrusted content)`
            : t.risk === "reversible" && app.grants.has(t.name) ? "reversible (allowed)" : `${t.risk} (asks first)`;
          return `${s.name.padEnd(width)}  ${policy}`;
        }).join("\n"),
      );
      return "continue";
    }
    case "tasks": {
      const tasks = app.recentTasks(15);
      if (!tasks.length) {
        io.out("No tasks yet.");
        return "continue";
      }
      const lines = tasks.map((t) => {
        const steps = t.plan?.steps ?? [];
        const plan = steps.length ? `plan ${steps.filter((s) => s.status === "done").length}/${steps.length}` : "";
        const objective = t.objective.replace(/\s+/g, " ");
        const shown = objective.length > 70 ? `${objective.slice(0, 67)}...` : objective;
        return `${t.startedAt.slice(0, 16).replace("T", " ")}  ${t.status.padEnd(9)}  ${t.sessionId.slice(0, 8)}  ${plan.padEnd(8)}  ${shown}`;
      });
      const open = tasks.filter(isUnfinished).length;
      if (open) lines.push(`${open} unfinished. Continue one with /resume <id> and say "continue".`);
      io.out(lines.join("\n"));
      return "continue";
    }
    case "history": {
      io.out(app.activity.command(cmd.arg));
      return "continue";
    }
    case "deleted": {
      const gone = app.sessions.deleted(20);
      io.out(gone.length ? gone.map((s) => `${s.key}  ${localWhen(Date.parse(s.deletedAt), localZone())}  ${s.title}`).join("\n") : "No deleted conversations.");
      return "continue";
    }
    case "restore": {
      const r = app.sessions.restore(cmd.arg?.trim() ?? "");
      io.out(typeof r === "object" ? `"${r.title}" is back: /resume ${r.id.slice(0, 8)}` : r === "taken" ? "That conversation is there already." : r === "damaged" ? "Its file is damaged, so it cannot come back." : "No such deleted conversation. /deleted lists them.");
      return "continue";
    }
    case "schedule": {
      const jobs = app.schedule.list();
      io.out(jobs.length ? jobs.map((j) => `[${j.id}] next ${j.nextRunAt} (${describeRepeat(j)}${j.quiet ? ", watch" : ""}): ${j.objective}`).join("\n") : "No scheduled tasks.");
      return "continue";
    }
    case "lessons": {
      const learned = app.insights.list().slice(0, 30).map((i) => `- [${i.id}] (${i.source}) When ${i.when}: ${i.advice}`);
      const failures = app.experience.lessons(20).map((x) => `- ${x}`);
      const out = [...(learned.length ? ["Lessons learned:", ...learned] : []), ...(failures.length ? ["Repeated tool failures:", ...failures] : [])];
      io.out(out.length ? out.join("\n") : "No lessons yet (a tool has to fail in the same place twice).");
      return "continue";
    }
    case "ops": {
      io.out(describeOps(opsSnapshot(app)));
      return "continue";
    }
    case "halt": {
      app.halt.halt(cmd.arg ?? "", "cli");
      app.logger.warn("halt_on", { by: "cli" });
      io.out("Emergency stop ON: nothing that changes anything runs until /unhalt. Reading and answering still work.");
      return "continue";
    }
    case "unhalt": {
      app.halt.resume("cli");
      app.logger.warn("halt_lifted", { by: "cli" });
      io.out("Emergency stop lifted.");
      return "continue";
    }
    case "goals": {
      const goals = app.goals.list();
      io.out(goals.length ? goals.map((g) => describeGoal(g)).join("\n") : 'No goals. Ask IMPEX to "work on ... in the background".');
      return "continue";
    }
    case "connections": {
      const list = app.connections.list();
      io.out(list.length ? list.map((c) => `- ${describeConnection(c)}`).join("\n") : 'No connections yet. Ask IMPEX to "connect to Notion" (or Higgsfield, Slack, Linear...), or use Connections in the IMPEX window.');
      return "continue";
    }
    case "inbox": {
      const items = app.inbox.after(Math.max(0, app.inbox.latestId() - 10));
      io.out(items.length ? items.map((i) => `${i.ts.slice(0, 16).replace("T", " ")}  ${i.title ? `${i.title}: ` : ""}${i.text.replace(/\s+/g, " ").slice(0, 200)}`).join("\n") : "Nothing yet: IMPEX has not messaged you on its own.");
      return "continue";
    }
    case "sessions": {
      const list = app.sessions.list(10);
      io.out(list.length ? list.map((s) => `${s.id.slice(0, 8)}  ${s.updatedAt.slice(0, 16).replace("T", " ")}  ${String(s.messages).padStart(3)} msgs  ${s.title}`).join("\n") : "No saved conversations yet.");
      return "continue";
    }
    case "resume": {
      const target = cmd.arg ? app.sessions.find(cmd.arg) : app.sessions.list(10).find((s) => s.id !== state.session.id);
      const loaded = target && app.sessions.load(target.id);
      if (!loaded) {
        io.out(cmd.arg ? `No single saved conversation matches "${cmd.arg}" (see /sessions).` : "No other saved conversation to resume.");
        return "continue";
      }
      state.session = loaded;
      io.out(`Resumed ${loaded.id.slice(0, 8)} (${loaded.messages.length} messages): ${target.title}`);
      return "continue";
    }
    case "memory": {
      const items = app.memory.current();
      io.out(items.length ? items.map((m) => `[${m.id}] (${m.kind}) ${m.text}`).join("\n") : "No memories yet.");
      return "continue";
    }
    case "usage":
      io.out(usageReport(app, state));
      return "continue";
    case "skills": {
      const list = app.skills.list();
      io.out(list.length ? list.map((s) => `${s.name}  (used ${s.uses}x${s.wins || s.fails ? `, ${s.wins ?? 0} ok / ${s.fails ?? 0} failed` : ""})  ${s.description}`).join("\n") : 'No skills yet. After a task goes well, say "save that as a skill".');
      return "continue";
    }
    case "status":
      io.out(statusReport(app));
      return "continue";
    case "find":
      if (cmd.arg) io.out(findReport(app, cmd.arg)); else io.err("Usage: /find <words>");
      return "continue";
    case "export": {
      if (!state.session.messages.length) {
        io.out("Nothing to export yet.");
        return "continue";
      }
      const dir = path.join(app.config.dataDir, "exports");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${state.session.id.slice(0, 8)}.md`);
      fs.writeFileSync(file, sessionMarkdown(state.session), "utf8");
      io.out(`Saved ${file}`);
      return "continue";
    }
    case "use": {
      if (cmd.arg === "auto") {
        delete state.only;
        io.out("Using automatic fallback (configured providers).");
        return "continue";
      }
      const target = cmd.arg ? USE_TARGETS[cmd.arg] : undefined;
      if (!target) {
        io.out(`Usage: /use ${Object.keys(USE_TARGETS).filter((k) => app.providers.includes(USE_TARGETS[k]!)).concat("auto").join("|")}`);
      } else if (!app.providers.includes(target)) {
        io.out(`${PROVIDER_NAMES[target]} is not enabled (its API key is not set).`);
      } else {
        state.only = target;
        io.out(`Using ${PROVIDER_NAMES[target]} only. /use auto restores fallback.`);
      }
      return "continue";
    }
    default:
      io.out(`Unknown command: /${cmd.name} (try /help)`);
      return "continue";
  }
}

/** Any program can start a command line, so what is typed there spends nothing (ADR-0402). Said when it names a paid model. */
export const notPaidHere = (app: App, text: string): string[] =>
  namedHelper(text) && app.claude.status().state === "on" ? ["Claude answers only in the IMPEX window and on your phone, not in a terminal: a free model did this."] : [];

/** Handle one REPL line. Never throws for model failures; prints them instead. */
/** /backup, also as the one thing IMPEX is started for (ADR-0419). A restore is put in place at the next start: this IMPEX has the data open. */
export async function runBackup(app: App, arg: string | undefined, io: CliIO, approve?: (req: ApprovalRequest) => Promise<boolean>): Promise<number> {
  const words = (arg ?? "").split(/\s+/).filter(Boolean);
  const ask = async (question: string) => {
    io.out(question);
    if (!approve) io.out("To say yes here, add --yes.");
    return approve && (await approve({ tool: "data_backup", risk: "consequential", input: { action: "restore", which: words[1] } } as ApprovalRequest)) ? "yes" : "";
  };
  try { return await backupCommand({ dataDir: app.config.dataDir, dir: app.config.backups.dir }, words, { out: io.out, ask, open: true }); } catch (e) { io.err((e as Error).message); return 1; }
}

export async function processLine(
  app: App,
  state: CliState,
  line: string,
  io: CliIO,
  signal?: AbortSignal,
  approve?: (req: ApprovalRequest) => Promise<boolean>,
  ask?: HandleOptions["ask"],
): Promise<"continue" | "exit"> {
  const input = parseInput(line);
  if (input.type === "empty") return "continue";
  if (input.type === "command" && input.name === "backup") { await runBackup(app, input.arg, io, approve); return "continue"; }
  if (input.type === "command") return runCommand(app, state, input, io);
  const heard = app.safeword.hear(input.text, state.piped ? "elsewhere" : "terminal"); // his safeword counts here (ADR-0404)
  const note = heard.act?.();
  if (note) io.out(note);
  if (heard.act && !heard.text) return "continue";
  try {
    const hint = hereNote(heard.text);
    const r = await app.orchestrator.handle(state.session, heard.text, {
      ...(hint ? { systemHint: hint } : {}),
      ...(state.piped ? {} : { fullAccess: app.safeword.access.forTask("terminal") }),
      ...(signal ? { signal } : {}),
      freeOnly: true,
      ...(state.only ? { onlyProvider: state.only } : {}),
      onStep: (s) => io.out(formatStep(s)),
      onPlan: planPrinter(io.out),
      onWait: (p, ms) => io.out(formatWait(p, ms)),
      ...(approve ? { approve } : {}),
      ...(ask ? { ask } : {}),
    });
    if (r.text) io.out(r.text);
    for (const l of filesFooter(whereFilesAre(r.steps, app.workspaces.root))) io.out(l);
    for (const n of [...r.notices, ...notPaidHere(app, input.text)]) io.out(`! ${n}`);
    io.out(formatFooter(r));
  } catch (e) {
    if (e instanceof ModelError && e.kind === "CANCELLED") io.err("Cancelled.");
    else io.err(app.logger.redact(formatError(e, app.config.logLevel === "debug")));
  }
  return "continue";
}
