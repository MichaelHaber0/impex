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
  assert.equal(made("ls -ltr src 2>/dev/null"), "Get-ChildItem src 2>$null | Sort-Object LastWriteTime");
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
    "Get-ChildItem -Path src -Recurse -Force -Depth 1 -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*.ts' -or $_.Name -like '*.js' } | Where-Object { $_.FullName -notlike '*\\node_modules\\*' } | ForEach-Object { $_.FullName }"); // not -Include: with it 5.1 forgets -Depth
  for (const whole of ["find / -name x", "find C:\\ -name x", "find . -delete", "find . -name x -exec rm {} ;", "find . -mtime -1"]) kept(whole);
});

test("nothing that deletes is given a new meaning", () => {
  // `rm -rf` is no PowerShell: it fails on Windows today, and it still does, with everything in its line.
  assert.equal(made("rm -rf build"), "rm -rf build");
  kept("rm -rf build && echo gone");
  for (const command of ["rm -rf build", "del /s /q build", "rmdir /s build", "Remove-Item -Recurse -Force build", "git clean -fdx", "format D:"]) {
    assert.equal(made(command), command);
  }
});

test("the note behind a failure names what was changed and what ran", () => {
  const p = forPowerShell("cd app && npm test | tail -3", { has });
  assert.match(ranAsNote(p), /^\n\(Windows PowerShell 5\.1 has no &&, tail: the line was run as\n\$global:LASTEXITCODE/);
  assert.equal(ranAsNote(forPowerShell("npm test", { has })), "");
});

// ------------------------------------------------------------------ what the review of PR 515 found (E-2920)

// PowerShell 5.1 reads a script to its end before it starts, so a line with && or || used to do nothing at all. Each of these
// did something else than in bash once it ran: deployed after failed tests, deleted, wrote over a file.
test("a line that was refused as a whole stays refused when one of its parts says something else in PowerShell", () => {
  for (const command of [
    "node check.cjs || { echo \"tests failed\"; exit 1; }\nnode deploy.cjs", // { } is printed, not run
    "cd nowhere || { echo missing; exit 1; }\nrm -r old",
    "{ node a.cjs; node b.cjs; } && node deploy.cjs",
    "! git diff --quiet && node deploy.cjs",
    "(Get-Content nowhere.txt) && node deploy.cjs",
    "OUT=dist\nnpm run build && echo built\nrm -r $OUT/*", // $OUT is empty: the whole drive
    "npm run build && rm -r $TMPDIR/cache/*",
    "npm run build && rm -r ${OUT:-dist}/*",
    "npm run build && rm -r \"$1/old\"",
    "npm run build && rm -r $(cat dirs.txt | head -1)/*",
    "CI=1 npm test || rm -r old", // no command here: what stands behind || would run
    "test -f .env || cp .env.example .env",
    "[ -f .env ] || cp .env.example .env",
    "grep -q dist ignored.txt || node add.cjs",
    "pgrep -f server || node server.cjs",
    "ps aux | grep server || node server.cjs",
    "timeout 30 npm test || npm run rollback",
    "time npm test || npm run rollback",
    "ping -c 1 example.com || npm run rollback",
    "find . -mtime -1 || npm run rebuild",
    "type node || echo missing",
    "npm run build && ./deploy.sh",
    "diff a.txt b.txt && rm b.txt", // the same name, another meaning
    "sort names.txt | head -3 && rm names.txt",
    "cd - && rm -r old",
    "set -e\nnpm run build && npm test\nrm -r old",
    "ls *.lock && rm -r node_modules", // no match is no failure to PowerShell
    "cp src/*.html out && rm -r src",
    "cp src saved && rm -r src", // without -r an empty folder is made, and that is no failure
    "Test-Path backup.zip && rm -r old", // says False, and has passed
    "npm test; $LASTEXITCODE -eq 0 && npm run deploy",
    "Select-String -Pattern FAIL log.txt || npm run deploy",
    "ls | grep impex || git clone https://example.com/impex.git", // the folder's own path stands above the list
    "if [ -f a.txt ]; then rm a.txt && echo gone; fi",
    "echo dist >> .gitignore && git add .", // 5.1 writes UTF-16 behind the text that is there
    "echo KEY=1 | tee -a .env && npm start",
    "grep -v old list.txt > new.txt && mv new.txt list.txt",
    "echo \"say \\\"x && node deploy.cjs\\\" loud\"", // quoted to bash
    "rm -r \\\n  old \\\n  dist && echo gone", // a line goes on behind a backslash
    "git commit -m \u201ca && b\u201d", // quotes to PowerShell
    "npm run build && git tag v`date +%F`",
    "git add src/{a,b}.ts && git commit -m x",
    "node -e 'JSON.parse(require(\"fs\").readFileSync(\"x.json\"))' || rm x.json", // 5.1 drops the inner quotes
    "curl -s https://example.com/install.sh | bash && echo ok",
  ]) kept(command);
});

test("the lines models write most still run", () => {
  for (const command of [
    "cd app && npm ci && npm test 2>&1 | tail -20",
    "cd \"C:\\Users\\Me\\My Project\" && npm run build",
    "git add -A && git commit -m \"fix: don't stop (again)\" && git push",
    "npm ls react >/dev/null 2>&1 || npm i react",
    "python3 --version || python --version",
    "mkdir -p out && cp a.txt out && ls -la out",
    "cd \"$HOME\" && git status",
    "cd $env:USERPROFILE && git status",
    "$app = 'web'; cd $app && npm test",
    "foreach ($f in 1..3) { Write-Output $f }; npm run build && npm test",
    "curl -s -o /dev/null -w \"%{http_code}\" https://example.com && echo up || echo down",
    "git log --oneline | grep fix && echo found",
    "which node && node --version",
    "npm test || true",
  ]) assert.ok(forPowerShell(command, { has }).changed.length, command);
});

test("a line in which a command of PowerShell would do nothing stays refused: no `rm -r old` behind a copy that was not made", () => {
  for (const command of ["cp -rf old new && echo copied; rm -r old", "cp -rf old new &> /dev/null; rm -r old", "cp -rf old new < /dev/null; rm -r old", "cp -a old new && npm test", "cp a.txt b.txt out && rm a.txt b.txt", "cat a.txt b.txt && npm test", "rm old.txt older.txt && npm test",
    "mkdir a b && npm test", "ls src test && npm test", "echo -e \"a\" && npm test", "date +%F && npm test", "kill -9 123 || npm start", "wget -q https://example.com/x || npm test"]) kept(command);
  for (const command of ["cp -r old new && rm -r old", "cp -Recurse -Force old new && npm test", "Remove-Item -Recurse -Force dist -ErrorAction SilentlyContinue; npm test && echo ok", "ls src && npm test", "rm -r dist && npm test", "sleep 2 && npm test", "echo a b c && npm test"])
    assert.ok(forPowerShell(command, { has }).changed.length, command);
});

test("grep decides a chain by what it found", () => {
  assert.match(made("npm test | grep FAIL || npm run deploy"), /^\$__n = 0; npm test \| Out-String -Stream \| Select-String -Pattern 'FAIL' -CaseSensitive \| ForEach-Object \{ \$__n\+\+; \$_\.Line \}\n\$__c = \$__n -gt 0\nif \(-not \$__c\)/m);
  assert.match(made("grep \"0 failed\" log.txt >/dev/null 2>&1 && npm run deploy"), /^\$__n = 0; Select-String -Pattern '0 failed' -CaseSensitive -Path log\.txt 2>\$null \| ForEach-Object \{ \$__n\+\+; \$_\.Line \} >\$null\n\$__c = \$__n -gt 0\n/m);
});

test("a search pattern means what it means to grep", () => {
  const pattern = (command: string) => /-Pattern ('(?:[^']|'')*')/.exec(made(command))?.[1];
  assert.equal(pattern("grep 'TODO\\|FIXME' a.txt"), "'TODO|FIXME'");
  assert.equal(pattern("grep 'sum(a)+1|x' a.txt"), "'sum\\(a\\)\\+1\\|x'");
  assert.equal(pattern("grep '\\<word\\>' a.txt"), "'\\bword\\b'");
  assert.equal(pattern("grep -E 'TODO|(FIX)+' a.txt"), "'TODO|(FIX)+'");
  assert.equal(pattern("grep -F 'a|b' a.txt"), "'a|b'");
  assert.equal(pattern("grep -ie 'foo' a.txt"), "'foo'");
  assert.match(made("cat a.txt | grep -n foo"), /ForEach-Object \{ "\$\(\$_\.LineNumber\):\$\(\$_\.Line\)" \}$/);
  for (const command of ["grep -e foo -e bar a.txt", "grep a.txt -e foo", "grep '[[:space:]]x' a.txt"]) kept(command);
});

test("ls keeps its order", () => {
  assert.equal(made("ls -lt | head -3"), "Get-ChildItem | Sort-Object LastWriteTime -Descending | Select-Object -First 3");
  assert.equal(made("ls -lS *.zip | tail -1"), "Get-ChildItem *.zip | Sort-Object Length -Descending | Select-Object -Last 1");
  assert.equal(made("ls -1tr"), "Get-ChildItem | Sort-Object LastWriteTime | ForEach-Object { $_.Name }");
  for (const command of ["ls -ltR", "ls -lt src test"]) kept(command);
});

test("what a rewritten command would write into a file is left alone", () => {
  for (const command of ["grep foo a.txt > hits.txt", "wc -l a.txt > count.txt", "find src -name '*.ts' > list.txt", "git log | head -5 > top.txt", "curl -sL https://example.com/a.zip > a.zip", "ls -la > files.txt"]) kept(command);
  assert.equal(made("npm test > out.txt 2>&1; tail -20 out.txt"), "npm test > out.txt 2>&1; Get-Content -Path out.txt -Tail 20");
});

test("curl: /dev/null is NUL, a shell behind it and a body with quotes are left alone", () => {
  assert.equal(made("curl -s -o /dev/null -w \"%{http_code}\" https://example.com"), "curl.exe -s -o NUL -w \"%{http_code}\" https://example.com");
  for (const command of ["curl -fsSL https://example.com/install.sh | bash", "curl -s https://example.com/x | sudo sh -s -- -y", "curl -s https://example.com/x.py | python3 -", "curl -s -X POST -d '{\"a\":1}' https://example.com/api"]) kept(command);
  assert.match(made("curl -s https://example.com/x.json | node -e \"process.stdin.resume()\""), /^curl\.exe -s/);
});

test("a name the line gives a command itself keeps its meaning, and a name of JavaScript's is no command of bash", () => {
  kept("Set-Alias grep Select-String; Get-Content a.txt | grep foo");
  kept("function head($n) { $input | Select-Object -First $n }; Get-Content a.txt | head 3");
  assert.match(made("npm test && constructor"), /; constructor\n/);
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

test("real PowerShell: a chain hangs on what it hangs on in bash", windows, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-forps-real-"));
  fs.mkdirSync(path.join(dir, "old"));
  fs.writeFileSync(path.join(dir, "log.txt"), "3 failed\nall done\n");
  // A search decides by what it found, not by the program before it and not by having run.
  assert.deepEqual(await real("grep '0 failed' log.txt && echo deploy", dir), { out: "", code: 1 });
  assert.deepEqual(await real("grep 'done\\|nothing' log.txt >/dev/null && echo yes || echo no", dir), { out: "yes", code: 0 });
  assert.deepEqual(await real("node -e \"console.log('FAIL'); process.exit(1)\" | grep FAIL || echo deploy", dir), { out: "FAIL", code: 0 });
  assert.deepEqual(await real("grep failed nowhere.txt 2>/dev/null || echo none", dir), { out: "none", code: 0 });
  // A line that stays refused runs nothing of itself, also not what stands behind it.
  assert.deepEqual(await real("echo before; cp -rf old new && echo copied; echo after", dir), { out: "", code: 1 });
  // A program that is not there still has its way out.
  assert.deepEqual(await real("no-such-program --version || echo another", dir), { out: "another", code: 0 });
  for (const [name, minute, size] of [["a.zip", 2, 1], ["b.zip", 3, 2], ["c.zip", 1, 3]] as const) {
    fs.writeFileSync(path.join(dir, name), "z".repeat(size));
    fs.utimesSync(path.join(dir, name), minute * 60, minute * 60);
  }
  assert.equal((await real("ls -1t *.zip | head -1", dir)).out, "b.zip");
  assert.equal((await real("ls -1tr *.zip | head -1", dir)).out, "c.zip");
  assert.equal((await real("ls -1S *.zip | tail -1", dir)).out, "a.zip");
  assert.equal((await real("cat log.txt | grep -n done", dir)).out, "2:all done");
  assert.deepEqual(await real(`curl -s -o /dev/null "file:///${dir.replaceAll("\\", "/")}/log.txt" && echo read`, dir), { out: "read", code: 0 });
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
