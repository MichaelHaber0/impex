import assert from "node:assert/strict";
import { test } from "node:test";
import { createWhatsAppApi } from "../../src/whatsapp/whatsapp.ts";

test("legacy WhatsApp credentials cannot trigger a request without an explicit transport", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response());
  const api = createWhatsAppApi({ token: "fake", phoneNumberId: "999", version: "v27.0" });
  await assert.rejects(api.sendText("15555555555", "test"), /no verified zero-cost transport/);
  await assert.rejects(api.getMedia!("123"), /no verified zero-cost transport/);
  await assert.rejects(api.callAction!("123", "accept", "test"), /no verified zero-cost transport/);
  assert.equal(fetch.mock.callCount(), 0);
});
