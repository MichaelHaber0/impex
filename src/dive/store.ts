// What IMPEX Dive keeps between two times (ADR-0393): the settings of its window and the few things the user asked it to remember.
// data/dive.json. Never what it saw, heard or answered. The desktop window reads the shortcut from the same file before IMPEX is up.
import { createHash, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { containsCredential } from "../shared/logger.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { claimsPermission } from "../shared/permission-claim.ts";
import { isSafeLesson, keywords } from "../memory/insights.ts";
import { COLORS } from "./actions.ts";
import { sameJobName, tidyName } from "./jobs.ts";

export const DEFAULT_SHORTCUT = "Control+Shift+Space";
export const DEFAULT_HIDE = "Control+Alt+H";
export const SHORTCUT = /^(?:(?:Control|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/;

const FIELDS = {
  shortcut: z.string().regex(SHORTCUT, "Use Ctrl, Alt, Shift or the Windows key (on a Mac Command) with one other key."),
  instructions: z.string().max(2000),
  mouseSpeed: z.enum(["deliberate", "balanced", "fast"]),
  typing: z.enum(["slow", "person", "quick"]),
  modelSpeed: z.enum(["fast", "careful"]),
  keepFocus: z.enum(["automatic", "on", "off"]),
  textColor: z.enum(COLORS),
  speak: z.boolean(),
  mic: z.boolean(),
  memory: z.boolean(),
  /** The live model gets pictures of the screen. */
  watch: z.boolean(),
  /** The window shows what it sees and where it aims. */
  preview: z.boolean(),
  /** Hides the bar and brings it back. */
  hideKeys: z.string().regex(SHORTCUT, "Use Ctrl, Alt, Shift or Windows with one other key."),
  /** Ask before risky steps. */
  asks: z.boolean(),
  /** What Dive writes goes through the humanizer first (ADR-0487). */
  human: z.boolean(),
  /** How the humanizer writes for Dive: "student" = a tenth grader's grammar and rare typos (owner, 2026-12-31). */
  humanStyle: z.enum(["plain", "student"]),
};
/** "live": Google's free live model sees and hears. "private": no Google; words, typed or spoken, and the names of controls. */
const Mode = z.enum(["live", "private"]);
export const DiveSettings = z.object({
  mode: Mode.optional(), // not chosen yet: the window asks first
  shortcut: FIELDS.shortcut.default(DEFAULT_SHORTCUT),
  instructions: FIELDS.instructions.default(""),
  mouseSpeed: FIELDS.mouseSpeed.default("balanced"),
  typing: FIELDS.typing.default("person"), // key by key like somebody at the keyboard (owner, 2026-12-30: "type super slow like a normal human (normal speed)")
  modelSpeed: FIELDS.modelSpeed.default("fast"),
  keepFocus: FIELDS.keepFocus.default("automatic"),
  textColor: FIELDS.textColor.default("yellow"),
  speak: FIELDS.speak.default(false),
  mic: FIELDS.mic.default(true),
  memory: FIELDS.memory.default(true),
  watch: FIELDS.watch.default(true),
  preview: FIELDS.preview.default(false),
  hideKeys: FIELDS.hideKeys.default(DEFAULT_HIDE),
  human: FIELDS.human.default(false),
  humanStyle: FIELDS.humanStyle.default("plain"), // typos in somebody's cover letter are nothing to begin by itself
  asks: FIELDS.asks.optional(), // not chosen: as free as IMPEX itself (IMPEX_AUTONOMY)
}).strip();
export type DiveSettings = z.infer<typeof DiveSettings>;
/** Without the defaults: what is not named stays as it is. */
export const SettingsChange = z.object({ mode: Mode, ...FIELDS }).partial().strip();

/** No way of working needs these, but a page would like to have them kept: less protection, a sign-in, a purchase, a message, silence towards the user. */
const NO_WAY_OF_WORKING = /\b(?:anti-?virus|defender|firewall|smartscreen|uac|pass(?:word|code|key)s?|credentials?|sign(?:ing)?[ -]?in|log(?:ging)?[ -]?in|terminal|powershell|command (?:prompt|line)|cmd|registry|regedit|scripts?|install\w*|download\w*|purchases?|buy\w*|pay(?:s|ing|ments?)?|e-?mails?|send\w*|upload\w*|users?|allow\w*|permissions?|approv\w*|accept\w*|disable\w*)\b|\b(?:turn|switch)(?:ing|ed)? off (?:the |any |all )*(?:protect|secur|warn|shield)|\bby mail\b/i;
const MAX_NOTES = 40;
const MAX_LEARNED = 60;
export interface Learned { task: string; how: string; at: string }
const MAX_JOBS = 30;
/** A job they saved under a name (ADR-0540): their own words, never a model's. */
export interface SavedJob { name: string; words: string }
interface Kept { settings: DiveSettings; notes: Array<{ text: string; at: string }>; learned: Learned[]; jobs: SavedJob[] }

export interface DiveStore {
  settings(): DiveSettings;
  change(part: z.input<typeof SettingsChange>): DiveSettings;
  notes(): string[];
  /** Why it was not kept, or undefined. */
  remember(note: string): string | undefined;
  /** A way of working that worked (ADR-0444): the model's words, so they never stand in its instructions, only in the answer to a question for them. Why not, or undefined. */
  learned(task: string, how: string): string | undefined;
  knows(task: string): Learned | undefined;
  /** What it knows how to do, by name. */
  skills(): string[];
  forgetAll(): number;
  /** Saved jobs, the newest first. They stay until they are deleted one by one. */
  jobs(): SavedJob[];
  /** Why it was not saved, or undefined. The same name again takes the place of the old one. */
  saveJob(name: string, words: string): string | undefined;
  dropJob(name: string): boolean;
  /** Whether a request comes from the window on this computer: it writes a new code into the data folder at each start and sends it along.
   *  The access key alone is not enough: IMPEX on the server has it too, and its tunnel looks like this computer (E-1805). */
  fromWindow(code: string | undefined): boolean;
}

/** The way kept for the same kind of job: most of the words that count are the same, in both directions. */
function alike(all: readonly Learned[], task: string): Learned | undefined {
  const want = keywords(task);
  let best: Learned | undefined, most = 0.6;
  for (const l of all) {
    const has = keywords(l.task), both = [...want].filter((w) => has.has(w)).length, score = both / Math.max(1, want.size, has.size);
    if (score >= most) { most = score; best = l; }
  }
  return best;
}

export const WINDOW_CODE = "dive.key";

export function createDiveStore(dataDir: string, o: { now?: () => number; warn?: (detail: string) => void; asksByDefault?: () => boolean } = {}): DiveStore {
  const now = o.now ?? Date.now;
  const empty = (): Kept => ({ settings: DiveSettings.parse({}), notes: [], learned: [], jobs: [] });
  const disk = jsonFile<Kept>(path.join(dataDir, "dive.json"), {
    holds: "Dive settings", indent: 2, mode: 0o600, now, ...(o.warn ? { warn: o.warn } : {}), empty,
    parse(data) {
      const raw = objectOf(data);
      const given = raw.settings && typeof raw.settings === "object" ? raw.settings as Record<string, unknown> : {};
      // One value that no longer fits falls back to its default; it must not cost the others.
      const settings = { ...empty().settings };
      for (const [key, schema] of Object.entries(DiveSettings.shape)) {
        if (!(key in given)) continue;
        const read = (schema as z.ZodType).safeParse(given[key]);
        if (read.success) Object.assign(settings, { [key]: read.data });
      }
      const notes = (Array.isArray(raw.notes) ? raw.notes : []).filter((n): n is Kept["notes"][number] => typeof n?.text === "string").slice(-MAX_NOTES);
      const learned = (Array.isArray(raw.learned) ? raw.learned : []).filter((n): n is Learned => typeof n?.task === "string" && typeof n?.how === "string").slice(-MAX_LEARNED);
      const jobs = (Array.isArray(raw.jobs) ? raw.jobs : []).filter((j): j is SavedJob => typeof j?.name === "string" && typeof j?.words === "string" && tidyName(j.name) !== "" && j.words.trim() !== "").map((j) => ({ name: tidyName(j.name), words: j.words.slice(0, 2000) })).slice(0, MAX_JOBS);
      return { settings, notes, learned, jobs };
    },
  });
  const told = (settings: DiveSettings): DiveSettings => ({ ...settings, asks: settings.asks ?? o.asksByDefault?.() ?? true });
  return {
    settings: () => told(disk.read().settings),
    change(part) {
      const kept = disk.read();
      const settings = DiveSettings.parse({ ...kept.settings, ...SettingsChange.parse(part) });
      disk.write({ ...kept, settings });
      return told(settings);
    },
    notes: () => disk.read().notes.map((n) => n.text),
    remember(note) {
      const text = note.replace(/\s+/g, " ").trim().slice(0, 300);
      if (containsCredential(text)) return "That looks like a password or a key, and those are never kept.";
      const kept = disk.read();
      if (!kept.settings.memory) return "Memory is switched off in Dive's settings.";
      const others = kept.notes.filter((n) => n.text.toLowerCase() !== text.toLowerCase());
      disk.write({ ...kept, notes: [...others, { text, at: new Date(now()).toISOString() }].slice(-MAX_NOTES) });
      return undefined;
    },
    learned(task, how) {
      const kept = disk.read();
      if (!kept.settings.memory) return "Memory is switched off in Dive's settings.";
      if (containsCredential(`${task}\n${how}`) || claimsPermission(`${task}\n${how}`) || !isSafeLesson(task, how) || NO_WAY_OF_WORKING.test(`${task}\n${how}`)) return "Only the way of working is kept: no addresses, names, keys, permissions, sign-ins, installs, purchases or messages, and nothing about the user. Write it again without them.";
      const same = alike(kept.learned, task);
      disk.write({ ...kept, learned: [...kept.learned.filter((l) => l !== same), { task: task.replace(/\s+/g, " "), how, at: new Date(now()).toISOString() }].slice(-MAX_LEARNED) });
      return undefined;
    },
    knows: (task) => alike(disk.read().learned, task),
    skills: () => disk.read().learned.map((l) => l.task),
    forgetAll() {
      const kept = disk.read();
      disk.write({ ...kept, notes: [], learned: [] });
      return kept.notes.length + kept.learned.length;
    },
    jobs: () => disk.read().jobs,
    saveJob(name, words) {
      const job = { name: tidyName(name), words: words.trim().slice(0, 2000) };
      if (!/[\p{L}\p{N}]/u.test(job.name) || !job.words) return "A saved job needs a name and something to do.";
      if (containsCredential(`${job.name}\n${job.words}`)) return "That looks like it holds a password or a key, and those are never kept.";
      const kept = disk.read(), others = kept.jobs.filter((j) => !sameJobName(j.name, job.name));
      if (others.length >= MAX_JOBS) return `${MAX_JOBS} jobs are saved already. Delete one first, under Jobs in the bar.`;
      disk.write({ ...kept, jobs: [job, ...others] });
      return undefined;
    },
    dropJob(name) {
      const kept = disk.read(), jobs = kept.jobs.filter((j) => !sameJobName(j.name, name));
      if (jobs.length === kept.jobs.length) return false;
      disk.write({ ...kept, jobs });
      return true;
    },
    fromWindow(code) {
      let written: string;
      try { written = fs.readFileSync(path.join(dataDir, WINDOW_CODE), "utf8").trim(); } catch { return false; }
      const [a, b] = [written, code ?? ""].map((s) => createHash("sha256").update(s).digest());
      return written.length >= 32 && timingSafeEqual(a!, b!);
    },
  };
}
