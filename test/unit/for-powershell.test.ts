// E-2920, ADR-0525: a Linux-style command line runs on the Windows PC. The command lines here are made up; the forms are
// the ones that failed in the PC's own records (&&, ||, /dev/null, head, tail, grep, ls -la, find, curl -s).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forPowerShell, ranAsNote } from "../../src/shell/for-powershell.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { pcTools, powershell, type PcExec } from "../../src/tools/builtin/pc.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";

/** A Windows PC as it comes: curl.exe is there, head, tail, grep, wc and which are not. */
const has = (p: string): boolean => p === "curl";
const made = (command: string): string => forPowerShell(command, { has }).script;
const kept = (command: string): void => assert.deepEqual(forPowerShell(command, { has }), { script: command, changed: [] }, command);

test("valid PowerShell is not touched", () => {
  for (const command of [
    "Get-ChildItem -Force | Where-Object { $_.Length -gt 5 } | Select-Object -First 3",
    "npm test; if ($LASTEXITCODE -ne 0) { Write-Output 'failed' }",
    "if (Test-Path a) { 'yes' } else { 'no' }",
    "$x = (git rev-parse HEAD); Write-Output $x",
    "ls src",
    "ls -l src", // -LiteralPath
    "ls -R src", // -Recurse
    "ls -h", // -Hidden
    "ls -Path 'C:\\Users'",
    "curl https://example.com", // Invoke-WebRequest takes a bare address
    "curl -Uri https://example.com -UseBasicParsing -Method Post -Body 'a=1'",
    "mkdir out",
    "cat notes.txt",
    "Select-String -Pattern 'a|b' -Path notes.txt",
    "& 'C:\\Program Files\\nodejs\\node.exe' --version 2>&1",
    "Get-Content log.txt -Tail 20",
    "cmd /c \"dir && echo done\"",
  ]) kept(command);
});

test("what stands in a quote, a comment or a bracket is not read as a chain or a pipe", () => {
  for (const command of [
    "ssh host \"cd /srv/app && ls -la | head -5 2>/dev/null\"",
    "echo 'a && b || c'; echo done",
    "node -e \"console.log(1 && 2 || 3)\"",
    "Write-Output \"$(git status | head -3)\"",
    "if ($ok) { npm run build && npm test }", // inside a block: left to fail as before
    "echo one # && not this | head -2",
    "bash -lc 'find . -name \"*.ts\" | grep -v node_modules | wc -l'",
    "Write-Output \"it`\" && still inside\"",
  ]) kept(command);
});

test("a line that cannot be read for sure is left alone", () => {
  for (const command of [
    "echo \"unterminated && x",
    "echo 'unterminated || y",
    "@'\nhere && there\n'@ | Out-File x.txt",
    "@\"\nhere | head -1\n\"@",
    "a &&",
    "&& b",
    "a || ",
    "echo (1 && 2",
    "a `\n&& b",
  ]) kept(command);
});

test("&& and || run their parts as bash does", () => {
  assert.equal(made("cd app && npm test"), [
    "$global:LASTEXITCODE = $null; cd app",
    "$__c = $?; if ($null -ne $LASTEXITCODE) { $__c = $LASTEXITCODE -eq 0 }",
    "if ($__c) {",
    "$global:LASTEXITCODE = $null; npm test",
    "$__c = $?; if ($null -ne $LASTEXITCODE) { $__c = $LASTEXITCODE -eq 0 }",
    "}",
    "if (-not $__c) { Write-Error x -ErrorAction Ignore }",
  ].join("\n"));
  const three = made("npm run build && npm test || echo failed");
  assert.match(three, /npm run build\n.*\nif \(\$__c\) \{\n.*npm test\n.*\n\}\nif \(-not \$__c\) \{\n.*echo failed\n/);
  assert.deepEqual(forPowerShell("npm run build && npm test || echo failed", { has }).changed, ["&&", "||"]);
  assert.deepEqual(forPowerShell("a || b", { has }).changed, ["||"]);
  // The statements around a chain stay statements of their own.
  assert.match(made("echo start; cd app && npm test; echo end"), /^echo start;\$global:LASTEXITCODE = \$null; cd app\n[\s\S]*Write-Error x -ErrorAction Ignore \}\n echo end$/);
  // bash's `true` and `false` are no programs on Windows.
  assert.match(made("npm test || true"), /if \(-not \$__c\) \{\n\$global:LASTEXITCODE = \$null; \[void\]0\n/);
});

test("/dev/null becomes $null", () => {
  assert.equal(made("npm ls 2>/dev/null"), "npm ls 2>$null");
  assert.equal(made("npm ls > /dev/null 2>&1"), "npm ls >$null 2>&1");
  assert.equal(made("npm ls &>/dev/null"), "npm ls *>$null");
  assert.equal(made("node app.js < /dev/null"), "node app.js ");
  kept("cat /dev/null");
  kept("echo '2>/dev/null'");
  kept("echo x > /dev/nullish");
});

test("head, tail, grep and wc behind a pipe", () => {
  assert.equal(made("git log --oneline | head -20"), "git log --oneline | Select-Object -First 20");
  assert.equal(made("git log --oneline | head"), "git log --oneline | Select-Object -First 10");
  assert.equal(made("npm test 2>&1 | tail -n 15"), "npm test 2>&1 | Select-Object -Last 15");
  assert.equal(made("Get-Content log.txt | grep -i error | tail -5"), "Get-Content log.txt | Out-String -Stream | Select-String -Pattern 'error' | ForEach-Object { $_.Line } | Select-Object -Last 5");
  assert.equal(made("git status | grep -v \"it's\""), "git status | Out-String -Stream | Select-String -Pattern 'it''s' -CaseSensitive -NotMatch | ForEach-Object { $_.Line }");
  assert.equal(made("git ls-files | wc -l"), "git ls-files | Measure-Object | ForEach-Object { $_.Count }");
  // Options this does not know stay as they are, and so does a pattern that bash would fill in.
  kept("git log | head -c 100");
  kept("git log | grep -c fix");
  kept("git log | grep \"$name\"");
  kept("git log | tail -f");
});

test("a program that is there is used as it is", () => {
  const gitBash = (p: string): boolean => /^(?:head|tail|grep|wc|which|curl)$/.test(p);
  assert.deepEqual(forPowerShell("git log | head -5 | grep fix | wc -l", { has: gitBash }).changed, []);
  assert.deepEqual(forPowerShell("which node", { has: gitBash }).changed, []);
  assert.deepEqual(forPowerShell("curl -s https://example.com", { has: () => false }).changed, [], "no curl.exe: nothing to hand it to");
});

test("ls, which, curl, mkdir -p, head, tail, grep, wc and find as commands", () => {
  assert.equal(made("ls -la"), "Get-ChildItem -Force");
  assert.equal(made("ls -al src test"), "Get-ChildItem -Force src, test");
  assert.equal(made("ls -lah \"my folder\""), "Get-ChildItem -Force \"my folder\"");
  assert.equal(made("ls -l"), "Get-ChildItem");
  assert.equal(made("ls -ltr src 2>/dev/null"), "Get-ChildItem src 2>$null");
  assert.equal(made("ls -laR"), "Get-ChildItem -Force -Recurse");
  kept("ls -la $dir");
  assert.equal(made("which node"), "where.exe node");
  assert.equal(made("curl -s -H \"Accept: application/json\" https://example.com/api | head -3"), "curl.exe -s -H \"Accept: application/json\" https://example.com/api | Select-Object -First 3");
  assert.equal(made("curl -fsSL https://example.com/x.sh"), "curl.exe -fsSL https://example.com/x.sh");
  assert.equal(made("curl --silent https://example.com"), "curl.exe --silent https://example.com");
  assert.equal(made("mkdir -p out/reports"), "New-Item -ItemType Directory -Force -Path out/reports | Out-Null");
  assert.equal(made("tail -100 logs/app.log"), "Get-Content -Path logs/app.log -Tail 100");
  assert.equal(made("head -n 5 notes.txt"), "Get-Content -Path notes.txt -TotalCount 5");
  assert.equal(made("wc -l notes.txt"), "Get-Content -Path notes.txt | Measure-Object | ForEach-Object { $_.Count }");
  assert.equal(made("grep needle notes.txt"), "Select-String -Pattern 'needle' -CaseSensitive -Path notes.txt | ForEach-Object { $_.Line }");
  assert.equal(made("grep -n needle notes.txt"), "Select-String -Pattern 'needle' -CaseSensitive -Path notes.txt | ForEach-Object { $_.ToString($PWD.Path) }");
  assert.equal(made("grep -rin \"to do\" src --include=\"*.ts\""), "Get-ChildItem -Path src -Recurse -File -Force -Include '*.ts' -ErrorAction SilentlyContinue | Select-String -Pattern 'to do' | ForEach-Object { $_.ToString($PWD.Path) }");
  kept("grep needle"); // reads what is typed
  kept("grep -l needle notes.txt");
  assert.equal(made("find . -type f -name \"*.ts\" 2>/dev/null | head -20"),
    "Get-ChildItem -Path . -Recurse -Force -File -Include '*.ts' -ErrorAction SilentlyContinue 2>$null | ForEach-Object { $_.FullName } | Select-Object -First 20");
  assert.equal(made("find src -maxdepth 2 -name '*.ts' -o -name '*.js' -not -path '*/node_modules/*'"),
    "Get-ChildItem -Path src -Recurse -Force -Depth 1 -Include '*.ts', '*.js' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notlike '*\\node_modules\\*' } | ForEach-Object { $_.FullName }");
  for (const whole of ["find / -name x", "find C:\\ -name x", "find . -delete", "find . -name x -exec rm {} ;", "find . -mtime -1"]) kept(whole);
});

test("nothing that deletes is given a new meaning", () => {
  // `rm -rf` is no PowerShell: it fails on Windows today, and it still does. Only the chain around it is put right.
  assert.equal(made("rm -rf build"), "rm -rf build");
  assert.match(made("rm -rf build && echo gone"), /; rm -rf build\n/);
  for (const command of ["rm -rf build", "del /s /q build", "rmdir /s build", "Remove-Item -Recurse -Force build", "git clean -fdx", "format D:"]) {
    assert.equal(made(command), command);
  }
});

test("the note behind a failure names what was changed and what ran", () => {
  const p = forPowerShell("cd app && npm test | tail -3", { has });
  assert.match(ranAsNote(p), /^\n\(Windows PowerShell 5\.1 has no &&, tail: the line was run as\n\$global:LASTEXITCODE/);
  assert.equal(ranAsNote(forPowerShell("npm test", { has })), "");
});

// ------------------------------------------------------------------ in the tools

function pc(reply: { stdout?: string; stderr?: string; code?: number | null } = {}, platform: NodeJS.Platform = "win32") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-forps-"));
  const scripts: string[] = [];
  const exec: PcExec = async (script) => { scripts.push(script); return { stdout: reply.stdout ?? "", stderr: reply.stderr ?? "", code: reply.code === undefined ? 0 : reply.code }; };
  const ctx = { signal: new AbortController().signal, now: () => 42, fetch: globalThis.fetch };
  const run = createToolRegistry(pcTools({ workspace: path.join(dir, "workspace"), shotsDir: path.join(dir, "shots"), exec, now: () => 42, platform }));
  const code = createToolRegistry(codeTools({ workspace: path.join(dir, "workspace"), exec, platform } as Parameters<typeof codeTools>[0]));
  return { scripts, run: (command: string) => run.execute({ id: "1", name: "run_command", input: { command } }, ctx), shell: (command: string) => code.execute({ id: "1", name: "shell", input: { command } }, ctx) };
}

test("run_command on Windows runs a Linux-style line as PowerShell", async () => {
  const { run, scripts } = pc({ stdout: "ok\n" });
  const r = await run("cd nowhere 2>/dev/null || echo missing");
  assert.equal(r.isError, false);
  assert.match(scripts[0]!, /cd nowhere 2>\$null\n/);
  assert.doesNotMatch(scripts[0]!, /\|\||\/dev\/null/);
  assert.doesNotMatch(r.text, /was run as/, "a line that worked needs no note");
});

test("shell on Windows does the same", async () => {
  const { shell, scripts } = pc({ stdout: "ok\n" });
  await shell("ls -la src 2>/dev/null && git status");
  assert.match(scripts[0]!, /; Get-ChildItem -Force src 2>\$null\n[\s\S]*; git status\n/);
});

test("a failed line says what was run in its place", async () => {
  const { run, shell } = pc({ stderr: "boom", code: 1 });
  for (const r of [await run("cd app && npm test"), await shell("cd app && npm test")]) {
    assert.equal(r.isError, true);
    assert.match(r.text, /stderr:\nboom/);
    assert.match(r.text, /Windows PowerShell 5\.1 has no &&: the line was run as\n\$global:LASTEXITCODE = \$null; cd app/);
  }
});

test("on Linux and the Mac the line goes to bash as it was written", async () => {
  for (const platform of ["linux", "darwin"] as const) {
    const { run, shell, scripts } = pc({}, platform);
    await run("cd app && ls -la 2>/dev/null");
    await shell("cd app && ls -la 2>/dev/null");
    assert.deepEqual(scripts, ["cd app && ls -la 2>/dev/null", "cd app && ls -la 2>/dev/null"]);
  }
});

// ------------------------------------------------------------------ in the real Windows PowerShell 5.1 (GitHub's Windows machine, the PC)

const windows = { skip: process.platform === "win32" ? false : "Windows PowerShell 5.1 only" };
async function real(command: string, cwd: string): Promise<{ out: string; code: number | null }> {
  // Only curl.exe counts as present: a Windows machine with Git has head and grep too, a plain one has not.
  const r = await powershell(forPowerShell(command, { has }).script, { signal: new AbortController().signal, timeoutMs: 60_000, cwd });
  return { out: r.stdout.replace(/\r\n/g, "\n").trim(), code: r.code };
}

test("real PowerShell: chains run and stop as in bash", windows, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-forps-real-"));
  assert.deepEqual(await real("echo one && echo two", dir), { out: "one\ntwo", code: 0 });
  assert.deepEqual(await real("node -e \"process.exit(3)\" && echo yes", dir), { out: "", code: 1 });
  assert.deepEqual(await real("node -e \"process.exit(3)\" || echo no", dir), { out: "no", code: 0 });
  assert.deepEqual(await real("node -e \"process.exit(0)\" && echo yes || echo no", dir), { out: "yes", code: 0 });
  assert.deepEqual(await real("node -e \"process.exit(3)\" && echo yes || echo no", dir), { out: "no", code: 0 });
  assert.deepEqual(await real("cd nowhere-at-all 2>/dev/null || echo missing", dir), { out: "missing", code: 0 });
  assert.deepEqual(await real("cd nowhere-at-all 2>/dev/null && echo there", dir), { out: "", code: 1 });
  assert.deepEqual(await real("node -e \"process.exit(3)\" || true", dir), { out: "", code: 0 });
  assert.deepEqual(await real("echo first; node -e \"console.error('to stderr')\" 2>/dev/null && echo after; echo last", dir), { out: "first\nafter\nlast", code: 0 });
  // A program that writes to stderr and ends well has passed (Windows PowerShell 5.1 says $? is false for it).
  assert.deepEqual(await real("node -e \"console.error('warn')\" 2>&1 && echo fine", dir).then((r) => ({ ...r, out: r.out.split("\n").at(-1) })), { out: "fine", code: 0 });
});

test("real PowerShell: pipes, listings and searches", windows, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-forps-real-"));
  fs.mkdirSync(path.join(dir, "src", "deep"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "notes.txt"), "alpha\nBeta needle\ngamma\nneedle two\nomega\n");
  fs.writeFileSync(path.join(dir, "src", "a.ts"), "// to do: one\n");
  fs.writeFileSync(path.join(dir, "src", "deep", "b.ts"), "// nothing\n");
  fs.writeFileSync(path.join(dir, "src", "c.js"), "// to do: two\n");
  fs.writeFileSync(path.join(dir, "node_modules", "x", "d.ts"), "");
  fs.writeFileSync(path.join(dir, ".hidden"), "");
  const lines = async (command: string) => (await real(command, dir)).out.split("\n").filter(Boolean);
  assert.deepEqual(await lines("node -e \"for (let i = 1; i <= 9; i++) console.log(i)\" | head -3"), ["1", "2", "3"]);
  assert.deepEqual(await lines("node -e \"for (let i = 1; i <= 9; i++) console.log(i)\" | tail -n 2"), ["8", "9"]);
  assert.deepEqual(await lines("cat notes.txt | grep needle"), ["Beta needle", "needle two"]);
  assert.deepEqual(await lines("cat notes.txt | grep -i BETA | wc -l"), ["1"]);
  assert.deepEqual(await lines("cat notes.txt | grep -v needle | head -2"), ["alpha", "gamma"]);
  assert.deepEqual(await lines("grep needle notes.txt"), ["Beta needle", "needle two"]);
  assert.deepEqual(await lines("head -n 2 notes.txt"), ["alpha", "Beta needle"]);
  assert.deepEqual(await lines("tail -1 notes.txt"), ["omega"]);
  assert.deepEqual(await lines("wc -l notes.txt"), ["5"]);
  assert.match((await real("ls -la", dir)).out, /\.hidden[\s\S]*notes\.txt|notes\.txt[\s\S]*\.hidden/);
  assert.match((await real("ls -la src 2>/dev/null | head -20", dir)).out, /a\.ts/);
  const names = async (command: string) => (await lines(command)).map((f) => path.relative(fs.realpathSync.native(dir), fs.realpathSync.native(f)).replaceAll("\\", "/")).sort();
  assert.deepEqual(await names("find . -type f -name \"*.ts\" -not -path \"*/node_modules/*\" 2>/dev/null"), ["src/a.ts", "src/deep/b.ts"]);
  assert.deepEqual(await names("find src -maxdepth 1 -name '*.ts' -o -name '*.js'"), ["src/a.ts", "src/c.js"]);
  assert.deepEqual(await names("find src -type d"), ["src/deep"]);
  const hits = await lines("grep -rn \"to do\" src --include=\"*.ts\"");
  assert.equal(hits.length, 1);
  assert.match(hits[0]!, /a\.ts:1:\/\/ to do: one$/);
  // A long line stays one line: as an object PowerShell would break it at the width of a window nobody has.
  fs.mkdirSync(path.join(dir, "wide"));
  fs.writeFileSync(path.join(dir, "wide", "long.txt"), `short\nWIDE ${"x".repeat(400)} end\n`);
  const wide = await lines("grep -rn WIDE wide");
  assert.equal(wide.length, 1);
  assert.match(wide[0]!, /long\.txt:2:WIDE x{400} end$/);
  assert.deepEqual(await real("mkdir -p out/reports && mkdir -p out/reports && echo made", dir), { out: "made", code: 0 });
  assert.ok(fs.statSync(path.join(dir, "out", "reports")).isDirectory());
  assert.match((await real("which node", dir)).out, /node\.exe$/im);
  assert.match((await real("curl --version | head -1", dir)).out, /^curl \d/);
});
