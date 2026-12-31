// What Dive may read out of IMPEX's long-term memory (src/memory/, E-2694): the notes that match a question, as their bare text. Matches only, never
// the newest notes as filling; no how-to-answer preferences; a note written during a task with private data only when the user chose Private.
// Which of them names a secret is decided in session.ts, right before anything goes to a model.
import type { MemoryStore } from "../memory/store.ts";

export const aboutFrom = (memory: Pick<MemoryStore, "search">) => (question: string, secret: boolean): string[] =>
  memory.search(question, 8).filter((m) => !m.dim && (secret || !m.private)).map((m) => m.text);
