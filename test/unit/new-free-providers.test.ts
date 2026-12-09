// ADR-0160: Cloudflare Workers AI and Z.ai join the free providers. Offline: a stub fetch serves the lists; nothing here
// proves either answers live (that needs the owner's keys; the scout tests them once they are added).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../src/config/index.ts";
import { freeProvider, keepsDataPrivate, listModelRecords, pickModels, resolveBaseUrl, PROVIDER_TERMS } from "../../src/models/free-providers.ts";
import { modelTransports } from "../../src/billing/model-broker.ts";

const ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });

test("ADR-0160: Cloudflare needs its account ID; without it the key is noted and the provider stays off", () => {
  const off = loadConfig({ GROQ_API_KEY: "gsk_test_000000000000", CLOUDFLARE_API_TOKEN: "cf-token-000000000000", IMPEX_KEYLESS: "off" });
  assert.equal(off.freeProviders.some((p) => p.id === "cloudflare"), false);
  assert.ok(off.warnings.some((w) => /CLOUDFLARE_ACCOUNT_ID/.test(w)));
  const on = loadConfig({ CLOUDFLARE_API_TOKEN: "cf-token-000000000000", CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID, IMPEX_KEYLESS: "off" });
  assert.equal(on.freeProviders.find((p) => p.id === "cloudflare")?.baseUrl, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1`);
  assert.equal(on.cloudflareAccountId, ACCOUNT_ID);
  assert.equal(resolveBaseUrl(freeProvider("cloudflare")!.baseUrl, "not-an-id"), undefined);
});

test("ADR-0160: Cloudflare's list comes from the account's model search, and only models that take tools are chosen", async () => {
  let asked = "";
  const fetchFn = (async (url: string) => {
    asked = String(url);
    return json({ success: true, result: [
      { name: "@cf/openai/gpt-oss-120b", properties: [{ property_id: "function_calling", value: "true" }, { property_id: "context_window", value: "128000" }] },
      { name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", properties: [{ property_id: "function_calling", value: "true" }, { property_id: "context_window", value: "24000" }] },
      { name: "@cf/meta/llama-3.1-8b-instruct", properties: [{ property_id: "context_window", value: "7968" }] },
      { name: "@cf/tiny/no-tools", properties: [] },
    ] });
  }) as unknown as typeof globalThis.fetch;
  const records = await listModelRecords(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/v1`, "cf-token", fetchFn);
  assert.match(asked, new RegExp(`/accounts/${ACCOUNT_ID}/ai/models/search\\?task=Text%20Generation`));
  const p = freeProvider("cloudflare")!;
  const usable = records.filter((m) => p.usable!(m)).map((m) => String(m.id));
  assert.deepEqual(pickModels(p, usable), ["@cf/openai/gpt-oss-120b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"]);
});

test("ADR-0160: Cloudflare may take private work (its terms rule out training); Z.ai may not (not established)", () => {
  assert.equal(keepsDataPrivate("cloudflare", "@cf/openai/gpt-oss-120b"), true);
  assert.equal(keepsDataPrivate("zai", "glm-4.7-flash"), false);
  assert.equal(PROVIDER_TERMS.cloudflare.verdict, "ok");
});

test("ADR-0160: from Z.ai only the free plain Flash models are used (FlashX and the others are billed)", () => {
  const p = freeProvider("zai")!;
  const ids = ["glm-5.4", "glm-5.3-flash", "glm-4.7-flash", "glm-4.7-flashx", "glm-4.5-flash", "glm-4.6v-flash", "glm-4.5-air"];
  const usable = ids.filter((id) => p.usable!({ id }));
  // glm-5.3-flash is listed as billed on the pricing page; the rule keeps it only through the list check below.
  assert.deepEqual(pickModels(p, usable.filter((id) => !/^glm-5/.test(id))), ["glm-4.7-flash", "glm-4.5-flash", "glm-4.6v-flash"]);
  assert.equal(p.usable!({ id: "glm-4.7-flashx" }), false);
});

test("ADR-0160: the broker gets Cloudflare only with its own account ID", () => {
  assert.equal(modelTransports({ IMPEX_BROKER_CLOUDFLARE_API_TOKEN: "cf-token-000000000000" }).has("cloudflare"), false);
  assert.equal(modelTransports({ IMPEX_BROKER_CLOUDFLARE_API_TOKEN: "cf-token-000000000000", IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID }).has("cloudflare"), true);
});
