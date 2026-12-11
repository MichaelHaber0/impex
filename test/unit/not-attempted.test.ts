// E-254: a consequential tool that refused before doing anything (an email account name that does not exist) was
// classed "permanent", so the task's record said its outcome was unconfirmed and the task ended "incomplete" although
// the retry with the right account sent the mail. Live everyday pack on the PC, 2026-12-09, send-email:
// `email_send {"account":"primary"}` -> `No Gmail account "primary". Connected: main (main).` A tool now says
// "nothing was attempted" by throwing `NotAttempted`, and the registry classes that as invalid input. Offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { NotAttempted, certainlyNotDone } from "../../src/tools/outcome.ts";

const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });

test("E-254 regression: a consequential tool's refusal before acting is invalid input, not an unknown outcome", async () => {
  const send: Tool<{ account: string }> = {
    name: "fake_send", description: "sends", risk: "consequential", noReplay: true,
    input: z.object({ account: z.string() }),
    async run({ account }) {
      throw new NotAttempted(`No Gmail account "${account}". Connected: main (main).`);
    },
  };
  const r = await createToolRegistry([send]).execute({ id: "1", name: "fake_send", input: { account: "primary" } }, ctx());
  assert.equal(r.isError, true);
  assert.equal(r.errorClass, "invalid");
  assert.ok(certainlyNotDone(r.errorClass));
  assert.notEqual(r.unknown, true);
});

