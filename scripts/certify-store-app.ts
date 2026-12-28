// Runs Microsoft's Windows App Certification Kit over the package for the Store (ADR-0460) and says what it found. Windows, in CI, as administrator:
//   node scripts/certify-store-app.ts dist/store-app/IMPEX.msix
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const file = path.resolve(process.argv[2] ?? "");
const kit = path.join(process.env["ProgramFiles(x86)"] ?? "", "Windows Kits", "10", "App Certification Kit", "appcert.exe");
if (!fs.existsSync(file) || !fs.existsSync(kit)) throw new Error(`Missing: ${fs.existsSync(file) ? kit : file}`);
const report = path.join(path.dirname(file), "report.xml");
fs.rmSync(report, { force: true });
spawnSync(kit, ["reset"], { stdio: "ignore" });
const r = spawnSync(kit, ["test", "-appxpackagepath", file, "-reportoutputpath", report], { stdio: "inherit" });
if (!fs.existsSync(report)) throw new Error(`appcert.exe ended with ${r.status} and wrote no report.`);
const text = fs.readFileSync(report, "utf8");
const overall = /OVERALL_RESULT="(\w+)"/.exec(text)?.[1] ?? "?";
console.log(`Overall: ${overall}`);
let bad = 0, seen = 0;
for (const [, attributes, body] of text.matchAll(/<TEST\b([^>]*)>([\s\S]*?)<\/TEST>/g)) {
  const result = /<RESULT>\s*(?:<!\[CDATA\[)?(\w+)/.exec(body!)?.[1] ?? "?", optional = /OPTIONAL="TRUE"/i.test(attributes!);
  console.log(`${result}${optional ? " (optional)" : ""}  ${/NAME="([^"]*)"/.exec(attributes!)?.[1]}`);
  seen++;
  if (result === "PASS") continue;
  if (result !== "WARNING" && !optional) bad++;
  for (const [, m] of [...body!.matchAll(/<MESSAGE\s+TEXT="([^"]*)"/g)].slice(0, 15)) console.log(`      ${m}`);
}
// The kit itself says WARNING when nothing that the Store requires failed. A report that cannot be read is no pass.
process.exitCode = bad || !seen || !/^(?:PASS|WARNING)$/.test(overall) ? 1 : 0;
