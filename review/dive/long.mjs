// PR 362: the version's own check about passwords in plain sight, but for a minute, with three programs that open and close windows, and errors counted.
import fs from "node:fs"; import { spawnSync } from "node:child_process";
const [, , root, which] = process.argv, file = `${root}/scripts/dive-hands-check.ts`;
if (which === "old") fs.copyFileSync("review/dive/Hands-old.cs", `${root}/src/dive/windows/Hands.cs`);
let s = fs.readFileSync(file, "utf8");
const put = (a, b) => { if (s.split(a).length !== 2) throw new Error(`not there once: ${a}`); s = s.replace(a, () => b); };
put(".AddSeconds(6)", ".AddSeconds(70)");
put('const flicker = powershell("flicker", `', 'const script = `');
put("$f.Dispose() }\n`);", "$f.Dispose() }\n`; const more = [1, 2].map((i) => powershell(`flicker${i}`, script)); const flicker = powershell(\"flicker\", script); const wrong: Record<string, number> = {}; let slow = 0;");
put("Date.now() + 5000; Date.now() < end; asked++) if (!(await hands.secret(Date.now() + (asked % 2) * 20))) missed", "Date.now() + 60000; Date.now() < end; asked++) { const t = Date.now(); const r = await hands.secret(Date.now() + (asked % 2) * 20).catch((e) => { const k = String(e); wrong[k] = (wrong[k] ?? 0) + 1; return \"error\"; }); slow = Math.max(slow, Date.now() - t); if (!r) missed");
put('"now"]++;\n    flicker.kill();', '"now"]++; }\n    flicker.kill(); more.forEach((m) => m.kill()); console.log(`LONG asked ${asked}, missed ${JSON.stringify(missed)}, errors ${JSON.stringify(wrong)}, slowest ${slow} ms`);');
fs.writeFileSync(file, s);
const r = spawnSync("node", ["scripts/dive-hands-check.ts"], { cwd: root, encoding: "utf8", timeout: 12 * 60_000 });
console.log((r.stdout + r.stderr).split("\n").filter((l) => /^(PASS|FAIL|LONG)|rror/.test(l)).map((l) => l.slice(0, 300)).join("\n"));
