// The IMPEX a check starts for itself (scripts/own-impex.ts). A real child process, but a stand-in for IMPEX that says what it was given: nothing is asked of a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ownEnv, startOwnImpex } from "../../scripts/own-impex.ts";
import { parseArgs } from "../../scripts/live-verify.ts";

const SERVE = `import http from "node:http"; import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(".env", "utf8").split("\\n").filter(Boolean).map((l) => l.split("=")));
fs.mkdirSync("data", { recursive: true });
http.createServer((_q, r) => r.end(JSON.stringify({ env, names: Object.keys(process.env), home: process.env.HOME, files: fs.readdirSync(".") }))).listen(Number(env.IMPEX_API_PORT), "127.0.0.1");
`;
function checkout(serve: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "own-impex-root-"));
  fs.mkdirSync(path.join(root, "src/cli"), { recursive: true });
  fs.mkdirSync(path.join(root, "node_modules/kept"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/cli/serve.ts"), serve);
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "src", "package.json"], { cwd: root });
  fs.writeFileSync(path.join(root, ".env"), "GROQ_API_KEY=his-key\n"); // his own, not known to git
  fs.writeFileSync(path.join(root, "his-notes.txt"), "private");
  return root;
}

test("it gets nothing of the owner's: no key, no setting, no file git does not know, and folders of its own", async () => {
  const root = checkout(SERVE), before = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "his-key";
  try {
    const own = await startOwnImpex(root, 30_000);
    const seen = await (await fetch(`${own.api.base}/health`)).json() as { env: Record<string, string>; names: string[]; home: string; files: string[] };
    assert.deepEqual(seen.names.filter((n) => /KEY|TOKEN|SECRET|^IMPEX_/i.test(n)), []);
    assert.equal(seen.env.IMPEX_API_TOKEN, own.api.token);
    assert.deepEqual([seen.env.IMPEX_PC_CONTROL, seen.env.IMPEX_DESKTOP_NOTIFY, seen.env.IMPEX_SELF_IMPROVE, seen.env.GROQ_API_KEY], ["off", "off", "off", undefined]);
    assert.ok(seen.home.startsWith(own.folder));
    assert.ok(fs.existsSync(path.join(own.folder, "home/AppData/Local")), "without it Chrome does not start on Windows (E-2170)");
    assert.ok(!seen.files.includes("his-notes.txt"));
    await own.stop();
    await assert.rejects(fetch(`${own.api.base}/health`));
    assert.ok(!fs.existsSync(path.join(own.folder, "app/node_modules")), "the link to the real packages is gone");
    assert.ok(fs.existsSync(path.join(root, "node_modules/kept")) && fs.existsSync(path.join(own.folder, "app/data")));
  } finally {
    if (before === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = before;
  }
});

test("a link that cannot be removed is said, and what the check found is not lost", async (t) => {
  const own = await startOwnImpex(checkout(SERVE), 30_000), link = path.join(own.folder, "app/node_modules");
  fs.rmSync(link);
  fs.mkdirSync(path.join(link, "held"), { recursive: true }); // the way a held link looks to the code: it does not go
  const said = t.mock.method(console, "error", () => {});
  await own.stop();
  assert.match(String(said.mock.calls[0]?.arguments[0]), /could not be removed .*remove the link alone/);
  await assert.rejects(fetch(`${own.api.base}/health`));
});

test("one that ends at once says where its output is", async () => {
  await assert.rejects(startOwnImpex(checkout('console.log("no"); process.exit(3);'), 30_000), /did not start \(it ended at once\).*output\.log/);
});

test("--own goes only with the long goal or the website (E-2170), and the environment passes only the way to programs and the internet", () => {
  assert.equal(parseArgs(["--own", "--only", "live-goal"]).own, true);
  assert.deepEqual(parseArgs(["--own", "--only", "live-site"]).only, ["live-site"]);
  for (const bad of [["--own"], ["--own", "--only", "live-site,live-goal"], ["--own", "--only", "live-notify"], ["--own", "--only", "live-goal", "--url", "http://127.0.0.1:1"], ["--own", "--only", "live-goal", "--quick"]]) assert.throws(() => parseArgs(bad), /--own goes only with/);
  const env = ownEnv("/x", { Path: "p", HTTPS_PROXY: "http://proxy", GH_TOKEN: "t", IMPEX_DATA_DIR: "d", OneDrive: "o", ProgramFiles: "f", "ProgramFiles(x86)": "g" });
  assert.deepEqual(Object.keys(env).filter((k) => !/HOME|USERPROFILE|APPDATA|TE?MP/.test(k)), ["Path", "HTTPS_PROXY", "ProgramFiles", "ProgramFiles(x86)"]); // the last two: where Chrome and Edge are on Windows
});

test("a check that is broken off leaves neither the IMPEX running nor the link to the real packages", { skip: process.platform === "win32" && "Windows ends a program without a signal" }, async () => {
  const root = checkout(SERVE), at = pathToFileURL(path.resolve(import.meta.dirname, "../../scripts/own-impex.ts")).href;
  const run = spawn(process.execPath, ["--input-type=module", "-e", `const { startOwnImpex } = await import(${JSON.stringify(at)}); const own = await startOwnImpex(${JSON.stringify(root)}, 30000); console.log(JSON.stringify([own.folder, own.api.base])); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  const [folder, base] = JSON.parse(String((await once(run.stdout, "data"))[0])) as [string, string];
  run.kill("SIGTERM");
  await once(run, "exit");
  assert.equal(fs.lstatSync(path.join(folder, "app/node_modules"), { throwIfNoEntry: false }), undefined);
  assert.ok(fs.existsSync(path.join(root, "node_modules/kept")));
  await assert.rejects(fetch(`${base}/health`));
});
