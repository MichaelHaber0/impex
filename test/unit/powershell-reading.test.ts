// E-1645: IMPEX reads a PowerShell line without running it, to say whether its output may be someone else's text. It read such
// lines by the rules of bash with a few exceptions, and an independent review showed programs that it did not see: a quote
// behind a comment sign, `--%`, `"a"#'` and `@{ a = 1 }# it's` hid what came after them. PowerShell's own parser says what a
// line really starts, so where PowerShell is installed (GitHub's machines have it) both are compared on made-up lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { commandParts } from "../../src/shared/command-parts.ts";
import { splitCommand } from "../../src/shared/command-text.ts";
import { commandIsThirdParty } from "../../src/tools/builtin/trust.ts";

const outside = (command: string): boolean => commandIsThirdParty(command, "/home/x/project", { platform: "win32", read: () => "" });

/** Lines that start docker, which stands for a program nobody knows, each with something before it that could hide it. */
const STARTS = [
  "Write-Output --% '\ndocker run x", "git --% a,\ndocker ps", 'git --% "a | b" | docker ps', "Write-Output `--% '\ndocker ps", "echo -p:'x'# it's\ndocker ps", "echo -p:$x.y# it's\ndocker ps", "Get-Content f |#'\ndocker ps",
  "echo \"a\"#'\ndocker ps", "echo 'a'.b# it's\ndocker ps", "echo (1)# it's\ndocker ps", "echo $x.y# it's\ndocker ps", "echo $x[0]# it's\ndocker ps", "$x = 5# it's\ndocker ps", "switch (1) { 1 { echo a } }# it's\ndocker ps", "$h = @{ a = ''; b = 1 }# it's\ndocker ps",
  "<# it's #>docker ps", "echo a <# ' #> b\ndocker ps", "echo ${it's}\ndocker ps", 'echo "${a"b}"\ndocker ps', "echo `'\ndocker ps", 'echo `"; docker ps', "echo \u2018a\u2019; docker ps", "echo 'a\u2019; docker ps", "echo \u201cit's\u201d; docker ps",
  "Set-Content f @'\nit's\n'@; docker ps", "echo a@'\n'\ndocker ps", "echo \"$(docker ps)\"", "echo \"a $(echo (docker ps)) b\"", "echo a`,\ndocker ps", "echo a<#b; docker ps; #>", "echo a>&docker ps", "echo a 2>&1# it's\ndocker ps", "echo (a)*>&1# it's\ndocker ps", "echo a > f#b; docker ps", "echo a>#b; docker ps", "echo a`;b;docker ps", "d`ocker ps", "& 'docker' ps", '& "docker" ps', "$x = & 'docker' ps", "throw & 'docker' ps", "Get-Content f & docker ps",
  "return docker ps", "exit docker ps", "throw (docker ps)", "$x = docker", "$x += docker ps", "$x[0] = docker ps", "$x.a = docker", "[int]$y = docker ps", "echo @{a=docker}", "echo @{ a = 1; b = docker ps } c", "echo (docker ps).a b", "echo { docker ps } b", "1 | ForEach-Object { 1 } { docker ps }",
  "if ($x) { 1 } docker ps", "if ($x) { 1 } else { 2 } docker ps", "function f { 1 } docker ps", "function f($a) { 1 } docker ps", "filter f { 1 } docker ps", "class X { [int]$a } docker ps", "class X : Y { [int]$a } docker ps", "enum E { a } docker ps", ":a foreach ($i in 1) { 1 } docker ps",
  "try { 1 } catch { 2 } docker ps", "switch (1) { default { 1 } } docker ps", "foreach ($i in docker ps) { 1 }", "while (docker ps) { 1 }", "$y = if ($x) { docker ps }", "!(docker ps)", "param($a) docker ps", "$x.Add((docker ps))", "trap { 1 } docker ps", "do { 1 } while ($x); docker ps",
  "echo a(1)# it's\ndocker ps", "echo $x.Add(1)# it's\ndocker ps", "echo @(1)# it's\ndocker ps", "echo @{ a = 1 }# it's\ndocker ps", "echo @{ a = 1 } --% '\ndocker ps", "$x = @\"\n$(echo @'\n\"@\n'@; docker ps)\n\"@; echo \"it's\"", "$x = @\"\n`$($(echo a))\n\"@; docker ps; echo \"it's\"",
  "echo a # it's\rdocker ps", "echo a\u0085# it's\ndocker ps", "echo ` # it's\ndocker ps", "echo 'a'$x.y# it's\ndocker ps",
  "echo a | % { $c = 'docker' }; & $c ps", ". { $c = 'docker' }; & $c ps", "echo a &&\ndocker ps", "Get-Content f |\n  docker load", "$x = @(docker ps)", "echo a,\nb; docker ps", "[void](docker ps)", "echo `\ndocker; docker ps",
];
/** Lines that start none, though docker stands in them. */
const STARTS_NONE = [
  "echo a # docker ps", "echo a #'\necho b", "$x = 1# docker ps", "echo a#b; echo 'docker ps'", "echo (1)# docker ps", "<# docker ps\n #> echo a", "Set-Content f @'\ndocker ps\n'@", "Set-Content f @\"\nit's\ndocker ps\n\"@; echo a", "echo 'a; docker ps'", 'echo "a; docker ps"',
  "echo a`; docker ps", "echo a,\ndocker, ps", "echo --% ; docker ps", "echo ${docker ps}", "echo @{ docker = 1 }", "@{ docker = 1; ps = 2 }", "echo a { 1 } docker ps", "echo (1) docker ps", "echo @{ a = 1 } docker", "1 | ForEach-Object { 1 } { 2 } docker", "echo -a:docker ps", "$docker", "echo a.docker", "echo a > docker", "echo a>docker ps", "echo a<docker ps", "echo a 2>&1 docker",
];

test("E-1645: a comment sign, a quote, `--%` or a bracket in a PowerShell line hides no program that it starts", () => {
  for (const line of STARTS) assert.equal(outside(line), true, JSON.stringify(line));
  for (const line of STARTS_NONE) assert.equal(outside(line), false, JSON.stringify(line));
});

test("E-1645: what follows a bracket belongs to its command, so that everyday PowerShell raises no question", () => {
  const parts = (line: string) => commandParts(splitCommand(line, true).line, true).map((s) => (typeof s === "string" ? s : s.words.map((w) => w.replace(/[\u0002\u0003]\d*/g, "")).join(" ")));
  assert.deepEqual(parts("gci | sort { $_.Length } -Descending | select Name, @{ n = 'KB'; e = { $_.Length } }, Mode"), ["gci", "sort {} -Descending", "select Name, @{}, Mode"]);
  assert.deepEqual(parts("if ($a) { ls } else { dir } Get-Content (Join-Path a b).x -Raw"), ["if", "(", "$a", ")", "ls", "else", "dir", "Get-Content ().x -Raw"]);
  for (const line of [
    "Get-ChildItem | Sort-Object { $_.Length } -Descending | Select-Object -First 3 Name, Length", "Get-ChildItem | Select-Object Name, @{Name='KB';Expression={$_.Length/1KB}}, LastWriteTime", "Get-ChildItem | Group-Object { $_.Extension } -NoElement", "Write-Host (Get-Date) -ForegroundColor Green",
    "New-Object PSObject -Property @{a=1} -Verbose", "$path.Split('\\')[-1]", "(Get-Content a.txt)[0]", "(Get-Content a.txt) -replace '\\\\ ', '/' | Set-Content b.txt", "[pscustomobject]@{a=1;b=2} | Format-List", "throw 'no such file'", "Get-ChildItem -Recurse -Include *.ts,\n  *.js | Measure-Object",
    "try { Get-Content a.txt } catch { Write-Host 'failed' } finally { 'done' }", "switch ($x) { 'a' { 1 } 'b' { 2 } default { 3 } }", "$s = @\"\nhello $x\n\"@\n$s | Set-Content s.txt", "Get-Content a.json | ConvertFrom-Json | Where-Object { $_.n -gt 1 } | Measure-Object -Property n -Sum",
  ]) assert.equal(outside(line), false, line);
  // Its own shell runs what a bracket gives back, and a block may change the folder of all that follows.
  for (const line of ["& (Get-Command x) y", "Get-Item a | % { Set-Location C:\\Windows\\Temp }; ./x.ps1", "Start-Job { docker ps } -Name x", "Invoke-Command -ScriptBlock ([scriptblock]::Create('docker ps')) -Verbose"]) assert.equal(outside(line), true, line);
});

test("E-1645: a long text is read quickly", () => {
  for (const piece of ["#", "$x.y#", "echo a#b ", "`(", "(", "{", "@{", "$(", '"$(', "@'\n", "-p:a#", "<#", "a:", "${", '"', "'", "--% ", "(a) ", "echo { a } b\n", ","]) {
    const text = piece.repeat(Math.floor(60_000 / piece.length)), from = performance.now();
    splitCommand(text, true);
    assert.ok(performance.now() - from < 2_000, `${JSON.stringify(piece)}: ${Math.round(performance.now() - from)} ms`);
  }
});

const chance = (seed: number) => {
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
const UNKNOWN = "docker run x";

/** Random PowerShell made of the parts that make a line hard to read. */
function writer(seed: number): () => string {
  const rnd = chance(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const some = (max: number, f: () => string, join = " ") => Array.from({ length: Math.floor(rnd() * max) }, f).join(join);
  let depth = 0;
  const inner = (f: () => string, flat: string): string => { depth++; const r = depth > 3 ? flat : f(); depth--; return r; };
  const unknown = () => pick([UNKNOWN, UNKNOWN, "docker", "& 'docker' ps", "& { docker ps }"]);

  const scrap = () => pick(["a", "it's", 'say "hi"', "# no", "@'", "'@", '@"', UNKNOWN, ";", "`", "$(", ")", "(", "{", "}", "<#", "#>", "| cat", "\u2019", "\u201d", "\u2018", "\u201c", "--%", ",", "${x}", '`"', "`'", "$", "\\", "''", '""', "\r", "\u0085"]);
  const single = () => `'${some(5, scrap).replaceAll("'", "''").replace(/[\u2018\u2019]/g, "$&$&")}${rnd() < 0.3 ? `\n${pick(["''@", UNKNOWN, "# x"])}\n` : ""}'`;
  const typographic = () => pick([`\u2018${pick(["a b", `a ${UNKNOWN}`, '"', "#"])}\u2019`, `\u201c${pick(["a b", `a ${UNKNOWN}`, "'", "#", "`\u201d"])}\u201d`, "'a\u2019", '\u201da"']);
  const substituted = () => pick([() => `$(${line()})`, () => `(${line()})`, () => `@(${line()})`, () => `{ ${line()} }`, () => `{${line()}}`])();
  const double = () => `"${some(5, () => pick([() => "a", () => "it's", () => '`"', () => '""', () => "#", () => "<#", () => UNKNOWN, () => ";", () => "``", () => "`$(", () => "\n'@\n", () => "$x", () => "${a b}", () => "$x.y", substituted])())}"`;
  const word = (): string => pick([() => "a", () => inner(() => word() + word(), "a"), () => inner(() => word() + word(), "a"), () => "a#b", () => "`'", () => '`"', () => "`#", () => "`;", () => "`(", single, double, double, substituted, substituted, () => "`\n", typographic, () => `\${${pick(["a", "a b", "a'", "a#", '"', "a;b", "("])}}`, () => "1.5", () => "@{a='b'}", () => "a,b", () => "[int]", () => "$x",
    () => "a'b'c", () => 'a"b"c', () => "<# ' #>", () => "-p:'x'", () => "$x[0]", () => "$x.y#'", () => pick(["a>b", "a>", "> f", "2>&1", "2>&1#'", ">f#'", "a>#'", "a>&", "*>$x", "&>f", "(1)>f"]), () => ",#'\n b", () => '--% "', () => "--% '", () => "\"a\"#'", () => "a,\nb", () => "(1).a", () => `@{ a = ${unknown()} }`])();
  const simple = (): string => (rnd() < 0.14 ? unknown() : pick([() => `echo ${some(4, word)}`, () => `echo ${some(4, word)}`, () => `Get-Content f ${some(3, word)}`, () => `Write-Output ${word()}`, () => `${pick(["$x", "$null", "$x.a", "$x[0]", "[int]$x"])} ${pick(["=", "="])} ${rnd() < 0.3 ? unknown() : word()}`, () => `echo a > f`, word,
    () => `Get-Content f | ForEach-Object { ${line()} } ${some(2, word)}`, () => `git --% ${some(3, scrap)}`, () => `${pick(["return", "throw", "exit"])} ${simple()}`, () => `!(${line()})`, () => `$x.Add((${line()}))`, () => `$h = @{ a = ${word()}; b = 1 }`, () => `& { ${line()} } ${word()}`, () => `Get-Content f & ${simple()}`,
    // Behind the block of these a statement may start.
    () => `${pick([() => `if (${line()}) { ${line()} }`, () => `if ($x) { ${line()} } else { ${line()} }`, () => `foreach ($i in ${pick([word, unknown])()}) { ${line()} }`, () => `:a while ($x) { ${line()} }`, () => `try { ${line()} } catch { ${line()} }`, () => `switch (1) { 1 { ${line()} } default { ${line()} } }`,
      () => `function ${pick(["f", "Get-It($a)", "script:f ($a, $b)"])}{ ${line()} }`, () => `filter f { ${line()} }`, () => `class ${pick(["X", "X : Y"])} { [int]$a }`, () => `trap { ${line()} }`, () => `param($a)`])()}${pick(["", " ", "\n", "; ", "# it's\n"])}${simple()}`])());
  const line = (): string => inner(() => { const one = simple(), r = rnd(); return r < 0.5 ? one : r < 0.65 ? `${one}; ${simple()}` : r < 0.75 ? `${one} | ${simple()}` : r < 0.85 ? `(${one})` : r < 0.95 ? `${one}\n${simple()}` : `${one} && ${simple()}`; }, pick(["echo a", UNKNOWN]));
  const text = () => some(5, () => pick([() => some(4, scrap), () => UNKNOWN, () => " '@", () => ' "@', () => "# x", () => '"', () => "'"])().replaceAll("\n", " ").replace(/^['"\u2018-\u201f]@/, "x@") + "\n", "");
  /** The text of `@" ... "@`: PowerShell runs each `$(...)` in it, and a quote or a bracket beside one is only a letter. */
  const filled = () => some(4, () => some(4, () => pick([() => scrap().replace(/[`$]/g, ""), () => "`$(", () => "``", () => "$x", () => "${a b}", () => ")", substituted, () => `$(${line()})`, () => `$(${line()})`, () => `$(echo ")"; ${simple()})`, () => `$(echo ')' # )\n${simple()})`, () => `$(${inner(file, "echo a")}\n${simple()})`])(), pick(["", " "])) + "\n", "");
  const file = (): string => { const q = pick(["'", '"']), body = q === "'" ? text() : filled(); return pick([`@${q}\n${body}${q}@ | Set-Content f`, `Set-Content f @${q}\n${body}${q}@${pick(["", `; ${simple()}`, " # it's"])}`, `$t = @${q}${pick(["", " "])}\n${body}${q}@`]); };
  return () => Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => { const r = rnd(); return r < 0.25 ? file() : r < 0.35 ? `# ${some(4, scrap)}` : r < 0.4 ? `<# ${some(4, scrap).replaceAll("#>", "")} #>` : line() + (rnd() < 0.2 ? `${pick([" ", ""])}# ${some(4, scrap)}` : ""); }).join("\n");
}

/** What PowerShell's own parser says of each line: "x" for no valid one, "1" when it starts docker, else "0". Nothing is run. */
function asked(shell: string, lines: string[]): string | undefined {
  const script = `$r = foreach ($t in ([Console]::In.ReadToEnd() | ConvertFrom-Json)) {
    $e = $null; $k = $null
    $a = [System.Management.Automation.Language.Parser]::ParseInput([string]$t, [ref]$k, [ref]$e)
    if (@($e).Count) { 'x' } else { [string][int][bool]@($a.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'docker' }, $true)).Count }
  }
  -join $r`;
  const input = JSON.stringify(lines).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const r = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { input, encoding: "utf8", timeout: 60_000, windowsHide: true, env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off" } });
  return r.error ? undefined : r.stdout.trim();
}

test("E-1645: random PowerShell: whenever its own parser finds a program nobody knows, the reading saw it", (t) => {
  const seeds = (process.env.IMPEX_TEST_SEEDS ?? "1,2,3").split(",").map(Number), count = 500;
  const lines = [...STARTS, ...STARTS_NONE, ...seeds.flatMap((seed) => { const next = writer(seed); return Array.from({ length: count }, next); })];
  let shells = 0;
  for (const shell of ["pwsh", ...(process.platform === "win32" ? ["powershell"] : [])]) {
    const says = asked(shell, lines);
    if (says === undefined) continue; // not installed
    shells++;
    assert.equal(says.length, lines.length, `${shell} must answer for each line: ${says.slice(0, 300)}`);
    let ran = 0, quiet = 0, valid = 0;
    lines.forEach((line, i) => {
      if (i < STARTS.length + STARTS_NONE.length) return says[i] === "x" || /\$c\b/.test(line) || assert.equal(says[i], i < STARTS.length ? "1" : "0", `the examples above must be right: ${JSON.stringify(line)}`);
      if (says[i] === "x") return;
      valid++;
      const seen = outside(line);
      if (says[i] === "1") { ran++; assert.equal(seen, true, `${shell} starts docker here and it was not seen: ${JSON.stringify(line)}`); } else if (!seen) quiet++;
    });
    assert.ok(ran > lines.length / 10 && quiet > lines.length / 10, `the lines must really test both answers: of ${valid} valid ones ${ran} start it, ${quiet} do not and were read as harmless`);
  }
  if (!shells) t.skip("needs PowerShell");
});
