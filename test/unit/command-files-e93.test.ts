// E-93 (ADR-0373): which files a shell command shows. The commands of a table are really run, bash on Linux and Windows PowerShell on
// Windows, so what a row says is what the shell does; then IMPEX has to say the same from the command and its output alone.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filesOfCommand, fitsName, fitsPath } from "../../src/models/command-files.ts";
import { keepPrivateFilesIn, noteFiles, readsPrivateFile } from "../../src/models/private-files.ts";

const windows = process.platform === "win32";
const PRIVATE = ["shop/notes.md", "clinic files/report.txt", "shop/owing.csv"];
const ORDINARY = ["README.md", "todo.txt", "shop/plan.md", "clinic files/plan.md", "garden/notes.md", "garden/plan.md", "garden/data.json", "garden/beds.txt"];
let root = "";

/** A folder with three private files; some others have the same names. */
function setUp(): void {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "impex-shell-")));
  keepPrivateFilesIn(undefined, path.join(root, "workspace"));
  for (const f of [...PRIVATE, ...ORDINARY]) {
    const file = path.join(root, f), text = PRIVATE.includes(f) ? "Dana owes 1,840\nDana came for the visit\n" : "Tulip bulbs\nfor the visit\n", since = Date.now();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    noteFiles("write_file", { path: file, content: text }, `Wrote ${file}`, { holds: PRIVATE.includes(f), since });
  }
}
before(setUp);
after(() => { keepPrivateFilesIn(undefined); fs.rmSync(root, { recursive: true, force: true }); });

/** What each command prints. PowerShell takes half a second to start, so there one process runs them all, each in the same folder: from a script file, because Windows takes no command line over 32,767 characters. */
function run(commands: string[]): string[] {
  if (!windows) return commands.map((c) => { const r = spawnSync("bash", ["-c", c], { cwd: root, encoding: "utf8", timeout: 20_000 }); return `exit code ${r.status}\n${r.stdout}${r.stderr}`; });
  const script = commands.map((c, i) => `Set-Location '${root}'; Write-Output '#### ${i} ####'; & { ${c}\n } 2>&1 | Out-String -Width 300 | Write-Output`).join("\n");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ps1-")), file = path.join(folder, "commands.ps1");
  fs.writeFileSync(file, `\uFEFF$ProgressPreference='SilentlyContinue'\r\n${script}`);
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { cwd: root, encoding: "utf8", timeout: 120_000, maxBuffer: 20_000_000 });
  fs.rmSync(folder, { recursive: true, force: true });
  if (r.error) throw r.error;
  return commands.map((_, i) => r.stdout.split(`#### ${i} ####`)[1]?.split(/#### \d+ ####/)[0] ?? assert.fail(`no output of command ${i}: ${r.stderr.slice(0, 500)}`));
}
const shows = (command: string, output: string) => readsPrivateFile("run_command", { command, cwd: root }, output);

type Row = [showsPrivate: boolean, command: string, output?: string];
/** The rows that this shell can run are run; elsewhere the output a row gives stands for it. */
function check(rows: Row[], really: boolean): void {
  const outputs = really ? run(rows.map((r) => r[1])) : rows.map((r) => r[2] ?? "");
  // Every row that is wrong is named at once: a Windows run takes a quarter of an hour.
  const wrong = rows.flatMap(([expected, command], i) => [
    ...(really && /Dana|owes/.test(outputs[i]!) !== expected ? [`the shell itself does not do what the row says: ${command}\n${outputs[i]}`] : []),
    ...(shows(command, outputs[i]!) !== expected ? [`should ${expected ? "" : "not "}count as showing a private file: ${command}\n${outputs[i]}`] : []),
  ]);
  assert.equal(wrong.length, 0, wrong.join("\n"));
}

test("E-93: a private file is recognised in whatever bash command shows it, and the file of the same name next to it is not", { skip: windows }, () => {
  check([
    // named, by a wildcard, in another folder, through a variable
    [true, "cat shop/notes.md"], [true, 'head -1 "clinic files/report.txt"'], [true, "tail -1 clinic\\ files/report.txt; cat clinic\\ files/report.txt"], [true, "cat ./shop//notes.md"], [true, "cat garden/../shop/notes.md"],
    [true, "cat shop/*.md"], [true, "cat shop/{plan,notes}.md"], [true, "cat */notes.md"], [true, "head -n1 -- shop/*"], [true, "cat shop/[mn]otes.md"], [true, "cd shop && cat notes.md"],
    [true, "(cd garden; cat notes.md); cat shop/notes.md"], [true, "cd garden; cd ../shop; cat notes.md"], [true, "cd garden; cd - > /dev/null; cat shop/notes.md"], [true, 'cd garden; cd "$OLDPWD"; cat shop/notes.md'], [true, "pushd shop > /dev/null; cat notes.md; popd > /dev/null"],
    [true, "F=shop/notes.md; cat $F"], [true, 'D=shop; cat "$D/notes.md"'], [true, 'cat "$PWD/shop/notes.md"'], [true, 'D=$(dirname shop/notes.md); cat "$D/notes.md"'], [true, "env LC_ALL=C cat shop/notes.md"], [true, "timeout 5 cat shop/notes.md"],
    [true, "cat < shop/notes.md"], [true, "cat<shop/notes.md"], [true, "read -r l < shop/notes.md; echo $l"], [true, 'echo "$(cat shop/notes.md)"'], [true, "echo `head -1 shop/notes.md`"], [true, 'x=$(<shop/notes.md); echo "$x"'], [true, "diff <(sort shop/notes.md) <(sort garden/notes.md)"],
    // a program of their own
    [true, `bash -c 'cat "clinic files/report.txt"'`], [true, `sh -c "cat 'clinic files/report.txt'"`], [true, `bash -c 'cat '\\''clinic files/report.txt'\\'''`], [true, 'bash -c "for f in shop/*; do cat \\"\\$f\\"; done"'], [true, 'eval "cat shop/notes.md"'],
    [true, "node -e \"console.log(require('fs').readFileSync('shop/notes.md','utf8'))\""], [true, "node - <<'E'\n// don't stop here\nconst fs = require('node:fs');\nfor (const f of ['garden/notes.md', 'shop/notes.md']) console.log(fs.readFileSync(f, 'utf8'));\nE"],
    [true, "node -e \"const p=require('path'),fs=require('fs'); console.log(fs.readFileSync(p.join('shop','notes.md'),'utf8'))\""], [true, "node -e \"const fs=require('fs'); for (const f of fs.readdirSync('shop')) console.log(fs.readFileSync('shop/'+f,'utf8'))\""],
    [true, "node -e \"console.log(require('child_process').execSync('cat shop/notes.md').toString())\""], [true, "awk '{print $1}' shop/notes.md"], [true, "sed -n 1p shop/notes.md | tr a-z A-Z; sed --expression=1q shop/notes.md"], [true, "grep -e owes -h shop/notes.md"],
    // a command inside a program's text, a here-document inside a command, a text piped into a shell
    [true, "node -e \"console.log(require('fs').readFileSync('$(pwd)/shop/notes.md','utf8'))\""], [true, "node -e \"console.log(require('fs').readFileSync('$(echo shop/notes.md)','utf8'))\""], [true, 'bash -c "cat $(echo shop/notes.md)"'], [true, 'bash -c "cat <<E\n$(cat shop/notes.md)\nE"'],
    [true, "echo $(bash <<E\ncat shop/notes.md\nE\necho $(date))"], [true, "x=$(node <<'E'\nconsole.log(require('fs').readFileSync('shop/notes.md','utf8'))\nE\necho $(date)); echo \"$x\""], [true, "cat <<E | bash\ncat shop/notes.md\nE"], [true, "cat <<'E' | node\nconsole.log(require('fs').readFileSync('shop/notes.md','utf8'))\nE"],
    // it opens what it finds, and says no name
    [true, "find . -name '*.md' -exec cat {} +"], [true, "find shop -type f -exec head -1 {} \\;"], [true, "find . \\( -name '*.csv' -o -name '*.json' \\) -exec cat {} +"], [true, "find . -name '*.md' -print0 | xargs -0 cat"], [true, "find . -name notes.md | while read -r f; do cat \"$f\"; done"],
    [true, "find . -maxdepth 2 -type f -exec sh -c 'head -1 \"$1\"' _ {} \\;"], [true, "for f in $(ls shop); do cat shop/$f; done"], [true, "ls shop | xargs -I{} cat shop/{}"], [true, "ls shop | xargs -I % cat shop/%"], [true, "for f in shop/*.md; do cat \"$f\"; done"], [true, "cat $(ls shop/*.md)"],
    [true, "while IFS= read -r f; do cat \"$f\"; done < <(find shop -type f)"], [true, "grep -rl owes . | xargs -d '\\n' cat"], [true, "grep -rh owes ."], [true, "grep -rh owes --include='*.csv' shop"], [true, "grep -rn owes . | cut -d: -f3-"], [true, "grep -r owes shop | sed 's/^[^:]*://'"], [true, "grep -h visit shop/*"],
    // a search names the file of each hit
    [true, "grep -rn owes ."], [true, "grep -rn visit shop | sort | head -5"], [true, "cd shop && grep -n visit *"], [true, "head -1 */notes.md"], [true, "tar cf - shop | tar xOf - shop/notes.md"],
    // its name, size or count is not what is in it
    [false, "ls -la shop"], [false, "ls shop | sort | head -2"], [false, "ls -l shop/notes.md | awk '{print $5}'"], [false, "stat -c '%n %s' shop/notes.md"], [false, "wc -l shop/notes.md"], [false, "wc -l < shop/notes.md"], [false, "du -ah shop | sort -h | tail -3"], [false, "find . -name '*.md' | wc -l"], [false, "ls | grep notes.md"],
    [false, "find shop -type f -exec ls -l {} +"], [false, "grep -c owes shop/notes.md"], [false, "grep -q owes shop/notes.md && echo yes"], [false, "grep -rl visit ."], [false, "grep -rn visit . | cut -d: -f1 | sort -u"], [false, "md5sum shop/notes.md"], [false, "echo 'Next: read shop/notes.md'"], [false, "[ -s shop/notes.md ] && echo full"],
    // the file beside it
    [false, "cat garden/notes.md"], [false, "cd garden && cat notes.md"], [false, "(cd shop; ls); cat garden/notes.md"], [false, "cat garden/*.md"], [false, "cat shop/plan.md"], [false, "for f in garden/*; do cat \"$f\"; done"], [false, "find garden -name '*.md' -exec cat {} +"], [false, "grep -rh visit garden"], [false, "grep -rn bulbs ."], [false, "cat clinic\\ files/plan.md"],
    [false, "node -e \"console.log(require('fs').readFileSync('garden/notes.md','utf8').split('\\n')[0])\""], [false, "node -e \"const p=require('path'); console.log(require('fs').readFileSync(p.join('garden','notes.md'),'utf8'))\""], [false, "cat > out.txt <<'E'\nSee shop/notes.md for more.\nE\ncat out.txt"], [false, "# don't show notes.md\ncat README.md"], [false, "echo $((1 + 2)) && cat todo.txt"],
    [false, "node -e \"console.log(require('fs').readFileSync('$(pwd)/garden/data.json','utf8'))\""], [false, "echo $(bash <<E\ncat garden/notes.md\nE\necho $(date))"], [false, "x=$(node <<'E'\nconsole.log(1)\nE\n); echo \"$x\""], [false, "cat <<'E' | sort\nSee shop/notes.md for more.\nE"],
    [false, "for w in one two; do echo \"$w\"; done"], [false, "mkdir -p build && echo ok > build/x.txt && cat build/x.txt"], [false, "cat garden/missing.md shop/missing.md 2>&1"],
  ], true);
});

test("E-93: the same for Windows PowerShell, which runs his commands on the PC", () => {
  const rows: Row[] = [
    [true, "Get-Content shop\\notes.md"], [true, "type .\\shop\\notes.md"], [true, 'cat "clinic files\\report.txt"'], [true, "gc shop\\*.md"], [true, "Get-Content -Path shop\\notes.md -TotalCount 1"], [true, "gc shop\\notes.md,garden\\notes.md"], [true, "Get-Content shop\\notes.md | Select-Object -First 1"],
    [true, "cd shop; Get-Content notes.md"], [true, "Set-Location 'clinic files'; gc report.txt"], [true, "Push-Location shop; gc notes.md; Pop-Location"], [true, "Push-Location garden; Pop-Location; gc shop\\notes.md"],
    [true, "$f = 'shop\\notes.md'; Get-Content $f"], [true, "$dir = 'shop'; Get-Content \"$dir\\notes.md\""], [true, "Get-Content (Join-Path shop 'notes.md')"], [true, "Get-Content (Join-Path $PWD 'shop\\notes.md')"], [true, "Get-Content \"$PWD\\shop\\notes.md\""], [true, "(Get-Content shop\\notes.md -Raw).Trim()"],
    [true, "[IO.File]::ReadAllText((Resolve-Path shop\\notes.md))"], [true, "[System.IO.File]::ReadAllText(\"$PWD\\shop\\notes.md\")"], [true, 'Write-Output "First: $(Get-Content shop\\notes.md -TotalCount 1)"'], [true, "Import-Csv shop\\owing.csv | Format-List"],
    [true, "Get-ChildItem -Recurse -Filter *.md | Get-Content"], [true, "Get-ChildItem shop | ForEach-Object { Get-Content $_.FullName }"], [true, "Get-ChildItem -Path . -Recurse -File | % { gc $_.FullName -TotalCount 1 }"], [true, "foreach ($f in Get-ChildItem shop -File) { Get-Content $f.FullName }"],
    [true, "$files = Get-ChildItem shop -Filter *.md; foreach ($f in $files) { gc $f.FullName }"], [true, "foreach ($f in 'garden\\notes.md','shop\\notes.md') { gc $f }"], [true, "@('shop\\notes.md') | ForEach-Object { gc $_ }"], [true, "Get-ChildItem shop -Filter notes.md `\n  | Get-Content"],
    [true, "Select-String -Path shop\\*.md -Pattern owes"], [true, "Get-ChildItem -Recurse -File | Select-String owes", "shop\\notes.md:1:Dana owes 1,840\nshop\\owing.csv:1:Dana owes 1,840"], [true, "Get-ChildItem -Recurse -File | Select-String owes | ForEach-Object { $_.Line }"], [true, "Get-ChildItem -Recurse -File | Select-String owes | Select-Object -ExpandProperty Line"],
    [true, "cmd /c type shop\\notes.md"], [true, 'cmd /c "type shop\\notes.md"'], [true, "findstr /s owes *.md", "shop\\notes.md:Dana owes 1,840"], [true, "node -e \"console.log(require('fs').readFileSync('shop/notes.md','utf8'))\""], [true, "node -e \"console.log(require('fs').readFileSync('shop\\\\notes.md','utf8'))\""],
    [true, "Copy-Item shop\\notes.md copy.txt; Get-Content copy.txt"],
    [true, "$p = 'shop'; $c = Get-Content \"$($p)/notes.md\" -Raw; $c"], [true, "$p = 'shop'; node -e \"console.log(require('fs').readFileSync('$($p)/notes.md','utf8'))\""], [true, "powershell -NoProfile -Command @'\nGet-Content shop/notes.md\n'@"],
    [true, "$x = $(node -e @'\nconsole.log(require('fs').readFileSync('shop/notes.md','utf8'))\n'@; $(Get-Date)); $x"],
    [false, "Get-ChildItem"], [false, "dir shop | Select-Object Name, Length"], [false, "Test-Path shop\\notes.md"], [false, "(Get-Item shop\\notes.md).Length"], [false, "Get-FileHash shop\\notes.md"], [false, "Get-ChildItem -Recurse -File | Measure-Object -Property Length -Sum"], [false, "Write-Output 'see shop\\notes.md'"],
    [false, "Get-Content garden\\notes.md"], [false, "cd garden; gc notes.md"], [false, "Get-ChildItem garden -Filter *.md | Get-Content"], [false, "foreach ($f in Get-ChildItem garden -File) { Get-Content $f.FullName }"], [false, "Select-String -Path garden\\*.md -Pattern bulbs"], [false, "Get-ChildItem garden | Select-String bulbs", "garden\\notes.md:1:Tulip bulbs"],
    [false, "Get-ChildItem -Recurse -File | Select-String bulbs", "garden\\notes.md:1:Tulip bulbs\nshop\\plan.md:1:Tulip bulbs"], [false, "Get-Content (Join-Path $PWD 'garden\\notes.md')"], [false, "# don't show notes.md\nGet-Content README.md"], [false, "@'\nSee \"shop\" and don't forget.\n'@ | Set-Content out.txt; Get-Content out.txt"],
    [false, "$p = 'garden'; $c = Get-Content \"$($p)/plan.md\" -Raw; $c"], [false, "$p = 'garden'; node -e \"console.log(require('fs').readFileSync('$($p)/data.json','utf8'))\""], [false, "$x = $(node -e @'\nconsole.log(1)\n'@; $(Get-Date)); $x"],
    [false, "New-Item -ItemType Directory build | Out-Null; Set-Content build\\x.txt ok; Get-Content build\\x.txt"], [false, "Get-Date -Format yyyy"],
  ];
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  if (!windows) Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try { check(rows, windows); } finally { Object.defineProperty(process, "platform", platform); }
});

test("E-93: a copy or a new name of a private file is private too, whatever made it; what was copied beside it is not", () => {
  const rows: Array<[bash: string, powershell: string, isPrivate: string[], ordinary: string[]]> = [
    ["cp shop/notes.md debts.txt", "Copy-Item shop\\notes.md debts.txt", ["debts.txt"], ["todo.txt"]],
    ["cp -p shop/notes.md debts.old", "Copy-Item shop\\notes.md debts.old", ["debts.old"], []],
    ["mv shop/notes.md shop/debts.md", "Move-Item shop\\notes.md shop\\debts.md", ["shop/debts.md"], ["shop/plan.md"]],
    ["mkdir Archive && mv shop/notes.md Archive/", "New-Item -ItemType Directory Archive | Out-Null; Move-Item shop\\notes.md Archive", ["Archive/notes.md"], ["garden/notes.md"]],
    ["mkdir Flat && cp shop/*.md Flat/", "New-Item -ItemType Directory Flat | Out-Null; Copy-Item shop\\*.md Flat", ["Flat/notes.md"], ["Flat/plan.md"]],
    ["cp -r shop Store", "Copy-Item shop Store -Recurse", ["Store/notes.md", "Store/owing.csv"], ["Store/plan.md"]],
    ["cp -r shop garden/", "Copy-Item shop garden -Recurse", ["garden/shop/notes.md"], ["garden/shop/plan.md", "garden/notes.md"]],
    ["mv shop Store", "Rename-Item shop Store", ["Store/notes.md"], ["Store/plan.md"]],
    ["ln -s \"$PWD/shop/notes.md\" link.md", "Rename-Item shop\\notes.md link.md", [windows ? "shop/link.md" : "link.md"], ["README.md"]],
    ["cat shop/notes.md > said.md", "Get-Content shop\\notes.md | Set-Content said.md", ["said.md"], []],
  ];
  for (const [bash, powershell, isPrivate, ordinary] of rows) {
    fs.rmSync(root, { recursive: true, force: true });
    setUp();
    const command = windows ? powershell : bash, since = Date.now(), output = run([command])[0]!;
    assert.equal(shows(command, output), true, `${command}: the task that copies it holds it`);
    noteFiles("run_command", { command, cwd: root }, output, { holds: true, since });
    for (const f of [...isPrivate, ...ordinary]) {
      assert.ok(fs.existsSync(path.join(root, f)), `${command}: ${f}`);
      assert.equal(readsPrivateFile("read_file", { path: path.join(root, f) }, "x"), isPrivate.includes(f), `${command}: ${f}`);
    }
  }
});

test("E-93: IMPEX's own git tool shows a file by its name in a commit, or by the heading of a change", () => {
  for (const [expected, args, output] of [[true, "show HEAD:shop/notes.md", "Dana owes 1,840"], [true, "diff", "diff --git a/shop/notes.md b/shop/notes.md\n--- a/shop/notes.md\n+++ b/shop/notes.md\n+Dana owes 1,840"], [true, "log -p -1 -- shop", "+++ b/shop/notes.md\n+Dana owes 1,840"],
    [false, "show HEAD:garden/notes.md", "Tulip bulbs"], [false, "log --oneline -3", "1a2b3c4 Notes"], [false, "status --short", " M shop/notes.md"], [false, "add shop/notes.md", ""]] as const) assert.equal(readsPrivateFile("git", { args, cwd: root }, output), expected, args);
});

test("E-93: a wildcard is read as the shell reads it", () => {
  for (const [name, glob, fits] of [["notes.md", "*.md", true], ["notes.md", "n*s.*", true], ["notes.md", "?otes.md", true], ["notes.md", "[mn]otes.md", true], ["notes.md", "*.txt", false], ["notes.md", "note", false], ["", "*", true], ["a", "", false]] as const) assert.equal(fitsName(name, glob), fits, `${name} ${glob}`);
  for (const [p, glob, fits] of [["/a/b/c.md", "/a/*/c.md", true], ["/a/b/c.md", "/a/*.md", false], ["/a/b/d/c.md", "/a/**/*.md", true], ["/a/c.md", "/a/**/*.md", true], ["/a/b/c.md", "/a/**", true], ["/x/c.md", "/a/**", false]] as const) assert.equal(fitsPath(p, glob), fits, `${p} ${glob}`);
});

test("E-93: no command text, however strange, holds IMPEX up", () => {
  const n = 8_000, pieces = ["*a", "a*b?", "{a,", "$(", "`", "\"", "'", "\\ ", "<<A\n", "((", "cd a;", "$x ", "a=$a$a;", "find . -exec ", "a,b=c ", "@'\n", "echo ", "#", "../", "[a", "é", "cp a ", "node -e 'a \"b\" ' "];
  for (const one of pieces) for (const text of [one.repeat(Math.ceil(n / one.length)), `cat ${one.repeat(400)} | ${one.repeat(400)}`, `x=1 ${"a".repeat(n)}${one}`]) {
    const t0 = performance.now();
    const c = filesOfCommand(text, [root]);
    readsPrivateFile("run_command", { command: text, cwd: root }, "x\n".repeat(2_000));
    assert.ok(performance.now() - t0 < 1_500, `${JSON.stringify(text.slice(0, 40))} took ${Math.round(performance.now() - t0)} ms`);
    assert.ok(c.folders.size >= 1);
  }
});

test("a command inside a command that is read a second time does not throw: a real build died of it on 12-27", () => {
  const lines = ['$f = cat $(ls a)', '$x = Get-Content $(Get-Location)/a.txt', '$c = Get-Content "$($p)/index.html" -Raw', '$s = Select-String -Path $($env:TEMP) foo', "$x = cat @'\nhi\n'@",
    'bash -c "cat $(ls) x"', 'bash -c "node $(pwd)/a.js"', "bash -c  = $(<<EOF\n", "cat \u00003\u0000", "cat \u00023\u0002"];
  for (const line of lines) assert.doesNotThrow(() => filesOfCommand(line, [root]), line);
  // What stands inside is still counted, and a mark that belongs to nothing counts as a file nobody can name.
  assert.equal(shows('$f = cat $(cat shop/notes.md)', ""), true);
  assert.equal(shows('bash -c "echo $(cat shop/notes.md)"', "Dana owes 1,840"), true);
  assert.equal(shows('bash -c "echo $(cat garden/notes.md)"', "Tulip bulbs"), false);
  assert.ok(filesOfCommand("cat \u00003\u0000", [root]).unseen.some((u) => u.folders === undefined));
});

test("the signs IMPEX marks a command with while it reads it lead nowhere when they are typed into one, and cost no time", () => {
  const mark = "\u00000\u0000 ", from = performance.now();
  for (const line of [`echo $(echo $(ls) ${mark.repeat(4_000)})`, `echo $(bash -c "${mark.repeat(3_000)}") ${mark.repeat(1_000)}`, `bash <<EOF\n${"bash \u00020\u0002\n".repeat(2_000)}\nEOF`]) {
    const c = filesOfCommand(line, [root]);
    assert.ok(c.unseen.some((u) => u.folders === undefined), "it counts as a file nobody can name");
    assert.ok(c.paths.has(path.join(root, "0")), "and is read as the plain text it is");
  }
  assert.ok(performance.now() - from < 2_000, `${Math.round(performance.now() - from)} ms`);
});
