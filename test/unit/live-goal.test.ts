// The row `live-goal` of `npm run live:verify`, judged on fixtures and against a stub IMPEX that is served from this process. MOCKED: these tests
// prove that the row reports what it is given; that a long goal really finishes shows only in a live run (docs/evals/live-goals-2026-12-22.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { assessCourse, courseObjective, courseProblems, foldersNamed, runLongGoal, type LongGoal } from "../../scripts/live-goal.ts";
import { main } from "../../scripts/live-verify.ts";
import { loadConfig } from "../../src/config/index.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "live-goal-"));
const TERMS = ["bean", "roast", "crack", "chaff", "drum", "heat", "airflow", "charge", "drop", "cooling", "resting", "body", "acidity", "aroma", "moisture", "density", "browning", "development", "smoke", "storage"];
const lesson = (n: number) => `# Lesson ${n}\n\n## Learning goal\nKnow it.\n\n## Teaching\n${`${TERMS.join(" ")} `.repeat(19)}\n\n## Exercise\nDo it.\n\n## Quiz\n1. What is a crack?\n2. Name two signs.\n3. Why rest?\n\n## Answers\nA sound.\n`;
function writeCourse(dir: string, change: Record<string, string | undefined> = {}): string {
  fs.mkdirSync(dir, { recursive: true });
  const files: Record<string, string | undefined> = {
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`lesson-0${i + 1}.md`, lesson(i + 1)])),
    "glossary.md": `# Glossary\n${TERMS.map((t) => `- **${t}**: what it means`).join("\n")}\n`,
    "index.md": `# Course\n${Array.from({ length: 8 }, (_, i) => `${i + 1}. [Lesson ${i + 1}](lesson-0${i + 1}.md): about it.`).join("\n")}\n\n[Glossary](./glossary.md)\n`,
    ...change,
  };
  for (const [f, text] of Object.entries(files)) if (text !== undefined) fs.writeFileSync(path.join(dir, f), text);
  return dir;
}
const REPORT = "The course is written: eight lessons, a glossary with twenty terms and an index that links all of them.";
const done: LongGoal = { id: "g_1", status: "done", rounds: 2, audits: 1, startedAt: "2026-12-22T22:48:06Z", updatedAt: "2026-12-22T23:02:06Z", notes: `${REPORT}\n\nFiles: [coffee-course.zip](/v1/artifacts/a6473da8) (10 files, 30 KB).` };

test("a complete course has nothing missing, and each missing part is named", () => {
  assert.deepEqual(courseProblems(writeCourse(tmp())), []);
  const bad = courseProblems(writeCourse(tmp(), {
    "lesson-02.md": undefined, "lesson-03.md": "# Lesson 3\n## Learning goal\nx\n## Exercise\ny\n## Quiz\n1. a\n2. b\n3. c\n## Answers\nz\n", "lesson-04.md": lesson(4).replace("Do it.", "TODO"),
    "lesson-05.md": lesson(5).replace(/## Quiz[^]*$/, ""), "glossary.md": "- **bean**: a seed\n", "index.md": "[one](lesson-01.md) [gone](lesson-99.md)\n",
  })).join("\n");
  for (const said of [/lesson-02\.md is missing/, /lesson-03\.md has about \d+ words/, /lesson-04\.md holds placeholder/, /lesson-05\.md has no complete quiz/, /glossary\.md has 1 terms/, /no link to lesson-02\.md/, /no link to glossary\.md/, /broken link to lesson-99\.md/]) assert.match(bad, said);
});

test("the files decide, not the goal's word: done without the files, unfinished with them, nothing handed over, or only \"OK\" all fail", () => {
  const good = writeCourse(tmp()), half = writeCourse(tmp(), { "lesson-08.md": undefined });
  assert.deepEqual([assessCourse(done, [half, good]).result, assessCourse(done, [half, good]).evidence], ["PASS", "done after 2 work session(s), 1 final check(s), 14 minutes; all ten files are complete, handed over with a report"]);
  for (const [goal, dirs, why] of [
    [undefined, [good], /not in IMPEX's list/],
    [done, [half], /says done .* lesson-08\.md is missing/],
    [done, [], /its folder was not found/],
    [{ ...done, status: "blocked", notes: "I need a key." }, [good], /ended "blocked" .* all ten files are complete.*I need a key/],
    [{ ...done, notes: REPORT }, [good], /holds none of them/],
    [{ ...done, notes: "OK\n\nFiles: [coffee-course.zip](/v1/artifacts/a6473da8) (10 files, 30 KB)." }, [good], /the report he is sent is only "OK/],
  ] as Array<[LongGoal | undefined, string[], RegExp]>) {
    const v = assessCourse(goal, dirs);
    assert.equal(v.result, "FAIL", v.evidence);
    assert.match(v.evidence, why);
  }
});

test("the folder is looked for in the project, not in its checkpoints", () => {
  const root = tmp(), at = (p: string) => writeCourse(path.join(root, "workspaces/owner/w-1", p, "course-7"));
  at("checkpoints/c-1/files");
  assert.deepEqual(foldersNamed("course-7", [root]), []);
  const own = at("files");
  assert.deepEqual(foldersNamed("course-7", [root, root, path.join(root, "gone")]), [own]);
});

/** An IMPEX whose goal is done after a few looks; its files are written when it is asked for. */
async function stub(o: { looks: number; downAt?: number; write?: (folder: string) => void }, run: (url: string, asked: Array<Record<string, unknown>>) => Promise<void>): Promise<void> {
  let looks = 0;
  const asked: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    const send = (data: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/health") return send({ ok: true, providers: ["zen"] });
      if (req.url === "/v1/state") return send({ autonomy: "auto" });
      if (req.url === "/v1/models") return send({ privateRouting: "strict", models: [] });
      if (req.url === "/v1/manage") {
        const b = JSON.parse(body) as Record<string, unknown>;
        asked.push(b);
        if (b.action === "add") o.write?.(/in the folder (\S+) in your workspace/.exec(String(b.prompt))![1]!);
        return send({ ok: true, text: "Started goal [g_1]. The first work session begins within a minute." });
      }
      looks += 1;
      if (looks === o.downAt) return void req.socket.destroy(); // it restarts just then
      return send({ goals: [looks > o.looks ? done : { ...done, status: "active", rounds: 1 }] });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked); } finally { server.close(); }
}

test("the run waits through a restart of IMPEX until the goal has ended, and cancels one that does not end in time", async () => {
  await stub({ looks: 3, downAt: 2 }, async (url, asked) => {
    const r = await runLongGoal({ base: url, token: "t" }, { title: "x", prompt: courseObjective("course-1"), limitMs: 20_000, pollMs: 5 });
    assert.equal(r.goal?.status, "done", r.problem);
    assert.deepEqual(asked.map((a) => [a.kind, a.action, a.sessions]), [["goal", "add", 40]]);
  });
  await stub({ looks: 1e9 }, async (url, asked) => {
    const r = await runLongGoal({ base: url, token: "t" }, { title: "x", prompt: courseObjective("course-1"), limitMs: 60, pollMs: 5 });
    assert.match(r.problem ?? "", /still working \(1 work sessions, 1 final checks\).*it was cancelled/);
    assert.deepEqual(asked.map((a) => [a.action, a.id]), [["add", undefined], ["cancel", "g_1"]]);
  });
});

test("live:verify runs the row only when it is named, and judges the files in IMPEX's data folder", async () => {
  const dataDir = tmp(), keep = { cwd: process.cwd(), env: { ...process.env } };
  Object.assign(process.env, { IMPEX_DATA_DIR: dataDir, IMPEX_API_TOKEN: "stub-token-0123456789abcdef0123" });
  try {
    await stub({ looks: 1, write: (folder) => writeCourse(path.join(dataDir, "workspaces/owner/w-1/files", folder)) }, async (url, asked) => {
      const lines: string[] = [], log = (l: string) => { lines.push(l); };
      assert.equal(await main(["--only", "live-goal", "--url", url], { pollMs: 5, settleMs: 5, limitMs: 20_000, log }), 0, lines.join("\n"));
      assert.match(lines.join("\n"), /^PASS +live: a long goal .*all ten files are complete, handed over with a report/m);
      const started = asked.length;
      lines.length = 0;
      await main(["--quick", "--url", url], { pollMs: 5, settleMs: 5, limitMs: 20_000, log });
      assert.doesNotMatch(lines.join("\n"), /a long goal/);
      assert.equal(asked.length, started);
    });
  } finally {
    process.chdir(keep.cwd);
    for (const k of Object.keys(process.env)) if (!(k in keep.env)) delete process.env[k];
    Object.assign(process.env, keep.env);
  }
});

test("--own: the goal goes to the IMPEX of the check, its files are found there, and it is stopped at the end, also when the settings of this computer cannot be read", async () => {
  const keep = { cwd: process.cwd(), env: { ...process.env } }, folder = tmp();
  let stopped = 0;
  process.env.IMPEX_API_PORT = "not a port"; // his .env, broken: this IMPEX has its own
  try {
    assert.throws(() => loadConfig(process.env));
    await stub({ looks: 1, write: (name) => writeCourse(path.join(folder, "app/data/workspaces/owner/w-1/files", name)) }, async (url, asked) => {
      const lines: string[] = [], own = async () => ({ api: { base: url, token: "own-token" }, folder, stop: async () => { stopped += 1; } });
      assert.equal(await main(["--own", "--only", "live-goal"], { pollMs: 5, limitMs: 20_000, own, log: (l) => { lines.push(l); } }), 0, lines.join("\n"));
      assert.match(lines.join("\n"), /^PASS +live: a long goal .*all ten files are complete/m);
      assert.deepEqual([asked.length > 0, stopped], [true, 1]);
    });
  } finally {
    process.chdir(keep.cwd);
    for (const k of Object.keys(process.env)) if (!(k in keep.env)) delete process.env[k];
    Object.assign(process.env, keep.env);
  }
});
