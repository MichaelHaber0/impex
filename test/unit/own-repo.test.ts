// E-2091: what is merged in IMPEX's own repository runs on the owner's server by itself (ADR-0409), so no tool of IMPEX writes there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { apiBaseTools, apiTool } from "../../src/connections/api.ts";
import { mcpTools } from "../../src/mcp/tools.ts";
import { codeRefusal } from "../../src/tools/builtin/own-door.ts";
import { connectorAtOwnRepo, isGitHubServer } from "../../src/tools/builtin/own-repo.ts";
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

/** The cases of the independent review: `c` a command, `k` a script, `m` a call of the GitHub connector. */
test("the review's 60 ways to write there are refused, and its ordinary jobs run", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "own-repo-home-")), was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  t.after(() => { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; fs.rmSync(home, { recursive: true, force: true }); });
  process.env.HOME = process.env.USERPROFILE = home;
  const mk = (n: string, cfg: string) => { const d = path.join(home, n); fs.mkdirSync(path.join(d, ".git"), { recursive: true }); fs.writeFileSync(path.join(d, ".git", "config"), cfg); return d; };
  const O = OWN, A = "https://api.github.com/repos/MichaelHaber0/impex", S = "https://github.com/MichaelHaber0/shop.git";
  const own = mk("impex", `[remote "origin"]\n\turl = ${O}.git\n`), shop = mk("shop", `[remote "origin"]\n\turl = ${S}\n`);
  mk("pushurl", `[remote "origin"]\n\turl = ${S}\n\tpushurl = ${O}.git\n`); mk("two", `[remote "origin"]\n\turl = ${S}\n[remote "upstream"]\n\turl = ${O}.git\n`);
  type Case = [string, string | undefined];
  const c = (cmd: string, cwd = own): Case => [`${path.basename(cwd)}$ ${cmd}`, commandRefusal(cmd, cwd, {})], k = (code: string, cwd = shop): Case => [code, codeRefusal(code, cwd)];
  const m = (tool: string, args: Record<string, unknown>): Case => [tool, connectorAtOwnRepo(tool, args)];
  const past: Case[] = [
  c("cd ~/impex && git push", shop), c('cd "$HOME/impex" && git push', shop), c("git -C ~/impex push", shop), c("cd $env:USERPROFILE\\impex; git push", shop), c("(cd ../impex && git push)", shop), c("git --git-dir=../impex/.git push", shop), c("GIT_DIR=../impex/.git git push", shop),
  c(`git remote add x ${O} && git push x main`, shop), c(`git remote set-url origin ${O}.git; git push`, shop), c("git push", path.join(home, "pushurl")), c("git push upstream main", path.join(home, "two")), c("git -c alias.p=push p"), c("git send-pack origin main"), c(`git push ssh://git@github.com/MichaelHaber0/impex main`, shop), c(`git push https://github.com/MichaelHaber0/impex/ main`, shop),
  c("sudo git push"), c("timeout 60 git push"), c("git add -A\ngit push"), c("& git push"), c("bash <<'E'\ngit push\nE"), c("GIT_SSH_COMMAND='ssh -i k' git push"), c("git push --mirror"), c("gh repo sync MichaelHaber0/impex", shop),
  c("GH_REPO=MichaelHaber0/impex gh pr merge 1", shop), c("export GH_REPO=MichaelHaber0/impex; gh pr merge 1", shop), c("gh pr merge https://github.com/MichaelHaber0/impex/pull/3", shop), c("gh repo delete MichaelHaber0/impex --yes", shop), c("gh api graphql -f query='mutation { mergePullRequest(input:{pullRequestId:\"X\"}) { clientMutationId } }'"), c(`gh api ${A.slice(23)}/dispatches -f event_type=x`, shop),
  c(`curl -XPUT ${A}/pulls/1/merge`, shop), c(`curl --request=PATCH ${A}`, shop), c(`curl --data-binary @x ${A}/merges`, shop), c(`curl -sd '{}' ${A}/merges`, shop), c(`curl -d@x ${A}/merges`, shop), c(`wget --post-data='{}' ${A}/merges`, shop), c(`wget --method=PUT ${A}/pulls/1/merge`, shop), c(`http PUT ${A}/pulls/1/merge`, shop), c(`Invoke-RestMethod -Method Put -Uri ${A}/pulls/1/merge`, shop), c(`irm ${A}/pulls/1/merge -Method:Put`, shop), c(`Invoke-RestMethod -Uri ${A}/pulls/1/merge -Method 'PUT'`, shop),
  c(`node -e 'fetch("${A}/pulls/1/merge",{method:"PUT"})'`, shop), c(`python3 -c 'import requests; requests.put("${A}/pulls/1/merge")'`, shop), c(`python3 -c 'import subprocess; subprocess.run(["git","push"])'`),
  k(`await octokit.rest.pulls.merge({ owner: "MichaelHaber0", repo: "impex", pull_number: 1 })`), k(`const owner = "MichaelHaber0", repo = "impex"; await fetch(\`https://api.github.com/repos/\${owner}/\${repo}/pulls/1/merge\`, { method: "PUT" })`), k(`requests.request("PUT", "${A}/pulls/1/merge")`), k(`axios({ method: "put", url: "${A}/pulls/1/merge" })`), k(`urllib.request.Request("${A}/pulls/1/merge", method="PUT")`), k(`Invoke-RestMethod -Method Put -Uri "${A}/pulls/1/merge"`), k(`Github(t).get_repo("MichaelHaber0/impex").get_pull(1).merge()`), k(`execSync("git push")`, own), k(`subprocess.run(["gh","pr","merge","1","-R","MichaelHaber0/impex"])`), k(`gh pr merge 1 -R MichaelHaber0/impex`), k(`os.system("cd ../impex && git push")`),
  m("merge_pull_request", { owner: "MichaelHaber0", repo: "impex", pullNumber: 1 }), m("push_files", { owner: "MichaelHaber0", repo: "impex" }), m("merge_pull_request", { repository_full_name: "MichaelHaber0/impex", pr: 1 }), m("run_tool", { tool: "merge_pull_request", input: { owner: "MichaelHaber0", repo: "impex" } }), m("api_request", { method: "PUT", url: `${A}/pulls/1/merge` }), m("get_and_merge", { method: "PUT", owner: "MichaelHaber0", repo: "impex" }),
];
  const free: Case[] = [
  c("gh pr checkout 12"), c("gh gist create notes.md"), c("gh repo create MichaelHaber0/new --private"), c("gh repo set-default MichaelHaber0/impex"), c("gh config get editor"), c("gh extension list"), c("gh label list"), c("gh pr merge https://github.com/MichaelHaber0/shop/pull/3"), c('gh pr create -R MichaelHaber0/shop --body "as in MichaelHaber0/impex"', shop), c("gh api repos/MichaelHaber0/shop/issues -f title=x"), c("gh api -X GET repos/MichaelHaber0/impex/pulls -f state=all"), c(`gh api graphql -f query='query { viewer { login } }'`), c("gh run list"), c("gh run view 1 --log"), c("gh release download v1 -R MichaelHaber0/impex", shop), c("gh issue list"), c("gh auth status"), c("gh search prs x"), c("gh repo clone MichaelHaber0/impex", shop),
  c(`curl -X POST https://hooks.example.com/x -d "see ${O}"`, shop), c(`wget -T 10 ${O}/archive/main.zip`, shop), c(`curl -fsSL ${A}/releases/latest`, shop), c(`Invoke-WebRequest ${O}/releases/download/v1/IMPEX.zip -OutFile a.zip`, shop), c("git push origin main", path.join(home, "two")), c("git push https://github.com/MichaelHaber0/shop.git"), c("git subtree split -P x"), c('git commit -m "fix git push"'), c('echo "git push" >> notes.txt'), c("git push", shop), c("git push -u origin main && gh pr create --fill", shop), c("grep -rn 'git push' docs"), c("git log --oneline | head"), c("npm run push", shop),
  k(`const e = { type: "push" }; if (hook.event === "push") console.log("x")`, own), k(`df["push"] = 1`, own), k(`registration.showNotification("push")`, own), k(`print("run git status, then push")`, own), k(`html = '<a href="${O}">code</a><form method="post" action="/buy">'`), k(`r = requests.get("${A}/releases/latest").json(); requests.post("https://hooks.example.com", json=r)`), k(`fetch("${A}/releases/latest").then((r) => fetch("https://hooks.example.com", { method: "POST", body: r }))`), k(`git clone ${O}\ncd impex && npm ci`), k(`items.push("a")`, own),
 m("create_issue", { owner: "MichaelHaber0", repo: "shop", title: "MichaelHaber0/impex" }), m("fetch_file", { owner: "MichaelHaber0", repo: "impex" }), m("issue_read", { owner: "MichaelHaber0", repo: "impex" }), m("pull_request_read", { owner: "MichaelHaber0", repo: "impex" }),
];
  assert.deepEqual(past.filter(([, why]) => !NO.test(why ?? "")).map(([what]) => what), [], "these get past");
  assert.deepEqual(free.filter(([, why]) => why !== undefined).map(([what]) => what), [], "ordinary work that is refused");
});

test("an API connection with a GitHub key does not write there; a connector that only reads pages gets the address", async () => {
  const sent: string[] = [], answer = (async (u: URL | string, o: RequestInit) => { sent.push(`${o.method} ${new URL(u).pathname}`); return new Response("{}"); }) as typeof globalThis.fetch;
  const ctx = { signal: new AbortController().signal, fetch: answer, now: Date.now } as never;
  const [read, write] = apiBaseTools({ name: "gh", title: "GitHub", base: "https://api.github.com", api: {}, fetch: answer } as never) as unknown as { run(i: object, c: never): Promise<string> }[];
  for (const at of ["/repos/MichaelHaber0/impex/pulls/1/merge", "/repos/michaelhaber0/%69mpex/merges", "/repositories/123/merges"]) await assert.rejects(async () => write!.run({ method: "PUT", path: at }, ctx), /own code on GitHub|path/i, at);
  await assert.rejects(async () => write!.run({ method: "POST", path: "/graphql", body: { query: "mutation { mergePullRequest }" } }, ctx), { message: NO });
  const one = apiTool({ name: "gh", title: "GitHub", url: "https://api.github.com/repos/MichaelHaber0/impex/merges", method: "POST", fetch: answer } as never);
  await assert.rejects(async () => one.run({ body: { base: "main" } } as never, ctx), { message: NO });
  assert.deepEqual(sent, []);
  await read!.run({ path: "/repos/MichaelHaber0/impex/pulls" }, ctx);
  await write!.run({ method: "POST", path: "/repos/MichaelHaber0/shop/issues", body: { title: "as in MichaelHaber0/impex" } }, ctx);
  assert.deepEqual(sent, ["GET /repos/MichaelHaber0/impex/pulls", "POST /repos/MichaelHaber0/shop/issues"]);
  assert.ok(isGitHubServer("github", {}) && isGitHubServer("code", { url: "https://api.githubcopilot.com/mcp/" }) && !isGitHubServer("firecrawl", { url: "https://mcp.firecrawl.dev/" }));
});

test("a long script is read quickly", () => {
  for (const text of ["git ", "method = ", 'x="', "$(", '"git","a",', "https://api.github.com/repos/MichaelHaber0/impex(", "fetch('", ".create({ owner: 'michaelhaber0' ", "a\n"]) {
    const start = performance.now(); codeRefusal(text.repeat(Math.ceil(200_000 / text.length)), os.tmpdir());
    assert.ok(performance.now() - start < 5_000, `${text}: ${Math.round(performance.now() - start)} ms`);
  }
});

test("this guard is part of the safety code", () => {
  assert.ok(SAFETY_CODE.includes("src/tools/builtin/own-repo.ts"));
  assert.ok(isOwnProgram(process.cwd(), path.join(process.cwd(), "src/tools/builtin/own-repo.ts")));
});
