// The browser part of a watched site's check (ADR-0273, E-872), only for a check that asks for it: the site builder's own
// check (src/sitebuilder/check.ts) serves the folder on this computer and opens every page in a headless Chrome that can
// reach nothing else, so it sees what the files cannot show: script errors, layout that runs off a phone, a button that
// does nothing, a flow that no longer works. The same files show the same pages, so they are opened again only when a
// file changed, after a first failure, or once a day. Nothing opened (no Chrome, too slow, a browser that broke) is
// never a failure of the site: the file check stands and the reason is recorded.
import { createHash } from "node:crypto";
import { checkSite, type SiteReport } from "../sitebuilder/check.ts";
import { scanSite } from "../sitebuilder/check-static.ts";
import type { Flow } from "../sitebuilder/flows.ts";
import { sortFindings } from "../sitebuilder/findings.ts";
import { SiteBrowser } from "../sitebuilder/runner.ts";
import { manifestOf, type Limits } from "./files.ts";

export type OpenSite = (o: { root: string; flows?: Flow[]; spa: boolean; signal: AbortSignal }) => Promise<Pick<SiteReport, "verification" | "findings" | "notes" | "stopped">>;
export const openSite: OpenSite = (o) => checkSite(o);

/** Why no site can be opened on this computer; undefined when it has a browser. */
export const noBrowserHere = (): string | undefined => { const a = SiteBrowser.available(); return a.ok ? undefined : a.reason; };

export const BROWSER_LIMIT_MS = 5 * 60_000;
const REOPEN_MS = 24 * 60 * 60_000;

// Not something that broke: what nobody tested, and speed, which on a busy computer says more about the computer.
const NOT_BROKEN = new Set(["form-not-exercised", "flows-not-run", "pages-not-opened"]);

/** One look at the pages, kept in the product's state. */
export interface Look {
  /** The files and flows it was made with. */
  digest: string;
  at: string;
  /** Looks in a row that ended like this one, on the same files. */
  runs: number;
  /** Blocker and major findings: [id and place, one line]. */
  broken: Array<[string, string]>;
  /** Why the pages were not (all) opened. */
  skipped?: string;
}

const digestOf = (folder: string, flows: Flow[], limits: Limits | undefined): string => {
  const m = manifestOf(folder, limits);
  return createHash("sha256").update(JSON.stringify([Object.entries(m.files).map(([f, e]) => [f, e.sha]), m.truncated ?? false, flows])).digest("hex");
};

/** `last` is the look before this one; it is given back unchanged while it still says how the pages are. */
export async function lookAtSite(folder: string, flows: Flow[], last: Look | undefined, o: { open: OpenSite; now: () => number; limits?: Limits | undefined; limitMs?: number }): Promise<Look> {
  const digest = digestOf(folder, flows, o.limits);
  const same = last?.digest === digest ? last : undefined;
  const age = same ? o.now() - Date.parse(same.at) : 0;
  if (same && age < REOPEN_MS && ((!same.broken.length && !same.skipped) || same.runs >= 2)) return same;
  const limitMs = o.limitMs ?? BROWSER_LIMIT_MS;
  let broken: Look["broken"] = [];
  let skipped: string | undefined;
  try {
    const r = await o.open({ root: folder, ...(flows.length ? { flows } : {}), spa: scanSite(folder).files.has("assets/app.js"), signal: AbortSignal.timeout(limitMs) });
    if (r.stopped) skipped = `it was not finished after ${Math.round(limitMs / 60_000)} minutes`;
    else if (r.verification !== "browser") skipped = r.notes[0] ?? "the browser did not start";
    else {
      broken = sortFindings(r.findings)
        .filter((f) => (f.severity === "blocker" || f.severity === "major") && f.category !== "performance" && !NOT_BROKEN.has(f.id))
        .slice(0, 20)
        .map((f): [string, string] => [`${f.id}${f.page ? ` ${f.page}` : ""}${f.viewport ? ` (${f.viewport})` : ""}`, `[${f.severity}] ${f.id}${f.page ? ` ${f.page}` : ""}: ${f.message}`.slice(0, 400)]);
    }
  } catch (e) { skipped = e instanceof Error ? e.message : String(e); }
  const again = same && Boolean(same.broken.length) === Boolean(broken.length) && Boolean(same.skipped) === Boolean(skipped) ? same.runs : 0;
  return { digest, at: new Date(o.now()).toISOString(), runs: again + 1, broken, ...(skipped ? { skipped: skipped.slice(0, 300) } : {}) };
}
