// Which chat a request came from, for the tools that run inside it. A reminder Michael asks for in Telegram is
// sent back to that Telegram chat when it is due (Michael, 2026-11-25); one asked for in the app stays in the app.
// AsyncLocalStorage keeps it right when several chat requests run at once.
import { AsyncLocalStorage } from "node:async_hooks";

export interface Origin {
  /** The chat channel, e.g. "telegram". */
  channel: string;
  chatId: number;
}

const store = new AsyncLocalStorage<Origin>();

export function runFromChat<T>(origin: Origin, fn: () => T): T {
  return store.run(origin, fn);
}

export function currentOrigin(): Origin | undefined {
  return store.getStore();
}
