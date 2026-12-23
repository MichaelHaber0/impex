// E-417: what src/tools/builtin/trust.ts decides for the command and repository shapes the E-03 tests did not
// reach: package scripts that cannot be read or nest too deep, interpreter flags with values, PowerShell assignments,
// dot-sourced scripts, task runners, git options and remote subcommands, remote URLs, and linked git worktrees.
// Temporary folders and `find -exec`/`awk system()` are left to the protected-paths thread (E-326, E-445).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { commandIsThirdParty, inForeignRepo, ownerOf, setOwnGitOwners, type TrustOptions } from "../../src/tools/builtin/trust.ts";

const P = path.resolve("/home/michael/projects/shop"); // his own repository
const LIB = path.resolve("/home/michael/code/somelib"); // cloned from someone else
const BROKEN = path.resolve("/home/michael/broken");
const files: Record<string, string> = {
  [path.join(P, ".git", "config")]: '[remote "origin"]\n\turl = https://github.com/MichaelHaber0/shop.git\n',
  [path.join(P, "package.json")]: JSON.stringify({ scripts: { a: "npm run b", b: "npm run c", c: "npm run d", d: "echo hi", build: "tsc", lint: "eslint .", e2e: "playwright test" } }),
  [path.join(P, "tool.js")]: "console.log(1)\n",
  [path.join(P, "net.js")]: "fetch('https://example.test')\n",
  [path.join(P, "build.sh")]: "#!/bin/sh\ntsc\n",
  [path.join(P, "deploy.sh")]: "#!/bin/sh\nrsync -a dist/ server:/srv\n",
  [path.join(LIB, ".git", "config")]: '[remote "origin"]\n\turl = git@github.com:someone/somelib.git\n',
  [path.join(BROKEN, "package.json")]: "{ not json",
};
const o: TrustOptions = { read: (f) => files[path.resolve(f)], ownOwners: ["michaelhaber0"] };
const third = (c: string, cwd = P) => commandIsThirdParty(c, cwd, o);

test("package scripts: a missing one runs nothing, an unreadable package.json or a chain too deep to follow counts as third-party", () => {
  assert.equal(third("npm run nothing"), false, "no such script: npm only prints an error");
  assert.equal(third("npm test"), false, "no test script");
  assert.equal(third("npm test", path.resolve("/home/michael/no-package-here")), false);
  assert.equal(third("npm test", BROKEN), true, "package.json that cannot be parsed cannot be judged");
  assert.equal(third("npm run d"), false);
  assert.equal(third("npm run a"), true, "a -> b -> c -> d is deeper than the judge follows");
});

test("interpreters: a missing script, flags that take a value, and the interactive prompt", () => {
  assert.equal(third("node ./missing.js"), true, "what cannot be read cannot be judged");
  assert.equal(third("node --max-old-space-size 4096 tool.js"), false, "the flag's value is not the script");
  assert.equal(third("node --max-old-space-size 4096 net.js"), true);
  assert.equal(third("node --stack-size=100 net.js"), true);
  assert.equal(third("node"), false, "an interactive prompt runs nothing by itself");
  assert.equal(third("python -W ignore"), false);
});

test("PowerShell assignments, wrappers and dot-sourcing are judged by what they run", () => {
  const third = (c: string) => commandIsThirdParty(c, P, { ...o, platform: "win32" }); // read as PowerShell reads it wherever the test runs (E-1644)
  assert.equal(third("$r = Get-Content a.txt"), false);
  assert.equal(third("$r=Get-Content a.txt"), false);
  assert.equal(third("$n += 1"), false);
  assert.equal(third("$page = Invoke-WebRequest https://example.test"), true);
  assert.equal(third("Start-Process -FilePath notepad -Wait"), false);
  assert.equal(third("sudo"), false);
  assert.equal(third("."), false);
  assert.equal(third(". ./build.sh"), false);
  assert.equal(third(". ./deploy.sh"), true, "the script it sources talks to another machine");
});

test("task runners are judged by every command or script they start", () => {
  assert.equal(third('concurrently "tsc -w" "vite"'), false);
  assert.equal(third('concurrently "tsc" "docker run alpine"'), true);
  assert.equal(third("npm-run-all build lint"), false);
  assert.equal(third("run-p build e2e"), true, "e2e runs a program this file does not know");
});

test("git: options before the subcommand, remote subcommands that talk to the server, and -C into someone else's clone", () => {
  assert.equal(third("git -c core.pager=cat log"), false);
  assert.equal(third("git --git-dir .git --work-tree . status"), false);
  assert.equal(third(`git -C ${LIB} log`), true);
  assert.equal(third("git remote show origin"), true);
  assert.equal(third("git remote -v"), false);
  assert.equal(third("git archive --remote=ssh://example.test/r.git HEAD"), true);
  assert.equal(third("git archive HEAD"), false);
});

test("the account a remote URL belongs to", () => {
  assert.equal(ownerOf("git@github.com:Owner/repo.git"), "owner");
  assert.equal(ownerOf("ssh://git@host.test:22/Team/r.git"), "team");
  assert.equal(ownerOf("https://github.com/MichaelHaber0/impex"), "michaelhaber0");
  assert.equal(ownerOf("file:///home/michael/repo"), undefined, "a folder on this computer");
  assert.equal(ownerOf("/home/michael/repo"), undefined);
  assert.equal(ownerOf("C:\\code\\repo"), undefined);
  assert.equal(ownerOf("https://[bad"), "?", "a URL that does not parse belongs to nobody known");
  assert.equal(ownerOf("https://github.com/lonely"), "?");
});

test("repositories: none, one never cloned, a local remote, and a linked worktree of a clone", () => {
  const read = (fs_: Record<string, string>) => (f: string) => fs_[path.resolve(f)];
  const W = path.resolve("/home/michael/work/feature");
  const MAIN = path.resolve("/home/michael/work/main");
  const tree: Record<string, string> = {
    [path.join(W, ".git")]: "gitdir: ../main/.git/worktrees/feature\n",
    [path.join(MAIN, ".git", "worktrees", "feature", "commondir")]: "../..\n",
    [path.join(MAIN, ".git", "config")]: '[remote "origin"]\n\turl = https://github.com/someone/lib.git\n',
  };
  assert.equal(inForeignRepo(W, { read: read(tree), ownOwners: ["michaelhaber0"] }), true, "the worktree shares the clone's config");
  // A worktree whose git folder has no commondir keeps its config there.
  const solo: Record<string, string> = {
    [path.join(W, ".git")]: "gitdir: /home/michael/gitdirs/feature\n",
    [path.resolve("/home/michael/gitdirs/feature/config")]: '[remote "origin"]\n\turl = git@github.com:MichaelHaber0/shop.git\n',
  };
  assert.equal(inForeignRepo(W, { read: read(solo), ownOwners: ["michaelhaber0"] }), false);
  assert.equal(inForeignRepo(P, { read: read({ [path.join(P, ".git", "config")]: "[core]\n\tbare = false\n" }), ownOwners: [] }), false, "never cloned: made here");
  assert.equal(inForeignRepo(P, { read: read({ [path.join(P, ".git", "config")]: '[remote "backup"]\n\turl = /mnt/backup/shop.git\n' }), ownOwners: [] }), false, "a remote on this computer");
  assert.equal(inForeignRepo(path.resolve("/home/michael/notes"), { read: read({}), ownOwners: [] }), false, "no repository");
});

test("the own accounts come from IMPEX_OWN_GIT_OWNERS when the caller names none, and a real .git/config on disk is read", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "impex-trust-repo-"));
  fs.mkdirSync(path.join(repo, ".git"));
  fs.writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/Partner-Co/site.git\n');
  try {
    setOwnGitOwners([]);
    assert.equal(inForeignRepo(repo), true);
    setOwnGitOwners(["Partner-Co"]);
    assert.equal(inForeignRepo(repo), false, "an account he named as his own");
  } finally {
    setOwnGitOwners([]);
  }
});
