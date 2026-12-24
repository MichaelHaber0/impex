// E-1546, E-1581: IMPEX reads a command without a shell to say whether its output may be someone else's text. This runs a
// few hundred made-up commands in a real bash, where "docker" is a stand-in that only leaves a note, and compares: each
// time a program nobody knows really ran, the reading must have seen it. It found every gap of these two entries (a
// quote in a comment, `$(...)` in a file being written, `<<` in arithmetic, an escaped quote beside a path).
// The commands come from a fixed seed, so the test is the same every time. Nothing but the stand-ins can be started.
import { test, type TestContext } from "node:test";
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

/** Runs random commands where only stand-ins can be started: "docker" leaves a note. One that ran it and was read as harmless is a gap. */
function compare(t: TestContext, writers: Array<() => string>, each: number, atLeast: { ran: number; quiet: number }, all = false): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-random-commands-")), bin = path.join(dir, "bin"), cwd = path.join(dir, "project");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(bin);
  fs.mkdirSync(cwd);
  const bash = ["/bin/bash", "/usr/bin/bash"].find((p) => fs.existsSync(p))!;
  for (const name of ["cat", "tee", "env", "wc"]) fs.symlinkSync(["/bin", "/usr/bin"].map((d) => path.join(d, name)).find((p) => fs.existsSync(p))!, path.join(bin, name));
  fs.symlinkSync(bash, path.join(bin, "bash"));
  fs.writeFileSync(path.join(bin, "docker"), `#!${bash}\necho ran >> "$NOTE"\n`, { mode: 0o755 });
  const done: Array<{ command: string; note: string; seen: boolean }> = [];
  for (const next of writers) {
    for (let k = 0; k < each; k++) {
      const command = next(), note = path.join(dir, `note-${done.length}`);
      const seen = commandIsThirdParty(command, "/home/x/project", { platform: "linux", read: () => "" });
      if (command.length > 1_200 || (seen && k % 4 && !all)) continue; // one that is seen can hide nothing: a few of them show that they do run it
      fs.writeFileSync(path.join(cwd, "f"), "");
      spawnSync(bash, ["-c", command], { cwd, env: { PATH: bin, NOTE: note }, timeout: 5_000, input: "" });
      done.push({ command, note, seen });
    }
  }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); // `<(...)` runs beside its command
  let ran = 0, quiet = 0;
  for (const { command, note, seen } of done) {
    if (!seen) quiet++;
    if (fs.existsSync(note)) { ran++; assert.equal(seen, true, `an unknown program ran and was not seen: ${JSON.stringify(command)}`); }
  }
  assert.ok(ran >= atLeast.ran && quiet >= atLeast.quiet, `the commands must really test both answers: ${ran} ran one, ${quiet} were read as harmless`);
}

test("random commands in a real bash: whenever a program nobody knows ran, the reading saw it", { skip: noBash }, (t) => compare(t, [1, 2, 3].map(writer), 110, { ran: 20, quiet: 60 }));

/** Quotes, brackets, `case`, comments, sums, backticks and texts within one another, now and then with a character too many or too few. */
function nester(seed: number): () => string {
  const rnd = chance(seed), D = "docker ps";
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const some = (max: number, f: () => string, join = " ") => Array.from({ length: Math.floor(rnd() * (max + 1)) }, f).join(join);
  let depth = 0, marks = 0;
  const inner = (f: () => string, flat: string): string => { depth++; const r = depth > 5 ? flat : f(); depth--; return r; };
  const junk = () => some(3, () => pick([")", "(", "'", '"', "$(", "`", "<<F", "esac", "}", "{", "${", "a", D, "case x in", "\\", ";;", "#", "))", "it's"]));
  const plain = () => pick(["a", "esac", "case", "in", "a#b", "')'", '")"', "\\)", "\\(", '\\"', "\\'", "\\#", "$'\\')'", "'#'", '"#"', "$x", "$", '"$"', "$#", "${#x}", "${x#)}", "${x%\\}}", '"it\'s"', "'\"'", "'`'", '"\\`"', '"\\$("', "'$('", "\\`", "$((1+2))", "$((1<<2))", "$(( (1+2)*3 ))",
    "$[1+2]", "{a,b}", "}", "{", "`echo a`", `'${D}'`, `"${D}"`, "\\;", "<<<a", "\\\n", '"a\nb"', "${x:-a}", "${x:-')'}", '${x:-")"}', '"${x:-a}"', '"${x:-\'}"', '"${x:-)}"', '"${x#\')\'}"', '"${x:-")"}"', '"${x:-\\}}"', "''", '""', "then", "do"]);
  const ticks = (s: string, quoted: boolean) => `\`${s.replace(quoted ? /[\\`"]/g : /[\\`]/g, "\\$&")}\``;
  /** A text with a mark of its own, so that one within another ends only itself. */
  const here = (q: string, behind = "") => { const m = `F${marks++}`; return `cat <<${q}${m}${q}${behind}\n${q ? some(3, () => `${junk()}\n`, "") : text()}${m}\n`; };
  const within = (quoted = false): string => inner(() => pick([() => `$(${command()})`, () => `$(${command()})`, () => `$(${command()}\n)`, () => `$( (${command()}) )`, () => `$((${command()}) )`, () => `$((${command()}\n)\n)`, () => `$(( $(${command()} | wc -l) + 1 ))`,
    () => ticks(command(), quoted), () => `$(${here("'")})`, () => `$(${here("")})`, () => `$(${command()} # ${junk()}\n)`])(), "$(echo a)");
  const double = () => `"${some(4, () => pick([() => pick(["a", ")", "(", "it's", "'", '\\"', "\\`", "\\$(", "\\\\", "#", " # ", ";", D, "esac", "$x", "}", "{", "\n", "<<F", "$((1+2))"]), () => within(true), () => `\${x:-${word()}}`, () => `\${x:-$(${command()})}`])(), pick(["", " "]))}"`;
  const word = (): string => pick([plain, plain, plain, double, double, within, within, () => inner(() => `\${x:-${word()}}`, "b"), () => plain() + plain(), () => `<(${inner(command, "echo a")})`])();
  const choice = () => `case ${pick(["x", '"x"', "$(echo x)", "in", "case"])} in${pick([" ", "\n", " # it's )\n"])}${pick(["", "", "(y) echo esac;; ", "y|z) echo a;; ", "')') echo b;; ", "y) ;;\n", '")") :;;', "\\)) :;; "])}${pick(["*)", "(*)", "x|*)", "* )", "*)\n"])} ${command()}${pick([";;", ";;", " ;;", "\n;;", ";&", ";;&", ""])}${pick([" ", "\n"])}esac`;
  const command = (): string => inner(() => pick([() => D, () => D, () => `echo ${some(3, word)}`, () => `echo ${some(3, word)}`, () => `echo ${some(3, word)}`, () => `x=${word()}`, () => `${command()}${pick(["; ", " && ", "\n", " | "])}${command()}`, () => `(${command()})`, () => `{ ${command()}${pick([";", "\n"])} }`, choice, choice, choice,
    () => `if ${command()}; then ${command()}; else ${command()}; fi`, () => `for i in 1${pick(["", " esac", " case"])}; do ${command()}; done`, () => `f() { ${command()}; }; f`, () => here("") + command(), () => here("'") + command(), () => here("", `; ${pick([D, "echo a"])}`), () => `echo ${word()} # ${junk()}\n${command()}`,
    () => `# ${junk()}\n${command()}`, () => "((1<<2))", () => `: "\${x:=${word()}}"`, () => "[[ x == x ]]", () => `a=(${word()} ${word()})`, () => `${pick(["!", "time"])} ${command()}`])(), "echo b");
  const text = (): string => some(3, () => `${some(4, () => pick([() => pick(["a", "it's", '"', ")", "(", "'", "#", "\\$(", "\\`", "\\\\", D, ";", "}", "$((1+2))", "$x", "case x in", "<<F", "\\"]), within, within, () => inner(() => `\${x:-${word()}}`, "b"), () => `\\\\${within()}`])(), pick(["", " "]))}\n`, "");
  return () => {
    let s = pick([command, () => `echo ${word()} ${word()}`, () => `cat <<E\n${text()}E`, () => `cat <<E\n${text()}E\n${command()}`])();
    for (let n = rnd() < 0.35 ? pick([1, 2]) : 0; n > 0; n--) {
      const at = Math.floor(rnd() * (s.length + 1));
      s = s.slice(0, at) + (rnd() < 0.5 ? s.slice(at + 1) : pick([")", "(", '"', "'", "`", "\\", "$(", "#", ";", "\n", " ", "\u00a0", "}", "{", "${", "esac", "case ", ";;", "$((", "))", "<<F", "|", "&"]) + s.slice(at));
    }
    return s;
  };
}

test("E-1546: random nesting in a real bash: no quote, bracket, comment, `case`, sum or text hides a program that ran", { skip: noBash }, (t) => {
  compare(t, (process.env.IMPEX_TEST_SEEDS ?? "1,2,3").split(",").map((seed) => nester(Number(seed))), 400, { ran: 40, quiet: 400 });
});

test("E-1546: what the random lines found, made short", { skip: noBash }, (t) => {
  const text = (...body: string[]) => ["cat <<E", ...body, "E"].join("\n");
  const run = [
    "echo $(case x in x) docker ps;; esac)", 'echo "$(case x in x) docker ps;; esac)"', "x=$(case a in a) echo b;; esac; docker ps)", "echo $((docker ps) )", 'echo "$((docker ps) )"', "echo $((echo a); (docker ps))", "((echo a); docker ps)",
    "echo $(( 1 + $(docker ps | wc -l) ))", "echo $(( $(docker ps # )\n) ))", "echo $(echo ${x#)}; docker ps)", "echo a | case x in y) ;; *) cat <(echo b);; esac; docker ps", "docker ps | case x in z) echo;; *) (echo <(echo a)) esac", 'echo "${x:-"a"}"; docker ps',
    `echo "\${x-"'"}"; docker ps`, `: "\${x-$'\\''}" & docker ps`, `echo "\${x:-'$(docker ps)'}"`, 'echo "$((docker""$(<<F\n\'()\nF\n(echo))))"', "echo $(cat <<F\n)\nF\ndocker ps)", "echo $(cat <<F\na\nF); docker ps", "time case x in x) docker ps;; esac", "echo a;# it's\ndocker ps", "echo a\u00a0# it's '\ndocker ps",
    text('$(echo ")"; docker ps)'), text("$(echo ')'; docker ps)"), text("$(echo \\); docker ps)"), text("$(echo a # )", "docker ps)"), text("$(echo a;# it's )", "docker ps)"), text("$((docker ps)", ")"), text("$((docker ps) | cat)"), text("`echo \\`docker ps\\``"), text("$(cat <<F", ")", "F", "docker ps)"),
    text("$(case x in (x) echo a;; esac; docker ps)"), text("$(case x in x) echo a;; esac; docker ps)"), text("$(( $(docker ps | wc -l) + 1 ))"), text('$(echo "a $(echo ")") b"; docker ps)'), text("${x:-$(docker ps)}"), text("$(echo $'\\')'; docker ps)"), text("$(echo ${x#)}; docker ps)"), text("\\\\$(docker ps)"),
    text("$(echo `echo )`; docker ps)"), text("$[$(docker ps | wc -l) + 1]"), text("$((case a) b)for '$(docker ps)"), text("${x:=$'a\\'}$(docker ps)"), text('it\'s "$(docker ps)"'), text("$(case x in x) a=(docker ps); \"${a[@]}\";; esac)"),
  ];
  const no = [
    "echo '$(docker ps)'", 'echo "\\$(docker ps)"', "echo $(echo ')') docker ps", "echo $((1 + 2)) docker ps", "((1<<2)); echo docker ps", "echo a # $(docker ps)", 'echo "${x:-"a"}" docker ps', "case x in x) echo docker ps;; esac", "echo $(case x in x) echo a;; esac) docker ps",
    text("\\$(docker ps)"), text("$((1 + 2)) docker ps"), text("docker ps (see $(echo a))"), text("$(echo ')') docker ps"), text("It's $(echo a) (docker ps)"), "cat <<'E'\n$(docker ps)\nE", text("$(cat <<'F'", "$(docker ps)", "F", ") docker ps"),
  ];
  const newer = ["echo ${ docker ps; }", text("${ docker ps; }")]; // bash 5.3 runs these
  const asked = (c: string) => commandIsThirdParty(c, "/home/x/project", { platform: "linux", read: () => "" });
  for (const c of [...run, ...newer]) assert.equal(asked(c), true, c);
  for (const c of no) assert.equal(asked(c), false, c);
  const lines = [...run, ...no].values();
  compare(t, [() => lines.next().value!], run.length + no.length, { ran: run.length, quiet: no.length }, true);
  assert.equal(asked("echo $(( $(cat <<F) ; docker ps"), true); // a sum that is none, with a text that never came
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
