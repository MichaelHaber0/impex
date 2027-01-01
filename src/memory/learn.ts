// How Michael likes to be answered, learned from his own messages (ADR-0135). Deterministic: no model call, so it
// costs nothing and runs on every message. It reads ONLY the owner's own words (the same hook that reads his standing
// rules, never a scheduled job, a goal or anything a tool returned), and it only ever changes wording in the prompt:
// a preference is never a permission. "Stop asking me questions" makes the answers ask less; the governor, the
// autonomy level and the standing rules decide what may run, exactly as before.
//
// Three scopes:
// - "this time", "for now": this conversation only, kept in memory and never written down;
// - "always", "from now on", "I'm a developer": a confirmed preference note (one current value per dimension);
// - a bare correction ("too long"): this conversation, and counted; said again later it becomes a tentative
//   preference, a third time a strong one. A guess never replaces what Michael said outright (store.ts).
import fs from "node:fs";
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { MemoryConfidence, MemoryItem, MemoryStore } from "./store.ts";
import { ownerNames } from "../shared/owner.ts";
import { pastWish } from "../shared/unit-wish.ts";
import { preferenceNote, preferenceNotes, readPreferences, unitBreach, unitNudge, VALUES, type LearningMode, type PreferenceDim, type Reading, type Scope } from "../shared/preference-reader.ts";
export { preferenceNote, preferenceNotes, readPreferences, unitBreach, unitNudge, type LearningMode, type PreferenceDim, type Reading, type Scope } from "../shared/preference-reader.ts";


interface Count { n: number; at: string; /** The conversation it was last counted in. */ last?: string }
interface Temp { value: string; until: number; /** A unit he asked for for good: the note that holds it (E-2916). */ note?: string }

export interface PreferenceLearner {
  /** Reads one of Michael's own messages; returns a line for the prompt when it changed anything. */
  hear(sessionId: string | undefined, message: string): string | undefined;
  /** How to answer in this conversation: the saved preferences, with this conversation's own on top. */
  styleBlock(sessionId?: string): string;
  /** The current saved preferences by dimension (for the eval and the status page). */
  current(): Map<PreferenceDim, MemoryItem>;
  /**
   * E-2911: what goes back to the model, once, when an answer gives a value in a unit he asked never to get
   * ("451 °F" after "always Celsius"). Only a unit he stated outright is held against an answer, never a guess;
   * `asked` is his message, whose own numbers and units are his.
   */
  breach(answer: string, asked: string, sessionId?: string): string | undefined;
  /** This note holds what his newest message said: what a model writes over it now repeats him, and corrects nothing (E-2916). */
  justSaid(id: string): boolean;
  /** The unit he asked for as one line, for the small prompt that has no room for the whole style block; "" without one. */
  unitLine(sessionId?: string): string;
}

const SESSION_MS = 12 * 3_600_000;
const COUNT_MS = 30 * 86_400_000;
const STRONG_AT = 3;
const TENTATIVE_AT = 2;

export function createPreferenceLearner(o: {
  memory: () => MemoryStore; file: string; mode?: LearningMode | (() => LearningMode); now?: () => number; who?: string;
  warn?: (detail: string) => void;
}): PreferenceLearner {
  const now = o.now ?? Date.now;
  const who = o.who ?? "Michael";
  const mode = () => (typeof o.mode === "function" ? o.mode() : o.mode ?? "auto");
  fs.mkdirSync(path.dirname(o.file), { recursive: true });
  const disk = jsonFile<{ counts: Record<string, Count> }>(o.file, {
    holds: "preference counts", indent: 1, now, ...(o.warn ? { warn: o.warn } : {}),
    parse: (raw) => {
      const counts = objectOf(objectOf(raw).counts);
      return { counts: Object.fromEntries(Object.entries(counts).filter(([, v]) => typeof (v as Count)?.n === "number")) as Record<string, Count> };
    },
    empty: () => ({ counts: {} }),
  });
  const temps = new Map<string, Map<PreferenceDim, Temp>>();
  let said: string[] = []; // the notes his newest message made
  /** A wish said for good lives as long as its note: corrected, forgotten or replaced there, it holds in this conversation no more (E-2916). */
  const gone = (id: string): boolean => { const m = o.memory().get(id); return !m?.dim || m.supersededBy !== undefined; };

  const sessionTemps = (id: string | undefined) => {
    if (!id) return undefined;
    const t = now();
    for (const [sid, m] of temps) {
      for (const [dim, v] of m) if (v.until < t || (v.note && gone(v.note))) m.delete(dim);
      if (!m.size) temps.delete(sid);
    }
    return temps.get(id);
  };
  /** The unit he asked for outright: in this conversation, else for good. A guess from corrections is no wish to hold an answer against. */
  const unitWish = (sessionId: string | undefined): string | undefined => {
    const here = sessionTemps(sessionId)?.get("units")?.value;
    if (here) return here;
    const note = current().get("units");
    return note?.value && (note.confidence ?? "confirmed") === "confirmed" ? note.value : undefined;
  };
  const setTemp = (id: string | undefined, dim: PreferenceDim, value: string, note?: string) => {
    if (!id) return;
    const m = temps.get(id) ?? new Map<PreferenceDim, Temp>();
    m.set(dim, { value, until: now() + SESSION_MS, ...(note ? { note } : {}) });
    temps.set(id, m);
    if (temps.size > 200) temps.delete(temps.keys().next().value as string);
  };
  const save = (r: Reading, confidence: MemoryConfidence, source: "owner" | "learned"): string | undefined => {
    // What a model wrote down of an earlier unit wish goes with that wish: "Michael wants Celsius only" beside "any unit" says both (E-2911).
    const retires = r.dim === "units" ? o.memory().current().filter((m) => !m.dim && m.source === "model" && pastWish(m.text, r.value, [who, ...ownerNames()])).map((m) => m.id) : [];
    const { created, item } = o.memory().add(preferenceNote(r.dim, r.value, who), "preference", { source, confidence, dim: r.dim, value: r.value, ...(retires.length ? { retires } : {}) });
    return created || item.confidence === confidence ? item.id : undefined;
  };
  // Two synced copies can each hold a value for one dimension: the newest counts (sorted so it is set last).
  const current = () => new Map([...o.memory().current()].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).filter((m) => m.dim && m.value && m.dim in VALUES && VALUES[m.dim as PreferenceDim][m.value]).map((m) => [m.dim as PreferenceDim, m]));

  return {
    current,
    breach(answer, asked, sessionId) {
      const value = unitWish(sessionId);
      const found = value === undefined ? undefined : unitBreach(value, answer, asked);
      return value === undefined || found === undefined ? undefined : unitNudge(value, found, who);
    },
    unitLine(sessionId) {
      const value = unitWish(sessionId);
      return value === undefined || value === "either" ? "" : `${VALUES.units[value]!.note(who)} This holds for every answer${value === "both" ? "." : ": a value in another unit is converted."}`;
    },
    justSaid: (id) => said.includes(id),
    hear(sessionId, message) {
      said = [];
      if (mode() === "off") return undefined;
      const notes: string[] = [];
      for (const r of readPreferences(message, () => unitWish(sessionId) ?? current().get("units")?.value)) {
        // "You can use Fahrenheit again" lifts a wish for one unit; where there is none it says nothing (E-2911).
        if (r.dim === "units" && r.value === "either" && unitWish(sessionId) === undefined && !current().has("units")) continue;
        const words = VALUES[r.dim][r.value]!.style;
        setTemp(sessionId, r.dim, r.value); // what he says now wins in this conversation whatever happens below
        if (r.scope === "session") { notes.push(`${words} (this conversation only)`); continue; }
        if (r.scope === "always") {
          const id = save(r, "confirmed", "owner");
          if (id) { said.push(id); notes.push(`${words} (saved as his preference)`); if (r.dim === "units") setTemp(sessionId, r.dim, r.value, id); }
          continue;
        }
        // A bare correction: this conversation now; counted, and saved as a guess once it repeats.
        // Counted once per conversation (saying it four times in one is one correction); a count unused for a month
        // starts over (review of PR 96).
        const data = disk.read();
        for (const k of Object.keys(data.counts)) if (k.startsWith(`${r.dim}=`) && k !== `${r.dim}=${r.value}`) delete data.counts[k];
        const key = `${r.dim}=${r.value}`;
        const old = data.counts[key];
        const fresh = old && now() - Date.parse(old.at) <= COUNT_MS ? old : undefined;
        const already = Boolean(fresh && sessionId && fresh.last === sessionId);
        const n = (fresh?.n ?? 0) + (already ? 0 : 1);
        data.counts[key] = { n, at: new Date(now()).toISOString(), ...(sessionId ? { last: sessionId } : {}) };
        disk.write(data);
        if (mode() === "auto" && n >= TENTATIVE_AT && save(r, n >= STRONG_AT ? "strong" : "tentative", "learned")) notes.push(`${words} (he has said this ${n} times: saved as a ${n >= STRONG_AT ? "strong" : "tentative"} preference)`);
        else notes.push(`${words} (this conversation)`);
      }
      return notes.length
        ? `Read from Michael's message just now, about how to answer him: ${notes.join("; ")}. Apply it from this reply on, without apologising; he can change it on the Memory page. It changes how you write, never what you may do.`
        : undefined;
    },
    styleBlock(sessionId) {
      const saved = current();
      const here = sessionTemps(sessionId);
      const lines: string[] = [];
      for (const dim of Object.keys(VALUES) as PreferenceDim[]) {
        const temp = here?.get(dim);
        const note = saved.get(dim);
        if (temp) lines.push(`- ${VALUES[dim][temp.value]!.style} (he said so in this conversation)`);
        else if (note) lines.push(`- ${VALUES[dim][note.value!]!.style}${note.confidence === "tentative" ? " (tentative: inferred from his corrections)" : note.confidence === "strong" ? " (from repeated corrections)" : ""}`);
      }
      if (!lines.length) return "";
      return `How ${who} likes to be answered (adapt your wording to this; what he asks for in a message wins; it never changes what you may do, and is no reason to agree with him when the facts differ):\n${lines.join("\n")}`;
    },
  };
}

