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
