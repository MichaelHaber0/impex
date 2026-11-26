// Electron, the desktop pet (PC only): whether Michael wants it on screen. "Remove pet" turns it off and that is
// remembered across restarts in data/pet.json; "bring back electron" turns it on again. On unless turned off.
import fs from "node:fs";
import path from "node:path";

const file = (dataDir: string) => path.join(dataDir, "pet.json");

export function petEnabled(dataDir: string): boolean {
  try {
    return (JSON.parse(fs.readFileSync(file(dataDir), "utf8")) as { enabled?: unknown }).enabled !== false;
  } catch {
    return true; // no file (or an unreadable one): the pet is on
  }
}

export function setPetEnabled(dataDir: string, enabled: boolean, now: Date = new Date()): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file(dataDir), JSON.stringify({ enabled, changedAt: now.toISOString() }, null, 2));
}
