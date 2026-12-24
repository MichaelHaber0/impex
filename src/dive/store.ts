// What IMPEX Dive keeps between two times (ADR-0393): the settings of its window and the few things the user asked it to remember.
// data/dive.json. Never what it saw, heard or answered. The desktop window reads the shortcut from the same file before IMPEX is up.
import path from "node:path";
import { z } from "zod";
import { containsCredential } from "../shared/logger.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { COLORS } from "./actions.ts";

export const DEFAULT_SHORTCUT = "Control+Shift+Space";
const SHORTCUT = /^(?:(?:Control|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Tab|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/;

export const DiveSettings = z.object({
  /** "live": Google's free live model sees and hears. "private": no Google; words, typed or spoken, and the names of controls. Not chosen yet: the window asks first. */
  mode: z.enum(["live", "private"]).optional().catch(undefined),
  shortcut: z.string().regex(SHORTCUT, "Use Ctrl, Alt, Shift or Windows with one other key.").default(DEFAULT_SHORTCUT),
  instructions: z.string().max(2000).default(""),
  mouseSpeed: z.enum(["deliberate", "balanced", "fast"]).default("balanced"),
  modelSpeed: z.enum(["fast", "careful"]).default("fast"),
  keepFocus: z.enum(["automatic", "on", "off"]).default("automatic"),
  textColor: z.enum(COLORS).default("yellow"),
  speak: z.boolean().default(false),
  mic: z.boolean().default(true),
  memory: z.boolean().default(true),
}).strip();
export type DiveSettings = z.infer<typeof DiveSettings>;
export const SettingsChange = DiveSettings.partial().extend({ mode: z.enum(["live", "private"]).optional() });

const MAX_NOTES = 40;
interface Kept { settings: DiveSettings; notes: Array<{ text: string; at: string }> }

export interface DiveStore {
  settings(): DiveSettings;
  change(part: z.input<typeof SettingsChange>): DiveSettings;
  notes(): string[];
  /** Why it was not kept, or undefined. */
  remember(note: string): string | undefined;
  forgetAll(): number;
}

export function createDiveStore(dataDir: string, o: { now?: () => number; warn?: (detail: string) => void } = {}): DiveStore {
  const now = o.now ?? Date.now;
  const empty = (): Kept => ({ settings: DiveSettings.parse({}), notes: [] });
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
      return { settings, notes };
    },
  });
  return {
    settings: () => disk.read().settings,
    change(part) {
      const kept = disk.read();
      const given = Object.fromEntries(Object.entries(SettingsChange.parse(part)).filter(([k]) => k in part)); // not the defaults of what was not named
      const settings = DiveSettings.parse({ ...kept.settings, ...given });
      disk.write({ ...kept, settings });
      return settings;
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
    forgetAll() {
      const kept = disk.read();
      disk.write({ ...kept, notes: [] });
      return kept.notes.length;
    },
  };
}
