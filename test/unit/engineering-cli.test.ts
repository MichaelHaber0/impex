import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../../src/cli/engineering.ts", import.meta.url));

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "impex-engineering-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 2 }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SystemRoot|TEMP|TMP(?:DIR)?)$/i.test(key)));
  Object.assign(env, {
    IMPEX_DATA_DIR: path.join(root, "state"),
    IMPEX_KEYLESS: "off",
    IMPEX_PC_CONTROL: "off",
    IMPEX_SCHEDULE_ON_SERVER: "off",
    IMPEX_SELF_IMPROVE: "off",
  });
  const run = (...args: string[]) => exec(process.execPath, [cli, ...args], { cwd: root, env, timeout: 60_000, windowsHide: true });
  const json = async (...args: string[]) => JSON.parse((await run(...args)).stdout);
  const submit = async (manifest: unknown) => {
    fs.writeFileSync(path.join(root, "job.json"), JSON.stringify(manifest));
    return json("submit", "job.json");
  };
  return { root, env, run, json, submit };
}

test("engineering CLI persists jobs across commands and enforces pause, resume, cancel and export gates", { timeout: 120_000 }, async (t) => {
  const { run, json, submit } = fixture(t);
  assert.match((await run("--help")).stdout, /submit <manifest\.json>/);
  const job = await submit({ objective: "Create a notes file.", checks: [{ id: "notes", kind: "exists", path: "notes.txt" }] });
  assert.equal(job.status, "queued");
  assert.equal((await json("list"))[0].id, job.id);
  assert.equal((await json("status", job.id)).stage, "understand");
  await assert.rejects(run("export", job.id, "exported"), /completed and verified/);
  assert.equal((await json("pause", job.id)).status, "paused");
  assert.equal((await json("resume", job.id)).status, "queued");
  assert.equal((await json("cancel", job.id)).status, "cancelled");
  await assert.rejects(run("resume", job.id), /current status/);
});

interface ProviderRequest {
  messages: { role: string; content?: string }[];
  tools?: { function: { name: string } }[];
}

const toolCall = (id: string, name: string, input: unknown) => ({ id, type: "function", function: { name, arguments: JSON.stringify(input) } });

test("engineering CLI uses the real provider adapter to repair, verify and export an isolated project", { timeout: 120_000 }, async (t) => {
  const { root, env, run, json, submit } = fixture(t);
  const project = path.join(root, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "spec.md"), "The public answer must be 42.\n");
  fs.writeFileSync(path.join(project, "answer.js"), "export const answer = 0;\n");
  const observed: string[] = [];
  const serverErrors: unknown[] = [];
  const completion = (content: object) => ({ finish_reason: "stop", message: { content: JSON.stringify(content) } });
  const provider = http.createServer(async (req, res) => {
    try {
      assert.equal(req.url, "/v1/chat/completions");
      let body = "";
      for await (const chunk of req) body += chunk;
      const { messages, tools } = JSON.parse(body) as ProviderRequest;
      const instructions = messages.find((message) => message.role === "system")?.content ?? "";
      const inStage = (prefix: string) => instructions.split("\n").some((line) => line.startsWith(prefix));
      const toolNames = tools?.map((tool) => tool.function.name) ?? [];
      const latest = messages.at(-1)!;
      const readOnly = () => assert.equal(toolNames.includes("workspace_write"), false);
      const toolResponse = (...calls: ReturnType<typeof toolCall>[]) => ({ finish_reason: "tool_calls", message: { tool_calls: calls } });
      let choice;
      if (inStage("Identify requirements")) {
        observed.push("understand");
        readOnly();
        choice = completion({ requirements: ["Return the answer 42."], assumptions: [], risks: [], complex: true });
      } else if (instructions.includes('Return {"findings":[{"path"')) {
        observed.push("research");
        readOnly();
        if (latest.role === "tool") {
          assert.match(latest.content ?? "", /answer must be 42/);
          choice = completion({ findings: [{ path: "spec.md", finding: "The answer is 42." }] });
        } else choice = toolResponse(toolCall("read-spec", "workspace_read", { path: "spec.md" }));
      } else if (inStage("Choose an approach")) {
        observed.push("plan");
        readOnly();
        choice = completion({
          approach: "Update the exported constant.",
          alternatives: ["Compute it at runtime."],
          decisions: ["Use the project’s existing constant."],
          milestones: [{ id: "answer", title: "Implement answer", dependsOn: [], checks: ["constant"] }],
        });
      } else if (inStage("Independently challenge")) {
        observed.push("critique");
        readOnly();
        choice = completion({ approved: true, feedback: [] });
      } else if (inStage("Implement the current milestone")) {
        observed.push("execute");
        assert.ok(toolNames.includes("workspace_write"));
        assert.ok(!toolNames.some((name) => /shell|network/.test(name)));
        if (latest.role === "tool") {
          assert.ok(messages.some((m) => m.role === "tool" && m.content?.includes("Use a portable workspace-relative path.")));
          assert.match(latest.content ?? "", /Saved answer\.js/);
          choice = completion({ summary: "Updated answer.js." });
        } else choice = toolResponse(
          toolCall("outside", "workspace_write", { path: "../escape.txt", content: "external write" }),
          toolCall("write-answer", "workspace_write", { path: "answer.js", content: "export const answer = 41;\n" }),
        );
      } else if (inStage("Use the reported check failures")) {
        observed.push("repair");
        assert.ok(toolNames.includes("workspace_write"));
        if (latest.role === "tool") choice = completion({ summary: "Corrected the answer to 42." });
        else {
          assert.match(latest.content ?? "", /Required text missing/);
          choice = toolResponse(toolCall("repair-answer", "workspace_write", { path: "answer.js", content: "export const answer = 42;\n" }));
        }
      } else if (inStage("Independently review")) {
        observed.push("review");
        readOnly();
        if (latest.role === "tool") {
          assert.match(latest.content ?? "", /answer = 42/);
          choice = completion({ approved: true, findings: [] });
        } else choice = toolResponse(toolCall("review-answer", "workspace_diff", { path: "answer.js" }));
      } else if (inStage("Summarize the verified result")) {
        observed.push("deliver");
        readOnly();
        choice = completion({ summary: "Verified the updated answer.", limitations: ["The fixture exercised static validation."] });
      } else throw new Error(`Unexpected engineering instructions in fake provider: ${instructions.slice(-250)}`);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [choice], usage: { prompt_tokens: 100, completion_tokens: 40 } }));
    } catch (error) {
      serverErrors.push(error);
      res.statusCode = 400;
      res.end(JSON.stringify({ error: { message: "Fake provider did not recognize the request." } }));
    }
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => provider.close(() => resolve())));
  const address = provider.address();
  assert.ok(address && typeof address !== "string");
  Object.assign(env, { IMPEX_CUSTOM_BASE_URL: `http://127.0.0.1:${address.port}/v1`, IMPEX_CUSTOM_MODEL: "engineering-fixture", IMPEX_MODEL_ORDER: "custom" });

  const job = await submit({
    objective: "Change the exported answer to match spec.md.", workspace: "project", references: ["spec.md"],
    checks: [{ id: "constant", kind: "contains", path: "answer.js", text: "answer = 42" }],
  });
  let result;
  try { result = await json("work", job.id); } catch (error) { assert.deepEqual(serverErrors, []); throw error; }
  assert.equal(result.status, "done");
  assert.deepEqual(serverErrors, []);
  assert.deepEqual([...new Set(observed)], ["understand", "research", "plan", "critique", "execute", "repair", "review", "deliver"]);
  const status = await json("status", job.id);
  assert.deepEqual(status.checksRun.map((check: { stage: string; results: { passed: boolean }[] }) => [check.stage, check.results[0]!.passed]), [
    ["test", false], ["test", true], ["verify", true],
  ]);
  assert.deepEqual(status.completedMilestones, ["answer"]);
  assert.equal(status.calls, observed.length);
  assert.ok(status.inputTokens >= 100 * observed.length);
  assert.match(status.verifiedSnapshot, /^[\da-f]{64}$/);
  assert.ok(!Object.hasOwn(status, "files"));
  await json("export", job.id, "result");
  await assert.rejects(run("export", job.id, "result"), /EEXIST/i);
  assert.equal(fs.readFileSync(path.join(project, "answer.js"), "utf8"), "export const answer = 0;\n");
  assert.equal(fs.readFileSync(path.join(root, "result", "answer.js"), "utf8"), "export const answer = 42;\n");
  assert.equal(fs.existsSync(path.join(root, "escape.txt")), false);
});
