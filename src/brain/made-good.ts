// A change of a file that failed and was then made another way (E-1588, E-1643): write_code refused because the file is
// there already, then `cat > file` in a command; an edit whose old text was not found, then `sed -i`. A command's words do
// not prove that (a `sed` that matches nothing ends well, a `cp` may put the old text back), so the file itself is read
// again: it must hold what the failed call wanted to put there and what it lacked then. Compared here, never logged or kept.
import path from "node:path";
import { readStart } from "../shared/read-start.ts";
import type { StepRecord } from "./agent.ts";

const FILE_TOOLS = new Set(["write_code", "edit_code", "write_file", "edit_file"]);
const MAX_BYTES = 2_000_000;

const textOf = (file: string): string => {
  try { const { data, more } = readStart(file, MAX_BYTES); return more ? "" : data.toString("utf8"); } catch { return ""; } // it may hold more than it says (E-1767)
};
const even = (text: string) => text.replace(/\s+/g, " ").trim();
const wordsIn = (text: string) => new Set(text.match(/[\p{L}\p{N}_]+/gu) ?? []);

interface Wanted {
  step: StepRecord; file: string; text: string;
  /** The text to be replaced, of an edit; none when the whole file was to be written. */
  old?: string;
  /** The words of the text that the file did not have when the call failed, and whether it had all of the text. */
  lacked: string[]; had: boolean;
}

function holds(w: Wanted): boolean {
  const now = even(textOf(w.file)), text = even(w.text), there = wordsIn(now);
  if (w.old === undefined ? now === text : now.includes(text) && (!w.had || !now.replaceAll(text, " ").includes(even(w.old)))) return true; // an edit made before, too
  return w.lacked.length > 0 && w.lacked.filter((x) => there.has(x)).length * 2 >= w.lacked.length;
}

export interface FailedChanges {
  /** A file tool failed: its file is remembered with what it lacks. Call it before anything else runs. */
  add(step: StepRecord): void;
  /** Marks each of those steps by what its file holds now (`madeGood`). */
  settle(): void;
}

export function createFailedChanges(): FailedChanges {
  const open: Wanted[] = [];
  return {
    add(step) {
      if (step.ok || step.denied || step.unknown || !FILE_TOOLS.has(step.tool)) return;
      const { path: name, old_text: old, ...rest } = (step.input && typeof step.input === "object" ? step.input : {}) as Record<string, unknown>;
      // The text under whatever key the model put it: a wrong one is why such a call is refused.
      const text = Object.values(rest).filter((v) => typeof v === "string").sort((a, b) => b.length - a.length)[0];
      if (typeof name !== "string" || !name || !text?.trim() || old === text) return; // the same old and new text asks for nothing, so nothing in the file can show that it was done
      const file = path.resolve(name), now = textOf(file), there = wordsIn(now);
      open.push({ step, file, text, ...(typeof old === "string" ? { old } : rest.append === true ? { old: "" } : {}), lacked: [...wordsIn(text)].filter((w) => !there.has(w)), had: even(now).includes(even(text)) });
    },
    settle() {
      for (const w of open) if (holds(w)) w.step.madeGood = true; else delete w.step.madeGood;
    },
  };
}
