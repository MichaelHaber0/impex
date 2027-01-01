// How long a command may run when the model did not say (E-2927). On the owner's PC 59 commands ran out of time, 38 of them
// at the default of one or two minutes, and most were a test run, a build or an install: work that takes minutes by its
// nature. The model read "timed out after 60s", ran it again the same way, and the tool was then left alone for a while.
import { TEST_COMMAND } from "../shared/exit-codes.ts";

/** Fetching and building by the command's own words. */
const BUILDS_OR_INSTALLS = /\b(?:npm (?:ci|i|install|run build|rebuild)|pnpm (?:i|install|build|test)|yarn (?:install|build|test)|pip3? install|py(?:thon3?)? -m pip install|cargo install|dotnet (?:restore|publish)|git clone|docker (?:build|pull)|winget install|choco install|apt(?:-get)? install|brew install|playwright install)\b/i;

/** What never ends by itself, a server or a watcher, also behind an install: it would hold the job for the whole ten minutes. */
const STAYS = /(?<!no-)\bwatch(?:All)?\b(?!=false)|\b(?:tsc|mocha)\b[^|;&]*\s-w\b|\b(?:npm|pnpm|yarn) (?:run )?(?:dev|start|serve|preview)\b/i;

/** The limit for a test run, a build or an install that names none: ten minutes. Below the registry's own backstop of fifteen. */
export const LONG_RUN_S = 600;

/** Seconds this command may run: what the call asked for, else ten minutes for work that takes minutes, else the tool's usual limit. */
export const timeLimit = (command: string, asked: number | undefined, usual: number): number =>
  asked ?? ((TEST_COMMAND.test(command) || BUILDS_OR_INSTALLS.test(command)) && !STAYS.test(command) ? Math.max(usual, LONG_RUN_S) : usual);

/**
 * The failure of a command that was stopped at its limit, with the facts the next try needs: which limit it was and how far it
 * can go. Only facts: whether to run it again is the model's to decide with the rest of the answer (a push may have gone out).
 */
export function outOfTime(e: unknown, seconds: number, asked: number | undefined, most: number): unknown {
  if (!(e instanceof Error) || !e.message.startsWith(`timed out after ${seconds}s`)) return e;
  const which = asked === undefined ? (seconds > 120 ? ", the limit for a test run, a build or an install" : ", the limit when timeout_s is not given") : "";
  return new Error(`${e.message}\n[Stopped at ${seconds} s${which}. ${seconds < most ? `timeout_s can be up to ${most}.` : "That is the most this tool waits: run a smaller part of it."}]`, { cause: e });
}
