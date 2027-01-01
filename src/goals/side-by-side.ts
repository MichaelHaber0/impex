// Background goals side by side (ADR-0543): how many work at the same moment on this computer, and which two must not.
import os from "node:os";

const GB = 1024 ** 3;

/** How many goals this computer carries at once when IMPEX_GOAL_CONCURRENCY does not say: each may run a build, its tests and a browser. */
export function goalsAtOnce(totalMemoryBytes: number = os.totalmem()): number {
  // A "16 GB" computer reports a little less than 16, an "8 GB" one less than 8.
  return totalMemoryBytes >= 12 * GB ? 3 : totalMemoryBytes >= 6 * GB ? 2 : 1;
}

const PLACE = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+|(?<![\w/:])[a-z]:[\\/][^\s"'<>|*?,;]+|(?<![\w/.:])(?:~|\.)?\/(?:[\w.@-]+\/)*[\w.@-]+/gi;
const OWN_SOURCE = /\bimpex(?:-core|'s|’s)?\s+(?:own\s+)?(?:code|source|repo(?:sitory)?)\b|\byour (?:own )?(?:source|code)\b/i;

/** The folders, files and repositories a goal's text names, each written one way. */
export function placesIn(text: string): string[] {
  const named = [...text.matchAll(PLACE)].map((m) => m[0].replace(/\\/g, "/").replace(/[.)\]}:/]+$/, "").replace(/\.git$/i, "").toLowerCase());
  return [...new Set([...named.filter((p) => p.replace(/[^a-z0-9]/g, "").length > 1), ...(OWN_SOURCE.test(text) ? ["impex's own source"] : [])])];
}

/** Two goals that name the same folder, or one inside the other's, would overwrite each other's work: they take turns. */
export function samePlace(a: string, b: string): boolean {
  const other = placesIn(b);
  return placesIn(a).some((p) => other.some((q) => p === q || p.startsWith(`${q}/`) || q.startsWith(`${p}/`)));
}
