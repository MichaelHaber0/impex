// Prints the failed tests (name + first lines of the error) from a TAP log.
import fs from "node:fs";
const file = process.argv[2] ?? "test/full.log";
const lines = fs.readFileSync(file, "utf8").split("\n");
const out = [];
for (let i = 0; i < lines.length; i++) {
  if (!lines[i].startsWith("not ok") && !lines[i].includes("✖")) continue;
  out.push("=== " + lines[i].trim());
  for (let j = i + 1; j < lines.length && j < i + 40; j++) {
    const l = lines[j];
    if (l.startsWith("# ") || l.startsWith("  at ")) out.push(l.slice(0, 220));
    else if (l.startsWith("    ")) out.push(l);
    if (/^\s*at .*(test|src)/.test(l) && l.includes(".test.ts") || l.includes(".ts:")) break;
  }
  out.push("");
}
out.push(lines.filter((l) => /tests|pass|fail|suites/.test(l) && l.startsWith("# ") || l.startsWith("ok  tests") || /pass \d+|fail \d+/.test(l)).slice(-12).join("\n"));
process.stdout.write(out.join("\n") + "\n");