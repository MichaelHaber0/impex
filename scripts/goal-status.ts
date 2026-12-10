// node scripts/goal-status.ts <goalId> [--data DIR]: one line of where a background goal stands (read-only, from goals.json).
import fs from "node:fs";
import path from "node:path";
const id = process.argv[2];
const i = process.argv.indexOf("--data");
const dir = i >= 0 ? process.argv[i + 1]! : path.resolve(process.env.IMPEX_DATA_DIR ?? "data");
const raw = JSON.parse(fs.readFileSync(path.join(dir, "goals.json"), "utf8"));
const goals: Array<Record<string, unknown>> = Array.isArray(raw) ? raw : raw.goals ?? [];
const g = goals.find((x) => x.id === id);
if (!g) { console.log("no such goal"); process.exit(1); }
console.log(JSON.stringify({ status: g.status, round: `${g.rounds}/${g.maxRounds}`, running: g.running ?? null, errors: g.errors, nextRunAt: g.nextRunAt, needs: g.needs, notes: String(g.notes ?? "").slice(-400) }));
