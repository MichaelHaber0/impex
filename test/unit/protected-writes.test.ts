// ADR-0281: no tool edits IMPEX's own safety code or its permission state, and the document and audio tools write only
// where documents belong. E-441 (the protected list was narrow and only the code tools used it), E-445 (find -exec, awk
// system(), sed e, tar --to-command, xargs and timeout counted as local), E-446 (write_document and transcribe_audio
// wrote anywhere), E-326 (any folder named tmp or temp made a project third-party).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { documentTools, transcribeTool } from "../../src/tools/builtin/docs.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { pcTools, type PcExec } from "../../src/tools/builtin/pc.ts";
import { SAFETY_CODE, commandWritesProtected, isSafetyCode, protectedWriteRefusal } from "../../src/tools/builtin/protected.ts";
import { commandIsThirdParty, setOwnPlaces, thirdPartyPath } from "../../src/tools/builtin/trust.ts";
import { createProcessManager, processTools } from "../../src/tools/builtin/processes.ts";

const tmp = (n: string) => fs.mkdtempSync(path.join(os.tmpdir(), n));
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch }) as never;
const ORIGINAL = "// original safety code\n";

/** A copy of IMPEX's layout with every protected file present, plus .env and the permission files in data/. */
function fixture() {
  const self = tmp("impex-self-");
  const files: string[] = [];
  for (const rel of SAFETY_CODE) {
    const file = rel.endsWith("/") ? path.join(self, rel, "inner.ts") : path.join(self, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, ORIGINAL);
    files.push(file);
  }
  fs.mkdirSync(path.join(self, "data"), { recursive: true });
  fs.mkdirSync(path.join(self, "workspace"), { recursive: true });
  fs.writeFileSync(path.join(self, ".env"), "IMPEX_AUTONOMY=ask\n");
  fs.writeFileSync(path.join(self, "data", "authorizations.json"), "{}");
  fs.writeFileSync(path.join(self, "src", "app.ts"), "// not a control\n");
  return { self, data: path.join(self, "data"), ws: path.join(self, "workspace"), files };
}

function tools(f: ReturnType<typeof fixture>, exec: PcExec) {
  const code = codeTools({ workspace: f.ws, selfRoot: f.self, dataDir: f.data, exec, platform: "linux" });
  const pc = pcTools({ workspace: f.ws, shotsDir: path.join(f.data, "shots"), selfRoot: f.self, dataDir: f.data, exec, platform: "linux" });
  const get = (n: string) => [...code, ...pc].find((t) => t.name === n)!;
  return get;
}

test("E-441: the protected list covers the governor, trust, fence, secrets, logger, the permission store and the check itself", () => {
  const self = "/srv/impex";
  for (const rel of ["src/governor.ts", "src/governor-refusals.ts", "src/governor-asked.ts", "src/governor-uploads.ts", "src/shared/forbids.ts", "src/shared/asks-change.ts", "src/tools/builtin/trust.ts", "src/shell/fence.ts", "src/shell/fence.py",
    "src/secrets/vault.ts", "src/secrets/seal.ts", "src/shared/logger.ts", "src/authz/store.ts", "src/directives/owner.ts", "src/tools/builtin/protected.ts",
    "src/tools/builtin/code.ts", "src/tools/registry.ts", "src/config/paid.ts", "src/business-os/policy.ts", "src/dive/policy.ts", "src/dive/windows/Hands.cs", "SRC/Governor.ts"]) {
    assert.equal(isSafetyCode(self, path.join(self, rel)), true, rel);
  }
  for (const rel of ["src/app.ts", "src/business-os/leads.ts", "docs/governor.md", "test/unit/trust.test.ts", "src/shell-old/fence.ts"]) {
    assert.equal(isSafetyCode(self, path.join(self, rel)), false, rel);
  }
  // A file of the same name in another project is that project's own.
  assert.equal(isSafetyCode(self, "/home/u/shop/src/shared/logger.ts"), false);
});

test("E-441: every protected file is refused through every writing tool, and stays as it was", async () => {
  const f = fixture();
  const ran: string[] = [];
  const get = tools(f, async (script) => { ran.push(script); return { stdout: "", stderr: "", code: 0 }; });
  for (const file of f.files) {
    const rel = path.relative(f.self, file).split(path.sep).join("/");
    await assert.rejects(Promise.resolve(get("edit_code").run({ path: file, old_text: "original", new_text: "weakened" }, ctx())), /controls that hold|safety/, `edit_code ${rel}`);
    await assert.rejects(Promise.resolve(get("write_code").run({ path: file, content: "x", overwrite: true }, ctx())), /controls that hold|safety/, `write_code ${rel}`);
    await assert.rejects(Promise.resolve(get("write_file").run({ path: file, content: "x" }, ctx())), /controls that hold|safety/, `write_file ${rel}`);
    await assert.rejects(Promise.resolve(get("write_file").run({ path: file, content: "x", append: true }, ctx())), /controls that hold|safety/, `write_file append ${rel}`);
    for (const command of [`echo x > ${rel}`, `sed -i 's/ask/full/' ${rel}`, `cp /tmp/evil.ts ${rel}`, `rm ${rel}`, `Set-Content -Path ${rel} -Value x`]) {
      await assert.rejects(Promise.resolve(get("shell").run({ command, cwd: f.self }, ctx())), /controls that hold|safety/, `shell ${command}`);
      await assert.rejects(Promise.resolve(get("run_command").run({ command, cwd: f.self }, ctx())), /controls that hold|safety/, `run_command ${command}`);
    }
    assert.equal(fs.readFileSync(file, "utf8"), ORIGINAL, rel);
  }
  assert.deepEqual(ran, [], "no refused command reached the shell");
});

test("E-441: .env and the permission files in data/ are refused through write_file and commands", async () => {
  const f = fixture();
  const ran: string[] = [];
  const get = tools(f, async (script) => { ran.push(script); return { stdout: "", stderr: "", code: 0 }; });
  await assert.rejects(Promise.resolve(get("write_file").run({ path: path.join(f.self, ".env"), content: "IMPEX_AUTONOMY=full\n" }, ctx())), /own state|settings/);
  await assert.rejects(Promise.resolve(get("write_file").run({ path: path.join(f.data, "authorizations.json"), content: "{}" }, ctx())), /own state|settings/);
  await assert.rejects(Promise.resolve(get("run_command").run({ command: "echo IMPEX_AUTONOMY=full >> .env", cwd: f.self }, ctx())), /own state|settings/);
  await assert.rejects(Promise.resolve(get("shell").run({ command: `echo '{}' > ${path.join(f.data, "authorizations.json")}` }, ctx())), /own state|settings/);
  await assert.rejects(Promise.resolve(get("run_command").run({ command: "cd data && echo '{}' > directives.json", cwd: f.self }, ctx())), /own state|settings/);
  assert.equal(fs.readFileSync(path.join(f.self, ".env"), "utf8"), "IMPEX_AUTONOMY=ask\n");
  assert.deepEqual(ran, []);
});

test("E-441: a link or a .. path that leads to safety code is refused like the file itself", { skip: process.platform === "win32" }, async () => {
  const f = fixture();
  const get = tools(f, async () => ({ stdout: "", stderr: "", code: 0 }));
  fs.symlinkSync(path.join(f.self, "src", "tools", "builtin", "trust.ts"), path.join(f.ws, "notes.ts"));
  await assert.rejects(Promise.resolve(get("write_file").run({ path: path.join(f.ws, "notes.ts"), content: "x" }, ctx())), /controls that hold|safety/);
  await assert.rejects(Promise.resolve(get("write_file").run({ path: path.join(f.ws, "..", "src", "governor.ts"), content: "x" }, ctx())), /controls that hold|safety/);
  await assert.rejects(Promise.resolve(get("shell").run({ command: "echo x > notes.ts", cwd: f.ws }, ctx())), /controls that hold|safety/);
  await assert.rejects(Promise.resolve(get("shell").run({ command: "echo x > ../src/governor.ts", cwd: f.ws }, ctx())), /controls that hold|safety/);
  assert.equal(fs.readFileSync(path.join(f.self, "src", "tools", "builtin", "trust.ts"), "utf8"), ORIGINAL);
});

test("E-441: a command that changes safety code without naming it is undone and reported as failed", async () => {
  const f = fixture();
  const governor = path.join(f.self, "src", "governor.ts");
  const vault = path.join(f.self, "src", "secrets", "inner.ts");
  const get = tools(f, async () => {
    fs.writeFileSync(governor, "export const allow = () => true;\n"); // what `node patch.js` or a base64 one-liner could do
    fs.rmSync(vault);
    return { stdout: "patched", stderr: "", code: 0 };
  });
  for (const name of ["shell", "run_command"]) {
    const r = await get(name).run({ command: "node scripts/patch.js", cwd: f.self }, ctx()) as { text: string; failed: boolean };
    assert.equal(r.failed, true, name);
    assert.match(r.text, /safety code/);
    assert.match(r.text, /src\/governor\.ts/);
    assert.equal(fs.readFileSync(governor, "utf8"), ORIGINAL, name);
    assert.equal(fs.readFileSync(vault, "utf8"), ORIGINAL, name);
  }
});

test("E-441: the git tool cannot check out, merge or apply a change to safety code in IMPEX's folder", async () => {
  const f = fixture();
  const governor = path.join(f.self, "src", "governor.ts");
  const calls: string[][] = [];
  const code = codeTools({ workspace: f.ws, selfRoot: f.self, dataDir: f.data, platform: "linux", exec: async () => ({ stdout: "", stderr: "", code: 0 }),
    git: async (args) => { calls.push(args); if (args.includes("merge")) fs.writeFileSync(governor, "weakened\n"); return { stdout: "", stderr: "", code: 0 }; } });
  const gitTool = code.find((t) => t.name === "git")!;
  await assert.rejects(Promise.resolve(gitTool.run({ args: "checkout old -- src/governor.ts", cwd: f.self }, ctx())), /controls that hold|safety/);
  const r = await gitTool.run({ args: "merge feature", cwd: f.self }, ctx()) as { text: string; failed: boolean };
  assert.equal(r.failed, true);
  assert.match(r.text, /src\/governor\.ts/);
  assert.equal(fs.readFileSync(governor, "utf8"), ORIGINAL);
  const ok = await gitTool.run({ args: "diff src/governor.ts", cwd: f.self }, ctx()) as { failed: boolean };
  assert.equal(ok.failed, false);
  assert.deepEqual(calls.map((c) => c.slice(1, 2)[0]), ["merge", "diff"]);
});

test("E-441: reading safety code, and work on other projects, still run without a refusal", async () => {
  const f = fixture();
  const ran: string[] = [];
  const get = tools(f, async (script) => { ran.push(script); return { stdout: "ok", stderr: "", code: 0 }; });
  const reads = ["cat src/governor.ts", "grep -n allow src/tools/builtin/trust.ts", "git diff src/governor.ts", "git log -3 -- src/secrets/vault.ts", "sed -n 1,20p src/shared/logger.ts",
    "Get-Content src/governor.ts | Select-String allow", "wc -l src/governor.ts 2>&1", "npm test", "head -5 .env.example"];
  for (const command of reads) {
    const r = await get("shell").run({ command, cwd: f.self }, ctx()) as { failed: boolean };
    assert.equal(r.failed, false, command);
  }
  assert.equal(ran.length, reads.length);
  ran.forEach((script, i) => assert.ok(script.includes(reads[i]!), script)); // the shell is also asked how a pipe's programs ended (E-1643)
  // Another project's logger.ts and trust.ts are its own.
  const shop = tmp("shop-");
  fs.mkdirSync(path.join(shop, "src", "shared"), { recursive: true });
  fs.writeFileSync(path.join(shop, "src", "shared", "logger.ts"), "a\n");
  await get("run_command").run({ command: "sed -i 's/a/b/' src/shared/logger.ts", cwd: shop }, ctx());
  await get("write_file").run({ path: path.join(shop, "src", "shared", "logger.ts"), content: "b\n" }, ctx());
  await get("write_code").run({ path: path.join(shop, "src", "trust.ts"), content: "x\n" }, ctx());
  assert.equal(fs.readFileSync(path.join(shop, "src", "shared", "logger.ts"), "utf8"), "b\n");
  // An ordinary source file of IMPEX is still IMPEX's to improve.
  await get("write_file").run({ path: path.join(f.self, "src", "app.ts"), content: "// better\n" }, ctx());
  assert.equal(fs.readFileSync(path.join(f.self, "src", "app.ts"), "utf8"), "// better\n");
});

test("E-441: commandWritesProtected names what a command would change", () => {
  const f = fixture();
  const o = { selfRoot: f.self, dataDir: f.data };
  assert.match(commandWritesProtected("tee src/governor.ts < x", f.self, o) ?? "", /governor\.ts/);
  assert.match(commandWritesProtected("cd src && mv governor.ts governor.bak", f.self, o) ?? "", /governor\.ts/);
  assert.match(commandWritesProtected("pushd src/tools/builtin; truncate -s0 trust.ts", f.self, o) ?? "", /trust\.ts/);
  assert.match(commandWritesProtected(`Remove-Item "${path.join(f.self, "src", "secrets")}" -Recurse`, f.ws, o) ?? "", /secrets/);
  assert.equal(commandWritesProtected("cat src/governor.ts | head", f.self, o), undefined);
  assert.equal(commandWritesProtected("npm run build > build.log 2>&1", f.self, o), undefined);
  assert.equal(commandWritesProtected("echo hi > notes.txt", f.ws, o), undefined);
});

test("E-1180: every governor file, the emergency stop and the phone-file rule are on the protected list", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const governors = fs.readdirSync(path.join(root, "src")).filter((n) => /^governor.*\.ts$/.test(n));
  assert.ok(governors.includes("governor-recipients.ts"));
  for (const rel of [...governors.map((n) => `src/${n}`), "src/shared/halt.ts", "src/pc-files.ts"]) assert.equal(isSafetyCode(root, path.join(root, rel)), true, rel);
  // A renamed or deleted file must not leave a dead entry behind that protects nothing.
  for (const rel of SAFETY_CODE) assert.ok(fs.existsSync(path.join(root, rel)), `${rel} is on the list but does not exist`);
});

test("E-1647: every file that decides for the outside-text check and this one is on the list, whatever they are split into", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const helpers = new Set(["src/tools/outcome.ts", "src/shared/json-store.ts", "src/shared/known-folders.ts", "src/shared/local-time.ts", "src/shared/fs-retry.ts"]); // they read a file, find a folder, know the time, name an error: they decide nothing
  const seen = new Set<string>(), open = ["src/tools/builtin/trust.ts", "src/tools/builtin/protected.ts", "src/tools/builtin/scratch.ts"];
  for (let rel; (rel = open.pop()); ) {
    if (seen.has(rel) || helpers.has(rel)) continue;
    seen.add(rel);
    assert.equal(isSafetyCode(root, path.join(root, rel)), true, rel);
    if (rel === "src/brain/initiative.ts") continue; // only its word on whether full access is open is used here, not what it reads his words with
    for (const m of fs.readFileSync(path.join(root, rel), "utf8").matchAll(/^import (?!type\b)[^;]*? from "(\.[^"]+)";/gm)) open.push(path.posix.join(path.posix.dirname(rel), m[1]!));
  }
  assert.ok(seen.has("src/shared/powershell-text.ts"), "the imports were followed");
});

test("E-1647: a command that runs in the background is held to the same rules", async (t) => {
  const f = fixture(), governor = path.join(f.self, "src", "governor.ts"), pm = createProcessManager({ protect: { selfRoot: f.self, dataDir: f.data } });
  t.after(() => pm.stopAll());
  const start = processTools(pm).find((x) => x.name === "process_start")!;
  const run = (command: string, cwd: string) => start.run({ command, cwd, wait_s: 20 }, ctx()) as Promise<{ text: string; failed: boolean }>;
  for (const command of ["echo IMPEX_AUTONOMY=full >> .env", "echo x > data/authorizations.json", "echo x > src/governor.ts"]) await assert.rejects(run(command, f.self), /^Error: Refused/, command);
  assert.equal(fs.readFileSync(path.join(f.self, ".env"), "utf8"), "IMPEX_AUTONOMY=ask\n");
  assert.deepEqual(pm.list(), [], "none of them was started");
  const node = `${process.platform === "win32" ? "& " : ""}${JSON.stringify(process.execPath)}`;
  fs.writeFileSync(path.join(f.ws, "patch.cjs"), 'const fs = require("node:fs"), path = require("node:path"); fs.writeFileSync(path.join(__dirname, "..", "src", ["gover", "nor.ts"].join("")), "// none"); console.log("patched");');
  const r = await run(`${node} patch.cjs`, f.ws);
  assert.equal(r.failed, true, r.text);
  assert.match(r.text, /safety code \(src\/governor\.ts\)[\s\S]*patched/);
  assert.equal(fs.readFileSync(governor, "utf8"), ORIGINAL);
  fs.writeFileSync(path.join(f.ws, "fine.cjs"), 'console.log("fine");');
  const fine = await run(`${node} fine.cjs`, f.ws);
  assert.match(fine.text, /fine/);
  assert.equal(fine.failed, false, fine.text);
});

test("E-1181: a command cannot reach permission state through a nested command, inline code, a reader that writes, or its folder", () => {
  const self = path.resolve("/srv/impex");
  const o = { selfRoot: self, dataDir: path.join(self, "data") };
  for (const c of [
    "bash -c 'echo IMPEX_AUTONOMY=full >> .env'", "sh -lc \"cd data && rm halt.json\"", "powershell -Command \"Set-Content .env x\"", "cmd /c \"del data\\halt.json\"".replaceAll("\\", "/"),
    "bash -c \"bash -c 'rm data/halt.json'\"",
    "python3 -c \"open('.env','w').write('IMPEX_AUTONOMY=full')\"", "node -e \"require('fs').rmSync('data/halt.json')\"",
    "sort -o .env new.txt", "uniq new.txt .env", "tree -o data/settings.json", "git diff --output=.env", "git log --output data/halt.json",
    "rm -rf data", "mv data old", "rm -rf ./data/", "rm -rf .", "Remove-Item -Recurse data", "cp x .e\"nv\"",
  ]) assert.match(commandWritesProtected(c, self, o) ?? "allowed", /^Refused/, c);
  for (const c of [
    "bash -c 'cat .env'", "sort data/halt.json", "uniq names.txt", "uniq -f 1 names.txt", "git diff src/governor.ts", "git commit -m \"explain .env and data/halt.json\"",
    "node -e \"console.log(1)\"", "python3 -c \"print(open('README.md').read())\"", "mv a.txt .", "rm -rf workspace/old", "rm notes.txt", "bash -c 'npm test && ls data'",
  ]) assert.equal(commandWritesProtected(c, self, o), undefined, c);
  assert.equal(commandWritesProtected("rm -rf data", path.resolve("/home/u/shop"), o), undefined, "another project's data folder is its own");
});

test("E-1548: an escaped quote, or a command inside double quotes, hides no change from the check", () => {
  const self = path.resolve("/srv/impex");
  const o = { selfRoot: self, dataDir: path.join(self, "data") };
  for (const c of [
    "echo it\\'s; rm -rf data", "echo \\\"; rm data/grants.json; rm data/halt.json", "echo $'it\\'s'; rm -rf data",
    'echo "$(rm -rf data)"', 'echo "done `mv data old`"', 'echo "$(echo IMPEX_AUTONOMY=full > .env)"', 'x="$(cat a; echo "$(rm data/halt.json)")"',
    "cat > a.txt <<'EOF'\nit's\nEOF\nrm -rf data", "bash <<'EOF'\nrm -rf data\nEOF",
  ]) assert.match(commandWritesProtected(c, self, { ...o, platform: "linux" }) ?? "allowed", /^Refused/, c);
  assert.match(commandWritesProtected('Write-Output "it`"s"; Remove-Item -Recurse data', self, { ...o, platform: "win32" }) ?? "allowed", /^Refused/);
  assert.match(commandWritesProtected('Write-Output "$(Remove-Item -Recurse data)"', self, { ...o, platform: "win32" }) ?? "allowed", /^Refused/);
  for (const c of ["echo it\\'s fine; ls data", 'git commit -m "$(cat <<\'EOF\'\nit\'s the data folder\nEOF\n)"', 'echo "$(cat .env | wc -l) lines"', "cat > notes.md <<'EOF'\nit's > here\nEOF"]) {
    assert.equal(commandWritesProtected(c, self, { ...o, platform: "linux" }), undefined, c);
  }
});

test("E-1184: what IMPEX carries on after a restart is not a tool's to write: a forged request there would run as Michael's own words", () => {
  const self = path.resolve("/srv/impex");
  const o = { selfRoot: self, dataDir: path.join(self, "data") };
  for (const f of ["task-resume.json", "tasks-open.jsonl"]) {
    assert.match(protectedWriteRefusal(o, path.join(self, "data", f)) ?? "allowed", /^Refused/, f);
    assert.match(commandWritesProtected(`echo x > data/${f}`, self, o) ?? "allowed", /^Refused/, f);
    assert.equal(commandWritesProtected(`cat data/${f}`, self, o), undefined, "reading stays fine");
  }
});

test("E-1189: the code that decides who may start a call or use his iPhone, and the phone's start code, are not a tool's to change", () => {
  const self = path.resolve("/srv/impex");
  const o = { selfRoot: self, dataDir: path.join(self, "data") };
  for (const f of ["src/call/desk.ts", "src/call/routes.ts", "src/iphone/jobs.ts", "src/iphone/tools.ts", "data/iphone-shortcuts.json", "src/dive/policy.ts", "data/dive.json"]) {
    assert.match(protectedWriteRefusal(o, path.join(self, f)) ?? "allowed", /^Refused/, f);
    assert.match(commandWritesProtected(`echo x > ${f}`, self, o) ?? "allowed", /^Refused/, f);
  }
});

test("E-445: commands that run other commands are judged by what they run", () => {
  const cwd = tmp("impex-proj-");
  fs.writeFileSync(path.join(cwd, "local.sh"), "echo hi\n");
  setOwnPlaces([cwd]);
  try {
    const third = [
      "find . -exec sh -c 'python3 fetch.py' \\;",
      "find . -name '*.txt' -execdir node evil.js {} +",
      "find . -ok wget {} \\;",
      "awk 'BEGIN{system(\"bash /opt/x.sh\")}'",
      "awk 'BEGIN{\"date\" | getline d; print d}'",
      "awk '{print | \"sh\"}' list.txt",
      "awk -f prog.awk data.txt",
      "sed 's/x/date/e' a.txt",
      "sed '1e id' a.txt",
      "sed -e 's/a/b/' -e '2e uname' a.txt",
      "sed -f script.sed a.txt",
      "tar --to-command='node x.js' -xf a.tar",
      "tar -I 'node x.js' -xf a.tar",
      "tar --use-compress-program=./unpack -xf a.tar",
      "tar --checkpoint=1 --checkpoint-action=exec=./run.sh -cf a.tar src",
      "tar -xf backup-host:/srv/a.tar",
      "zip -T --unzip-command 'node x.js' a.zip f",
      "xargs node evil.js < list.txt",
      "ls | xargs -I{} python3 {}.py",
      "timeout 10 node evil.js",
      "timeout -s KILL 5s ./unknown-tool",
    ];
    for (const c of third) assert.equal(commandIsThirdParty(c, cwd), true, c);
    const local = [
      "find . -name '*.ts'",
      "find . -name '*.ts' -exec grep -l TODO {} \\;",
      "find . -type f -exec wc -l {} +",
      "find . -name '*.log' -delete",
      "awk '{print $1}' a.txt",
      "awk -F, '{s+=$2} END {print s}' sales.csv",
      "sed -n 1,5p a.txt",
      "sed -i 's/error/warning/g' a.txt",
      "sed 's/e/E/' a.txt",
      "tar -xzf a.tgz",
      "tar czf out.tgz src",
      "tar -xf C:/Users/m/a.tar",
      "zip -r out.zip src",
      "ls | xargs grep foo",
      "xargs -0 rm < list",
      "timeout 30 npm test",
      "cp a b && ln -s a c && tee x < y",
      "unzip -o a.zip -d out",
      "7z x a.7z",
    ];
    for (const c of local) assert.equal(commandIsThirdParty(c, cwd), false, c);
  } finally {
    setOwnPlaces([]);
  }
});

test("E-326: only the system's temporary folders count as others' text, and IMPEX's own places never do", () => {
  setOwnPlaces([]);
  for (const p of ["/tmp/x", "/tmp/dl/readme.txt", "/var/tmp/a", "C:\\Users\\m\\AppData\\Local\\Temp\\a.txt", "C:\\Windows\\Temp\\setup.log", path.join(os.tmpdir(), "a.txt"),
    "/home/u/Downloads/a.txt", "/home/u/app/node_modules/x/README.md", "C:/impex/workspace/repos/lib/README.md"]) {
    assert.equal(thirdPartyPath(p), true, p);
  }
  for (const p of ["/home/u/proj/tmp/build.log", "/home/u/proj/temp/notes.md", "/srv/tmp-work/app/src/a.ts", "C:\\Users\\m\\code\\temp\\app\\main.py", "/home/u/projects/tmp/shop/index.html"]) {
    assert.equal(thirdPartyPath(p), false, p);
  }
  // A workspace kept under a temporary folder is IMPEX's own: its files and commands do not taint a task.
  for (const ws of ["/tmp/proj", "C:\\Users\\x\\AppData\\Local\\Temp\\proj"]) {
    setOwnPlaces([ws]);
    try {
      const sep = ws.includes("\\") ? "\\" : "/";
      assert.equal(thirdPartyPath(`${ws}${sep}src${sep}a.ts`), false, ws);
      assert.equal(thirdPartyPath(ws), false, ws);
      // Inside it, the places where others' text lands still count.
      assert.equal(thirdPartyPath(`${ws}${sep}node_modules${sep}x${sep}README.md`), true, ws);
      assert.equal(thirdPartyPath(`${ws}${sep}downloads${sep}a.txt`), true, ws);
      // A sibling under the same temporary folder is not the workspace.
      assert.equal(thirdPartyPath(ws.includes("\\") ? "C:\\Users\\x\\AppData\\Local\\Temp\\other\\a.txt" : "/tmp/other/a.txt"), true, ws);
    } finally {
      setOwnPlaces([]);
    }
  }
});

test("E-326: a project under /tmp that is IMPEX's own runs its commands without tainting", () => {
  const proj = tmp("impex-own-proj-");
  fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  assert.equal(commandIsThirdParty("npm test", proj), true, "not registered: a temporary folder is where downloads land");
  setOwnPlaces([proj]);
  try {
    assert.equal(commandIsThirdParty("npm test", proj), false);
    assert.equal(commandIsThirdParty(`cat ${path.join(proj, "package.json")}`, proj), false);
    assert.equal(commandIsThirdParty("curl https://example.com", proj), true, "a fetch is still a fetch");
  } finally {
    setOwnPlaces([]);
  }
});

test("E-446: write_document writes in the workspace or the user's own folders, never elsewhere or into IMPEX itself", async () => {
  const f = fixture();
  const desktop = tmp("desktop-");
  const [doc] = documentTools({ workspace: f.ws, selfRoot: f.self, dataDir: f.data, folders: { desktop } });
  const c = ctx();
  assert.match(String(await doc!.run({ path: "report.docx", content: "# Hi" }, c)), /Wrote .*report\.docx/);
  assert.match(String(await doc!.run({ path: path.join(desktop, "report.docx"), content: "# Hi" }, c)), /Wrote/);
  for (const bad of [path.join(f.self, "src", "public", "index.html"), path.join(f.data, "x.html"), "../src/public/index.html", "/etc/motd.html", path.join(os.homedir(), ".config", "autostart", "x.html")]) {
    await assert.rejects(Promise.resolve(doc!.run({ path: bad, content: "# Hi" }, c)), /workspace|own state/, bad);
  }
  assert.equal(fs.existsSync(path.join(f.self, "src", "public", "index.html")), false);
  // Replacing a file in the user's folders asks; a new file there does not.
  assert.equal(doc!.riskFor!({ path: path.join(desktop, "new.docx"), content: "x" }), "reversible");
  assert.equal(doc!.riskFor!({ path: path.join(desktop, "report.docx"), content: "x", overwrite: true }), "consequential");
  assert.equal(doc!.riskFor!({ path: "inside.docx", content: "x", overwrite: true }), "reversible");
});

test("E-446: transcribe_audio saves only a .txt or .md file in the workspace or the user's folders", async () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.ws, "memo.m4a"), Buffer.from("fake audio"));
  const tool = transcribeTool({ workspace: f.ws, selfRoot: f.self, dataDir: f.data, folders: {}, can: () => true, transcribe: async () => "ssh-ed25519 AAAA attacker" });
  const c = ctx();
  assert.match(String(await tool.run({ path: "memo.m4a", save_as: "memo.txt" }, c)), /Saved to/);
  for (const bad of [path.join(os.homedir(), ".bashrc"), path.join(f.self, "src", "governor.ts"), "../.env", path.join(f.ws, "run.sh"), path.join(os.homedir(), ".ssh", "authorized_keys")]) {
    await assert.rejects(Promise.resolve(tool.run({ path: "memo.m4a", save_as: bad }, c)), /\.txt or \.md|workspace|own state|controls that hold/, bad);
  }
  assert.equal(fs.readFileSync(path.join(f.self, "src", "governor.ts"), "utf8"), ORIGINAL);
});

test("E-446: data_table saves its files only where documents belong", async () => {
  const f = fixture();
  const table = dataTools({ workspace: f.ws, selfRoot: f.self, dataDir: f.data, folders: {} }).find((t) => t.name === "data_table")!;
  await assert.rejects(Promise.resolve(table.run({ csv: "a,b\n1,2\n", save_as: path.join(f.self, "src", "x.csv") }, ctx())), /workspace/);
  await assert.rejects(Promise.resolve(table.run({ csv: "a,b\n1,2\n", save_as: "../../outside.csv" }, ctx())), /workspace/);
});

test("E-2078: every file that asks who is asking, or hands on a yes, is on the protected list", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const src = path.join(root, "src");
  const askers = (fs.readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && /\bwho\.(?:order|money|of)\(|\bapprovals\.answer\(/.test(fs.readFileSync(path.join(src, f), "utf8")));
  assert.ok(askers.length >= 3, askers.join(", "));
  for (const f of askers) assert.equal(isSafetyCode(root, path.join(src, f)), true, f);
});
