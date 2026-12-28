// What a machine IMPEX runs on can really do (ADR-0097): measured on that machine, never assumed. The PC measures
// itself; the cloud server measures itself and the PC asks it over the existing SSH link (src/cli/cloud.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { findChrome } from "../browser/internal.ts";

/** Which of Michael's two machines this is: his own computer, or the always-on cloud server. */
export type Place = "computer" | "cloud";

export const machineSchema = z.object({
  place: z.enum(["computer", "cloud"]),
  platform: z.string().max(20),
  cpus: z.number().int().min(0).max(4096),
  totalMemMb: z.number().int().min(0),
  freeMemMb: z.number().int().min(0),
  diskFreeMb: z.number().int().min(0).optional(),
  /** A Chrome or Chromium binary was found (needed for any browser work there). */
  chrome: z.boolean(),
  /** IMPEX's own computer is connected (ADR-0469): on the server, web pages open there. */
  ownComputer: z.boolean().optional(),
  /** IMPEX may control a real desktop there (Windows with IMPEX_PC_CONTROL=on). */
  desktop: z.boolean(),
  /** Measured at (ms since epoch). */
  at: z.number().int(),
});
export type Machine = z.infer<typeof machineSchema>;

export interface MachineProbe {
  platform: NodeJS.Platform;
  totalMem: () => number;
  freeMem: () => number;
  cpus: () => number;
  diskFree: (dir: string) => number | undefined;
  chrome: () => boolean;
  env: NodeJS.ProcessEnv;
  now: () => number;
}

const MB = 1024 * 1024;

export const realProbe = (): MachineProbe => ({
  platform: process.platform,
  totalMem: () => os.totalmem(),
  freeMem: () => os.freemem(),
  cpus: () => os.availableParallelism?.() ?? os.cpus().length,
  diskFree: (dir) => {
    // The data folder, or the nearest folder above it that exists (a fresh copy has no data folder yet).
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
      try { const s = fs.statfsSync(d); return s.bavail * s.bsize; } catch { /* try the parent */ }
      if (path.dirname(d) === d) return undefined;
    }
  },
  chrome: () => Boolean(findChrome()),
  env: process.env,
  now: () => Date.now(),
});

/** The machine this IMPEX runs on. The server is the one with a public address (IMPEX_PUBLIC_URL), as elsewhere. */
export function detectMachine(o: { dataDir: string; pcControl: boolean; ownComputer?: boolean; probe?: MachineProbe }): Machine {
  const p = o.probe ?? realProbe();
  const place: Place = p.env.IMPEX_PUBLIC_URL?.trim() ? "cloud" : "computer";
  const disk = p.diskFree(o.dataDir);
  return {
    place,
    platform: p.platform,
    cpus: Math.max(0, Math.round(p.cpus())),
    totalMemMb: Math.round(p.totalMem() / MB),
    freeMemMb: Math.round(p.freeMem() / MB),
    ...(disk === undefined ? {} : { diskFreeMb: Math.round(disk / MB) }),
    chrome: p.chrome(),
    ...(o.ownComputer ? { ownComputer: true } : {}),
    desktop: p.platform === "win32" && o.pcControl,
    at: p.now(),
  };
}

/** A machine's specs read from another IMPEX (JSON), or why they could not be read. */
export function parseMachine(text: string): Machine | { error: string } {
  const line = text.trim().split("\n").pop() ?? "";
  try {
    const parsed = machineSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : { error: "it answered with something that is not a machine report" };
  } catch {
    return { error: "it did not answer with a machine report (it may run an older IMPEX without this check)" };
  }
}

/** One line for Michael: what the machine has. */
export function describeMachine(m: Machine): string {
  const gb = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);
  const parts = [
    `${m.cpus} CPU${m.cpus === 1 ? "" : "s"}`,
    `${gb(m.totalMemMb)} memory (${gb(m.freeMemMb)} free)`,
    ...(m.diskFreeMb === undefined ? [] : [`${gb(m.diskFreeMb)} disk free`]),
    m.chrome ? "Chrome installed" : "no Chrome",
    m.desktop ? "desktop control on" : "no desktop control",
  ];
  return `${m.place === "computer" ? "Your computer" : "The cloud server"} (${m.platform}): ${parts.join(", ")}.`;
}
