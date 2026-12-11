// npm run session:review: what IMPEX's review of its own conversations found (ADR-0185). Reads the local record only.
//   npm run session:review                list the open findings, worst first
//   npm run session:review -- close       end every conversation now and review it (the owner wants the result today)
//   npm run session:review -- report ID   print one conversation's report
import fs from "node:fs";
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { loadConfig } from "../config/index.ts";
import { analyzeConversation } from "../sessionlog/analyze.ts";
import { deliverReview, readFindings } from "../sessionlog/findings.ts";
import { createSessionRecorder } from "../sessionlog/recorder.ts";

loadEnvFile(".env");
const config = loadConfig(process.env);
const dir = config.sessionLog.dir;
const [verb, arg] = process.argv.slice(2);

if (verb === "close") {
  // idleMs 0: every file left in open/ is over. A conversation of a process that is running is closed too: the next message starts a new one.
  const recorder = createSessionRecorder({
    dir, idleMs: 0,
    onClose(c) {
      const review = analyzeConversation(c);
      deliverReview(dir, review, new Date().toISOString());
      console.log(`${c.id}: ${review.findings.length} finding(s)`);
    },
  });
  const n = await recorder.sweep();
  console.log(`session:review: ${n} conversation(s) reviewed.`);
} else if (verb === "report") {
  const file = path.join(dir, "reports", `${path.basename(arg ?? "")}.md`);
  console.log(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : `No report ${arg ?? ""} in ${dir}/reports (a conversation with no findings has none).`);
} else {
  const open = readFindings(dir).filter((f) => f.status !== "fixed" && f.status !== "wontfix").sort((a, b) => a.severity.localeCompare(b.severity) || b.sightings - a.sightings);
  if (!open.length) console.log(`session:review: no open findings in ${dir}.`);
  for (const f of open) console.log(`${f.severity} ${f.status.padEnd(6)} ${String(f.sightings).padStart(3)}x ${f.title}  [${f.fingerprint}]${f.ref ? ` -> ${f.ref}` : ""}`);
}
