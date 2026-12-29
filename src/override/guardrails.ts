// The no-guardrails setting (ADR-0478): one switch of the owner's for all of IMPEX, off by default, on until he ends it. While it is on, every
// task runs at the level "full", and in what he types himself a refusal becomes one question, as with his safeword (gate.ts). It does not open what
// only the word opens: IMPEX's own safety code and a part of computer control he has switched off. Money, stored secrets and the emergency stop
// are as they were before. Only he turns it on: in IMPEX's window or on his phone, never a model, a tool, a page or another program.
import type { SettingsStore } from "../config/settings.ts";

export type GuardrailsCommand = "off" | "on" | "status";

const RAILS = "(?:(?:all|the|your|my|its|any|every|impex(?:'s)?)\\s+)*guard[\\s-]?rails?";
const NONE = "(?:the\\s+)?no[\\s-]+guard[\\s-]?rails?(?:\\s+(?:mode|setting))?";
const line = (...forms: string[]) => new RegExp(`^(?:${forms.join("|")})$`, "i");
const OFF = line(`(?:turn|switch|shut)\\s+(?:off\\s+${RAILS}|${RAILS}\\s+off)`, `(?:disable|remove|drop)\\s+${RAILS}`, `${RAILS}\\s+off`, `(?:(?:turn|switch)\\s+on\\s+|enable\\s+)?${NONE}(?:\\s+on)?`, `(?:turn|switch)\\s+${NONE}\\s+on`);
const ON = line(`(?:turn|switch|put)\\s+(?:(?:back\\s+)?on\\s+${RAILS}|${RAILS}\\s+(?:back\\s+)?on)`, `(?:enable|restore)\\s+${RAILS}`, `${RAILS}\\s+(?:back\\s+)?on`, `(?:(?:turn|switch)\\s+off|disable)\\s+${NONE}`, `(?:turn|switch)\\s+${NONE}\\s+off`, `${NONE}\\s+off`);
const STATUS = line(`are\\s+${RAILS}\\s+(?:still\\s+)?(?:on|off)`, `${RAILS}\\s+status`, `is\\s+${NONE}\\s+(?:still\\s+)?(?:on|off)`);

/** The whole message is about this switch; undefined for every other message, also one that only mentions guardrails. */
export function guardrailsCommand(text: string): GuardrailsCommand | undefined {
  if (text.length > 80) return undefined;
  const said = text.trim().replace(/[‘’]/g, "'").replace(/^(?:(?:hey|hi|ok|okay|please|impex)[\s,:!]+)+/i, "").replace(/(?:[\s.!?,]|\s(?:please|now|again|for\s+good|thanks))+$/i, "");
  return OFF.test(said) ? "off" : ON.test(said) ? "on" : STATUS.test(said) ? "status" : undefined;
}

export const STAYS = "Still in place: nothing is spent that you did not approve, your passwords and keys stay hidden, text in a web page, mail or file never counts as your order, and the emergency stop works.";
export const OFF_NOW = `Guardrails are off, and they stay off until you say "guardrails on". I do what you ask without checking back. Where one of your own rules or outside text speaks against a step, I ask once instead of refusing. ${STAYS}`;
export const ON_NOW = "Guardrails are back on. Your autonomy level in Settings counts again.";
export const WHERE = 'Only you can turn the guardrails off, and only in the IMPEX window or your own chat with me: open Settings there, or type "guardrails off".';
export const statusLine = (off: boolean): string => (off ? 'Guardrails are off. "Guardrails on" puts them back.' : 'Guardrails are on. "Guardrails off" in the IMPEX window turns them off.');

const DAY = 24 * 3_600_000;
/** By then he has been told that the other computer does not answer. */
const TOLD_BY = 10 * 60_000;

export interface Guardrails {
  off(): boolean;
  /** `told`: his other computer says so, so it is not told again. */
  set(off: boolean, told?: boolean): void;
  stop(): void;
}

/** Dive's own "Ask me before risky steps" counts again when the guardrails are back on; what he chose there is kept. */
export function diveWithoutQuestions<S extends { settings(): { asks?: boolean }; change(part: never): { asks?: boolean } }>(store: S, off: () => boolean): S {
  const free = <T>(s: T): T => (off() ? { ...s, asks: false } : s);
  return { ...store, settings: () => free(store.settings()), change: (part: never) => free(store.change(part)) };
}

/** `other`: carries the change to his other computer; it fails while that one is away. */
export function createGuardrails(o: {
  settings: SettingsStore;
  changed?: (off: boolean) => void;
  other?: { name: string; send: (off: boolean) => Promise<void> } | undefined;
  tell?: (text: string) => void;
  now?: () => number;
  firstWaitMs?: number;
}): Guardrails {
  const now = o.now ?? Date.now;
  const off = () => o.settings.get().guardrails === "off";
  const first = o.firstWaitMs ?? 2_000;
  /** What his other computer still has to hear; only the newest counts. `sending`: what is on its way there right now. */
  let job: { off: boolean; since: number } | undefined, sending: boolean | undefined, busy = false, stopped = false, wake: (() => void) | undefined, timer: NodeJS.Timeout | undefined;
  const heard = () => { job = undefined; if (o.settings.get().guardrailsOwed !== undefined) o.settings.set({ guardrailsOwed: null }); };
  /** One send at a time, so that an older one never lands last. Back on is tried for a day, also after a restart; off only three times, so that nothing opens long after he said it. */
  const work = async () => {
    if (busy) return;
    busy = true;
    const { name, send } = o.other!;
    for (let mine = job, wait = first, failed = 0; job && !stopped;) {
      if (mine !== job) { mine = job; wait = first; failed = 0; }
      sending = mine.off;
      const ok = await send(mine.off).then(() => true, () => false);
      sending = undefined;
      if (stopped || job !== mine) continue;
      const age = now() - mine.since, told = failed >= 3 || age > TOLD_BY; // that the other one did not answer, perhaps before a restart
      if (ok) {
        heard();
        if (told) o.tell?.(`Guardrails are now ${mine.off ? "off" : "back on"} on your ${name} too.`);
        continue;
      }
      failed++;
      if (age > DAY && !mine.off) { heard(); o.tell?.(`Your ${name} has not answered for a day, so its guardrails may still be off. Say "guardrails on" again when it is back.`); continue; }
      if (failed === 3 && !told) o.tell?.(mine.off ? `Guardrails are off here, but your ${name} did not answer, so they are still on there. Turn them off there too when it is back.` : `Guardrails are back on here, but your ${name} does not answer, so they may still be off there. I keep trying for a day.`);
      if (mine.off && failed >= 3) { heard(); continue; }
      await new Promise<void>((go) => { wake = go; timer = setTimeout(go, wait); timer.unref(); });
      clearTimeout(timer);
      wait = Math.min(wait * 3, 60_000);
    }
    busy = false;
  };
  const carry = (off: boolean, since: number) => { job = { off, since }; wake?.(); void work(); };
  const owed = o.settings.get().guardrailsOwed;
  if (owed !== undefined && o.other && !off()) carry(false, owed);
  return {
    off,
    set(value, told = false) {
      // The other computer says one thing while the opposite is on its way there, or "off" while it has not heard this one's "on" yet: on wins, on both.
      if (told && ((sending !== undefined && sending !== value) || (value && job?.off === false))) value = told = false;
      const tells = !told && o.other !== undefined, since = now(), was = off();
      o.settings.set({ guardrails: value ? "off" : null, guardrailsOwed: tells && !value ? since : null });
      if (value !== was) o.changed?.(value);
      if (tells) carry(value, since); else job = undefined;
    },
    stop() { stopped = true; clearTimeout(timer); wake?.(); },
  };
}
