// Git checkpoints of IMPEX's own source (ADR-0035). A checkpoint is a commit stored under refs/impex/checkpoints/,
// made through a temporary index: it records every file git does not ignore, untracked ones included, and it
// never touches the branch, the staging area or the working files. Any checkpoint can be put back later.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "../tools/builtin/pc.ts";
import { SAFETY_CODE } from "../tools/builtin/protected.ts";

const PREFIX = "refs/impex/checkpoints/";

function git(root: string, args: string[], extraEnv: Record<string, string> = {}): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, env: { ...childEnv(), GIT_TERMINAL_PROMPT: "0", ...extraEnv } });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || `git ${args[0]} failed`).trim().slice(0, 300));
  return r.stdout.trim();
}

/** Record the source as it is now. Returns the checkpoint's name, or undefined when this is not a git repository. */
export function checkpoint(root: string, label: string, now: () => number = Date.now): string | undefined {
  if (!fs.existsSync(path.join(root, ".git"))) return undefined;
  const index = path.join(os.tmpdir(), `impex-index-${process.pid}-${now()}`);
  try {
    const env = { GIT_INDEX_FILE: index };
    try {
      git(root, ["add", "-A", "--ignore-errors", "--", "."], env);
    } catch (e) {
      // A nested git repository without a commit (a third-party checkout) makes git exit 1 after adding everything else.
      // The checkpoint of IMPEX's own files is still good; only a failure that added nothing is fatal (audit B-21).
      if (!/embedded git repository|does not have a commit checked out|adding (?:files|an embedded)/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    const tree = git(root, ["write-tree"], env);
    let parent: string[] = [];
    try {
      parent = ["-p", git(root, ["rev-parse", "HEAD"])];
    } catch {
      // a repository without commits yet
    }
    const sha = git(root, ["commit-tree", tree, ...parent, "-m", `IMPEX checkpoint: ${label}`], { GIT_AUTHOR_NAME: "IMPEX", GIT_AUTHOR_EMAIL: "impex@localhost", GIT_COMMITTER_NAME: "IMPEX", GIT_COMMITTER_EMAIL: "impex@localhost" });
    const name = new Date(now()).toISOString().replace(/[:.]/g, "-");
    git(root, ["update-ref", PREFIX + name, sha]);
    return name;
  } finally {
    fs.rmSync(index, { force: true });
  }
}

/** The checkpoints, newest first, with their labels. */
export function listCheckpoints(root: string): Array<{ name: string; label: string }> {
  if (!fs.existsSync(path.join(root, ".git"))) return [];
  const out = git(root, ["for-each-ref", "--sort=-refname", "--format=%(refname)%09%(contents:subject)", PREFIX]);
  return out ? out.split("\n").map((l) => { const [ref, subject] = l.split("\t"); return { name: ref!.slice(PREFIX.length), label: (subject ?? "").replace(/^IMPEX checkpoint: /, "") }; }) : [];
}

/** Put src/, test/ and docs/ back as they were in a checkpoint. The current state is checkpointed first. The safety code stays as it is now (`kept`: what of it is different there): an older one is not IMPEX's to bring back (ADR-0281). */
export function restoreCheckpoint(root: string, name: string, now: () => number = Date.now): { saved?: string; kept: string[] } {
  if (!/^[\w-]{6,40}$/.test(name)) throw new Error("Not a checkpoint name.");
  const ref = PREFIX + name;
  git(root, ["rev-parse", "--verify", ref]);
  const saved = checkpoint(root, `before restoring ${name}`, now);
  const dirs = ["src", "test", "docs"].filter((d) => git(root, ["ls-tree", "--name-only", ref, d]) !== "");
  git(root, ["restore", `--source=${ref}`, "--worktree", "--", ...dirs, ...SAFETY_CODE.map((f) => `:(exclude)${f}`)]);
  const then = git(root, ["ls-tree", "-r", ref, "--", ...SAFETY_CODE]).split("\n").filter(Boolean).map((l) => ({ sha: l.split(/\s+/)[2]!, file: l.slice(l.indexOf("\t") + 1) }));
  const here = then.filter((x) => fs.existsSync(path.join(root, x.file)));
  const now_ = here.length ? git(root, ["hash-object", "--", ...here.map((x) => x.file)]).split("\n") : [];
  const kept = then.filter((x) => now_[here.indexOf(x)] !== x.sha).map((x) => x.file);
  return { ...(saved ? { saved } : {}), kept };
}
