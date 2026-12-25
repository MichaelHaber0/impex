import readline from "node:readline";
import { connectMcp, createApp, type App } from "../app.ts";
import { ConfigError, loadConfig, type Config } from "../config/index.ts";
import { explainLines } from "../setup/friendly.ts";
import { onlyStops } from "../chat/plain-ops.ts";
import { ModelError, type ApprovalRequest, type HandleOptions } from "../orchestrator.ts";
import { questionOf } from "../shared/approval.ts";
import { OWN_MARK } from "../shared/own-window.ts";
import { TYPED_MYSELF } from "../tools/builtin/hands.ts";
import { COMMANDS, USAGE, formatError, formatFooter, formatStep, formatWait, notPaidHere, parseInput, planPrinter, processLine, runCommand, startupLine, type CliIO, type CliState } from "./commands.ts";

export interface MainDeps extends CliIO {
  env: Record<string, string | undefined>;
  makeApp?: (config: Config) => App;
}

/** Returns the process exit code: 0 success, 1 config/model failure, 130 cancelled. */
export async function main(argv: string[], deps: MainDeps): Promise<number> {
  if (argv[0] === "-h" || argv[0] === "--help") {
    deps.out(USAGE);
    return 0;
  }
  let config: Config;
  try {
    config = loadConfig(deps.env);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    deps.err(explainLines(e));
    return 1;
  }
  const app = (deps.makeApp ?? ((c: Config) => createApp(c)))(config);
  const io: CliIO = { out: deps.out, err: deps.err };
  for (const w of config.warnings) io.err(`! ${w}`);

  try {
    const mcp = await connectMcp(app, config.mcpConfigFile);
    for (const s of mcp.connected) io.err(`MCP: ${s.name} (${s.tools} tools)`);
    for (const f of mcp.failed) io.err(`! MCP server ${f.name} unavailable: ${f.error}`);
  } catch (e) {
    io.err(`! ${app.logger.redact(e instanceof Error ? e.message : String(e))}`); // bad impex.mcp.json: run without MCP
  }

  try {
    const text = argv.join(" ").trim();
    return text ? await oneShot(app, text, io) : await repl(app, io);
  } finally {
    app.close();
  }
}

async function oneShot(app: App, text: string, io: CliIO): Promise<number> {
  const input = parseInput(text);
  const state: CliState = { session: app.orchestrator.createSession() };
  if (input.type === "command") {
    runCommand(app, state, input, io);
    return COMMANDS.has(input.name) ? 0 : 1;
  }
  const ac = new AbortController();
  const onSigint = () => ac.abort();
  process.once("SIGINT", onSigint);
  try {
    const r = await app.orchestrator.handle(state.session, text, { signal: ac.signal, freeOnly: true, onStep: (s) => io.err(formatStep(s)), onPlan: planPrinter(io.err), onWait: (p, ms) => io.err(formatWait(p, ms)) });
    // stdout carries only the answer, so one-shot output can be piped; the rest goes to stderr.
    if (r.text) io.out(r.text);
    for (const n of [...r.notices, ...notPaidHere(app, text)]) io.err(`! ${n}`);
    io.err(formatFooter(r));
    return 0;
  } catch (e) {
    if (e instanceof ModelError && e.kind === "CANCELLED") {
      io.err("Cancelled.");
      return 130;
    }
    io.err(app.logger.redact(formatError(e, app.config.logLevel === "debug")));
    return 1;
  } finally {
    process.off("SIGINT", onSigint);
  }
}

export async function repl(
  app: App,
  io: CliIO,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<number> {
  const terminal = Boolean((input as { isTTY?: boolean }).isTTY);
  const rl = readline.createInterface({ input, output, terminal });
  const state: CliState = { session: app.orchestrator.createSession() };
  let inFlight: AbortController | null = null;
  // Input can end (EOF, piped input) while a reply is in flight; buffered lines are still
  // delivered by the iterator, but prompting a closed interface throws.
  let closed = false;
  rl.on("close", () => (closed = true));

  // Ctrl+C: cancel the reply in progress; at the prompt, quit.
  rl.on("SIGINT", () => {
    if (inFlight) inFlight.abort();
    else if (rl.line.length > 0) {
      // Half-typed line: discard it (like a shell) instead of quitting.
      rl.write(null, { ctrl: true, name: "e" }); // to end of line,
      rl.write(null, { ctrl: true, name: "u" }); // then delete everything before the cursor
      io.out("");
      rl.prompt();
    } else rl.close();
  });

  io.out(startupLine(app));
  rl.setPrompt("impex> ");
  const prompt = () => {
    if (terminal && process.platform === "win32") process.title = `IMPEX${OWN_MARK}`; // its own keyboard never types in this window (ADR-0408)
    rl.prompt();
  };
  prompt();
  try {
    for await (const line of rl) {
      if (line.trim() && !onlyStops(line) && await app.hands.justNow()) {
        io.out(TYPED_MYSELF);
        if (!closed) prompt();
        continue;
      }
      const ac = (inFlight = new AbortController());
      // Consequential actions ask first (READ.md §7). Ctrl+C or end of input counts as "no".
      const approve = (req: ApprovalRequest) =>
        new Promise<boolean>((resolve) => {
          if (closed || ac.signal.aborted) return resolve(false);
          io.out(`  ? IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}): ${JSON.stringify(req.input)}`);
          const { why } = questionOf(req);
          if (why) io.out(`    ${why}`);
          ac.signal.addEventListener("abort", () => resolve(false), { once: true });
          rl.once("close", () => resolve(false)); // Ctrl+D / end of input = no
          rl.question("    Allow? [y/N] ", { signal: ac.signal }, (answer) => resolve(/^\s*y(es)?\s*$/i.test(answer) && !app.hands.lately()));
        });
      // A question of the task itself: there is no pop-up in a terminal (E-1410).
      const ask: HandleOptions["ask"] = ({ question, kind }, signal) =>
        new Promise((resolve) => {
          if (closed || signal.aborted) return resolve(undefined);
          io.out(`  ? ${question}`);
          signal.addEventListener("abort", () => resolve(undefined), { once: true });
          rl.once("close", () => resolve(undefined));
          rl.question(kind === "done" ? "    Press Enter when you did it: " : "    > ", { signal }, (said) => { const text = said.trim() || (kind === "done" ? "done" : ""); resolve(text ? { text } : undefined); });
        });
      const next = await processLine(app, state, line, io, ac.signal, approve, ask);
      inFlight = null;
      if (next === "exit") break;
      if (!closed) prompt();
    }
  } finally {
    rl.close();
  }
  return 0;
}
