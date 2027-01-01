// Background goals side by side (ADR-0543): how many work at the same moment on this computer, and which two must not.
import os from "node:os";
import { isCodingJob } from "./full.ts";
import { workspacesOf } from "./record.ts";
import type { Goal } from "./store.ts";

const GB = 1024 ** 3;

/** What this process may use: a container's or service's own ceiling counts, not the host's memory. */
function memory(): number {
  const ceiling = process.constrainedMemory();
  return ceiling > 0 ? Math.min(ceiling, os.totalmem()) : os.totalmem();
}

/** How many goals this computer carries at once when IMPEX_GOAL_CONCURRENCY does not say: each may run a build, its tests and a browser. */
export function goalsAtOnce(bytes: number = memory()): number {
  // A "16 GB" computer reports a little less than 16, an "8 GB" one less than 8.
  return bytes >= 12 * GB ? 3 : bytes >= 6 * GB ? 2 : 1;
}

const REPO = /\bgithub\.com[/:]([\w-]+\/[\w.-]+)/gi;
/** A folder or file by its whole path, two parts at least ("/about" is a page of a site); with spaces when it stands in quotes. */
const PATH = /["'`]((?:[a-z]:[\\/]|~[\\/]|\/)[^"'`\n]{2,200})["'`]|(?<![\w/:.~])((?:[a-z]:[\\/]|~[\\/]|\/)[^\s"'`<>|*?,;]{2,200})/gi;
/** IMPEX's own source: said of the code ("your own code") or as the thing to work on ("fix the bug in IMPEX"). */
const OWN_SOURCE = /\byour (?:own )?(?:source|code)\b|\b(?:in|to|of|for|on|fix|improve|update|change|extend|refactor|debug)\s+(?:the\s+)?impex\b|\bimpex(?:-core|['’]s)?\s+(?:own\s+)?(?:code|source|repo)/i;

const plain = (s: string): string => {
  let end = s.length;
  while (end > 0 && ".)]}:/\\".includes(s[end - 1]!)) end--;
  return s.slice(0, end).replace(/\\/g, "/").replace(/\.git$/i, "").toLowerCase();
};
/** Too general to say that two goals are about the same thing. */
const general = (p: string): boolean => p.split("/").filter(Boolean).length < 2 || /^\/(?:tmp|home|users|mnt|var|etc)(?:\/[^/]+)?$|^[a-z]:\/users(?:\/[^/]+)?$/.test(p);

/** The folders, files and repositories a goal's text names, each written one way. */
export function placesIn(text: string): string[] {
  const home = plain(os.homedir());
  const repos = [...text.matchAll(REPO)].map((m) => `github:${plain(m[1]!)}`);
  const paths = [...text.matchAll(PATH)].map((m) => plain((m[1] ?? m[2])!)).map((p) => (p.startsWith("~/") ? home + p.slice(1) : p)).filter((p) => !general(p));
  return [...new Set([...repos, ...paths, ...(OWN_SOURCE.test(text) ? ["impex's own source"] : [])])];
}

/** What a goal works on: what its text names and the projects it has opened so far. */
export interface Claim { places: string[]; coding: boolean }
export function claimOf(goal: Pick<Goal, "title" | "objective" | "did">): Claim {
  const text = `${goal.title}\n${goal.objective}`;
  return { places: [...placesIn(text), ...workspacesOf(goal.did ?? []).map((id) => `project:${id}`)], coding: isCodingJob(text) };
}

const overlap = (a: readonly string[], b: readonly string[]): boolean => a.some((p) => b.some((q) => p === q || p.startsWith(`${q}/`) || q.startsWith(`${p}/`)));
/**
 * Two goals on the same folder, repository or project would overwrite each other's work: they take turns. So do two that are not
 * coding jobs when IMPEX itself chose how many (`auto`): those use his screen, his browser and his accounts.
 */
export const mustTakeTurns = (a: Claim, b: Claim, auto = false): boolean => (auto && !a.coding && !b.coding) || overlap(a.places, b.places);
