// What time it is for the user (ADR-0345). A phone number does not say where someone is, so IMPEX asks once and keeps the
// answer; until then a clock time in a reminder, an alarm or a schedule is a guess, and the prompt says so.
import { z } from "zod";
import { localIso, localWhen } from "../shared/local-time.ts";
import { zoneSaid } from "../shared/zones.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { validZone, type AccountState } from "./account-state.ts";

/** One line for the system prompt. */
export function clockLine(now: number, zone: string | undefined): string {
  const utc = `Current time: ${new Date(now).toISOString()} (UTC).`;
  return zone ? `${utc} For the user it is ${localWhen(now, zone)} (${zone}, ${localIso(now, zone)}): every time they say or hear is in that zone.`
    : `${utc} The user's time zone is not known: before anything at a clock time, ask which city they are in and call set_timezone.`;
}

const input = z.object({ zone: z.string().max(60).describe("IANA name, e.g. America/New_York, from the city or time zone the user said.") }).strict();

export function timezoneTool(o: { account: string; state: AccountState; tainted: () => boolean; now: () => number; changed?: (zone: string) => void }): Tool<z.infer<typeof input>> {
  return {
    name: "set_timezone", description: "Save the user's time zone once they said where they are or that they moved.", risk: "reversible", input,
    async run({ zone }) {
      if (o.tainted()) throw new NotAttempted("Not saved: only the user's own words say where they are.");
      // Everything at a clock time hangs on this, so nothing is picked for them: letters several countries use, a name without
      // summer time and a misspelled city are asked about.
      const { zone: meant, could } = zoneSaid(zone);
      if (could.length === 1) throw new NotAttempted(`"${zone}" is not a time zone name. If they mean ${could[0]}, call set_timezone with exactly that.`);
      if (could.length || (meant && /^\s*(?:gmt|greenwich|etc\/)/i.test(zone))) throw new NotAttempted(`"${zone}" does not say where they are${could.length ? ` (${could.join(", ")})` : ""}: ask which city they are in and use the time zone of that city.`);
      const known = meant && validZone(meant);
      if (!known) throw new NotAttempted(`"${zone}" is not a time zone name. Use the IANA name, like America/New_York or Europe/London.`);
      o.state.set(o.account, "zone", known);
      o.changed?.(known);
      return `Saved. For the user it is now ${localWhen(o.now(), known)} (${localIso(o.now(), known)}). Now do what they asked with that time.`;
    },
  };
}
