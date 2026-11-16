import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ftsQuery, libraryTools } from "../../src/tools/builtin/library.ts";
import { CATALOG } from "../../src/connections/catalog.ts";

test("the skill library and recall search by words, and stay inside their folders (ADR-0034)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-lib-"));
  const repos = path.join(dir, "repos");
  fs.mkdirSync(path.join(repos, "a", "skills", "tdd"), { recursive: true });
  fs.writeFileSync(path.join(repos, "a", "skills", "tdd", "SKILL.md"), "---\nname: test-driven-development\ndescription: Write the failing test first, then the code.\n---\nRed, green, refactor.");
  fs.mkdirSync(path.join(repos, "b", "agents"), { recursive: true });
  fs.writeFileSync(path.join(repos, "b", "agents", "security-auditor.md"), "Audit code for injection and secrets.");
  fs.mkdirSync(path.join(dir, "data", "sessions"), { recursive: true });
  fs.writeFileSync(path.join(dir, "data", "sessions", "s1.json"), JSON.stringify({ id: "s1", messages: [{ role: "user", text: "the oracle server ip is in the guide" }] }));
  const tools = libraryTools({ reposDir: repos, dataDir: path.join(dir, "data") });
  const run = async (name: string, input: unknown) => String(await tools.find((t) => t.name === name)!.run(input, { signal: new AbortController().signal, now: Date.now, fetch }));
  assert.match(await run("search_skills", { query: "write tests first" }), /test-driven-development: Write the failing test first[\s\S]*file: a\/skills\/tdd\/SKILL\.md/);
  assert.match(await run("search_skills", { query: "security audit" }), /security-auditor/);
  assert.match(await run("read_skill", { file: "a/skills/tdd/SKILL.md" }), /Red, green, refactor/);
  await assert.rejects(run("read_skill", { file: "../data/sessions/s1.json" }), /inside the skill library/);
  assert.match(await run("recall_past", { query: "oracle ip" }), /Michael: the \[oracle\] server \[ip\]/);
  assert.equal(ftsQuery('a "b" OR c NEAR(d)'), '"or" OR "near"');
  assert.ok(tools.every((t) => t.untrustedOutput && t.risk === "read_only"));
  assert.ok(CATALOG.length >= 50 && new Set(CATALOG.map((c) => c.id)).size === CATALOG.length);
});
