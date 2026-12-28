// Where work runs (ADR-0097): Michael's computer (computer use: its desktop, apps, signed-in Chrome, files and
// commands) or the always-on cloud server. Deterministic: the choice comes from measured specs and Michael's setting,
// never from the model. The setting is his alone (the token-protected settings API); no tool changes it.
import type { Machine, Place } from "./machine.ts";

/** Computer only, cloud only, or both (IMPEX picks the better one for each job). */
export const EXECUTION_MODES = ["both", "computer", "cloud"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const WORK_KINDS = ["desktop", "signed_in", "browser", "always_on", "heavy", "general"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export const WORK_KIND_HELP: Record<WorkKind, string> = {
  desktop: "apps, windows, mouse and keyboard, the screen, or files that live only on the computer",
  signed_in: "Michael's own Chrome with his sign-ins",
  browser: "a fresh browser (no sign-ins): read or act on websites",
  always_on: "work that must keep running or happen while the computer may be off or asleep",
  heavy: "large builds, big files or long computations that need memory",
  general: "web and API requests, code in the sandbox, documents, messages",
};

/** Headless Chrome plus IMPEX itself does not fit in less than this (the 1 GB server is the measured case). */
export const BROWSER_MIN_TOTAL_MB = 2048;
export const HEAVY_MIN_FREE_MB = 1024;

/** A machine as the router sees it: measured, or why it could not be. */
export type Seen = Machine | { error: string };
export const measured = (s: Seen | undefined): s is Machine => Boolean(s && !("error" in s));

/** Whether a machine can do this kind of work, and the measured reason why not. */
export function canDo(kind: WorkKind, m: Machine): { ok: boolean; why: string } {
  switch (kind) {
    case "desktop":
      return m.desktop ? { ok: true, why: "desktop control is on" } : { ok: false, why: m.place === "cloud" ? "the server has no screen or desktop apps" : "desktop control is off here (IMPEX_PC_CONTROL)" };
    case "signed_in":
      return m.place === "computer" && m.chrome ? { ok: true, why: "Michael's own Chrome is here" } : { ok: false, why: m.place === "cloud" ? "Michael's sign-ins exist only in his computer's Chrome" : "no Chrome found on the computer" };
    case "browser":
      if (m.place === "cloud" && m.ownComputer) return { ok: true, why: "IMPEX's own computer in the cloud has a browser" };
      if (!m.chrome) return { ok: false, why: "no Chrome is installed there" };
      if (m.totalMemMb < BROWSER_MIN_TOTAL_MB) return { ok: false, why: `${m.totalMemMb} MB of memory is too little for a browser beside IMPEX (needs ${BROWSER_MIN_TOTAL_MB} MB)` };
      return { ok: true, why: "Chrome is installed and there is memory for it" };
    case "heavy":
      return m.freeMemMb >= HEAVY_MIN_FREE_MB ? { ok: true, why: `${m.freeMemMb} MB free` } : { ok: false, why: `only ${m.freeMemMb} MB of memory free (needs ${HEAVY_MIN_FREE_MB} MB)` };
    case "always_on":
      return m.place === "cloud" ? { ok: true, why: "the server is always on" } : { ok: true, why: "only while the computer is on and awake" };
    case "general":
      return { ok: true, why: "either machine can do this; the one you are talking to saves a hand-over" };
  }
}

function better(kind: WorkKind, here: Place, a: Machine, b: Machine): Machine {
  if (kind === "always_on") return a.place === "cloud" ? a : b;
  if (kind === "heavy") return a.freeMemMb === b.freeMemMb ? (a.place === here ? a : b) : a.freeMemMb > b.freeMemMb ? a : b;
  return a.place === here ? a : b; // no hop when both can: the machine Michael is talking to
}

export interface Route {
  /** Where the job runs, if anywhere. */
  place?: Place;
  /** How: with this machine's own tools, or handed over whole to the other machine. */
  how?: "here" | "cloud_do" | "pc_do";
  /** One sentence for the model and for Michael. */
  reason: string;
  /** The better machine when Michael's setting rules it out. */
  betterElsewhere?: string;
}

export function allowedPlaces(mode: ExecutionMode): Place[] {
  return mode === "both" ? ["computer", "cloud"] : [mode];
}

/** The machine for one job, from the measured specs and Michael's setting. */
export function route(kind: WorkKind, mode: ExecutionMode, here: Place, seen: Partial<Record<Place, Seen>>, o: { quiet?: boolean } = {}): Route {
  const name = (p: Place) => (p === "computer" ? "your computer" : "the cloud server");
  const able: Machine[] = [];
  const notes: string[] = [];
  for (const p of ["computer", "cloud"] as const) {
    const s = seen[p];
    if (!measured(s)) { if (!o.quiet) notes.push(`${name(p)} could not be checked (${s?.error ?? "not linked"})`); continue; }
    const c = canDo(kind, s);
    if (c.ok) able.push(s); else notes.push(`${name(p)} cannot: ${c.why}`);
  }
  const best = able.length === 2 ? better(kind, here, able[0]!, able[1]!) : able[0];
  const allowed = allowedPlaces(mode);
  const pick = best && allowed.includes(best.place) ? best : able.find((m) => allowed.includes(m.place));
  const how = (p: Place): Route["how"] => (p === here ? "here" : p === "cloud" ? "cloud_do" : "pc_do");
  const setting = mode === "both" ? "" : ` Michael set work to run on ${name(mode)} only.`;
  if (!pick) {
    const ruledOut = best ? ` ${name(best.place)} could do it, but Michael's setting allows ${name(mode as Place)} only.` : "";
    return { reason: `Neither allowed machine can do this: ${notes.join("; ") || "nothing is measured"}.${ruledOut}`, ...(best ? { betterElsewhere: name(best.place) } : {}) };
  }
  const why = canDo(kind, pick).why;
  const out: Route = { place: pick.place, how: how(pick.place), reason: `Run it on ${name(pick.place)} (${why}).${setting}${notes.length ? ` Also: ${notes.join("; ")}.` : ""}` };
  if (best && best.place !== pick.place) out.betterElsewhere = name(best.place);
  return out;
}

/** The overall advice Michael asked for: which machine is better for each kind of work, with the measured reason. */
export function recommendation(here: Place, seen: Partial<Record<Place, Seen>>): string[] {
  // A machine that could not be checked is reported once, above this list, not on every line.
  return WORK_KINDS.map((k) => `- ${k} (${WORK_KIND_HELP[k]}): ${route(k, "both", here, seen, { quiet: true }).reason}`);
}

/**
 * Tools outside those groups that run commands, code or installs on the machine itself: the code tools' shell, checks
 * and git, sandbox runs, self-written tools, repository installs and downloads, and Claude Code started on the PC.
 */
const HOST_COMMANDS = new Set(["workspace_run", "server_shell", "shell", "run_checks", "git", "run_tool", "install_repo", "download_file", "claude_fix", "tell_claude", "process_start"]);

export interface ToolFacts { name: string; group?: string | undefined; runsOnHost?: boolean | undefined }

/** Where a tool does its work: on this machine's desktop or host, or handed to the other machine. */
export function toolPlace(t: ToolFacts): "host" | "to_cloud" | "to_computer" | undefined {
  if (t.name === "cloud_do" || t.group === "computer") return "to_cloud"; // IMPEX's own computer stands in the cloud (ADR-0469)
  if (t.name === "pc_do") return "to_computer";
  // Computer use (desktop, apps, files, commands, Spotify), Michael's own Chrome, local MCP servers, and the machine's own runs and browser.
  if (t.runsOnHost || t.group === "pc" || t.group === "browser" || t.name.startsWith("browser__") || t.group === "web" || HOST_COMMANDS.has(t.name)) return "host";
  return undefined;
}

/**
 * Michael's setting, enforced before every tool call whoever asks: on the machine he ruled out, nothing runs on its
 * host; on the machine he chose, nothing is handed to the other one. "both" refuses nothing. `handoff` is the tool that
 * reaches the other machine when it exists here (named only then: naming an absent tool made models call it).
 */
export function placementRefusal(t: ToolFacts, mode: ExecutionMode, here: Place, handoff?: "cloud_do" | "pc_do"): string | undefined {
  if (mode === "both") return undefined;
  const where = toolPlace(t);
  if (!where) return undefined;
  const chosen = mode === "computer" ? "his computer" : "the cloud server";
  if (where === "host" && mode !== here) {
    const next = handoff
      ? `Send the whole job there with ${handoff} (tool group "machines")`
      : `No link to ${chosen} is set up here, so tell him that`;
    return `Michael chose to run work on ${chosen} only, so ${t.name} does not run here. ${next}, or tell him it needs this machine and that he can change "Where work runs" in Settings.`;
  }
  if ((where === "to_cloud" && mode === "computer") || (where === "to_computer" && mode === "cloud")) {
    return `Michael chose to run work on ${chosen} only, so nothing is sent to the other machine. Do it here, or tell him it needs the other machine and that he can change "Where work runs" in Settings.`;
  }
  return undefined;
}
