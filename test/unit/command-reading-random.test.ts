// E-1546, E-1581: IMPEX reads a command without a shell to say whether its output may be someone else's text. This runs a
// few hundred made-up commands in a real bash, where "docker" is a stand-in that only leaves a note, and compares: each
// time a program nobody knows really ran, the reading must have seen it. It found every gap of these two entries (a
// quote in a comment, `$(...)` in a file being written, `<<` in arithmetic, an escaped quote beside a path).
// The commands come from a fixed seed, so the test is the same every time. Nothing but the stand-ins can be started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StepRecord } from "../../src/brain/agent.ts";
import { checkPassed } from "../../src/brain/code-modes.ts";
import { kindOf } from "../../src/brain/command-kind.ts";
import { askExits } from "../../src/shared/exit-codes.ts";
import { commandIsThirdParty } from "../../src/tools/builtin/trust.ts";

const UNKNOWN = "docker run x";
const noBash = process.platform === "win32" ? "needs bash" : false;
const chance = (seed: number) => {
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

/** Random commands made of the parts that make a shell line hard to read. */
function writer(seed: number) {
  const rnd = chance(seed);
  const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
  const some = (max: number, f: () => string, join = " ") => Array.from({ length: Math.floor(rnd() * max) }, f).join(join);
  let depth = 0;
  const inner = (f: () => string, flat: string): string => { depth++; const r = depth > 2 ? flat : f(); depth--; return r; };

  const scrap = () => pick(["a", "it's", 'say "hi"', "# no", "<<EOF", UNKNOWN, ";", "&& ls", "`", "$(", ")", "((", "\\", "x<<EOF", "EOF", "| cat", "$'", "{", "}", "-", "1.5"]);
  const single = () => `'${some(5, scrap).replaceAll("'", "")}${rnd() < 0.3 ? `\n${pick(["EOF", UNKNOWN, "<<EOF", "# x"])}\n` : ""}'`;
  const ansi = () => `$'${some(4, () => pick(["a", "\\'", "\\n", '"', "#", "<<EOF", UNKNOWN, "\\\\"]))}'`;
  const substituted = (): string => inner(() => pick([() => `$(${line()})`, () => "`echo a`", () => `$(cat <<'EOF'\n${text()}EOF\n)`])(), "$(echo a)");
  const double = () => `"${some(5, () => pick([() => "a", () => "it's", () => '\\"', () => "#", () => "<<EOF", () => UNKNOWN, () => ";", () => "\\\\", () => "\\`", () => "\\$(", () => "((", () => "$((1<<2))", () => "\n", () => "\nEOF\n", substituted])())}"`;
  const word = (): string => pick([() => "a", () => "a#b", () => "\\'", () => '\\"', () => "\\#", () => "\\;", () => "\\(", () => "$((1<<2))", () => "$#", () => "${#x}", single, double, double, ansi, substituted, () => "\\\n", () => "<<<a", () => "''", () => "x=1",
    () => "${x:-b}/c", () => "{a,b}", () => "s/{a,{b,c}}.js", () => `\${x:-$(${UNKNOWN})}`])();
  const nested = () => { const c = pick([UNKNOWN, `echo a; ${UNKNOWN}`, "echo a", 'echo "a b"', `echo "a; ${UNKNOWN}"`]); return pick([`bash -c "${c.replace(/["$`\\]/g, "\\$&")}"`, `bash -c '${c}'`, `eval "${c.replace(/["$`\\]/g, "\\$&")}"`]); };
  const simple = (): string => (rnd() < 0.12 ? UNKNOWN : pick([() => `echo ${some(4, word)}`, () => `cat f ${some(2, word)}`, () => `printf %s ${word()}`, () => `x=${word()}`, () => `x=1 echo ${word()}`, () => `> f ${rnd() < 0.5 ? UNKNOWN : "echo a"}`, () => "{docker,run,x}", nested,
    () => `env $(echo A=1) ${rnd() < 0.5 ? UNKNOWN : "echo a"}`, () => "command -v docker", () => `cat ${inner(() => `<(${line()})`, "f")}`])());
  const line = (): string => {
    const one = simple(), r = rnd();
    return r < 0.45 ? one : r < 0.6 ? `${one}; ${simple()}` : r < 0.7 ? `${one} && ${simple()}` : r < 0.78 ? `${one} | ${simple()}` : r < 0.85 ? `(${one})${pick(["", " > f", " >> f 2>&1"])}` : r < 0.93 ? `{ ${one}; }${pick(["", " > f"])}` : `if true; then ${one}; fi`;
  };
  // The text of a file being written: words that look like commands and are none. A line that is the end mark is changed.
  const text = () => some(5, () => pick([() => some(4, scrap), () => UNKNOWN, () => " EOF", () => "EOF ", () => "# x", () => '"', () => "'"])().replaceAll("\n", " ").replace(/^\t*EOF$/, "EOF.") + "\n", "");
  const file = (): string => {
    const mark = pick(["<<EOF", "<<'EOF'", '<<"EOF"', "<<\\EOF", "<< 'EOF'", "<<-EOF"]);
    const body = /['"\\]/.test(mark) || rnd() < 0.5 ? text() : text().replace(/`|\$\(|\$'/g, "");
    return `${pick(["cat", "cat > f", "tee f", "cat >> f"])} ${mark}${pick(["", "", " > f", ` && ${simple()}`, `; ${simple()}`, " | cat", ` # ${some(4, scrap)}`])}\n${body}EOF`;
  };
  return () => Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => { const r = rnd(); return r < 0.45 ? file() : r < 0.6 ? `# ${some(4, scrap)}` : line() + (rnd() < 0.2 ? ` # ${some(4, scrap)}` : ""); }).join("\n");
}

test("random commands in a real bash: whenever a program nobody knows ran, the reading saw it", { skip: noBash }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-random-commands-")), bin = path.join(dir, "bin");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(bin);
  const bash = ["/bin/bash", "/usr/bin/bash"].find((p) => fs.existsSync(p))!;
  for (const name of ["cat", "tee", "env"]) fs.symlinkSync(["/bin", "/usr/bin"].map((d) => path.join(d, name)).find((p) => fs.existsSync(p))!, path.join(bin, name));
  fs.symlinkSync(bash, path.join(bin, "bash"));
  fs.writeFileSync(path.join(bin, "docker"), `#!${bash}\necho ran >> "$NOTE"\n`, { mode: 0o755 });
  const cwd = path.join(dir, "project");
  fs.mkdirSync(cwd);
  let ran = 0, quiet = 0;
  for (const seed of [1, 2, 3]) {
    const next = writer(seed);
    for (let k = 0; k < 110; k++) {
      const command = next(), note = path.join(dir, `note-${seed}-${k}`);
      fs.writeFileSync(path.join(cwd, "f"), "");
      spawnSync(bash, ["-c", command], { cwd, env: { PATH: bin, NOTE: note }, timeout: 5_000, input: "" });
      if (command.includes("<(")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); // it runs beside the command
      const seen = commandIsThirdParty(command, "/home/x/project", { platform: "linux", read: () => "" });
      if (fs.existsSync(note)) { ran++; assert.equal(seen, true, `an unknown program ran and was not seen: ${JSON.stringify(command)}`); }
      else if (!seen) quiet++;
    }
  }
  assert.ok(ran > 60 && quiet > 60, `the commands must really test both answers: ${ran} ran one, ${quiet} did not and were read as harmless`);
});

test("E-1642: random commands in a real bash: one that is said only to look or to ask wrote nothing", { skip: noBash }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-random-writes-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = ["a.js", "b.js", "d/a.js", "d/c.js", "e/a.js"], rnd = chance(7);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const f = () => pick([...files, "./b.js", '"d/c.js"', "'a.js'"]), d = () => pick(["d", "e", "."]);
  const parts: Array<() => string> = [
    () => `echo x > ${f()}`, () => `cat ${f()}`, () => `cat < ${f()}`, () => `wc -l ${f()} ${f()}`, () => `sed 's/x/y/' ${f()}`, () => `sed -i.bak 's/x/y/' ${f()}`, () => `cp ${f()} ${d()}`, () => `echo x | tee -a ${f()} > /dev/null`, () => `cd ${d()}`, () => `cat > ${f()} <<'EOF'\necho > ${f()}\nEOF`,
    () => `ls ${d()} | sort | uniq -c`, () => `sort ${f()} ${pick(["", "-o a.js", "| uniq - b.js"])}`, () => `find . -name "*.js" ${pick(["", "-exec touch {} +", "-delete", "-fprint a.js", "2>/dev/null"])}`, () => `sed -n '${pick(["1p", "1,3p", "w a.js"])}' ${f()}`, () => `head -1 ${f()} 2>${pick(["&1", "/dev/null", "d/c.js"])}`,
    () => `echo "cat > a.js"`, () => `true # > ${f()}`, () => `test -f ${f()}`, () => `grep -q x ${f()}`, () => `diff ${f()} ${f()}${pick(["", " > d/c.js"])}`, () => `rm -f ${f()}`, () => `echo "$(echo x > ${f()})"`, () => `[ -s ${f()} ] ${pick(["&& cat a.js", "|| echo no", "&& rm -f b.js"])}`,
  ];
  let quiet = 0, wrote = 0;
  for (let k = 0; k < 400; k++) {
    const cwd = path.join(dir, String(k));
    let line = pick(parts)();
    for (let n = Math.floor(rnd() * 3); n > 0; n--) line += (line.endsWith("EOF") ? "\n" : pick([" && ", "; ", " || ", "\n"])) + pick(parts)();
    if (rnd() < 0.1) line = pick([`(${line}\n)`, `if test -f ${f()}; then ${line}\nfi`]);
    for (const x of ["d", "e"]) fs.mkdirSync(path.join(cwd, x), { recursive: true });
    for (const x of files) fs.writeFileSync(path.join(cwd, x), "x\n");
    const state = () => (fs.readdirSync(cwd, { recursive: true }) as string[]).sort().map((x) => `${x} ${fs.statSync(path.join(cwd, x), { bigint: true }).ctimeNs}`).join("\n");
    const before = state();
    spawnSync("bash", ["-c", line], { cwd, timeout: 5_000, input: "" });
    if (state() !== before) { wrote++; assert.equal(kindOf(line).kind, "act", `it wrote: ${JSON.stringify(line)}`); } else if (kindOf(line).kind !== "act") quiet++;
  }
  assert.ok(wrote > 100 && quiet > 60, `the commands must really write and look: ${wrote}, ${quiet}`);
});

test("E-1643: random test runs in a real bash: whenever IMPEX says that they passed, every one ran and passed", { skip: noBash }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-random-tests-")), bin = path.join(dir, "bin");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(bin);
  // "npm test -- 1" prints a line, leaves a note and ends with 1.
  fs.writeFileSync(path.join(bin, "npm"), '#!/bin/bash\necho "tests ran"\necho "warning" >&2\necho "$3" >> "$NOTE"\nexit "$3"\n', { mode: 0o755 });
  // The login shell that IMPEX uses: `exit` runs ~/.bash_logout first, whose last pipeline must not be taken for the tests'.
  fs.writeFileSync(path.join(dir, ".bash_profile"), `PATH="${bin}:$PATH"\n`);
  fs.writeFileSync(path.join(dir, ".bash_logout"), "true | true\n");
  const rnd = chance(11), pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const tests = () => `npm test -- ${pick([0, 0, 0, 0, 1, 2, 127])}`;
  const piped = () => `${tests()}${pick(["", "", " 2>&1", " > log"])}${pick(["", "", " | tail -3", " | tail -3", " | cat | tail -1", " | tee log", " | grep -q nothing", " |& tail -2", " | (exit 3)", " |\n tail -1", " | while read x; do echo $x; done"])}`;
  const talk = () => pick(["echo ok", "true", "cd .", "ls > /dev/null", "echo a | cat", "cat > f <<'EOF'\nnpm test -- 0 | tail -1\nEOF", "# npm test -- 0", "echo 'npm test -- 0 | cat'", "x=$(echo a | cat)", "set -o pipefail", "set -e", "false", "cd nowhere", "false | true", "exit 0", "exit 1",
    "cd nowhere || exit 0", "cd nowhere || exit", "cd . || exit 1", "if true; then exit 0; fi", "if false; then echo no; exit; fi", "cd nowhere || { echo no; exit 1; }", "cd . || { echo no; exit 1; }", "cd nowhere || { echo no; exit; }",
    "exit $?", "case a in a) exit 0;; esac", "builtin exit 0", "(exit 0)", "false && exit", "set +o pipefail", "set +e", "return 0", "exec true", "wait", ". ./f", "trap 'exit 0' EXIT", "PIPESTATUS=(0 0)", "set -u; echo $nope", "true &", "[ -d . ]", "[ -d no ]"]);
  const wrapped = () => pick([() => `${piped()} &`, () => `! ${piped()}`, () => `CI=1 ${piped()}`, () => `(${piped()})`, () => `{ ${piped()}; }`, () => `(cd . && ${piped()}) | tail -2`, () => `if ${pick(["true", "false", tests()])}; then ${piped()}; fi`, () => `for i in ${pick(["1 2", ""])}; do ${piped()}; done`,
    () => `t() { ${piped()}; }${pick(["", "; t"])}`, () => `x=$(${piped()})`, () => `echo "$(${piped()})"`, () => `bash -c '${piped()}'`, () => `eval "${piped()}"`, () => `exec ${tests()}`, () => `while ${tests()}; do break; done`, () => `case a in ${pick(["a", "b"])}) ${piped()};; esac`, () => `time ${piped()}`,
    () => `[ -d no ] || ${piped()}`, () => `[ -d . ] || ${piped()}`, () => `timeout 5 ${piped()}`, () => `env A=1 ${piped()}`, () => `cat <(${piped()})`, () => `(${piped()}; echo a) | cat`, () => `{ ${piped()}; echo a; } | tail -2`, () => `${tests()} | ${tests()}`])();
  const part = () => { const r = rnd(); return r < 0.35 ? talk() : r < 0.8 ? piped() : wrapped(); };
  const joined = (): string => { let line = part(); for (let n = pick([0, 0, 1, 1, 2, 3]); n > 0; n--) line += (/EOF$|^#|\n#/.test(line) ? "\n" : line.endsWith("&") ? " " : pick([" && ", " && ", "; ", " || ", "\n"])) + part(); return line; };
  let passed = 0, missed = 0, failed = 0;
  for (let k = 0; k < 320; k++) {
    const command = joined(), note = path.join(dir, `note-${k}`), asked = askExits(command, false);
    const r = spawnSync("bash", ["-lc", asked.script], { cwd: dir, encoding: "utf8", timeout: 5_000, input: "", env: { HOME: dir, PATH: `${bin}:${process.env.PATH}`, NOTE: note } });
    if (/&(?!&)/.test(command)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); // it runs beside the command
    const said = asked.read(r.stdout), ran = fs.existsSync(note) ? fs.readFileSync(note, "utf8").trim().split("\n") : [];
    const step: StepRecord = { tool: "shell", input: { command }, ok: r.status === 0, output: `exit code ${r.status}\n${said.stdout}`, latencyMs: 0, risk: "consequential", ...(said.exits ? { exits: said.exits } : {}) };
    const verdict = checkPassed(step), really = ran.length > 0 && ran.every((c) => c === "0");
    if (verdict) { passed++; assert.ok(really, `said to have passed, but they ended with ${ran.join(", ") || "nothing"}: ${JSON.stringify(command)}`); }
    else if (really && verdict === undefined) missed++;
    if (verdict === false) { failed++; assert.ok(r.status !== 0 || ran.some((c) => c !== "0"), `said to have failed: ${JSON.stringify(command)}`); }
  }
  assert.ok(passed > 12 && failed > 20, `both answers must be given: ${passed} passed, ${failed} failed, ${missed} passed unseen`);
});
