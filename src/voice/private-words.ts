// Which words may not go to a speech service whose terms are unknown (E-1481, the speech side of S-02). Four places ask for speech
// (the window, Telegram, iMessage, calls) and hand over only the text, mostly one sentence of an answer. So the answers that were made
// with Michael's private business data are remembered here, and a text that shares five words in a row with one of them is private too.
const RUN = 5;
const KEEP = 200;

export interface PrivateWords {
  /** An answer that was made with private data. */
  note(text: string): void;
  has(text: string): boolean;
}

/** `earlier`: private answers from before this start, read once when speech is first asked for. */
export function createPrivateWords(earlier: () => string[] = () => []): PrivateWords {
  const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const flat = (text: string): string => ` ${words(text).join(" ")} `;
  const now: string[] = [];
  let old: string[] | undefined;
  return {
    note(text) {
      now.push(flat(text));
      if (now.length > KEEP) now.shift();
    },
    has(text) {
      old ??= earlier().map(flat);
      const w = words(text), run = Math.min(RUN, w.length);
      if (!run) return false;
      for (let i = 0; i + run <= w.length; i++) {
        const piece = ` ${w.slice(i, i + run).join(" ")} `;
        if (now.some((a) => a.includes(piece)) || old.some((a) => a.includes(piece))) return true;
      }
      return false;
    },
  };
}
