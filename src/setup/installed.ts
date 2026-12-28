// The installed app (ADR-0412, ADR-0445), seen from IMPEX itself: see src/desktop/electron/installed.cjs, which the window reads too.
import { createRequire } from "node:module";

export interface InstalledApp { version: string; launcher: string; store?: true }

const { installedAt, homeOf, isCopy } = createRequire(import.meta.url)("../desktop/electron/installed.cjs") as {
  installedAt(root: string, platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv): InstalledApp | null; homeOf(root: string, env?: NodeJS.ProcessEnv): string; isCopy(root: string): boolean;
};
export { installedAt, homeOf, isCopy };
