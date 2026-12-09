// A turn whose model calls keep failing must not eat the user's own daily allowance, and one provider that is out of
// capacity must not be retried over and over while others are free (found live by the deploy thread, 2026-12-09). Mocked.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";

function setup(complete: (req: AdapterRequest) => Promise<unknown>, userRequestsPerDay = 3) {
  const dir = mkdtempSync(join(tmpdir(), "impex-turnfail-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const at = Date.now();
  const policy = (provider: string) => ({ provider, endUsers: "allowed" as const, trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } });
  const cand = (provider: string, tier: "strong" | "efficient") => ({ provider, model: `${provider}-m`, price: { input: 0, output: 0 }, tier, context: 64_000, tools: true });
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12, now: () => at,
    policies: [policy("gemini"), policy("groq")], candidates: [cand("gemini", "efficient"), cand("groq", "efficient")],
    sendCode: async () => true,
    providers: () => ({ complete: complete as never }),
  });
  platform.control.update("test", { userRequestsPerDay });
  const account = accounts.createPasswordAccount("u@example.com", "hash", at)!;
  platform.store.provision(account, at);
  const conversation = platform.store.tenant(account).createConversation("c", at).id;
  return { platform, account, conversation, done: () => { accounts.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const ok = (text: string) => ({ text, model: "m", stopReason: "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null });

test("a provider that answers pool-limit is not tried again in the turn: the next free provider answers", async () => {
  const tried: string[] = [];
  const s = setup(async (req) => {
    tried.push(req.model.provider);
    if (req.model.provider === "gemini") throw new ProviderFailure("model broker: pool-limit", { status: 429, retryAfterMs: 3_600_000 });
    return ok("from groq");
  });
  const r = await s.platform.chat.turn(s.account, s.conversation, "hello");
  assert.equal(r.reply, "from groq");
  assert.equal(tried.filter((p) => p === "gemini").length, 1, `gemini tried ${tried.filter((p) => p === "gemini").length} times`);
  // The next turn does not even look at gemini today (its pool is used up).
  const r2 = await s.platform.chat.turn(s.account, s.conversation, "again");
  assert.equal(r2.reply, "from groq");
  assert.equal(tried.filter((p) => p === "gemini").length, 1);
  s.done();
});

test("every provider failing ends the turn once each, not nine tries of one", async () => {
  const tried: string[] = [];
  const s = setup(async (req) => { tried.push(req.model.provider); throw new ProviderFailure("model broker: provider", { status: 502 }); });
  const r = await s.platform.chat.turn(s.account, s.conversation, "hello");
  assert.deepEqual([...tried].sort(), ["gemini", "groq"]);
  assert.ok(r.reply);
  s.done();
});

test("failed turns do not use up the user's own allowance", async () => {
  let failing = true;
  const s = setup(async () => { if (failing) throw new ProviderFailure("model broker: provider", { status: 502 }); return ok("fine"); }, 3);
  for (let i = 0; i < 2; i++) await s.platform.chat.turn(s.account, s.conversation, `try ${i}`);
  failing = false;
  const r = await s.platform.chat.turn(s.account, s.conversation, "now it works");
  assert.equal(r.limited, undefined, `still limited: ${r.limited}`);
  assert.equal(r.reply, "fine");
  s.done();
});

test("a successful turn still counts against the allowance", async () => {
  const s = setup(async () => ok("fine"), 2);
  await s.platform.chat.turn(s.account, s.conversation, "one");
  await s.platform.chat.turn(s.account, s.conversation, "two");
  const r = await s.platform.chat.turn(s.account, s.conversation, "three");
  assert.equal(r.limited, "user-limit");
  s.done();
});
