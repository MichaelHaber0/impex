// The emergency stop (ADR-0091). One file, read on every check, so a stop set by the dashboard, a tool, the CLI or
// another process takes effect at the next external step anywhere. Stopping is always allowed (it only makes IMPEX
// do less); resuming needs the owner. A stop covers everything (global) or one business.
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";
import type { OwnerProof } from "./registry.ts";

export interface StopEntry { at: string; reason: string; by: string }
interface StopDoc { global?: StopEntry; businesses?: Record<string, StopEntry> }

export class EmergencyStop {
  private readonly file: string;
  private readonly now: () => number;
  private readonly listeners: Array<(scope: string) => void> = [];
  constructor(dataDir: string, now: () => number = Date.now) {
    this.file = path.join(dataDir, "businesses", "stop.json");
    this.now = now;
  }

  // No file: nothing is stopped. A file that cannot be read stops everything (never the other way round): a stop
  // someone set must not disappear because the file was cut off.
  private read(): StopDoc {
    let text: string;
    try { text = fs.readFileSync(this.file, "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      return { global: { at: new Date(this.now()).toISOString(), reason: "the stop file is unreadable: everything is held until the owner resumes", by: "system" } };
    }
    try {
      const doc = JSON.parse(text) as StopDoc;
      if (doc && typeof doc === "object" && !Array.isArray(doc)) return doc;
    } catch { /* below */ }
    return { global: { at: new Date(this.now()).toISOString(), reason: "the stop file is unreadable: everything is held until the owner resumes", by: "system" } };
  }

  private write(doc: StopDoc): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(doc, null, 2), { encoding: "utf8", mode: 0o600 });
    renameRetry(`${this.file}.tmp`, this.file);
  }

  /** The stop that covers this business (without one: only the global stop), if any. */
  stopped(business?: string): StopEntry | undefined {
    const doc = this.read();
    return doc.global ?? (business ? doc.businesses?.[business] : undefined);
  }

  /** Any stop at all, global or for one business (a business action whose business is unknown is held by any). */
  anyStopped(): boolean {
    const doc = this.read();
    return Boolean(doc.global || Object.keys(doc.businesses ?? {}).length);
  }

  state(): StopDoc { return this.read(); }

  stop(o: { business?: string; reason: string; by: string }): StopEntry {
    const doc = this.read();
    const entry: StopEntry = { at: new Date(this.now()).toISOString(), reason: o.reason.slice(0, 300), by: o.by.slice(0, 60) };
    if (o.business) doc.businesses = { ...(doc.businesses ?? {}), [o.business]: entry };
    else doc.global = entry;
    this.write(doc);
    for (const fn of this.listeners) try { fn(o.business ?? "*"); } catch { /* a listener never blocks the stop */ }
    return entry;
  }

  resume(o: { business?: string; owner: OwnerProof }): boolean {
    if (!o.owner) throw new Error("Only the owner can lift the emergency stop.");
    const doc = this.read();
    if (o.business) {
      if (!doc.businesses?.[o.business]) return false;
      delete doc.businesses[o.business];
    } else {
      if (!doc.global) return false;
      delete doc.global;
    }
    this.write(doc);
    return true;
  }

  onStop(fn: (scope: string) => void): void { this.listeners.push(fn); }
}
