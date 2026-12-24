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
