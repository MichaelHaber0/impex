#!/usr/bin/env node
const fs = require("node:fs");

function parse(line) {
  const p = line.trim().split(/\s+/);
  if (p.length !== 5) return null;
  const [, , path, status, ms] = p;
  if (!/^\d{3}$/.test(status) || +status < 100 || +status > 599) return null;
  if (!/^\d+(\.\d+)?$/.test(ms)) return null;
  return { path, status, ms: Number(ms) };
}

function stats(text) {
  const byStatus = {};
  const paths = new Map();
  const times = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const e = parse(raw);
    if (!e) { skipped++; continue; }
    byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
    paths.set(e.path, (paths.get(e.path) ?? 0) + 1);
    times.push(e.ms);
  }
  times.sort((a, b) => a - b);
  const topPaths = [...paths].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count || (a.path < b.path ? -1 : 1)).slice(0, 3);
  return { total: times.length, skipped, byStatus, topPaths, p95Ms: times.length ? times[Math.ceil(0.95 * times.length) - 1] : null };
}

module.exports = { stats };
if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error("usage: logstat <file>"); process.exit(2); }
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { console.error(`cannot read ${file}: ${e.message}`); process.exit(2); }
  console.log(JSON.stringify(stats(text)));
}
