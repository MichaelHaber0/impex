// Every request the public chat makes must pass the model broker's own request check. Found live 2026-12-09: turning on
// native email (ADR-0171) added its tools, the turn sent 22 tools, the broker allowed 16 and answered 400 "invalid" to
// every call, and every message got "I couldn't produce an answer". Mocked: the broker's schema runs on a stub fetch.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { completionRequest } from "../../src/billing/model-broker.ts";
import { brokerModels } from "../../src/billing/model-broker-client.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";

test("with every ability on (mail, feedback), a turn's request passes the broker's request check", async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-broker-req-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const seen: number[] = [];
  const fetchStub = (async (_url: string, init: { body: string }) => {
    const parsed = completionRequest.safeParse(JSON.parse(init.body));
    if (!parsed.success) return Response.json({ error: "invalid", issues: parsed.error.issues.map((i) => i.path.join(".")) }, { status: 400 });
    seen.push(parsed.data.tools?.length ?? 0);
    return Response.json({ text: "hello", model: "m", stopReason: "end", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } });
  }) as unknown as typeof fetch;
  const at = Date.now();
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => at, sendCode: async () => true,
    policies: [{ provider: "g", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 100, tokensPerDay: 1_000_000 } }],
    candidates: [{ provider: "g", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }],
    providers: brokerModels({ url: "http://broker.invalid", fetch: fetchStub }),
    mail: { domain: "impex.dpdns.org" },
    feedback: { spool: join(dir, "spool") } as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", at)!;
  platform.store.provision(account, at);
  const conversation = platform.store.tenant(account).createConversation("c", at).id;
  const r = await platform.chat.turn(account, conversation, "hi");
  assert.equal(r.reply, "hello", `the broker refused the request: ${r.reply}`);
  assert.ok(seen[0]! > 16, `the test should carry the mail tools too (it sent ${seen[0]})`);
  accounts.close(); rmSync(dir, { recursive: true, force: true });
});
