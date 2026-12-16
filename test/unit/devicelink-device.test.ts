// ADR-0180 milestone 2: the IMPEX app on a person's own PC. No network: a fake orchestrator, and createApp with
// discovery off (nothing is called at construction).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { CONSENT_VERSION, NO_MODEL_HINT, detectOllama, approvalText, askScript, createAuditLog, createDeviceRunner, deviceEnv, deviceHint, readSettings, type DeviceSettings } from "../../src/devicelink/device.ts";
import { createApp } from "../../src/app.ts";
import { loadConfig } from "../../src/config/index.ts";
import { KEY_NAMES } from "../../src/models/free-providers.ts";
import type { ApprovalRequest, Reply, Session } from "../../src/orchestrator.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "device-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const settings: DeviceSettings = { relay: "https://relay.example", line: "impex@example.com", name: "Dana", fullAccess: false, consent: CONSENT_VERSION };

test("IMPEX does not start on a device before the consent screen was accepted", () => {
  const f = path.join(dir, "device.json");
  fs.writeFileSync(f, JSON.stringify({ ...settings, consent: undefined }));
  assert.throws(() => readSettings(f), /consent/);
  fs.writeFileSync(f, `\uFEFF${JSON.stringify({ ...settings, name: "  " })}`);
  assert.equal(readSettings(f).name, "you");
  assert.equal(readSettings(f).fullAccess, false);
});

test("the device environment is built from nothing: no owner key or setting can leak in, owner features are off", () => {
  const env = deviceEnv(dir, settings);
  for (const k of KEY_NAMES) assert.equal(env[k], undefined, k);
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.IMPEX_AUTONOMY, "ask");
  assert.equal(env.IMPEX_SELF_IMPROVE, "off");
  assert.equal(env.IMPEX_BUSINESS_OS, "off");
  assert.equal(env.IMPEX_PC_CONTROL, "off");
  assert.equal(env.IMPEX_BRIDGE, "off");
  assert.equal(env.IMPEX_DATA_DIR, path.join(dir, "data"));
  assert.equal(deviceEnv(dir, { ...settings, fullAccess: true }).IMPEX_PC_CONTROL, "on");
});

test("the device profile boots on its own: config loads and the app is built with the person's data folder", () => {
  const config = loadConfig(deviceEnv(dir, settings, { IMPEX_DISCOVER: "off" }));
  assert.equal(config.dataDir, path.join(dir, "data"));
  assert.equal(config.autonomy, "ask");
  const app = createApp(config);
  assert.ok(app.orchestrator);
});

test("the instructions name the person, not the owner, and say approvals happen on the PC", () => {
  const h = deviceHint("Dana");
  assert.match(h, /address them as Dana, never as Michael/);
  assert.match(h, /approved by Dana on the PC itself/);
});

test("the approval box shows the request as data: texts travel base64, never inside the script", () => {
  const evil = "'; Remove-Item C:\\ -Recurse; '";
  const s = askScript("t", evil);
  assert.ok(!s.includes("Remove-Item"));
  const req: ApprovalRequest = { tool: "send_email", input: { to: "x@y.z" }, risk: "consequential", reason: "Michael asked to email" };
  assert.match(approvalText(req, "Dana"), /Allow it\?$/);
  assert.ok(!approvalText(req, "Dana").includes("Michael"));
});

function fakeOrchestrator(script: (approve: (r: ApprovalRequest) => Promise<boolean>) => Promise<Partial<Reply>>) {
  let n = 0;
  const sessions = new Map<string, Session>();
  const hints: string[] = [];
  return {
    hints,
    sessions: { load: (id: string) => sessions.get(id) },
    orchestrator: {
      createSession: () => { const s = { id: `s${++n}` } as Session; sessions.set(s.id, s); return s; },
      handle: async (_s: Session, _t: string, o: { systemHint?: string; approve?: (r: ApprovalRequest) => Promise<boolean> }) => {
        hints.push(o.systemHint ?? "");
        return { text: "", notices: [], steps: [], status: "done", ...(await script(o.approve!)) } as unknown as Reply;
      },
    },
  };
}

test("approvals are asked on the PC, never in the chat; the audit log records tools and answers, never the text", async () => {
  const asked: string[] = [];
  const f = fakeOrchestrator(async (approve) => {
    const ok = await approve({ tool: "delete_file", input: { path: "C:/x" }, risk: "consequential", reason: "asked" });
    return { text: ok ? "Deleted it, Michael." : "Not deleted.", steps: [{ tool: "delete_file", ok, input: {}, output: "", latencyMs: 1 }] } as Partial<Reply>;
  });
  const auditFile = path.join(dir, "audit.jsonl");
  const run = createDeviceRunner({ ...f, sessionFile: path.join(dir, "session.json"), name: "Dana", audit: createAuditLog(auditFile),
    ask: async (_t, q) => { asked.push(q); return false; } });
  const answer = await run("delete my secret plans.txt", new AbortController().signal);
  assert.equal(answer, "Not deleted.");
  assert.equal(asked.length, 1);
  assert.match(f.hints[0]!, /Dana/);
  const log = fs.readFileSync(auditFile, "utf8");
  assert.ok(!log.includes("secret plans"), "no message text in the audit log");
  assert.match(log, /"approval_answered","tool":"delete_file","allowed":false/);
  assert.match(log, /delete_file:failed/);
});

test("no free model: the reply says where to add a key on the PC, never asks for one by text", async () => {
  const f = fakeOrchestrator(async () => { throw new Error("All model providers failed. Every model is at its limit"); });
  const run = createDeviceRunner({ ...f, sessionFile: path.join(dir, "session3.json"), name: "Dana", audit: createAuditLog(path.join(dir, "a3.jsonl")), ask: async () => false });
  const answer = await run("hi", new AbortController().signal);
  assert.equal(answer, NO_MODEL_HINT);
  assert.match(answer, /never by text/);
});

test("a local Ollama with a model is offered; none, an empty one or a timeout is not", async () => {
  const stub = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as typeof fetch;
  assert.equal(await detectOllama(stub({ models: [{ name: "qwen3.5:4b" }] })), "http://127.0.0.1:11434/v1");
  assert.equal(await detectOllama(stub({ models: [] })), undefined);
  assert.equal(await detectOllama((async () => { throw new Error("refused"); }) as typeof fetch), undefined);
});

test("the answer names the person, and 'new' starts a fresh conversation", async () => {
  const f = fakeOrchestrator(async (approve) => ({ text: (await approve({ tool: "x", input: {}, risk: "reversible", reason: "" })) ? "Done, Michael." : "no" }));
  const run = createDeviceRunner({ ...f, sessionFile: path.join(dir, "session2.json"), name: "Dana", audit: createAuditLog(path.join(dir, "a2.jsonl")), ask: async () => true });
  assert.equal(await run("go", new AbortController().signal), "Done, Dana.");
  assert.equal(await run("new", new AbortController().signal), "Started a fresh conversation.");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "session2.json"), "utf8")).id, "s2");
});
