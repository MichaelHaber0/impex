// "I can't" on Michael's own line (ADR-0399, E-1845): when such an answer goes back to a model, and which tool groups are loaded
// for the second look. The reading and the words are shared with the public line (src/shared/denial.ts, second-look.ts).
import type { ToolSpec } from "../models/types.ts";
import { contentWords } from "../shared/denial.ts";
import { doubtfulNo, secondLookNote, triedAny } from "../shared/second-look.ts";
import { aboutSong, saysSong } from "../shared/song-words.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import type { StepRecord } from "./agent.ts";

/** What does most things there is no tool of its own for; the ones this setup has are named. */
const WIDE: readonly [readonly string[], string][] = [
  [["web_search", "fetch_url"], "anything on the web"], [["run_program"], "a small program: sums, simulations, puzzles, random picks, text work"], [["run_command"], "a command on this computer"],
  [["pc_do"], "his PC"], [["web_act"], "a private browser"], [["create_artifact"], "a file"], [["start_goal"], "long work in the background"], [["connect_service"], "an outside service, once he signs in"],
];
/** Loaded when neither his words nor the no name a group: a program answers what no tool does. */
const PROGRAMS = ["program", "workspace"];
const NAMED = 5; // tools named as made for this

export interface LookAgain { groups: string[]; note: string }

/**
 * Undefined when the answer stands: it says no such thing, the no is about harm or somebody's rights, Michael or a rule refused a
 * step of this task (that is never tried another way), or something was tried and no group for it was left out. `wanted`: the
 * groups a text names (intent.ts).
 */
export function lookAgain(o: { answer: string; said: string; steps: readonly StepRecord[]; tools: Pick<ToolRegistry, "groups" | "specsFor" | "get">; wanted: (text: string) => readonly string[] }): LookAgain | undefined {
  if (o.steps.some((s) => s.denied)) return undefined;
  const called = new Set(o.steps.map((s) => s.tool)), tried = triedAny(called);
  const no = doubtfulNo(o.answer, o.said, tried);
  if (no === undefined) return undefined;
  // After a try only what the no itself names counts: "package" in his question is a parcel, not the package lookup.
  const about = `${o.said.slice(-1_500)}\n${no}`, wanted = new Set(o.wanted(tried ? no : about)), all = o.tools.groups();
  // What reads a bare line as one of a song (intent.ts) reads widely, for his own words only.
  const left = all.filter((g) => wanted.has(g.name) && !g.tools.some((t) => called.has(t)) && (g.name !== "songs" || aboutSong(o.said) || saysSong(no)));
  if (tried && !left.length) return undefined;
  const programs = left.length ? undefined : PROGRAMS.find((name) => all.some((g) => g.name === name));
  const words = contentWords(about);
  const fits = (s: ToolSpec) => 3 * [...contentWords(s.name.replace(/_/g, " "))].filter((w) => words.has(w)).length + [...contentWords(s.description.slice(0, 200))].filter((w) => words.has(w)).length;
  const inLeft = new Set(left.flatMap((g) => g.tools));
  const fit = o.tools.specsFor(new Set(left.map((g) => g.name))).filter((s) => inLeft.has(s.name)).map((s) => ({ name: s.name, n: fits(s) })).sort((a, b) => b.n - a.n).slice(0, NAMED).map((x) => x.name);
  const wide = WIDE.filter(([names]) => names.every((n) => o.tools.get(n) !== undefined) && !names.some((n) => fit.includes(n))).map(([names, what]) => `${names.join(" and ")} (${what})`);
  return { groups: [...left.map((g) => g.name), ...(programs ? [programs] : [])], note: secondLookNote("Michael", fit, [...wide, "load_tools (more tools, in groups)"]) };
}
