// One write transaction on the public database, nestable. SQLite refuses a BEGIN inside an open transaction
// ("cannot start a transaction within a transaction"), so a unit that calls another unit's transactional method (the
// iMessage pairing provisions a tenant, whose first conversation has its own transaction) would fail. Nested work runs in
// a SAVEPOINT instead: it commits with the outermost transaction and an error rolls back only what it did before the
// error reaches the outer caller, which then rolls back everything.
import type { DatabaseSync } from "node:sqlite";

let savepoints = 0;

export function immediate<T>(db: DatabaseSync, work: () => T): T {
  if (db.isTransaction) {
    const name = `impex_sp_${++savepoints}`;
    db.exec(`SAVEPOINT ${name}`);
    try { const r = work(); db.exec(`RELEASE ${name}`); return r; }
    catch (e) { db.exec(`ROLLBACK TO ${name}`); db.exec(`RELEASE ${name}`); throw e; }
  }
  db.exec("BEGIN IMMEDIATE");
  try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
