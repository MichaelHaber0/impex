// A child process for the proactive-engine kill test (ADR-0242, test/unit/proactive.test.ts): the engine writes the
// opportunity down, then the "phone" step kills the process (mode `kill`); a later start (mode `again`) notices the same
// thing and must tell him exactly once, with no duplicate opportunity.
//   node test/fixtures/inject-proactive-child.ts kill <dir>
//   node test/fixtures/inject-proactive-child.ts again <dir>
import fs from "node:fs";
import path from "node:path";
import { createEngine } from "../../src/proactive/engine.ts";

const [mode, dir] = process.argv.slice(2) as [string, string];
const told = path.join(dir, "told.log");
const engine = createEngine({
  dataDir: dir, now: Date.now, enabled: () => true, warn: () => {},
  resolve: () => ({ title: "Saunders website", active: true }),
  muted: () => false,
  tell: async (text, o) => {
    if (mode === "kill") process.kill(process.pid, "SIGKILL"); // dies after the opportunity is on disk, before it is told
    fs.appendFileSync(told, `${o.key} ${text}\n`);
  },
  deadlines: () => [], signals: () => [],
});
const r = await engine.ingest({ kind: "blocked", subject: { kind: "mission", id: "g_site" }, key: "waiting:g_site", text: "It has been waiting for you.", urgency: 0.6, benefit: 0.7, confidence: 0.9, risk: 0, resources: 0 });
process.stdout.write(`${"opportunity" in r ? `told ${r.told}` : r.dropped}\n`);
