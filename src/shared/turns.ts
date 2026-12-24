import { spawn } from "node:child_process";
import vm from "node:vm";

/**
 * For a long look through many files, called between two of them: every 50 ms the rest of IMPEX has its turn (a message is taken, a stop gets
 * through), and a job that was stopped ends here (E-1963, E-1965).
 */
export function inTurns(signal: AbortSignal): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last > 50) {
      await new Promise((next) => setImmediate(next));
      last = performance.now();
    }
    if (signal.aborted) throw new Error("cancelled");
  };
}

const LOOK = new vm.Script("look()");
let room: vm.Context | undefined;
/**
 * What `look` returns, or undefined once it has taken `ms`. For a pattern that a model wrote: "(a+)+$" needs longer for one line than
 * the world is old, nothing else in IMPEX runs meanwhile, and only the engine's own clock can end it (E-1966). `look` may end
 * anywhere, so it opens, writes and sends nothing.
 */
export function within<T>(ms: number, look: () => T): T | undefined {
  room ??= vm.createContext({});
  room.look = look;
  try {
    return LOOK.runInContext(room, { timeout: ms }) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return undefined;
    throw e;
  } finally {
    room.look = undefined;
  }
}

// Up first, then the pattern twice for each of the two kinds of text: the engine translates it anew for every one of these.
const TRY = "const [s, f] = process.argv.slice(1); require('node:fs').writeSync(1, '.'); const r = new RegExp(s, f); for (const x of ['', '', '\\u4e2d', '\\u4e2d']) r.test(x);";
/**
 * Whether the engine can translate a pattern within a second. It does so at the first use, and `within` has no hold on it then: for
 * "(a|)" sixty times it works longer than anybody waits. Which patterns do that cannot be told from their signs, so the pattern is tried
 * in a process of its own, which can be ended (E-1966). A thread could not: it goes on until the translation is done.
 */
export function translates(re: RegExp, signal: AbortSignal): Promise<boolean> {
  const env = process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
  const child = spawn(process.execPath, ["-e", TRY, "--", re.source, re.flags], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env, signal, killSignal: "SIGKILL" });
  let clock: NodeJS.Timeout | undefined;
  child.stdout.once("data", () => { clock = setTimeout(() => child.kill("SIGKILL"), 1_000); }); // from when it is up: on a small server that alone can take a second
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => { clearTimeout(clock); resolve(code === 0); });
  });
}
