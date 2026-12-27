// E-1644: how IMPEX takes a command line apart (src/shared/command-parts.ts), what its variables may stand for, and what a
// piece of JavaScript, Python or a Makefile reaches for (src/tools/builtin/code-reach.ts). Text only: nothing is run here;
// `outside-text-e1644.test.ts` plays such commands in a real bash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commandParts, noteValues, redirected, sayings, withoutRedirects, type Step, type Values } from "../../src/shared/command-parts.ts";
import { splitCommand } from "../../src/shared/command-text.ts";
import { commandIsThirdParty } from "../../src/tools/builtin/trust.ts";
import { programsStarted, recipes, talksToNetwork, unknownLibraries, VALUE } from "../../src/tools/builtin/code-reach.ts";
import { atMost } from "./speed.ts";

const steps = (command: string, powershell = false): Step[] => commandParts(splitCommand(command, powershell).line, powershell);
/** The words of each part, `(` and `)` for a shell of its own; `| `, `&& ` and `= ` before one that is fed, that depends on the one before, or that is a value. */
const parts = (command: string, powershell = false) => steps(command, powershell).map((s) => (typeof s === "string" ? s : `${s.fed ? "| " : ""}${s.and ? "&& " : ""}${s.value ? "= " : ""}${s.words.join(" ")}`));

test("E-1644: a command line is taken apart as bash does", () => {
  for (const [command, expected] of [
    ["a && b || c; d & e\nf", ["a", "&& b", "c", "d", "e", "f"]],
    ["a |\n b |& c", ["a", "| b", "| c"]],
    ["a &&\n b", ["a", "&& b"]],
    ["(a; b) | c", ["(", "a", "b", ")", "| c"]],
    ["{ a; b; } | c", ["a", "b", "| c"]],
    ["a=(x y); b", ["a=(", "= x y", "b"]],
    ["[[ a == b && ( c || d ) ]]; e", ["[[ a == b && ( c || d ) ]]", "e"]],
    ["if [[ a > b ]]; then c; fi", ["if [[ a > b ]]", "then c", "fi"]],
    ["[[ a; b", ["[[ a", "b"]], // it never ends
    ["case x in a|b) c;; (d) e;; esac; f", ["= case x in a", "| = b", "c", "= d", "e", "esac", "f"]],
    ["case x in (a) (b; c);;\n(d | e) f;; esac", ["= case x in a", "(", "b", "c", ")", "= d", "| = e", "f", "esac"]],
    ["a 2>&1 &> f >| g; b", ["a 2>&1 &> f >| g", "b"]],
    ["cat<f>g", ["cat <f >g"]],
    ["echo src/{a,b} ${x} {1..3} {}", ["echo src/{a,b} ${x} {1..3} {}"]],
    ["find . -exec a {} \\; ; b", ["find . -exec a {} \\;", "b"]],
  ] as const) assert.deepEqual(parts(command).map((p) => p.replace(/\s+/g, " ")).filter((p) => p !== "in"), expected, command);
  assert.deepEqual(parts('& "docker" ps; $b = { a }; if (x) { y }; $z = & "w"', true), ['& "docker" ps', "$b = {", "a", "if", "(", "x", ")", "y", "$z =", '& "w"']);
});

test("E-1644: redirects are told from words", () => {
  const words = ["cat", "<", "in.txt", "2>&1", ">>", "log", ">out", "a", "<<<", '"text"'];
  assert.deepEqual(withoutRedirects(words), ["cat", "a"]);
  assert.deepEqual(redirected(words, ">"), [{ word: "log", append: true }, { word: "out", append: false }]);
  assert.deepEqual(redirected(words, "<"), [{ word: "in.txt", append: false }]);
  assert.deepEqual(redirected(words, "<<<"), [{ word: '"text"', append: false }]);
});

test("E-1644: a word says every value that the line gives its variables, or nothing certain", () => {
  const said = (line: string, word: string) => { const values: Values = new Map(); noteValues(steps(line), values); return sayings(word, values); };
  assert.deepEqual(said("a=x; a=y", '"$a.txt"'), ["x.txt", "y.txt"]);
  assert.deepEqual(said("for f in a b; do :; done", "${f}/c"), ["a/c", "b/c"]);
  assert.deepEqual(said("export A='it is'", "$A"), ["it is"]);
  assert.deepEqual(said("", "do\"\"cker"), ["docker"]);
  assert.deepEqual(said("", "$'a\\x62\\tc\\\\'"), ["ab\tc\\"]);
  assert.deepEqual(said("", "'$a'\"b c\""), ["$ab c"]);
  for (const [line, word] of [["", "$a"], ["a=$(date)", "$a"], ["read a", "$a"], ["for f in *.txt; do :; done", "$f"], ["a=x; a+=y", "$a"], ["declare -n a=b", "$a"], ["printf -v a %s x", "$a"], ["a=x", "${a%x}"], ["", "$1"], ["a=x", "$(echo $a)"]] as const) assert.equal(said(line, word), undefined, `${line} | ${word}`);
});

test("E-1644: the programs that JavaScript and Python start", () => {
  for (const [code, expected] of [
    ['const { execSync: run, spawn } = require("node:child_process");\nrun("npm test");\nspawn("git", ["log", "-1"]);', ["npm test", "git log -1"]],
    ['import * as cp from "child_process";\ncp.execFileSync(process.execPath, ["a.js", file]);', [`node a.js ${VALUE}`]],
    ['import { execa } from "execa";\nawait execa("ls", ["-la"]);', ["ls -la"]],
    ['const { execFile } = require("child_process");\nconst go = util.promisify(execFile);\ngo("cat", ["a b"]);', ["cat 'a b'"]],
    ['import subprocess\nsubprocess.run(["ls", path], check=True)\nsubprocess.check_output("git status", shell=True)', [`ls ${VALUE}`, "git status"]],
    ['from subprocess import run as go\ncmd = ["docker", "ps"]\ngo(cmd)', ["docker ps"]],
    ['import os\nos.system(f"cat {name}")', [`cat ${VALUE}`]],
    ['const re = /a/;\nre.exec("docker ps");', []],
    ["print('hello')", []],
  ] as const) assert.deepEqual(programsStarted(code), expected, code);
  for (const code of ['import subprocess\nsubprocess.run(cmd)', 'const cp = require("child_process");\nmodule.exports = cp.exec;', 'import os\nos.execvp("docker", [])', 'import { $ } from "zx";\nawait $`docker ps`;']) assert.ok(programsStarted(code).some((c) => !/^(?:docker|ls)/.test(c)), `one that cannot be told: ${code}`);
});

test("E-1644: libraries, addresses and Makefiles", () => {
  const unknown = (code: string) => unknownLibraries(code, (m) => m === "mine");
  assert.deepEqual(unknown("const a = require('node:fs'), b = require('./b'), c = require('left-pad');\nimport x from '@acme/x';\nimport 'react';"), ["left-pad", "@acme/x"]);
  assert.deepEqual(unknown("import os, sys\nimport numpy as np\nfrom mine import a\nfrom theirs.b import c"), ["theirs.b"]);
  assert.equal(talksToNetwork("see http://localhost.example/x and https://www.w3.org/2000/svg"), false);
  for (const t of ["https://example.com.evil.net/x", "fetch(u)", "curl -s x", "import requests"]) assert.equal(talksToNetwork(t), true, t);
  assert.deepEqual(recipes("all: a\n\t@echo hi\nx := $(shell docker ps)\na:\n\tcc -o a a.c").map((c) => c.trim()).filter((c) => /docker|echo|cc/.test(c)).length, 3);
});

test("E-1644: long texts are read quickly", () => {
  const long = ["a ".repeat(40_000), "(".repeat(5_000), "$(".repeat(9_000), "[[ ".repeat(5_000), "{a,".repeat(5_000), "a=b; ".repeat(8_000), "'".repeat(9_999), 'echo "$a" && '.repeat(3_000)];
  const code = ['import subprocess\n' + "subprocess.run([".repeat(800), 'const { exec } = require("child_process");\n' + 'exec("a"); '.repeat(4_000), "x = [" + '"a", '.repeat(20_000) + "]", "`${".repeat(2_000)];
  const start = Date.now();
  for (const t of long) for (const platform of ["linux", "win32"] as const) commandIsThirdParty(t, "/home/x/project", { platform, read: () => "" });
  for (const t of code) { programsStarted(t); unknownLibraries(t, () => false); }
  const took = Date.now() - start;
  assert.ok(took < atMost(4_000), `${took} ms`);
});
