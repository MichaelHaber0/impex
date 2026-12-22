// Preloaded (node --import) into a real IMPEX by start-and-end.test.ts: once IMPEX runs, something breaks that nobody
// catches, the way it did on the owner's PC on 2026-12-22 (E-1552). The message holds a key, which must not reach a log.
import fs from "node:fs";
import path from "node:path";

const lock = path.join(process.env.IMPEX_DATA_DIR ?? "data", "impex.lock");

async function breakSomething(): Promise<void> {
  throw new TypeError(`something broke with the key ${process.env.GROQ_API_KEY}`);
}

const timer = setInterval(() => {
  if (!fs.existsSync(lock)) return;
  clearInterval(timer);
  setTimeout(() => void breakSomething(), 1_500);
}, 50);
