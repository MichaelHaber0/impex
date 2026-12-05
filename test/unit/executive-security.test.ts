// Security audit 2026-12-04 of the executive controller (E-70, E-71): the dashboard survives a hostile request, and no
// credential is kept in the controller's records or sent in a prompt. Offline: a loopback server and a fake agent.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dashboardToken, startDashboard, tokenMatches } from "../../src/executive/dashboard.ts";
import { makeMessage } from "../../src/executive/protocol.ts";
import { addItem } from "../../src/executive/queue.ts";
import { Store, freshState, scrubbed } from "../../src/executive/store.ts";
import type { AgentPort, AskOptions, AskResult, Runner } from "../../src/executive/agents.ts";
import { DEFAULT_LIMITS, ExecutiveController } from "../../src/executive/controller.ts";

const NOW = new Date("2026-12-04T15:00:00Z");
// Shapes only, made here: nothing below is or was a real credential.
const FAKE_KEY = `gsk_${"a1B2".repeat(10)}`;
const FAKE_PAT = `ghp_${"Zz9".repeat(12)}`;
const FAKE_OPAQUE = "q7Rt".repeat(8);
const PEM_BODY = "MIIfakeBODYonly".repeat(4);
const FAKE_PEM = `-----BEGIN RSA PRIVATE KEY-----\n${PEM_BODY}\n-----END RSA PRIVATE KEY-----`;

function request(port: number, p: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", headers }, (res) => {
      let body = "";
      res.on("data", (d) => { body += d; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("E-70: a wrong token with the right number of characters but not bytes is refused, not thrown", () => {
  const token = "ab".repeat(24);
  assert.equal(tokenMatches("é".repeat(48), token), false);
  assert.equal(tokenMatches("x".repeat(48), token), false);
  assert.equal(tokenMatches("", token), false);
  assert.equal(tokenMatches(undefined, token), false);
  assert.equal(tokenMatches(["ab".repeat(24)], token), false);
  assert.equal(tokenMatches(token, ""), false);
  assert.equal(tokenMatches(token, token), true);
});

test("E-70: the dashboard answers 403 to that request and keeps serving (it runs inside the daemon)", async () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "dash-sec-")));
  const server = startDashboard(store, 0, () => NOW);
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as { port: number };
  // Before the fix this threw ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH out of the request listener: an uncaught exception.
  const thrown: unknown[] = [];
  const onError = (e: unknown) => { thrown.push(e); };
  process.on("uncaughtException", onError);
  try {
    assert.equal((await request(port, `/api/status?t=${"%C3%A9".repeat(48)}`)).status, 403);
    assert.equal((await request(port, "/api/status", { "x-impex-token": "ü".repeat(48) })).status, 403);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(thrown, []);
    const token = dashboardToken(store);
    assert.equal((await request(port, `/api/status?t=${token}`)).status, 200);
    // A name re-pointed at this computer is not the dashboard's own address, even with the token.
    assert.equal((await request(port, `/api/status?t=${token}`, { host: `evil.example:${port}` })).status, 403);
    assert.equal((await request(port, `/api/status?t=${token}`, { origin: "https://evil.example" })).status, 403);
    assert.equal((await request(port, `/api/status?t=${token}`, { origin: `http://127.0.0.1:${port}` })).status, 200);
    const page = await new Promise<http.IncomingMessage>((resolve) => http.get({ host: "127.0.0.1", port, path: `/?t=${token}` }, resolve));
    page.resume();
    assert.equal(page.headers["referrer-policy"], "no-referrer");
  } finally {
    process.off("uncaughtException", onError);
    await new Promise((r) => server.close(r));
  }
});

test("E-71: credentials are removed from every record the controller keeps", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-sec-"));
  const store = new Store(dir);
  store.log(makeMessage({
    from: "claude", to: "gpt", type: "ENGINEERING_RESULT", taskId: "T-001", priority: "P2", objective: "Result",
    context: `git said: fatal: unable to access 'https://bot:${FAKE_PAT}@github.com/o/r.git/'`, evidence: [`ran with GROQ_API_KEY=${FAKE_KEY}`],
    body: { summary: `the password is Hunter2!x and the key ${FAKE_KEY}`, nested: { list: [FAKE_PAT] } },
  }, NOW));
  const state = freshState(NOW);
  state.sessions.executive = "019a3f6e-7c1d-7b2a-9a50-0d4d3f1c2b6e";
  state.pending.verification = [{ check: "check", exitCode: 1, ok: false, durationMs: 5, counts: null, tail: `not ok 3 - sends\n  Authorization: Bearer ${FAKE_KEY}` }];
  state.decisions.push({ at: NOW.toISOString(), text: `rotate ${FAKE_PAT}` });
  store.saveState(state, NOW);
  store.saveQueue(addItem(store.loadQueue(), {
    title: `Remove ${FAKE_KEY} from the fixture`, owner: "claude", source: "owner", impact: 3, urgency: 3, value: 3, effort: 1, needsOwner: false, dependsOn: [], acceptance: "gone",
  }, "owner", "2026-12-04T15:00:00Z").queue);

  for (const name of ["messages.jsonl", "state.json", "queue.json"]) {
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    for (const secret of [FAKE_KEY, FAKE_PAT, "Hunter2!x"]) assert.equal(text.includes(secret), false, `${name} keeps a credential`);
    assert.match(text, /\[REDACTED\]/);
  }
  // What is not a credential stays as it was, and the records still load.
  const back = store.loadState(NOW);
  assert.equal(back.sessions.executive, "019a3f6e-7c1d-7b2a-9a50-0d4d3f1c2b6e");
  assert.equal(back.pending.verification?.[0]?.tail.startsWith("not ok 3 - sends"), true);
  assert.equal(store.messages().length, 1);
  assert.equal(store.messages()[0]!.taskId, "T-001");
});

test("E-71: scrubbing never makes a text longer, so a full field stays inside its schema limit", () => {
  const full = `${"x".repeat(580)} pwd: a1b2c3`;
  assert.equal(scrubbed(full).length <= full.length, true);
  assert.equal(scrubbed(full).includes("a1b2c3"), false);
  // A short secret early in a text: the end of the text (the failing line of a check) is still there.
  const tail = `pwd: a1b2c3 then pwd: z9y8x7\nnot ok 3 - the last failing line`;
  assert.equal(scrubbed(tail).endsWith("not ok 3 - the last failing line"), true);
  assert.equal(scrubbed(tail).length <= tail.length, true);
  assert.equal(/a1b2c3|z9y8x7/.test(scrubbed(tail)), false);
  assert.equal(scrubbed(`key file:\n${FAKE_PEM}\nend`).includes(PEM_BODY), false);
  assert.equal(scrubbed(`key file:\n${FAKE_PEM}\nend`).endsWith("end"), true);
  assert.deepEqual(scrubbed({ n: 1, ok: true, none: null, list: ["plain text"] }), { n: 1, ok: true, none: null, list: ["plain text"] });
});

test("E-71: a key in the audited diff or a check's output is not sent to a model", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-prompt-"));
  const store = new Store(path.join(dir, "state"));
  const prompts: string[] = [];
  const agent = (party: "gpt" | "claude" | "codex", answer: object): AgentPort => ({
    party, label: party, probe: async () => ({ ok: true, detail: "" }),
    ask: async (o: AskOptions): Promise<AskResult> => { prompts.push(o.prompt); return { ok: true, text: JSON.stringify(answer), sessionId: `${party}-s`, durationMs: 1 }; },
  });
  const run: Runner = async (spec) => {
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "", timedOut: false, durationMs: 1 });
    if (spec.cmd !== "git") return ok(`# pass 1\n# fail 0\n# skipped 0\nused ${FAKE_KEY}\nDB_PASSWORD=hunter2!x\n`);
    if (spec.args[0] === "rev-parse" && spec.args.includes("--verify")) return { ...ok(), code: 1 };
    if (spec.args[0] === "rev-parse") return ok("main");
    if (spec.args[0] === "diff") return ok(`diff --git a/x b/x\n+const key = "${FAKE_PAT}";\n+const remote = "https://bot:s3cretPw@github.com/o/r";\n+const token = randomBytes(24);\n+headers: { Authorization: "Bearer ${FAKE_OPAQUE}" }\n+${FAKE_PEM}`);
    return ok(spec.args[0] === "log" ? "abc1234 Last commit" : "");
  };
  const task = {
    title: "Fix the fixture", objective: "Remove the key", priority: "P1", impact: 4, urgency: 4, value: 3, effort: 2, required_actions: ["remove it"], constraints: [], risks: [],
    acceptance: ["gone"], checks: ["test"], completion: ["checks pass"], owner_only: false,
  };
  let clock = NOW.getTime();
  const controller = new ExecutiveController({
    store, executive: agent("gpt", { verdict: "none", verdict_reason: "", decision: "Fix it", next_report: [], owner_requests: [], task }),
    engineer: agent("claude", { status: "done", summary: `Removed ${FAKE_KEY}`, files_changed: ["x"], findings: [], evidence: ["npm test: pass"], challenge: "", remaining: [] }),
    auditor: agent("codex", { verdict: "pass", summary: "ok", findings: [] }), run,
    checks: { test: { id: "test", cmd: "node", args: ["--test"], timeoutMs: 1000 } },
    repo: dir, workdir: dir, mandate: "You are the executive.", limits: DEFAULT_LIMITS, now: () => new Date((clock += 1000)),
  });
  await controller.run(1);
  await controller.run(1);
  assert.equal(prompts.length >= 4, true);
  assert.equal(prompts.some((p) => p.includes("diff --git a/x b/x")), true, "the auditor still gets the diff");
  for (const p of prompts) assert.equal(p.includes(FAKE_KEY) || p.includes(FAKE_PAT), false, "a prompt carried a key");
  for (const p of prompts) assert.equal(/s3cretPw|hunter2!x/.test(p), false, "a prompt carried a password");
  for (const p of prompts) assert.equal(p.includes(FAKE_OPAQUE) || p.includes(PEM_BODY), false, "a prompt carried a bearer token or a private key");
  // Ordinary code in the diff stays readable to the auditor.
  assert.equal(prompts.some((p) => p.includes("const token = randomBytes(24);")), true);
  const kept = ["messages.jsonl", "state.json", "queue.json"].map((n) => fs.readFileSync(path.join(dir, "state", n), "utf8")).join("\n");
  assert.equal(kept.includes(FAKE_KEY) || kept.includes(FAKE_PAT), false);
});
