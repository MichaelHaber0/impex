// E-03 (ISSUES.md, OpenCode task Q5, FOLLOW-UPS F-4): trust.ts judged commands with a deny-list, so package managers,
// docker, `node -e`, `python -c/-m`, a script that fetches, and `git log` in a repository cloned from someone else all
// counted as Michael's own computer and their output never tainted the task. These tests fail on the deny-list and
// pass on the allow-list, while the local commands of ordinary coding work stay untainted.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { commandIsThirdParty, inForeignRepo, ownerOf, thirdPartyPlace, type TrustOptions } from "../../src/tools/builtin/trust.ts";

const P = path.resolve("/home/michael/projects/shop"); // Michael's project, a repository of his own
const LIB = path.resolve("/home/michael/code/somelib"); // cloned from someone else, outside workspace/repos
const files: Record<string, string> = {
  [path.join(P, ".git", "config")]: '[remote "origin"]\n\turl = https://github.com/MichaelHaber0/shop.git\n',
  [path.join(P, "package.json")]: JSON.stringify({ scripts: { test: "node --test", build: "tsc -p .", lint: "eslint src", sync: "node scripts/sync.js", dev: "vite", e2e: "playwright test", pretest: "tsc --noEmit" } }),
  [path.join(P, "main.py")]: "import os\nprint(sum(range(10)))\n",
  [path.join(P, "fetch_news.py")]: "import requests\nprint(requests.get('https://news.example').text)\n",
  [path.join(P, "tool.js")]: "const fs = require('fs');\nconsole.log(fs.readdirSync('.'));\n",
  [path.join(P, "scripts", "sync.js")]: "import https from 'node:https';\nhttps.get(process.argv[2]);\n",
  [path.join(P, "build.sh")]: "#!/bin/sh\nset -e\ntsc -p .\necho built\n",
  [path.join(P, "deploy.sh")]: "#!/bin/sh\nrsync -a dist/ server:/srv\n",
  [path.join(LIB, ".git", "config")]: '[remote "origin"]\n\turl = git@github.com:someone/somelib.git\n',
};
const o: TrustOptions = { read: (f) => files[path.resolve(f)], ownOwners: ["michaelhaber0"] };
const third = (c: string, cwd = P) => commandIsThirdParty(c, cwd, o);
/** A line in PowerShell's words, read as PowerShell reads it wherever the test runs (E-1644). */
const thirdOnWindows = (c: string) => commandIsThirdParty(c, P, { ...o, platform: "win32" });

test("E-03: package managers that download count as third-party", () => {
  for (const c of ["npm install", "npm i left-pad", "npm ci", "npm update", "npm view react", "npx create-react-app x", "npx --yes cowsay hi", "npx left-pad@1.0.0",
    "pnpm add zod", "pnpm install", "pnpm dlx degit x", "yarn", "yarn add zod", "bun install", "bunx cowsay", "pip install requests", "pip3 install -r requirements.txt",
    "uv pip install x", "uvx ruff", "pipx run black", "poetry install", "cargo install ripgrep", "cargo add serde", "go get example.com/x", "go install golang.org/x/tools/gopls@latest",
    "go run example.com/tool@v1", "dotnet add package Newtonsoft.Json", "dotnet restore", "gem install rails", "composer install", "brew install jq", "apt-get install -y jq",
    "winget install x", "choco install x", "conda install numpy", "deno install x"]) {
    assert.equal(third(c), true, c);
  }
});

test("E-03: containers, cloud CLIs and other programs this file does not know count as third-party", () => {
  for (const c of ["docker pull alpine", "docker run --rm alpine cat /etc/os-release", "podman run x", "kubectl logs pod/x", "aws s3 ls", "az vm list", "gcloud projects list",
    "vercel ls", "heroku logs", "terraform plan", "rsync -a a/ host:/b", "mail", "ffprobe song.mp3", "Invoke-Expression $code", "iex $s", "Start-Process setup.exe", "bitsadmin /transfer j x y",
    "[System.Reflection.Assembly]::Load($b)", "./unknown-binary --run"]) {
    assert.equal(third(c), true, c);
  }
});

test("E-03: inline code and scripts are judged by what they use", () => {
  for (const c of [`node -e "require('https').get('x', r => r.pipe(process.stdout))"`, `node -e "fetch(u).then(r=>r.text()).then(console.log)"`, `python -c "import urllib.request as u; print(u.urlopen(x).read())"`,
    `python3 -c "import requests; print(requests.get(x).text)"`, "python -m pip install x", "python -m http.server", "python -m some_unknown_module", "python fetch_news.py", "node scripts/sync.js",
    "./deploy.sh", "bash deploy.sh", "sh -c 'curl x'", `powershell -Command "Invoke-RestMethod x"`, "pwsh -EncodedCommand ZQBjAGgAbwA=", "node missing.js", "node -", "npm run sync", "npm run e2e"]) {
    assert.equal(third(c), true, c);
  }
});

test("E-03: a repository cloned from someone else is their text, wherever it is", () => {
  assert.equal(inForeignRepo(path.join(LIB, "src", "index.ts"), o), true);
  assert.equal(inForeignRepo(path.join(P, "src", "index.ts"), o), false);
  assert.equal(thirdPartyPlace(path.join(LIB, "README.md"), o), true);
  for (const [c, cwd] of [["git log --oneline -20", LIB], ["cat README.md", LIB], ["Get-Content README.md", LIB], [`git -C ${LIB} log`, P], [`cd ${LIB} && cat README.md`, P], ["git push", P], ["git remote show origin", P]] as const) {
    assert.equal(third(c, cwd), true, `${c} in ${cwd}`);
  }
});

test("E-03: the local commands of ordinary work stay Michael's own (no taint, no asking)", () => {
  for (const c of ["npm test", "npm run build", "npm run lint", "npm run dev", "npm t", "npm run nosuchscript", "yarn build", "pnpm lint", "npx tsc --noEmit -p .", "npx eslint src",
    "node --test", "node tool.js", "node --import ./x.ts --test test/a.test.ts", "python main.py", "python -m pytest -q", "pytest -q", "python -c \"print(1+1)\"", `node -e "console.log(process.version)"`,
    "./build.sh", "bash build.sh", "cargo build", "cargo test", "go test ./...", "go build", "dotnet build", "dotnet test", "tsc --noEmit", "make", "git status", "git diff -- src", "git log --oneline -5",
    "git commit -am wip", "git add -A", "ls -la", "cat src/app.ts | head -20", "grep -rn TODO src", "echo hello", "uptime", "Get-ChildItem dist", "Get-ChildItem -Recurse src | Select-String TODO",
    "Remove-Item -Recurse important", "dir", "for f in *.ts; do wc -l $f; done", "if [ -f x ]; then echo yes; fi", "X=1 npm test", "cross-env CI=1 npm test",
    "mkdir -p out && cp a b > /dev/null 2>&1", "cd src && ls"]) {
    assert.equal(third(c), false, c);
  }
  for (const c of ["$r = Get-Content a.txt; $r.Length", "foreach ($f in Get-ChildItem) { Write-Host $f.Name }", "(Get-Content a.txt).Length", "[System.IO.File]::ReadAllText('a.txt')"]) assert.equal(thirdOnWindows(c), false, c);
});

test("E-03: remote URLs name their owner", () => {
  assert.equal(ownerOf("https://github.com/MichaelHaber0/impex.git"), "michaelhaber0");
  assert.equal(ownerOf("git@github.com:someone/lib.git"), "someone");
  assert.equal(ownerOf("http://local_proxy@127.0.0.1:4000/git/michaelhaber0/impex"), "michaelhaber0");
  assert.equal(ownerOf("/srv/git/project.git"), undefined);
  assert.equal(ownerOf("../other"), undefined);
});

test("E-03: IMPEX's own repository counts as Michael's by default", () => {
  // The default owners come from IMPEX's own origin: its source folder is never someone else's repository.
  assert.equal(inForeignRepo(path.resolve(import.meta.dirname, "..", "..", "src")), false);
});

test("E-03: IMPEX_OWN_GIT_OWNERS reaches the trust check through loadConfig, not process.env", async () => {
  const { loadConfig } = await import("../../src/config/index.ts");
  const { setOwnGitOwners } = await import("../../src/tools/builtin/trust.ts");
  const cfg = loadConfig({ IMPEX_OWN_GIT_OWNERS: "Alice, bob  carol" });
  assert.deepEqual([...cfg.ownGitOwners], ["alice", "bob", "carol"]);
  assert.deepEqual([...loadConfig({}).ownGitOwners], []);
  setOwnGitOwners(cfg.ownGitOwners);
  setOwnGitOwners([]); // leave no trace for the other tests
});
