// Small settings of one public account (ADR-0345): its time zone, whether it wants voice notes, its iPhone shortcuts, and
// the memories it was asked about in the last reply ("ask", only their ids), its to-dos and events ("plans"), its book of
// dated entries ("records", ADR-0430), the notes of its meetings ("meetings", ADR-0439), its home and work address ("places", ADR-0441), the notes last brought over from another assistant ("brought", only their ids, ADR-0451) and the private address of the calendar it linked ("feed"). One
// sealed row per name in the accounts database, so another account's row does not open and a deleted account's rows go
// with it. Never for anything a model may write freely: each reader checks the shape it expects.
import type { DatabaseSync } from "node:sqlite";
import { seal, subkey, unseal } from "./seal.ts";

export type StateName = "zone" | "voice" | "iphone" | "phone-sent" | "ask" | "plans" | "people" | "feed" | "records" | "cards" | "meetings" | "places" | "brought";

export class AccountState {
  private readonly db: DatabaseSync;
  private readonly key: Buffer;

  constructor(db: DatabaseSync, key: Buffer) {
    this.db = db;
    this.key = subkey(key, "account-state");
    db.exec(`CREATE TABLE IF NOT EXISTS account_state (
      account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (account, name))`);
  }

  get(account: string, name: StateName): unknown {
    const r = this.db.prepare("SELECT value FROM account_state WHERE account = ? AND name = ?").get(account, name);
    return r ? unseal<unknown>(this.key, String(r.value), `state:${account}:${name}`) : undefined;
  }

  set(account: string, name: StateName, value: unknown): void {
    this.db.prepare("INSERT INTO account_state VALUES (?, ?, ?) ON CONFLICT(account, name) DO UPDATE SET value = excluded.value")
      .run(account, name, seal(this.key, value, `state:${account}:${name}`));
  }

  /** The account's time zone, or undefined until it said where it is. */
  zone(account: string): string | undefined {
    const z = this.get(account, "zone");
    return typeof z === "string" ? validZone(z) : undefined;
  }
}

/** The IANA name as the system knows it ("america/new_york" gives "America/New_York"), or undefined. */
export function validZone(name: string): string | undefined {
  // Letters first: "+05:00" is a valid zone to Intl, but it does not follow daylight saving time.
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{1,60}$/.test(name)) return undefined;
  try { return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone; } catch { return undefined; }
}
