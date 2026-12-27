import readline from "node:readline";
import { connectMcp, createApp, type App } from "../app.ts";
import { ConfigError, loadConfig, type Config } from "../config/index.ts";
import { applyRestore } from "../recovery/backup.ts";
import { heldByRunningImpex } from "../setup/data-folder.ts";
import { explainLines } from "../setup/friendly.ts";
import { onlyStops } from "../chat/plain-ops.ts";
import { ModelError, type ApprovalRequest, type HandleOptions } from "../orchestrator.ts";
import { OPENED, questionOf } from "../shared/approval.ts";
import { filesFooter, hereNote, whereFilesAre } from "./here.ts";
import { COMMANDS, USAGE, formatError, formatFooter, formatStep, formatWait, notPaidHere, parseInput, planPrinter, processLine, runBackup, runCommand, startupLine, type CliIO, type CliState } from "./commands.ts";
import { OWN_MARK } from "../shared/own-window.ts";
import { TYPED_MYSELF } from "../tools/builtin/hands.ts";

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
  // A backup he asked to put back, before anything opens the data (ADR-0419); a running IMPEX does it at its own next start.
  try {
    const restored = heldByRunningImpex(config.dataDir) ? undefined : await applyRestore({ dataDir: config.dataDir, dir: config.backups.dir });
    if (restored) deps.err(restored);
  } catch (e) { deps.err(`! The backup is not back yet: ${(e as Error).message}`); }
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
    if (input.name === "backup") return runBackup(app, input.arg, io);
    runCommand(app, state, input, io);
    return COMMANDS.has(input.name) && !(input.name === "find" && !input.arg) ? 0 : 1;
  }
  // A command line stays in the history file of the shell, so his safeword opens nothing here (ADR-0404).
  const words = app.safeword.clean(text);
  if (words !== text) io.err("! Your safeword only counts at the impex> prompt. This one now stands in the history of your shell: take it out there.");
  if (!words) return 1;
  const ac = new AbortController();
  const onSigint = () => ac.abort();
  process.once("SIGINT", onSigint);
  try {
    const hint = hereNote(words);
    const r = await app.orchestrator.handle(state.session, words, { ...(hint ? { systemHint: hint } : {}), signal: ac.signal, freeOnly: true, onStep: (s) => io.err(formatStep(s)), onPlan: planPrinter(io.err), onWait: (p, ms) => io.err(formatWait(p, ms)) });
    // stdout carries only the answer, so one-shot output can be piped; the rest goes to stderr.
    if (r.text) io.out(r.text);
    for (const l of filesFooter(whereFilesAre(r.steps, app.workspaces.root))) io.err(l);
    for (const n of [...r.notices, ...notPaidHere(app, text)]) io.err(`! ${n}`);
    io.err(formatFooter(r));
    return 0;
  } catch (e) {
    if (e instanceof ModelError && e.kind === "CANCELLED") {
      io.err("Cancelled.");
      return 130;
    }
    io.err(app.logger.redact(formatError(e, app.config.logLevel === "debug", true)));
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
  const state: CliState = { session: app.orchestrator.createSession(), ...(terminal ? {} : { piped: true }) };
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
          ac.signal.addEventListener("abort", () => resolve(false), { once: true });
          rl.once("close", () => resolve(false)); // Ctrl+D / end of input = no
          const ask = () => {
            io.out(`  ? IMPEX wants to run ${req.tool} (${req.risk.replace("_", "-")}): ${JSON.stringify(req.input)}`);
            const { why } = questionOf(req);
            if (why) io.out(`    ${why}`);
            rl.question("    Allow? [y/N] ", { signal: ac.signal }, (answer) => {
              if (app.hands.lately()) return resolve(false); // IMPEX was typing itself: not his answer (ADR-0408)
              // His safeword is the yes to it (ADR-0404), unless it is a question that always needs his own.
              const heard = app.safeword.hear(answer, terminal ? "terminal" : "elsewhere");
              const note = heard.act?.();
              if (note) io.out(note);
              if (!heard.alone || !app.safeword.access.until()) return resolve(/^\s*y(es)?\s*$/i.test(answer));
              io.out(req.stays ? OPENED.stays : OPENED.answered);
              if (req.stays) ask(); else resolve(true);
            });
          };
          ask();
        });
      // A question of the task itself: there is no pop-up in a terminal (E-1410).
      const ask: HandleOptions["ask"] = ({ question, kind }, signal) =>
        new Promise((resolve) => {
          if (closed || signal.aborted) return resolve(undefined);
          io.out(`  ? ${question}`);
          signal.addEventListener("abort", () => resolve(undefined), { once: true });
          rl.once("close", () => resolve(undefined));
          const put = (): void => rl.question(kind === "done" ? "    Press Enter when you did it: " : "    > ", { signal }, (said) => {
            // His safeword goes out before a model reads the answer; alone it answers nothing, so the question stays (ADR-0404).
            const heard = app.safeword.hear(said, terminal ? "terminal" : "elsewhere"), note = heard.act?.();
            if (note) io.out(note);
            const text = heard.text.trim() || (kind === "done" && !said.trim() ? "done" : "");
            if (!text && said.trim()) return put();
            resolve(text ? { text } : undefined);
          });
          put();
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
