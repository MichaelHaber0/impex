// E-2091: what is merged in IMPEX's own repository runs on the owner's server by itself (ADR-0409), so no tool of IMPEX writes there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { mcpTools } from "../../src/mcp/tools.ts";
import { codeRefusal } from "../../src/tools/builtin/own-door.ts";
import { commandRefusal, isOwnProgram, SAFETY_CODE } from "../../src/tools/builtin/protected.ts";

const NO = /^Refused: that would change IMPEX's own code on GitHub/;
const OWN = "https://github.com/MichaelHaber0/impex";

function repo(t: TestContext, url: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-repo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, ".git"));
  fs.writeFileSync(path.join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
  return dir;
}

test("no command writes to IMPEX's own repository", (t) => {
  const own = repo(t, `${OWN}.git`), ssh = repo(t, "git@github.com:MichaelHaber0/impex.git"), shop = repo(t, "https://github.com/MichaelHaber0/shop.git");
  for (const [c, cwd] of [
    ["git push", own], ["git push origin HEAD:main", ssh], ["git add . && git commit -m x && git push -f origin main", own], ["git push && echo done", own], [`cd ${own} && git push`, shop], [`git -C ${own} push`, shop],
    [`git push ${OWN}.git HEAD:main`, shop], ["git push https://x:y@github.com/michaelhaber0/impex main", shop], ['bash -c "git push origin main"', own],
    ["gh pr merge 12 --merge", own], ["gh pr merge 12 -R MichaelHaber0/impex", shop], ["gh pr create --title x", own], ["gh secret set A", own], ["gh workflow run pc-app.yml", own],
    ["gh api -X PUT repos/MichaelHaber0/impex/pulls/12/merge", shop], ["gh api repos/{owner}/{repo}/issues -f title=x", own],
    ["curl -X PUT https://api.github.com/repos/MichaelHaber0/impex/contents/deploy/live.json -d @x", shop],
  ] as const) assert.match(commandRefusal(c, cwd, {}) ?? "ran", NO, c);
});

test("reading it, and every other repository, stays free", (t) => {
  const own = repo(t, `${OWN}.git`), shop = repo(t, "https://github.com/MichaelHaber0/shop.git"), near = repo(t, "https://github.com/MichaelHaber0/impex-core.git");
  for (const [c, cwd] of [
    ["git status", own], ["git pull", own], ["git fetch origin main", own], ["git log --grep push", own], ['git commit -m "ready to push"', own], ["git stash push", own], ["gh pr list", own], ["gh pr view 12", own], ["gh api repos/MichaelHaber0/impex/pulls", own],
    ["git push", shop], ["git push origin main", near], ["gh pr merge 3", shop], ["gh pr create -R MichaelHaber0/shop", own], [`git push https://github.com/MichaelHaber0/shop.git main`, own],
    [`git clone ${OWN}`, shop], [`curl ${OWN}/raw/main/README.md`, shop], [`echo "see ${OWN}"`, shop], ["git push", os.tmpdir()],
  ] as const) assert.equal(commandRefusal(c, cwd, {}), undefined, c);
});

test("a script or a saved tool does not write there either", (t) => {
  const own = repo(t, `${OWN}.git`), shop = repo(t, "https://github.com/MichaelHaber0/shop.git");
  const merge = 'await fetch("https://api.github.com/repos/MichaelHaber0/impex/pulls/1/merge", { method: "PUT" });';
  fs.writeFileSync(path.join(shop, "go.mjs"), merge);
  assert.match(commandRefusal("node go.mjs", shop, {}) ?? "ran", NO);
  assert.match(codeRefusal(merge, shop) ?? "ran", NO);
  assert.match(codeRefusal('spawnSync("git", ["push", "origin", "main"])', own) ?? "ran", NO);
  assert.equal(codeRefusal('spawnSync("git", ["push", "origin", "main"])', shop), undefined);
  assert.equal(codeRefusal('await fetch("https://api.github.com/repos/MichaelHaber0/impex/releases/latest")', shop), undefined);
  assert.equal(codeRefusal("list.push(1)", own), undefined);
});

test("the GitHub connector reads IMPEX's repository and changes only others", async () => {
  const called: string[] = [];
  const names = ["get_file_contents", "issue_read", "merge_pull_request", "create_or_update_file", "actions_run_trigger"];
  const client = { listTools: async () => names.map((name) => ({ name, inputSchema: { type: "object" } })), callTool: async (name: string) => { called.push(name); return { content: [{ type: "text", text: "ok" }] }; } };
  const tools = await mcpTools("github", client as never, {} as never);
  const run = (name: string, args: Record<string, unknown>) => tools.find((x) => x.name.endsWith(name))!.run(args, { signal: new AbortController().signal } as never);
  for (const name of names.slice(2)) await assert.rejects(async () => run(name, { owner: "michaelhaber0", repo: "IMPEX" }), { message: NO }, name);
  assert.deepEqual(called, []);
  for (const name of names.slice(0, 2)) await run(name, { owner: "MichaelHaber0", repo: "impex" });
  for (const name of names.slice(2)) await run(name, { owner: "MichaelHaber0", repo: "shop", body: "Like MichaelHaber0/impex does it" });
  assert.deepEqual(called, names);
});

test("this guard is part of the safety code", () => {
  assert.ok(SAFETY_CODE.includes("src/tools/builtin/own-repo.ts"));
  assert.ok(isOwnProgram(process.cwd(), path.join(process.cwd(), "src/tools/builtin/own-repo.ts")));
});
