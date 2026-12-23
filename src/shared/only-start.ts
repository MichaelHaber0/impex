// A long tool result of which only the start is sent to the model again (it read the whole when it came).
//
// Two things made a whole file look broken there (E-1568, live 2026-12-22): the text was cut inside a line, so `33| });` ended as
// `33| }`, and the note under it said "shortened" while the first line still said "lines 18-125 of 125". A check of a finished goal
// reported the file as "truncated at line 33" and refuted the goal. So the start ends where a line ends, and the note says whose
// doing it is and that nothing is missing in the file itself.

/** The note under the start of a result. `why`: what makes IMPEX repeat only that, in a few words. */
export const onlyStartNote = (why: string): string => `[IMPEX repeats only the start of this ${why}. The file, page or output itself is complete: call the tool again to see the rest.]`;

/** The first `keep` characters of `text`, ended at the end of a line (a text of very long lines is ended where the bound is). */
export function startOf(text: string, keep: number): string {
  if (text.length <= keep) return text;
  const line = text.lastIndexOf("\n", keep);
  return text.slice(0, line >= keep / 2 ? line : keep);
}
