// The installed app (ADR-0412, ADR-0445), seen from IMPEX itself: see src/desktop/electron/installed.cjs, which the window reads too.
import { createRequire } from "node:module";

export interface InstalledApp { version: string; launcher: string }

const { installedAt, isCopy } = createRequire(import.meta.url)("../desktop/electron/installed.cjs") as { installedAt(root: string, platform?: NodeJS.Platform): InstalledApp | null; isCopy(root: string): boolean };
export { installedAt, isCopy };
