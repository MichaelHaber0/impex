// Counts and quietness of the public iMessage line. Prints numbers and states only, never a text, a name, a number or an id.
// Usage: node state.mjs <folder with accounts.sqlite and imessage-os.sqlite> [--quiet]
// On the live folder only while the line runs: opening a stopped WAL database as root would leave files its user cannot open.
// --quiet: exit code 0 when nobody is mid-conversation, 3 when somebody is.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
const dir = process.argv[2], now = Date.now();
const main = new DatabaseSync(join(dir, "accounts.sqlite"), { readOnly: true }), os = new DatabaseSync(join(dir, "imessage-os.sqlite"), { readOnly: true });
for (const db of [main, os]) db.exec("PRAGMA busy_timeout = 3000");
const one = (db, sql, ...a) => Number(Object.values(db.prepare(sql).get(...a))[0] ?? 0);
const by = (db, sql) => Object.fromEntries(db.prepare(sql).all().map((r) => { const v = Object.values(r); return [v.slice(0, -1).join("/"), Number(v.at(-1))]; }));
const out = {
  accounts: one(main, "SELECT COUNT(*) FROM accounts"), conversations: one(main, "SELECT COUNT(*) FROM conversations"),
  messages: one(main, "SELECT COUNT(*) FROM messages"), memories: one(main, "SELECT COUNT(*) FROM memories"),
  seats: by(main, "SELECT state, COUNT(*) FROM imessage_lines GROUP BY state"), jobs: by(main, "SELECT kind, status, COUNT(*) FROM jobs GROUP BY kind, status"),
  outbox: by(os, "SELECT state, COUNT(*) FROM photon_outbox GROUP BY state"),
};
const busy = {
  waitingTexts: one(os, "SELECT COUNT(*) FROM photon_inbox"), unsentAnswers: one(os, "SELECT COUNT(*) FROM photon_outbox WHERE state IN ('queued', 'submitted')"),
  runningJobs: one(main, "SELECT COUNT(*) FROM jobs WHERE status = 'running'"),
  jobsDueSoon: one(main, "SELECT COUNT(*) FROM jobs WHERE status = 'queued' AND run_at <= ?", now + 120_000),
  saidInLast3Minutes: one(main, "SELECT COUNT(*) FROM messages WHERE at > ?", now - 180_000),
};
console.log(JSON.stringify({ at: new Date(now).toISOString(), ...out, busy }));
if (process.argv.includes("--quiet")) process.exitCode = Object.values(busy).some(Boolean) ? 3 : 0;
