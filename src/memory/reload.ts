// A store that notices when its file was changed by someone else (the memory sync, ADR-0037): before each use
// it compares the file's modification time with what it last saw, and if it differs it is built again from the
// file. Its own writes are remembered, so they never cause a reload.
import fs from "node:fs";

export function reloading<T extends object>(file: string, make: () => T): T {
  const stamp = () => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return 0;
    }
  };
  let inner = make();
  let seen = stamp();
  return new Proxy({} as T, {
    get(_target, prop) {
      if (stamp() !== seen) {
        inner = make();
        seen = stamp();
      }
      const value = (inner as Record<string | symbol, unknown>)[prop];
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        try {
          return (value as (...a: unknown[]) => unknown).apply(inner, args);
        } finally {
          seen = stamp();
        }
      };
    },
  });
}
