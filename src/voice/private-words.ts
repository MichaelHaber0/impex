// Which words repeat Michael's private business data. Two places get only the text and have to know: speech (E-1481), where the window,
// Telegram, iMessage and calls hand over one sentence of an answer that may not go to a voice service with unknown terms; and an inline
// reply (E-1498), where a report made from his mail comes back as a quote in a chat that holds nothing private yet. So the answers and
// alerts that were made with private data are remembered here and compared word by word, as they are read aloud or shown on a phone:
// without the targets of links, addresses and blocks of code.
import { SAYS_NOTHING } from "../models/private-data.ts";

const RUN = 5;
const KEEP = 200;
/** So many places of a quote are looked at: enough to tell, and a long one costs no more than a short one. */
const PLACES = 24;

export interface PrivateWords {
  /** An answer or alert that was made with private data. */
  note(text: string): void;
  /** For speech: this text shares five words in a row with one of them. */
  has(text: string): boolean;
  /**
   * For a quote: this text was cut from one of them. Half of its places have to stand in that one, because "Let me know if you want
   * me to" ends private and ordinary answers alike; fewer than five words have to be a whole line of it, and say something:
   * "Done." and "By Friday." tell nobody anything.
   */
  quotes(text: string): boolean;
}

interface Kept { flat: string; short: Set<string> }

const LINKS_AND_CODE = /```[\s\S]*?(?:```|$)|\]\([^)\s]*\)?|https?:\/\/\S+|\b(?:a|the) link\b|\((?:link|code omitted)\)/gi;
const words = (text: string): string[] => text.replace(LINKS_AND_CODE, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const kept = (text: string): Kept => ({
  flat: ` ${words(text).join(" ")} `,
  short: new Set(text.split("\n").map(words).filter((w) => w.length > 0 && w.length < RUN).map((w) => w.join(" "))),
});

/** `earlier`: private answers and alerts from before this start, read once when they are first asked for. */
export function createPrivateWords(earlier: () => string[] = () => []): PrivateWords {
  const now: Kept[] = [];
  let old: Kept[] | undefined;
  const all = () => [...now, ...(old ??= earlier().map(kept))];
  const run = (w: string[], at: number) => ` ${w.slice(at, at + RUN).join(" ")} `;
  return {
    note(text) {
      now.push(kept(text));
      if (now.length > KEEP) now.shift();
    },
    has(text) {
      const w = words(text);
      if (!w.length) return false;
      const list = all();
      for (let at = 0; at === 0 || at + RUN <= w.length; at++) {
        const words = run(w, at);
        if (list.some((k) => k.flat.includes(words))) return true;
      }
      return false;
    },
    quotes(text) {
      const w = words(text);
      if (w.length < RUN) return w.some((x) => !SAYS_NOTHING.has(x)) && all().some((k) => k.short.has(w.join(" ")));
      const places = w.length - RUN + 1, looks = Math.min(PLACES, places);
      const runs = Array.from({ length: looks }, (_, i) => run(w, Math.floor((i * places) / looks)));
      return all().some((k) => {
        let missed = 0;
        for (const r of runs) if (!k.flat.includes(r) && ++missed * 2 > runs.length) return false;
        return true;
      });
    },
  };
}
