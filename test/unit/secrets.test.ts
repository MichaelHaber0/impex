import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ModelError } from "../../src/models/errors.ts";
import { FAKE_ANTHROPIC_KEY, FAKE_GROQ_KEY, testApp } from "./helpers.ts";

function assertClean(label: string, text: string): void {
  assert.ok(!text.includes(FAKE_ANTHROPIC_KEY), `${label} leaked the Anthropic key`);
  assert.ok(!text.includes(FAKE_GROQ_KEY), `${label} leaked the Groq key`);
}

test("no key value reaches logs, usage, stderr, replies or errors", async () => {
  const { app, stderr, dataDir } = testApp({
    anthropic: [
      { fail: { status: 401, message: `invalid x-api-key ${FAKE_ANTHROPIC_KEY}` } },
    ],
    groq: [
      { reply: "fine" },
      { fail: { status: 500, message: `upstream echoed ${FAKE_GROQ_KEY} and ${FAKE_ANTHROPIC_KEY}` } },
    ],
  });
  const s = app.orchestrator.createSession();

  const reply = await app.orchestrator.handle(s, "hi");
  assertClean("reply", JSON.stringify(reply));

  const err = await app.orchestrator.handle(s, "again").then(
    () => assert.fail("expected failure"),
    (e: unknown) => e,
  );
  assert.ok(err instanceof ModelError);
  assertClean("error", `${err.message} ${JSON.stringify(err.attempts)}`);

  assertClean("stderr", stderr.join(""));
  for (const file of ["log.jsonl", "usage.jsonl"]) {
    assertClean(file, fs.readFileSync(path.join(dataDir, file), "utf8"));
  }
  assert.ok(stderr.length > 0, "warnings were echoed to stderr");
});

test("the API token is redacted like the provider keys", async () => {
  const { createApp } = await import("../../src/app.ts");
  const { testConfig } = await import("./helpers.ts");
  const token = "apitoken-SECRET-0123456789abcdef";
  const app = createApp(testConfig({ IMPEX_API_TOKEN: token }), { adapters: [], stderr: { write: () => true } });
  assert.equal(app.logger.redact(`x ${token} y`), "x [REDACTED] y");
});
