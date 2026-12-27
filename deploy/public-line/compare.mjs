// node compare.mjs <before.json> <after.json>: exit code 1 when an account, conversation, message, memory or seat is missing afterwards.
// Settled jobs and answers are cleared after some days, also at a start, so their numbers are shown and not judged.
import { readFileSync } from "node:fs";
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, "utf8")));
const sum = (o) => Object.values(o).reduce((x, y) => x + y, 0);
const rows = [...["accounts", "conversations", "messages", "memories"].map((k) => [k, a[k], b[k]]), ["seats", sum(a.seats), sum(b.seats)]];
let bad = 0;
for (const [k, x, y] of rows) { if (y < x) bad++; console.log(`${y < x ? "MISSING" : "ok     "} ${k} ${x} -> ${y}`); }
for (const k of ["jobs", "outbox"]) console.log(`        ${k} ${sum(a[k])} -> ${sum(b[k])}`);
process.exitCode = bad ? 1 : 0;
